import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// #666: a resume bumps the player's connectionGeneration and, once its reply
// lands, the App restarts the session listener. Neither changes what the
// member may read, so neither may take a live session offline.
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), connectFirestoreEmulator: vi.fn(), doc: vi.fn(), getDocFromServer: vi.fn(),
  getFirestore: vi.fn(), onSnapshot: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), query: vi.fn(), where: vi.fn(),
  Timestamp: class { toDate() { return new Date(0); } },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { sessionSnapshotAuthorityFor, subscribeSessionState } = await import('./firestore');
const { doc, onSnapshot } = await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');

const listeners = new Map<string, (snapshot: unknown) => void>();
const refusals = new Map<string, (error: { code: string }) => void>();
const listenCounts = new Map<string, number>();
let currentPhase = 'active';
const stops: (() => void)[] = [];
interface Actor { readonly connected: boolean; readonly role: string; readonly fleetGroupId: string;
  readonly connectionGeneration: number; readonly assignedRoleId: string; readonly activeConsoleRoleId: string | null;
  readonly displayName: string; readonly joinedAt: string; readonly seatId?: string | null;
  readonly replacementRoleId?: string | null; readonly replacementStatus?: string | null; readonly kickedAt?: string }
const crew: Actor = { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
  assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
  displayName: 'EO', joinedAt: '2026-12-04T12:00:00.000Z' };
/** Who the server answers for; by default the actor last published. */
let serverActor: () => Actor = () => currentActor;
/** How the member read answers: at once, with a failure, or when released. */
let readMode: 'echo' | 'fail' | 'hold' = 'echo';
let sessionName = 'Held';
const heldReads: (() => void)[] = [];

beforeEach(() => {
  listeners.clear(); refusals.clear(); listenCounts.clear(); currentPhase = 'active';
  currentActor = crew; serverActor = () => currentActor; readMode = 'echo'; sessionName = 'Held';
  heldReads.length = 0;
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown,
    next: (snapshot: unknown) => void, error?: (error: { code: string }) => void) => {
    if (reference?.path) {
      listeners.set(reference.path, next);
      if (error) refusals.set(reference.path, error);
      listenCounts.set(reference.path, (listenCounts.get(reference.path) ?? 0) + 1);
    }
    return vi.fn();
  }) as never);
  // The server echoes the reader's current actor with every member read.
  vi.mocked(httpsCallable).mockReturnValue(vi.fn(({ sessionId }: { sessionId: string }) => {
    const actor = serverActor();
    const reply = { data: {
      type: 'current-member-session', sessionId, actorUid: 'eo', groupId: actor.fleetGroupId,
      connectionGeneration: actor.connectionGeneration, assignedRoleId: actor.assignedRoleId,
      activeConsoleRoleId: actor.activeConsoleRoleId,
      session: { name: sessionName, joinCode: 'ABCD', ownerUid: 'gm', phase: currentPhase, currentTurn: 1,
        createdAt: '2026-12-04T12:00:00.000Z', updatedAt: '2026-12-04T12:01:00.000Z',
        memberSessionScope: { groupId: actor.fleetGroupId, vesselIds: ['aegis'], craftIds: [] },
        shuttleDockings: [], shuttleVisitLog: [] },
    } };
    if (readMode === 'fail') return Promise.reject(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
    if (readMode === 'hold') return new Promise(resolve => { heldReads.push(() => resolve(reply)); });
    return Promise.resolve(reply);
  }) as never);
});
afterEach(() => { stops.splice(0).forEach(stop => stop()); });

let currentActor: Actor = crew;

/** One App session listener for `eo`, sharing the identity's authority as App does. */
function listen(sessionId: string, onRoleBrief?: () => void, audience: 'member' | 'gm' = 'member') {
  const freshness: ('live' | 'offline')[] = [];
  const onSession = vi.fn();
  stops.push(subscribeSessionState(sessionId, 'eo', {
    sessionReadAudience: audience, sessionSnapshotAuthority: sessionSnapshotAuthorityFor(sessionId, 'eo'),
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    ...(onRoleBrief ? { onRoleBrief } : {}),
    onSessionFreshness: fresh => { freshness.push(fresh ? 'live' : 'offline'); },
  }));
  return { freshness, onSession };
}

function publishActor(sessionId: string, actor: Actor) {
  currentActor = actor;
  listeners.get(`sessions/${sessionId}/players/eo`)!({ exists: () => true, metadata: { fromCache: false },
    data: () => actor, get: (key: string) => actor[key as keyof typeof actor] });
}

