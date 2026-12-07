import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';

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
  const ref = (path: string) => ({
    path,
    id: path.split('/').at(-1) ?? '',
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const collection = (path: string) => ({ path, doc: (id: string) => ref(`${path}/${id}`) });
  // A path with an odd number of segments names a collection (the fleet's parts, #649).
  const get = vi.fn(async (target: { path: string }) => target.path.split('/').length % 2 === 1
    ? { docs: [...documents.keys()].filter((path) => path.startsWith(`${target.path}/`) &&
      !path.slice(target.path.length + 1).includes('/')).map(snapshot) }
    : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, update, delete: (target: { path: string }) => documents.delete(target.path) }));
  return { documents, get, set, update, runTransaction, db: { doc: ref, collection, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { setDiseaseQuarantine, submitCivilUnrestGrievance, transitionCrisis } from './index';

const baseData = {
  sessionId: 's1',
  instanceId: 'gm-1',
  requestId: 'crisis-1',
  expectedRevision: 0,
  crisisId: 'approaching-vessel',
  state: 'draft' as const,
  title: 'Approaching vessel',
  details: 'The facilitator records the table decision here.',
};

function request(data: Record<string, unknown> = baseData, uid = 'u1') {
  const withLegacyFixturePressure = data.state === 'delivered' && data.deliveryPressure === undefined
    ? { ...data, deliveryPressure: 'hold' }
    : data;
  return callableRequest(withLegacyFixturePressure, uid);
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function putApproachingResponse(crisisId: string, crisisRevision: number): void {
  put('sessions/s1/approachingVesselResponses/current', {
    type: 'approaching-vessel-response', sessionId: 's1', crisisId, crisisRevision,
    state: 'debated', revision: 1, vesselReality: 'real', responseChoices: ['wait-briefly-then-leave'],
    coordinationActions: [], responseInstructions: 'Wait briefly, then leave.',
    rationale: 'The report is credible, with a short preparation delay.', actorUid: 'u1', instanceId: 'gm-1',
  });
}

function provision(): void {
  put('sessions/s1', { phase: 'active', currentTurn: 2 });
  put('sessions/s1/players/u1', { uid: 'u1', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-1', { uid: 'u1', connected: true, lastSeenAt: new Date() });
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  provision();
});

it('walks the manual crisis lifecycle and publishes only safe member summaries', async () => {
  await expect(transitionCrisis.run(request())).resolves.toMatchObject({
    status: 'committed', sessionId: 's1', crisisId: 'approaching-vessel', state: 'draft', revision: 1,
  });
  expect([...mock.documents.keys()].some((path) => path.includes('/events/'))).toBe(false);
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/crisis-1')).toMatchObject({
    title: baseData.title,
    details: baseData.details,
  });

  const transitions = [
    ['delivered', 1], ['debated', 2], ['resolved', 3], ['announced', 4], ['closed', 5],
  ] as const;
  for (const [state, expectedRevision] of transitions) {
    if (state === 'resolved') put('sessions/s1/approachingVesselResponses/current', {
      type: 'approaching-vessel-response', sessionId: 's1', crisisId: 'approaching-vessel',
      crisisRevision: expectedRevision, state: 'debated', revision: 1, vesselReality: 'trap',
      responseChoices: ['wait-briefly-then-leave'], coordinationActions: [],
      responseInstructions: 'Wait briefly, then leave.', rationale: 'The beacon concern warrants a short wait.',
      actorUid: 'u1', instanceId: 'gm-1',
    });
    await expect(transitionCrisis.run(request({
      ...baseData, requestId: `crisis-${state}`, expectedRevision, state,
    }))).resolves.toMatchObject({ status: 'committed', state, revision: expectedRevision + 1 });
  }
  expect(mock.documents.get('sessions/s1/crisisOutcomes/approaching-vessel')).toMatchObject({
    type: 'crisis-outcome', crisisId: 'approaching-vessel', revision: 4,
    title: 'Approaching vessel', capitalGranted: true, capitalApplied: true,
    capitalDelta: 1, capitalBalance: 1, capitalRevision: 1,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    resolvedCrisisOutcome: {
      crisisId: 'approaching-vessel', revision: 4, title: 'Approaching vessel',
    },
    politicalCapital: {
      revision: 1,
      balance: 1,
      entries: [{ action: 'gain', amount: 1, crisisId: 'approaching-vessel', crisisRevision: 4 }],
    },
  });
  const capitalAfterResolution = mock.documents.get('sessions/s1')?.politicalCapital;
  const updateCountAfterResolution = mock.update.mock.calls.length;
  await transitionCrisis.run(request({ ...baseData, requestId: 'crisis-resolved', expectedRevision: 3, state: 'resolved' }));
  expect(mock.documents.get('sessions/s1')?.politicalCapital).toEqual(capitalAfterResolution);
  expect(mock.update).toHaveBeenCalledTimes(updateCountAfterResolution);
  const resolutionEvent = [...mock.documents.entries()].filter(([path]) => path.includes('/events/'))
    .map(([, fields]) => fields)
    .find((fields) => fields.state === 'resolved');
  expect(resolutionEvent).toMatchObject({ politicalCapitalAction: 'gain', politicalCapitalAmount: 1,
    politicalCapitalApplied: true, politicalCapitalDelta: 1,
    politicalCapitalBalance: 1, politicalCapitalRevision: 1 });
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/crisis-resolved'))
    .toMatchObject({ capitalAction: 'gain', capitalAmount: 1, capitalApplied: true, capitalDelta: 1,
      capitalBalance: 1, capitalRevision: 1 });
  const event = [...mock.documents.entries()].filter(([path]) => path.includes('/events/'))
    .map(([, fields]) => fields)
    .find((fields) => fields.state === 'closed');
  expect(event).toMatchObject({ type: 'crisis-state', state: 'closed', title: baseData.title });
  expect(event).not.toHaveProperty('details');
  const debatedEvent = [...mock.documents.entries()].filter(([path]) => path.includes('/events/'))
    .map(([, fields]) => fields)
    .find((fields) => fields.state === 'debated');
  expect(debatedEvent).toMatchObject({ type: 'crisis-state', state: 'debated', title: baseData.title });
  expect(debatedEvent).not.toHaveProperty('details');
});

it('resolves a crisis at the capital cap and records the handled zero-delta award', async () => {
  const entries = Array.from({ length: 8 }, (_, index) => ({
    id: `seed-${index + 1}`, action: 'gain', amount: 1, balanceAfter: index + 1,
    crisisId: `prior-crisis-${index + 1}`, crisisRevision: 1,
    crisisTitle: `Prior crisis ${index + 1}`, cycle: index + 1,
    recordedAt: '2026-09-21T22:00:00.000Z',
  }));
  put('sessions/s1', { phase: 'active', currentTurn: 2, politicalCapital: { revision: 8, balance: 8, entries } });
  await transitionCrisis.run(request());
  await transitionCrisis.run(request({ ...baseData, requestId: 'delivery-cap', expectedRevision: 1,
    state: 'delivered', deliveryPressure: 'hold' }));
  await transitionCrisis.run(request({ ...baseData, requestId: 'debate-cap', expectedRevision: 2, state: 'debated' }));
  putApproachingResponse(baseData.crisisId, 3);

  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'resolve-cap', expectedRevision: 3,
    state: 'resolved' }))).resolves.toMatchObject({ status: 'committed', state: 'resolved', revision: 4 });
  expect(mock.documents.get('sessions/s1/crisisOutcomes/approaching-vessel'))
    .toMatchObject({ capitalGranted: true, capitalApplied: false, capitalDelta: 0, capitalBalance: 8, capitalRevision: 8 });
  expect(mock.documents.get('sessions/s1')?.politicalCapital).toEqual({ revision: 8, balance: 8, entries });
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/resolve-cap'))
    .toMatchObject({ capitalAction: 'gain', capitalAmount: 1, capitalApplied: false,
      capitalDelta: 0, capitalBalance: 8, capitalRevision: 8 });
  const resolutionEvent = [...mock.documents.entries()].filter(([path]) => path.includes('/events/'))
    .map(([, fields]) => fields).find((fields) => fields.state === 'resolved');
  expect(resolutionEvent).toMatchObject({ politicalCapitalAction: 'gain', politicalCapitalAmount: 1,
    politicalCapitalApplied: false, politicalCapitalDelta: 0,
    politicalCapitalBalance: 8, politicalCapitalRevision: 8 });
});

