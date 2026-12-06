import { describe, expect, it, vi } from 'vitest';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  adjustPursuitForMovement,
  advancePursuitForCycle,
  isValidPursuitAuthority,
  navigationState,
  navigationStateDocumentPath,
  playerDiscoveryProjection,
  playerShipId,
  pursuitGroups,
  recordScoutedCoordinateForShip,
  splitPursuitGroup,
  writePlayerDiscoveryProjection,
} from './navigationProjection';

const firestore = getFirestore(initializeApp({ projectId: 'p284-navigation-test' }, 'p284-navigation-path'));

function player(fields: Record<string, unknown>) {
  return { get: (field: string) => fields[field] };
}

const navigation = navigationState({
  shipGalacticCoordinates: { dione: '5143', shepherd: '1413' },
  shipNavigationLogs: {
    dione: [{
      id: 'dione-own', shipId: 'dione', type: 'self-jump', origin: '0000', destination: '5143',
      occurredAt: '2026-09-12T20:00:00.000Z', stardate: '2026.255.200000',
    }, {
      id: 'dione-other', shipId: 'shepherd', type: 'ship-jump-arrival', origin: '0000', destination: '1413',
      occurredAt: '2026-09-12T20:00:00.000Z', stardate: '2026.255.200000',
    }],
    shepherd: [{
      id: 'shepherd-own', shipId: 'shepherd', type: 'self-jump', origin: '0000', destination: '1413',
      occurredAt: '2026-09-12T20:01:00.000Z', stardate: '2026.255.200100',
    }],
  },
}, ['dione', 'shepherd']);

describe('server discovery projections', () => {
  it('uses a valid Firestore document reference for private navigation state', () => {
    const reference = firestore.doc(navigationStateDocumentPath('s1'));
    expect(reference.path).toBe('sessions/s1/serverState/navigation');
  });

  it('fails closed for malformed legacy navigation records', () => {
    expect(navigationState({
      shipGalacticCoordinates: { dione: '5143', shepherd: 1413 },
      shipNavigationLogs: {
        dione: [{ shipId: 'dione', type: 'self-jump', destination: '5143' }],
        shepherd: 'not-a-log-array',
      },
    }, ['dione', 'shepherd'])).toEqual({
      shipGalacticCoordinates: { dione: '5143', shepherd: '0000' },
      shipNavigationLogs: { dione: [], shepherd: [] },
      pursuitGroups: {},
    });
  });

  it('carries only the facilitator boolean Cycle 6 checkpoint', () => {
    expect(navigationState({
      candidatePlanCheckpoint: {
        cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z',
      },
    }, ['dione'])).toMatchObject({
      candidatePlanCheckpoint: {
        cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z',
      },
    });
    expect(navigationState({
      candidatePlanCheckpoint: {
        cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z', hiddenGuide: 'private',
      },
    }, ['dione'])).not.toHaveProperty('candidatePlanCheckpoint');
  });

  it('fails closed for unprinted coordinate values in legacy state and logs', () => {
    expect(navigationState({
      shipGalacticCoordinates: { dione: '9999' },
      shipNavigationLogs: {
        dione: [{
          id: 'unknown-route', shipId: 'dione', type: 'self-jump', origin: '0000', destination: '9999',
          occurredAt: '2026-09-12T20:00:00.000Z', stardate: '2026.255.200000',
        }, {
          id: 'unknown-origin', shipId: 'dione', type: 'self-jump', origin: '9999', destination: '5143',
          occurredAt: '2026-09-12T20:01:00.000Z', stardate: '2026.255.200100',
        }],
      },
    }, ['dione'])).toEqual({
      shipGalacticCoordinates: { dione: '9999' },
      shipNavigationLogs: { dione: [] },
      pursuitGroups: {},
    });

    expect(playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' }),
      navigationState({ shipGalacticCoordinates: { dione: '9999' } }, ['dione']), 5,
    )).toMatchObject({ currentCoordinate: '0000', knownCoordinates: ['0000'] });
  });

  it('entitles each ship to its own authoritative visits without group union', () => {
    const groupedNavigation = { ...navigation, pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 } };
    const dione = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' }), groupedNavigation, 4,
      ['dione'],
    );
    const shepherd = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-2', assignedRoleId: 'shepherd-captain' }), groupedNavigation, 4,
    );

    expect(dione).toMatchObject({
      groupId: 'fleet-1', shipId: 'dione', currentCoordinate: '5143', pursuitDistance: 1,
      pursuitValue: 2, fleetGroupVesselIds: ['dione'],
    });
    expect(dione.knownCoordinates).toEqual(['0000', '5143']);
    expect(dione.navigationLogs).toHaveLength(1);
    expect(dione.navigationLogs[0]?.shipId).toBe('dione');
    expect(dione.knownSystems).toEqual({ 'system-01': '0000', 'system-02': '5143' });
    expect(dione.knownCoordinates).not.toContain('1413');
    expect(shepherd).toMatchObject({
      groupId: 'fleet-2', shipId: 'shepherd', currentCoordinate: '1413', pursuitDistance: 1,
      pursuitValue: 7,
    });
    expect(shepherd.navigationLogs).toHaveLength(1);
    expect(shepherd.navigationLogs[0]?.shipId).toBe('shepherd');
    expect(shepherd.knownCoordinates).not.toContain('5143');
  });

  it('records scanned coordinates for one ship and never serializes them to another ship', () => {
    const scanned = recordScoutedCoordinateForShip(navigation, 'dione', '6798');
    const repeated = recordScoutedCoordinateForShip(scanned, 'dione', '6798');
    const dione = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' }), repeated, 5,
    );
    const shepherd = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-2', assignedRoleId: 'shepherd-captain' }), repeated, 5,
    );

    expect(repeated.scoutedCoordinatesByShip).toEqual({ dione: ['6798'] });
    expect(dione.knownCoordinates).toContain('6798');
    expect(Object.values(dione.knownSystems)).toContain('6798');
    expect(shepherd.knownCoordinates).not.toContain('6798');
    expect(Object.values(shepherd.knownSystems)).not.toContain('6798');
    expect(JSON.stringify(shepherd)).not.toContain('6798');
  });

  it('loads only valid scouted coordinates for active ships and drops duplicates', () => {
    expect(navigationState({
      scoutedCoordinatesByShip: {
        dione: ['6798', '9999', '6798'],
        shepherd: ['1413'],
        capybara: ['8378'],
      },
    }, ['dione', 'shepherd']).scoutedCoordinatesByShip).toEqual({
      dione: ['6798'],
      shepherd: ['1413'],
    });
  });

  it('rejects a scout coordinate for an inactive ship or unprinted system', () => {
    expect(() => recordScoutedCoordinateForShip(navigation, 'capybara', '6798'))
      .toThrow(/active ship/i);
    expect(() => recordScoutedCoordinateForShip(navigation, 'dione', '9999'))
      .toThrow(/printed star system/i);
  });

  it('gives an unassigned member only the stable origin fix', () => {
    expect(playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-2', assignedRoleId: null }), navigation, 4,
    )).toEqual({
      groupId: 'fleet-2',
      fleetGroupVesselIds: [],
      knownCoordinates: ['0000'],
      knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0,
      navigationLogs: [],
      revision: 4,
    });
  });

  it('does not revive a former captain historical ship while they await a new role', () => {
    expect(playerDiscoveryProjection(
      player({
        fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain',
        replacementRoleId: null, replacementStatus: 'awaiting-re-role',
      }),
      navigation,
      5,
    )).toEqual({
      groupId: 'fleet-1',
      fleetGroupVesselIds: [],
      knownCoordinates: ['0000'],
      knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0,
      navigationLogs: [],
      revision: 5,
    });
  });
});

