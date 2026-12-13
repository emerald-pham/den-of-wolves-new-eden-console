import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { candidateEditionLocked, candidatePartRevision, candidateWorkspace, parseCandidateAction, parseCandidateState, resolveCandidateAction, isCandidateEdition, type CandidateAction, type CandidateActionName,
  type CandidateActionReply, type CandidateAuthority, type CandidateCode, type CandidateEdition } from './candidatePaths';
import type { CommandFingerprint } from './commandIdempotency';
import { commandCallerUid, NO_DOMAIN_WRITES, REFUSE_LEGACY_REQUEST_IDS, runCommandReceipt,
  type CommandReplayAudit, type CommandWrite } from './commandReceipt';
import { receiptBoundReplayAudit } from './commandReceiptAdapters';
import { actionAuditActorRoleId, type ActionAuditAction } from './actionAudit';
import { fleetGroupRecord } from './fleetGroups';
import { shipForRole } from './crewAccess';
import { boundCoreConsoleRole } from './consoleRolePolicy';
import { parseShuttleControl } from './shuttleControl';
import { parseMaintenanceCycle } from './maintenance';
import { shipDamage } from './shipDamage';
import { jumpFuelCost } from './jumpDrive';
import { serviceRechargeResourceState, serviceRechargeUpgradeState } from './serviceShuttleRecharge';
import { turnPhaseState } from './turnZero';
import { admitActor, requireSignedInUid } from './actor';
import { isUnplacedSplitJoiner } from './memberSession';
import { hasEndedRole } from './endedRole';
import { organiserSitesForChart } from './starChartLookup';
import { parseNebulaJumpState } from './nebulaJump';
import { parseShipActionClosure, shipActionClosureRefusal } from './shipActionClosures';
import { fleetDebriefExplanation, fleetEnding, type NebulaAttemptRecord } from './fleetSettlement';
import type { CandidateDebriefInput } from './sessionDebrief';
import { CANDIDATE_ENGINEERING_SHUTTLES, parseCandidateCraftReservations,
  reserveCandidateEngineeringCraft } from './candidateAvailability';
import { withVesselStateRevisions } from './vesselStateRevisions';

type Fields = Record<string, unknown>;
type Request = { data: unknown; auth?: { uid: string } | null };
/** The candidate terminal commit the injected ending handler receives. */
export interface CandidateTerminalInput {
  source: 'candidate'; outcome: Fields; committedAt: string; sessionPatch?: Fields;
  survivorOutcome?: unknown;
  candidate: CandidateDebriefInput;
}

interface Dependencies {
  db: Firestore; now?: () => Date; serverTimestamp: () => unknown;
  requireShipAuthority: (tx: Transaction, sessionId: string, uid: string, shipId: string,
    instanceId?: string, crewWrite?: boolean) => Promise<unknown>;
  commitTerminal?: (tx: Transaction, ref: DocumentReference, session: DocumentSnapshot,
    input: CandidateTerminalInput) => Promise<unknown> | unknown;
  survivorOutcome?: (session: DocumentSnapshot, cycle: number, occurredAt: string) => unknown;
  /**
   * Test-only: overrides `CANDIDATE_PART_REVISION_WRITES` (#669). The deployed
   * callables in index.ts never pass it, so they follow the release's switch.
   */
  partRevisionWrites?: boolean;
}
const record = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const precondition = (message: string): never => { throw new HttpsError('failed-precondition', message); };
function validateRead(raw: unknown): { sessionId: string; expectedGroupId: string; instanceId?: string } {
  if (!record(raw) || Object.keys(raw).some(k => !['sessionId', 'expectedGroupId', 'instanceId'].includes(k)) ||
      !id(raw.sessionId) || typeof raw.expectedGroupId !== 'string' || !/^fleet-[1-9]\d*$/.test(raw.expectedGroupId) ||
      (raw.instanceId !== undefined && !id(raw.instanceId))) throw new HttpsError('invalid-argument', 'Choose a current candidate fleet group.');
  return raw as unknown as { sessionId: string; expectedGroupId: string; instanceId?: string };
}
type CandidateEditionSelection = {
  sessionId: string; requestId: string; expectedRevision: number; expectedGroupId: string;
  instanceId: string; edition: CandidateEdition;
};
function validateEditionSelection(raw: unknown): CandidateEditionSelection {
  const keys = ['sessionId', 'requestId', 'expectedRevision', 'expectedGroupId', 'instanceId', 'edition'];
  if (!record(raw) || Object.keys(raw).length !== keys.length || Object.keys(raw).some(key => !keys.includes(key)) ||
      !id(raw.sessionId) || !id(raw.requestId) || !Number.isSafeInteger(raw.expectedRevision) ||
      (raw.expectedRevision as number) < 0 || (raw.expectedRevision as number) >= Number.MAX_SAFE_INTEGER ||
      typeof raw.expectedGroupId !== 'string' || !/^fleet-[1-9]\d*$/.test(raw.expectedGroupId) ||
      !id(raw.instanceId) || !isCandidateEdition(raw.edition)) {
    throw new HttpsError('invalid-argument', 'Choose an N/O rules edition from the current GM connection.');
  }
  return raw as unknown as CandidateEditionSelection;
}
function editionFingerprint(choice: CandidateEditionSelection, uid: string): CommandFingerprint {
  return { action: 'candidate-edition-selection', actorUid: uid, sessionId: choice.sessionId,
    requestId: choice.requestId, instanceId: choice.instanceId, expectedRevision: choice.expectedRevision,
    payload: { groupId: choice.expectedGroupId, edition: choice.edition } };
}
type CandidateEditionReply = { type: 'candidate-edition-result'; status: 'committed' | 'replayed'; sessionId: string;
  requestId: string; revision: number; edition: CandidateEdition; summary: string };
