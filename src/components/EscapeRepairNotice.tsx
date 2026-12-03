import { useSessionStore } from '@/store/useSessionStore';

/**
 * Review 8 N2 (#620): one line, for the cycle it happened, telling a crew member
 * that the facilitator repaired their escape record and what it now is.
 */
export default function EscapeRepairNotice() {
  const session = useSessionStore((state) => state.session);
  const repair = useSessionStore((state) => state.me?.escapeRepair);
  if (!session || !repair || session.currentTurn !== repair.cycle) return null;
  const now = repair.outcome === 'restored' && repair.shipId
    ? `It is back to your escape from the ${repair.shipId.toUpperCase()}.`
    : 'You hold no lost ship, so there is no escape to make.';
  return (
    <p className="gm-player-roster__note" role="status" aria-label="Escape record repair">
      The facilitator repaired your escape record in Cycle {repair.cycle}. {now}
    </p>
  );
}