it('migrates legacy pursuit without allowing aliases to overwrite canonical state', () => {
  expect(pursuitGroups({}, { fleet: 2 })).toEqual({ 'fleet-1': 2 });
  expect(pursuitGroups({}, { fleet: 10, 'fleet-1': 2 })).toEqual({ 'fleet-1': 2 });
  expect(pursuitGroups({}, { 'fleet-1': 2, fleet: 10 })).toEqual({ 'fleet-1': 2 });
  expect(pursuitGroups({}, { 'fleet-1': 'bad', fleet: 10 })).toEqual({});
  expect(pursuitGroups({ pursuitGroups: { 'fleet-1': 4 } }, { fleet: 10 })).toEqual({ 'fleet-1': 4 });
});

it('validates complete pursuit authority before tolerant snapshot normalization', () => {
  expect(isValidPursuitAuthority({ fleet: 2 })).toBe(true);
  expect(isValidPursuitAuthority({ fleet: 10, 'fleet-1': 2, 'fleet-2': 4 })).toBe(true);
  expect(isValidPursuitAuthority({ 'fleet-1': 2, 'fleet-2': 4 })).toBe(true);
  expect(isValidPursuitAuthority({})).toBe(false);
  expect(isValidPursuitAuthority({ 'fleet-1': 2, 'fleet-2': 'bad' })).toBe(false);
  expect(isValidPursuitAuthority({ 'fleet-1': 2, bogus: 7 })).toBe(false);
});

it('advances each fleet group once while suppressing only a group in the Ion Nebula', () => {
  const current = navigationState({
    shipGalacticCoordinates: { dione: '5143', shepherd: '1096', aegis: '1096', icebreaker: '5143' },
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7, 'fleet-3': 9, 'fleet-4': 9 },
  }, ['dione', 'shepherd', 'aegis', 'icebreaker']);

  expect(advancePursuitForCycle(current, [
    { id: 'fleet-1', vesselIds: ['dione'] },
    { id: 'fleet-2', vesselIds: ['shepherd'] },
    { id: 'fleet-3', vesselIds: ['aegis', 'dione'] },
    { id: 'fleet-4', vesselIds: ['icebreaker'] },
  ], 'A').pursuitGroups).toEqual({
    'fleet-1': 4,
    'fleet-2': 7,
    'fleet-3': 10,
    'fleet-4': 10,
  });
});

it('forks a split fleet score before movement and keeps every group independent', () => {
  const before = navigationState({
    shipGalacticCoordinates: { dione: '0000', shepherd: '0000', quellon: '1413' },
    pursuitGroups: { 'fleet-1': 8, 'fleet-3': 5 },
  }, ['dione', 'shepherd', 'quellon']);
  const split = splitPursuitGroup(before, 'fleet-1', ['fleet-1', 'fleet-2']);

  expect(split.pursuitGroups).toEqual({ 'fleet-1': 8, 'fleet-2': 8, 'fleet-3': 5 });
  expect(before.pursuitGroups).toEqual({ 'fleet-1': 8, 'fleet-3': 5 });

  const moved = adjustPursuitForMovement(split, [
    { id: 'fleet-1', vesselIds: ['shepherd'] },
    { id: 'fleet-2', vesselIds: ['dione'] },
    { id: 'fleet-3', vesselIds: ['quellon'] },
  ], 'dione', '8378', 'A', '0000');
  expect(moved.pursuitGroups).toEqual({ 'fleet-1': 8, 'fleet-2': 2, 'fleet-3': 5 });
});

