// PC10.3 L1.4 (#242) review repair: a resume that keeps failing must not stop
// presence renewal. The server expires a device after 45 s without a heartbeat
// and releases its seat, so a member whose resume is rate-limited or refused
// by a flaky backend would lose the station they are trying to resume.
// The App timers, reconnect, resume and heartbeat code are real; only the
// callable boundary and the Firestore listeners are scripted, and heartbeats
// are counted where they leave the browser.
// Fixture and evidence class: src/test/stationLossReconnect.ts.
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '@/App';
import { prepareReturningScientist, returningScientist, scientistSession, stationLossServer } from '@/test/stationLossReconnect';
import { useSessionStore } from '@/store/useSessionStore';
import { normalizeCommandError } from '@/lib/commandErrors';

vi.mock('firebase/functions', async () =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.callableBoundary());
vi.mock('@/lib/firebase', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.firebase(await importOriginal()));
vi.mock('@/lib/sessionService', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.sessionService(
    await importOriginal(), { realPresence: true }));
vi.mock('@/lib/firestore', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.firestore(await importOriginal()));
vi.mock('@/lib/versionUpgrade', async () =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.versionUpgrade());

const { subscribeSessionState } = await import('@/lib/firestore');

beforeEach(async () => {
  await prepareReturningScientist();
  stationLossServer.handlers.resumeSession = () => {
    throw Object.assign(new Error('backend unreachable'), { code: 'functions/unavailable' });
  };
});

afterEach(() => {
  vi.useRealTimers();
});

const heartbeats = () => stationLossServer.callsTo('refreshPresence')
  .filter(({ data }) => !('activeConsoleRoleId' in data));

// quiet: the listener reports a fresh server snapshot once and then stays
// quiet; busy: it reports one every second.
it.each(['quiet', 'busy'] as const)(
  'keeps renewing presence for a minute of failing resumes behind a %s listener', async (listener) => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  const reportFresh = () => act(() => {
    handlers?.onSessionFreshness?.(true);
    handlers?.onPlayer?.(returningScientist);
    handlers?.onPlayerFreshness?.(true);
  });
  vi.useFakeTimers();
  render(<App />);

  for (let second = 1; second <= 60; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    if (second === 1) expect(handlers).toBeDefined();
    if (listener === 'busy' || second === 1) reportFresh();
  }

  // A 10 s heartbeat leaves the browser throughout, well inside the 45 s lease.
  expect(heartbeats().length).toBeGreaterThanOrEqual(5);
  // One attempt on mount, then at most one per 6 s outstanding-resume interval.
  expect(stationLossServer.callsTo('resumeSession').length).toBeLessThanOrEqual(11);
}, 30_000);

// PC10.3 replay repair: the accepted resume reply is what ends the retry, not
// the instant the connect attempt returns. The listeners can report a cached
// snapshot for a moment as that reply lands; treating the flicker as an
// outstanding resume kept a resume going every 6 s, and each one reset the
// member's station state under a deliberate reselect.
it('stops retrying once a resume is accepted although the listener flickers as the reply lands', async () => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  stationLossServer.resumeReply = { session: scientistSession, player: returningScientist };
  const accept = stationLossServer.handlers.resumeSession!;
  let acceptedAt: number | undefined;
  stationLossServer.handlers.resumeSession = (data) => {
    const listener = handlers;
    if (!listener) throw Object.assign(new Error('backend unreachable'), { code: 'functions/unavailable' });
    listener.onSessionFreshness?.(false);
    // The accepted identity resubscribes the listeners; the current ones report fresh.
    setTimeout(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.(returningScientist);
      handlers?.onPlayerFreshness?.(true);
    }, 50);
    acceptedAt ??= stationLossServer.callsTo('resumeSession').length;
    return accept(data);
  };
  vi.useFakeTimers();
  render(<App />);

  for (let second = 1; second <= 30; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  }

  expect(acceptedAt).toBeDefined();
  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(acceptedAt!);
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
}, 30_000);

