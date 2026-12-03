import { beforeEach, expect, it, vi } from 'vitest';

// #620 (from batch C #630/#624): a crew member's escape record that no longer
// parses refuses every action that reads it, and before this callable nothing
// in the app could repair it. The facilitator's repair is a server write inside
// one transaction; clients still may not write a player's escape record.
type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1)!, get: async () => snapshot(path) });
  const snapshot = (path: string) => ({ ...ref(path), ref: ref(path), exists: documents.has(path),
    data: () => documents.get(path), get: (field: string) => documents.get(path)?.[field] });
  const writes = vi.fn();
  const reads = vi.fn();
  const runTransaction = async (callback: (tx: unknown) => Promise<unknown>) => {
    const queued: Array<[string, Fields | undefined]> = [];
    const result = await callback({ get: async (target: { path: string; collection?: boolean }) => {
      if (queued.length) throw new Error('Native Firestore forbids reads after writes');
      reads(target.path);
      return target.collection ? { docs: [...documents.keys()].filter(path => path.startsWith(`${target.path}/`) &&
        !path.slice(target.path.length + 1).includes('/')).map(snapshot) } : snapshot(target.path);
    }, set: (target: { path: string }, value: Fields) => queued.push([target.path, value]),
    update: (target: { path: string }, value: Fields) => queued.push([target.path, { ...documents.get(target.path), ...value }]),
    delete: (target: { path: string }) => queued.push([target.path, undefined]),
    create: (target: { path: string }, value: Fields) => {
      if (documents.has(target.path)) throw new Error('already exists'); queued.push([target.path, value]);
    } });
    queued.forEach(([path, value]) => {
      writes(path, value);
      if (value === undefined) documents.delete(path); else documents.set(path, value);
    });
    return result;
  };
  return { documents, writes, reads, db: { doc: ref, collection: (path: string) => ({ path, collection: true }), runTransaction } };
});
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => '__delete-field__' },
  Timestamp: class { toMillis() { return Date.now(); } toDate() { return new Date(); } static now() { return new this(); } } }));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({ HttpsError: class extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}, onCall: (handler: (request: unknown) => unknown) => ({ run: handler }) }));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_: unknown, handler: unknown) => ({ run: handler }) }));
import * as callables from './index';
const { repairCrewEscapeRecord } = callables as unknown as {
  repairCrewEscapeRecord: { run: (request: unknown) => Promise<unknown> } };

const put = (path: string, value: Fields) => mock.documents.set(path, value);
const request = (data: Fields, uid = 'gm') => ({ data, auth: { uid } });
const repair = (overrides: Fields = {}) => ({ sessionId: 's1', instanceId: 'bridge', requestId: 'repair-1',
  targetUid: 'reporter', ...overrides });
const target = 'sessions/s1/players/reporter';

beforeEach(() => {
  mock.documents.clear(); mock.writes.mockClear(); mock.reads.mockClear();
  put('sessions/s1', { phase: 'active', currentTurn: 3, activeVesselIds: ['aegis', 'dione'],
    shipDamage: { dione: { damagedSystemIds: [], destroyed: true } } });
  put('sessions/s1/players/gm', { role: 'gm', connected: true });
  put('sessions/s1/gmInstances/bridge', { uid: 'gm', connected: true, lastSeenAt: new Date() });
  put('sessions/s1/players/crew', { role: 'player', connected: true, assignedRoleId: 'admiral' });
  // The Dione's captain lost their ship; the record's revision is no longer a number.
  put(target, { role: 'player', connected: true, displayName: 'Reporter', assignedRoleId: 'dione-captain',
    activeConsoleRoleId: null, seatId: null,
    escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 'two' } });
});

it.each([
  ['a crew member', request(repair(), 'crew')],
  ['a facilitator presenting another facilitator\'s connection', request(repair({ instanceId: 'other' }))],
])('refuses %s before reading the crew member\'s record, and writes nothing (#620)', async (_label, call) => {
  put('sessions/s1/gmInstances/other', { uid: 'someone-else', connected: true, lastSeenAt: new Date() });
  const before = structuredClone(mock.documents.get(target));
  await expect(repairCrewEscapeRecord.run(call)).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.reads.mock.calls.map(([path]) => path)).not.toContain(target);
  expect(mock.writes).not.toHaveBeenCalled();
  expect(mock.documents.get(target)).toEqual(before);
});

it('returns a crew member of a lost ship to the escape choice, in one transaction, and replays the exact retry (#620)', async () => {
  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toEqual({
    status: 'committed', sessionId: 's1', requestId: 'repair-1', targetUid: 'reporter', outcome: 'restored',
    escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 },
  });
  expect(mock.documents.get(target)?.escapeState)
    .toEqual({ status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 });
  const writesAfterFirst = mock.writes.mock.calls.length;

  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({ outcome: 'restored' });
  expect(mock.writes.mock.calls.length).toBe(writesAfterFirst);
});

it('clears a malformed record from a player who holds no lost ship (#620)', async () => {
  put(target, { ...mock.documents.get(target), assignedRoleId: 'admiral', escapeState: 'unreadable' });
  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({
    status: 'committed', outcome: 'cleared' });
  expect(mock.documents.get(target)?.escapeState).toBeNull();
});

it.each([
  ['a well-formed record', { status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 2, fleeRequestId: 'flee-1' }],
  ['no record', null],
])('leaves %s alone and refuses, writing nothing (#620)', async (_label, escapeState) => {
  put(target, { ...mock.documents.get(target), escapeState });
  const before = structuredClone(mock.documents.get(target));
  await expect(repairCrewEscapeRecord.run(request(repair())))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
  expect(mock.documents.get(target)).toEqual(before);
});
