import { wolfShipForId, type WolfShipDestructionEffect, type WolfShipId } from './wolfShipCatalog';

export const WOLF_ATTACK_MEMBER_VIEW_TYPE = 'wolf-attack-member-view' as const;
export const WOLF_ATTACK_MEMBER_VIEW_VERSION = 1 as const;

export const WOLF_ATTACK_PUBLIC_STEPS = [
  'targeting', 'long-range', 'medium-range', 'short-range', 'boarding', 'resolved',
] as const;
export type WolfAttackPublicStep = typeof WOLF_ATTACK_PUBLIC_STEPS[number];
export type WolfAttackPublicRange = 'long' | 'medium' | 'short' | null;

export interface WolfAttackMemberResult {
  /** `targeting` carries only a targeting choice lost to a lapse (#596). */
  readonly range: 'long' | 'medium' | 'short' | 'boarding' | 'targeting';
  readonly sourceId: string;
  readonly targetId: string | null;
  readonly bearing: number | null;
  readonly contactReference: string;
  readonly effect: string;
  readonly outcome: Readonly<Record<string, number | boolean | string | null>>;
  readonly serverTime: string;
}

/** What destroying a contact does at the current range, as printed on its Wolf ship card. */
export interface WolfAttackContactRangeEffect {
  readonly canBeDamaged: boolean;
  readonly ifDestroyed: WolfShipDestructionEffect;
}

/**
 * #659 E5 / table parity C3-L: one Wolf ship card on the battle table. Published to
 * the attacked part from declaration while the attack is declared.
 */
export interface WolfAttackMemberContact {
  readonly contactId: string;
  readonly wolfShipId: WolfShipId;
  /**
   * Absent on every card during the pre-target Force Field stage, before any
   * target exists (batch D risk review 3, N5); present on every card after.
   */
  readonly targetShipId?: string;
  readonly damageCapacity: number;
  readonly damageLeft: number;
  readonly destroyed: boolean;
  /** Only during a range step. */
  readonly rangeEffect?: WolfAttackContactRangeEffect;
}

/** #659 C3-L: the faces of one locked range action, rolled in the open at the table. */
export interface WolfAttackMemberLockedRoll {
  readonly actionId: string;
  readonly sourceId: string;
  /** Empty for fixed-damage actions, which roll no dice. */
  readonly faces: readonly number[];
  readonly hits: number;
  readonly damagePerHit: number;
}