function isEditionReply(raw: unknown, choice: CandidateEditionSelection): raw is CandidateEditionReply {
  const fields = ['type', 'status', 'sessionId', 'requestId', 'revision', 'edition', 'summary'];
  return record(raw) && !Object.keys(raw).some(key => !fields.includes(key)) &&
    raw.type === 'candidate-edition-result' && raw.status === 'committed' && raw.sessionId === choice.sessionId &&
    raw.requestId === choice.requestId && Number.isSafeInteger(raw.revision) && (raw.revision as number) >= 0 &&
    isCandidateEdition(raw.edition) && typeof raw.summary === 'string' && raw.summary.length <= 1000;
}
function fingerprint(command: CandidateAction, uid: string): CommandFingerprint {
  return { action: 'candidate-action', actorUid: uid, sessionId: command.sessionId,
    requestId: command.requestId, instanceId: command.instanceId ?? null, expectedRevision: command.expectedRevision,
    payload: { code: command.code, coordinate: command.coordinate, groupId: command.expectedGroupId,
      action: command.action, shipId: command.shipId ?? null, amount: command.amount ?? null,
      trackIds: command.trackIds ?? [], shuttleId: command.shuttleId ?? null } };
}
/**
 * A stored candidate reply: the command's own committed result, or, for a
 * fresh request naming a ship whose crossing is already committed, that
 * original crossing, recovered and stored as a no-op (Y1.3).
 */
function isCandidateReply(raw: unknown, command: CandidateAction): raw is CandidateActionReply {
  const fields = ['type', 'status', 'sessionId', 'requestId', 'revision', 'code', 'action', 'summary',
    'outcome', 'fuelSpent', 'remainingFuel'];
  return record(raw) && !Object.keys(raw).some(k => !fields.includes(k)) && raw.type === 'candidate-action-result' &&
    (raw.status === 'committed' || raw.status === 'replayed') && raw.sessionId === command.sessionId && id(raw.requestId) &&
    (raw.status === 'replayed' || raw.requestId === command.requestId) &&
    Number.isSafeInteger(raw.revision) && typeof raw.summary === 'string' && raw.summary.length <= 1000 &&
    raw.code === command.code && raw.action === command.action;
}
/** The standard private GM procedure record of each Ring action (#584). */
const RING_PROCEDURE_AUDIT: Partial<Record<CandidateActionName, ActionAuditAction>> = {
  'contribute-materials': 'ring-repair-contribution', 'contribute-research': 'ring-repair-contribution',
  'commit-engineering-shuttle': 'ring-repair-contribution', 'ring-passage': 'ring-passage',
  'sabotage-ring': 'ring-sabotage',
};
/** A facilitator detail keeps plain JSON only; an absent optional field is omitted. */
const detailJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
function valueAt(fields: Fields, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => record(value) ? value[key] : undefined, fields);
}
function mergedSession(session: DocumentSnapshot, patch: Fields): DocumentSnapshot {
  const data = { ...(session.data() ?? {}) };
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split('.'); let cursor = data;
    for (const key of keys.slice(0, -1)) { cursor[key] = { ...(record(cursor[key]) ? cursor[key] : {}) }; cursor = cursor[key] as Fields; }
    cursor[keys.at(-1)!] = value;
  }
  return { ...session, id: session.id, ref: session.ref, exists: true,
    data: () => data, get: (field: string) => valueAt(data, field) } as unknown as DocumentSnapshot;
}

