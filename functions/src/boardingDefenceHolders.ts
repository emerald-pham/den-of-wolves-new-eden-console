import { FLEET_SHIP_NAMES } from './shipConfetti';

/**
 * #596 (596-A6): which holder loses each boarding Security Team.
 *
 * A boarded ship may defend with its own teams and with the teams of craft docked at it. Each committed
 * team keeps its holder: the committed teams roll in holder order (the ship's own first, then each craft
 * in the order given), one or two dice per team, and a team whose dice show a 1 is lost from its holder.
 * Front-line dice (the Rosal Militia Leader's) belong to no committed team, so their losses come off each
 * holder in order, never more than that holder has at the front line: its committed teams that survived their
 * own dice, plus its `heldBack` teams. The front line is fixed when the crew commits (596-A8, round 3): the
 * ship's `heldBack` is the teams it kept aboard at the commit, bounded by its current ledger, so teams the
 * facilitator adds afterwards are never at risk; a craft's is 0, so its kept-back teams are never at risk.
 */
export interface BoardingTeamHolder {
  /** `ship` for the boarded ship's own ledger, otherwise the docked craft's id. */
  readonly holder: string;
  /** Teams this holder committed to the defence. */
  readonly committed: number;
  /**
   * Uncommitted teams that stand at the Militia front line. For the ship: the teams it kept aboard when the
   * crew committed, bounded by its current ledger (teams added after the commit are not counted). For a
   * docked craft: 0, since its kept-back teams stay out of the fight (596-A8).
   */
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

/** #596 round 2 (review S4a): the printed names of the craft whose teams may defend their host. */
export const BOARDING_SUPPORT_CRAFT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  ally: 'U.S. Ally', 'black-sheep': 'R.S.S. Black Sheep', blacksmith: 'C.S.S. Blacksmith', chacau: 'G.S. Chacau',
  chepu: 'P.D.S. Chepu', condor: 'P.S. Condor', macaw: 'S.A.N.S. Macaw', pallas: 'I.C.S.S. Pallas',
  philia: 'F.S. Philia', wobbly: 'U.S. Wobbly',
});

const SHIP_NAMES: Readonly<Record<string, string>> = FLEET_SHIP_NAMES;

/**
 * #596 round 2 (review S2): the attack result lines of a boarding the facilitator settled at the table. One line per
 * holder whose Security Teams the settlement changed, or whose count before the boarding cannot be read, then one
 * for the Militia front line when its dice were risked. `lost` is null where the count before cannot be read.
 */
export function settledBoardingHolderLines(input: Readonly<{
  shipId: string;
  teams: readonly Readonly<{ holder: string; before: number | null; after: number }>[];
  frontLineDice: number;
  militiaLeaderKilled: boolean;
}>): readonly Readonly<{ holder: string; lost: number | null; effect: string }>[] {
  const shipName = SHIP_NAMES[input.shipId] ?? input.shipId;
  const lines: Array<Readonly<{ holder: string; lost: number | null; effect: string }>> = [];
  for (const { holder, before, after } of input.teams) {
    if (before === after) continue;
    const name = holder === 'ship' ? shipName
      : `${BOARDING_SUPPORT_CRAFT_NAMES[holder] ?? holder}, docked at the ${shipName}`;
    lines.push(before === null
      ? { holder, lost: null, effect: `${name}: ${after} Security Team${after === 1 ? '' : 's'} after the boarding, ` +
        'settled at the table' }
      : { holder, lost: Math.max(0, before - after),
        effect: `${name}: Security Teams ${before} before the boarding, ${after} after, settled at the table` });
  }
  if (input.frontLineDice > 0) {
    lines.push({ holder: 'front-line', lost: 0, effect: `Rosal Militia Leader front line: ${input.frontLineDice} ` +
      `${input.frontLineDice === 1 ? 'die' : 'dice'}, settled at the table; the Militia Leader ` +
      `${input.militiaLeaderKilled ? 'died on the front line' : 'survived'}` });
  }
  return lines;
}

