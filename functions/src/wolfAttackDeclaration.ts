import type { WolfAttackParkingDecision } from './wolfAttackParking';
import type { PStationRepeatContext, WolfWingCarryoverReceipt } from './wolfAttackCarryover';
import {
  WOLF_ATTACK_TARGET_IDS,
  type WolfAttackCompositionKind,
  type WolfAttackPreparation,
} from './wolfAttackPreparation';
import { organiserSitesForChart, type ChartId } from './starChartLookup';
import { wolfShipForId, type WolfShipId } from './wolfShipCatalog';
import type { WolfAttackWindow } from './wolfAttackWindow';

/** The declaration boundary owns only the first printed attack step. */
export const WOLF_ATTACK_DECLARATION_STEP = 'targeting' as const;
export type WolfAttackDeclarationStep = typeof WOLF_ATTACK_DECLARATION_STEP;
export const WOLF_ATTACK_PARKING_RELEASE = 'normal-movement-reopened' as const;

export type WolfFighterLaunchChoiceSourceId =
  | 'fighter-wing-alpha'
  | 'fighter-wing-bravo'
  | 'pdf-escort-fighter-wing'
  | 'maliades';

export interface WolfFighterLaunchChoiceRecord {
  readonly sourceId: WolfFighterLaunchChoiceSourceId;
  readonly status: 'launched' | 'passed' | 'unavailable';
  readonly turn: number;
  readonly attackId: string;
  readonly revision: number;
  readonly actorUid: string;
  readonly actorRoleId: string;
  readonly requestId: string;
  readonly reason?: string;
}

/** Private, atomic once-per-cycle Commander dial identity carried to finalization. */
export interface WolfCommanderCycleAttackMarker {
  readonly type: 'wolf-commander-cycle-attack';
  readonly cycle: number;
  readonly ledgerId: string;
  readonly groupId: string;
  readonly targetGroupPursuit: number;
  readonly navigationRevision: number;
  readonly commanderUid: string;
  readonly attackNumber: number;
  readonly parentAttackId?: string;
  readonly parentAttackNumber?: number;
  readonly parentTurn?: number;
  readonly requestId: string;
}

/** Private server state created by the atomic declaration transaction. */
export interface WolfAttackStageState {
  readonly type: 'wolf-attack-state';
  readonly status: 'declared';
  /** Stable identity for this declared attack; range actions bind to it. */
  readonly attackId: string;
  readonly turn: number;
  /** One first attack plus at most two facilitator-selected repeat attacks. */
  readonly attackNumber?: number;
  /** Immutable chain link when this attack consumes a prior finalized attack. */
  readonly previousAttackId?: string;
  /** Returned surviving Wings mapped to the prepared, attack-scoped roster. */
  readonly carryover?: WolfWingCarryoverReceipt;
  /** The selected independent pursuit scope is private attack authority. */
  readonly targetGroupId?: string;
  readonly targetGroupVesselIds?: readonly string[];
  /** #648: on a split fleet, the attacked part, the only members who may read the attack view. */
  readonly audienceGroupId?: string;
  readonly threatSiteCode?: WolfAttackCompositionKind;
  readonly threatSourceId?: string;
  /** A P Station repeat's survivor damage from the attack it follows, by roster index. */
  readonly pStationCarriedDamage?: readonly number[];
  readonly pStationSequence?: Readonly<{
    type: 'p-station-sequence';
    sequenceId: string;
    groupId: string;
    chart: ChartId;
    coordinate: string;
    stationId: 'P';
    sourceTransitionId: string;
    sourceCycle: number;
    attackNumber: number;
  }>;
  readonly commanderCycleAttack?: WolfCommanderCycleAttackMarker;
  readonly revision: number;
  readonly preparationRevision: number;
  readonly currentStep: WolfAttackDeclarationStep;
  readonly deadlineAt: string;
  readonly airspaceLocked: true;
  readonly parkedCraftIds: readonly string[];
  /** Surviving craft keep these hosts until the ordinary movement authority reopens. */
  readonly parkingReleaseCondition: typeof WOLF_ATTACK_PARKING_RELEASE;
  /** Only these printed range-combat craft receive battle-table actions. */
  readonly battleTableCraftActions: readonly {
    readonly craftId: string;
    readonly kind: 'shuttle' | 'fighter-wing';
    readonly ownerRoleId: string;
  }[];
  /** Craft admitted to the battle table by their own authoritative launch action. */
  readonly launchedCraftIds: readonly string[];
  /** Durable per-source launch/pass/unavailable decisions made during targeting. */
  readonly fighterLaunchChoices: Readonly<Partial<Record<WolfFighterLaunchChoiceSourceId, WolfFighterLaunchChoiceRecord>>>;
  readonly parkedShuttleDockings: readonly {
    readonly shuttleId: string;
    readonly shipId: string;
    readonly dockedAt: string;
  }[];
  /** Server-recorded nearest-host choice for every represented shuttle. */
  readonly parkingDecisions: readonly WolfAttackParkingDecision[];
  /** Hidden GM state: targeting rolls remain outside member-readable events. */
  readonly calculationReceipt: unknown;
  /** Current Gorgoneion Captain's source-printed pre-target choice, if available. */
  readonly forceFieldChoice?: unknown;
  /** Hidden Maliades effects committed against this exact attack. */
  readonly maliadesRangeEffects: unknown;
  /** Server-owned consumed roster indexes; each may be used at most once. */
  readonly commanderRerollIndexes: readonly number[];
  readonly preparation: WolfAttackPreparation;
  readonly actorUid: string;
  readonly declaredAt: string;
  readonly announcementId: string;
}

