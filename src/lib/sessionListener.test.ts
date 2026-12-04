import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/sessionService', () => ({
  requireStationReselectionForCurrentSession: vi.fn(() => true),
}));

import { createSessionListener, playerAuthorityKey, type SessionListener } from '@/lib/sessionListener';
import { dispatchSessionEvent } from '@/lib/sessionDispatch';
import type { GmDiscoveryProjection } from '@/lib/firestore';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, GmInstance, Player, PlayerDiscoveryProjection } from '@/types/game';

// The listener commits each reconciliation to the real store. The store's own
// authority subscription re-enters while a commit writes connection, freshness
// or `me`, so these tests drive the listener's handlers and read the store the
// player sees, rather than replaying the pure rules.

const T0 = '2026-11-18T00:00:00.000Z';
const header = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 3,
  createdAt: T0, updatedAt: T0,
} as unknown as GameSession;

const scientist: Player = {
  uid: 'u1', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: 'shepherd-scientist',
  assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1',
  joinedAt: T0,
};

const facilitator: Player = {
  uid: 'gm1', sessionId: 's1', displayName: 'Facilitator', role: 'gm', seatId: null, joinedAt: T0,
};

const candidates = (revision: number): PlayerDiscoveryProjection => ({
  groupId: 'fleet-1', shipId: 'shepherd', currentCoordinate: '0000', knownCoordinates: ['0000'],
  knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision,
  candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
});

const voyagePosition = (revision: number) => ({
  voyage33MovementAuthority: 'current',
  voyage33Movement: { id: 'voyage-33-0', coordinate: '1413', revision, jumpState: {} },
} as unknown as GmDiscoveryProjection);

let listener: SessionListener | undefined;

function listen(me: Player, gmInstanceId: string | undefined) {
  listener = createSessionListener({
    sessionId: 's1', playerUid: me.uid, gmInstanceId, listenerAuthorityKey: playerAuthorityKey(me),
    isCurrent: () => true, pendingStationRelease: { current: null }, currentPath: { current: '/console' },
  });
  return listener.handlers(() => () => undefined);
}

beforeEach(() => useSessionStore.getState().reset());
afterEach(() => {
  listener?.dispose();
  listener = undefined;
  useSessionStore.getState().reset();
});

