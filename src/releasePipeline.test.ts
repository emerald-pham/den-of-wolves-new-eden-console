import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import {
  applyReleaseFragment,
  nextReleaseVersion,
  prepareReleaseFragmentFile,
} from '../scripts/coordination-throughput.mjs';
import {
  ALL_DEPLOYMENT_TARGETS,
  classifyChangedFiles,
  deploymentSelector,
  formatGitHubOutputs,
} from '../scripts/deployment-targets.mjs';
import {
  captureFunctionRevisions,
  readSitePasswordHash,
  verifyBuiltSiteGate,
  verifyDeployment,
} from '../scripts/verify-deployment.mjs';
import { SITE_PASSWORD_SHA256 } from './lib/siteAccess';
import { classifyDeploymentRange } from '../scripts/deployment-targets.mjs';

const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8');
const yaml = createRequire(import.meta.url)('js-yaml') as { load: (source: string) => unknown };
interface CiStep {
  name?: string; id?: string; if?: string; run?: string; uses?: string;
  env?: Record<string, string>; with?: Record<string, unknown>;
}
interface CiJob {
  needs?: string | string[]; if?: string; 'timeout-minutes'?: number;
  outputs?: Record<string, string>; steps?: CiStep[];
}
const ciJobs = (yaml.load(ci) as { jobs: Record<string, CiJob> }).jobs;
const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  scripts: Record<string, string>;
};
const emulatorCommand = readFileSync('scripts/run-emulator-command.mjs', 'utf8');
const configureEmulatorCommand = readFileSync('scripts/configure-emulator-slot.mjs', 'utf8');
const firestoreIndexes = JSON.parse(readFileSync('firestore.indexes.json', 'utf8')) as {
  fieldOverrides: Array<{
    collectionGroup: string;
    fieldPath: string;
    ttl?: boolean;
    indexes: unknown[];
  }>;
};
const FIREBASE_CLI = 'firebase-tools@15.29.0';
const execFileAsync = promisify(execFile);

it('runs automatic branch closeout safeguards in every CI verification', () => {
  expect(packageJson.scripts['branches:cleanup']).toBe('node scripts/branch-cleanup.mjs');
  expect(packageJson.scripts['task:closeout']).toBe('node scripts/branch-cleanup.mjs --apply');
  expect(packageJson.scripts['test:branch-cleanup']).toBe('node --test scripts/branch-cleanup.test.mjs');
  const install = ci.indexOf('- name: Install locked root dependencies for release contracts');
  const cleanup = ci.indexOf('- name: Branch cleanup safeguards');
  const section = ci.slice(cleanup, ci.indexOf('\n      - name:', cleanup + 1));
  expect(cleanup).toBeGreaterThan(install);
  expect(section).toContain('run: npm run test:branch-cleanup');
  expect(section).not.toMatch(/\bif:/);
});

it('classifies changed files into affected deployment surfaces', () => {
  expect(classifyChangedFiles(['src/routes/Landing.tsx']).targets).toEqual(['hosting']);
  expect(classifyChangedFiles(['firestore.rules']).targets).toEqual(['firestore']);
  expect(classifyChangedFiles(['functions/src/index.ts']).targets).toEqual(['functions']);
  expect(classifyChangedFiles(['firebase.json']).targets).toEqual([...ALL_DEPLOYMENT_TARGETS]);
  expect(classifyChangedFiles(['src/routes/Landing.tsx', 'functions/src/index.ts']).targets)
    .toEqual(['hosting', 'functions']);
  expect(classifyChangedFiles(['src/routes/Landing.tsx']).riskGates)
    .toMatchObject({ ticker: true, font: true, webBuild: true });
  expect(classifyChangedFiles(['functions/src/index.ts']).riskGates)
    .toMatchObject({ ticker: false, font: false, functions: true });
});

it('selects the Endeavour field-upgrade callable for its authority and event-redaction helpers', () => {
  const callable = (name: string) => `export const ${name} = onCall(async () => {\n  return true;\n});\n`;
  const beforeIndex = callable('existingCallable');
  const afterIndex = `${beforeIndex}${callable('upgradeEndeavourFieldTargets')}`;
  const beforeRedaction = `const MEMBER_EVENT_FIELDS = {\n  'existing': ['type'],\n};\nconst MEMBER_ENVELOPE_FIELDS = ['actorUid', 'actorRoleId'];\nconst MEMBER_ENVELOPE_FIELDS_BY_TYPE = {\n  'existing': ['public'],\n};\n`;
  const afterRedaction = beforeRedaction
    .replace("  'existing': ['type'],\n", `  'existing': ['type'],\n${"  'endeavour-field-upgrade': ['shuttleId', 'targets'],\n"}`)
    .replace("  'existing': ['public'],\n", `  'existing': ['public'],\n  'endeavour-field-upgrade': MEMBER_ENVELOPE_FIELDS.filter((field) =>\n    field !== 'actorUid' && field !== 'actorRoleId'),\n`);
  const selected = deploymentSelector({
    before: 'base', after: 'candidate', targets: ['functions'],
    files: [
      'functions/src/index.ts',
      'functions/src/endeavourFieldUpgrades.ts',
      'functions/src/eventRedaction.ts',
    ],
    sourceAtRevision: (revision, file) => {
      if (file === 'functions/src/index.ts') return revision === 'base' ? beforeIndex : afterIndex;
      return revision === 'base' ? beforeRedaction : afterRedaction;
    },
    isAncestor: () => false,
  });

  expect(selected).toBe('hosting,functions:upgradeEndeavourFieldTargets');
});

it('fails closed when the deployment baseline is unknown', () => {
  expect(() => deploymentSelector({
    targets: ['functions'], files: ['functions/src/index.ts'],
  })).toThrow('known successful deployment baseline');
});
it('classifies the cumulative range from the last successful deployment', () => {
  // A queued main run must include every surface changed since the deployed
  // SHA, not only the latest push's event.before..event.after range.
  const result = classifyChangedFiles([
    'functions/src/index.ts',
    'firestore.rules',
  ]);

  expect(result.targets).toEqual(['firestore', 'functions']);
});

it('separates cumulative deployment targets from already-passed verification risk', () => {
  const result = classifyDeploymentRange({
    before: 'deployed-sha',
    verificationBefore: 'verified-sha',
    after: 'current-main-tip',
    currentMainTip: 'current-main-tip',
    changedFiles: ['scripts/test-fleet-ticker-browser.mjs', 'docs/release.md'],
    verificationChangedFiles: ['docs/release.md'],
    isAncestor: () => true,
  });

  expect(result.targets).toEqual([]);
  expect(result.verificationBaselineAncestry).toBe(true);
  expect(result.riskGates).toMatchObject({
    rootInstall: false,
    unit: false,
    ticker: false,
    render: false,
  });
});

it('fails closed when the independent verification baseline is missing or unrelated', () => {
  for (const verificationBefore of ['', 'unrelated-verified-sha']) {
    const result = classifyDeploymentRange({
      before: 'deployed-sha',
      verificationBefore,
      after: 'current-main-tip',
      currentMainTip: 'current-main-tip',
      changedFiles: ['docs/release.md'],
      verificationChangedFiles: ['docs/release.md'],
      isAncestor: (ancestor: string) => ancestor !== 'unrelated-verified-sha',
    });

    expect(result.targets).toEqual([]);
    expect(result.verificationBaselineAncestry).toBe(false);
    expect(result.riskGates).toMatchObject({
      rootInstall: true,
      unit: true,
      functions: true,
      firestore: true,
      ticker: true,
      render: true,
    });
  }
});

it('keeps exact Hosting builds while selecting unit and bundle checks by risk', () => {
  expect(ci).toContain('run_unit=$UNIT_REQUIRED');
  expect(ci).toContain('run_web_build=$has_hosting');
  expect(ci).toContain('run_bundle=$BUNDLE_REQUIRED');
  expect(ci).not.toContain('run_unit=$has_hosting');
  expect(ci).not.toContain('run_bundle=$has_hosting');
});