it('queues only an explicitly labeled formal crisis outcome for the next Team start', async () => {
  await transitionCrisis.run(request());
  await transitionCrisis.run(request({ ...baseData, requestId: 'delivery', expectedRevision: 1, state: 'delivered', deliveryPressure: 'hold' }));
  await transitionCrisis.run(request({ ...baseData, requestId: 'debate', expectedRevision: 2, state: 'debated' }));
  const formalAnnouncement = { title: 'Fleet supply pact', details: 'Every ship publishes its supply request.' };
  putApproachingResponse(baseData.crisisId, 3);
  await transitionCrisis.run(request({
    ...baseData, requestId: 'formal-resolution', expectedRevision: 3, state: 'resolved', formalAnnouncement,
  }));

  expect(mock.documents.get('sessions/s1')).toMatchObject({
    pendingTeamAnnouncements: [{
      id: 'crisis-approaching-vessel-4', kind: 'binding-resolution',
      title: formalAnnouncement.title, details: formalAnnouncement.details, decidedCycle: 2,
    }],
  });
  expect(mock.documents.get('sessions/s1/events/crisis-approaching-vessel-formal-resolution'))
    .not.toHaveProperty('details');
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/formal-resolution'))
    .toMatchObject({ formalAnnouncement });
});

it('rejects formal crisis announcements before resolution and rejects malformed public copy', async () => {
  await expect(transitionCrisis.run(request({ ...baseData, formalAnnouncement: {
    title: 'Premature', details: 'Not resolved yet.',
  } }))).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(transitionCrisis.run(request({ ...baseData, formalAnnouncement: {
    title: ' ', details: 'No title.',
  } }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.documents.has('sessions/s1/crisisState/current')).toBe(false);
});

it('rejects crisis identifiers longer than the projection bound before any write', async () => {
  await expect(transitionCrisis.run(request({ ...baseData, crisisId: 'x'.repeat(81) })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.documents.has('sessions/s1/crisisState/current')).toBe(false);
});

it('requires a recorded delivery-pressure choice and publishes that exact facilitator framing', async () => {
  await expect(transitionCrisis.run(callableRequest({ ...baseData, state: 'delivered' }, 'u1'))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.documents.has('sessions/s1/crisisState/current')).toBe(false);

  await transitionCrisis.run(request());
  await expect(transitionCrisis.run(request({
    ...baseData, requestId: 'pressure-raised', expectedRevision: 1,
    state: 'delivered', deliveryPressure: 'increase',
  }))).resolves.toMatchObject({ state: 'delivered', revision: 2 });
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({
    state: 'delivered', deliveryPressure: 'increase',
  });
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/pressure-raised')).toMatchObject({
    action: 'transition', state: 'delivered', deliveryPressure: 'increase',
  });
  expect(mock.documents.get('sessions/s1/crisisReports/current')).toMatchObject({
    state: 'delivered', deliveryPressure: 'increase',
  });
  const event = mock.documents.get('sessions/s1/events/crisis-approaching-vessel-pressure-raised');
  expect(event).toMatchObject({ type: 'crisis-state', deliveryPressure: 'increase' });
  expect(mock.documents.get('sessions/s1')).not.toHaveProperty('crisisPressure');
});

it('keeps delivery pressure fixed after the delivery decision commits', async () => {
  await transitionCrisis.run(request());
  await transitionCrisis.run(request({ ...baseData, requestId: 'delivered-pressure', expectedRevision: 1,
    state: 'delivered', deliveryPressure: 'hold' }));
  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'change-pressure', expectedRevision: 2,
    state: 'debated', deliveryPressure: 'decrease' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({
    state: 'delivered', deliveryPressure: 'hold', revision: 2,
  });
});

it('permits an intentionally empty private note without publishing it', async () => {
  await expect(transitionCrisis.run(request({ ...baseData, details: '' }))).resolves.toMatchObject({
    status: 'committed', state: 'draft', revision: 1,
  });
  expect([...mock.documents.values()].some((fields) => fields.type === 'crisis-state' && fields.details === '')).toBe(true);
});

it('supports an explicit escalation branch without inventing an outcome', async () => {
  await transitionCrisis.run(request());
  await transitionCrisis.run(request({ ...baseData, requestId: 'delivered', expectedRevision: 1, state: 'delivered' }));
  await transitionCrisis.run(request({ ...baseData, requestId: 'debated', expectedRevision: 2, state: 'debated' }));
  await expect(transitionCrisis.run(request({
    ...baseData, requestId: 'escalated', expectedRevision: 3, state: 'escalated',
  }))).resolves.toMatchObject({ state: 'escalated', revision: 4 });
  await expect(transitionCrisis.run(request({
    ...baseData, requestId: 'debated-again', expectedRevision: 4, state: 'debated',
  }))).resolves.toMatchObject({ state: 'debated', revision: 5 });
});

it('requires a current debated Approaching Vessel adjudication before resolving and preserves only its public instructions', async () => {
  await transitionCrisis.run(request());
  await transitionCrisis.run(request({ ...baseData, requestId: 'delivery', expectedRevision: 1,
    state: 'delivered', deliveryPressure: 'hold' }));
  await transitionCrisis.run(request({ ...baseData, requestId: 'debate', expectedRevision: 2, state: 'debated' }));
  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'resolve-without-ruling',
    expectedRevision: 3, state: 'resolved' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ state: 'debated', revision: 3 });
  put('sessions/s1/approachingVesselResponses/current', {
    type: 'approaching-vessel-response', sessionId: 's1', crisisId: 'approaching-vessel',
    crisisRevision: 3, state: 'debated', revision: 1, vesselReality: 'real',
    responseChoices: ['prepare-medical-and-wait'], coordinationActions: ['medical'],
    responseInstructions: 'Medical team prepares to receive the vessel.', rationale: 'The pilot report is credible.',
    actorUid: 'u1', instanceId: 'gm-1',
  });
  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'resolve-with-ruling',
    expectedRevision: 3, state: 'resolved' }))).resolves.toMatchObject({ state: 'resolved', revision: 4 });
  expect(mock.documents.get('sessions/s1/crisisReports/current')).toMatchObject({
    approachingVesselResponse: { responseInstructions: 'Medical team prepares to receive the vessel.' },
  });
  const report = mock.documents.get('sessions/s1/crisisReports/current')!;
  expect(JSON.stringify(report)).not.toContain('vesselReality');
  expect(JSON.stringify(report)).not.toContain('rationale');
});

