// #672 round-2 risk review B2: the GM claim recovery after a reload adopts only the instance the server lists under
// the remembered id, session and uid, for a member who is GM with current GM access, and the remembered claim
// (the pointer) is set and cleared where the store and the claim say. Adapted from the reviewer's probe P0 to P15.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_STORAGE_KEY, useSessionStore } from '@/store/useSessionStore';

const authMockState = vi.hoisted(() => ({ uid: 'u1' }));
vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: authMockState.uid } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const { claimGmInstance, connect, loginGmAccess, logoutGmAccess } = await import('./sessionService');
const { acceptCallableSessionAuthority } = await import('./sessionSnapshotAuthority');
const { createSessionListener, playerAuthorityKey } = await import('./sessionListener');
const { httpsCallable } = await import('firebase/functions');

const session = { id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby' as const, ownerUid: 'gm1',
  pressEnabled: true, pressAvailabilityRevision: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const player = { uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player' as const, seatId: null,
  connectionGeneration: 1, joinedAt: '2026-01-01T00:00:00.000Z' };
const pointer = { sessionId: 's1', uid: 'u1', instanceId: 'claim-x' };
const instance = (over: Record<string, unknown> = {}) => ({ id: 'claim-x', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
  deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:05.000Z', ...over });
const returning = (value: unknown) => Object.assign(vi.fn().mockResolvedValue(value), { stream: vi.fn() });
const rejecting = (value: unknown) => Object.assign(vi.fn().mockRejectedValue(value), { stream: vi.fn() });

let listCalls = 0;
function seed(options: { claim?: unknown; role?: 'gm' | 'player'; access?: number | null } = {}) {
  authMockState.uid = 'u1';
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, { ...player, role: options.role ?? 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmAccessAuthenticatedAt(options.access === undefined ? Date.now() : options.access);
  // An explicit null means no pointer; only an omitted claim takes the default pointer.
  useSessionStore.getState().setGmClaimInFlight(('claim' in options ? options.claim : pointer) as never);
}
function serve(options: { resumed?: { session?: unknown; player?: unknown }; list?: () => unknown } = {}) {
  listCalls = 0;
  vi.mocked(httpsCallable).mockImplementation((_, name) => {
    if (name === 'resumeSession') {
      return returning({ data: { session: options.resumed?.session ?? session, player: options.resumed?.player ?? { ...player, role: 'gm' } } }) as never;
    }
    if (name === 'listGmInstances') {
      return Object.assign(vi.fn(async () => { listCalls += 1; return options.list ? options.list() : { data: { instances: [instance()] } }; }),
        { stream: vi.fn() }) as never;
    }
    return rejecting(new Error(`Unexpected callable ${name}`)) as never;
  });
}
const state = () => useSessionStore.getState();

describe('GM claim recovery after a reload', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => vi.restoreAllMocks());

  it('adopts the listed instance under the remembered id, session and uid', async () => {
    seed(); serve();
    await connect();
    expect(state().gmInstance?.id).toBe('claim-x');
    expect(state().gmClaimInFlight).toBeNull();
  });

  // Pin (#672, "a GM page reloaded right after claiming GM loses the claim id"): the claim's id is in storage before
  // its request leaves, so a reload at once, with the claim's reply never applied, still has it; the reloaded page's
  // reconnect adopts the instance the server lists under it. In-memory pin: a browser reload in WebKit is not run here.
  it('a reload right after Join as GM keeps the claim id in storage and the reconnect adopts the claimed instance', async () => {
    seed({ claim: null as never, role: 'player' });
    let claimedId = '';
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise(() => undefined);
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    void claimGmInstance('Bridge laptop').catch(() => undefined);
    // Read at once, before any await: what a reload at this moment would find.
    const stored = localStorage.getItem(SESSION_STORAGE_KEY)!;
    expect(JSON.parse(stored).state.gmClaimInFlight).toMatchObject({ sessionId: 's1', uid: 'u1' });
    await vi.waitFor(() => expect(claimedId).not.toBe(''));
    expect(JSON.parse(stored).state.gmClaimInFlight.instanceId).toBe(claimedId);

    // The reload: the page's memory is gone, storage is what it was when the claim left.
    useSessionStore.getState().reset();
    localStorage.setItem(SESSION_STORAGE_KEY, stored);
    await useSessionStore.persist.rehydrate();
    expect(state().gmClaimInFlight?.instanceId).toBe(claimedId);
    serve({ list: () => ({ data: { instances: [instance({ id: claimedId })] } }) });
    await connect();

    expect({ installed: state().gmInstance?.id, pointer: state().gmClaimInFlight, lists: listCalls })
      .toEqual({ installed: claimedId, pointer: null, lists: 1 });
  });

  it('forgets, without listing, a pointer left by another uid on this device', async () => {
    seed({ claim: { ...pointer, uid: 'u-old' } });
    serve({ list: () => ({ data: { instances: [instance({ uid: 'u-old' })] } }) });
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toBeNull();
    expect(listCalls).toBe(0);
  });

  it('forgets, without listing, a pointer left by another session', async () => {
    seed({ claim: { ...pointer, sessionId: 's-old' } });
    serve({ list: () => ({ data: { instances: [instance({ sessionId: 's-old' })] } }) });
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toBeNull();
    expect(listCalls).toBe(0);
  });

  it('adopts no listed instance under the same id that another uid holds', async () => {
    seed(); serve({ list: () => ({ data: { instances: [instance({ uid: 'u2' })] } }) });
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toBeNull();
  });

  it('adopts no listed instance under the same id that names another session', async () => {
    seed(); serve({ list: () => ({ data: { instances: [instance({ sessionId: 's2' })] } }) });
    await connect();
    expect(state().gmInstance).toBeNull();
  });

  it('needs current GM access: an expired login forgets the pointer without listing', async () => {
    seed({ access: Date.now() - 8 * 24 * 60 * 60 * 1000 }); serve();
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toBeNull();
    expect(listCalls).toBe(0);
  });

  it('re-checks GM access after the list: a logout while listing adopts nothing', async () => {
    seed();
    serve({ list: () => { state().clearGmAccess(); return { data: { instances: [instance()] } }; } });
    await connect();
    expect(state().gmInstance).toBeNull();
  });

  // 0.6.3 pin change: the pointer is kept for the member's GM read (a claim that had not committed when the resume
  // read the member), not forgotten; nothing is adopted or listed while the member is a player.
  it('needs the member to be GM on the server: a player member adopts and lists nothing, and keeps the pointer', async () => {
    seed({ role: 'player' }); serve({ resumed: { player } });
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toEqual(pointer);
    expect(listCalls).toBe(0);
  });

  // Pin (0.6.3, mutant WAIT-NO-ACCESS): only a claim that GM access could still adopt waits for the member's GM read.
  it('a player member without GM access forgets the pointer without listing', async () => {
    seed({ role: 'player', access: null }); serve({ resumed: { player } });
    await connect();
    expect({ installed: state().gmInstance, pointer: state().gmClaimInFlight, lists: listCalls })
      .toEqual({ installed: null, pointer: null, lists: 0 });
  });

  it('adopts nothing for a closed session', async () => {
    seed(); serve({ resumed: { session: { ...session, phase: 'closed' } } });
    await connect();
    expect(state().gmInstance).toBeNull();
  });

  it('keeps the pointer after a transient list failure, and forgets it after a refusal', async () => {
    seed(); serve({ list: () => { throw Object.assign(new Error('down'), { code: 'functions/unavailable' }); } });
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toEqual(pointer);
    seed(); serve({ list: () => { throw Object.assign(new Error('no'), { code: 'functions/permission-denied' }); } });
    await connect();
    expect(state().gmClaimInFlight).toBeNull();
  });

  // #672 B1 (0.6.3 review F2, probe P10r): the server's own rate-limit refusal of the confirm list is not an answer
  // about the claim. Forgetting the pointer then left the committed claim on the server with nothing to adopt it or
  // name it at sign-out. The pointer is kept, nothing is listed while the list is held, and the list is tried again
  // once the server's retry time passes, adopting the committed claim.
  it('keeps the pointer when the confirm list is rate-limited, and adopts the claim once the hold ends', async () => {
    seed();
    let refuse = true;
    serve({ list: () => {
      if (refuse) {
        refuse = false;
        throw Object.assign(new Error('slow down'), { code: 'functions/resource-exhausted',
          details: { commandError: 'rate-limited', retryAfterSeconds: 1 } });
      }
      return { data: { instances: [instance()] } };
    } });
    await connect();
    expect({ installed: state().gmInstance, pointer: state().gmClaimInFlight, lists: listCalls })
      .toEqual({ installed: null, pointer, lists: 1 });

    // Within the hold a reconnect lists nothing and keeps the pointer.
    await connect();
    expect({ pointer: state().gmClaimInFlight, lists: listCalls }).toEqual({ pointer, lists: 1 });

    // After the hold the list is tried again without another reconnect, and the committed claim is adopted.
    await vi.waitFor(() => expect(state().gmInstance?.id).toBe('claim-x'), { timeout: 3_000 });
    expect({ pointer: state().gmClaimInFlight, lists: listCalls }).toEqual({ pointer: null, lists: 2 });
  });

  it('an identity rehydration while listing fences the adoption', async () => {
    seed();
    serve({ list: () => { state().setIdentity(session, { ...player, role: 'gm' }); return { data: { instances: [instance()] } }; } });
    await connect();
    expect(state().gmInstance).toBeNull();
  });

  it('a malformed stored pointer is forgotten without listing', async () => {
    seed({ claim: { sessionId: 's1', uid: 'u1', instanceId: '' } }); serve();
    await connect();
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toBeNull();
    expect(listCalls).toBe(0);
  });

  it('store: disconnect, reset, a changed session or uid, and a GM instance each clear the pointer', () => {
    seed(); state().disconnect(); expect(state().gmClaimInFlight).toBeNull();
    seed(); state().reset(); expect(state().gmClaimInFlight).toBeNull();
    seed(); state().setIdentity({ ...session, id: 's2' }, { ...player, sessionId: 's2' }); expect(state().gmClaimInFlight).toBeNull();
    seed(); state().setIdentity(session, { ...player, uid: 'u9' }); expect(state().gmClaimInFlight).toBeNull();
    seed(); state().setIdentity(session, { ...player, role: 'gm' }); expect(state().gmClaimInFlight).toEqual(pointer);
    seed(); state().setGmInstance(instance() as never); expect(state().gmClaimInFlight).toBeNull();
  });

  it('an instance set while listing (which replaces the pointer) is not overwritten by the adoption', async () => {
    seed();
    serve({ list: () => {
      state().setGmInstance(instance({ id: 'other-device', name: 'Tablet' }) as never);
      return { data: { instances: [instance()] } };
    } });
    await connect();
    expect(state().gmInstance?.id).toBe('other-device');
  });

  it('a claim made while the shown member belongs to another session leaves no pointer', async () => {
    seed({ claim: null as never, role: 'player' });
    useSessionStore.setState({ me: { ...player, sessionId: 's-other' } as never });
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'claimGmInstance'
      ? Object.assign(vi.fn(() => new Promise(() => undefined)), { stream: vi.fn() })
      : rejecting(new Error(`Unexpected callable ${name}`))) as never);
    void claimGmInstance('Bridge laptop').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().gmClaimInFlight).toBeNull();
  });

  // #672 round-2 review N4: signing out of GM access forgets the pointer at once, rather than at the next connect.
  it('forgets the pointer when the facilitator logs out of GM access', async () => {
    seed();
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'logoutGmAccess'
      ? returning({ data: { authenticated: false } })
      : rejecting(new Error(`Unexpected callable ${name}`))) as never);
    await logoutGmAccess();
    expect(state().gmClaimInFlight).toBeNull();
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state.gmClaimInFlight).toBeNull();
  });

  // 0.6.3 review N3: the sign-out names a remembered claim only when it is well formed. A pointer that edited or
  // corrupted storage left malformed used to be sent as is; the server's request guard refused it (invalid-argument)
  // before it cleared GM access, so the first sign-out failed. It now signs out without naming a claim and discards
  // the bad record. The callable below refuses what the server's `requireGmAccessLogoutRequest` refuses.
  it.each([
    ['an empty id', { sessionId: 's1', uid: 'u1', instanceId: '' }],
    ['an id with a space', { sessionId: 's1', uid: 'u1', instanceId: 'claim x' }],
    ['an over-long id', { sessionId: 's1', uid: 'u1', instanceId: 'c'.repeat(129) }],
    ['a non-string id', { sessionId: 's1', uid: 'u1', instanceId: 7 }],
    ['a malformed session id', { sessionId: 's/1', uid: 'u1', instanceId: 'claim-x' }],
    ['a missing session id', { uid: 'u1', instanceId: 'claim-x' }],
  ])('a malformed remembered claim (%s) does not stop the first sign-out, and is discarded', async (_, claim) => {
    seed({ claim, role: 'player' });
    const canonical = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
    const sent: unknown[] = [];
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'logoutGmAccess'
      ? Object.assign(vi.fn(async (data: { sessionId: unknown; instanceId: unknown }) => {
        sent.push(data);
        const given = (value: unknown) => value !== null && value !== undefined;
        if ((given(data.sessionId) && !canonical(data.sessionId)) || (given(data.instanceId) && !canonical(data.instanceId))
          || (given(data.instanceId) && !given(data.sessionId)) || (given(data.sessionId) && data.instanceId === undefined)) {
          throw Object.assign(new Error('invalid'), { code: 'functions/invalid-argument' });
        }
        return { data: { authenticated: false } };
      }), { stream: vi.fn() })
      : rejecting(new Error(`Unexpected callable ${name}`))) as never);

    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect(sent).toEqual([{ sessionId: 's1', instanceId: null }]);
    expect(state().gmAccessAuthenticatedAt).toBeNull();
    expect(state().gmClaimInFlight).toBeNull();
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state.gmClaimInFlight).toBeNull();
  });

  // 0.6.3 review N3: a malformed remembered claim does not hide a well-formed queued claim, which the sign-out still
  // names so the server releases it.
  it('a malformed remembered claim does not stop the sign-out naming a well-formed queued claim', async () => {
    seed({ claim: { sessionId: 's1', uid: 'u1', instanceId: '' }, role: 'player' });
    state().enqueueCommand({ id: 'cmd-claim', kind: 'claimGmInstance',
      payload: { sessionId: 's1', instanceId: 'queued-claim', name: 'Bridge laptop' },
      createdAt: '2026-01-01T00:00:00.000Z' } as never);
    const sent: unknown[] = [];
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'logoutGmAccess'
      ? Object.assign(vi.fn(async (data: unknown) => { sent.push(data); return { data: { authenticated: false } }; }), { stream: vi.fn() })
      : rejecting(new Error(`Unexpected callable ${name}`))) as never);

    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect(sent).toEqual([{ sessionId: 's1', instanceId: 'queued-claim' }]);
    expect(state().gmClaimInFlight).toBeNull();
    expect(state().pendingCommands).toEqual([]);
  });

  // #672 B8 (0.6.3 review R2-1, probes Q6 and Q8): records that only a hand edit of the device's storage can make must
  // not stop a sign-out. The callable refuses what the server's request guard refuses.
  const guardedLogout = (sent: unknown[]) => vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'logoutGmAccess'
    ? Object.assign(vi.fn(async (data: { sessionId: unknown; instanceId: unknown }) => {
      sent.push(data);
      const canonical = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
      const given = (value: unknown) => value !== null && value !== undefined;
      if ((given(data.sessionId) && !canonical(data.sessionId)) || (given(data.instanceId) && !canonical(data.instanceId))
        || (given(data.instanceId) && !given(data.sessionId)) || (given(data.sessionId) && data.instanceId === undefined)) {
        throw Object.assign(new Error('invalid'), { code: 'functions/invalid-argument' });
      }
      return { data: { authenticated: false } };
    }), { stream: vi.fn() })
    : rejecting(new Error(`Unexpected callable ${name}`))) as never);

  // Q6: an installed instance restored with a malformed id was named as is, so every sign-out was refused and GM
  // access stayed. It now signs out naming nothing, and the instance the server could never have made is dropped.
  it('an installed instance with a malformed id does not stop the sign-out, and is dropped', async () => {
    seed({ claim: null as never });
    state().setGmInstance(instance({ id: 'claim x' }) as never);
    const sent: unknown[] = [];
    guardedLogout(sent);

    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect({ sent, access: state().gmAccessAuthenticatedAt, installed: state().gmInstance })
      .toEqual({ sent: [{ sessionId: 's1', instanceId: null }], access: null, installed: null });
  });

  // Q8: a queued claim with no payload, restored from storage, threw before anything was sent or discarded, so every
  // sign-out failed while it stayed. It is dropped, and a well-formed remembered claim is still named.
  it('a queued claim with no payload does not stop the sign-out, and is dropped', async () => {
    seed({ claim: null as never, role: 'player' });
    state().enqueueCommand({ id: 'cmd-bare-claim', kind: 'claimGmInstance', createdAt: '2026-01-01T00:00:00.000Z' } as never);
    const sent: unknown[] = [];
    guardedLogout(sent);
    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect({ sent, queued: state().pendingCommands }).toEqual({ sent: [{ sessionId: 's1', instanceId: null }], queued: [] });

    seed({ role: 'player' });
    state().enqueueCommand({ id: 'cmd-bare-claim', kind: 'claimGmInstance', createdAt: '2026-01-01T00:00:00.000Z' } as never);
    sent.length = 0;
    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect({ sent, queued: state().pendingCommands })
      .toEqual({ sent: [{ sessionId: 's1', instanceId: 'claim-x' }], queued: [] });
  });

  it('a refused claim clears its pointer, and storage holds only the three pointer fields', async () => {
    seed({ claim: null as never, role: 'player' });
    let release!: (value: unknown) => void;
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'claimGmInstance'
      ? Object.assign(vi.fn(() => new Promise((resolve) => { release = resolve; })), { stream: vi.fn() })
      : rejecting(new Error(`Unexpected callable ${name}`))) as never);
    const held = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(state().gmClaimInFlight).not.toBeNull());
    const stored = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state.gmClaimInFlight;
    expect(Object.keys(stored).sort()).toEqual(['instanceId', 'sessionId', 'uid']);
    expect(stored).toMatchObject({ sessionId: 's1', uid: 'u1' });
    release({ data: { instance: instance({ id: stored.instanceId }) } });
    await held;

    seed({ claim: null as never, role: 'player' });
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'claimGmInstance'
      ? rejecting(Object.assign(new Error('no'), { code: 'functions/permission-denied' }))
      : rejecting(new Error(`Unexpected callable ${name}`))) as never);
    await expect(claimGmInstance('Bridge laptop')).rejects.toBeTruthy();
    expect(state().gmClaimInFlight).toBeNull();
  });

  // #672 (0.6.2), pin from the 0.6.1 review's probe P16 (R2-4, mutant N4-CLEAR-AFTER-SEND): the logout forgets the
  // pointer before it sends, so it forgets only a claim that existed when the logout started. A claim started while
  // the logout is in flight keeps its pointer, in the store and in storage, when the logout completes.
  it('a claim started while a logout is in flight keeps its pointer when the logout completes', async () => {
    seed({ claim: null as never, role: 'player' });
    let finishLogout: ((value: unknown) => void) | undefined;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'logoutGmAccess') {
        return Object.assign(vi.fn(() => new Promise((resolve) => { finishLogout = resolve; })), { stream: vi.fn() }) as never;
      }
      if (name === 'claimGmInstance') return Object.assign(vi.fn(() => new Promise(() => undefined)), { stream: vi.fn() }) as never;
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const out = logoutGmAccess();
    await vi.waitFor(() => expect(finishLogout).toBeTypeOf('function'));
    void claimGmInstance('Bridge laptop').catch(() => undefined);
    await vi.waitFor(() => expect(state().gmClaimInFlight).not.toBeNull());
    const claimPointer = state().gmClaimInFlight;
    finishLogout!({ data: { authenticated: false } });
    await out;
    expect(state().gmClaimInFlight).toEqual(claimPointer);
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state.gmClaimInFlight).toEqual(claimPointer);
  });

  // #672 (0.6.2), red first, from the 0.6.1 review's probe P17: a GM claim whose reply arrives after the facilitator
  // logged out of GM access used to install the GM instance while access stayed cleared, so the device showed a GM
  // console it could not use. The reply now installs nothing: no instance, no GM role, and no remembered pointer.
  it('a claim reply that arrives after a logout of GM access installs nothing', async () => {
    seed({ claim: null as never, role: 'player' });
    let finishClaim: ((value: unknown) => void) | undefined;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn(() => new Promise((resolve) => { finishClaim = resolve; })), { stream: vi.fn() }) as never;
      }
      if (name === 'logoutGmAccess') return returning({ data: { authenticated: false } }) as never;
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const id = state().gmClaimInFlight!.instanceId;
    await logoutGmAccess();
    expect(state().gmAccessAuthenticatedAt).toBeNull();
    finishClaim!({ data: { instance: instance({ id }) } });
    await claim.catch(() => undefined);

    expect(state().gmInstance).toBeNull();
    expect(state().me?.role).toBe('player');
    expect(state().gmClaimInFlight).toBeNull();
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state.gmInstance).toBeNull();
  });

  // #672 (0.6.2), red first, N2 of the 0.6.2 risk review (probe Q1): the P17 fence covered only the claim answered
  // while connected. A claim whose send failed in transport is queued; signing out of GM access offline (or GM access
  // expiring, which signs out the same way) used to leave it queued, and its replay on reconnect installed the GM
  // instance and role with GM access cleared. The sign-out now drops a queued claim, so the replay installs nothing.
  it.each([
    ['the facilitator signs out of GM access', false],
    ['GM access expires', true],
  ])('a queued claim installs nothing on reconnect when %s while offline', async (_case, expires) => {
    seed({ claim: null as never, role: 'player' });
    let claimCalls = 0;
    let claimedId = '';
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn(async (data: { instanceId: string }) => {
          claimCalls += 1;
          claimedId = data.instanceId;
          if (claimCalls === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
          return { data: { instance: instance({ id: claimedId }) } };
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'logoutGmAccess') return returning({ data: { authenticated: false } }) as never;
      if (name === 'resumeSession') return returning({ data: { session, player } }) as never;
      if (name === 'listGmInstances') return returning({ data: { instances: [instance({ id: claimedId })] } }) as never;
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    expect(await claimGmInstance('Bridge laptop')).toBe('queued');
    expect(state().pendingCommands.map((command) => command.kind)).toEqual(['claimGmInstance']);
    // App.tsx's expiry clears GM access, then signs out.
    if (expires) state().clearGmAccess();
    await logoutGmAccess();
    expect(state().pendingCommands.map((command) => command.kind)).toEqual(['logoutGmAccess']);
    await connect();

    expect(claimCalls).toBe(1);
    expect(state().gmInstance).toBeNull();
    expect(state().me?.role).toBe('player');
    expect(state().gmAccessAuthenticatedAt).toBeNull();
    expect(state().pendingCommands).toEqual([]);
  });

  // #672 (0.6.2), red first, N7 of the 0.6.2 risk review (probe Q2): a fresh sign-in to GM access while the claim is
  // in flight changes the access time but does not clear it. The claim's reply is installed: only access going from
  // set to cleared since the claim left (a sign-out) drops it.
  it('a claim reply that arrives after a fresh sign-in to GM access installs its instance', async () => {
    seed({ claim: null as never, role: 'player', access: Date.now() - 60_000 });
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'loginGmAccess') return returning({ data: { authenticated: true } }) as never;
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    await loginGmAccess('test-access-value');
    finishClaim!({ data: { instance: instance({ id: claimedId }) } });
    await claim;

    expect(state().gmInstance?.id).toBe(claimedId);
    expect(state().me?.role).toBe('gm');
  });

  // #672 (0.6.3), 0.6.2 review R2-a, client half: a sign-out during a join names the instance the device claimed, so
  // the server's logout releases that claim and the member's gm role. Before, it named no instance unless one was
  // installed, and the server kept the claimed instance and the gm role after the sign-out.
  it('a sign-out while a claim is in flight names the claimed instance in the logout', async () => {
    seed({ claim: null as never, role: 'player' });
    let claimedId = '';
    const logouts: unknown[] = [];
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise(() => undefined);
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'logoutGmAccess') {
        return Object.assign(vi.fn(async (data: unknown) => { logouts.push(data); return { data: { authenticated: false } }; }),
          { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    void claimGmInstance('Bridge laptop').catch(() => undefined);
    await vi.waitFor(() => expect(claimedId).not.toBe(''));
    await logoutGmAccess();

    expect(logouts).toEqual([{ sessionId: 's1', instanceId: claimedId }]);
    expect(state().gmClaimInFlight).toBeNull();
  });

  // R2-a, the queued half: a claim whose send failed in transport may have reached the server. With no remembered
  // pointer (the claim left from a view whose member was not yet this session's), the sign-out names the queued
  // claim's instance instead, and the queued claim itself is still dropped.
  it('a sign-out names a queued claim\'s instance when no claim is remembered', async () => {
    seed({ claim: null as never, role: 'player' });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') return rejecting(Object.assign(new Error('network'), { code: 'functions/unavailable' })) as never;
      return rejecting(Object.assign(new Error('network'), { code: 'functions/unavailable' })) as never;
    });
    expect(await claimGmInstance('Bridge laptop')).toBe('queued');
    const queuedId = (state().pendingCommands.find((command) => command.kind === 'claimGmInstance')!
      .payload as { instanceId: string }).instanceId;
    state().setGmClaimInFlight(null);
    await logoutGmAccess();

    expect(state().pendingCommands.map((command) => [command.kind, command.payload]))
      .toEqual([['logoutGmAccess', { sessionId: 's1', instanceId: queuedId }]]);
  });

  // Pin (mutant N2-DROP-ALL): the sign-out drops only a queued GM claim. Any other command queued while offline stays
  // queued, ahead of the sign-out, for the reconnect to replay.
  it('a sign-out of GM access while offline drops a queued claim but keeps other queued commands', async () => {
    seed({ claim: null as never, role: 'player' });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') return rejecting(Object.assign(new Error('network'), { code: 'functions/unavailable' })) as never;
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    expect(await claimGmInstance('Bridge laptop')).toBe('queued');
    state().enqueueCommand({ id: 'other-command', kind: 'setDebriefMode', payload: { sessionId: 's1', enabled: true },
      createdAt: new Date().toISOString() } as never);
    await logoutGmAccess();

    expect(state().pendingCommands.map((command) => command.id === 'other-command' ? 'other' : command.kind))
      .toEqual(['other', 'logoutGmAccess']);
  });
});

