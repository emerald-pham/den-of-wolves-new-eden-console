import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: { path },
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  // A collection path (an odd number of segments) reads its direct child documents.
  const get = vi.fn(async (target: { path: string }) => target.path.split('/').length % 2 === 1
    ? { docs: [...documents.keys()].filter((path) => path.startsWith(`${target.path}/`) &&
      !path.slice(target.path.length + 1).includes('/')).sort().map(snapshot) }
    : snapshot(target.path));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const next = { ...(documents.get(target.path) ?? {}) };
    for (const [key, value] of Object.entries(fields)) {
      const parts = key.split('.');
      let cursor = next as Record<string, unknown>;
      for (const part of parts.slice(0, -1)) {
        cursor[part] = { ...(cursor[part] as Fields ?? {}) };
        cursor = cursor[part] as Record<string, unknown>;
      }
      cursor[parts.at(-1)!] = value;
    }
    documents.set(target.path, next);
  });
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const create = vi.fn((target: { path: string }, fields: Fields) => {
    if (documents.has(target.path)) throw new Error('document already exists');
    documents.set(target.path, { ...fields });
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, update, set, create }));
  return { documents, get, update, set, create, runTransaction, db: { doc: ref, collection: ref, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'field-delete' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import * as functions from './index';

type Runnable = { run: (request: CallableRequest<Fields>) => Promise<Fields> };
const contribute = (): Runnable => (functions as unknown as Record<string, Runnable>).contributeAncientStationReactor!;

const stationPath = 'sessions/s1/serverState/ancientStation';
const liberatedStation = {
  type: 'ancient-station-state', sessionId: 's1', chart: 'B', coordinate: '1964', groupId: 'fleet-1', revision: 1,
  liberation: { sequenceId: 'wolf-p-station-jump-station', sourceAttackId: 'wolf-attack-station-2',
    sourceTransitionId: 'jump-station', cycle: 2, liberatedAt: '2026-12-01T12:00:00.000Z' },
};

function put(path: string, fields: Fields): void { mock.documents.set(path, { ...fields }); }

function request(data: Fields, uid = 'dione-crew') {
  return { data, auth: { uid } } as CallableRequest<Fields>;
}

function crew(uid: string, roleId: string, fields: Fields = {}): void {
  put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, fleetGroupId: 'fleet-1',
    assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId, ...fields });
}

beforeEach(() => {
  mock.documents.clear();
  vi.clearAllMocks();
  put('sessions/s1', {
    phase: 'active', configurationLocked: true, currentTurn: 2, chartSelectionLocked: true, chartId: 'B',
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
    turnPhase: { turn: 2, teamPhaseEndsAt: new Date(Date.now() - 2_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 60_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
    shipDamage: { icebreaker: { damagedSystemIds: ['reactor'], destroyed: false },
      quellon: { damagedSystemIds: [], destroyed: true } },
  });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd'], memberUids: ['dione-crew'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['refinery-124'], memberUids: [] });
  put('sessions/s1/serverState/navigation', { revision: 4, shipGalacticCoordinates: {
    aegis: '1964', dione: '1964', icebreaker: '1964', quellon: '1964', shepherd: '0408', 'refinery-124': '1964' } });
  put(stationPath, liberatedStation);
  crew('dione-crew', 'dione-engineer');
});

const command = { sessionId: 's1', requestId: 'reactor-dione-1', expectedRevision: 1, shipId: 'dione' };

it('commits a liberated Station Reactor contribution once and replays it after a lost acknowledgement', async () => {
  const reply = await contribute().run(request(command));
  // Dione's printed Reactor is 4; the Station needs 18 in all.
  expect(reply).toMatchObject({ type: 'ancient-station-reactor-result', status: 'committed', sessionId: 's1',
    requestId: 'reactor-dione-1', shipId: 'dione', capacity: 4, chargeCapacity: 4, requiredCapacity: 18,
    revision: 2, activated: false });
  const station = mock.documents.get(stationPath)!;
  expect(station).toMatchObject({ revision: 2, reactors: { dione: expect.objectContaining({
    capacity: 4, requestId: 'reactor-dione-1', actorUid: 'dione-crew', cycle: 2 }) } });

  // The acknowledgement was lost: the same account retries the same request.
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(contribute().run(request(command))).resolves.toEqual({ ...reply, status: 'replayed' });
  expect(mock.documents.get(stationPath)).toEqual(station);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  // The same request cannot be reused for a different ship, and the Reactor
  // cannot count twice under a fresh request.
  // (The Dione crew holds no AEGIS console, so that reuse is refused before the receipt.)
  await expect(contribute().run(request({ ...command, shipId: 'aegis' })))
    .rejects.toMatchObject({ code: expect.stringMatching(/^(permission-denied|failed-precondition)$/) });
  await expect(contribute().run(request({ ...command, requestId: 'reactor-dione-2', expectedRevision: 2 })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/already/i) });
  expect(mock.documents.get(stationPath)).toEqual(station);
});

it('replays the original contribution after the Station and the cycle moved on, without a second charge', async () => {
  // Y3.2: Dione's acknowledgement is lost; before its console reconnects, the
  // Icebreaker commits and the fleet reaches the next cycle.
  const original = await contribute().run(request(command));
  crew('icebreaker-crew', 'icebreaker-miner');
  await contribute().run(request({ ...command, requestId: 'reactor-ice', shipId: 'icebreaker', expectedRevision: 2 },
    'icebreaker-crew'));
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, currentTurn: 3, turnPhase: { ...(session.turnPhase as Fields), turn: 3 } });
  const station = structuredClone(mock.documents.get(stationPath));
  expect(station).toMatchObject({ revision: 3 });

  mock.set.mockClear();
  mock.update.mockClear();
  mock.create.mockClear();
  await expect(contribute().run(request(command))).resolves.toEqual({ ...original, status: 'replayed' });
  expect(mock.documents.get(stationPath)).toEqual(station);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();

  // Another crew account cannot read back or reuse Dione's request.
  crew('dione-second', 'dione-engineer');
  await expect(contribute().run(request(command, 'dione-second'))).rejects.toBeTruthy();
  expect(mock.documents.get(stationPath)).toEqual(station);
});

