import { expect, it, vi } from 'vitest';
import { recommendedRoleIds } from '@/data/rolePresets';
import { memberSessionProjection } from '../../functions/src/memberSession';
import { emptyFleetTickerState, repartitionFleetTicker } from '../../functions/src/fleetTickerState';
import { readerFleetPartShipIds } from './fleetPart';

// While the fleet is split (#649) the rules give a member only the records of
// ships in their own part, so the member listeners ask for exactly those.

type Reference = { path?: string; constraints?: unknown[] };
const listeners = vi.hoisted(() => [] as {
  reference: Reference; next: (snapshot: unknown) => void; error?: (error: unknown) => void;
}[]);
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, path: string) => ({ path })),
  connectFirestoreEmulator: vi.fn(),
  doc: vi.fn((_db: unknown, path: string) => ({ path })),
  getDocFromServer: vi.fn(),
  getFirestore: vi.fn(),
  onSnapshot: vi.fn((reference: Reference, optionsOrNext: unknown, nextOrError: unknown, maybeError: unknown) => {
    const next = (typeof optionsOrNext === 'function' ? optionsOrNext : nextOrError) as (snapshot: unknown) => void;
    const error = (typeof optionsOrNext === 'function' ? nextOrError : maybeError) as ((error: unknown) => void) | undefined;
    listeners.push({ reference, next, ...(error ? { error } : {}) });
    return vi.fn();
  }),
  orderBy: vi.fn((field: string, direction: string) => ({ orderBy: field, direction })),
  limit: vi.fn((count: number) => ({ limit: count })),
  query: vi.fn((source: Reference, ...constraints: unknown[]) => ({ path: source.path, constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ where: field, op, value })),
  Timestamp: class MockTimestamp {},
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { subscribeCivilUnrestPublicShips, subscribeDamageDraws, subscribeSessionState } = await import('./firestore');
const { httpsCallable } = await import('firebase/functions');

const draw = (id: string, createdAt: string) => ({ id, data: () => ({
  type: 'ship-damage', shipId: 'aegis', card: 'A♠', systemId: 'reactor', systemName: 'Reactor', createdAt,
}) });

it('reads one ship damage cards by ship, newest first, without a composite index', () => {
  listeners.length = 0;
  const onDraws = vi.fn();
  subscribeDamageDraws('s1', onDraws, vi.fn(), undefined, 'aegis');

  expect(listeners[0]?.reference).toEqual({ path: 'sessions/s1/damageDraws',
    constraints: [{ where: 'shipId', op: '==', value: 'aegis' }] });
  listeners[0]!.next({ metadata: { fromCache: false }, docs: [
    draw('draw-old', '2026-12-02T10:00:00.000Z'), draw('draw-new', '2026-12-02T11:00:00.000Z'),
  ] });
  expect(onDraws).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: 'draw-new' }), expect.objectContaining({ id: 'draw-old' }),
  ]);
});

it('reads public grievances of a split fleet only from the per-ship copies of the reader part', () => {
  listeners.length = 0;
  const onProjection = vi.fn();
  subscribeCivilUnrestPublicShips('s1', 'unrest-1', ['aegis', 'dione', 'icebreaker'], onProjection);

  expect(listeners.map(listener => listener.reference.path)).toEqual([
    'sessions/s1/civilUnrestPublic/ship-dione', 'sessions/s1/civilUnrestPublic/ship-icebreaker',
  ]);
  listeners[0]!.next({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    type: 'civil-unrest-public-ship', sessionId: 's1', crisisId: 'unrest-1', state: 'debated', revision: 4,
    shipId: 'dione', text: 'Dione speaks.', grievanceRevision: 2,
  }) });
  listeners[1]!.next({ metadata: { fromCache: false }, exists: () => false, data: () => undefined });
  expect(onProjection).toHaveBeenLastCalledWith({ sessionId: 's1', crisisId: 'unrest-1', state: 'debated', revision: 4,
    grievances: [{ shipId: 'dione', text: 'Dione speaks.', revision: 2 }] });
});

