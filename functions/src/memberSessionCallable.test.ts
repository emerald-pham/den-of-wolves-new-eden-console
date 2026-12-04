import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { createCurrentMemberSessionReader } from './memberSessionCallable';

let records: Record<string, Record<string, unknown>>;
const snapshot = (path: string) => ({ id: path.split('/').at(-1), exists: !!records[path],
  data: () => records[path], get: (key: string) => records[path]?.[key] });
const db = { doc: (path: string) => ({ path }), collection: (path: string) => ({ path, collection: true }),
  runTransaction: async (read: (tx: unknown) => unknown) => read({ get: async ({ path, collection }: { path: string; collection?: boolean }) =>
    collection ? { docs: Object.keys(records).filter(key => key.startsWith(path + '/') && key.slice(path.length + 1).indexOf('/') < 0).map(snapshot) }
      : snapshot(path) }),
} as unknown as Firestore;
// These fixtures already represent parsed public operational values; this suite
// isolates the transactional audience selector from the production index parser.
const projectSession = vi.fn((source: DocumentSnapshot, sessionId: string) => ({ ...source.data(), id: sessionId }));
const read = createCurrentMemberSessionReader({ db, projectSession });
const request = (data: Record<string, unknown> = { sessionId: 's1' }, uid = 'u1') => ({ auth: { uid }, data });
beforeEach(() => {
  projectSession.mockClear();
  projectSession.mockImplementation((source, sessionId) => ({ ...source.data(), id: sessionId }));
  records = {
    'sessions/s1': { name: 'Table', phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'shepherd'],
      turnPhase: { turn: 2 }, shipResources: { aegis: { fuel: 90 }, shepherd: { fuel: 3 } },
      missionCraftCommitments: { hidden: 'mission-card' },
      shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis' }, { shuttleId: 'endeavour', shipId: 'shepherd' }] },
    'sessions/s1/players/u1': { connected: true, role: 'player', fleetGroupId: 'fleet-2', connectionGeneration: 4,
      assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' },
    'sessions/s1/fleetGroups/fleet-1': { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['u2'] },
    'sessions/s1/fleetGroups/fleet-2': { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u1'] },
  };
});
it('reads live membership and state atomically with no caller-selected audience', async () => {
  const value = await read(request());
  expect(value).toMatchObject({ type: 'current-member-session', sessionId: 's1', actorUid: 'u1',
    groupId: 'fleet-2', connectionGeneration: 4, assignedRoleId: 'shepherd-captain' });
  expect(value.session.shipResources).toEqual({ shepherd: { fuel: 3 } });
  expect(value.session).not.toHaveProperty('missionCraftCommitments');
  await expect(read(request({ sessionId: 's1', groupId: 'fleet-1' }))).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(read(request({ sessionId: 's1', viewerShipId: 'aegis' }))).rejects.toMatchObject({ code: 'invalid-argument' });
});
it('denies wrong actor, disconnected actor, kicked actor and malformed membership', async () => {
  await expect(read(request(undefined, 'stranger'))).rejects.toMatchObject({ code: 'permission-denied' });
  for (const patch of [{ connected: false }, { kickedAt: 'now' }, { fleetGroupId: 'fleet-1' }]) {
    const previous = records['sessions/s1/players/u1']!;
    records['sessions/s1/players/u1'] = { ...previous, ...patch };
    await expect(read(request())).rejects.toMatchObject({ code: 'permission-denied' });
    records['sessions/s1/players/u1'] = previous;
  }
});
it('tracks actual craft group while in transit and removes it after foreign arrival', async () => {
  records['sessions/s1']!.shuttleDockings = [{ shuttleId: 'endeavour', shipId: 'aegis' }];
  records['sessions/s1']!.shuttleControl = { endeavour: { holderUid: 'u1' } };
  records['sessions/s1/shuttleDepartures/endeavour'] = { shuttleId: 'endeavour', status: 'in-transit', fleetGroupId: 'fleet-2' };
  expect((await read(request())).session.shuttleControl).toEqual({ endeavour: { holderUid: 'u1' } });
  records['sessions/s1/shuttleDepartures/endeavour']!.status = 'completed';
  expect((await read(request())).session.shuttleControl).toEqual({});
});

it('keeps only the current Press holder’s own SNN operations through docking and transit', async () => {
  const actor = records['sessions/s1/players/u1']!;
  Object.assign(actor, { assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
  const snn = { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u1', holderUid: 'u1', revision: 1 };
  Object.assign(records['sessions/s1']!, {
    pressEnabled: true, pressHolderUid: 'u1',
    shuttleControl: { 'snn-press-shuttle': snn, starlight: { holderUid: 'u2' } },
    shuttleCargo: { 'snn-press-shuttle': { fuel: 1 }, starlight: { fuel: 99 } },
    shuttleFuelled: { 'snn-press-shuttle': true, starlight: true },
    shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'now' },
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'now' }],
    shuttleVisitLog: [{ shuttleId: 'snn-press-shuttle', shipId: 'aegis', id: 'own-visit' },
      { shuttleId: 'starlight', shipId: 'aegis', id: 'foreign-visit' }],
  });
  const docked = (await read(request())).session;
  expect(docked.shipResources).toEqual({});
  expect(docked.shuttleControl).toEqual({ 'snn-press-shuttle': snn });
  expect(docked.shuttleCargo).toEqual({ 'snn-press-shuttle': { fuel: 1 } });
  expect(docked.shuttleFuelled).toEqual({ 'snn-press-shuttle': true });
  expect(docked.shuttleDockings).toEqual([{ shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'now' }]);
  expect(docked.shuttleVisitLog).toEqual([{ shuttleId: 'snn-press-shuttle', shipId: 'aegis', id: 'own-visit' }]);
  records['sessions/s1']!.shuttleDockings = [];
  records['sessions/s1/shuttleDepartures/snn-press-shuttle'] = { shuttleId: 'snn-press-shuttle', status: 'in-transit', fleetGroupId: 'fleet-1' };
  expect((await read(request())).session.shuttleControl).toEqual({ 'snn-press-shuttle': snn });
  for (const change of [{ pressHolderUid: 'u2' }, { pressEnabled: false },
    { shuttleControl: { 'snn-press-shuttle': { ...snn, holderUid: 'u2' } } }]) {
    const previous = { ...records['sessions/s1'] };
    Object.assign(records['sessions/s1']!, change);
    expect((await read(request())).session.shuttleControl).toEqual({});
    records['sessions/s1'] = previous;
  }
});


it('uses the required public parser on the same transaction snapshot instead of spreading the stored root', async () => {
  projectSession.mockImplementation((_source, sessionId) => ({ id: sessionId, phase: 'active',
    activeVesselIds: ['aegis', 'shepherd'], shipResources: { shepherd: { fuel: 3 } } }));
  records['sessions/s1']!.fleetTicker = { internal: 'server-private' };
  const response = await read(request());
  expect(projectSession).toHaveBeenCalledWith(expect.objectContaining({ exists: true }), 's1');
  expect(response.session.shipResources).toEqual({ shepherd: { fuel: 3 } });
  expect(response.session).not.toHaveProperty('fleetTicker');
  expect(response.session).not.toHaveProperty('missionCraftCommitments');
});

it('E1.1 reads the committed candidate debrief for the current group only', async () => {
  projectSession.mockImplementation((_source, sessionId) => ({ id: sessionId, phase: 'debrief',
    activeVesselIds: ['aegis', 'shepherd'] }));
  records['sessions/s1']!.phase = 'debrief';
  records['sessions/s1']!.debriefSnapshot = {
    type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
    cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
    outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
      cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
    candidate: { code: 'P', groups: [
      { groupId: 'fleet-1', requirements: [{ id: 'foreign-route', status: 'met' }], rolls: [], losses: [], humanCalls: [] },
      { groupId: 'fleet-2', requirements: [{ id: 'reactor-contribution', status: 'met' }], rolls: [], losses: [],
        humanCalls: [{ id: 'station-ruling', cycle: 4, audience: 'gm' }] },
    ] },
  };
  const response = await read(request());
  expect(response.session.debriefSnapshot).toEqual({
    type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
    cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
    outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
      cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
    candidate: { code: 'P', groups: [{
      requirements: [{ id: 'reactor-contribution', status: 'met' }], rolls: [], losses: [], humanCalls: [],
    }] },
  });
  expect(JSON.stringify(response.session.debriefSnapshot)).not.toMatch(/foreign-route|station-ruling|groupId/);
});

const closedDebrief = {
  type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
  cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
  outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N',
    cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z' },
  candidate: { code: 'N', groups: [
    { groupId: 'fleet-1', requirements: [{ id: 'foreign-route', status: 'met' }], rolls: [], losses: [], humanCalls: [] },
    { groupId: 'fleet-2', requirements: [{ id: 'paid-crossing', status: 'met' }],
      rolls: [{ id: 'passage', face: 3, result: 'success', audience: 'members' }], losses: [],
      humanCalls: [{ id: 'ring-ruling', cycle: 6, audience: 'members' }, { id: 'private-ruling', cycle: 6, audience: 'gm' }] },
  ] },
};

function closeFixture() {
  Object.assign(records['sessions/s1']!, { phase: 'closed', currentTurn: 6, turnLimit: 6, playerCount: 8,
    gameOutcome: closedDebrief.outcome, debriefSnapshot: closedDebrief, joinCode: '482109' });
  records['sessions/s1/players/u1'] = { ...records['sessions/s1/players/u1']!, connected: false };
}

it('E2.2 lets the original disconnected member reload only the closed outcome and own permitted history', async () => {
  closeFixture();
  const response = await read(request());
  expect(projectSession).not.toHaveBeenCalled();
  expect(response.session).toEqual({
    id: 's1', name: 'Table', joinCode: '', phase: 'closed', currentTurn: 6, turnLimit: 6, playerCount: 8,
    gameOutcome: closedDebrief.outcome,
    debriefSnapshot: { ...closedDebrief, candidate: { code: 'N', groups: [{
      requirements: [{ id: 'paid-crossing', status: 'met' }], rolls: [{ id: 'passage', face: 3, result: 'success' }],
      losses: [], humanCalls: [{ id: 'ring-ruling', cycle: 6 }],
    }] } },
  });
  expect(JSON.stringify(response)).not.toMatch(/shipResources|missionCraftCommitments|shuttleDockings|foreign-route|private-ruling|482109/);
});

it('E2.2 keeps closed history denied to kicked, foreign and never-admitted callers', async () => {
  closeFixture();
  await expect(read(request(undefined, 'stranger'))).rejects.toMatchObject({ code: 'permission-denied' });
  records['sessions/s1/players/u1'] = { ...records['sessions/s1/players/u1']!, kickedAt: 'then' };
  await expect(read(request())).rejects.toMatchObject({ code: 'permission-denied' });
  records['sessions/s1/players/u1'] = { connected: false, role: 'observer', fleetGroupId: 'fleet-2' };
  await expect(read(request())).rejects.toMatchObject({ code: 'permission-denied' });
});

it('E2.2 gives the original GM the facilitator audit of every group after closure', async () => {
  closeFixture();
  records['sessions/s1/players/gm1'] = { connected: false, role: 'gm' };
  const response = await read(request(undefined, 'gm1'));
  expect(response.session.debriefSnapshot).toEqual(closedDebrief);
  expect(response.session).not.toHaveProperty('shipResources');
});

// #613 (capy2 G2): during `debrief` the facilitator's live read carries the
// die faces of a settled-fleet ending, as the closed-history audit does; a
// member's live read still carries only its own group's results. The fixture
// stores each face with audience `gm`, as a debrief frozen before 613-A-parity
// does; a newer debrief opens each face to its own group.
const settledFleetDebrief = {
  type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
  cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:00:00.000Z',
  outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'O',
    cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
  candidate: { code: 'O', groups: [
    { groupId: 'fleet-1', requirements: [{ id: 'O-requirements', status: 'met' }],
      rolls: [{ id: 'aegis', result: 'success', audience: 'members' },
        { id: 'aegis-die', face: 5, result: 'success', audience: 'gm' }],
      losses: [], humanCalls: [],
      path: [{ action: 'nebula-jump', result: 'reached', shipId: 'aegis', fuelSpent: 6, audience: 'members' }] },
    { groupId: 'fleet-2', requirements: [{ id: 'O-requirements', status: 'met' }],
      rolls: [{ id: 'shepherd', result: 'failure', audience: 'members' },
        { id: 'shepherd-die', face: 2, result: 'failure', audience: 'gm' }],
      losses: [{ shipId: 'shepherd', reason: 'lost-in-nebula', audience: 'members' }], humanCalls: [],
      path: [{ action: 'nebula-jump', result: 'lost', shipId: 'shepherd', fuelSpent: 6, audience: 'members' }] },
  ] },
};

it('gives the live facilitator a pre-parity debrief\'s GM-only die faces while a member reads only its own results (#613)', async () => {
  projectSession.mockImplementation((_source, sessionId) => ({ id: sessionId, phase: 'debrief',
    activeVesselIds: ['aegis', 'shepherd'] }));
  Object.assign(records['sessions/s1']!, { phase: 'debrief', debriefSnapshot: settledFleetDebrief });
  records['sessions/s1/players/gm1'] = { connected: true, role: 'gm' };

  const facilitator = await read(request(undefined, 'gm1'));
  expect(facilitator.session.debriefSnapshot).toEqual(settledFleetDebrief);

  const member = await read(request());
  expect((member.session.debriefSnapshot as { readonly candidate?: unknown }).candidate).toEqual({ code: 'O', groups: [{
    requirements: [{ id: 'O-requirements', status: 'met' }],
    rolls: [{ id: 'shepherd', result: 'failure' }],
    losses: [{ shipId: 'shepherd', reason: 'lost-in-nebula' }], humanCalls: [],
    path: [{ action: 'nebula-jump', result: 'lost', shipId: 'shepherd', fuelSpent: 6 }],
  }] });
  expect(JSON.stringify(member.session.debriefSnapshot)).not.toMatch(/face|-die|audience|aegis/);
});

it('E2.2 does not relax disconnected reads while the session is still live', async () => {
  records['sessions/s1'] = { ...records['sessions/s1']!, phase: 'debrief', debriefSnapshot: closedDebrief };
  records['sessions/s1/players/u1'] = { ...records['sessions/s1/players/u1']!, connected: false };
  await expect(read(request())).rejects.toMatchObject({ code: 'permission-denied' });
});

// #648: the pursuit emergency marker on the session root carries no part. The
// reader takes the parts at risk from the protected navigation authority, and
// fails closed for a split fleet when that authority is unreadable.
it('projects the pursuit emergency marker only to a part at risk (#648)', async () => {
  const marker = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2,
    openedAt: '2026-10-02T12:00:00.000Z' };
  records['sessions/s1']!.pursuitEmergencyWindow = marker;
  const authority = (groupIds: string[]) => ({ pursuitEmergencyWindow: { ...marker, navigationRevision: 3, groupIds } });
  records['sessions/s1/serverState/navigation'] = authority(['fleet-1']);
  expect((await read(request())).session).not.toHaveProperty('pursuitEmergencyWindow');
  records['sessions/s1/serverState/navigation'] = authority(['fleet-1', 'fleet-2']);
  expect((await read(request())).session.pursuitEmergencyWindow).toEqual(marker);
  delete records['sessions/s1/serverState/navigation'];
  expect((await read(request())).session).not.toHaveProperty('pursuitEmergencyWindow');

  // One fleet: the marker reaches every member, as before.
  delete records['sessions/s1/fleetGroups/fleet-1'];
  records['sessions/s1/fleetGroups/fleet-2'] = { id: 'fleet-2', vesselIds: ['aegis', 'shepherd'], memberUids: ['u1'] };
  expect((await read(request())).session.pursuitEmergencyWindow).toEqual(marker);
});

// 655-A-parity: the whole fleet is paused. Communication between parts is
// restricted (Facilitator's Guide, "Other adjudications"), so the other part
// reads a boolean only: never the paused ships, their part or their score.
it('tells the other part only that play is paused for a ruling elsewhere (655-A-parity)', async () => {
  const marker = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2,
    openedAt: '2026-10-02T12:00:00.000Z' };
  Object.assign(records['sessions/s1']!, { pursuitEmergencyWindow: marker, pursuitEmergencyPausedShipIds: ['icebreaker'] });
  records['sessions/s1/serverState/navigation'] = {
    pursuitEmergencyWindow: { ...marker, navigationRevision: 3, groupIds: ['fleet-1'] } };

  const { session } = await read(request());
  expect(session.fleetPausedForRulingElsewhere).toBe(true);
  expect(session).not.toHaveProperty('pursuitEmergencyWindow');
  expect(JSON.stringify(session)).not.toMatch(/pursuitEmergencyPausedShipIds|pausedShipIds|pursuitEmergencyGroupIds/);

  // The paused part reads its own marker, not the boolean.
  records['sessions/s1/serverState/navigation'] = {
    pursuitEmergencyWindow: { ...marker, navigationRevision: 3, groupIds: ['fleet-2'] } };
  const paused = (await read(request())).session;
  expect(paused.pursuitEmergencyWindow).toEqual(marker);
  expect(paused).not.toHaveProperty('fleetPausedForRulingElsewhere');
});