// #461 stories 24-25: a listener stuck on cached data after an accepted resume
// is paced like any other outstanding reconnect. Each attempt here is accepted
// by the server, but the live view never turns fresh; retrying every 2 s
// would spend the member's resume budget until they are rate-limited.
it('paces resume attempts while the listener stays on cached data after each accepted resume', async () => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  stationLossServer.resumeReply = { session: scientistSession, player: returningScientist };
  const accept = stationLossServer.handlers.resumeSession!;
  stationLossServer.handlers.resumeSession = (data) => {
    // The listener answers from its cache as each accepted reply lands.
    setTimeout(() => handlers?.onSessionFreshness?.(false), 50);
    return accept(data);
  };
  vi.useFakeTimers();
  render(<App />);

  for (let second = 1; second <= 60; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    act(() => handlers?.onSessionFreshness?.(false));
  }

  // One attempt on mount, then at most one per 6 s outstanding-resume interval.
  expect(stationLossServer.callsTo('resumeSession').length).toBeGreaterThan(1);
  expect(stationLossServer.callsTo('resumeSession').length).toBeLessThanOrEqual(11);
  // Presence renewal keeps the seat while it recovers.
  expect(heartbeats().length).toBeGreaterThanOrEqual(5);
}, 30_000);

// #461 (2026-11-18 comment, item 1): the session listener cannot tell an
// expired member who will be resumed from one who was removed; both read as
// a denied listener. A denied or missing listener asks for one resume at the
// usual pace, and the resume's verdict clears the session or restores it,
// without waiting for the next heartbeat to fail.
it.each(['permission-denied', 'not-found'] as const)(
  'asks for one resume when the session listener reports %s and clears the session on its refusal', async (code) => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  stationLossServer.resumeReply = { session: scientistSession, player: returningScientist };
  vi.useFakeTimers();
  render(<App />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  act(() => {
    handlers?.onSessionFreshness?.(true);
    handlers?.onPlayer?.(returningScientist);
    handlers?.onPlayerFreshness?.(true);
  });
  expect(useSessionStore.getState().session?.id).toBe(scientistSession.id);
  const resumesBefore = stationLossServer.callsTo('resumeSession').length;

  // The member is removed: every later read and callable is refused.
  const refused = () => { throw Object.assign(new Error('You are no longer in that session.'), { code: `functions/${code}` }); };
  stationLossServer.handlers.resumeSession = refused;
  stationLossServer.handlers.refreshPresence = refused;
  // The listener reports the refusal without a code it can trust.
  act(() => handlers?.onError?.());

  // Before the next 10 s heartbeat could fail, the requested resume has run.
  await act(async () => { await vi.advanceTimersByTimeAsync(6_500); });
  expect(stationLossServer.callsTo('resumeSession').length).toBe(resumesBefore + 1);
  expect(useSessionStore.getState().session).toBeNull();
}, 30_000);

it('restores the session when the resume asked for by a denied listener is accepted', async () => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  stationLossServer.resumeReply = { session: scientistSession, player: returningScientist };
  vi.useFakeTimers();
  render(<App />);
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  act(() => {
    handlers?.onSessionFreshness?.(true);
    handlers?.onPlayer?.(returningScientist);
    handlers?.onPlayerFreshness?.(true);
  });
  const resumesBefore = stationLossServer.callsTo('resumeSession').length;

  // An expired member: the listener is denied, the resume is accepted.
  act(() => handlers?.onError?.());
  await act(async () => { await vi.advanceTimersByTimeAsync(6_500); });

  expect(stationLossServer.callsTo('resumeSession').length).toBe(resumesBefore + 1);
  expect(useSessionStore.getState().session?.id).toBe(scientistSession.id);
  // One resume only: the accepted verdict ends the request.
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(stationLossServer.callsTo('resumeSession').length).toBeLessThanOrEqual(resumesBefore + 2);
}, 30_000);

// Client review finding 2: closed history is read-only. A reloaded closed
// session needs one resume and no presence renewal, whether this member's
// presence had lapsed (heartbeats refused) or not; a facilitator who sees the
// close live drops the GM claim and stops renewing presence.
const closedStamp = '2026-09-12T00:20:00.000Z';
// Its own session id: the shared authority cursor of 's1' already holds later
// replies from the tests above, which would leave this resume unaccepted.
const closedSession = {
  ...scientistSession, id: 'closed-history', phase: 'closed', joinCode: '',
  debriefSnapshot: { type: 'session-debrief', version: 1, source: 'final-cycle', result: 'completed',
    cause: 'final-cycle', cycle: 3, occurredAt: closedStamp, committedAt: closedStamp },
} as unknown as typeof scientistSession;
const closedMember = { ...returningScientist, sessionId: 'closed-history', seatId: null, activeConsoleRoleId: null };

