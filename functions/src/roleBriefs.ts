/**
 * Server-owned role brief copy.
 *
 * These are short application briefs derived from the authorised semantic
 * source.  They intentionally contain role responsibilities and common table
 * rules only; hidden loyalty, facilitator guidance, and another player's
 * assignment never belong in this projection.
 */

import { ownedCraftIdsForRole } from './craftOwnership';
import { voyage33MotivationForRole } from './voyageArrival';

const COMMON_ROLE_RULES_BASE = [
  'Keep this brief private. Do not show, photograph, or read another player\'s brief.',
  'Each cycle has a Team Phase followed by a Coordination Phase. Work with your team during the first phase, then coordinate fleet movement and actions during the second.',
  'Your facilitator runs each Wolf attack in order: targeting, then the Long, Medium and Short Range steps, then Boarding. Follow the current vessel and shuttle sheets for exact actions.',
  'The fleet\'s objective is to bring as many survivors as it can to New Eden. The facilitator and server-authoritative console state decide results; this brief never grants permission to change shared state.',
].join(' ');

/** Base-game copy retained as a named fixture for projection tests. */
export const COMMON_ROLE_RULES = COMMON_ROLE_RULES_BASE;
const COMMON_ROLE_RULES_CAPYBARA = `${COMMON_ROLE_RULES_BASE} In the Capybara expansion, Wolf targeting uses a d8: 7 targets Capybara and 8 is rerolled; Scrap is a Capybara-only resource used by its ship and shuttles.`;
export const CAPYBARA_SHARED_OBJECTIVE =
  'Keep the Capybara and its S.A.N. survivors safe, make sure the S.A.N. has a voice in fleet decisions, and do not let the fleet take the Capybara for granted.';

export interface RoleBriefContent {
  readonly roleId: string;
  readonly roleName: string;
  readonly vesselName: string;
  readonly text: string;
}