// #648: the DRADIS contact's part is read from the stored session root, which
// the production public parser does not copy.
it('projects a DRADIS contact only to the part it was triggered for (#648)', async () => {
  projectSession.mockImplementation((source, sessionId) => {
    const publicFields = { ...source.data() as Record<string, unknown> };
    delete publicFields.dradisContactGroupId;
    return { ...publicFields, id: sessionId };
  });
  Object.assign(records['sessions/s1']!, { dradisContactTriggeredAt: '2026-10-02T12:00:00.000Z',
    dradisContactGroupId: 'fleet-1' });
  expect((await read(request())).session).not.toHaveProperty('dradisContactTriggeredAt');
  records['sessions/s1']!.dradisContactGroupId = 'fleet-2';
  expect((await read(request())).session).toHaveProperty('dradisContactTriggeredAt');
});

// #645 N5: once the parts rejoin, a marker that names a part the survivor
// absorbed still concerns the reunited fleet, so its members see it.
it('keeps a DRADIS contact and pursuit marker named for an absorbed part visible after a rejoin', async () => {
  projectSession.mockImplementation((source, sessionId) => {
    const publicFields = { ...source.data() as Record<string, unknown> };
    delete publicFields.dradisContactGroupId;
    return { ...publicFields, id: sessionId };
  });
  const marker = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2,
    openedAt: '2026-10-02T12:00:00.000Z' };
  Object.assign(records['sessions/s1']!, { dradisContactTriggeredAt: '2026-10-02T12:00:00.000Z',
    dradisContactGroupId: 'fleet-1', pursuitEmergencyWindow: marker });
  records['sessions/s1/serverState/navigation'] = {
    pursuitEmergencyWindow: { ...marker, navigationRevision: 3, groupIds: ['fleet-1'] } };
  delete records['sessions/s1/fleetGroups/fleet-1'];
  records['sessions/s1/fleetGroups/fleet-2'] = { id: 'fleet-2', vesselIds: ['aegis', 'shepherd'], memberUids: ['u1'],
    mergedGroupIds: ['fleet-1'] };

  const { session } = await read(request());
  expect(session).toHaveProperty('dradisContactTriggeredAt');
  expect(session.pursuitEmergencyWindow).toEqual(marker);
});