it('replays an exact request without a second mutation and rejects authority or CAS violations', async () => {
  await transitionCrisis.run(request());
  mock.set.mockClear();
  await expect(transitionCrisis.run(request())).resolves.toMatchObject({ status: 'committed', state: 'draft', revision: 1 });
  expect(mock.set).not.toHaveBeenCalled();
  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'wrong', expectedRevision: 0, state: 'delivered' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'actor', expectedRevision: 1 }, 'u2')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(transitionCrisis.run(request({ ...baseData, requestId: 'invalid', expectedRevision: 1, state: 'closed' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('starts a new draft only after the prior crisis is closed', async () => {
  await transitionCrisis.run(request());
  for (const [state, expectedRevision] of [
    ['delivered', 1], ['debated', 2], ['resolved', 3], ['announced', 4], ['closed', 5],
  ] as const) {
    if (state === 'resolved') putApproachingResponse(baseData.crisisId, expectedRevision);
    await transitionCrisis.run(request({ ...baseData, requestId: `close-${state}`, expectedRevision, state }));
  }
  await expect(transitionCrisis.run(request({
    ...baseData, requestId: 'new-draft', expectedRevision: 6, crisisId: 'disease', state: 'draft',
    title: 'Disease outbreak', details: 'A facilitator-authored note.',
  }))).resolves.toMatchObject({ crisisId: 'disease', state: 'draft', revision: 7 });
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/close-closed')).toMatchObject({
    crisisId: 'approaching-vessel',
    title: baseData.title,
    details: baseData.details,
  });
  expect(mock.documents.get('sessions/s1/crisisState/current/audit/new-draft')).toMatchObject({
    crisisId: 'disease',
    title: 'Disease outbreak',
    details: 'A facilitator-authored note.',
  });
});

it('blocks a President-dependent crisis when the President role is excluded', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: ['dione-captain'] });
  await expect(transitionCrisis.run(request({ ...baseData, crisisKind: 'presidential-election' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/President/i) });
  expect(mock.set).not.toHaveBeenCalled();
});

it('accepts a team grievance through a server CAS and keeps actor identity in GM audit only', async () => {
  put('sessions/s1', {
    phase: 'active', currentTurn: 2, activeVesselIds: ['icebreaker'],
    turnState: { phase: 'team' },
  });
  put('sessions/s1/players/u1', {
    uid: 'u1', role: 'player', connected: true, assignedRoleId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner',
  });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisKind: 'civil-unrest', crisisId: 'civil-unrest',
    state: 'delivered', revision: 4, title: 'Civil unrest', details: 'GM notes',
  });
  await expect(submitCivilUnrestGrievance.run(request({
    sessionId: 's1', requestId: 'grievance-1', crisisId: 'civil-unrest',
    expectedCrisisRevision: 4, expectedGrievanceRevision: 0,
    affectedShipId: 'icebreaker', visibility: 'private', text: 'The team needs supplies.',
  }, 'u1'))).resolves.toMatchObject({ status: 'committed', shipId: 'icebreaker', revision: 1 });
  expect(mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker')).toMatchObject({
    text: 'The team needs supplies.', visibility: 'private', revision: 1,
  });
  expect(mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker')).not.toHaveProperty('actorUid');
  expect(mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker/audit/grievance-1')).toMatchObject({ actorUid: 'u1' });
  expect(mock.documents.get('sessions/s1/civilUnrestPublic/current')).toMatchObject({ grievances: [] });
  await expect(submitCivilUnrestGrievance.run(request({
    sessionId: 's1', requestId: 'grievance-2', crisisId: 'civil-unrest',
    expectedCrisisRevision: 4, expectedGrievanceRevision: 1,
    affectedShipId: 'icebreaker', visibility: 'public', text: 'We need supplies publicly.',
  }, 'u1'))).resolves.toMatchObject({ status: 'committed', revision: 2, visibility: 'public' });
  expect(mock.documents.get('sessions/s1/civilUnrestPublic/current')).toMatchObject({
    grievances: [{ shipId: 'icebreaker', text: 'We need supplies publicly.', revision: 2 }],
  });
});

it('refuses a grievance, and an exact retry of a committed one, once the crisis revision moved on', async () => {
  put('sessions/s1', {
    phase: 'active', currentTurn: 2, activeVesselIds: ['icebreaker'],
    turnState: { phase: 'team' },
  });
  put('sessions/s1/players/u1', {
    uid: 'u1', role: 'player', connected: true, assignedRoleId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner',
  });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisKind: 'civil-unrest', crisisId: 'civil-unrest',
    state: 'delivered', revision: 4, title: 'Civil unrest', details: '',
  });
  const grievance = {
    sessionId: 's1', requestId: 'grievance-1', crisisId: 'civil-unrest',
    expectedCrisisRevision: 4, expectedGrievanceRevision: 0,
    affectedShipId: 'icebreaker', visibility: 'private', text: 'The team needs supplies.',
  };
  await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1')))
    .resolves.toMatchObject({ status: 'committed', revision: 1 });
  const stored = mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker');
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisKind: 'civil-unrest', crisisId: 'civil-unrest',
    state: 'debated', revision: 5, title: 'Civil unrest', details: '',
  });
  const crisisChanged = {
    code: 'failed-precondition', message: 'The crisis changed. Refresh before submitting your grievance.',
  };
  await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1'))).rejects.toMatchObject(crisisChanged);
  await expect(submitCivilUnrestGrievance.run(request({
    ...grievance, requestId: 'grievance-2', expectedGrievanceRevision: 1,
  }, 'u1'))).rejects.toMatchObject(crisisChanged);
  expect(mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker')).toEqual(stored);
  expect(mock.documents.has('sessions/s1/civilUnrestGrievances/icebreaker/audit/grievance-2')).toBe(false);
});

