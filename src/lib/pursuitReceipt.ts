import type { PursuitGroupChange } from '@/types/game';

const CHANGE_CAUSES: Record<PursuitGroupChange['cause'], string> = {
  cycle: 'cycle start',
  jump: 'ship movement',
  split: 'fleet split',
};

export function systemCount(count: number): string {
  return `${count} ${count === 1 ? 'system' : 'systems'}`;
}

/**
 * Table parity C1 (Player's Guide, Pursuit Track): +2 at each cycle start, and the change in the part's
 * distance from 0000, as the assistant facilitator would read the track's arithmetic out. Members
 * read their own part ('your'); the facilitator reads each part's card ('this', #620).
 */
export function pursuitChangeReceipt(
  change: PursuitGroupChange,
  subject: 'your' | 'this' = 'your',
): string {
  const part = `${subject} part of the fleet`;
  const Part = `${subject === 'your' ? 'Your' : 'This'} part of the fleet`;
  const parts = [`Last change // ${CHANGE_CAUSES[change.cause]}: ${change.scoreBefore} → ${change.scoreAfter}.`];
  if (change.hold === 'ion-nebula') parts.push(`No rise: ${subject} whole part of the fleet is in the Ion Nebula.`);
  if (change.hold === 'no-ship-in-play') parts.push(`No change: no ship of ${part} is still in play.`);
  if (change.cycleRise === 2) parts.push('+2 for the new cycle.');
  const gained = change.distanceAfter - change.distanceBefore;
  if (gained > 0 && change.levelFivePlanet) {
    parts.push(`${Part} now counts ${systemCount(change.distanceAfter)} from 0000, up from ` +
      `${change.distanceBefore}, but a jump into the Level 5 Planet never lowers the track.`);
  } else if (gained > 0) {
    parts.push(`−${gained}: ${part} now counts ${systemCount(change.distanceAfter)} from 0000, ` +
      `up from ${change.distanceBefore}.`);
  } else if (gained < 0) {
    parts.push(`+${-gained}: ${part} now counts ${systemCount(change.distanceAfter)} from 0000, ` +
      `down from ${change.distanceBefore}${change.shipLeftPlay
        ? ', because a ship that counted toward it has left play.' : '.'}`);
  }
  const counted = change.levelFivePlanet ? 0 : -gained;
  const unclamped = change.scoreBefore + (change.hold ? 0 : change.cycleRise + counted);
  if (!change.hold && unclamped !== change.scoreAfter) {
    parts.push(`The track stops at ${change.scoreAfter}.`);
  }
  return parts.join(' ');
}
