export interface AegisShipSystem {
  readonly id: string;
  readonly name: string;
  readonly station: string;
  readonly timing?: 1 | 5 | 6 | 7 | 'ftl' | 'combat' | 'passive';
  readonly baseline: string;
  readonly upgraded?: string;
  readonly damaged: string;
  /** Stable server lookup key; card identities remain server-only. */
  readonly consoleMetadataKey?: string;
}

export const FIGHTER_WING_IDS = [
  'fighter-wing-alpha',
  'fighter-wing-bravo',
] as const;

export type FighterWingId = typeof FIGHTER_WING_IDS[number];

export interface FighterWingCombat {
  readonly mediumRange: string;
  readonly shortRange: string;
  readonly lossRule: string;
}

export interface AegisFighterWingRegistration {
  /** The server-owned fighter count projection this wing uses. */
  readonly countId: FighterWingId;
  /** The short wing name players use at the table. */
  readonly callsign: 'Alpha' | 'Bravo';
  /** The printed standard and Construction Bay-upgraded wing capacities. */
  readonly capacity: { readonly standard: 4; readonly upgraded: 6 };
  /** Printed range actions; combat resolution belongs to later prompts. */
  readonly combat: FighterWingCombat;
}

export interface AegisCraft {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly assignment: string;
  /** The ship-system id that controls launch eligibility, when applicable. */
  readonly launchSystemId?: string;
  readonly fighterWing?: AegisFighterWingRegistration;
}

export const AEGIS_FIGHTER_WING_CAPACITY = {
  standard: 4,
  upgraded: 6,
} as const;

export const AEGIS_FIGHTER_WING_COMBAT: FighterWingCombat = {
  mediumRange: 'Each fighter may shift one hostile ship’s targeting number by +1 or −1, with 1 and 6 wrapping, or roll one die and deal 1 damage on 5+.',
  shortRange: 'Roll up to one die per fighter. Deal 1 damage on 3+.',
  lossRule: 'At Short Range, every 1 or 2 rolled destroys one fighter.',
};

const ADMIRAL_SYSTEMS: readonly AegisShipSystem[] = [
  {
    id: 'armoured-hull-i',
    name: 'Armoured Hull I',
    station: 'Damage control',
    timing: 'passive',
    baseline: 'Passive armour section. No charge required.',
    damaged: 'Do not lose survivors for this damage. Recycle the damage card after resolution unless the deck is empty.',
  },
  {
    id: 'armoured-hull-ii',
    name: 'Armoured Hull II',
    station: 'Damage control',
    timing: 'passive',
    baseline: 'Passive armour section. No charge required.',
    damaged: 'Do not lose survivors for this damage. Recycle the damage card after resolution unless the deck is empty.',
  },
  {
    id: 'storage',
    name: 'Storage',
    station: 'Maintenance // 1',
    timing: 1,
    baseline: 'Stored resources remain available to the ship and docked shuttlecraft.',
    damaged: 'Each maintenance cycle, discard half of every stored resource, including shuttle cargo. Round losses down.',
  },
  {
    id: 'reactor',
    name: 'Reactor',
    station: 'Maintenance // 5',
    timing: 5,
    baseline: 'Charges as many as 5 consoles for this cycle.',
    upgraded: 'Charges as many as 6 consoles.',
    damaged: 'Charges as many as 2 consoles.',
  },
  {
    id: 'shuttle-bay-zeta',
    name: 'Shuttle Bay Zeta',
    station: 'Maintenance // 6',
    timing: 6,
    baseline: '1 strytium fuel gets one docked shuttle fuelled.',
    damaged: 'Cannot refuel a shuttle.',
  },
  {
    id: 'shuttle-bay-omega',
    name: 'Shuttle Bay Omega',
    station: 'Maintenance // 7',
    timing: 7,
    baseline: '1 strytium fuel gets one docked shuttle fuelled.',
    damaged: 'Cannot refuel a shuttle.',
  },
  {
    id: 'jump-drive',
    name: 'Jump Drive',
    station: 'Airspace open // FTL',
    timing: 'ftl',
    baseline: 'Short // 2 fuel · Medium // 3 fuel · Long // 6 fuel.',
    upgraded: 'Each jump costs 1 fewer fuel. If damaged, fail only on a roll of 1.',
    damaged: 'A jump fails on a roll of 1–3.',
  },
  {
    id: 'construction-bay',
    name: 'Construction Bay',
    station: 'Charged console',
    timing: 5,
    baseline: 'When charged, spend 1 material per replacement fighter. Add fighters to one wing, up to 4.',
    upgraded: 'Each fighter wing may hold up to 6 fighters.',
    damaged: 'Cannot add fighters.',
  },
];

