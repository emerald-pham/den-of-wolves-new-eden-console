import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { load } from 'js-yaml';
import { classifyRiskGates } from './risk-gates.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const ci = await readFile(resolve(root, '.github/workflows/ci.yml'), 'utf8');
const deploy = await readFile(resolve(root, '.github/workflows/deploy.yml'), 'utf8');

function concurrencyFor(github) {
  const block = /^concurrency:\n([\s\S]*?)(?=^\S)/m.exec(ci)?.[1];
  assert.ok(block, 'CI must declare its concurrency policy');
  const evaluate = (expression) => runInNewContext(expression, { github }, { timeout: 1000 });
  return {
    // eslint-disable-next-line no-regex-spaces -- the YAML-indent matcher stays byte-for-byte as written
    group: /^  group: (.+)$/m.exec(block)?.[1]
      .replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expression) => evaluate(expression)),
    // eslint-disable-next-line no-regex-spaces -- the YAML-indent matcher stays byte-for-byte as written
    cancel: evaluate(/^  cancel-in-progress: \$\{\{\s*(.*?)\s*\}\}$/m.exec(block)?.[1]),
  };
}

function pullRequestEvent({ number = 24, workflow = 'CI' } = {}) {
  return {
    workflow,
    repository: 'owner/console',
    event_name: 'pull_request',
    event: { pull_request: { number } },
    ref: `refs/pull/${number}/merge`,
  };
}

function exactMainCall() {
  // GitHub reads a missing pull request number as null; the vm needs the empty object.
  return { workflow: 'Deploy', repository: 'owner/console', event_name: 'push', event: { pull_request: {} }, ref: 'refs/heads/main' };
}

test('CI runs once per pull request commit and for exact-SHA calls, never for branch pushes', () => {
  const workflow = load(ci);
  // js-yaml reads the bare `on:` key as the boolean true.
  assert.deepEqual(Object.keys(workflow.on ?? workflow[true]).sort(), ['pull_request', 'workflow_call']);
  assert.equal(workflow.jobs['select-candidate'], undefined, 'no push run remains to deduplicate');
  // #530: verify waits for its three verification jobs and always reports; those
  // start at once, with no condition, for every pull request and exact-SHA call.
  assert.deepEqual([workflow.jobs.verify.needs].flat().sort(), ['verify-core', 'verify-large-text', 'verify-ticker']);
  assert.equal(workflow.jobs.verify.if, '${{ always() }}');
  for (const job of ['verify-core', 'verify-large-text', 'verify-ticker']) {
    assert.equal(workflow.jobs[job].needs, undefined, job);
    assert.equal(workflow.jobs[job].if, undefined, job);
  }
  // Deploy granted pull-request reads only for the removed selector's PR lookup.
  assert.deepEqual(load(deploy).permissions, { actions: 'read', contents: 'read' });
});

test('a new pull request commit cancels only its own pull request run and never exact-main verification', () => {
  const first = concurrencyFor(pullRequestEvent());
  assert.equal(first.cancel, true);
  assert.equal(concurrencyFor(pullRequestEvent()).group, first.group);
  assert.notEqual(concurrencyFor(pullRequestEvent({ number: 25 })).group, first.group);
  const main = concurrencyFor(exactMainCall());
  assert.notEqual(main.group, first.group);
  assert.equal(main.cancel, false);
});

test('the named proof preflight runs only its maintained source contracts', () => {
  // PT2B Capybara population-alert binding and PT2C Station source reinspection
  // join the always-on preflight; the reinspection suite evaluates browser
  // modules through vm.SourceTextModule, which needs --experimental-vm-modules.
  // #530: the native runners' dice-precondition retry and its miss-or-failure rules join it,
  // so a change that turns a failed claim into a retried miss fails CI.
  // #530 (0.6.1): the native runner checks and the shared heavy-run command join it too.
  // #691 (0.6.4, risk review R3-N3): the 691 render's source checks join it, so CI runs them.
  // #692 (0.6.4 lane 3, risk review R2-N3): so do the 692 render's coverage and reload-noise checks.
  // #530 (0.6.4 lane 5, review F1): so do the shared runner-cleanup rule and the reconnect harness's receipt stamp.
  assert.equal(packageJson.scripts['test:proof-preflight'],
    'node scripts/proof-test-invocation.mjs -- node --experimental-vm-modules --test scripts/qualification/pc11-contract-preflight.test.mjs scripts/proof-tooling-ci.test.mjs scripts/pc10-role-entry-typecheck.test.mjs scripts/proof-tooling-browser-lifecycle.test.mjs scripts/proof-test-invocation.test.mjs scripts/proofs-affected.test.mjs scripts/dev-clock-fixture.test.mjs scripts/pc10-source-population-alert-consumer.test.mjs scripts/test-pc10-combat-choice-readiness.mjs scripts/test-pc10-combat-single-server-reinspection.mjs scripts/dice-precondition-retry.test.mjs scripts/runner-dice-preconditions.test.mjs scripts/pc09-aftermath-proof.test.mjs scripts/native-runner-checks.test.mjs scripts/heavy-run.test.mjs scripts/prompt-691-render-refusals.test.mjs scripts/prompt-692-render-coverage.test.mjs scripts/proof-teardown.test.mjs scripts/pc10-3-reconnect-harness.test.mjs');
});

