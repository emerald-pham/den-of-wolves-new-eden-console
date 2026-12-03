import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHANGELOG } from '../changelog';
import {
  formatImplementationProgress,
  readImplementationProgress,
  readReleasedVersion,
  validateImplementationProgress,
  validateReleaseFragment,
} from '../../scripts/validate-implementation-progress.mjs';

const root = process.cwd();
const inputs = readImplementationProgress({ cwd: root });
const catalog = JSON.parse(inputs.catalogSource) as {
  prompts: Array<{ id: string; status: string; changeClass: string; releases: string[]; evidenceIds: string }>;
  evidence: Array<Record<string, string>>;
};
type Prompts = Array<{ id: string; status: string }>;
const tally = (prompts: Prompts) => {
  const count = (status: string) => prompts.filter(row => row.status === status).length;
  return {
    done: count('done'), partial: count('partial'), active: count('in-progress'),
    missing: count('missing'), blocked: count('blocked'), total: prompts.length,
  };
};
/**
 * The changelog as a release writes it: the current entry records the given catalog's counts. Tests start
 * from this instead of the checked-in entry, which lags the catalog between a closeout and the next release.
 */
const releasedChangelog = (prompts: Prompts, override: Partial<{ percentage: string }> = {}) => {
  const counts = tally(prompts);
  const percentage = override.percentage ?? `${((counts.done / counts.total) * 100).toFixed(2)}%`;
  return inputs.changelogSource.replace(/implementationProgress:\s*{[\s\S]*?}/, `implementationProgress: {
      completed: ${counts.done}, total: ${counts.total}, percentage: '${percentage}',
      done: ${counts.done}, partial: ${counts.partial}, active: ${counts.active}, missing: ${counts.missing}, blocked: ${counts.blocked},
    }`);
};
const released = () => structuredClone(catalog) as unknown as { prompts: Prompts };
/** Validate against a changelog; by default its current entry's version is the released one on main. */
const validate = (
  edited: { prompts: Prompts },
  changelogSource: string,
  releasedVersion: string | null = inputs.applicationVersion,
) => validateImplementationProgress({
  ...inputs, catalogSource: JSON.stringify(edited), changelogSource, releasedVersion,
});

const pc09Ids = '471 472 473 580 605a 474 475 476 477 478 479 480 481 482 483 484 490 491 492 493 494 621 214 503a 506 508 513 514 516 517 519 520 521 521a 521b 524 645 523b 523c 524b 524c 524d 528 529 537 538 539 540 180'.split(' ');

