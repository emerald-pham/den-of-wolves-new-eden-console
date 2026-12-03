import { expect, it } from 'vitest';
import type { GameSession } from '@/types/game';
import { readerFleetPartShipIds } from './fleetPart';

// While the fleet is split (#649) a member's reads name the ships of their own part.
const base = { id: 's1', activeVesselIds: ['aegis', 'dione', 'shepherd'] } as unknown as GameSession;

it('names no part for a fleet that never split, or for a facilitator reading the whole fleet', () => {
  expect(readerFleetPartShipIds(base)).toBeUndefined();
  expect(readerFleetPartShipIds({ ...base, fleetPartitionRevision: 2 } as GameSession)).toBeUndefined();
});

it('names the broadcast audience of a split fleet, including for the Press', () => {
  expect(readerFleetPartShipIds({ ...base, fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['aegis', 'dione'] },
    memberSessionScope: { groupId: 'fleet-1', vesselIds: [], craftIds: [] } } as unknown as GameSession))
    .toEqual(['aegis', 'dione']);
});

it('names the reader scope when only some active ships are in it', () => {
  expect(readerFleetPartShipIds({ ...base, fleetPartitionRevision: 2,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd', 'gorgoneion'], craftIds: [] } } as unknown as GameSession))
    .toEqual(['shepherd']);
});

it('names no part once the reader scope holds the whole fleet again', () => {
  expect(readerFleetPartShipIds({ ...base, fleetPartitionRevision: 3,
    memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'dione', 'shepherd'], craftIds: [] } } as unknown as GameSession))
    .toBeUndefined();
});