/**
 * A missing attack permits the normal phase clock. Once attack state exists,
 * only an explicit facilitator-resolved state may release ordinary movement;
 * malformed or older unresolved documents remain locked.
 */
export function wolfAttackBlocksNormalMovement(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return true;
  const state = value as Record<string, unknown>;
  return state.status !== 'resolved' || state.airspaceLocked !== false ||
    state.parkingReleaseCondition !== WOLF_ATTACK_PARKING_RELEASE;
}

/**
 * Surviving Ancient Space Station Wolves attack again immediately, in the
 * arrival cycle. Between a finalized Station attack and its server-restaged
 * repeat the attack reads resolved, so cycle advancement asks this instead of
 * the movement hold. Malformed or absent state is not a pending repeat; the
 * declaration path still verifies the repeat itself.
 */
export function wolfPStationRepeatPending(value: unknown): boolean {
  if (!isRecord(value) || value.status !== 'resolved' || !isRecord(value.pStationRepeat)) return false;
  return value.pStationRepeat.status === 'repeat';
}

/**
 * The revision a new attack starts at. Combat choices bind only the cycle and
 * the attack revision, so an attack declared in the same cycle as the resolved
 * attack it follows (a Station repeat) continues that attack's revision. No
 * choice composed against the earlier attack can then match the new one.
 */
export function wolfAttackDeclarationRevision(previous: unknown, turn: number): number {
  if (!isRecord(previous) || previous.status !== 'resolved' || previous.turn !== turn ||
      !Number.isSafeInteger(previous.revision) || (previous.revision as number) < 1) return 1;
  return (previous.revision as number) + 1;
}

export interface WolfPStationRepeatPlanRevisions {
  readonly windowRevision: number;
  readonly preparationRevision: number;
}

export type WolfPStationRepeatFinalizationPlan = Readonly<{
  status: 'stopped';
  sequenceId: string;
  groupId: string;
  attackId: string;
  attackNumber: number;
  turn: number;
}> | Readonly<{
  status: 'repeat';
  sequenceId: string;
  context: PStationRepeatContext;
  targetGroupId: string;
  threatSourceId: string;
  turn: number;
  nextAttackNumber: number;
  sourceInstanceIds: readonly string[];
  survivors: readonly Readonly<{ instanceId: string; shipId: WolfShipId }>[];
  /** Damage each survivor carries into the repeat, in survivor order; absent when none is damaged. */
  carriedDamage?: readonly number[];
  window: Omit<WolfAttackWindow, 'revision'> & Readonly<{ revision: number }>;
  preparation: WolfAttackPreparation;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).sort().join(',') === [...keys].sort().join(',');
}

/**
 * Build the immutable next-window/restaging plan for a finalized P Station
 * attack. The finalizer may apply the returned window and preparation in the
 * same Firestore transaction that records the final receipt. Survivor order
 * comes only from that receipt; clients never supply or reconstruct the force.
 */
