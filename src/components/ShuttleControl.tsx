import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { subscribeConnectedPlayers, subscribeSessionPlayers, subscribeShuttleDeparture } from '@/lib/firestore';
import { transferShuttleControlAction } from '@/lib/shuttleControlService';
import { useCommandClient } from '@/lib/commandClientContext';
import {
  beginShuttleTransitAction,
  completeShuttleArrivalAction,
  requestShuttleDepartureAction,
  retargetShuttleTransitAction,
} from '@/lib/shuttleDepartureService';
import { shuttleCargoTransferAction } from '@/lib/shuttleCargoService';
import type { ShuttleCargoTransferAuthorityBinding } from '@/lib/shuttleCargoService';
import {
  captureServiceShuttleRechargeAuthority,
  hasCurrentServiceShuttleRechargeReplayAuthority,
  serviceShuttleRechargeAction,
} from '@/lib/serviceShuttleRechargeService';
import type {
  ServiceShuttleRechargeAuthorityBinding,
  ServiceShuttleRechargeCommand,
  ServiceShuttleRechargeStaleResult,
} from '@/lib/serviceShuttleRechargeService';
import {
  evacuateShuttleSurvivorsAction,
  MAX_SHUTTLE_EVACUATION_PER_CYCLE,
  validShuttleEvacuationAmounts,
} from '@/lib/shuttleEvacuationService';
import { useSessionStore } from '@/store/useSessionStore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import type { GameSession, Player, ShuttleControlEntry, ShuttleMovementState } from '@/types/game';
import { findShip } from '@/data/ships';
import { shipSystemName, vesselName } from '@/lib/personName';
import { dockingForShuttle, SHUTTLECRAFT, shuttleDestinationIsAllowed } from '@/data/shuttles';
import { RESOURCE_DEFINITIONS, type ResourceId } from '@/data/resources';
import { SERVICE_SHUTTLE_IDS, serviceRechargeConsoleOptions } from '@/data/serviceShuttleRecharge';
import type { NormalizedCommandError } from '@/lib/commandErrors';
import {
  blacksmithRepairAction,
  captureBlacksmithRepairAuthority,
  hasCurrentBlacksmithRepairAuthority,
} from '@/lib/blacksmithRepairService';
import type {
  BlacksmithRepairAuthorityBinding,
  BlacksmithRepairStaleResult,
} from '@/lib/blacksmithRepairService';
import './ShuttleControl.css';
import AirspaceStatusView from './AirspaceStatusView';
import {
  captureSessionAuthority,
  isCurrentSessionAuthority,
  hasFreshSessionAuthority,
  type SessionAuthorityCheckpoint,
} from '@/lib/sessionMutationAuthority';
import { readSessionDraft, writeSessionDraft, type SessionDraftScope } from '@/lib/sessionDraftStorage';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import { useSessionServerClock } from '@/lib/useServerClock';
import { liftedCoordinationOpen, phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import { fleetPauseNotice } from '@/lib/fleetPause';

interface Props {
  readonly control: ShuttleControlEntry;
}

interface ArrivalAttempt {
  readonly key: string;
  readonly checkpoint: SessionAuthorityCheckpoint;
}

interface RetargetAttempt {
  readonly key: string;
  readonly checkpoint: SessionAuthorityCheckpoint;
}

type CargoAttemptAuthority = ShuttleCargoTransferAuthorityBinding;

interface CargoRetry {
  readonly authority: CargoAttemptAuthority;
  readonly resourceId: ResourceId;
  readonly direction: 'load' | 'unload';
  readonly amount: number;
  readonly currentControlRevision: number;
}

interface CargoDraft {
  readonly authorityKey: string | null;
  readonly resourceId: ResourceId | '';
  readonly amount: number;
}

/** Unsent cargo choice kept per tab so Back and a station reselect do not discard it. */
interface StoredCargoDraft {
  readonly hostShipId: string;
  readonly resourceId: ResourceId | '';
  readonly amount: number;
}

const MAX_STORED_CARGO_AMOUNT = 9999;

function cargoDraftScope(
  authority: Pick<CargoAttemptAuthority, 'sessionId' | 'uid' | 'shuttleId'>,
): SessionDraftScope {
  return {
    kind: 'shuttle-cargo-draft', sessionId: authority.sessionId, uid: authority.uid, scope: authority.shuttleId,
  };
}

function parseStoredCargoDraft(
  value: unknown,
  hostShipId: string,
  cargoTypes: readonly ResourceId[],
): StoredCargoDraft | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const draft = value as Record<string, unknown>;
  if (draft.hostShipId !== hostShipId) return null;
  const resourceId = draft.resourceId;
  if (resourceId !== '' && !cargoTypes.some((type) => type === resourceId)) return null;
  const amount = draft.amount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0 ||
      amount > MAX_STORED_CARGO_AMOUNT) return null;
  return { hostShipId, resourceId: resourceId as ResourceId | '', amount };
}

interface CargoStatus {
  readonly authorityKey: string;
  readonly message: string;
}

interface CargoTransferAttempt {
  readonly authority: CargoAttemptAuthority;
  readonly resourceId: ResourceId;
  readonly direction: 'load' | 'unload';
  readonly amount: number;
}

interface BlacksmithRepairRecovery {
  readonly stale: BlacksmithRepairStaleResult;
  readonly authority: BlacksmithRepairAuthorityBinding;
}

type ServiceShuttleRechargeRecovery =
  | {
      readonly kind: 'stale';
      readonly stale: ServiceShuttleRechargeStaleResult;
      readonly authority: ServiceShuttleRechargeAuthorityBinding;
      readonly command: ServiceShuttleRechargeCommand;
    }
  | {
      readonly kind: 'uncertain';
      readonly authority: ServiceShuttleRechargeAuthorityBinding;
      readonly command: ServiceShuttleRechargeCommand;
    };

const EMPTY_SYSTEM_IDS: readonly string[] = Object.freeze([]);
const EMPTY_CARGO_TYPES: readonly ResourceId[] = Object.freeze([]);

/** A lost movement race: the live shuttle location from the server replaces the player's choice. */
const MOVEMENT_CONFLICT_MESSAGE = 'Shuttle movement changed; the current server location is available.';

function movementErrorMessage(error: NormalizedCommandError): string {
  return error.kind === 'conflict' ? MOVEMENT_CONFLICT_MESSAGE : error.message;
}

function captureCargoAttemptAuthority(
  shuttleId: string,
  expectedControlRevision: number,
  requireFreshSnapshot = true,
): CargoAttemptAuthority | undefined {
  const current = useSessionStore.getState();
  const session = current.session;
  const me = current.me;
  const authority = session?.shuttleControl?.[shuttleId];
  const docking = session ? dockingForShuttle(session, shuttleId) : undefined;
  if ((requireFreshSnapshot && !hasFreshSessionAuthority()) || !session || !me || me.role !== 'player' ||
      me.sessionId !== session.id || !me.uid || me.replacementStatus != null ||
      typeof me.fleetGroupId !== 'string' ||
      !me.fleetGroupId.trim() || !authority || authority.shuttleId !== shuttleId ||
      authority.holderUid !== me.uid || authority.revision !== expectedControlRevision || !docking?.shipId) {
    return undefined;
  }
  return {
    sessionId: session.id,
    uid: me.uid,
    role: me.role,
    assignedRoleId: me.assignedRoleId,
    activeConsoleRoleId: me.activeConsoleRoleId,
    replacementRoleId: me.replacementRoleId,
    replacementStatus: me.replacementStatus,
    seatId: me.seatId,
    fleetGroupId: me.fleetGroupId,
    shuttleId,
    ownerRoleId: authority.ownerRoleId,
    ownerUid: authority.ownerUid,
    holderUid: authority.holderUid,
    hostShipId: docking.shipId,
    expectedControlRevision,
  };
}

function cargoAuthorityScopeKey(authority: CargoAttemptAuthority): string {
  return JSON.stringify({
    sessionId: authority.sessionId,
    uid: authority.uid,
    role: authority.role,
    assignedRoleId: authority.assignedRoleId,
    activeConsoleRoleId: authority.activeConsoleRoleId,
    replacementRoleId: authority.replacementRoleId,
    replacementStatus: authority.replacementStatus,
    seatId: authority.seatId,
    fleetGroupId: authority.fleetGroupId,
    shuttleId: authority.shuttleId,
    ownerRoleId: authority.ownerRoleId,
    ownerUid: authority.ownerUid,
    holderUid: authority.holderUid,
    hostShipId: authority.hostShipId,
  });
}

function cargoAttemptAuthorityIsCurrent(
  attempt: CargoAttemptAuthority,
  minimumControlRevision = attempt.expectedControlRevision,
): boolean {
  const current = useSessionStore.getState();
  const session = current.session;
  const me = current.me;
  const authority = session?.shuttleControl?.[attempt.shuttleId];
  const docking = session ? dockingForShuttle(session, attempt.shuttleId) : undefined;
  return hasFreshSessionAuthority() && session?.id === attempt.sessionId &&
    me?.sessionId === attempt.sessionId && me.uid === attempt.uid && me.role === attempt.role &&
    me.assignedRoleId === attempt.assignedRoleId && me.activeConsoleRoleId === attempt.activeConsoleRoleId &&
    me.replacementRoleId === attempt.replacementRoleId &&
    me.replacementStatus === attempt.replacementStatus && me.replacementStatus == null &&
    me.seatId === attempt.seatId &&
    me.fleetGroupId === attempt.fleetGroupId &&
    authority?.shuttleId === attempt.shuttleId && authority.ownerRoleId === attempt.ownerRoleId &&
    authority.ownerUid === attempt.ownerUid && authority.holderUid === attempt.holderUid &&
    attempt.holderUid === attempt.uid &&
    Number.isSafeInteger(authority.revision) && authority.revision >= minimumControlRevision &&
    docking?.shipId === attempt.hostShipId;
}

