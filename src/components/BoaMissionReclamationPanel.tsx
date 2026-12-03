import { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import boa from '@/data/vessels/boa';
import { currentBoaReclamationStation } from '@/lib/boaReclamationStation';
import {
  captureSessionAuthority,
  hasFreshSessionAuthority,
  isCurrentSessionAuthority,
  type SessionAuthorityCheckpoint,
} from '@/lib/sessionMutationAuthority';
import {
  boaMissionReclamationChoiceAction,
  boaMissionReclamationWorkspaceRead,
  type BoaMissionReclamationChoiceCommand,
} from '@/lib/boaMissionReclamationService';
import { commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import {
  halvedBoaReclamationDifficulty,
  type BoaMissionReclamationClearReason,
  type BoaMissionReclamationLapseReason,
  type BoaMissionReclamationWorkspaceOpportunity,
  type BoaMissionReclamationWorkspaceReply,
} from '../../functions/src/boaMissionReclamationContract';

const LAPSE_EXPLANATIONS: Readonly<Record<BoaMissionReclamationLapseReason, string>> = {
  'recycler-not-on-mission': 'the Boa Recycler was not on the mission',
  'boa-control-changed': 'Boa control changed after the choice',
  'recycler-unavailable': 'the Boa Recycler was not active at the deal',
  'location-changed': 'the fleet location changed before the deal',
};
/**
 * #620: why a fleet regroup cleared a pre-deal choice, and what the fleet keeps at the system the
 * line names. The server shows the line only while Boa is with the part holding that system.
 */
const CLEAR_EXPLANATIONS: Readonly<Record<BoaMissionReclamationClearReason, (thisCycle: string) => string>> = {
  'kept-arrival-has-choice': (thisCycle) =>
    `ships regrouped there and the fleet keeps one away mission at this system${thisCycle}, which already has a Boa choice`,
  'site-mission-started': (thisCycle) =>
    `ships regrouped there and the fleet has already started this system’s away mission, so no second one is dealt${thisCycle}`,
};
/** An every-cycle site (Unstable Star and the like) has a cycle-scoped opportunity id. */
const EVERY_CYCLE_OPPORTUNITY = /-cycle-\d+$/;
import type { ShuttleControlEntry, ShuttleDocking } from '@/types/game';

interface Props {
  readonly control: ShuttleControlEntry;
  readonly docking?: ShuttleDocking | undefined;
}

function isCurrentBoaStation(
  session: NonNullable<ReturnType<typeof useSessionStore.getState>['session']>,
  me: NonNullable<ReturnType<typeof useSessionStore.getState>['me']>,
  control: ShuttleControlEntry,
  docking?: ShuttleDocking,
): boolean {
  const station = currentBoaReclamationStation(session, me);
  return station !== null && station.controlRevision === control.revision &&
    station.hostShipId === docking?.shipId && control.shuttleId === boa.id &&
    control.ownerRoleId === boa.captainRoleId && control.holderUid === me.uid;
}

function labelFor(opportunity: BoaMissionReclamationWorkspaceOpportunity): string {
  return `Review ${opportunity.siteName} mission tasks (cycle ${opportunity.sourceCycle})`;
}

export default function BoaMissionReclamationPanel({ control, docking }: Props) {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const connection = useSessionStore((state) => state.connection);
  const freshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const stationIsCurrent = !!session && !!me && isCurrentBoaStation(session, me, control, docking);
  const live = connection === 'live' && freshness === 'server' && hasFreshSessionAuthority();
  const identity = [session?.id, me?.uid, me?.role, me?.assignedRoleId, me?.fleetGroupId,
    control.holderUid, control.revision, docking?.shipId, session?.currentTurn, connection, freshness].join(':');
  const [loading, setLoading] = useState(false);
  const [workspace, setWorkspace] = useState<BoaMissionReclamationWorkspaceReply | null>(null);
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string | null>(null);
  const [draftTaskId, setDraftTaskId] = useState('');
  const [pending, setPending] = useState(false);
  /** The unconfirmed choice; the command module reuses its request id while its outcome is unknown. */
  const [pendingChoice, setPendingChoice] = useState<BoaMissionReclamationChoiceCommand | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const requestCheckpoint = useRef<SessionAuthorityCheckpoint | null>(null);
  const sequence = useRef(0);
  const commands = useCommandClient();

  useEffect(() => {
    const attempt = ++sequence.current;
    setWorkspace(null);
    setSelectedOpportunityId(null);
    setDraftTaskId('');
    setPendingChoice(null);
    setPending(false);
    setError('');
    setStatus('');
    if (!session || !me || !stationIsCurrent || !live) {
      setLoading(false);
      return;
    }
    const checkpoint = captureSessionAuthority(session.id, me.uid);
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint)) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void Promise.resolve().then(() => commands.read(boaMissionReclamationWorkspaceRead())).then((outcome) => {
      if (!active || attempt !== sequence.current || !isCurrentSessionAuthority(checkpoint)) return;
      if (outcome.kind === 'reply') setWorkspace(outcome.reply);
      else setError(outcome.error.message);
    }).catch(() => {
      // Only the client-side read builder throws: the Boa station moved before reading.
      if (active && attempt === sequence.current && isCurrentSessionAuthority(checkpoint)) {
        setError('Boa mission opportunities could not be refreshed.');
      }
    }).finally(() => {
      if (active && attempt === sequence.current) setLoading(false);
    });
    return () => { active = false; };
  }, [commands, identity, refreshVersion]);

  const stationReady = !!session && !!me && stationIsCurrent && live;
  const authorityReady = stationReady &&
    workspace?.sessionId === session.id && workspace.actorUid === me.uid &&
    workspace.groupId === me.fleetGroupId && workspace.hostShipId === docking?.shipId &&
    workspace.controlRevision === control.revision && workspace.cycle === session.currentTurn;
  const selectedOpportunity = workspace?.opportunities.find(({ missionOpportunityId }) =>
    missionOpportunityId === selectedOpportunityId);
  const selectedTask = selectedOpportunity?.taskOpportunities.find(({ id }) => id === draftTaskId);

  async function submitChoice(): Promise<void> {
    if (!authorityReady || !session || !me || !selectedOpportunity || !selectedTask || pending) return;
    const checkpoint = captureSessionAuthority(session.id, me.uid);
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint)) return;
    if (requestCheckpoint.current && isCurrentSessionAuthority(requestCheckpoint.current)) return;
    const command: BoaMissionReclamationChoiceCommand = pendingChoice ?? {
      missionOpportunityId: selectedOpportunity.missionOpportunityId,
      taskOpportunityId: selectedTask.id,
      expectedControlRevision: workspace.controlRevision,
      expectedChoiceRevision: selectedOpportunity.choiceRevision,
      expectedCycle: workspace.cycle,
    };
    if (pendingChoice && (pendingChoice.missionOpportunityId !== selectedOpportunity.missionOpportunityId ||
      pendingChoice.taskOpportunityId !== selectedTask.id)) return;
    requestCheckpoint.current = checkpoint;
    setPending(true);
    setError('');
    setStatus('');
    setPendingChoice(command);
    try {
      const outcome = await commands.send(boaMissionReclamationChoiceAction(command));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        if (isCurrentSessionAuthority(checkpoint)) {
          if (!commandOutcomeUnknown(outcome.error)) setPendingChoice(null);
          setError(outcome.error.message);
        }
        return;
      }
      const result = outcome.reply;
      if (!isCurrentSessionAuthority(checkpoint) || identity !== [
        useSessionStore.getState().session?.id,
        useSessionStore.getState().me?.uid,
        useSessionStore.getState().me?.role,
        useSessionStore.getState().me?.assignedRoleId,
        useSessionStore.getState().me?.fleetGroupId,
        useSessionStore.getState().session?.shuttleControl?.boa?.holderUid,
        useSessionStore.getState().session?.shuttleControl?.boa?.revision,
        useSessionStore.getState().session?.shuttleDockings?.find(({ shuttleId }) => shuttleId === 'boa')?.shipId,
        useSessionStore.getState().session?.currentTurn,
        useSessionStore.getState().connection,
        useSessionStore.getState().sessionSnapshotFreshness,
      ].join(':')) return;
      setWorkspace((current) => current ? ({ ...current, opportunities: current.opportunities.map((entry) =>
        entry.missionOpportunityId === result.missionOpportunityId
          ? { ...entry, choiceRevision: result.choiceRevision, selectedTaskOpportunityId: result.taskOpportunityId }
          : entry) }) : current);
      setStatus(result.status === 'replayed'
        ? `Boa’s ${result.taskOpportunityId} choice was already recorded before the initial deal.`
        : `Boa selected ${result.taskOpportunityId} for ${selectedOpportunity.siteName} before the initial deal.`);
      setPendingChoice(null);
    } catch {
      // Only the client-side action builder throws: the Boa station or cycle moved before sending.
      if (isCurrentSessionAuthority(checkpoint)) {
        setPendingChoice(null);
        setError('Boa changed stations or cycles. Refresh before choosing a mission task.');
      }
    } finally {
      if (requestCheckpoint.current === checkpoint) {
        requestCheckpoint.current = null;
        setPending(false);
      }
    }
  }

  return <section className="role-brief__rules boa-mission-reclamation" aria-label="Boa mission reclamation">
    <header>
      <p className="console-workspace__eyebrow">Capybara // pre-deal procedure</p>
      <h2>Boa mission reclamation</h2>
      <p>Choose one mission-card task for this fleet location before the facilitator deals the mission. A success replaces that task’s reward with one Scrap in Boa’s cargo and grants no critical bonus.</p>
    </header>
    {!stationIsCurrent && <p role="status">Only the current Boa Recycler at this station can use this procedure. Return to the Boa console after claiming the shuttle.</p>}
    {stationIsCurrent && !live && <p role="status">Reconnect to the live session before reading or changing the Boa mission choice.</p>}
    {stationReady && loading && <p role="status">Refreshing Boa’s current fleet mission opportunities…</p>}
    {stationReady && error && <p role="alert">{error}</p>}
    {stationReady && error && <button type="button" disabled={loading}
      onClick={() => setRefreshVersion((version) => version + 1)}>Refresh Boa mission opportunities</button>}
    {authorityReady && !loading && !error && workspace?.lapsedChoices.map((lapsed) =>
      <p role="status" key={`lapsed-${lapsed.missionOpportunityId}`}>
        Boa’s {lapsed.taskOpportunityId} choice for {lapsed.siteName} // {lapsed.coordinate} lapsed because {LAPSE_EXPLANATIONS[lapsed.reason]}. The mission was dealt without the Boa adjustment or Scrap replacement.
      </p>)}
    {authorityReady && !loading && !error && workspace?.clearedChoices?.map((cleared) =>
      <p role="status" key={`cleared-${cleared.missionOpportunityId}`}>
        Boa’s {cleared.taskOpportunityId} choice for {cleared.siteName} // {cleared.coordinate} was cleared because {CLEAR_EXPLANATIONS[cleared.reason](EVERY_CYCLE_OPPORTUNITY.test(cleared.missionOpportunityId) ? ' this cycle' : '')}.
      </p>)}
    {authorityReady && !loading && !error && workspace?.opportunities.length === 0 &&
      <p role="status">No unstarted mission-card opportunity is waiting at Boa’s current fleet location. Return after the group reaches a new system.</p>}
    {authorityReady && !loading && !error && workspace && workspace.opportunities.length > 0 && !selectedOpportunity && (
      <section aria-label="Current fleet mission locations">
        <ul>
          {workspace.opportunities.map((opportunity) => <li key={opportunity.missionOpportunityId}>
            <p>{opportunity.siteName} // {opportunity.coordinate} // Chart {opportunity.chart} // arrived cycle {opportunity.sourceCycle}</p>
            <button type="button" onClick={() => {
              setSelectedOpportunityId(opportunity.missionOpportunityId);
              setDraftTaskId(opportunity.selectedTaskOpportunityId ?? '');
              setError(''); setStatus('');
            }}>{labelFor(opportunity)}</button>
          </li>)}
        </ul>
      </section>
    )}
    {authorityReady && selectedOpportunity && (
      <section aria-label="Mission task selection">
        <p>{selectedOpportunity.siteName} // {selectedOpportunity.coordinate} // arrived cycle {selectedOpportunity.sourceCycle} // Select the printed mission-card task to modify.</p>
        <fieldset>
          <legend>Select a mission-card task</legend>
          {selectedOpportunity.taskOpportunities.map((task) => <label key={task.id}>
            <input type="radio" name="boa-mission-task" value={task.id} checked={draftTaskId === task.id}
              disabled={pending} onChange={() => { setDraftTaskId(task.id); setPendingChoice(null); setError(''); setStatus(''); }} />
            <span>{task.id} // {task.description}</span>
            {task.difficulty !== null && <small>Printed difficulty {task.difficulty}; Boa difficulty {halvedBoaReclamationDifficulty(task.difficulty)} (odd halves round up).</small>}
            {task.criticalThreshold !== null && <small>Critical threshold {task.criticalThreshold}; Boa grants no critical bonus.</small>}
          </label>)}
        </fieldset>
        <button type="button" onClick={() => void submitChoice()} disabled={!authorityReady || !selectedTask || pending}>
          {pending ? 'Recording Boa mission choice…' : pendingChoice
            ? 'Retry exact Boa mission choice' : `Apply Boa reclamation to ${draftTaskId || 'selected task'}`}
        </button>
        <button type="button" onClick={() => {
          setSelectedOpportunityId(null); setDraftTaskId(''); setError(''); setStatus('');
        }} disabled={pending}>Back to mission locations</button>
      </section>
    )}
    {status && <p role="status">{status}</p>}
  </section>;
}
