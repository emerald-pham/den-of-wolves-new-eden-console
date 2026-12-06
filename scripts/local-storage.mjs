#!/usr/bin/env node
// Read-only by default: this command never labels a checkout safe to delete. The one removal it can make,
// with --remove-stale-emulator-sockets, is of Functions emulator sockets that are old and that no live
// process holds (#617).
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync, statfsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseWorktrees(output) {
  return output.split('\0\0').filter(Boolean).map((record) => {
    const fields = record.split('\0');
    return {
      path: fields.find((field) => field.startsWith('worktree '))?.slice(9),
      branch: fields.find((field) => field.startsWith('branch '))?.slice(7) ?? '(detached)',
    };
  }).filter((entry) => entry.path);
}

export function storageWarnings(availableBytes, worktreeCount) {
  const warnings = [];
  if (availableBytes < 20 * 1024 ** 3) warnings.push('Less than 20 GiB available: review local storage before installing dependencies or creating more checkouts.');
  if (worktreeCount > 20) warnings.push('More than 20 registered worktrees: review finished tasks for deliberate cleanup. Count alone does not prove any checkout is disposable.');
  return warnings;
}

// The Functions emulator binds one `fire_emu_<hex>.sock` per runtime worker in the OS temp folder and leaves it
// behind when the worker ends. A socket is stale only past this age; a live process's socket is never removed.
export const EMULATOR_SOCKET_MIN_AGE_MS = 24 * 60 * 60 * 1000;
const EMULATOR_SOCKET = /^fire_emu_[0-9a-f]+\.sock$/;

function emulatorSockets(dir) {
  const root = realpathSync(dir);
  return readdirSync(root).filter((name) => EMULATOR_SOCKET.test(name)).flatMap((name) => {
    const path = join(root, name);
    try {
      const entry = lstatSync(path);
      return entry.isSocket() ? [{ name, path, mtimeMs: entry.mtimeMs }] : [];
    } catch {
      return [];
    }
  });
}

/** Counts the emulator sockets in `dir`, and how many are past the safe age. */
export function emulatorSocketInventory(dir = tmpdir(), { now = Date.now(), minAgeMs = EMULATOR_SOCKET_MIN_AGE_MS } = {}) {
  const sockets = emulatorSockets(dir);
  return { total: sockets.length, stale: sockets.filter((socket) => now - socket.mtimeMs >= minAgeMs).length };
}