// 0.6.2 H1 (the #596 WebKit renders' missed "GM joined"), red first: a facilitator who presses Join as GM while the
// page is still hydrating its own member identity (just after opening or reloading the app) has the claim committed,
// but the page's identity hydration and a newer server snapshot land before the reply. The reply's fence then dropped
// it, so the server made this member GM while the device showed "Join as GM" again with no GM instance, until a
// reconnect. The device now confirms the claim with the server and installs the instance it lists.
describe('GM claim answered after the page hydrated its member identity', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => vi.restoreAllMocks());

  const own = { ...session, id: 's-h1' };
  const own2 = { ...session, id: 's-h1-player' };
  const own3 = { ...session, id: 's-h1-late-gm' };
  const own4 = { ...session, id: 's-h1-two-claims' };
  const own5 = { ...session, id: 's-h1-reconnect-mid-claim' };
  const own6 = { ...session, id: 's-h1-watched-reconnect' };
  const own7 = { ...session, id: 's-h1-dropped-not-live' };
  const own8 = { ...session, id: 's-h1-watch-closes' };
  const own9 = { ...session, id: 's-h1-dropped-offline-reconnect' };
  const own10 = { ...session, id: 's-r2e-relogin-mid-claim' };
  const own11 = { ...session, id: 's-672-reload-before-commit' };
  const own12 = { ...session, id: 's-694-b3-one-watch' };

  it('installs the claimed instance once the server lists it under the claimed id', async () => {
    // Its own session id: the snapshot authority is module-wide, and earlier tests advance s1's.
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own, { ...player, sessionId: own.id });
    acceptCallableSessionAuthority(own, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return returning({ data: { instances: [instance({ id: claimedId, sessionId: own.id })] } }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    // The page's own bootstrap lands while the claim is in flight: a newer server snapshot, and the same member
    // hydrated again, now GM on the server.
    const later = { ...own, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own.id, role: 'gm' });
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own.id }) } });
    await claim;

    await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
    expect(state().me?.role).toBe('gm');
  });

  // Pin (H1 mutant NO-ROLE-GUARD): if the server does not yet show this member as GM when the reply is dropped, the
  // device does not list now (which would forget the claim); it keeps the remembered claim for the next reconnect.
  it('keeps the remembered claim, without listing, while the server does not yet show the member as GM', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own2, { ...player, sessionId: own2.id });
    acceptCallableSessionAuthority(own2, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => { lists += 1; return { data: { instances: [] } }; }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const later = { ...own2, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own2.id });
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own2.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(lists).toBe(0);
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight).toEqual({ sessionId: own2.id, uid: 'u1', instanceId: claimedId });
  });

  // Pin (#694 B3, the reviewer's mutant R4-CALLBACK-ONLY-NO-ROLE): while the member reads as a player on a live link,
  // the watch on a dropped claim stays the one watch it was through later store changes, and confirms once when the
  // member reads GM. A watch that fired on a live link alone, bypassing the shared check, used to subscribe again
  // inside the same notification forever and hang the worker; with the confirm moved out of the notification it
  // would subscribe again on every store change instead, which this pin counts and fails at once.
  it('keeps one watch on a dropped claim through store changes while the member reads as a player (#694 B3)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own12, { ...player, sessionId: own12.id });
    acceptCallableSessionAuthority(own12, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own12.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const subscribe = useSessionStore.subscribe;
    let made = 0;
    let open = 0;
    vi.spyOn(useSessionStore, 'subscribe').mockImplementation(((listener: never) => {
      const stop = subscribe(listener);
      if (!String(listener).includes('droppedGmClaim')) return stop;
      made += 1;
      open += 1;
      if (made > 20) throw new Error('the dropped-claim watch keeps subscribing again');
      let stopped = false;
      return () => { if (!stopped) { stopped = true; open -= 1; } stop(); };
    }) as never);
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const later = { ...own12, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own12.id });
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own12.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect({ made, open, lists }).toEqual({ made: 1, open: 1, lists: 0 });

    // Store changes on the live link while the member is still a player.
    for (const step of [1, 2, 3]) {
      state().setConnection('live');
      state().setSessionSnapshotFreshness('server');
      state().setMe({ ...player, sessionId: own12.id, connectionGeneration: 1 + step });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect({ made, open, lists, pointer: state().gmClaimInFlight?.instanceId })
      .toEqual({ made: 1, open: 1, lists: 0, pointer: claimedId });

    state().setMe({ ...player, sessionId: own12.id, role: 'gm', connectionGeneration: 5 });
    await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
    expect({ made, open, lists }).toEqual({ made: 1, open: 0, lists: 1 });
  });

  // N1 of the #694 risk review (probe Q5a), red first: a reply dropped while the member does not yet read GM is
  // remembered, and confirmed once when the member snapshot turns GM, instead of waiting for the next reconnect.
  it('confirms a claim dropped before the member read GM once the member snapshot turns GM, with one list (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own3, { ...player, sessionId: own3.id });
    acceptCallableSessionAuthority(own3, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own3.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const later = { ...own3, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own3.id });
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own3.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lists).toBe(0);
    expect(state().gmInstance).toBeNull();

    // The claim's own member snapshot arrives after the reply, through the app's member listener.
    const gmMember = { ...player, sessionId: own3.id, role: 'gm' as const };
    const listener = createSessionListener({ sessionId: own3.id, playerUid: 'u1', gmInstanceId: undefined,
      listenerAuthorityKey: playerAuthorityKey(state().me), isCurrent: () => true, pendingStationRelease: { current: null },
      currentPath: { current: '/roles' } });
    const handlers = listener.handlers(() => () => undefined);
    try {
      handlers.onPlayer(gmMember as never);
      expect(state().me?.role).toBe('gm');
      await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
      handlers.onPlayer(gmMember as never);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(lists).toBe(1);
    } finally {
      listener.dispose();
    }
  });

  // Pin (#694 risk review N2, probe Q4a; mutant NO-ID-GUARD): a second Join as GM while the first claim is in flight
  // (the Roles form remounted) replaces the remembered claim. The first claim's dropped reply then lists nothing and
  // leaves the second claim's memory alone, so the second can still be confirmed when its own reply is dropped.
  it('leaves a later claim\'s memory alone when an earlier claim\'s reply is dropped (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own4, { ...player, sessionId: own4.id });
    acceptCallableSessionAuthority(own4, 'u1');
    const finishes: ((value: unknown) => void)[] = [];
    const ids: string[] = [];
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          ids.push(data.instanceId);
          return new Promise((resolve) => { finishes.push(resolve); });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => { lists += 1; return { data: { instances: [] } }; }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const first = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishes).toHaveLength(1));
    void claimGmInstance('Bridge laptop').catch(() => undefined);
    await vi.waitFor(() => expect(finishes).toHaveLength(2));
    const later = { ...own4, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own4.id, role: 'gm' });
    finishes[0]!({ data: { instance: instance({ id: ids[0], sessionId: own4.id }) } });
    await first;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(lists).toBe(0);
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight?.instanceId).toBe(ids[1]);
  });

  // #694 round 3, from the instrumented WebKit loop (r3/loop-debug): the page's reconnect finished its resume while
  // the claim was still waiting for its reply, and its reload recovery, which only expects a claim remembered from
  // before a reload, found the member not yet GM and forgot the claim. The reply was then dropped by the hydration
  // fence with nothing left to confirm. A claim this page is still waiting on belongs to its own reply, not to the
  // reload recovery: the recovery leaves it alone, and the dropped reply confirms it once the member turns GM.
  it('a reconnect that lands while the claim awaits its reply keeps the claim for its own reply to confirm (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own5, { ...player, sessionId: own5.id });
    acceptCallableSessionAuthority(own5, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    const resumed = { ...own5, updatedAt: '2026-01-01T00:00:09.000Z' };
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'resumeSession') {
        return returning({ data: { session: resumed, player: { ...player, sessionId: own5.id } } }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own5.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    // The page's reconnect resumes and hydrates the same member, still a player on the server, while the claim waits.
    await connect();
    expect(lists).toBe(0);
    expect(state().gmClaimInFlight?.instanceId).toBe(claimedId);
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own5.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().gmInstance).toBeNull();

    // The claim's own member snapshot then turns GM through the app's member listener.
    const gmMember = { ...player, sessionId: own5.id, role: 'gm' as const };
    const listener = createSessionListener({ sessionId: own5.id, playerUid: 'u1', gmInstanceId: undefined,
      listenerAuthorityKey: playerAuthorityKey(state().me), isCurrent: () => true, pendingStationRelease: { current: null },
      currentPath: { current: '/roles' } });
    const handlers = listener.handlers(() => () => undefined);
    try {
      handlers.onPlayer(gmMember as never);
      if (state().connection !== 'live') state().setConnection('live');
      await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
      expect(lists).toBe(1);
    } finally {
      listener.dispose();
    }
  });

  // #694 round 4, risk review R23-a (the reviewer's probe R1, a tab return): the claim's reply lands while a reconnect's
  // resume is out, and is dropped and watched. That resume read the member before the claim committed, so it says
  // player, and the reconnect's reload recovery used to forget the watched claim; the member's GM snapshot then had
  // nothing to confirm. The reconnect leaves a watched claim to its watch, which confirms it once the member reads GM.
  it('a reconnect whose resume read the member before the commit leaves a watched claim to its watch (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own6, { ...player, sessionId: own6.id });
    acceptCallableSessionAuthority(own6, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let finishResume: (() => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'resumeSession') {
        // Read when the request arrives, before the claim commits: the member is still a player.
        const reply = { data: { session: { ...own6, updatedAt: '2026-01-01T00:00:09.000Z' }, player: { ...player, sessionId: own6.id } } };
        return Object.assign(vi.fn(() => new Promise((resolve) => { finishResume = () => resolve(reply); })),
          { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own6.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const reconnect = connect();
    await vi.waitFor(() => expect(finishResume).toBeTypeOf('function'));
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own6.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().gmInstance).toBeNull();
    finishResume!();
    await reconnect;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lists).toBe(0);
    expect(state().gmClaimInFlight?.instanceId).toBe(claimedId);

    // The claim's own member snapshot then turns GM through the app's member listener.
    const gmMember = { ...player, sessionId: own6.id, role: 'gm' as const };
    const listener = createSessionListener({ sessionId: own6.id, playerUid: 'u1', gmInstanceId: undefined,
      listenerAuthorityKey: playerAuthorityKey(state().me), isCurrent: () => true, pendingStationRelease: { current: null },
      currentPath: { current: '/roles' } });
    const handlers = listener.handlers(() => () => undefined);
    try {
      expect(state().connection).toBe('live');
      handlers.onPlayer(gmMember as never);
      await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
      expect(lists).toBe(1);
    } finally {
      listener.dispose();
    }
  });

  // Pin (#694 risk review R23-c, mutants N1-WATCH-NOT-LIVE and R23-WATCH-ANY-LINK): a reply dropped while the member
  // already reads GM but the link is not live waits for the link: no list while it is connecting, then one list and the
  // install once it is live. With the watch and the confirm sharing one readiness check, loosening that check fails
  // here (or in the role pin above) instead of re-subscribing the watch forever inside one store notification.
  it('a claim dropped while the link is not live is confirmed once the link is live, with one list (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own7, { ...player, sessionId: own7.id });
    acceptCallableSessionAuthority(own7, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own7.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const later = { ...own7, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own7.id, role: 'gm' });
    state().setConnection('connecting');
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own7.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().me?.role).toBe('gm');
    expect(lists).toBe(0);
    expect(state().gmInstance).toBeNull();
    expect(state().gmClaimInFlight?.instanceId).toBe(claimedId);

    state().setConnection('live');
    await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
    state().setConnection('live');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lists).toBe(1);
  });

  // #694 risk review R23-b: the watch on a dropped claim closes itself once the device no longer remembers that claim
  // (here a leave before the member read GM), instead of staying subscribed to the store for the rest of the page.
  it('the watch on a dropped claim closes once the device forgets the claim (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own8, { ...player, sessionId: own8.id });
    acceptCallableSessionAuthority(own8, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => { lists += 1; return { data: { instances: [] } }; }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    // Only the watch's own subscription is counted (R4-b): the store listener that reads the dropped claim. Any other
    // subscription made in this window (a listener, a deferred flush) is left out, so it cannot hold the count up.
    const subscribe = useSessionStore.subscribe;
    let open = 0;
    vi.spyOn(useSessionStore, 'subscribe').mockImplementation(((listener: never) => {
      const stop = subscribe(listener);
      if (!String(listener).includes('droppedGmClaim')) return stop;
      open += 1;
      let stopped = false;
      return () => { if (!stopped) { stopped = true; open -= 1; } stop(); };
    }) as never);
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const later = { ...own8, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own8.id });
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own8.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().gmClaimInFlight?.instanceId).toBe(claimedId);
    expect(open).toBe(1);

    state().disconnect();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state().gmClaimInFlight).toBeNull();
    expect(open).toBe(0);
    expect(lists).toBe(0);
  });

  // Pin (#694 risk review R4-a, the reviewer's probe S2): a reply dropped while the member already reads GM but the
  // view is offline, then a reconnect, which passes through connecting (GM, not live) before the resume makes it live.
  // The watch must not fire on the connecting state: one watch is made, the reconnect's own recovery leaves the watched
  // claim alone, and the claim is installed once the link is live, with one list. An edit that lets the watch's callback
  // fire on a link that is not live, bypassing the shared readiness check, fails here instead of passing.
  it('a claim dropped while GM and offline is confirmed by the reconnect, with one watch and one list (#694)', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own9, { ...player, sessionId: own9.id });
    acceptCallableSessionAuthority(own9, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'resumeSession') {
        return returning({ data: { session: { ...own9, updatedAt: '2026-01-01T00:00:12.000Z' },
          player: { ...player, sessionId: own9.id, role: 'gm' } } }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own9.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const subscribe = useSessionStore.subscribe;
    let made = 0;
    let open = 0;
    vi.spyOn(useSessionStore, 'subscribe').mockImplementation(((listener: never) => {
      const stop = subscribe(listener);
      if (!String(listener).includes('droppedGmClaim')) return stop;
      made += 1;
      open += 1;
      // A watch that subscribes again on every notification would never stop: fail fast instead of hanging.
      if (made > 20) throw new Error('the dropped-claim watch keeps subscribing again');
      let stopped = false;
      return () => { if (!stopped) { stopped = true; open -= 1; } stop(); };
    }) as never);
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    const later = { ...own9, updatedAt: '2026-01-01T00:00:09.000Z' };
    acceptCallableSessionAuthority(later, 'u1');
    state().setIdentity(later, { ...player, sessionId: own9.id, role: 'gm' });
    state().setConnection('offline');
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own9.id }) } });
    await claim;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect({ role: state().me?.role, connection: state().connection, installed: state().gmInstance, lists, made, open })
      .toEqual({ role: 'gm', connection: 'offline', installed: null, lists: 0, made: 1, open: 1 });

    await connect();
    await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect({ connection: state().connection, pointer: state().gmClaimInFlight, lists, made, open })
      .toEqual({ connection: 'live', pointer: null, lists: 1, made: 1, open: 0 });
  });

  // Pin (#672, 0.6.2 review R2-e, the reviewer's probe Q9): a newer session snapshot accepted while the claim is out,
  // plus a fresh sign-in to GM access, used to drop the claim's reply until the next reconnect, with Join as GM offered
  // again and no notice. #694's confirm now lists the member's instances once the reply is dropped and installs the one
  // under this claim's id, with no reconnect.
  it('a claim answered after a newer snapshot and a fresh sign-in is installed without a reconnect (#672 R2-e)', async () => {
    seed({ claim: null as never, role: 'player', access: Date.now() - 60_000 });
    state().setIdentity(own10, { ...player, sessionId: own10.id });
    acceptCallableSessionAuthority({ ...own10, updatedAt: '2026-01-01T00:00:01.000Z' }, 'u1');
    let finishClaim: ((value: unknown) => void) | undefined;
    let claimedId = '';
    let lists = 0;
    let resumes = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise((resolve) => { finishClaim = resolve; });
        }), { stream: vi.fn() }) as never;
      }
      if (name === 'loginGmAccess') return returning({ data: { authenticated: true } }) as never;
      if (name === 'resumeSession') { resumes += 1; return rejecting(new Error('no reconnect expected')) as never; }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own10.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    const claim = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(finishClaim).toBeTypeOf('function'));
    acceptCallableSessionAuthority({ ...own10, updatedAt: '2026-01-01T00:00:09.000Z' }, 'u1');
    state().setMe({ ...state().me!, role: 'gm' });
    await loginGmAccess('test-access-value');
    finishClaim!({ data: { instance: instance({ id: claimedId, sessionId: own10.id }) } });
    await claim;

    await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
    expect({ role: state().me?.role, pointer: state().gmClaimInFlight, lists, resumes })
      .toEqual({ role: 'gm', pointer: null, lists: 1, resumes: 0 });
  });

  // #672 (0.6.3, the lane's Chromium render): a reload right after Join as GM can reach the server before the claim it
  // left behind commits there. The reloaded page's resume then reads the member as a player, and the reconnect used to
  // forget the remembered claim; the claim committed a moment later, the member read GM, and the page had no GM
  // instance and no id to find it by. The reconnect keeps the claim and confirms it once the member reads GM.
  it('a reload whose resume reads the member before the claim commits adopts the claim once the member reads GM', async () => {
    seed({ claim: null as never, role: 'player' });
    state().setIdentity(own11, { ...player, sessionId: own11.id });
    acceptCallableSessionAuthority(own11, 'u1');
    let claimedId = '';
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'claimGmInstance') {
        return Object.assign(vi.fn((data: { instanceId: string }) => {
          claimedId = data.instanceId;
          return new Promise(() => undefined);
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    void claimGmInstance('Bridge laptop').catch(() => undefined);
    const stored = localStorage.getItem(SESSION_STORAGE_KEY)!;
    await vi.waitFor(() => expect(claimedId).not.toBe(''));

    // The reload, and a reconnect whose resume reads the member before the claim commits.
    useSessionStore.getState().reset();
    localStorage.setItem(SESSION_STORAGE_KEY, stored);
    await useSessionStore.persist.rehydrate();
    let lists = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') {
        return returning({ data: { session: { ...own11, updatedAt: '2026-01-01T00:00:10.000Z' },
          player: { ...player, sessionId: own11.id } } }) as never;
      }
      if (name === 'listGmInstances') {
        return Object.assign(vi.fn(async () => {
          lists += 1;
          return { data: { instances: [instance({ id: claimedId, sessionId: own11.id })] } };
        }), { stream: vi.fn() }) as never;
      }
      return rejecting(new Error(`Unexpected callable ${name}`)) as never;
    });
    await connect();
    expect({ installed: state().gmInstance, pointer: state().gmClaimInFlight?.instanceId, lists })
      .toEqual({ installed: null, pointer: claimedId, lists: 0 });

    // The claim commits; the member's snapshot turns GM through the app's member listener.
    const listener = createSessionListener({ sessionId: own11.id, playerUid: 'u1', gmInstanceId: undefined,
      listenerAuthorityKey: playerAuthorityKey(state().me), isCurrent: () => true, pendingStationRelease: { current: null },
      currentPath: { current: '/roles' } });
    const handlers = listener.handlers(() => () => undefined);
    try {
      handlers.onPlayer({ ...player, sessionId: own11.id, role: 'gm' } as never);
      if (state().connection !== 'live') state().setConnection('live');
      await vi.waitFor(() => expect(state().gmInstance?.id).toBe(claimedId));
      expect({ pointer: state().gmClaimInFlight, lists }).toEqual({ pointer: null, lists: 1 });
    } finally {
      listener.dispose();
    }
  });
});