it('keeps a real server release out of web gates when package files only bump version', async () => {
  const repositoryDirectory = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-release-risk-'));
  const git = (args: string[]) => execFileAsync('git', args, {
    cwd: repositoryDirectory,
    encoding: 'utf8',
  });
  try {
    await git(['init', '--quiet', '--initial-branch=main']);
    await git(['config', 'user.email', 'ci@example.test']);
    await git(['config', 'user.name', 'CI']);
    await mkdir(resolve(repositoryDirectory, 'src'), { recursive: true });
    await mkdir(resolve(repositoryDirectory, 'functions', 'src'), { recursive: true });
    await mkdir(resolve(repositoryDirectory, 'docs'), { recursive: true });
    await writeFile(resolve(repositoryDirectory, 'package.json'), JSON.stringify({
      name: 'console', version: '0.4.90', dependencies: { react: '1' },
    }));
    await writeFile(resolve(repositoryDirectory, 'package-lock.json'), JSON.stringify({
      name: 'console', version: '0.4.90', lockfileVersion: 3,
      packages: { '': { name: 'console', version: '0.4.90', dependencies: { react: '1' } } },
    }));
    await writeFile(resolve(repositoryDirectory, 'src/changelog.ts'), 'export const version = "0.4.90";\n');
    await writeFile(resolve(repositoryDirectory, 'functions', 'src', 'index.ts'), "export const value = onCall(async () => { return 1; });\n");
    await writeFile(resolve(repositoryDirectory, 'docs', 'implementation-prompts.json'), '{}\n');
    await git(['add', '.']);
    await git(['commit', '--quiet', '-m', 'baseline']);
    const before = await runGit(repositoryDirectory, ['rev-parse', 'HEAD']);
    const packageDocument = JSON.parse(await readFile(resolve(repositoryDirectory, 'package.json'), 'utf8'));
    packageDocument.version = '0.4.91';
    await writeFile(resolve(repositoryDirectory, 'package.json'), JSON.stringify(packageDocument));
    const lockDocument = JSON.parse(await readFile(resolve(repositoryDirectory, 'package-lock.json'), 'utf8'));
    lockDocument.version = '0.4.91';
    lockDocument.packages[''].version = '0.4.91';
    await writeFile(resolve(repositoryDirectory, 'package-lock.json'), JSON.stringify(lockDocument));
    await writeFile(resolve(repositoryDirectory, 'src/changelog.ts'), 'export const version = "0.4.91";\n');
    await writeFile(resolve(repositoryDirectory, 'functions', 'src', 'index.ts'), "export const value = onCall(async () => { return 2; });\n");
    await writeFile(resolve(repositoryDirectory, 'docs', 'implementation-prompts.json'), '{"done":true}\n');
    await git(['add', '.']);
    await git(['commit', '--quiet', '-m', 'release']);
    const after = await runGit(repositoryDirectory, ['rev-parse', 'HEAD']);

    const result = classifyDeploymentRange({
      before,
      after,
      currentMainTip: after,
      isAncestor: () => true,
      cwd: repositoryDirectory,
    });
    expect(result.targets).toEqual(['hosting', 'functions']);
    expect(result.riskGates).toMatchObject({
      functions: true,
      webBuild: true,
      unit: false,
      bundle: false,
      ticker: false,
      font: false,
    });
  } finally {
    await rm(repositoryDirectory, { recursive: true, force: true });
  }
});

it('skips proven documentation, test, and tooling-only changes', () => {
  const result = classifyChangedFiles([
    'README.md',
    'docs/ci-deploy-setup.md',
    'docs/implementation-prompts.json',
    'src/routes/Landing.test.tsx',
    'functions/src/index.test.ts',
    'scripts/deployment-targets.mjs',
    '.githooks/commit-msg',
    '.github/workflows/ci.yml',
  ]);

  expect(result.targets).toEqual([]);
  expect(result.unknownFiles).toEqual([]);
  expect(formatGitHubOutputs(result)).toContain('has_targets=false');
});

// #530 (0.6.3 security review N11): the copy guard's configuration is read only
// by scripts/player-copy-contract.mjs and its tests; no deployed surface loads it.
it('selects no Firebase surface for a range that changes only the copy-guard configuration', () => {
  const result = classifyChangedFiles(['config/player-copy-contract.json']);

  expect(result.targets).toEqual([]);
  expect(result.unknownFiles).toEqual([]);
  expect(formatGitHubOutputs(result)).toContain('has_targets=false');
  // Verification still runs the guard: the unit gate holds its test.
  expect(result.riskGates.unit).toBe(true);
});

it('runs render verification for the known performance budget without selecting Firebase surfaces', () => {
  const result = classifyChangedFiles(['config/render-performance-baseline.json']);

  expect(result.targets).toEqual([]);
  expect(result.unknownFiles).toEqual([]);
  expect(result.riskGates).toMatchObject({ render: true, webBuild: true });
});

it('fails closed to all surfaces for an unknown changed file', () => {
  const result = classifyChangedFiles(['.env.production']);

  expect(result.targets).toEqual([...ALL_DEPLOYMENT_TARGETS]);
  expect(result.unknownFiles).toEqual(['.env.production']);
});

it('treats manual deployment as an explicit all-surface request', () => {
  expect(classifyChangedFiles([], { manual: true }).targets).toEqual([...ALL_DEPLOYMENT_TARGETS]);
});

