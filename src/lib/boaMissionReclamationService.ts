import type { ActionSpec, ReadSpec } from './commandClient';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import { currentBoaReclamationStation } from './boaReclamationStation';
import type {
  BoaMissionReclamationChoiceReply,
  BoaMissionReclamationClearReason,
  BoaMissionReclamationLapseReason,
  BoaMissionReclamationWorkspaceReply,
} from '../../functions/src/boaMissionReclamationContract';

/** One Boa pre-deal task choice; the command module adds the session and request id. */
export interface BoaMissionReclamationChoiceCommand {
  readonly missionOpportunityId: string;
  readonly taskOpportunityId: string;
  readonly expectedControlRevision: number;
  readonly expectedChoiceRevision: number;
  readonly expectedCycle: number;
}

const ID = /^[\w-]{1,128}$/;
const LAPSE_REASONS: readonly BoaMissionReclamationLapseReason[] = [
  'boa-control-changed', 'recycler-unavailable', 'recycler-not-on-mission', 'location-changed',
];
const CLEAR_REASONS: readonly BoaMissionReclamationClearReason[] = ['kept-arrival-has-choice', 'site-mission-started'];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** The shared Boa station predicate plus a numbered cycle and live server authority. */
function currentBoaHolder(sessionId: string, uid: string): Readonly<{
  controlRevision: number; cycle: number; hostShipId: string;
}> {
  const { session, me } = useSessionStore.getState();
  const station = session && me ? currentBoaReclamationStation(session, me) : null;
  if (!hasFreshSessionAuthority() || !session || !me || !station || session.id !== sessionId ||
      me.sessionId !== sessionId || me.uid !== uid ||
      !Number.isSafeInteger(session.currentTurn) || (session.currentTurn as number) < 1) {
    throw new Error('The current Boa Recycler station is unavailable. Return to the Boa console and refresh.');
  }
  return {
    controlRevision: station.controlRevision, cycle: session.currentTurn as number, hostShipId: station.hostShipId,
  };
}

function parseWorkspace(value: unknown, expected: Readonly<{
  sessionId: string; actorUid: string; groupId: string; hostShipId: string; controlRevision: number; cycle: number;
}>): BoaMissionReclamationWorkspaceReply {
  if (!isRecord(value) || value.status !== 'available' || value.sessionId !== expected.sessionId ||
      value.actorUid !== expected.actorUid || value.groupId !== expected.groupId ||
      value.hostShipId !== expected.hostShipId || value.controlRevision !== expected.controlRevision ||
      value.cycle !== expected.cycle || !Array.isArray(value.opportunities)) {
    throw new Error('The Boa mission workspace changed. Refresh before making a choice.');
  }
  const opportunities = value.opportunities.map((raw) => {
    if (!isRecord(raw) || !ID.test(String(raw.missionOpportunityId)) || raw.groupId !== expected.groupId ||
        !['A', 'B', 'C'].includes(String(raw.chart)) || !/^\d{4}$/.test(String(raw.coordinate)) ||
        !/^[A-M]$/.test(String(raw.siteCode)) || typeof raw.siteName !== 'string' || raw.siteName.length === 0 ||
        !Number.isSafeInteger(raw.sourceCycle) || (raw.sourceCycle as number) < 1 ||
        !isCount(raw.choiceRevision) || !Array.isArray(raw.taskOpportunities)) {
      throw new Error('The Boa mission workspace contains invalid task information. Refresh before choosing.');
    }
    const tasks = raw.taskOpportunities.map((task) => {
      if (!isRecord(task) || !/^[A-M]-\d+$/.test(String(task.id)) || typeof task.description !== 'string' ||
          task.description.length === 0 ||
          task.difficulty !== null && !Number.isSafeInteger(task.difficulty) ||
          task.criticalThreshold !== null && !Number.isSafeInteger(task.criticalThreshold)) {
        throw new Error('The printed mission task list is malformed. Refresh Boa before choosing.');
      }
      return { id: task.id as string, description: task.description,
        difficulty: task.difficulty as number | null,
        criticalThreshold: task.criticalThreshold as number | null };
    });
    const selectedTaskOpportunityId = raw.selectedTaskOpportunityId;
    if (selectedTaskOpportunityId !== undefined &&
        (typeof selectedTaskOpportunityId !== 'string' || !tasks.some(({ id }) => id === selectedTaskOpportunityId))) {
      throw new Error('The saved Boa mission choice is unavailable. Refresh before choosing.');
    }
    return {
      missionOpportunityId: raw.missionOpportunityId as string,
      groupId: raw.groupId,
      chart: raw.chart as string,
      coordinate: raw.coordinate as string,
      siteCode: raw.siteCode as string,
      siteName: raw.siteName,
      sourceCycle: raw.sourceCycle as number,
      taskOpportunities: tasks,
      choiceRevision: raw.choiceRevision as number,
      ...(selectedTaskOpportunityId === undefined ? {} : { selectedTaskOpportunityId }),
    };
  });
  if (new Set(opportunities.map(({ missionOpportunityId }) => missionOpportunityId)).size !== opportunities.length) {
    throw new Error('The Boa mission workspace repeats an opportunity. Refresh before choosing.');
  }
  if (!Array.isArray(value.lapsedChoices)) {
    throw new Error('The Boa mission workspace changed. Refresh before making a choice.');
  }
  const lapsedChoices = value.lapsedChoices.map((raw) => {
    if (!isRecord(raw) || !ID.test(String(raw.missionOpportunityId)) || typeof raw.siteName !== 'string' ||
        raw.siteName.length === 0 || !/^\d{4}$/.test(String(raw.coordinate)) ||
        !/^[A-M]-\d+$/.test(String(raw.taskOpportunityId)) || !LAPSE_REASONS.includes(raw.reason as never)) {
      throw new Error('A lapsed Boa mission choice is malformed. Refresh the Boa workspace.');
    }
    return {
      missionOpportunityId: raw.missionOpportunityId as string, siteName: raw.siteName,
      coordinate: raw.coordinate as string, taskOpportunityId: raw.taskOpportunityId as string,
      reason: raw.reason as BoaMissionReclamationLapseReason,
    };
  });
  // #620: absent from servers before the regroup clearance line.
  if (value.clearedChoices !== undefined && !Array.isArray(value.clearedChoices)) {
    throw new Error('The Boa mission workspace changed. Refresh before making a choice.');
  }
  const clearedChoices = (value.clearedChoices ?? []).map((raw: unknown) => {
    if (!isRecord(raw) || !ID.test(String(raw.missionOpportunityId)) || typeof raw.siteName !== 'string' ||
        raw.siteName.length === 0 || !/^\d{4}$/.test(String(raw.coordinate)) ||
        !/^[A-M]-\d+$/.test(String(raw.taskOpportunityId)) || !CLEAR_REASONS.includes(raw.reason as never)) {
      throw new Error('A cleared Boa mission choice is malformed. Refresh the Boa workspace.');
    }
    return {
      missionOpportunityId: raw.missionOpportunityId as string, siteName: raw.siteName,
      coordinate: raw.coordinate as string, taskOpportunityId: raw.taskOpportunityId as string,
      reason: raw.reason as BoaMissionReclamationClearReason,
    };
  });
  return { status: 'available', sessionId: expected.sessionId, actorUid: expected.actorUid,
    groupId: expected.groupId, hostShipId: expected.hostShipId, controlRevision: expected.controlRevision,
    cycle: expected.cycle, opportunities, lapsedChoices, clearedChoices };
}