/**
 * #672 F4, the client half of the 0.6.2 review's R2-a. A sign-out with no instance installed and no claim to name
 * names the session the device shows, with a null instance, so the server releases whatever this member holds there.
 * A 0.6.3 server's request guard refuses that form (a rollback); the client then signs out the old way, naming
 * nothing, and completes the sign-out on the device.
 */
describe('GM access sign-out names the shown session when it holds no instance id (#672 F4)', () => {
  const logoutServer = (sent: unknown[], guard: '0.6.4' | '0.6.3' | 'unavailable') => vi.mocked(httpsCallable)
    .mockImplementation((_, name) => (name === 'logoutGmAccess'
      ? Object.assign(vi.fn(async (data: { sessionId: unknown; instanceId: unknown }) => {
        sent.push(data);
        if (guard === 'unavailable') throw Object.assign(new Error('down'), { code: 'functions/permission-denied' });
        const given = (value: unknown) => value !== null && value !== undefined;
        const refused = guard === '0.6.3'
          ? given(data.sessionId) !== given(data.instanceId)
          : (given(data.instanceId) && !given(data.sessionId)) || (given(data.sessionId) && data.instanceId === undefined);
        if (refused) throw Object.assign(new Error('invalid'), { code: 'functions/invalid-argument' });
        return { data: { authenticated: false } };
      }), { stream: vi.fn() })
      : name === 'resumeSession'
        ? returning({ data: { session, player: { ...player, role: 'gm' } } })
        : rejecting(new Error(`Unexpected callable ${name}`))) as never);

  it('names the shown session with a null instance', async () => {
    seed({ claim: null as never });
    const sent: unknown[] = [];
    logoutServer(sent, '0.6.4');

    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect({ sent, access: state().gmAccessAuthenticatedAt })
      .toEqual({ sent: [{ sessionId: 's1', instanceId: null }], access: null });
  });

  it('after a 0.6.3 server refuses that form, signs out naming nothing and completes on the device', async () => {
    seed({ claim: null as never });
    const sent: unknown[] = [];
    logoutServer(sent, '0.6.3');

    await expect(logoutGmAccess()).resolves.toBe('applied');
    expect({ sent, access: state().gmAccessAuthenticatedAt, notice: state().communicationError }).toEqual({
      sent: [{ sessionId: 's1', instanceId: null }, { sessionId: null, instanceId: null }],
      access: null,
      notice: null,
    });
  });

  it('does not repeat the sign-out on any other refusal', async () => {
    seed({ claim: null as never });
    const sent: unknown[] = [];
    logoutServer(sent, 'unavailable');

    await expect(logoutGmAccess()).rejects.toMatchObject({ code: 'functions/permission-denied' });
    expect(sent).toEqual([{ sessionId: 's1', instanceId: null }]);
  });

  it('a sign-out queued offline and replayed on reconnect falls back the same way', async () => {
    seed({ claim: null as never });
    state().setConnection('offline');
    const sent: unknown[] = [];
    logoutServer(sent, '0.6.3');

    await expect(logoutGmAccess()).resolves.toBe('queued');
    expect(state().pendingCommands.map((queued) => queued.payload)).toEqual([{ sessionId: 's1', instanceId: null }]);
    await connect();

    expect({ sent, queued: state().pendingCommands, notice: state().communicationError }).toEqual({
      sent: [{ sessionId: 's1', instanceId: null }, { sessionId: null, instanceId: null }],
      queued: [],
      notice: null,
    });
  });
});

