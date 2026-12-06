import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { fleeDestroyedShip } from '@/lib/sessionService';
import { useSessionStore } from '@/store/useSessionStore';
import { shipActionClosureFor } from '@/lib/shipActionClosures';
import type { MemberNebulaLoss } from '@/types/game';
import EscapeRepairNotice from '@/components/EscapeRepairNotice';
import { roleTitle, vesselName } from '@/lib/personName';

/**
 * What the crew's open Deep Nebula die did (613-A-parity): the face, the
 * printed mark and why the ship was lost. The fleet's preparation bonus stays
 * hidden, as the facilitator keeps it at the table.
 */
function nebulaLossRoll(shipName: string, loss: MemberNebulaLoss): string {
  const rule = loss.edition === 'deluxe'
    ? 'Deluxe rules: the die plus the fleet\u2019s hidden Nebula preparation must make 8 or more to reach New Eden.'
    : 'Home rules: the die plus the fleet\u2019s hidden Nebula preparation, plus 1 for each ship already lost here, must make 9 or more to reach New Eden.';
  return `${shipName} rolled ${loss.face} on its long jump into the Deep Nebula. ${rule} It fell short, so the ship was lost.`;
}

/** Player-facing handoff for the server-owned destroyed-ship transition. */
export default function EscapeState() {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const setMe = useSessionStore((state) => state.setMe);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!session || !me) return <Navigate to="/" replace />;
  if (me.role !== 'player' || !me.escapeState) {
    return <Navigate to="/console" replace />;
  }

  const { escapeState } = me;
  const totalFleetLoss = session.phase === 'failure' &&
    session.gameOutcome?.cause === 'total-fleet-loss';
  const shipName = vesselName(escapeState.shipId);
  // A ship lost in the Deep Nebula went with all hands: there was nothing to flee.
  const nebulaLoss = shipActionClosureFor(session, escapeState.shipId)?.reason === 'lost-in-nebula'
    ? shipActionClosureFor(session, escapeState.shipId) : undefined;
  const nebulaRoll = nebulaLoss && session.currentMemberNebulaLoss?.shipId === escapeState.shipId
    ? session.currentMemberNebulaLoss : undefined;
  async function flee(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      const result = await fleeDestroyedShip();
      if (result.escapeState) setMe({ ...useSessionStore.getState().me!, escapeState: result.escapeState });
      setMessage(result.status === 'stale'
        ? `${nebulaLoss ? 'REQUEST' : 'ESCAPE REQUEST'} STALE // refresh the live session and retry`
        : result.status === 'queued'
          ? `${nebulaLoss ? 'REQUEST' : 'ESCAPE REQUEST'} QUEUED // reconnect to confirm the server receipt`
          : nebulaLoss
            ? 'CONSOLES RELEASED // a facilitator will assign your next role'
            : 'ESCAPE RECORDED // awaiting facilitator reassignment');
    } catch {
      setMessage(`${nebulaLoss ? 'REQUEST' : 'ESCAPE REQUEST'} REJECTED // refresh the live session and retry`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="session-mode escape-state">
      <section className="session-mode__panel cic-frame" aria-labelledby="escape-state-title">
        <Link className="session-mode__back cic-text-button" to="/console">Back to role selection</Link>
        <p className="eyebrow">{session.name}</p>
        <h1 className="role-select__title" id="escape-state-title">{nebulaLoss
          ? `${shipName} lost in the Deep Nebula`
          : 'Escape state // ship destroyed'}</h1>
        <p className="role-select__lede">
          {nebulaLoss
            ? `${shipName} and the ${nebulaLoss.populationLost?.toLocaleString('en-US') ?? 'people'} aboard were lost with all hands in Cycle ${nebulaLoss.cycle}. Your printed identity remains retained.${totalFleetLoss ? ' Your survivor record and assigned craft remain available for endgame evaluation.' : ' Release the lost ship\u2019s consoles, and a facilitator will assign your next role.'}`
            : totalFleetLoss
              ? 'Your printed identity, survivor record, escape pods, and assigned craft remain available for endgame evaluation.'
              : 'Your printed identity remains retained. Ship consoles and station claims are suspended while you leave the destroyed ship.'}
        </p>
        <EscapeRepairNotice />
        {nebulaRoll && <p className="role-select__lede">{nebulaLossRoll(shipName, nebulaRoll)}</p>}
        {nebulaRoll && (
          <p className="role-select__lede" role="note" aria-label="Nebula preparation">
            Nebula preparation // each scouting mission flown into the Deep Nebula adds 1 to every ship{'\u2019'}s roll there.
            {' '}The facilitator keeps the fleet{'\u2019'}s count hidden, because a Wolf agent could lie about scanning.
          </p>
        )}
        <dl className="session-mode__readouts">
          <div><dt>{nebulaLoss ? 'Lost ship' : 'Destroyed ship'}</dt><dd>{shipName}</dd></div>
          {nebulaRoll && <div><dt>Die rolled</dt><dd>{nebulaRoll.face}</dd></div>}
          {nebulaRoll && <div><dt>Needed</dt><dd>{nebulaRoll.edition === 'deluxe' ? '8 or more' : '9 or more'}</dd></div>}
          <div><dt>{nebulaLoss ? 'Crew status' : 'Escape status'}</dt><dd>{totalFleetLoss
            ? 'PRESERVED FOR ENDGAME'
            : nebulaLoss
              ? escapeState.status === 'pending' ? 'CONSOLES OPEN' : 'AWAITING YOUR NEXT ROLE'
              : escapeState.status === 'pending' ? 'READY TO FLEE' : 'FLED // AWAITING FACILITATOR'}</dd></div>
          <div><dt>Identity</dt><dd>{roleTitle(me.replacementRoleId ?? me.assignedRoleId) ?? 'Printed role retained'}</dd></div>
        </dl>
        {totalFleetLoss ? (
          <p className="gm-player-roster__note" role="status">
            Total fleet loss // Active escape actions are frozen. A live facilitator can review the retained records.
          </p>
        ) : escapeState.status === 'pending' ? (
          <button className="cic-action-button" type="button" disabled={busy} onClick={() => void flee()}>
            {nebulaLoss
              ? busy ? 'Releasing consoles…' : 'Leave the lost ship\u2019s consoles'
              : busy ? 'Recording escape…' : 'Flee destroyed ship'}
          </button>
        ) : (
          <p className="gm-player-roster__note" role="status">{nebulaLoss
            ? 'Consoles released. A live facilitator will assign your next role.'
            : 'Flee recorded. A live facilitator must authorize any replacement role.'}</p>
        )}
        <p className="gm-player-roster__note" role="status" aria-live="polite">
          {message ?? (nebulaLoss
            ? 'Your assigned craft remain server-owned while a facilitator assigns your next role.'
            : 'Retained resources and craft remain server-owned while reassignment is adjudicated.')}
        </p>
      </section>
    </main>
  );
}