function arrivalContextKey(
  checkpoint: SessionAuthorityCheckpoint | undefined,
  shuttleId: string,
  transitRequestId: string | undefined,
  connection: string,
  snapshotFreshness: string,
): string {
  return JSON.stringify([
    checkpoint?.sessionId ?? null,
    checkpoint?.uid ?? null,
    checkpoint?.version ?? null,
    connection,
    snapshotFreshness,
    shuttleId,
    transitRequestId ?? null,
  ]);
}

export default function ShuttleControl({ control }: Props) {
  const session = useSessionStore((state) => state.session)!;
  const me = useSessionStore((state) => state.me)!;
  const connection = useSessionStore((state) => state.connection);
  const commands = useCommandClient();
  const snapshotFreshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const resumeGeneration = useResumeGeneration();
  // The same server-time floor as the attack deadline (617-A1); the server decides every movement.
  const serverNow = useSessionServerClock();
  const [deadlineClock, setDeadlineClock] = useState(serverNow);
  // #679 round 4: a new cargo transfer or service recharge closes with the Coordination deadline on
  // the server clock, though the airspace stays lifted until the cycle advances. The exact retry
  // of an uncertain request keeps its timing.
  const coordinationClosed = usePhaseWindowClosed(session.turnPhase, 'open',
    session.turnPhase?.airspace.state === 'lifted');
  const cargoClosedNoticeId = useId();
  const cargoPauseNoticeId = useId();
  const rechargeClosedNoticeId = useId();
  const rechargePauseNoticeId = useId();
  const [players, setPlayers] = useState<readonly Player[]>([]);
  // #624: the GM-only full roster, null until a server roster (which always
  // carries the facilitator's own record) has arrived.
  const [sessionRoster, setSessionRoster] = useState<readonly Player[] | null>(null);
  const [targetUid, setTargetUid] = useState('');
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState('');
  const [destinationShipId, setDestinationShipId] = useState('');
  const [departure, setDeparture] = useState<ShuttleMovementState | null>(null);
  const [departureReadRevision, setDepartureReadRevision] = useState(0);
  const [arrivalReadyKey, setArrivalReadyKey] = useState<string | null>(null);
  const [arrivalCompleteKey, setArrivalCompleteKey] = useState<string | null>(null);
  const [arrivalPendingKey, setArrivalPendingKey] = useState<string | null>(null);
  const [arrivalStatus, setArrivalStatus] = useState<{ key: string; message: string } | null>(null);
  const arrivalAttemptRef = useRef<ArrivalAttempt | null>(null);
  const arrivalPendingKeyRef = useRef<string | null>(null);
  const retargetAttemptRef = useRef<RetargetAttempt | null>(null);
  const retargetPendingRef = useRef<SessionAuthorityCheckpoint | null>(null);
  const [cargoDraft, setCargoDraft] = useState<CargoDraft>({
    authorityKey: null, resourceId: '', amount: 1,
  });
  const [cargoRetry, setCargoRetry] = useState<CargoRetry | null>(null);
  const [uncertainCargoAttempts, setUncertainCargoAttempts] = useState<
    ReadonlyMap<string, CargoTransferAttempt>
  >(() => new Map());
  const [cargoStatus, setCargoStatus] = useState<CargoStatus | null>(null);
  const [rechargeConsoleId, setRechargeConsoleId] = useState('');
  const [rechargeProductionScrap, setRechargeProductionScrap] = useState(false);
  const [rechargeProductionOreAmount, setRechargeProductionOreAmount] = useState(1);
  const [rechargeRecovery, setRechargeRecovery] = useState<ServiceShuttleRechargeRecovery | null>(null);
  const [evacuationDestinationShipId, setEvacuationDestinationShipId] = useState('');
  const [evacuationAmount, setEvacuationAmount] = useState(0);
  const [repairSystemIds, setRepairSystemIds] = useState<string[]>([]);
  const [repairRecovery, setRepairRecovery] = useState<BlacksmithRepairRecovery | null>(null);
  // R5-S1: the server authorizes a player's transfer by the printed role they
  // hold now, so a custody owner left stale by a role swap is not offered it and
  // the role's current holder is. That role is the assigned one, or an active
  // Press Officer console, as the server reads it (R5R-N2).
  const myRoleId = me.assignedRoleId || (me.activeConsoleRoleId === 'press-officer' ? 'press-officer' : null);
  const holdsPrintedRole = me.role === 'player' && myRoleId === control.ownerRoleId;
  const staleCustodyOwner = me.uid === control.ownerUid && myRoleId !== null && myRoleId !== control.ownerRoleId;
  const canTransfer = me.role === 'gm' || holdsPrintedRole || (me.uid === control.ownerUid && !staleCustodyOwner);
  const reclaimOwnerUid = holdsPrintedRole ? me.uid : control.ownerUid;
  const canRequestDeparture = me.role === 'player' && me.uid === control.holderUid;
  const transit = departure?.status === 'in-transit' ? departure : null;
  const renderAuthority = captureSessionAuthority(session.id, me.uid);
  const currentArrivalKey = arrivalContextKey(
    renderAuthority,
    control.shuttleId,
    transit?.transitRequestId,
    connection,
    snapshotFreshness,
  );
  const currentArrivalKeyRef = useRef(currentArrivalKey);
  currentArrivalKeyRef.current = currentArrivalKey;
  const retargetContextKey = JSON.stringify([
    renderAuthority?.sessionId ?? null,
    renderAuthority?.uid ?? null,
    renderAuthority?.version ?? null,
    connection,
    snapshotFreshness,
  ]);
  const retargetContextKeyRef = useRef(retargetContextKey);
  retargetContextKeyRef.current = retargetContextKey;
  const arrivalReady = arrivalReadyKey === currentArrivalKey;
  const arrivalComplete = arrivalCompleteKey === currentArrivalKey;
  const arrivalPending = arrivalPendingKey === currentArrivalKey;
  const arrivalAttempt = arrivalAttemptRef.current;
  const arrivalAttempted = arrivalAttempt?.key === currentArrivalKey &&
    isCurrentSessionAuthority(arrivalAttempt.checkpoint);
  const arrivalStatusMessage = arrivalStatus?.key === currentArrivalKey
    ? arrivalStatus.message : '';
  const busy = pending || arrivalPending;
  const docking = dockingForShuttle(session, control.shuttleId);
  const currentCargoAuthority = captureCargoAttemptAuthority(control.shuttleId, control.revision);
  const visibleCargoAuthority = captureCargoAttemptAuthority(control.shuttleId, control.revision, false);
  const visibleCargoAuthorityKey = visibleCargoAuthority
    ? cargoAuthorityScopeKey(visibleCargoAuthority) : null;
  const cargoDraftMatchesAuthority = visibleCargoAuthorityKey !== null &&
    cargoDraft.authorityKey === visibleCargoAuthorityKey;
  const cargoTypes = SHUTTLECRAFT.find((shuttle) => shuttle.id === control.shuttleId)
    ?.cargoTransferTypes ?? EMPTY_CARGO_TYPES;
  // Re-read only when the visible authority changes: a remount after Back or a
  // fresh station reselect refills the player's own unsent choice for this dock.
  const cargoDraftSessionId = visibleCargoAuthority?.sessionId;
  const cargoDraftUid = visibleCargoAuthority?.uid;
  const cargoDraftHostShipId = visibleCargoAuthority?.hostShipId;
  const storedCargoDraft = useMemo(() => visibleCargoAuthorityKey !== null &&
      cargoDraftSessionId && cargoDraftUid && cargoDraftHostShipId
    ? readSessionDraft(
        cargoDraftScope({ sessionId: cargoDraftSessionId, uid: cargoDraftUid, shuttleId: control.shuttleId }),
        (value) => parseStoredCargoDraft(value, cargoDraftHostShipId, cargoTypes),
      )
    : null, [visibleCargoAuthorityKey, cargoDraftSessionId, cargoDraftUid, cargoDraftHostShipId,
    control.shuttleId, cargoTypes]);
  const cargoResourceId = cargoDraftMatchesAuthority ? cargoDraft.resourceId : storedCargoDraft?.resourceId ?? '';
  const cargoAmount = cargoDraftMatchesAuthority ? cargoDraft.amount : storedCargoDraft?.amount ?? 1;
  const activeCargoRetry = cargoRetry && visibleCargoAuthorityKey !== null &&
    cargoAuthorityScopeKey(cargoRetry.authority) === visibleCargoAuthorityKey
    ? cargoRetry : null;
  const uncertainCargo = visibleCargoAuthorityKey === null
    ? null : uncertainCargoAttempts.get(visibleCargoAuthorityKey) ?? null;
  const cargoAmountIsValid = Number.isSafeInteger(cargoAmount) && cargoAmount >= 1;
  // The server accepts docked transfers only during the current Coordination
  // Phase; mirror that window so Load/Unload never look available early.
  const cargoPhaseOpen = session.phase === 'active' &&
    session.turnPhase?.turn === session.currentTurn &&
    session.turnPhase?.airspace.state === 'lifted';
  const cargoDeadlineClosed = cargoPhaseOpen && coordinationClosed;
  // #679 round 11: the server refuses a new cargo transfer while a pursuit emergency holds the fleet,
  // so it closes with the server's line beside it; the exact retry of an uncertain request stays open.
  const cargoPause = cargoPhaseOpen ? fleetPauseNotice(session) : undefined;
  const cargoWindowOpen = cargoPhaseOpen && !coordinationClosed && cargoPause === undefined;
  const cargoNoticeIds = [
    ...(cargoDeadlineClosed ? [cargoClosedNoticeId] : []),
    ...(cargoPause !== undefined ? [cargoPauseNoticeId] : []),
  ].join(' ') || undefined;
  const cargoWindowMessage = cargoPhaseOpen ? null
    : session.turnPhase?.airspace.state === 'restricted' && session.turnPhase.turn === session.currentTurn
      ? 'Cargo transfers are closed during Team Phase. They open when the Coordination Phase begins.'
      : 'Cargo transfers open during the Coordination Phase.';
  const cargoRetryMatchesDraft = Boolean(activeCargoRetry &&
    activeCargoRetry.resourceId === cargoResourceId && activeCargoRetry.amount === cargoAmount);
  const cargoRetryReady = Boolean(currentCargoAuthority && cargoRetryMatchesDraft && activeCargoRetry &&
    cargoAttemptAuthorityIsCurrent(activeCargoRetry.authority, activeCargoRetry.currentControlRevision));
  const cargoRetryWaiting = Boolean(cargoRetryMatchesDraft && activeCargoRetry &&
    cargoAttemptAuthorityIsCurrent(activeCargoRetry.authority) && !cargoRetryReady);
  const uncertainCargoReady = Boolean(uncertainCargo && currentCargoAuthority &&
    cargoAttemptAuthorityIsCurrent(uncertainCargo.authority));
  const uncertainCargoAuthorityWaiting = Boolean(uncertainCargo && !uncertainCargoReady);
  const visibleCargoStatus = visibleCargoAuthorityKey &&
    cargoStatus?.authorityKey === visibleCargoAuthorityKey
    ? cargoStatus.message
    : uncertainCargo ? 'The cargo transfer result is uncertain. Retry the exact request to check its server receipt.' : '';
  const serviceShuttle = SERVICE_SHUTTLE_IDS.includes(
    control.shuttleId as typeof SERVICE_SHUTTLE_IDS[number],
  );
  const hostCycle = docking ? session.maintenanceCycles?.[docking.shipId] : undefined;
  const hostDamage = docking ? session.shipDamage?.[docking.shipId] : undefined;
  const hostMaintenanceReady = Boolean(hostCycle && hostCycle.turn === session.currentTurn && hostCycle.completedAt);
  const hostRechargeEligible = hostMaintenanceReady && hostDamage?.destroyed !== true;
  const rechargeOptions = docking && hostRechargeEligible
    ? serviceRechargeConsoleOptions(docking.shipId).filter((option) =>
    !hostCycle?.charges.includes(option.id) &&
    (option.id === 'jump-drive' || !hostDamage?.damagedSystemIds.includes(option.id))) : [];
  const selectedRechargeOption = rechargeOptions.find((option) => option.id === rechargeConsoleId);
  const hostResources = docking ? session.shipResources?.[docking.shipId] : undefined;
  const refineryMax = docking && session.shipUpgrades?.[docking.shipId]?.includes(rechargeConsoleId) ? 15 : 10;
  const invalidRechargeOre = selectedRechargeOption?.fuelRefinery === true &&
    (!Number.isSafeInteger(rechargeProductionOreAmount) || rechargeProductionOreAmount < 1 ||
      rechargeProductionOreAmount > refineryMax || rechargeProductionOreAmount > (hostResources?.ore ?? 0));
  const rechargeEntry = session.serviceShuttleRecharges?.[control.shuttleId];
  const rechargedThisCycle = rechargeEntry?.cycle === session.currentTurn;
  const rechargePhaseOpen = session.phase === 'active' &&
    (session.currentTurn ?? 0) >= 1 && session.turnPhase?.turn === session.currentTurn &&
    session.turnPhase?.airspace.state === 'lifted';
  // #679 round 7: a hold with time left stays open; coordinationClosed decides the window, holds included.
  const rechargeDeadlineClosed = rechargePhaseOpen && coordinationClosed;
  // #679 round 10: a pursuit emergency pause closes the recharge and the Blacksmith repair too, as the
  // server refuses them then; the server's line is the reason beside them.
  const fleetPause = fleetPauseNotice(session);
  const rechargePaused = rechargePhaseOpen && fleetPause !== undefined;
  const rechargeWindowOpen = rechargePhaseOpen && !coordinationClosed && !rechargePaused;
  const rechargeNoticeIds = [
    ...(rechargeDeadlineClosed ? [rechargeClosedNoticeId] : []),
    ...(rechargePaused ? [rechargePauseNoticeId] : []),
  ].join(' ') || undefined;
  const rechargeRecoveryOption = rechargeRecovery
    ? serviceRechargeConsoleOptions(rechargeRecovery.command.expectedHostShipId)
      .find((option) => option.id === rechargeRecovery.command.consoleId)
    : undefined;
  const rechargeRecoveryMatchesDraft = Boolean(rechargeRecovery &&
    rechargeRecovery.command.consoleId === rechargeConsoleId &&
    rechargeRecovery.command.productionScrap ===
      (rechargeRecoveryOption?.capybaraScrapChoice ? rechargeProductionScrap : undefined) &&
    rechargeRecovery.command.productionOreAmount ===
      (rechargeRecoveryOption?.fuelRefinery ? rechargeProductionOreAmount : undefined));
  const rechargeRecoveryAuthorityCurrent = Boolean(rechargeRecovery &&
    hasCurrentServiceShuttleRechargeReplayAuthority(rechargeRecovery.authority));
  const staleRechargeRecovery = rechargeRecovery?.kind === 'stale' ? rechargeRecovery : null;
  const uncertainRechargeRecovery = rechargeRecovery?.kind === 'uncertain' ? rechargeRecovery : null;
  const rechargeRecoveryCycleChanged = Boolean(staleRechargeRecovery &&
    session.currentTurn !== staleRechargeRecovery.stale.currentCycle);
  const rechargeRecoveryProjectionCurrent = Boolean(staleRechargeRecovery && rechargeRecoveryAuthorityCurrent &&
    Number.isSafeInteger(control.revision) && control.revision >= staleRechargeRecovery.stale.currentControlRevision &&
    Number.isSafeInteger(hostCycle?.revision) &&
    (hostCycle?.revision ?? -1) >= staleRechargeRecovery.stale.currentMaintenanceRevision &&
    Number.isSafeInteger(session.currentTurn) &&
    session.currentTurn === staleRechargeRecovery.stale.currentCycle);
  const rechargeRetryEligible = Boolean(rechargeRecoveryMatchesDraft && selectedRechargeOption &&
    hostMaintenanceReady && rechargeWindowOpen && session.shuttleFuelled?.[control.shuttleId] === true &&
    hostRechargeEligible && !rechargedThisCycle && !invalidRechargeOre &&
    (!rechargeProductionScrap || (hostResources?.scrap ?? 0) >= 1));
  const rechargeRetryReady = Boolean(staleRechargeRecovery && rechargeRecoveryAuthorityCurrent &&
    rechargeRecoveryProjectionCurrent && rechargeRetryEligible);
  const rechargeRetryWaiting = Boolean(staleRechargeRecovery && rechargeRecoveryMatchesDraft &&
    rechargeRecoveryAuthorityCurrent && !rechargeRecoveryProjectionCurrent && !rechargeRecoveryCycleChanged);
  const rechargeExactReplayReady = Boolean(uncertainRechargeRecovery && rechargeRecoveryMatchesDraft &&
    rechargeRecoveryAuthorityCurrent);
  const destinations = (session.activeVesselIds ?? [])
    .filter((shipId) => shipId !== docking?.shipId && findShip(shipId) !== undefined &&
      shuttleDestinationIsAllowed(control.shuttleId, shipId));
  const retargetDestinations = transit
    ? destinations.filter((shipId) => shipId !== transit.destinationShipId)
    : [];
  const projectedFleetVesselIds = session.playerDiscovery &&
    session.playerDiscovery.groupId === me.fleetGroupId
    ? session.playerDiscovery.fleetGroupVesselIds ?? [] : [];
  const evacuationDestinations = projectedFleetVesselIds
    .filter((shipId) => shipId !== docking?.shipId && destinations.includes(shipId) &&
      !session.populationAlerts?.[shipId]);
  const pressMovementException = control.shuttleId === 'snn-press-shuttle' &&
    session.pressEnabled !== false &&
    session.turnPhase?.airspace.state === 'restricted' &&
    session.turnPhase.airspace.pressAccess;
  const airspaceDeadline = session.turnPhase?.openAirspaceEndsAt
    ? Date.parse(session.turnPhase.openAirspaceEndsAt) : Number.NaN;
  useEffect(() => {
    if (!Number.isFinite(airspaceDeadline)) return;
    let timer: number | undefined;
    const refreshAtDeadline = () => {
      const remaining = airspaceDeadline - serverNow();
      if (remaining <= 0) {
        setDeadlineClock(serverNow());
        return;
      }
      timer = window.setTimeout(refreshAtDeadline, Math.min(remaining, 2_147_000_000));
    };
    refreshAtDeadline();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [airspaceDeadline, serverNow]);
  const currentClockTime = Math.max(deadlineClock, serverNow());
  const movementAuthorityCurrent = connection === 'live' && snapshotFreshness === 'server' && hasFreshSessionAuthority();
  const missionCommitted = session.playerDiscovery?.missionCommittedCraftIds?.includes(control.shuttleId) === true;
  const departureWindowOpen = movementAuthorityCurrent && !missionCommitted && session.phase === 'active' &&
    session.turnPhase?.turn === session.currentTurn &&
    (session.turnPhase?.airspace.state === 'lifted' || pressMovementException) &&
    !session.turnPhase?.timerPause &&
    currentClockTime < airspaceDeadline;
  const evacuationLedger = session.shuttleEvacuations?.[control.shuttleId];
  const evacuatedThisCycle = evacuationLedger && evacuationLedger.cycle === session.currentTurn
    ? evacuationLedger.moved : 0;
  const evacuationRemaining = Math.max(0, MAX_SHUTTLE_EVACUATION_PER_CYCLE - evacuatedThisCycle);
  const evacuationWindowOpen = session.phase === 'active' &&
    session.turnPhase?.turn === session.currentTurn &&
    session.turnPhase?.airspace.state === 'lifted';
  const sourcePopulationAlertPending = Boolean(docking && session.populationAlerts?.[docking.shipId]);
  const evacuationAvailable = evacuationWindowOpen && !sourcePopulationAlertPending;
  const sourcePopulation = docking ? session.shipSurvivors?.[docking.shipId] : undefined;
  const destinationPopulation = evacuationDestinationShipId
    ? session.shipSurvivors?.[evacuationDestinationShipId] : undefined;
  const evacuationAmounts = docking && typeof sourcePopulation === 'number' &&
    typeof destinationPopulation === 'number'
    ? validShuttleEvacuationAmounts({
      sourceShipId: docking.shipId, destinationShipId: evacuationDestinationShipId,
      sourcePopulation, destinationPopulation, remaining: evacuationRemaining,
    }) : [];
  const blacksmithRepair = session.blacksmithRepairs;
  const blacksmithRepairRevision = blacksmithRepair?.revision ?? 0;
  const repairHostsThisCycle = blacksmithRepair && blacksmithRepair.cycle === session.currentTurn
    ? blacksmithRepair.hosts : [];
  const repairHostsUsedThisCycle = blacksmithRepair && blacksmithRepair.cycle === session.currentTurn
    ? blacksmithRepair.totalHostsUsed ?? repairHostsThisCycle.length : 0;
  const repairedOnHost = docking
    ? repairHostsThisCycle.find((host) => host.shipId === docking.shipId)?.systemIds ?? EMPTY_SYSTEM_IDS
    : EMPTY_SYSTEM_IDS;
  const repairHostAlreadyUsed = Boolean(docking &&
    repairHostsThisCycle.some((host) => host.shipId === docking.shipId));
  const repairShipAvailable = repairHostAlreadyUsed || repairHostsUsedThisCycle === 0 ||
    (repairHostsUsedThisCycle < 2 && session.shuttleFuelled?.blacksmith === true);
  const repairSlotsRemaining = Math.max(0, 2 - repairedOnHost.length);
  const repairOptions = useMemo(() => docking && control.shuttleId === 'blacksmith'
    ? (hostDamage?.damagedSystemIds ?? []).filter((id) => !repairedOnHost.includes(id)) : [],
  [control.shuttleId, docking, hostDamage?.damagedSystemIds, repairedOnHost]);
  const repairMaterials = docking ? session.shipResources?.[docking.shipId]?.materials ?? 0 : 0;
  const repairWindowOpen = session.phase === 'active' && fleetPause === undefined &&
    session.turnPhase?.turn === session.currentTurn &&
    liftedCoordinationOpen(session.turnPhase, currentClockTime);
  const repairResetKey = JSON.stringify([
    blacksmithRepairRevision, control.revision, control.shuttleId, docking?.shipId, session.currentTurn,
  ]);
  const repairResetKeyRef = useRef(repairResetKey);
  const repairRecoveryAuthorityCurrent = Boolean(repairRecovery &&
    hasCurrentBlacksmithRepairAuthority(repairRecovery.authority));
  const repairRecoveryProjectionCurrent = Boolean(repairRecoveryAuthorityCurrent && repairRecovery &&
    control.revision >= repairRecovery.stale.currentControlRevision &&
    blacksmithRepairRevision >= repairRecovery.stale.currentRepairRevision &&
    Number.isSafeInteger(session.currentTurn) &&
    (session.currentTurn as number) >= repairRecovery.stale.currentCycle);
  const repairSelectionEligible = repairSystemIds.length > 0 &&
    repairSystemIds.length <= repairSlotsRemaining &&
    repairSystemIds.every((systemId) => repairOptions.includes(systemId)) &&
    repairWindowOpen && repairShipAvailable && repairMaterials >= repairSystemIds.length * 4 &&
    hostDamage?.destroyed !== true;
  const repairRetryReady = Boolean(repairRecovery && repairRecoveryAuthorityCurrent &&
    repairRecoveryProjectionCurrent && repairSelectionEligible);
  const repairRetryWaiting = Boolean(repairRecovery && repairRecoveryAuthorityCurrent &&
    !repairRecoveryProjectionCurrent);

  useEffect(() => {
    const contextChanged = repairResetKeyRef.current !== repairResetKey;
    repairResetKeyRef.current = repairResetKey;
    if (repairRecovery) {
      if (!repairRecoveryAuthorityCurrent) {
        setRepairRecovery(null);
        setRepairSystemIds([]);
        setStatus('Blacksmith repair authority changed. Refresh the live console before retrying.');
        return;
      }
      setRepairSystemIds((current) => {
        const eligible = current.filter((systemId) => repairOptions.includes(systemId));
        return eligible.length === current.length ? current : eligible;
      });
    } else if (contextChanged) {
      setRepairSystemIds([]);
    }
  }, [repairOptions, repairRecovery, repairRecoveryAuthorityCurrent, repairResetKey]);

  // Reopen on each accepted resume: rules end these listeners while the member is expired.
  useEffect(() => subscribeConnectedPlayers(session.id, setPlayers), [
    me.fleetGroupId, me.role, me.sessionId, me.uid, resumeGeneration, session.id,
  ]);
  useEffect(() => {
    setSessionRoster(null);
    if (me.role !== 'gm') return undefined;
    return subscribeSessionPlayers(session.id, (roster) =>
      setSessionRoster(roster.some((player) => player.uid === me.uid) ? roster : null));
  }, [me.role, me.uid, resumeGeneration, session.id]);
  useEffect(() => subscribeShuttleDeparture(
    session.id,
    control.shuttleId,
    setDeparture,
  ), [control.shuttleId, departureReadRevision, me.fleetGroupId, resumeGeneration, session.id]);
  useEffect(() => {
    if (!retargetAttemptRef.current) return;
    retargetAttemptRef.current = null;
    retargetPendingRef.current = null;
    setPending(false);
  }, [retargetContextKey]);
  const isCurrentArrivalAttempt = useCallback((attempt: ArrivalAttempt): boolean => {
    return arrivalAttemptRef.current === attempt &&
      currentArrivalKeyRef.current === attempt.key &&
      isCurrentSessionAuthority(attempt.checkpoint);
  }, []);

  const isCurrentRetargetAttempt = useCallback((attempt: RetargetAttempt): boolean => {
    return retargetAttemptRef.current === attempt &&
      retargetContextKeyRef.current === attempt.key &&
      retargetPendingRef.current === attempt.checkpoint &&
      isCurrentSessionAuthority(attempt.checkpoint);
  }, []);

  const startArrivalAttempt = useCallback((
    checkpoint: SessionAuthorityCheckpoint,
    key: string,
    automatic: boolean,
  ): void => {
    if (key !== currentArrivalKeyRef.current || !isCurrentSessionAuthority(checkpoint) ||
        arrivalPendingKeyRef.current === key) return;
    const previousAttempt = arrivalAttemptRef.current;
    if (automatic && previousAttempt?.key === key &&
        isCurrentSessionAuthority(previousAttempt.checkpoint)) return;
    const attempt: ArrivalAttempt = { key, checkpoint };
    arrivalAttemptRef.current = attempt;
    arrivalPendingKeyRef.current = key;
    setArrivalPendingKey(key);
    setStatus('');
    setArrivalStatus(null);
    void commands.send(completeShuttleArrivalAction(
      control.shuttleId,
      transit?.transitRequestId ?? '',
      control.revision,
    )).then((outcome) => {
      if (!isCurrentArrivalAttempt(attempt) || outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setArrivalStatus({ key, message: movementErrorMessage(outcome.error) });
        return;
      }
      const result = outcome.reply;
      setArrivalCompleteKey(key);
      setArrivalStatus({
        key,
        message: `Shuttle arrived at ${findShip(result.hostShipId)?.name ?? result.hostShipId}.`,
      });
    }).finally(() => {
      if (!isCurrentArrivalAttempt(attempt)) return;
      if (arrivalPendingKeyRef.current === key) arrivalPendingKeyRef.current = null;
      setArrivalPendingKey((current) => current === key ? null : current);
    });
  }, [commands, control.revision, control.shuttleId, isCurrentArrivalAttempt, transit?.transitRequestId]);

  useEffect(() => {
    if (!transit || !canRequestDeparture || transit.holderUid !== me.uid) {
      return;
    }
    const checkpoint = captureSessionAuthority(session.id, me.uid);
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint) ||
        arrivalContextKey(checkpoint, control.shuttleId, transit.transitRequestId,
          connection, snapshotFreshness) !== currentArrivalKey) return;
    const arrivesAt = Date.parse(transit.arrivesAt);
    if (!Number.isFinite(arrivesAt)) return;
    let timer: number | undefined;
    const checkArrivalTime = () => {
      // The same server-time floor as the attack deadline (617-A1); the server decides the arrival.
      const remaining = arrivesAt - serverNow();
      if (remaining <= 0) {
        if (currentArrivalKeyRef.current === currentArrivalKey &&
            isCurrentSessionAuthority(checkpoint)) setArrivalReadyKey(currentArrivalKey);
        return;
      }
      timer = window.setTimeout(checkArrivalTime, Math.min(remaining, 2_147_000_000));
    };
    checkArrivalTime();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [canRequestDeparture, connection, control.shuttleId, currentArrivalKey,
    me.uid, serverNow, session.id, snapshotFreshness, transit]);
  useEffect(() => {
    if (!arrivalReady || !transit || !canRequestDeparture ||
        transit.holderUid !== me.uid || arrivalComplete || busy) return;
    const checkpoint = captureSessionAuthority(session.id, me.uid);
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint) ||
        arrivalContextKey(checkpoint, control.shuttleId, transit.transitRequestId,
          connection, snapshotFreshness) !== currentArrivalKey) return;
    startArrivalAttempt(checkpoint, currentArrivalKey, true);
  }, [arrivalComplete, arrivalReady, busy, canRequestDeparture, connection, control.revision,
    control.shuttleId, currentArrivalKey, me.uid, session.id, snapshotFreshness, startArrivalAttempt, transit]);
  const holder = players.find((player) => player.uid === control.holderUid);
  const targets = useMemo(() => players.filter((player) =>
    player.role === 'player' && player.uid !== control.holderUid), [control.holderUid, players]);
  // #624: with nobody seated in the printed owner's role, connected or not,
  // the facilitator's reclaim leaves the craft with no holder, as it starts.
  // Nothing is offered until the full roster has loaded; the server decides.
  const ownerRoleUnseated = me.role === 'gm' && sessionRoster !== null &&
    !sessionRoster.some((player) => player.role === 'player' &&
      (player.assignedRoleId || (player.activeConsoleRoleId === 'press-officer' ? 'press-officer' : null)) ===
        control.ownerRoleId);

  async function submit(action: 'handoff' | 'reclaim'): Promise<void> {
    if (busy) return;
    setPending(true);
    setStatus('');
    try {
      const outcome = await commands.send(transferShuttleControlAction(
        control.shuttleId,
        action,
        control.revision,
        action === 'handoff' ? targetUid : undefined,
      ));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setStatus(outcome.error.message);
        return;
      }
      setStatus(action === 'reclaim' ? 'Shuttle control reclaimed.' : 'Shuttle control handed off.');
      setTargetUid('');
    } finally {
      setPending(false);
    }
  }

  async function submitDeparture(): Promise<void> {
    if (busy || !destinationShipId || !session.turnPhase) return;
    setPending(true);
    setStatus('');
    try {
      const outcome = await commands.send(requestShuttleDepartureAction(
        control.shuttleId,
        destinationShipId,
        control.revision,
        session.turnPhase.turn,
      ));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setStatus(movementErrorMessage(outcome.error));
        return;
      }
      // Rules can deny the listener while this private route does not exist.
      // The committed request creates it; bind a fresh current-authority read.
      setDepartureReadRevision(revision => revision + 1);
      setStatus(`Departure requested to ${findShip(destinationShipId)?.name ?? destinationShipId}.`);
    } finally {
      setPending(false);
    }
  }

  async function submitTransit(): Promise<void> {
    if (busy || !departure || departure.status !== 'requested') return;
    setPending(true);
    setStatus('');
    try {
      const outcome = await commands.send(beginShuttleTransitAction(
        control.shuttleId,
        departure.requestId,
        control.revision,
        departure.cycle,
      ));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setStatus(movementErrorMessage(outcome.error));
        return;
      }
      setStatus(`Transit begun to ${findShip(departure.destinationShipId)?.name ?? departure.destinationShipId}.`);
    } finally {
      setPending(false);
    }
  }

  async function submitRetarget(): Promise<void> {
    if (busy || !transit || !destinationShipId || !departureWindowOpen) return;
    const current = useSessionStore.getState();
    const checkpoint = captureSessionAuthority(current.session?.id ?? '', current.me?.uid);
    const key = retargetContextKeyRef.current;
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint) ||
        current.session?.id !== session.id || current.me?.uid !== me.uid) return;
    const destination = destinationShipId;
    const attempt: RetargetAttempt = { key, checkpoint };
    retargetAttemptRef.current = attempt;
    retargetPendingRef.current = checkpoint;
    setPending(true);
    setStatus('');
    void commands.send(retargetShuttleTransitAction(
      control.shuttleId,
      transit.transitRequestId,
      destination,
      control.revision,
      transit.cycle,
      transit.revision,
    )).then((outcome) => {
      if (!isCurrentRetargetAttempt(attempt) || outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setStatus(movementErrorMessage(outcome.error));
        return;
      }
      setStatus(`Course changed to ${findShip(destination)?.name ?? destination}.`);
      setDestinationShipId('');
    }).finally(() => {
      if (!isCurrentRetargetAttempt(attempt)) return;
      retargetPendingRef.current = null;
      retargetAttemptRef.current = null;
      setPending(false);
    });
  }

  function submitArrival(): void {
    if (busy || !transit || !arrivalReady || arrivalComplete) return;
    const current = useSessionStore.getState();
    const checkpoint = captureSessionAuthority(current.session?.id ?? '', current.me?.uid);
    const key = currentArrivalKeyRef.current;
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint) ||
        current.session?.id !== session.id || current.me?.uid !== me.uid ||
        transit.holderUid !== current.me.uid ||
        arrivalContextKey(checkpoint, control.shuttleId, transit.transitRequestId,
          current.connection, current.sessionSnapshotFreshness) !== key) return;
    startArrivalAttempt(checkpoint, key, false);
  }

  function setCargoStatusForAuthority(authority: CargoAttemptAuthority, message: string): void {
    setCargoStatus({ authorityKey: cargoAuthorityScopeKey(authority), message });
  }

  function clearCargoRetryForAuthority(authority: CargoAttemptAuthority): void {
    const authorityKey = cargoAuthorityScopeKey(authority);
    setCargoRetry((current) => current &&
      cargoAuthorityScopeKey(current.authority) === authorityKey ? null : current);
  }

  function rememberUncertainCargoAttempt(attempt: CargoTransferAttempt): void {
    const authorityKey = cargoAuthorityScopeKey(attempt.authority);
    setUncertainCargoAttempts((current) => new Map(current).set(authorityKey, attempt));
  }

  function clearUncertainCargoAttempt(attempt: CargoTransferAttempt): void {
    const authorityKey = cargoAuthorityScopeKey(attempt.authority);
    setUncertainCargoAttempts((current) => {
      if (current.get(authorityKey) !== attempt) return current;
      const next = new Map(current);
      next.delete(authorityKey);
      return next;
    });
  }

  function updateCargoDraft(patch: Partial<Pick<CargoDraft, 'resourceId' | 'amount'>>): void {
    if (visibleCargoAuthorityKey === null || !visibleCargoAuthority) return;
    const next: CargoDraft = {
      authorityKey: visibleCargoAuthorityKey, resourceId: cargoResourceId, amount: cargoAmount, ...patch,
    };
    setCargoDraft(next);
    const stored: StoredCargoDraft = {
      hostShipId: visibleCargoAuthority.hostShipId, resourceId: next.resourceId, amount: next.amount,
    };
    if (parseStoredCargoDraft(stored, stored.hostShipId, cargoTypes)) {
      writeSessionDraft(cargoDraftScope(visibleCargoAuthority), stored);
    }
  }

  async function performCargoTransfer(
    attempt: CargoTransferAttempt,
    exactAttempt?: CargoTransferAttempt,
  ): Promise<void> {
    setPending(true);
    setCargoStatusForAuthority(attempt.authority, exactAttempt
      ? 'Checking the exact cargo request with the server…'
      : `Transferring ${attempt.amount} ${RESOURCE_DEFINITIONS.find((resource) => resource.id === attempt.resourceId)?.label ?? attempt.resourceId}…`);
    try {
      // An exact retry rebuilds the same choice under the same authority, so the
      // command module resends its original request id.
      const outcome = await commands.send(shuttleCargoTransferAction(
        attempt.authority, attempt.resourceId, attempt.direction, attempt.amount,
      ));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        if (commandOutcomeUnknown(outcome.error)) {
          rememberUncertainCargoAttempt(attempt);
          setCargoStatusForAuthority(attempt.authority, exactAttempt
            ? 'The exact cargo request is retained because its server outcome remains unconfirmed. Restore the same live holder authority before retrying.'
            : 'The cargo transfer result is uncertain. Retry the exact request to check its server receipt.');
        } else {
          if (exactAttempt) clearUncertainCargoAttempt(exactAttempt);
          clearCargoRetryForAuthority(attempt.authority);
          setCargoStatusForAuthority(attempt.authority, outcome.error.message);
        }
        return;
      }
      const result = outcome.reply;
      if (result.status === 'stale') {
        if (result.hostShipId !== attempt.authority.hostShipId ||
            !Number.isSafeInteger(result.currentControlRevision) ||
            result.currentControlRevision <= attempt.authority.expectedControlRevision) {
          if (exactAttempt) rememberUncertainCargoAttempt(exactAttempt);
          setCargoStatusForAuthority(attempt.authority,
            'Shuttle cargo state could not be confirmed. Refresh the live session before retrying.');
          return;
        }
        if (!cargoAttemptAuthorityIsCurrent(attempt.authority)) {
          if (exactAttempt) clearUncertainCargoAttempt(exactAttempt);
          clearCargoRetryForAuthority(attempt.authority);
          setCargoStatusForAuthority(attempt.authority,
            'The server confirmed this cargo request was stale. Refresh the current holder and dock state before starting another transfer.');
          return;
        }
        if (exactAttempt) clearUncertainCargoAttempt(exactAttempt);
        clearCargoRetryForAuthority(attempt.authority);
        setCargoStatus(null);
        setCargoRetry({ ...attempt, currentControlRevision: result.currentControlRevision });
        return;
      }
      if (exactAttempt) clearUncertainCargoAttempt(exactAttempt);
      clearCargoRetryForAuthority(attempt.authority);
      setCargoStatusForAuthority(attempt.authority,
        `${attempt.direction === 'load' ? 'Loaded' : 'Unloaded'} ${attempt.amount} ${RESOURCE_DEFINITIONS.find((resource) => resource.id === attempt.resourceId)?.label ?? attempt.resourceId}.`);
    } finally {
      setPending(false);
    }
  }

  async function submitCargo(direction: 'load' | 'unload'): Promise<void> {
    if (busy || !cargoWindowOpen || activeCargoRetry || uncertainCargo || !currentCargoAuthority || !docking || !cargoResourceId ||
        !Number.isSafeInteger(cargoAmount) || cargoAmount < 1) return;
    const authority = currentCargoAuthority;
    await performCargoTransfer({
      authority, resourceId: cargoResourceId, direction, amount: cargoAmount,
    });
  }

  async function retryExactCargoTransfer(): Promise<void> {
    if (busy || !uncertainCargo || !uncertainCargoReady) return;
    await performCargoTransfer(uncertainCargo, uncertainCargo);
  }

  async function retryCargoTransfer(): Promise<void> {
    if (busy || !cargoWindowOpen || !activeCargoRetry || !cargoRetryReady ||
        !cargoAttemptAuthorityIsCurrent(activeCargoRetry.authority, activeCargoRetry.currentControlRevision)) return;
    const currentSession = useSessionStore.getState().session;
    const currentRevision = currentSession?.shuttleControl?.[activeCargoRetry.authority.shuttleId]?.revision;
    if (!Number.isSafeInteger(currentRevision) ||
        (currentRevision as number) < activeCargoRetry.currentControlRevision) return;
    const authority = captureCargoAttemptAuthority(activeCargoRetry.authority.shuttleId, currentRevision as number);
    if (!authority || authority.sessionId !== activeCargoRetry.authority.sessionId ||
        authority.uid !== activeCargoRetry.authority.uid || authority.ownerRoleId !== activeCargoRetry.authority.ownerRoleId ||
        authority.ownerUid !== activeCargoRetry.authority.ownerUid || authority.fleetGroupId !== activeCargoRetry.authority.fleetGroupId ||
        authority.hostShipId !== activeCargoRetry.authority.hostShipId) return;
    const attempt: CargoTransferAttempt = {
      authority,
      resourceId: activeCargoRetry.resourceId,
      direction: activeCargoRetry.direction,
      amount: activeCargoRetry.amount,
    };
    setCargoRetry(null);
    await performCargoTransfer(attempt);
  }

  async function submitEvacuation(): Promise<void> {
    if (busy || !evacuationAvailable ||
        !evacuationDestinations.includes(evacuationDestinationShipId) ||
        !evacuationAmounts.includes(evacuationAmount)) return;
    const cycle = session.currentTurn;
    if (!Number.isSafeInteger(cycle) || (cycle as number) < 1) {
      setStatus('Reconnect during an active cycle before evacuating survivors.');
      return;
    }
    setPending(true);
    setStatus('');
    try {
      const outcome = await commands.send(evacuateShuttleSurvivorsAction(
        control.shuttleId, evacuationDestinationShipId, evacuationAmount, control.revision,
        cycle as number, evacuationLedger?.revision ?? 0,
      ));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setStatus(outcome.error.message);
        return;
      }
      setStatus(`Moved ${evacuationAmount.toLocaleString()} survivors to ${findShip(evacuationDestinationShipId)?.name ?? evacuationDestinationShipId}.`);
      setEvacuationAmount(0);
    } finally {
      setPending(false);
    }
  }

  async function submitRecharge(mode: 'fresh' | 'stale-retry' | 'exact-replay' = 'fresh'): Promise<void> {
    if (busy || (mode === 'fresh' && (!rechargeConsoleId || !selectedRechargeOption ||
        rechargeRecoveryMatchesDraft)) ||
        (mode === 'stale-retry' && (!rechargeRetryReady || !staleRechargeRecovery)) ||
        (mode === 'exact-replay' && (!rechargeExactReplayReady || !uncertainRechargeRecovery))) return;
    const current = useSessionStore.getState();
    const liveSession = current.session;
    const liveMe = current.me;
    if (!liveSession || !liveMe) return;
    let command: ServiceShuttleRechargeCommand;
    let authority: ServiceShuttleRechargeAuthorityBinding;
    if (mode === 'exact-replay' && uncertainRechargeRecovery) {
      command = uncertainRechargeRecovery.command;
      authority = uncertainRechargeRecovery.authority;
      if (!hasCurrentServiceShuttleRechargeReplayAuthority(authority)) return;
    } else {
      const liveDocking = dockingForShuttle(liveSession, control.shuttleId);
      const liveControl = liveSession.shuttleControl?.[control.shuttleId];
      const liveCycle = liveSession.currentTurn;
      const liveHostCycle = liveDocking
        ? liveSession.maintenanceCycles?.[liveDocking.shipId] : undefined;
      if (!liveDocking || !liveControl || !Number.isSafeInteger(liveCycle) || !liveHostCycle) return;
      if (mode === 'stale-retry' && staleRechargeRecovery &&
          (liveDocking.shipId !== staleRechargeRecovery.stale.hostShipId ||
           !Number.isSafeInteger(liveControl.revision) ||
           liveControl.revision < staleRechargeRecovery.stale.currentControlRevision ||
           !Number.isSafeInteger(liveHostCycle.revision) ||
           liveHostCycle.revision < staleRechargeRecovery.stale.currentMaintenanceRevision ||
           liveCycle !== staleRechargeRecovery.stale.currentCycle)) return;
      command = mode === 'stale-retry' && staleRechargeRecovery
        ? {
            ...staleRechargeRecovery.command,
            expectedControlRevision: liveControl.revision,
            expectedMaintenanceRevision: liveHostCycle.revision,
            expectedCycle: liveCycle as number,
            expectedHostShipId: liveDocking.shipId,
          }
        : {
            shuttleId: control.shuttleId,
            consoleId: rechargeConsoleId,
            expectedControlRevision: liveControl.revision,
            expectedMaintenanceRevision: liveHostCycle.revision,
            expectedCycle: liveCycle as number,
            expectedHostShipId: liveDocking.shipId,
            ...(selectedRechargeOption?.capybaraScrapChoice ? { productionScrap: rechargeProductionScrap } : {}),
            ...(selectedRechargeOption?.fuelRefinery ? { productionOreAmount: rechargeProductionOreAmount } : {}),
          };
      try {
        authority = captureServiceShuttleRechargeAuthority(liveSession, liveMe, command);
      } catch (cause) {
        setStatus(caughtErrorMessage(cause, 'Refresh the live service-shuttle authority before recharging.'));
        return;
      }
    }
    setPending(true);
    setStatus('');
    try {
      // An exact replay resends the stored command, so the command module reuses its request id.
      const outcome = await commands.send(serviceShuttleRechargeAction(command, authority));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        if (!commandOutcomeUnknown(outcome.error)) {
          setRechargeRecovery(null);
          setStatus(outcome.error.kind === 'stale-revision'
            ? 'The Coordination cycle changed before this request could be accepted. The old recharge request cannot carry into this cycle; change the selection before starting a new request.'
            : outcome.error.message);
        } else if (hasCurrentServiceShuttleRechargeReplayAuthority(authority)) {
          setRechargeRecovery({ kind: 'uncertain', authority, command });
          setStatus('The service-shuttle recharge result could not be confirmed. Retry the exact request to check its server receipt.');
        } else {
          setRechargeRecovery(null);
        }
        return;
      }
      const result = outcome.reply;
      if (result.status === 'stale') {
        setRechargeRecovery({ kind: 'stale', stale: result, authority, command });
        return;
      }
      setRechargeRecovery(null);
      setStatus(result.message);
      setRechargeConsoleId('');
      setRechargeProductionScrap(false);
      setRechargeProductionOreAmount(1);
    } finally {
      setPending(false);
    }
  }

  async function submitBlacksmithRepair(retry = false): Promise<void> {
    if (busy || !docking || control.shuttleId !== 'blacksmith' ||
        !Number.isSafeInteger(session.currentTurn) || !repairSelectionEligible ||
        (retry ? !repairRetryReady : repairRecovery !== null)) return;
    const command = {
      systemIds: [...repairSystemIds],
      expectedControlRevision: control.revision,
      expectedRepairRevision: blacksmithRepairRevision,
      expectedCycle: session.currentTurn as number,
      expectedHostShipId: docking.shipId,
    };
    let action: ReturnType<typeof blacksmithRepairAction>;
    let authority: BlacksmithRepairAuthorityBinding;
    try {
      // The builder refuses a selection or holder that cannot repair now, before anything is sent.
      action = blacksmithRepairAction(command);
      authority = captureBlacksmithRepairAuthority(session as GameSession, me as Player, command);
    } catch (cause) {
      setStatus(caughtErrorMessage(cause, 'Refresh the live Blacksmith authority before repairing.'));
      return;
    }
    if (retry) setRepairRecovery(null);
    setPending(true);
    setStatus('');
    try {
      const outcome = await commands.send(action);
      if (outcome.kind === 'dropped') return;
      if (!hasCurrentBlacksmithRepairAuthority(authority)) {
        setRepairRecovery(null);
        setStatus('Blacksmith repair authority changed. Refresh the live console before retrying.');
        return;
      }
      if (outcome.kind === 'error') {
        setStatus(outcome.error.message);
        return;
      }
      const result = outcome.reply;
      if (result.status === 'stale') {
        setRepairRecovery({ stale: result, authority });
        setRepairSystemIds([...command.systemIds]);
        setStatus('');
      } else {
        setRepairRecovery(null);
        setStatus(`Repaired ${result.systemIds.length} console${result.systemIds.length === 1 ? '' : 's'} // ${result.materialsRemaining} materials remain.`);
        setRepairSystemIds([]);
      }
    } finally {
      setPending(false);
    }
  }

  return <section className="console-workspace__section shuttle-control" aria-label="Shuttle control">
    <p className="console-workspace__eyebrow">Custody // server authorised</p>
    <h3>Shuttle control</h3>
    <p>Current holder // {holder?.displayName ?? (control.holderUid === me.uid ? me.displayName : 'Connected player')}</p>
    {canTransfer && <>
      <label htmlFor={`shuttle-recipient-${control.shuttleId}`}>Hand off to</label>
      <select className="shuttle-control__touch-target" id={`shuttle-recipient-${control.shuttleId}`} value={targetUid}
        disabled={busy} onChange={(event) => setTargetUid(event.target.value)}>
        <option value="">Choose player</option>
        {targets.map((player) => <option value={player.uid} key={player.uid}>{player.displayName}</option>)}
      </select>
      <div className="console-workspace__actions">
        <button className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy || !targetUid}
          onClick={() => void submit('handoff')}>Hand off control</button>
        {(control.holderUid !== reclaimOwnerUid || ownerRoleUnseated) &&<button className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy}
          onClick={() => void submit('reclaim')}>Reclaim control</button>}
      </div>
    </>}
    {canRequestDeparture && <section aria-label="Shuttle departure">
      <p className="console-workspace__eyebrow">Flight plan // server authorised</p>
      <h4>Request departure</h4>
      <AirspaceStatusView phase={session.turnPhase} current={movementAuthorityCurrent}
        {...(missionCommitted ? {restriction:'craft committed to an away mission.'} : {})} />
      {transit ? <>
        <p>
          In transit to {findShip(transit.destinationShipId)?.name ?? transit.destinationShipId}.
          {' '}Arrival will be completed when the shuttle reaches the ship.
        </p>
        <label htmlFor={`shuttle-retarget-destination-${control.shuttleId}`}>New destination ship</label>
        <select className="shuttle-control__touch-target" id={`shuttle-retarget-destination-${control.shuttleId}`} value={destinationShipId}
          disabled={busy || !departureWindowOpen}
          onChange={(event) => setDestinationShipId(event.target.value)}>
          <option value="">Keep current course</option>
          {retargetDestinations.map((shipId) => <option value={shipId} key={shipId}>
            {findShip(shipId)?.name ?? shipId}
          </option>)}
        </select>
        <div className="console-workspace__actions">
          <button className="cic-action-button shuttle-control__touch-target" type="button"
            disabled={busy || !departureWindowOpen || !destinationShipId}
            onClick={() => void submitRetarget()}>Retarget shuttle</button>
        </div>
        {!departureWindowOpen && <p>{control.shuttleId === 'snn-press-shuttle'
          ? 'Course changes open when airspace is open or AEGIS grants Press access.'
          : 'Course changes open when airspace is open.'}</p>}
        {arrivalReady && !arrivalComplete && <div className="console-workspace__actions">
          <button className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy}
            onClick={() => void submitArrival()}>
            {arrivalAttempted ? 'Retry arrival' : 'Complete arrival'}
          </button>
        </div>}
      </> : departure ? <>
        <p>
          Departure requested to {findShip(departure.destinationShipId)?.name ?? departure.destinationShipId};
          ready to begin transit.
        </p>
        <div className="console-workspace__actions">
          <button className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy || !departureWindowOpen}
            onClick={() => void submitTransit()}>Begin transit</button>
        </div>
        {!departureWindowOpen && <p>{control.shuttleId === 'snn-press-shuttle'
          ? 'Transit may begin when airspace is open or AEGIS grants Press access.'
          : 'Transit may begin when airspace is open.'}</p>}
      </> : <>
        <label htmlFor={`shuttle-destination-${control.shuttleId}`}>Destination ship</label>
        <select className="shuttle-control__touch-target" id={`shuttle-destination-${control.shuttleId}`} value={destinationShipId}
          disabled={busy || !departureWindowOpen}
          onChange={(event) => setDestinationShipId(event.target.value)}>
          <option value="">Choose ship</option>
          {destinations.map((shipId) => <option value={shipId} key={shipId}>
            {findShip(shipId)?.name ?? shipId}
          </option>)}
        </select>
        <div className="console-workspace__actions">
          <button className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy || !departureWindowOpen || !destinationShipId}
            onClick={() => void submitDeparture()}>Request departure</button>
        </div>
        {!departureWindowOpen && <p>{control.shuttleId === 'snn-press-shuttle'
          ? 'Departure requests open when airspace is open or AEGIS grants Press access.'
          : 'Departure requests open when airspace is open.'}</p>}
      </>}
    </section>}
    {canRequestDeparture && docking && cargoTypes.length > 0 && <section aria-label="Shuttle cargo transfer">
      <p className="console-workspace__eyebrow">Cargo // docked transfer</p>
      <h4>Transfer cargo</h4>
      <p>Docked at {findShip(docking.shipId)?.name ?? docking.shipId}.</p>
      <label htmlFor={`shuttle-cargo-resource-${control.shuttleId}`}>Resource</label>
      <select className="shuttle-control__touch-target" id={`shuttle-cargo-resource-${control.shuttleId}`} value={cargoResourceId}
        disabled={busy || uncertainCargo !== null || !currentCargoAuthority} onChange={(event) => {
          updateCargoDraft({ resourceId: event.target.value as ResourceId | '' });
          setCargoRetry(null);
          setCargoStatus(null);
          setStatus('');
        }}>
        <option value="">Choose cargo</option>
        {cargoTypes.map((resourceId) => <option value={resourceId} key={resourceId}>
          {RESOURCE_DEFINITIONS.find((resource) => resource.id === resourceId)?.label ?? resourceId}
        </option>)}
      </select>
      <label htmlFor={`shuttle-cargo-amount-${control.shuttleId}`}>Amount</label>
      <input className="shuttle-control__touch-target" id={`shuttle-cargo-amount-${control.shuttleId}`} type="number" min="1" step="1"
        value={cargoAmount} disabled={busy || uncertainCargo !== null || !currentCargoAuthority}
        onChange={(event) => {
          updateCargoDraft({ amount: Number(event.target.value) });
          setCargoRetry(null);
          setCargoStatus(null);
          setStatus('');
        }} />
      {cargoResourceId && <p>
        Host // {session.shipResources?.[docking.shipId]?.[cargoResourceId] ?? 0}
        {' // '}Shuttle // {session.shuttleCargo?.[control.shuttleId]?.[cargoResourceId] ?? 0}
      </p>}
      <div className="console-workspace__actions">
        <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy || !cargoWindowOpen || cargoRetryMatchesDraft || uncertainCargo !== null || !currentCargoAuthority || !cargoResourceId || !cargoAmountIsValid}
          aria-describedby={cargoNoticeIds}
          onClick={() => void submitCargo('load')}>Load shuttle</button>
        <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy || !cargoWindowOpen || cargoRetryMatchesDraft || uncertainCargo !== null || !currentCargoAuthority || !cargoResourceId || !cargoAmountIsValid}
          aria-describedby={cargoNoticeIds}
          onClick={() => void submitCargo('unload')}>Unload shuttle</button>
        {cargoRetryMatchesDraft && cargoRetryReady && <button
          className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy || !cargoWindowOpen}
          aria-describedby={cargoNoticeIds}
          onClick={() => void retryCargoTransfer()}>Retry cargo transfer with current revision</button>}
        {uncertainCargo && uncertainCargoReady && <button
          className="cic-action-button shuttle-control__touch-target" type="button" disabled={busy}
          onClick={() => void retryExactCargoTransfer()}>Retry exact cargo request</button>}
      </div>
      {cargoWindowMessage && <p>{cargoWindowMessage}</p>}
      {cargoDeadlineClosed && <p id={cargoClosedNoticeId} role="note">
        {phaseWindowClosedNotice('open', 'Cargo transfers are')}
      </p>}
      {cargoPause !== undefined && <p id={cargoPauseNoticeId} role="note">{cargoPause}</p>}
      {!currentCargoAuthority && <p role="status">
        Cargo transfers unlock when a fresh live server snapshot confirms the current shuttle holder and inventory.
      </p>}
      {visibleCargoStatus && <p role="status">{visibleCargoStatus}</p>}
      {uncertainCargo && uncertainCargoReady && <p>
        This transfer may already have committed. Retry the exact request to retrieve its receipt before starting another transfer.
      </p>}
      {uncertainCargo && uncertainCargoAuthorityWaiting && <p role="status">
        The exact cargo request is retained. Retry becomes available when the same live session, holder, role, place in the fleet, and dock are current.
      </p>}
      {cargoRetryMatchesDraft && cargoRetryWaiting && <p role="status">
        Shuttle control changed. Waiting for the live shuttle control revision before retrying.
      </p>}
      {cargoRetryMatchesDraft && cargoRetryReady && <p role="status">
        Cargo state changed. Review the selected transfer, then explicitly retry with a fresh request ID.
      </p>}
    </section>}
    {canRequestDeparture && docking && serviceShuttle && <section aria-label="Service shuttle recharge">
      <p className="console-workspace__eyebrow">Service power // docked host</p>
      <h4>Recharge host console</h4>
      <p>Fuelled service shuttles add one charge during Coordination. Production effects resolve immediately.</p>
      {!session.shuttleFuelled?.[control.shuttleId] && <p>Fuel this shuttle during maintenance first.</p>}
      {!rechargePhaseOpen && <p>Service recharge opens during Coordination Phase.</p>}
      {rechargeDeadlineClosed && <p id={rechargeClosedNoticeId} role="note">
        {phaseWindowClosedNotice('open', 'Service recharges are')}
      </p>}
      {rechargePaused && <p id={rechargePauseNoticeId} role="note">{fleetPause}</p>}
      {!hostMaintenanceReady && <p>Complete host maintenance for this cycle before recharging.</p>}
      {hostDamage?.destroyed && <p>A destroyed host cannot receive a console charge.</p>}
      {rechargedThisCycle && rechargeEntry && <p>
        {rechargeEntry.redacted === true || !('hostShipId' in rechargeEntry)
          ? 'Recharge already used this cycle.'
          : <>Recharged {shipSystemName(rechargeEntry.hostShipId, rechargeEntry.consoleId)} on {vesselName(rechargeEntry.hostShipId)} this cycle.</>}
      </p>}
      <label htmlFor={`service-recharge-console-${control.shuttleId}`}>Host console</label>
      <select className="shuttle-control__touch-target" id={`service-recharge-console-${control.shuttleId}`} value={rechargeConsoleId}
        disabled={busy || !session.shuttleFuelled?.[control.shuttleId] ||
          !rechargeWindowOpen || !hostRechargeEligible || rechargedThisCycle || rechargeOptions.length === 0}
        aria-describedby={rechargeNoticeIds}
        onChange={(event) => {
          setRechargeRecovery(null);
          setRechargeConsoleId(event.target.value);
          setRechargeProductionScrap(false);
          setRechargeProductionOreAmount(1);
        }}>
        <option value="">Choose eligible console</option>
        {rechargeOptions.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}
      </select>
      {selectedRechargeOption?.immediate && <p>
        This console’s maintenance effect resolves immediately with the recharge.
      </p>}
      {selectedRechargeOption?.capybaraScrapChoice && rechargeConsoleId === 'scrap-refinery' && <label>
        Scrap Refinery outcome
        <select className="shuttle-control__touch-target" aria-label="Service recharge Scrap Refinery outcome"
          value={rechargeProductionScrap ? 'convert' : 'generate'}
          onChange={(event) => {
            setRechargeRecovery(null);
            setRechargeProductionScrap(event.target.value === 'convert');
          }}>
          <option value="generate">Generate 1 Scrap</option>
          <option value="convert">Spend 1 Scrap for 3 materials</option>
        </select>
      </label>}
      {selectedRechargeOption?.capybaraScrapChoice && rechargeConsoleId !== 'scrap-refinery' && <label className="shuttle-control__check-target">
        <input type="checkbox" aria-label={`Spend 1 Scrap on ${selectedRechargeOption.name}`}
          checked={rechargeProductionScrap}
          disabled={rechargeProductionScrap === false && (hostResources?.scrap ?? 0) < 1}
          onChange={(event) => {
            setRechargeRecovery(null);
            setRechargeProductionScrap(event.target.checked);
          }} />
        Spend 1 Scrap for +6 output
      </label>}
      {selectedRechargeOption?.fuelRefinery && <label>
        Ore to refine
        <input className="shuttle-control__touch-target" type="number" min={1} max={refineryMax} aria-label="Service recharge ore to refine"
          value={rechargeProductionOreAmount}
          onChange={(event) => {
            setRechargeRecovery(null);
            setRechargeProductionOreAmount(Number(event.target.value));
          }} />
        {' '}of {Math.min(hostResources?.ore ?? 0, refineryMax)} available
      </label>}
      <div className="console-workspace__actions">
        <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy || !rechargeConsoleId || !session.shuttleFuelled?.[control.shuttleId] ||
            !rechargeWindowOpen || !hostRechargeEligible || rechargedThisCycle || !hostCycle ||
            invalidRechargeOre || (rechargeProductionScrap && (hostResources?.scrap ?? 0) < 1) ||
            rechargeRecoveryMatchesDraft}
          aria-describedby={rechargeNoticeIds}
          onClick={() => void submitRecharge()}>Recharge console</button>
        {rechargeRetryReady && <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy} onClick={() => void submitRecharge('stale-retry')}>Retry recharge with current revisions</button>}
        {rechargeExactReplayReady && <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy} onClick={() => void submitRecharge('exact-replay')}>Retry exact recharge request</button>}
      </div>
      {uncertainRechargeRecovery && rechargeRecoveryAuthorityCurrent && <p role="status">
        Recharge result could not be confirmed. Retry the exact request; its request ID prevents a second charge.
      </p>}
      {rechargeRetryWaiting && <p role="status">
        Service recharge state changed. Waiting for the live service recharge state before retrying.
      </p>}
      {rechargeRecoveryCycleChanged && rechargeRecoveryMatchesDraft && rechargeRecoveryAuthorityCurrent && <p role="status">
        The Coordination cycle changed before recovery. The old recharge request cannot carry into this cycle; change the selection before starting a new request.
      </p>}
      {rechargeRetryReady && <p role="status">
        Service recharge state changed. Review the selected console and production choices, then explicitly retry with a fresh request ID.
      </p>}
      {staleRechargeRecovery && rechargeRecoveryMatchesDraft && rechargeRecoveryAuthorityCurrent && rechargeRecoveryProjectionCurrent &&
        !rechargeRetryReady && <p role="status">
          The selected console is no longer eligible for recharge. Choose an eligible console or update its production choice.
        </p>}
    </section>}
    {canRequestDeparture && docking && control.shuttleId === 'blacksmith' && <section aria-label="Blacksmith console repair">
      <p className="console-workspace__eyebrow">Repair rig // docked host</p>
      <h4>Repair damaged consoles</h4>
      <p>Spend 4 materials for each of up to 2 consoles on this ship. A fuelled Blacksmith may repair a second ship in the same cycle.</p>
      <p>Docked host materials // {repairMaterials} // repair slots remaining // {repairSlotsRemaining}</p>
      {!repairWindowOpen && <p>{fleetPause ?? 'Blacksmith repairs open during Coordination Phase.'}</p>}
      {!repairShipAvailable && <p>Fuel Blacksmith before repairing a second ship this cycle.</p>}
      {repairOptions.length === 0 && <p>No damaged consoles are eligible on this ship.</p>}
      <fieldset disabled={busy || !repairWindowOpen || !repairShipAvailable || repairSlotsRemaining === 0 || hostDamage?.destroyed}>
        <legend>Damaged consoles</legend>
        {repairOptions.map((systemId) => {
          const checked = repairSystemIds.includes(systemId);
          const atCapacity = repairSystemIds.length >= repairSlotsRemaining;
          const name = findShip(docking.shipId)?.systems?.find((system) => system.id === systemId)?.name ??
            systemId.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
          return <label className="shuttle-control__check-target" key={systemId}>
            <input type="checkbox" checked={checked} disabled={!checked && atCapacity}
              onChange={(event) => {
                setRepairRecovery(null);
                setStatus('');
                setRepairSystemIds((current) => event.target.checked
                  ? [...current, systemId] : current.filter((id) => id !== systemId));
              }} /> {name}
          </label>;
        })}
      </fieldset>
      <div className="console-workspace__actions">
        <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy || repairRecovery !== null || !repairSelectionEligible}
          onClick={() => void submitBlacksmithRepair()}>Repair selected consoles</button>
        {repairRetryReady && <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy} onClick={() => void submitBlacksmithRepair(true)}>
          Retry repair with current revisions
        </button>}
      </div>
      {repairRetryWaiting && <p role="status">
        Blacksmith repair state changed. Waiting for the current live projection before retrying.
      </p>}
      {repairRecovery && repairRecoveryAuthorityCurrent && repairRecoveryProjectionCurrent &&
        !repairSelectionEligible && <p role="status">
        The selected consoles are no longer eligible. Review the current damaged consoles and choose again.
      </p>}
    </section>}
    {canRequestDeparture && docking && cargoTypes.length > 0 && <section aria-label="Survivor evacuation">
      <p className="console-workspace__eyebrow">Evacuation // server authorised</p>
      <h4>Move survivors</h4>
      <p>
        {evacuationRemaining.toLocaleString()} of 5,000 survivors remain available for this shuttle this cycle.
      </p>
      {!evacuationWindowOpen && <p>Survivor transfers open during Coordination Phase.</p>}
      {sourcePopulationAlertPending && <p>Resolve this ship&apos;s survivor alert before another transfer.</p>}
      <label htmlFor={`shuttle-evacuation-destination-${control.shuttleId}`}>Receiving ship</label>
      <select className="shuttle-control__touch-target" id={`shuttle-evacuation-destination-${control.shuttleId}`}
        value={evacuationDestinationShipId}
        disabled={busy || !evacuationAvailable || evacuationRemaining === 0}
        onChange={(event) => {
          setEvacuationDestinationShipId(event.target.value);
          setEvacuationAmount(0);
        }}>
        <option value="">Choose ship</option>
        {evacuationDestinations.map((shipId) => <option value={shipId} key={shipId}>
          {findShip(shipId)?.name ?? shipId}
        </option>)}
      </select>
      <label htmlFor={`shuttle-evacuation-amount-${control.shuttleId}`}>Survivors</label>
      <select className="shuttle-control__touch-target" id={`shuttle-evacuation-amount-${control.shuttleId}`}
        value={evacuationAmount || ''}
        disabled={busy || !evacuationAvailable || evacuationAmounts.length === 0}
        onChange={(event) => setEvacuationAmount(Number(event.target.value))}>
        <option value="">Choose amount</option>
        {evacuationAmounts.map((amount) => <option value={amount} key={amount}>
          {amount.toLocaleString()}
        </option>)}
      </select>
      {evacuationDestinationShipId && evacuationAmounts.length === 0 && <p>
        No valid printed-track transfer fits both ships and the remaining cycle limit.
      </p>}
      <div className="console-workspace__actions">
        <button className="cic-action-button shuttle-control__touch-target" type="button"
          disabled={busy || !evacuationAvailable ||
            !evacuationDestinations.includes(evacuationDestinationShipId) ||
            !evacuationAmounts.includes(evacuationAmount)}
          onClick={() => void submitEvacuation()}>Move survivors</button>
      </div>
    </section>}
    {busy && <p className="console-workspace__status" aria-live="polite">
      Shuttle action pending. Waiting for the server to confirm this action.
    </p>}
    {arrivalStatusMessage && <p role="status">{arrivalStatusMessage}</p>}
    {status && <p role="status">{status}</p>}
  </section>;
}