it('keeps a live member session live when the same player reconnects with a new connection generation', async () => {
  const listener = listen('reconnect-generation');
  publishActor('reconnect-generation', crew);
  await vi.waitFor(() => expect(listener.freshness.at(-1)).toBe('live'));
  listener.freshness.length = 0;

  publishActor('reconnect-generation', { ...crew, connectionGeneration: 2 });
  await vi.waitFor(() => expect(listener.onSession).toHaveBeenCalledTimes(2));

  expect(listener.freshness).not.toContain('offline');
});

it('keeps a live member session live when the App restarts its listener for the same player after a resume', async () => {
  const before = listen('restart-same-actor');
  publishActor('restart-same-actor', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  const after = listen('restart-same-actor');
  publishActor('restart-same-actor', { ...crew, connectionGeneration: 2 });
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalled());

  expect(after.freshness).not.toContain('offline');
});

it('keeps the session live when the restarted listener\'s first member read lands before its player snapshot', async () => {
  const before = listen('restart-read-first');
  publishActor('restart-read-first', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  // The restarted listener reads the member session at once; in the real
  // shell that read often answers before Firestore delivers the player.
  const after = listen('restart-read-first');
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalled());
  publishActor('restart-read-first', { ...crew, connectionGeneration: 2 });
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalledTimes(2));

  expect(after.freshness).not.toContain('offline');
});

it('still withdraws freshness when the restarted listener reads a player whose station changed', async () => {
  const before = listen('restart-new-station');
  publishActor('restart-new-station', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  const after = listen('restart-new-station');
  publishActor('restart-new-station', { ...crew, connectionGeneration: 2, activeConsoleRoleId: null });
  await vi.waitFor(() => expect(after.freshness.at(-1)).toBe('live'));

  expect(after.freshness[0]).toBe('offline');
});

it('still reopens the Press holder\'s refused brief listen at the game start on a restarted listener that inherited the actor (#671)', async () => {
  const press: Actor = { ...crew, assignedRoleId: null as unknown as string, activeConsoleRoleId: 'press-officer' };
  currentPhase = 'lobby';
  const before = listen('restart-press', vi.fn());
  publishActor('restart-press', press);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  stops.shift()!();

  const after = listen('restart-press', vi.fn());
  publishActor('restart-press', { ...press, connectionGeneration: 2 });
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalled());
  refusals.get('sessions/restart-press/roleBriefs/eo')!({ code: 'permission-denied' });
  const listensBeforeStart = listenCounts.get('sessions/restart-press/roleBriefs/eo')!;

  // startGame deals the Press holder's brief; the member read carries the start.
  currentPhase = 'active';
  publishActor('restart-press', { ...press, connectionGeneration: 2 });
  await vi.waitFor(() => expect(listenCounts.get('sessions/restart-press/roleBriefs/eo')).toBe(listensBeforeStart + 1));

  expect(after.freshness).not.toContain('offline');
});

// #666 review S1: each guard on the inherited actor, pinned by the case it
// protects. A restarted listener inherits only an actor an earlier listener
// confirmed with the same key; every other path must withdraw freshness.
async function confirmedThenStopped(sessionId: string) {
  const before = listen(sessionId);
  publishActor(sessionId, crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('live'));
  return before;
}

async function restartedFirstFreshness(sessionId: string, actor: Actor) {
  const after = listen(sessionId);
  publishActor(sessionId, actor);
  await vi.waitFor(() => expect(after.freshness.length).toBeGreaterThan(0));
  return after.freshness[0];
}

it.each([
  ['seat', { seatId: 'seat-b' }],
  ['replacement role', { replacementRoleId: 'commissar' }],
  ['replacement status', { replacementStatus: 'awaiting-re-role' }],
  ['player role', { role: 'observer' }],
] as const)('withdraws freshness when the restarted listener reads a player whose %s changed', async (_field, change) => {
  await confirmedThenStopped(`key-${_field}`);
  stops.shift()!();

  expect(await restartedFirstFreshness(`key-${_field}`, { ...crew, connectionGeneration: 2, ...change })).toBe('offline');
});

