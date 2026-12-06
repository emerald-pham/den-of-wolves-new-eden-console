import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import test from 'node:test';

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const browserGate = readFileSync(new URL('./test-typography-browser.mjs', import.meta.url), 'utf8');

test('exact-SHA Hosting verification always runs both typography gates', () => {
  assert.ok(/typography_required:[\s\S]*?type: boolean/.test(ci), 'CI needs a typography_required input');
  assert.ok(/TYPOGRAPHY_REQUIRED: \$\{\{ inputs\.typography_required \|\| false \}\}/.test(ci),
    'CI must receive the reusable-workflow typography requirement');
  assert.ok(/run_font=\$FONT_REQUIRED[\s\S]*?run_typography=\$TYPOGRAPHY_REQUIRED[\s\S]*?if \[ "\$has_hosting" = "true" \]; then[\s\S]*?run_font=true[\s\S]*?run_typography=true[\s\S]*?echo "font=\$run_font"[\s\S]*?echo "typography=\$run_typography"/.test(ci),
    'Hosting verification must force both gates even when reusable inputs are false');
  assert.ok(/outputs\.font == 'true'[\s\S]*?npm run test:font-consistency/.test(ci),
    'the source-level console font test must run when required');
  assert.ok(/outputs\.typography == 'true'[\s\S]*?npm run test:typography:browser/.test(ci),
    'the gate must execute when required');
  assert.ok(/outputs\.typography == 'true'[\s\S]*?playwright install --with-deps chromium/.test(ci),
    'the required browser gate must install its runtime');
  assert.equal(packageJson.scripts['test:typography:browser'], 'node scripts/test-typography-browser.mjs');
  assert.equal(packageJson.scripts['test:typography:release-gate'], 'node --test scripts/test-typography-release-gate.mjs');
  assert.ok(/name: Typography release-gate contract[\s\S]*?npm run test:typography:release-gate/.test(ci),
    'CI must validate that the release gate remains wired');
  assert.ok(/const PC01_SHA = '4e8e3876108709f2a620c4f71ea874183d3db4ee'/.test(browserGate),
    'the rendered comparison must use the exact accepted PC01 commit');
  // #614: the one reviewed family change from PC01 (an Apple monospace first) is pinned here,
  // so a later stack change needs its own contract update and typography review.
  assert.ok(browserGate.includes(`const CIC_MONO_STACK = 'ui-monospace, Menlo, "SFMono-Regular", Consolas, "Liberation Mono", monospace';`),
    'the rendered comparison must pin the reviewed CIC mono stack');
  assert.ok(browserGate.includes(`const PC01_MONO_STACK = '"SFMono-Regular", Consolas, "Liberation Mono", monospace';`),
    'the rendered comparison must pin the stack PC01 rendered');
  for (const [width, height] of [[320, 844], [390, 844], [844, 390], [1440, 900]]) {
    assert.ok(browserGate.includes(`width: ${width}, height: ${height}`),
      `the rendered comparison must cover ${width}x${height}`);
  }
  for (const metric of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'geometry']) {
    assert.ok(browserGate.includes(metric), `the browser gate must measure ${metric}`);
  }
  for (const surface of [
    'entry-catalog', 'gm-join', 'shared-header', 'dradis', 'press-shuttle', 'gm-console', 'mission',
  ]) {
    assert.ok(browserGate.includes(`id: '${surface}'`), `the browser gate must capture ${surface}`);
  }
  assert.ok(
    browserGate.includes("['gm-section-title', '.gm-console .gm-console__section-title']"),
    'the GM section-title sample must stay inside the GM route instead of racing a global lazy panel',
  );
  assert.ok(browserGate.includes('page.screenshot'), 'the browser gate must save rendered screenshots');
});

test('exact-SHA deployment cannot bypass typography verification before Hosting deploy', () => {
  assert.ok(/typography_required:[\s\S]*?contains\(needs\.determine-targets\.outputs\.targets, 'hosting'\)/.test(deploy),
    'Hosting targets must enable the typography gate unconditionally');
  assert.ok(/deploy:[\s\S]*?needs: \[determine-targets, verify\]/.test(deploy),
    'deployment must depend on reusable exact-SHA verification');
});


