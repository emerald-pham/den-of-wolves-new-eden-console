import { describe, expect, it } from 'vitest';
import { admitFleetPart, admitSmallCraftCaptain } from './fleetPartAdmission';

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

// Fail-closed reading (#647; the rules are silent): a small craft belongs to
// the part of the ship it is docked at, or, undocked, to the part whose ships
// share its coordinate. Its Captain commands it only from that part.
describe('admitSmallCraftCaptain', () => {
  const coordinates = { aegis: '0000', dione: '0000', icebreaker: '5143', shepherd: '5143' };

  it('admits a craft Captain in any part while the fleet is one part', () => {
    expect(admitSmallCraftCaptain(undefined, 'cara', { hostShipId: 'aegis' })).toEqual({ admitted: true });
    expect(admitSmallCraftCaptain(undefined, 'cara', undefined)).toEqual({ admitted: true });
  });

  it('places a docked craft with its host ship', () => {
    expect(admitSmallCraftCaptain(split, 'alice', { hostShipId: 'dione' })).toEqual({ admitted: true });
    expect(admitSmallCraftCaptain(split, 'cara', { hostShipId: 'dione' }))
      .toEqual({ admitted: false, reason: 'target-outside' });
  });

  it('places an undocked craft with the part whose ships share its coordinate', () => {
    expect(admitSmallCraftCaptain(split, 'cara', { coordinate: '5143', shipCoordinates: coordinates }))
      .toEqual({ admitted: true });
    expect(admitSmallCraftCaptain(split, 'alice', { coordinate: '5143', shipCoordinates: coordinates }))
      .toEqual({ admitted: false, reason: 'target-outside' });
  });

  it('keeps every other named ship inside the craft\'s part', () => {
    expect(admitSmallCraftCaptain(split, 'alice', { hostShipId: 'aegis' }, ['dione'])).toEqual({ admitted: true });
    expect(admitSmallCraftCaptain(split, 'alice', { hostShipId: 'aegis' }, ['shepherd']))
      .toEqual({ admitted: false, reason: 'target-outside' });
  });

  it('refuses during a split when the craft\'s part cannot be determined', () => {
    expect(admitSmallCraftCaptain(split, 'alice', undefined)).toEqual({ admitted: false, reason: 'craft-unplaced' });
    expect(admitSmallCraftCaptain(split, 'alice', { hostShipId: 'gorgoneion' }))
      .toEqual({ admitted: false, reason: 'craft-unplaced' });
    expect(admitSmallCraftCaptain(split, 'alice', { coordinate: '9999', shipCoordinates: coordinates }))
      .toEqual({ admitted: false, reason: 'craft-unplaced' });
  });
});
