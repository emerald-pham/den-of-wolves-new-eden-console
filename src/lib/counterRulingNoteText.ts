import type { ShipCounterRulingNote } from '@/types/game';

/**
 * #620 review-2 S1: the change a counter ruling made, as the crew reads it. Dial counters show
 * their step change; a population ruling shows the survivors it moved, grouped like the track.
 */
export function counterRulingChangeText(note: ShipCounterRulingNote): string {
  const size = Math.abs(note.change);
  const sign = note.change > 0 ? '+' : '−';
  return note.counter === 'population'
    ? `${sign}${size.toLocaleString('en-US')} survivors`
    : `${sign}${size}`;
}