export interface WolfAttackMemberLockedRange {
  readonly range: 'long' | 'medium' | 'short';
  readonly dice: readonly WolfAttackMemberLockedRoll[];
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
  /**
   * #596: lines of choices lost to a lapse that name no target, or sit at Targeting. A member tab built
   * before 0.5.97 drops this field (F2) instead of rejecting the view over a line it cannot read.
   */
  readonly lapseResults?: readonly WolfAttackMemberResult[];
  /** #659: the Wolf ship cards, while declared; without targets before Targeting (N5). */
  readonly contacts?: readonly WolfAttackMemberContact[];
  /** #659: the faces of each range locked so far, while declared; never before a lock. */
  readonly lockedDice?: readonly WolfAttackMemberLockedRange[];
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

/** A committed support miss or unused hit has no target to publish. */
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

/** #596 (596-A3): a choice lost to a lapse before it named a target has no target to publish. */
const TARGETLESS_LAPSE_SOURCES: Readonly<Record<string, readonly [range: string, contactReference: string]>> = {
  'boarding-lapse-commander': ['boarding', 'Wolf Commander'],
  'targeting-lapse-commander-rerolls': ['targeting', 'Wolf Commander'],
  // #596 review N8: the Battle Sheet operator's targeting choices lost to a lapse.
  'targeting-lapse-enriched-warheads': ['targeting', 'AEGIS Battle Sheet'],
  'targeting-lapse-command-and-control': ['targeting', 'AEGIS Battle Sheet'],
};
/** #596 review M1: the sources a `lapseResults` line may come from. */
export const TARGETLESS_LAPSE_SOURCE_IDS: readonly string[] = Object.keys(TARGETLESS_LAPSE_SOURCES);

function targetlessLapseResult(value: Record<string, unknown>): boolean {
  const source = typeof value.sourceId === 'string' && Object.hasOwn(TARGETLESS_LAPSE_SOURCES, value.sourceId)
    ? TARGETLESS_LAPSE_SOURCES[value.sourceId] : undefined;
  return source !== undefined && value.range === source[0] && value.targetId === null && value.bearing === null &&
    value.contactReference === source[1] && record(value.outcome) && Object.keys(value.outcome).length === 0;
}

function resultProjection(value: unknown): WolfAttackMemberResult | undefined {
  const range = record(value) ? canonicalRange(value.range) ??
    (value.range === 'targeting' && targetlessLapseResult(value) ? 'targeting' : undefined) : undefined;
  if (!record(value) || value.status !== 'committed' || range === undefined ||
      typeof value.sourceId !== 'string' || value.sourceId.length < 1 || value.sourceId.length > 128 ||
      !((typeof value.targetId === 'string' && value.targetId.length >= 1 && value.targetId.length <= 128) ||
        targetlessSupportResult(value) || targetlessLapseResult(value)) ||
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

const COMBAT_RANGES = ['long-range', 'medium-range', 'short-range'] as const;
const MAX_CONTACTS = 40;
const MAX_LOCKED_DICE = 24;

function catalogRange(step: WolfAttackPublicStep): 'long' | 'medium' | 'short' | undefined {
  const range = publicRange(step);
  return range === null ? undefined : range;
}

function contactRangeEffect(shipId: WolfShipId, step: WolfAttackPublicStep): WolfAttackContactRangeEffect | undefined {
  const range = catalogRange(step);
  const rule = range ? wolfShipForId(shipId)?.ranges[range] : undefined;
  return rule ? { canBeDamaged: rule.canBeDamaged, ifDestroyed: { ...rule.ifDestroyed } } : undefined;
}

/**
 * Batch D risk review 3, N1: a Commander dial at the current range stays private
 * until that range commits. A Fighter Ace acting after the dial persists a roster
 * that already carries it, so the dialled contact keeps the target it had before
 * the dial. Returns null when the private ledger is malformed.
 */
function pendingCommanderDial(state: Record<string, unknown>, step: WolfAttackPublicStep):
  Readonly<{ rosterIndex: number; instanceId: string; fromTarget: string }> | undefined | null {
  if (catalogRange(step) === undefined || state.commanderRangeAdjustments === undefined) return undefined;
  if (!record(state.commanderRangeAdjustments)) return null;
  const dial = state.commanderRangeAdjustments[step];
  if (dial === undefined) return undefined;
  if (!record(dial) || !Number.isSafeInteger(dial.rosterIndex) || (dial.rosterIndex as number) < 0 ||
      typeof dial.instanceId !== 'string' || typeof dial.fromTarget !== 'string' ||
      dial.fromTarget.length < 1 || dial.fromTarget.length > 64) return null;
  return { rosterIndex: dial.rosterIndex as number, instanceId: dial.instanceId, fromTarget: dial.fromTarget };
}

/**
 * The cards in roster order (the same "Wolf contact N" numbering the range choices
 * and results use), from the persisted roster or, before any range commits, the
 * committed targeting receipt. Pending private choices (a Commander dial) are not
 * published, even once a later Fighter Ace persists them (N1). Anything malformed
 * publishes nothing rather than guessing.
 */
function projectContacts(state: Record<string, unknown>, step: WolfAttackPublicStep): WolfAttackMemberContact[] | undefined {
  if (state.status !== 'declared') return undefined;
  const receipt = state.calculationReceipt;
  if (record(receipt) && receipt.step === 'pre-target-force-field' && step === 'targeting') {
    return projectPreTargetContacts(state, receipt);
  }
  if (!record(receipt) || receipt.step !== 'targeting' || !record(receipt.targeting) ||
      !Array.isArray(receipt.targeting.rolls)) return undefined;
  const rolls = receipt.targeting.rolls;
  const carried = state.pStationCarriedDamage;
  let ships: unknown[];
  if (Array.isArray(state.combatRoster)) ships = state.combatRoster;
  else if (carried === undefined || (Array.isArray(carried) && carried.length === rolls.length)) {
    ships = rolls.map((roll, index) => record(roll) ? {
      shipId: roll.shipId, target: roll.target,
      damageTaken: Array.isArray(carried) ? carried[index] : 0, destroyed: false,
    } : undefined);
  } else return undefined;
  if (ships.length < 1 || ships.length > MAX_CONTACTS || ships.length !== rolls.length) return undefined;
  const dial = pendingCommanderDial(state, step);
  if (dial === null || (dial && dial.rosterIndex >= ships.length)) return undefined;
  const contacts: WolfAttackMemberContact[] = [];
  for (const [index, ship] of ships.entries()) {
    if (!record(ship) || typeof ship.shipId !== 'string' || typeof ship.target !== 'string' ||
        ship.target.length < 1 || ship.target.length > 64 || typeof ship.destroyed !== 'boolean' ||
        !Number.isSafeInteger(ship.damageTaken) || (ship.damageTaken as number) < 0) return undefined;
    const card = wolfShipForId(ship.shipId);
    if (!card) return undefined;
    const dialled = dial?.rosterIndex === index;
    if (dialled && ship.instanceId !== undefined && ship.instanceId !== dial.instanceId) return undefined;
    const effect = contactRangeEffect(card.id, step);
    contacts.push({
      contactId: `contact-${index + 1}`,
      wolfShipId: card.id,
      targetShipId: dialled ? dial.fromTarget : ship.target,
      damageCapacity: card.damageCapacity,
      damageLeft: ship.destroyed ? 0 : Math.max(0, card.damageCapacity - (ship.damageTaken as number)),
      destroyed: ship.destroyed,
      ...(effect ? { rangeEffect: effect } : {}),
    });
  }
  return contacts;
}

/**
 * Batch D risk review 3, N5: the facilitator lays the Wolf cards out before the
 * attack is announced (Facilitator's Guide, prep), but targets are rolled only at
 * Targeting, after the Gorgoneion's Force Field choice. So the cards show here in
 * roster order with their damage left and no target. Only each card's type
 * crosses; the composition counts, pursuit record and target ring stay private.
 */
function projectPreTargetContacts(state: Record<string, unknown>, receipt: Record<string, unknown>):
  WolfAttackMemberContact[] | undefined {
  const shipIds = record(receipt.composition) ? receipt.composition.shipIds : undefined;
  if (!Array.isArray(shipIds) || shipIds.length < 1 || shipIds.length > MAX_CONTACTS) return undefined;
  const carried = state.pStationCarriedDamage;
  if (carried !== undefined && (!Array.isArray(carried) || carried.length !== shipIds.length)) return undefined;
  const contacts: WolfAttackMemberContact[] = [];
  for (const [index, shipId] of shipIds.entries()) {
    const card = typeof shipId === 'string' ? wolfShipForId(shipId) : undefined;
    const damageTaken = Array.isArray(carried) ? carried[index] : 0;
    if (!card || !Number.isSafeInteger(damageTaken) || (damageTaken as number) < 0) return undefined;
    contacts.push({
      contactId: `contact-${index + 1}`,
      wolfShipId: card.id,
      damageCapacity: card.damageCapacity,
      damageLeft: Math.max(0, card.damageCapacity - (damageTaken as number)),
      destroyed: false,
    });
  }
  return contacts;
}

function lockedRoll(value: unknown, range: string): WolfAttackMemberLockedRoll | undefined {
  if (!record(value) || value.range !== range || typeof value.actionId !== 'string' ||
      value.actionId.length < 1 || value.actionId.length > 128 || typeof value.sourceId !== 'string' ||
      value.sourceId.length < 1 || value.sourceId.length > 128 || !Array.isArray(value.rolls) ||
      value.rolls.length > 24 || value.rolls.some((face) => !Number.isSafeInteger(face) || face < 1 || face > 6) ||
      !Number.isSafeInteger(value.successes) || (value.successes as number) < 0 ||
      !Number.isSafeInteger(value.damagePerHit) || (value.damagePerHit as number) < 1) return undefined;
  return {
    actionId: value.actionId, sourceId: value.sourceId, faces: [...value.rolls as number[]],
    hits: value.successes as number, damagePerHit: value.damagePerHit as number,
  };
}

/** A range the operator locked (and may since have committed). */
const CHOSEN_RANGE_STATUSES = new Set(['locked', 'committed']);
/**
 * A range the server committed by itself: nobody had a choice there, the sources
 * that act on their own resolved, or no Battle Sheet operator could choose. Its
 * dice were rolled in the open like any other (batch D risk review 3, F1 and N6).
 */
const AUTOMATIC_RANGE_STATUSES = new Set(['auto-passed', 'auto-resolved', 'unavailable']);

/**
 * Faces only for ranges whose use/pass choice the server has locked, or which it
 * committed automatically; nothing before. An automatic range that rolled no dice
 * publishes nothing. An unknown status or a malformed lock publishes no faces at all.
 */
function projectLockedDice(state: Record<string, unknown>): WolfAttackMemberLockedRange[] | undefined {
  if (state.status !== 'declared' || !record(state.rangeDecisions)) return undefined;
  const locked: WolfAttackMemberLockedRange[] = [];
  for (const range of COMBAT_RANGES) {
    const decision = state.rangeDecisions[range];
    if (decision === undefined) continue;
    const status = record(decision) ? String(decision.status) : '';
    const automatic = AUTOMATIC_RANGE_STATUSES.has(status);
    if (!record(decision) || (!CHOSEN_RANGE_STATUSES.has(status) && !automatic) ||
        !record(decision.lock) || decision.lock.range !== range || !Array.isArray(decision.lock.dice) ||
        decision.lock.dice.length > MAX_LOCKED_DICE) return undefined;
    const dice = decision.lock.dice.map((entry) => lockedRoll(entry, range));
    if (dice.some((entry) => entry === undefined)) return undefined;
    if (automatic && dice.length === 0) continue;
    locked.push({ range: range.replace('-range', '') as WolfAttackMemberLockedRange['range'],
      dice: dice as WolfAttackMemberLockedRoll[] });
  }
  return locked.length > 0 ? locked : undefined;
}

function validContacts(value: unknown, step: WolfAttackPublicStep): boolean {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CONTACTS) return false;
  // N5: targetless cards only before Targeting, and then every card is targetless.
  const targeted = record(value[0]) && Object.hasOwn(value[0], 'targetShipId');
  if (!targeted && step !== 'targeting') return false;
  return value.every((raw, index) => {
    if (!record(raw) || typeof raw.wolfShipId !== 'string') return false;
    const card = wolfShipForId(raw.wolfShipId);
    if (!card) return false;
    const effect = contactRangeEffect(card.id, step);
    const keys = ['contactId', 'wolfShipId', ...(targeted ? ['targetShipId'] : []), 'damageCapacity', 'damageLeft',
      'destroyed', ...(effect ? ['rangeEffect'] : [])];
    return Object.keys(raw).length === keys.length && keys.every((key) => Object.hasOwn(raw, key)) &&
      raw.contactId === `contact-${index + 1}` &&
      (!targeted || (typeof raw.targetShipId === 'string' &&
        raw.targetShipId.length >= 1 && raw.targetShipId.length <= 64)) &&
      raw.damageCapacity === card.damageCapacity && typeof raw.destroyed === 'boolean' &&
      Number.isSafeInteger(raw.damageLeft) && (raw.damageLeft as number) >= 0 &&
      (raw.damageLeft as number) <= card.damageCapacity && (!raw.destroyed || raw.damageLeft === 0) &&
      (!effect || sameEffect(raw.rangeEffect, effect));
  });
}

function sameEffect(value: unknown, expected: WolfAttackContactRangeEffect): boolean {
  if (!record(value) || Object.keys(value).length !== 2 || value.canBeDamaged !== expected.canBeDamaged ||
      !record(value.ifDestroyed)) return false;
  const actual = value.ifDestroyed;
  const wanted = expected.ifDestroyed as unknown as Record<string, unknown>;
  return Object.keys(actual).length === Object.keys(wanted).length &&
    Object.entries(wanted).every(([key, field]) => actual[key] === field);
}

function validLockedDice(value: unknown): boolean {
  if (!Array.isArray(value) || value.length < 1 || value.length > COMBAT_RANGES.length) return false;
  const ranges = value.map((entry) => record(entry) ? entry.range : undefined);
  return new Set(ranges).size === ranges.length && value.every((raw) => {
    if (!record(raw) || Object.keys(raw).length !== 2 ||
        (raw.range !== 'long' && raw.range !== 'medium' && raw.range !== 'short') ||
        !Array.isArray(raw.dice) || raw.dice.length > MAX_LOCKED_DICE) return false;
    return raw.dice.every((entry) => {
      if (!record(entry) || Object.keys(entry).length !== 5 || !Array.isArray(entry.faces)) return false;
      const safe = lockedRoll({ actionId: entry.actionId, sourceId: entry.sourceId, rolls: entry.faces,
        successes: entry.hits, damagePerHit: entry.damagePerHit, range: 'x' }, 'x');
      return safe !== undefined;
    });
  });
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
  const allResults = results.map(resultProjection);
  if (allResults.some(result => result === undefined)) {
    throw new Error('A committed Wolf attack audience result is malformed.');
  }
  // #596: a targetless or Targeting lapse line goes beside the results, where older tabs drop it.
  const projectedResults = allResults.filter((_result, index) => !targetlessLapseResult(results[index] as Record<string, unknown>));
  const lapseResults = allResults.filter((_result, index) => targetlessLapseResult(results[index] as Record<string, unknown>));
  // #596 review M1: one line per source, as `firestore.rules` bounds the list members may read.
  if (!distinctLapseSources(lapseResults)) throw new Error('A committed Wolf attack audience result is malformed.');
  const contacts = projectContacts(state, state.currentStep as WolfAttackPublicStep);
  const lockedDice = projectLockedDice(state);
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
    ...(lapseResults.length ? { lapseResults: Object.freeze(lapseResults as WolfAttackMemberResult[]) } : {}),
    ...(contacts ? { contacts } : {}),
    ...(lockedDice ? { lockedDice } : {}),
  });
}

