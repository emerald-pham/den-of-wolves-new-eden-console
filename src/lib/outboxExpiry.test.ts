// #461 stories 15 and 18: a queued action's age limit counts the time until the
// connection returned, not until the resume that replays it. When the
// presence heartbeat reaches the server before a delayed resume, the action is
// still replayed for the server to re-authorize, so the outcome does not
// depend on which reply arrives first. The real session service and store
// run; only the callable transport is fake.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { returningScientist, scientistSession } from '@/test/stationLossReconnect';
import { readSessionDraft } from './sessionDraftStorage';

const server = vi.hoisted(() => ({
  calls: [] as { name: string; data: Record<string, unknown> }[],
  handlers: {} as Record<string, (data: Record<string, unknown>) => unknown>,
}));

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn((_functions: unknown, name: string) => async (data: Record<string, unknown>) => {
    server.calls.push({ name, data });
    const handler = server.handlers[name];
    if (!handler) throw new Error(`Unexpected callable ${name}`);
    return { data: await handler(data) };
  }),
}));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { connectAutomatically, refreshPresence } = await import('./sessionService');

const session = { ...scientistSession, id: 'expiry-1' };
const member = { ...returningScientist, sessionId: 'expiry-1' };
const unavailable = () => {
  throw Object.assign(new Error('backend unreachable'), { code: 'functions/unavailable' });
};
const grievanceCalls = () => server.calls.filter(({ name }) => name === 'submitCivilUnrestGrievance');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-09-12T01:00:00.000Z'));
  server.calls.length = 0;
  server.handlers = {
    refreshPresence: unavailable,
    resumeSession: unavailable,
    submitCivilUnrestGrievance: (data) => ({ status: 'committed', requestId: data.requestId }),
  };
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, member);
  state.setConnection('offline');
});

afterEach(() => vi.useRealTimers());

it('replays a queued action when the heartbeat reached the server in time but the resume answered later', async () => {
  useSessionStore.getState().enqueueCommand({
    id: 'grievance-1', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'expiry-1', requestId: 'req-grievance-1', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  });
  // The backend is unreachable just after the action was queued.
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  // 5 s later the heartbeat reaches the server again; the resume is still delayed.
  vi.advanceTimersByTime(5_000);
  server.handlers.refreshPresence = () => ({ sessionId: 'expiry-1' });
  await refreshPresence(undefined, { resumeOutstanding: true });

  // The resume answers 16 s after the action was queued.
  vi.advanceTimersByTime(10_500);
  server.handlers.resumeSession = () => ({ session: { ...session, updatedAt: new Date().toISOString() }, player: member });
  await connectAutomatically();

  expect(grievanceCalls().map(({ data }) => data.requestId)).toEqual(['req-grievance-1']);
  expect(useSessionStore.getState().pendingCommands).toEqual([]);
});

it('still expires a queued action when the connection only returned after the age limit', async () => {
  useSessionStore.getState().enqueueCommand({
    id: 'grievance-2', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'expiry-1', requestId: 'req-grievance-2', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  });
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  vi.advanceTimersByTime(20_000);
  server.handlers.resumeSession = () => ({ session: { ...session, updatedAt: new Date().toISOString() }, player: member });
  await connectAutomatically();

  expect(grievanceCalls()).toEqual([]);
  expect(useSessionStore.getState().pendingCommands).toEqual([]);
});

