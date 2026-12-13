import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GM_ACCESS_TIMEOUT_MS,
  SESSION_STORAGE_KEY,
  selectConnectionStatus,
  selectGmAccessAuthenticated,
  selectIsGm,
  useSessionStore,
} from './useSessionStore';
import type { GameSession, Player } from '@/types/game';

const player: Player = {
  uid: 'u1',
  sessionId: 's1',
  displayName: 'Emerald',
  role: 'player',
  seatId: null,
  joinedAt: '2026-01-01T00:00:00.000Z',
};

const session: GameSession = {
  id: 's1',
  name: 'Table one',
  joinCode: '4821',
  phase: 'lobby',
  ownerUid: 'u1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const gmInstance = {
  id: 'instance-1',
  sessionId: 's1',
  uid: 'u1',
  name: 'Bridge laptop',
  deviceLabel: 'Mac / Chrome',
  claimedAt: '2026-01-01T00:00:00.000Z',
};

describe('useSessionStore', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    localStorage.clear();
  });

  it('starts idle and empty', () => {
    const state = useSessionStore.getState();
    expect(state.connection).toBe('idle');
    expect(state.seats).toEqual([]);
    expect(state.session).toBeNull();
    expect(state.gmAccessAuthenticatedAt).toBeNull();
    expect(state.persistedSessionSnapshot).toBe(false);
  });

  it('reset clears a populated store', () => {
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().reset();
    expect(useSessionStore.getState().me).toBeNull();
    expect(useSessionStore.getState().connection).toBe('idle');
  });

  it('persists the current session, player, GM instance, mode, and last route', () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');
    useSessionStore.getState().setGmInstance(gmInstance);
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());

    const saved = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}');
    expect(saved.state).toMatchObject({
      session,
      me: player,
      gmInstance,
      mode: 'console',
      lastRoute: '/console',
    });
    expect(saved.state).not.toHaveProperty('connection');
    expect(saved.state).not.toHaveProperty('persistedSessionSnapshot');
  });

  it.each([false, true])('does not persist private navigation state from a previous UID (own ship: %s)', async (hasOwn) => {
    const own = {
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '0000',
      knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      navigationLogs: [], pursuitDistance: 0, revision: 1,
    };
    const privateSession = {
      ...session,
      voyage33Movement: {
        id: 'voyage-33-0' as const, coordinate: '8378', revision: 4,
        jumpState: { lastJumpTurn: 2 },
      },
      ...(hasOwn ? { playerDiscovery: own } : {}),
      organiserSystems: { 'system-17': '8378' },
      organiserSites: { '8378': { code: 'J', name: 'Private site', candidate: false, summary: 'Secret' } },
      organiserSystemHistory: {}, pursuitDistances: { dione: 6 },
      pursuitGroups: { 'fleet-2': 7 }, shipFleetGroupIds: { dione: 'fleet-2' },
      // #620 review-2 S3: every part's pursuit receipt is facilitator-only.
      pursuitPartReceipts: { 'fleet-2': {
        cause: 'cycle' as const, scoreBefore: 4, scoreAfter: 6, distanceBefore: 2, distanceAfter: 2, cycleRise: 2 as const,
      } },
      shipGalacticCoordinates: { aegis: '0000', dione: '8378' },
      shipNavigationLogs: { aegis: [], dione: [] },
      candidatePlanCheckpoint: { cycle: 6 as const, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z' },
      currentGroupCandidateReveals: {
        groupId: 'fleet-1', revision: 4,
        candidateReveals: [{ code: 'N' as const, title: 'Ancient Jump Ring' }],
      },
    };
    useSessionStore.getState().setIdentity(privateSession, { ...player, uid: 'previous-uid', role: 'player' });
    const assertNoPrivateNavigation = (value: GameSession) => {
      for (const key of [
        'playerDiscovery', 'shipGalacticCoordinates', 'shipNavigationLogs', 'organiserSystems',
        'organiserSites', 'organiserSystemHistory', 'pursuitDistances', 'pursuitGroups', 'pursuitPartReceipts',
        'shipFleetGroupIds', 'candidatePlanCheckpoint', 'currentGroupCandidateReveals', 'voyage33Movement',
      ]) {
        expect(value).not.toHaveProperty(key);
      }
      expect(JSON.stringify(value)).not.toContain('8378');
      expect(JSON.stringify(value)).not.toContain('Ancient Jump Ring');
    };
    // Rehydration happens synchronously before AppRuntime asks Firebase to
    // resume the cached identity. Do not persist the previous UID's private
    // chart while that later authority check is pending.
    assertNoPrivateNavigation(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state.session);
    expect(useSessionStore.getState().session?.playerDiscovery).toEqual(hasOwn ? own : undefined);
    expect(useSessionStore.getState().session?.organiserSystems).toEqual(privateSession.organiserSystems);

    // A legacy cache created before the privacy boundary must be stripped too.
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ version: 1, state: {
      session: privateSession,
      me: { ...player, uid: 'previous-uid', role: 'player' },
      gmInstance: null,
      mode: 'console',
      lastRoute: '/console',
    } }));
    await useSessionStore.persist.rehydrate();
    assertNoPrivateNavigation(useSessionStore.getState().session!);
  });

  it.each(['setIdentity', 'setMe'] as const)(
    'does not hand a facilitator\'s queued private notes to a different account (%s)',
    async (entryPoint) => {
      const facilitator: Player = { ...player, uid: 'facilitator-uid', role: 'gm' };
      const createdAt = new Date().toISOString();
      const store = useSessionStore.getState();
      store.setIdentity(session, facilitator);
      // Offline facilitator commands are persisted for replay after a reload.
      store.enqueueCommand({ id: 'note', kind: 'setFacilitatorCensusNote', createdAt, payload: {
        sessionId: 's1', instanceId: 'instance-1', requestId: 'note-request', expectedRevision: 3,
        targetUid: 'suspect-uid', note: 'PRIVATE CENSUS NOTE BODY' } });
      store.enqueueCommand({ id: 'cult', kind: 'deliverWolfCultIntelligence', createdAt, payload: {
        sessionId: 's1', instanceId: 'instance-1', requestId: 'cult-request', expectedRevision: 1,
        fortressCoordinate: '8378', suppliesCoordinate: '1413', agentUid: 'WOLF-AGENT-UID', codeWord: 'PRIVATE-CODE-WORD' } });
      await useSessionStore.persist.rehydrate();

      // The same account reconnecting keeps its own queue for replay.
      useSessionStore.getState().setIdentity(session, facilitator);
      expect(useSessionStore.getState().pendingCommands.map((command) => command.id)).toEqual(['note', 'cult']);

      // A different Firebase account on this browser, without a disconnect.
      const other: Player = { ...player, uid: 'other-account', role: 'player' };
      if (entryPoint === 'setIdentity') useSessionStore.getState().setIdentity(session, other);
      else useSessionStore.getState().setMe(other);

      const leaked = ['PRIVATE CENSUS NOTE BODY', 'WOLF-AGENT-UID', 'PRIVATE-CODE-WORD'];
      const memory = JSON.stringify(useSessionStore.getState().pendingCommands);
      const stored = localStorage.getItem(SESSION_STORAGE_KEY) ?? '';
      for (const value of leaked) {
        expect(memory).not.toContain(value);
        expect(stored).not.toContain(value);
      }
    },
  );

  it.each(['setIdentity', 'setMe'] as const)(
    'keeps the same account\'s queued commands for server re-authorization when its role assignment changes (%s)',
    (entryPoint) => {
      const scientist: Player = { ...player, assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist' };
      const store = useSessionStore.getState();
      store.setIdentity(session, scientist);
      store.enqueueCommand({ id: 'grievance', kind: 'submitCivilUnrestGrievance', createdAt: new Date().toISOString(),
        queuedWithServerAuthority: true, payload: { sessionId: 's1', requestId: 'grievance-request', crisisId: 'unrest-1',
          expectedCrisisRevision: 2, expectedGrievanceRevision: 0, affectedShipId: 'shepherd',
          visibility: 'private', text: 'Rations are short.' } });

      // The facilitator reassigns the same member; the replay is the server's to authorize or refuse.
      const reassigned: Player = { ...scientist, activeConsoleRoleId: null, replacementRoleId: 'rosal-militia-leader' };
      if (entryPoint === 'setIdentity') useSessionStore.getState().setIdentity(session, reassigned);
      else useSessionStore.getState().setMe(reassigned);

      expect(useSessionStore.getState().pendingCommands.map((command) => command.id)).toEqual(['grievance']);
    },
  );

  it('accepts Voyage movement only through the fresh GM projection setter and clears it on claim loss', () => {
    const movement = {
      id: 'voyage-33-0' as const, coordinate: '1413', revision: 4,
      jumpState: { lastJumpTurn: 2 },
    };
    const forgedHeader = { ...session, voyage33Movement: {
      ...movement, coordinate: '0000',
    } };
    useSessionStore.getState().setIdentity(forgedHeader, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance(gmInstance);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');

    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);

    useSessionStore.getState().setVoyage33MovementProjection(movement, true);
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement);
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);

    // A routine public header refresh cannot replace the GM-owned coordinate.
    useSessionStore.getState().setSession(forgedHeader);
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement);

    useSessionStore.getState().setGmInstance(null);
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);

    // An authenticated, complete GM projection with no movement is a real
    // empty state and can enable the initial dock after claim is current again.
    useSessionStore.getState().setGmInstance(gmInstance);
    useSessionStore.getState().setVoyage33MovementProjection(undefined, true);
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);
  });

  it('clears private Voyage movement when the current GM instance loses its claim', () => {
    useSessionStore.getState().setIdentity({
      ...session,
      voyage33Movement: {
        id: 'voyage-33-0', coordinate: '8378', revision: 4, jumpState: { lastJumpTurn: 2 },
      },
    }, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance(gmInstance);

    useSessionStore.getState().setGmInstance(null);

    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
  });

  it('persists GM login status without persisting the password', () => {
    const authenticatedAt = Date.parse('2026-01-01T00:00:00.000Z');
    useSessionStore.getState().setGmAccessAuthenticatedAt(authenticatedAt);

    expect(selectGmAccessAuthenticated(useSessionStore.getState(), authenticatedAt)).toBe(true);
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state)
      .toMatchObject({ gmAccessAuthenticatedAt: authenticatedAt });
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state)
      .not.toHaveProperty('gmAccessPassword');

    useSessionStore.getState().clearGmAccess();
    expect(useSessionStore.getState().gmAccessAuthenticatedAt).toBeNull();
    expect(selectGmAccessAuthenticated(useSessionStore.getState(), authenticatedAt)).toBe(false);
  });

  it('expires GM login after the safety timeout', () => {
    const authenticatedAt = Date.parse('2026-01-01T00:00:00.000Z');
    useSessionStore.getState().setGmAccessAuthenticatedAt(authenticatedAt);

    expect(selectGmAccessAuthenticated(
      useSessionStore.getState(), authenticatedAt + GM_ACCESS_TIMEOUT_MS - 1,
    )).toBe(true);
    expect(selectGmAccessAuthenticated(
      useSessionStore.getState(), authenticatedAt + GM_ACCESS_TIMEOUT_MS,
    )).toBe(false);
  });

  it('keeps a GM-only transmission replay local and ephemeral', () => {
    useSessionStore.getState().setTurnStartReplay({
      sessionId: 's1',
      turn: 1,
      survivorPopulation: 242_500,
      token: 1,
    });

    expect(useSessionStore.getState().turnStartReplay).toEqual({
      sessionId: 's1',
      turn: 1,
      survivorPopulation: 242_500,
      token: 1,
    });
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state)
      .not.toHaveProperty('turnStartReplay');
  });

  it('rehydrates a saved session as soon as the store is reopened', async () => {
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        state: {
          session,
          me: player,
          gmInstance,
          mode: 'console',
          lastRoute: '/console',
          connection: 'live',
          sessionSnapshotFreshness: 'server',
        },
        version: 1,
      }),
    );

    await useSessionStore.persist.rehydrate();

    expect(useSessionStore.getState()).toMatchObject({
      session,
      me: player,
      gmInstance,
      mode: 'console',
      lastRoute: '/console',
      sessionSnapshotFreshness: 'cache',
      persistedSessionSnapshot: true,
    });
    expect(useSessionStore.getState().connection).toBe('idle');

    useSessionStore.getState().setSessionSnapshotFreshness('server');
    expect(useSessionStore.getState().persistedSessionSnapshot).toBe(false);
  });

  it('disconnect is idempotent and removes all persisted session state', () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');
    useSessionStore.getState().setGmInstance(gmInstance);
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());

    useSessionStore.getState().disconnect();
    useSessionStore.getState().disconnect();

    expect(useSessionStore.getState()).toMatchObject({
      session: null,
      me: null,
      gmInstance: null,
      seats: [],
      mode: null,
      lastRoute: null,
      gmAccessAuthenticatedAt: expect.any(Number),
    });
    const saved = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}');
    expect(saved.state).toMatchObject({
      session: null,
      me: null,
      gmInstance: null,
      mode: null,
      lastRoute: null,
      gmAccessAuthenticatedAt: expect.any(Number),
    });
  });

  it('persists offline commands until reconnect and removes them after delivery', () => {
    const command = {
      id: 'command-1',
      kind: 'kickGmInstance' as const,
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2' },
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    useSessionStore.getState().enqueueCommand(command);
    expect(useSessionStore.getState().pendingCommands).toEqual([command]);
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state.pendingCommands)
      .toEqual([command]);

    useSessionStore.getState().removeCommand('command-1');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it('does not persist a GM claim in the browser outbox', () => {
    const command = {
      id: 'gm-command-1',
      kind: 'claimGmInstance' as const,
      payload: {
        sessionId: 's1', instanceId: 'instance-1', name: 'Bridge',
        deviceLabel: 'Browser',
      },
      createdAt: new Date().toISOString(),
    };

    useSessionStore.getState().enqueueCommand(command);

    expect(useSessionStore.getState().pendingCommands).toEqual([command]);
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state.pendingCommands)
      .toEqual([]);
  });

  it('keeps communication errors ephemeral rather than persisting them', () => {
    useSessionStore.getState().setCommunicationError({ code: 'aborted', message: 'Conflict.' });

    expect(useSessionStore.getState().communicationError).toEqual({
      code: 'aborted', message: 'Conflict.',
    });
    const saved = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}');
    expect(saved.state).not.toHaveProperty('communicationError');
  });

  it('selectIsGm only matches a local GM instance for the current session', () => {
    useSessionStore.getState().setIdentity(session, { ...player, role: 'gm' });
    expect(selectIsGm(useSessionStore.getState())).toBe(false);
    useSessionStore.getState().setGmInstance(gmInstance);
    expect(selectIsGm(useSessionStore.getState())).toBe(true);
    useSessionStore.getState().setMe(player);
    expect(selectIsGm(useSessionStore.getState())).toBe(false);
    useSessionStore.getState().setMe({ ...player, role: 'gm' });
    useSessionStore.getState().setSession({ ...session, id: 's2' });
    expect(selectIsGm(useSessionStore.getState())).toBe(false);
  });
});

