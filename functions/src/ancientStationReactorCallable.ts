import { FieldValue, getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from './securityDenialTelemetry';
import { commandError } from './commandErrors';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, runCommandReceipt, type AdmissionDenial, type CommandStepResult, type CommandWrite } from './commandReceipt';
import { commitTerminal } from './sessionDebrief';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
import {
  ANCIENT_STATION_REQUIRED_CAPACITY,
  ancientStationChargeCapacity,
  ancientStationReactors,
  commitAncientStationReactor,
  parseAncientStationState,
  reactorChargeCapacity,
} from './ancientStation';
import { boundCoreConsoleRole } from './consoleRolePolicy';
import { shipForRole } from './crewAccess';
import { fleetGroupRecord } from './fleetGroups';
import { MAINTENANCE_RULES } from './maintenance';
import { serviceRechargeUpgradeState } from './serviceShuttleRecharge';
import { shipDamage } from './shipDamage';
import type { ShipActionClosureReason } from './shipActionClosures';
import { turnPhaseState } from './turnZero';

export type AncientStationReactorReply = Readonly<{
  type: 'ancient-station-reactor-result';
  status: 'committed' | 'replayed';
  sessionId: string;
  requestId: string;
  shipId: string;
  capacity: number;
  chargeCapacity: number;
  requiredCapacity: number;
  revision: number;
  activated: boolean;
}>;

type Command = Readonly<{ sessionId: string; requestId: string; expectedRevision: number; shipId: string }>;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

const CREW_REFUSAL = 'Only the current crew of a ship in the Station\'s fleet group may commit its Reactor.';
const DENIALS: Readonly<Partial<Record<AdmissionDenial, string>>> = {
  'missing-player': CREW_REFUSAL, kicked: CREW_REFUSAL, disconnected: CREW_REFUSAL,
  'stale-presence': CREW_REFUSAL, 'not-player-role': CREW_REFUSAL, escaping: CREW_REFUSAL,
  'wolf-attack-hold': 'Reactor contributions wait until the Wolf attack is resolved.',
};

function parseCommand(raw: unknown): Command {
  const keys = ['sessionId', 'requestId', 'expectedRevision', 'shipId'];
  if (!record(raw) || Object.keys(raw).length !== keys.length || Object.keys(raw).some((key) => !keys.includes(key)) ||
      !identifier(raw.sessionId) || !identifier(raw.requestId) || !Number.isSafeInteger(raw.expectedRevision) ||
      (raw.expectedRevision as number) < 1 || typeof raw.shipId !== 'string' ||
      !Object.hasOwn(MAINTENANCE_RULES, raw.shipId)) {
    throw new HttpsError('invalid-argument', 'Choose one current ship Reactor for the Station.');
  }
  return raw as unknown as Command;
}

function isReply(value: unknown, command: Command): value is AncientStationReactorReply {
  return record(value) && value.type === 'ancient-station-reactor-result' && value.status === 'committed' &&
    value.sessionId === command.sessionId && value.requestId === command.requestId && value.shipId === command.shipId &&
    Number.isSafeInteger(value.capacity) && Number.isSafeInteger(value.chargeCapacity) &&
    value.requiredCapacity === ANCIENT_STATION_REQUIRED_CAPACITY && Number.isSafeInteger(value.revision) &&
    typeof value.activated === 'boolean';
}

export type AncientStationCandidateOutcome = Readonly<{
  type: 'game-outcome';
  result: 'success';
  cause: 'candidate-complete';
  candidateCode: 'P';
  cycle: number;
  occurredAt: string;
}>;

type Dependencies = Readonly<{
  /** The session's terminal survivor tally, computed by the same rule as every other ending. */
  survivorOutcome: (session: DocumentSnapshot, cycle: number, occurredAt: string) => unknown;
  /**
   * The per-vessel admission every ship action shares (`requireUsableShip` in
   * index.ts): it refuses a mutinous ship and a ship whose fleet actions are
   * closed, apart from the `exempt` reasons the action answers itself.
   */
  requireUsableShip: (session: DocumentSnapshot, shipId: string,
    exempt: readonly ShipActionClosureReason[]) => void;
  /**
   * The shared settled-fleet ending (follow-up review 1): the session fields
   * that end the game when `session` (as this contribution leaves it) has no
   * ship left in play, or undefined. It reads the fleet-group documents it
   * explains in `tx`, before any write (srvfix3 finding 1).
   */
  settledFleetEnding: (tx: Transaction, session: DocumentSnapshot, cycle: number, occurredAt: string) =>
    Promise<Record<string, unknown> | undefined>;
}>;