it.each([
  ['whose presence lapsed', true],
  ['still connected', false],
] as const)('resumes a closed session once and renews no presence for a member %s', async (_label, expired) => {
  stationLossServer.reset();
  stationLossServer.resumeReply = { session: closedSession, player: closedMember };
  useSessionStore.getState().setIdentity(closedSession, closedMember);
  if (expired) {
    stationLossServer.handlers.refreshPresence = () => {
      throw Object.assign(new Error('Reconnect to the session first.'), { code: 'functions/permission-denied' });
    };
  }
  vi.useFakeTimers();
  render(<App />);

  for (let second = 1; second <= 60; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  }

  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(1);
  expect(heartbeats()).toEqual([]);
  expect(useSessionStore.getState().session?.phase).toBe('closed');
}, 30_000);

it('drops the facilitator claim and stops presence renewal when the shown session closes live', async () => {
  const gmMember = { ...returningScientist, role: 'gm' as const, seatId: null, activeConsoleRoleId: null, assignedRoleId: null };
  stationLossServer.reset();
  stationLossServer.resumeReply = { session: scientistSession, player: gmMember };
  useSessionStore.getState().setIdentity(scientistSession, gmMember);
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: scientistSession.id, uid: gmMember.uid, name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-09-12T00:00:00.000Z',
  });
  vi.useFakeTimers();
  render(<App />);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

  // The live session closes; from now on the server returns it as closed history.
  const closedLive = { ...closedSession, id: scientistSession.id };
  stationLossServer.resumeReply = { session: closedLive, player: gmMember };
  act(() => useSessionStore.getState().setSession(closedLive));
  const heartbeatsAtClose = heartbeats().length;
  for (let second = 1; second <= 30; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  }

  expect(useSessionStore.getState().gmInstance).toBeNull();
  expect(heartbeats()).toHaveLength(heartbeatsAtClose);
}, 30_000);

// Client review finding 6: a heartbeat sent while the first resume was still
// out says nothing about the session that resume restored. Its late refusal
// must not mark the restored session offline and force another resume.
it('ignores the refusal of a heartbeat sent before the resume was accepted', async () => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  const own = { ...scientistSession, id: 'early-heartbeat' };
  const ownMember = { ...returningScientist, sessionId: 'early-heartbeat' };
  stationLossServer.resumeReply = { session: own, player: ownMember };
  useSessionStore.getState().setIdentity(own, ownMember);
  const accept = stationLossServer.handlers.resumeSession!;
  // The first resume answers after 12 s; the heartbeat sent at 10 s is refused at 13 s.
  stationLossServer.handlers.resumeSession = (data) => new Promise((resolve) => setTimeout(() => {
    resolve(accept(data));
    setTimeout(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.(ownMember);
      handlers?.onPlayerFreshness?.(true);
    }, 50);
  }, 12_000));
  stationLossServer.handlers.refreshPresence = () => new Promise((_resolve, reject) => setTimeout(() =>
    reject(Object.assign(new Error('Reconnect to the session first.'), { code: 'functions/permission-denied' })), 3_000));
  vi.useFakeTimers();
  render(<App />);

  for (let second = 1; second <= 30; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    if (second === 14) stationLossServer.handlers.refreshPresence = () => ({ sessionId: own.id });
  }

  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(1);
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
}, 30_000);

// #666 bounded-resume re-check BF1: after resumes went unanswered, the retry is
// backed off to 16, 32, then 64 s. When the network returns after a silent
// outage longer than the presence lease, only a resume brings the view back,
// so the first answer from the server (a refused heartbeat, or a denied
// listener) starts one resume at the next tick instead of waiting out that
// pace. A server that keeps answering heartbeats while resumes go unanswered
// (the slow-resume case the back-off exists for) still gets the paced retry.
const unavailable = () => Object.assign(new Error('backend unreachable'), { code: 'functions/unavailable' });
const reconnectFirst = () =>
  Object.assign(new Error('Reconnect to the session first.'), { code: 'functions/permission-denied' });

