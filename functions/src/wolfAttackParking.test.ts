import { expect, it } from 'vitest';
import {
  WOLF_ATTACK_HOST_TIE_ORDER,
  nearestWolfAttackHost,
  resolveWolfAttackShuttleParking,
} from './wolfAttackParking';
import type { ShuttleTransitState } from './shuttleTransit';
import { retainShuttlesFromDestroyedHost, type RetainedShuttleState } from './retainedShuttles';

const departedAt = '2026-09-21T18:00:00.000Z';
const arrivesAt = '2026-09-21T18:01:00.000Z';
const transit = (fields: Partial<ShuttleTransitState> = {}): ShuttleTransitState => ({
  status: 'in-transit', requestId: 'departure-1', transitRequestId: 'transit-1',
  shuttleId: 'starlight', holderUid: 'holder', fleetGroupId: 'fleet-1',
  originShipId: 'aegis', destinationShipId: 'dione', cycle: 2, controlRevision: 1,
  requestedAt: departedAt, revision: 1,
  originDepartedAt: departedAt,
  routeLegs: [{ fromShipId: 'aegis', toShipId: 'dione',
    originPosition: { x: 0, y: 0, z: 0 }, destinationPosition: { x: -0.32, y: 0.18, z: 0.22 },
    departedAt, arrivesAt }],
  originPosition: { x: 0, y: 0, z: 0 }, currentPosition: { x: 0, y: 0, z: 0 },
  destinationPosition: { x: -0.32, y: 0.18, z: 0.22 },
  velocity: { x: -0.32 / 60, y: 0.18 / 60, z: 0.22 / 60 },
  departedAt, arrivesAt,
  ...fields,
});

it('selects the ship nearest to the craft authoritative local transit position', () => {
  expect(nearestWolfAttackHost({ x: 0, y: 0, z: 0 }, [
    { shipId: 'refinery-124', position: { x: 5, y: 0, z: 0 } },
    { shipId: 'dione', position: { x: 1, y: 0, z: 0 } },
    { shipId: 'aegis', position: { x: 2, y: 0, z: 0 } },
  ])).toEqual({
    shipId: 'dione',
    position: { x: 1, y: 0, z: 0 },
    distanceSquared: 1,
    tiedHostIds: ['dione'],
  });
});

it('resolves exact equal distances by one explicit canonical vessel order', () => {
  expect(WOLF_ATTACK_HOST_TIE_ORDER).toEqual([
    'aegis', 'dione', 'icebreaker', 'capybara', 'shepherd', 'quellon', 'refinery-124',
  ]);
  const candidates = [
    { shipId: 'refinery-124', position: { x: 0, y: -1, z: 0 } },
    { shipId: 'dione', position: { x: -1, y: 0, z: 0 } },
    { shipId: 'aegis', position: { x: 1, y: 0, z: 0 } },
  ] as const;
  expect(nearestWolfAttackHost({ x: 0, y: 0, z: 0 }, candidates)).toEqual({
    shipId: 'aegis',
    position: { x: 1, y: 0, z: 0 },
    distanceSquared: 1,
    tiedHostIds: ['aegis', 'dione', 'refinery-124'],
  });
  expect(nearestWolfAttackHost({ x: 0, y: 0, z: 0 }, [...candidates].reverse())).toEqual(
    nearestWolfAttackHost({ x: 0, y: 0, z: 0 }, candidates),
  );
});

it('applies the same order when only expansion and later core hosts are tied', () => {
  expect(nearestWolfAttackHost({ x: 0, y: 0, z: 0 }, [
    { shipId: 'shepherd', position: { x: 1, y: 0, z: 0 } },
    { shipId: 'capybara', position: { x: 0, y: 1, z: 0 } },
    { shipId: 'quellon', position: { x: 0, y: 0, z: 1 } },
  ])).toMatchObject({ shipId: 'capybara', tiedHostIds: ['capybara', 'shepherd', 'quellon'] });
});

it.each([
  ['no candidates', { x: 0, y: 0, z: 0 }, []],
  ['invalid craft position', { x: Number.NaN, y: 0, z: 0 }, [{ shipId: 'aegis', position: { x: 0, y: 0, z: 0 } }]],
  ['unknown host', { x: 0, y: 0, z: 0 }, [{ shipId: 'wolf-ship', position: { x: 1, y: 0, z: 0 } }]],
  ['invalid host position', { x: 0, y: 0, z: 0 }, [{ shipId: 'aegis', position: { x: Infinity, y: 0, z: 0 } }]],
  ['overflowing distance', { x: -1e308, y: 0, z: 0 }, [{ shipId: 'aegis', position: { x: 1e308, y: 0, z: 0 } }]],
  ['duplicate host', { x: 0, y: 0, z: 0 }, [
    { shipId: 'aegis', position: { x: 0, y: 0, z: 0 } },
    { shipId: 'aegis', position: { x: 1, y: 0, z: 0 } },
  ]],
] as const)('rejects %s rather than inventing a parking result', (_label, position, candidates) => {
  expect(() => nearestWolfAttackHost(position, candidates)).toThrow();
});