/** Every top-level field a member attack view may carry; `firestore.rules` must allow each (#596 review M1). */
export const MEMBER_VIEW_FIELDS: ReadonlySet<string> = new Set([
  'type', 'schemaVersion', 'sessionId', 'attackId', 'turn', 'revision', 'status', 'phase',
  'currentStep', 'range', 'deadlineAt', 'serverTime', 'visibility', 'remainingThreatCount',
  'returningThreatCount', 'battleSheetOperator', 'audienceGroupId', 'redaction', 'results',
  'contacts', 'lockedDice', 'lapseResults',
]);

/**
 * Batch D risk review 3, F2: a reader's copy of a stored view with only the
 * top-level fields this build knows. A newer server may add a field before an
 * open tab reloads; the tab drops it rather than losing the whole attack. Every
 * known field, and everything nested in it, still goes through
 * `isWolfAttackMemberView`. Writers never use this: they keep the exact check.
 * Because an old tab drops what it does not know, a new field must never change
 * how an existing field reads (for example a flag saying the cards are partial).
 * Such a field must bump `schemaVersion` or change the existing field's shape, so
 * old tabs refuse the view (readers check `schemaVersion` exactly) instead of
 * showing it with the wrong meaning (batch D risk review 4, D4-5).
 */
export function knownWolfAttackMemberViewFields(value: unknown): unknown {
  if (!record(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => MEMBER_VIEW_FIELDS.has(key)));
}

