export const WOLF_ATTACK_MEMBER_VIEW_TYPE = 'wolf-attack-member-view' as const;
export const WOLF_ATTACK_MEMBER_VIEW_VERSION = 1 as const;

export const WOLF_ATTACK_PUBLIC_STEPS = [
  'targeting', 'long-range', 'medium-range', 'short-range', 'boarding', 'resolved',
] as const;
export type WolfAttackPublicStep = typeof WOLF_ATTACK_PUBLIC_STEPS[number];
export type WolfAttackPublicRange = 'long' | 'medium' | 'short' | null;

export interface WolfAttackMemberResult {
  readonly range: 'long' | 'medium' | 'short' | 'boarding';
  readonly sourceId: string;
  readonly targetId: string | null;
  readonly bearing: number | null;
  readonly contactReference: string;
  readonly effect: string;
  readonly outcome: Readonly<Record<string, number | boolean | string | null>>;
  readonly serverTime: string;
}

export interface WolfAttackMemberView {
  readonly type: typeof WOLF_ATTACK_MEMBER_VIEW_TYPE;
  readonly schemaVersion: typeof WOLF_ATTACK_MEMBER_VIEW_VERSION;
  readonly sessionId: string;
  readonly attackId: string;
  readonly turn: number;
  readonly revision: number;
  readonly status: 'declared' | 'resolved';
  readonly phase: 'active';
  readonly currentStep: WolfAttackPublicStep;
  readonly range: WolfAttackPublicRange;
  readonly deadlineAt: string;
  readonly serverTime: string;
  readonly visibility: 'members';
  /**
   * #628 review R3: the console the server lets operate the AEGIS Battle Sheet
   * now, published only while the attack is declared.
   */
  readonly battleSheetOperator?: WolfAttackBattleSheetOperator;
  /** #648: on a split fleet, the attacked part; only its members (and facilitators) read this view. */
  readonly audienceGroupId?: string;
  readonly redaction: readonly [
    'composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state',
  ];
  readonly results: readonly WolfAttackMemberResult[];
}

export type WolfAttackBattleSheetOperator = 'executive-officer' | 'admiral';

function audienceGroupId(value: unknown): value is string {
  return typeof value === 'string' && /^fleet-[1-9][0-9]*$/.test(value);
}

function battleSheetOperator(value: unknown): value is WolfAttackBattleSheetOperator {
  return value === 'executive-officer' || value === 'admiral';
}

