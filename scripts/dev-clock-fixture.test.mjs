import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { endedTeamPhaseClock } from './dev-clock-fixture.mjs';

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const TEAM_PHASE = {
  turn: 2, teamPhaseEndsAt: '2026-12-03T12:10:00.000Z', openAirspaceEndsAt: '2026-12-03T12:25:00.000Z',
  airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
};
const TEAM_ENTITY = {
  currentTurn: 2, maxTurn: 6, phase: 'team', phaseRevision: 4,
  startedAt: '2026-12-03T11:50:00.000Z', endsAt: '2026-12-03T12:10:00.000Z',
};

test('ending the Team Phase early moves the turn entity\'s end with its clock', () => {
  const update = endedTeamPhaseClock({ currentTurn: 2, turnPhase: TEAM_PHASE, turnState: TEAM_ENTITY },
    { now: NOW, openAirspaceMs: 600_000 });
  assert.deepEqual(update, {
    turnPhase: { ...TEAM_PHASE, teamPhaseEndsAt: '2026-12-03T11:59:59.000Z', openAirspaceEndsAt: '2026-12-03T12:10:00.000Z' },
    turnState: { ...TEAM_ENTITY, endsAt: '2026-12-03T11:59:59.000Z' },
  });
});

test('a Team Phase that began within the last second ends where it began, so the entity never ends before it starts', () => {
  const startedAt = '2026-12-03T11:59:59.600Z';
  const update = endedTeamPhaseClock({ turnPhase: TEAM_PHASE, turnState: { ...TEAM_ENTITY, startedAt } }, { now: NOW });
  assert.equal(update.turnPhase.teamPhaseEndsAt, startedAt);
  assert.equal(update.turnState.endsAt, startedAt);
});

test('without openAirspaceMs the Coordination deadline is kept, and a session with no turn entity gets only its clock', () => {
  const update = endedTeamPhaseClock({ turnPhase: TEAM_PHASE }, { now: NOW });
  assert.deepEqual(update, { turnPhase: { ...TEAM_PHASE, teamPhaseEndsAt: '2026-12-03T11:59:59.000Z' } });
});

// A runner that moves a live session's Team Phase deadline into the past without the turn
// entity leaves that entity out of context (#613, ee6b9e8c9). Every such write goes through
// endedTeamPhaseClock. The literal forms below are the ones runners have used.
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PAST_TEAM_DEADLINE = [
  /teamPhaseEndsAt['"]?\s*:\s*new Date\(\s*Date\.now\(\)\s*-/,
  /['"]turnPhase\.teamPhaseEndsAt['"]\s*:/,
];
const EXEMPT = new Map([
  ['scripts/dev-clock-fixture.mjs', 'the helper itself'],
  ['scripts/dev-clock-fixture.test.mjs', 'this contract'],
  ['scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs',
    'seeds a new session document that has no turn entity'],
  ['scripts/test-pc10-8-capybara.emulator.mjs',
    'fixed inline by ee6b9e8c9 on integration/batch-b-20261203; drop this entry once that branch is merged here'],
]);

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(mjs|js|ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

test('no runner moves a Team Phase deadline into the past without its turn entity', () => {
  const offenders = ['scripts', 'tests'].flatMap(directory => sourceFiles(join(ROOT, directory)))
    .map(path => relative(ROOT, path))
    .filter(path => !EXEMPT.has(path))
    .filter(path => {
      const source = readFileSync(join(ROOT, path), 'utf8');
      return PAST_TEAM_DEADLINE.some(pattern => pattern.test(source));
    });
  assert.deepEqual(offenders, [], `Use endedTeamPhaseClock from scripts/dev-clock-fixture.mjs in:\n${offenders.join('\n')}`);
});