it('waits for the expected Hosting version to propagate without accepting the old release', async () => {
  vi.useFakeTimers();
  try {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ version: '0.3.83' }) })
      .mockResolvedValue({ ok: true, json: async () => ({ version: '0.3.85' }) });
    const check = verifyDeployment({
      targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85', fetchImpl,
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(check).resolves.toEqual({ hosting: true, functions: false, firestore: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenLastCalledWith('https://example.web.app/build-version.json', { cache: 'no-store' });
  } finally {
    vi.useRealTimers();
  }
});

it('still rejects a persistently wrong Hosting version after bounded retries', async () => {
  vi.useFakeTimers();
  try {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '0.3.83' }) });
    const check = expect(verifyDeployment({
      targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85', fetchImpl,
    })).rejects.toThrow('Hosting version 0.3.83 does not match expected 0.3.85.');
    await vi.advanceTimersByTimeAsync(30000);
    await check;
    expect(fetchImpl).toHaveBeenCalledTimes(7);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('retries a transient Hosting status within the propagation budget, then fails with it', async () => {
  vi.useFakeTimers();
  try {
    for (const status of [503, 429]) {
      const recovering = vi.fn()
        .mockResolvedValueOnce({ ok: false, status, json: async () => ({}) })
        .mockResolvedValue({ ok: true, status: 200, json: async () => ({ version: '0.3.85' }) });
      const recovered = verifyDeployment({ targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85', fetchImpl: recovering });
      await vi.advanceTimersByTimeAsync(5000);
      await expect(recovered).resolves.toEqual({ hosting: true, functions: false, firestore: false });
      expect(recovering).toHaveBeenCalledTimes(2);
    }

    const down = vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => ({}) });
    const exhausted = expect(verifyDeployment({ targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85', fetchImpl: down }))
      .rejects.toThrow('Hosting build-version check returned HTTP 502.');
    await vi.advanceTimersByTimeAsync(30000);
    await exhausted;
    expect(down).toHaveBeenCalledTimes(7);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('fails at once on a Hosting status that waiting cannot fix', async () => {
  const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
  await expect(verifyDeployment({ targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85', fetchImpl }))
    .rejects.toThrow('Hosting build-version check returned HTTP 404.');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

// A fake hash, so these tests never depend on the configured site password.
const GATE_TEST_HASH = '0123456789abcdef'.repeat(4);
const LIVE_NOINDEX = 'noindex, nofollow, noarchive';
const GATED_ROOT_HTML = '<script type="module" src="/assets/index-A1b2.js"></script>'
  + '<link rel="modulepreload" crossorigin href="/assets/siteAccess-C3d4_e.js">';

interface FakeHostingPage {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

function fakeGatedSite(overrides: Record<string, FakeHostingPage> = {}, hash = GATE_TEST_HASH) {
  const pages: Record<string, FakeHostingPage> = {
    '/build-version.json': { body: JSON.stringify({ version: '0.3.85' }) },
    '/': {
      headers: { 'cache-control': 'no-cache', 'x-robots-tag': LIVE_NOINDEX },
      body: GATED_ROOT_HTML,
    },
    '/casting': {
      headers: { 'cache-control': 'no-store', 'x-robots-tag': LIVE_NOINDEX },
      body: '<link rel="modulepreload" crossorigin href="/assets/siteAccess-C3d4_e.js">',
    },
    '/assets/siteAccess-C3d4_e.js': { body: `const t="${hash}";export{t as S};` },
    ...overrides,
  };
  return pages;
}

function fakeHostingFetch(...attempts: Array<Record<string, FakeHostingPage>>) {
  const requested: string[] = [];
  let round = 0;
  const fetchImpl = vi.fn(async (input: string) => {
    const path = new URL(input).pathname;
    requested.push(path);
    // Each read of `/` after the first starts the next site snapshot.
    if (path === '/' && requested.filter((entry) => entry === '/').length > 1) {
      round = Math.min(round + 1, attempts.length - 1);
    }
    const page = attempts[round]?.[path];
    const status = page?.status ?? (page ? 200 : 404);
    const body = page?.body ?? '';
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(page?.headers ?? {}),
      json: async () => JSON.parse(body) as unknown,
      text: async () => body,
    };
  });
  return { fetchImpl, requested };
}

it('proves the site password gate and noindex headers after a Hosting deploy', async () => {
  const { fetchImpl, requested } = fakeHostingFetch(fakeGatedSite());

  await expect(verifyDeployment({
    targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85',
    expectedSitePasswordHash: GATE_TEST_HASH, fetchImpl,
  })).resolves.toEqual({ hosting: true, functions: false, firestore: false });

  expect(requested).toEqual(expect.arrayContaining(['/', '/casting', '/assets/siteAccess-C3d4_e.js']));
  expect(requested).not.toContain('/casting.html');
});

it.each([
  ['/ has no noindex header', { '/': { headers: { 'cache-control': 'no-cache' }, body: GATED_ROOT_HTML } },
    'Hosting / is missing X-Robots-Tag: noindex.'],
  ['/casting has no noindex header', { '/casting': { headers: { 'cache-control': 'no-store', 'x-robots-tag': 'nofollow' } } },
    'Hosting /casting is missing X-Robots-Tag: noindex.'],
  ['/ is cached', {
    '/': { headers: { 'cache-control': 'public, max-age=3600', 'x-robots-tag': LIVE_NOINDEX }, body: GATED_ROOT_HTML },
  }, 'Hosting / is missing Cache-Control: no-cache.'],
  ['/ loads no site-access code', {
    '/': { headers: { 'cache-control': 'no-cache', 'x-robots-tag': LIVE_NOINDEX }, body: '<script src="/assets/index-A1b2.js"></script>' },
  }, 'Hosting / references no site-access code.'],
  ['the site-access code carries another hash', fakeGatedSite({}, 'f'.repeat(64)),
    'Deployed site-access code does not carry the configured site-password hash.'],
])('fails deployment verification when %s, after bounded retries', async (_case, overrides, message) => {
  vi.useFakeTimers();
  try {
    const { fetchImpl } = fakeHostingFetch(fakeGatedSite(overrides));
    const check = expect(verifyDeployment({
      targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85',
      expectedSitePasswordHash: GATE_TEST_HASH, fetchImpl,
    })).rejects.toThrow(message);
    await vi.advanceTimersByTimeAsync(30000);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('waits for the gate headers to propagate before failing', async () => {
  vi.useFakeTimers();
  try {
    const stale = fakeGatedSite({ '/casting': { headers: {}, body: '' } });
    const { fetchImpl } = fakeHostingFetch(stale, fakeGatedSite());
    const check = verifyDeployment({
      targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85',
      expectedSitePasswordHash: GATE_TEST_HASH, fetchImpl,
    });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(check).resolves.toEqual({ hosting: true, functions: false, firestore: false });
  } finally {
    vi.useRealTimers();
  }
});

it('retries a transient status from a site gate page, and fails at once on a missing one', async () => {
  vi.useFakeTimers();
  try {
    const { fetchImpl } = fakeHostingFetch(fakeGatedSite({ '/casting': { status: 503 } }), fakeGatedSite());
    const recovered = verifyDeployment({
      targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85',
      expectedSitePasswordHash: GATE_TEST_HASH, fetchImpl,
    });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(recovered).resolves.toEqual({ hosting: true, functions: false, firestore: false });
  } finally {
    vi.useRealTimers();
  }

  const { fetchImpl: missing, requested } = fakeHostingFetch(fakeGatedSite({ '/casting': { status: 404 } }));
  await expect(verifyDeployment({
    targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85',
    expectedSitePasswordHash: GATE_TEST_HASH, fetchImpl: missing,
  })).rejects.toThrow('Hosting /casting returned HTTP 404.');
  expect(requested.filter((path) => path === '/casting')).toHaveLength(1);
});

it('reads the expected site-password hash from the site-access source', () => {
  expect(readSitePasswordHash(readFileSync('src/lib/siteAccess.ts', 'utf8'))).toBe(SITE_PASSWORD_SHA256);
  expect(() => readSitePasswordHash('export const SITE_PASSWORD_SHA256 = PLACEHOLDER;'))
    .toThrow('src/lib/siteAccess.ts does not declare a SHA-256 SITE_PASSWORD_SHA256.');
});

it('runs the site gate checks from the Deploy verification command after Hosting deploys', async () => {
  const pages = fakeGatedSite({ '/build-version.json': { body: JSON.stringify({ version: packageVersion() }) } },
    SITE_PASSWORD_SHA256);
  const requested: string[] = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    requested.push(path);
    const page = pages[path];
    response.writeHead(page ? 200 : 404, page?.headers ?? {});
    response.end(page?.body ?? '');
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  try {
    const { port } = server.address() as AddressInfo;
    const { stdout } = await execFileAsync(process.execPath, [
      'scripts/verify-deployment.mjs', '--targets', 'hosting', '--project', 'example',
      '--version', packageVersion(), '--hosting-url', `http://127.0.0.1:${port}`,
    ], { encoding: 'utf8' });
    expect(stdout).toContain('Deployment verification passed.');
    expect(requested).toEqual(expect.arrayContaining(['/', '/casting', '/assets/siteAccess-C3d4_e.js']));
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }

  const deployStep = deploy.indexOf('      - name: Deploy affected Firebase surfaces');
  const verifyStep = deploy.indexOf('      - name: Verify deployed surfaces');
  expect(deployStep).toBeGreaterThan(-1);
  expect(verifyStep).toBeGreaterThan(deployStep);
  expect(deploy.slice(verifyStep)).toContain('--targets "$DEPLOY_TARGETS"');
});

it('requires /casting as well as / to load the site-access code', async () => {
  vi.useFakeTimers();
  try {
    const { fetchImpl } = fakeHostingFetch(fakeGatedSite({
      '/casting': { headers: { 'cache-control': 'no-store', 'x-robots-tag': LIVE_NOINDEX }, body: '<main></main>' },
    }));
    const check = expect(verifyDeployment({
      targets: 'hosting', projectId: 'example', expectedVersion: '0.3.85',
      expectedSitePasswordHash: GATE_TEST_HASH, fetchImpl,
    })).rejects.toThrow('Hosting /casting references no site-access code.');
    await vi.advanceTimersByTimeAsync(30000);
    await check;
  } finally {
    vi.useRealTimers();
  }
});

async function builtSite(pages: Record<string, string>) {
  const directory = await mkdtemp(resolve(tmpdir(), 'dow-built-site-'));
  for (const [path, body] of Object.entries(pages)) {
    await mkdir(resolve(directory, path, '..'), { recursive: true });
    await writeFile(resolve(directory, path), body);
  }
  return directory;
}

const BUILT_CHUNK = 'assets/siteAccess-Zx9_q-1.js';
const BUILT_REFERENCE = `<link rel="modulepreload" crossorigin href="/${BUILT_CHUNK}">`;

it('checks the built site gate from dist with the Hosting headers firebase.json serves', async () => {
  const good = {
    'index.html': `<script type="module" src="/assets/index-A1b2.js"></script>${BUILT_REFERENCE}`,
    'casting/index.html': BUILT_REFERENCE,
    [BUILT_CHUNK]: `const t="${GATE_TEST_HASH}";export{t as S};`,
  };
  const passing = await builtSite(good);
  const castingUngated = await builtSite({ ...good, 'casting/index.html': '<main></main>' });
  const wrongHash = await builtSite({ ...good, [BUILT_CHUNK]: `const t="${'f'.repeat(64)}";` });
  try {
    await expect(verifyBuiltSiteGate({ distDirectory: passing, expectedSitePasswordHash: GATE_TEST_HASH }))
      .resolves.toBeUndefined();
    await expect(verifyBuiltSiteGate({ distDirectory: castingUngated, expectedSitePasswordHash: GATE_TEST_HASH }))
      .rejects.toThrow('Hosting /casting references no site-access code.');
    await expect(verifyBuiltSiteGate({ distDirectory: wrongHash, expectedSitePasswordHash: GATE_TEST_HASH }))
      .rejects.toThrow('Deployed site-access code does not carry the configured site-password hash.');
  } finally {
    await Promise.all([passing, castingUngated, wrongHash].map((directory) => rm(directory, { recursive: true, force: true })));
  }
});

it('runs the built site gate check against the web build in CI before the build is uploaded', () => {
  const build = ci.indexOf('      - name: Build web\n');
  const gate = ci.indexOf('      - name: Check built site-access gate\n');
  const upload = ci.indexOf('      - name: Upload web build artifact\n');
  expect(build).toBeGreaterThan(-1);
  expect(gate).toBeGreaterThan(build);
  expect(upload).toBeGreaterThan(gate);
  const step = ci.slice(gate, ci.indexOf('\n      - ', gate + 1));
  expect(step).toContain("if: steps.change_scope.outputs.web_build == 'true'");
  expect(step).toContain('run: node scripts/verify-deployment.mjs --built-dist dist');
});

function packageVersion() {
  return (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
}

it('verifies Hosting and public Functions through injected production adapters', async () => {
  const commands: string[][] = [];
  const result = await verifyDeployment({
    targets: [...ALL_DEPLOYMENT_TARGETS],
    projectId: 'dow-new-eden-console',
    expectedVersion: '0.3.26',
    hostingUrl: 'https://dow-new-eden-console.web.app',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ version: '0.3.26' }),
    }),
    runCommand: async (_command, args) => {
      commands.push([...args]);
      if (args[1] === 'list') {
        return JSON.stringify([
          {
            name: 'triggerDradisContact',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/trigger-dradis-contact',
            },
          },
          {
            name: 'startSinglePlayerDemo',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo',
            },
          },
          {
            name: 'repairConsolesFromBlacksmith',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/repair-consoles-from-blacksmith',
            },
          },
          {
            name: 'upgradeEndeavourFieldTargets',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
            },
          },
        ]);
      }
      if (args[0] === 'firestore') {
        return JSON.stringify({
          name: 'projects/dow-new-eden-console/databases/(default)',
          type: 'FIRESTORE_NATIVE',
        });
      }
      return JSON.stringify({
        bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }],
      });
    },
  });

  expect(result).toEqual({ hosting: true, firestore: true, functions: true });
  expect(commands).toEqual(expect.arrayContaining([
    expect.arrayContaining(['functions', 'list', '--v2', '--regions=us-central1']),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/trigger-dradis-contact',
    ]),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo',
    ]),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/repair-consoles-from-blacksmith',
    ]),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
    ]),
    expect.arrayContaining(['firestore', 'databases', 'describe', '--database=(default)']),
  ]));
});