it('rejects a stale lifecycle, wrong phase, and arbitrary ship before writing', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeVesselIds: ['icebreaker'], turnState: { phase: 'coordination' } });
  put('sessions/s1/players/u1', {
    uid: 'u1', role: 'player', connected: true, assignedRoleId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner',
  });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisKind: 'civil-unrest', crisisId: 'civil-unrest',
    state: 'delivered', revision: 4, title: 'Civil unrest', details: '',
  });
  // #660: the team's own ship outside Team Phase is refused for the phase; an
  // arbitrary ship is refused for the team assignment, which is checked first.
  await expect(submitCivilUnrestGrievance.run(request({
    sessionId: 's1', requestId: 'bad-0', crisisId: 'civil-unrest', expectedCrisisRevision: 4,
    expectedGrievanceRevision: 0, affectedShipId: 'icebreaker', visibility: 'public', text: 'No.',
  }, 'u1'))).rejects.toMatchObject({
    code: 'failed-precondition', message: 'Team grievances are only available during Team Phase.',
  });
  await expect(submitCivilUnrestGrievance.run(request({
    sessionId: 's1', requestId: 'bad-1', crisisId: 'civil-unrest', expectedCrisisRevision: 4,
    expectedGrievanceRevision: 0, affectedShipId: 'dione', visibility: 'public', text: 'No.',
  }, 'u1'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Choose one active ship in your current team assignment.',
  });
  expect([...mock.documents.keys()].some((path) => path.includes('civilUnrestGrievances'))).toBe(false);
});

it('blocks Religious Zealotry without Universal Arbour unless the facilitator records an override', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: false });
  await expect(transitionCrisis.run(request({ ...baseData, crisisKind: 'religious-zealotry' })))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Universal Arbour/i) });
  expect(mock.set).not.toHaveBeenCalled();
  await expect(transitionCrisis.run(request({ ...baseData, crisisKind: 'religious-zealotry', configurationOverride: 'Facilitator adapts this crisis for the table.' })))
    .resolves.toMatchObject({ status: 'committed' });
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({
    crisisKind: 'religious-zealotry', configurationOverride: 'Facilitator adapts this crisis for the table.',
  });
});

it('rechecks configuration at delivery and permits a newly recorded private override', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: true });
  const typed = { ...baseData, crisisKind: 'religious-zealotry' };
  await transitionCrisis.run(request(typed));
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: false });
  const delivered = { ...typed, requestId: 'deliver-crisis', expectedRevision: 1, state: 'delivered' };
  await expect(transitionCrisis.run(request(delivered))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(transitionCrisis.run(request({ ...delivered, configurationOverride: 'Adapted after the roster changed.' })))
    .resolves.toMatchObject({ state: 'delivered' });
  const event = mock.documents.get('sessions/s1/events/crisis-approaching-vessel-deliver-crisis');
  expect(JSON.stringify(event)).not.toContain('Adapted after the roster changed.');
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ configurationOverride: 'Adapted after the roster changed.' });
});

it.each(['approaching-vessel', 'disease-outbreak', 'civil-unrest'])('allows %s without a President or loyalty override', async (crisisKind) => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: [], universalArbourEnabled: false });
  await expect(transitionCrisis.run(request({ ...baseData, crisisKind }))).resolves.toMatchObject({ state: 'draft' });
});

it('permits Presidential Election with its configured role and rejects an unknown kind', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: ['dione-president'] });
  await expect(transitionCrisis.run(request({ ...baseData, crisisKind: 'not-a-crisis' })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.set).not.toHaveBeenCalled();
  await expect(transitionCrisis.run(request({ ...baseData, crisisKind: 'presidential-election' })))
    .resolves.toMatchObject({ state: 'draft' });
});


it('preserves a typed crisis and private override across older-client transitions', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: [] });
  const legacy = { ...baseData, crisisId: 'election-2026' };
  await transitionCrisis.run(request({ ...legacy, crisisKind: 'presidential-election', configurationOverride: 'Facilitator-approved adaptation.' }));
  for (const [state, expectedRevision] of [['delivered', 1], ['debated', 2]] as const) {
    await expect(transitionCrisis.run(request({ ...legacy, requestId: `legacy-${state}`, expectedRevision, state })))
      .resolves.toMatchObject({ state, revision: expectedRevision + 1 });
    expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({
      crisisKind: 'presidential-election', configurationOverride: 'Facilitator-approved adaptation.',
    });
  }
});

it('still rechecks eligibility and rejects explicit kind changes for older-client drafts', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: ['dione-president'] });
  const legacy = { ...baseData, crisisId: 'election-2026' };
  await transitionCrisis.run(request({ ...legacy, crisisKind: 'presidential-election' }));
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: [] });
  const delivered = { ...legacy, requestId: 'legacy-delivered', expectedRevision: 1, state: 'delivered' };
  await expect(transitionCrisis.run(request(delivered)))
    .rejects.toMatchObject({ message: expect.stringMatching(/President/i) });
  await expect(transitionCrisis.run(request({ ...delivered, crisisKind: 'custom' })))
    .rejects.toMatchObject({ message: expect.stringMatching(/configuration is fixed/i) });
});

it('delivers a durable public scouting report without exposing facilitator reality or difficulty notes', async () => {
  const input = { ...baseData, crisisId: 'scout-report-1', crisisKind: 'approaching-vessel', details: 'Reality: trap. Difficulty: fleet has ample supplies.' };
  await transitionCrisis.run(request(input));
  expect(mock.documents.has('sessions/s1/crisisReports/current')).toBe(false);
  const delivered = { ...input, requestId: 'report-delivery', expectedRevision: 1, state: 'delivered' };
  await transitionCrisis.run(request(delivered));
  const report = mock.documents.get('sessions/s1/crisisReports/current');
  expect(report).toMatchObject({ sessionId: 's1', crisisId: 'scout-report-1', state: 'delivered', revision: 2,
    title: 'Approaching vessel', body: expect.stringMatching(/Gliese scout/) });
  expect(JSON.stringify(report)).not.toMatch(/Reality: trap|Difficulty: fleet|configurationOverride|actorUid/);
  mock.set.mockClear();
  await transitionCrisis.run(request(delivered));
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ details: input.details });
});

it('retires a delivered report when a closed crisis is replaced by a fresh draft', async () => {
  await transitionCrisis.run(request());
  for (const [state, expectedRevision] of [['delivered', 1], ['debated', 2], ['resolved', 3], ['announced', 4], ['closed', 5]] as const) {
    if (state === 'resolved') putApproachingResponse(baseData.crisisId, expectedRevision);
    await transitionCrisis.run(request({ ...baseData, requestId: `report-${state}`, expectedRevision, state }));
  }
  expect(mock.documents.get('sessions/s1/crisisReports/current')).toMatchObject({ state: 'closed' });
  await transitionCrisis.run(request({ ...baseData, requestId: 'replacement', expectedRevision: 6, crisisId: 'another-crisis', crisisKind: 'custom' }));
  expect(mock.documents.has('sessions/s1/crisisReports/current')).toBe(false);
});