it('rejects missing, colliding, duplicate, and malformed pursuit split authority', () => {
  const current = navigationState({ pursuitGroups: { 'fleet-1': 4, 'fleet-3': 7 } }, []);
  expect(() => splitPursuitGroup(current, 'fleet-2', ['fleet-2', 'fleet-4']))
    .toThrow(/no pursuit authority/i);
  expect(() => splitPursuitGroup(current, 'fleet-1', ['fleet-1', 'fleet-3']))
    .toThrow(/already has pursuit authority/i);
  expect(() => splitPursuitGroup(current, 'fleet-1', ['fleet-2', 'fleet-2']))
    .toThrow(/two distinct canonical/i);
  expect(() => splitPursuitGroup(current, 'fleet-1', ['fleet-1', 'intruder']))
    .toThrow(/two distinct canonical/i);
  expect(() => splitPursuitGroup(
    current,
    'fleet-1',
    ['fleet-1', 'fleet-2', 'fleet-4'] as unknown as readonly [string, string],
  )).toThrow(/exactly two canonical/i);
  expect(() => splitPursuitGroup({
    ...current,
    pursuitGroups: { 'fleet-1': 4, 'fleet-3': 11 },
  }, 'fleet-1', ['fleet-1', 'fleet-2'])).toThrow(/malformed/i);
});

it.each([
  ['A', '1096'],
  ['B', '6931'],
  ['C', '6964'],
] as const)('resolves the Ion Nebula coordinate from selected chart %s', (chart, coordinate) => {
  const current = navigationState({
    shipGalacticCoordinates: { dione: coordinate },
    pursuitGroups: { 'fleet-1': 2 },
  }, ['dione']);
  expect(advancePursuitForCycle(
    current,
    [{ id: 'fleet-1', vesselIds: ['dione'] }],
    chart,
  ).pursuitGroups).toEqual({ 'fleet-1': 2 });
});

it('rejects an orphan pursuit score instead of guessing its group membership', () => {
  const current = navigationState({ pursuitGroups: { 'fleet-1': 2 } }, ['dione']);
  expect(() => advancePursuitForCycle(current, [], 'A')).toThrow(/no fleet-group authority/i);
  expect(() => advancePursuitForCycle(current, [
    { id: 'fleet-1', vesselIds: ['dione'] },
    { id: 'fleet-2', vesselIds: ['shepherd'] },
  ], 'A')).toThrow(/no pursuit authority/i);
});

it('reduces only the moving fleet group by the destination printed depth from 0000', () => {
  const current = navigationState({
    shipGalacticCoordinates: { dione: '0000', shepherd: '5143' },
    pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9 },
  }, ['dione', 'shepherd']);
  const groups = [
    { id: 'fleet-1', vesselIds: ['dione'] },
    { id: 'fleet-2', vesselIds: ['shepherd'] },
  ];

  const outbound = adjustPursuitForMovement(current, groups, 'dione', '8378', 'A', '0000');
  expect(outbound.pursuitGroups).toEqual({ 'fleet-1': 2, 'fleet-2': 9 });

  // #626: pursuit is recalculated from the distance after each jump, so one
  // system back toward 0000 raises it by one instead of subtracting depth 5 again.
  const oneStepHome = adjustPursuitForMovement(
    { ...outbound, shipGalacticCoordinates: { dione: '8378', shepherd: '5143' } },
    groups,
    'dione',
    '3068',
    'A',
    '8378',
  );
  expect(oneStepHome.pursuitGroups).toEqual({ 'fleet-1': 3, 'fleet-2': 9 });

  expect(adjustPursuitForMovement(current, groups, 'dione', '4888', 'A', '0000').pursuitGroups)
    .toEqual({ 'fleet-1': 1, 'fleet-2': 9 });
});

it('rejects ambiguous or unprinted movement pursuit authority', () => {
  const current = navigationState({
    shipGalacticCoordinates: { dione: '0000' },
    pursuitGroups: { 'fleet-1': 8 },
  }, ['dione']);
  expect(() => adjustPursuitForMovement(current, [], 'dione', '5143', 'A', '0000'))
    .toThrow(/exactly one fleet group/i);
  expect(() => adjustPursuitForMovement(current, [
    { id: 'fleet-1', vesselIds: ['dione'] },
    { id: 'fleet-2', vesselIds: ['dione'] },
  ], 'dione', '5143', 'A', '0000')).toThrow(/exactly one fleet group/i);
  expect(() => adjustPursuitForMovement(
    { ...current, pursuitGroups: {} },
    [{ id: 'fleet-1', vesselIds: ['dione'] }],
    'dione',
    '5143',
    'A',
    '0000',
  )).toThrow(/no pursuit authority/i);
  expect(() => adjustPursuitForMovement(
    current,
    [{ id: 'fleet-1', vesselIds: ['dione'] }],
    'dione',
    '9999',
    'A',
    '0000',
  )).toThrow(/unprinted/i);
});

it.each([
  ['A', '6964'],
  ['B', '2580'],
  ['C', '4753'],
] as const)('does not reduce pursuit at the selected chart %s Level 5 Planet', (chart, coordinate) => {
  const current = navigationState({
    shipGalacticCoordinates: { dione: '0000', shepherd: '5143' },
    pursuitGroups: { 'fleet-1': 8, 'fleet-2': 9 },
  }, ['dione', 'shepherd']);
  expect(adjustPursuitForMovement(current, [
    { id: 'fleet-1', vesselIds: ['dione'] },
    { id: 'fleet-2', vesselIds: ['shepherd'] },
  ], 'dione', coordinate, chart, '0000').pursuitGroups).toEqual({ 'fleet-1': 8, 'fleet-2': 9 });
});

