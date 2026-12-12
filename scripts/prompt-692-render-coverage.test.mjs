import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { unmeasuredStandardPairs } from './prompt-692-render-coverage.mjs';

// 0.6.4 (#692 N-a, the 0.6.3 coordinator ruling on the 692 render): a wait too short for every view used to list the
// views it missed in `layoutNotReached` and still pass, so a run could measure fewer views than intended. The render
// now fails unless all six standard view and motion pairs (narrow phone, wide desktop and short landscape, each with
// full and reduced motion) were measured. The 200% text view is the typography lane's and is not counted here.
const VIEWS = [
  { name: 'narrow-phone', width: 320, height: 844 },
  { name: 'narrow-phone-200-text', width: 320, height: 844, root: '32px', largeText: true },
  { name: 'wide-desktop', width: 1440, height: 900 },
  { name: 'short-landscape', width: 844, height: 390 },
];
const pair = (view, motion) => ({ view, motion });

test('all six standard view and motion pairs measured leaves nothing unmeasured', () => {
  const layout = ['narrow-phone', 'wide-desktop', 'short-landscape']
    .flatMap((view) => [pair(view, 'full'), pair(view, 'reduce')]);
  assert.deepEqual(unmeasuredStandardPairs(VIEWS, layout), []);
});

test('a wait that ended before the last views names each standard pair it did not measure', () => {
  const layout = [pair('narrow-phone', 'full'), pair('narrow-phone', 'reduce'), pair('wide-desktop', 'full')];
  assert.deepEqual(unmeasuredStandardPairs(VIEWS, layout),
    [pair('wide-desktop', 'reduce'), pair('short-landscape', 'full'), pair('short-landscape', 'reduce')]);
});

test('the 200% text view neither counts toward nor is required of the six', () => {
  const layout = [pair('narrow-phone-200-text', 'full'), pair('narrow-phone-200-text', 'reduce')];
  assert.equal(unmeasuredStandardPairs(VIEWS, layout).length, 6);
});

test('the 692 render fails its run on any unmeasured standard pair', async () => {
  const source = await readFile(new URL('./prompt-692-render-ratelimit-wait.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{ unmeasuredStandardPairs \} from '\.\/prompt-692-render-coverage\.mjs';/);
  assert.match(source, /for \(const missed of unmeasuredStandardPairs\(VIEWS, record\.layout\)\) \{\n\s+problem\(missed,/);
});