it('records a contributing ship as cannibalised on the server for its other ship actions', async () => {
  // #578: from the moment its Reactor is committed, the ship's fleet actions
  // are closed through the shared per-ship closure record (#580's mechanism).
  const reply = await contribute().run(request(command));
  expect(mock.documents.get('sessions/s1')!.shipActionClosures).toEqual({
    dione: { reason: 'reactor-given-to-station', cycle: 2 } });
  // The lost acknowledgement's replay records nothing more.
  const session = structuredClone(mock.documents.get('sessions/s1'));
  await expect(contribute().run(request(command))).resolves.toEqual({ ...reply, status: 'replayed' });
  expect(mock.documents.get('sessions/s1')).toEqual(session);
});

it('counts a damaged Reactor at its reduced printed capacity', async () => {
  crew('icebreaker-crew', 'icebreaker-miner');
  await expect(contribute().run(request({ ...command, requestId: 'reactor-ice', shipId: 'icebreaker' },
    'icebreaker-crew'))).resolves.toMatchObject({ shipId: 'icebreaker', capacity: 1, chargeCapacity: 1 });
});

it('refuses every ineligible or unentitled Reactor contribution without a write', async () => {
  const refusals: Array<[string, () => void, Fields, string?]> = [
    ['the Station is still occupied', () => mock.documents.delete(stationPath), command],
    ['a stale Station revision', () => {}, { ...command, expectedRevision: 0 }],
    ['a ship away from the Station', () => crew('shepherd-crew', 'shepherd-scientist'),
      { ...command, shipId: 'shepherd' }, 'shepherd-crew'],
    ['a destroyed ship', () => crew('quellon-crew', 'quellon-explorer'),
      { ...command, shipId: 'quellon' }, 'quellon-crew'],
    ['another ship\'s crew', () => crew('aegis-crew', 'admiral'), command, 'aegis-crew'],
    ['a ship outside the liberating group', () => crew('refinery-crew', 'refinery-124-engineer',
      { fleetGroupId: 'fleet-2' }), { ...command, shipId: 'refinery-124' }, 'refinery-crew'],
    ['a pending replacement', () => crew('dione-crew', 'dione-engineer', { replacementStatus: 'awaiting-re-role' }),
      command],
    ['the facilitator', () => put('sessions/s1/players/gm', { uid: 'gm', role: 'gm', connected: true }), command, 'gm'],
    ['a client-supplied capacity', () => {}, { ...command, capacity: 18 }],
  ];
  for (const [label, arrange, data, uid] of refusals) {
    const before = structuredClone(mock.documents.get(stationPath));
    arrange();
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(contribute().run(request(data, uid)), label).rejects.toBeTruthy();
    expect(mock.set, label).not.toHaveBeenCalled();
    expect(mock.update, label).not.toHaveBeenCalled();
    if (before) put(stationPath, before as Fields); else put(stationPath, liberatedStation);
    crew('dione-crew', 'dione-engineer');
  }
});

