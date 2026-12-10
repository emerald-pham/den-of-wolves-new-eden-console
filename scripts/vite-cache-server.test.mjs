// #617: a harness scene's private Vite cache folder must not outlive the scene.
// The console large-text gate once left one folder per scene in the OS temp
// folder and filled the disk (1,728 folders, 13.9 GiB on 2026-12-04).
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {withViteCacheServer} from './vite-cache-server.mjs';

const BARE_CONFIG = {configFile: false, logLevel: 'silent', server: {host: '127.0.0.1', port: 0, hmr: false}};

function uniquePrefix(label) {
  return `vite-cache-server-test-${label}-${process.pid}-${Date.now()}-`;
}

async function foldersWith(prefix) {
  return (await readdir(tmpdir())).filter((name) => name.startsWith(prefix));
}

test('the cache folder is removed after the scene finishes', async () => {
  const prefix = uniquePrefix('ok');
  let seen;
  await withViteCacheServer(prefix, BARE_CONFIG, async (server) => {
    seen = server.config.cacheDir;
    assert.ok(existsSync(seen), 'the scene runs with its cache folder in place');
  });
  assert.equal(existsSync(seen), false, `the cache folder ${seen} outlived the scene`);
  assert.deepEqual(await foldersWith(prefix), []);
});

test('the cache folder is removed when the scene throws, and the error still surfaces', async () => {
  const prefix = uniquePrefix('throws');
  let seen;
  await assert.rejects(withViteCacheServer(prefix, BARE_CONFIG, async (server) => {
    seen = server.config.cacheDir;
    throw new Error('scene failed');
  }), /scene failed/);
  assert.equal(existsSync(seen), false, `the cache folder ${seen} outlived the failed scene`);
  assert.deepEqual(await foldersWith(prefix), []);
});

test('the cache folder is removed when Vite cannot start', async () => {
  const prefix = uniquePrefix('nostart');
  let ran = false;
  await assert.rejects(withViteCacheServer(prefix, {...BARE_CONFIG, configFile: '/nonexistent/vite.config.ts'}, async () => {
    ran = true;
  }));
  assert.equal(ran, false, 'the scene does not run without a server');
  assert.deepEqual(await foldersWith(prefix), [], 'a cache folder outlived the failed start');
});

// The nested run reports as an ordinary test run, not as a child of this one.
const childEnv = {...process.env};
delete childEnv.NODE_TEST_CONTEXT;

// #617: a browser check whose Vite server cannot start must not leave its cache folder behind.
// Each check runs from an empty working folder, so `resolve('vite.config.ts')` names a missing
// config and Vite refuses to start before any browser launches; its OS temp folder is private.
for (const [script, prefix] of [
  ['console-notices.browser.test.mjs', 'console-notices-vite-'],
  ['station-reselect-notice.browser.test.mjs', 'station-reselect-vite-'],
]) {
  test(`${script} leaves no cache folder when Vite cannot start`, async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'vite-cache-server-test-nostart-'));
    try {
      const emptyCwd = join(scratch, 'cwd');
      const privateTmp = join(scratch, 'tmp');
      await Promise.all([mkdir(emptyCwd), mkdir(privateTmp)]);
      const run = spawnSync(process.execPath, ['--test', fileURLToPath(new URL(script, import.meta.url))], {
        cwd: emptyCwd, encoding: 'utf8', env: {...childEnv, TMPDIR: privateTmp}, timeout: 60_000,
      });
      assert.notEqual(run.status, 0, `${script} should fail without a Vite config:\n${run.stdout}${run.stderr}`);
      assert.deepEqual((await readdir(privateTmp)).filter((name) => name.startsWith(prefix)), [],
        `${script} left a cache folder after a failed Vite start`);
    } finally {
      await rm(scratch, {recursive: true, force: true});
    }
  });
}