test('tooling and shared UI selector risks use the existing unit gate and bounded browser smoke', () => {
  const profile = classifyRiskGates([
    '.github/workflows/ci.yml',
    'package.json',
    'src/components/FleetAlertControl.tsx',
    'src/routes/ShipConsoleNavigation.test.tsx',
    'scripts/proof-tooling-redalert.browser.test.mjs',
    'scripts/qualification/pc11-live-base-contract.test.mjs',
  ]);
  assert.equal(profile.unit, true);

  const unitName = ci.indexOf('- name: Unit tests');
  const installName = ci.indexOf('- name: Install Playwright Chromium for proof-tool browser smoke');
  const browserName = ci.indexOf('- name: Fleetwide Red Alert selector browser smoke');
  const typographyInstallName = ci.indexOf('- name: Install rendered typography browser');
  assert.ok(unitName >= 0 && unitName < installName && browserName > typographyInstallName && typographyInstallName > installName,
    'the proof smoke must follow an available Playwright Chromium installation');
  assert.match(ci.slice(unitName, installName), /if: steps\.change_scope\.outputs\.unit == 'true'[\s\S]*?npm run test:unit/);
  assert.match(ci.slice(installName, browserName), /if: steps\.change_scope\.outputs\.unit == 'true' && steps\.change_scope\.outputs\.typography != 'true'/);
  assert.match(ci.slice(installName, browserName), /npx playwright install --with-deps chromium/);
  assert.match(ci.slice(browserName), /if: steps\.change_scope\.outputs\.unit == 'true'[\s\S]*?npm run test:proof-redalert-browser/);
});

test('the cheap proof preflight always runs and exact-head unit risk remains threaded through deployment CI', () => {
  const installRoot = ci.indexOf('- name: Install locked root dependencies for release contracts');
  const preflight = ci.indexOf('- name: Bounded proof-tool contract preflight');
  assert.ok(preflight > installRoot, 'the preflight must run after locked root dependencies install');
  assert.match(ci.slice(preflight), /run: npm run test:proof-preflight/);
  assert.match(ci, /unit_required:[\s\S]*?type: boolean/);
  assert.match(ci, /run_unit=\$UNIT_REQUIRED[\s\S]*?echo "unit=\$run_unit"/);
  assert.match(deploy, /unit_required: \$\{\{ steps\.targets\.outputs\.unit \}\}/);
  assert.match(deploy, /unit_required: \$\{\{ needs\.determine-targets\.outputs\.unit_required == 'true' \}\}/);
});

test('the retained PT2A Base, PT2B Capybara and PT2C Station consumer checks run in the verify-core job', () => {
  assert.equal(packageJson.scripts['test:pc10-base-proofs'],
    'node --test scripts/test-pc10-mutiny-recovery-contract.mjs scripts/test-pc10-election-role-entry-contract.mjs scripts/test-pc10-base-post-combat-runner-contract.mjs scripts/test-pc10-source-alert-original-gm-receipt-contract.mjs');
  // The mounted PT2B population-alert and PT2C endgame Continue consumers share
  // the PT2A browser step, so the workflow needs no new step.
  // #530 (0.6.4 lane 5, review F1): the render alert helper's browser checks share it too.
  assert.equal(packageJson.scripts['test:pc10-base-proofs:browser'],
    'node --test --test-concurrency=1 scripts/pc10-election-gm-navigation.browser.test.mjs scripts/pc10-base-maintenance-readiness.browser.test.mjs scripts/pc10-base-research-readiness.browser.test.mjs scripts/pc10-source-population-alert-consumer.browser.test.mjs scripts/pc10-endgame-continue-consumer.browser.test.mjs scripts/render-alerts.browser.test.mjs');

  const workflow = load(ci);
  const steps = workflow.jobs['verify-core'].steps;
  const index = name => steps.findIndex(step => step.name === name);
  const preflight = index('Bounded proof-tool contract preflight');
  const contracts = index('PT2A Base consumer contracts');
  assert.ok(preflight >= 0 && contracts > preflight, 'the contracts run with the always-on preflight');
  assert.equal(steps[contracts].run, 'npm run test:pc10-base-proofs');
  assert.equal(steps[contracts].if, undefined);

  const smoke = index('Fleetwide Red Alert selector browser smoke');
  const browser = index('PT2A Base consumer browser checks');
  assert.ok(smoke >= 0 && browser > smoke, 'the browser checks follow an available Playwright Chromium installation');
  assert.equal(steps[browser].if, "steps.change_scope.outputs.unit == 'true'");
  assert.equal(steps[browser].run, 'npm run test:pc10-base-proofs:browser');
});

