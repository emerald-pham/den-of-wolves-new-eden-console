import { useSessionStore } from '@/store/useSessionStore';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import LiveChangeRegion from './LiveChangeRegion';
import './FleetPauseBanner.css';

/** Facilitator's Guide, "Jump failures — Emergency jump": the printed cost the server applies. */
const EMERGENCY_JUMP_COST = 'An emergency jump is once per game for each ship. It spends all of that ship’s fuel ' +
  'and damages its jump drive and half of its other working consoles, rounded up.';

/**
 * #655: every member is told why the whole fleet is paused while the facilitator
 * rules on a pursuit emergency. The part at risk reads its own marker; the other
 * part of a split fleet reads only a boolean, because parts may not communicate
 * (Facilitator's Guide, "Other adjudications"; 655-A-parity). The facilitator
 * decides from their own panel.
 */
export default function FleetPauseBanner() {
  const session = useSessionStore(state => state.session);
  const role = useSessionStore(state => state.me?.role);
  if (!session || role !== 'player') return null;
  const window = session.pursuitEmergencyWindow;
  if (!window && session.fleetPausedForRulingElsewhere !== true) return null;
  const statement = !window
    ? 'Play is paused for the whole fleet while the facilitator makes a ruling for another part of the fleet.'
    : `${readerFleetPartShipIds(session) ? 'Your part of the fleet' : 'The fleet'} reached Wolf pursuit 10. ` +
      (window.status === 'offered'
        ? 'The facilitator offered an emergency jump. Take it from a Jump Drive console. ' +
          'If pursuit is still 10 when no ship can make one, the game ends.'
        : 'The facilitator is deciding whether to offer an emergency jump. If they don’t, the game ends.');
  // #655 m4: the statement is announced politely when the pause begins and when the
  // jump is offered; the pursuit tracker stays quiet meanwhile, so nothing is read twice.
  return <section className="fleet-pause-banner cic-frame" aria-label="Fleet paused">
    <p className="fleet-pause-banner__eyebrow">Fleet paused</p>
    <LiveChangeRegion as="p" changeKey={window?.status ?? 'ruling-elsewhere'} message={statement} announceInitial />
    {window && <>
      <p>{EMERGENCY_JUMP_COST}</p>
      <p>{window.status === 'offered'
        ? 'Play stays paused for the whole fleet until pursuit drops below 10.'
        : 'Play is paused for the whole fleet until the facilitator decides.'}</p>
    </>}
  </section>;
}
