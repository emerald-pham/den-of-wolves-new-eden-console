import { expect, it } from 'vitest';
import { fleetGroupReaderName } from './fleetPartName';

// #645: a member never reads another part's ships across a split (table parity),
// and never the internal group id; the facilitator reads any part by its ships.
const split = { activeVesselIds: ['aegis', 'dione', 'shepherd'], fleetPartitionRevision: 1,
  shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' },
  memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'], craftIds: [] } };

it('names another part to a member without naming its ships', () => {
  expect(fleetGroupReaderName('fleet-2', split, { isGm: false, fleetGroupId: 'fleet-1' }))
    .toBe('Another part of the fleet');
});

it('names a member\'s own part by its ships, and the whole fleet when it is not split', () => {
  expect(fleetGroupReaderName('fleet-1', split, { isGm: false, fleetGroupId: 'fleet-1' }))
    .toBe('Your part of the fleet: AEGIS and Dione');
  expect(fleetGroupReaderName('fleet-1', { activeVesselIds: ['aegis', 'dione'] }, { isGm: false, fleetGroupId: 'fleet-1' }))
    .toBe('The whole fleet');
});

it('names any part by its ships for the facilitator', () => {
  expect(fleetGroupReaderName('fleet-2', split, { isGm: true })).toBe('Part with Shepherd');
});
