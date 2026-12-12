import { describe, expect, it } from 'vitest';
import {
  DEMO_COMPLETE_RESULT,
  DEMO_JUMP_UNAVAILABLE_MESSAGE,
  getSinglePlayerDemoAdvanceBoundary,
  getSinglePlayerDemoJumpDenial,
  singlePlayerDemoShuttleControl,
} from './singlePlayerDemoPolicy';
import { roleOwnedCraftForRoles } from './craftOwnership';

describe('single-player demo policy', () => {
  it('returns the same explicit denial for every jump request in Demo mode', () => {
    expect(getSinglePlayerDemoJumpDenial(true)).toEqual({
      code: 'demo-jump-unavailable',
      message: DEMO_JUMP_UNAVAILABLE_MESSAGE,
    });
    expect(getSinglePlayerDemoJumpDenial(true)).toEqual(
      getSinglePlayerDemoJumpDenial(true),
    );
  });

  it('does not restrict jump requests in a normal session', () => {
    expect(getSinglePlayerDemoJumpDenial(false)).toBeNull();
  });

  it('allows the existing setup-to-Cycle-1 demo start', () => {
    expect(getSinglePlayerDemoAdvanceBoundary(true, 0)).toBeNull();
  });

  it('returns an explicit Demo result before advancing beyond Cycle 1', () => {
    expect(getSinglePlayerDemoAdvanceBoundary(true, 1)).toEqual(DEMO_COMPLETE_RESULT);
  });

  it('fails closed on an invalid demo cycle value', () => {
    expect(getSinglePlayerDemoAdvanceBoundary(true, undefined)).toEqual(DEMO_COMPLETE_RESULT);
  });

  it('preserves normal-session advancement at Cycle 1', () => {
    expect(getSinglePlayerDemoAdvanceBoundary(false, 1)).toBeNull();
  });
});

// 0.6.3 (#691 item 2): a demo seeds shuttle control the way a game start does, so its consoles mount
// their shuttle controls (the Blacksmith among them) for the lone player's role.
describe('singlePlayerDemoShuttleControl (#691)', () => {
  const craft = roleOwnedCraftForRoles(['icebreaker-engineer', 'icebreaker-captain', 'wing-commander']);
  const dockings = [
    { shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
  ];

  it('gives the lone player control of the docked shuttles their role owns, and nothing else', () => {
    expect(singlePlayerDemoShuttleControl({
      craft, dockings, playerUid: 'u1', assignedRoleId: 'icebreaker-engineer', stored: undefined,
    })).toEqual({
      blacksmith: { shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'u1', holderUid: 'u1', revision: 0 },
    });
  });

  it('seeds no control for a craft that is not docked, nor for a player without a role', () => {
    expect(singlePlayerDemoShuttleControl({
      craft, dockings: [dockings[1]], playerUid: 'u1', assignedRoleId: 'icebreaker-engineer', stored: undefined,
    })).toEqual({});
    expect(singlePlayerDemoShuttleControl({
      craft, dockings, playerUid: 'u1', assignedRoleId: null, stored: undefined,
    })).toBeUndefined();
  });

  it('never replaces a stored shuttle control', () => {
    expect(singlePlayerDemoShuttleControl({
      craft, dockings, playerUid: 'u1', assignedRoleId: 'icebreaker-engineer', stored: {},
    })).toBeUndefined();
  });
});
