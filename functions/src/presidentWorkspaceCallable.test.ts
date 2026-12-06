import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), set: vi.fn(),
  receipts: new Map<string, Record<string, unknown>>(),
  events: new Map<string, Record<string, unknown>>(),
  role: 'player', post: 'dione-president', connected: true, sessionExists: true,
  assignedRole: 'dione-president', seat: 'dione-president',
  escapeState: undefined as unknown,
  phase: 'active', currentTurn: 2, revision: 0,
  shipUnrest: undefined as unknown,
  shipActionClosures: undefined as unknown,
  vesselActionRevisions: undefined as unknown,
  unrestAlerts: undefined as unknown,
  turnPhase: undefined as unknown,
  turnState: undefined as unknown,
  activeVesselIds: ['dione'] as string[],
  presidentialOffices: undefined as unknown,
  capitalState: undefined as unknown,
  entries: [] as Record<string, unknown>[],
  rawState: undefined as unknown,
  politicalCapital: undefined as unknown,
  outcomeExists: true, outcomeId: 'crisis-1', outcomeRevision: 4,
  outcomeCapitalGranted: false,
  legacyPaths: new Set<string>(),
  fleetPartitionRevision: undefined as unknown,
  fleetGroups: [] as Record<string, unknown>[],
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => path,
    runTransaction: (callback: (tx: unknown) => unknown) => callback({
      get: mock.get, update: mock.update, set: mock.set,
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import { recordPresidentActionCommand, recordPresidentialVisit, updatePoliticalCapital } from './index';

const data = {
  sessionId: 's1', requestId: 'president-request-1', kind: 'fleet-policy',
  text: 'Preserve civilian fuel reserves.', expectedRevision: 0,
};
const request = (input: Record<string, unknown> = data, uid = 'u1') => ({
  data: input, auth: { uid },
}) as CallableRequest<Record<string, unknown>>;

beforeEach(() => {
  Object.assign(mock, {
    role: 'player', post: 'dione-president', connected: true, sessionExists: true,
    assignedRole: 'dione-president', seat: 'dione-president', escapeState: undefined,
    phase: 'active', currentTurn: 2, revision: 0, entries: [], rawState: undefined,
    shipUnrest: undefined, shipActionClosures: undefined,
    vesselActionRevisions: undefined, unrestAlerts: undefined,
    turnPhase: undefined, turnState: undefined, activeVesselIds: ['dione'],
    presidentialOffices: undefined,
    capitalState: undefined,
    politicalCapital: undefined, outcomeExists: true, outcomeId: 'crisis-1', outcomeRevision: 4,
    outcomeCapitalGranted: false, fleetPartitionRevision: undefined, fleetGroups: [],
  });
  mock.update.mockReset();
  mock.set.mockReset();
  mock.receipts.clear();
  mock.events.clear();
  mock.legacyPaths.clear();
  mock.set.mockImplementation((path: string, value: Record<string, unknown>) => {
    if (path.includes('/commandReceipts/')) mock.receipts.set(path, value);
    if (path.includes('/events/')) mock.events.set(path, value);
  });
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/commandReceipts/')) {
      const value = mock.receipts.get(path);
      return { exists: value !== undefined, get: (key: string) => value?.[key] };
    }
    if (path.includes('/events/')) {
      const value = mock.events.get(path);
      return { exists: value !== undefined, get: (key: string) => value?.[key] };
    }
    if (path.includes('/presidentialVisits/')) {
      return { exists: false, get: () => undefined };
    }
    if (path.startsWith('sessionStartRequests/') ||
        /\/(setupMutationRequests|gmResponsibilityRequests|seatMutationRequests|loyaltyAssignmentRequests)\//.test(path)) {
      return { exists: mock.legacyPaths.has(path), get: () => undefined };
    }
    if (path.endsWith('/fleetGroups')) {
      return { docs: mock.fleetGroups.map((group) => ({
        id: group.id, exists: true, data: () => group, get: (key: string) => group[key],
      })) };
    }
    if (path.endsWith('/players')) {
      return {
        docs: ['dione-president', 'dione-captain', 'dione-engineer'].map((post) => ({
          id: post,
          exists: true,
          get: (key: string) => ({ connected: true, role: 'player', activeConsoleRoleId: post } as Record<string, unknown>)[key],
        })),
      };
    }
    if (path.includes('/players/')) {
      const fields: Record<string, unknown> = {
        role: mock.role, activeConsoleRoleId: mock.post, connected: mock.connected,
        assignedRoleId: mock.assignedRole, seatId: mock.seat, escapeState: mock.escapeState,
      };
      return { id: 'u1', exists: true, get: (key: string) => fields[key] };
    }
    if (path.includes('/crisisOutcomes/')) {
      const fields: Record<string, unknown> = {
        type: 'crisis-outcome', sessionId: 's1', crisisId: mock.outcomeId,
        revision: mock.outcomeRevision, title: 'Approaching vessel',
        capitalGranted: mock.outcomeCapitalGranted,
      };
      return { exists: mock.outcomeExists, get: (key: string) => fields[key] };
    }
    const fields: Record<string, unknown> = {
      phase: mock.phase,
      currentTurn: mock.currentTurn,
      activeRoleIds: ['dione-president', 'dione-captain', 'dione-engineer'],
      activeVesselIds: mock.activeVesselIds,
      presidentialOffices: mock.presidentialOffices,
      presidentWorkspace: mock.rawState ?? { revision: mock.revision, entries: mock.entries },
      politicalCapital: mock.capitalState ?? mock.politicalCapital,
      shipUnrest: mock.shipUnrest,
      shipActionClosures: mock.shipActionClosures,
      vesselActionRevisions: mock.vesselActionRevisions,
      unrestAlerts: mock.unrestAlerts,
      turnPhase: mock.turnPhase,
      turnState: mock.turnState,
      fleetPartitionRevision: mock.fleetPartitionRevision,
    };
    return { id: 's1', exists: mock.sessionExists, get: (key: string) => fields[key] };
  });
});

