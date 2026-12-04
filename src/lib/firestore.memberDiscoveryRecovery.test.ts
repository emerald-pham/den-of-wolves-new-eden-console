import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlayerDiscoveryProjection } from '@/types/game';

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), connectFirestoreEmulator: vi.fn(), doc: vi.fn(), getDocFromServer: vi.fn(),
  getFirestore: vi.fn(), onSnapshot: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), query: vi.fn(), where: vi.fn(),
  Timestamp: class { toDate() { return new Date(0); } },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { subscribeSessionState } = await import('./firestore');
const { doc, onSnapshot } = await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');
const subscriptions = new Map<string, { next: (snapshot: unknown) => void; error?: (error: unknown) => void }>();
let stop: (() => void) | undefined;
const actor = { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 2,
  assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
  displayName: 'EO', joinedAt: '2026-10-04T12:00:00.000Z' };
const discovery = { groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], shipId: 'aegis', currentCoordinate: '0000',
  knownCoordinates: ['0000'], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 3,
  candidateReveals: [] };

beforeEach(() => {
  subscriptions.clear();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void, error?: (error: unknown) => void) => {
    if (reference?.path) subscriptions.set(reference.path, { next, ...(error ? { error } : {}) });
    return vi.fn();
  }) as never);
});
afterEach(() => { stop?.(); stop = undefined; });

function publish(path: string, data: Record<string, unknown>, fromCache = false, exists = true) {
  subscriptions.get(`sessions/recovery/${path}`)!.next({ exists: () => exists, metadata: { fromCache },
    data: () => data, get: (key: string) => data[key] });
}

function begin() {
  let resolve!: (value: unknown) => void;
  const pending = new Promise(done => { resolve = done; });
  const reply = { data: { type: 'current-member-session', sessionId: 'recovery', actorUid: 'eo', groupId: 'fleet-1',
    connectionGeneration: 2, assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    session: { name: 'Recovery', joinCode: 'ABCD', ownerUid: 'gm', phase: 'active', currentTurn: 1,
      createdAt: '2026-10-04T12:00:00.000Z', updatedAt: '2026-10-04T12:01:00.000Z',
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] }, shuttleDockings: [], shuttleVisitLog: [] } } };
  const call = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(reply);
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const events: string[] = [];
  let waiting: PlayerDiscoveryProjection | null | undefined;
  let visible: PlayerDiscoveryProjection | null | undefined;
  let fresh = false;
  const onDiscovery = vi.fn((next: PlayerDiscoveryProjection | null) => {
    events.push('discovery'); waiting = next; if (fresh) visible = next;
  });
  const onSession = vi.fn();
  stop = subscribeSessionState('recovery', 'eo', { sessionReadAudience: 'member', onSession,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(), onPlayerDiscovery: onDiscovery,
    onSessionFreshness: next => {
      events.push(next ? 'server' : 'stale'); fresh = next;
      // The App withdraws an unconfirmed pending projection on authority loss.
      if (!next) { waiting = undefined; visible = undefined; }
      else if (waiting !== undefined) visible = waiting;
    },
  });
  return { resolve: () => resolve(reply), onDiscovery, onSession, events, visible: () => visible };
}

it('delivers fresh discovery after the resumed actor and member session are confirmed, regardless of snapshot order', async () => {
  const feed = begin();
  publish('playerDiscoveries/eo', discovery);
  expect(feed.onDiscovery).not.toHaveBeenCalled();
  publish('players/eo', actor);
  expect(feed.onDiscovery).not.toHaveBeenCalled();
  feed.resolve();
  await vi.waitFor(() => expect(feed.onSession).toHaveBeenCalled());
  expect(feed.visible()).toMatchObject({ shipId: 'aegis', revision: 3 });
  expect(feed.events.at(-1)).toBe('discovery');
  expect(feed.events.indexOf('server')).toBeLessThan(feed.events.indexOf('discovery'));
});

it.each(['disconnected', 'missing', 'kicked'] as const)('does not release waiting discovery after membership becomes %s', async kind => {
  const feed = begin();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', discovery);
  publish('players/eo', { ...actor, connected: kind !== 'disconnected', ...(kind === 'kicked' ? { kickedAt: 'now' } : {}) }, false, kind !== 'missing');
  feed.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(feed.onDiscovery.mock.calls.every(([projection]) => projection === null)).toBe(true);
  expect(feed.onSession).not.toHaveBeenCalled();
  expect(feed.visible()).toBeUndefined();
});

