import { useCallback, useEffect, useId, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { findConsoleRole } from '@/data/roles';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import { useCanReadLiveSession } from '@/lib/useCanReadLiveSession';
import { phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import {
  nebulaJumpAction, nebulaJumpWorkspaceRead, type NebulaEdition, type NebulaJumpReply, type NebulaOutcome,
  type NebulaWorkspace, type NebulaWorkspaceShip,
} from '@/lib/nebulaJumpService';

const VISIBLE_PHASES = new Set(['active', 'success', 'failure', 'debrief']);

function shipName(shipId: string): string {
  return shipId.replace(/-/g, ' ').toUpperCase();
}

const THRESHOLDS: Readonly<Record<NebulaEdition, number>> = { home: 9, deluxe: 8 };

/**
 * What an open die did (613-A-parity). It names the hidden bonus without its
 * value: at the table only the facilitator knows the scouting total.
 */
function rollExplanation(outcome: NebulaOutcome, edition: NebulaEdition): string {
  const added = edition === 'home' ? 'the hidden Nebula preparation and earlier losses' : 'the hidden Nebula preparation';
  const threshold = THRESHOLDS[edition];
  return outcome === 'reached'
    ? ` The die plus ${added} made ${threshold} or more.`
    : ` The die plus ${added} fell short of ${threshold}.`;
}

function outcomeLine(
  name: string, outcome: NebulaOutcome, face: number | undefined, fuelSpent: number, edition: NebulaEdition,
  cycle?: number,
): string {
  const when = cycle === undefined ? '' : ` in Cycle ${cycle}`;
  const result = outcome === 'reached' ? `reached New Eden${when}` : `was lost in the Deep Nebula${when}`;
  if (face === undefined) return `${name} ${result} // ${fuelSpent} fuel spent.`;
  return `${name} rolled ${face} and ${result} // ${fuelSpent} fuel spent.${rollExplanation(outcome, edition)}`;
}

function resultLine(ship: NebulaWorkspaceShip, edition: NebulaEdition): string {
  const name = shipName(ship.shipId);
  if (ship.result) {
    return outcomeLine(name, ship.result.outcome, ship.result.face, ship.result.fuelSpent, edition, ship.result.cycle);
  }
  if (ship.status === 'destroyed') return `${name} // lost or destroyed.`;
  return `${name} // awaiting long jump.`;
}

function replyLine(reply: NebulaJumpReply, edition: NebulaEdition): string {
  return outcomeLine(shipName(reply.shipId), reply.outcome ?? 'lost', reply.face, reply.fuelSpent ?? 0, edition);
}

type Pending = Readonly<{ shipId: string; revision: number }>;

/**
 * The crew's Deep Nebula long jump. It shows each fleet-group ship's committed
 * outcome, the die face it rolled in the open and its paid fuel
 * (613-A-parity); the private scouting bonus, earlier-loss count and total
 * never reach this console.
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
  const edition: NebulaEdition = workspace?.edition ?? 'home';
  // #617 round 4: an ordinary player's long jump closes with the Coordination window on the server
  // clock (#679), though the airspace stays lifted until the cycle advances. A retry keeps its timing.
  const coordinationClosed = usePhaseWindowClosed(session?.turnPhase, 'open', visible);
  const closedNoticeId = useId();

  // #682: an accepted resume makes the snapshot server-fresh before the session is live again, so the
  // panel can open while a read would be refused; it reads once the session is live.
  const canRead = useCanReadLiveSession();

  const reload = useCallback(async () => {
    const outcome = await commands.read(nebulaJumpWorkspaceRead());
    if (outcome.kind === 'error') setError(outcome.error.message);
    else setWorkspace(outcome.reply);
  }, [commands]);

  useEffect(() => {
    if (visible && canRead) void reload();
  }, [visible, canRead, reload, session?.phase, session?.currentTurn]);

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
        : replyLine(outcome.reply, edition));
      await reload();
    } catch (cause) {
      setError(caughtErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [commands, reload, edition]);

  if (!visible) return null;
  const coordinate = workspace?.coordinate;

  return (
    <section className="candidate-reveal-panel nebula-jump-panel cic-frame" aria-label="Deep Nebula long jump">
      <p className="ship-resources__eyebrow">O // Deep Nebula{coordinate ? ` // ${coordinate}` : ''}</p>
      <p>Each ship makes one long jump into the Deep Nebula. Its committed result is final.</p>
      {workspace && <p>{workspace.edition === 'deluxe'
        ? 'Deluxe rules // each ship rolls one die in the open. The die plus the fleet\u2019s Nebula preparation must make 8 or more to reach New Eden; earlier losses add nothing. Otherwise the ship and its people are lost.'
        : 'Home rules // each ship rolls one die in the open. The die plus the fleet\u2019s Nebula preparation, plus 1 for each ship already lost here, must make 9 or more to reach New Eden. Otherwise the ship and its people are lost.'}</p>}
      {workspace && (
        <aside role="note" aria-labelledby="nebula-preparation-heading">
          <p id="nebula-preparation-heading" className="ship-resources__eyebrow">Nebula preparation</p>
          <p>
            Each scouting mission flown into this nebula adds 1 to every ship’s roll here.
            {' '}A mission costs a scout’s scan for that cycle: the Starlight, Hummingbird, Endeavour or Comms Officer.
            {' '}The facilitator keeps the fleet’s bonus hidden until you jump, because a Wolf agent could lie about scanning.
            {' '}Scout enough and every ship gets through.
          </p>
        </aside>
      )}
      {workspace && (
        <ul>
          {workspace.ships.map((ship) => (
            <li key={ship.shipId}>
              <span>{resultLine(ship, edition)}</span>
              {ship.shipId === ownShipId && !ship.result && ship.blocker && <span> {ship.blocker}</span>}
              {ship.shipId === ownShipId && ship.canAttempt && ship.revision !== undefined && !retry && coordinationClosed && (
                <p className="decision-guidance" id={closedNoticeId} role="note">{phaseWindowClosedNotice('open', 'Long jumps are')}</p>
              )}
              {ship.shipId === ownShipId && ship.canAttempt && ship.revision !== undefined && !retry && (
                <button
                  className="cic-action-button"
                  type="button"
                  disabled={busy || coordinationClosed}
                  aria-describedby={coordinationClosed ? closedNoticeId : undefined}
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
      {!canRead && !workspace && <p role="status">
        Waiting for the live session. The long-jump state loads once the fleet link returns.
      </p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
