import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import { useCanReadLiveSession } from '@/lib/useCanReadLiveSession';
import { hasFreshSessionAuthority } from '@/lib/sessionMutationAuthority';
import { caughtErrorMessage, CommandFailure, commandOutcomeUnknown, expectReply } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import {
  createEndeavourResearchAttempt,
  endeavourResearchAction,
  endeavourResearchRetryAction,
  endeavourResearchWorkspaceRead,
  type EndeavourResearchAttempt,
  type EndeavourResearchFunding,
  type EndeavourResearchStaleReply,
  type EndeavourResearchWorkspace,
} from '@/lib/endeavourResearchService';
import type { ShuttleControlEntry } from '@/types/game';
import type { Player, WolfAgentDetectorReport, WolfAgentDetectorState } from '@/types/game';
import { wolfAgentDetectorTestAction } from '@/lib/wolfAgentDetectorService';
import {
  subscribeConnectedPlayers,
  subscribeMyWolfAgentDetectorReport,
  subscribeMyWolfAgentDetectorState,
} from '@/lib/firestore';
import EndeavourResearchChoices from './EndeavourResearchChoices';
import './EndeavourResearchPanel.css';
import EndeavourEcmDevicePanel from './EndeavourEcmDevicePanel';
import EndeavourScienceDevicePanel from './EndeavourScienceDevicePanel';
import { WolfAgentDetectorPanel } from './Pc09SpecialistPresenters';
import { fleetPauseNotice } from '@/lib/fleetPause';
import { sessionServerNow } from '@/lib/useServerClock';

const EndeavourFieldUpgradePanel = lazy(() => import('./EndeavourFieldUpgradePanel'));

function isCurrentScientistHolder(
  expectedSessionId: string,
  expectedUid: string,
  expectedControlRevision?: number,
  expectedCycle?: number,
): boolean {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.endeavour;
  return session?.id === expectedSessionId && session.phase === 'active' &&
    me?.uid === expectedUid && me.role === 'player' && me.activeConsoleRoleId === 'shepherd-scientist' &&
    session.activeRoleIds?.includes('shepherd-scientist') === true &&
    control?.ownerRoleId === 'shepherd-scientist' && control.holderUid === expectedUid &&
    (expectedControlRevision === undefined || control.revision === expectedControlRevision) &&
    (expectedCycle === undefined || session.currentTurn === expectedCycle);
}

function staleReplyMatchesCurrentSession(reply: EndeavourResearchStaleReply): boolean {
  const state = useSessionStore.getState();
  return state.connection === 'live' && state.sessionSnapshotFreshness === 'server' &&
    window.navigator.onLine && state.session?.id === reply.sessionId &&
    state.session.currentTurn === reply.current.cycle &&
    state.session.shuttleControl?.endeavour?.revision === reply.current.controlRevision;
}

/** Rejections that prove the server did not commit; after any other failure the exact request may be retried. */
function hasLiveTeamPhase(session: ReturnType<typeof useSessionStore.getState>['session'], workspace: EndeavourResearchWorkspace): boolean {
  if (!session || session.phase !== 'active' || session.currentTurn !== workspace.cycle) return false;
  const phase = session.turnPhase;
  const deadline = Date.parse(phase?.teamPhaseEndsAt ?? '');
  return Boolean(
    phase && phase.turn === workspace.cycle && phase.airspace.state === 'restricted' &&
    phase.timerPause === undefined && Number.isFinite(deadline) && sessionServerNow() < deadline,
  );
}

/** Shown for a failure that is neither client guard copy nor a normalised command failure. */
const RESEARCH_FALLBACK = 'The research choice could not be confirmed. Refresh and try again.';