const OUTCOME_FIELDS = new Set([
  'damage', 'destroyed', 'remainingCapacity', 'shipsDestroyed', 'populationLoss',
  'survivingBoardingParties', 'securityCasualties', 'boarderCasualties',
  'returnedCraftCount', 'overrun', 'casualtiesPrevented', 'foodSpent', 'waterSpent',
  'materialsGained', 'scrapGained',
]);
const REDACTED_FIELDS = Object.freeze([
  'composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state',
] as const);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validInstant(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

function canonicalRange(value: unknown): WolfAttackMemberResult['range'] | undefined {
  if (value === 'long' || value === 'long-range') return 'long';
  if (value === 'medium' || value === 'medium-range') return 'medium';
  if (value === 'short' || value === 'short-range') return 'short';
  return value === 'boarding' ? 'boarding' : undefined;
}

/** A committed support miss or unused hit has no target to publish. */
/** Table parity C3: the contact reference of AEGIS hits a facilitator release left unassigned. */
export const WOLF_RANGE_RELEASE_CONTACT_REFERENCE = 'No Battle Sheet operator';

/** Table parity C3: the member-visible effect of a range release, naming only the AEGIS's own hit count. */
export function wolfRangeReleaseEffect(hits: number): string {
  return `${hits} locked AEGIS ${hits === 1 ? 'hit' : 'hits'} unassigned`;
}

function releasedAegisHitsResult(value: Record<string, unknown>): boolean {
  const range = canonicalRange(value.range);
  const hits = typeof value.effect === 'string' ? /^([1-9]\d{0,2}) locked AEGIS hits? unassigned$/.exec(value.effect) : null;
  return (value.sourceId === 'aegis-missile-launchers' || value.sourceId === 'aegis-point-defence-lasers') &&
    range !== undefined && range !== 'boarding' && value.targetId === null && value.bearing === null &&
    value.contactReference === WOLF_RANGE_RELEASE_CONTACT_REFERENCE && hits !== null &&
    value.effect === wolfRangeReleaseEffect(Number(hits[1])) &&
    record(value.outcome) && Object.keys(value.outcome).length === 1 && value.outcome.damage === 0;
}

function targetlessSupportResult(value: Record<string, unknown>): boolean {
  if (releasedAegisHitsResult(value)) return true;
  const label = value.sourceId === 'highwall' ? 'Highwall Cannon'
    : value.sourceId === 'gorgoneion-missile-array' ? 'Gorgoneion Missile Array'
      : value.sourceId === 'boa' ? 'Boa Scrap Strike' : undefined;
  const range = canonicalRange(value.range);
  return label !== undefined && range !== undefined && range !== 'boarding' &&
    value.targetId === null && value.bearing === null && value.contactReference === label &&
    (value.effect === `${label} missed` || value.effect === `${label} hit had no distinct live contact`) &&
    record(value.outcome) && Object.keys(value.outcome).length === 1 && value.outcome.damage === 0;
}

function resultProjection(value: unknown): WolfAttackMemberResult | undefined {
  const range = record(value) ? canonicalRange(value.range) : undefined;
  if (!record(value) || value.status !== 'committed' || range === undefined ||
      typeof value.sourceId !== 'string' || value.sourceId.length < 1 || value.sourceId.length > 128 ||
      !((typeof value.targetId === 'string' && value.targetId.length >= 1 && value.targetId.length <= 128) ||
        targetlessSupportResult(value)) ||
      !(value.bearing === null || (typeof value.bearing === 'number' && Number.isFinite(value.bearing) &&
        value.bearing >= 0 && value.bearing < 360)) ||
      typeof value.contactReference !== 'string' || value.contactReference.length < 1 ||
      value.contactReference.length > 160 || typeof value.effect !== 'string' ||
      value.effect.length < 1 || value.effect.length > 160 || !record(value.outcome) ||
      !validInstant(value.serverTime)) return undefined;
  const outcome: Record<string, number | boolean | string | null> = {};
  for (const [key, field] of Object.entries(value.outcome)) {
    if (!OUTCOME_FIELDS.has(key) ||
        !(field === null || typeof field === 'boolean' ||
          (typeof field === 'number' && Number.isFinite(field)) ||
          (typeof field === 'string' && field.length <= 80))) return undefined;
    outcome[key] = field;
  }
  return {
    range,
    sourceId: value.sourceId,
    targetId: value.targetId as string | null,
    bearing: value.bearing,
    contactReference: value.contactReference,
    effect: value.effect,
    outcome,
    serverTime: value.serverTime,
  };
}

function publicRange(step: WolfAttackPublicStep): WolfAttackPublicRange {
  if (step === 'long-range') return 'long';
  if (step === 'medium-range') return 'medium';
  if (step === 'short-range') return 'short';
  return null;
}

/**
 * Build the single member-safe projection from private attack state. The only
 * path from private result data into this view is the committed-result field
 * allowlist above; raw receipts, card identities, dice and notes never spread.
 */
export function projectWolfAttackMemberView(input: Readonly<{
  sessionId: string;
  state: unknown;
  serverTime: string;
}>): WolfAttackMemberView {
  const state = input.state;
  if (!input.sessionId || !validInstant(input.serverTime) || !record(state) ||
      state.type !== 'wolf-attack-state' ||
      (state.status !== 'declared' && state.status !== 'resolved') ||
      typeof state.attackId !== 'string' || state.attackId.length < 1 || state.attackId.length > 160 ||
      !Number.isSafeInteger(state.turn) || (state.turn as number) < 1 ||
      !Number.isSafeInteger(state.revision) || (state.revision as number) < 1 ||
      !WOLF_ATTACK_PUBLIC_STEPS.includes(state.currentStep as WolfAttackPublicStep) ||
      !validInstant(state.deadlineAt)) {
    throw new Error('The private Wolf attack state is malformed.');
  }
  if (state.audienceGroupId !== undefined && !audienceGroupId(state.audienceGroupId)) {
    throw new Error('The attacked part of the fleet is malformed.');
  }
  const results = state.memberResults === undefined ? [] : state.memberResults;
  if (!Array.isArray(results)) throw new Error('The committed Wolf attack audience results are malformed.');
  const projectedResults = results.map(resultProjection);
  if (projectedResults.some(result => result === undefined)) {
    throw new Error('A committed Wolf attack audience result is malformed.');
  }
  let remainingThreatCount: number | undefined;
  let returningThreatCount: number | undefined;
  if (state.status === 'resolved' && record(state.calculationReceipt)) {
    const survivors = state.calculationReceipt.survivingWolfShips;
    const returning = state.calculationReceipt.returningInstanceIds;
    if (survivors !== undefined || returning !== undefined) {
      if (!Array.isArray(survivors) || survivors.some((ship) => !record(ship) ||
          typeof ship.instanceId !== 'string' || typeof ship.shipId !== 'string' || typeof ship.target !== 'string') ||
          !Array.isArray(returning) || returning.some((id) => typeof id !== 'string') ||
          new Set(returning).size !== returning.length ||
          returning.some((id) => !survivors.some((ship) => record(ship) && ship.instanceId === id))) {
        throw new Error('The resolved Wolf threat receipt is malformed.');
      }
      remainingThreatCount = survivors.length;
      returningThreatCount = returning.length;
    }
  }
  return Object.freeze({
    type: WOLF_ATTACK_MEMBER_VIEW_TYPE,
    schemaVersion: WOLF_ATTACK_MEMBER_VIEW_VERSION,
    sessionId: input.sessionId,
    attackId: state.attackId,
    turn: state.turn as number,
    revision: state.revision as number,
    status: state.status,
    phase: 'active',
    currentStep: state.currentStep as WolfAttackPublicStep,
    range: publicRange(state.currentStep as WolfAttackPublicStep),
    deadlineAt: state.deadlineAt,
    serverTime: input.serverTime,
    visibility: 'members',
    ...(state.audienceGroupId === undefined ? {} : { audienceGroupId: state.audienceGroupId }),
    ...(state.status === 'declared' && record(state.decisionSummary) &&
      battleSheetOperator(state.decisionSummary.battleSheetOperator)
      ? { battleSheetOperator: state.decisionSummary.battleSheetOperator } : {}),
    ...(remainingThreatCount === undefined ? {} : { remainingThreatCount, returningThreatCount }),
    redaction: REDACTED_FIELDS,
    results: Object.freeze(projectedResults as WolfAttackMemberResult[]),
  });
}

/** Reject stored or callable views which smuggle private attack state. */
export function isWolfAttackMemberView(value: unknown): value is WolfAttackMemberView {
  if (!record(value)) return false;
  const allowed = new Set([
    'type', 'schemaVersion', 'sessionId', 'attackId', 'turn', 'revision', 'status', 'phase',
    'currentStep', 'range', 'deadlineAt', 'serverTime', 'visibility', 'remainingThreatCount',
    'returningThreatCount', 'battleSheetOperator', 'audienceGroupId', 'redaction', 'results',
  ]);
  const hasRemainingThreatCount = Object.hasOwn(value, 'remainingThreatCount');
  const hasReturningThreatCount = Object.hasOwn(value, 'returningThreatCount');
  return Object.keys(value).every(key => allowed.has(key)) &&
    value.type === WOLF_ATTACK_MEMBER_VIEW_TYPE && value.schemaVersion === WOLF_ATTACK_MEMBER_VIEW_VERSION &&
    typeof value.sessionId === 'string' && value.sessionId.length > 0 &&
    typeof value.attackId === 'string' && value.attackId.length > 0 &&
    Number.isSafeInteger(value.turn) && (value.turn as number) >= 1 &&
    Number.isSafeInteger(value.revision) && (value.revision as number) >= 1 &&
    (value.status === 'declared' || value.status === 'resolved') && value.phase === 'active' &&
    WOLF_ATTACK_PUBLIC_STEPS.includes(value.currentStep as WolfAttackPublicStep) &&
    value.range === publicRange(value.currentStep as WolfAttackPublicStep) &&
    validInstant(value.deadlineAt) && validInstant(value.serverTime) && value.visibility === 'members' &&
    (!Object.hasOwn(value, 'audienceGroupId') || audienceGroupId(value.audienceGroupId)) &&
    (!Object.hasOwn(value, 'battleSheetOperator') ||
      (value.status === 'declared' && battleSheetOperator(value.battleSheetOperator))) &&
    hasRemainingThreatCount === hasReturningThreatCount &&
    (!hasRemainingThreatCount || (value.status === 'resolved' &&
      Number.isSafeInteger(value.remainingThreatCount) && (value.remainingThreatCount as number) >= 0 &&
      Number.isSafeInteger(value.returningThreatCount) && (value.returningThreatCount as number) >= 0 &&
      (value.returningThreatCount as number) <= (value.remainingThreatCount as number))) &&
    Array.isArray(value.redaction) && JSON.stringify(value.redaction) === JSON.stringify(REDACTED_FIELDS) &&
    Array.isArray(value.results) && value.results.every(result => {
      const safe = resultProjection({ ...(record(result) ? result : {}), status: 'committed' });
      if (safe === undefined || !record(result) ||
          Object.keys(result).length !== Object.keys(safe).length || !record(result.outcome)) return false;
      const outcome = result.outcome;
      // Firestore map ordering is not the producer's JavaScript insertion order.
      // Compare the exact public fields and values without admitting extra keys.
      return Object.entries(safe).every(([key, field]) => Object.hasOwn(result, key) &&
        (key === 'outcome'
          ? Object.keys(outcome).length === Object.keys(safe.outcome).length &&
            Object.entries(safe.outcome).every(([name, value]) =>
              Object.hasOwn(outcome, name) && outcome[name] === value)
          : result[key] === field));
    });
}