const visitCapital = {
  revision: 2, balance: 2, entries: [
    { id: 'initial-gain-1', action: 'gain', amount: 1, balanceAfter: 1,
      crisisId: 'crisis-0', crisisRevision: 3, crisisTitle: 'Earlier crisis',
      cycle: 1, recordedAt: '2026-09-21T21:00:00.000Z' },
    { id: 'initial-gain-2', action: 'gain', amount: 1, balanceAfter: 2,
      crisisId: 'crisis-1', crisisRevision: 4, crisisTitle: 'Approaching vessel',
      cycle: 1, recordedAt: '2026-09-21T22:00:00.000Z' },
  ],
};
function setCoordinationVisitFixture() {
  const teamPhaseEndsAt = '2026-10-04T10:00:00.000Z';
  const openAirspaceEndsAt = '2026-10-04T10:20:00.000Z';
  mock.turnPhase = { turn: 2, teamPhaseEndsAt, openAirspaceEndsAt,
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true } };
  mock.turnState = { currentTurn: 2, maxTurn: 6, phase: 'coordination', phaseRevision: 2,
    startedAt: teamPhaseEndsAt, endsAt: openAirspaceEndsAt };
  mock.capitalState = visitCapital;
  mock.shipUnrest = { dione: 3 };
  mock.vesselActionRevisions = { dione: 5 };
}

it('atomically spends one political capital and reduces one ship unrest during Coordination', async () => {
  setCoordinationVisitFixture();
  await expect(recordPresidentialVisit.run(request({
    sessionId: 's1', requestId: 'visit-request-1', shipId: 'dione',
    expectedCapitalRevision: 2, expectedVesselRevision: 5,
  }))).resolves.toMatchObject({ status: 'committed', shipId: 'dione', unrest: 2,
    politicalCapital: { revision: 3, balance: 1 } });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    'shipUnrest.dione': 2, 'vesselActionRevisions.dione': 6,
    politicalCapital: expect.objectContaining({ revision: 3, balance: 1 }),
  }));
  const event = mock.set.mock.calls.find(([path]) => String(path).includes('/events/'))?.[1];
  expect(event).toMatchObject({ type: 'presidential-visit', shipId: 'dione', unrest: 2,
    politicalCapitalBalance: 1 });
  expect(JSON.stringify(event)).not.toMatch(/route|docking|approval/);
});

