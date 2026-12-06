import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  SmallCraftJumpId,
  SmallShipJumpChargeCommand,
  SmallShipJumpCommand,
  SmallShipJumpWorkspaceProjection,
} from '@/lib/smallShipJumpService';
import {
  chargeSmallShipJumpDrive,
  smallShipJumpAction,
  smallShipJumpWorkspaceRead,
} from '@/lib/smallShipJumpService';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import { phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import { turnPhaseState } from '@/lib/turnPhase';
import { fleetPauseNotice } from '@/lib/fleetPause';
import { useSessionStore } from '@/store/useSessionStore';
import { hasFreshSessionAuthority } from '@/lib/sessionMutationAuthority';
import { useCanReadLiveSession } from '@/lib/useCanReadLiveSession';
import SmallShipJumpPanel from './SmallShipJumpPanel';

interface SmallShipJumpWorkspaceProps {
  readonly smallShipId: SmallCraftJumpId;
}

type PendingCharge = SmallShipJumpChargeCommand;


function requestId(): string {
  return window.crypto.randomUUID();
}

function SmallShipJumpWorkspace({ smallShipId }: SmallShipJumpWorkspaceProps) {
  const commands = useCommandClient();
  const [projection, setProjection] = useState<SmallShipJumpWorkspaceProjection>();
  const [selectedDestination, setSelectedDestination] = useState('');
  const [pendingJump, setPendingJump] = useState<SmallShipJumpCommand>();
  const [pendingCharge, setPendingCharge] = useState<PendingCharge>();
  const [resultMessage, setResultMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // #682: a reload restores the session from cache, not live; the projection is read once it is live.
  const canRead = useCanReadLiveSession();
  const [busy, setBusy] = useState(false);
  // #617 rounds 4 and 5: a small-craft jump closes with the Coordination window on the server clock
  // (#679), for every actor, though the airspace stays lifted until the cycle advances. The server
  // also refuses it during any hold of the shared clock. A retry keeps its timing.
  const turnPhase = useSessionStore((state) => state.session?.turnPhase);
  const hasSession = useSessionStore((state) => state.session !== null);
  const gated = hasSession && projection?.phase === 'coordination';
  const windowClosed = usePhaseWindowClosed(turnPhase, 'open', gated);
  const clockHeld = gated && turnPhaseState(turnPhase)?.timerPause !== undefined;
  // #679 round 13: the server also refuses a new jump while a pursuit emergency holds the fleet. A
  // small craft has no emergency jump of its own, so its jump waits with the rest of the crew.
  const fleetPause = useSessionStore((state) => fleetPauseNotice(state.session));
  const jumpClosedNotice = windowClosed
    ? phaseWindowClosedNotice('open', 'Small-craft jumps are')
    : clockHeld ? 'Coordination clock paused // Small-craft jumps wait until the facilitator resumes the clock.'
      : fleetPause;
  const coordinationClosed = jumpClosedNotice !== undefined;

  const load = useCallback(async () => {
    try {
      return await commands.read(smallShipJumpWorkspaceRead(smallShipId));
    } catch (cause) {
      return { kind: 'error' as const, error: { message: caughtErrorMessage(cause) } };
    }
  }, [commands, smallShipId]);

  const reload = useCallback(async () => {
    // Not live: nothing is sent; the workspace says it is waiting and reads once it is live (#682).
    if (!hasFreshSessionAuthority()) return;
    setLoading(true);
    setError('');
    try {
      const outcome = await load();
      if (outcome.kind === 'error') {
        setError(outcome.error.message);
        return;
      }
      setProjection(outcome.reply);
      setSelectedDestination('');
    } finally {
      setLoading(false);
    }
  }, [load]);

  // Reads on mount, and again each time the session is live after it was not (#682).
  useEffect(() => {
    if (!canRead) {
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    void load().then((outcome) => {
      if (!active) return;
      if (outcome.kind === 'error') {
        setError(outcome.error.message);
        return;
      }
      setProjection(outcome.reply);
      setError('');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [canRead, load]);

  const destination = useMemo(
    () => projection?.knownDestinations?.find((choice) => choice.coordinate === selectedDestination),
    [projection?.knownDestinations, selectedDestination],
  );
  const submitJump = useCallback(async (command?: SmallShipJumpCommand) => {
    if (busy || (!command && coordinationClosed)) return;
    const next = command ?? (projection && destination && projection.currentCoordinate && projection.hostShipId
      ? {
        smallShipId,
        hostShipId: projection.hostShipId,
        destination: destination.coordinate,
        expectedOrigin: projection.currentCoordinate,
        expectedMovementRevision: projection.movementRevision,
        expectedDockingRevision: projection.dockingRevision,
        expectedCycleRevision: projection.cycleRevision ?? -1,
      }
      : undefined);
    if (!next) return;
    setBusy(true);
    setError('');
    setResultMessage('Awaiting the authoritative Jump Drive result…');
    setPendingJump(next);
    try {
      let spec: ReturnType<typeof smallShipJumpAction>;
      try {
        spec = smallShipJumpAction(next, command !== undefined);
      } catch (cause) {
        // Nothing was sent. Only an earlier attempt whose outcome is still unknown keeps its exact retry.
        setError(caughtErrorMessage(cause));
        setPendingJump(command);
        setResultMessage(command
          ? 'The earlier result is uncertain. Retry this exact request to safely resolve its receipt.'
          : '');
        return;
      }
      const outcome = await commands.send(spec);
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setError(outcome.error.message);
        if (commandOutcomeUnknown(outcome.error)) {
          setResultMessage('The result is uncertain. Retry this exact request to safely resolve its receipt.');
        } else {
          // A confirmed rejection: the next jump is a new request that re-checks the projection.
          setPendingJump(undefined);
          setResultMessage('');
        }
        return;
      }
      const result = outcome.reply;
      if (result.status === 'stale') {
        setResultMessage('The host position or craft revisions changed. Refresh the projection before choosing another route.');
        setPendingJump(undefined);
        await reload();
      } else if (result.status === 'committed' || result.status === 'replayed') {
        setResultMessage(`${result.status === 'replayed' ? 'Replayed' : 'Committed'} jump to ${String(result.destination)}; host fuel ${String(result.remainingHostFuel)} remaining. The craft is now detached.`);
        setPendingJump(undefined);
        await reload();
      } else {
        setResultMessage('The server returned an unrecognized movement status. Refresh before trying again.');
        setPendingJump(undefined);
        await reload();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, commands, coordinationClosed, destination, projection, reload, smallShipId]);

  const submitCharge = useCallback(async (charge?: PendingCharge) => {
    if (busy || !projection || !Number.isSafeInteger(projection.cycleRevision)) return;
    const next = charge ?? {
      requestId: requestId(),
      expectedCycleRevision: projection.cycleRevision!,
      consoles: [...(projection.cycleCharges ?? []), 'jump-drive'],
    };
    setBusy(true);
    setError('');
    setResultMessage('Requesting Team Phase reactor charge…');
    setPendingCharge(next);
    try {
      const result = await chargeSmallShipJumpDrive(smallShipId, next, charge !== undefined, commands.transport);
      const record = typeof result === 'object' && result !== null ? result as Record<string, unknown> : {};
      if (record.status === 'stale') {
        setResultMessage('The craft cycle changed. Refresh before charging again.');
        setPendingCharge(undefined);
      } else {
        setResultMessage('Jump Drive charge recorded for this cycle.');
        setPendingCharge(undefined);
      }
      await reload();
    } catch (cause) {
      setError(caughtErrorMessage(cause));
      setResultMessage('The charge result is uncertain. Retry the same request to safely resolve it.');
    } finally {
      setBusy(false);
    }
  }, [busy, commands.transport, projection, reload, smallShipId]);

  return (
    <SmallShipJumpPanel
      smallShipId={smallShipId}
      projection={projection}
      loading={loading}
      busy={busy}
      selectedDestination={selectedDestination}
      pendingJump={pendingJump !== undefined}
      pendingCharge={pendingCharge !== undefined}
      error={error}
      resultMessage={resultMessage}
      onDestinationChange={setSelectedDestination}
      onCharge={() => void submitCharge()}
      onRetryCharge={() => { if (pendingCharge) void submitCharge(pendingCharge); }}
      onJump={() => void submitJump()}
      jumpClosedNotice={jumpClosedNotice}
      onRetryJump={() => { if (pendingJump) void submitJump(pendingJump); }}
      onRefresh={() => void reload()}
      waitingForLive={!canRead}
    />
  );
}

export default SmallShipJumpWorkspace;
