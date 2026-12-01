import { useCallback, useEffect, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { findConsoleRole } from '@/data/roles';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import {
  nebulaJumpAction, nebulaJumpWorkspaceRead, type NebulaJumpReply, type NebulaWorkspace, type NebulaWorkspaceShip,
} from '@/lib/nebulaJumpService';

const VISIBLE_PHASES = new Set(['active', 'success', 'failure', 'debrief']);

function shipName(shipId: string): string {
  return shipId.replace(/-/g, ' ').toUpperCase();
}

function resultLine(ship: NebulaWorkspaceShip): string {
  const name = shipName(ship.shipId);
  if (ship.result?.outcome === 'reached') {
    return `${name} reached New Eden in Cycle ${ship.result.cycle} // ${ship.result.fuelSpent} fuel spent.`;
  }
  if (ship.result?.outcome === 'lost') {
    return `${name} was lost in the Deep Nebula in Cycle ${ship.result.cycle} // ${ship.result.fuelSpent} fuel spent.`;
  }
  if (ship.status === 'destroyed') return `${name} // lost or destroyed.`;
  return `${name} // awaiting long jump.`;
}

function replyLine(reply: NebulaJumpReply): string {
  const name = shipName(reply.shipId);
  return reply.outcome === 'reached'
    ? `${name} reached New Eden // ${reply.fuelSpent ?? 0} fuel spent.`
    : `${name} was lost in the Deep Nebula // ${reply.fuelSpent ?? 0} fuel spent.`;
}

type Pending = Readonly<{ shipId: string; revision: number }>;

/**
 * The crew's Deep Nebula long jump. It shows each fleet-group ship's committed
 * outcome and paid fuel; the server's die and the private modifiers never
 * reach this console.
 */
export default function NebulaJumpPanel() {
  const commands = useCommandClient();
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const freshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const reveals = session?.currentGroupCandidateReveals;
  const visible = freshness === 'server' && !!session && VISIBLE_PHASES.has(session.phase) &&
    me?.role === 'player' && !!me.fleetGroupId && reveals?.groupId === me.fleetGroupId &&
    reveals.candidateReveals.some((reveal) => reveal.code === 'O');
  const ownShipId = me?.activeConsoleRoleId ? findConsoleRole(me.activeConsoleRoleId)?.shipId : undefined;
  const [workspace, setWorkspace] = useState<NebulaWorkspace>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<Pending>();
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const outcome = await commands.read(nebulaJumpWorkspaceRead());
    if (outcome.kind === 'error') setError(outcome.error.message);
    else setWorkspace(outcome.reply);
  }, [commands]);

  useEffect(() => {
    if (visible) void reload();
  }, [visible, reload, session?.phase, session?.currentTurn]);

  const send = useCallback(async (pending: Pending) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const outcome = await commands.send(nebulaJumpAction(pending.shipId, pending.revision));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setError(outcome.error.message);
        setRetry(commandOutcomeUnknown(outcome.error) ? pending : undefined);
        return;
      }
      setRetry(undefined);
      setMessage(outcome.reply.status === 'stale'
        ? 'This ship changed before the long jump. Review its current state, then choose again.'
        : replyLine(outcome.reply));
      await reload();
    } catch (cause) {
      setError(caughtErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [commands, reload]);

  if (!visible) return null;
  const coordinate = workspace?.coordinate;

  return (
    <section className="candidate-reveal-panel cic-frame" aria-label="Deep Nebula long jump">
      <p className="ship-resources__eyebrow">O // Deep Nebula{coordinate ? ` // ${coordinate}` : ''}</p>
      <p>Each ship makes one long jump into the Deep Nebula. Its committed result is final.</p>
      {workspace && <p>{workspace.edition === 'deluxe'
        ? 'Deluxe rules // one die plus the fleet\u2019s Nebula preparation reaches New Eden on 8 or more. Earlier losses add nothing.'
        : 'Home rules // one die plus the fleet\u2019s Nebula preparation reaches New Eden on 9 or more. Each ship already lost here adds 1.'}</p>}
      {workspace && (
        <ul>
          {workspace.ships.map((ship) => (
            <li key={ship.shipId}>
              <span>{resultLine(ship)}</span>
              {ship.shipId === ownShipId && !ship.result && ship.blocker && <span> {ship.blocker}</span>}
              {ship.shipId === ownShipId && ship.canAttempt && ship.revision !== undefined && !retry && (
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void send({ shipId: ship.shipId, revision: ship.revision! })}
                >
                  {`Attempt ${shipName(ship.shipId)} long jump // ${ship.fuelCost ?? 0} fuel`}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {retry && (
        <button className="cic-action-button" type="button" disabled={busy} onClick={() => void send(retry)}>
          {`Retry the same ${shipName(retry.shipId)} long jump`}
        </button>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