// #623: members re-sampled DRADIS and re-read the candidate workspace on every
// write to the session root, including writes to the other part of a split
// fleet and writes that changed nothing they can see. The reader returns a
// per-part change cursor derived only from this member's own projection, so it
// moves when their part changes and says nothing about how often the other part
// is written.
it('#623 returns a change cursor that moves with the member’s own part and not with the other part', async () => {
  Object.assign(records['sessions/s1']!, { updatedAt: '2026-10-03T01:00:00.000Z' });
  const first = (await read(request())).session.memberSessionCursor;
  expect(first).toEqual(expect.any(String));

  // Another part's ship and an unrelated root touch: nothing this member sees changes.
  for (let write = 1; write <= 3; write += 1) {
    Object.assign(records['sessions/s1']!, { updatedAt: `2026-10-03T01:00:0${write}.000Z`,
      shipResources: { aegis: { fuel: 90 - write }, shepherd: { fuel: 3 } } });
    expect((await read(request())).session.memberSessionCursor).toBe(first);
  }

  // The member's own ship changes: the cursor moves.
  Object.assign(records['sessions/s1']!, { updatedAt: '2026-10-03T01:00:09.000Z',
    shipResources: { aegis: { fuel: 87 }, shepherd: { fuel: 2 } } });
  const own = (await read(request())).session.memberSessionCursor;
  expect(own).toEqual(expect.any(String));
  expect(own).not.toBe(first);
});