it('forgets the confirmed actor when a facilitator listener starts for the same identity', async () => {
  await confirmedThenStopped('clear-gm');
  stops.shift()!();
  listen('clear-gm', undefined, 'gm');
  stops.shift()!();

  expect(await restartedFirstFreshness('clear-gm', { ...crew, connectionGeneration: 2 })).toBe('offline');
});

it.each([
  ['disconnected', { connected: false }],
  ['kicked', { kickedAt: '2026-12-04T12:02:00.000Z' }],
] as const)('forgets the confirmed actor once the player is %s', async (_state, change) => {
  await confirmedThenStopped(`clear-${_state}`);
  publishActor(`clear-${_state}`, { ...crew, ...change });
  stops.shift()!();

  expect(await restartedFirstFreshness(`clear-${_state}`, { ...crew, connectionGeneration: 2 })).toBe('offline');
});

it('forgets the confirmed actor when a member read fails', async () => {
  const before = await confirmedThenStopped('clear-read-failed');
  readMode = 'fail';
  publishActor('clear-read-failed', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('offline'));
  stops.shift()!();
  readMode = 'echo';

  expect(await restartedFirstFreshness('clear-read-failed', { ...crew, connectionGeneration: 2 })).toBe('offline');
});

it('forgets the confirmed actor when a member read answers for another station', async () => {
  const before = await confirmedThenStopped('clear-read-mismatch');
  serverActor = () => ({ ...crew, activeConsoleRoleId: null });
  publishActor('clear-read-mismatch', crew);
  await vi.waitFor(() => expect(before.freshness.at(-1)).toBe('offline'));
  stops.shift()!();
  serverActor = () => currentActor;

  expect(await restartedFirstFreshness('clear-read-mismatch', { ...crew, connectionGeneration: 2 })).toBe('offline');
});

it('does not inherit an actor the player left before the stopped listener confirmed their new station', async () => {
  await confirmedThenStopped('clear-flip');
  readMode = 'hold';
  publishActor('clear-flip', { ...crew, activeConsoleRoleId: null });
  stops.shift()!();
  readMode = 'echo';

  expect(await restartedFirstFreshness('clear-flip', { ...crew, connectionGeneration: 2 })).toBe('offline');
});

// #666 review N1: a restarted listener's first read can answer before its
// first player snapshot, with no actor to check it against. If it answered for
// another group, the snapshot must not inherit the earlier confirmation, or
// that group's payload would stand as live until the next read lands.
it('withdraws a first read that answered for another group before the restarted listener\'s first player snapshot', async () => {
  await confirmedThenStopped('early-read-other-group');
  stops.shift()!();
  serverActor = () => ({ ...crew, fleetGroupId: 'fleet-2', connectionGeneration: 2 });
  sessionName = 'fleet-2 view';
  const after = listen('early-read-other-group');
  await vi.waitFor(() => expect(after.onSession).toHaveBeenCalledTimes(1));

  // The player is back in fleet-1 when the first snapshot arrives.
  readMode = 'hold';
  serverActor = () => currentActor;
  sessionName = 'fleet-1 view';
  publishActor('early-read-other-group', { ...crew, connectionGeneration: 3 });
  expect(after.freshness.at(-1)).toBe('offline');

  heldReads.splice(0).forEach(release => release());
  await vi.waitFor(() => expect(after.onSession.mock.calls.at(-1)?.[0]?.name).toBe('fleet-1 view'));
  await vi.waitFor(() => expect(after.freshness.at(-1)).toBe('live'));
});

// #666 review S3: the first brief listen starts before any player snapshot, so
// a refusal that arrives after one may predate the brief dealt with it. Each
// assignment the server deals a brief with listens once more.
it.each([
  ['replacement role', { assignedRoleId: null as unknown as string, replacementRoleId: 'wolf-commander' }],
  ['Press in play', { assignedRoleId: null as unknown as string, activeConsoleRoleId: 'press-officer' }],
] as const)('listens once more when the first brief refusal arrives after a snapshot of a %s', async (_holder, change) => {
  const briefPath = `sessions/first-refusal-${_holder}/roleBriefs/eo`;
  const listener = listen(`first-refusal-${_holder}`, vi.fn());
  publishActor(`first-refusal-${_holder}`, { ...crew, ...change });
  await vi.waitFor(() => expect(listener.freshness.at(-1)).toBe('live'));

  refusals.get(briefPath)!({ code: 'permission-denied' });

  expect(listenCounts.get(briefPath)).toBe(2);
  expect(listener.freshness.at(-1)).toBe('live');
});
