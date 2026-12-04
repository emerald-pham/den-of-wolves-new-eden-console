import { HttpsError } from 'firebase-functions/v2/https';
import type { CommandFingerprint } from './commandIdempotency';
import {
  commandCallerUid, runCommandReceipt,
  type CommandReceiptTransaction,
  type CommandStepResult,
  type CommandWrite,
} from './commandReceipt';
import { missionCardForCode } from './missionCards';
import { laterCycleMissionOpportunityIds, lineageMissionStartIds, missionOpportunityDocumentPath, missionStartDocumentPaths,
  parseStoredMissionOpportunity, type MissionOpportunityEligibility } from './missionEligibility';
import { requireCandidateVesselsAvailable } from './candidateAvailability';
import { isActiveSessionMember, requireSignedInUid } from './actor';
import { createBoaChoiceStore, type BoaChoiceTransaction } from './boaChoiceStore';
import {
  FLEET_PART_CONSOLE_REFUSAL, readFleetPartsWith, requireFleetPartAdmitted,
} from './fleetPartAdmission';
import type { FleetGroupRecord } from './fleetGroups';
import type {
  BoaMissionReclamationChoiceReply,
  BoaMissionReclamationClearedChoice,
  BoaMissionReclamationLapsedChoice,
  BoaMissionReclamationLapseReason,
  BoaMissionReclamationTaskOpportunity,
  BoaMissionReclamationWorkspaceReply,
} from './boaMissionReclamationContract';

export type {
  BoaMissionReclamationChoiceReply,
  BoaMissionReclamationClearedChoice,
  BoaMissionReclamationClearReason,
  BoaMissionReclamationLapsedChoice,
  BoaMissionReclamationLapseReason,
  BoaMissionReclamationTaskOpportunity,
  BoaMissionReclamationWorkspaceOpportunity,
  BoaMissionReclamationWorkspaceReply,
} from './boaMissionReclamationContract';

type Data = Record<string, unknown>;

export interface BoaMissionReclamationCallableSnapshot {
  readonly exists: boolean;
  readonly id: string;
  get(field: string): unknown;
  data(): unknown;
}

export interface BoaMissionReclamationCallableDatabase {
  doc(path: string): unknown;
  collection(path: string): unknown;
  runTransaction<T>(work: (transaction: unknown) => Promise<T>): Promise<T>;
}

export interface BoaMissionReclamationCallableDependencies {
  readonly db: BoaMissionReclamationCallableDatabase;
  readonly serverTimestamp: () => unknown;
}


interface Transaction {
  get(reference: unknown): Promise<unknown>;
  set(reference: unknown, value: Data): void;
  create(reference: unknown, value: Data): void;
  update(reference: unknown, value: Data): void;
}

interface QuerySnapshot { readonly docs: readonly BoaMissionReclamationCallableSnapshot[] }

interface ActorContext {
  readonly session: BoaMissionReclamationCallableSnapshot;
  readonly actor: BoaMissionReclamationCallableSnapshot;
  readonly group: BoaMissionReclamationCallableSnapshot;
  readonly groupId: string;
  readonly hostShipId: string;
  readonly controlRevision: number;
  readonly cycle: number;
  readonly groupVesselIds: readonly string[];
}

interface ChoiceCommand {
  readonly sessionId: string;
  readonly requestId: string;
  readonly missionOpportunityId: string;
  readonly taskOpportunityId: string;
  readonly expectedControlRevision: number;
  readonly expectedChoiceRevision: number;
  readonly expectedCycle: number;
}

const ROLE_ID = 'capybara-recycler';
const ACTION = 'boa-mission-reclamation-choice';
const ID = /^[\w-]{1,128}$/;
const GROUP_ID = /^fleet-[1-9][0-9]*$/;
const LAPSE_REASONS: readonly BoaMissionReclamationLapseReason[] = [
  'boa-control-changed', 'recycler-unavailable', 'recycler-not-on-mission', 'location-changed',
];

