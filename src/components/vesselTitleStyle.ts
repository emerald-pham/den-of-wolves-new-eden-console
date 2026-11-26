import type { CSSProperties } from 'react';

type VesselTitleStyle = CSSProperties & { '--ship-name-longest-word': number };

/** Gives a ship or shuttle title the letter count of its longest word, so the
 * stylesheet can shrink the title until that word fits the identity panel. */
export function vesselTitleStyle(name: string): VesselTitleStyle {
  return { '--ship-name-longest-word': Math.max(...name.split(/\s+/).map((word) => word.length)) };
}