// Pin (0.6.4 lane 3 risk review S2c, mutant RV-B8-DROP-EVEN-WELL-FORMED): a refused sign-out keeps a well-formed
// installed instance on the device, so the next sign-out can still name it and the server can release it.
it('a refused sign-out names a well-formed installed instance and keeps it installed', async () => {
  seed({ claim: null as never });
  state().setGmInstance(instance() as never);
  const sent: unknown[] = [];
  vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'logoutGmAccess'
    ? Object.assign(vi.fn(async (data: unknown) => {
      sent.push(data);
      throw Object.assign(new Error('refused'), { code: 'functions/permission-denied' });
    }), { stream: vi.fn() })
    : rejecting(new Error(`Unexpected callable ${name}`))) as never);

  await expect(logoutGmAccess()).rejects.toMatchObject({ code: 'functions/permission-denied' });
  expect({ sent, installed: state().gmInstance?.id ?? null })
    .toEqual({ sent: [{ sessionId: 's1', instanceId: 'claim-x' }], installed: 'claim-x' });
});

// 0.6.4 round 2c (risk review R2-S2a): what the device does when the 0.6.3 fallback `{null, null}` is itself refused.
// A transient refusal keeps the original sign-out queued, and its replay falls back again; any other refusal is
// reported and nothing is queued. Neither is ever taken as a completed sign-out.
const { forgetConnectRateLimitHoldsForTests } = await import('./sessionService');
describe('GM access sign-out when the 0.6.3 fallback is itself refused (#672 R2-S2)', () => {
  beforeEach(() => { localStorage.clear(); forgetConnectRateLimitHoldsForTests(); });
  afterEach(() => vi.restoreAllMocks());
  const refusal = (code: string) => Object.assign(new Error(code), { code: `functions/${code}` });
  /** A 0.6.3 guard (a session and an instance only together); `fallback` answers the `{null, null}` form. */
  const server063 = (sent: unknown[], fallback: () => unknown) => vi.mocked(httpsCallable)
    .mockImplementation((_, name) => (name === 'logoutGmAccess'
      ? Object.assign(vi.fn(async (data: { sessionId: unknown; instanceId: unknown }) => {
        sent.push(data);
        const given = (value: unknown) => value !== null && value !== undefined;
        if (given(data.sessionId) !== given(data.instanceId)) throw refusal('invalid-argument');
        return { data: fallback() };
      }), { stream: vi.fn() })
      : name === 'resumeSession'
        ? returning({ data: { session, player: { ...player, role: 'gm' } } })
        : rejecting(new Error(`Unexpected callable ${name}`))) as never);

  it('keeps the sign-out queued after a transient refusal, and the replay falls back again', async () => {
    seed({ claim: null as never });
    const sent: unknown[] = [];
    let down = true;
    server063(sent, () => { if (down) throw refusal('unavailable'); return { authenticated: false }; });

    await expect(logoutGmAccess()).resolves.toBe('queued');
    expect({ sent, queued: state().pendingCommands.map((queued) => queued.payload), access: state().gmAccessAuthenticatedAt })
      .toEqual({ sent: [{ sessionId: 's1', instanceId: null }, { sessionId: null, instanceId: null }],
        queued: [{ sessionId: 's1', instanceId: null }], access: null });

    down = false;
    sent.length = 0;
    await connect();
    expect({ sent, queued: state().pendingCommands }).toEqual({
      sent: [{ sessionId: 's1', instanceId: null }, { sessionId: null, instanceId: null }], queued: [] });
  });

  it('reports any other refusal of the fallback and queues nothing', async () => {
    seed({ claim: null as never });
    const sent: unknown[] = [];
    server063(sent, () => { throw refusal('permission-denied'); });

    await expect(logoutGmAccess()).rejects.toMatchObject({ code: 'functions/permission-denied' });
    expect(sent).toEqual([{ sessionId: 's1', instanceId: null }, { sessionId: null, instanceId: null }]);
    expect(state().communicationError).not.toBeNull();
    expect(state().pendingCommands).toEqual([]);
  });
});

