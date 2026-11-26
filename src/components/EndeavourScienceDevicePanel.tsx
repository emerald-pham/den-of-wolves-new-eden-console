import { useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import {
  createEndeavourScienceDeviceAttempt,
  endeavourScienceDeviceAction,
  endeavourScienceDeviceRetryAction,
  type EndeavourResearchWorkspace,
  type EndeavourScienceDeviceAttempt,
  type EndeavourScienceDeviceId,
} from '@/lib/endeavourResearchService';
import EndeavourScienceDeviceChoices, { ENDEAVOUR_SCIENCE_DEVICE_NAMES } from './EndeavourScienceDeviceChoices';

/** Shown for a failure that is neither client guard copy nor a normalised command failure. */
const SCIENCE_DEVICE_FALLBACK = 'The science device purchase could not be confirmed.';

export default function EndeavourScienceDevicePanel({ workspace, liveTeamPhase, onRefresh }: Readonly<{
  workspace: EndeavourResearchWorkspace;
  liveTeamPhase: boolean;
  onRefresh: () => Promise<EndeavourResearchWorkspace | null>;
}>) {
  const me = useSessionStore((state) => state.me);
  const session = useSessionStore((state) => state.session);
  const connection = useSessionStore((state) => state.connection);
  const freshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const identityKey = JSON.stringify([workspace.sessionId, me?.uid]);
  const [pending, setPending] = useState<Readonly<{
    identityKey: string;
    attempt: EndeavourScienceDeviceAttempt;
  }> | null>(null);
  const [busy, setBusy] = useState(false);
  const commands = useCommandClient();
  const [feedback, setFeedback] = useState<Readonly<{
    identityKey: string;
    notice: string;
    error: string;
  }> | null>(null);
  const devices = workspace.scienceDevices;
  const attempt = pending?.identityKey === identityKey ? pending.attempt : null;
  const currentFeedback = feedback?.identityKey === identityKey ? feedback : null;
  const online = connection === 'live' && freshness === 'server' && window.navigator.onLine;

  const current = (): boolean => {
    const state = useSessionStore.getState();
    return state.session?.id === workspace.sessionId && state.session.phase === 'active' &&
      state.me?.uid === me?.uid && state.me?.sessionId === workspace.sessionId &&
      state.me?.role === 'player' && state.me?.activeConsoleRoleId === 'shepherd-scientist' &&
      state.session.activeRoleIds?.includes('shepherd-scientist') === true &&
      state.session.shuttleControl?.endeavour?.ownerRoleId === 'shepherd-scientist' &&
      state.session.shuttleControl.endeavour.holderUid === me?.uid;
  };

  async function submit(deviceId?: EndeavourScienceDeviceId): Promise<void> {
    if (busy || !online || (!attempt && (!liveTeamPhase || !deviceId || !devices))) return;
    let command = attempt;
    let spec;
    try {
      command ??= createEndeavourScienceDeviceAttempt({ workspace, deviceId: deviceId! });
      spec = attempt ? endeavourScienceDeviceRetryAction(command) : endeavourScienceDeviceAction(command);
    } catch (guard) {
      if (current()) setFeedback({ identityKey, notice: '', error: caughtErrorMessage(guard, SCIENCE_DEVICE_FALLBACK) });
      return;
    }
    setPending({ identityKey, attempt: command });
    setBusy(true);
    setFeedback({ identityKey, notice: '', error: '' });
    try {
      let outcome;
      try {
        outcome = await commands.send(spec);
      } catch (cause) {
        // The send failed before anything was sent, for example the request id could not be minted.
        if (!attempt) setPending(null);
        if (current()) setFeedback({ identityKey, notice: '', error: caughtErrorMessage(cause, SCIENCE_DEVICE_FALLBACK) });
        return;
      }
      if (outcome.kind === 'dropped' || !current()) return;
      if (outcome.kind === 'error') {
        const definitive = !commandOutcomeUnknown(outcome.error);
        if (definitive) setPending(null);
        setFeedback({ identityKey, notice: '', error: outcome.error.message });
        if (definitive) await onRefresh();
        return;
      }
      setPending(null);
      setFeedback({
        identityKey,
        notice: `${ENDEAVOUR_SCIENCE_DEVICE_NAMES[outcome.reply.deviceId]} built for ${outcome.reply.materialCost} materials.`,
        error: '',
      });
      await onRefresh();
    } finally {
      if (current()) setBusy(false);
    }
  }

  if (!devices || session?.id !== workspace.sessionId) return null;
  return <EndeavourScienceDeviceChoices
    workspace={workspace}
    liveTeamPhase={liveTeamPhase}
    actionsEnabled={online}
    busy={busy}
    attempt={attempt}
    notice={currentFeedback?.notice ?? ''}
    error={currentFeedback?.error ?? ''}
    onBuild={deviceId => void submit(deviceId)}
    onRetry={() => void submit()}
  />;
}