// #623: the session root's updatedAt is the time of the latest write anywhere
// in the session, the other part's included while the fleet is split. A member
// keeps the per-part cursor as its change signal. Its read carries the time of
// the read instead, which tells it nothing about any write: tabs of 0.5.91 and
// 0.5.92 still order their join/resume replies by this field, and refuse a
// reply without it once they hold one. Only the facilitator, who sees every
// part, still reads the root's write time.
it('#623 gives a member the time of its read instead of the session root write time; the facilitator keeps the write time', async () => {
  const readAt = createCurrentMemberSessionReader({ db, projectSession, now: () => new Date('2026-10-03T02:00:00.000Z') });
  Object.assign(records['sessions/s1']!, { updatedAt: '2026-10-03T01:00:07.000Z' });
  records['sessions/s1/players/gm1'] = { connected: true, role: 'gm' };

  const member = await readAt(request());
  expect(member.session.updatedAt).toBe('2026-10-03T02:00:00.000Z');
  expect(member.session.memberSessionCursor).toMatch(/^[0-9a-f]{64}$/);
  expect((await readAt(request(undefined, 'gm1'))).session.updatedAt).toBe('2026-10-03T01:00:07.000Z');

  closeFixture();
  expect((await readAt(request())).session.updatedAt).toBe('2026-10-03T02:00:00.000Z');
  records['sessions/s1/players/gm1'] = { connected: false, role: 'gm' };
  expect((await readAt(request(undefined, 'gm1'))).session.updatedAt).toBe('2026-10-03T01:00:07.000Z');
});

