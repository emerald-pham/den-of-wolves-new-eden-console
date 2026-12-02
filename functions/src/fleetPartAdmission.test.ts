import { describe, expect, it } from 'vitest';
import { admitFleetPart } from './fleetPartAdmission';

// Two parts after a split: AEGIS and Dione in one system, Icebreaker and
// Shepherd in another. Cara was carried across by a scout taxi and berths on
// Icebreaker.
const split = [
  { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['alice', 'bob'] },
  { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['cara', 'dan'],
    memberShipIds: { cara: 'icebreaker' } },
];

describe('admitFleetPart', () => {
  it('admits every target while the fleet is one part, exactly as before the split', () => {
    expect(admitFleetPart(undefined, { playerUid: 'alice' }, { shipIds: ['icebreaker'], playerUids: ['cara'] }))
      .toEqual({ admitted: true });
    expect(admitFleetPart([{ id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice'] }],
      { playerUid: 'alice' }, { shipIds: ['icebreaker'], playerUids: ['zed'] })).toEqual({ admitted: true });
  });

  it('admits ships and players in the actor\'s own part', () => {
    expect(admitFleetPart(split, { playerUid: 'alice' }, { shipIds: ['dione'], playerUids: ['bob'] }))
      .toEqual({ admitted: true });
    expect(admitFleetPart(split, { shipId: 'shepherd' }, { shipIds: ['icebreaker'], playerUids: ['cara'] }))
      .toEqual({ admitted: true });
  });

  it('refuses a ship or a player in another part', () => {
    expect(admitFleetPart(split, { playerUid: 'alice' }, { shipIds: ['icebreaker'] }))
      .toEqual({ admitted: false, reason: 'target-outside' });
    expect(admitFleetPart(split, { playerUid: 'alice' }, { playerUids: ['cara'] }))
      .toEqual({ admitted: false, reason: 'target-outside' });
    // A taxied player's own role ship stays behind in the part they left.
    expect(admitFleetPart(split, { playerUid: 'cara' }, { shipIds: ['dione'] }))
      .toEqual({ admitted: false, reason: 'target-outside' });
    expect(admitFleetPart(split, { shipId: 'aegis' }, { shipIds: ['shepherd'] }))
      .toEqual({ admitted: false, reason: 'target-outside' });
  });

  it('fails closed when the actor or a target belongs to no part during a split', () => {
    expect(admitFleetPart(split, { playerUid: 'stranger' }, { shipIds: ['aegis'] }))
      .toEqual({ admitted: false, reason: 'actor-unplaced' });
    expect(admitFleetPart(split, { shipId: 'gorgoneion' }, { shipIds: ['aegis'] }))
      .toEqual({ admitted: false, reason: 'actor-unplaced' });
    expect(admitFleetPart(split, { playerUid: 'alice' }, { shipIds: ['gorgoneion'] }))
      .toEqual({ admitted: false, reason: 'target-outside' });
  });
});