/** The workspace binds to the Boa station that read it; a station that moved while loading is refused. */
export function boaMissionReclamationWorkspaceRead(): ReadSpec<BoaMissionReclamationWorkspaceReply> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me || typeof me.fleetGroupId !== 'string') {
    throw new Error('Reconnect to the current fleet before reading Boa mission opportunities.');
  }
  const { controlRevision, cycle, hostShipId } = currentBoaHolder(session.id, me.uid);
  const binding = {
    sessionId: session.id, actorUid: me.uid, groupId: me.fleetGroupId, hostShipId, controlRevision, cycle,
  };
  return {
    callable: 'readBoaMissionReclamationWorkspace',
    parseReply: (data, request) => {
      try {
        const live = currentBoaHolder(binding.sessionId, binding.actorUid);
        return request.sessionId === binding.sessionId &&
          useSessionStore.getState().me?.fleetGroupId === binding.groupId &&
          live.controlRevision === binding.controlRevision && live.cycle === binding.cycle &&
          live.hostShipId === binding.hostShipId ? parseWorkspace(data, binding) : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * One Boa pre-deal task choice, sent through the command module. It refuses a
 * choice for a station or cycle that has moved, and accepts only the receipt
 * for this request while the same Recycler still holds Boa.
 */
export function boaMissionReclamationChoiceAction(
  command: BoaMissionReclamationChoiceCommand,
): ActionSpec<BoaMissionReclamationChoiceReply> {
  const { session, me } = useSessionStore.getState();
  if (!session || !me) throw new Error('Reconnect before choosing a Boa mission task.');
  const { controlRevision, cycle } = currentBoaHolder(session.id, me.uid);
  if (!ID.test(command.missionOpportunityId) || !/^[A-M]-\d+$/.test(command.taskOpportunityId) ||
      !isCount(command.expectedControlRevision) || !isCount(command.expectedChoiceRevision) ||
      !Number.isSafeInteger(command.expectedCycle) || command.expectedCycle < 1 ||
      command.expectedControlRevision !== controlRevision || command.expectedCycle !== cycle) {
    throw new Error('Boa changed stations or cycles. Refresh before choosing a mission task.');
  }
  const payload = {
    missionOpportunityId: command.missionOpportunityId,
    taskOpportunityId: command.taskOpportunityId,
    expectedControlRevision: command.expectedControlRevision,
    expectedChoiceRevision: command.expectedChoiceRevision,
    expectedCycle: command.expectedCycle,
  };
  const uid = me.uid;
  return {
    callable: 'chooseBoaMissionReclamationOpportunity',
    payload,
    // The same task choice against the same revisions is one command, retried with one request id.
    retryIdentity: JSON.stringify([
      payload.missionOpportunityId, payload.taskOpportunityId, payload.expectedControlRevision,
      payload.expectedChoiceRevision, payload.expectedCycle,
    ]),
    parseReply: (value, request) => {
      try {
        currentBoaHolder(request.sessionId, uid);
      } catch {
        return undefined;
      }
      return isRecord(value) && (value.status === 'committed' || value.status === 'replayed') &&
        value.sessionId === request.sessionId && value.requestId === request.requestId &&
        value.missionOpportunityId === command.missionOpportunityId &&
        value.taskOpportunityId === command.taskOpportunityId &&
        value.choiceRevision === command.expectedChoiceRevision + 1
        ? value as unknown as BoaMissionReclamationChoiceReply : undefined;
    },
  };
}
