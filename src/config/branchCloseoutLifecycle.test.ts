import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const registry = resolve('scripts/emulator-resource-registry.mjs');

it('landed coordination finish cleans its branch automatically and preserved finish retains it', () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'branch-closeout-lifecycle-')));
  try {
    for (const outcome of ['landed', 'preserved']) {
      const parent = join(directory, outcome);
      const cwd = join(parent, 'checkout');
      const remote = join(parent, 'origin.git');
      const bin = join(parent, 'bin');
      mkdirSync(cwd, { recursive: true });
      mkdirSync(bin);
      // eslint-disable-next-line no-restricted-syntax -- fixture git setup in a temporary repository; the case allows 30 s and takes about 5 s under load
      const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      git('init', '--bare', '--initial-branch=main', remote);
      git('init', '--initial-branch=main');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'user.name', 'Cleanup fixture');
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '0.1.0' }));
      writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify({ version: '0.1.0', packages: { '': { version: '0.1.0' } } }));
      mkdirSync(join(cwd, 'src'));
      writeFileSync(join(cwd, 'src/changelog.ts'), "export const CHANGELOG = [{ version: '0.1.0', changes: ['Fixture'] }];\n");
      git('add', '.');
      git('commit', '-m', 'Initial fixture');
      const base = git('rev-parse', 'HEAD');
      git('remote', 'add', 'origin', remote);
      git('switch', '-c', 'task/finished');
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(join(cwd, 'docs/task.md'), 'Finished maintenance task.\n');
      git('add', '.');
      git('commit', '-m', 'Finish documentation task');
      const head = git('rev-parse', 'HEAD');
      git('update-ref', 'refs/heads/main', head);
      git('push', 'origin', 'main', 'task/finished');
      git('fetch', 'origin');
      git('remote', 'set-head', 'origin', 'main');
      writeFileSync(join(bin, 'gh'), "#!/bin/sh\nprintf '[]\\n'\n", { mode: 0o755 });
      const ledger = join(parent, 'coordination.json');
      const foreign = { id: 'foreign', status: 'parked', branchName: 'task/elsewhere', worktree: '/unrelated/project', repositoryIdentity: '/unrelated/project/.git' };
      writeFileSync(ledger, JSON.stringify({ version: 1, entries: [foreign, {
        id: 'finished', status: 'active', branchName: 'task/finished', worktree: cwd,
        repositoryIdentity: git('rev-parse', '--absolute-git-dir'), startBranchSha: base,
        validation: { passed: true, commitSha: head },
      }], configurations: [], reservations: [] }));
      const args = [registry, 'finish', '--id', 'finished', '--file', ledger,
        '--outcome', outcome, '--artifact-dir', join(parent, 'recovery')];
      if (outcome === 'preserved') args.push('--preserve-ref', 'origin/task/finished');
      // eslint-disable-next-line no-restricted-syntax -- one finish command, bounded by its own 10 s subprocess timeout
      const result = spawnSync(process.execPath, args, {
        cwd, encoding: 'utf8', timeout: 10_000,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      });
      expect(result.status, result.stderr || result.stdout).toBe(0);
      const state = JSON.parse(readFileSync(ledger, 'utf8'));
      expect(state.entries.find((entry: { id: string }) => entry.id === 'finished').status).toBe('complete');
      expect(state.entries.find((entry: { id: string }) => entry.id === 'foreign')).toEqual(foreign);
      // eslint-disable-next-line no-restricted-syntax -- one local show-ref
      const local = spawnSync('git', ['show-ref', '--verify', 'refs/heads/task/finished'], { cwd });
      const remoteHead = git('ls-remote', '--heads', 'origin', 'refs/heads/task/finished');
      if (outcome === 'landed') {
        expect(local.status).not.toBe(0);
        expect(remoteHead).toBe('');
        expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
      } else {
        expect(local.status).toBe(0);
        expect(remoteHead).toContain(head);
        expect(git('branch', '--show-current')).toBe('task/finished');
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);

// #625 round 2 (review B3, mutant M12): a removed lane closed as closed-landed from another
// checkout claims no lane validation, so the CLI runs no branch cleanup for it and keeps its refs.
it('closed-landed coordination finish of a removed lane runs no branch cleanup and keeps its branch', () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'branch-closeout-closed-landed-')));
  try {
    const cwd = join(parent, 'checkout');
    const remote = join(parent, 'origin.git');
    const bin = join(parent, 'bin');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(bin);
    // eslint-disable-next-line no-restricted-syntax -- fixture git setup in a temporary repository
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '--bare', '--initial-branch=main', remote);
    git('init', '--initial-branch=main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Cleanup fixture');
    writeFileSync(join(cwd, 'README.md'), 'baseline\n');
    git('add', '.');
    git('commit', '-m', 'baseline');
    const start = git('rev-parse', 'HEAD');
    git('remote', 'add', 'origin', remote);
    git('switch', '-c', 'lane/x');
    writeFileSync(join(cwd, 'lane.txt'), 'lane\n');
    git('add', '.');
    git('commit', '-m', 'lane work');
    const laneSha = git('rev-parse', 'HEAD');
    git('switch', 'main');
    git('merge', '--no-ff', '-m', 'merge lane', 'lane/x');
    git('push', 'origin', 'main', 'lane/x');
    git('fetch', 'origin');
    git('remote', 'set-head', 'origin', 'main');
    writeFileSync(join(bin, 'gh'), "#!/bin/sh\nprintf '[]\\n'\n", { mode: 0o755 });
    const ledger = join(parent, 'coordination.json');
    writeFileSync(ledger, JSON.stringify({ version: 1, entries: [{
      id: 'lane-x', status: 'active', branchName: 'lane/x', worktree: join(parent, 'removed-lane-worktree'),
      repositoryIdentity: git('rev-parse', '--path-format=absolute', '--git-common-dir'), startBranchSha: start,
      validation: { passed: false, commitSha: laneSha, profile: { kind: 'tooling' } },
    }], configurations: [], reservations: [] }));
    // eslint-disable-next-line no-restricted-syntax -- one finish command, bounded by its own 10 s subprocess timeout
    const result = spawnSync(process.execPath, [registry, 'finish', '--id', 'lane-x', '--file', ledger,
      '--outcome', 'closed-landed', '--reason', 'landed through main; its validation never passed',
      '--artifact-dir', join(parent, 'recovery')], {
      cwd, encoding: 'utf8', timeout: 10_000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout.trim()).toBe('Completed coordination entry lane-x.');
    expect(JSON.parse(readFileSync(ledger, 'utf8')).entries[0]).toMatchObject({ status: 'complete', outcome: 'closed-landed' });
    // eslint-disable-next-line no-restricted-syntax -- one local show-ref
    expect(spawnSync('git', ['show-ref', '--verify', 'refs/heads/lane/x'], { cwd }).status).toBe(0);
    expect(git('ls-remote', '--heads', 'origin', 'refs/heads/lane/x')).toContain(laneSha);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}, 30_000);