it('starts a member seat listener for the reader part once the projection shows a split fleet', async () => {
  listeners.length = 0;
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-seats', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    session: { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 8,
      activeRoleIds: recommendedRoleIds(8), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'dione', 'shepherd'], broadcastAudience: { vesselIds: ['aegis', 'dione'] },
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const onError = vi.fn();
  const stop = subscribeSessionState('split-seats', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());

  const seats = listeners.filter(listener => listener.reference.path === 'sessions/split-seats/seats');
  expect(seats.map(listener => listener.reference)).toEqual([{ path: 'sessions/split-seats/seats',
    constraints: [{ where: 'factionId', op: 'in', value: ['aegis', 'dione'] }] }]);
  expect(onError).not.toHaveBeenCalled();
  stop();
});

it('keeps the Press reader part through the client projection, so its seats query asks for that part', async () => {
  // The Press Officer holds no ship of its own, so its member scope names no
  // vessels. Only the broadcast audience the server projection writes names
  // the part its dispatches reach (#644), and the seats rule needs that part.
  listeners.length = 0;
  const now = '2026-12-02T10:00:00.000Z';
  const fleetTicker = JSON.parse(JSON.stringify(repartitionFleetTicker(emptyFleetTickerState(), {
    groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1'] }, { id: 'fleet-2', sourceGroupIds: ['fleet-1'] }],
    pressGroupId: 'fleet-1', aegisGroupId: 'fleet-1', salt: 'salt-for-test',
  }, now))) as Record<string, unknown>;
  const root = { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 8,
    activeRoleIds: recommendedRoleIds(8), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1,
    activeVesselIds: ['aegis', 'dione', 'shepherd'], pressEnabled: true, pressHolderUid: 'press',
    fleetTicker, shuttleDockings: [], shuttleVisitLog: [] };
  const session = memberSessionProjection(root, { groupId: 'fleet-1', vesselIds: [], craftIds: [],
    actorUid: 'press', fleetSplit: true, fleetGroupVesselIds: ['aegis', 'dione'] });
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-press', actorUid: 'press', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: null, activeConsoleRoleId: 'press-officer', session,
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const onError = vi.fn();
  const stop = subscribeSessionState('split-press', 'press', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());

  const painted = onSession.mock.lastCall![0];
  expect(painted.broadcastAudience).toEqual({ vesselIds: ['aegis', 'dione'] });
  expect(readerFleetPartShipIds(painted)).toEqual(['aegis', 'dione']);
  const seats = listeners.filter(listener => listener.reference.path === 'sessions/split-press/seats');
  expect(seats.map(listener => listener.reference)).toEqual([{ path: 'sessions/split-press/seats',
    constraints: [{ where: 'factionId', op: 'in', value: ['aegis', 'dione'] }] }]);
  expect(onError).not.toHaveBeenCalled();
  stop();
});

it('reads a split-fleet member own Joint Engineering Union seat beside the seats of its part', async () => {
  // Union seats name no part vessel, so the part query never returns them; the
  // rules still give a member its own seat, which the union console needs to enter.
  listeners.length = 0;
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-union', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'joint-engineering-quellon-refinery', activeConsoleRoleId: null,
    session: { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 14,
      activeRoleIds: recommendedRoleIds(14), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'quellon', 'refinery-124'], broadcastAudience: { vesselIds: ['quellon'] },
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['quellon'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const onSeats = vi.fn();
  const onError = vi.fn();
  const stop = subscribeSessionState('split-union', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats, onError });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());

  const seats = listeners.filter(listener => listener.reference.path === 'sessions/split-union/seats');
  const own = seats.find(listener => JSON.stringify(listener.reference.constraints)
    === JSON.stringify([{ where: 'holderUid', op: '==', value: 'u1' }]));
  const part = seats.find(listener => JSON.stringify(listener.reference.constraints)
    === JSON.stringify([{ where: 'factionId', op: 'in', value: ['quellon'] }]));
  expect(own).toBeDefined();
  expect(part).toBeDefined();
  part!.next({ metadata: { fromCache: false }, docs: [{ id: 'quellon-captain', data: () => ({
    roleId: 'quellon-captain', factionId: 'quellon', status: 'open', holderUid: null }) }] });
  own!.next({ metadata: { fromCache: false }, docs: [{ id: 'joint-engineering-quellon-refinery', data: () => ({
    roleId: 'joint-engineering-quellon-refinery', factionId: 'joint-engineering-union', status: 'claimed', holderUid: 'u1' }) }] });
  expect(onSeats.mock.lastCall![0].map((seat: { roleId: string }) => seat.roleId).sort())
    .toEqual(['joint-engineering-quellon-refinery', 'quellon-captain']);
  expect(onError).not.toHaveBeenCalled();
  stop();
});