test('typography readiness waits for a late lazy target after the heading is visible', async () => {
  const { waitForTypographyTargets } = await import('./typography-browser-readiness.mjs');
  let revealMap;
  const mapReady = new Promise((resolve) => { revealMap = resolve; });
  const waits = [];
  let completed = false;
  const page = {
    locator(selector) {
      return { first() { return { waitFor(options) {
        waits.push([selector, options]);
        return selector === '.map label' ? mapReady : Promise.resolve();
      } }; } };
    },
  };
  const ready = waitForTypographyTargets(page, [['heading', 'h1'], ['map', '.map label']])
    .then(() => { completed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(completed, false, 'a visible heading cannot make a lazy map ready');
  assert.deepEqual(waits, [
    ['h1', { state: 'visible', timeout: 15_000 }],
    ['.map label', { state: 'visible', timeout: 15_000 }],
  ], 'all required targets share the existing readiness bound');
  revealMap();
  await ready;
  assert.equal(completed, true);
});

test('typography readiness rejects an unavailable required target', async () => {
  const { waitForTypographyTargets } = await import('./typography-browser-readiness.mjs');
  const missing = new Error('map did not become visible');
  const page = {
    locator(selector) {
      return { first() { return { waitFor() {
        return selector === '.map label' ? Promise.reject(missing) : Promise.resolve();
      } }; } };
    },
  };
  await assert.rejects(
    waitForTypographyTargets(page, [['heading', 'h1'], ['map', '.map label']]),
    (error) => error === missing,
  );
});

test('computed typography uses complete target readiness before measurement', () => {
  assert.ok(browserGate.includes('await waitForTypographyTargets(page, surface.targets)'),
    'the full gate must wait for every required sample, including lazy GM controls');
});


test('local typography fixture permits only its own Vite origin', async () => {
  const { installTypographyNetworkBoundary } = await import('./typography-browser-readiness.mjs');
  let handler;
  const context = { route: async (pattern, callback) => {
    assert.equal(pattern, '**/*');
    handler = callback;
  } };
  await installTypographyNetworkBoundary(context, 'http://127.0.0.1:4321');
  const decisions = [];
  for (const url of [
    'http://127.0.0.1:4321/src/components/GmStarmapModule.tsx',
    'http://127.0.0.1:4321/fonts/ShareTechMono-Regular.woff2',
    'https://us-central1-example.cloudfunctions.net/resumeSession',
    'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel',
    'http://127.0.0.1:9999/other-app',
  ]) {
    await handler({
      request: () => ({ url: () => url }),
      continue: async () => { decisions.push(['continue', url]); },
      abort: async (reason) => { decisions.push(['abort', url, reason]); },
    });
  }
  assert.deepEqual(decisions.map(([action, , reason]) => [action, reason]), [
    ['continue', undefined], ['continue', undefined],
    ['abort', 'internetdisconnected'], ['abort', 'internetdisconnected'],
    ['abort', 'internetdisconnected'],
  ]);
});

test('fixture network boundary rejects a nonlocal application origin', async () => {
  const { installTypographyNetworkBoundary } = await import('./typography-browser-readiness.mjs');
  let registered = false;
  const context = { route: async () => { registered = true; } };
  await assert.rejects(
    installTypographyNetworkBoundary(context, 'https://example.web.app'),
    /local Vite origin/,
  );
  assert.equal(registered, false);
});

test('render fixture installs its network boundary before opening the page', () => {
  assert.ok(browserGate.includes('await installTypographyNetworkBoundary(context, appUrl)'),
    'local synthetic state must not race real production resume requests');
  assert.ok(browserGate.indexOf('await installTypographyNetworkBoundary(context, appUrl)') <
    browserGate.indexOf('const page = await context.newPage()'));
});


function typographySessionInitializer() {
  const file = ts.createSourceFile('test-typography-browser.mjs', browserGate, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const collect = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'collectSurface');
  assert.ok(collect, 'the ordinary typography surface collector must remain present');
  let initializer;
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.getText(file) === 'context' && node.expression.name.text === 'addInitScript') initializer = node;
    ts.forEachChild(node, visit);
  };
  visit(collect);
  assert.ok(initializer, 'the collector must install its fixture before navigation');
  return { callback: initializer.arguments[0].getText(file), args: initializer.arguments[1].getText(file) };
}

function waiverReader(source) {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  runInNewContext(compiled.outputText, { exports }, { timeout: 1000 });
  return exports;
}