// #625 (0.6.4 lane 5, review F3): the PC10.1 native proofs ran only when a Functions file changed, so a
// change to one of their runners, the scripts those import, the emulator helpers, the rules their
// emulator loads, or the package and workflow files that name them landed without running them.
test('a change to the PC10.1 runners or anything they run on runs the PC10.1 proofs without a Functions deploy', async () => {
  const { PC10_1_NATIVE_FILES } = await import('./risk-gates.mjs');
  const { buildCohort } = await import('./local-ci-handoff.mjs');
  for (const files of [
    ['scripts/test-pc10-1-candidate-discovery.emulator.mjs'],
    ['scripts/test-pc10-scientist-fieldwork.emulator.mjs'],
    ['scripts/proof-teardown.mjs'],
    ['scripts/run-emulator-command.mjs', 'scripts/emulator-slots.js'],
    ['scripts/configure-emulator-slot.mjs'],
    ['package.json'],
    ['.github/workflows/ci.yml'],
    ['firestore.rules'],
  ]) {
    const profile = classifyRiskGates(files);
    assert.equal(profile.pc10Native, true, `${files.join(', ')} runs the PC10.1 proofs`);
    assert.equal(profile.functions, false, `${files.join(', ')} selects no Functions gate or deploy`);
    assert.equal(profile.functionsInstall, true, `${files.join(', ')} installs the Functions dependencies the proofs build`);
    const labels = buildCohort(profile, 'darwin').map(({ label }) => label);
    assert.ok(labels.includes('Build functions') && labels.includes('PC10.1 native emulator proofs'),
      `the local cohort for ${files.join(', ')} builds Functions and runs the PC10.1 proofs`);
  }
  // CI risk review N6: each non-script entry of the list runs the proofs on its own (a lockfile-only
  // dependency bump or an index-only change included), and a version-only package bump does not.
  for (const file of PC10_1_NATIVE_FILES.filter((path) => !path.startsWith('scripts/'))) {
    assert.equal(classifyRiskGates([file]).pc10Native, true, `${file} alone runs the PC10.1 proofs`);
  }
  assert.ok(PC10_1_NATIVE_FILES.includes('package-lock.json') && PC10_1_NATIVE_FILES.includes('firestore.indexes.json'));
  assert.equal(classifyRiskGates(['package.json', 'package-lock.json'], { versionMetadataOnly: true }).pc10Native, false,
    'a version-only package bump names no proof input');
  assert.equal(classifyRiskGates(['README.md']).pc10Native, false);
  assert.equal(classifyRiskGates(['src/components/FleetAlertControl.tsx']).pc10Native, false);
  assert.equal(classifyRiskGates(['functions/src/index.ts']).pc10Native, true);

  // The list keeps up with what the three runners import, at any depth, inside scripts/.
  const { readFileSync, existsSync } = await import('node:fs');
  const { dirname, join, normalize } = await import('node:path');
  const seen = new Set();
  const pending = ['scripts/test-pc10-scientist-fieldwork.emulator.mjs', 'scripts/test-pc10-1-candidate-discovery.emulator.mjs',
    'scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs'];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || !existsSync(resolve(root, file))) continue;
    seen.add(file);
    for (const [, specifier] of readFileSync(resolve(root, file), 'utf8')
      .matchAll(/(?:from|import\(|require\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const path = normalize(join(dirname(file), specifier));
      if (path.startsWith('scripts/')) pending.push(path);
    }
  }
  assert.deepEqual([...seen].filter((file) => !PC10_1_NATIVE_FILES.includes(file)), [],
    'every script the PC10.1 runners import is in the list');

  const steps = load(ci).jobs['verify-core'].steps;
  const named = (name) => steps.find((step) => step.name === name);
  assert.match(named('PC10.1 native emulator proofs').if, /steps\.change_scope\.outputs\.pc10_native == 'true'/);
  assert.match(named('Build functions').if, /steps\.change_scope\.outputs\.pc10_native == 'true'/);
  const java = steps.find((step) => String(step.uses ?? '').startsWith('actions/setup-java'));
  assert.match(java.if, /steps\.change_scope\.outputs\.pc10_native == 'true'/);
});