/** Adapters use the existing authenticated session/GM instance and protected ship write handlers. */
export function createCandidateCallables(d: Dependencies) {
  const db = d.db; const now = d.now ?? (() => new Date());
  async function authority(tx: Transaction, data: ReturnType<typeof validateRead>, uid: string, at: Date) {
    const base = `sessions/${data.sessionId}`;
    const [session, actor, state, navigation, groups, players, research, attack, nebulaJumps,
      instance] = await Promise.all([
      tx.get(db.doc(base)), tx.get(db.doc(`${base}/players/${uid}`)),
      tx.get(db.doc(`${base}/serverState/candidates`)), tx.get(db.doc(`${base}/serverState/navigation`)),
      tx.get(db.collection(`${base}/fleetGroups`)), tx.get(db.collection(`${base}/players`)),
      tx.get(db.doc(`${base}/serverState/endeavourResearch`)), tx.get(db.doc(`${base}/wolfAttackState/current`)),
      tx.get(db.doc(`${base}/serverState/nebulaJumps`)),
      data.instanceId ? tx.get(db.doc(`${base}/gmInstances/${data.instanceId}`)) : undefined,
    ]);
    // Admission goes through the shared actor module (#469): a live member,
    // and for the GM a verified live instance owned by the caller.
    if (!session.exists || !admitActor(['active-player'], { uid, player: actor, now: at }).admitted) {
      throw new HttpsError('permission-denied', 'A live joined session member is required.');
    }
    const gm = actor.get('role') === 'gm';
    if (gm && !admitActor(['active-player', 'verified-facilitator'],
      { uid, player: actor, facilitatorInstance: instance, now: at }).admitted) {
      throw new HttpsError('permission-denied', 'A current owned GM instance is required.');
    }
    if (!gm && (actor.get('role') !== 'player' || actor.get('fleetGroupId') !== data.expectedGroupId)) {
      throw new HttpsError('permission-denied', 'Candidate operations stay within the current fleet group.');
    }
    const activeIds = session.get('activeVesselIds');
    if (!Array.isArray(activeIds) || activeIds.length === 0 || new Set(activeIds).size !== activeIds.length ||
        activeIds.some(v => typeof v !== 'string')) return precondition('The active fleet authority is malformed.');
    const parsedGroups = groups.docs.map(s => fleetGroupRecord(s.data()));
    if (parsedGroups.some(group => !group) || new Set(parsedGroups.flatMap(group => group!.vesselIds)).size !== activeIds.length ||
        parsedGroups.flatMap(group => group!.vesselIds).length !== activeIds.length ||
        parsedGroups.some(group => group!.vesselIds.some(ship => !activeIds.includes(ship)))) return precondition('Current fleet group authority is unavailable.');
    const group = parsedGroups.find(g => g?.id === data.expectedGroupId);
    if (!group || (!gm && !group.memberUids.includes(uid))) throw new HttpsError('permission-denied', 'Current fleet group membership is required.');
    // #654: a member held for placement mid-split belongs to no part, so reads no part's candidate reveals.
    if (!gm && isUnplacedSplitJoiner(actor.data(), parsedGroups.length > 1)) {
      throw new HttpsError('permission-denied', 'Candidate operations open once the facilitator gives you a role in your part of the fleet.');
    }
    // #645 M1: an ended role no longer serves the part, so reads none of its candidate sites or ships.
    if (!gm && hasEndedRole(actor.data() ?? {})) {
      throw new HttpsError('permission-denied', 'Candidate operations are only for roles that serve a ship.');
    }
    const cycle = session.get('currentTurn');
    const chart = session.get('chartId');
    if (!Number.isSafeInteger(cycle) || cycle < 1 || !['A', 'B', 'C'].includes(chart) ||
        (session.get('configurationLocked') !== true && session.get('chartSelectionLocked') !== true)) return precondition('The locked game chart and cycle are required.');
    const sites = organiserSitesForChart(chart as 'A' | 'B' | 'C');
    const discovered = new Map<string, { code: CandidateCode; coordinate: string }>();
    const history = navigation.get('systemHistory');
    for (const ship of group.vesselIds) {
      const entries = record(history) && record(history[ship]) ? history[ship] as Fields : {};
      for (const [coordinate, entry] of Object.entries(entries)) {
        const found = record(entry) ? entry.candidateDiscovery : undefined;
        if (!record(found) || Object.keys(found).length !== 5 || !sites[coordinate]?.candidate ||
            found.code !== sites[coordinate]?.code || found.title !== sites[coordinate]?.name ||
            !['arrival', 'scout'].includes(String(found.source))) continue;
        // The Ancient Space Station (P) has its own liberation and Reactor path
        // (serverState/ancientStation); a second candidate-path store would count twice.
        // A redundant first guard (risk review 589-669 N1): the workspace's Ring-only
        // filter is the gate that keeps P out of the candidate path, and the action
        // parser pairs no action with P.
        if (found.code === 'P') continue;
        // A discovered Deep Nebula (O) stays in the list: its long jump has its own
        // path (attemptNebulaJump), the workspace lists Ring paths only, and the action
        // parser refuses a candidate nebula-jump (#589 F2, risk review 589-669 N5). The
        // gates that keep Ring work off an O (or P) site are the parser's code-N check and
        // the planner's own code-N refusal (risk review 589 S1); keep the P skip too.
        discovered.set(coordinate, { coordinate, code: found.code as CandidateCode });
      }
    }
    const control = parseShuttleControl(session.get('shuttleControl')) ?? {};
    const dockings = session.get('shuttleDockings');
    const damage = shipDamage(session.get('shipDamage'));
    const phases = turnPhaseState(session.get('turnPhase'));
    const maintenance = session.get('maintenanceCycles');
    const coordinates = navigation.get('shipGalacticCoordinates');
    const jumpStates = session.get('shipJumpStates');
    const candidateOutcomes = session.get('candidateVesselOutcomes');
    const role = boundCoreConsoleRole(actor.get('assignedRoleId'), actor.get('seatId'));
    const actorShip = shipForRole(role);
    const alive = actor.get('candidateDisposition') == null && actor.get('replacementStatus') == null && actor.get('escapeState') == null;
    const shipIds = actorShip && group.vesselIds.includes(actorShip) ? [actorShip] : [];
    const engineeringIds = CANDIDATE_ENGINEERING_SHUTTLES;
    const consumedCraft = parseCandidateCraftReservations(session.get('candidateCraftReservations'));
    const craftCommitments = session.get('missionCraftCommitments');
    const availableEngineering = engineeringIds.flatMap(craft => {
      const holder = control[craft]; const docks = Array.isArray(dockings) ? dockings.filter(raw => record(raw) && raw.shuttleId === craft) : [];
      const dock = docks.length === 1 && record(docks[0]) ? docks[0].shipId : undefined;
      const available = !Object.hasOwn(consumedCraft, craft) && !!holder && typeof dock === 'string' && group.vesselIds.includes(dock) &&
        !damage[dock]?.destroyed && !(record(craftCommitments) && Object.hasOwn(craftCommitments, craft)) &&
        !(attack.exists && attack.get('status') !== 'resolved');
      return holder ? [{ id: craft, available }] : [];
    });
    const ships = Object.fromEntries(group.vesselIds.map(ship => {
      const resources = serviceRechargeResourceState(session.get('shipResources'), ship);
      const upgrades = serviceRechargeUpgradeState(session.get('shipUpgrades'), ship) ?? [];
      const current = record(maintenance) ? parseMaintenanceCycle(maintenance[ship]) : undefined;
      const settled = record(candidateOutcomes) && Object.hasOwn(candidateOutcomes, ship);
      const damaged = damage[ship];
      return [ship, { fuel: resources?.fuel ?? 0, materials: resources?.materials ?? 0,
        destroyed: damaged?.destroyed === true || settled,
        ...(settled && record(candidateOutcomes[ship]) && typeof candidateOutcomes[ship].outcome === 'string'
          ? { settledOutcome: candidateOutcomes[ship].outcome as string } : {}),
        jumpCharged: !!current && current.turn === cycle && current.step === 0 && current.charges.includes('jump-drive'),
        jumpDamaged: damaged?.damagedSystemIds.includes('jump-drive') === true,
        longJumpCost: (() => { try { return jumpFuelCost(ship, 'long', upgrades.includes('jump-drive')); } catch { return 0; } })(),
        atCandidate: record(coordinates) && typeof coordinates[ship] === 'string',
        ...(record(coordinates) && typeof coordinates[ship] === 'string' ? { coordinate: coordinates[ship] as string } : {}),
        jumpedThisCycle: record(jumpStates) && record(jumpStates[ship]) && jumpStates[ship].lastJumpTurn === cycle,
      }];
    }));
    const privateResearch = research.exists && record(research.data()) ? research.data() as Record<string, number> : {};
    const scientist = alive && role === 'shepherd-scientist' && control.endeavour?.holderUid === uid && group.vesselIds.includes('shepherd');
    const a: CandidateAuthority = { sessionId: data.sessionId, cycle, phase: session.get('phase'),
      coordination: !!phases && phases.turn === cycle && phases.airspace.state === 'lifted' &&
        !session.get('pursuitEmergencyWindow') && !(attack.exists && attack.get('status') !== 'resolved'),
      now: at.toISOString(), groupId: group.id, vesselIds: [...group.vesselIds],
      closedShipIds: group.vesselIds.filter(ship => record(session.get('shipActionClosures')) &&
        parseShipActionClosure(session.get('shipActionClosures')[ship]) !== undefined),
      actor: { uid, gm, shipIds, research: scientist,
        shuttleIds: alive ? Object.values(control).filter(craft => craft.holderUid === uid).map(craft => craft.shuttleId) : [] },
      discovered: [...discovered.values()], ships, research: privateResearch,
      engineeringShuttles: availableEngineering };
    // The Deep Nebula follows the N/O rules edition on its own path; a committed
    // long jump there locks the edition as Ring work does.
    let nebulaAttempts: NebulaAttemptRecord[];
    try {
      nebulaAttempts = Object.values(parseNebulaJumpState(nebulaJumps.exists ? nebulaJumps.data() : undefined).attempts);
    } catch { return precondition('The Deep Nebula attempt record is malformed.'); }
    return { a, session, actor, instance, state: parseCandidateState(state.exists ? state.data() : undefined),
      nebulaStarted: nebulaAttempts.length > 0, nebulaAttempts, fleetGroups: parsedGroups as NonNullable<typeof parsedGroups[number]>[],
      players: players.docs, coordinates, activeIds: activeIds as string[] };
  }
  async function read(request: Request) {
    const uid = requireSignedInUid(request.auth, 'Sign in to read candidate operations.');
    const data = validateRead(request.data); const at = now();
    return db.runTransaction(async tx => {
      const world = await authority(tx, data, uid, at);
      const view = candidateWorkspace(world.a, world.state, world.nebulaStarted);
      // Only the facilitator's read loads the private calculation audits (server review 9).
      const audits = world.a.actor.gm
        ? await tx.get(db.collection(`sessions/${data.sessionId}/candidateCalculationAudits`)) : undefined;
      return { ...view, ...(audits ? { privateCalculations: audits.docs
        .filter(audit => audit.get('groupId') === data.expectedGroupId).map(audit => audit.data()) } : {}) };
    });
  }
  /** A stored stale reply would hide the current revision, so a moved revision is refused as before. */
  const staleRevision = (): never => precondition('Candidate revision changed; refresh the live record.');
  async function selectEdition(request: Request) {
    const uid = commandCallerUid(request.auth, 'Sign in before selecting an N/O rules edition.');
    const choice = validateEditionSelection(request.data); const at = now(); const fingerprintValue = editionFingerprint(choice, uid);
    const stateRef = db.doc(`sessions/${choice.sessionId}/serverState/candidates`);
    return db.runTransaction(async tx => {
      const world = await authority(tx, { sessionId: choice.sessionId, expectedGroupId: choice.expectedGroupId,
        instanceId: choice.instanceId }, uid, at);
      if (world.actor.get('role') !== 'gm') throw new HttpsError('permission-denied', 'Only the current GM may select the N/O rules edition.');
      const outcome = await runCommandReceipt<CandidateEditionReply>(tx, db, {
        admission: {
          action: 'selectCandidateEdition',
          actor: { uid, player: world.actor, facilitatorInstance: world.instance, now: at },
          preconditions: () => {
            if (world.a.phase !== 'active') precondition('The N/O rules edition can be selected only while the game is active.');
          },
          revision: { current: candidatePartRevision(world.state, world.a.groupId), stale: staleRevision },
        },
        fingerprint: fingerprintValue,
        label: 'candidate edition',
        createdAt: d.serverTimestamp(),
        isReply: (value): value is CandidateEditionReply => isEditionReply(value, choice),
        legacyRequestIds: REFUSE_LEGACY_REQUEST_IDS,
        step: () => {
          const priorEdition = world.state.edition ?? 'home';
          const locked = candidateEditionLocked(world.state, world.nebulaStarted);
          if (locked && choice.edition !== priorEdition) {
            return precondition('The N/O rules edition is locked after Ring work or a Nebula long jump begins in any fleet group.');
          }
          const changed = choice.edition !== priorEdition;
          // #669: every part follows the edition. A change moves the session-wide revision exactly as the
          // base does and leaves any per-part record behind, so every part then reads the moved session-wide
          // revision. (Any Ring work locks the edition, and only Ring work writes a record, so in play the
          // edition changes before any record exists.)
          const nextState = changed ? { ...world.state, edition: choice.edition, revision: world.state.revision + 1 } : world.state;
          const nextRevision = candidatePartRevision(nextState, world.a.groupId);
          const summary = changed ? `N/O rules edition set to ${choice.edition === 'home' ? 'Home' : 'Deluxe'}.` :
            `N/O rules edition remains ${choice.edition === 'home' ? 'Home' : 'Deluxe'}.`;
          const reply: CandidateEditionReply = { type: 'candidate-edition-result', status: 'committed',
            sessionId: choice.sessionId, requestId: choice.requestId, revision: nextRevision,
            edition: choice.edition, summary };
          // #606: a changed edition moves the candidate revision, so the session header moves in the
          // same commit; open candidate panels re-read on the header change. The header gains only
          // the timestamp, no candidate content.
          return { kind: 'commit', reply,
            writes: changed ? [{ kind: 'set', reference: stateRef, fields: nextState },
              { kind: 'update', reference: db.doc(`sessions/${choice.sessionId}`), fields: { updatedAt: d.serverTimestamp() } }]
              : NO_DOMAIN_WRITES };
        },
      });
      return outcome.outcome === 'replayed' ? { ...outcome.reply, status: 'replayed' as const } : outcome.reply;
    });
  }
  async function execute(request: Request) {
    const uid = commandCallerUid(request.auth, 'Sign in before choosing a candidate action.');
    let command: CandidateAction;
    try { command = parseCandidateAction(request.data); } catch (error) {
      throw new HttpsError('invalid-argument', error instanceof Error ? error.message : 'Invalid candidate choices.');
    }
    const at = now(); const f = fingerprint(command, uid);
    const base = `sessions/${command.sessionId}`;
    const auditAction = RING_PROCEDURE_AUDIT[command.action];
    return db.runTransaction(async tx => {
      const [world, procedureAudit, calculationAudit] = await Promise.all([authority(tx, command, uid, at),
        tx.get(db.doc(`${base}/actionAudits/${command.requestId}`)),
        auditAction ? tx.get(db.doc(`${base}/candidateCalculationAudits/${command.requestId}`)) : Promise.resolve(undefined)]);
      const outcome = await runCommandReceipt<CandidateActionReply>(tx, db, {
        admission: {
          action: 'executeCandidateAction',
          actor: { uid, player: world.actor, facilitatorInstance: world.instance, now: at },
          // The shared authority read has already confined a player to the expected
          // fleet group and a GM to a verified instance; the domain step limits each
          // action to its ship crew, Scientist, shuttle holder or facilitator.
          authorize: () => undefined,
          wolfAttackException: attack => {
            if (record(attack) && attack.status !== 'resolved') precondition('New candidate actions require an active Coordination Phase.');
          },
          // #669: a member is checked against its own part's revision only.
          revision: { current: candidatePartRevision(world.state, world.a.groupId), stale: staleRevision },
        },
        fingerprint: f,
        label: 'candidate',
        createdAt: d.serverTimestamp(),
        isReply: (value): value is CandidateActionReply => isCandidateReply(value, command),
        ...(auditAction ? { audit: { action: auditAction, classifyReplay: (reply: CandidateActionReply): CommandReplayAudit =>
          reply.status === 'replayed' ? { kind: 'unaudited' } : receiptBoundReplayAudit(procedureAudit, reply.revision),
          // #115: a receipt committed before its detail was kept rebuilds it from the
          // calculation record committed beside it; without that record it stays absent.
          detail: (reply: CandidateActionReply) => calculationAudit?.exists ? { choice: f.payload, result: detailJson({ ...reply,
            calculation: calculationAudit.get('calculation'), consequences: calculationAudit.get('consequences') }) } : undefined } } : {}),
        legacyRequestIds: REFUSE_LEGACY_REQUEST_IDS,
        unboundRecords: [`${base}/candidateCalculationAudits/${command.requestId}`],
        step: async () => {
          const a = world.a;
          if (command.shipId && a.ships[command.shipId]) a.ships[command.shipId]!.atCandidate =
            record(world.coordinates) && world.coordinates[command.shipId] === command.coordinate;
          let plan;
          try {
            plan = resolveCandidateAction(a, world.state, command, d.partRevisionWrites);
            // A fresh request for a ship whose result is committed recovers that original result.
            if (plan.reply.status === 'replayed') return { kind: 'no-op' as const, reply: plan.reply };
            if (world.actor.get('candidateDisposition') != null && !a.actor.gm) return precondition('This vessel already has a committed candidate disposition.');
            // A ship out of the fleet's play (it reached New Eden) takes no candidate action, even through the GM.
            // Research comes from the Shepherd and a shuttle from its host ship, so each checks that ship (server review 6).
            const dockings = world.session.get('shuttleDockings');
            const shuttleHost = command.action === 'commit-engineering-shuttle' && Array.isArray(dockings)
              ? dockings.find(docking => record(docking) && docking.shuttleId === command.shuttleId)?.shipId : undefined;
            const actingShips = [command.shipId, command.action === 'contribute-research' ? 'shepherd' : undefined,
              typeof shuttleHost === 'string' ? shuttleHost : undefined];
            for (const shipId of actingShips) {
              const closed = shipId && shipActionClosureRefusal(world.session.get('shipActionClosures'), shipId);
              if (closed) return precondition(closed);
            }
            if (command.shipId) await d.requireShipAuthority(tx, command.sessionId, uid, command.shipId, command.instanceId, false);
          } catch (error) { if (error instanceof HttpsError) throw error;
            return precondition(error instanceof Error ? error.message : 'Candidate authority could not be resolved.'); }
          const patch: Fields = {}; const outcomes: Fields = { ...(record(world.session.get('candidateVesselOutcomes')) ? world.session.get('candidateVesselOutcomes') : {}) };
          if (command.action === 'commit-engineering-shuttle') {
            patch.candidateCraftReservations = reserveCandidateEngineeringCraft(world.session.get('candidateCraftReservations'),
              command.shuttleId!, { code: 'N', groupId: a.groupId, coordinate: command.coordinate,
                sourceId: command.requestId, cycle: a.cycle });
            const dockings = world.session.get('shuttleDockings');
            if (!Array.isArray(dockings)) return precondition('The consumed Engineering Shuttle docking is unavailable.');
            patch.shuttleDockings = dockings.filter(docking => record(docking) && docking.shuttleId !== command.shuttleId);
          }
          const dispositionShips = new Set<string>();
          for (const [shipId, delta] of Object.entries(plan.shipPatches)) {
            if (delta.fuel !== undefined) patch[`shipResources.${shipId}.fuel`] = delta.fuel;
            if (delta.materials !== undefined) patch[`shipResources.${shipId}.materials`] = delta.materials;
            if (delta.destroyed) { patch[`shipDamage.${shipId}`] = { ...shipDamage(world.session.get('shipDamage'))[shipId], destroyed: true }; patch[`shipSurvivors.${shipId}`] = 0; }
            if (command.action === 'ring-passage') {
              outcomes[shipId] = { code: command.code, groupId: a.groupId, shipId, sourceId: command.requestId,
                cycle: a.cycle, outcome: plan.reply.outcome };
              dispositionShips.add(shipId);
              // A crossed ship reached New Eden: the shared per-ship guard closes it, naming the Ring.
              if (plan.reply.outcome === 'crossed') {
                patch[`shipActionClosures.${shipId}`] = { reason: 'reached-new-eden', via: 'ring', cycle: a.cycle };
              }
            }
          }
          if (plan.groupOutcome) for (const shipId of a.vesselIds.filter(ship => !a.closedShipIds?.includes(ship) ||
            plan.groupOutcome!.successfulShipIds.includes(ship))) {
            outcomes[shipId] ??= { code: command.code, groupId: a.groupId, shipId, sourceId: command.requestId,
              cycle: a.cycle, outcome: plan.groupOutcome.successfulShipIds.includes(shipId) ? 'settled' : 'left-behind' };
            dispositionShips.add(shipId);
          }
          if (dispositionShips.size) patch.candidateVesselOutcomes = outcomes;
          const damage = shipDamage(world.session.get('shipDamage'));
          const closures = { ...(record(world.session.get('shipActionClosures')) ? world.session.get('shipActionClosures') : {}),
            ...Object.fromEntries(Object.entries(patch).filter(([path]) => path.startsWith('shipActionClosures.'))
              .map(([path, closure]) => [path.slice('shipActionClosures.'.length), closure])) };
          // One settlement rule for every route (server review 1): a ship that reached New Eden by the
          // Nebula, or gave its Reactor to the Station, is settled here as a Ring outcome is. A success names
          // the route of the fleet's first arrival and explains every route each group took (#609).
          const settlementInput = { activeVesselIds: world.activeIds, closures,
            candidateOutcomes: outcomes, destroyed: (ship: string) => damage[ship]?.destroyed === true };
          const ending = plan.groupOutcome ? fleetEnding(settlementInput) : { settlement: 'open' as const };
          if (ending.settlement !== 'open') {
            if (!d.commitTerminal) return precondition('The ending transaction handler is unavailable; preserve the candidate choices and retry after recovery.');
            const code = ending.settlement === 'success' ? ending.candidateCode : command.code;
            const outcome = ending.settlement === 'success' ? { type: 'game-outcome', result: 'success', cause: 'candidate-complete',
              candidateCode: code, cycle: a.cycle, occurredAt: a.now } :
              { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: a.cycle, occurredAt: a.now };
            const committedSession = mergedSession(world.session, patch);
            const groupOf = (ship: string, recorded?: string) => world.fleetGroups.find(group => group.vesselIds.includes(ship))?.id ??
              recorded ?? (record(outcomes[ship]) && typeof outcomes[ship].groupId === 'string' ? outcomes[ship].groupId as string : a.groupId);
            // The injected ending handler commits the terminal session in this same transaction.
            await d.commitTerminal(tx, db.doc(base), committedSession, {
              source: 'candidate', outcome, committedAt: a.now,
              ...(d.survivorOutcome ? { survivorOutcome: d.survivorOutcome(committedSession, a.cycle, a.now) } : {}),
              sessionPatch: { candidateVesselOutcomes: outcomes },
              candidate: fleetDebriefExplanation({ ...settlementInput, code, groupOf,
                ringSites: Object.values(plan.state.sites), nebulaAttempts: world.nebulaAttempts }) });
          }
          const writes: CommandWrite[] = [{ kind: 'set', reference: db.doc(`${base}/serverState/candidates`), fields: plan.state }];
          // Always move the header (#602): a member's open panel re-reads when `updatedAt` changes, and a
          // research contribution changes only serverState/candidates. The timestamp carries no candidate content.
          writes.push({ kind: 'update', reference: db.doc(base),
            fields: withVesselStateRevisions(world.session, { ...patch, updatedAt: d.serverTimestamp() }) });
          for (const player of world.players) {
            const ship = shipForRole(boundCoreConsoleRole(player.get('assignedRoleId'), player.get('seatId')));
            if (ship && dispositionShips.has(ship) && player.get('role') === 'player') {
              const disposition = outcomes[ship] as Fields;
              writes.push({ kind: 'update', reference: player.ref, fields: { candidateDisposition: { code: disposition.code,
                outcome: disposition.outcome, cycle: disposition.cycle }, updatedAt: d.serverTimestamp() } });
            }
          }
          writes.push({ kind: 'set', reference: db.doc(`${base}/candidateCalculationAudits/${command.requestId}`), fields: {
            type: 'candidate-calculation-audit', sessionId: command.sessionId, actorUid: uid,
            groupId: a.groupId, code: command.code, coordinate: command.coordinate,
            requestId: command.requestId, revision: plan.reply.revision, cycle: a.cycle,
            choices: { action: command.action, ...(command.shipId ? { shipId: command.shipId } : {}),
              ...(command.trackIds ? { trackIds: command.trackIds } : {}), ...(command.amount ? { amount: command.amount } : {}),
              ...(command.shuttleId ? { shuttleId: command.shuttleId } : {}) },
            calculation: plan.calculation, consequences: plan.shipPatches,
            result: plan.reply.outcome ?? 'contribution-committed', recordedAt: a.now,
          } });
          return { kind: 'commit' as const, reply: plan.reply, writes,
            ...(auditAction ? { audit: { revision: plan.reply.revision, actorRoleId: actionAuditActorRoleId(world.actor),
              phase: 'active', detail: { choice: f.payload, result: detailJson({ ...plan.reply,
                calculation: plan.calculation, consequences: plan.shipPatches }) } } } : {}) };
        },
      });
      return outcome.outcome === 'replayed' ? { ...outcome.reply, status: 'replayed' as const } : outcome.reply;
    });
  }
  return { read, execute, selectEdition };
}