it('retains a legally docked shuttle at its zero-distance host', () => {
  expect(resolveWolfAttackShuttleParking({
    shuttleIds: ['starlight'], activeVesselIds: ['aegis', 'dione'],
    dockings: [{ shuttleId: 'starlight', shipId: 'dione', dockedAt: 'earlier' }],
    transits: [], fleetGroups: [{ id: 'fleet-1', vesselIds: ['aegis', 'dione'] }],
    cycle: 2, parkedAt: '2026-09-21T18:00:30.000Z',
  })).toEqual({
    dockings: [{ shuttleId: 'starlight', shipId: 'dione', dockedAt: 'earlier' }],
    decisions: [{
      craftId: 'starlight', source: 'docked', hostShipId: 'dione',
      distanceSquared: 0, tiedHostIds: ['dione'],
    }],
    clearedTransitIds: [],
  });
});

it('parks an in-flight midpoint tie by policy and clears its transit authority', () => {
  const result = resolveWolfAttackShuttleParking({
    shuttleIds: ['starlight'], activeVesselIds: ['aegis', 'dione'], dockings: [],
    transits: [transit()], fleetGroups: [{ id: 'fleet-1', vesselIds: ['dione', 'aegis'] }],
    cycle: 2, parkedAt: '2026-09-21T18:00:30.000Z',
  });
  expect(result).toMatchObject({
    dockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-09-21T18:00:30.000Z' }],
    decisions: [{
      craftId: 'starlight', source: 'in-transit', hostShipId: 'aegis',
      tiedHostIds: ['aegis', 'dione'],
    }],
    clearedTransitIds: ['starlight'],
  });
});

it('parks an in-flight craft at the physically nearer group-local ship', () => {
  expect(resolveWolfAttackShuttleParking({
    shuttleIds: ['starlight'], activeVesselIds: ['aegis', 'dione', 'icebreaker'], dockings: [],
    transits: [transit()], fleetGroups: [
      { id: 'fleet-1', vesselIds: ['aegis', 'dione'] },
      { id: 'fleet-2', vesselIds: ['icebreaker'] },
    ],
    cycle: 2, parkedAt: '2026-09-21T18:00:45.000Z',
  }).decisions[0]).toMatchObject({
    source: 'in-transit', hostShipId: 'dione', tiedHostIds: ['dione'],
  });
});

it('keeps a retargeted in-flight leg eligible for authoritative attack parking', () => {
  const retargetedTransit = transit({
    destinationShipId: 'icebreaker',
    revision: 2,
    currentPosition: { x: -0.16, y: 0.09, z: 0.11 },
    destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
    velocity: { x: 0.42 / 60, y: -0.21 / 60, z: 0.17 / 60 },
    departedAt: '2026-09-21T18:00:30.000Z',
    arrivesAt: '2026-09-21T18:01:30.000Z',
    routeLegs: [
      { fromShipId: 'aegis', toShipId: 'dione', originPosition: { x: 0, y: 0, z: 0 },
        destinationPosition: { x: -0.32, y: 0.18, z: 0.22 },
        departedAt, arrivesAt },
      { fromShipId: 'dione', toShipId: 'icebreaker',
        originPosition: { x: -0.16, y: 0.09, z: 0.11 },
        destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
        departedAt: '2026-09-21T18:00:30.000Z', arrivesAt: '2026-09-21T18:01:30.000Z' },
    ],
  });
  const result = resolveWolfAttackShuttleParking({
    shuttleIds: ['starlight'], activeVesselIds: ['aegis', 'dione', 'icebreaker'],
    dockings: [], transits: [retargetedTransit], fleetGroups: [
      { id: 'fleet-1', vesselIds: ['aegis', 'dione', 'icebreaker'] },
    ], cycle: 2, parkedAt: '2026-09-21T18:00:45.000Z',
  });
  expect(result.decisions[0]).toMatchObject({ craftId: 'starlight', source: 'in-transit' });
  expect(result.clearedTransitIds).toEqual(['starlight']);
});

it('never crosses a split-fleet boundary even when another group ship is physically closer', () => {
  const splitTransit = transit({
    originShipId: 'quellon', destinationShipId: 'refinery-124',
    routeLegs: [{ fromShipId: 'quellon', toShipId: 'refinery-124',
      originPosition: { x: -0.28, y: -0.08, z: -0.26 },
      destinationPosition: { x: 0.09, y: 0.32, z: 0.31 }, departedAt, arrivesAt }],
    originPosition: { x: -0.28, y: -0.08, z: -0.26 },
    currentPosition: { x: -0.28, y: -0.08, z: -0.26 },
    destinationPosition: { x: 0.09, y: 0.32, z: 0.31 },
    velocity: { x: 0.37 / 60, y: 0.4 / 60, z: 0.57 / 60 },
  });
  const result = resolveWolfAttackShuttleParking({
    shuttleIds: ['starlight'], activeVesselIds: ['aegis', 'quellon', 'refinery-124'],
    dockings: [], transits: [splitTransit],
    fleetGroups: [
      { id: 'fleet-1', vesselIds: ['quellon', 'refinery-124'] },
      { id: 'fleet-2', vesselIds: ['aegis'] },
    ],
    cycle: 2, parkedAt: '2026-09-21T18:00:30.000Z',
  });
  expect(result.decisions[0]).toMatchObject({
    hostShipId: 'quellon', tiedHostIds: ['quellon', 'refinery-124'],
  });
  expect(result.decisions[0]!.tiedHostIds).not.toContain('aegis');
});

