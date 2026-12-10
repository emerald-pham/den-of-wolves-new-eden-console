import { execFile, execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { promisify } from 'node:util';
import {
  amendCoordinationEntry,
  beginCoordinationEntry,
  chooseAvailableEmulatorSlot,
  changedFilesBaseRef,
  finishCoordinationEntry,
  forecastCoordinationConflicts,
  isPortFree,
  parseChangelogSnapshot,
  parseCoordinationState,
  prepareValidationEmulator,
  readReleaseState,
  cleanupValidationEmulator,
  releaseConfiguredEmulatorSlot,
  reserveAvailableConfiguredEmulatorSlot,
  reserveConfiguredEmulatorSlot,
  reserveEmulatorSlot,
  validationPlanForFiles,
  validationCommandArguments,
  validationCommandSpec,
  validateCoordinationEntry,
  validateReleaseCompletion,
} from '../../scripts/emulator-resource-registry.mjs';

const repositoryDirectory = process.cwd();
const execFileAsync = promisify(execFile);

async function fixture() {
  const directory = await mkdtemp(resolve(tmpdir(), `emulator-registry-${randomUUID()}-`));
  return { directory, filePath: resolve(directory, 'coordination.json') };
}

// coordination begin reads the branch of the process's working directory and refuses main or a detached
// HEAD, so a test that begins an entry runs inside its own fixture checkout on a named lane branch (#530),
// whatever the branch of the checkout running the suite.
async function inLaneCheckout<T>(directory: string, run: () => Promise<T>, branch = 'tooling/registry-fixture'): Promise<T> {
  const git = (...args: string[]) => execFileAsync('git', args, { cwd: directory });
  await git('init', '-b', 'main');
  await git('config', 'user.email', 'runtime@example.test');
  await git('config', 'user.name', 'Runtime Test');
  await writeFile(resolve(directory, 'README.md'), 'fixture\n');
  await writeFile(resolve(directory, '.gitignore'), 'coordination.json*\n');
  await git('add', 'README.md', '.gitignore');
  await git('commit', '-m', 'fixture');
  if (branch === 'HEAD') await git('switch', '--detach');
  else if (branch !== 'main') await git('switch', '-c', branch);
  const original = process.cwd();
  process.chdir(directory);
  try {
    return await run();
  } finally {
    process.chdir(original);
  }
}

function releaseSnapshot(changedFiles: readonly string[], branchSha = 'validated-branch') {
  return {
    // eslint-disable-next-line no-restricted-syntax -- one rev-parse per release snapshot
    branchName: execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: process.cwd(), encoding: 'utf8' }).trim(),
    branchSha,
    mainSha: 'main-sha',
    originMainSha: 'main-sha',
    mainContainsBranch: true,
    mainIsAncestorOfBranch: true,
    worktreeClean: true,
    changedFiles: [...changedFiles],
    branchVersion: '0.3.28',
    mainVersion: '0.3.28',
    branchLockVersion: '0.3.28',
    mainLockVersion: '0.3.28',
    branchChangelog: [{ version: '0.3.28', source: 'current release' }],
    mainChangelog: [{ version: '0.3.28', source: 'current release' }],
  };
}

async function releaseGitFixture({ largeDiff = false, versionBump = false }: { largeDiff?: boolean; versionBump?: boolean } = {}) {
  const root = await mkdtemp(resolve(tmpdir(), `emulator-release-${randomUUID()}-`));
  const remote = resolve(root, 'remote.git');
  const directory = resolve(root, 'checkout');
  await execFileAsync('git', ['init', '--bare', remote]);
  await execFileAsync('git', ['init', '-b', 'main', directory]);
  await execFileAsync('git', ['config', 'user.email', 'runtime@example.test'], { cwd: directory });
  await execFileAsync('git', ['config', 'user.name', 'Runtime Test'], { cwd: directory });
  await execFileAsync('git', ['remote', 'add', 'origin', remote], { cwd: directory });
  await mkdir(resolve(directory, 'src'), { recursive: true });
  await mkdir(resolve(directory, 'scripts'), { recursive: true });
  await writeFile(resolve(directory, 'package.json'), '{"name":"release-fixture","version":"1.0.0"}\n');
  await writeFile(resolve(directory, 'package-lock.json'), '{"name":"release-fixture","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"release-fixture","version":"1.0.0"}}}\n');
  await writeFile(resolve(directory, 'src/changelog.ts'), 'export const entries = [{ version: APP_VERSION, text: \'fixture\' }];\n');
  await execFileAsync('git', ['add', '.'], { cwd: directory });
  await execFileAsync('git', ['commit', '-m', 'fixture baseline'], { cwd: directory });
  await execFileAsync('git', ['push', '-u', 'origin', 'main'], { cwd: directory });
  await execFileAsync('git', ['switch', '-c', 'tooling/late-registration'], { cwd: directory });
  await writeFile(resolve(directory, 'scripts/task.mjs'), 'export const task = true;\n');
  if (largeDiff) {
    await writeFile(
      resolve(directory, 'scripts/catalog-sized-change.mjs'),
      `export const catalog = ${JSON.stringify('x'.repeat(1_100_000))};\n`,
    );
  }
  if (versionBump) {
    await writeFile(resolve(directory, 'package.json'), '{"name":"release-fixture","version":"1.0.1"}\n');
    await writeFile(resolve(directory, 'package-lock.json'), '{"name":"release-fixture","version":"1.0.1","lockfileVersion":3,"packages":{"":{"name":"release-fixture","version":"1.0.1"}}}\n');
  }
  await execFileAsync('git', ['add', 'scripts', 'package.json', 'package-lock.json'], { cwd: directory });
  await execFileAsync('git', ['commit', '-m', 'candidate change'], { cwd: directory });
  const branchSha = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: directory })).stdout.trim();
  const mainSha = (await execFileAsync('git', ['rev-parse', 'main'], { cwd: directory })).stdout.trim();
  return { root, directory, branchSha, mainSha };
}

async function waitForFile(path: string, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return await readFile(path, 'utf8');
    } catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
      if (code !== 'ENOENT') throw error;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
  }
  throw new Error(`Timed out waiting for ${path}.`);
}