it('keeps the connection-returned moment when a resume sent before it fails afterwards', async () => {
  // Its own session: the authority cursor of 'expiry-1' already holds a later reply.
  const own = { ...session, id: 'expiry-3' };
  const ownMember = { ...member, sessionId: 'expiry-3' };
  useSessionStore.getState().setIdentity(own, ownMember);
  useSessionStore.getState().enqueueCommand({
    id: 'grievance-3', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'expiry-3', requestId: 'req-grievance-3', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  });
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  // A resume leaves while the backend is away and is held in the network.
  vi.advanceTimersByTime(1_000);
  let dropHeldResume!: () => void;
  server.handlers.resumeSession = () => new Promise((_resolve, reject) => {
    dropHeldResume = () => reject(Object.assign(new Error('connection reset'), { code: 'functions/unavailable' }));
  });
  const heldReconnect = connectAutomatically();
  await vi.waitFor(() => expect(server.calls.at(-1)?.name).toBe('resumeSession'));

  // The heartbeat reaches the server; then the held resume is dropped.
  vi.advanceTimersByTime(4_000);
  server.handlers.refreshPresence = () => ({ sessionId: 'expiry-3' });
  await refreshPresence(undefined, { resumeOutstanding: true });
  vi.advanceTimersByTime(1_000);
  dropHeldResume();
  await heldReconnect;

  // The next resume answers 16.5 s after the action was queued.
  vi.advanceTimersByTime(10_000);
  server.handlers.resumeSession = () => ({ session: { ...own, updatedAt: new Date().toISOString() }, player: ownMember });
  await connectAutomatically();

  expect(grievanceCalls().map(({ data }) => data.requestId)).toEqual(['req-grievance-3']);
});

it('counts a live server snapshot as the connection returning when the heartbeat answers later', async () => {
  // Station-loss proof, Wing Commander case: the action was queued 11 s before
  // the backend returned, the session listener got a server snapshot at once,
  // and the next 10 s heartbeat answered 21 s after the action was queued.
  const own = { ...session, id: 'expiry-4' };
  const ownMember = { ...member, sessionId: 'expiry-4' };
  useSessionStore.getState().setIdentity(own, ownMember);
  useSessionStore.getState().enqueueCommand({
    id: 'grievance-4', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'expiry-4', requestId: 'req-grievance-4', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  });
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  // The backend returns 11 s after the action was queued: the live listener
  // delivers a server snapshot before any callable has answered.
  vi.advanceTimersByTime(10_500);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  // The heartbeat answers 10 s later, then the delayed resume.
  vi.advanceTimersByTime(10_000);
  server.handlers.refreshPresence = () => ({ sessionId: 'expiry-4' });
  await refreshPresence(undefined, { resumeOutstanding: true });
  vi.advanceTimersByTime(300);
  server.handlers.resumeSession = () => ({ session: { ...own, updatedAt: new Date().toISOString() }, player: ownMember });
  await connectAutomatically();

  expect(grievanceCalls().map(({ data }) => data.requestId)).toEqual(['req-grievance-4']);
  expect(useSessionStore.getState().pendingCommands).toEqual([]);
});

it('returns an expired queued grievance to its form draft and says so (#461 story 16)', async () => {
  const own = { ...session, id: 'expiry-5' };
  const ownMember = { ...member, sessionId: 'expiry-5' };
  useSessionStore.getState().setIdentity(own, ownMember);
  useSessionStore.getState().enqueueCommand({
    id: 'grievance-5', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'expiry-5', requestId: 'req-grievance-5', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'public', text: 'water first' },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  });
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  vi.advanceTimersByTime(20_000);
  server.handlers.resumeSession = () => ({ session: { ...own, updatedAt: new Date().toISOString() }, player: ownMember });
  await connectAutomatically();

  expect(grievanceCalls().filter(({ data }) => data.requestId === 'req-grievance-5')).toEqual([]);
  expect(readSessionDraft({ kind: 'civil-unrest-grievance-draft', sessionId: 'expiry-5', uid: ownMember.uid,
    scope: 'unrest-1:shepherd' }, (value) => value)).toEqual({ text: 'water first', visibility: 'public' });
  expect(useSessionStore.getState().communicationError?.message)
    .toBe('Your queued Civil Unrest grievance expired before the connection returned and was not sent. Its text is back in the grievance form; review the live state and send it again if it is still needed.');
});