/** The rolled dice's teams per holder, one or two dice each; null when the dice do not match the teams. */
function teamDice(holders: readonly BoardingTeamHolder[], rolls: readonly number[], frontLineDice: number) {
  const committedTotal = holders.reduce((sum, { committed }) => sum + committed, 0);
  const teamRollCount = rolls.length - frontLineDice;
  const diceCount = committedTotal === 0 ? 1 : teamRollCount / committedTotal;
  if (frontLineDice < 0 || teamRollCount < 0 ||
      (committedTotal === 0 ? teamRollCount !== 0 : diceCount !== 1 && diceCount !== 2)) {
    throw new Error('The boarding dice do not match the committed teams.');
  }
  return { diceCount, teamRollCount };
}

/**
 * #596 round 2 (review S4a): the holder of each boarding die, in roll order: each committed team's die (or
 * both Militia dice) under its holder, then `front-line` for each of the Militia Leader's front-line dice.
 */
export function boardingDieHolders(input: Readonly<{
  holders: readonly BoardingTeamHolder[]; rolls: readonly number[]; frontLineDice: number;
}>): readonly string[] {
  const { diceCount, teamRollCount } = teamDice(input.holders, input.rolls, input.frontLineDice);
  return [
    ...input.holders.flatMap(({ holder, committed }) => Array.from({ length: committed * diceCount }, () => holder)),
    ...Array.from({ length: input.rolls.length - teamRollCount }, () => 'front-line'),
  ];
}

/**
 * #596 round 2 (review S4a): one attack result line per holder that defended or lost a team, naming its dice
 * and its losses, then one for the Militia front line's dice. A line too long for the attack results drops
 * its dice and keeps its losses.
 */
export function boardingHolderLines(input: Readonly<{
  shipId: string; holders: readonly BoardingTeamHolder[]; rolls: readonly number[]; frontLineDice: number;
  /** Each holder's losses, as `boardingTeamLossesByHolder` gives them. */
  losses: Readonly<Record<string, number>>;
}>): readonly Readonly<{ holder: string; lost: number; effect: string }>[] {
  const { holders, rolls, frontLineDice, losses } = input;
  const { diceCount } = teamDice(holders, rolls, frontLineDice);
  const shipName = SHIP_NAMES[input.shipId] ?? input.shipId;
  const faces = (values: readonly number[], perTeam: number) => {
    const groups = Array.from({ length: values.length / perTeam }, (_, index) =>
      values.slice(index * perTeam, (index + 1) * perTeam).join(' and '));
    return `${values.length === 1 ? 'die' : 'dice'} ${groups.join(', ')}`;
  };
  const lines: Array<Readonly<{ holder: string; lost: number; effect: string }>> = [];
  let die = 0;
  for (const { holder, committed } of holders) {
    const own = rolls.slice(die, die + committed * diceCount);
    die += committed * diceCount;
    const lost = losses[holder] ?? 0;
    if (committed === 0 && lost === 0) continue;
    const ownLost = Array.from({ length: committed }, (_, team) =>
      own.slice(team * diceCount, (team + 1) * diceCount).includes(1)).filter(Boolean).length;
    const name = holder === 'ship' ? shipName
      : `${BOARDING_SUPPORT_CRAFT_NAMES[holder] ?? holder}, docked at the ${shipName}`;
    const teams = committed === 0 ? 'no Security Teams defended'
      : `${committed} Security Team${committed === 1 ? '' : 's'} defended`;
    const frontLineLost = lost - ownLost;
    const lostText = (lost === 0 ? 'none lost' : `${lost} lost`) +
      (frontLineLost > 0 ? ` (${frontLineLost} to the Militia front line)` : '');
    const withDice = committed === 0 ? `${name}: ${teams}; ${lostText}`
      : `${name}: ${teams}, ${faces(own, diceCount)}; ${lostText}`;
    lines.push({ holder, lost, effect: withDice.length <= 160 ? withDice : `${name}: ${teams}; ${lostText}` });
  }
  if (frontLineDice > 0) {
    lines.push({ holder: 'front-line', lost: 0,
      effect: `Rosal Militia Leader front line: ${faces(rolls.slice(rolls.length - frontLineDice), 1)}` });
  }
  return lines;
}
