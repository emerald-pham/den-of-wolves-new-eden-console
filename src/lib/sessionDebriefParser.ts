import type { CandidateDebriefPathStep, GameSession } from '@/types/game';
import { parseEntityId } from '@/types/identifiers';

// The endgame dialog validates the frozen debrief here before rendering it,
// whichever path (listener, member read or raw resume reply) delivered it.

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

type DebriefSnapshot = NonNullable<GameSession['debriefSnapshot']>;
type FieldCheck = (value: unknown) => boolean;
const debriefId: FieldCheck = (value) => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);
const debriefCount = (min: number, max: number): FieldCheck => (value) =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
const debriefOneOf = (...values: readonly unknown[]): FieldCheck => (value) => values.includes(value);
const debriefVessel: FieldCheck = (value) => parseEntityId('vessel', value) !== undefined;
const debriefText: FieldCheck = (value) => typeof value === 'string';
const debriefAudience = debriefOneOf('members', 'gm');

/** Exact-shape check: every required field valid, optional fields valid when present, nothing else. */
function debriefShape(value: unknown, required: Readonly<Record<string, FieldCheck>>,
  optional: Readonly<Record<string, FieldCheck>> = {}): boolean {
  const raw = recordValue(value);
  return !!raw && Object.entries(required).every(([key, check]) => check(raw[key])) &&
    Object.keys(raw).every(key => Object.hasOwn(required, key) ||
      Object.hasOwn(optional, key) && (raw[key] === undefined || optional[key]!(raw[key])));
}

const debriefList = (max: number, required: Readonly<Record<string, FieldCheck>>,
  optional: Readonly<Record<string, FieldCheck>> = {}): FieldCheck => (value) =>
  Array.isArray(value) && value.length <= max && value.every(item => debriefShape(item, required, optional));

const DEBRIEF_PATH_RESULTS: Readonly<Record<CandidateDebriefPathStep['action'], readonly string[]>> = {
  'ring-repair': ['completed'], 'ring-passage': ['crossed'], 'sabotage-ring': ['completed'],
  'nebula-jump': ['reached', 'lost', 'left-behind'], 'station-liberation': ['completed'],
  'contribute-reactor': ['completed'], 'station-activation': ['activated'],
};
const debriefPath: FieldCheck = (value) => debriefList(200, { action: (action) => Object.hasOwn(DEBRIEF_PATH_RESULTS, String(action)),
  result: debriefText }, { shipId: debriefVessel, fuelSpent: debriefCount(0, 1_000_000), capacity: debriefCount(0, 1_000_000),
  audience: debriefAudience })(value) && (value as { action: CandidateDebriefPathStep['action']; result: string }[])
  .every(step => DEBRIEF_PATH_RESULTS[step.action].includes(step.result));
const debriefGroup: FieldCheck = (value) => debriefShape(value, {
  requirements: debriefList(50, { id: debriefId, status: debriefOneOf('met', 'unmet') }),
  rolls: debriefList(50, { id: debriefId, result: debriefOneOf('success', 'failure') },
    { face: debriefCount(1, 12), audience: debriefAudience }),
  losses: debriefList(100, { shipId: debriefVessel, reason: debriefId }, { audience: debriefAudience }),
  humanCalls: debriefList(50, { id: debriefId, cycle: debriefCount(0, Number.MAX_SAFE_INTEGER) }, { audience: debriefAudience }),
}, { groupId: debriefId, path: debriefPath });
const debriefOutcome: FieldCheck = (value) =>
  debriefShape(value, { type: debriefOneOf('game-outcome'), result: debriefOneOf('success'),
    cause: debriefOneOf('candidate-complete'), candidateCode: debriefOneOf('N', 'O', 'P'),
    cycle: debriefCount(0, Number.MAX_SAFE_INTEGER), occurredAt: debriefText }) ||
  debriefShape(value, { type: debriefOneOf('game-outcome'), result: debriefOneOf('failure'),
    cause: debriefOneOf('pursuit-limit'), navigationRevision: debriefCount(1, Number.MAX_SAFE_INTEGER),
    cycle: debriefCount(0, Number.MAX_SAFE_INTEGER), occurredAt: debriefText }) ||
  debriefShape(value, { type: debriefOneOf('game-outcome'), result: debriefOneOf('failure'),
    cause: debriefOneOf('total-fleet-loss'), cycle: debriefCount(0, Number.MAX_SAFE_INTEGER), occurredAt: debriefText });
const debriefPopulation = debriefCount(0, Number.MAX_SAFE_INTEGER);
const debriefVessels: FieldCheck = (value) => Array.isArray(value) && value.every(debriefVessel);
const debriefSurvivors: FieldCheck = (value) => debriefShape(value, { type: debriefOneOf('survivor-outcome'),
  cycle: debriefPopulation, occurredAt: debriefText, survivingShipIds: debriefVessels, lostOrDestroyedShipIds: debriefVessels,
  ...Object.fromEntries(['fleetShipPopulation', 'survivingShipPopulation', 'evacuatedPopulation', 'escapePodCapacity',
    'lostPopulation', 'smallVesselPopulation', 'admittedVesselPopulation', 'finalSurvivors'].map(key => [key, debriefPopulation])) });

/** Parse the server-frozen debrief; any unknown or malformed field withholds the whole record. */
export function parseSessionDebrief(value: unknown): GameSession['debriefSnapshot'] {
  const valid = debriefShape(value, {
    type: debriefOneOf('session-debrief'), version: debriefOneOf(1),
    source: debriefOneOf('candidate', 'final-cycle', 'failure-review', 'success-review'),
    result: debriefOneOf('success', 'failure', 'completed'),
    cause: debriefOneOf('candidate-complete', 'pursuit-limit', 'total-fleet-loss', 'final-cycle'),
    cycle: debriefCount(0, Number.MAX_SAFE_INTEGER), occurredAt: debriefText, committedAt: debriefText,
  }, {
    outcome: debriefOutcome, survivorOutcome: debriefSurvivors,
    candidate: (candidate) => debriefShape(candidate, { code: debriefOneOf('N', 'O', 'P'),
      groups: (groups) => Array.isArray(groups) && groups.length <= 100 && groups.every(debriefGroup) }),
  });
  return valid ? structuredClone(value) as DebriefSnapshot : undefined;
}