async function silentOutage(id: string, { heldHeartbeats = false } = {}) {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  const own = { ...scientistSession, id };
  const ownMember = { ...returningScientist, sessionId: id };
  stationLossServer.resumeReply = { session: own, player: ownMember };
  useSessionStore.getState().setIdentity(own, ownMember);
  const accept = stationLossServer.handlers.resumeSession!;
  const resumeStarts: number[] = [];
  const server = { reachable: false, resume: 'accept' as 'accept' | 'refuse' | 'hang' };
  // While the server is unreachable a resume hangs (the client stops waiting at
  // 15 s) and a heartbeat fails without a reply.
  stationLossServer.handlers.resumeSession = (data) => {
    resumeStarts.push(Date.now());
    if (!server.reachable || server.resume === 'hang') return new Promise(() => undefined);
    if (server.resume === 'refuse') throw reconnectFirst();
    setTimeout(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.(ownMember);
      handlers?.onPlayerFreshness?.(true);
    }, 50);
    return accept(data);
  };
  // Held heartbeats get no reply until the network returns, when each is refused.
  const held: (() => void)[] = [];
  stationLossServer.handlers.refreshPresence = () => {
    if (!server.reachable && heldHeartbeats) {
      return new Promise((_resolve, reject) => { held.push(() => reject(reconnectFirst())); });
    }
    if (!server.reachable) throw unavailable();
    throw reconnectFirst();
  };
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
  render(<App />);
  // Three resumes go unanswered (at 0, 16 and 48 s); the next is paced for 112 s.
  for (let second = 1; second <= 70; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  }
  expect(resumeStarts).toHaveLength(3);
  return { handlers: () => handlers, server, resumeStarts, random, held };
}

it('starts one resume at the next tick when the first heartbeat after a silent outage is refused', async () => {
  const outage = await silentOutage('bf1-heartbeat');
  try {
    outage.server.reachable = true;
    const heartbeatsBefore = heartbeats().length;
    let refusedAt: number | undefined;
    for (let second = 1; second <= 40 && refusedAt === undefined; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      if (heartbeats().length > heartbeatsBefore) refusedAt = Date.now();
    }
    expect(refusedAt).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(outage.resumeStarts).toHaveLength(4);
    expect(outage.resumeStarts[3]! - refusedAt!).toBeLessThanOrEqual(2_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  } finally {
    outage.random.mockRestore();
  }
}, 30_000);

it('starts one resume at the next tick when the listener is denied after a silent outage, and clears a removed member', async () => {
  const outage = await silentOutage('bf1-listener');
  try {
    // The member was removed during the outage: the listener is denied and the resume refused.
    outage.server.reachable = true;
    outage.server.resume = 'refuse';
    const deniedAt = Date.now();
    act(() => outage.handlers()?.onError?.('denied'));
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(outage.resumeStarts).toHaveLength(4);
    expect(outage.resumeStarts[3]! - deniedAt).toBeLessThanOrEqual(2_000);
    expect(useSessionStore.getState().session).toBeNull();
  } finally {
    outage.random.mockRestore();
  }
}, 30_000);

it('keeps the 16, 32 then 64 s pace while the server answers every heartbeat and resumes go unanswered', async () => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  const own = { ...scientistSession, id: 'bf1-slow-resume' };
  const ownMember = { ...returningScientist, sessionId: own.id };
  useSessionStore.getState().setIdentity(own, ownMember);
  const resumeStarts: number[] = [];
  stationLossServer.handlers.resumeSession = () => {
    resumeStarts.push(Date.now());
    return new Promise(() => undefined);
  };
  stationLossServer.handlers.refreshPresence = (data) => ({ sessionId: data.sessionId });
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
  try {
    render(<App />);
    for (let second = 1; second <= 180; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      // The listeners stay live throughout.
      if (second === 1) act(() => {
        handlers?.onSessionFreshness?.(true);
        handlers?.onPlayer?.(ownMember);
        handlers?.onPlayerFreshness?.(true);
      });
    }
    const gaps = resumeStarts.slice(1).map((at, index) => at - resumeStarts[index]!);
    expect(gaps.slice(0, 3)).toHaveLength(3);
    [16_000, 32_000, 64_000].forEach((pace, index) => {
      expect(gaps[index]).toBeGreaterThanOrEqual(pace);
      expect(gaps[index]).toBeLessThan(pace + 2_000);
    });
    expect(heartbeats().length).toBeGreaterThanOrEqual(15);
  } finally {
    random.mockRestore();
  }
}, 30_000);