describe('session listener wiring', () => {
  it('after a connection drop, candidate names that arrive offline wait for a fresh player projection once the session reconnects', () => {
    useSessionStore.setState({ session: header, me: scientist, connection: 'connecting', sessionSnapshotFreshness: 'cache' });
    const handlers = listen(scientist, undefined);
    handlers.onSessionFreshness?.(true);
    handlers.onPlayer(scientist);
    handlers.onPlayerFreshness?.(true);
    handlers.onPlayerDiscovery?.(candidates(1));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals?.revision).toBe(1);

    handlers.onSessionFreshness?.(false);
    handlers.onPlayerDiscovery?.(candidates(2));
    handlers.onSessionFreshness?.(true);
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();

    handlers.onPlayerFreshness?.(true);
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals?.revision).toBe(2);
  });

  it('a player who moves group is never shown with the previous group\'s candidate names, even for one store update', () => {
    useSessionStore.setState({ session: header, me: scientist, connection: 'connecting', sessionSnapshotFreshness: 'cache' });
    const handlers = listen(scientist, undefined);
    handlers.onSessionFreshness?.(true);
    handlers.onPlayer(scientist);
    handlers.onPlayerFreshness?.(true);
    handlers.onPlayerDiscovery?.(candidates(1));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals?.groupId).toBe('fleet-1');

    const seen: string[] = [];
    const unsubscribe = useSessionStore.subscribe((state) => {
      if (state.me?.fleetGroupId !== 'fleet-2') return;
      if (state.session?.currentGroupCandidateReveals?.groupId === 'fleet-1') seen.push('group candidate reveals');
      if (state.session?.playerDiscovery?.candidateReveals?.length) seen.push('discovery candidate reveals');
    });
    handlers.onPlayer({ ...scientist, fleetGroupId: 'fleet-2' });
    unsubscribe();

    expect(useSessionStore.getState().me?.fleetGroupId).toBe('fleet-2');
    expect(seen).toEqual([]);
  });

  it('a facilitator projection that arrived before this player became GM is not shown on promotion', () => {
    const member: Player = { ...facilitator, role: 'player' };
    useSessionStore.setState({ session: header, me: member, connection: 'connecting', sessionSnapshotFreshness: 'cache' });
    const handlers = listen(member, undefined);
    handlers.onSessionFreshness?.(true);
    handlers.onPlayer(member);
    handlers.onGmDiscovery?.({ organiserSystems: { 'system-17': '8378' } });
    expect(useSessionStore.getState().session?.organiserSystems).toBeUndefined();

    handlers.onPlayer(facilitator);
    expect(useSessionStore.getState().me?.role).toBe('gm');
    expect(useSessionStore.getState().session?.organiserSystems).toBeUndefined();

    handlers.onGmDiscovery?.({ organiserSystems: { 'system-17': '8378' } });
    expect(useSessionStore.getState().session?.organiserSystems).toEqual({ 'system-17': '8378' });
  });

  it('a facilitator who loses and regains GM authority accepts the server Voyage 33 position whatever its revision', () => {
    const gmInstance = { id: 'gm-instance-1', sessionId: 's1', uid: 'gm1' } as GmInstance;
    useSessionStore.setState({
      session: header, me: facilitator, gmInstance, connection: 'connecting', sessionSnapshotFreshness: 'cache',
    });
    const handlers = listen(facilitator, gmInstance.id);
    handlers.onSessionFreshness?.(true);
    handlers.onPlayer(facilitator);
    handlers.onGmDiscovery?.(voyagePosition(5));
    expect(useSessionStore.getState().session?.voyage33Movement?.revision).toBe(5);

    handlers.onPlayer({ ...facilitator, role: 'player' });
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    handlers.onPlayer(facilitator);
    handlers.onGmDiscovery?.(voyagePosition(3));

    expect(useSessionStore.getState().session?.voyage33Movement?.revision).toBe(3);
  });

  it('a facilitator demoted to player loses a late facilitator-only reply on the next fresh session signal', () => {
    const gmInstance = { id: 'gm-instance-1', sessionId: 's1', uid: 'gm1' } as GmInstance;
    useSessionStore.setState({
      session: header, me: facilitator, gmInstance, connection: 'live', sessionSnapshotFreshness: 'server',
    });
    const handlers = listen(facilitator, gmInstance.id);
    handlers.onPlayer({ ...facilitator, role: 'player' });
    expect(useSessionStore.getState().me?.role).toBe('player');

    const shown = useSessionStore.getState().session!;
    dispatchSessionEvent({
      type: 'command-result',
      basis: shown,
      session: { ...shown, candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: T0 } } as GameSession,
    });
    handlers.onSessionFreshness?.(true);

    expect(useSessionStore.getState().session?.candidatePlanCheckpoint).toBeUndefined();
  });
});

// #671 N1: the app shell reopens the session listener, and with it the private
// brief listen, whenever `playerAuthorityKey` changes. Releasing the Press
// drops the brief, and the brief document itself does not change on a
// re-claim, so holding the Press must be part of that key for the brief to
// come back without a reload.
describe('Press holder listener authority', () => {
  const pressHolder: Player = {
    uid: 'u1', sessionId: 's1', displayName: 'Press', role: 'player', seatId: null,
    assignedRoleId: null, activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1', joinedAt: T0,
  };
  const released: Player = { ...pressHolder, activeConsoleRoleId: null };

  it('changes when the Press is released and again when it is re-claimed, so the brief listen reopens', () => {
    const holding = playerAuthorityKey(pressHolder);
    const afterRelease = playerAuthorityKey(released);
    const afterReclaim = playerAuthorityKey({ ...released, activeConsoleRoleId: 'press-officer' });

    expect(holding).toBeDefined();
    expect(afterRelease).not.toBe(holding);
    expect(afterReclaim).not.toBe(afterRelease);
  });

  it('belongs to the Press holder alone: another player, a facilitator or a player awaiting a new role holds none', () => {
    expect(playerAuthorityKey({ ...pressHolder, uid: 'u2' })).not.toBe(playerAuthorityKey(pressHolder));
    expect(playerAuthorityKey({ ...pressHolder, role: 'gm' })).toBeUndefined();
    expect(playerAuthorityKey({ ...pressHolder, replacementStatus: 'awaiting-re-role' })).toBeUndefined();
  });
});