it('retires the current Zealotry decision when a closed crisis is replaced', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: true });
  const crisisA = {
    ...baseData,
    crisisId: 'zealotry-a', crisisKind: 'religious-zealotry',
    title: 'Religious zealotry A', details: 'First crisis notes.',
  };
  await transitionCrisis.run(request(crisisA));
  put('sessions/s1/zealotryResponses/current', {
    type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-a',
    crisisRevision: 3, state: 'debated', revision: 1,
    actions: ['pressure', 'investigate'], rationale: 'Keep this private to crisis A.',
    loyaltyCensusRevision: null, actorUid: 'u1', instanceId: 'gm-1',
  });
  put('sessions/s1/zealotryResponses/history-response-a', {
    type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-a',
    crisisRevision: 3, state: 'debated', revision: 1,
    actions: ['pressure', 'investigate'], rationale: 'Keep this private to crisis A.',
    loyaltyCensusRevision: null, actorUid: 'u1', instanceId: 'gm-1',
  });
  for (const [state, expectedRevision] of [
    ['delivered', 1], ['debated', 2], ['resolved', 3], ['announced', 4], ['closed', 5],
  ] as const) {
    await transitionCrisis.run(request({ ...crisisA, requestId: `a-${state}`, expectedRevision, state }));
  }
  expect(mock.documents.has('sessions/s1/zealotryResponses/current')).toBe(true);

  const crisisB = {
    ...crisisA,
    crisisId: 'zealotry-b', title: 'Religious zealotry B', details: 'Second crisis notes.',
  };
  await transitionCrisis.run(request({ ...crisisB, requestId: 'b-draft', expectedRevision: 6, state: 'draft' }));
  expect(mock.documents.has('sessions/s1/zealotryResponses/current')).toBe(false);
  expect(mock.documents.has('sessions/s1/zealotryResponses/history-response-a')).toBe(true);
  await transitionCrisis.run(request({ ...crisisB, requestId: 'b-delivered', expectedRevision: 7, state: 'delivered' }));
  await transitionCrisis.run(request({ ...crisisB, requestId: 'b-debated', expectedRevision: 8, state: 'debated' }));
  expect(mock.documents.has('sessions/s1/zealotryResponses/current')).toBe(false);
});

it('retires the current Civil Unrest resolution at closure and when a new crisis starts', async () => {
  const crisisA = {
    ...baseData, crisisId: 'unrest-a', crisisKind: 'civil-unrest',
    title: 'Civil Unrest A', details: 'First crisis notes.',
  };
  await transitionCrisis.run(request(crisisA));
  for (const [state, expectedRevision] of [['delivered', 1], ['debated', 2]] as const) {
    await transitionCrisis.run(request({ ...crisisA, requestId: `a-${state}`, expectedRevision, state }));
  }
  put('sessions/s1/civilUnrestResolutions/current', {
    type: 'civil-unrest-resolution', sessionId: 's1', crisisId: 'unrest-a', crisisRevision: 2,
    state: 'debated', revision: 2, presidentResponse: 'Response A', consequence: 'Consequence A',
    rationale: 'Private rationale A', recordedBy: 'facilitator', actorUid: 'u1', instanceId: 'gm-1',
    grievanceRevisions: [
      { shipId: 'dione', revision: null }, { shipId: 'icebreaker', revision: null },
      { shipId: 'shepherd', revision: null }, { shipId: 'quellon', revision: null }, { shipId: 'refinery-124', revision: null },
    ],
  });
  put('sessions/s1/civilUnrestResolutions/history-a', { preserved: true });
  for (const [state, expectedRevision] of [['resolved', 3], ['announced', 4], ['closed', 5]] as const) {
    await transitionCrisis.run(request({ ...crisisA, requestId: `a-${state}`, expectedRevision, state }));
  }
  expect(mock.documents.has('sessions/s1/civilUnrestResolutions/current')).toBe(false);
  expect(mock.documents.has('sessions/s1/civilUnrestResolutions/history-a')).toBe(true);
  await transitionCrisis.run(request({ ...crisisA, requestId: 'b-draft', expectedRevision: 6, crisisId: 'unrest-b', state: 'draft', title: 'Civil Unrest B', details: 'Second crisis notes.', crisisKind: 'civil-unrest' }));
  expect(mock.documents.has('sessions/s1/civilUnrestResolutions/current')).toBe(false);
});

it('accepts the alternative Wolf Cult configuration and rechecks it before Zealotry delivery', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: false, wolfCultEnabled: true });
  const input = { ...baseData, crisisId: 'zealotry-1', crisisKind: 'religious-zealotry' };
  await expect(transitionCrisis.run(request(input))).resolves.toMatchObject({ state: 'draft' });
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: false, wolfCultEnabled: false });
  const delivered = { ...input, requestId: 'cult-delivery', expectedRevision: 1, state: 'delivered' };
  await expect(transitionCrisis.run(request(delivered))).rejects.toMatchObject({ code: 'failed-precondition' });
  put('sessions/s1', { phase: 'active', currentTurn: 2, universalArbourEnabled: false, wolfCultEnabled: true });
  await expect(transitionCrisis.run(request(delivered))).resolves.toMatchObject({ state: 'delivered' });
});

it.each([
  { universalArbourEnabled: true, wolfCultEnabled: false },
  { universalArbourEnabled: false, wolfCultEnabled: true },
])('delivers the same public Zealotry report for either compatible loyalty configuration: %j', async (configuration) => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, ...configuration });
  const input = { ...baseData, crisisId: 'zealotry-public', crisisKind: 'religious-zealotry', details: 'Secret holder: player-27. Private adjudication notes.' };
  await transitionCrisis.run(request(input));
  expect(mock.documents.has('sessions/s1/crisisReports/current')).toBe(false);
  await transitionCrisis.run(request({ ...input, requestId: 'zealotry-delivery', expectedRevision: 1, state: 'delivered' }));
  const report = mock.documents.get('sessions/s1/crisisReports/current');
  expect(report).toMatchObject({ title: 'Religious zealotry', body: expect.stringContaining('Universal Arbour'), state: 'delivered' });
  expect(JSON.stringify(report)).not.toMatch(/player-27|adjudication|Wolf Cult|wolfCultEnabled|universalArbourEnabled/);
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ details: input.details });
});

it('introduces an election without inventing voting, timing or campaign procedures', async () => {
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeRoleIds: ['dione-president'] });
  const input = { ...baseData, crisisId: 'election-1', crisisKind: 'presidential-election', details: 'Private facilitator preparation.' };
  await transitionCrisis.run(request(input));
  await transitionCrisis.run(request({ ...input, requestId: 'election-report', expectedRevision: 1, state: 'delivered' }));
  const report = mock.documents.get('sessions/s1/crisisReports/current');
  expect(report).toMatchObject({ title: 'Presidential election', state: 'delivered' });
  expect(report?.body).toEqual(expect.stringMatching(/voting method.*timing.*campaign rules/));
  expect(report?.body).toEqual(expect.stringContaining('still need facilitator decisions'));
  expect(JSON.stringify(report)).not.toContain(input.details);
  expect([...mock.documents.keys()].some(path => /ballot|electionProcedure/.test(path))).toBe(false);
});