// Risk review 5, D5-1: a research contribution (#602) or the facilitator's N/O
// edition choice (#606) writes only serverState/candidates and the root's
// updatedAt, so the cursor of the projection alone did not move and an open
// candidate panel kept its old blockers. The cursor also covers this reader's
// own part's candidate sites and the edition, never the other part's sites or
// the session-wide candidate revision, and none of it enters the session.
describe('#623 D5-1 the change cursor follows this part’s candidate work', () => {
  const site = (groupId: string, coordinate: string, researchIds: string[] = []) => ({ code: 'N', coordinate, groupId,
    materials: 0, researchIds, ships: {}, reactors: {} });
  beforeEach(() => {
    records['sessions/s1/serverState/candidates'] = { revision: 3, edition: 'home', sites: {
      'fleet-2:6798': site('fleet-2', '6798'), 'fleet-1:6798': site('fleet-1', '6798') } };
  });
  const cursor = async () => (await read(request())).session.memberSessionCursor;
  const candidates = () => records['sessions/s1/serverState/candidates'] as {
    revision: number; edition: string; sites: Record<string, ReturnType<typeof site>> };

  it('moves when this part contributes research', async () => {
    const before = await cursor();
    Object.assign(candidates(), { revision: 4 });
    candidates().sites['fleet-2:6798'] = site('fleet-2', '6798', ['reactor']);
    expect(await cursor()).not.toBe(before);
  });

  it('moves when the facilitator changes the edition', async () => {
    const before = await cursor();
    Object.assign(candidates(), { revision: 4, edition: 'deluxe' });
    expect(await cursor()).not.toBe(before);
  });

  it('does not move for the other part’s candidate work or the shared revision', async () => {
    const before = await cursor();
    for (let write = 1; write <= 3; write += 1) {
      Object.assign(candidates(), { revision: 3 + write });
      candidates().sites['fleet-1:6798'] = site('fleet-1', '6798', Array.from({ length: write }, (_, i) => `lab-${i}`));
      candidates().sites[`fleet-1:14${write}3`] = site('fleet-1', `14${write}3`);
      expect(await cursor()).toBe(before);
    }
  });

  it('adds no candidate state to the session it returns', async () => {
    const session = (await read(request())).session;
    expect(JSON.stringify(session)).not.toContain('researchIds');
    expect(session).not.toHaveProperty('candidates');
  });
});