it.each(['allUsers', 'allAuthenticatedUsers'])(
  'rejects %s invoker access on a selected private Cloud Tasks worker',
  async (publicMember) => {
  const functionNames = [
    'triggerDradisContact',
    'startSinglePlayerDemo',
    'repairConsolesFromBlacksmith',
    'upgradeEndeavourFieldTargets',
    'parkShuttlesAtAirspaceClosure',
  ];
  const runCommand = async (_command: string, args: readonly string[]) => {
    if (args[0] === 'functions' && args[1] === 'list') {
      return JSON.stringify(functionNames.map((name) => ({
        name: `projects/dow-new-eden-console/locations/us-central1/functions/${name}`,
        state: 'ACTIVE',
        serviceConfig: {
          service: `projects/dow-new-eden-console/locations/us-central1/services/${name}`,
        },
      })));
    }
    if (args[0] === 'run' && args[1] === 'services' && args[2] === 'describe') {
      return JSON.stringify({ status: { latestReadyRevisionName: `${args[3]}-rev-2` } });
    }
    if (args[0] === 'run' && args[1] === 'services' && args[2] === 'get-iam-policy') {
      const member = String(args[3]).endsWith('/parkShuttlesAtAirspaceClosure')
        ? publicMember
        : 'allUsers';
      return JSON.stringify({ bindings: [{ role: 'roles/run.invoker', members: [member] }] });
    }
    throw new Error(`Unexpected command: ${args.join(' ')}`);
  };

  await expect(verifyDeployment({
    targets: 'functions',
    projectId: 'dow-new-eden-console',
    expectedVersion: '0.5.55',
    functionNames: 'parkShuttlesAtAirspaceClosure',
    previousFunctionRevisions: { parkShuttlesAtAirspaceClosure: 'parkShuttlesAtAirspaceClosure-rev-1' },
    runCommand,
  })).rejects.toThrow('parkShuttlesAtAirspaceClosure must remain private');
  },
);

it('proves every selected Function published a different ready Cloud Run revision', async () => {
  const commands: string[][] = [];
  const runCommand = async (_command: string, args: readonly string[]) => {
    commands.push([...args]);
    if (args[0] === 'run' && args[1] === 'services' && args[2] === 'describe') {
      return JSON.stringify({ status: { latestReadyRevisionName: `${args[3]}-rev-2` } });
    }
    if (args[0] === 'functions' && args[1] === 'list') {
      return JSON.stringify([
        ...[
          'triggerDradisContact', 'startSinglePlayerDemo', 'repairConsolesFromBlacksmith',
          'upgradeEndeavourFieldTargets', 'confirmSetup', 'startGame',
        ].map((name) => ({
          name: `projects/dow-new-eden-console/locations/us-central1/functions/${name}`,
          state: 'ACTIVE',
          serviceConfig: {
            service: `projects/dow-new-eden-console/locations/us-central1/services/${name}`,
          },
        })),
      ]);
    }
    return JSON.stringify({ bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }] });
  };
  const previousFunctionRevisions = await captureFunctionRevisions({
    functionNames: 'confirmSetup,startGame', projectId: 'dow-new-eden-console', runCommand,
  });
  expect(previousFunctionRevisions).toEqual({
    confirmSetup: 'confirmSetup-rev-2', startGame: 'startGame-rev-2',
  });

  await expect(verifyDeployment({
    targets: 'functions', projectId: 'dow-new-eden-console', expectedVersion: '0.5.13',
    functionNames: 'confirmSetup,startGame',
    previousFunctionRevisions: { confirmSetup: 'confirmSetup-rev-1', startGame: 'startGame-rev-1' },
    runCommand,
  })).resolves.toMatchObject({ functions: true });
  expect(commands).toEqual(expect.arrayContaining([
    expect.arrayContaining(['functions', 'list', '--v2', '--regions=us-central1']),
    expect.arrayContaining(['run', 'services', 'describe', 'confirmSetup']),
    expect.arrayContaining(['run', 'services', 'describe', 'startGame']),
  ]));
  await expect(verifyDeployment({
    targets: 'functions', projectId: 'dow-new-eden-console', expectedVersion: '0.5.13',
    functionNames: 'confirmSetup', previousFunctionRevisions: { confirmSetup: 'confirmSetup-rev-2' },
    runCommand,
  })).rejects.toThrow('did not publish a new ready revision');
});

it('verifies the first deployment of a selected Function absent from the pre-deploy region list', async () => {
  const commands: string[][] = [];
  let listCall = 0;
  const publicFunctions = [
    {
      name: 'projects/dow-new-eden-console/locations/us-central1/functions/triggerDradisContact', state: 'ACTIVE',
      serviceConfig: { service: 'projects/dow-new-eden-console/locations/us-central1/services/trigger-dradis-contact' },
    },
    {
      name: 'projects/dow-new-eden-console/locations/us-central1/functions/startSinglePlayerDemo', state: 'ACTIVE',
      serviceConfig: { service: 'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo' },
    },
    {
      name: 'projects/dow-new-eden-console/locations/us-central1/functions/repairConsolesFromBlacksmith', state: 'ACTIVE',
      serviceConfig: { service: 'projects/dow-new-eden-console/locations/us-central1/services/repair-consoles-from-blacksmith' },
    },
  ];
  const endeavourFunction = {
    name: 'projects/dow-new-eden-console/locations/us-central1/functions/upgradeEndeavourFieldTargets', state: 'ACTIVE',
    serviceConfig: {
      service: 'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
    },
  };
  const runCommand = async (_command: string, args: readonly string[]) => {
    commands.push([...args]);
    if (args[0] === 'functions' && args[1] === 'list') {
      listCall += 1;
      return JSON.stringify(listCall === 1 ? publicFunctions : [...publicFunctions, endeavourFunction]);
    }
    if (args[0] === 'run' && args[1] === 'services' && args[2] === 'describe') {
      return JSON.stringify({ status: { latestReadyRevisionName: 'upgrade-endeavour-field-targets-rev-1' } });
    }
    if (args[0] === 'run' && args[1] === 'services' && args[2] === 'get-iam-policy') {
      return JSON.stringify({ bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }] });
    }
    throw new Error(`Unexpected command: ${args.join(' ')}`);
  };

  const previousFunctionRevisions = await captureFunctionRevisions({
    functionNames: 'upgradeEndeavourFieldTargets', projectId: 'dow-new-eden-console', runCommand,
  });
  expect(previousFunctionRevisions).toEqual({ upgradeEndeavourFieldTargets: null });

  await expect(verifyDeployment({
    targets: 'functions', projectId: 'dow-new-eden-console', expectedVersion: '0.5.19',
    functionNames: 'upgradeEndeavourFieldTargets', previousFunctionRevisions, runCommand,
  })).resolves.toMatchObject({ functions: true });
  expect(commands).toEqual(expect.arrayContaining([
    expect.arrayContaining(['functions', 'list', '--v2', '--regions=us-central1']),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
    ]),
    expect.arrayContaining([
      'run', 'services', 'describe', 'upgrade-endeavour-field-targets',
    ]),
  ]));
});

it('does not treat a failed regional Function inventory as proof that an export is new', async () => {
  await expect(captureFunctionRevisions({
    functionNames: 'upgradeEndeavourFieldTargets',
    projectId: 'dow-new-eden-console',
    runCommand: async () => { throw new Error('permission denied listing Functions'); },
  })).rejects.toThrow('permission denied listing Functions');
});

it('rejects malformed records from a regional Function inventory before inferring absence', async () => {
  await expect(captureFunctionRevisions({
    functionNames: 'upgradeEndeavourFieldTargets',
    projectId: 'dow-new-eden-console',
    runCommand: async (_command, args) => args[1] === 'list' ? JSON.stringify([{}]) : '{}',
  })).rejects.toThrow('invalid fully qualified Function resource name');
});

it('rejects a Function resource name from another project or region before inferring absence', async () => {
  for (const resourceName of [
    'projects/other-project/locations/us-central1/functions/upgradeEndeavourFieldTargets',
    'projects/dow-new-eden-console/locations/europe-west1/functions/upgradeEndeavourFieldTargets',
  ]) {
    await expect(captureFunctionRevisions({
      functionNames: 'upgradeEndeavourFieldTargets',
      projectId: 'dow-new-eden-console',
      region: 'us-central1',
      runCommand: async (_command, args) => args[1] === 'list'
        ? JSON.stringify([{
          name: resourceName,
          state: 'ACTIVE',
          serviceConfig: {
            service: 'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
          },
        }])
        : JSON.stringify({ status: { latestReadyRevisionName: 'unexpected-revision' } }),
    })).rejects.toThrow('outside the requested project or region');
  }
});

it('rejects duplicate Function identities in a regional inventory', async () => {
  const duplicate = {
    name: 'projects/dow-new-eden-console/locations/us-central1/functions/upgradeEndeavourFieldTargets',
    state: 'ACTIVE',
    serviceConfig: {
      service: 'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
    },
  };
  await expect(captureFunctionRevisions({
    functionNames: 'upgradeEndeavourFieldTargets',
    projectId: 'dow-new-eden-console',
    runCommand: async (_command, args) => args[1] === 'list'
      ? JSON.stringify([duplicate, duplicate])
      : JSON.stringify({ status: { latestReadyRevisionName: 'unexpected-revision' } }),
  })).rejects.toThrow('appears more than once in the regional inventory');
});