it('does not publish a waiting projection for a different group after server confirmation', async () => {
  const feed = begin();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', { ...discovery, groupId: 'fleet-2' });
  feed.resolve();
  await vi.waitFor(() => expect(feed.onSession).toHaveBeenCalled());
  expect(feed.onDiscovery.mock.calls.every(([projection]) => projection === null)).toBe(true);
});

it('does not release cached discovery as current authority after member confirmation', async () => {
  const feed = begin();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', discovery, true);
  feed.resolve();
  await vi.waitFor(() => expect(feed.onSession).toHaveBeenCalled());
  expect(feed.onDiscovery.mock.calls.every(([projection]) => projection === null)).toBe(true);
  publish('playerDiscoveries/eo', discovery);
  expect(feed.visible()).toMatchObject({ shipId: 'aegis', revision: 3 });
});

it('drops a waiting projection after its listener fails before member confirmation', async () => {
  const feed = begin();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', discovery);
  subscriptions.get('sessions/recovery/playerDiscoveries/eo')!.error?.({ code: 'unavailable' });
  feed.resolve();
  await vi.waitFor(() => expect(feed.onSession).toHaveBeenCalled());
  expect(feed.onDiscovery.mock.calls.every(([projection]) => projection === null)).toBe(true);
});

it('rejects a late discovery callback while revoked and requires a new server projection after the same actor returns', async () => {
  const feed = begin();
  publish('players/eo', actor);
  publish('players/eo', { ...actor, connected: false });
  publish('playerDiscoveries/eo', discovery);
  publish('players/eo', actor);
  feed.resolve();
  await vi.waitFor(() => expect(feed.onSession).toHaveBeenCalled());
  expect(feed.onDiscovery.mock.calls.every(([projection]) => projection === null)).toBe(true);
  publish('playerDiscoveries/eo', { ...discovery, revision: 4 });
  expect(feed.visible()).toMatchObject({ revision: 4 });
});

it('requires a new discovery projection after the actor group changes away and back while confirmation is pending', async () => {
  const feed = begin();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', discovery);
  publish('players/eo', { ...actor, fleetGroupId: 'fleet-2' });
  publish('players/eo', actor);
  feed.resolve();
  await vi.waitFor(() => expect(feed.onSession).toHaveBeenCalled());
  expect(feed.onDiscovery.mock.calls.every(([projection]) => projection === null)).toBe(true);
  expect(feed.visible()).toBeUndefined();
  publish('playerDiscoveries/eo', { ...discovery, revision: 4 });
  expect(feed.visible()).toMatchObject({ revision: 4 });
});

// #666 read-stall review S2: a failed member read is a listener error, and the App withdraws the group's
// candidate names on it "until the server re-sends them". When only the read failed (a stalled read, a
// brief blip) the discovery listener stays connected and the discovery document does not change, so
// nothing re-sent them: the names stayed hidden after the next read had brought the view back live.
it('re-sends the group candidate names after a failed member read recovers on the next read', async () => {
  const reply = { data: { type: 'current-member-session', sessionId: 'recovery', actorUid: 'eo', groupId: 'fleet-1',
    connectionGeneration: 2, assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    session: { name: 'Recovery', joinCode: 'ABCD', ownerUid: 'gm', phase: 'active', currentTurn: 1,
      createdAt: '2026-10-04T12:00:00.000Z', updatedAt: '2026-10-04T12:01:00.000Z',
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] }, shuttleDockings: [], shuttleVisitLog: [] } } };
  let failNextRead = false;
  const call = vi.fn(() => {
    if (!failNextRead) return Promise.resolve(reply);
    failNextRead = false;
    return Promise.reject(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }));
  });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  let shown: PlayerDiscoveryProjection | null | undefined;
  let fresh = false;
  const onError = vi.fn(() => { shown = undefined; });
  stop = subscribeSessionState('recovery', 'eo', { sessionReadAudience: 'member', onSession: vi.fn(),
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError,
    onPlayerDiscovery: next => { if (fresh) shown = next; },
    onSessionFreshness: next => { fresh = next; if (!next) shown = undefined; } });
  const named = { ...discovery, candidateReveals: [{ code: 'N', title: 'New Eden candidate // Kepler Verge' }] };
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', named);
  await vi.waitFor(() => expect(shown).toMatchObject({ candidateReveals: [{ code: 'N' }] }));

  // A presence heartbeat asks for a read, which fails: the device goes offline and the names are withdrawn.
  failNextRead = true;
  publish('players/eo', actor);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  expect(shown).toBeUndefined();

  // The next heartbeat's read succeeds. The discovery document did not change.
  const reads = call.mock.calls.length;
  publish('players/eo', actor);
  await vi.waitFor(() => expect(call.mock.calls.length).toBeGreaterThan(reads));
  await vi.waitFor(() => expect(fresh).toBe(true));
  expect(shown).toMatchObject({ candidateReveals: [{ code: 'N', title: 'New Eden candidate // Kepler Verge' }] });
});

