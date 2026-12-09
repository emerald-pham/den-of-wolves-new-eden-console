// #530 (2026-12-09 retrospective): local and CI must measure identical P637 gzip bytes for the same
// build. Node's own zlib depends on how Node was built: the MacPorts Node 22.12 on the owner's Mac
// links the system zlib, while CI's official Node 22 binary bundles Chromium's zlib, and the two
// compress identical bundles about 473 bytes apart. P637 therefore measures gzip with a
// pure-JavaScript deflate, whose bytes do not depend on the host.
//
// This file runs in the proof preflight, locally and in CI's Linux `verify`, so the literal below
// must hold on both hosts; a host-dependent compressor fails it on at least one of them.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { measureBundleSizes } from './prompt-637-render-performance.mjs';

/** Deterministic JavaScript-like text: a fixed generator picks names and numbers, so it compresses like a bundle. */
function bundleLikeText(lines) {
  let seed = 637;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  const words = ['session', 'turnPhase', 'airspace', 'fleet', 'shuttle', 'docking', 'revision', 'cycle', 'wolf', 'attack'];
  const out = [];
  for (let i = 0; i < lines; i += 1) {
    out.push(`export const ${words[next() % 10]}${next() % 997} = { ${words[next() % 10]}: ${next() % 65536}, label: "${words[next() % 10]} ${next() % 89}" };`);
  }
  return `${out.join('\n')}\n`;
}

test('P637 measures the same landing gzip bytes on every host', async (t) => {
  const distDirectory = await mkdtemp(join(tmpdir(), 'p637-host-gzip-'));
  t.after(() => rm(distDirectory, { recursive: true, force: true }));
  await mkdir(join(distDirectory, 'assets'), { recursive: true });
  const source = bundleLikeText(4000);
  assert.equal(Buffer.byteLength(source), 264_123, 'The fixture itself is fixed.');
  await writeFile(join(distDirectory, 'assets', 'index.js'), source);
  await writeFile(join(distDirectory, 'index.html'), '<script type="module" src="/assets/index.js"></script>');

  const measured = await measureBundleSizes(distDirectory);

  assert.equal(measured.landing.rawBytes, 264_123);
  // Measured with pako 3.0.3 (deflate level 6). Node 22.12 with the system zlib 1.3.1 gives 38,859 for
  // the same bytes; CI's bundled zlib gives yet another figure.
  assert.equal(measured.landing.gzipBytes, 38_767);
  assert.equal(measured.wholeBuild.gzipBytes, 38_767);
});

test('P637 takes no gzip figure from the host\'s zlib', async () => {
  const script = await readFile(new URL('./prompt-637-render-performance.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /from ['"](node:)?zlib['"]/, 'P637 must not measure with Node\'s own zlib.');
});