// #668 (release security review N1): the cursor digested the raw records of
// this part's candidate sites, including which research tracks the Scientist
// committed and which Engineering Shuttle was consumed. The workspace shows
// members only the counts and flags, and the repository is public, so a member
// could recompute the digest for each few possible inputs and learn what their
// workspace hides. The cursor now comes only from what the workspace shows.
describe('#668 the change cursor reveals nothing the member’s workspace hides', () => {
  const crossed = (requestId: string, revision: number) => ({ type: 'candidate-action-result', status: 'committed',
    sessionId: 's1', requestId, revision, code: 'N', action: 'ring-passage',
    summary: 'Ring passage committed. Five fuel spent; the ship reached safety.', outcome: 'crossed',
    fuelSpent: 5, remainingFuel: 4 });
  const outcome = (occurredAt: string, sourceId: string) => ({ type: 'candidate-group-outcome', result: 'failure',
    candidateCode: 'N', groupId: 'fleet-2', cycle: 6, occurredAt, sourceId, successfulShipIds: ['shepherd'],
    leftBehindShipIds: [] });
  // A worked Ring and a charged Station in this part, with every hidden field set.
  const ring = () => ({ code: 'N', coordinate: '6798', groupId: 'fleet-2', materials: 10,
    researchIds: ['lab-1', 'lab-2', 'lab-3', 'lab-4', 'lab-5'], shuttleId: 'engineering-1',
    repairedAt: '2026-10-03T01:00:00.000Z',
    ships: { shepherd: crossed('passage-1', 7) } as Record<string, ReturnType<typeof crossed>>, reactors: {},
    sabotagedAt: '2026-10-03T01:05:00.000Z', completed: outcome('2026-10-03T01:05:00.000Z', 'sabotage-1') });
  const station = () => ({ code: 'P', coordinate: '1443', groupId: 'fleet-2', materials: 0, researchIds: [],
    ships: {}, reactors: { shepherd: 4, aegis: 2 }, liberatedSourceId: 'liberation-1',
    activatedAt: '2026-10-03T01:02:00.000Z' });
  type Site = ReturnType<typeof ring> | ReturnType<typeof station> | Record<string, unknown>;
  const cursorWith = async (sites: Record<string, Site>) => {
    records['sessions/s1/serverState/candidates'] = { revision: 9, edition: 'home', sites };
    return (await read(request())).session.memberSessionCursor;
  };
  const baseline = () => ({ 'fleet-2:6798': ring(), 'fleet-2:1443': station() });

  it.each<[string, (sites: ReturnType<typeof baseline>) => void]>([
    ['which research tracks were committed', sites => {
      sites['fleet-2:6798'].researchIds = ['lab-6', 'lab-7', 'lab-8', 'lab-9', 'lab-10'];
    }],
    ['which Engineering Shuttle was consumed', sites => { sites['fleet-2:6798'].shuttleId = 'engineering-2'; }],
    ['the request and candidate revision behind a crossing', sites => {
      sites['fleet-2:6798'].ships = { shepherd: crossed('passage-2', 12) };
    }],
    ['when the Ring was repaired', sites => { sites['fleet-2:6798'].repairedAt = '2026-10-03T01:01:00.000Z'; }],
    ['when and by what record the Ring was sabotaged', sites => {
      sites['fleet-2:6798'].sabotagedAt = '2026-10-03T01:06:00.000Z';
      sites['fleet-2:6798'].completed = outcome('2026-10-03T01:06:00.000Z', 'sabotage-2');
    }],
    ['how the Station charge splits between ships', sites => {
      sites['fleet-2:1443'].reactors = { shepherd: 3, aegis: 3 };
    }],
    ['the Station liberation source and activation time', sites => {
      sites['fleet-2:1443'].liberatedSourceId = 'liberation-2';
      sites['fleet-2:1443'].activatedAt = '2026-10-03T01:03:00.000Z';
    }],
    ['a recorded result for a ship outside this part', sites => {
      sites['fleet-2:6798'].ships = { ...sites['fleet-2:6798'].ships, aegis: crossed('passage-3', 8) };
    }],
  ])('gives the same cursor when two site records differ only in %s', async (_hidden, change) => {
    const before = await cursorWith(baseline());
    const sites = baseline();
    change(sites);
    expect(await cursorWith(sites)).toBe(before);
  });

  const open = () => ({ code: 'N', coordinate: '6798', groupId: 'fleet-2', materials: 4,
    researchIds: ['lab-1', 'lab-2'], ships: {}, reactors: {} });
  const charging = () => ({ code: 'P', coordinate: '1443', groupId: 'fleet-2', materials: 0, researchIds: [],
    ships: {}, reactors: { shepherd: 4 } });
  const visibleBaseline = (): Record<string, Record<string, unknown>> => ({ 'fleet-2:6798': open(),
    'fleet-2:1443': charging() });

  it.each<[string, (sites: ReturnType<typeof visibleBaseline>) => void]>([
    ['Ring materials', sites => { sites['fleet-2:6798']!.materials = 5; }],
    ['the research count', sites => { sites['fleet-2:6798']!.researchIds = ['lab-1', 'lab-2', 'lab-3']; }],
    ['a committed Engineering Shuttle', sites => { sites['fleet-2:6798']!.shuttleId = 'engineering-1'; }],
    ['the Ring repair', sites => { sites['fleet-2:6798']!.repairedAt = '2026-10-03T01:00:00.000Z'; }],
    ['a ship of this part crossing', sites => { sites['fleet-2:6798']!.ships = { shepherd: crossed('passage-1', 7) }; }],
    ['a Reactor charge', sites => { sites['fleet-2:1443']!.reactors = { shepherd: 4, aegis: 2 }; }],
    ['the Station activating', sites => { sites['fleet-2:1443']!.activatedAt = '2026-10-03T01:02:00.000Z'; }],
    ['the Ring being sabotaged', sites => { sites['fleet-2:6798']!.sabotagedAt = '2026-10-03T01:05:00.000Z'; }],
    ['the part’s candidate outcome', sites => {
      sites['fleet-2:6798']!.completed = outcome('2026-10-03T01:05:00.000Z', 'sabotage-1');
    }],
    ['a new site this part works', sites => { sites['fleet-2:2111'] = { ...open(), coordinate: '2111' }; }],
  ])('moves the cursor for a change the member sees: %s', async (_visible, change) => {
    const before = await cursorWith(visibleBaseline());
    const sites = visibleBaseline();
    change(sites);
    expect(await cursorWith(sites)).not.toBe(before);
  });
});