const ROLE_BRIEFS: Readonly<Record<string, Omit<RoleBriefContent, 'roleId'>>> = {
  admiral: {
    roleName: 'Admiral',
    vesselName: 'AEGIS',
    text: 'Coordinate the AEGIS team and set its fleet-defence policy. Keep military assets maintained, support the President, and help the fleet exchange usable jump information.',
  },
  'executive-officer': {
    roleName: 'Executive Officer',
    vesselName: 'AEGIS',
    text: 'Run AEGIS maintenance and secure the resources it needs. Operate its weapons and Pallas during Wolf attacks, and coordinate defence with Refinery 124.',
  },
  'wing-commander': {
    roleName: 'Wing Commander',
    vesselName: 'AEGIS',
    text: 'Fly Fighter Wings Alpha and Bravo, take the Starlight out scouting, and take part in away missions. Plan scouting with the Scientist and Explorer, and defend the fleet in combat.',
  },
  'dione-captain': {
    roleName: 'Captain',
    vesselName: 'Dione',
    text: 'Lead the Dione team, decide ship policy, and be the ship\'s voice in fleet talks. Protect the Dione\'s large survivor population while securing the food and water the ship consumes.',
  },
  'dione-engineer': {
    roleName: 'Engineer',
    vesselName: 'Dione',
    text: 'Carry out maintenance, collect supplies, move resources between ships, and make repairs with the Philia. Use the Maliades in Wolf attacks and choose which Dione console must remain uncharged.',
  },
  'dione-president': {
    roleName: 'President',
    vesselName: 'Dione',
    text: 'Lead the fleet, build agreements about fleet policy, and resolve political crises. Collaborate with the Admiral and captains; guide the fleet without micromanaging it.',
  },
  'icebreaker-captain': {
    roleName: 'Captain',
    vesselName: 'Icebreaker',
    text: 'Lead the Icebreaker team, decide ship policy, and be the ship\'s voice in fleet talks. Use the ship\'s materials and strytium production to secure food, water, and repairs.',
  },
  'icebreaker-engineer': {
    roleName: 'Engineer',
    vesselName: 'Icebreaker',
    text: 'Run maintenance and gather supplies. Fly the Blacksmith to move resources and fix damaged ships, and track demand for materials and strytium ore across the fleet.',
  },
  'icebreaker-miner': {
    roleName: 'Miner',
    vesselName: 'Icebreaker',
    text: 'Mine materials and strytium ore with Highwall, help fend off Wolf attacks, and act as the C.P.A.\'s representative on away missions. Weigh how much to mine against what the fleet needs now.',
  },
  'shepherd-captain': {
    roleName: 'Captain',
    vesselName: 'Shepherd',
    text: 'Lead the Shepherd team, decide ship policy, and be the ship\'s voice in fleet talks. Use Shepherd\'s food production and Endeavour upgrades to secure water and repairs.',
  },
  'shepherd-engineer': {
    roleName: 'Engineer',
    vesselName: 'Shepherd',
    text: 'Carry out maintenance, bring in water and supplies, hand out food, and fly the Black Sheep to move resources or charge consoles. Keep the ship ready for the fleet.',
  },
  'shepherd-scientist': {
    roleName: 'Scientist',
    vesselName: 'Shepherd',
    text: 'Research console upgrades, scout with Endeavour\'s long-range sensors, and speak for Rosal on away missions. Spot shortages early so research is ready when it is needed.',
  },
  'quellon-captain': {
    roleName: 'Captain',
    vesselName: 'Quellon',
    text: 'Lead the Quellon team, decide ship policy, and be the ship\'s voice in fleet talks. Trade Quellon\'s water production and Hummingbird scouting for food, repairs, and political consideration.',
  },
  'quellon-engineer': {
    roleName: 'Engineer',
    vesselName: 'Quellon',
    text: 'Carry out maintenance, collect water and hand it out, and fly the Condor to move resources or charge consoles. Keep Quellon supporting the fleet.',
  },
  'quellon-explorer': {
    roleName: 'Explorer',
    vesselName: 'Quellon',
    text: 'Scout with Hummingbird and speak for Proxima on away missions. Coordinate with the Wing Commander and Scientist, verify reports when needed, and choose useful harvests for the fleet.',
  },
  'refinery-124-captain': {
    roleName: 'Captain',
    vesselName: 'Refinery 124',
    text: 'Lead the Refinery 124 team, decide ship policy, and be the ship\'s voice in fleet talks. Use the refinery\'s fuel production and military support to secure food, water, and repairs.',
  },
  'refinery-124-engineer': {
    roleName: 'Engineer',
    vesselName: 'Refinery 124',
    text: 'Carry out maintenance, collect ore, refine fuel and hand it out, and fly Chacau to move resources and fix damaged ships. Keep track of each ship\'s likely jump cost.',
  },
  'refinery-124-pdf-colonel': {
    roleName: 'P.D.F. Colonel',
    vesselName: 'Refinery 124',
    text: 'Defend the fleet with Refinery 124\'s fighter wing and Chepu, and contribute to away missions. Coordinate combat with AEGIS and relay useful messages outside attacks.',
  },
  'joint-engineering-quellon-refinery': {
    roleName: 'Quellon / Refinery Engineer',
    vesselName: 'Joint Engineering Union',
    text: 'Keep both assigned ships supplied and repaired. During Team Phase run maintenance and charge important consoles; during Coordination Phase distribute supplies and triage repairs with the engineering shuttle.',
  },
  'joint-engineering-shepherd-icebreaker': {
    roleName: 'Shepherd / Icebreaker Engineer',
    vesselName: 'Joint Engineering Union',
    text: 'Keep both assigned ships supplied and repaired. During Team Phase run maintenance and charge important consoles; during Coordination Phase distribute supplies and triage repairs with the engineering shuttle.',
  },
  'capybara-captain': {
    roleName: 'Capybara Captain',
    vesselName: 'S.A.N.S. Capybara',
    text: `Run Capybara maintenance, gather resources, liaise with other ships, and use the Macaw to repair the fleet. ${CAPYBARA_SHARED_OBJECTIVE}`,
  },
  'capybara-recycler': {
    roleName: 'Capybara Recycler',
    vesselName: 'S.A.N.S. Capybara',
    text: `Help supply the fleet and move resources where they are needed. Use the Boa to recycle resources into Scrap and assist on away missions. ${CAPYBARA_SHARED_OBJECTIVE}`,
  },
  'press-officer': {
    roleName: 'Press Officer',
    vesselName: 'SNN Press Shuttle',
    text: 'Report the fleet\'s public status from the SNN shuttle. Keep dispatches accurate and useful while respecting every player\'s private role and loyalty information.',
  },
  'wolf-commander': {
    roleName: 'Wolf Commander',
    vesselName: 'Wolf Armada',
    text: 'Command the Wolf armada hunting the fleet. During the targeting phase you may reroll each eligible targeting die once before AEGIS Command and Control; follow the facilitator\'s authoritative attack sequence for every later choice.',
  },
  'comms-officer': {
    roleName: 'Comms Officer',
    vesselName: 'AEGIS',
    text: 'Scout one system no more than one jump from AEGIS each cycle. Keep the fleet up to date on the news and coordinate fleet secrets while protecting the privacy of every player\'s brief.',
  },
  'vip-host': {
    roleName: 'VIP Host',
    vesselName: 'Dione',
    text: 'While you spend Team Time aboard any ship except Dione, help that ship reroll one die in its maintenance cycle. Make sure the fleet remains welcome and coordinated.',
  },
  commissar: {
    roleName: 'Commissar',
    vesselName: 'Icebreaker',
    text: 'If the captain agrees, purge survivors the way ship damage would remove them, then lower unrest by 1. You may do this at most once per ship each cycle. Use this choice carefully and only through the authoritative console.',
  },
  'rosal-militia-leader': {
    roleName: 'Rosal Militia Leader',
    vesselName: 'Shepherd',
    text: 'During Boarding, support Shepherd security teams with defence dice when they are outnumbered and lead from the front when the fleet needs it. The authoritative boarding result decides the outcome.',
  },
  doctor: {
    roleName: 'Doctor',
    vesselName: 'Quellon',
    text: 'After a Wolf Attack, choose one ship and halve its survivor casualties from damage. Additional ships require the stated food and water cost; the facilitator records every authoritative result.',
  },
  'pdf-fighter-ace': {
    roleName: 'P.D.F. Fighter Ace',
    vesselName: 'Refinery 124',
    text: 'Defend the fleet with personal combat during Wolf attacks and pursue the goal of destroying a Wolf capital ship. Use only the authoritative Fighter Ace controls.',
  },
  'gorgoneion-captain': {
    roleName: 'Gorgoneion Captain',
    vesselName: 'I.C.S.S. Gorgoneion',
    text: 'Use Gorgoneion\'s attack, defence, repair, and mission-support systems to guard the fleet and help on away missions. Keep the fleet safe and keep the Interstellar Council Navy\'s good name.',
  },
  'capybara-small-captain': {
    roleName: 'Capybara Captain // base small ship',
    vesselName: 'S.A.N.S. Capybara',
    text: 'Bring food, water, and materials to the fleet, move them between ships, and help on away missions. Keep the Capybara and its S.A.N. survivors safe; this brief is for the base-game small ship, not the Capybara expansion.',
  },
  'warrior-captain': {
    roleName: 'Warrior Captain',
    vesselName: 'RSS Warrior',
    text: 'Gather materials by salvaging after Wolf attacks and on away missions, where salvage can also bring back food or water. Your repair drones spend six materials to mend up to two consoles on the ship you dock with. Protect the Warrior\'s Rosal survivors and keep Rosal heard.',
  },
  'vulcan-captain': {
    roleName: 'Vulcan Captain',
    vesselName: 'Vulcan',
    text: 'Look after the prisoners and help them reform, find them useful work, and manage the risks that brings. Keep the Vulcan and its Proxima survivors safe, and make sure Proxima is still heard.',
  },
};

