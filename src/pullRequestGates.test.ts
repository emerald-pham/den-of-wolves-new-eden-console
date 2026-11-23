import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const prWorkflow = readFileSync('.github/workflows/pr-body.yml', 'utf8');

/** One job's block, from its `  id:` line to the next job or the end of the file. */
function workflowJob(workflow: string, id: string) {
  const start = workflow.indexOf(`\n  ${id}:\n`);
  expect(start, `workflow job "${id}"`).toBeGreaterThan(-1);
  const next = workflow.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return workflow.slice(start + 1, next === -1 ? undefined : start + 1 + next + 1);
}

function workflowStep(workflow: string, name: string) {
  const start = workflow.indexOf(`- name: ${name}\n`);
  expect(start, `workflow step "${name}"`).toBeGreaterThan(-1);
  const next = workflow.indexOf('\n      - ', start + 1);
  return workflow.slice(start, next === -1 ? undefined : next);
}

function runBlock(step: string) {
  const lines = step.split('\n');
  const runLine = lines.findIndex((line) => line.trim() === 'run: |');
  expect(runLine).toBeGreaterThan(-1);
  const indent = lines[runLine]!.indexOf('run:') + 2;
  return lines.slice(runLine + 1)
    .filter((line) => line.trim() === '' || line.startsWith(' '.repeat(indent)))
    .map((line) => line.slice(indent))
    .join('\n');
}

describe('pull request deployment target dry run', () => {
  const stepName = 'Dry-run deployment target selection for this pull request';
  const jobId = 'deploy-targets';

  async function writeFiles(repository: string, files: Record<string, string>) {
    for (const [file, contents] of Object.entries(files)) {
      await writeFile(resolve(repository, file), contents);
    }
  }

  /**
   * Run the workflow step on GitHub's test merge of a feature branch into its base branch.
   * `baseFiles` are committed to an integration base branch that main does not have yet.
   */
  async function runStepAgainst(prFiles: Record<string, string>, baseFiles: Record<string, string> = {}) {
    const repository = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-pr-targets-'));
    const git = (args: string[]) => execFileAsync('git', args, { cwd: repository, encoding: 'utf8' });
    try {
      await git(['init', '--quiet', '--initial-branch=main']);
      await git(['config', 'user.email', 'ci@example.test']);
      await git(['config', 'user.name', 'CI']);
      await mkdir(resolve(repository, 'functions', 'src'), { recursive: true });
      await mkdir(resolve(repository, 'src'), { recursive: true });
      await writeFile(
        resolve(repository, 'functions', 'src', 'index.ts'),
        "export const createThing = onCall(async () => { return 'baseline'; });\n",
      );
      await git(['add', '.']);
      await git(['commit', '--quiet', '-m', 'baseline']);
      await git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      await git(['switch', '--quiet', '--create', 'base']);
      if (Object.keys(baseFiles).length > 0) {
        await writeFiles(repository, baseFiles);
        await git(['add', '.']);
        await git(['commit', '--quiet', '-m', 'integration base']);
      }
      const baseSha = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      await git(['switch', '--quiet', '--create', 'feature']);
      await writeFiles(repository, prFiles);
      await git(['add', '.']);
      await git(['commit', '--quiet', '-m', 'feature']);
      // GitHub checks out a pull request as a test merge into its base.
      await git(['switch', '--quiet', '--detach', 'base']);
      await git(['merge', '--quiet', '--no-ff', '-m', 'test merge', 'feature']);
      await symlink(resolve(process.cwd(), 'scripts'), resolve(repository, 'scripts'));
      const script = resolve(repository, '.pr-target-step.sh');
      await writeFile(script, runBlock(workflowStep(workflowJob(prWorkflow, jobId), stepName)));
      return await execFileAsync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
        cwd: repository,
        encoding: 'utf8',
        // The workflow passes the event's base SHA through env.
        env: { ...process.env, PR_BASE_SHA: baseSha },
      }).then(
        ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
        (error: { code: number; stdout: string; stderr: string }) => ({
          code: error.code,
          stdout: error.stdout,
          stderr: error.stderr,
        }),
      );
    } finally {
      await rm(repository, { recursive: true, force: true });
    }
  }

  it('runs as its own required-check job in the pull request workflow, which re-runs on base retargets', () => {
    // A separate job reports its own check, so a selector failure never hides
    // verify's lint and test results, and an `edited` base retarget re-runs it.
    expect(ci).not.toContain(stepName);
    expect(ci).not.toContain('scripts/deployment-targets.mjs');
    expect(prWorkflow).toMatch(/^on:\n {2}pull_request:\n {4}types: \[[^\]]*\bedited\b[^\]]*\]\n\n/m);
    const job = workflowJob(prWorkflow, jobId);
    expect(job).not.toMatch(/^ {4}name:/m);
    expect(job).toMatch(/uses: actions\/checkout@v7\n\s+with:\n\s+fetch-depth: 0/);
    const step = workflowStep(job, stepName);
    expect(step).toContain('PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}');
    expect(step).not.toContain('merge-base');
    const otherJobIds = readdirSync('.github/workflows')
      .filter((file) => file !== 'pr-body.yml')
      .flatMap((file) => [...readFileSync(`.github/workflows/${file}`, 'utf8').matchAll(/^ {2}([\w-]+):$/gm)].map(([, id]) => id));
    expect(otherJobIds).not.toContain(jobId);
  });

  it('reads only repository contents and uses no secrets', () => {
    expect(prWorkflow).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    expect(prWorkflow.match(/permissions:/g)).toHaveLength(1);
    expect(prWorkflow).not.toMatch(/secrets\.|github\.token|GITHUB_TOKEN/);
  });

  it('fails with the selector error for a range the deploy selector cannot resolve', async () => {
    const result = await runStepAgainst({
      'functions/src/index.ts': "export const createThing = onCall(async () => import('./lazyThing'));\n",
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(
      'Cannot safely attribute Functions source functions/src/index.ts: a dynamic import()',
    );
  });

  it('passes and reports the targets for a range the deploy selector resolves', async () => {
    const result = await runStepAgainst({
      'functions/src/index.ts': "export const createThing = onCall(async () => { return 'changed'; });\n",
      'src/Landing.tsx': 'export {};\n',
    });
    // Reasons go to stderr so the deploy workflow's $GITHUB_OUTPUT stays key=value.
    expect(result.stderr).toBe('functions:createThing selected: reaches entrypoint declaration createThing\n');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('deploy_only=hosting,functions:createThing');
  });

  it('checks only the pull request range when the base is an integration branch ahead of main', async () => {
    const result = await runStepAgainst(
      { 'src/Landing.tsx': 'export {};\n' },
      { 'functions/src/unauditedHelper.ts': 'export const unaudited = true;\n' },
    );
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^targets=hosting$/m);
    expect(result.stdout).toMatch(/^function_names=$/m);
  });
});