/** Cannibalise one eligible ship Reactor into the liberated Ancient Space Station. */
export function createContributeAncientStationReactorCallable(dependencies: Dependencies) {
  return onCall<Record<string, unknown>>(async (request) => {
    const uid = commandCallerUid(request.auth, 'Sign in before committing a Reactor.');
    const command = parseCommand(request.data);
    const db = getFirestore();
    const sessionRef = db.doc(`sessions/${command.sessionId}`);
    const actorRef = db.doc(`sessions/${command.sessionId}/players/${uid}`);
    const stationRef = db.doc(`sessions/${command.sessionId}/serverState/ancientStation`);
    const navigationRef = db.doc(`sessions/${command.sessionId}/serverState/navigation`);
    const fingerprint: CommandFingerprint = {
      action: 'contribute-ancient-station-reactor', actorUid: uid, sessionId: command.sessionId,
      requestId: command.requestId, instanceId: null, expectedRevision: command.expectedRevision,
      payload: { shipId: command.shipId },
    };

    return db.runTransaction(async (tx) => {
      const [session, actor, stationSnapshot, navigation] = await Promise.all([
        tx.get(sessionRef), tx.get(actorRef), tx.get(stationRef), tx.get(navigationRef),
      ]);
      if (!session.exists) throw new HttpsError('not-found', 'No such session.');
      const station = stationSnapshot.exists
        ? parseAncientStationState(stationSnapshot.data(), command.sessionId) : undefined;
      const groupSnapshot = station
        ? await tx.get(db.doc(`sessions/${command.sessionId}/fleetGroups/${station.groupId}`)) : undefined;
      const now = new Date();
      const { outcome, reply } = await runCommandReceipt<AncientStationReactorReply>(tx, db, {
        admission: {
          action: 'contributeAncientStationReactor',
          actor: { uid, player: actor, now },
          denialWording: DENIALS,
          authorize: () => {
            const role = boundCoreConsoleRole(actor.get('assignedRoleId'), actor.get('seatId'));
            if (actor.get('replacementStatus') != null || actor.get('replacementRoleId') != null ||
                !role || shipForRole(role) !== command.shipId) {
              throw new HttpsError('permission-denied', CREW_REFUSAL);
            }
          },
          preconditions: () => {
            if (stationSnapshot.exists && !station) {
              throw commandError('failed-precondition', 'The Station authority is malformed.', 'conflict');
            }
            // #660 census 2: the Station's part answers first, before the phase, the pause, the ship's
            // state and the Wolf attack hold. A Station not yet liberated has no part, so its crew hears
            // the same line as a ship outside a liberated Station's part (assumption 660-A2): no caller
            // learns whether another part liberated it, as the Station view shows them nothing either.
            const group = groupSnapshot?.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
            if (!station || !group || group.id !== station.groupId || actor.get('fleetGroupId') !== station.groupId ||
                !group.vesselIds.includes(command.shipId)) {
              throw new HttpsError('permission-denied', CREW_REFUSAL);
            }
            if (session.get('phase') !== 'active') {
              throw commandError('failed-precondition', 'Reactor contributions are unavailable outside active gameplay.',
                'invalid-phase');
            }
            // A ship gives its Reactor only once the GM's pursuit emergency decision is made (server review 2).
            requirePursuitEmergencyWindowAbsent(session);
            // A mutinous crew, or a ship already out of play, cannot give its Reactor (server review 4).
            // A ship that already gave it hears the Station's own refusal, and an exact retry replays.
            dependencies.requireUsableShip(session, command.shipId, ['reactor-given-to-station']);
          },
          revision: {
            current: station?.revision ?? 0,
            stale: () => {
              throw commandError('failed-precondition', 'The Station changed; refresh before committing a Reactor.',
                'stale-revision');
            },
          },
        },
        fingerprint,
        label: 'Station Reactor contribution',
        createdAt: FieldValue.serverTimestamp(),
        isReply: (value): value is AncientStationReactorReply => isReply(value, command),
        receiptWrite: 'create',
        step: async (): Promise<CommandStepResult<AncientStationReactorReply>> => {
          const current = station!;
          const cycle = session.get('currentTurn');
          const phase = turnPhaseState(session.get('turnPhase'));
          if (!Number.isSafeInteger(cycle) || (cycle as number) < 1 || !phase || phase.turn !== cycle) {
            throw commandError('failed-precondition', 'No current cycle is available for this Reactor.', 'invalid-phase');
          }
          const coordinates = navigation.exists ? navigation.get('shipGalacticCoordinates') : undefined;
          if (!record(coordinates) || coordinates[command.shipId] !== current.coordinate) {
            throw commandError('failed-precondition', 'This ship must be at the Station to commit its Reactor.', 'conflict');
          }
          const damage = shipDamage(session.get('shipDamage'))[command.shipId];
          if (damage?.destroyed) {
            throw commandError('failed-precondition', 'A destroyed ship has no Reactor to commit.', 'conflict');
          }
          const upgrades = serviceRechargeUpgradeState(session.get('shipUpgrades'), command.shipId);
          const rules = MAINTENANCE_RULES[command.shipId]!;
          if (!upgrades) {
            throw commandError('failed-precondition', 'This ship\'s upgrade record is malformed.', 'conflict');
          }
          const committedAt = now.toISOString();
          let transition: ReturnType<typeof commitAncientStationReactor>;
          try {
            transition = commitAncientStationReactor({
              state: current, shipId: command.shipId, requestId: command.requestId, actorUid: uid,
              cycle: cycle as number, committedAt,
              capacity: reactorChargeCapacity({
                printedReactor: rules.reactor, damagedPenalty: rules.damagedPenalty,
                upgraded: upgrades.includes('reactor'), damaged: damage?.damagedSystemIds.includes('reactor') === true,
              }),
            });
          } catch (cause) {
            throw commandError('failed-precondition',
              cause instanceof Error ? cause.message : 'This Reactor cannot be committed.', 'conflict');
          }
          const committed: AncientStationReactorReply = {
            type: 'ancient-station-reactor-result', status: 'committed', sessionId: command.sessionId,
            requestId: command.requestId, shipId: command.shipId, capacity: transition.capacity,
            chargeCapacity: transition.chargeCapacity, requiredCapacity: ANCIENT_STATION_REQUIRED_CAPACITY,
            revision: transition.state.revision, activated: transition.activated,
          };
          const stationWrite = { kind: 'set' as const, reference: stationRef,
            fields: { ...transition.state, updatedAt: FieldValue.serverTimestamp() } };
          // From this moment the ship is cannibalised: its fleet actions close
          // through the shared per-ship closure record (requireUsableShip).
          const closure = { [`shipActionClosures.${command.shipId}`]: {
            reason: 'reactor-given-to-station', cycle: cycle as number } };
          if (!transition.activated) {
            // The Station is not powered, but this ship may have been the fleet's last one in play.
            const storedClosures = session.get('shipActionClosures');
            const settled = { exists: true, id: session.id, ref: session.ref,
              get: (field: string) => field === 'shipActionClosures'
                ? { ...(record(storedClosures) ? storedClosures : {}),
                  [command.shipId]: closure[`shipActionClosures.${command.shipId}`] }
                : session.get(field) } as unknown as DocumentSnapshot;
            const ending = await dependencies.settledFleetEnding(tx, settled, cycle as number, committedAt);
            return { kind: 'commit', reply: committed, writes: [stationWrite, { kind: 'update', reference: sessionRef,
              fields: { ...closure, ...ending, updatedAt: FieldValue.serverTimestamp() } }] };
          }
          // New Eden Station's defences come online: the candidate succeeds. The
          // ending and its explanation are frozen by the one terminal commit.
          const gameOutcome: AncientStationCandidateOutcome = {
            type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
            cycle: cycle as number, occurredAt: committedAt,
          };
          const contributions = Object.entries(ancientStationReactors(transition.state))
            .sort(([leftShip, left], [rightShip, right]) =>
              left.committedAt.localeCompare(right.committedAt) || leftShip.localeCompare(rightShip));
          const terminalWrites: CommandWrite[] = [];
          commitTerminal({ update: (reference, fields) => { terminalWrites.push({ kind: 'update', reference, fields }); } },
            sessionRef, session, {
              source: 'candidate', committedAt, outcome: gameOutcome,
              survivorOutcome: dependencies.survivorOutcome(session, gameOutcome.cycle, committedAt),
              candidate: { code: 'P', groups: [{
                groupId: current.groupId,
                requirements: [{ id: 'P-liberation', status: 'met' }, { id: 'P-reactor-charge-18', status: 'met' }],
                rolls: [], losses: [], humanCalls: [],
                path: [
                  { action: 'station-liberation', result: 'completed', audience: 'members' },
                  ...contributions.map(([shipId, { capacity }]) => ({
                    action: 'contribute-reactor' as const, result: 'completed' as const, shipId, capacity,
                    audience: 'members' as const })),
                  { action: 'station-activation', result: 'activated', audience: 'members' },
                ],
              }] },
            });
          return { kind: 'commit', reply: committed, writes: [stationWrite, ...terminalWrites,
            { kind: 'update', reference: sessionRef, fields: {
              ...closure,
              turnPhase: FieldValue.delete(), turnState: FieldValue.delete(),
              turnStartAnnouncement: FieldValue.delete(), pendingTeamAnnouncements: FieldValue.delete(),
              updatedAt: FieldValue.serverTimestamp(),
            } }] };
        },
      });
      return outcome === 'replayed' ? { ...reply, status: 'replayed' as const } : reply;
    });
  });
}