it('starts one resume at the next tick when a heartbeat held through a silent outage is answered at the return', async () => {
  const outage = await silentOutage('bf1-held-heartbeat', { heldHeartbeats: true });
  try {
    // Only one heartbeat left the browser: it was still open at every later heartbeat.
    expect(outage.held).toHaveLength(1);
    outage.server.reachable = true;
    const answeredAt = Date.now();
    await act(async () => { outage.held.splice(0).forEach((refuse) => refuse()); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(outage.resumeStarts).toHaveLength(4);
    expect(outage.resumeStarts[3]! - answeredAt).toBeLessThanOrEqual(2_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  } finally {
    outage.random.mockRestore();
  }
}, 30_000);

it('starts one resume at the next tick when the listeners turn live again after a silent outage', async () => {
  const outage = await silentOutage('bf1-live-snapshot');
  try {
    // The listeners hear from the server before any heartbeat does.
    outage.server.reachable = true;
    const liveAt = Date.now();
    act(() => {
      outage.handlers()?.onSessionFreshness?.(true);
      outage.handlers()?.onPlayer?.({ ...returningScientist, sessionId: 'bf1-live-snapshot' });
      outage.handlers()?.onPlayerFreshness?.(true);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(outage.resumeStarts).toHaveLength(4);
    expect(outage.resumeStarts[3]! - liveAt).toBeLessThanOrEqual(2_000);
  } finally {
    outage.random.mockRestore();
  }
}, 30_000);

it('keeps the backed-off pace after the resume started by the first answer also goes unanswered', async () => {
  const outage = await silentOutage('bf1-streak-kept');
  try {
    // The server answers heartbeats again but still does not answer resumes.
    outage.server.reachable = true;
    outage.server.resume = 'hang';
    stationLossServer.handlers.refreshPresence = (data) => ({ sessionId: data.sessionId });
    for (let second = 1; second <= 12 && outage.resumeStarts.length < 4; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    }
    expect(outage.resumeStarts).toHaveLength(4);
    for (let second = 1; second <= 80; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    }

    // One resume for the answer; the streak is kept, so the next waits the 64 s step.
    expect(outage.resumeStarts).toHaveLength(5);
    expect(outage.resumeStarts[4]! - outage.resumeStarts[3]!).toBeGreaterThanOrEqual(64_000);
    expect(outage.resumeStarts[4]! - outage.resumeStarts[3]!).toBeLessThan(66_000);
  } finally {
    outage.random.mockRestore();
  }
}, 30_000);

// The rendered BF1 check found this: the member read gives up after 15 s and reports a listener
// error, which is no answer from the server. Through a silent outage it must not start a resume.
it('keeps the backed-off pace through a silent outage in which the member read keeps failing', async () => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  const own = { ...scientistSession, id: 'bf1-stalled-read' };
  const ownMember = { ...returningScientist, sessionId: own.id };
  useSessionStore.getState().setIdentity(own, ownMember);
  const resumeStarts: number[] = [];
  stationLossServer.handlers.resumeSession = () => {
    resumeStarts.push(Date.now());
    return new Promise(() => undefined);
  };
  stationLossServer.handlers.refreshPresence = () => { throw unavailable(); };
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
  try {
    render(<App />);
    for (let second = 1; second <= 120; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      if (second % 15 === 0) act(() => handlers?.onError?.());
    }
    const gaps = resumeStarts.slice(1).map((at, index) => at - resumeStarts[index]!);
    expect(gaps).toHaveLength(3);
    [16_000, 32_000, 64_000].forEach((pace, index) => {
      expect(gaps[index]).toBeGreaterThanOrEqual(pace);
      expect(gaps[index]).toBeLessThan(pace + 2_000);
    });
  } finally {
    random.mockRestore();
  }
}, 30_000);

// #666 BF1 re-check SR1: a server that stays reachable but is slow or overloaded can make a heartbeat
// look like silence (still open at the next 10 s tick, or refused with a transient 503). Each answer
// after that must not skip the back-off: at most one resume per back-off step is started by an answer,
// and the next waits out the backed-off pace.
it.each([
  ['answers every heartbeat 11 s late', (_n: number, data: { sessionId: string }) =>
    new Promise((resolve) => { setTimeout(() => resolve({ sessionId: data.sessionId }), 11_000); })],
  ['refuses every other heartbeat with unavailable (503)', (n: number, data: { sessionId: string }) => {
    if (n % 2 === 0) throw unavailable();
    return { sessionId: data.sessionId };
  }],
] as const)('starts at most one resume per back-off step from answers when a reachable server %s', async (_case, heartbeat) => {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  const own = { ...scientistSession, id: 'sr1-slow-server' };
  const ownMember = { ...returningScientist, sessionId: own.id };
  useSessionStore.getState().setIdentity(own, ownMember);
  const resumeStarts: number[] = [];
  stationLossServer.handlers.resumeSession = () => {
    resumeStarts.push(Date.now());
    return new Promise(() => undefined);
  };
  let sent = 0;
  stationLossServer.handlers.refreshPresence = (data) => heartbeat(sent++, data as { sessionId: string });
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
  try {
    render(<App />);
    for (let second = 1; second <= 180; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      // The listeners stay live throughout: the server is reachable.
      if (second === 1) act(() => {
        handlers?.onSessionFreshness?.(true);
        handlers?.onPlayer?.(ownMember);
        handlers?.onPlayerFreshness?.(true);
      });
    }
    const gaps = resumeStarts.slice(1).map((at, index) => at - resumeStarts[index]!);
    // Unpaced, a resume followed every answer, every 16 to 20 s (10 or 11 in 180 s).
    expect(resumeStarts.length).toBeLessThanOrEqual(6);
    // After the first step, a short gap (a resume an answer started) is followed by the full 64 s step.
    gaps.forEach((gap, index) => {
      if (index > 0 && gap < 32_000 && index + 1 < gaps.length) expect(gaps[index + 1]).toBeGreaterThanOrEqual(64_000);
    });
    // SR1 re-check SM2: each paced resume re-arms one answer-started resume, so every step after the first
    // holds exactly one, 16 s after its paced resume (deterministic with Math.random 0.5).
    expect(gaps).toEqual([16_000, 16_000, 64_000, 16_000, 64_000]);
  } finally {
    random.mockRestore();
  }
}, 30_000);

// #692: more than ten reloads in a minute make the server refuse resumeSession
// until the minute's window passes. While the app waits that window out, a
// view whose live listeners are current stays live and server-fresh (as the
// catch path already keeps it, #666 S3), the wait line stays up for the whole
// wait and says the console reconnects by itself, and after the window one
// more resume reclaims the seat. A cold reload has no live listener, so it is
// offline for the wait, with the same wait line.
const RATE_LIMIT_WINDOW_MS = 40_000;

async function rateLimitedResume(
  id: string,
  listener: 'live' | 'cold',
  // Something that happens to the table at a given second of the wait.
  at: Readonly<Record<number, (handlers: Parameters<typeof subscribeSessionState>[2] | undefined) => void>> = {},
) {
  let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
  vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, next) => {
    handlers = next;
    return vi.fn();
  });
  stationLossServer.reset();
  const own = { ...scientistSession, id };
  const ownMember = { ...returningScientist, sessionId: id };
  stationLossServer.resumeReply = { session: own, player: ownMember };
  useSessionStore.getState().setIdentity(own, ownMember);
  const accept = stationLossServer.handlers.resumeSession!;
  vi.useFakeTimers();
  const openedAt = Date.now();
  stationLossServer.handlers.resumeSession = (data) => {
    const remainingMs = openedAt + RATE_LIMIT_WINDOW_MS - Date.now();
    if (remainingMs > 0) {
      throw Object.assign(new Error('private limiter detail'), {
        code: 'functions/resource-exhausted',
        details: { commandError: 'rate-limited', retryAfterSeconds: Math.ceil(remainingMs / 1_000) },
      });
    }
    return accept(data);
  };
  const reportFresh = () => act(() => {
    handlers?.onSessionFreshness?.(true);
    handlers?.onPlayer?.(ownMember);
    handlers?.onPlayerFreshness?.(true);
  });
  render(<App />);
  const waitLines: (string | null)[] = [];
  const states: { connection: string; freshness: string }[] = [];
  // Every alert's text, each second of the whole minute.
  const alerts: string[][] = [];
  const sessions: (string | null)[] = [];
  // How many resumes had been sent by each second.
  const resumes: number[] = [];
  for (let second = 1; second <= 60; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    // The live listener hears from the server at t = 1 s and every 5 s after.
    if (listener === 'live' && second % 5 === 1 && useSessionStore.getState().session) reportFresh();
    const event = at[second];
    if (event) act(() => event(handlers));
    alerts.push(screen.queryAllByRole('alert').map((alert) => alert.textContent ?? ''));
    sessions.push(useSessionStore.getState().session?.id ?? null);
    resumes.push(stationLossServer.callsTo('resumeSession').length);
    // The window ends at t = 40 s, when the reclaiming resume goes out (#692 follow-up, handback item 2), so the
    // wait is read through t = 39 s; at 40 s the notice has gone with the wait.
    if (second < 40) {
      const notice = screen.queryAllByRole('alert')
        .find((alert) => /reconnects automatically/i.test(alert.textContent ?? ''));
      waitLines.push(notice?.textContent ?? null);
      const state = useSessionStore.getState();
      states.push({ connection: state.connection, freshness: state.sessionSnapshotFreshness });
    }
  }
  return { waitLines, states, alerts, sessions, resumes };
}

it('keeps a live view live and the wait line visible while a rate-limited resume waits out its window', async () => {
  const { waitLines, states } = await rateLimitedResume('rate-limit-live', 'live');

  states.forEach((state, index) => expect({ second: index + 1, ...state })
    .toEqual({ second: index + 1, connection: 'live', freshness: 'server' }));
  waitLines.forEach((line, index) => {
    expect({ second: index + 1, line }).toEqual({ second: index + 1, line: expect.stringMatching(/in about \d+ seconds?/) });
    expect(line).not.toMatch(/then retry|private limiter detail/);
    // Review N1: beside a live, in-session header the wait line says the console stays in
    // session and needs no reload, rather than "Reconnecting".
    expect({ second: index + 1, line }).toEqual({ second: index + 1,
      line: expect.stringMatching(/stays in session.*no reload is needed/i) });
    expect(line).not.toMatch(/Reconnecting in about/);
  });
  // One refused resume on mount, then one more after the window reclaims the seat.
  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(2);
  expect(stationLossServer.callsTo('resumeSession').at(-1)?.data).toMatchObject({ sessionId: 'rate-limit-live' });
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  expect(screen.queryByText(/reconnects automatically/i)).not.toBeInTheDocument();
}, 30_000);

it('keeps the wait line visible through the whole window after a cold reload, then resumes once', async () => {
  const { waitLines, states } = await rateLimitedResume('rate-limit-cold', 'cold');

  // No listener has heard from the server, so offline from cache is the honest state.
  states.forEach((state, index) => expect({ second: index + 1, ...state })
    .toEqual({ second: index + 1, connection: 'offline', freshness: 'cache' }));
  waitLines.forEach((line, index) => {
    expect({ second: index + 1, line }).toEqual({ second: index + 1, line: expect.stringMatching(/Reconnecting in about \d+ seconds?/) });
    expect(line).not.toMatch(/stays in session/i);
  });
  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(2);
  expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  expect(screen.queryByText(/reconnects automatically/i)).not.toBeInTheDocument();
}, 30_000);

// #692 follow-up (handback item 1): the wait line reads from the server's retry time and counts down each
// second, instead of keeping the count it had at the last paced retry ("about 8 seconds" with 2 s left).
it.each(['live', 'cold'] as const)('counts the wait line down to the server\'s retry time on a %s view', async (listener) => {
  const { waitLines } = await rateLimitedResume(`rate-limit-countdown-${listener}`, listener);

  // The window ends 40 s after the page opened, so at second s about 40 - s seconds remain.
  waitLines.slice(0, 39).forEach((line, index) => {
    const second = index + 1;
    const count = Number(/in about (\d+) seconds?/.exec(line ?? '')?.[1] ?? Number.NaN);
    expect({ second, countInRange: count >= 40 - second && count <= 41 - second, line })
      .toEqual({ second, countInRange: true, line });
  });
}, 30_000);

// #692 follow-up (handback item 2): the reclaiming resume goes out at the hold's retry time, when the notice ends,
// not at the next paced retry up to a pace later. No second passes with neither the notice nor that resume.
it.each(['live', 'cold'] as const)('sends the reclaiming resume at the retry time on a %s view, as the notice ends', async (listener) => {
  const { alerts, resumes } = await rateLimitedResume(`rate-limit-expiry-${listener}`, listener);

  expect({ resumesBy39: resumes[38], resumesBy40: resumes[39] }).toEqual({ resumesBy39: 1, resumesBy40: 2 });
  alerts.forEach((texts, index) => {
    const second = index + 1;
    const waitLine = texts.some((text) => /reconnects automatically/i.test(text));
    expect({ second, waitLineOrResumeSent: waitLine || resumes[index]! >= 2 })
      .toEqual({ second, waitLineOrResumeSent: true });
  });
  expect(resumes.at(-1)).toBe(2);
}, 30_000);

// Review R3: once the session ends during the wait (here the facilitator removes the member), no
// resume is owed, so the line that says the console will reconnect goes within one 2 s retry tick
// instead of staying up on the landing screen for the rest of the wait.
it('clears the reconnect wait line within one retry tick when the member is removed during the wait', async () => {
  const kickAt = 10;
  const { alerts, sessions } = await rateLimitedResume('rate-limit-kicked', 'live', {
    [kickAt]: (handlers) => handlers?.onKicked?.(),
  });

  expect(sessions[kickAt - 2]).toBe('rate-limit-kicked');
  expect(alerts[kickAt - 2]!.some((text) => /reconnects automatically/i.test(text))).toBe(true);
  expect(sessions[kickAt - 1]).toBeNull();
  alerts.slice(kickAt + 1).forEach((texts, index) => expect({ second: kickAt + 2 + index,
    reconnectLine: texts.some((text) => /reconnects automatically/i.test(text)) })
    .toEqual({ second: kickAt + 2 + index, reconnectLine: false }));
  // No resume is sent for a session that has ended.
  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(1);
}, 30_000);

// Review R4: the same holds when the session closes during the wait. The listener delivers the
// closed history from the server, no further resume is owed, and the line goes within one tick.
it('clears the reconnect wait line within one retry tick when the session closes during the wait', async () => {
  const closeAt = 10;
  const { alerts } = await rateLimitedResume('rate-limit-closed', 'live', {
    [closeAt]: (handlers) => {
      handlers?.onSession?.({ ...scientistSession, id: 'rate-limit-closed', phase: 'closed',
        updatedAt: '2026-09-12T02:00:00.000Z' } as typeof scientistSession);
      handlers?.onSessionFreshness?.(true);
    },
  });

  expect(alerts[closeAt - 2]!.some((text) => /reconnects automatically/i.test(text))).toBe(true);
  alerts.slice(closeAt + 1).forEach((texts, index) => expect({ second: closeAt + 2 + index,
    reconnectLine: texts.some((text) => /reconnects automatically/i.test(text)) })
    .toEqual({ second: closeAt + 2 + index, reconnectLine: false }));
  // Closed history needs no further resume.
  expect(stationLossServer.callsTo('resumeSession')).toHaveLength(1);
}, 30_000);

// Review N10: on closed history the server already returned, a return to the tab or an `online` event during the
// window starts an attempt outside the retry tick; it must not raise the reconnect line again, since no resume is owed.
it('does not raise the reconnect wait line again on closed history when the tab returns or the browser comes online', async () => {
  const closeAt = 10;
  const { alerts } = await rateLimitedResume('rate-limit-closed-return', 'live', {
    [closeAt]: (handlers) => {
      handlers?.onSession?.({ ...scientistSession, id: 'rate-limit-closed-return', phase: 'closed',
        updatedAt: '2026-09-12T02:00:00.000Z' } as typeof scientistSession);
      handlers?.onSessionFreshness?.(true);
    },
    14: () => { document.dispatchEvent(new Event('visibilitychange')); },
    20: () => { window.dispatchEvent(new Event('online')); },
  });

  alerts.slice(closeAt + 1).forEach((texts, index) => expect({ second: closeAt + 2 + index,
    reconnectLine: texts.some((text) => /reconnects automatically/i.test(text)) })
    .toEqual({ second: closeAt + 2 + index, reconnectLine: false }));
}, 30_000);

// Review N2: the station-loss instruction never clears by itself. The wait's paced retries must
// not replace it with the wait line while the member still has to reselect.
it('keeps the station-loss instruction up through the paced retries of a rate-limited wait', async () => {
  const lossAt = 5;
  const { alerts } = await rateLimitedResume('rate-limit-station-loss', 'live', {
    [lossAt]: () => useSessionStore.getState().setCommunicationError(normalizeCommandError({
      code: 'functions/permission-denied', details: { commandError: 'station-selection-required' },
    })),
  });

  // Paced retries fall inside the wait several times between the loss and the window's end.
  alerts.slice(lossAt - 1, 39).forEach((texts, index) => expect({ second: lossAt + index,
    reselect: texts.some((text) => /reselect your role/i.test(text)) })
    .toEqual({ second: lossAt + index, reselect: true }));
}, 30_000);