// #617 (0.6.1 timers lane follow-up 2): Vite starts its dependency scan on listen(). A close()
// during the scan cancels the scan but not the bundle that follows, which then writes
// `deps_temp_*` into the cache folder after it was removed. A scene that fails straight after
// listen(), before any page load, must still leave no cache folder. The scene runs in a child
// process with a private temp folder, read only once the child has exited, so no late write is
// missed. It serves the repository's own app, so the optimizer has real dependencies to bundle.
test('the cache folder is gone once a scene that fails straight after listen() has exited', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'vite-cache-server-test-listen-'));
  const prefix = 'vite-cache-server-listen-';
  try {
    const privateTmp = join(scratch, 'tmp');
    await mkdir(privateTmp);
    const repository = fileURLToPath(new URL('..', import.meta.url));
    const scene = [
      "import {createServer as createNetServer} from 'node:net';",
      `const {withViteCacheServer} = await import(${JSON.stringify(new URL('vite-cache-server.mjs', import.meta.url).href)});`,
      // A free loopback port: Vite reads port 0 as unset and walks into the emulator rows' ports.
      'const probe = createNetServer();',
      "await new Promise((done) => probe.listen({host: '127.0.0.1', port: 0}, done));",
      'const {port} = probe.address();',
      'await new Promise((done) => probe.close(done));',
      `const config = {root: ${JSON.stringify(repository)}, configFile: ${JSON.stringify(join(repository, 'vite.config.ts'))}, logLevel: 'silent',`,
      "  server: {host: '127.0.0.1', port, strictPort: true, hmr: false}};",
      `await withViteCacheServer(${JSON.stringify(prefix)}, config, async (server) => {`,
      '  await server.listen();',
      "  throw new Error('scene failed before any page load');",
      "}).then(() => { throw new Error('the scene should have failed'); }, (error) => {",
      "  if (error.message !== 'scene failed before any page load') throw error;",
      '});',
    ].join('\n');
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', scene], {
      cwd: repository, encoding: 'utf8', env: {...childEnv, TMPDIR: privateTmp}, timeout: 60_000,
    });
    assert.equal(run.status, 0, `the scene did not run as planned:\n${run.stdout}${run.stderr}`);
    assert.deepEqual((await readdir(privateTmp)).filter((name) => name.startsWith(prefix)), [],
      'a Vite cache folder outlived a scene that failed straight after listen()');
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
});

// #617 round 2 (review B2, probe V7): a scene that closes its own server after listen() and then
// throws. Vite's close() cancels the crawl-end step, so the dependencies it had discovered never
// settle; an unbounded wait for them would hang, lose the scene's error and keep the folder. The
// scene runs in a child process with a 60 s limit and a private temp folder, read once it has exited.
test('a scene that closes its own server after listen() and throws keeps its error, does not hang and leaves no folder', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'vite-cache-server-test-own-close-'));
  const prefix = 'vite-cache-server-own-close-';
  try {
    const privateTmp = join(scratch, 'tmp');
    await mkdir(privateTmp);
    const repository = fileURLToPath(new URL('..', import.meta.url));
    const scene = [
      "import {createServer as createNetServer} from 'node:net';",
      `const {withViteCacheServer} = await import(${JSON.stringify(new URL('vite-cache-server.mjs', import.meta.url).href)});`,
      'const probe = createNetServer();',
      "await new Promise((done) => probe.listen({host: '127.0.0.1', port: 0}, done));",
      'const {port} = probe.address();',
      'await new Promise((done) => probe.close(done));',
      `const config = {root: ${JSON.stringify(repository)}, configFile: ${JSON.stringify(join(repository, 'vite.config.ts'))}, logLevel: 'silent',`,
      "  server: {host: '127.0.0.1', port, strictPort: true, hmr: false}};",
      `await withViteCacheServer(${JSON.stringify(prefix)}, config, async (server) => {`,
      '  await server.listen();',
      '  await server.close();',
      "  throw new Error('scene error after its own close');",
      "}).then(() => { throw new Error('the scene should have failed'); }, (error) => {",
      "  if (error.message !== 'scene error after its own close') throw error;",
      "  console.log('scene error reached the caller');",
      '});',
    ].join('\n');
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', scene], {
      cwd: repository, encoding: 'utf8', env: {...childEnv, TMPDIR: privateTmp}, timeout: 60_000,
    });
    assert.equal(run.signal, null, `the scene hung and was killed after 60 s:\n${run.stdout}${run.stderr}`);
    assert.equal(run.status, 0, `the scene's own error did not reach the caller:\n${run.stdout}${run.stderr}`);
    assert.match(run.stdout, /scene error reached the caller/);
    assert.deepEqual((await readdir(privateTmp)).filter((name) => name.startsWith(prefix)), [],
      'a Vite cache folder outlived a scene that closed its own server');
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
});