/** Reject stored or callable views which smuggle private attack state. */
export function isWolfAttackMemberView(value: unknown): value is WolfAttackMemberView {
  if (!record(value)) return false;
  const allowed = MEMBER_VIEW_FIELDS;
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
    (!Object.hasOwn(value, 'contacts') ||
      (value.status === 'declared' && validContacts(value.contacts, value.currentStep as WolfAttackPublicStep))) &&
    (!Object.hasOwn(value, 'lockedDice') || (value.status === 'declared' && validLockedDice(value.lockedDice))) &&
    (!Object.hasOwn(value, 'battleSheetOperator') ||
      (value.status === 'declared' && battleSheetOperator(value.battleSheetOperator))) &&
    hasRemainingThreatCount === hasReturningThreatCount &&
    (!hasRemainingThreatCount || (value.status === 'resolved' &&
      Number.isSafeInteger(value.remainingThreatCount) && (value.remainingThreatCount as number) >= 0 &&
      Number.isSafeInteger(value.returningThreatCount) && (value.returningThreatCount as number) >= 0 &&
      (value.returningThreatCount as number) <= (value.remainingThreatCount as number))) &&
    Array.isArray(value.redaction) && JSON.stringify(value.redaction) === JSON.stringify(REDACTED_FIELDS) &&
    Array.isArray(value.results) && value.results.every(result => exactPublicResult(result) &&
      !targetlessLapseResult(result as Record<string, unknown>)) &&
    (!Object.hasOwn(value, 'lapseResults') || (Array.isArray(value.lapseResults) && value.lapseResults.length > 0 &&
      value.lapseResults.every(result => exactPublicResult(result) &&
        targetlessLapseResult(result as Record<string, unknown>)) && distinctLapseSources(value.lapseResults)));
}

/** #596 review M1: at most one lapse line per source, so the list stays within the rules' bound. */
function distinctLapseSources(lines: readonly unknown[]): boolean {
  return new Set(lines.map((line) => record(line) ? line.sourceId : undefined)).size === lines.length;
}

function exactPublicResult(result: unknown): boolean {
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
}