describe('selectConnectionStatus', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  it('is red before Firebase has ever connected', () => {
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('red');
  });

  it('is red while the connection is still being established', () => {
    useSessionStore.getState().setConnection('connecting');
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('red');
  });

  it('is red when Firebase is offline', () => {
    useSessionStore.getState().setConnection('offline');
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('red');
  });

  it('is red when Firebase drops even though a session is still loaded', () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setConnection('offline');
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('red');
  });

  it('is yellow when Firebase is live but no session has been joined', () => {
    useSessionStore.getState().setConnection('live');
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('yellow');
  });

  it('stays yellow for an incomplete cached session without its player', () => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSession(session);
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('yellow');
  });

  it('is green when Firebase is live and a complete session is joined', () => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    expect(selectConnectionStatus(useSessionStore.getState())).toBe('green');
  });
});


it('avoids rewriting the session snapshot for unchanged heartbeat and route state', () => {
  const store = useSessionStore.getState();
  store.setIdentity(session, player);
  store.setLastRoute('/console');
  store.setConnection('live');
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  const updates = vi.fn();
  const unsubscribe = useSessionStore.subscribe(updates);
  try {
    for (let i = 0; i < 100; i += 1) {
      store.setMe({ ...player });
      store.setLastRoute('/console');
      store.setConnection('live');
    }
    expect(writes).not.toHaveBeenCalled();
    expect(updates).not.toHaveBeenCalled();
    store.setMe({ ...player, activeConsoleRoleId: 'aegis-commander' });
    store.setLastRoute('/roles');
    store.setConnection('offline');
    expect(updates).toHaveBeenCalledTimes(3);
    const saved = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}');
    expect(saved.state.me.activeConsoleRoleId).toBe('aegis-commander');
    expect(saved.state.lastRoute).toBe('/roles');
  } finally {
    unsubscribe();
    writes.mockRestore();
  }
});