describe('catalog-backed implementation progress', () => {
  it('preserves the fixed PC06 closures and its historical release allocation', () => {
    const ids = '202 210 222 232 236 241a 259 320 607 679 020a 112 238 244 241c 251 250 352 371 380 385 378 401 237 241b 392 393 404 405 407 408 409 410 411 412 413 243 414 415 622 422 646 334 335 151 307 322 323 324'.split(' ');
    expect(ids).toHaveLength(49);
    const rows = ids.map(id => catalog.prompts.find(row => row.id === id));
    expect(rows.every(row => row?.status === 'done')).toBe(true);
    const pc06 = CHANGELOG.find(entry => entry.version === '0.5.64');
    expect(pc06?.implementationPrompts?.map(String)).toEqual(ids);
    expect(pc06?.implementationPrompts?.map(String)).not.toContain('343');
    expect(pc06?.implementationProgress?.completed).toBe(556);
  });

  it('closes exactly the fixed PC07 allocation and reaches its cumulative target', () => {
    const ids = '326 336 153 337 338 152 339 340 341 342 343 344 345 346 347 348 349 350 424 678 643 140 154 155 156 158 103a 159 428 431 432 432a 433 433a 433b 434 434a 435 436 437 438 439 440 441 442 444 523a 351 353'.split(' ');
    expect(ids).toHaveLength(49);
    expect(new Set(ids).size).toBe(49);
    expect(ids.map(id => catalog.prompts.find(row => row.id === id)?.status))
      .toEqual(ids.map(() => 'done'));
    const pc07 = CHANGELOG.find(entry => entry.version === '0.5.65');
    expect(pc07?.implementationPrompts?.map(String)).toEqual(ids);
    expect(pc07?.implementationProgress?.completed).toBe(605);
    expect(pc07?.implementationPrompts?.map(String)).not.toContain('605a');
  });

  it('closes exactly the fixed PC08 allocation while preserving earlier snapshots', () => {
    const ids = '231 389 396 397 398 443 445 446 447 448 449 450 451 452 453 454 455 456 457 458 459 394 395 460 461 462 463 464 465 466 467 468 469 469a 469b 469c 469d 469e 470 354 355 356 357 358 359 360 423 605 644'.split(' ');
    expect(ids).toHaveLength(49);
    expect(new Set(ids).size).toBe(49);
    expect(ids.map(id => catalog.prompts.find(row => row.id === id)?.status))
      .toEqual(ids.map(() => 'done'));
    const pc08 = CHANGELOG.find(entry => entry.version === '0.5.67');
    expect(pc08?.implementationPrompts?.map(String)).toEqual(ids);
    expect(pc08?.implementationProgress).toMatchObject({
      completed: 654, total: 751, percentage: '87.08%', partial: 10, missing: 87,
    });
    expect(catalog.prompts.filter(row => row.status === 'done' && !pc09Ids.includes(row.id)))
      .toHaveLength(tally(catalog.prompts).done - pc09Ids.length);
    expect(CHANGELOG.find(entry => entry.version === '0.5.65')?.implementationProgress?.completed).toBe(605);
    expect(CHANGELOG.find(entry => entry.version === '0.5.66')?.implementationProgress?.completed).toBe(605);
    expect(pc08?.implementationPrompts?.map(String)).not.toContain('605a');
  });

  it('closes exactly the fixed PC09 allocation after explicit visualization activation', () => {
    expect(pc09Ids).toHaveLength(49);
    expect(new Set(pc09Ids).size).toBe(49);
    const rows = pc09Ids.map(id => catalog.prompts.find(row => row.id === id));
    expect(rows.map(row => row?.status)).toEqual(pc09Ids.map(() => 'done'));
    expect(rows.every(row => row?.releases.includes('0.5.68'))).toBe(true);
    const pc09 = CHANGELOG.find(entry => entry.version === '0.5.68');
    expect(pc09?.implementationPrompts?.map(String)).toEqual(pc09Ids);
    expect(pc09?.implementationProgress).toEqual({
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    });
    const now = tally(catalog.prompts);
    const recorded = CHANGELOG[0]?.implementationProgress;
    if (!recorded) throw new Error('Expected the current release entry to record its progress.');
    expect(now.total).toBe(recorded.total);
    expect(now.done).toBeGreaterThanOrEqual(recorded.done);
    expect(now.done + now.partial + now.active).toBeGreaterThanOrEqual(recorded.done + recorded.partial + recorded.active);
    expect(catalog.prompts.find(row => row.id === '605a')?.evidenceIds.split(';'))
      .toContain('E-PC09-P605A-ACTIVATION-20261004');
  });

  it('derives the current summary from the catalog and requires the current changelog totals to match', () => {
    const live = validateImplementationProgress(inputs);
    const result = validate(released(), releasedChangelog(catalog.prompts));

    expect(live.errors).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.summary?.total).toBe(catalog.prompts.length);
    expect(formatImplementationProgress(result.summary)).toContain(
      `${result.summary?.complete}/${result.summary?.total} complete`,
    );
    expect(result.releaseProgress).toMatchObject({
      version: inputs.applicationVersion,
      completed: result.summary?.complete,
      total: result.summary?.total,
      blocked: result.summary?.blocked,
      state: 'current',
    });
  });

  it('accepts a one-field status edit and derives all lifecycle metadata from it', () => {
    const edited = released();
    const changelogSource = releasedChangelog(edited.prompts);
    const target = edited.prompts[0];
    if (!target) throw new Error('Catalog fixture has no first prompt.');
    const before = validate(edited, changelogSource);
    target.status = target.status === 'done' ? 'partial' : 'done';
    const after = validate(edited, changelogSource);

    expect(before.errors).toEqual([]);
    expect(after.errors.join('\n')).toContain('changelog');
    expect(after.errors.join('\n')).toContain('but the ledger has');
    expect(after.summary?.complete).toBe(
      before.summary!.complete + (target.status === 'done' ? 1 : -1),
    );
    expect(after.summary?.resumePrompt).toBe(target.status === 'done' ? '012' : target.id);
  });

  it('treats catalog evidence edits as metadata and leaves development validation green', () => {
    const edited = structuredClone(catalog) as unknown as {
      evidence: Array<{ language: string }>;
    };
    const evidence = edited.evidence[0];
    if (!evidence) throw new Error('Catalog fixture has no evidence.');
    evidence.language += ' reviewed';
    const result = validateImplementationProgress({ ...inputs, catalogSource: JSON.stringify(edited) });

    expect(result.errors).toEqual([]);
  });

  it('validates release fragments against catalog change class and derived counts', () => {
    const baseline = validateImplementationProgress(inputs);
    const feature = catalog.prompts.find((prompt) => prompt.changeClass === 'feature');
    if (!feature || !baseline.summary) throw new Error('Expected a feature prompt and catalog summary.');
    const result = validateReleaseFragment({
      fragment: {
        baseVersion: inputs.applicationVersion,
        implementationPrompts: [feature.id],
        implementationProgress: {
          completed: baseline.summary.complete,
          total: baseline.summary.total,
          percentage: `${((baseline.summary.complete / baseline.summary.total) * 100).toFixed(2)}%`,
          done: baseline.summary.complete,
          partial: baseline.summary.partial,
          active: baseline.summary.inProgress,
          missing: baseline.summary.missing,
        },
        changes: ['A feature note prepared for the release lane.'],
      },
      catalogSource: inputs.catalogSource,
      applicationVersion: inputs.applicationVersion,
      requiredPrompt: feature.id,
    });

    expect(result.errors).toEqual([]);
    expect(result.fragment.validated).toBe(true);
  });

  describe('after a verified closeout, before the next release entry', () => {
    it('reports a closeout since the release as awaiting the next release entry, not a mismatch', () => {
      const edited = released();
      const changelogSource = releasedChangelog(edited.prompts);
      const atRelease = validate(edited, changelogSource);
      const target = edited.prompts.find(row => row.status === 'missing');
      if (!target) throw new Error('Catalog fixture has no missing prompt to close.');
      target.status = 'done';

      const afterCloseout = validate(edited, changelogSource);

      expect(atRelease.errors).toEqual([]);
      expect(atRelease.releaseProgress?.state).toBe('current');
      expect(afterCloseout.errors).toEqual([]);
      expect(afterCloseout.releaseProgress?.state).toBe('closeout-awaiting-release-entry');
      expect(afterCloseout.notices?.join('\n')).toMatch(
        new RegExp(`changelog ${inputs.applicationVersion.replaceAll('.', '\\.')} .*closeout.*next release entry`),
      );
    });

    it('reports a count that no closeout since the release explains as a real mismatch', () => {
      const reopened = released();
      const changelogSource = releasedChangelog(reopened.prompts);
      const target = reopened.prompts.find(row => row.status === 'done');
      if (!target) throw new Error('Catalog fixture has no done prompt to reopen.');
      target.status = 'missing';
      const ahead = released();
      const closed = ahead.prompts.find(row => row.status === 'missing');
      if (!closed) throw new Error('Catalog fixture has no missing prompt to close.');
      const miswritten = releasedChangelog(ahead.prompts, { percentage: '1.00%' });
      closed.status = 'done';

      for (const result of [validate(reopened, changelogSource), validate(ahead, miswritten)]) {
        expect(result.releaseProgress?.state).toBe('mismatch');
        expect(result.errors.join('\n')).toContain('but the ledger has');
        expect(result.errors.join('\n')).toContain('real mismatch');
        expect(result.notices ?? []).toEqual([]);
      }
    });

    it('holds a new, unreleased entry to the catalog counts, so stale counts there are a real mismatch', () => {
      const edited = released();
      const staleEntry = releasedChangelog(edited.prompts);
      const target = edited.prompts.find(row => row.status === 'missing');
      if (!target) throw new Error('Catalog fixture has no missing prompt to close.');
      target.status = 'done';

      for (const releasedVersion of ['0.0.1', null]) {
        const result = validate(edited, staleEntry, releasedVersion);
        expect(result.releaseProgress?.state).toBe('mismatch');
        expect(result.errors.join('\n')).toContain('but the ledger has');
        expect(result.errors.join('\n')).toContain('real mismatch');
        expect(result.errors.join('\n')).toContain('not released');
        expect(result.notices ?? []).toEqual([]);
      }
    });

    it('takes the released version from origin/main, and has none without it', async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const repo = mkdtempSync(join(tmpdir(), 'released-version-'));
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
      try {
        git('init', '-q');
        writeFileSync(join(repo, 'package.json'), JSON.stringify({ version: '1.2.3' }));
        git('add', 'package.json');
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '-m', 'release');
        expect(readReleasedVersion({ cwd: repo })).toBeNull();
        git('update-ref', 'refs/remotes/origin/main', 'HEAD');
        writeFileSync(join(repo, 'package.json'), JSON.stringify({ version: '1.2.4' }));
        expect(readReleasedVersion({ cwd: repo })).toBe('1.2.3');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });
  });

  it('reads the catalog as an explicit input while preserving historical changelog text', () => {
    expect(inputs.catalogSource).toContain('"schemaVersion"');
    expect(inputs.changelogSource).toBe(
      readFileSync(resolve(root, 'src/changelog.ts'), 'utf8'),
    );
  });
});