it('activates New Eden Station once when committed Reactor charge reaches the printed 18', async () => {
  const prior = (capacity: number, requestId: string, actorUid: string) => ({
    capacity, requestId, actorUid, cycle: 2, committedAt: '2026-12-01T12:05:00.000Z' });
  put(stationPath, { ...liberatedStation, revision: 4, reactors: {
    aegis: prior(5, 'reactor-aegis', 'aegis-crew'), icebreaker: prior(4, 'reactor-ice', 'ice-crew'),
    shepherd: prior(3, 'reactor-shepherd', 'shepherd-crew'), quellon: prior(3, 'reactor-quellon', 'quellon-crew'),
  } });
  const activating = { ...command, requestId: 'reactor-dione-final', expectedRevision: 4 };

  const reply = await contribute().run(request(activating));
  expect(reply).toMatchObject({ status: 'committed', shipId: 'dione', capacity: 4, chargeCapacity: 19,
    requiredCapacity: 18, revision: 5, activated: true });
  expect(mock.documents.get(stationPath)).toMatchObject({ revision: 5, activation: {
    requestId: 'reactor-dione-final', actorUid: 'dione-crew', cycle: 2, chargeCapacity: 19,
    activatedAt: expect.any(String) } });
  // The activation commits the shared, explained terminal debrief in its own
  // transaction (debrief lane contract: commitTerminal, source 'candidate').
  const session = mock.documents.get('sessions/s1')!;
  const outcome = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P', cycle: 2,
    occurredAt: expect.any(String) };
  expect(session).toMatchObject({ phase: 'debrief', gameOutcome: outcome });
  expect(session.gameOutcome).not.toHaveProperty('requestId');
  expect(session.survivorOutcome).toMatchObject({ cycle: 2 });
  const contributed = (shipId: string, capacity: number) =>
    ({ action: 'contribute-reactor', result: 'completed', shipId, capacity, audience: 'members' });
  expect(session.debriefSnapshot).toMatchObject({ type: 'session-debrief', version: 1, source: 'candidate',
    result: 'success', cause: 'candidate-complete', cycle: 2, outcome, candidate: { code: 'P', groups: [{
      groupId: 'fleet-1',
      requirements: [{ id: 'P-liberation', status: 'met' }, { id: 'P-reactor-charge-18', status: 'met' }],
      rolls: [], losses: [], humanCalls: [],
      path: [{ action: 'station-liberation', result: 'completed', audience: 'members' },
        contributed('aegis', 5), contributed('icebreaker', 4), contributed('quellon', 3), contributed('shepherd', 3),
        contributed('dione', 4), { action: 'station-activation', result: 'activated', audience: 'members' }],
    }] } });
  expect(session.shipActionClosures).toEqual({ dione: { reason: 'reactor-given-to-station', cycle: 2 } });

  // The lost acknowledgement replays the same activation; nothing changes.
  const committedSession = structuredClone(session);
  await expect(contribute().run(request(activating))).resolves.toEqual({ ...reply, status: 'replayed' });
  expect(mock.documents.get('sessions/s1')).toEqual(committedSession);

  // The ending is terminal: no later Reactor can be committed.
  crew('refinery-crew', 'refinery-124-engineer');
  await expect(contribute().run(request({ ...command, requestId: 'reactor-late', expectedRevision: 5,
    shipId: 'refinery-124' }, 'refinery-crew'))).rejects.toBeTruthy();
  expect(mock.documents.get('sessions/s1')).toEqual(committedSession);
});

it('does not end the game while committed Reactor charge is below 18', async () => {
  await contribute().run(request(command));
  expect(mock.documents.get('sessions/s1')).toMatchObject({ phase: 'active' });
  expect(mock.documents.get('sessions/s1')).not.toHaveProperty('gameOutcome');
  expect(mock.documents.get(stationPath)).not.toHaveProperty('activation');
});

const view = (): Runnable => (functions as unknown as Record<string, Runnable>).getAncientStationReactorView!;