export type AncientStationReactorView = Readonly<{
  type: 'ancient-station-reactor-view';
  sessionId: string;
  status: 'unavailable';
}> | Readonly<{
  type: 'ancient-station-reactor-view';
  sessionId: string;
  status: 'liberated' | 'active';
  revision: number;
  chargeCapacity: number;
  requiredCapacity: number;
  shipId: string;
  shipAtStation: boolean;
  shipCommitted: boolean;
  shipCapacity: number;
}>;

/**
 * The caller's own ship Reactor and the Station charge, for the current core
 * crew of a ship in the liberating fleet group. Everyone else, and everyone
 * before liberation, reads the same unavailable view.
 */
export function createReadAncientStationReactorViewCallable() {
  return onCall<Record<string, unknown>>(async (request) => {
    const uid = commandCallerUid(request.auth, 'Sign in before reading the Station.');
    const raw = request.data;
    if (!record(raw) || Object.keys(raw).length !== 1 || !identifier(raw.sessionId)) {
      throw new HttpsError('invalid-argument', 'Choose a current session.');
    }
    const sessionId = raw.sessionId;
    const db = getFirestore();
    const unavailable: AncientStationReactorView = { type: 'ancient-station-reactor-view', sessionId, status: 'unavailable' };
    return db.runTransaction(async (tx) => {
      const [session, actor, stationSnapshot, navigation] = await Promise.all([
        tx.get(db.doc(`sessions/${sessionId}`)), tx.get(db.doc(`sessions/${sessionId}/players/${uid}`)),
        tx.get(db.doc(`sessions/${sessionId}/serverState/ancientStation`)),
        tx.get(db.doc(`sessions/${sessionId}/serverState/navigation`)),
      ]);
      const station = stationSnapshot.exists ? parseAncientStationState(stationSnapshot.data(), sessionId) : undefined;
      const role = actor.exists ? boundCoreConsoleRole(actor.get('assignedRoleId'), actor.get('seatId')) : undefined;
      const shipId = role ? shipForRole(role) : undefined;
      if (!session.exists || !station || !actor.exists || actor.get('role') !== 'player' ||
          actor.get('kickedAt') != null || actor.get('escapeState') != null ||
          actor.get('replacementStatus') != null || actor.get('replacementRoleId') != null ||
          actor.get('fleetGroupId') !== station.groupId || !shipId || !Object.hasOwn(MAINTENANCE_RULES, shipId)) {
        return unavailable;
      }
      const groupSnapshot = await tx.get(db.doc(`sessions/${sessionId}/fleetGroups/${station.groupId}`));
      const group = groupSnapshot.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
      const upgrades = serviceRechargeUpgradeState(session.get('shipUpgrades'), shipId);
      if (!group || group.id !== station.groupId || !group.vesselIds.includes(shipId) || !upgrades) return unavailable;
      let reactors: ReturnType<typeof ancientStationReactors>;
      try { reactors = ancientStationReactors(station); } catch { return unavailable; }
      const damage = shipDamage(session.get('shipDamage'))[shipId];
      const rules = MAINTENANCE_RULES[shipId]!;
      const coordinates = navigation.exists ? navigation.get('shipGalacticCoordinates') : undefined;
      const view: AncientStationReactorView = {
        type: 'ancient-station-reactor-view', sessionId,
        status: station.activation ? 'active' : 'liberated', revision: station.revision,
        chargeCapacity: ancientStationChargeCapacity(station), requiredCapacity: ANCIENT_STATION_REQUIRED_CAPACITY,
        shipId,
        shipAtStation: record(coordinates) && coordinates[shipId] === station.coordinate && damage?.destroyed !== true,
        shipCommitted: Object.hasOwn(reactors, shipId),
        shipCapacity: reactorChargeCapacity({
          printedReactor: rules.reactor, damagedPenalty: rules.damagedPenalty,
          upgraded: upgrades.includes('reactor'), damaged: damage?.damagedSystemIds.includes('reactor') === true,
        }),
      };
      return view;
    });
  });
}
