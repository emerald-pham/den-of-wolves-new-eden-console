import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUILD_TARGET_FILE } from './production-build-guard.mjs';
import { listFirebaseManagedFunctions } from './verify-deployment.mjs';

// Firebase recommends at most ten named Functions per deployment to avoid
// mutation-rate and startup-capacity quotas. Keep the audited selector intact.
export const FUNCTIONS_PER_BATCH = 10;

export function deploymentBatches(deployOnly) {
  if (typeof deployOnly !== 'string' || !deployOnly.trim()) {
    throw new Error('An explicit Firebase deployment selector is required.');
  }
  const targets = deployOnly.split(',').map(target => target.trim());
  if (new Set(targets).size !== targets.length || targets.some(target =>
    target !== 'hosting' && target !== 'firestore' &&
    !/^functions:[A-Za-z][A-Za-z0-9_]*$/.test(target))) {
    throw new Error('Only unique Hosting, Firestore, and named Function targets are permitted.');
  }
  const functions = targets.filter(target => target.startsWith('functions:'));
  const surfaces = targets.filter(target => !target.startsWith('functions:'));
  const batches = [];
  for (let index = 0; index < functions.length; index += FUNCTIONS_PER_BATCH) {
    batches.push(functions.slice(index, index + FUNCTIONS_PER_BATCH));
  }
  // Publish the web release after all selected backend updates have succeeded.
  if (surfaces.length) batches.push(surfaces);
  return batches;
}

// src/casting/main.ts shows this text only when built without
// VITE_CASTING_ENABLED=1; CI's build folds that branch away. Source maps keep
// the original source, so only the shipped JavaScript is read.
const CASTING_UNPUBLISHED_TEXT = 'Casting is not published yet.';

function shippedScripts(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return shippedScripts(path);
    return entry.name.endsWith('.js') ? [path] : [];
  });
}

export function builtCastingRefusal(distDirectory) {
  let scripts;
  try { scripts = shippedScripts(distDirectory); } catch {
    return 'Hosting deployment refused: no built ' + distDirectory + ' directory to check.';
  }
  if (!scripts.length) return 'Hosting deployment refused: ' + distDirectory + ' holds no built scripts.';
  if (scripts.some(file => readFileSync(file, 'utf8').includes(CASTING_UNPUBLISHED_TEXT))) {
    return 'Hosting deployment refused: ' + distDirectory + ' was built without VITE_CASTING_ENABLED=1, ' +
      'so it would unpublish Casting. Rebuild with VITE_CASTING_ENABLED=1, as CI does.';
  }
  return null;
}

// The build records its project and emulator wiring (production-build-guard.mjs).
// A demo- build may point at the emulators, so only a dist built for this
// project, with the emulators off, may publish.
export function builtTargetRefusal(distDirectory, project) {
  let target;
  try { target = JSON.parse(readFileSync(join(distDirectory, BUILD_TARGET_FILE), 'utf8')); } catch {
    return 'Hosting deployment refused: ' + distDirectory + ' has no readable ' + BUILD_TARGET_FILE +
      ' saying which project it was built for. Rebuild with npm run build.';
  }
  if (target?.projectId !== project) {
    return 'Hosting deployment refused: ' + distDirectory + ' was built for ' + String(target?.projectId) +
      ', not ' + project + '. Rebuild for this project.';
  }
  if (target.useEmulators !== false) {
    return 'Hosting deployment refused: ' + distDirectory + ' was built with VITE_USE_EMULATORS=1, so every ' +
      'player would reach local emulators. Rebuild with the emulators off.';
  }
  return null;
}

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell: false });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error('Firebase deployment failed (' + (signal ?? code) + ').'));
    });
  });
}

const FUNCTIONS_REGION = 'us-central1';
export const DELETE_FUNCTIONS_MISSING_FROM_SOURCE = '--delete-functions-missing-from-source';
export const DELETE_FUNCTIONS = '--delete-functions';
const FUNCTION_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