function isRecord(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

function fail(code: 'failed-precondition' | 'invalid-argument' | 'permission-denied' | 'not-found', message: string): never {
  throw new HttpsError(code, message);
}

function parseWorkspaceRequest(value: unknown): string {
  if (!isRecord(value) || Object.keys(value).length !== 1 ||
      typeof value.sessionId !== 'string' || !ID.test(value.sessionId)) {
    throw new HttpsError('invalid-argument', 'Refresh the Boa mission workspace.');
  }
  return value.sessionId;
}

function parseChoiceCommand(value: unknown): ChoiceCommand {
  if (!isRecord(value) || Object.keys(value).length !== 7 ||
      Object.keys(value).some((key) => ![
        'sessionId', 'requestId', 'missionOpportunityId', 'taskOpportunityId',
        'expectedControlRevision', 'expectedChoiceRevision', 'expectedCycle',
      ].includes(key)) ||
      typeof value.sessionId !== 'string' || !ID.test(value.sessionId) ||
      typeof value.requestId !== 'string' || !ID.test(value.requestId) ||
      typeof value.missionOpportunityId !== 'string' || !ID.test(value.missionOpportunityId) ||
      typeof value.taskOpportunityId !== 'string' || !ID.test(value.taskOpportunityId) ||
      !Number.isSafeInteger(value.expectedControlRevision) || (value.expectedControlRevision as number) < 0 ||
      !Number.isSafeInteger(value.expectedChoiceRevision) || (value.expectedChoiceRevision as number) < 0 ||
      !Number.isSafeInteger(value.expectedCycle) || (value.expectedCycle as number) < 1) {
    throw new HttpsError('invalid-argument', 'Choose one current mission-card opportunity and refresh the Boa workspace.');
  }
  return value as unknown as ChoiceCommand;
}

function requireDocument(value: unknown, label: string): BoaMissionReclamationCallableSnapshot {
  if (!isRecord(value) || typeof value.exists !== 'boolean' || typeof value.get !== 'function' ||
      typeof value.data !== 'function' || typeof value.id !== 'string') {
    throw new HttpsError('failed-precondition', `${label} is unavailable.`);
  }
  return value as unknown as BoaMissionReclamationCallableSnapshot;
}

function requireQuery(value: unknown): QuerySnapshot {
  if (!isRecord(value) || !Array.isArray(value.docs)) {
    throw new HttpsError('failed-precondition', 'The mission opportunity workspace is unavailable.');
  }
  return value as unknown as QuerySnapshot;
}

function fingerprint(actorUid: string, command: ChoiceCommand): CommandFingerprint {
  return {
    action: ACTION,
    sessionId: command.sessionId,
    requestId: command.requestId,
    actorUid,
    instanceId: null,
    expectedRevision: command.expectedChoiceRevision,
    payload: {
      missionOpportunityId: command.missionOpportunityId,
      taskOpportunityId: command.taskOpportunityId,
      expectedControlRevision: command.expectedControlRevision,
      expectedCycle: command.expectedCycle,
    },
  };
}

function isChoiceReply(value: unknown, sessionId: string): value is BoaMissionReclamationChoiceReply {
  return isRecord(value) && Object.keys(value).length === 6 &&
    Object.keys(value).every((key) => ['status', 'sessionId', 'requestId',
      'missionOpportunityId', 'taskOpportunityId', 'choiceRevision'].includes(key)) &&
    (value.status === 'committed' || value.status === 'replayed') && value.sessionId === sessionId &&
    nonEmptyId(value.requestId) && nonEmptyId(value.missionOpportunityId) &&
    nonEmptyId(value.taskOpportunityId) && Number.isSafeInteger(value.choiceRevision) &&
    (value.choiceRevision as number) > 0;
}

function parseOpportunity(snapshot: BoaMissionReclamationCallableSnapshot,
  sessionId: string): MissionOpportunityEligibility {
  const raw = snapshot.data();
  if (!isRecord(raw) || !nonEmptyId(snapshot.id) ||
      !['A', 'B', 'C'].includes(String(raw.chart)) ||
      typeof raw.siteCode !== 'string' || !missionCardForCode(raw.siteCode)) {
    fail('failed-precondition', 'A stored mission opportunity is malformed. Refresh the map.');
  }
  try {
    return parseStoredMissionOpportunity(raw, sessionId, {
      type: 'mission-opportunity', status: 'available', id: snapshot.id,
      groupId: String(raw.groupId), chart: raw.chart as MissionOpportunityEligibility['chart'],
      coordinate: String(raw.coordinate),
      siteCode: raw.siteCode as MissionOpportunityEligibility['siteCode'], sourceShipId: String(raw.sourceShipId),
      sourceTransitionId: String(raw.sourceTransitionId), sourceCycle: raw.sourceCycle as number,
    });
  } catch {
    return fail('failed-precondition', 'A stored mission opportunity is malformed. Refresh the map.');
  }
}

/** The absorbed parts in a fleet group's lineage (#620), from its stored record. */
function groupLineage(group: BoaMissionReclamationCallableSnapshot): readonly string[] {
  const lineage = group.get('mergedGroupIds');
  return Array.isArray(lineage) ? lineage.filter((id): id is string => typeof id === 'string' && GROUP_ID.test(id)) : [];
}

/**
 * The mission history a fleet group's lineage holds for the deal (#620): its absorbed parts and
 * the starts inherited when it split off. Inherited history is never a communication audience.
 */
function groupMissionHistory(group: BoaMissionReclamationCallableSnapshot) {
  const inherited = group.get('inheritedMissionStartIds');
  return { mergedGroupIds: groupLineage(group), inheritedMissionStartIds: Array.isArray(inherited)
    ? inherited.filter((id): id is string => typeof id === 'string') : [] };
}

function requireBoaActor(
  session: BoaMissionReclamationCallableSnapshot,
  actor: BoaMissionReclamationCallableSnapshot,
  group: BoaMissionReclamationCallableSnapshot,
  actorUid: string,
): ActorContext {
  const groupId = actor.get('fleetGroupId');
  const activeRoleIds = session.get('activeRoleIds');
  const activeVesselIds = session.get('activeVesselIds');
  const controlMap = session.get('shuttleControl');
  const rawControl = isRecord(controlMap) ? controlMap.boa : undefined;
  const control = isRecord(rawControl) ? rawControl : undefined;
  const dockings = session.get('shuttleDockings');
  const boaDockings = Array.isArray(dockings) ? dockings.filter((entry) =>
    isRecord(entry) && entry.shuttleId === 'boa') : [];
  const hostShipId = boaDockings.length === 1 && isRecord(boaDockings[0])
    ? boaDockings[0].shipId : undefined;
  const currentCycle = session.get('currentTurn');
  const phaseState = session.get('turnPhase');
  const turn = isRecord(phaseState) ? phaseState.turn : undefined;
  const groupVesselIds = group.get('vesselIds');
  const groupMembers = group.get('memberUids');

  if (!session.exists) throw new HttpsError('not-found', 'No such session.');
  if (!actor.exists || !isActiveSessionMember(actor) || actor.get('role') !== 'player' ||
      actor.get('assignedRoleId') !== ROLE_ID || actor.get('replacementStatus') != null ||
      actor.get('replacementRoleId') != null || actor.get('escapeState') != null ||
      !Array.isArray(activeRoleIds) || !activeRoleIds.includes('capybara-captain') ||
      !activeRoleIds.includes(ROLE_ID) || !Array.isArray(activeVesselIds) ||
      !activeVesselIds.includes('capybara') || session.get('expansion') !== 'capybara' ||
      session.get('capybaraEnabled') !== true ||
      session.get('phase') !== 'active' ||
      typeof groupId !== 'string' || !GROUP_ID.test(groupId) || group.id !== groupId ||
      !Array.isArray(groupMembers) || !groupMembers.includes(actorUid) ||
      !Array.isArray(groupVesselIds) || groupVesselIds.some((id) => typeof id !== 'string') ||
      typeof hostShipId !== 'string' || !activeVesselIds.includes(hostShipId) ||
      !groupVesselIds.includes(hostShipId) || !control || control.shuttleId !== 'boa' ||
      control.ownerRoleId !== ROLE_ID || control.holderUid !== actorUid ||
      !Number.isSafeInteger(control.revision) || (control.revision as number) < 0 ||
      !Number.isSafeInteger(currentCycle) || (currentCycle as number) < 1 ||
      turn !== currentCycle) {
    throw new HttpsError('permission-denied', 'Only the current active Boa Recycler may select a mission task for their fleet group.');
  }
  if (actor.get('candidateDisposition') != null) {
    throw new HttpsError(
      'failed-precondition',
      'This vessel has reached its candidate disposition. Original results remain available.',
    );
  }
  requireCandidateVesselsAvailable(session, ['capybara', hostShipId]);
  return {
    session, actor, group, groupId, hostShipId,
    controlRevision: control.revision as number,
    cycle: currentCycle as number,
    groupVesselIds: groupVesselIds as string[],
  };
}

function taskOpportunities(siteCode: string): readonly BoaMissionReclamationTaskOpportunity[] {
  const definition = missionCardForCode(siteCode);
  if (!definition || !Array.isArray(definition.opportunities)) {
    fail('failed-precondition', 'The printed mission card is unavailable.');
  }
  return definition.opportunities.map((entry) => ({
    id: entry.id,
    description: entry.description,
    difficulty: Number.isSafeInteger(entry.difficulty) ? entry.difficulty! : null,
    criticalThreshold: Number.isSafeInteger(entry.criticalThreshold) ? entry.criticalThreshold! : null,
  }));
}

function missionAlreadyStarted(
  start: BoaMissionReclamationCallableSnapshot, mission: BoaMissionReclamationCallableSnapshot,
): void {
  if (start.exists || mission.exists) {
    fail('failed-precondition', 'That mission already started. Refresh the Boa workspace for another opportunity.');
  }
}

export interface BoaMissionReclamationCallableRequest {
  readonly auth?: { readonly uid?: string } | null;
  readonly data?: unknown;
}

export function createBoaMissionReclamationCallables(dependencies: BoaMissionReclamationCallableDependencies) {
  const boaChoices = createBoaChoiceStore(dependencies.db);
  const chooseOpportunity = createChooseBoaMissionReclamationOpportunityCallable(dependencies);
  return {
    readBoaMissionReclamationWorkspace: async (
      request: BoaMissionReclamationCallableRequest,
    ): Promise<BoaMissionReclamationWorkspaceReply> => {
      const actorUid = requireSignedInUid(request.auth, 'Sign in before using the Boa mission procedure.');
      const sessionId = parseWorkspaceRequest(request.data);
      return dependencies.db.runTransaction(async (rawTransaction) => {
        const transaction = rawTransaction as Transaction;
        const sessionRef = dependencies.db.doc(`sessions/${sessionId}`);
        const session = requireDocument(await transaction.get(sessionRef), 'The live session');
        const actor = requireDocument(await transaction.get(
          dependencies.db.doc(`sessions/${sessionId}/players/${actorUid}`),
        ), 'The current player');
        const groupId = actor.get('fleetGroupId');
        if (typeof groupId !== 'string' || !GROUP_ID.test(groupId)) {
          throw new HttpsError('permission-denied', 'Choose a current fleet group before using Boa.');
        }
        const group = requireDocument(await transaction.get(
          dependencies.db.doc(`sessions/${sessionId}/fleetGroups/${groupId}`),
        ), 'The current fleet group');
        const context = requireBoaActor(session, actor, group, actorUid);
        // #649: the read-only workspace follows the Capybara Recycler console rule of #647.
        requireFleetPartAdmitted(await readFleetPartsWith(async (path) => {
          const read = await transaction.get(dependencies.db.collection(path));
          if (!isRecord(read) || !Array.isArray(read.docs)) {
            throw new HttpsError('failed-precondition', 'Fleet group authority is unavailable; refresh before continuing.');
          }
          return read as unknown as QuerySnapshot;
        }, sessionId, session), { playerUid: actorUid }, { shipIds: ['capybara'] }, FLEET_PART_CONSOLE_REFUSAL);
        const [navigation, opportunitiesRead, choicesRead, clearancesRead] = await Promise.all([
          transaction.get(dependencies.db.doc(`sessions/${sessionId}/serverState/navigation`)),
          transaction.get(dependencies.db.collection(`sessions/${sessionId}/missionOpportunities`)),
          boaChoices.readChoices(rawTransaction as BoaChoiceTransaction, sessionId),
          boaChoices.readClearances(rawTransaction as BoaChoiceTransaction, sessionId),
        ]);
        const navigationSnapshot = requireDocument(navigation, 'Current navigation');
        if (!navigationSnapshot.exists || !isRecord(navigationSnapshot.get('shipGalacticCoordinates'))) {
          fail('failed-precondition', 'Current navigation is unavailable. Refresh before choosing.');
        }
        const coordinates = navigationSnapshot.get('shipGalacticCoordinates') as Data;
        const opportunityDocs = requireQuery(opportunitiesRead).docs;
        if (!choicesRead || !clearancesRead) fail('failed-precondition', 'The mission opportunity workspace is unavailable.');
        // #620: the Recycler's own picks a fleet regroup cleared this cycle, with the reason. Parts of a
        // split fleet may not communicate (D7-S3): the lineage condition keeps the line inside the part
        // that holds that system. The coordinate condition only keeps it to the system Boa is at, so the
        // Recycler's own part also sees it only there; the facilitator's notice reports it either way.
        const lineage = new Set([context.groupId, ...groupLineage(context.group)]);
        const clearedChoices: BoaMissionReclamationClearedChoice[] = clearancesRead.flatMap((clearance) => {
          const definition = missionCardForCode(clearance.siteCode);
          return clearance.actorUid === actorUid && clearance.clearedCycle === context.cycle && definition &&
            lineage.has(clearance.groupId) && coordinates[context.hostShipId] === clearance.coordinate ? [{
            missionOpportunityId: clearance.opportunityId, siteName: definition.name, coordinate: clearance.coordinate,
            taskOpportunityId: clearance.taskOpportunityId, reason: clearance.reason,
          }] : [];
        });
        const choicesById = choicesRead;
        const recordedIds = new Set(opportunityDocs.filter(({ exists }) => exists).map(({ id }) => id));
        const lapsedChoices: BoaMissionReclamationLapsedChoice[] = [];
        const local = opportunityDocs.flatMap((opportunitySnapshot) => {
          if (!opportunitySnapshot.exists) return [];
          const opportunity = parseOpportunity(opportunitySnapshot, sessionId);
          const definition = missionCardForCode(opportunity.siteCode);
          if (!definition || opportunity.groupId !== context.groupId ||
              coordinates[context.hostShipId] !== opportunity.coordinate ||
              !context.groupVesselIds.some((vesselId) => coordinates[vesselId] === opportunity.coordinate)) return [];
          return [{ opportunity, definition }];
        });
        const started = await Promise.all(local.map(async ({ opportunity }) =>
          (await Promise.all([
            ...missionStartDocumentPaths(sessionId, opportunity.id),
            // #620 (D7-S2): a start by a part in this group's lineage holds the site, as at the deal.
            ...lineageMissionStartIds(opportunity, groupMissionHistory(context.group), context.cycle).map((id) =>
              missionStartDocumentPaths(sessionId, id)[0]),
          ].map(async (path) =>
            requireDocument(await transaction.get(dependencies.db.doc(path)), 'The mission-start record'))))
            .some(({ exists }) => exists)));
        const opportunities = local.flatMap(({ opportunity, definition }, index) => {
          const choice = choicesById.get(opportunity.id);
          // A choice lapses only inside the deal that starts its mission, so report it before the
          // started filter below; that filter applies only to what is offered.
          if (isRecord(choice) && choice.status === 'lapsed') {
            if (choice.actorUid === actorUid && choice.lapsedCycle === context.cycle &&
                typeof choice.opportunityTaskId === 'string' && LAPSE_REASONS.includes(choice.lapseReason as never)) {
              lapsedChoices.push({
                missionOpportunityId: opportunity.id, siteName: definition.name, coordinate: opportunity.coordinate,
                taskOpportunityId: choice.opportunityTaskId,
                reason: choice.lapseReason as BoaMissionReclamationLapseReason,
              });
            }
            return [];
          }
          // Offer only what the deal would accept: unstarted and not superseded by a later visit.
          if (started[index] || laterCycleMissionOpportunityIds(opportunity, context.cycle)
            .some((id) => recordedIds.has(id))) return [];
          const choiceRevision = !choice ? 0 : isRecord(choice) &&
            Number.isSafeInteger(choice.revision) && (choice.revision as number) >= 0 ? choice.revision as number : -1;
          if (choiceRevision < 0 || isRecord(choice) && choice.status === 'consumed') return [];
          return [{
            missionOpportunityId: opportunity.id,
            groupId: opportunity.groupId,
            chart: opportunity.chart,
            coordinate: opportunity.coordinate,
            siteCode: opportunity.siteCode,
            siteName: definition.name,
            sourceCycle: opportunity.sourceCycle,
            taskOpportunities: taskOpportunities(opportunity.siteCode),
            choiceRevision,
            ...(isRecord(choice) && choice.status === 'selected' && choice.actorUid === actorUid &&
              typeof choice.opportunityTaskId === 'string'
              ? { selectedTaskOpportunityId: choice.opportunityTaskId } : {}),
          }];
        });
        return {
          status: 'available', sessionId, actorUid, groupId: context.groupId,
          hostShipId: context.hostShipId, controlRevision: context.controlRevision,
          cycle: context.cycle, opportunities, lapsedChoices, clearedChoices,
        };
      });
    },

    chooseBoaMissionReclamationOpportunity: async (
      request: BoaMissionReclamationCallableRequest,
    ): Promise<BoaMissionReclamationChoiceReply> => chooseOpportunity(request),
  };
}

/** Choose one printed mission-card task for Boa's current fleet group, through the command-receipt module. */
export function createChooseBoaMissionReclamationOpportunityCallable(
  dependencies: BoaMissionReclamationCallableDependencies,
) {
  const boaChoices = createBoaChoiceStore(dependencies.db);
  return async (request: BoaMissionReclamationCallableRequest): Promise<BoaMissionReclamationChoiceReply> => {
    const actorUid = commandCallerUid(request.auth, 'Sign in before using the Boa mission procedure.');
    const command = parseChoiceCommand(request.data);
    const expectedFingerprint = fingerprint(actorUid, command);
    return dependencies.db.runTransaction(async (rawTransaction) => {
      const transaction = rawTransaction as Transaction;
      const sessionRef = dependencies.db.doc(`sessions/${command.sessionId}`);
      const missionOpportunityRef = dependencies.db.doc(
        missionOpportunityDocumentPath(command.sessionId, command.missionOpportunityId),
      );
      const [startPath, missionPath] = missionStartDocumentPaths(command.sessionId, command.missionOpportunityId);
      const actorRef = dependencies.db.doc(`sessions/${command.sessionId}/players/${actorUid}`);
      // Read up front without refusing anything: a retry replays before any check, as before.
      const [sessionRead, actorRead, opportunityRead, choiceRead, startRead, missionRead, navigationRead] =
        await Promise.all([
          transaction.get(sessionRef), transaction.get(actorRef), transaction.get(missionOpportunityRef),
          boaChoices.readChoice(rawTransaction as BoaChoiceTransaction, command.sessionId, command.missionOpportunityId),
          transaction.get(dependencies.db.doc(startPath)), transaction.get(dependencies.db.doc(missionPath)),
          transaction.get(dependencies.db.doc(`sessions/${command.sessionId}/serverState/navigation`)),
        ]);
      const rawGroupId = isRecord(actorRead) && typeof actorRead.get === 'function'
        ? (actorRead as unknown as BoaMissionReclamationCallableSnapshot).get('fleetGroupId') : undefined;
      const groupRead = typeof rawGroupId === 'string' && GROUP_ID.test(rawGroupId)
        ? await transaction.get(dependencies.db.doc(`sessions/${command.sessionId}/fleetGroups/${rawGroupId}`))
        : undefined;
      // #647: the fleet's parts, read up front and refusing nothing here, like the reads above.
      let fleetParts: Readonly<{ parts?: readonly FleetGroupRecord[]; refusal?: unknown }>;
      try {
        const session = isRecord(sessionRead) && typeof sessionRead.get === 'function'
          ? sessionRead as unknown as BoaMissionReclamationCallableSnapshot : undefined;
        fleetParts = { parts: session && await readFleetPartsWith(async (path) => {
          const read = await transaction.get(dependencies.db.collection(path));
          if (!isRecord(read) || !Array.isArray(read.docs)) {
            throw new HttpsError('failed-precondition', 'Fleet group authority is unavailable; refresh before continuing.');
          }
          return read as unknown as QuerySnapshot;
        }, command.sessionId, session) };
      } catch (refusal) {
        fleetParts = { refusal };
      }
      // The Recycler, Boa holder and fleet group rule, read once and refusing nothing
      // here: the module runs it after the receipt, as the declared after-receipt rule.
      let recycler: Readonly<{ context?: ActorContext; refusal?: unknown }> | undefined;
      const readRecycler = () => {
        if (!recycler) {
          try {
            const session = requireDocument(sessionRead, 'The live session');
            const actor = requireDocument(actorRead, 'The current player');
            const groupId = actor.get('fleetGroupId');
            if (typeof groupId !== 'string' || !GROUP_ID.test(groupId)) {
              throw new HttpsError('permission-denied', 'Choose a current fleet group before using Boa.');
            }
            const group = requireDocument(groupRead, 'The current fleet group');
            const context = requireBoaActor(session, actor, group, actorUid);
            // #647: the Capybara Recycler console works only from Capybara's part of a split fleet.
            if (fleetParts.refusal !== undefined) throw fleetParts.refusal;
            requireFleetPartAdmitted(fleetParts.parts, { playerUid: actorUid }, { shipIds: ['capybara'] },
              FLEET_PART_CONSOLE_REFUSAL);
            recycler = { context };
          } catch (refusal) {
            recycler = { refusal };
          }
        }
        return recycler;
      };
      const controlOrCycleChanged = (): never => fail(
        'failed-precondition', 'Boa control or mission cycle changed. Refresh before choosing again.',
      );
      const currentChoice = choiceRead;
      const currentChoiceRevision = currentChoice === undefined ? 0 : isRecord(currentChoice) &&
        currentChoice.status === 'selected' && Number.isSafeInteger(currentChoice.revision) &&
        (currentChoice.revision as number) > 0 ? currentChoice.revision as number : -1;
      const { outcome, reply } = await runCommandReceipt<BoaMissionReclamationChoiceReply>(
        rawTransaction as CommandReceiptTransaction, dependencies.db, {
          admission: {
            action: 'chooseBoaMissionReclamationOpportunity',
            // Any signed-in caller reaches the receipt: an exact retry replays after the
            // Recycler leaves, disconnects or the session closes, as it always has.
            actor: { uid: actorUid, now: new Date() },
            // Boa control and the mission cycle are compared first, then the selection. A
            // changed, consumed or malformed selection (read as -1) is refused, never stored.
            // The control revision and cycle are the Recycler's own: for a caller the
            // Recycler rule refuses there are none to compare, and that rule decides.
            revision: {
              expected: command.expectedControlRevision,
              get current() { return readRecycler().context?.controlRevision ?? command.expectedControlRevision; },
              stale: controlOrCycleChanged,
              fields: {
                expectedCycle: {
                  expected: command.expectedCycle,
                  get current() { return readRecycler().context?.cycle ?? command.expectedCycle; },
                  stale: controlOrCycleChanged,
                },
                expectedChoiceRevision: {
                  expected: command.expectedChoiceRevision,
                  current: currentChoiceRevision,
                  stale: (): never => fail(
                    'failed-precondition', 'The current Boa selection changed or has already been used. Refresh before choosing.',
                  ),
                },
              },
            },
            // The declared Recycler, Boa holder and fleet group rule, with its own refusal.
            authorizeAfterReceipt: () => {
              const { refusal } = readRecycler();
              if (refusal !== undefined) throw refusal;
            },
          },
          fingerprint: expectedFingerprint,
          label: 'Boa choice',
          createdAt: dependencies.serverTimestamp(),
          isReply: (value): value is BoaMissionReclamationChoiceReply => isChoiceReply(value, command.sessionId),
          receiptWrite: 'create',
          step: async (): Promise<CommandStepResult<BoaMissionReclamationChoiceReply>> => {
            const current = readRecycler().context!;
            const opportunitySnapshot = requireDocument(opportunityRead, 'The mission opportunity');
            if (!opportunitySnapshot.exists) fail('not-found', 'That mission opportunity is no longer available.');
            const opportunity = parseOpportunity(opportunitySnapshot, command.sessionId);
            if (opportunity.id !== command.missionOpportunityId || opportunity.groupId !== current.groupId ||
                opportunity.sourceCycle > current.cycle) {
              fail('failed-precondition', 'That mission opportunity is outside Boa’s current fleet group.');
            }
            missionAlreadyStarted(
              requireDocument(startRead, 'The mission-start receipt'), requireDocument(missionRead, 'The mission lifecycle'),
            );
            const later = await Promise.all(laterCycleMissionOpportunityIds(opportunity, current.cycle).map(async (id) =>
              requireDocument(await transaction.get(
                dependencies.db.doc(missionOpportunityDocumentPath(command.sessionId, id)),
              ), 'A later mission opportunity')));
            if (later.some(({ exists }) => exists)) {
              fail('failed-precondition', 'A later visit to this location supersedes that opportunity. Refresh the Boa workspace.');
            }
            // #620 (D7-S2): the deal refuses a site a part in this group's lineage already started.
            const lineageStarts = await Promise.all(lineageMissionStartIds(opportunity, groupMissionHistory(current.group), current.cycle)
              .map(async (id) => requireDocument(await transaction.get(
                dependencies.db.doc(missionStartDocumentPaths(command.sessionId, id)[0]),
              ), 'The mission-start receipt')));
            if (lineageStarts.some(({ exists }) => exists)) {
              fail('failed-precondition', 'This fleet already started that location’s away mission. Refresh the Boa workspace.');
            }
            const definition = missionCardForCode(opportunity.siteCode);
            const task = definition?.opportunities.find(({ id }) => id === command.taskOpportunityId);
            if (!task) fail('invalid-argument', 'Choose one printed mission-card task from this location.');
            const navigationSnapshot = requireDocument(navigationRead, 'Current navigation');
            const coordinates = navigationSnapshot.get('shipGalacticCoordinates');
            if (!navigationSnapshot.exists || !isRecord(coordinates) ||
                coordinates[current.hostShipId] !== opportunity.coordinate ||
                !current.groupVesselIds.some((vesselId) => coordinates[vesselId] === opportunity.coordinate)) {
              fail('failed-precondition', 'Boa’s fleet group is no longer at that mission location.');
            }
            if (currentChoice && isRecord(currentChoice) && currentChoice.actorUid !== actorUid &&
                currentChoice.status !== 'selected') {
              fail('failed-precondition', 'Refresh the existing Boa mission selection before changing it.');
            }
            const choiceRevision = currentChoiceRevision + 1;
            if (!Number.isSafeInteger(choiceRevision) || choiceRevision >= Number.MAX_SAFE_INTEGER) {
              fail('failed-precondition', 'The Boa selection revision is exhausted.');
            }
            // The choice store's documents are written by the module, with the receipt.
            const writes: CommandWrite[] = [];
            boaChoices.createChoice({
              set: (reference, fields) => writes.push({ kind: 'set', reference, fields }),
              update: (reference, fields) => writes.push({ kind: 'update', reference, fields }),
            }, {
              sessionId: command.sessionId, opportunity, actorUid, taskOpportunityId: task.id,
              controlRevision: current.controlRevision, revision: choiceRevision, requestId: command.requestId,
              timestamp: dependencies.serverTimestamp(),
            });
            return {
              kind: 'commit',
              reply: {
                status: 'committed', sessionId: command.sessionId, requestId: command.requestId,
                missionOpportunityId: opportunity.id, taskOpportunityId: task.id, choiceRevision,
              },
              writes,
            };
          },
        },
      );
      return outcome === 'replayed' ? { ...reply, status: 'replayed' } : reply;
    });
  };
}