it('hides a former role private card as soon as a live player projection loses that assignment', () => {
  const store = useSessionStore.getState();
  const assigned = { ...player, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' };
  store.setIdentity(session, assigned);
  store.setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });

  store.setMe({ ...assigned, assignedRoleId: null, activeConsoleRoleId: null, seatId: null });

  expect(useSessionStore.getState().privateLoyalty).toBeNull();
});

it('drops a stale private card when a reconnect reply changes the authorized role', () => {
  const store = useSessionStore.getState();
  const assigned = { ...player, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' };
  store.setIdentity(session, assigned);
  store.setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });

  store.setIdentity(session, { ...assigned, assignedRoleId: null, activeConsoleRoleId: null });

  expect(useSessionStore.getState().privateLoyalty).toBeNull();
});


it('remembers GM access for seven days without extending the live browser lease', () => {
  const stamp = Date.parse('2026-10-01T00:00:00.000Z');
  useSessionStore.getState().setGmAccessAuthenticatedAt(stamp);
  expect(GM_ACCESS_TIMEOUT_MS).toBe(7 * 24 * 60 * 60 * 1000);
  expect(selectGmAccessAuthenticated(useSessionStore.getState(), stamp + 6 * 24 * 60 * 60 * 1000)).toBe(true);
  expect(selectGmAccessAuthenticated(useSessionStore.getState(), stamp + 7 * 24 * 60 * 60 * 1000)).toBe(false);
  expect(selectGmAccessAuthenticated(useSessionStore.getState(), stamp - 1)).toBe(false);
  expect(useSessionStore.getState().gmInstance).toBeNull();
});