/** The `lsof -n -P -U -F n` listing of open Unix sockets. Throws when lsof cannot answer. */
function runLsofUnixSockets() {
  return execFileSync('lsof', ['-n', '-P', '-U', '-F', 'n'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
}

// Linux lsof follows a Unix socket's path with its type and, in newer versions, its state:
// `/tmp/x.sock type=STREAM (LISTEN)`. macOS lsof gives the path alone.
const LSOF_LINUX_SOCKET_SUFFIX = / type=[A-Za-z_]+(?: \([A-Za-z_]+\))?$/;

/**
 * Every Unix socket path a process of this user has open, from lsof. Throws when lsof cannot answer.
 * Each name is kept as listed, without a Linux type suffix, and cut at each space, so the open set only ever grows:
 * a path that really ends like a suffix is still matched, and a live socket is never missed.
 */
export function listOpenSocketPaths(runLsof = runLsofUnixSockets) {
  const output = runLsof();
  const paths = new Set();
  for (const line of output.split('\n')) {
    if (!line.startsWith('n/')) continue;
    const name = line.slice(1);
    paths.add(name);
    paths.add(name.replace(LSOF_LINUX_SOCKET_SUFFIX, ''));
    // #617 N4: lsof name forms vary by version and options, so a known socket path followed by a space and
    // anything else counts too: every prefix that ends where a space begins is added.
    for (let space = name.indexOf(' '); space > 0; space = name.indexOf(' ', space + 1)) {
      paths.add(name.slice(0, space));
    }
  }
  return paths;
}

/**
 * The canonical form of each open socket path: the realpath of its folder plus its name. lsof reports the path a
 * process bound, which on macOS is usually /var/folders/… while the temp folder's realpath is /private/var/….
 * A path whose folder no longer exists cannot be in the scanned folder and is dropped; any other failure throws.
 */
function canonicalSocketPaths(paths) {
  const folders = new Map();
  const canonical = new Set();
  for (const path of paths) {
    const folder = dirname(path);
    if (!folders.has(folder)) {
      try {
        folders.set(folder, realpathSync(folder));
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        folders.set(folder, null);
      }
    }
    const real = folders.get(folder);
    if (real !== null) canonical.add(join(real, basename(path)));
  }
  return canonical;
}

/**
 * Removes emulator sockets in `dir` that are past the safe age and that no live process holds. When it cannot
 * tell which sockets are live it removes nothing. `dryRun` reports what it would remove.
 */
export function removeStaleEmulatorSockets(dir = tmpdir(), {
  now = Date.now(), minAgeMs = EMULATOR_SOCKET_MIN_AGE_MS, openSocketPaths = listOpenSocketPaths, dryRun = false,
} = {}) {
  const sockets = emulatorSockets(dir);
  let open;
  try {
    open = canonicalSocketPaths(openSocketPaths());
  } catch (error) {
    throw new Error(`Cannot tell which emulator sockets are live (${error.message}); removed nothing.`);
  }
  const result = { removed: [], keptLive: 0, keptRecent: 0 };
  for (const socket of sockets) {
    if (now - socket.mtimeMs < minAgeMs) result.keptRecent += 1;
    else if (open.has(socket.path)) result.keptLive += 1;
    else {
      if (!dryRun) {
        // Recheck just before removal: the path must still be the same old socket.
        const entry = lstatSync(socket.path, { throwIfNoEntry: false });
        if (!entry?.isSocket() || entry.mtimeMs !== socket.mtimeMs) continue;
        unlinkSync(socket.path);
      }
      result.removed.push(socket.name);
    }
  }
  return result;
}

const USAGE = 'Usage: node scripts/local-storage.mjs [--sizes] | --remove-stale-emulator-sockets [--dry-run]';

function cleanEmulatorSockets(args) {
  if (args.some((arg) => arg !== '--remove-stale-emulator-sockets' && arg !== '--dry-run')) throw new Error(USAGE);
  const dryRun = args.includes('--dry-run');
  const result = removeStaleEmulatorSockets(tmpdir(), { dryRun });
  console.log(`${dryRun ? 'Would remove' : 'Removed'} ${result.removed.length} Functions emulator socket(s) older than ` +
    `24 hours with no live process in ${tmpdir()}.`);
  console.log(`Kept ${result.keptLive} held by a live process and ${result.keptRecent} newer than 24 hours.`);
}

export function main(args = process.argv.slice(2)) {
  if (args.includes('--remove-stale-emulator-sockets')) return cleanEmulatorSockets(args);
  if (args.some((arg) => arg !== '--sizes')) throw new Error(USAGE);
  const worktrees = parseWorktrees(execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], { encoding: 'utf8' }));
  const filesystem = statfsSync(process.cwd());
  const available = filesystem.bavail * filesystem.bsize;
  console.log(`Available on this checkout's filesystem: ${(available / 1024 ** 3).toFixed(1)} GiB`);
  console.log(`Registered worktrees for this repository: ${worktrees.length}`);
  for (const warning of storageWarnings(available, worktrees.length)) console.log(`WARNING: ${warning}`);
  const sockets = emulatorSocketInventory();
  console.log(`Functions emulator sockets in ${tmpdir()}: ${sockets.total} (${sockets.stale} older than 24 hours).`);
  if (sockets.stale > 0) {
    console.log('Remove old ones no live process holds: npm run storage:status -- --remove-stale-emulator-sockets [--dry-run]');
  }
  console.log('Read-only inventory; active/parked tasks, unique work, ignored files, and live processes require separate review.');
  console.log('Cleanup procedure: docs/LOCAL_STORAGE.md');
  if (!args.includes('--sizes')) {
    console.log('Use --sizes for a slower per-worktree disk scan (KiB). No files are removed.');
    return;
  }
  console.log('Directory block usage can double-count APFS clones; it is not a guaranteed reclaim estimate.');
  for (const worktree of worktrees) {
    console.log(`Inspecting ${worktree.path} [${worktree.branch}]`);
    try {
      const size = execFileSync('du', ['-sk', worktree.path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      console.log(size.trimEnd());
    } catch (error) {
      console.error(`Could not fully measure ${worktree.path}: ${error.stderr?.toString().trim() || error.message}`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