describe('simplified coordination registry', () => {
  it('preserves existing records while making source scopes advisory', () => {
    const state = parseCoordinationState(JSON.stringify({
      version: 1,
      entries: [{ id: 'legacy', worktree: '/other/worktree', status: 'active', scopes: ['src/store'] }],
      reservations: [],
      configurations: [],
      retainedField: 'untouched',
    }));

    expect(state.retainedField).toBe('untouched');
    const sourceForecast = forecastCoordinationConflicts({
      activeEntries: state.entries,
      worktree: repositoryDirectory,
      scopes: ['src/store/sessionService.ts'],
    });
    expect(sourceForecast.blocked).toBe(false);
  });

  it('blocks central claims and concrete shared resources across worktrees', () => {
    const owner = {
      id: 'owner',
      worktree: '/other/worktree',
      status: 'active',
      claims: ['package.json'],
      resources: ['firebase-emulator:0'],
      startedAt: '2026-09-11T00:00:00.000Z',
    };

    expect(forecastCoordinationConflicts({
      activeEntries: [owner],
      worktree: repositoryDirectory,
      claims: ['package.json'],
    }).blocked).toBe(true);
    expect(forecastCoordinationConflicts({
      activeEntries: [owner],
      worktree: repositoryDirectory,
      resources: ['firebase-emulator:0'],
    }).conflicts[0]?.type).toBe('resource');
  });

  it('keeps emulator slots isolated without age-based takeover', () => {
    expect(chooseAvailableEmulatorSlot({
      preferredSlot: 0,
      availableSlots: [0, 1],
      worktree: '/current/worktree',
      kind: 'firebase',
      reservations: [{ slot: 0, worktree: '/other/worktree', kind: 'firebase', pid: 1 }],
    })).toBe(1);

    return fixture().then(async ({ directory, filePath }) => {
      try {
        const first = await reserveConfiguredEmulatorSlot({
          filePath,
          slot: 0,
          worktree: '/other/worktree',
          ports: [5500],
          portCheck: async () => true,
        });
        await expect(reserveConfiguredEmulatorSlot({
          filePath,
          slot: 0,
          worktree: '/current/worktree',
          ports: [5500],
          portCheck: async () => true,
        })).rejects.toThrow(/Cannot claim emulator slot 0/);
        await releaseConfiguredEmulatorSlot(first, filePath);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  it('keeps an allocated row owned through foreign coordination updates until its worktree is gone', async () => {
    const { directory, filePath } = await fixture();
    const starter = resolve(directory, 'starter-worktree');
    const secondRun = resolve(directory, 'second-run-worktree');
    // Fake ports: the stubbed port check never probes a real listener.
    const allocation = {
      filePath,
      availableSlots: [3, 4],
      portsForSlot: (slot: number) => [59_000 + slot],
      portCheck: async () => true,
    };
    try {
      await inLaneCheckout(directory, async () => {
        await mkdir(starter);
        await mkdir(secondRun);
        const allocated = await reserveAvailableConfiguredEmulatorSlot({ ...allocation, worktree: starter });
        expect(allocated.slot).toBe(3);

        // An unrelated worker registers before the starter launches anything:
        // the starter has no coordination entry and no process reservation yet.
        const foreign = await beginCoordinationEntry(filePath, {
          intent: 'unrelated foreign registration',
          'work-type': 'tooling',
        });
        const second = await reserveAvailableConfiguredEmulatorSlot({
          ...allocation,
          preferredSlot: allocated.slot,
          worktree: secondRun,
        });
        expect(second.slot).toBe(4);
        const afterBegin = parseCoordinationState(await readFile(filePath, 'utf8'));
        expect(afterBegin.configurations.find((configuration) => configuration.slot === 3))
          .toMatchObject({ id: allocated.id, worktree: starter });

        // Once the starter's worktree no longer exists, the next unrelated
        // update may still retire its abandoned row.
        await rm(starter, { recursive: true, force: true });
        await amendCoordinationEntry(filePath, { id: foreign.id, resources: 'pt4-fixture-resource' });
        const afterRemoval = parseCoordinationState(await readFile(filePath, 'utf8'));
        expect(afterRemoval.configurations.map((configuration) => configuration.id)).toEqual([second.id]);
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('returns only a failed starter\'s row and restores the row it displaced', async () => {
    const { directory, filePath } = await fixture();
    const owner = resolve(directory, 'owner-worktree');
    const foreign = resolve(directory, 'foreign-worktree');
    const free = async () => true;
    try {
      await mkdir(owner);
      await mkdir(foreign);
      const preexisting = await reserveConfiguredEmulatorSlot({ filePath, slot: 2, worktree: owner, ports: [59_002], portCheck: free });
      const foreignRow = await reserveConfiguredEmulatorSlot({ filePath, slot: 5, worktree: foreign, ports: [59_005], portCheck: free });
      const foreignChild = await reserveEmulatorSlot({
        filePath, slot: 5, worktree: foreign, kind: 'rules', command: 'pt4 fixture', ports: [59_105], portCheck: free,
      });

      const started = await reserveAvailableConfiguredEmulatorSlot({
        filePath, worktree: owner, availableSlots: [3], portsForSlot: (slot: number) => [59_000 + slot], portCheck: free,
      });
      expect(started.slot).toBe(3);
      // Startup fails before anything launches: return what this run created.
      await releaseConfiguredEmulatorSlot(started, filePath);

      const state = parseCoordinationState(await readFile(filePath, 'utf8'));
      expect([...state.configurations].sort((left, right) => left.slot - right.slot)).toEqual([preexisting, foreignRow]);
      expect(state.reservations).toEqual([foreignChild]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('does not restore a displaced row over a slot another worktree has since claimed', async () => {
    const { directory, filePath } = await fixture();
    const owner = resolve(directory, 'owner-worktree');
    const other = resolve(directory, 'other-worktree');
    const free = async () => true;
    const portsForSlot = (slot: number) => [59_000 + slot];
    try {
      await mkdir(owner);
      await mkdir(other);
      await reserveConfiguredEmulatorSlot({ filePath, slot: 2, worktree: owner, ports: [59_002], portCheck: free });
      const started = await reserveAvailableConfiguredEmulatorSlot({ filePath, worktree: owner, availableSlots: [3], portsForSlot, portCheck: free });
      const claimant = await reserveAvailableConfiguredEmulatorSlot({ filePath, worktree: other, availableSlots: [2], portsForSlot, portCheck: free });
      await releaseConfiguredEmulatorSlot(started, filePath);

      const state = parseCoordinationState(await readFile(filePath, 'utf8'));
      expect(state.configurations).toEqual([claimant]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('restores pre-existing local configuration and its row when the configure step fails', async () => {
    const { directory, filePath } = await fixture();
    const worktree = resolve(directory, 'configured-worktree');
    const localConfigPath = resolve(worktree, 'firebase.local.json');
    const localEnvironmentPath = resolve(worktree, '.env.emulators.local');
    // Typed by scripts/configure-emulator-slot.d.mts.
    const configure = await import('../../scripts/configure-emulator-slot.mjs');
    try {
      await mkdir(worktree);
      await writeFile(resolve(worktree, 'firebase.json'), `${JSON.stringify({ emulators: {} })}\n`);
      await writeFile(localConfigPath, 'pre-existing firebase.local.json\n');
      await writeFile(localEnvironmentPath, 'pre-existing .env.emulators.local\n');
      const preexisting = await reserveConfiguredEmulatorSlot({ filePath, slot: 2, worktree, ports: [59_002], portCheck: async () => true });

      await expect(configure.configureEmulatorSlot({
        slot: 3,
        repositoryDirectory: worktree,
        coordinationPath: filePath,
        // Never probe real listeners from this fixture.
        portCheck: async () => true,
        // The Firebase file is replaced before the environment write fails.
        write: async (path, content) => {
          if (path !== localEnvironmentPath) return writeFile(path, content);
          await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
          throw new Error('fixture write failure');
        },
      })).rejects.toThrow('fixture write failure');

      expect(await readFile(localConfigPath, 'utf8')).toBe('pre-existing firebase.local.json\n');
      expect(await readFile(localEnvironmentPath, 'utf8')).toBe('pre-existing .env.emulators.local\n');
      const state = parseCoordinationState(await readFile(filePath, 'utf8'));
      expect(state.configurations).toEqual([preexisting]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('serializes stale-lock recovery and preserves concurrent configuration writes', async () => {
    const { directory, filePath } = await fixture();
    const lockPath = `${filePath}.lock`;
    const recoveryPath = `${lockPath}.recovery`;
    try {
      await writeFile(lockPath, `${JSON.stringify({ pid: 999_999_999, token: 'stale-owner' })}\n`);
      const first = reserveConfiguredEmulatorSlot({
        filePath,
        slot: 0,
        worktree: '/worktrees/first',
        ports: [5600],
        portCheck: async () => true,
      });
      await expect(waitForFile(recoveryPath)).resolves.toContain('pid');
      const second = reserveConfiguredEmulatorSlot({
        filePath,
        slot: 1,
        worktree: '/worktrees/second',
        ports: [5610],
        portCheck: async () => true,
      });
      const [firstConfiguration, secondConfiguration] = await Promise.all([first, second]);
      const state = JSON.parse(await readFile(filePath, 'utf8'));
      expect(state.configurations.map((configuration: { id: string }) => configuration.id).sort())
        .toEqual([firstConfiguration.id, secondConfiguration.id].sort());
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('serializes same-worktree validation setup before reserving an emulator row', async () => {
    const root = await mkdtemp(resolve(tmpdir(), `validation-setup-${randomUUID()}-`));
    const filePath = resolve(root, 'coordination.json');
    const configurationPath = resolve(root, 'firebase.local.json');
    const environmentPath = resolve(root, '.env.emulators.local');
    const activeConfigurations: Array<{ id: string; slot: number; worktree: string }> = [];
    let reserveCalls = 0;
    const reserve = async () => {
      const configuration = { id: `configuration-${++reserveCalls}`, slot: reserveCalls - 1, worktree: root };
      activeConfigurations.splice(0, activeConfigurations.length, configuration);
      return configuration;
    };
    const release = async (configuration: { id: string }) => {
      const index = activeConfigurations.findIndex((candidate) => candidate.id === configuration.id);
      if (index >= 0) activeConfigurations.splice(index, 1);
    };
    try {
      const [first, second] = await Promise.all([
        prepareValidationEmulator({
          environment: {}, repositoryDirectory: root, coordinationPath: filePath,
          localFirebaseConfigPath: configurationPath, localEnvironmentPath: environmentPath,
          reserve, release, baseConfig: { emulators: {} },
        }),
        prepareValidationEmulator({
          environment: {}, repositoryDirectory: root, coordinationPath: filePath,
          localFirebaseConfigPath: configurationPath, localEnvironmentPath: environmentPath,
          reserve, release, baseConfig: { emulators: {} },
        }),
      ]);

      const results = [first, second];
      const created = results.find((result) => result.created);
      const reused = results.find((result) => !result.created);
      expect(reserveCalls).toBe(1);
      expect(created).toBeDefined();
      expect(reused).toBeDefined();
      if (!created || !reused) throw new Error('same-worktree setup did not produce one owner and one reuse');
      expect(created.configurationId).toBeDefined();
      expect(created.files).toHaveLength(2);
      expect(reused.configurationId).toBeUndefined();
      expect(reused.files).toEqual([]);
      expect(activeConfigurations).toEqual([{ id: created.configurationId!, slot: created.slot!, worktree: root }]);
      expect(await readFile(configurationPath, 'utf8')).toContain('firestore');
      await cleanupValidationEmulator(created, { release });
      expect(activeConfigurations).toEqual([]);
      await expect(readFile(configurationPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(environmentPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('releases its configuration when cleanup cannot unlink an owned file', async () => {
    const root = await mkdtemp(resolve(tmpdir(), `validation-cleanup-${randomUUID()}-`));
    const configurationPath = resolve(root, 'firebase.local.json');
    const environmentPath = resolve(root, '.env.emulators.local');
    const configuration = { id: 'configuration-owned', slot: 0, worktree: root };
    const released: string[] = [];
    try {
      const prepared = await prepareValidationEmulator({
        environment: {}, repositoryDirectory: root, coordinationPath: resolve(root, 'coordination.json'),
        localFirebaseConfigPath: configurationPath, localEnvironmentPath: environmentPath,
        reserve: async () => configuration,
        release: async (owned: { id: string }) => { released.push(owned.id); },
        baseConfig: { emulators: {} },
      });
      await writeFile(configurationPath, 'replacement-owned-by-another-process\n');
      await chmod(root, 0o500);
      await expect(cleanupValidationEmulator(prepared, {
        release: async (owned: { id: string }) => { released.push(owned.id); },
      })).rejects.toMatchObject({ code: 'EACCES' });
      expect(released).toEqual(['configuration-owned']);
      await chmod(root, 0o700);
      expect(await readFile(configurationPath, 'utf8')).toBe('replacement-owned-by-another-process\n');
    } finally {
      await chmod(root, 0o700).catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('supports begin, amend, park, and resume without a session artifact', async () => {
    const { directory, filePath } = await fixture();
    try {
      await execFileAsync('git', ['init', '-b', 'main'], { cwd: directory });
      await execFileAsync('git', ['config', 'user.email', 'runtime@example.test'], { cwd: directory });
      await execFileAsync('git', ['config', 'user.name', 'Runtime Test'], { cwd: directory });
      await writeFile(resolve(directory, 'README.md'), 'fixture\n');
      await writeFile(resolve(directory, '.gitignore'), 'coordination.json*\n');
      await execFileAsync('git', ['add', 'README.md', '.gitignore'], { cwd: directory });
      await execFileAsync('git', ['commit', '-m', 'fixture'], { cwd: directory });
      await execFileAsync('git', ['switch', '-c', 'tooling/runtime'], { cwd: directory });
      const scriptUrl = pathToFileURL(resolve(repositoryDirectory, 'scripts/emulator-resource-registry.mjs')).href;
      const code = `
        import { beginCoordinationEntry, amendCoordinationEntry, parkCoordinationEntry, resumeCoordinationEntry } from ${JSON.stringify(scriptUrl)};
        const filePath = ${JSON.stringify(filePath)};
        const started = await beginCoordinationEntry(filePath, { intent: 'runtime lifecycle', 'work-type': 'tooling', scope: 'scripts/runtime.mjs', claims: 'validation-queue' });
        if (started.status !== 'active' || started.sessionGoals !== undefined) throw new Error('begin lifecycle failed');
        const amended = await amendCoordinationEntry(filePath, { id: started.id, resources: 'firebase-emulator:1' });
        if (!amended.resources.includes('firebase-emulator:1')) throw new Error('amend lifecycle failed');
        const checkpoint = (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
        const parked = await parkCoordinationEntry(filePath, { id: started.id, 'checkpoint-sha': checkpoint, 'next-action': 'resume after review' });
        if (parked.status !== 'parked') throw new Error('park lifecycle failed');
        const resumed = await resumeCoordinationEntry(filePath, { id: started.id });
        if (resumed.status !== 'active' || resumed.parked?.status !== 'resumed') throw new Error('resume lifecycle failed');
      `;
      await execFileAsync(process.execPath, ['--input-type=module', '--eval', code], { cwd: directory });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses to begin coordination work on main or a detached HEAD, and registers nothing', async () => {
    for (const [branch, refusal] of [['main', /refuses to register work directly on main/],
      ['HEAD', /requires an attached branch/]] as const) {
      const { directory, filePath } = await fixture();
      try {
        await inLaneCheckout(directory, async () => {
          await expect(beginCoordinationEntry(filePath, { intent: `begin on ${branch}`, 'work-type': 'tooling' }))
            .rejects.toThrow(refusal);
          await expect(readFile(filePath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
        }, branch);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  });

  it('runs validation outside the coordination lock and records a simple result', async () => {
    const { directory, filePath } = await fixture();
    let runnerStarted: () => void = () => undefined;
    const runnerReady = new Promise<void>((resolvePromise) => { runnerStarted = resolvePromise; });
    let releaseRunner: () => void = () => undefined;
    const runnerReleased = new Promise<void>((resolvePromise) => { releaseRunner = resolvePromise; });
    try {
      await inLaneCheckout(directory, async () => {
        const started = await beginCoordinationEntry(filePath, {
          intent: 'short lock validation',
          'work-type': 'tooling',
          scope: 'scripts/runtime.mjs',
        });
        const release = releaseSnapshot(['scripts/runtime.mjs']);
        const validation = validateCoordinationEntry(filePath, {
          id: started.id,
          release,
          commandRunner: async () => {
            runnerStarted();
            await runnerReleased;
          },
        });
        await runnerReady;

        // While the runner works, no coordination lock file exists, so another
        // command reserves at once. This reads the lock itself rather than racing
        // the reservation against a wall-clock budget, which load could exhaust.
        await expect(readFile(`${filePath}.lock`, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
        const reservation = await reserveConfiguredEmulatorSlot({
          filePath,
          slot: 0,
          worktree: repositoryDirectory,
          ports: [5600],
          portCheck: async () => true,
        });
        await releaseConfiguredEmulatorSlot(reservation, filePath);
        releaseRunner();
        const completed = await validation;
        expect(completed.validation?.passed).toBe(true);
        expect(completed.validation?.commitSha).toBe('validated-branch');
        expect(completed.validation?.profile.kind).toBe('tooling');
        expect(completed.validation?.outcomes.length).toBeGreaterThan(0);
      });
    } finally {
      releaseRunner();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('binds security-governance validation and finish to an approved exact-HEAD GPT-6.1 Sol receipt', async () => {
    const { directory, filePath } = await fixture();
    const commitSha = 'a'.repeat(40);
    const receipt = {
      version: 1,
      kind: 'independent-security-review',
      reviewerModel: 'gpt-6.1-sol',
      reasoningEffort: 'xhigh',
      outcome: 'approved',
      commitSha,
      summary: 'Exact-HEAD security-governance review passed.',
      reviewedAt: '2026-09-19T17:30:00.000Z',
    };
    try {
      await inLaneCheckout(directory, async () => {
        const release = releaseSnapshot(['security/threat-model.json'], commitSha);
        const started = await beginCoordinationEntry(filePath, {
          intent: 'security governance receipt',
          'work-type': 'tooling',
        });
        await expect(validateCoordinationEntry(filePath, {
          id: started.id,
          release,
          'independent-review': 'looks good',
          commandRunner: async () => undefined,
        })).rejects.toThrow(/structured JSON receipt/);
        await expect(validateCoordinationEntry(filePath, {
          id: started.id,
          release,
          'independent-review': JSON.stringify({ ...receipt, commitSha: 'b'.repeat(40) }),
          commandRunner: async () => undefined,
        })).rejects.toThrow(/approve exact HEAD/);
        await expect(validateCoordinationEntry(filePath, {
          id: started.id,
          release,
          'independent-review': JSON.stringify({ ...receipt, reviewerModel: 'gpt-5.6-terra' }),
          commandRunner: async () => undefined,
        })).rejects.toThrow(/GPT-6.1 Sol xhigh/);

        const completed = await validateCoordinationEntry(filePath, {
          id: started.id,
          release,
          'independent-review': JSON.stringify(receipt),
          commandRunner: async () => undefined,
        });
        expect(completed.validation?.review).toEqual(receipt);
        const recordedValidation = completed.validation;
        if (!recordedValidation) throw new Error('security validation was not recorded');
        const releaseWithProfile = { ...release, validationProfile: recordedValidation.profile };
        expect(() => validateReleaseCompletion({
          entry: { ...completed, validation: { ...recordedValidation, review: 'looks good' } },
          release: releaseWithProfile,
        })).toThrow(/structured JSON receipt/);
        expect(() => validateReleaseCompletion({
          entry: completed,
          release: releaseWithProfile,
        })).not.toThrow();
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('runs a diff check for an unchanged candidate instead of recording an empty pass', async () => {
    const { directory, filePath } = await fixture();
    try {
      await inLaneCheckout(directory, async () => {
        const started = await beginCoordinationEntry(filePath, {
          intent: 'unchanged validation',
          'work-type': 'tooling',
        });
        const commands: string[] = [];
        const completed = await validateCoordinationEntry(filePath, {
          id: started.id,
          release: releaseSnapshot([]),
          commandRunner: async (command) => { commands.push(command); },
        });
        expect(completed.validation?.profile.kind).toBe('no-changes');
        expect(commands).toEqual(['git diff --check']);
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects reuse for a dirty candidate and verifies a clean landed finish', async () => {
    const { directory, filePath } = await fixture();
    try {
      await inLaneCheckout(directory, async () => {
        const started = await beginCoordinationEntry(filePath, { intent: 'finish lifecycle', 'work-type': 'tooling' });
        const release = releaseSnapshot(['scripts/runtime.mjs']);
        const validated = await validateCoordinationEntry(filePath, {
          id: started.id,
          release,
          commandRunner: async () => undefined,
        });
        await expect(validateCoordinationEntry(filePath, {
          id: started.id,
          release: { ...release, worktreeClean: false },
          commandRunner: async () => { throw new Error('dirty candidate was executed'); },
        })).rejects.toThrow(/clean branch/);

        const packageJson = JSON.parse(await readFile(resolve(repositoryDirectory, 'package.json'), 'utf8'));
        const changelogSource = await readFile(resolve(repositoryDirectory, 'src/changelog.ts'), 'utf8');
        const currentChangelog = parseChangelogSnapshot(changelogSource, packageJson.version);
        const finished = await finishCoordinationEntry(filePath, {
          id: started.id,
          outcome: 'landed',
          release: {
            ...release,
            branchSha: validated.validation?.commitSha ?? 'validated-branch',
            branchVersion: packageJson.version,
            mainVersion: packageJson.version,
            branchLockVersion: packageJson.version,
            mainLockVersion: packageJson.version,
            branchChangelog: currentChangelog,
            mainChangelog: currentChangelog,
          },
        });
        expect(finished.status).toBe('complete');
        expect(finished.outcome).toBe('landed');
        expect(finished.pushed).toBe(true);
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('classifies tooling changes with the affected validation profile', () => {
    const plan = validationPlanForFiles(['scripts/runtime.mjs']);
    expect(plan.profile.kind).toBe('tooling');
    expect(plan.requiresReview).toBe(false);
    expect(plan.commands).toContain('npm run lint');
  });

  it('passes release metadata-only evidence through the focused UI plan', () => {
    const plan = validationPlanForFiles([
      'package.json',
      'package-lock.json',
      'src/changelog.ts',
      'scripts/prompt-611-render.mjs',
      'src/index.css',
    ], { versionMetadataOnly: true });
    expect(plan.profile.kind).toBe('focused');
    expect(plan.commands).toContain('npm run test:ticker:browser');
    expect(plan.commands).toContain('node scripts/prompt-637-render-performance.mjs');
    expect(plan.commands).toContain('node scripts/check-bundle-size.mjs');
    expect(plan.commands).not.toContain('npm run test:all');
    expect(plan.commands).not.toContain('npm run build --prefix functions');
  });

  it('maps generated-roadmap validation to the executable npm script', () => {
    expect(validationCommandSpec('npm run roadmap:check'))
      .toEqual({ executable: 'npm', args: ['run', 'roadmap:check'] });
    expect(validationCommandSpec('npm run test:unit'))
      .toEqual({ executable: 'npm', args: ['run', 'test:unit'] });
    expect(validationCommandSpec('npm run test:typography:browser'))
      .toEqual({ executable: 'npm', args: ['run', 'test:typography:browser'] });
    expect(validationCommandSpec('node scripts/prompt-637-render-performance.mjs'))
      .toEqual({ executable: 'node', args: ['scripts/prompt-637-render-performance.mjs'] });
    expect(validationCommandSpec('node scripts/check-bundle-size.mjs'))
      .toEqual({ executable: 'node', args: ['scripts/check-bundle-size.mjs'] });
    expect(validationCommandArguments('npm run roadmap:check')).toEqual(['run', 'roadmap:check']);
    expect(validationCommandArguments('npm run test:unit')).toEqual(['run', 'test:unit']);
    expect(validationCommandArguments('npm run test:typography:browser'))
      .toEqual(['run', 'test:typography:browser']);
    expect(validationCommandArguments('node scripts/prompt-637-render-performance.mjs'))
      .toEqual(['scripts/prompt-637-render-performance.mjs']);
    expect(validationCommandArguments('node scripts/check-bundle-size.mjs'))
      .toEqual(['scripts/check-bundle-size.mjs']);
    expect(() => validationCommandSpec('npm run unknown-check')).toThrow(/No executable validation mapping/);
    expect(() => validationCommandArguments('npm run unknown-check')).toThrow(/No executable validation mapping/);
  });

  it('keeps executable command display strings unchanged in the validation receipt plan', () => {
    const plan = validationPlanForFiles([
      'src/index.css',
      'scripts/prompt-603-render.mjs',
    ]);
    expect(plan.commands).toContain('node scripts/prompt-637-render-performance.mjs');
    expect(plan.commands).toContain('node scripts/check-bundle-size.mjs');
    expect(plan.commands).not.toContain('npm scripts/prompt-637-render-performance.mjs');
    expect(plan.commands).not.toContain('npm scripts/check-bundle-size.mjs');
  });

  it('uses current main for late registration and keeps the validated diff after landing', () => {
    expect(changedFilesBaseRef({
      mainSha: 'current-main',
      startBranchSha: 'candidate',
      mainContainsBranch: false,
      mainIsAncestorOfBranch: true,
    })).toBe('current-main');
    expect(changedFilesBaseRef({
      mainSha: 'landed-main',
      startBranchSha: 'candidate',
      mainContainsBranch: true,
      mainIsAncestorOfBranch: true,
      validatedBaseSha: 'validated-main',
      validatedBaseIsAncestorOfMain: true,
    })).toBe('validated-main');
  });

  it('derives late-registration files from current main and retains them after landing', async () => {
    const fixtureState = await releaseGitFixture();
    try {
      const beforeLanding = await readReleaseState({
        cwd: fixtureState.directory,
        startBranchSha: fixtureState.branchSha,
      });
      expect(beforeLanding.mainSha).toBe(fixtureState.mainSha);
      expect(beforeLanding.mainIsAncestorOfBranch).toBe(true);
      expect(beforeLanding.changedFiles).toContain('scripts/task.mjs');
      const validation = {
        passed: true,
        commitSha: fixtureState.branchSha,
        profile: beforeLanding.validationProfile!,
        files: beforeLanding.changedFiles,
        commands: [],
        outcomes: [],
        baseSha: beforeLanding.validationProfile?.evidence?.baseSha as string,
        diffIdentity: beforeLanding.validationProfile?.evidence?.diffIdentity as string,
        validatedAt: '2026-09-11T00:00:00.000Z',
      };
      await execFileAsync('git', ['switch', 'main'], { cwd: fixtureState.directory });
      await execFileAsync('git', ['merge', '--ff-only', 'tooling/late-registration'], { cwd: fixtureState.directory });
      await execFileAsync('git', ['push', 'origin', 'main'], { cwd: fixtureState.directory });
      await execFileAsync('git', ['switch', 'tooling/late-registration'], { cwd: fixtureState.directory });
      const afterLanding = await readReleaseState({
        cwd: fixtureState.directory,
        startBranchSha: fixtureState.branchSha,
        validation,
      });
      expect(afterLanding.mainContainsBranch).toBe(true);
      expect(afterLanding.changedFiles).toContain('scripts/task.mjs');
      expect(afterLanding.validationProfile?.evidence?.baseSha).toBe(beforeLanding.validationProfile?.evidence?.baseSha);
    } finally {
      await rm(fixtureState.root, { recursive: true, force: true });
    }
  });

  it('reads an actual release state whose diff exceeds git\'s default output buffer', async () => {
    const fixtureState = await releaseGitFixture({ largeDiff: true });
    try {
      const release = await readReleaseState({
        cwd: fixtureState.directory,
        startBranchSha: fixtureState.branchSha,
      });
      expect(release.changedFiles).toContain('scripts/catalog-sized-change.mjs');
      expect(release.validationProfile?.evidence?.diffIdentity).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await rm(fixtureState.root, { recursive: true, force: true });
    }
  });

  it('derives metadata-only release state before selecting the UI profile', async () => {
    const fixtureState = await releaseGitFixture({ versionBump: true });
    try {
      const release = await readReleaseState({
        cwd: fixtureState.directory,
        startBranchSha: fixtureState.branchSha,
      });
      expect(release.versionMetadataOnly).toBe(true);
      expect(release.validationProfile?.kind).toBe('tooling');
      expect(release.validationProfile?.commands).not.toContain('npm run test:all');
      expect(release.validationProfile?.commands).not.toContain('npm run build --prefix functions');
    } finally {
      await rm(fixtureState.root, { recursive: true, force: true });
    }
  });
});

describe('automatic emulator row choice', () => {
  async function configureAutomatically(occupiedPorts: readonly number[]) {
    const { directory, filePath } = await fixture();
    const worktree = resolve(directory, 'auto-worktree');
    await mkdir(worktree);
    await writeFile(resolve(worktree, 'firebase.json'), `${JSON.stringify({ emulators: {} })}\n`);
    // Typed by scripts/configure-emulator-slot.d.mts.
    const configure = await import('../../scripts/configure-emulator-slot.mjs');
    try {
      // A stub listener table: never probe this machine's real ports.
      const result = await configure.configureEmulatorSlot({
        repositoryDirectory: worktree,
        coordinationPath: filePath,
        portCheck: async (port: number) => !occupiedPorts.includes(port),
      });
      return { slot: result.configuration.slot, skipped: result.skipped };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  it('skips a row whose port is already listening and names the row and port', async () => {
    // Row 0's Hosting port and row 1's Vite port are held by other processes.
    await expect(configureAutomatically([5000, 5174])).resolves.toEqual({
      slot: 2,
      skipped: [
        { slot: 0, reason: 'port 5000 is already listening' },
        { slot: 1, reason: 'port 5174 is already listening' },
      ],
    });
  });

  it('still chooses the first row when every port is free', async () => {
    await expect(configureAutomatically([])).resolves.toEqual({ slot: 0, skipped: [] });
  });

  it('never chooses row 6, whose Functions and Hosting ports Node fetch refuses', async () => {
    // One port in each of rows 0 through 5 is listening, so row 6 is next.
    const result = await configureAutomatically([5000, 5011, 5021, 5031, 5041, 5051]);
    expect(result.slot).toBe(7);
    expect(result.skipped.find(({ slot }) => slot === 6)?.reason).toMatch(/5061/);
  });

  it('never gives exact validation row 6 when it chooses an emulator row itself', async () => {
    const { directory, filePath } = await fixture();
    try {
      // The real row choice with a stub listener table: one port in each of
      // rows 0 through 5 is listening, so row 6 is next.
      const occupiedPorts = [5000, 5011, 5021, 5031, 5041, 5051];
      const prepared = await prepareValidationEmulator({
        environment: {}, repositoryDirectory: directory, coordinationPath: filePath,
        localFirebaseConfigPath: resolve(directory, 'firebase.local.json'),
        localEnvironmentPath: resolve(directory, '.env.emulators.local'),
        reserve: (options: Parameters<typeof reserveAvailableConfiguredEmulatorSlot>[0]) =>
          reserveAvailableConfiguredEmulatorSlot({ ...options, portCheck: async (port: number) => !occupiedPorts.includes(port) }),
        baseConfig: { emulators: {} },
      });
      expect(prepared.slot).toBe(7);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  // lsof cannot see a sandboxed or other-user process and then reports no
  // listener at all, exactly as it does for a free port.
  async function withBlindLsof<T>(run: () => Promise<T>) {
    const directory = await mkdtemp(resolve(tmpdir(), `blind-lsof-${randomUUID()}-`));
    const previousPath = process.env.PATH;
    try {
      await writeFile(resolve(directory, 'lsof'), '#!/bin/sh\nexit 1\n');
      await chmod(resolve(directory, 'lsof'), 0o755);
      process.env.PATH = `${directory}:${previousPath ?? ''}`;
      return await run();
    } finally {
      process.env.PATH = previousPath;
      await rm(directory, { recursive: true, force: true });
    }
  }

  it('treats a loopback listener as occupied even when lsof cannot see its process', async () => {
    for (const host of ['127.0.0.1', '::1']) {
      const listener = createServer();
      await new Promise<void>((resolvePromise) => listener.listen({ host, port: 0 }, resolvePromise));
      const { port } = listener.address() as AddressInfo;
      try {
        await expect(withBlindLsof(() => isPortFree(port)), host).resolves.toBe(false);
      } finally {
        await new Promise((resolvePromise) => listener.close(resolvePromise));
      }
    }
  });

  it('still reports a closed loopback port as free when lsof cannot see processes', async () => {
    const listener = createServer();
    await new Promise<void>((resolvePromise) => listener.listen({ host: '127.0.0.1', port: 0 }, resolvePromise));
    const { port } = listener.address() as AddressInfo;
    await new Promise((resolvePromise) => listener.close(resolvePromise));
    await expect(withBlindLsof(() => isPortFree(port))).resolves.toBe(true);
  });
});

// Each fixture worktree is a temp directory with a base firebase.json; the
// registry is a temp file and the port check is a stub, never this machine.
async function rowFixture() {
  const { directory, filePath } = await fixture();
  const configure = await import('../../scripts/configure-emulator-slot.mjs');
  const worktree = async (name: string) => {
    const path = resolve(directory, name);
    await mkdir(path);
    await writeFile(resolve(path, 'firebase.json'), `${JSON.stringify({ emulators: {} })}\n`);
    return path;
  };
  const configureRow = (repositoryDirectory: string, slot?: number) => configure.configureEmulatorSlot({
    slot, repositoryDirectory, coordinationPath: filePath, portCheck: async () => true,
  });
  const rows = async () => parseCoordinationState(await readFile(filePath, 'utf8')).configurations
    .map(({ slot, worktree: owner }) => ({ slot, worktree: owner }))
    .sort((left, right) => left.slot - right.slot);
  return { directory, filePath, configure, worktree, configureRow, rows, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

describe('emulator row ownership through emulators:configure', () => {
  it('regenerates the configuration for a row this worktree already owns', async () => {
    const rows = await rowFixture();
    try {
      const lane = await rows.worktree('lane');
      await rows.configureRow(lane, 3);
      const again = await rows.configureRow(lane, 3);
      expect(again.configuration.slot).toBe(3);
      expect(await readFile(resolve(lane, '.env.emulators.local'), 'utf8')).toContain('VITE_DEV_SERVER_PORT=5176');
      expect(await rows.rows()).toEqual([{ slot: 3, worktree: lane }]);
    } finally {
      await rows.cleanup();
    }
  });

  it('still refuses a row another live worktree owns', async () => {
    const rows = await rowFixture();
    try {
      const owner = await rows.worktree('owner');
      const other = await rows.worktree('other');
      await rows.configureRow(owner, 3);
      await expect(rows.configureRow(other, 3)).rejects.toThrow('No free emulator slot');
      expect(await rows.rows()).toEqual([{ slot: 3, worktree: owner }]);
    } finally {
      await rows.cleanup();
    }
  });

  it('keeps a worktree on the row it already owns when it regenerates with auto', async () => {
    const rows = await rowFixture();
    try {
      const lane = await rows.worktree('lane');
      await rows.configureRow(lane, 4);
      const automatic = await rows.configureRow(lane);
      expect(automatic.configuration.slot).toBe(4);
      expect(await rows.rows()).toEqual([{ slot: 4, worktree: lane }]);
    } finally {
      await rows.cleanup();
    }
  });
});

describe('emulator rows of removed worktrees and explicit release', () => {
  it('auto prunes rows whose worktree no longer exists and reports each one', async () => {
    const rows = await rowFixture();
    try {
      const removed = await rows.worktree('removed-lane');
      const live = await rows.worktree('live-lane');
      const lane = await rows.worktree('new-lane');
      await rows.configureRow(removed, 0);
      await rows.configureRow(live, 1);
      await rm(removed, { recursive: true, force: true });

      const result = await rows.configureRow(lane);
      expect(result.configuration.slot).toBe(0);
      expect(result.pruned).toEqual([{ slot: 0, worktree: removed }]);
      expect(await rows.rows()).toEqual([{ slot: 0, worktree: lane }, { slot: 1, worktree: live }]);
    } finally {
      await rows.cleanup();
    }
  });

  it('auto keeps the row of a worktree it cannot stat, and prunes only one that is truly gone', async () => {
    const rows = await rowFixture();
    const locked = resolve(rows.directory, 'locked');
    try {
      await mkdir(locked);
      const unreadable = await rows.worktree('locked/live-lane');
      const lane = await rows.worktree('new-lane');
      await rows.configureRow(unreadable, 0);
      // The worktree still exists, but its parent denies search (EACCES), as
      // an unmounted volume or a permissions change would make it look gone.
      await chmod(locked, 0o000);

      const result = await rows.configureRow(lane);
      expect(result.pruned).toEqual([]);
      expect(result.configuration.slot).not.toBe(0);
      expect((await rows.rows()).find((row) => row.slot === 0)).toEqual({ slot: 0, worktree: unreadable });
    } finally {
      await chmod(locked, 0o755).catch(() => undefined);
      await rows.cleanup();
    }
  });

  it('releases the row of a worktree that still exists, on request, and frees it for another', async () => {
    const rows = await rowFixture();
    try {
      const finished = await rows.worktree('finished-lane');
      const next = await rows.worktree('next-lane');
      await rows.configureRow(finished, 2);

      const released = await rows.configure.releaseEmulatorRow({ repositoryDirectory: finished, coordinationPath: rows.filePath });
      expect(released).toEqual([{ slot: 2, worktree: finished }]);
      expect(await rows.rows()).toEqual([]);
      await expect(readFile(resolve(finished, '.env.emulators.local'), 'utf8')).rejects.toThrow('ENOENT');
      expect((await rows.configureRow(next, 2)).configuration.slot).toBe(2);
    } finally {
      await rows.cleanup();
    }
  });

  it('leaves a checkout\'s local configuration alone when release frees no row for it', async () => {
    const rows = await rowFixture();
    try {
      const owner = await rows.worktree('owner-lane');
      const bystander = await rows.worktree('bystander');
      await rows.configureRow(owner, 2);
      await writeFile(resolve(bystander, 'firebase.local.json'), '{}\n');

      const released = await rows.configure.releaseEmulatorRow({ worktree: bystander, coordinationPath: rows.filePath });
      expect(released).toEqual([]);
      expect(await readFile(resolve(bystander, 'firebase.local.json'), 'utf8')).toBe('{}\n');
      expect(await rows.rows()).toEqual([{ slot: 2, worktree: owner }]);
    } finally {
      await rows.cleanup();
    }
  });

  it('releases a row named through a symlinked path to its worktree, with that worktree\'s files', async () => {
    const rows = await rowFixture();
    try {
      const owner = await rows.worktree('owner-lane');
      await rows.configureRow(owner, 2);
      const alias = resolve(rows.directory, 'alias-lane');
      await symlink(owner, alias);

      const released = await rows.configure.releaseEmulatorRow({ worktree: alias, coordinationPath: rows.filePath });
      expect(released.map((row: { slot: number }) => row.slot)).toEqual([2]);
      expect(await rows.rows()).toEqual([]);
      await expect(readFile(resolve(owner, '.env.emulators.local'), 'utf8')).rejects.toThrow('ENOENT');
    } finally {
      await rows.cleanup();
    }
  });

  it('refuses to release a row while emulators started from it are still running', async () => {
    const rows = await rowFixture();
    try {
      const lane = await rows.worktree('running-lane');
      await rows.configureRow(lane, 2);
      // A process reservation held by this live test process, on fake ports.
      await reserveEmulatorSlot({
        filePath: rows.filePath, slot: 2, worktree: lane, kind: 'rules', command: 'fixture', ports: [59_102], portCheck: async () => true,
      });

      await expect(rows.configure.releaseEmulatorRow({ repositoryDirectory: lane, coordinationPath: rows.filePath }))
        .rejects.toThrow(/still running/);
      expect(await rows.rows()).toEqual([{ slot: 2, worktree: lane }]);
    } finally {
      await rows.cleanup();
    }
  });
});

describe('finishing a coordination entry whose removed lane landed through an integration branch', () => {
  // A throwaway repository: lane/x merges into integration/y, which merges
  // into main. The lane's worktree path is never created, as after removal.
  // The lane records a passing validation at its tip unless a test says
  // otherwise, as a normal landed finish requires.
  type LaneValidation = (laneSha: string) => Record<string, unknown> | undefined;
  const passedAt: LaneValidation = (laneSha) => ({ passed: true, commitSha: laneSha, profile: { kind: 'tooling' } });
  async function landedLaneFixture({
    mergeIntoMain = true,
    laneFiles = { 'lane.txt': 'lane work\n' } as Record<string, string>,
    validation = passedAt,
    recordStart = true,
  }: { mergeIntoMain?: boolean; laneFiles?: Record<string, string>; validation?: LaneValidation; recordStart?: boolean } = {}) {
    const { directory, filePath } = await fixture();
    const checkout = resolve(directory, 'checkout');
    const git = (...args: string[]) => execFileAsync('git', args, { cwd: checkout });
    await execFileAsync('git', ['init', '-b', 'main', checkout]);
    await git('config', 'user.email', 'runtime@example.test');
    await git('config', 'user.name', 'Runtime Test');
    await writeFile(resolve(checkout, 'README.md'), 'baseline\n');
    await git('add', '.');
    await git('commit', '-m', 'baseline');
    const startSha = (await git('rev-parse', 'HEAD')).stdout.trim();
    await git('switch', '-c', 'lane/x');
    for (const [path, content] of Object.entries(laneFiles)) {
      await mkdir(resolve(checkout, path, '..'), { recursive: true });
      await writeFile(resolve(checkout, path), content);
    }
    await git('add', '.');
    await git('commit', '-m', 'lane work');
    await git('switch', '-c', 'integration/y', 'main');
    await git('merge', '--no-ff', '-m', 'merge lane', 'lane/x');
    await git('switch', 'main');
    if (mergeIntoMain) await git('merge', '--no-ff', '-m', 'merge integration', 'integration/y');
    const laneSha = (await git('rev-parse', 'lane/x')).stdout.trim();
    const mainSha = (await git('rev-parse', 'main')).stdout.trim();
    const entry = {
      id: 'lane-x-entry',
      worktree: resolve(directory, 'removed-lane-worktree'),
      status: 'active',
      branchName: 'lane/x',
      ...(recordStart ? { startBranchSha: startSha } : {}),
      intent: 'fixture lane',
      workType: 'tooling',
      ...(validation(laneSha) ? { validation: validation(laneSha) } : {}),
    };
    await writeFile(filePath, `${JSON.stringify({ version: 1, entries: [entry], reservations: [], configurations: [] }, null, 2)}\n`);
    return { directory, filePath, checkout, entry, laneSha, mainSha, cleanup: () => rm(directory, { recursive: true, force: true }) };
  }

  it('finishes the entry as landed from another checkout once main contains its branch', async () => {
    const lane = await landedLaneFixture();
    try {
      const closed = await finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout });
      expect(closed).toMatchObject({ status: 'complete', outcome: 'landed', finalBranchName: 'lane/x', finalBranchSha: lane.laneSha, mainSha: lane.mainSha });
      const state = parseCoordinationState(await readFile(lane.filePath, 'utf8'));
      expect(state.entries[0]).toMatchObject({ status: 'complete', outcome: 'landed' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses while main does not yet contain the lane branch', async () => {
    const lane = await landedLaneFixture({ mergeIntoMain: false });
    try {
      await expect(finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout }))
        .rejects.toThrow(/main .* does not contain lane\/x/);
      const state = parseCoordinationState(await readFile(lane.filePath, 'utf8'));
      expect(state.entries[0]).toMatchObject({ status: 'active' });
    } finally {
      await lane.cleanup();
    }
  });

  const governanceLane = { 'security/threat-model.json': '{"version":1}\n' };
  const receiptFor = (commitSha: string) => ({
    version: 1,
    kind: 'independent-security-review',
    reviewerModel: 'gpt-6.1-sol',
    reasoningEffort: 'xhigh',
    outcome: 'approved',
    commitSha,
    summary: 'Fixture exact-head security review.',
    reviewedAt: '2026-12-02T12:00:00.000Z',
  });
  async function expectRefusedAndStillActive(lane: Awaited<ReturnType<typeof landedLaneFixture>>, pattern: RegExp, extra: Record<string, string> = {}) {
    await expect(finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout, ...extra })).rejects.toThrow(pattern);
    const state = parseCoordinationState(await readFile(lane.filePath, 'utf8'));
    expect(state.entries[0]).toMatchObject({ status: 'active' });
  }

  it('refuses a removed security-governance lane that never passed validation or got its exact-head review receipt', async () => {
    const lane = await landedLaneFixture({
      laneFiles: governanceLane,
      validation: () => ({ passed: false, profile: { kind: 'full', reviewReceiptKind: 'exact-head-independent-security-review' } }),
    });
    try {
      await expectRefusedAndStillActive(lane, /validation/);
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses a removed security-governance lane whose passing validation has no exact-head review receipt', async () => {
    // The recorded profile omits the receipt kind; the lane's own diff still
    // touches security/threat-model.json, so the derived profile requires it.
    const lane = await landedLaneFixture({ laneFiles: governanceLane });
    try {
      await expectRefusedAndStillActive(lane, /independent security review receipt/i);
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses a removed security-governance lane whose receipt approves a different commit', async () => {
    const lane = await landedLaneFixture({
      laneFiles: governanceLane,
      validation: (laneSha) => ({ ...passedAt(laneSha), review: receiptFor('b'.repeat(40)) }),
    });
    try {
      await expectRefusedAndStillActive(lane, /independent security review receipt/i);
    } finally {
      await lane.cleanup();
    }
  });

  it('finishes a removed security-governance lane whose exact-head receipt approves its tip', async () => {
    const lane = await landedLaneFixture({
      laneFiles: governanceLane,
      validation: (laneSha) => ({ ...passedAt(laneSha), review: receiptFor(laneSha) }),
    });
    try {
      const closed = await finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout });
      expect(closed).toMatchObject({ status: 'complete', outcome: 'landed', finalBranchSha: lane.laneSha });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses a removed lane with no passing validation at its landed tip', async () => {
    const lane = await landedLaneFixture({ validation: () => undefined });
    try {
      await expectRefusedAndStillActive(lane, /validation/);
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses a removed lane whose validation profile cannot be derived', async () => {
    const lane = await landedLaneFixture({ recordStart: false });
    try {
      await expectRefusedAndStillActive(lane, /cannot derive/i);
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses a --branch-sha that differs from a lane branch ref that still exists', async () => {
    const lane = await landedLaneFixture();
    try {
      await expectRefusedAndStillActive(lane, /--branch-sha/, { 'branch-sha': lane.mainSha });
    } finally {
      await lane.cleanup();
    }
  });

  // Risk review 2, N9: once both refs are gone the validated commit may be an
  // earlier one than the commit that landed, so the owner names it.
  it('refuses a lane whose refs are gone until --branch-sha names its landed commit', async () => {
    const lane = await landedLaneFixture();
    try {
      await execFileAsync('git', ['branch', '-D', 'lane/x'], { cwd: lane.checkout });
      await expectRefusedAndStillActive(lane, /--branch-sha/);
      const closed = await finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout, 'branch-sha': lane.laneSha });
      expect(closed).toMatchObject({ status: 'complete', outcome: 'landed', finalBranchSha: lane.laneSha });
    } finally {
      await lane.cleanup();
    }
  });

  // Risk review 3, N15: a stale local ref left behind by a removed worktree
  // must not stand in for the commit that landed when origin's ref moved on.
  it('refuses a lane whose local and origin refs both exist and differ, with or without --branch-sha', async () => {
    const lane = await landedLaneFixture();
    try {
      const git = (...args: string[]) => execFileAsync('git', args, { cwd: lane.checkout });
      const tree = (await git('rev-parse', `${lane.laneSha}^{tree}`)).stdout.trim();
      const later = (await git('commit-tree', tree, '-p', lane.laneSha, '-m', 'later lane work')).stdout.trim();
      await git('update-ref', 'refs/remotes/origin/lane/x', later);
      await expectRefusedAndStillActive(lane, /origin\/lane\/x/);
      await expectRefusedAndStillActive(lane, /origin\/lane\/x/, { 'branch-sha': lane.laneSha });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses while it cannot tell whether the lane worktree is gone', async () => {
    const lane = await landedLaneFixture();
    const parent = resolve(lane.entry.worktree, '..', 'locked-parent');
    try {
      await mkdir(resolve(parent, 'lane'), { recursive: true });
      const entry = { ...lane.entry, worktree: resolve(parent, 'lane') };
      await writeFile(lane.filePath, `${JSON.stringify({ version: 1, entries: [entry], reservations: [], configurations: [] }, null, 2)}\n`);
      await chmod(parent, 0o000);
      await expectRefusedAndStillActive(lane, /still exists|cannot tell/i);
    } finally {
      await chmod(parent, 0o755).catch(() => undefined);
      await lane.cleanup();
    }
  });

  it('refuses while the lane worktree still exists, which finishes from its own checkout', async () => {
    const lane = await landedLaneFixture();
    try {
      await mkdir(lane.entry.worktree);
      await expect(finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout }))
        .rejects.toThrow(/still exists/);
    } finally {
      await lane.cleanup();
    }
  });

  // #625: a lane whose worktree was removed and whose branch reached main through an
  // integration branch, but whose own coordination:validate never passed (the retained
  // 2026-12-01 lanes recorded "npm exited with code 127."), cannot be validated again
  // without a checkout of its branch and its whole check plan. It can be closed as
  // closed-landed with a reason, which records that no lane validation is claimed.
  const failedAt: LaneValidation = (laneSha) => ({
    passed: false, commitSha: laneSha, profile: { kind: 'full' }, error: 'npm exited with code 127.',
  });

  it('closes a removed lane with no passing validation as closed-landed, with its reason, once main contains its branch', async () => {
    const lane = await landedLaneFixture({ validation: failedAt });
    try {
      const reason = 'Landed in 0.5.89 through integration/batch-a; its own validation never passed (npm missing from PATH).';
      const closed = await finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout, outcome: 'closed-landed', reason });
      expect(closed).toMatchObject({
        status: 'complete', outcome: 'closed-landed', finalBranchName: 'lane/x', finalBranchSha: lane.laneSha, mainSha: lane.mainSha,
        closure: { reason, laneValidationPassed: false },
      });
      const state = parseCoordinationState(await readFile(lane.filePath, 'utf8'));
      expect(state.entries[0]).toMatchObject({ status: 'complete', outcome: 'closed-landed', closure: { reason, laneValidationPassed: false } });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses to close a removed lane as closed-landed without a reason', async () => {
    const lane = await landedLaneFixture({ validation: failedAt });
    try {
      await expectRefusedAndStillActive(lane, /--reason/, { outcome: 'closed-landed' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses to close a removed lane as closed-landed while main does not contain its branch', async () => {
    const lane = await landedLaneFixture({ validation: failedAt, mergeIntoMain: false });
    try {
      await expectRefusedAndStillActive(lane, /main .* does not contain lane\/x/, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses to close a removed security-governance lane as closed-landed without its exact-head review receipt', async () => {
    const lane = await landedLaneFixture({ laneFiles: governanceLane, validation: failedAt });
    try {
      await expectRefusedAndStillActive(lane, /independent security review receipt/i, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  // #625 round 2 (review B1, probes B and I): closed-landed claims no lane validation, so no
  // recorded validation pins a --branch-sha to the lane. A supplied commit only had to be one main
  // contains: a lane that never landed could close at its start commit, and a security-governance
  // lane could close at a commit before its governance change, with no receipt asked for. So
  // closed-landed takes the landed commit only from a surviving lane ref, local or origin's.
  async function deleteLaneRefs(lane: Awaited<ReturnType<typeof landedLaneFixture>>) {
    await execFileAsync('git', ['branch', '-D', 'lane/x', 'integration/y'], { cwd: lane.checkout });
  }

  it('refuses to close a lane that never landed as closed-landed through --branch-sha once its refs are gone', async () => {
    const lane = await landedLaneFixture({ validation: failedAt, mergeIntoMain: false });
    try {
      await deleteLaneRefs(lane);
      const start = lane.entry.startBranchSha as string;
      await expectRefusedAndStillActive(lane, /closed-landed takes no --branch-sha/, { outcome: 'closed-landed', reason: 'fixture', 'branch-sha': start });
      await expectRefusedAndStillActive(lane, /no lane ref survives.*owner/, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses to close a landed security-governance lane as closed-landed at an earlier --branch-sha that needs no receipt', async () => {
    const lane = await landedLaneFixture({ laneFiles: governanceLane, validation: failedAt });
    try {
      await deleteLaneRefs(lane);
      const start = lane.entry.startBranchSha as string;
      await expectRefusedAndStillActive(lane, /closed-landed takes no --branch-sha/, { outcome: 'closed-landed', reason: 'fixture', 'branch-sha': start });
    } finally {
      await lane.cleanup();
    }
  });

  // Review N1: a refusal on the closed-landed path names the outcome that was asked for.
  it('names closed-landed, not landed, when it refuses a closed-landed close', async () => {
    const unmerged = await landedLaneFixture({ validation: failedAt, mergeIntoMain: false });
    const governance = await landedLaneFixture({ laneFiles: governanceLane, validation: failedAt });
    try {
      await expectRefusedAndStillActive(unmerged, /as closed-landed: main .* does not contain/, { outcome: 'closed-landed', reason: 'fixture' });
      await expectRefusedAndStillActive(governance, /as closed-landed: its changes need the exact-head independent security review receipt/, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await unmerged.cleanup();
      await governance.cleanup();
    }
  });

  // #625 round 2 (review B3 and N2): one pin per closed-landed guard that no earlier test made
  // fail when the guard was removed (the reviewer's mutants M2, M3, M6, M9, M10, M11 and M13).
  async function rewriteEntry(lane: Awaited<ReturnType<typeof landedLaneFixture>>, changes: Record<string, unknown>) {
    const entry = { ...lane.entry, ...changes };
    await writeFile(lane.filePath, `${JSON.stringify({ version: 1, entries: [entry], reservations: [], configurations: [] }, null, 2)}\n`);
  }

  it('refuses closed-landed with an empty or blank --reason', async () => {
    const lane = await landedLaneFixture({ validation: failedAt });
    try {
      await expectRefusedAndStillActive(lane, /--reason/, { outcome: 'closed-landed', reason: '' });
      await expectRefusedAndStillActive(lane, /--reason/, { outcome: 'closed-landed', reason: '   ' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses to finish or close a removed lane recorded for another repository', async () => {
    const lane = await landedLaneFixture({ validation: passedAt });
    try {
      await rewriteEntry(lane, { repositoryIdentity: resolve(lane.directory, 'other-repository/.git') });
      await expectRefusedAndStillActive(lane, /belongs to repository/);
      await expectRefusedAndStillActive(lane, /belongs to repository/, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses closed-landed when the lane\'s validation profile cannot be derived', async () => {
    const lane = await landedLaneFixture({ validation: failedAt, recordStart: false });
    try {
      await expectRefusedAndStillActive(lane, /as closed-landed: cannot derive/, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses closed-landed from the lane\'s own checkout, which validates and finishes as usual', async () => {
    const lane = await landedLaneFixture({ validation: failedAt });
    try {
      await rewriteEntry(lane, { worktree: lane.checkout });
      await expectRefusedAndStillActive(lane, /closed-landed is only for a lane whose worktree is gone/, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('records a removed lane from another checkout only as landed or closed-landed', async () => {
    const lane = await landedLaneFixture({ validation: failedAt });
    try {
      await expectRefusedAndStillActive(lane, /only a landed branch can be recorded/, { outcome: 'discarded', reason: 'fixture' });
      await expectRefusedAndStillActive(lane, /only a landed branch can be recorded/, { outcome: 'preserved', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('refuses closed-landed without a receipt when only the recorded profile asks for one', async () => {
    const lane = await landedLaneFixture({
      validation: (laneSha) => ({ ...failedAt(laneSha), profile: { kind: 'full', reviewReceiptKind: 'exact-head-independent-security-review' } }),
    });
    try {
      await expectRefusedAndStillActive(lane, /independent security review receipt/i, { outcome: 'closed-landed', reason: 'fixture' });
    } finally {
      await lane.cleanup();
    }
  });

  it('records laneValidationPassed false for a lane whose validation passed only at an earlier commit', async () => {
    const lane = await landedLaneFixture({ validation: failedAt });
    try {
      await rewriteEntry(lane, { validation: { passed: true, commitSha: lane.entry.startBranchSha, profile: { kind: 'tooling' } } });
      const closed = await finishCoordinationEntry(lane.filePath, { id: lane.entry.id, cwd: lane.checkout, outcome: 'closed-landed', reason: 'fixture' });
      expect(closed).toMatchObject({ outcome: 'closed-landed', closure: { laneValidationPassed: false } });
    } finally {
      await lane.cleanup();
    }
  });
});