it.each([
  ['missing source', { dockings: [], transits: [] }],
  ['simultaneous dock and transit', {
    dockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'earlier' }],
    transits: [transit()],
  }],
  ['stale cycle', { dockings: [], transits: [transit({ cycle: 1 })] }],
  ['future departure', { dockings: [], transits: [transit({
    departedAt: '2026-09-21T18:00:31.000Z',
    arrivesAt: '2026-09-21T18:01:31.000Z',
  })] }],
  ['foreign group route', { dockings: [], transits: [transit({ destinationShipId: 'icebreaker' })] }],
  ['forged route geometry', { dockings: [], transits: [transit({
    velocity: { x: 0, y: 0, z: 0 },
  })] }],
] as const)('rejects %s instead of producing partial Wolf parking', (_label, sources) => {
  expect(() => resolveWolfAttackShuttleParking({
    shuttleIds: ['starlight'], activeVesselIds: ['aegis', 'dione', 'icebreaker'],
    dockings: sources.dockings, transits: sources.transits,
    fleetGroups: [
      { id: 'fleet-1', vesselIds: ['aegis', 'dione'] },
      { id: 'fleet-2', vesselIds: ['icebreaker'] },
    ], cycle: 2, parkedAt: '2026-09-21T18:00:30.000Z',
  })).toThrow();
});

// The stored retention map, copied so a case can forge an entry the way a corrupted document would.
function forgeableEntries(state: RetainedShuttleState): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(state).map(([id, entry]) => [id, { ...entry }]));
}

function retainedQuellonParking() {
  const control = {
    hummingbird: { shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'explorer',
      holderUid: 'explorer', revision: 4 },
    condor: { shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: 'engineer',
      holderUid: 'engineer', revision: 2 },
  };
  const retained = retainShuttlesFromDestroyedHost({ destroyedHostShipId: 'quellon', control,
    retained: {}, retainedAt: '2026-09-21T18:00:20.000Z', dockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'earlier' },
      { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'earlier' },
      { shuttleId: 'condor', shipId: 'quellon', dockedAt: 'earlier' },
    ] });
  return {
    shuttleIds: ['starlight', 'hummingbird', 'condor'], activeVesselIds: ['aegis', 'quellon'],
    dockings: [...retained.dockings], transits: [] as ShuttleTransitState[],
    fleetGroups: [{ id: 'fleet-1', vesselIds: ['aegis', 'quellon'] }],
    cycle: 3, parkedAt: '2026-09-21T18:00:30.000Z',
    retention: { entries: forgeableEntries(retained.retained), control,
      activeRoleIds: ['wing-commander', 'quellon-explorer', 'quellon-engineer'],
      destroyedHostShipIds: ['quellon'] },
  };
}

it('accepts retained destroyed-Quellon custody without producing parking or movement for its craft', () => {
  const input = retainedQuellonParking();
  const before = structuredClone(input);
  const result = resolveWolfAttackShuttleParking(input);
  expect(result.dockings).toEqual(input.dockings);
  expect(result.decisions.map(({ craftId }) => craftId)).toEqual(['starlight']);
  expect(result.clearedTransitIds).toEqual([]);
  expect(input).toEqual(before);
});

it.each(['missing-retention', 'duplicate-docking', 'duplicate-transit', 'wrong-holder', 'stale-control',
  'wrong-owner', 'live-host', 'unknown-host', 'future-retention', 'malformed-retention', 'unknown-field'])(
  'rejects %s instead of treating retained custody as a parking source', kind => {
    const input = retainedQuellonParking();
    const entries = input.retention.entries;
    if (kind === 'missing-retention') delete entries.condor;
    if (kind === 'duplicate-docking') input.dockings.push({ shuttleId: 'condor', shipId: 'aegis', dockedAt: 'earlier' });
    if (kind === 'duplicate-transit') input.transits.push(transit({ shuttleId: 'condor' }));
    if (kind === 'wrong-holder') entries.condor!.holderUid = 'foreign-holder';
    if (kind === 'stale-control') entries.condor!.controlRevision = 1;
    if (kind === 'wrong-owner') {
      entries.condor!.ownerRoleId = 'wing-commander'; input.retention.control.condor.ownerRoleId = 'wing-commander';
    }
    if (kind === 'live-host') input.retention.destroyedHostShipIds = [];
    if (kind === 'unknown-host') entries.condor!.destroyedHostShipId = 'unknown-host';
    if (kind === 'future-retention') entries.condor!.retainedAt = '2026-09-21T18:00:31.000Z';
    if (kind === 'malformed-retention') entries.condor!.controlRevision = '2';
    if (kind === 'unknown-field') entries.condor!.dice = [6];
    expect(() => resolveWolfAttackShuttleParking(input)).toThrow();
  },
);