// Table parity C2 (#630): the server names the craft lost with a destroyed ship
// of the reader's own part; the client's second projection must keep that list.
it('keeps the craft lost with the reader part’s destroyed ship through the client projection', async () => {
  listeners.length = 0;
  const lostShuttles = { 'snn-press-shuttle': {
    shuttleId: 'snn-press-shuttle', destroyedHostShipId: 'dione', lostAt: '2026-12-02T10:00:00.000Z' } };
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-lost', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    session: { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 8,
      activeRoleIds: recommendedRoleIds(8), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'dione', 'shepherd'], lostShuttles,
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const stop = subscribeSessionState('split-lost', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn() });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());

  expect(onSession.mock.lastCall![0].lostShuttles).toEqual(lostShuttles);
  stop();
});

// #620 (table parity C4): the server kept only the counter-ruling notes of the reader part's
// ships; the client's second projection keeps them, and a malformed note shows nothing.
it('keeps the reader part\'s counter-ruling notes through the client projection', async () => {
  listeners.length = 0;
  const aegisNote = { counter: 'unrest', change: 1, note: 'Shore leave was cancelled.', cycle: 2 };
  // #620 review-2 S1: a population ruling is stored as its survivor change.
  const aegisPopulationNote = { counter: 'population', change: -500, note: 'The infirmary was overrun.', cycle: 2 };
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-notes', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    session: { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 8,
      activeRoleIds: recommendedRoleIds(8), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'dione', 'shepherd'],
      shipCounterRulingNotes: {
        aegis: { unrest: aegisNote, population: aegisPopulationNote,
          fuel: { counter: 'resource', resourceId: 'fuel', change: 0, note: 'x', cycle: 2 } },
        dione: { unrest: { counter: 'unrest', change: 1, note: 'Another part.', cycle: 2 } },
      },
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const stop = subscribeSessionState('split-notes', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn() });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());

  expect(onSession.mock.lastCall![0].shipCounterRulingNotes).toEqual({
    aegis: { unrest: aegisNote, population: aegisPopulationNote },
  });
  stop();
});

it('#623 keeps the server per-part change cursor through the client projection', async () => {
  // The DRADIS hook and the candidate workspace follow this cursor instead of
  // the session root's updatedAt, so it must reach the painted session.
  listeners.length = 0;
  const cursor = 'a'.repeat(64);
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'split-cursor', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    session: { name: 'Table', joinCode: '4008', phase: 'active', currentTurn: 2, playerCount: 8,
      activeRoleIds: recommendedRoleIds(8), ownerUid: 'gm', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z', fleetPartitionRevision: 1, memberSessionCursor: cursor,
      activeVesselIds: ['aegis', 'dione', 'shepherd'], broadcastAudience: { vesselIds: ['aegis', 'dione'] },
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const stop = subscribeSessionState('split-cursor', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn() });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());
  expect(onSession.mock.lastCall![0].memberSessionCursor).toBe(cursor);
  stop();
});