// The re-send above is only ever the discovery listener's newest event, and only while that event was a fresh
// server projection for the current actor.
function feedWithFailingRead() {
  const reply = { data: { type: 'current-member-session', sessionId: 'recovery', actorUid: 'eo', groupId: 'fleet-1',
    connectionGeneration: 2, assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
    session: { name: 'Recovery', joinCode: 'ABCD', ownerUid: 'gm', phase: 'active', currentTurn: 1,
      createdAt: '2026-10-04T12:00:00.000Z', updatedAt: '2026-10-04T12:01:00.000Z',
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] }, shuttleDockings: [], shuttleVisitLog: [] } } };
  let failNextRead = false;
  const call = vi.fn(() => {
    if (!failNextRead) return Promise.resolve(reply);
    failNextRead = false;
    return Promise.reject(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }));
  });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  let shown: PlayerDiscoveryProjection | null | undefined;
  let fresh = false;
  const onError = vi.fn(() => { shown = undefined; });
  stop = subscribeSessionState('recovery', 'eo', { sessionReadAudience: 'member', onSession: vi.fn(),
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError,
    onPlayerDiscovery: next => { if (fresh) shown = next; },
    onSessionFreshness: next => { fresh = next; if (!next) shown = undefined; } });
  return {
    shown: () => shown,
    // A heartbeat's read fails, then the next heartbeat's read brings the view back.
    blipAndRecover: async () => {
      const errors = onError.mock.calls.length;
      failNextRead = true;
      publish('players/eo', actor);
      await vi.waitFor(() => expect(onError.mock.calls.length).toBe(errors + 1));
      const reads = call.mock.calls.length;
      publish('players/eo', actor);
      await vi.waitFor(() => expect(call.mock.calls.length).toBeGreaterThan(reads));
      await vi.waitFor(() => expect(fresh).toBe(true));
    },
  };
}
const named = { ...discovery, candidateReveals: [{ code: 'N', title: 'New Eden candidate // Kepler Verge' }] };

it('does not re-send candidate names the discovery listener has since reported only from its cache', async () => {
  const feed = feedWithFailingRead();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', named);
  await vi.waitFor(() => expect(feed.shown()).toMatchObject({ candidateReveals: [{ code: 'N' }] }));

  publish('playerDiscoveries/eo', named, true);
  await feed.blipAndRecover();
  expect(feed.shown()?.candidateReveals ?? []).toEqual([]);
  publish('playerDiscoveries/eo', { ...named, revision: 4 });
  expect(feed.shown()).toMatchObject({ revision: 4, candidateReveals: [{ code: 'N' }] });
});

it('does not re-send candidate names from before the member was revoked and returned', async () => {
  const feed = feedWithFailingRead();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', named);
  await vi.waitFor(() => expect(feed.shown()).toMatchObject({ candidateReveals: [{ code: 'N' }] }));

  publish('players/eo', { ...actor, connected: false });
  publish('players/eo', actor);
  await feed.blipAndRecover();
  expect(feed.shown()?.candidateReveals ?? []).toEqual([]);
  publish('playerDiscoveries/eo', { ...named, revision: 4 });
  expect(feed.shown()).toMatchObject({ revision: 4, candidateReveals: [{ code: 'N' }] });
});

it('does not re-send candidate names the discovery listener was since refused', async () => {
  const feed = feedWithFailingRead();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', named);
  await vi.waitFor(() => expect(feed.shown()).toMatchObject({ candidateReveals: [{ code: 'N' }] }));

  subscriptions.get('sessions/recovery/playerDiscoveries/eo')!.error?.({ code: 'permission-denied' });
  await feed.blipAndRecover();
  expect(feed.shown()?.candidateReveals ?? []).toEqual([]);
});

it('does not re-send candidate names from before the member moved group and back', async () => {
  const feed = feedWithFailingRead();
  publish('players/eo', actor);
  publish('playerDiscoveries/eo', named);
  await vi.waitFor(() => expect(feed.shown()).toMatchObject({ candidateReveals: [{ code: 'N' }] }));

  publish('players/eo', { ...actor, fleetGroupId: 'fleet-2' });
  publish('players/eo', actor);
  await feed.blipAndRecover();
  expect(feed.shown()?.candidateReveals ?? []).toEqual([]);
});