it('shows the Station charge and its own ship\'s Reactor only to that ship\'s crew in the liberating group', async () => {
  await expect(view().run(request({ sessionId: 's1' }))).resolves.toEqual({
    type: 'ancient-station-reactor-view', sessionId: 's1', status: 'liberated', revision: 1,
    chargeCapacity: 0, requiredCapacity: 18, shipId: 'dione', shipAtStation: true, shipCommitted: false, shipCapacity: 4,
  });
  await contribute().run(request(command));
  await expect(view().run(request({ sessionId: 's1' }))).resolves.toMatchObject({
    status: 'liberated', revision: 2, chargeCapacity: 4, shipCommitted: true,
  });

  // Nothing about the Station reaches anyone else, and nothing before liberation.
  const unavailable = { type: 'ancient-station-reactor-view', sessionId: 's1', status: 'unavailable' };
  crew('refinery-crew', 'refinery-124-engineer', { fleetGroupId: 'fleet-2' });
  put('sessions/s1/players/gm', { uid: 'gm', role: 'gm', connected: true, fleetGroupId: 'fleet-1' });
  put('sessions/s1/players/no-seat', { uid: 'no-seat', role: 'player', connected: true, fleetGroupId: 'fleet-1' });
  for (const uid of ['refinery-crew', 'gm', 'no-seat', 'stranger']) {
    await expect(view().run(request({ sessionId: 's1' }, uid)), uid).resolves.toEqual(unavailable);
  }
  mock.documents.delete(stationPath);
  await expect(view().run(request({ sessionId: 's1' }))).resolves.toEqual(unavailable);
  await expect(view().run(request({ sessionId: 's1', shipId: 'dione' }))).rejects.toMatchObject({ code: 'invalid-argument' });
});

