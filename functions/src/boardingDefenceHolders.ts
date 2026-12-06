/**
 * #596 (596-A6): which holder loses each boarding Security Team.
 *
 * A boarded ship may defend with its own teams and with the teams of craft docked at it. Each committed
 * team keeps its holder: the committed teams roll in holder order (the ship's own first, then each craft
 * in the order given), one or two dice per team, and a team whose dice show a 1 is lost from its holder.
 * Front-line dice (the Rosal Militia Leader's) belong to no committed team, so their losses come off the
 * ship's own teams first and then each craft in order, never more than a holder still has.
 */
export interface BoardingTeamHolder {
  /** `ship` for the boarded ship's own ledger, otherwise the docked craft's id. */
  readonly holder: string;
  /** Teams this holder committed to the defence. */
  readonly committed: number;
  /** Teams this holder still has outside the defence. */
  readonly heldBack: number;
}

export function boardingTeamLossesByHolder(input: Readonly<{
  holders: readonly BoardingTeamHolder[];
  /** The final defence dice, after any reroll: the committed teams' dice, then the front-line dice. */
  rolls: readonly number[];
  frontLineDice: number;
  /** The boarding receipt's total; the split must add up to it. */
  securityCasualties: number;
}>): Readonly<Record<string, number>> {
  const { holders, rolls, frontLineDice, securityCasualties } = input;
  const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if (holders.length === 0 || holders[0]!.holder !== 'ship' ||
      new Set(holders.map(({ holder }) => holder)).size !== holders.length ||
      holders.some(({ committed, heldBack }) => !whole(committed) || !whole(heldBack)) ||
      !whole(frontLineDice) || !whole(securityCasualties) || frontLineDice > rolls.length) {
    throw new Error('The boarding team holders are malformed.');
  }
  const committedTotal = holders.reduce((sum, { committed }) => sum + committed, 0);
  const teamRollCount = rolls.length - frontLineDice;
  const diceCount = committedTotal === 0 ? 1 : teamRollCount / committedTotal;
  if (committedTotal === 0 ? teamRollCount !== 0 : diceCount !== 1 && diceCount !== 2) {
    throw new Error('The boarding dice do not match the committed teams.');
  }
  const losses: Record<string, number> = {};
  let team = 0;
  for (const { holder, committed } of holders) {
    let lost = 0;
    for (let index = 0; index < committed; index += 1, team += 1) {
      if (rolls.slice(team * diceCount, (team + 1) * diceCount).includes(1)) lost += 1;
    }
    losses[holder] = lost;
  }
  let frontLineLosses = rolls.slice(teamRollCount).filter((roll) => roll === 1).length;
  for (const { holder, committed, heldBack } of holders) {
    const taken = Math.min(frontLineLosses, committed + heldBack - losses[holder]!);
    losses[holder] = losses[holder]! + taken;
    frontLineLosses -= taken;
  }
  const total = Object.values(losses).reduce((sum, lost) => sum + lost, 0);
  if (total !== securityCasualties) {
    throw new Error('The boarding losses by holder do not match the boarding receipt.');
  }
  return Object.freeze(losses);
}