it('fails closed when a selected Function inventory record points to a different region', async () => {
  await expect(captureFunctionRevisions({
    functionNames: 'upgradeEndeavourFieldTargets',
    projectId: 'dow-new-eden-console',
    region: 'us-central1',
    runCommand: async (_command, args) => args[1] === 'list'
      ? JSON.stringify([{
        name: 'projects/dow-new-eden-console/locations/us-central1/functions/upgradeEndeavourFieldTargets', state: 'ACTIVE',
        serviceConfig: {
          service: 'projects/dow-new-eden-console/locations/europe-west1/services/upgrade-endeavour-field-targets',
        },
      }])
      : JSON.stringify({ status: { latestReadyRevisionName: 'wrong-region-rev' } }),
  })).rejects.toThrow('missing a valid Cloud Run service resource');
});

it('verifies the exact Firestore Native database resource without an API state field', () => {
  const verifier = readFileSync('scripts/verify-deployment.mjs', 'utf8');
  expect(verifier).toContain("database?.type === 'FIRESTORE_NATIVE'");
  expect(verifier).toContain('projects/${projectId}/databases/(default)');
  expect(verifier).not.toContain("database?.state");
});

it('rejects the legacy Cloud Functions invoker role for a gen2 public Function', async () => {
  await expect(verifyDeployment({
    targets: ['functions'],
    projectId: 'dow-new-eden-console',
    expectedVersion: '0.3.26',
    runCommand: async (_command, args) => args[1] === 'list'
      ? JSON.stringify([
        {
          name: 'triggerDradisContact',
          state: 'ACTIVE',
          serviceConfig: {
            service: 'projects/dow-new-eden-console/locations/us-central1/services/trigger-dradis-contact',
          },
        },
        {
          name: 'startSinglePlayerDemo',
          state: 'ACTIVE',
          serviceConfig: {
            service: 'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo',
          },
        },
        {
          name: 'repairConsolesFromBlacksmith',
          state: 'ACTIVE',
          serviceConfig: {
            service: 'projects/dow-new-eden-console/locations/us-central1/services/repair-consoles-from-blacksmith',
          },
        },
        {
          name: 'upgradeEndeavourFieldTargets',
          state: 'ACTIVE',
          serviceConfig: {
            service: 'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
          },
        },
      ])
      : JSON.stringify({
        bindings: [{ role: 'roles/cloudfunctions.invoker', members: ['allUsers'] }],
      }),
  })).rejects.toThrow('missing its public invoker policy');
});

it('uses the Cloud Run IAM policy response for Cloud Functions v2 public access', async () => {
  const commands: string[][] = [];
  await expect(verifyDeployment({
    targets: ['functions'],
    projectId: 'dow-new-eden-console',
    expectedVersion: '0.3.26',
    runCommand: async (_command, args) => {
      commands.push([...args]);
      if (args[1] === 'list') {
        return JSON.stringify([
          {
            name: 'triggerDradisContact',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/trigger-dradis-contact',
            },
          },
          {
            name: 'startSinglePlayerDemo',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo',
            },
          },
          {
            name: 'repairConsolesFromBlacksmith',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/repair-consoles-from-blacksmith',
            },
          },
          {
            name: 'upgradeEndeavourFieldTargets',
            state: 'ACTIVE',
            serviceConfig: {
              service: 'projects/dow-new-eden-console/locations/us-central1/services/upgrade-endeavour-field-targets',
            },
          },
        ]);
      }
      return JSON.stringify({
        version: 1,
        bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }],
        etag: 'BwY-v2-policy',
      });
    },
  })).resolves.toMatchObject({ functions: true });

  expect(commands).toEqual(expect.arrayContaining([
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/trigger-dradis-contact',
    ]),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo',
    ]),
    expect.arrayContaining([
      'run', 'services', 'get-iam-policy',
      'projects/dow-new-eden-console/locations/us-central1/services/repair-consoles-from-blacksmith',
    ]),
  ]));
  expect(commands).not.toEqual(expect.arrayContaining([
    expect.arrayContaining(['functions', 'get-iam-policy']),
  ]));
});

it('fails closed when a v2 function omits or malforms its authoritative service resource', async () => {
  for (const service of [undefined, 'projects/dow-new-eden-console/locations/us-central1/services/']) {
    const commands: string[][] = [];
    await expect(verifyDeployment({
      targets: ['functions'],
      projectId: 'dow-new-eden-console',
      expectedVersion: '0.3.26',
      runCommand: async (_command, args) => {
        commands.push([...args]);
        if (args[1] === 'list') {
          return JSON.stringify([
            {
              name: 'triggerDradisContact',
              state: 'ACTIVE',
              ...(service === undefined ? {} : { serviceConfig: { service } }),
            },
            {
              name: 'startSinglePlayerDemo',
              state: 'ACTIVE',
              serviceConfig: {
                service: 'projects/dow-new-eden-console/locations/us-central1/services/start-single-player-demo',
              },
            },
          ]);
        }
        return JSON.stringify({
          bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }],
        });
      },
    })).rejects.toThrow('valid Cloud Run service resource');
    expect(commands).toHaveLength(1);
  }
});

it('uses current Google authentication action major in deployment', () => {
  expect(deploy).toContain('google-github-actions/auth@v3');
  expect(deploy).not.toContain('google-github-actions/auth@v2');
});

it('blocks stale deployment runs and non-ancestral baselines before target selection', () => {
  const changedFiles = ['src/routes/Landing.tsx', 'functions/src/index.ts'];
  const stale = classifyDeploymentRange({
    before: 'baseline-sha',
    after: 'old-main-tip',
    currentMainTip: 'new-main-tip',
    changedFiles,
    isAncestor: () => true,
  });
  expect(stale).toMatchObject({ currentTip: false, staleRun: true, targets: [] });

  const unrelated = classifyDeploymentRange({
    before: 'unrelated-sha',
    after: 'current-main-tip',
    currentMainTip: 'current-main-tip',
    changedFiles,
    isAncestor: () => false,
  });
  expect(unrelated).toMatchObject({ currentTip: true, baselineAncestry: false });
  expect(unrelated.targets).toEqual([...ALL_DEPLOYMENT_TARGETS]);
});

it('executes target decisions against real Git ancestry and current-tip guards', async () => {
  const repositoryDirectory = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-deployment-targets-'));
  const script = resolve(process.cwd(), 'scripts/deployment-targets.mjs');
  const git = (args: string[]) => execFileAsync('git', args, {
    cwd: repositoryDirectory,
    encoding: 'utf8',
  });
  const runTargets = async (before: string, after: string, currentMainTip: string) => {
    const { stdout } = await execFileAsync(process.execPath, [
      script,
      '--before', before,
      '--after', after,
      '--current-main-tip', currentMainTip,
      '--manual', 'false',
    ], { cwd: repositoryDirectory, encoding: 'utf8' });
    return stdout;
  };
  try {
    await git(['init', '--quiet', '--initial-branch=main']);
    await git(['config', 'user.email', 'ci@example.test']);
    await git(['config', 'user.name', 'CI']);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'baseline']);
    const baselineSha = await runGit(repositoryDirectory, ['rev-parse', 'HEAD']);
    await mkdir(resolve(repositoryDirectory, 'src'), { recursive: true });
    await writeFile(resolve(repositoryDirectory, 'src', 'Landing.tsx'), 'export {}\n');
    await git(['add', '.']);
    await git(['commit', '--quiet', '-m', 'hosting']);
    const hostingSha = await runGit(repositoryDirectory, ['rev-parse', 'HEAD']);
    await mkdir(resolve(repositoryDirectory, 'functions', 'src'), { recursive: true });
    await writeFile(resolve(repositoryDirectory, 'functions', 'src', 'index.ts'), "export const createThing = onCall(async () => { return 'candidate'; });\n");
    await git(['add', '.']);
    await git(['commit', '--quiet', '-m', 'functions']);
    const currentSha = await runGit(repositoryDirectory, ['rev-parse', 'HEAD']);

    const cumulative = await runTargets(baselineSha, currentSha, currentSha);
    expect(cumulative).toContain('targets=hosting,functions');
    expect(cumulative).toContain('deploy_only=hosting,functions:createThing');
    expect(cumulative).toContain('function_names=createThing');
    expect(cumulative).toContain('current_tip=true');
    expect(cumulative).toContain('baseline_ancestry=true');

    const stale = await runTargets(hostingSha, hostingSha, currentSha);
    expect(stale).toContain('has_targets=false');
    expect(stale).toContain('stale_run=true');

    const reversed = await runTargets(currentSha, hostingSha, hostingSha);
    expect(reversed).toContain('targets=hosting,firestore,functions');
    expect(reversed).toContain('baseline_ancestry=false');
  } finally {
    await rm(repositoryDirectory, { recursive: true, force: true });
  }
});

async function runGit(cwd: string, args: string[]) {
  const { stdout } = await execFileAsync('git', args, { cwd, encoding: 'utf8' });
  return stdout.trim();
}