it('refuses a Reactor contribution while a pursuit emergency decision is open, changing nothing (server review 2, #607)', async () => {
  put('sessions/s1', { ...mock.documents.get('sessions/s1')!, pursuitEmergencyWindow: {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-12-01T12:00:00.000Z' } });
  const before = structuredClone([...mock.documents.entries()]);

  await expect(contribute().run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/decides whether to offer an emergency jump/) });
  expect([...mock.documents.entries()]).toEqual(before);
});

it.each([
  ['in mutiny', { shipUnrest: { dione: 8 } }, /mutiny/],
  ['already out of play', { shipActionClosures: { dione: { reason: 'reached-new-eden', via: 'ring', cycle: 2 } } },
    /reached New Eden/],
])('refuses the Reactor of a ship %s on the shared ship guard, changing nothing (server review 4)', async (_label, fields, message) => {
  put('sessions/s1', { ...mock.documents.get('sessions/s1')!, ...fields });
  const before = structuredClone([...mock.documents.entries()]);

  await expect(contribute().run(request(command))).rejects.toMatchObject({ code: 'failed-precondition', message });
  expect([...mock.documents.entries()]).toEqual(before);
});

/**
 * Every ship but the Dione is settled: the AEGIS by `aegisClosure` (or destroyed), the rest destroyed.
 * The fleet is split as production stores it, on the fleet-group documents (follow-up review 1 of srvfix2,
 * repaired in srvfix3): fleet 2 holds the AEGIS and the Refinery 124.
 */
function settleEveryShipButDione(aegisClosure?: Fields): void {
  const destroyed = { damagedSystemIds: [], destroyed: true };
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
    vesselIds: ['dione', 'icebreaker', 'quellon', 'shepherd'], memberUids: ['dione-crew'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis', 'refinery-124'], memberUids: [] });
  put('sessions/s1', { ...mock.documents.get('sessions/s1')!,
    shipDamage: { icebreaker: destroyed, quellon: destroyed, shepherd: destroyed, 'refinery-124': destroyed,
      ...(aegisClosure ? {} : { aegis: destroyed }) },
    ...(aegisClosure ? { shipActionClosures: { aegis: aegisClosure } } : {}) });
}

it('ends the game as a Ring success when a Reactor below 18 settles the last open ship (follow-up review 1)', async () => {
  // Fleet 2's AEGIS crossed the Ring; every other ship but the Dione was destroyed.
  settleEveryShipButDione({ reason: 'reached-new-eden', via: 'ring', cycle: 1 });

  await expect(contribute().run(request(command))).resolves.toMatchObject({ status: 'committed', activated: false });

  const session = mock.documents.get('sessions/s1')!;
  const outcome = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 2,
    occurredAt: expect.any(String) };
  expect(session).toMatchObject({ phase: 'debrief', gameOutcome: outcome });
  expect(session.debriefSnapshot).toMatchObject({ source: 'candidate', result: 'success', outcome,
    candidate: { code: 'N' } });
  // Each fleet group's debrief section holds its own ships (srvfix3 finding 1).
  const groups = (session.debriefSnapshot as { candidate: { groups: Array<{ groupId: string }> } }).candidate.groups;
  expect(groups.map(({ groupId }) => groupId).sort()).toEqual(['fleet-1', 'fleet-2']);
  expect(groups.find(({ groupId }) => groupId === 'fleet-2')).toMatchObject({
    requirements: [{ id: 'N-requirements', status: 'met' }],
    path: [{ action: 'ring-passage', result: 'crossed', shipId: 'aegis' }],
    losses: [{ shipId: 'refinery-124', reason: 'destroyed' }] });
  // #609: the Station route is explained with its unmet charge, and the Dione, whose Reactor powers a Station
  // that never activated, is stranded: its people count as lost, as a ship the Ring left behind does.
  expect(groups.find(({ groupId }) => groupId === 'fleet-1')).toMatchObject({
    requirements: [{ id: 'P-liberation', status: 'met' }, { id: 'P-reactor-charge-18', status: 'unmet' }],
    path: [{ action: 'contribute-reactor', result: 'completed', shipId: 'dione' }],
    losses: [{ shipId: 'dione', reason: 'reactor-given-to-station' }, { shipId: 'icebreaker', reason: 'destroyed' },
      { shipId: 'quellon', reason: 'destroyed' }, { shipId: 'shepherd', reason: 'destroyed' }] });
  expect(session.survivorOutcome).toMatchObject({ cycle: 2, survivingShipIds: ['aegis'],
    lostOrDestroyedShipIds: expect.arrayContaining(['dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124']) });
  expect(session.turnPhase).toBe('field-delete');
});

it('ends the game as a total fleet loss when a Reactor below 18 settles a fleet that reached nowhere (follow-up review 1)', async () => {
  settleEveryShipButDione();

  await expect(contribute().run(request(command))).resolves.toMatchObject({ status: 'committed', activated: false });

  const session = mock.documents.get('sessions/s1')!;
  expect(session).toMatchObject({ phase: 'failure', gameOutcome: { type: 'game-outcome', result: 'failure',
    cause: 'total-fleet-loss', cycle: 2, occurredAt: expect.any(String) }, survivorOutcome: { cycle: 2 } });
  expect(session.turnPhase).toBe('field-delete');
});

it('counts every contributing ship\'s people as surviving when the Station activates (#609 control)', async () => {
  // Earlier contributors already hold their Reactor closures; the Dione's Reactor powers the Station.
  const prior = (capacity: number, requestId: string, actorUid: string) => ({
    capacity, requestId, actorUid, cycle: 2, committedAt: '2026-12-01T12:05:00.000Z' });
  put(stationPath, { ...liberatedStation, revision: 4, reactors: {
    aegis: prior(5, 'reactor-aegis', 'aegis-crew'), icebreaker: prior(4, 'reactor-ice', 'ice-crew'),
    shepherd: prior(3, 'reactor-shepherd', 'shepherd-crew'), quellon: prior(3, 'reactor-quellon', 'quellon-crew'),
  } });
  const given = { reason: 'reactor-given-to-station', cycle: 2 };
  put('sessions/s1', { ...mock.documents.get('sessions/s1')!,
    shipActionClosures: { aegis: given, icebreaker: given, shepherd: given } });

  await contribute().run(request({ ...command, requestId: 'reactor-dione-final', expectedRevision: 4 }));

  expect(mock.documents.get('sessions/s1')).toMatchObject({ phase: 'debrief', survivorOutcome: {
    survivingShipIds: ['aegis', 'dione', 'icebreaker', 'refinery-124', 'shepherd'], lostOrDestroyedShipIds: ['quellon'] } });
});

// #660 census 2: the Station's part answers first. A crew member whose ship is outside the
// liberating part of the fleet, or whose part has no liberated Station, hears the same line
// whatever the phase, the pause, the ship's state, the Wolf attack or whether another part
// liberated the Station, as the Station view gives them the same unavailable view.
describe('contributeAncientStationReactor refuses outside the Station\'s part before anything else (#660)', () => {
  const stationPart = { code: 'permission-denied',
    message: 'Only the current crew of a ship in the Station\'s fleet group may commit its Reactor.' };
  const outsider = { ...command, requestId: 'reactor-refinery-1', shipId: 'refinery-124' };
  const patch = (fields: Fields) => put('sessions/s1', { ...mock.documents.get('sessions/s1')!, ...fields });

  const conditions: Array<[string, () => void]> = [
    ['active gameplay', () => undefined],
    ['the debrief', () => patch({ phase: 'debrief' })],
    ['a pursuit emergency pause', () => patch({ pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-12-01T12:00:00.000Z' } })],
    ['its ship in mutiny', () => patch({ shipUnrest: { 'refinery-124': 8 } })],
    ['its ship out of play', () => patch({
      shipActionClosures: { 'refinery-124': { reason: 'reached-new-eden', via: 'ring', cycle: 2 } } })],
    ['a declared Wolf attack', () => put('sessions/s1/wolfAttackState/current', {
      type: 'wolf-attack-state', status: 'declared', currentStep: 'targeting', airspaceLocked: true, turn: 2,
      revision: 1, attackId: 'wolf-attack-660' })],
    ['no Station liberated anywhere', () => mock.documents.delete(stationPath)],
  ];

  it.each(conditions)('refuses a ship outside the liberating part for the Station\'s part during %s, changing nothing', async (_label, arrange) => {
    crew('refinery-crew', 'refinery-124-engineer', { fleetGroupId: 'fleet-2' });
    arrange();
    const before = structuredClone([...mock.documents.entries()]);
    await expect(contribute().run(request(outsider, 'refinery-crew'))).rejects.toMatchObject(stationPart);
    expect([...mock.documents.entries()]).toEqual(before);
  });

  it('refuses the liberating part\'s own crew with the same line before any Station is liberated', async () => {
    mock.documents.delete(stationPath);
    patch({ pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-12-01T12:00:00.000Z' } });
    const before = structuredClone([...mock.documents.entries()]);
    await expect(contribute().run(request(command))).rejects.toMatchObject(stationPart);
    expect([...mock.documents.entries()]).toEqual(before);
  });

  it.each<[string, () => void]>([
    ['the debrief', () => patch({ phase: 'debrief' })],
    ['a pursuit emergency pause', () => patch({ pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-12-01T12:00:00.000Z' } })],
    ['the Dione in mutiny', () => patch({ shipUnrest: { dione: 8 } })],
    ['a declared Wolf attack', () => put('sessions/s1/wolfAttackState/current', {
      type: 'wolf-attack-state', status: 'declared', currentStep: 'targeting', airspaceLocked: true, turn: 2,
      revision: 1, attackId: 'wolf-attack-660' })],
  ])('replays the crew\'s exact retry of a committed contribution during %s', async (_label, arrange) => {
    const reply = await contribute().run(request(command));
    arrange();
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(contribute().run(request(command))).resolves.toEqual({ ...reply, status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

// #660 risk review NB1 and NB2: each clause of the Station-part check refuses on its own, and a
// stored Station record that does not parse answers with its own line ahead of the part line.
describe('contributeAncientStationReactor checks each part clause and the Station record (#660)', () => {
  const stationPart = { code: 'permission-denied',
    message: 'Only the current crew of a ship in the Station\'s fleet group may commit its Reactor.' };

  it('refuses a crew member carried out of the Station\'s part while their ship stays in it, changing nothing', async () => {
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
      vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd'], memberUids: [] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['refinery-124'], memberUids: ['dione-crew'] });
    crew('dione-crew', 'dione-engineer', { fleetGroupId: 'fleet-2' });
    const before = structuredClone([...mock.documents.entries()]);
    await expect(contribute().run(request(command))).rejects.toMatchObject(stationPart);
    expect([...mock.documents.entries()]).toEqual(before);
  });

  it('refuses a ship outside the Station\'s part whose crew member was carried into it, changing nothing', async () => {
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1',
      vesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd'], memberUids: ['dione-crew', 'refinery-crew'] });
    crew('refinery-crew', 'refinery-124-engineer', { fleetGroupId: 'fleet-1' });
    const before = structuredClone([...mock.documents.entries()]);
    await expect(contribute().run(request({ ...command, requestId: 'reactor-refinery-660', shipId: 'refinery-124' },
      'refinery-crew'))).rejects.toMatchObject(stationPart);
    expect([...mock.documents.entries()]).toEqual(before);
  });

  it('refuses with the malformed-Station line when the stored Station does not parse, changing nothing', async () => {
    put(stationPath, { ...liberatedStation, revision: 0 });
    const before = structuredClone([...mock.documents.entries()]);
    await expect(contribute().run(request(command))).rejects.toMatchObject({ code: 'failed-precondition',
      message: 'The Station authority is malformed.' });
    expect([...mock.documents.entries()]).toEqual(before);
  });
});