it('delivers explicitly public outbreak details while keeping facilitator notes private', async () => {
  const diseaseOutbreak = { affectedShipIds: ['aegis'], workRestrictions: 'Medical staff report reduced work capacity.', escalationRisk: 'Further spread is possible without a response.' };
  const input = { ...baseData, crisisId: 'outbreak-1', crisisKind: 'disease-outbreak', details: 'Private: review pressure after the next turn.', diseaseOutbreak };
  await transitionCrisis.run(request(input));
  expect(mock.documents.has('sessions/s1/crisisReports/current')).toBe(false);
  await transitionCrisis.run(request({ ...input, requestId: 'outbreak-delivery', expectedRevision: 1, state: 'delivered' }));
  const report = mock.documents.get('sessions/s1/crisisReports/current');
  expect(report).toMatchObject({ title: 'Disease outbreak', body: expect.stringContaining('AEGIS') });
  expect(report?.body).toEqual(expect.stringContaining(diseaseOutbreak.workRestrictions));
  expect(report?.body).toEqual(expect.stringContaining(diseaseOutbreak.escalationRisk));
  expect(JSON.stringify(report)).not.toContain(input.details);
  await transitionCrisis.run(request({ ...baseData, crisisId: input.crisisId, crisisKind: input.crisisKind, details: input.details, requestId: 'legacy-outbreak-debate', expectedRevision: 2, state: 'debated' }));
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ diseaseOutbreak });
  expect(mock.documents.get('sessions/s1/crisisReports/current')?.body).toEqual(report?.body);
});

it('lets only the facilitator bind and release outbreak quarantine while preserving communications', async () => {
  const diseaseOutbreak = {
    affectedShipIds: ['aegis'], workRestrictions: 'Limited work.',
    escalationRisk: 'Further spread.',
  };
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione'] });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisId: 'outbreak-1',
    crisisKind: 'disease-outbreak', state: 'delivered', revision: 2,
    title: 'Outbreak', details: 'Private.', diseaseOutbreak,
  });
  const activate = {
    sessionId: 's1', instanceId: 'gm-1', requestId: 'quarantine-on',
    action: 'activate', expectedCrisisRevision: 2, expectedQuarantineRevision: 0,
  };
  await expect(setDiseaseQuarantine.run(request(activate))).resolves.toMatchObject({
    status: 'committed', action: 'activate', revision: 1,
    affectedShipIds: ['aegis'], communications: 'allowed',
  });
  expect(mock.documents.get('sessions/s1')?.quarantineDocking).toMatchObject({
    type: 'quarantine-docking', status: 'active', affectedShipIds: ['aegis'],
    acceptedByShip: {}, communications: 'allowed',
  });
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(setDiseaseQuarantine.run(request(activate))).resolves.toMatchObject({
    status: 'replayed', revision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);

  await expect(setDiseaseQuarantine.run(request({
    ...activate, requestId: 'quarantine-off', action: 'release',
    expectedQuarantineRevision: 1,
  }))).resolves.toMatchObject({ status: 'committed', action: 'release', revision: 2 });
  expect(mock.documents.get('sessions/s1')?.quarantineDocking).toMatchObject({
    status: 'released', communications: 'allowed',
  });
});

it('rejects quarantine without a current delivered outbreak or live facilitator', async () => {
  const command = {
    sessionId: 's1', instanceId: 'gm-1', requestId: 'quarantine-on',
    action: 'activate', expectedCrisisRevision: 1, expectedQuarantineRevision: 0,
  };
  await expect(setDiseaseQuarantine.run(request(command))).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisId: 'outbreak-1',
    crisisKind: 'disease-outbreak', state: 'delivered', revision: 1,
    title: 'Outbreak', details: '', diseaseOutbreak: {
      affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.',
    },
  });
  await expect(setDiseaseQuarantine.run(request(command, 'other'))).rejects.toMatchObject({
    code: 'permission-denied',
  });
});

it('requires an explicit authorized release before closing an active outbreak quarantine', async () => {
  const diseaseOutbreak = {
    affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.',
  };
  put('sessions/s1', {
    phase: 'active', currentTurn: 2, activeVesselIds: ['aegis'],
    quarantineDocking: {
      type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
      crisisRevision: 5, revision: 1, affectedShipIds: ['aegis'],
      acceptedByShip: {}, communications: 'allowed',
    },
  });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisId: 'outbreak-1',
    crisisKind: 'disease-outbreak', state: 'announced', revision: 5,
    title: 'Outbreak', details: 'Private.', configurationOverride: '', diseaseOutbreak,
  });
  const close = {
    ...baseData, crisisId: 'outbreak-1', crisisKind: 'disease-outbreak',
    title: 'Outbreak', details: 'Private.', requestId: 'outbreak-close',
    expectedRevision: 5, state: 'closed' as const,
  };
  await expect(transitionCrisis.run(request(close))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/release the active quarantine/i),
  });
  await setDiseaseQuarantine.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-before-close', action: 'release',
    expectedCrisisRevision: 5, expectedQuarantineRevision: 1,
  }));
  await expect(transitionCrisis.run(request(close))).resolves.toMatchObject({
    state: 'closed', revision: 6,
  });
});