it('tests Firestore rules before a main-branch deployment', () => {
  expect(ci).toContain('run: npm run test:rules');
  expect(ci).toContain("if: steps.change_scope.outputs.firestore == 'true'");
  expect(deploy).toContain('uses: ./.github/workflows/ci.yml');
  expect(deploy).toContain('needs: [determine-targets, verify]');
  // #521: Deploy's only route to the CLI is the batching helper.
  expect(deploy.indexOf('needs: [determine-targets, verify]'))
    .toBeLessThan(deploy.indexOf('node scripts/deploy-firebase-surfaces.mjs'));
});

it('verifies risk-bearing main changes even when they select no Firebase surface', () => {
  const toolingOutputs = formatGitHubOutputs(classifyChangedFiles([
    'scripts/test-fleet-ticker-browser.mjs',
  ]));
  const documentationOutputs = formatGitHubOutputs(classifyChangedFiles([
    'docs/CHECKPOINT_RELEASE_LEARNINGS.md',
  ]));

  expect(toolingOutputs).toContain('has_targets=false');
  expect(toolingOutputs).toContain('root_install=true');
  expect(documentationOutputs).toContain('has_targets=false');
  expect(documentationOutputs).toContain('root_install=false');
  expect(deploy).toContain('verification_required: ${{ steps.targets.outputs.root_install }}');
  expect(deploy).toContain(
    "if: needs.determine-targets.outputs.current_tip == 'true' && " +
    "(needs.determine-targets.outputs.has_targets == 'true' || " +
    "needs.determine-targets.outputs.verification_required == 'true')",
  );
  expect(deploy).toContain(
    "deploy:\n    if: needs.determine-targets.outputs.has_targets == 'true' && " +
    "needs.determine-targets.outputs.current_tip == 'true'",
  );
});

it('uses separate successful deployment and verification baselines on main', () => {
  expect(deploy).toContain('Find last successful deployment baseline');
  expect(deploy).toContain('Find last successful verification baseline');
  const verificationStep = deploy.slice(
    deploy.indexOf('      - name: Find last successful verification baseline'),
    deploy.indexOf('      - name: Determine deployment targets'),
  );
  expect(verificationStep).toContain('select(.status == "completed")');
  expect(verificationStep).not.toContain(
    'select(.status == "completed" and .conclusion == "success")',
  );
  expect(verificationStep).toContain('select(.name | startswith("verify / "))');
  expect(verificationStep).toContain(
    'select(.name == "verify / verify" and .conclusion == "success")',
  );
  expect(verificationStep).toContain(
    'select(.conclusion != "success" and .conclusion != "skipped")',
  );
  expect(deploy).toContain('VERIFICATION_BASELINE_SHA: ${{ steps.verification-baseline.outputs.base_sha }}');
  expect(deploy).toContain('--verification-before "$VERIFICATION_BASELINE_SHA"');
});

it('does not repeat unit tests during deployment after CI artifact verification', () => {
  expect(ci).toContain('run: npm run test:unit');
  expect(ci).toContain('run: npm run test:functions');
  expect(deploy).not.toContain('run: npm run test:unit');
  expect(deploy).not.toContain('run: npm run test:functions');
});

it('verifies one exact SHA and reuses its build artifacts for deployment', () => {
  expect(ci).toContain('workflow_call:');
  // CI runs once per pull request commit; branch pushes, including main, start none.
  expect(ci).not.toMatch(/^ {2}push:/m);
  expect(ci).not.toContain('branches: [main]');
  expect(ci).toContain('fetch-depth: 0');
  expect(ci).toContain('git switch --create "ci-verify-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"');
  expect(ci).toContain('exact_head_commit:');
  expect(ci).toContain('deployment_targets:');
  expect(ci).toContain('DEPLOYMENT_TARGETS:');
  expect(ci).toContain('Identify changed paths');
  expect(ci).not.toContain('validate:work-registration');
  expect(ci).toContain('actions/upload-artifact@v7');
  expect(deploy).toContain('ref: ${{ github.sha }}');
  expect(deploy).toContain('exact_head_commit: true');
  expect(deploy).toContain('deployment_targets: ${{ needs.determine-targets.outputs.targets }}');
  expect(deploy).toContain("ticker_required: ${{ needs.determine-targets.outputs.ticker_required == 'true' }}");
  expect(deploy).toContain("font_required: ${{ needs.determine-targets.outputs.font_required == 'true' }}");
  expect(deploy).toContain("unit_required: ${{ needs.determine-targets.outputs.unit_required == 'true' }}");
  expect(deploy).toContain("web_build_required: ${{ needs.determine-targets.outputs.web_build_required == 'true' }}");
  expect(deploy).toContain("bundle_required: ${{ needs.determine-targets.outputs.bundle_required == 'true' }}");
  expect(deploy).toContain('actions/download-artifact@v8');
  expect(deploy).toContain('needs: [determine-targets, verify]');
});

it('forces full exact-SHA verification when a merge diff appears documentation-only', () => {
  // A deployment merge can have a docs-only first-parent diff while its tree
  // still contains pending product changes since the deployed baseline.
  expect(ci).toMatch(/if \[ "\$EXACT_HEAD_COMMIT" = "true" \]; then[\s\S]+?documentation_only=false[\s\S]+?roadmap_changed=true/);
  expect(ci).toContain('echo "exact_head_commit=$EXACT_HEAD_COMMIT" >> "$GITHUB_OUTPUT"');
  expect(ci).toContain("if: steps.change_scope.outputs.documentation_only == 'true' || steps.change_scope.outputs.exact_head_commit == 'true'");
});

it('keeps CI dependency caches, timeouts, and single-pass bundle checking explicit', () => {
  expect(ci).toContain('cache-dependency-path:');
  expect(ci).toContain('package-lock.json');
  expect(ci).toContain('functions/package-lock.json');
  expect(ci).toContain('npm ci --prefer-offline --no-audit');
  expect(ci).toContain('npm ci --prefix functions --prefer-offline --no-audit');
  expect(ci).toContain('timeout-minutes: 30');
  expect(ci).toContain('node scripts/check-bundle-size.mjs');
});

it('gives pull-request verification room to finish on the hosted runners', () => {
  // A private repository on GitHub Free runs on smaller hosted runners than a
  // public one. There the unit, typography and unsharded ticker steps outlast a
  // 30-minute limit, so a green pull request would be cancelled instead of merged.
  // On the public runners the 0.6.3 integration branch's steps took 3,613 s and
  // were cancelled at 60 minutes, so the job got 80 (#530).
  // 0.6.4 (#530): verify's steps run in three parallel jobs. verify-core keeps
  // verify's 80 minutes, now also at most 90, so a hung step still fails within a
  // bounded time (0.6.3 not-a-weakening note 1).
  const limit = (job: string) => ciJobs[job]?.['timeout-minutes'];
  expect(limit('verify-core')).toBeGreaterThanOrEqual(80);
  expect(limit('verify-core')).toBeLessThanOrEqual(90);
  // The two moved checks took up to 1,563 s (large text) and 839 s (ticker) in
  // 0.6.2 and 0.6.3; each job has room for that and its setup, and its own bound.
  expect(limit('verify-large-text')).toBeGreaterThanOrEqual(45);
  expect(limit('verify-large-text')).toBeLessThanOrEqual(90);
  expect(limit('verify-ticker')).toBeGreaterThanOrEqual(30);
  expect(limit('verify-ticker')).toBeLessThanOrEqual(90);
  // verify itself only compares, records and uploads; waiting for its jobs does
  // not count against its own limit.
  expect(limit('verify')).toBeGreaterThan(0);
  expect(limit('verify')).toBeLessThanOrEqual(15);
});

const VERIFICATION_JOBS = ['verify-core', 'verify-large-text', 'verify-ticker'];

it('keeps verify the required check over the parallel verification jobs (#530)', () => {
  expect(Object.keys(ciJobs).sort()).toEqual([
    'exact-sha-browser-gates', 'exact-sha-render-gate', 'verify', ...VERIFICATION_JOBS,
  ]);
  const verify = ciJobs.verify!;
  expect([verify.needs].flat().sort()).toEqual(VERIFICATION_JOBS);
  // A job skipped by its condition reports success to the main ruleset, so verify
  // always runs and fails itself unless every job it needs passed.
  expect(verify.if).toBe('${{ always() }}');
  for (const name of VERIFICATION_JOBS) {
    const job = ciJobs[name]!;
    expect(job.needs, name).toBeUndefined();
    expect(job.if, name).toBeUndefined();
    expect(job.outputs?.tree, name).toBe('${{ steps.checked_out_tree.outputs.tree }}');
  }
  // The three jobs check out and scope the same commit the same way.
  const prologue = (name: string) => ciJobs[name]!.steps!.slice(0, 5);
  expect(prologue('verify-core').map((step) => step.name ?? step.uses)).toEqual([
    'actions/checkout@v7', 'Attach exact-SHA verification branch', 'Name the checked-out tree',
    'actions/setup-node@v7', 'Identify changed paths',
  ]);
  expect(prologue('verify-large-text')).toEqual(prologue('verify-core'));
  expect(prologue('verify-ticker')).toEqual(prologue('verify-core'));

  // Only verify records the tested tree, and it runs no pull request code.
  expect(verify.steps!.map((step) => step.name ?? step.uses)).toEqual([
    'actions/checkout@v7',
    'Record the tested tree for Deploy',
    'Require every verification job to pass on this tree',
    'Upload tested tree record for Deploy',
  ]);
  expect(verify.steps!.some((step) => /\b(?:npm|npx|node)\b/.test(step.run ?? ''))).toBe(false);
  for (const name of [...VERIFICATION_JOBS, 'exact-sha-browser-gates', 'exact-sha-render-gate']) {
    const names = ciJobs[name]!.steps!.map((step) => step.name);
    expect(names, name).not.toContain('Record the tested tree for Deploy');
    expect(names, name).not.toContain('Upload tested tree record for Deploy');
  }
});

