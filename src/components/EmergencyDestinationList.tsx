import type { EmergencyJumpDestination } from '@/types/game';

interface Props {
  readonly label: string;
  readonly destinations: readonly EmergencyJumpDestination[];
}

/**
 * #665: every system an emergency jump can reach, grouped by the pursuit the jump would
 * leave the ship at, lowest first. The values are server-owned; nothing is calculated here.
 */
export default function EmergencyDestinationList({ label, destinations }: Props) {
  const byPursuit = new Map<number, string[]>();
  for (const { coordinate, pursuitValue } of destinations) {
    byPursuit.set(pursuitValue, [...(byPursuit.get(pursuitValue) ?? []), coordinate]);
  }
  return (
    <dl className="emergency-destinations" aria-label={label}>
      {[...byPursuit.entries()].sort(([a], [b]) => a - b).map(([pursuitValue, coordinates]) => (
        <div className="emergency-destinations__row" key={pursuitValue} data-at-limit={String(pursuitValue >= 10)}>
          <dt>Pursuit {pursuitValue}</dt>
          <dd>{coordinates.join(' // ')}</dd>
        </div>
      ))}
    </dl>
  );
}