const withConsoleMetadataKey = <T extends { readonly id: string }>(system: T) => ({
  ...system,
  consoleMetadataKey: `aegis:${system.id}`,
});

const ADMIRAL_SYSTEMS_WITH_METADATA: readonly AegisShipSystem[] = ADMIRAL_SYSTEMS.map(withConsoleMetadataKey);

const WING_CRAFT: readonly AegisCraft[] = [
  {
    id: 'starlight',
    name: 'I.C.S.S. Starlight',
    type: 'Exploration shuttle',
    assignment: 'Scouting and away-mission support',
  },
  {
    id: 'fighter-wing-alpha',
    name: 'Fighter Wing Alpha',
    type: 'Carrier fighter wing',
    assignment: 'Fighter Bay Alpha',
    launchSystemId: 'fighter-bay-alpha',
    fighterWing: {
      countId: 'fighter-wing-alpha',
      callsign: 'Alpha',
      capacity: AEGIS_FIGHTER_WING_CAPACITY,
      combat: AEGIS_FIGHTER_WING_COMBAT,
    },
  },
  {
    id: 'fighter-wing-bravo',
    name: 'Fighter Wing Bravo',
    type: 'Carrier fighter wing',
    assignment: 'Fighter Bay Bravo',
    launchSystemId: 'fighter-bay-bravo',
    fighterWing: {
      countId: 'fighter-wing-bravo',
      callsign: 'Bravo',
      capacity: AEGIS_FIGHTER_WING_CAPACITY,
      combat: AEGIS_FIGHTER_WING_COMBAT,
    },
  },
];

/** The other AEGIS wing: an exchange always moves fighters between Alpha and Bravo. */
export function otherFighterWing(wingId: FighterWingId): FighterWingId {
  return wingId === FIGHTER_WING_IDS[0] ? FIGHTER_WING_IDS[1] : FIGHTER_WING_IDS[0];
}

/** The short table name of one AEGIS wing, from its craft registration. */
export function fighterWingCallsign(wingId: FighterWingId): 'Alpha' | 'Bravo' {
  const wing = WING_CRAFT.find((craft) => craft.fighterWing?.countId === wingId)?.fighterWing;
  if (!wing) throw new Error(`Unknown AEGIS fighter wing ${wingId}.`);
  return wing.callsign;
}

/** Shared ship-system descriptions used by the Wing Commander flight cards. */
const AEGIS_FIGHTER_BAY_SYSTEMS_SOURCE: Readonly<Record<string, AegisShipSystem>> = {
  'fighter-bay-alpha': {
    id: 'fighter-bay-alpha',
    name: 'Fighter Bay Alpha',
    station: 'Combat // launch eligibility',
    timing: 'combat',
    baseline: 'A charged, undamaged bay permits this fighter wing to launch during a Wolf Attack.',
    damaged: 'Cannot launch fighters from this bay.',
  },
  'fighter-bay-bravo': {
    id: 'fighter-bay-bravo',
    name: 'Fighter Bay Bravo',
    station: 'Combat // launch eligibility',
    timing: 'combat',
    baseline: 'A charged, undamaged bay permits this fighter wing to launch during a Wolf Attack.',
    damaged: 'Cannot launch fighters from this bay.',
  },
};

export const AEGIS_FIGHTER_BAY_SYSTEMS: Readonly<Record<string, AegisShipSystem>> =
  Object.fromEntries(Object.entries(AEGIS_FIGHTER_BAY_SYSTEMS_SOURCE).map(([id, system]) => [
    id, withConsoleMetadataKey(system),
  ]));

export const AEGIS_ROLE_CONSOLES = {
  admiral: {
    systems: ADMIRAL_SYSTEMS_WITH_METADATA,
    jumpCosts: { short: 2, medium: 3, long: 6 },
    reactorCapacity: 5,
    maintenanceSteps: [
      'Storage',
      'Rations',
      'Unrest check',
      'Riot check',
      'Reactor',
      'Shuttle Bay Zeta',
      'Shuttle Bay Omega',
    ],
    rations: {
      food: [0, 3, 5, 8],
      water: [0, 2, 3, 6],
      bonuses: [0, 3, 6, 9],
    },
  },
  'wing-commander': {
    craft: WING_CRAFT,
    scoutRange: 2,
    awayMissionBonus: { explore: 3, salvage: 1 },
    fighterCapacity: AEGIS_FIGHTER_WING_CAPACITY,
  },
} as const;

export type ImplementedAegisRoleId = keyof typeof AEGIS_ROLE_CONSOLES;

export function isImplementedAegisRole(roleId: string | undefined): roleId is ImplementedAegisRoleId {
  return roleId === 'admiral' || roleId === 'wing-commander';
}