// 0.6.4 round 2c (risk review R2-N5): a queued sign-out with no payload (only edited storage makes one) goes as the
// sign-out that names nothing, so GM access is still revoked, instead of throwing before it is sent.
describe('a queued GM access sign-out with no payload (#672 R2-N5)', () => {
  beforeEach(() => { localStorage.clear(); forgetConnectRateLimitHoldsForTests(); });
  afterEach(() => vi.restoreAllMocks());

  it('is sent naming nothing on reconnect and leaves the queue', async () => {
    seed({ claim: null as never });
    state().setConnection('offline');
    state().enqueueCommand({ id: 'logout-bare', kind: 'logoutGmAccess', createdAt: new Date().toISOString() } as never);
    const sent: unknown[] = [];
    vi.mocked(httpsCallable).mockImplementation((_, name) => (name === 'logoutGmAccess'
      ? Object.assign(vi.fn(async (data: unknown) => { sent.push(data); return { data: { authenticated: false } }; }),
        { stream: vi.fn() })
      : name === 'resumeSession'
        ? returning({ data: { session, player: { ...player, role: 'gm' } } })
        : rejecting(new Error(`Unexpected callable ${name}`))) as never);

    await connect();

    expect({ sent, queued: state().pendingCommands, notice: state().communicationError })
      .toEqual({ sent: [{ sessionId: null, instanceId: null }], queued: [], notice: null });
  });
});