// Client review finding 4: the connection-returned reference only stretches
// the age limit while the action could still be waiting on that return. Once
// the connection has been back longer than the window itself, the action's
// age counts to now again.
it('expires a queued action held long after the connection returned', async () => {
  const own = { ...session, id: 'expiry-6' };
  const ownMember = { ...member, sessionId: 'expiry-6' };
  useSessionStore.getState().setIdentity(own, ownMember);
  useSessionStore.getState().enqueueCommand({
    id: 'grievance-6', kind: 'submitCivilUnrestGrievance',
    payload: { sessionId: 'expiry-6', requestId: 'req-grievance-6', crisisId: 'unrest-1', expectedCrisisRevision: 2,
      expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  });
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  // The heartbeat gets through 1 s after queuing; the action then waits 30 s more.
  vi.advanceTimersByTime(500);
  server.handlers.refreshPresence = () => ({ sessionId: 'expiry-6' });
  await refreshPresence(undefined, { resumeOutstanding: true });
  vi.advanceTimersByTime(30_000);
  server.handlers.resumeSession = () => ({ session: { ...own, updatedAt: new Date().toISOString() }, player: ownMember });
  await connectAutomatically();

  expect(grievanceCalls().filter(({ data }) => data.requestId === 'req-grievance-6')).toEqual([]);
  expect(useSessionStore.getState().pendingCommands).toEqual([]);
});

// #620 (from #616): the facilitator's queued text commands have a form too. An
// expired one returns what the facilitator typed to that form, never sent, and
// the notice names the command and the form.
it.each([
  {
    kind: 'setFacilitatorCensusNote', label: 'census note', form: 'census note form', scope: 'census-note:u2',
    payload: { targetUid: 'u2', note: 'Watch the transfer window' },
    draft: { note: 'Watch the transfer window' },
  },
  {
    kind: 'authorFacilitatorRuleCall', label: 'rule call', form: 'rule call form', scope: 'rule-call',
    payload: { ambiguity: 'Docking first?', source: 'Facilitator reference', decision: 'Printed state.',
      audience: 'selected-player', recipientUid: 'u2' },
    draft: { ambiguity: 'Docking first?', source: 'Facilitator reference', decision: 'Printed state.',
      audience: 'selected-player', recipientUid: 'u2' },
  },
  {
    kind: 'deliverWolfCultIntelligence', label: 'Wolf Cult intelligence', form: 'Wolf Cult intelligence form',
    scope: 'wolf-cult-intelligence',
    payload: { fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid: 'u3', codeWord: 'NIGHTFALL' },
    draft: { fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid: 'u3', codeWord: 'NIGHTFALL' },
  },
  {
    kind: 'authorArbourVision', label: 'Arbour vision', form: 'Arbour vision form', scope: 'arbour-vision',
    payload: { targetUid: 'u2', kind: 'danger', text: 'There is danger at the relay.' },
    draft: { targetUid: 'u2', kind: 'danger', text: 'There is danger at the relay.' },
  },
] as const)('returns an expired queued $label to the facilitator\'s form and says so (#620)', async (
  { kind, label, form, scope, payload, draft },
) => {
  const sessionId = `expiry-facilitator-${kind}`;
  const own = { ...session, id: sessionId };
  const ownMember = { ...member, sessionId };
  useSessionStore.getState().setIdentity(own, ownMember);
  useSessionStore.getState().enqueueCommand({
    id: `facilitator-${kind}`, kind,
    payload: { sessionId, instanceId: 'local-1', requestId: `req-${kind}`, expectedRevision: 3, ...payload },
    createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
  } as Parameters<ReturnType<typeof useSessionStore.getState>['enqueueCommand']>[0]);
  vi.advanceTimersByTime(500);
  await refreshPresence(undefined, { resumeOutstanding: true }).catch(() => undefined);

  vi.advanceTimersByTime(20_000);
  server.handlers.resumeSession = () => ({ session: { ...own, updatedAt: new Date().toISOString() }, player: ownMember });
  await connectAutomatically();

  expect(server.calls.filter(({ name }) => name === kind)).toEqual([]);
  expect(readSessionDraft({ kind: 'facilitator-text-draft', sessionId, uid: ownMember.uid, scope },
    (value) => value)).toEqual(draft);
  expect(useSessionStore.getState().communicationError?.message)
    .toBe(`Your queued ${label} expired before the connection returned and was not sent. Its text is back in the ${form}; review the live state and send it again if it is still needed.`);
});