it('keeps GM recovery pending local and clears it on identity reset', () => {
  useSessionStore.getState().setGmRecoveryPending(true);
  expect(useSessionStore.getState().gmRecoveryPending).toBe(true);
  expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state)
    .not.toHaveProperty('gmRecoveryPending');
  useSessionStore.getState().reset();
  expect(useSessionStore.getState().gmRecoveryPending).toBe(false);
});

/**
 * 0.6.4 lane 3 risk review S1 and N6: runtime state is never restored from the stored session. A resume rate-limit
 * hold written into storage by hand (devtools, an extension) would otherwise hold every automatic resume for that page
 * life with a year-long countdown, and a null entry in the stored queue would break every sign-out.
 */
describe('a reload restores no hand-written runtime state (#692 #672)', () => {
  async function reloadWith(edit: (stored: { state: Record<string, unknown> }) => void) {
    useSessionStore.getState().setIdentity(session, player);
    const stored = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}');
    edit(stored);
    const tampered = JSON.stringify(stored);
    useSessionStore.getState().reset();
    localStorage.setItem(SESSION_STORAGE_KEY, tampered);
    await useSessionStore.persist.rehydrate();
  }

  it('does not restore a resume rate-limit hold', async () => {
    await reloadWith((stored) => {
      expect(stored.state.resumeRateLimitHold).toBeUndefined();
      stored.state.resumeRateLimitHold = { sessionId: 's1', uid: 'u1', retryAtMs: Date.now() + 365 * 86_400_000,
        requestGeneration: Number.MAX_SAFE_INTEGER };
    });
    expect(useSessionStore.getState().resumeRateLimitHold).toBeNull();
    expect(useSessionStore.getState().session?.id).toBe('s1');
  });

  it('keeps only object entries of the stored queue', async () => {
    const queued = { id: 'logout-1', kind: 'logoutGmAccess', payload: { sessionId: null, instanceId: null },
      createdAt: '2026-01-01T00:00:00.000Z' };
    await reloadWith((stored) => { stored.state.pendingCommands = [null, 'text', 7, queued]; });
    expect(useSessionStore.getState().pendingCommands).toEqual([queued]);
  });

  // Round 2c (risk review R2-S2b): a stored queue that is not an array restores as the runtime queue, and the store
  // can still be written afterwards (a restored string once broke every later write in partialize).
  it.each([['a string', 'text'], ['an object', {}], ['a number', 7], ['null', null]])(
    'restores a stored queue that is %s as the runtime queue, and later writes still persist', async (_, queue) => {
      await reloadWith((stored) => { stored.state.pendingCommands = queue; });
      expect(useSessionStore.getState().pendingCommands).toEqual([]);
      const queued = { id: 'logout-2', kind: 'logoutGmAccess' as const, payload: { sessionId: 's1', instanceId: null },
        createdAt: '2026-01-01T00:00:00.000Z' };
      useSessionStore.getState().enqueueCommand(queued as never);
      expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) ?? '{}').state.pendingCommands).toEqual([queued]);
    });
});