// Job-level continue-on-error reports a failed job to `needs` as success, and a
// step-level one lets the gate fail while verify passes and uploads the record.
// 0.6.4 lane 6 risk review S2: mutants C7, C8 and C21 survived without this pin.
it('lets no verification job, and no step in one, continue after a failure (#530)', () => {
  for (const name of ['verify', ...VERIFICATION_JOBS]) {
    const job = ciJobs[name] as CiJob & Record<string, unknown>;
    expect(Object.keys(job), name).not.toContain('continue-on-error');
    for (const step of job.steps!) {
      expect(Object.keys(step), `${name}: ${step.name ?? step.uses}`).not.toContain('continue-on-error');
    }
  }
  // The gate runs on every event; a condition that skips it lets verify pass
  // (0.6.4 lane 6 re-read S3: mutant C30 survived without this pin).
  const gate = ciJobs.verify!.steps!.find((step) => step.name === 'Require every verification job to pass on this tree');
  expect(gate).toBeDefined();
  expect(Object.keys(gate!)).not.toContain('if');
  // verify records the same commit its jobs checked out: GitHub's test merge, or Deploy's ref.
  const checkoutRef = (name: string) => ciJobs[name]!.steps![0]!.with?.ref;
  expect(checkoutRef('verify')).toBe('${{ inputs.ref || github.sha }}');
  for (const name of VERIFICATION_JOBS) expect(checkoutRef(name), name).toBe(checkoutRef('verify'));
});

// verify only reads git and its jobs' results, so its checkout leaves no token
// in .git/config (0.6.4 lane 6 risk review N4).
it('leaves no Git credentials in the checkout of the job that records the tested tree (#530)', () => {
  expect(ciJobs.verify!.steps![0]!.with?.['persist-credentials']).toBe(false);
});

// Every step the single 0.6.3 verify job ran, and the job that runs it now.
const VERIFY_STEP_MAP: Array<[string, string]> = [
  ['Attach exact-SHA verification branch', 'verify-core'],
  ['Record the tested tree for Deploy', 'verify'],
  ['Identify changed paths', 'verify-core'],
  ['Install locked root dependencies for release contracts', 'verify-core'],
  ['Typography release-gate contract', 'verify-core'],
  ['Bounded proof-tool contract preflight', 'verify-core'],
  ['PT2A Base consumer contracts', 'verify-core'],
  ['Branch cleanup safeguards', 'verify-core'],
  ['Firebase deployment batching contract', 'verify-core'],
  ['Local CI handoff contract', 'verify-core'],
  ['Automerge contracts', 'verify-core'],
  ['Tooling script contracts', 'verify-core'],
  ['Check prompt catalog and generated views', 'verify-core'],
  ['Check GitHub tracker consumers', 'verify-core'],
  ['Validate documentation', 'verify-core'],
  ['Validate runtime threat model', 'verify-core'],
  ['Lint', 'verify-core'],
  ['Lint scripts', 'verify-core'],
  ['Unit tests', 'verify-core'],
  ['Install Playwright Chromium for proof-tool browser smoke', 'verify-core'],
  ['Functions tests', 'verify-core'],
  ['Firestore security-rule tests', 'verify-core'],
  ['Build web', 'verify-core'],
  ['Check built site-access gate', 'verify-core'],
  ['Console font consistency', 'verify-core'],
  ['Install rendered typography browser', 'verify-core'],
  ['Fleetwide Red Alert selector browser smoke', 'verify-core'],
  ['PT2A Base consumer browser checks', 'verify-core'],
  ['Computed-style typography gate', 'verify-core'],
  ['Production-built cycle briefing typography', 'verify-core'],
  ['Site access browser gate', 'verify-core'],
  ['Console large-text rendered check', 'verify-large-text'],
  ['Console notices rendered check', 'verify-core'],
  ['Upload rendered typography evidence', 'verify-core'],
  ['Install ticker smoke browser', 'verify-ticker'],
  ['Browser ticker smoke', 'verify-ticker'],
  ['Render-performance baselines', 'verify-core'],
  ['Upload render-performance evidence', 'verify-core'],
  ['Upload ticker smoke failure screenshots', 'verify-ticker'],
  ['Check web bundle size', 'verify-core'],
  ['Build functions', 'verify-core'],
  ['PC10.1 native emulator proofs', 'verify-core'],
  ['Upload web build artifact', 'verify-core'],
  ['Verify Functions runtime artifact', 'verify-core'],
  ['Upload Functions build artifact', 'verify-core'],
  ['Upload tested tree record for Deploy', 'verify'],
];

it('runs every step the single verify job ran, once, in the job that now owns it (#530)', () => {
  const stepIn = (job: string, name: string) => ciJobs[job]!.steps!.filter((step) => step.name === name);
  for (const [name, job] of VERIFY_STEP_MAP) expect(stepIn(job, name), `${name} in ${job}`).toHaveLength(1);
  // The two moved checks keep their commands, conditions and evidence folders.
  const [largeText] = stepIn('verify-large-text', 'Console large-text rendered check');
  expect(largeText).toMatchObject({
    if: "steps.change_scope.outputs.typography == 'true'",
    env: { CONSOLE_TEXT_EVIDENCE_DIR: '/tmp/pc04-typography/console-large-text' },
    run: 'node --test scripts/console-large-text.browser.test.mjs',
  });
  const [ticker] = stepIn('verify-ticker', 'Browser ticker smoke');
  expect(ticker).toMatchObject({
    if: "steps.change_scope.outputs.ticker == 'true' && steps.change_scope.outputs.exact_head_commit != 'true'",
    run: 'npm run test:ticker:browser',
  });
  expect(stepIn('verify-ticker', 'Install ticker smoke browser')[0]).toMatchObject({ if: ticker!.if });
  expect(stepIn('verify-ticker', 'Upload ticker smoke failure screenshots')[0]).toMatchObject({ if: 'failure()' });
  // The render baselines still get Chromium when no typography install ran first.
  expect(stepIn('verify-core', 'Install render baseline browser')[0]).toMatchObject({
    if: "steps.change_scope.outputs.render == 'true' && steps.change_scope.outputs.typography != 'true' && " +
      "steps.change_scope.outputs.exact_head_commit != 'true'",
    run: 'npx playwright install --with-deps chromium',
  });
  // The large-text check reads a dist built exactly as the one verify-core uploads.
  const [coreBuild] = stepIn('verify-core', 'Build web');
  const [largeTextBuild] = stepIn('verify-large-text', 'Build web');
  expect(largeTextBuild).toMatchObject({ if: largeText!.if, env: coreBuild!.env, run: coreBuild!.run });
  // No step is left in a job that never runs it, and nothing else is added.
  expect(ciJobs['verify-large-text']!.steps!.slice(5).map((step) => step.name)).toEqual([
    'Install locked root dependencies', 'Install Functions dependencies for the web build', 'Build web',
    'Install rendered typography browser', 'Console large-text rendered check', 'Upload console large-text evidence',
  ]);
  expect(ciJobs['verify-ticker']!.steps!.slice(5).map((step) => step.name)).toEqual([
    'Install locked root dependencies', 'Install ticker smoke browser', 'Browser ticker smoke',
    'Upload ticker smoke failure screenshots',
  ]);
});

it('shards exact-SHA ticker coverage and render checks without weakening branch validation', () => {
  expect(ci).toContain('exact-sha-browser-gates:');
  expect(ci).toContain("if: ${{ inputs.exact_head_commit && inputs.ticker_required }}");
  expect(ci).toMatch(/matrix:\s+shard: \[press, turn-zero, lifecycle\]/);
  expect(ci).toContain('TICKER_SMOKE_SHARD: ${{ matrix.shard }}');
  expect(ci).toContain('exact-sha-render-gate:');
  expect(ci).toContain("if: ${{ inputs.exact_head_commit && inputs.render_required }}");
  expect(ci).toContain('Build web for render baseline');
  expect(ci).toContain("steps.change_scope.outputs.exact_head_commit != 'true'");
  expect(ci.match(/run: npm run test:ticker:browser/g)).toHaveLength(2);
  expect(ci.match(/run: node scripts\/prompt-637-render-performance\.mjs/g)).toHaveLength(2);
  expect(deploy).toContain('needs: [determine-targets, verify]');
});

it('uses current Node 24 action runtimes in verification and deployment', () => {
  expect(ci).toContain('actions/checkout@v7');
  expect(ci).toContain('actions/setup-node@v7');
  expect(deploy.match(/actions\/checkout@v7/g)).toHaveLength(2);
  expect(deploy).toContain('actions/setup-node@v7');
  expect(`${ci}\n${deploy}`).not.toMatch(/actions\/(?:checkout|setup-node)@v4/);
});

