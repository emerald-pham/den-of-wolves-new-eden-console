import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const BROKEN = JSON.stringify({ status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 'two' });

it('returns a crew member of a lost ship to the escape choice, in one transaction, and replays the exact retry (#620)', async () => {
  // Review 8 N2: the receipt keeps the record it replaced.
  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toEqual({
    status: 'committed', sessionId: 's1', requestId: 'repair-1', targetUid: 'reporter', outcome: 'restored',
    escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 },
    replaced: BROKEN,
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

// Review 8 N2: the facilitator reads what was replaced and by whom on the
// player record, which is also where the affected player reads the outcome.
it('records the repair on the crew member\'s record: outcome, ship, replaced record, facilitator and cycle (#620)', async () => {
  await repairCrewEscapeRecord.run(request(repair()));
  expect(mock.documents.get(target)?.escapeRepair).toEqual({
    requestId: 'repair-1', outcome: 'restored', shipId: 'dione', replaced: BROKEN,
    actorUid: 'gm', cycle: 3, recordedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
  });
});

it('keeps at most 300 characters of a long replaced record (#620)', async () => {
  put(target, { ...mock.documents.get(target), escapeState: { status: 'pending', note: 'x'.repeat(2000) } });
  const reply = await repairCrewEscapeRecord.run(request(repair())) as { replaced: string };
  expect(reply.replaced.length).toBeLessThanOrEqual(300);
  expect((mock.documents.get(target)?.escapeRepair as { replaced: string }).replaced).toBe(reply.replaced);
});

// Review 8 S1: a re-roled player holds only the replacement role's ship. The
// re-role already settled the escape from their first ship.
describe('a re-roled crew member (#620 review 8 S1)', () => {
  const reRoled = (replacementRoleId: string, escapeState: unknown) => put(target, {
    ...mock.documents.get(target), assignedRoleId: 'dione-captain', replacementRoleId, replacementStatus: null,
    activeConsoleRoleId: null, escapeState });

  it('is cleared when the replacement role\'s ship is still in play', async () => {
    reRoled('doctor', { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 'two' });
    await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({ outcome: 'cleared' });
    expect(mock.documents.get(target)?.escapeState).toBeNull();
  });

  it('is cleared as the Wolf Commander, whose role holds no ship', async () => {
    reRoled('wolf-commander', { status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 'two' });
    await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({ outcome: 'cleared' });
    expect(mock.documents.get(target)?.escapeState).toBeNull();
  });

  it('returns to the escape choice for the replacement role\'s ship when that ship was lost too', async () => {
    Object.assign(mock.documents.get('sessions/s1')!, { shipDamage: {
      dione: { damagedSystemIds: [], destroyed: true }, quellon: { damagedSystemIds: [], destroyed: true } } });
    reRoled('doctor', { status: 'pending', shipId: 7, destructionEventId: 'riot-9', revision: 1 });
    await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({
      outcome: 'restored',
      // The stored event belonged to another ship's loss, so it is not reused.
      escapeState: { status: 'pending', shipId: 'quellon', destructionEventId: 'facilitator-repair-repair-1', revision: 1 },
    });
  });
});

// Review 8 re-review N11: before the N9 rule, a re-roled player could be marked for a
// later loss of their first ship. That record reads correctly but is not theirs (a
// re-role clears any earlier record), so the facilitator's repair clears it.
describe('a readable record a re-roled crew member does not hold (#620 review 8 N11)', () => {
  const stuck = { status: 'pending', shipId: 'dione', destructionEventId: 'riot-12', revision: 1 };
  const reRoled = (replacementRoleId: string, escapeState: unknown) => put(target, {
    ...mock.documents.get(target), assignedRoleId: 'dione-captain', replacementRoleId, replacementStatus: null,
    activeConsoleRoleId: null, escapeState });

  it.each(['doctor', 'wolf-commander'])('is cleared for a re-roled %s, with the replaced record kept', async (roleId) => {
    reRoled(roleId, stuck);
    await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({
      status: 'committed', outcome: 'cleared', replaced: JSON.stringify(stuck) });
    expect(mock.documents.get(target)?.escapeState).toBeNull();
    expect(mock.documents.get(target)?.escapeRepair).toMatchObject({ outcome: 'cleared', replaced: JSON.stringify(stuck) });
  });

  // Re-review 2 N13: the restore branch. The leftover record names the first ship;
  // the replacement role's ship was lost too, so the crew member returns to that
  // ship's escape choice under the repair's own event, keeping nothing of the old one.
  it('returns them to the escape choice for the replacement role\'s ship when that ship was lost too', async () => {
    Object.assign(mock.documents.get('sessions/s1')!, { shipDamage: {
      dione: { damagedSystemIds: [], destroyed: true }, quellon: { damagedSystemIds: [], destroyed: true } } });
    reRoled('doctor', { ...stuck, status: 'fled', revision: 4, fleeRequestId: 'flee-7' });
    const restored = { status: 'pending', shipId: 'quellon', destructionEventId: 'facilitator-repair-repair-1', revision: 1 };
    await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({
      status: 'committed', outcome: 'restored', escapeState: restored });
    expect(mock.documents.get(target)?.escapeState).toEqual(restored);
    expect(mock.documents.get(target)?.escapeRepair).toMatchObject({ outcome: 'restored', shipId: 'quellon' });
  });

  it('leaves a re-roled player\'s record for their replacement role\'s lost ship alone', async () => {
    Object.assign(mock.documents.get('sessions/s1')!, { shipDamage: {
      dione: { damagedSystemIds: [], destroyed: true }, quellon: { damagedSystemIds: [], destroyed: true } } });
    reRoled('doctor', { ...stuck, shipId: 'quellon' });
    const before = structuredClone(mock.documents.get(target));
    await expect(repairCrewEscapeRecord.run(request(repair())))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/already reads correctly/) });
    expect(mock.writes).not.toHaveBeenCalled();
    expect(mock.documents.get(target)).toEqual(before);
  });
});

