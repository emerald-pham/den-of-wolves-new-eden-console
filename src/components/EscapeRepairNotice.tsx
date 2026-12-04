import { findVessel } from '@/data/ships';
import { useSessionStore } from '@/store/useSessionStore';

/**
 * Review 8 N2 (#620): one line, for the cycle it happened, telling a crew member
 * that the facilitator repaired their escape record and what it now is. The
 * vessel is named as the facilitator's console names it (re-review N12).
 */
export default function EscapeRepairNotice() {
  const session = useSessionStore((state) => state.session);
  const repair = useSessionStore((state) => state.me?.escapeRepair);
  if (!session || !repair || session.currentTurn !== repair.cycle) return null;
  const now = repair.outcome === 'restored' && repair.shipId
    ? `It is back to your escape from the ${findVessel(repair.shipId)?.name ?? repair.shipId}.`
    : 'You hold no lost ship, so there is no escape to make.';
  return (
    <p className="gm-player-roster__note escape-repair-notice" role="status" aria-label="Escape record repair">
      The facilitator repaired your escape record in Cycle {repair.cycle}. {now}
    </p>
  );
}
