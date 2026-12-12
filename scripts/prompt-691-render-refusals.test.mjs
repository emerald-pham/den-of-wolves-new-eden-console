import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { viewReturned } from './prompt-691-view-return.mjs';

// 0.6.3 round 3 (#691): the 691 render writes its evidence (and the screenshot of each missed check) with
// node:path's `join`. A local `join` (the browser member's join helper) in the same scope turned the
// missed-check screenshot path into a promise, so the miss path crashed in Playwright and hid the miss.
test('every evidence path in the 691 render uses node:path join, never a local join helper', async () => {
  const source = await readFile(new URL('./prompt-691-render-refusals.mjs', import.meta.url), 'utf8');
  const file = ts.createSourceFile('prompt-691-render-refusals.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const evidencePaths = [];
  const shadows = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'join' &&
        node.arguments[0] && ts.isIdentifier(node.arguments[0]) && node.arguments[0].text === 'directory') {
      evidencePaths.push(node);
    }
    const declared = (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isParameter(node)) &&
      node.name && ts.isIdentifier(node.name) && node.name.text === 'join';
    if (declared) {
      let scope = node.parent;
      while (scope && !ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
      shadows.push({ scope, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(evidencePaths.length > 0, 'the render writes evidence paths with join(directory, ...)');
  const shadowed = evidencePaths.filter((call) => shadows.some(({ scope }) =>
    call.getStart(file) >= scope.getStart(file) && call.getEnd() <= scope.getEnd()))
    .map((call) => file.getLineAndCharacterOfPosition(call.getStart(file)).line + 1);
  assert.deepEqual(shadowed, [], `evidence paths on lines ${shadowed.join(', ')} call a local join ` +
    `(declared on lines ${shadows.map(({ line }) => line).join(', ')}), not node:path's`);
});

// 0.6.3 round 4 (#691, risk review R3-N1): only the GM replacement view may come back. The GM console blanks its
// facilitator feed while it re-verifies authority (#502); a player view that leaves the page fails the run at once.
const PLAYER_VIEWS = ['demo-blacksmith', 'riot-escape-line', 'fuel-refusal', 'macaw-gate'];

test('a player view that leaves the page is gone at once, with no wait for it to return', async () => {
  for (const view of PLAYER_VIEWS) {
    const waits = [];
    const returned = await viewReturned(view, async () => true, async (ready, timeoutMs) => {
      waits.push(timeoutMs);
      return ready();
    });
    assert.equal(returned, false, `${view} came back`);
    assert.deepEqual(waits, [], `${view} waited ${waits.join(', ')} ms for its view to return`);
  }
});

test('the GM replacement view, blanked while the console re-verifies, has 30 s to return', async () => {
  const waits = [];
  const returned = await viewReturned('gm-replacement-escape', async () => true, async (ready, timeoutMs) => {
    waits.push(timeoutMs);
    return ready();
  });
  assert.equal(returned, true);
  assert.deepEqual(waits, [30_000]);
});
