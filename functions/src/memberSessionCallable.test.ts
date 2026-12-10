import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { createCurrentMemberSessionReader } from './memberSessionCallable';
import { candidateWorkspace, parseCandidateState, type CandidateAuthority } from './candidatePaths';
import { ENDEAVOUR_RESEARCH_TRACKS } from './endeavourResearch';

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

// #645 S1: an ended role (awaiting a re-role, or the Wolf Commander, who serves no vessel)
// reads no candidate workspace, so its change cursor must not follow the part's candidate
// work either: a moving cursor would tell it when the old part found or worked a site.
describe('#645 S1 an ended role\'s change cursor ignores the part\'s candidate work', () => {
  const site = (researchIds: string[]) => ({ code: 'N', coordinate: '6798', groupId: 'fleet-2',
    materials: 0, researchIds, ships: {}, reactors: {} });
  const candidates = () => records['sessions/s1/serverState/candidates'] as {
    revision: number; edition: string; sites: Record<string, ReturnType<typeof site>> };
  const cursor = async () => (await read(request())).session.memberSessionCursor;

  it.each([
    ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('does not move for a member who is %s when the part finds or works a site', async (_state, fields) => {
    records['sessions/s1/serverState/candidates'] = { revision: 3, edition: 'home', sites: {} };
    records['sessions/s1/players/u1'] = { ...records['sessions/s1/players/u1'], activeConsoleRoleId: null, seatId: null, ...fields };
    const before = await cursor();

    Object.assign(candidates(), { revision: 4 });
    candidates().sites['fleet-2:6798'] = site([]);
    expect(await cursor()).toBe(before);

    Object.assign(candidates(), { revision: 5 });
    candidates().sites['fleet-2:6798'] = site(['reactor']);
    expect(await cursor()).toBe(before);
  });
});

// #645 N6 (ended-role round-2 review): an ended role is told nothing of its former part's craft
// in flight. While the Endeavour flies, its holder, owner and cargo stay out of the ended role's
// header, and the launch does not move the ended role's change cursor. The crew keep both.
describe('#645 N6 an ended role\'s header names no in-flight craft of its former part', () => {
  const endeavour = { shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'u3', holderUid: 'u3',
    revision: 2 };
  const launch = () => {
    records['sessions/s1']!.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis' }];
    records['sessions/s1']!.shuttleControl = { endeavour };
    records['sessions/s1']!.shuttleCargo = { endeavour: { fuel: 2 } };
    records['sessions/s1/shuttleDepartures/endeavour'] = { shuttleId: 'endeavour', status: 'in-transit',
      fleetGroupId: 'fleet-2' };
  };

  it.each([
    ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('withholds the craft and keeps the cursor still for a member who is %s', async (_state, fields) => {
    records['sessions/s1/players/u1'] = { ...records['sessions/s1/players/u1'], activeConsoleRoleId: null, seatId: null,
      ...fields };
    const before = (await read(request())).session;
    launch();
    const after = (await read(request())).session;
    expect(after.shuttleControl ?? {}).toEqual({});
    expect(after.shuttleCargo ?? {}).toEqual({});
    expect((after.memberSessionScope as { craftIds?: unknown }).craftIds).toEqual([]);
    expect(after.memberSessionCursor).toBe(before.memberSessionCursor);
  });

  it('still gives the serving crew the craft in flight and moves their cursor on the launch', async () => {
    const before = (await read(request())).session;
    launch();
    const after = (await read(request())).session;
    expect(after.shuttleControl).toEqual({ endeavour });
    expect(after.shuttleCargo).toEqual({ endeavour: { fuel: 2 } });
    expect(after.memberSessionCursor).not.toBe(before.memberSessionCursor);
  });
});

// #668 (release security review N1): the cursor digested the raw records of
// this part's candidate sites, including which research tracks the Scientist
// committed and which Engineering Shuttle was consumed. The workspace shows
// members only the counts and flags, and the repository is public, so a member
// could recompute the digest for each few possible inputs and learn what their
// workspace hides. The cursor now comes only from what the workspace shows.
// Risk review of #668: the fixtures use real research track ids, so every site
// here also parses as the workspace reads it; the Station and Deep Nebula sites
// the workspace never lists (N1) and an unknown future site field are pinned;
// and a differential case ties the cursor to the real workspace (S1).
describe('#668 the change cursor reveals nothing the member’s workspace hides', () => {
  const crossed = (requestId: string, revision: number) => ({ type: 'candidate-action-result', status: 'committed',
    sessionId: 's1', requestId, revision, code: 'N', action: 'ring-passage',
    summary: 'Ring passage committed. Five fuel spent; the ship reached safety.', outcome: 'crossed',
    fuelSpent: 5, remainingFuel: 4 });
  const outcome = (occurredAt: string, sourceId: string) => ({ type: 'candidate-group-outcome', result: 'failure',
    candidateCode: 'N', groupId: 'fleet-2', cycle: 6, occurredAt, sourceId, successfulShipIds: ['shepherd'],
    leftBehindShipIds: [] });
  // A worked Ring in this part, with every hidden field set.
  const ring = (): Record<string, unknown> => ({ code: 'N', coordinate: '6798', groupId: 'fleet-2', materials: 10,
    researchIds: ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'],
    shuttleId: 'engineering-1', repairedAt: '2026-10-03T01:00:00.000Z',
    ships: { shepherd: crossed('passage-1', 7) }, reactors: { shepherd: 4, aegis: 2 },
    liberatedSourceId: 'liberation-1', activatedAt: '2026-10-03T01:02:00.000Z',
    sabotagedAt: '2026-10-03T01:05:00.000Z', completed: outcome('2026-10-03T01:05:00.000Z', 'sabotage-1') });
  const cursorWith = async (sites: Record<string, Record<string, unknown>>) => {
    records['sessions/s1/serverState/candidates'] = { revision: 9, edition: 'home', sites };
    return (await read(request())).session.memberSessionCursor;
  };
  const baseline = (): Record<string, Record<string, unknown>> => ({ 'fleet-2:6798': ring() });

  it.each<[string, (sites: Record<string, Record<string, unknown>>) => void]>([
    ['which research tracks were committed', sites => {
      sites['fleet-2:6798']!.researchIds = ['ram-scoop', 'ecm-device', 'mining-drone-control', 'water-production',
        'command-and-control'];
    }],
    ['which Engineering Shuttle was consumed', sites => { sites['fleet-2:6798']!.shuttleId = 'engineering-2'; }],
    ['the request and candidate revision behind a crossing', sites => {
      sites['fleet-2:6798']!.ships = { shepherd: crossed('passage-2', 12) };
    }],
    ['when the Ring was repaired', sites => { sites['fleet-2:6798']!.repairedAt = '2026-10-03T01:01:00.000Z'; }],
    ['when and by what record the Ring was sabotaged', sites => {
      sites['fleet-2:6798']!.sabotagedAt = '2026-10-03T01:06:00.000Z';
      sites['fleet-2:6798']!.completed = outcome('2026-10-03T01:06:00.000Z', 'sabotage-2');
    }],
    ['how the charge splits between ships', sites => { sites['fleet-2:6798']!.reactors = { shepherd: 3, aegis: 3 }; }],
    ['the liberation source and activation time', sites => {
      sites['fleet-2:6798']!.liberatedSourceId = 'liberation-2';
      sites['fleet-2:6798']!.activatedAt = '2026-10-03T01:03:00.000Z';
    }],
    ['a recorded result for a ship outside this part', sites => {
      sites['fleet-2:6798']!.ships = { ...(sites['fleet-2:6798']!.ships as object), aegis: crossed('passage-3', 8) };
    }],
    ['a Station or Deep Nebula site of this part, which the workspace never lists', sites => {
      sites['fleet-2:1443'] = { code: 'P', coordinate: '1443', groupId: 'fleet-2', materials: 0, researchIds: [],
        ships: {}, reactors: { shepherd: 4 }, activatedAt: '2026-10-03T01:02:00.000Z' };
      sites['fleet-2:2111'] = { code: 'O', coordinate: '2111', groupId: 'fleet-2', materials: 0, researchIds: [],
        ships: {}, reactors: {} };
    }],
    ['a site field the workspace does not know', sites => { sites['fleet-2:6798']!.futureHiddenField = 'secret'; }],
  ])('gives the same cursor when two site records differ only in %s', async (_hidden, change) => {
    const before = await cursorWith(baseline());
    const sites = baseline();
    change(sites);
    expect(await cursorWith(sites)).toBe(before);
  });

  const open = (): Record<string, unknown> => ({ code: 'N', coordinate: '6798', groupId: 'fleet-2', materials: 4,
    researchIds: ['reactor', 'jump-drive'], ships: {}, reactors: { shepherd: 4 } });
  const visibleBaseline = (): Record<string, Record<string, unknown>> => ({ 'fleet-2:6798': open() });

  it.each<[string, (sites: Record<string, Record<string, unknown>>) => void]>([
    ['Ring materials', sites => { sites['fleet-2:6798']!.materials = 5; }],
    ['the research count', sites => {
      sites['fleet-2:6798']!.researchIds = ['reactor', 'jump-drive', 'hydroponics'];
    }],
    ['a committed Engineering Shuttle', sites => { sites['fleet-2:6798']!.shuttleId = 'engineering-1'; }],
    ['the Ring repair', sites => { sites['fleet-2:6798']!.repairedAt = '2026-10-03T01:00:00.000Z'; }],
    ['a ship of this part crossing', sites => { sites['fleet-2:6798']!.ships = { shepherd: crossed('passage-1', 7) }; }],
    ['a Reactor charge', sites => { sites['fleet-2:6798']!.reactors = { shepherd: 4, aegis: 2 }; }],
    ['the site activating', sites => { sites['fleet-2:6798']!.activatedAt = '2026-10-03T01:02:00.000Z'; }],
    ['the Ring being sabotaged', sites => { sites['fleet-2:6798']!.sabotagedAt = '2026-10-03T01:05:00.000Z'; }],
    ['the part’s candidate outcome', sites => {
      sites['fleet-2:6798']!.completed = outcome('2026-10-03T01:05:00.000Z', 'sabotage-1');
    }],
    ['a new Ring this part works', sites => { sites['fleet-2:2111'] = { ...open(), coordinate: '2111' }; }],
  ])('moves the cursor for a change the member sees: %s', async (_visible, change) => {
    const before = await cursorWith(visibleBaseline());
    const sites = visibleBaseline();
    change(sites);
    expect(await cursorWith(sites)).not.toBe(before);
  });

  // Risk review S1: the cursor and the workspace must not drift apart. Over
  // seeded random pairs of parse-valid candidate states, the member's real
  // workspace (less the session-wide revision and edition lock, which stay out
  // of the cursor by design, D5-1 and #669) is equal exactly when the cursor is.
  it('moves the cursor exactly when the member’s real candidate workspace changes', async () => {
    const tracks = Object.keys(ENDEAVOUR_RESEARCH_TRACKS);
    let seed = 668;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
    const someTracks = () => [...tracks].sort(() => random() - 0.5).slice(0, Math.floor(random() * 6));
    const reply = () => ({ ...crossed(`passage-${Math.floor(random() * 1e6)}`, Math.floor(random() * 50)),
      outcome: pick(['crossed', 'lost']), remainingFuel: Math.floor(random() * 20) });
    const ringSite = (groupId: string): Record<string, unknown> => {
      const site: Record<string, unknown> = { code: 'N', coordinate: '6798', groupId,
        materials: Math.floor(random() * 11), researchIds: someTracks(), ships: {}, reactors: {} };
      for (const ship of ['shepherd', 'aegis']) if (random() < 0.35) (site.ships as Record<string, unknown>)[ship] = reply();
      if (random() < 0.3) (site.reactors as Record<string, number>).shepherd = 1 + Math.floor(random() * 10);
      if (random() < 0.5) site.shuttleId = pick(['engineering-1', 'engineering-2']);
      if (random() < 0.5) site.repairedAt = pick(['2026-10-03T01:00:00.000Z', '2026-10-03T01:00:01.000Z']);
      if (random() < 0.2) site.activatedAt = pick(['2026-10-03T01:02:00.000Z', '2026-10-03T01:02:01.000Z']);
      if (random() < 0.3) {
        site.sabotagedAt = pick(['2026-10-03T01:05:00.000Z', '2026-10-03T01:06:00.000Z']);
        site.completed = outcome(site.sabotagedAt as string, `sabotage-${Math.floor(random() * 1e6)}`);
      }
      return site;
    };
    // The same site with one change the workspace may or may not show.
    const variant = (site: Record<string, unknown>) => {
      const next = structuredClone(site);
      const research = next.researchIds as string[];
      const change = Math.floor(random() * 13);
      if (change === 0) next.researchIds = [...tracks].sort(() => random() - 0.5).slice(0, research.length);
      if (change === 1 && next.shuttleId) next.shuttleId = next.shuttleId === 'engineering-1' ? 'engineering-2' : 'engineering-1';
      if (change === 2 && next.repairedAt) next.repairedAt = '2026-10-03T01:09:09.000Z';
      if (change === 3) for (const result of Object.values(next.ships as Record<string, Record<string, unknown>>)) {
        result.requestId = 'passage-other'; result.revision = 49; result.remainingFuel = 0;
      }
      if (change === 4) next.materials = Math.min(10, (site.materials as number) + 1);
      if (change === 5 && research.length < 5) next.researchIds = [...research, tracks.find(track => !research.includes(track))!];
      if (change === 6) (next.ships as Record<string, unknown>).shepherd = reply();
      if (change === 7) next.futureHiddenField = 'secret';
      if (change === 8) next.reactors = { shepherd: 1 + Math.floor(random() * 10) };
      // Re-check N5: every other stored site field varies too, so a workspace read
      // that bypasses the shared member view disagrees with the cursor here.
      if (change === 9) next.activatedAt = '2026-10-03T01:02:59.000Z';
      if (change === 10) next.sabotagedAt = '2026-10-03T01:05:59.000Z';
      if (change === 11 && next.completed) {
        next.completed = outcome('2026-10-03T01:07:00.000Z', `sabotage-other-${Math.floor(random() * 1e6)}`);
      }
      if (change === 12) next.liberatedSourceId = `liberation-${Math.floor(random() * 1e6)}`;
      return next;
    };
    // The other part's Ring, a legacy or part-scoped key, and Station or Deep
    // Nebula sites of this part that the workspace never lists all vary freely.
    const state = (own: Record<string, unknown>) => {
      const sites: Record<string, Record<string, unknown>> = random() < 0.5
        ? { 'fleet-2:6798': own, '6798': ringSite('fleet-1') } : { '6798': own, 'fleet-1:6798': ringSite('fleet-1') };
      if (random() < 0.5) sites['fleet-2:1443'] = { code: 'P', coordinate: '1443', groupId: 'fleet-2', materials: 0,
        researchIds: [], ships: {}, reactors: { shepherd: 1 + Math.floor(random() * 10) } };
      if (random() < 0.5) sites['2111'] = { code: 'O', coordinate: '2111', groupId: 'fleet-2', materials: 0,
        researchIds: [], ships: {}, reactors: {} };
      return { revision: Math.floor(random() * 100), edition: 'home', sites };
    };
    const authority: CandidateAuthority = { sessionId: 's1', cycle: 6, phase: 'active', coordination: true,
      now: '2026-12-04T00:00:00.000Z', groupId: 'fleet-2', vesselIds: ['shepherd'], closedShipIds: [],
      actor: { uid: 'u1', gm: false, shipIds: ['shepherd'], research: false, shuttleIds: [] },
      discovered: [{ code: 'N', coordinate: '6798' }],
      ships: { shepherd: { fuel: 9, materials: 3, reactorCapacity: 4, destroyed: false, jumpCharged: false,
        jumpDamaged: false, longJumpCost: 3, atCandidate: true, jumpedThisCycle: false, coordinate: '6798' } },
      research: {}, engineeringShuttles: [] };
    const workspace = (value: unknown) => {
      const { revision: _revision, editionLocked: _locked, ...view } = candidateWorkspace(authority, parseCandidateState(value));
      void _revision; void _locked;
      return JSON.stringify(view);
    };
    const cursorOf = async (value: Record<string, unknown>) => {
      records['sessions/s1/serverState/candidates'] = value;
      return (await read(request())).session.memberSessionCursor;
    };
    const disagreements: string[] = [];
    let equalViews = 0;
    for (let pair = 0; pair < 600; pair += 1) {
      const own = ringSite('fleet-2');
      const left = state(own);
      const right = state(random() < 0.6 ? variant(own) : ringSite('fleet-2'));
      const sameView = workspace(left) === workspace(right);
      if (sameView) equalViews += 1;
      if (sameView !== ((await cursorOf(left)) === (await cursorOf(right)))) {
        disagreements.push(`${sameView ? 'hidden change moved the cursor' : 'visible change kept the cursor'}: ` +
          JSON.stringify({ left: left.sites, right: right.sites }).slice(0, 300));
      }
    }
    expect(equalViews).toBeGreaterThan(100);
    expect(disagreements.slice(0, 3)).toEqual([]);
  });

  // Re-check N6: the cursor parses this part's Ring as the workspace does, and a
  // malformed one enters only as unreadable. The read must not throw for the
  // whole part's member feed, and two malformed shapes say nothing different.
  it('still returns the member session, with one unreadable marker, for a malformed own Ring', async () => {
    const { ships: _ships, ...withoutShips } = open();
    void _ships;
    const missingShips = await cursorWith({ 'fleet-2:6798': withoutShips });
    expect(missingShips).toMatch(/^[0-9a-f]{64}$/);
    expect(await cursorWith({ 'fleet-2:6798': { ...open(), reactors: null } })).toBe(missingShips);
    expect(await cursorWith(visibleBaseline())).not.toBe(missingShips);
  });
});

// #589 release 2: the workspace no longer shows a Station charge, its ships or
// its activation, so the member cursor, which digests exactly that view (#668),
// no longer moves for them either. Only a Station site ever held them; a
// stored Ring site with them is the case that would show any drift.
describe('#589 the member cursor carries no Station (P) values', () => {
  it('gives the same cursor when this part\'s Ring site differs only in a stored Reactor charge or activation', async () => {
    const ring = (): Record<string, unknown> => ({ code: 'N', coordinate: '6798', groupId: 'fleet-2', materials: 4,
      researchIds: ['reactor', 'jump-drive'], ships: {}, reactors: {} });
    const cursorWith = async (site: Record<string, unknown>) => {
      records['sessions/s1/serverState/candidates'] = { revision: 9, edition: 'home', sites: { 'fleet-2:6798': site } };
      return (await read(request())).session.memberSessionCursor;
    };
    const before = await cursorWith(ring());
    expect(await cursorWith({ ...ring(), reactors: { shepherd: 4, aegis: 2 } })).toBe(before);
    expect(await cursorWith({ ...ring(), activatedAt: '2026-10-03T01:02:00.000Z' })).toBe(before);
    expect(await cursorWith({ ...ring(), materials: 5 })).not.toBe(before);
  });
});