it('uses current artifact action majors throughout the exact-SHA pipeline', () => {
  const uploadActions = ci.match(/actions\/upload-artifact@v\d+/g) ?? [];
  expect(uploadActions.length).toBeGreaterThan(0);
  expect(new Set(uploadActions)).toEqual(new Set(['actions/upload-artifact@v7']));
  // Each build artifact has one download from Deploy's own run and one from a reused run.
  expect(deploy.match(/actions\/download-artifact@v8/g)).toHaveLength(4);
  expect(`${ci}\n${deploy}`).not.toMatch(/actions\/(?:upload|download)-artifact@v[1-6]/);
});

it('preflights deploy runtime dependencies and scopes deployment credentials', () => {
  expect(deploy).toContain('node-version: 22');
  expect(deploy).toContain('cache-dependency-path: functions/package-lock.json');
  expect(deploy).toContain('npm ci --prefix functions --omit=dev --prefer-offline --no-audit');
  expect(deploy).toContain('id-token: write');
  expect(deploy).toContain('      actions: read');
  expect(deploy).toContain('Confirm commit remains current main tip');
  expect(deploy).toContain('GH_TOKEN: ${{ github.token }}');
  expect(deploy).not.toMatch(/^[ ]{2}id-token: write$/m);
});

it('deploys only the Firebase surfaces affected by a push', () => {
  expect(deploy).toContain('scripts/deployment-targets.mjs');
  expect(deploy).toContain('node scripts/deploy-firebase-surfaces.mjs "$FIREBASE_PROJECT_ID" "$DEPLOY_ONLY"');
  expect(deploy).toContain('targets: ${{ steps.targets.outputs.targets }}');
  expect(deploy).toContain('deploy_only: ${{ steps.targets.outputs.deploy_only }}');
  expect(deploy).toContain('needs.determine-targets.outputs.function_names');
  expect(deploy).not.toContain('--only hosting,firestore,functions');
});

it('deploys every Firebase surface when manually dispatched', () => {
  expect(deploy).toContain("MANUAL_DEPLOY: ${{ github.event_name == 'workflow_dispatch'");
  expect(deploy).toContain('--manual');
  expect(deploy).toContain('workflow_dispatch');
});

it('uses the last successful deployment as the cumulative target baseline', () => {
  expect(deploy).toContain('actions: read');
  expect(deploy).toContain('Find last successful deployment baseline');
  expect(deploy).toContain('actions/workflows/deploy.yml/runs?branch=main');
  expect(deploy).toContain('.conclusion == "success"');
  expect(deploy).toContain('actions/runs/$run_id/jobs?per_page=100');
  expect(deploy).toContain('select(.name == "deploy")');
  expect(deploy).toContain('deploy_conclusion');
  expect(deploy).toContain('queue: max');
  expect(deploy).toContain('cancel-in-progress: false');
  expect(deploy).toContain('BASELINE_SHA');
  expect(deploy).toContain('steps.baseline.outputs.base_sha');
  expect(deploy).toContain('steps.current-tip.outputs.sha');
  expect(deploy).toContain('--current-main-tip');
  expect(deploy).toContain('current_tip: ${{ steps.targets.outputs.current_tip }}');
});

it('uses a version-pinned Firebase CLI throughout CI and deployment', () => {
  expect(packageJson.scripts['test:rules']).toContain('run-emulator-command.mjs');
  expect(emulatorCommand).toContain(FIREBASE_CLI);
  expect(ci).toContain('npm run test:rules');
  expect(ci).toContain('npm run test:rules');
  // #521: Deploy reaches the CLI only through the batching helper, which pins it.
  expect(readFileSync('scripts/deploy-firebase-surfaces.mjs', 'utf8')).toContain(FIREBASE_CLI);
  expect(ci).not.toContain('firebase-tools@latest');
  expect(deploy).not.toContain('firebase-tools@latest');
  expect(emulatorCommand).not.toContain('firebase-tools@latest');
});

it('runs the rules emulator under the same project ID as the rules harness', () => {
  expect(emulatorCommand).toContain("RULES_PROJECT_ID = 'dow-new-eden-rules-test'");
  expect(emulatorCommand).toMatch(
    /emulators:exec[\s\S]*?--project[\s\S]*?RULES_PROJECT_ID/,
  );
});

it('coordinates emulator commands and gives rules tests an isolated fallback slot', () => {
  expect(emulatorCommand).toContain('reserveAvailableEmulatorSlot');
  expect(emulatorCommand).toContain('firebaseConfigForSlot');
  expect(emulatorCommand).toContain('releaseEmulatorSlot');
  expect(packageJson.scripts['coordination:status']).toContain(
    'emulator-resource-registry.mjs status',
  );
});

it('applies a release fragment and updates release metadata', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-release-finalizer-'));
  const lanePath = resolve(root, 'release-lane.json');
  const baseVersion = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
  const nextVersion = nextReleaseVersion(baseVersion);
  try {
    await mkdir(resolve(root, 'src'), { recursive: true });
    await writeFile(resolve(root, 'package.json'), readFileSync('package.json', 'utf8'));
    await writeFile(resolve(root, 'package-lock.json'), readFileSync('package-lock.json', 'utf8'));
    await writeFile(resolve(root, 'src/changelog.ts'), readFileSync('src/changelog.ts', 'utf8'));

    await prepareReleaseFragmentFile(lanePath, {
      taskId: 'finalizer-task',
      worktree: root,
      baseVersion,
      baseMainSha: 'main-a',
      changes: ['A validated finalizer note.'],
    });
    await applyReleaseFragment(lanePath, {
      taskId: 'finalizer-task',
      repositoryDirectory: root,
      currentMainSha: 'main-a',
    });

    const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
    expect(packageJson.version).toBe(nextVersion);
    expect(await readFile(resolve(root, 'src/changelog.ts'), 'utf8')).toContain(
      'A validated finalizer note.',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(`${lanePath}.lock`, { force: true });
  }
});

it('records configured slots in the shared worktree coordination file', () => {
  expect(configureEmulatorCommand).toContain('reserveAvailableConfiguredEmulatorSlot');
  expect(configureEmulatorCommand).toContain("args[0] === 'auto'");
  expect(configureEmulatorCommand).toContain('const selectedSlot = configuration.slot');
  expect(configureEmulatorCommand).toContain('firebaseConfigForSlot(baseConfig, selectedSlot)');
  expect(configureEmulatorCommand).toContain('emulatorEnvironmentForSlot(selectedSlot)');
  expect(configureEmulatorCommand).toContain('releaseConfiguredEmulatorSlot');
});

it('deploys named batches non-interactively with --force through the pinned CLI', () => {
  // #521: Deploy's only route to the CLI is the batching helper.
  const helper = readFileSync('scripts/deploy-firebase-surfaces.mjs', 'utf8');
  const deployment = helper.slice(helper.indexOf(`'${FIREBASE_CLI}', 'deploy'`));

  expect(deployment).toContain("'--non-interactive'");
  expect(deployment).toContain("'--force'");
});

it('keeps local Functions predeploy compilation while verifying CI artifacts', () => {
  expect(readFileSync('firebase.json', 'utf8')).toContain('CI_VERIFIED_ARTIFACTS');
  expect(readFileSync('firebase.json', 'utf8')).toContain('verify-functions-artifact.mjs');
  expect(deploy).toContain('CI_VERIFIED_ARTIFACTS: \'1\'');
});

it('expires server-only join-attempt limiter records without indexing their timestamp', () => {
  expect(firestoreIndexes.fieldOverrides).toContainEqual({
    collectionGroup: 'joinAttemptLimits',
    fieldPath: 'expiresAt',
    ttl: true,
    indexes: [],
  });
});

it('indexes the GM receipts panel audience pages, which filter by source and order by time (#115)', () => {
  const { indexes } = JSON.parse(readFileSync('firestore.indexes.json', 'utf8')) as {
    indexes: ReadonlyArray<{ collectionGroup: string; queryScope: string; fields: ReadonlyArray<Record<string, string>> }>;
  };
  expect(indexes).toContainEqual({
    collectionGroup: 'actionAuditDetails',
    queryScope: 'COLLECTION',
    fields: [
      { fieldPath: 'resolutionSource', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ],
  });
});

it('keeps documentation and roadmap checks separate from application jobs and deployment', () => {
  expect(ci).not.toContain('paths-ignore:');
  expect(ci).toContain("'!**/*.md'");
  expect(ci).toContain("'docs/IMPLEMENTATION_PROGRESS.md'");
  expect(ci).toContain('Check prompt catalog and generated views');
  expect(ci).toContain("if: steps.change_scope.outputs.roadmap_changed == 'true'");
  expect(ci).toContain('run: npm run roadmap:check');
  expect(ci).toContain('npm run coordination:docs');
  expect(ci).toContain("if: steps.change_scope.outputs.documentation_only == 'true'");
  expect(ci).toContain("if: steps.change_scope.outputs.unit == 'true'");
  expect(ci).toContain("if: steps.change_scope.outputs.functions == 'true'");
  expect(ci).toContain("if: steps.change_scope.outputs.firestore == 'true'");
  expect(ci).not.toContain('implementation-registration');
  expect(deploy).toContain('branches: [main]');
  expect(deploy).not.toContain('paths-ignore:');
});