// b2fix4 finding 4: a jump to the Level 5 Planet earns no Pursuit Track
// reduction, so arriving there withholds a reduction but still applies a rise:
// a retreat into it from a deeper system is not free, and a round trip through
// it can no longer lower pursuit.
describe('a jump into the Level 5 Planet never reduces pursuit but still raises it (b2fix4 finding 4)', () => {
  const group = [{ id: 'fleet-1', vesselIds: ['dione'] }];
  function jump(from: string, to: string, pursuit: number): number {
    const current = navigationState({
      shipGalacticCoordinates: { dione: to }, pursuitGroups: { 'fleet-1': pursuit },
    }, ['dione']);
    return adjustPursuitForMovement(current, group, 'dione', to, 'A', from).pursuitGroups['fleet-1']!;
  }

  it('raises pursuit by the distance lost when the group falls back into the Planet', () => {
    // Chart A: 6964 is the Planet at depth 4; 0853 is depth 5.
    expect(jump('0853', '6964', 5)).toBe(6);
  });

  it('gains nothing from a round trip out of a deeper system through the Planet', () => {
    const atPlanet = jump('0853', '6964', 5);
    expect(jump('6964', '0853', atPlanet)).toBe(5);
  });

  it('still withholds the reduction for a jump deeper into the Planet', () => {
    // 4454 is depth 3.
    expect(jump('4454', '6964', 5)).toBe(5);
  });
});

