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