function runTypographySessionInitializer(kind, timestamp) {
  const initializer = typographySessionInitializer();
  const values = new Map();
  const localStorage = { setItem: (key, value) => values.set(key, value), getItem: key => values.get(key) ?? null };
  const fixture = { state: {}, version: 1 };
  const args = runInNewContext(`(${initializer.args})`, { fixture, now: timestamp, motion: 'reduced', kind }, { timeout: 1000 });
  const callback = runInNewContext(`(${initializer.callback})`, { localStorage }, { timeout: 1000 });
  callback(args);
  return localStorage;
}

for (const kind of ['candidate', 'pc01']) {
  test(`prepared ${kind} typography consent is accepted by that exact source reader`, () => {
    const timestamp = 1_790_000_000_000;
    const pc01Sha = /const PC01_SHA = '([a-f0-9]+)'/.exec(browserGate)?.[1];
    assert.ok(pc01Sha);
    const source = kind === 'pc01'
      ? execFileSync('git', ['show', `${pc01Sha}:src/lib/sessionWaiver.ts`], { encoding: 'utf8' })
      : readFileSync(new URL('../src/lib/sessionWaiver.ts', import.meta.url), 'utf8');
    const reader = waiverReader(source);
    const storage = runTypographySessionInitializer(kind, timestamp);
    assert.equal(reader.isSessionWaiverAcknowledged(storage, timestamp), true,
      'a prepared historical comparison must not be covered by a consent dialog caused by the newer format');
    assert.equal(reader.isSessionWaiverAcknowledged(storage, timestamp - 1), false,
      'future acknowledgements remain invalid in both source versions');
  });
}

test('the typography candidate still uses version-bound consent and the reference stays legacy', () => {
  const timestamp = 1_790_000_000_000;
  const candidate = runTypographySessionInitializer('candidate', timestamp).getItem('dow-new-eden-session-waiver');
  const reference = runTypographySessionInitializer('pc01', timestamp).getItem('dow-new-eden-session-waiver');
  assert.deepEqual(JSON.parse(candidate), { acknowledgedAt: timestamp, termsVersion: 'code-of-conduct-v1' });
  assert.equal(reference, String(timestamp));
});


test('CI installs locked parser dependencies before the unconditional typography contract', () => {
  // eslint-disable-next-line no-regex-spaces -- the YAML-indent matcher stays byte-for-byte as written
  const steps = ci.split(/^      - /m).slice(1);
  const installIndex = steps.findIndex(step => /^\s*run: npm ci --prefer-offline --no-audit\s*$/m.test(step));
  const contractIndex = steps.findIndex(step => step.startsWith('name: Typography release-gate contract'));
  assert.ok(installIndex >= 0 && contractIndex >= 0 && installIndex < contractIndex,
    'the actual consent-reader parser must be installed before its always-run contract, including clean runners');
  assert.ok(!/^\s*if:/m.test(steps[installIndex]),
    'the unconditional contract needs locked dependencies even for documentation-only events');
});

test('PR verification retains merge integration and trusted reusable verification keeps its exact ref', () => {
  // eslint-disable-next-line no-regex-spaces -- the YAML-indent matcher stays byte-for-byte as written
  const checkout = ci.split(/^      - /m).slice(1).find(step => step.startsWith('uses: actions/checkout@'));
  assert.ok(checkout?.includes('ref: ${{ inputs.ref || github.sha }}'),
    'PR verification retains its synthetic merge; the trusted exact-main ref takes priority');
});


test('exact-SHA typography verification also exercises the production-built cycle briefing consumer', () => {
  assert.equal(packageJson.scripts['test:cycle-briefing:browser'], 'node scripts/test-cycle-briefing-render.mjs');
  // eslint-disable-next-line no-regex-spaces -- the YAML-indent matcher stays byte-for-byte as written
  const step = ci.split(/^      - /m).slice(1).find(step => step.startsWith('name: Production-built cycle briefing typography'));
  assert.ok(step, 'the real consumer regression must be wired into CI rather than left as local-only evidence');
  assert.ok(step.includes("if: steps.change_scope.outputs.typography == 'true'"));
  assert.ok(step.includes('CYCLE_RENDER_EVIDENCE: /tmp/pc04-typography/cycle-briefing'));
  assert.ok(step.includes('run: npm run test:cycle-briefing:browser'));
});