export function pStationRepeatPlanForFinalization(
  stateValue: unknown,
  receiptValue: unknown,
  revisions: WolfPStationRepeatPlanRevisions,
): WolfPStationRepeatFinalizationPlan | undefined {
  if (!isRecord(stateValue)) return undefined;
  const rawSequence = stateValue.pStationSequence;
  if (stateValue.threatSiteCode !== 'P' && rawSequence === undefined) return undefined;
  if (!isRecord(rawSequence) || !isRecord(receiptValue) ||
      !hasExactKeys(rawSequence, [
        'type', 'sequenceId', 'groupId', 'chart', 'coordinate', 'stationId', 'sourceTransitionId',
        'sourceCycle', 'attackNumber',
      ]) || rawSequence.type !== 'p-station-sequence' || rawSequence.stationId !== 'P' ||
      typeof rawSequence.sequenceId !== 'string' || typeof rawSequence.groupId !== 'string' ||
      !/^fleet-[1-9][0-9]*$/.test(rawSequence.groupId) ||
      (rawSequence.chart !== 'A' && rawSequence.chart !== 'B' && rawSequence.chart !== 'C') ||
      typeof rawSequence.coordinate !== 'string' || !/^\d{4}$/.test(rawSequence.coordinate) ||
      organiserSitesForChart(rawSequence.chart as ChartId)[rawSequence.coordinate]?.code !== 'P' ||
      typeof rawSequence.sourceTransitionId !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(rawSequence.sourceTransitionId) ||
      rawSequence.sequenceId !== `wolf-p-station-${rawSequence.sourceTransitionId}` ||
      !Number.isSafeInteger(rawSequence.sourceCycle) || (rawSequence.sourceCycle as number) < 1 ||
      stateValue.status !== 'resolved' || stateValue.currentStep !== 'resolved' ||
      typeof stateValue.attackId !== 'string' ||
      !/^wolf-attack-[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(stateValue.attackId) ||
      !Number.isSafeInteger(stateValue.turn) || stateValue.turn !== rawSequence.sourceCycle ||
      !Number.isSafeInteger(stateValue.attackNumber ?? 1) ||
      rawSequence.attackNumber !== (stateValue.attackNumber ?? 1) ||
      stateValue.targetGroupId !== rawSequence.groupId || stateValue.threatSiteCode !== 'P' ||
      stateValue.threatSourceId !== `arrival-${rawSequence.sourceTransitionId}` ||
      !Number.isSafeInteger(revisions.windowRevision) || revisions.windowRevision < 0 ||
      !Number.isSafeInteger(revisions.preparationRevision) || revisions.preparationRevision < 0 ||
      !Array.isArray(receiptValue.survivingWolfShips) || receiptValue.survivingWolfShips.length > 24) {
    throw new Error('The finalized P Station survivor record is not bound to its attack sequence.');
  }

  const survivors: Array<Readonly<{ instanceId: string; shipId: WolfShipId }>> = [];
  const seen = new Set<string>();
  for (const rawShip of receiptValue.survivingWolfShips) {
    if (!isRecord(rawShip) || !hasExactKeys(rawShip, ['instanceId', 'shipId', 'target']) ||
        typeof rawShip.shipId !== 'string' || typeof rawShip.instanceId !== 'string' ||
        typeof rawShip.target !== 'string' || !(WOLF_ATTACK_TARGET_IDS as readonly string[]).includes(rawShip.target)) {
      throw new Error('The finalized P Station survivor record is malformed.');
    }
    const ship = wolfShipForId(rawShip.shipId);
    if (!ship || !new RegExp(`^(0|[1-9]\\d*):${ship.id}$`).test(rawShip.instanceId) || seen.has(rawShip.instanceId)) {
      throw new Error('The finalized P Station survivor identities are malformed.');
    }
    seen.add(rawShip.instanceId);
    survivors.push({ instanceId: rawShip.instanceId, shipId: ship.id });
  }
  // Surviving Station Wolves attack again until destroyed, so each keeps the
  // damage it took. Read it from the finalized roster that produced the receipt
  // (an attack that never persisted a roster recorded no damage).
  const roster = Array.isArray(stateValue.combatRoster) ? stateValue.combatRoster : undefined;
  const carriedDamage = roster === undefined ? survivors.map(() => 0) : survivors.map(({ instanceId, shipId }) => {
    const entry = roster.find((candidate) => isRecord(candidate) && candidate.instanceId === instanceId);
    const capacity = wolfShipForId(shipId)?.damageCapacity ?? 0;
    if (!isRecord(entry) || entry.shipId !== shipId || entry.destroyed !== false ||
        !Number.isSafeInteger(entry.damageTaken) || (entry.damageTaken as number) < 0 ||
        (entry.damageTaken as number) >= capacity) {
      throw new Error('The finalized P Station survivor damage is malformed.');
    }
    return entry.damageTaken as number;
  });

  const sequenceId = rawSequence.sequenceId;
  const groupId = rawSequence.groupId;
  const attackId = stateValue.attackId;
  const attackNumber = (stateValue.attackNumber ?? 1) as number;
  const turn = stateValue.turn as number;
  if (survivors.length === 0) {
    return {
      status: 'stopped', sequenceId, groupId, attackId, attackNumber, turn,
    };
  }

  const threatSourceId = `arrival-${rawSequence.sourceTransitionId}`;
  const nextAttackNumber = attackNumber + 1;
  const context: PStationRepeatContext = {
    type: 'p-station-repeat',
    sequenceId,
    groupId,
    chart: rawSequence.chart as ChartId,
    coordinate: rawSequence.coordinate,
    stationId: 'P',
    sourceTransitionId: rawSequence.sourceTransitionId,
    sourceCycle: rawSequence.sourceCycle as number,
    parentAttackId: attackId,
    parentAttackNumber: attackNumber,
    parentTurn: turn,
    nextAttackNumber,
  };
  const preparation: WolfAttackPreparation = {
    turn,
    shipIds: survivors.map(({ shipId }) => shipId),
    targetMode: 'pre-rolled',
    targetAssignments: [],
    modifiers: [],
    notes: '',
    revision: revisions.preparationRevision + 1,
    compositionKind: 'p-station-repeat',
    targetGroupId: groupId,
  };
  const window: WolfAttackWindow = {
    status: 'due',
    turn,
    revision: revisions.windowRevision + 1,
    targetGroupId: groupId,
    threatSiteCode: 'P',
    threatSourceId,
  };
  return {
    status: 'repeat', sequenceId, context, targetGroupId: groupId, threatSourceId, turn,
    nextAttackNumber, sourceInstanceIds: survivors.map(({ instanceId }) => instanceId), survivors,
    ...(carriedDamage.some((damage) => damage > 0) ? { carriedDamage } : {}), window, preparation,
  };
}