describe('pull request closing-keyword gate', () => {
  const workflowPath = '.github/workflows/pr-body.yml';

  const gateScript = resolve(process.cwd(), 'scripts/pr-closing-keywords.mjs');

  async function checkBody(
    body: string,
    { cwd = process.cwd(), env = {}, script = gateScript }: { cwd?: string; env?: Record<string, string>; script?: string } = {},
  ) {
    return execFileAsync(process.execPath, [script], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, PR_BODY: body, ...env },
    }).then(
      ({ stdout, stderr }) => ({ code: 0, output: `${stdout}${stderr}` }),
      (error: { code: number; stdout: string; stderr: string }) => ({
        code: error.code,
        output: `${error.stdout}${error.stderr}`,
      }),
    );
  }

  it.each([
    'Closes #460',
    'This release fixes: #12 and more.',
    'Resolved emerald-pham/den-of-wolves-new-eden-console#463',
    'FIX https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/5',
    'Summary\n\n- close #1\n- resolves #2',
    'fixed #9',
  ])('fails a body that would close an issue: %j', async (body) => {
    const result = await checkBody(body);
    expect(result.code).toBe(1);
    expect(result.output).toContain('npm run prompt-tracker -- update --issue NUMBER');
  });

  it.each([
    '',
    'Refs #463',
    'Part of #460. Tracker completion follows through the prompt tracker.',
    'This fixes the selector crash.',
    'A closed-loop check, the prefix #3 and unresolved #4 stay open.',
  ])('passes a body that closes no issue: %j', async (body) => {
    const result = await checkBody(body);
    expect(result.code).toBe(0);
  });

  it('fails a pull request whose title would close an issue, because the merge commit carries the title', async () => {
    const result = await checkBody('Refs #463', { env: { PR_TITLE: 'Retro tooling fixes (refs #463)' } });
    expect(result.code).toBe(0);
    const closing = await checkBody('Refs #463', { env: { PR_TITLE: 'Retro tooling, closes #463' } });
    expect(closing.code).toBe(1);
    expect(closing.output).toContain('PR title: closes #463');
  });

  /** A repository whose base commit closes #1 and whose PR range holds `messages`. */
  async function pullRequestRange(messages: string[]) {
    const repository = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-pr-commits-'));
    const git = async (args: string[]) => (await execFileAsync('git', args, { cwd: repository, encoding: 'utf8' })).stdout.trim();
    await git(['init', '--quiet', '--initial-branch=main']);
    await git(['config', 'user.email', 'ci@example.test']);
    await git(['config', 'user.name', 'CI']);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'chore: earlier work\n\nCloses #1']);
    const base = await git(['rev-parse', 'HEAD']);
    const shas: string[] = [];
    for (const message of messages) {
      await git(['commit', '--quiet', '--allow-empty', '-m', message]);
      shas.push(await git(['rev-parse', 'HEAD']));
    }
    return { repository, env: { PR_BASE_SHA: base, PR_HEAD_SHA: await git(['rev-parse', 'HEAD']) }, shas };
  }

  it('fails a pull request whose commit messages would close issues when they land', async () => {
    const range = await pullRequestRange(['feat: add the thing', 'fix: repair the selector\n\nFixes #12', 'docs: notes\n\nresolves org/repo#7']);
    try {
      const result = await checkBody('Refs #463', { cwd: range.repository, env: range.env });
      expect(result.code).toBe(1);
      expect(result.output).toContain(`commit ${range.shas[1]!.slice(0, 12)}: Fixes #12`);
      expect(result.output).toContain(`commit ${range.shas[2]!.slice(0, 12)}: resolves org/repo#7`);
      expect(result.output).not.toMatch(/Closes #1\b/);
    } finally {
      await rm(range.repository, { recursive: true, force: true });
    }
  });

  it('reads every commit message whole, even one holding ASCII separator bytes', async () => {
    const range = await pullRequestRange([
      'feat: unit separator \x1f\n\nFixes #21',
      'feat: record separator \x1e\n\nCloses #22',
    ]);
    try {
      const result = await checkBody('Refs #463', { cwd: range.repository, env: range.env });
      expect(result.code).toBe(1);
      expect(result.output).toContain(`commit ${range.shas[0]!.slice(0, 12)}: Fixes #21`);
      expect(result.output).toContain(`commit ${range.shas[1]!.slice(0, 12)}: Closes #22`);
    } finally {
      await rm(range.repository, { recursive: true, force: true });
    }
  });

  it('passes a pull request whose range commits close nothing, even when its base did', async () => {
    const range = await pullRequestRange(['feat: add the thing', 'fix: the selector crash']);
    try {
      const result = await checkBody('Refs #463', { cwd: range.repository, env: range.env });
      expect(result.output).toBe('No GitHub closing keywords found in the pull request body or commit messages.\n');
      expect(result.code).toBe(0);
    } finally {
      await rm(range.repository, { recursive: true, force: true });
    }
  });

  it('still runs the check when invoked through a symlink', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-pr-gate-link-'));
    try {
      const link = resolve(directory, 'pr-closing-keywords.mjs');
      await symlink(gateScript, link);
      const result = await checkBody('Closes #460', { script: link });
      expect(result.code).toBe(1);
      expect(result.output).toContain('PR body: Closes #460');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('points each kind of ticket to its own closing route', async () => {
    const result = await checkBody('Closes #460');
    expect(result.output).toContain(
      'Tracked briefs: npm run prompt-tracker -- update --issue NUMBER --close-as completed --reviewed --accepted --evidence PATH#ANCHOR',
    );
    expect(result.output).toContain(
      'Tracked prompts: npm run prompt-tracker -- update --issue NUMBER --status done --reviewed --accepted --evidence PATH#ANCHOR',
    );
    expect(result.output).toContain(
      'Refinement children (not in docs/tracker/github-crosswalk.json): gh issue close NUMBER --reason completed --comment "Evidence: PATH#ANCHOR"',
    );
  });

  it('checks the commits between the event base and head SHAs from a full-history checkout', () => {
    const workflow = readFileSync(workflowPath, 'utf8');
    expect(workflow).toContain('PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}');
    expect(workflow).toContain('PR_HEAD_SHA: ${{ github.event.pull_request.head.sha }}');
    expect(workflow).toMatch(/uses: actions\/checkout@v7\n\s+with:\n\s+fetch-depth: 0/);
  });

  it('re-runs on every pull request title or body edit without interpolating either into a shell', () => {
    const workflow = readFileSync(workflowPath, 'utf8');
    expect(workflow).toMatch(/pull_request:\n\s+types: \[[^\]]*\bedited\b[^\]]*\]/);
    for (const type of ['opened', 'reopened', 'synchronize']) expect(workflow).toContain(type);
    expect(workflow).not.toMatch(/\n\s+paths(-ignore)?:/);
    expect(workflow).toContain('PR_BODY: ${{ github.event.pull_request.body }}');
    expect(workflow).toContain('run: node scripts/pr-closing-keywords.mjs');
    expect(workflow.match(/\$\{\{[^}]*body[^}]*\}\}/g)).toHaveLength(1);
    expect(workflow).toContain('PR_TITLE: ${{ github.event.pull_request.title }}');
    expect(workflow.match(/\$\{\{[^}]*title[^}]*\}\}/g)).toHaveLength(1);
  });
});