it('requires complete outbreak details at delivery and permits adding them to an existing draft', async () => {
  const input = { ...baseData, crisisId: 'outbreak-1', crisisKind: 'disease-outbreak' };
  await transitionCrisis.run(request(input));
  const delivered = { ...input, requestId: 'outbreak-delivery', expectedRevision: 1, state: 'delivered' };
  await expect(transitionCrisis.run(request(delivered))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(transitionCrisis.run(request({ ...delivered, diseaseOutbreak: { affectedShipIds: ['aegis'], workRestrictions: 'Affected crew cannot work.', escalationRisk: 'Conditions may worsen.' } })))
    .resolves.toMatchObject({ state: 'delivered' });
});

it('rejects unknown outbreak ships and rechecks current ship availability before delivery', async () => {
  const diseaseOutbreak = { affectedShipIds: ['not-a-ship'], workRestrictions: 'Reported restriction.', escalationRisk: 'Reported risk.' };
  const input = { ...baseData, crisisKind: 'disease-outbreak', diseaseOutbreak };
  await expect(transitionCrisis.run(request(input))).rejects.toMatchObject({ code: 'failed-precondition' });
  diseaseOutbreak.affectedShipIds = ['dione'];
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione'], dioneEnabled: true });
  await transitionCrisis.run(request(input));
  put('sessions/s1', { phase: 'active', currentTurn: 2, activeVesselIds: ['aegis'], dioneEnabled: false });
  await expect(transitionCrisis.run(request({ ...input, requestId: 'outbreak-delivery', expectedRevision: 1, state: 'delivered' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
});


it('binds outbreak retries to their public details and freezes the delivered report', async () => {
  const diseaseOutbreak = { affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.' };
  const input = { ...baseData, crisisKind: 'disease-outbreak', diseaseOutbreak };
  await transitionCrisis.run(request(input));
  const delivered = { ...input, requestId: 'disease-delivery', expectedRevision: 1, state: 'delivered' };
  await transitionCrisis.run(request(delivered));
  mock.set.mockClear();
  await transitionCrisis.run(request(delivered));
  expect(mock.set).not.toHaveBeenCalled();
  const changed = { ...diseaseOutbreak, escalationRisk: 'Different risk.' };
  await expect(transitionCrisis.run(request({ ...delivered, diseaseOutbreak: changed }))).rejects.toThrow();
  await expect(transitionCrisis.run(request({ ...delivered, requestId: 'changed-debate', expectedRevision: 2, state: 'debated', diseaseOutbreak: changed }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ diseaseOutbreak });
});

it('replays a crisis transition receipt as release 0.5.86 stored it', async () => {
  // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
  const reply = {
    status: 'committed', sessionId: 's1', crisisId: 'approaching-vessel', state: 'draft', revision: 1,
    title: 'Approaching vessel',
  };
  const crisisFields = {
    sessionId: 's1', crisisId: 'approaching-vessel', state: 'draft', revision: 1, title: 'Approaching vessel',
    details: 'The facilitator records the table decision here.', crisisKind: 'approaching-vessel',
    configurationOverride: '', actorUid: 'u1', instanceId: 'gm-1',
  };
  const release0586 = {
    'sessions/s1/crisisState/current': { type: 'crisis-state', ...crisisFields, updatedAt: 'server-time' },
    'sessions/s1/crisisState/current/audit/crisis-0586': {
      type: 'crisis-state', action: 'transition', ...crisisFields, createdAt: 'server-time',
    },
    'sessions/s1/commandReceipts/crisis-0586': {
      fingerprint: {
        action: 'transition-crisis', sessionId: 's1', requestId: 'crisis-0586', actorUid: 'u1',
        instanceId: 'gm-1', expectedRevision: 0,
        payload: {
          crisisId: 'approaching-vessel', state: 'draft', title: 'Approaching vessel',
          details: 'The facilitator records the table decision here.',
        },
      },
      result: reply,
      createdAt: 'server-time',
    },
  };
  const command = request({ ...baseData, requestId: 'crisis-0586' });

  // The branch stores the same receipt family 0.5.86 stored.
  const before = new Map(mock.documents);
  await expect(transitionCrisis.run(command)).resolves.toEqual(reply);
  const written = Object.fromEntries([...mock.documents].filter(([path, fields]) => before.get(path) !== fields));
  expect(written).toEqual(release0586);

  // From 0.5.86's own stored documents, the identical request replays without writing.
  mock.documents.clear();
  provision();
  for (const [path, fields] of Object.entries(release0586)) put(path, structuredClone(fields));
  const stored = structuredClone(mock.documents);
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(transitionCrisis.run(command)).resolves.toEqual(reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents).toEqual(stored);
});

it.each(['ring', 'nebula'] as const)(
  'refuses an outbreak that names a ship that reached New Eden by the %s, at draft and at delivery (#594)', async (via) => {
    const diseaseOutbreak = { affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.' };
    const input = { ...baseData, crisisId: 'outbreak-arrived', crisisKind: 'disease-outbreak', diseaseOutbreak };
    const fleet = { phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'icebreaker'] };
    const arrived = { shipActionClosures: { aegis: { reason: 'reached-new-eden', via, cycle: 2 } } };
    put('sessions/s1', { ...fleet, ...arrived });
    await expect(transitionCrisis.run(request(input)))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect(mock.documents.has('sessions/s1/crisisState/current')).toBe(false);

    // Drafted while AEGIS was still in play; it reaches New Eden before delivery.
    put('sessions/s1', fleet);
    await expect(transitionCrisis.run(request(input))).resolves.toMatchObject({ state: 'draft' });
    put('sessions/s1', { ...fleet, ...arrived });
    const delivery = { ...input, requestId: 'outbreak-delivery', expectedRevision: 1, state: 'delivered' };
    await expect(transitionCrisis.run(request(delivery)))
      .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
    expect(mock.documents.get('sessions/s1/crisisState/current')).toMatchObject({ state: 'draft' });
    expect(mock.documents.has('sessions/s1/crisisReports/current')).toBe(false);
    // An outbreak naming only ships still in play is delivered as before.
    await expect(transitionCrisis.run(request({ ...delivery, requestId: 'icebreaker-delivery',
      diseaseOutbreak: { ...diseaseOutbreak, affectedShipIds: ['icebreaker'] } }))).resolves.toMatchObject({ state: 'delivered' });
  },
);

it('lets the facilitator release an arrived ship\'s quarantine and then close its outbreak (#595)', async () => {
  const diseaseOutbreak = {
    affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.',
  };
  put('sessions/s1', {
    phase: 'active', currentTurn: 2, activeVesselIds: ['aegis'],
    shipActionClosures: { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 2 } },
    quarantineDocking: {
      type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
      crisisRevision: 5, revision: 1, affectedShipIds: ['aegis'],
      acceptedByShip: {}, communications: 'allowed',
    },
  });
  put('sessions/s1/crisisState/current', {
    type: 'crisis-state', sessionId: 's1', crisisId: 'outbreak-1',
    crisisKind: 'disease-outbreak', state: 'announced', revision: 5,
    title: 'Outbreak', details: 'Private.', configurationOverride: '', diseaseOutbreak,
  });
  await expect(setDiseaseQuarantine.run(request({
    sessionId: 's1', instanceId: 'gm-1', requestId: 'release-after-arrival', action: 'release',
    expectedCrisisRevision: 5, expectedQuarantineRevision: 1,
  }))).resolves.toMatchObject({ status: 'committed', action: 'release', revision: 2 });
  await expect(transitionCrisis.run(request({
    ...baseData, crisisId: 'outbreak-1', crisisKind: 'disease-outbreak',
    title: 'Outbreak', details: 'Private.', requestId: 'outbreak-close-after-arrival',
    expectedRevision: 5, state: 'closed' as const,
  }))).resolves.toMatchObject({ state: 'closed', revision: 6 });
});

describe('a split fleet (#649)', () => {
  function splitFleet(): void {
    Object.assign(mock.documents.get('sessions/s1')!, {
      fleetPartitionRevision: 1, activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd'],
    });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['u2'] });
  }
  const outbreak = {
    ...baseData, crisisId: 'outbreak-1', crisisKind: 'disease-outbreak',
    diseaseOutbreak: { affectedShipIds: ['shepherd'], workRestrictions: 'Reduced work capacity.', escalationRisk: 'Further spread.' },
  };

  it('names the Dione and the affected ships as the audience of a report delivered during the split', async () => {
    splitFleet();
    await transitionCrisis.run(request(outbreak));
    await transitionCrisis.run(request({ ...outbreak, requestId: 'outbreak-delivery', expectedRevision: 1, state: 'delivered' }));
    expect(mock.documents.get('sessions/s1/crisisReports/current')?.audienceShipIds).toEqual(['dione', 'shepherd']);
  });

  it('writes no audience on a report delivered while the fleet has never split', async () => {
    await transitionCrisis.run(request(outbreak));
    await transitionCrisis.run(request({ ...outbreak, requestId: 'outbreak-delivery', expectedRevision: 1, state: 'delivered' }));
    expect(mock.documents.get('sessions/s1/crisisReports/current')).not.toHaveProperty('audienceShipIds');
  });

  function unrestFor(uid: string, roleId: string): void {
    Object.assign(mock.documents.get('sessions/s1')!, { turnState: { phase: 'team' } });
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, assignedRoleId: roleId, activeConsoleRoleId: roleId });
    put('sessions/s1/crisisState/current', {
      type: 'crisis-state', sessionId: 's1', crisisKind: 'civil-unrest', crisisId: 'civil-unrest',
      state: 'delivered', revision: 4, title: 'Civil unrest', details: 'GM notes',
    });
  }
  const grievance = {
    sessionId: 's1', requestId: 'grievance-1', crisisId: 'civil-unrest', expectedCrisisRevision: 4,
    expectedGrievanceRevision: 0, affectedShipId: 'icebreaker', visibility: 'public', text: 'We need supplies publicly.',
  };

  it('keeps each public grievance in a per-ship copy that only its own part reads, and removes it when made private', async () => {
    splitFleet();
    unrestFor('u2', 'icebreaker-miner');
    await expect(submitCivilUnrestGrievance.run(request(grievance, 'u2'))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.documents.get('sessions/s1/civilUnrestPublic/ship-icebreaker')).toMatchObject({
      type: 'civil-unrest-public-ship', sessionId: 's1', crisisId: 'civil-unrest', state: 'delivered', revision: 4,
      shipId: 'icebreaker', text: 'We need supplies publicly.', grievanceRevision: 1,
    });
    await submitCivilUnrestGrievance.run(request({
      ...grievance, requestId: 'grievance-2', expectedGrievanceRevision: 1, visibility: 'private', text: 'Quietly now.',
    }, 'u2'));
    expect(mock.documents.has('sessions/s1/civilUnrestPublic/ship-icebreaker')).toBe(false);
  });

  it('refuses a grievance for a ship in another part of the fleet', async () => {
    splitFleet();
    unrestFor('u1', 'joint-engineering-shepherd-icebreaker');
    await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1')))
      .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
    expect(mock.documents.has('sessions/s1/civilUnrestGrievances/icebreaker')).toBe(false);
  });

  it('retires the per-ship public copies when the crisis closes', async () => {
    const unrest = { ...baseData, crisisId: 'unrest-a', crisisKind: 'civil-unrest', title: 'Civil Unrest A' };
    await transitionCrisis.run(request(unrest));
    put('sessions/s1/civilUnrestPublic/ship-dione', { type: 'civil-unrest-public-ship', shipId: 'dione' });
    const states = [['delivered', 1], ['debated', 2], ['resolved', 3], ['announced', 4], ['closed', 5]] as const;
    for (const [state, expectedRevision] of states) {
      await transitionCrisis.run(request({ ...unrest, requestId: `a-${state}`, expectedRevision, state }));
    }
    expect(mock.documents.has('sessions/s1/civilUnrestPublic/ship-dione')).toBe(false);
  });
});

describe('a grievance admits the team and its part before the pause or phase, and replays first (#660)', () => {
  const pause = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-09-06T12:00:00.000Z' };
  const closed: ReadonlyArray<readonly [string, Fields]> = [
    ['Coordination Phase', { turnState: { phase: 'coordination' } }],
    ['a pursuit emergency pause', { pursuitEmergencyWindow: pause }],
    ['the debrief', { phase: 'debrief' }],
  ];
  const grievance = {
    sessionId: 's1', requestId: 'grievance-1', crisisId: 'civil-unrest', expectedCrisisRevision: 4,
    expectedGrievanceRevision: 0, affectedShipId: 'icebreaker', visibility: 'private', text: 'The team needs supplies.',
  };
  function unrest(uid: string, roleId: string): void {
    put('sessions/s1', {
      phase: 'active', currentTurn: 2, turnState: { phase: 'team' },
      activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd'],
    });
    put(`sessions/s1/players/${uid}`, { uid, role: 'player', connected: true, assignedRoleId: roleId, activeConsoleRoleId: roleId });
    put('sessions/s1/crisisState/current', {
      type: 'crisis-state', sessionId: 's1', crisisKind: 'civil-unrest', crisisId: 'civil-unrest',
      state: 'delivered', revision: 4, title: 'Civil unrest', details: '',
    });
  }
  function close(fields: Fields): void {
    Object.assign(mock.documents.get('sessions/s1')!, fields);
  }
  const grievancePaths = () => [...mock.documents.keys()].filter((path) => path.includes('civilUnrestGrievances'));

  it.each(closed)('refuses a role on no affected team for its role during %s', async (_label, fields) => {
    unrest('u1', 'admiral');
    close(fields);
    await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Your current role is not assigned to an affected team.',
    });
    expect(grievancePaths()).toEqual([]);
  });

  it.each(closed)('refuses a team in another part of a split fleet for its part during %s', async (_label, fields) => {
    unrest('u1', 'joint-engineering-shepherd-icebreaker');
    close({ fleetPartitionRevision: 1, ...fields });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['u2'] });
    await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1'))).rejects.toMatchObject({
      code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/),
    });
    expect(grievancePaths()).toEqual([]);
  });

  it.each(closed)('replays an exact retry of a committed grievance during %s, and refuses a new one', async (_label, fields) => {
    unrest('u1', 'icebreaker-miner');
    const committed = await submitCivilUnrestGrievance.run(request(grievance, 'u1'));
    expect(committed).toMatchObject({ status: 'committed', shipId: 'icebreaker', revision: 1 });
    const stored = mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker');
    close(fields);
    await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1'))).resolves.toEqual(committed);
    await expect(submitCivilUnrestGrievance.run(request({
      ...grievance, requestId: 'grievance-2', expectedGrievanceRevision: 1,
    }, 'u1'))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.documents.get('sessions/s1/civilUnrestGrievances/icebreaker')).toEqual(stored);
    expect(mock.documents.has('sessions/s1/civilUnrestGrievances/icebreaker/audit/grievance-2')).toBe(false);
  });

  // #660 round 2 (review SF2): only the facilitator reads the crisis state, so a caller outside an
  // affected team, or with a team in another part, hears that refusal whatever the crisis state.
  it.each([
    ['a role on no affected team', 'admiral', false, 'Your current role is not assigned to an affected team.'],
    ['a team in another part of a split fleet', 'joint-engineering-shepherd-icebreaker', true, /another part of the fleet/],
  ] as const)('refuses %s for that while the crisis is not accepting grievances', async (_label, roleId, split, line) => {
    unrest('u1', roleId);
    Object.assign(mock.documents.get('sessions/s1/crisisState/current')!, { state: 'resolved' });
    if (split) {
      close({ fleetPartitionRevision: 1 });
      put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['u1'] });
      put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['u2'] });
    }
    await expect(submitCivilUnrestGrievance.run(request(grievance, 'u1'))).rejects.toMatchObject({
      code: 'permission-denied', message: typeof line === 'string' ? line : expect.stringMatching(line),
    });
    expect(grievancePaths()).toEqual([]);
  });
});
