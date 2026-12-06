import { useCallback, useEffect, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import GorgoneionMissionSupportPanel from './GorgoneionMissionSupportPanel';
import type { ReadResult } from '@/lib/commandClient';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import type { NormalizedCommandError } from '@/lib/commandErrors';
import { useCommandClient } from '@/lib/commandClientContext';
import { fleetPauseNotice } from '@/lib/fleetPause';
import {
  confirmGorgoneionMissionSupportProjection,
  gorgoneionMissionSupportAction,
  gorgoneionMissionSupportRead,
  hasCurrentGorgoneionMissionSupportAuthority,
  subscribeGorgoneionMissionSupportProjection,
  type GorgoneionMissionSupportProjection,
} from '@/lib/gorgoneionMissionSupportService';

function sameProjection(
  left: GorgoneionMissionSupportProjection,
  right: GorgoneionMissionSupportProjection,
): boolean {
  return left.sessionId === right.sessionId && left.actorUid === right.actorUid &&
    left.hostShipId === right.hostShipId && left.dockingRevision === right.dockingRevision &&
    left.dealtCount === right.dealtCount &&
    left.cardIds.length === right.cardIds.length &&
    left.cardIds.every((cardId, index) => cardId === right.cardIds[index]);
}

const READ_UNAVAILABLE = 'Mission support is unavailable. Confirm the current docking and reconnect before trying again.';

export default function GorgoneionMissionSupportWorkspace() {
  const commands = useCommandClient();
  const sessionId = useSessionStore((state) => state.session?.id ?? null);
  const phase = useSessionStore((state) => state.session?.phase ?? null);
  const hostShipId = useSessionStore((state) => state.session?.smallShipStates?.gorgoneion?.hostShipId ?? null);
  const dockingRevision = useSessionStore((state) => state.session?.smallShipStates?.gorgoneion?.dockingRevision ?? null);
  const hostIsActive = useSessionStore((state) => Boolean(
    state.session?.smallShipStates?.gorgoneion?.hostShipId &&
    state.session.activeVesselIds?.includes(state.session.smallShipStates.gorgoneion.hostShipId),
  ));
  const uid = useSessionStore((state) => state.me?.uid ?? null);
  const meSessionId = useSessionStore((state) => state.me?.sessionId ?? null);
  const role = useSessionStore((state) => state.me?.role ?? null);
  const replacementRoleId = useSessionStore((state) => state.me?.replacementRoleId ?? null);
  const replacementStatus = useSessionStore((state) => state.me?.replacementStatus ?? null);
  const activeConsoleRoleId = useSessionStore((state) => state.me?.activeConsoleRoleId ?? null);
  const seatId = useSessionStore((state) => state.me?.seatId ?? null);
  const connection = useSessionStore((state) => state.connection);
  const freshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const [online, setOnline] = useState(() => window.navigator.onLine);
  const [projection, setProjection] = useState<GorgoneionMissionSupportProjection | null>(null);
  const [topCardIds, setTopCardIds] = useState<readonly string[]>([]);
  const [bottomCardIds, setBottomCardIds] = useState<readonly string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // #679 round 13: the partition whose apply has an unknown outcome. The server replays that exact
  // request during a pursuit emergency, so only it stays open while the fleet is paused.
  const [unknownPartition, setUnknownPartition] = useState<Readonly<{
    top: readonly string[]; bottom: readonly string[];
  }> | null>(null);
  const fleetPause = useSessionStore((state) => fleetPauseNotice(state.session));

  useEffect(() => {
    const updateOnline = () => setOnline(window.navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  const authorityReady = Boolean(
    online && connection === 'live' && freshness === 'server' &&
    sessionId && meSessionId === sessionId && uid && role === 'player' &&
    replacementRoleId === 'gorgoneion-captain' && replacementStatus == null &&
    activeConsoleRoleId == null && seatId == null && phase === 'active' &&
    hostShipId && hostIsActive && Number.isSafeInteger(dockingRevision) &&
    (dockingRevision as number) >= 1 && hasCurrentGorgoneionMissionSupportAuthority(),
  );

  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    let confirmedProjection: GorgoneionMissionSupportProjection | null = null;
    setProjection(null);
    setTopCardIds([]);
    setBottomCardIds([]);
    setSubmitting(false);
    setStatusMessage(null);
    setUnknownPartition(null);

    if (!authorityReady || !sessionId || !uid || !hostShipId ||
        !Number.isSafeInteger(dockingRevision)) return () => { active = false; };

    const expectedSessionId = sessionId;
    const expectedUid = uid;
    const expectedHost = hostShipId;
    const expectedRevision = dockingRevision as number;
    const stillAuthorized = () => {
      const state = useSessionStore.getState();
      const currentSession = state.session;
      const currentMe = state.me;
      return active && hasCurrentGorgoneionMissionSupportAuthority() &&
        currentSession?.id === expectedSessionId && currentMe?.uid === expectedUid &&
        currentMe.sessionId === expectedSessionId &&
        currentSession.phase === 'active' &&
        currentSession.smallShipStates?.gorgoneion?.hostShipId === expectedHost &&
        currentSession.smallShipStates?.gorgoneion?.dockingRevision === expectedRevision &&
        currentSession.activeVesselIds?.includes(expectedHost) === true;
    };

    const clearWith = (message: string) => {
      if (!active) return;
      setProjection(null);
      setTopCardIds([]);
      setBottomCardIds([]);
      setStatusMessage(message);
    };

    setStatusMessage('Loading the current private top-five projection…');
    void (async () => {
      let outcome: ReadResult<GorgoneionMissionSupportProjection>;
      try {
        outcome = await commands.read(gorgoneionMissionSupportRead());
      } catch {
        clearWith(READ_UNAVAILABLE);
        return;
      }
      if (outcome.kind === 'error') {
        // The server refuses a second use as a failed precondition; its text is never shown.
        clearWith(outcome.error.code === 'failed-precondition'
          ? 'Mission support has already been used or is not available for the current docking. It cannot be repeated.'
          : READ_UNAVAILABLE);
        return;
      }
      let loaded: GorgoneionMissionSupportProjection;
      try {
        loaded = await confirmGorgoneionMissionSupportProjection(outcome.reply);
      } catch {
        clearWith(READ_UNAVAILABLE);
        return;
      }
      if (!stillAuthorized() || loaded.sessionId !== expectedSessionId ||
          loaded.actorUid !== expectedUid || loaded.hostShipId !== expectedHost ||
          loaded.dockingRevision !== expectedRevision) return;

      setProjection(loaded);
      setTopCardIds(loaded.cardIds);
      setBottomCardIds([]);
      setStatusMessage(null);
      confirmedProjection = loaded;
      unsubscribe = subscribeGorgoneionMissionSupportProjection(
        expectedSessionId,
        expectedUid,
        (next) => {
          if (!stillAuthorized()) {
            confirmedProjection = null;
            unsubscribe();
            unsubscribe = () => {};
            setProjection(null);
            setTopCardIds([]);
            setBottomCardIds([]);
            setStatusMessage('The current Captain or docking authority changed. The inspected cards were cleared.');
            return;
          }
          if (!next || next.hostShipId !== expectedHost || next.dockingRevision !== expectedRevision ||
              !confirmedProjection || !sameProjection(confirmedProjection, next)) {
            confirmedProjection = null;
            unsubscribe();
            unsubscribe = () => {};
            setProjection(null);
            setTopCardIds([]);
            setBottomCardIds([]);
            setStatusMessage('The server cleared this one-use pre-deal projection. It cannot be repeated.');
            return;
          }
          setProjection(next);
          setStatusMessage(null);
        },
      );
    })();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authorityReady, commands, sessionId, uid, hostShipId, dockingRevision]);

  const visibleProjection = authorityReady && projection?.sessionId === sessionId &&
    projection.actorUid === uid && projection.hostShipId === hostShipId &&
    projection.dockingRevision === dockingRevision ? projection : null;

  const handlePartitionChange = useCallback((nextTop: readonly string[], nextBottom: readonly string[]) => {
    setTopCardIds(nextTop);
    setBottomCardIds(nextBottom);
  }, []);

  const handleSubmit = useCallback(async (nextTop: readonly string[], nextBottom: readonly string[]) => {
    if (!visibleProjection || submitting || !hasCurrentGorgoneionMissionSupportAuthority()) return;
    setSubmitting(true);
    setStatusMessage('Applying the one-use pre-deal deck support…');
    try {
      let refused: NormalizedCommandError | undefined;
      try {
        const outcome = await commands.send(gorgoneionMissionSupportAction({
          projection: visibleProjection,
          topCardIds: nextTop,
          bottomCardIds: nextBottom,
        }));
        if (outcome.kind === 'dropped') return;
        if (outcome.kind === 'error') refused = outcome.error;
      } catch (cause) {
        // The client refused to build the apply, so nothing was sent and there is no receipt to reuse.
        setStatusMessage(caughtErrorMessage(cause, 'Refresh the exact inspected partition before applying mission support.'));
        return;
      }
      const refusedCode = refused?.code;
      setUnknownPartition(refused !== undefined && commandOutcomeUnknown(refused)
        ? { top: nextTop, bottom: nextBottom } : null);
      if (refused === undefined) {
        setProjection(null);
        setTopCardIds([]);
        setBottomCardIds([]);
        setStatusMessage('This one-use pre-deal support is committed and cannot be repeated.');
      } else if (!hasCurrentGorgoneionMissionSupportAuthority() || refusedCode === 'permission-denied') {
        setProjection(null);
        setTopCardIds([]);
        setBottomCardIds([]);
        setStatusMessage('The server no longer authorizes this projection. The inspected cards were cleared.');
      } else if (commandOutcomeUnknown(refused)) {
        setStatusMessage('No confirmation was received. Retry the unchanged inspected partition to reuse its request receipt.');
      } else {
        setStatusMessage(refused.message);
      }
    } finally {
      setSubmitting(false);
    }
  }, [commands, visibleProjection, submitting]);

  const exactRetry = unknownPartition !== null &&
    unknownPartition.top.join('\u0000') === topCardIds.join('\u0000') &&
    unknownPartition.bottom.join('\u0000') === bottomCardIds.join('\u0000');

  return (
    <GorgoneionMissionSupportPanel
      projection={visibleProjection}
      topCardIds={visibleProjection ? topCardIds : []}
      bottomCardIds={visibleProjection ? bottomCardIds : []}
      onPartitionChange={handlePartitionChange}
      onSubmit={handleSubmit}
      submitting={submitting}
      fleetPause={exactRetry ? undefined : fleetPause}
      statusMessage={!authorityReady
        ? 'Deck support unavailable // a fresh active Captain session and current docking are required.'
        : statusMessage}
    />
  );
}