describe('local pull request closing-keyword preflight', () => {
  const preflightScript = resolve(process.cwd(), 'scripts/pr-preflight.mjs');

  /** A repository on `main` with one earlier commit closing #1, and a branch holding `messages`. */
  async function branchWith(messages: string[], body: string) {
    const repository = await mkdtemp(resolve(tmpdir(), 'den-of-wolves-pr-preflight-'));
    const git = async (args: string[]) => (await execFileAsync('git', args, { cwd: repository, encoding: 'utf8' })).stdout.trim();
    await git(['init', '--quiet', '--initial-branch=main']);
    await git(['config', 'user.email', 'ci@example.test']);
    await git(['config', 'user.name', 'CI']);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'chore: earlier work\n\nCloses #1']);
    await git(['switch', '--quiet', '--create', 'feature']);
    const shas: string[] = [];
    for (const message of messages) {
      await git(['commit', '--quiet', '--allow-empty', '-m', message]);
      shas.push(await git(['rev-parse', 'HEAD']));
    }
    const bodyFile = resolve(repository, '.pr-body.md');
    await writeFile(bodyFile, body);
    return { repository, bodyFile, shas };
  }

  async function preflight(cwd: string, args: string[]) {
    return execFileAsync(process.execPath, [preflightScript, ...args], { cwd, encoding: 'utf8' }).then(
      ({ stdout, stderr }) => ({ code: 0, output: `${stdout}${stderr}` }),
      (error: { code: number; stdout: string; stderr: string }) => ({
        code: error.code,
        output: `${error.stdout}${error.stderr}`,
      }),
    );
  }

  it('fails a body file that would close an issue, with the required check\'s own message', async () => {
    const branch = await branchWith(['feat: add the thing'], 'Summary\n\nClose #492\n');
    try {
      const result = await preflight(branch.repository, ['--title', 'Add the thing', '--body-file', branch.bodyFile, '--base', 'main']);
      expect(result.code).toBe(1);
      expect(result.output).toContain('PR body: Close #492');
      expect(result.output).toContain('npm run prompt-tracker -- update --issue NUMBER');
    } finally {
      await rm(branch.repository, { recursive: true, force: true });
    }
  });

  it('fails a title that would close an issue', async () => {
    const branch = await branchWith(['feat: add the thing'], 'Refs #492\n');
    try {
      const result = await preflight(branch.repository, ['--title', 'Add the thing, fixes #492', '--body-file', branch.bodyFile, '--base', 'main']);
      expect(result.code).toBe(1);
      expect(result.output).toContain('PR title: fixes #492');
    } finally {
      await rm(branch.repository, { recursive: true, force: true });
    }
  });

  it('fails a branch commit that would close an issue, and ignores commits already on the base', async () => {
    const branch = await branchWith(['feat: add the thing', 'fix: the selector\n\nResolves #12'], 'Refs #492\n');
    try {
      const result = await preflight(branch.repository, ['--title', 'Add the thing', '--body-file', branch.bodyFile, '--base', 'main']);
      expect(result.code).toBe(1);
      expect(result.output).toContain(`commit ${branch.shas[1]!.slice(0, 12)}: Resolves #12`);
      expect(result.output).not.toMatch(/Closes #1\b/);
    } finally {
      await rm(branch.repository, { recursive: true, force: true });
    }
  });

  it('passes a title, body file and branch that close nothing', async () => {
    const branch = await branchWith(['feat: add the thing'], 'Refs #492\n');
    try {
      const result = await preflight(branch.repository, ['--title', 'Add the thing (refs #492)', '--body-file', branch.bodyFile, '--base', 'main']);
      expect(result.output).toContain('No GitHub closing keywords found');
      expect(result.code).toBe(0);
    } finally {
      await rm(branch.repository, { recursive: true, force: true });
    }
  });

  it('refuses to pass when the title or body file is missing, so a forgotten argument is never a clean result', async () => {
    const branch = await branchWith(['feat: add the thing'], 'Refs #492\n');
    try {
      const noTitle = await preflight(branch.repository, ['--body-file', branch.bodyFile, '--base', 'main']);
      expect(noTitle.code).not.toBe(0);
      expect(noTitle.output).toContain('--title');
      const noBody = await preflight(branch.repository, ['--title', 'Add the thing', '--base', 'main']);
      expect(noBody.code).not.toBe(0);
      expect(noBody.output).toContain('--body-file');
    } finally {
      await rm(branch.repository, { recursive: true, force: true });
    }
  });
});