it('refuses a Presidential visit to a ship in another part of a split fleet (#647)', async () => {
  setCoordinationVisitFixture();
  mock.activeVesselIds = ['dione', 'aegis'];
  mock.shipUnrest = { dione: 3, aegis: 3 };
  mock.vesselActionRevisions = { dione: 5, aegis: 5 };
  mock.fleetPartitionRevision = 1;
  mock.fleetGroups = [
    { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['u1'] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: [] },
  ];
  await expect(recordPresidentialVisit.run(request({
    sessionId: 's1', requestId: 'visit-split', shipId: 'aegis',
    expectedCapitalRevision: 2, expectedVesselRevision: 5,
  }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a Presidential visit outside Coordination without spending either counter', async () => {
  setCoordinationVisitFixture();
  mock.turnState = { ...mock.turnState as object, phase: 'team' };
  await expect(recordPresidentialVisit.run(request({
    sessionId: 's1', requestId: 'visit-team-phase', shipId: 'dione',
    expectedCapitalRevision: 2, expectedVesselRevision: 5,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('limits the presidential fleet address to one action in each Team phase', async () => {
  const teamPhaseEndsAt = '2026-10-04T10:20:00.000Z';
  const openAirspaceEndsAt = '2026-10-04T10:40:00.000Z';
  mock.turnPhase = { turn: 2, teamPhaseEndsAt, openAirspaceEndsAt,
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false } };
  mock.turnState = { currentTurn: 2, maxTurn: 6, phase: 'team', phaseRevision: 1,
    startedAt: '2026-10-04T10:00:00.000Z', endsAt: teamPhaseEndsAt };
  await expect(recordPresidentActionCommand.run(request({ ...data, kind: 'address' })))
    .resolves.toMatchObject({ revision: 1, entries: [{ kind: 'address', cycle: 2 }] });
  mock.revision = 1;
  mock.entries = [{ id: 'president-action:president-request-1', kind: 'address',
    text: data.text, cycle: 2, recordedAt: '2026-10-04T10:00:00.000Z' }];
  await expect(recordPresidentActionCommand.run(request({
    ...data, requestId: 'second-team-address', kind: 'address', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it('rejects presidential address outside Team phase before publication', async () => {
  setCoordinationVisitFixture();
  await expect(recordPresidentActionCommand.run(request({ ...data, kind: 'address' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

const capitalData = {
  sessionId: 's1', requestId: 'capital-request-1', action: 'gain',
  crisisId: 'crisis-1', crisisRevision: 4, expectedRevision: 0,
};

it('applies and replays one President-authorized crisis-linked capital gain', async () => {
  const first = await updatePoliticalCapital.run(request(capitalData));
  expect(first).toMatchObject({ revision: 1, balance: 1, entries: [{
    action: 'gain', crisisId: 'crisis-1', crisisRevision: 4, balanceAfter: 1,
  }] });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    politicalCapital: expect.objectContaining({ revision: 1, balance: 1 }),
  }));
  mock.update.mockClear();
  await expect(updatePoliticalCapital.run(request(capitalData))).resolves.toEqual(first);
  expect(mock.update).not.toHaveBeenCalled();
});

it('spends only an available point and never produces a negative balance', async () => {
  mock.politicalCapital = { revision: 1, balance: 1, entries: [{
    id: 'gain-one', action: 'gain', amount: 1, balanceAfter: 1,
    crisisId: 'crisis-0', crisisRevision: 3, crisisTitle: 'Earlier crisis', cycle: 1,
    recordedAt: '2026-09-21T20:00:00.000Z',
  }] };
  await expect(updatePoliticalCapital.run(request({ ...capitalData, requestId: 'capital-spend-1',
    action: 'spend', expectedRevision: 1 }))).resolves.toMatchObject({ revision: 2, balance: 0 });
  mock.politicalCapital = undefined;
  await expect(updatePoliticalCapital.run(request({ ...capitalData, requestId: 'capital-spend-2',
    action: 'spend' }))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'conflict' },
  });
});

it('preserves an orphaned same-revision political capital event without a write', async () => {
  mock.events.set('sessions/s1/events/political-capital-1', { type: 'legacy-event' });
  await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringContaining('political capital request has a legacy unbound receipt'),
    details: { commandError: 'conflict' },
  });
  expect(mock.events.get('sessions/s1/events/political-capital-1')).toEqual({ type: 'legacy-event' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('refuses a stale political capital request as stale, not unbound, when its successor wrote the next event', async () => {
  mock.politicalCapital = { revision: 1, balance: 1, entries: [{
    id: 'gain-one', action: 'gain', amount: 1, balanceAfter: 1,
    crisisId: 'crisis-0', crisisRevision: 3, crisisTitle: 'Earlier crisis', cycle: 1,
    recordedAt: '2026-09-21T20:00:00.000Z',
  }] };
  mock.events.set('sessions/s1/events/political-capital-1', { type: 'political-capital' });
  await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'stale-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a stale or missing crisis outcome before any session mutation', async () => {
  mock.outcomeRevision = 5;
  await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'stale-revision' },
  });
  mock.outcomeRevision = 4;
  mock.outcomeExists = false;
  await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'stale-revision' },
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects a second gain even after bounded ledger history no longer contains the crisis', async () => {
  mock.outcomeCapitalGranted = true;
  await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'conflict' },
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('rejects revision/history mismatches and fabricated opening balances without a write', async () => {
  const malformed = [
    { revision: 1, balance: 0, entries: [] },
    { revision: 0, balance: 1, entries: [{
      id: 'fabricated', action: 'spend', amount: 1, balanceAfter: 1,
      crisisId: 'crisis-0', crisisRevision: 3, crisisTitle: 'Earlier crisis', cycle: 1,
      recordedAt: '2026-09-21T20:00:00.000Z',
    }] },
  ];
  for (const politicalCapital of malformed) {
    mock.politicalCapital = politicalCapital;
    mock.update.mockClear();
    mock.set.mockClear();
    await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict' },
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  }
});

it('rejects non-President and malformed capital commands', async () => {
  mock.post = 'dione-captain';
  await expect(updatePoliticalCapital.run(request(capitalData))).rejects.toMatchObject({ code: 'permission-denied' });
  mock.post = 'dione-president';
  await expect(updatePoliticalCapital.run(request({ ...capitalData, action: 'award' })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.update).not.toHaveBeenCalled();
});

it.each(['fleet-policy', 'crisis', 'political-capital', 'address', 'visit', 'election'])('records one public %s action as the active President', async (kind) => {
  if (kind === 'address') {
    const teamPhaseEndsAt = '2026-10-04T10:20:00.000Z';
    const openAirspaceEndsAt = '2026-10-04T10:40:00.000Z';
    mock.turnPhase = { turn: 2, teamPhaseEndsAt, openAirspaceEndsAt,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } };
    mock.turnState = { currentTurn: 2, maxTurn: 6, phase: 'team', phaseRevision: 1,
      startedAt: '2026-10-04T10:00:00.000Z', endsAt: teamPhaseEndsAt };
  }
  await expect(recordPresidentActionCommand.run(request({ ...data, kind, text: '  Hold formation.  ' })))
    .resolves.toMatchObject({
      revision: 1,
      entries: [{
        id: 'president-action:president-request-1', kind,
        text: 'Hold formation.', cycle: 2,
      }],
    });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    presidentWorkspace: expect.objectContaining({ revision: 1 }),
  }));
  const event = mock.set.mock.calls.find(([path]) => String(path).includes('/events/'))?.[1];
  expect(event).toMatchObject({
    type: 'president-action', kind, revision: 1, cycle: 2,
  });
  expect(event).not.toHaveProperty('text');
  expect(event).not.toHaveProperty('actorUid');
  const pressEntry = mock.set.mock.calls.find(([path]) => String(path).includes('/pressLog/'))?.[1];
  expect(pressEntry).toMatchObject({
    type: 'president-action', sourceId: 'president-action:president-request-1',
    actionKind: kind, text: 'Hold formation.', cycle: 2,
  });
  expect(pressEntry).not.toHaveProperty('actorUid');
  expect(pressEntry).not.toHaveProperty('uid');
});

it('replays the same request without a second publication', async () => {
  const first = await recordPresidentActionCommand.run(request());
  const pressWrites = mock.set.mock.calls.filter(([path]) => String(path).includes('/pressLog/')).length;
  mock.update.mockClear();
  mock.set.mockClear();
  await expect(recordPresidentActionCommand.run(request())).resolves.toEqual(first);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(pressWrites).toBe(1);
});

it('denies a new President action while Dione is in mutiny', async () => {
  mock.shipUnrest = { dione: 8 };
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('denies other roles and a GM without scoped ship-console authority', async () => {
  mock.post = 'dione-captain';
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'permission-denied',
  });
  mock.role = 'gm';
  mock.post = '';
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'permission-denied',
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it('grants bounded President actions to the elected office holder across ship seats', async () => {
  mock.post = 'icebreaker-captain';
  mock.assignedRole = 'icebreaker-captain';
  mock.seat = 'icebreaker-captain';
  mock.presidentialOffices = { presidentUid: 'u1', vicePresidentUid: 'u3', revision: 1 };

  await expect(recordPresidentActionCommand.run(request({ ...data, kind: 'fleet-policy' })))
    .resolves.toMatchObject({ revision: 1, entries: [{ kind: 'fleet-policy' }] });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    presidentWorkspace: expect.objectContaining({ revision: 1 }),
  }));
});

it.each([
  ['replaced Dione station President', { presidentUid: 'u2', revision: 2 }],
  ['Vice President without presidential authority', { presidentUid: 'u2', vicePresidentUid: 'u1', revision: 2 }],
])('denies %s from using President powers', async (_label, offices) => {
  mock.presidentialOffices = offices;
  await expect(recordPresidentActionCommand.run(request({ ...data, kind: 'fleet-policy' })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

const pendingEscape = { status: 'pending', shipId: 'icebreaker', destructionEventId: 'e1', revision: 1 };

it('denies an escaping elected President the office powers, as it denies any non-President', async () => {
  mock.post = 'icebreaker-captain';
  mock.assignedRole = 'icebreaker-captain';
  mock.seat = 'icebreaker-captain';
  mock.presidentialOffices = { presidentUid: 'u1', vicePresidentUid: 'u3', revision: 1 };
  mock.escapeState = pendingEscape;
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'permission-denied',
    message: 'Only the current elected President may use these office powers.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('tells an escaping Dione station President to flee the destroyed ship first', async () => {
  mock.escapeState = { ...pendingEscape, shipId: 'dione' };
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'failed-precondition',
    message: 'Flee the destroyed ship before taking another ship action.',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies short-staff cover and mismatched President role pointers without a write', async () => {
  mock.post = 'dione-captain';
  mock.assignedRole = 'dione-captain';
  mock.seat = 'dione-captain';
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'permission-denied',
  });
  mock.post = 'dione-president';
  mock.assignedRole = 'dione-president';
  mock.seat = 'dione-engineer';
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'permission-denied',
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects every legacy request namespace collision without a write', async () => {
  const requestId = data.requestId;
  const paths = [
    `sessions/s1/setupMutationRequests/${requestId}`,
    `sessions/s1/gmResponsibilityRequests/${requestId}`,
    `sessions/s1/seatMutationRequests/${requestId}`,
    `sessions/s1/loyaltyAssignmentRequests/${requestId}`,
    `sessionStartRequests/s1_${requestId}`,
    `sessions/s1/events/setup-confirm-${requestId}`,
    `sessions/s1/events/gm-responsibility-${requestId}`,
    `sessions/s1/events/start-${requestId}`,
    `sessions/s1/events/seat-claim-${requestId}`,
    `sessions/s1/events/seat-release-${requestId}`,
    `sessions/s1/events/${requestId}`,
    `sessions/s1/events/press-availability-${requestId}`,
  ];
  for (const path of paths) {
    mock.legacyPaths.clear();
    mock.events.clear();
    if (path.includes('/events/')) mock.events.set(path, { legacy: true });
    else mock.legacyPaths.add(path);
    mock.update.mockClear();
    mock.set.mockClear();
    await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict' },
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  }
});

it.each(['lobby', 'casting', 'briefing'])('rejects %s publication without a write', async (phase) => {
  mock.phase = phase;
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'invalid-phase' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

// #681: a player reads this refusal, so it names the facilitator, not the GM.
it('tells a Cycle 0 player to wait for the facilitator', async () => {
  mock.currentTurn = 0;
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    message: 'Cycle 0 is for setup. Wait for the facilitator to advance to Cycle 1.',
  });
});

it('rejects Cycle 0 publication without a write', async () => {
  mock.currentTurn = 0;
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'invalid-phase' },
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('preserves an orphaned same-revision audit event without a write', async () => {
  mock.events.set('sessions/s1/events/president-action-1', { type: 'legacy-event' });
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'conflict' },
  });
  expect(mock.events.get('sessions/s1/events/president-action-1')).toEqual({ type: 'legacy-event' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects malformed stored history without sanitizing or writing it', async () => {
  mock.rawState = {
    revision: 2,
    entries: [
      { id: 'valid', kind: 'fleet-policy', text: 'Hold formation', cycle: 1, recordedAt: '2026-09-21T12:00:00.000Z' },
      { id: 'invalid', kind: 'gm-command', text: 'Override', cycle: 1, recordedAt: '2026-09-21T12:00:00.000Z' },
    ],
  };
  await expect(recordPresidentActionCommand.run(request({ ...data, expectedRevision: 2 })))
    .rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict' },
    });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects malformed, stale, and terminal commands before mutation', async () => {
  await expect(recordPresidentActionCommand.run(request({ ...data, kind: 'gm-command' })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(recordPresidentActionCommand.run(request({ ...data, text: 'x'.repeat(501) })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(recordPresidentActionCommand.run(request({
    ...data, expectedRevision: Number.MAX_SAFE_INTEGER,
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  mock.revision = 1;
  mock.events.set('sessions/s1/events/president-action-1', { type: 'president-action' });
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'stale-revision' },
  });
  mock.revision = 0;
  mock.phase = 'closed';
  await expect(recordPresidentActionCommand.run(request())).rejects.toMatchObject({
    code: 'failed-precondition', details: { commandError: 'terminal-session' },
  });
  expect(mock.update).not.toHaveBeenCalled();
});

it.each([['Ring', 'ring'], ['Nebula', 'nebula']])(
  'refuses a Presidential visit to a ship that reached New Eden by the %s without spending capital or changing its unrest (#587)',
  async (_route, via) => {
    setCoordinationVisitFixture();
    mock.activeVesselIds = ['dione', 'aegis'];
    mock.shipUnrest = { dione: 3, aegis: 4 };
    mock.vesselActionRevisions = { dione: 5, aegis: 2 };
    mock.shipActionClosures = { aegis: { reason: 'reached-new-eden', via, cycle: 1 } };

    await expect(recordPresidentialVisit.run(request({
      sessionId: 's1', requestId: `visit-arrived-${via}`, shipId: 'aegis',
      expectedCapitalRevision: 2, expectedVesselRevision: 2,
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  },
);
