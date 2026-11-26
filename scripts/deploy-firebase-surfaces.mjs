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

// An owner's manual full deployment names every Function in source. Naming a
// Function that is gone from source makes the CLI refuse the batch ("No
// function matches the filter"), so the deployed ones it no longer names are
// deleted by name first, the way its unnamed deploy used to delete them.
async function deleteFunctionsMissingFrom(batches, { project, run, log, listDeployedFunctions }) {
  const named = new Set(batches.flat().filter(target => target.startsWith('functions:'))
    .map(target => target.slice('functions:'.length)));
  if (!named.size) {
    throw new Error('Refusing to delete Functions missing from source: the deployment names no Function from source.');
  }
  const deployed = await listDeployedFunctions({ projectId: project, region: FUNCTIONS_REGION });
  const missing = [...new Set(deployed)].filter(name => !named.has(name)).sort();
  const unsafe = missing.filter(name => !/^[A-Za-z][A-Za-z0-9_]*$/.test(name));
  if (unsafe.length) throw new Error('Refusing to delete deployed Functions with unexpected names: ' + unsafe.join(', ') + '.');
  for (let index = 0; index < missing.length; index += FUNCTIONS_PER_BATCH) {
    const batch = missing.slice(index, index + FUNCTIONS_PER_BATCH);
    log('Deleting deployed Functions missing from source: ' + batch.join(','));
    await run('npx', ['--yes', 'firebase-tools@15.29.0', 'functions:delete', ...batch, '--region', FUNCTIONS_REGION,
      '--project', project, '--force']);
  }
}

export async function deployFirebaseSurfaces({ project, deployOnly, distDirectory, run = runCommand,
  log = console.log, deleteFunctionsMissingFromSource = false,
  listDeployedFunctions = listFirebaseManagedFunctions } = {}) {
  if (typeof project !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) {
    throw new Error('A valid explicit Firebase project ID is required.');
  }
  const batches = deploymentBatches(deployOnly);
  if (distDirectory !== undefined && batches.flat().includes('hosting')) {
    const refusal = builtCastingRefusal(distDirectory) ?? builtTargetRefusal(distDirectory, project);
    if (refusal) throw new Error(refusal);
  }
  if (deleteFunctionsMissingFromSource) {
    await deleteFunctionsMissingFrom(batches, { project, run, log, listDeployedFunctions });
  }
  for (const [index, targets] of batches.entries()) {
    log('Deploying Firebase batch ' + (index + 1) + '/' + batches.length + ': ' + targets.join(','));
    await run('npx', ['--yes', 'firebase-tools@15.29.0', 'deploy', '--project', project,
      '--only', targets.join(','), '--non-interactive', '--force']);
  }
  return { batches: batches.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = process.argv.slice(4);
  const deploy = options.every(option => option === DELETE_FUNCTIONS_MISSING_FROM_SOURCE)
    ? deployFirebaseSurfaces({ project: process.argv[2], deployOnly: process.argv[3], distDirectory: 'dist',
      deleteFunctionsMissingFromSource: options.length > 0 })
    : Promise.reject(new Error('Unknown deploy option: ' + options.join(' ')));
  deploy.catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