// The pinned CLI refuses `--only functions:<name>` once that Function is gone
// from source ("No function matches the filter"), so Functions that source no
// longer has are deleted by name before any named batch: for an owner's manual
// full deployment, every deployed one it does not name; for an automatic
// release, the ones its range removed from the entrypoint. Only Functions the
// Firebase CLI deployed are listed, as its own unnamed deploy would delete.
async function deleteFunctionsGoneFromSource(batches, { project, run, log, listDeployedFunctions,
  missingFromSource, requested }) {
  const named = new Set(batches.flat().filter(target => target.startsWith('functions:'))
    .map(target => target.slice('functions:'.length)));
  if (missingFromSource && !named.size) {
    throw new Error('Refusing to delete Functions missing from source: the deployment names no Function from source.');
  }
  const planned = missingFromSource ? [] : [...new Set(requested)];
  if (!missingFromSource) {
    if (!planned.length) throw new Error('Refusing to delete Functions: the deletion plan names no Function.');
    const unsafe = planned.filter(name => !FUNCTION_NAME.test(name));
    if (unsafe.length) throw new Error('Refusing to delete Functions with unexpected names: ' + unsafe.join(', ') + '.');
    const deployedToo = planned.filter(name => named.has(name));
    if (deployedToo.length) {
      throw new Error('Refusing to delete Functions this release also deploys: ' + deployedToo.join(', ') + '.');
    }
  }
  const deployed = [...new Set(await listDeployedFunctions({ projectId: project, region: FUNCTIONS_REGION }))];
  const doomed = (missingFromSource ? deployed.filter(name => !named.has(name)) : planned.filter(name => deployed.includes(name)))
    .sort();
  const absent = planned.filter(name => !deployed.includes(name));
  if (absent.length) log('Removed from source but not deployed, so nothing to delete: ' + absent.join(','));
  const unsafe = doomed.filter(name => !FUNCTION_NAME.test(name));
  if (unsafe.length) throw new Error('Refusing to delete deployed Functions with unexpected names: ' + unsafe.join(', ') + '.');
  for (let index = 0; index < doomed.length; index += FUNCTIONS_PER_BATCH) {
    const batch = doomed.slice(index, index + FUNCTIONS_PER_BATCH);
    log('Deleting deployed Functions gone from source: ' + batch.join(','));
    await run('npx', ['--yes', 'firebase-tools@15.29.0', 'functions:delete', ...batch, '--region', FUNCTIONS_REGION,
      '--project', project, '--force']);
  }
}

export async function deployFirebaseSurfaces({ project, deployOnly, distDirectory, run = runCommand,
  log = console.log, deleteFunctionsMissingFromSource = false, deleteFunctions,
  listDeployedFunctions = listFirebaseManagedFunctions } = {}) {
  if (typeof project !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) {
    throw new Error('A valid explicit Firebase project ID is required.');
  }
  const batches = deploymentBatches(deployOnly);
  if (distDirectory !== undefined && batches.flat().includes('hosting')) {
    const refusal = builtCastingRefusal(distDirectory) ?? builtTargetRefusal(distDirectory, project);
    if (refusal) throw new Error(refusal);
  }
  if (deleteFunctionsMissingFromSource && deleteFunctions !== undefined) {
    throw new Error('A deployment deletes either every Function missing from source or a named list, not both.');
  }
  if (deleteFunctionsMissingFromSource || deleteFunctions !== undefined) {
    await deleteFunctionsGoneFromSource(batches, { project, run, log, listDeployedFunctions,
      missingFromSource: deleteFunctionsMissingFromSource, requested: deleteFunctions ?? [] });
  }
  for (const [index, targets] of batches.entries()) {
    log('Deploying Firebase batch ' + (index + 1) + '/' + batches.length + ': ' + targets.join(','));
    await run('npx', ['--yes', 'firebase-tools@15.29.0', 'deploy', '--project', project,
      '--only', targets.join(','), '--non-interactive', '--force']);
  }
  return { batches: batches.length };
}

function deployOptions(options) {
  if (!options.length) return {};
  if (options.length === 1 && options[0] === DELETE_FUNCTIONS_MISSING_FROM_SOURCE) {
    return { deleteFunctionsMissingFromSource: true };
  }
  if (options.length === 2 && options[0] === DELETE_FUNCTIONS) {
    return { deleteFunctions: options[1].split(',').map(name => name.trim()).filter(Boolean) };
  }
  throw new Error('Unknown deploy options: ' + options.join(' '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  Promise.resolve().then(() => deployFirebaseSurfaces({ project: process.argv[2], deployOnly: process.argv[3], distDirectory: 'dist',
    ...deployOptions(process.argv.slice(4)) })).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