describe('pursuit is recalculated once per fleet-group jump from its distance to 0000 (#626)', () => {
  const sixShips = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
  const oneGroup = [{ id: 'fleet-1', vesselIds: sixShips }];
  /** Jump each ship in turn, as the movement callables do: after each move the navigation holds the new fix. */
  function jumpInTurn(start: Record<string, string>, pursuit: number, destination: string) {
    let current = navigationState({ shipGalacticCoordinates: start, pursuitGroups: { 'fleet-1': pursuit } }, sixShips);
    const scores: number[] = [];
    for (const shipId of sixShips) {
      const origin = current.shipGalacticCoordinates[shipId]!;
      const moved = { ...current, shipGalacticCoordinates: { ...current.shipGalacticCoordinates, [shipId]: destination } };
      current = adjustPursuitForMovement(moved, oneGroup, shipId, destination, 'A', origin);
      scores.push(current.pursuitGroups['fleet-1']!);
    }
    return scores;
  }

  it('reduces a group once when its six ships jump one system out of 0000', () => {
    const atStart = Object.fromEntries(sixShips.map((shipId) => [shipId, '0000']));
    // Cycle 1: 2 per turn, one system away from 0000.
    expect(jumpInTurn(atStart, 2, '5143')).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('reduces a group by the distance gained, not the full depth again, on a later jump', () => {
    const atDepthOne = Object.fromEntries(sixShips.map((shipId) => [shipId, '5143']));
    // Cycle 3 at depth 1 is 6 - 1 = 5; the fleet then jumps to depth 2: 6 - 2 = 4.
    expect(jumpInTurn(atDepthOne, 5, '9997')).toEqual([4, 4, 4, 4, 4, 4]);
  });

  it('raises pursuit when the group falls back toward 0000', () => {
    const current = navigationState({
      shipGalacticCoordinates: { dione: '5143' }, pursuitGroups: { 'fleet-1': 9 },
    }, ['dione']);
    expect(adjustPursuitForMovement(current, [{ id: 'fleet-1', vesselIds: ['dione'] }], 'dione', '0000', 'A', '5143')
      .pursuitGroups).toEqual({ 'fleet-1': 10 });
  });
});

it('replaces a player projection so valid pursuit becomes pending when authority disappears', () => {
  const set = vi.fn();
  const ref = { path: 'sessions/s1/playerDiscoveries/u1' };
  const owner = player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' });
  writePlayerDiscoveryProjection(
    { set } as never,
    ref as never,
    owner,
    { ...navigation, pursuitGroups: { 'fleet-1': 2 } },
    5,
  );
  writePlayerDiscoveryProjection(
    { set } as never,
    ref as never,
    owner,
    { ...navigation, pursuitGroups: {} },
    6,
  );
  writePlayerDiscoveryProjection(
    { set } as never,
    ref as never,
    player({ fleetGroupId: 'fleet-2', assignedRoleId: 'dione-captain' }),
    { ...navigation, pursuitGroups: { 'fleet-1': 2 } },
    7,
  );

  expect(set.mock.calls[0]?.[1]).toMatchObject({ pursuitValue: 2, revision: 5 });
  expect(set.mock.calls[1]?.[1]).not.toHaveProperty('pursuitValue');
  expect(set.mock.calls[1]?.[1]).toMatchObject({ groupId: 'fleet-1', revision: 6 });
  expect(set.mock.calls[1]).toHaveLength(2);
  expect(set.mock.calls[2]?.[1]).not.toHaveProperty('pursuitValue');
  expect(set.mock.calls[2]?.[1]).toMatchObject({ groupId: 'fleet-2', revision: 7 });
});

it('replacement entitlement supersedes historical assignment without a fallback', () => {
  const fields = { fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' };
  const replacement = playerDiscoveryProjection(player({ ...fields, replacementRoleId: 'rosal-militia-leader' }), navigation, 5);
  expect(replacement.shipId).toBe('shepherd');
  expect(replacement.knownCoordinates).toEqual(['0000', '1413']);
  for (const replacementRoleId of ['wolf-commander', 'unknown-role', 7]) {
    const revoked = playerDiscoveryProjection(player({ ...fields, replacementRoleId }), navigation, 5);
    expect(revoked.shipId).toBeUndefined();
    expect(revoked.knownCoordinates).toEqual(['0000']);
    expect(revoked.navigationLogs).toEqual([]);
  }
});

it('uses server-only current-group berth for the passenger own discovery projection', () => {
  const subject = player({ assignedRoleId: 'wing-commander', fleetGroupId: 'fleet-2' });
  expect(playerDiscoveryProjection(subject, navigation, 5, ['shepherd'], undefined, 'alice', 'shepherd').shipId)
    .toBe('shepherd');
  expect(playerShipId(player({ assignedRoleId: 'wing-commander', fleetGroupId: 'fleet-2',
    fleetTaxiHostShipId: 'shepherd' }) as never)).toBe('aegis');
});

it('projects only committed mission craft carried by the current fleet group', () => {
  const state = { ...navigation, missionCommittedCraftIdsByHostShip: {
    shepherd: ['shepherd', 'hummingbird'], dione: ['dione', 'starlight'],
  } };
  const result = playerDiscoveryProjection(player({ fleetGroupId: 'fleet-2' }), state, 5, ['shepherd'], undefined, 'alice', 'shepherd');
  expect(result.missionCommittedCraftIds).toEqual(['hummingbird', 'shepherd']);
});

it('keeps mission exploration knowledge bound to a UID across navigation refreshes and role changes', () => {
  const state = navigationState({ ...navigation, missionExploredCoordinatesByUid: {
    alice: ['4454', '5143'], bob: ['1413'],
  } }, ['dione', 'shepherd']);
  const alice = playerDiscoveryProjection(player({ assignedRoleId: 'shepherd-captain', fleetGroupId: 'fleet-2' }),
    state, 4, ['shepherd'], undefined, 'alice');
  const stranger = playerDiscoveryProjection(player({ assignedRoleId: 'shepherd-captain', fleetGroupId: 'fleet-2' }),
    state, 4, ['shepherd'], undefined, 'stranger');
  expect(alice.knownCoordinates).toEqual(expect.arrayContaining(['4454', '5143']));
  expect(stranger.knownCoordinates).not.toContain('4454');
  expect(alice.navigationLogs).toEqual(navigation.shipNavigationLogs.shepherd);
  const tx = { set: vi.fn() };
  writePlayerDiscoveryProjection(tx as never, firestore.doc('sessions/s1/playerDiscoveries/alice'),
    player({ fleetGroupId: 'fleet-2' }) as never, state, 5);
  expect(tx.set.mock.calls[0]?.[1].knownCoordinates).toEqual(expect.arrayContaining(['4454', '5143']));
});

it.each(['__proto__', 'constructor', 'toString'])('projects reserved-name UID %s using only its own mission knowledge', uid => {
  const foreignState = navigationState({ ...navigation, missionExploredCoordinatesByUid: { alice: ['4454'] } }, ['dione', 'shepherd']);
  const subject = player({ assignedRoleId: 'shepherd-captain', fleetGroupId: 'fleet-2' });
  const foreign = playerDiscoveryProjection(subject, foreignState, 5, ['shepherd'], undefined, uid);
  expect(foreign.knownCoordinates).toEqual(['0000', '1413']);
  const ownState = navigationState({ ...navigation, missionExploredCoordinatesByUid: Object.fromEntries([
    ['alice', ['5143']], [uid, ['4454']],
  ]) }, ['dione', 'shepherd']);
  const own = playerDiscoveryProjection(subject, ownState, 6, ['shepherd'], undefined, uid);
  expect(own.knownCoordinates).toContain('4454');
  expect(own.knownCoordinates).not.toContain('5143');
});

// #654: while the fleet is split, a member who joined with no role, seat or
// console waits in a holding area. The server keeps them in fleet-1 only as a
// holding place, so their private discovery projection carries no part's ships,
// pursuit, candidate reveals or mission craft, only their own knowledge.
describe('the discovery projection of a member held for placement (#654)', () => {
  const held = player({ fleetGroupId: 'fleet-1', assignedRoleId: null, replacementRoleId: null,
    seatId: null, activeConsoleRoleId: null });
  const reveals = [{ code: 'N' as const, title: 'Ring world sighted' }];
  const withParts = (pursuitGroups: Record<string, number>) => ({
    ...navigation, pursuitGroups, missionCommittedCraftIdsByHostShip: { dione: ['starlight'] },
    missionExploredCoordinatesByUid: { newcomer: ['6798'] },
  });

  it('writes no part\'s data for a held member while the fleet is split', () => {
    const set = vi.fn();
    writePlayerDiscoveryProjection({ set }, firestore.doc('sessions/s1/playerDiscoveries/newcomer'), held,
      withParts({ 'fleet-1': 2, 'fleet-2': 7 }), 4, ['dione'], reveals);
    const written = set.mock.calls[0]?.[1] as Record<string, unknown>;

    expect(written).toMatchObject({ groupId: 'fleet-1', fleetGroupVesselIds: [], revision: 4,
      knownCoordinates: ['0000', '6798'], navigationLogs: [] });
    for (const key of ['pursuitValue', 'candidateReveals', 'missionCommittedCraftIds', 'shipId', 'currentCoordinate']) {
      expect(written).not.toHaveProperty(key);
    }
    expect(JSON.stringify(written)).not.toContain('dione');
  });

  it('keeps a roleless member\'s group data while the fleet is whole', () => {
    expect(playerDiscoveryProjection(held, withParts({ 'fleet-1': 2 }), 4, ['dione', 'shepherd'], reveals, 'newcomer'))
      .toMatchObject({ groupId: 'fleet-1', fleetGroupVesselIds: ['dione', 'shepherd'], pursuitValue: 2,
        candidateReveals: reveals, missionCommittedCraftIds: ['starlight'] });
  });

  it('gives a placed late joiner their ship\'s part as before', () => {
    expect(playerDiscoveryProjection(player({ fleetGroupId: 'fleet-2', replacementRoleId: 'rosal-militia-leader' }),
      withParts({ 'fleet-1': 2, 'fleet-2': 7 }), 4, ['shepherd'], reveals, 'newcomer'))
      .toMatchObject({ groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], pursuitValue: 7, candidateReveals: reveals });
  });
});

// #629 (coordinator follow-up): a destroyed ship, or one whose fleet actions are closed, is no
// longer part of the fleet, so it does not count toward its group's distance from 0000. The score
// credits the distance at its last recalculation, so a group whose deepest ship left play gets
// that distance back at its next recalculation, once. Depths: 1413 is 1, 9997 is 2, 8378 is 6.
describe('pursuit distance counts only ships still in play (#629)', () => {
  const ships = ['aegis', 'quellon'];
  const group = [{ id: 'fleet-1', vesselIds: ships }];
  const quellonDestroyed = (shipId: string) => shipId === 'quellon';

  it('measures a jump from the ships in play, once refunding a destroyed leader\'s distance', () => {
    // The Quellon led the group to 8378 (credited 6) and was destroyed there.
    const start = navigationState({ shipGalacticCoordinates: { aegis: '1413', quellon: '8378' },
      pursuitGroups: { 'fleet-1': 3 } }, ships);
    const first = adjustPursuitForMovement(
      { ...start, shipGalacticCoordinates: { ...start.shipGalacticCoordinates, aegis: '9997' } },
      group, 'aegis', '9997', 'A', '1413', quellonDestroyed);
    // Credited 6, now 2 in play: 3 + 4.
    expect(first.pursuitGroups).toEqual({ 'fleet-1': 7 });
    expect(first.pursuitGroupDistances).toEqual({ 'fleet-1': 2 });
    const second = adjustPursuitForMovement(
      { ...first, shipGalacticCoordinates: { ...first.shipGalacticCoordinates, aegis: '1413' } },
      group, 'aegis', '1413', 'A', '9997', quellonDestroyed);
    // Credited 2, now 1: the refund is not repeated.
    expect(second.pursuitGroups).toEqual({ 'fleet-1': 8 });
    expect(second.pursuitGroupDistances).toEqual({ 'fleet-1': 1 });
  });

  it('refunds a destroyed leader\'s distance once at the cycle advance', () => {
    const start = navigationState({ shipGalacticCoordinates: { aegis: '1413', quellon: '8378' },
      pursuitGroups: { 'fleet-1': 1 } }, ships);
    const first = advancePursuitForCycle(start, group, 'A', new Set(), quellonDestroyed);
    // +2 for the cycle, and credited 6 is now 1 in play: 1 + 2 + 5.
    expect(first.pursuitGroups).toEqual({ 'fleet-1': 8 });
    expect(first.pursuitGroupDistances).toEqual({ 'fleet-1': 1 });
    expect(advancePursuitForCycle(first, group, 'A', new Set(), quellonDestroyed).pursuitGroups)
      .toEqual({ 'fleet-1': 10 });
  });
});

// Table parity C1: each recalculation records, for the group it moved, the
// before/after score and distance and why, so the part's own pursuit tracker can
// show the calculation receipt the assistant facilitator would read out.
describe('each pursuit recalculation records its receipt for the group it changed (table parity C1)', () => {
  const ships = ['aegis', 'quellon'];
  const group = [{ id: 'fleet-1', vesselIds: ships }];
  const quellonDestroyed = (shipId: string) => shipId === 'quellon';

  it('records the cycle rise and a destroyed leader\'s refund at the cycle advance', () => {
    const start = navigationState({ shipGalacticCoordinates: { aegis: '1413', quellon: '8378' },
      pursuitGroups: { 'fleet-1': 1 } }, ships);
    expect(advancePursuitForCycle(start, group, 'A', new Set(), quellonDestroyed).pursuitGroupChanges).toEqual({
      'fleet-1': { cause: 'cycle', scoreBefore: 1, scoreAfter: 8, distanceBefore: 6, distanceAfter: 1,
        cycleRise: 2, shipLeftPlay: true },
    });
  });

  it('records a jump that carried the group one system deeper', () => {
    const start = navigationState({ shipGalacticCoordinates: { aegis: '0000', quellon: '0000' },
      pursuitGroups: { 'fleet-1': 4 } }, ships);
    const moved = adjustPursuitForMovement(
      { ...start, shipGalacticCoordinates: { ...start.shipGalacticCoordinates, aegis: '1413' } },
      group, 'aegis', '1413', 'A', '0000');
    expect(moved.pursuitGroupChanges).toEqual({
      'fleet-1': { cause: 'jump', scoreBefore: 4, scoreAfter: 3, distanceBefore: 0, distanceAfter: 1, cycleRise: 0 },
    });
  });

  it('keeps every other group\'s receipt and records a hold for a group with no ship in play', () => {
    const groups = [{ id: 'fleet-1', vesselIds: ['aegis'] }, { id: 'fleet-2', vesselIds: ['quellon'] }];
    const start = navigationState({ shipGalacticCoordinates: { aegis: '1413', quellon: '8378' },
      pursuitGroups: { 'fleet-1': 3, 'fleet-2': 5 } }, ships);
    const advanced = advancePursuitForCycle(start, groups, 'A', new Set(), quellonDestroyed);
    expect(advanced.pursuitGroupChanges).toEqual({
      'fleet-1': { cause: 'cycle', scoreBefore: 3, scoreAfter: 5, distanceBefore: 1, distanceAfter: 1, cycleRise: 2 },
      'fleet-2': { cause: 'cycle', scoreBefore: 5, scoreAfter: 5, distanceBefore: 6, distanceAfter: 6, cycleRise: 0,
        hold: 'no-ship-in-play' },
    });
  });
});

// Table parity C1 (security): a part reads only its own pursuit receipt. Part 1
// never receives part 2's distance or the cause of part 2's last change.
describe('a member\'s discovery projection carries only its own part\'s pursuit receipt (table parity C1)', () => {
  const ships = ['aegis', 'quellon'];
  const groups = [{ id: 'fleet-1', vesselIds: ['aegis'] }, { id: 'fleet-2', vesselIds: ['quellon'] }];
  const start = navigationState({ shipGalacticCoordinates: { aegis: '1413', quellon: '8378' },
    pursuitGroups: { 'fleet-1': 3, 'fleet-2': 5 } }, ships);
  const advanced = advancePursuitForCycle(start, groups, 'A');

  it('gives part 1 its own receipt and nothing of part 2', () => {
    const projection = playerDiscoveryProjection(player({ role: 'player', fleetGroupId: 'fleet-1',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' }), advanced, 4, ['aegis']);
    expect(projection.pursuitChange).toEqual({ cause: 'cycle', scoreBefore: 3, scoreAfter: 5,
      distanceBefore: 1, distanceAfter: 1, cycleRise: 2 });
    const serialized = JSON.stringify(projection);
    expect(serialized).not.toContain('fleet-2');
    expect(serialized).not.toContain('"distanceAfter":6');
    expect(serialized).not.toContain('pursuitGroupDistances');
    expect(serialized).not.toContain('pursuitGroupChanges');
  });

  it('gives a member held for placement no part\'s receipt', () => {
    const projection = playerDiscoveryProjection(player({ role: 'player', fleetGroupId: 'fleet-1',
      assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null }), advanced, 4, []);
    expect(projection).not.toHaveProperty('pursuitChange');
  });
});

// #655 S2: the printed chart holds pursuit while every ship of a part sits in the
// Ion Nebula, and a jump into the Level 5 Planet never reduces it (organiser star
// chart, codes I and G). Chart A: 1096 is the Ion Nebula and 6964 the Level 5 Planet.
describe('the pursuit site rule in the reader\'s own discovery projection (#655)', () => {
  const at = (coordinates: Record<string, string>) => ({
    ...navigationState({ shipGalacticCoordinates: coordinates, pursuitGroups: { 'fleet-1': 6 } },
      Object.keys(coordinates)),
  });
  const captain = player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' });

  it('says pursuit holds while every ship of the reader\'s part is in the Ion Nebula', () => {
    expect(playerDiscoveryProjection(captain, at({ dione: '1096', shepherd: '1096' }), 4,
      ['dione', 'shepherd'], undefined, 'u1', undefined, 'A')).toMatchObject({ pursuitSiteRule: 'holds' });
  });

  it('says nothing once one ship of the part is outside the Ion Nebula', () => {
    expect(playerDiscoveryProjection(captain, at({ dione: '1096', shepherd: '5143' }), 4,
      ['dione', 'shepherd'], undefined, 'u1', undefined, 'A')).not.toHaveProperty('pursuitSiteRule');
  });

  it('reads the selected chart, not chart A\'s systems', () => {
    expect(playerDiscoveryProjection(captain, at({ dione: '1096', shepherd: '1096' }), 4,
      ['dione', 'shepherd'], undefined, 'u1', undefined, 'B')).not.toHaveProperty('pursuitSiteRule');
  });

  it('says the jump did not reduce pursuit while the reader\'s ship is at the Level 5 Planet', () => {
    expect(playerDiscoveryProjection(captain, at({ dione: '6964', shepherd: '5143' }), 4,
      ['dione', 'shepherd'], undefined, 'u1', undefined, 'A')).toMatchObject({ pursuitSiteRule: 'no-reduction' });
  });

  it('writes the rule through the projection writer', () => {
    const set = vi.fn();
    writePlayerDiscoveryProjection({ set }, firestore.doc('sessions/s1/playerDiscoveries/u1'), captain,
      at({ dione: '1096', shepherd: '1096' }), 4, ['dione', 'shepherd'], undefined, undefined, 'A');
    expect(set.mock.calls[0]?.[1]).toMatchObject({ pursuitSiteRule: 'holds' });
  });

  it('gives a member held for placement no rule', () => {
    const held = player({ fleetGroupId: 'fleet-1', assignedRoleId: null, replacementRoleId: null,
      seatId: null, activeConsoleRoleId: null });
    const split = { ...at({ dione: '1096', shepherd: '1096' }), pursuitGroups: { 'fleet-1': 6, 'fleet-2': 6 } };
    expect(playerDiscoveryProjection(held, split, 4, ['dione', 'shepherd'], undefined, 'u1', undefined, 'A'))
      .not.toHaveProperty('pursuitSiteRule');
  });
});

// #665: a ship left in the caught system at pursuit 10 sees, for each system an emergency
// jump can reach, the pursuit that jump would leave it at. Only its own ship's list reaches
// a member, and the Level 5 Planet's "no reduction" shows only where the ship already knows
// that system (the player chart is unlabelled).
describe('emergency jump destinations in a member projection (#665)', () => {
  // The AEGIS took its emergency jump one system out; the Dione and the Icebreaker are still at 0000.
  const caught = navigationState({
    shipGalacticCoordinates: { aegis: '5143', dione: '0000', icebreaker: '0000', shepherd: '1413' },
    pursuitGroups: { 'fleet-1': 9, 'fleet-2': 4 },
  }, ['aegis', 'dione', 'icebreaker', 'shepherd']);
  const partShips = ['aegis', 'dione', 'icebreaker'];
  const expectedFromStart = [
    ['5143', 9], ['1413', 9], ['9997', 8], ['6837', 8], ['0488', 8], ['6931', 7], ['4454', 7],
    ['4753', 6], ['1096', 6], ['6964', 6], ['2580', 5], ['3068', 5], ['0853', 5], ['6943', 5],
    ['6798', 4], ['8378', 4], ['1964', 4], ['1380', 3], ['1836', 3], ['0408', 3], ['4888', 3],
  ].map(([coordinate, pursuitValue]) => ({ coordinate, pursuitValue }));

  it('lists every reachable system with the pursuit it would leave a ship still in the caught system', () => {
    const dione = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' }), caught, 3, partShips,
      undefined, 'u-dione', undefined, 'A',
    );
    expect(dione.emergencyJumpDestinations).toEqual(expectedFromStart);
  });

  it('applies the Level 5 Planet only where the ship already knows that system', () => {
    const scouted = recordScoutedCoordinateForShip(caught, 'dione', '6964');
    const dione = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' }), scouted, 3, partShips,
      undefined, 'u-dione', undefined, 'A',
    );
    // Chart A's Level 5 Planet is 6964. Review 9 S1 (literal rule, fail-closed): jumping there earns no
    // Pursuit Track reduction, so a caught ship's emergency jump there leaves it at 10, not the part's 9.
    expect(dione.emergencyJumpDestinations).toContainEqual({ coordinate: '6964', pursuitValue: 10 });
  });

  it('keeps a caught ship at 10 for the known Level 5 Planet even inside the part\'s credited distance (review 9 S1)', () => {
    // Order P2: the AEGIS and the Icebreaker already jumped seven systems out, so the part is at 3 and
    // credits 7. The Dione is still at 0000, at 3 + 7 - 0 = 10. The Level 5 Planet (6964) is 4 out,
    // inside the credit, so the part-level rule would give it 3 + 7 - 4 = 6; the jump reduces nothing.
    const p2 = recordScoutedCoordinateForShip(navigationState({
      shipGalacticCoordinates: { aegis: '1836', dione: '0000', icebreaker: '1836' },
      pursuitGroups: { 'fleet-1': 3 }, pursuitGroupDistances: { 'fleet-1': 7 },
    }, ['aegis', 'dione', 'icebreaker']), 'dione', '6964');
    const dione = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain' }), p2, 3, partShips,
      undefined, 'u-dione', undefined, 'A',
    );
    expect(dione.emergencyJumpDestinations).toContainEqual({ coordinate: '6964', pursuitValue: 10 });
    expect(dione.emergencyJumpDestinations).toContainEqual({ coordinate: '4753', pursuitValue: 6 });
  });

  it('gives no list to a ship that is no longer at pursuit 10, or to a member of another part', () => {
    const aegis = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-1', assignedRoleId: 'admiral' }), caught, 3, partShips,
      undefined, 'u-aegis', undefined, 'A',
    );
    const shepherd = playerDiscoveryProjection(
      player({ fleetGroupId: 'fleet-2', assignedRoleId: 'shepherd-captain' }), caught, 3, ['shepherd'],
      undefined, 'u-shepherd', undefined, 'A',
    );
    expect(aegis).not.toHaveProperty('emergencyJumpDestinations');
    expect(shepherd).not.toHaveProperty('emergencyJumpDestinations');
  });
});

// #645 SP-O1: a berth is a placement trace. While the member's current role has no ship (dead and
// awaiting a re-role, the Wolf Commander, released, an observer, the Press holder, a joint engineer),
// their readable projection names no ship and carries no ship's navigation, whatever the berth says.
it.each([
  ['awaiting a re-role', { assignedRoleId: 'dione-captain', replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ['the Wolf Commander', { assignedRoleId: 'dione-captain', replacementRoleId: 'wolf-commander' }],
  ['released, with no role', { assignedRoleId: null }],
  ['an observer', { role: 'gm' }],
  ['the Press holder', { activeConsoleRoleId: 'press-officer' }],
  ['a joint engineer', { assignedRoleId: 'joint-engineering-quellon-refinery' }],
])('publishes no ship from a berth while the member is %s', (_state, fields) => {
  const projection = playerDiscoveryProjection(player({ fleetGroupId: 'fleet-1', ...fields }), navigation, 5,
    ['dione', 'shepherd'], undefined, 'alice', 'dione');
  expect(projection.shipId).toBeUndefined();
  expect(projection).not.toHaveProperty('currentCoordinate');
  expect(projection.knownCoordinates).toEqual(['0000']);
  expect(projection.navigationLogs).toEqual([]);
});

// #645 R2-S2: New Eden candidates are found by a part of the fleet and shared by talking. An ended
// role (dead and awaiting a re-role, or the Wolf Commander) no longer serves that part, so their own
// projection carries no candidates. They keep the pursuit, the vessel ids and the mission craft.
describe('the discovery projection of an ended role (#645)', () => {
  const reveals = [{ code: 'P' as const, title: 'Ancient Space Station' }];
  const withPursuit = { ...navigation, pursuitGroups: { 'fleet-1': 3 } };

  it.each([
    ['awaiting a re-role', { assignedRoleId: 'dione-captain', replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
    ['the Wolf Commander', { assignedRoleId: 'dione-captain', replacementRoleId: 'wolf-commander', replacementStatus: null }],
  ])('carries no candidate to a member who is %s', (_state, fields) => {
    const projection = playerDiscoveryProjection(player({ fleetGroupId: 'fleet-1', ...fields }), withPursuit, 5,
      ['dione', 'shepherd'], reveals, 'alice', 'dione');
    expect(projection).not.toHaveProperty('candidateReveals');
    expect(projection).toMatchObject({ groupId: 'fleet-1', fleetGroupVesselIds: ['dione', 'shepherd'], pursuitValue: 3 });
  });

  it('keeps the candidates of a member re-roled into a ship role', () => {
    expect(playerDiscoveryProjection(player({ fleetGroupId: 'fleet-1', assignedRoleId: 'dione-captain',
      replacementRoleId: 'vip-host', replacementStatus: null }), withPursuit, 5, ['dione', 'shepherd'], reveals, 'alice'))
      .toMatchObject({ shipId: 'dione', candidateReveals: reveals });
  });
});
