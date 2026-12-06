import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWorktrees, storageWarnings } from './local-storage.mjs';

test('NUL-delimited worktree paths preserve spaces and newlines', () => {
  assert.deepEqual(parseWorktrees('worktree /tmp/a b\0HEAD abc\0branch refs/heads/main\0\0worktree /tmp/new\nline\0HEAD def\0detached\0\0'), [
    { path: '/tmp/a b', branch: 'refs/heads/main' },
    { path: '/tmp/new\nline', branch: '(detached)' },
  ]);
});

test('warns independently about low storage and accumulated worktrees', () => {
  assert.equal(storageWarnings(2 * 1024 ** 3, 2).length, 1);
  assert.equal(storageWarnings(50 * 1024 ** 3, 349).length, 1);
  assert.equal(storageWarnings(2 * 1024 ** 3, 349).length, 2);
  assert.deepEqual(storageWarnings(20 * 1024 ** 3, 20), []);
});

// #617: the Functions emulator leaves a `fire_emu_<hex>.sock` socket in the OS temp folder for each
// runtime worker. Status counts them; cleanup removes only old ones that no live process holds.
import * as storage from './local-storage.mjs';
import { after } from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-05T12:00:00Z');
// Socket paths are short on macOS (104 bytes), so fixtures live under /tmp, not the long per-user temp folder.
const fixtures = [];
const liveServers = [];
after(async () => {
  await Promise.all(liveServers.map((server) => new Promise((done) => server.close(done))));
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function fixtureDir() {
  const dir = realpathSync(mkdtempSync('/tmp/dowsock-'));
  fixtures.push(dir);
  return dir;
}

function age(path, hours) {
  const when = new Date(NOW - hours * HOUR);
  utimesSync(path, when, when);
}

/** A socket file whose process died without unlinking it, as an emulator worker leaves one. */
async function orphanSocket(path, hours) {
  const child = spawn(process.execPath, ['-e',
    "require('net').createServer().listen(process.argv[1], () => process.stdout.write('up'))", path]);
  await new Promise((ready) => child.stdout.once('data', ready));
  const exited = new Promise((done) => child.once('exit', done));
  child.kill('SIGKILL');
  await exited;
  age(path, hours);
}

/** A socket a live process (this test) still listens on. */
async function liveSocket(path, hours) {
  const server = createServer();
  await new Promise((ready) => server.listen(path, ready));
  liveServers.push(server);
  age(path, hours);
}

test('status counts emulator sockets and how many are past the safe age', async () => {
  const dir = fixtureDir();
  await orphanSocket(join(dir, 'fire_emu_00000000000000a1.sock'), 30);
  await orphanSocket(join(dir, 'fire_emu_00000000000000a2.sock'), 2);
  await orphanSocket(join(dir, 'other_00000000000000a3.sock'), 30);
  writeFileSync(join(dir, 'fire_emu_00000000000000a4.sock'), 'not a socket');
  age(join(dir, 'fire_emu_00000000000000a4.sock'), 30);

  assert.deepEqual(storage.emulatorSocketInventory(dir, { now: NOW }), { total: 2, stale: 1 });
});

test('cleanup removes only old emulator sockets that no live process holds', async () => {
  const dir = fixtureDir();
  const oldOrphan = join(dir, 'fire_emu_00000000000000b1.sock');
  const recentOrphan = join(dir, 'fire_emu_00000000000000b2.sock');
  const oldLive = join(dir, 'fire_emu_00000000000000b3.sock');
  const oldOtherSocket = join(dir, 'other_00000000000000b4.sock');
  const oldPlainFile = join(dir, 'fire_emu_00000000000000b5.sock');
  await orphanSocket(oldOrphan, 30);
  await orphanSocket(recentOrphan, 2);
  await liveSocket(oldLive, 30);
  await orphanSocket(oldOtherSocket, 30);
  writeFileSync(oldPlainFile, 'not a socket');
  age(oldPlainFile, 30);

  // The default live check asks the OS which socket paths are open, so the live one is real.
  const result = storage.removeStaleEmulatorSockets(dir, { now: NOW });

  assert.deepEqual(result, { removed: ['fire_emu_00000000000000b1.sock'], keptLive: 1, keptRecent: 1 });
  assert.deepEqual([oldOrphan, recentOrphan, oldLive, oldOtherSocket, oldPlainFile].map((path) => existsSync(path)),
    [false, true, true, true, true]);
});

test('cleanup previews without removing', async () => {
  const dir = fixtureDir();
  const oldOrphan = join(dir, 'fire_emu_00000000000000c1.sock');
  await orphanSocket(oldOrphan, 30);

  assert.deepEqual(storage.removeStaleEmulatorSockets(dir, { now: NOW, dryRun: true }),
    { removed: ['fire_emu_00000000000000c1.sock'], keptLive: 0, keptRecent: 0 });
  assert.equal(existsSync(oldOrphan), true);
});

test('cleanup removes nothing when it cannot tell which sockets are live', async () => {
  const dir = fixtureDir();
  const oldOrphan = join(dir, 'fire_emu_00000000000000d1.sock');
  await orphanSocket(oldOrphan, 30);

  assert.throws(() => storage.removeStaleEmulatorSockets(dir, { now: NOW, openSocketPaths: () => {
    throw new Error('lsof unavailable');
  } }), /Cannot tell which emulator sockets are live \(lsof unavailable\); removed nothing\./);
  assert.equal(existsSync(oldOrphan), true);
});

test('cleanup keeps a live socket bound through a symlinked temp folder path', async () => {
  // macOS's temp folder is /var/folders/…, a symlinked path to /private/var/folders/…: lsof reports the path the
  // emulator bound, not its realpath, so the live check must compare canonical paths on both sides.
  const real = join(fixtureDir(), 'real');
  mkdirSync(real);
  const linked = join(dirname(real), 'linked');
  symlinkSync(real, linked);
  const live = join(linked, 'fire_emu_00000000000000e1.sock');
  await liveSocket(live, 30);

  assert.deepEqual(storage.removeStaleEmulatorSockets(linked, { now: NOW, minAgeMs: 0 }),
    { removed: [], keptLive: 1, keptRecent: 0 });
  assert.equal(existsSync(join(real, 'fire_emu_00000000000000e1.sock')), true);
});

test('cleanup keeps a socket lsof lists as open, in the macOS and Linux name forms, in a folder with spaces', async () => {
  // macOS lsof names a Unix socket by its path alone. Linux lsof appends the socket type, and newer
  // versions its state, after a space: a live emulator socket must still match, or cleanup would remove it.
  for (const [form, nameOf] of [
    ['macOS', (path) => path],
    ['Linux', (path) => `${path} type=STREAM`],
    ['Linux with state', (path) => `${path} type=STREAM (LISTEN)`],
  ]) {
    const dir = join(fixtureDir(), 'emulator temp folder');
    mkdirSync(dir);
    const held = join(dir, 'fire_emu_00000000000000f1.sock');
    await orphanSocket(held, 30);
    const listing = ['p4242', 'f12', `n${nameOf(held)}`, 'f13', 'ntype=STREAM', 'p4243', 'f3',
      'n@/tmp/.X11-unix/X0 type=STREAM', ''].join('\n');

    const result = storage.removeStaleEmulatorSockets(dir, {
      now: NOW, openSocketPaths: () => storage.listOpenSocketPaths(() => listing),
    });

    assert.deepEqual(result, { removed: [], keptLive: 1, keptRecent: 0 }, form);
    assert.equal(existsSync(held), true, form);
  }
});

test('the socket lister keeps a path whose own name ends like a Linux type suffix', () => {
  // Stripping is additive: the name exactly as listed stays in the open set too, so no listed path is lost.
  const open = storage.listOpenSocketPaths(() => 'p1\nf2\nn/tmp/odd name type=STREAM\n');
  assert.equal(open.has('/tmp/odd name type=STREAM'), true);
  assert.equal(open.has('/tmp/odd name'), true);
});

test('cleanup keeps a socket lsof lists as its path followed by a space and any unexpected suffix', async () => {
  // Linux lsof name forms vary by version and options. Any listed name that is a known socket path followed by a
  // space counts as that socket being open, whatever follows, a slash included.
  for (const [form, nameOf] of [
    ['endpoint suffix', (path) => `${path} type=STREAM ->INO=8812 4242,node,12u`],
    ['suffix with a path', (path) => `${path} peer=/tmp/elsewhere.sock`],
  ]) {
    const dir = join(fixtureDir(), 'emulator temp folder');
    mkdirSync(dir);
    const held = join(dir, 'fire_emu_00000000000000f2.sock');
    await orphanSocket(held, 30);
    const listing = ['p4242', 'f12', `n${nameOf(held)}`, ''].join('\n');

    const result = storage.removeStaleEmulatorSockets(dir, {
      now: NOW, openSocketPaths: () => storage.listOpenSocketPaths(() => listing),
    });

    assert.deepEqual(result, { removed: [], keptLive: 1, keptRecent: 0 }, form);
    assert.equal(existsSync(held), true, form);
  }
});
