import { describe, expect, it } from 'vitest';
import {
  INITIAL_FLEET_GROUP_ID,
  SCOUT_TAXI_COMMUNICATION_PATH,
  addFleetGroupMember,
  assertFleetGroupMatches,
  fleetGroupRecord,
  initialFleetGroup,
  ordinaryFleetCommunicationGroup,
  withFleetGroupVessels,
} from './fleetGroups';

describe('fleet-group identity', () => {
  it('creates one stable group with the canonical vessels and unique members', () => {
    const group = initialFleetGroup(['aegis', 'icebreaker'], ['gm-1', 'player-1']);
    expect(group).toEqual({
      id: INITIAL_FLEET_GROUP_ID,
      vesselIds: ['aegis', 'icebreaker'],
      memberUids: ['gm-1', 'player-1'],
    });
    assertFleetGroupMatches(group, ['aegis', 'icebreaker'], ['gm-1', 'player-1']);
  });

  it('keeps retries idempotent and rejects malformed or duplicate membership', () => {
    const group = initialFleetGroup(['aegis'], ['gm-1']);
    expect(addFleetGroupMember(addFleetGroupMember(group, 'player-1'), 'player-1')).toEqual({
      ...group,
      memberUids: ['gm-1', 'player-1'],
    });
    expect(fleetGroupRecord({
      id: INITIAL_FLEET_GROUP_ID,
      vesselIds: ['aegis'],
      memberUids: ['gm-1', 'gm-1'],
    })).toBeUndefined();
    expect(fleetGroupRecord({ id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice'],
      memberShipIds: { bob: 'aegis' } })).toBeUndefined();
    expect(() => initialFleetGroup(['aegis', 'aegis'], ['gm-1'])).toThrow(/unique/);
    expect(() => assertFleetGroupMatches(group, ['icebreaker'], ['gm-1'])).toThrow(/canonical/);
    expect(withFleetGroupVessels(group, ['aegis', 'dione']).vesselIds).toEqual(['aegis', 'dione']);
  });

  it('keeps ordinary communication group-local and reserves a separate scout-taxi path', () => {
    expect(ordinaryFleetCommunicationGroup('fleet-1', 'fleet-1')).toBe('fleet-1');
    expect(() => ordinaryFleetCommunicationGroup('fleet-1', 'fleet-2'))
      .toThrow(/cannot cross fleet groups/i);
    expect(() => ordinaryFleetCommunicationGroup('', 'fleet-1'))
      .toThrow(/server-owned fleet-group identity/i);
    expect(() => ordinaryFleetCommunicationGroup('fleet-1', ''))
      .toThrow(/server-owned fleet-group identity/i);
    expect(SCOUT_TAXI_COMMUNICATION_PATH).toBe('scout-taxi-authority');
  });
});

// #620 polish (D7P-N1): inherited history holds only canonical arrival start ids.
it('rejects a fleet group whose inherited mission history holds anything but an arrival start id', () => {
  const group = { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] };
  expect(fleetGroupRecord({ ...group, inheritedMissionStartIds: ['arrival-fleet-1-A-6837', 'arrival-fleet-1-A-8378-cycle-4'] }))
    .toMatchObject({ inheritedMissionStartIds: ['arrival-fleet-1-A-6837', 'arrival-fleet-1-A-8378-cycle-4'] });
  for (const bad of ['arrival-fleet-1-bogus', 'mission-arrival-fleet-1-A-6837', 'arrival-fleet-1-A-6837/x', 'arrival-fleet-0-A-6837']) {
    expect(fleetGroupRecord({ ...group, inheritedMissionStartIds: [bad] })).toBeUndefined();
  }
});