export default function EndeavourResearchPanel({ control }: { readonly control: ShuttleControlEntry }) {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const connection = useSessionStore((state) => state.connection);
  const snapshotFreshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  // #682: a reload restores the session from cache, not live; the workspace is read once it is live.
  const canRead = useCanReadLiveSession();
  const [loadedWorkspace, setLoadedWorkspace] = useState<Readonly<{
    identityKey: string;
    value: EndeavourResearchWorkspace;
  }> | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<Readonly<{
    identityKey: string;
    funding: EndeavourResearchFunding;
  }> | null>(null);
  const [feedback, setFeedback] = useState<Readonly<{
    identityKey: string;
    notice: string;
    error: string;
  }> | null>(null);
  const [staleRecovery, setStaleRecovery] = useState<Readonly<{
    identityKey: string;
    attempt: EndeavourResearchAttempt;
    reply: EndeavourResearchStaleReply;
  }> | null>(null);
  const [pendingAttempt, setPendingAttempt] = useState<Readonly<{
    identityKey: string;
    attempt: EndeavourResearchAttempt;
  }> | null>(null);
  const [detectorPlayers, setDetectorPlayers] = useState<Readonly<{
    identityKey: string; value: readonly Player[];
  }> | null>(null);
  const [detectorState, setDetectorState] = useState<Readonly<{
    identityKey: string; value: WolfAgentDetectorState | null;
  }> | null>(null);
  const [detectorReport, setDetectorReport] = useState<Readonly<{
    identityKey: string; value: WolfAgentDetectorReport | null;
  }> | null>(null);
  // #679 round 13: the detector test whose outcome is unknown; the server replays it exactly.
  const [detectorUnknown, setDetectorUnknown] = useState<Readonly<{
    targetUid: string; revision: number;
  }> | null>(null);
  const requestGeneration = useRef(0);
  const commands = useCommandClient();
  const sessionId = session?.id;
  const uid = me?.uid;
  const identityKey = sessionId && uid ? JSON.stringify([sessionId, uid]) : null;
  // Rules end the detector listeners while the member is expired; they reopen on each accepted resume.
  const resumeGeneration = useResumeGeneration();
  const workspace = loadedWorkspace?.identityKey === identityKey ? loadedWorkspace.value : null;
  const notice = feedback?.identityKey === identityKey ? feedback.notice : '';
  const error = feedback?.identityKey === identityKey ? feedback.error : '';
  const busyFunding = busyAction?.identityKey === identityKey ? busyAction.funding : null;
  const activeStaleRecovery = staleRecovery?.identityKey === identityKey &&
    session?.currentTurn === staleRecovery.reply.current.cycle &&
    session.shuttleControl?.endeavour?.revision === staleRecovery.reply.current.controlRevision
    ? staleRecovery
    : null;
  const activePendingAttempt = pendingAttempt?.identityKey === identityKey ? pendingAttempt : null;
  const entitled = Boolean(
    session?.phase === 'active' && me?.role === 'player' &&
    me.activeConsoleRoleId === 'shepherd-scientist' &&
    session.activeRoleIds?.includes('shepherd-scientist') &&
    control.shuttleId === 'endeavour' && control.ownerRoleId === 'shepherd-scientist' &&
    control.holderUid === me.uid,
  );

  const reload = useCallback(async (): Promise<EndeavourResearchWorkspace | null> => {
    if (!entitled || !sessionId || !uid || !identityKey || !isCurrentScientistHolder(sessionId, uid)) return null;
    // Not live: nothing is sent; the panel says it is waiting and reads once the session is live (#682).
    if (!hasFreshSessionAuthority()) return null;
    const generation = ++requestGeneration.current;
    setLoading(true);
    try {
      let spec;
      try {
        spec = endeavourResearchWorkspaceRead();
      } catch (guard) {
        setFeedback({ identityKey, notice: '', error: caughtErrorMessage(guard, RESEARCH_FALLBACK) });
        return null;
      }
      const outcome = await commands.read(spec);
      if (generation !== requestGeneration.current || !isCurrentScientistHolder(sessionId, uid)) return null;
      if (outcome.kind === 'error') {
        setFeedback({ identityKey, notice: '', error: outcome.error.message });
        return null;
      }
      const next = outcome.reply;
      setLoadedWorkspace({ identityKey, value: next });
      setFeedback((current) => ({
        identityKey,
        notice: current?.identityKey === identityKey ? current.notice : '',
        error: '',
      }));
      setSelectedTrackId((current) => {
        const choices = new Set(next.cadence.choices.map((choice) => choice.trackId));
        return next.tracks.some((track) => track.trackId === current && !track.complete && !choices.has(track.trackId))
          ? current
          : next.tracks.find((track) => !track.complete && !choices.has(track.trackId))?.trackId ?? '';
      });
      return next;
    } finally {
      if (generation === requestGeneration.current && isCurrentScientistHolder(sessionId, uid)) setLoading(false);
    }
  }, [commands, entitled, identityKey, sessionId, uid]);

  useEffect(() => {
    if (!entitled) {
      requestGeneration.current += 1;
      setLoadedWorkspace(null);
      setFeedback(null);
      setStaleRecovery(null);
      setPendingAttempt(null);
      setBusyAction(null);
      return;
    }
    return () => { requestGeneration.current += 1; };
  }, [entitled, reload]);

  // Reads on mount, and again each time the session is live after it was not (#682).
  useEffect(() => {
    if (entitled && canRead) void reload();
  }, [canRead, entitled, reload]);

  useEffect(() => {
    if (!entitled || !sessionId || !uid || !identityKey) {
      setDetectorPlayers(null);
      setDetectorState(null);
      setDetectorReport(null);
      return;
    }
    let active = true;
    const stops: Array<() => void> = [];
    stops.push(subscribeConnectedPlayers(sessionId, (players) => {
      if (active) setDetectorPlayers({ identityKey, value: players });
    }));
    stops.push(subscribeMyWolfAgentDetectorState(sessionId, uid, (value) => {
      if (active) setDetectorState({ identityKey, value });
    }));
    stops.push(subscribeMyWolfAgentDetectorReport(sessionId, uid, (value) => {
      if (active) setDetectorReport({ identityKey, value });
    }));
    return () => {
      active = false;
      stops.forEach((stop) => stop());
    };
  }, [entitled, identityKey, resumeGeneration, sessionId, uid]);

  useEffect(() => {
    if (!staleRecovery || staleRecovery.identityKey !== identityKey || !sessionId ||
        connection !== 'live' || snapshotFreshness !== 'server' || !window.navigator.onLine) return;
    const reply = staleRecovery.reply;
    if (session?.id === reply.sessionId && session.currentTurn === reply.current.cycle &&
        session.shuttleControl?.endeavour?.revision === reply.current.controlRevision) return;
    setStaleRecovery(null);
    setFeedback({
      identityKey,
      notice: 'Research state changed again before this response arrived. Refresh the current Scientist workspace before choosing.',
      error: '',
    });
    void reload();
  }, [connection, identityKey, reload, session, sessionId, snapshotFreshness, staleRecovery]);

  if (!entitled) return null;

  const currentSession = session;
  const currentDetectorState = detectorState?.identityKey === identityKey ? detectorState.value : null;
  const currentDetectorReport = detectorReport?.identityKey === identityKey ? detectorReport.value : null;
  const currentDetectorPlayers = detectorPlayers?.identityKey === identityKey ? detectorPlayers.value : [];
  const currentCycle = typeof session?.currentTurn === 'number' ? session.currentTurn : null;
  const chosenTracks = new Set(workspace?.cadence.choices.map((choice) => choice.trackId) ?? []);
  const standardUsed = workspace?.cadence.choices.filter((choice) => choice.funding === 'standard').length ?? 0;
  const oreUsed = workspace?.cadence.choices.filter((choice) => choice.funding === 'shepherd-ore').length ?? 0;
  const selectedTrack = workspace?.tracks.find((track) => track.trackId === selectedTrackId &&
    !track.complete && !chosenTracks.has(track.trackId));
  const liveTeamPhase = Boolean(workspace && hasLiveTeamPhase(currentSession, workspace));
  const liveControl = currentSession?.shuttleControl?.endeavour;
  const staleTrack = activeStaleRecovery && workspace?.tracks.find((track) =>
    track.trackId === activeStaleRecovery.reply.trackId);
  const staleTrackAvailable = Boolean(staleTrack && !staleTrack.complete &&
    !workspace?.cadence.choices.some((choice) => choice.trackId === staleTrack.trackId));
  const staleFundingAvailable = activeStaleRecovery?.reply.funding === 'standard'
    ? standardUsed < 3
    : activeStaleRecovery?.reply.funding === 'shepherd-ore'
      ? oreUsed < 2 && (workspace?.shepherdOre ?? 0) >= 5
      : false;
  const staleRevisionObserved = Boolean(activeStaleRecovery && workspace &&
    workspace.sessionId === activeStaleRecovery.reply.sessionId &&
    workspace.cycle === activeStaleRecovery.reply.current.cycle &&
    workspace.researchRevision >= activeStaleRecovery.reply.current.researchRevision);
  const staleAuthorityCurrent = Boolean(activeStaleRecovery && connection === 'live' &&
    snapshotFreshness === 'server' && window.navigator.onLine &&
    currentSession?.currentTurn === activeStaleRecovery.reply.current.cycle &&
    liveControl?.revision === activeStaleRecovery.reply.current.controlRevision &&
    isCurrentScientistHolder(
      activeStaleRecovery.reply.sessionId,
      uid ?? '',
      activeStaleRecovery.reply.current.controlRevision,
      activeStaleRecovery.reply.current.cycle,
    ));
  const canRetryStale = Boolean(activeStaleRecovery && staleRevisionObserved && staleAuthorityCurrent &&
    liveTeamPhase && staleTrackAvailable && staleFundingAvailable &&
    selectedTrackId === activeStaleRecovery.reply.trackId && loading === false && busyFunding === null &&
    activePendingAttempt === null);
  const staleBlocksNewChoice = Boolean(activeStaleRecovery &&
    selectedTrackId === activeStaleRecovery.reply.trackId);

  async function submitAttempt(
    attempt: EndeavourResearchAttempt,
    trackName: string,
    exactRetry = false,
  ): Promise<void> {
    if (!identityKey || !sessionId || !uid || busyFunding !== null) return;
    let spec;
    try {
      spec = exactRetry ? endeavourResearchRetryAction(attempt) : endeavourResearchAction(attempt);
    } catch (guard) {
      setFeedback({ identityKey, notice: '', error: caughtErrorMessage(guard, RESEARCH_FALLBACK) });
      return;
    }
    setBusyAction({ identityKey, funding: attempt.funding });
    setFeedback({ identityKey, notice: '', error: '' });
    try {
      const outcome = await commands.send(spec);
      if (outcome.kind === 'dropped' || !isCurrentScientistHolder(sessionId, uid)) return;
      if (outcome.kind === 'error') {
        const mayRetryExactRequest = commandOutcomeUnknown(outcome.error);
        setPendingAttempt(mayRetryExactRequest ? { identityKey, attempt } : null);
        setFeedback({ identityKey, notice: '', error: outcome.error.message });
        await reload();
        if (mayRetryExactRequest && isCurrentScientistHolder(sessionId, uid)) {
          setFeedback({
            identityKey, notice: '',
            error: `${outcome.error.message} This request may have committed; retry the same request to confirm it.`,
          });
        }
        return;
      }
      const result = outcome.reply;
      setPendingAttempt(null);
      if (result.status === 'stale') {
        if (!staleReplyMatchesCurrentSession(result)) {
          setStaleRecovery(null);
          setFeedback({
            identityKey,
            notice: 'Research state changed again before this response arrived. Refresh the current Scientist workspace before choosing.',
            error: '',
          });
          await reload();
          return;
        }
        setStaleRecovery({ identityKey, attempt, reply: result });
        await reload();
      } else {
        setStaleRecovery(null);
        setFeedback({
          identityKey,
          notice: result.status === 'replayed'
            ? `${trackName} research request was confirmed.`
            : `${trackName} advanced one research box.`,
          error: '',
        });
        await reload();
      }
    } finally {
      setBusyAction((current) => current?.identityKey === identityKey ? null : current);
    }
  }

  async function resolveChoice(funding: EndeavourResearchFunding): Promise<void> {
    if (!workspace || !selectedTrack || !liveTeamPhase || busyFunding !== null || activePendingAttempt ||
        staleBlocksNewChoice || !identityKey) return;
    try {
      await submitAttempt(createEndeavourResearchAttempt({
        workspace, trackId: selectedTrack.trackId, funding,
      }), selectedTrack.name);
    } catch (guard) {
      setFeedback({ identityKey, notice: '', error: caughtErrorMessage(guard, RESEARCH_FALLBACK) });
    }
  }

  async function retrySameRequest(): Promise<void> {
    if (!activePendingAttempt) return;
    const trackName = workspace?.tracks.find((track) => track.trackId === activePendingAttempt.attempt.trackId)?.name ?? 'Research';
    await submitAttempt(activePendingAttempt.attempt, trackName, true);
  }

  async function retryWithCurrentRevision(): Promise<void> {
    if (!canRetryStale || !activeStaleRecovery || !workspace || !staleTrack) return;
    try {
      const attempt = createEndeavourResearchAttempt({
        workspace,
        trackId: activeStaleRecovery.reply.trackId,
        funding: activeStaleRecovery.reply.funding,
      });
      setStaleRecovery(null);
      await submitAttempt(attempt, staleTrack.name);
    } catch (guard) {
      if (identityKey) setFeedback({ identityKey, notice: '', error: caughtErrorMessage(guard, RESEARCH_FALLBACK) });
    }
  }

  return <>
    <EndeavourResearchChoices
      workspace={workspace}
      selectedTrackId={selectedTrackId}
      liveTeamPhase={liveTeamPhase}
      loading={loading}
      busyFunding={busyFunding}
      pendingAttempt={activePendingAttempt !== null}
      staleBlocksNewChoice={staleBlocksNewChoice}
      notice={notice}
      error={error}
      waitingForLive={!canRead}
      onSelectTrack={(trackId) => {
        setSelectedTrackId(trackId);
        setStaleRecovery(null);
        setFeedback({ identityKey: identityKey!, notice: '', error: '' });
      }}
      onAdvance={(funding) => void resolveChoice(funding)}
      onRefresh={() => void reload()}
      alerts={<>
        {activeStaleRecovery && <div className="console-workspace__status" aria-label="Stale research recovery">
        <p role="status">Research changed while this choice was being checked.</p>
        {!staleRevisionObserved && <p>Waiting for the live Scientist workspace to reach the current research revision.</p>}
        {staleRevisionObserved && !staleTrackAvailable &&
          <p>This track is no longer available. Choose another available track to make a new choice.</p>}
        {staleRevisionObserved && staleTrackAvailable && !staleFundingAvailable &&
          <p>The original research choice is no longer eligible.</p>}
        {staleRevisionObserved && staleTrackAvailable && !staleAuthorityCurrent &&
          <p>Reconnect to the current Scientist authority before retrying.</p>}
        <button type="button" className="cic-action-button" disabled={!canRetryStale}
          onClick={() => void retryWithCurrentRevision()}>
          Retry choice with current revisions
        </button>
        </div>}
        {activePendingAttempt && <div className="console-workspace__status" aria-label="Unconfirmed research request">
        <p role="status">The research response was uncertain. Retry the same request to confirm its outcome.</p>
        <button type="button" className="cic-action-button" disabled={busyFunding !== null || loading}
          onClick={() => void retrySameRequest()}>
          Retry same research request
        </button>
        </div>}
      </>}
    />
    {workspace?.scienceDevices && <EndeavourScienceDevicePanel
      workspace={workspace}
      liveTeamPhase={liveTeamPhase}
      onRefresh={reload}
    />}
    {workspace?.scienceDevices?.ecmBuilt && <EndeavourEcmDevicePanel control={control} />}
    {workspace?.scienceDevices?.detectorBuilt &&
      workspace.tracks.some((track) => track.trackId === 'wolf-agent-detector' && track.complete) &&
      currentDetectorState && currentCycle !== null && uid && <WolfAgentDetectorPanel
      cycle={currentCycle}
      testsUsed={currentDetectorState.cycle === currentCycle ? currentDetectorState.testsUsed : 0}
      targets={currentDetectorPlayers.flatMap((player) =>
        player.uid !== uid && player.role === 'player' && player.replacementStatus == null
          ? [{ uid: player.uid, label: player.displayName }]
          : [])}
      report={currentDetectorReport && currentDetectorReport.cycle === currentCycle ? {
        targetLabel: currentDetectorReport.targetDisplayName,
        reportedLoyalty: currentDetectorReport.reportedWolf ? 'wolf' : 'loyal',
        cycle: currentDetectorReport.cycle,
      } : null}
      fleetPause={fleetPauseNotice(session)}
      exactRetryTargetUid={detectorUnknown && detectorUnknown.revision === currentDetectorState.revision
        ? detectorUnknown.targetUid : undefined}
      onTest={async (targetUid) => {
        // The presenter shows its own static copy for any failure, never the server text.
        const revision = currentDetectorState.revision;
        try {
          await expectReply(commands.send(wolfAgentDetectorTestAction(targetUid, revision)));
          setDetectorUnknown(null);
        } catch (cause) {
          // #679 round 13: only an unknown outcome keeps the exact request open during a pause.
          setDetectorUnknown(cause instanceof CommandFailure && commandOutcomeUnknown(cause.error)
            ? { targetUid, revision } : null);
          throw cause;
        }
      }}
    />}
    {workspace && <Suspense fallback={<p className="console-workspace__status" role="status">
      Loading Endeavour field-upgrade controls…
    </p>}>
      <EndeavourFieldUpgradePanel
        control={control}
        workspace={workspace}
        purchaseState={{
          status: 'ready',
          sessionId: workspace.sessionId,
          cycle: workspace.cycle,
          researchRevision: workspace.researchRevision,
          upgradeRevision: workspace.fieldUpgradeState.upgradeRevision,
          targetsUsedThisCycle: workspace.fieldUpgradeState.targetsUsedThisCycle,
        }}
        onRefresh={reload}
      />
    </Suspense>}
  </>;
}
