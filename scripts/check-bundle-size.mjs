import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CHUNK_BYTES = 500 * 1024;
// Optional working-headroom check: `--min-headroom <bytes>` also fails when a
// chunk sits within that many bytes of the per-chunk limit. Without the flag
// only the limit itself is enforced.
const headroomFlag = process.argv.indexOf('--min-headroom');
const minHeadroom = headroomFlag === -1 ? 0 : Number(process.argv[headroomFlag + 1]);
if (!Number.isSafeInteger(minHeadroom) || minHeadroom < 0) {
  throw new Error('--min-headroom needs a whole number of bytes');
}
const assetsDirectory = new URL('../dist/assets/', import.meta.url);
const files = await readdir(assetsDirectory);
const oversized = [];
const crowded = [];

for (const file of files) {
  if (!file.endsWith('.js')) continue;
  const size = (await stat(join(fileURLToPath(assetsDirectory), file))).size;
  if (size > MAX_CHUNK_BYTES) oversized.push(`${file}: ${size} bytes`);
  else if (MAX_CHUNK_BYTES - size < minHeadroom) {
    crowded.push(`${file}: ${size} bytes (${MAX_CHUNK_BYTES - size} bytes of headroom)`);
  }
}

if (oversized.length > 0) {
  throw new Error(
    `JavaScript chunks must not exceed ${MAX_CHUNK_BYTES} bytes:\n${oversized.join('\n')}`,
  );
}

if (crowded.length > 0) {
  throw new Error(
    `JavaScript chunks must keep ${minHeadroom} bytes of headroom under ${MAX_CHUNK_BYTES} bytes:\n${crowded.join('\n')}`,
  );
}
