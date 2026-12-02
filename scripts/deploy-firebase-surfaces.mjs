import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUILD_TARGET_FILE } from './production-build-guard.mjs';
import { listDefaultCodebaseFunctions } from './verify-deployment.mjs';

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
    // The CLI reads `functions:default` as the whole default codebase.
    (!/^functions:[A-Za-z][A-Za-z0-9_]*$/.test(target) || target === 'functions:default'))) {
    throw new Error('Only unique Hosting, Firestore, and named Function targets are permitted.');
  }
  const functions = targets.filter(target => target.startsWith('functions:'));
  const batches = [];
  // #639: Firestore rules land first, so a key the new Functions start writing
  // is already readable through the new rules. Rules must therefore accept what
  // both the old and the new Functions write (README "Deploy order").
  if (targets.includes('firestore')) batches.push(['firestore']);
  for (let index = 0; index < functions.length; index += FUNCTIONS_PER_BATCH) {
    batches.push(functions.slice(index, index + FUNCTIONS_PER_BATCH));
  }
  // Publish the web release after all selected backend updates have succeeded.
  if (targets.includes('hosting')) batches.push(['hosting']);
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
// functions:delete reads a bare `default` as the whole default codebase.
const isPlainFunctionName = name => FUNCTION_NAME.test(name) && name !== 'default';

// The pinned CLI refuses `--only functions:<name>` once that Function is gone
// from source ("No function matches the filter"), so Functions that source no
// longer has are deleted by name before any named batch: for an owner's manual
// full deployment, every deployed one it does not name; for an automatic
// release, the ones its range removed from the entrypoint. Only default-codebase
// Functions the Firebase CLI deployed are deleted, as its own unnamed deploy
// would. functions:delete also deletes every `<name>-*` Function, so a name that
// prefixes another deployed Function is refused, and each name is qualified.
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
    const unsafe = planned.filter(name => !isPlainFunctionName(name));
    if (unsafe.length) throw new Error('Refusing to delete Functions with unexpected names: ' + unsafe.join(', ') + '.');
    const deployedToo = planned.filter(name => named.has(name));
    if (deployedToo.length) {
      throw new Error('Refusing to delete Functions this release also deploys: ' + deployedToo.join(', ') + '.');
    }
  }
  const inventory = await listDeployedFunctions({ projectId: project, region: FUNCTIONS_REGION });
  const ids = inventory.map(entry => entry.name);
  const managed = [...new Set(inventory.filter(entry => entry.firebaseManaged).map(entry => entry.name))];
  const doomed = (missingFromSource ? managed.filter(name => !named.has(name)) : planned.filter(name => managed.includes(name)))
    .sort();
  const absent = planned.filter(name => !managed.includes(name));
  if (absent.length) log('Removed from source but not deployed by the Firebase CLI, so nothing to delete: ' + absent.join(','));
  const unsafe = doomed.filter(name => !isPlainFunctionName(name));
  if (unsafe.length) throw new Error('Refusing to delete deployed Functions with unexpected names: ' + unsafe.join(', ') + '.');
  const overlapping = doomed.flatMap(name => ids.filter(id => id.startsWith(name + '-')));
  if (overlapping.length) {
    throw new Error('Refusing to delete Functions whose names prefix other deployed Functions: ' + overlapping.join(', ') + '.');
  }
  for (let index = 0; index < doomed.length; index += FUNCTIONS_PER_BATCH) {
    const batch = doomed.slice(index, index + FUNCTIONS_PER_BATCH);
    log('Deleting deployed Functions gone from source: ' + batch.join(','));
    await run('npx', ['--yes', 'firebase-tools@15.29.0', 'functions:delete', ...batch.map(name => 'default:' + name),
      '--region', FUNCTIONS_REGION, '--project', project, '--force']);
  }
}

export async function deployFirebaseSurfaces({ project, deployOnly, distDirectory, run = runCommand,
  log = console.log, deleteFunctionsMissingFromSource = false, deleteFunctions,
  listDeployedFunctions = listDefaultCodebaseFunctions } = {}) {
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