// Review 8 N1: one definition of a readable record, and a fled record stays fled.
it('keeps a fled record fled, dropping only the unusable flee request (#620 review 8 N1)', async () => {
  put(target, { ...mock.documents.get(target),
    escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 2, fleeRequestId: null } });
  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({
    outcome: 'restored', escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 2 } });
  expect(mock.documents.get(target)?.escapeState)
    .toEqual({ status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 2 });
});

it('treats an event id that is a path as unreadable and replaces only that part (#620 review 8 N1)', async () => {
  put(target, { ...mock.documents.get(target),
    escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot/9', revision: 4 } });
  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({
    outcome: 'restored',
    escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'facilitator-repair-repair-1', revision: 4 } });
});

it('refuses, writing nothing, when the crew member holds two lost ships and the record names neither (#620)', async () => {
  Object.assign(mock.documents.get('sessions/s1')!, { shipDamage: {
    dione: { damagedSystemIds: [], destroyed: true }, aegis: { damagedSystemIds: [], destroyed: true } } });
  put(target, { ...mock.documents.get(target), activeConsoleRoleId: 'admiral',
    escapeState: { status: 'pending', shipId: '', destructionEventId: 'riot-9', revision: 1 } });
  await expect(repairCrewEscapeRecord.run(request(repair())))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/more than one lost ship/) });
  expect(mock.writes).not.toHaveBeenCalled();
});

it.each([
  ['a missing player', () => mock.documents.delete(target)],
  ['a facilitator', () => put(target, { role: 'gm', connected: true, escapeState: { status: 'pending' } })],
])('refuses %s as the target, writing nothing (#620)', async (_label, arrange) => {
  arrange();
  await expect(repairCrewEscapeRecord.run(request(repair())))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'That crew member is not in this session.' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// Review 8 N4: the repair is a facilitator recovery tool, so a ruling pause does not hold it.
it('repairs during a pursuit emergency ruling pause, but not once the game has ended (#620 review 8 N4)', async () => {
  Object.assign(mock.documents.get('sessions/s1')!, { pursuitEmergencyWindow: {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3,
    openedAt: '2026-09-06T12:10:07.000Z' } });
  await expect(repairCrewEscapeRecord.run(request(repair()))).resolves.toMatchObject({ outcome: 'restored' });

  put(target, { ...mock.documents.get(target), escapeState: { status: 'pending' } });
  Object.assign(mock.documents.get('sessions/s1')!, { phase: 'failure' });
  mock.writes.mockClear();
  await expect(repairCrewEscapeRecord.run(request(repair({ requestId: 'repair-2' }))))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.writes).not.toHaveBeenCalled();
});

// Review 8 N8 (#660): a missing session is refused exactly as a caller who is not
// a facilitator, so the refusal never tells anyone whether a session exists.
it('refuses a missing session exactly as it refuses a crew member (#660)', async () => {
  const crew = await repairCrewEscapeRecord.run(request(repair(), 'crew')).catch((error: unknown) => error);
  const missing = await repairCrewEscapeRecord.run(request(repair({ sessionId: 'nowhere' }), 'stranger'))
    .catch((error: unknown) => error);
  expect(missing).toMatchObject({ code: 'permission-denied' });
  expect((missing as Error).message).toBe((crew as Error).message);
});
