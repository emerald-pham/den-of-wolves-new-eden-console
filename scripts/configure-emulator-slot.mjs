#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EMULATOR_SLOT_COUNT,
  UNUSABLE_EMULATOR_SLOTS,
  emulatorEnvironmentForSlot,
  emulatorPortsForSlot,
  firebaseConfigForSlot,
  vitePortForSlot,
} from './emulator-slots.js';
import {
  coordinationFilePath,
  releaseConfiguredEmulatorSlot,
  releaseWorktreeConfiguration,
  reserveAvailableConfiguredEmulatorSlot,
} from './emulator-resource-registry.mjs';

const defaultRepositoryDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function usage() {
  return `usage: npm run emulators:configure -- <slot 0-${EMULATOR_SLOT_COUNT - 1}|auto|release [--worktree <path>]>`;
}

function parseReleaseTarget(args) {
  if (args.length === 1) return undefined;
  if (args.length === 3 && args[1] === '--worktree' && args[2]) return resolve(args[2]);
  throw new Error(usage());
}

function parseSlot(args) {
  if (args.length !== 1 || !/^\d+$/.test(args[0] ?? '')) {
    if (args.length === 1 && args[0] === 'auto') return undefined;
    throw new Error(usage());
  }

  const slot = Number(args[0]);
  if (!Number.isSafeInteger(slot) || slot < 0 || slot >= EMULATOR_SLOT_COUNT) {
    throw new Error(usage());
  }
  return slot;
}

async function writeAtomically(path, content) {
  const temporaryPath = `${path}.${process.pid}.tmp`;
  await writeFile(temporaryPath, content, 'utf8');
  await rename(temporaryPath, path);
}

async function readOptional(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Undo only the local files this run replaced and nobody has changed since. */
async function restoreLocalFiles(writes) {
  for (const { path, content, previous } of writes) {
    if ((await readOptional(path)) !== content) continue;
    if (previous === undefined) await unlink(path).catch((error) => { if (error?.code !== 'ENOENT') throw error; });
    else await writeAtomically(path, previous);
  }
}

/**
 * Reserve a complete row for this worktree and write its ignored local
 * configuration. `coordinationPath`, `portCheck` and `write` are seams for
 * isolated fixtures; the CLI uses the shared registry and real port checks.
 * `auto` never hands out a known unusable row and passes over any row with a
 * listening port; `skipped` names each such row and why, in row order.
 */
export async function configureEmulatorSlot({
  slot,
  repositoryDirectory = defaultRepositoryDirectory,
  coordinationPath = coordinationFilePath(),
  portCheck,
  write = writeAtomically,
} = {}) {
  const localFirebaseConfigPath = resolve(repositoryDirectory, 'firebase.local.json');
  const localEnvironmentPath = resolve(repositoryDirectory, '.env.emulators.local');
  const skipped = [];
  const pruned = [];
  const configuration = await reserveAvailableConfiguredEmulatorSlot({
    filePath: coordinationPath,
    preferredSlot: slot,
    worktree: repositoryDirectory,
    availableSlots: slot === undefined
      ? Array.from({ length: EMULATOR_SLOT_COUNT }, (_, candidate) => candidate)
      : [slot],
    portsForSlot: (candidate) => [
      ...Object.values(emulatorPortsForSlot(candidate)),
      vitePortForSlot(candidate),
    ],
    ...(portCheck ? { portCheck } : {}),
    unusableSlots: slot === undefined ? UNUSABLE_EMULATOR_SLOTS : {},
    onSkip: (row) => skipped.push(row),
    onPrune: (row) => pruned.push(row),
  });
  const selectedSlot = configuration.slot;
  const writes = [];

  try {
    const previous = new Map(await Promise.all(
      [localFirebaseConfigPath, localEnvironmentPath].map(async (path) => [path, await readOptional(path)]),
    ));
    const baseConfig = JSON.parse(
      await readFile(resolve(repositoryDirectory, 'firebase.json'), 'utf8'),
    );
    const localConfig = firebaseConfigForSlot(baseConfig, selectedSlot);
    const environment = emulatorEnvironmentForSlot(selectedSlot);
    const environmentText = `${Object.entries(environment)
      .map(([name, value]) => `${name}=${value}`)
      .join('\n')}\n`;

    writes.push(
      { path: localFirebaseConfigPath, content: `${JSON.stringify(localConfig, null, 2)}\n`, previous: previous.get(localFirebaseConfigPath) },
      { path: localEnvironmentPath, content: environmentText, previous: previous.get(localEnvironmentPath) },
    );
    // Settle every write before any restore so none lands after it.
    const results = await Promise.allSettled(writes.map(({ path, content }) => write(path, content)));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  } catch (error) {
    try {
      await restoreLocalFiles(writes);
    } finally {
      await releaseConfiguredEmulatorSlot(configuration, coordinationPath);
    }
    throw error;
  }

  return { configuration, localFirebaseConfigPath, localEnvironmentPath, coordinationPath, skipped, pruned };
}

/**
 * Release the row `worktree` (by default this checkout) holds and remove that
 * worktree's generated local configuration, which would otherwise name a row
 * it no longer owns. Files are removed only for a row actually released, so a
 * path with no row keeps its files. Refuses while emulators started from it
 * still run.
 */
export async function releaseEmulatorRow({
  repositoryDirectory = defaultRepositoryDirectory,
  worktree = repositoryDirectory,
  coordinationPath = coordinationFilePath(),
} = {}) {
  const released = await releaseWorktreeConfiguration({ filePath: coordinationPath, worktree });
  for (const owner of new Set(released.map((row) => row.worktree))) {
    for (const name of ['firebase.local.json', '.env.emulators.local']) {
      await unlink(resolve(owner, name)).catch((error) => { if (error?.code !== 'ENOENT') throw error; });
    }
  }
  return released;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === 'release') {
    const worktree = parseReleaseTarget(args);
    const released = await releaseEmulatorRow(worktree ? { worktree } : {});
    if (!released.length) console.log(`No emulator row was registered to ${worktree ?? defaultRepositoryDirectory}.`);
    for (const row of released) console.log(`Released emulator slot ${row.slot} from ${row.worktree}.`);
    return;
  }
  const slot = parseSlot(args);
  const { configuration, localFirebaseConfigPath, localEnvironmentPath, coordinationPath, skipped, pruned } =
    await configureEmulatorSlot({ slot });

  for (const row of pruned) console.log(`Pruned emulator slot ${row.slot}: its worktree ${row.worktree} no longer exists.`);
  for (const row of skipped) console.log(`Skipped emulator slot ${row.slot}: ${row.reason}.`);
  console.log(`Configured emulator slot ${configuration.slot}.`);
  console.log(`  Firebase: ${localFirebaseConfigPath}`);
  console.log(`  Vite:     ${localEnvironmentPath}`);
  console.log(`  Shared coordination: ${coordinationPath}`);
  console.log('Run npm run coordination:status to inspect local worktree ownership.');
  console.log('Run npm run emulators, npm run dev:emulators, or npm run test:rules.');
}

function invokedDirectly() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