export function roleBriefFor(roleId: string): RoleBriefContent | undefined {
  const content = ROLE_BRIEFS[roleId];
  return content ? { roleId, ...content } : undefined;
}

export interface SerializedRoleBrief {
  readonly type: 'role-brief';
  readonly sessionId: string;
  readonly assignmentUid: string;
  readonly visibleToUids: readonly [string];
  readonly roleId: string;
  readonly roleName: string;
  readonly vesselName: string;
  readonly text: string;
  readonly commonRules: string;
  /** Only the craft owned by this printed role enter the private projection. */
  readonly ownedCraftIds: readonly string[];
  readonly setupRevision: number;
  /** Source-defined Voyage 33-0 motivation, present only for entitled roles. */
  readonly voyage33Motivation?: string;
}

export function serializedRoleBrief(
  sessionId: string,
  assignmentUid: string,
  roleId: string,
  setupRevision: number,
  options: {
    readonly capybaraExpansion?: boolean;
    readonly activeRoleIds?: readonly string[];
    readonly voyage33Admitted?: boolean;
  } = {},
): SerializedRoleBrief | undefined {
  const content = roleBriefFor(roleId);
  if (!content) return undefined;
  const activeRoleIds = options.activeRoleIds ?? [roleId];
  const voyage33Motivation = voyage33MotivationForRole(roleId, options.voyage33Admitted === true);
  return {
    type: 'role-brief',
    sessionId,
    assignmentUid,
    visibleToUids: [assignmentUid],
    ...content,
    commonRules: options.capybaraExpansion === true
      ? COMMON_ROLE_RULES_CAPYBARA
      : COMMON_ROLE_RULES_BASE,
    ownedCraftIds: ownedCraftIdsForRole(roleId, activeRoleIds),
    setupRevision,
    ...(voyage33Motivation === undefined ? {} : { voyage33Motivation }),
  };
}
