import { expect, it } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import { awayMissionHandId } from './awayMissionCards';
import { missionDeck, missionDeckStateFromCards } from './missionDeck';
import { missionCardForCode } from './missionCards';
import { nextMissionCraftCommitments } from './missionCraftCommitment';
import { createAwayMissionLifecycleCallables } from './awayMissionLifecycleCallable';

type Fields = Record<string, unknown>;
type Write = Readonly<{ kind: 'set' | 'create' | 'update'; path: string; data: Fields }>;
type Transaction = {
  get(ref: { readonly path: string }): Promise<{
    readonly exists: boolean;
    readonly id: string;
    get(field: string): unknown;
    data(): Fields | undefined;
  }>;
  set(ref: { readonly path: string }, data: Fields): void;
  create(ref: { readonly path: string }, data: Fields): void;
  update(ref: { readonly path: string }, data: Fields): void;
};

const SESSION_ID = 'session-1';
const OPPORTUNITY_ID = 'arrival-fleet-1-A-1234-cycle-3';
const MISSION_ID = `mission-${OPPORTUNITY_ID}`;
const ALICE_CARD = 'A♥';
const BOB_CARD = '4♥';
const EXTRA_CARD = '10♦';

function pathSet(target: Fields, dottedPath: string, value: unknown): void {
  const parts = dottedPath.split('.');
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    cursor[part] = { ...((cursor[part] as Fields | undefined) ?? {}) };
    cursor = cursor[part] as Fields;
  }
  cursor[parts[parts.length - 1]!] = structuredClone(value);
}

class FakeStore {
  readonly records = new Map<string, Fields>();
  readonly committedWrites: Write[] = [];
  retryCallbacks = 0;
  loseNextAcknowledgement = false;

  doc(path: string) {
    return { path, id: path.split('/').at(-1) ?? '' };
  }

  async runTransaction<T>(work: (transaction: unknown) => Promise<T>): Promise<T> {
    let result!: T;
    let stagedWrites: Write[] = [];
    const tx: Transaction = {
      get: async (ref) => {
        const value = this.records.get(ref.path);
        return {
          exists: value !== undefined,
          id: ref.path.split('/').at(-1) ?? '',
          get: (field) => value?.[field],
          data: () => value === undefined ? undefined : structuredClone(value),
        };
      },
      set: (ref, data) => stagedWrites.push({ kind: 'set', path: ref.path, data: structuredClone(data) }),
      create: (ref, data) => stagedWrites.push({ kind: 'create', path: ref.path, data: structuredClone(data) }),
      update: (ref, data) => stagedWrites.push({ kind: 'update', path: ref.path, data: structuredClone(data) }),
    };

    const retryCount = this.retryCallbacks;
    this.retryCallbacks = 0;
    for (let attempt = 0; attempt <= retryCount; attempt += 1) {
      stagedWrites = [];
      result = await work(tx);
    }

    const next = new Map([...this.records].map(([path, value]) => [path, structuredClone(value)]));
    for (const write of stagedWrites) {
      if (write.kind === 'create' && next.has(write.path)) throw new Error(`Document already exists: ${write.path}`);
      if (write.kind === 'update') {
        const current = structuredClone(next.get(write.path) ?? {});
        for (const [key, value] of Object.entries(write.data)) pathSet(current, key, value);
        next.set(write.path, current);
      } else {
        next.set(write.path, structuredClone(write.data));
      }
    }
    this.records.clear();
    next.forEach((value, path) => this.records.set(path, value));
    this.committedWrites.push(...stagedWrites);

    if (this.loseNextAcknowledgement) {
      this.loseNextAcknowledgement = false;
      throw new Error('simulated lost acknowledgement after transaction commit');
    }
    return result;
  }
}

function paths(missionId = MISSION_ID) {
  return {
    session: `sessions/${SESSION_ID}`,
    mission: `sessions/${SESSION_ID}/serverState/awayMissions/instances/${missionId}`,
    deck: `sessions/${SESSION_ID}/serverState/missionDeck`,
    start: `sessions/${SESSION_ID}/missionStartSnapshots/${OPPORTUNITY_ID}`,
    aliceHand: `sessions/${SESSION_ID}/awayMissionHands/${awayMissionHandId(missionId, 'alice')}`,
    bobHand: `sessions/${SESSION_ID}/awayMissionHands/${awayMissionHandId(missionId, 'bob')}`,
    alicePointer: `sessions/${SESSION_ID}/awayMissionHandPointers/${awayMissionHandId(missionId, 'alice')}`,
    bobPointer: `sessions/${SESSION_ID}/awayMissionHandPointers/${awayMissionHandId(missionId, 'bob')}`,
    alicePlayer: `sessions/${SESSION_ID}/players/alice`,
    bobPlayer: `sessions/${SESSION_ID}/players/bob`,
    gmPlayer: `sessions/${SESSION_ID}/players/gm`,
    gmInstance: `sessions/${SESSION_ID}/gmInstances/gm-instance`,
  };
}

function seededStore(options: { readonly warrior?: boolean; readonly siteCode?: string } = {}): FakeStore {
  const store = new FakeStore();
  const p = paths();
  const allCards = missionDeck();
  const firstIds = [ALICE_CARD, BOB_CARD, EXTRA_CARD, 'A♦'];
  const firstCards = firstIds.map((id) => allCards.find((card) => card.id === id)!);
  const firstSet = new Set(firstIds);
  const deckState = missionDeckStateFromCards([
    ...firstCards,
    ...allCards.filter(({ id }) => !firstSet.has(id)),
  ]);
  const participants = [
    { uid: 'alice', roleId: 'wing-commander' },
    { uid: 'bob', roleId: options.warrior ? 'warrior-captain' : 'capybara-small-captain' },
  ];
  const participantCrafts = [
    { participantUid: 'alice', craftIds: ['starlight'] },
    { participantUid: 'bob', craftIds: [options.warrior ? 'warrior' : 'capybara-small'] },
  ];
  const initialCards = [ALICE_CARD, BOB_CARD];
  const mission = {
    schemaVersion: 1,
    phase: 'awaiting-card-selection',
    revision: 0,
    discardedParticipantUids: [],
    discardedCardIds: [],
    missionId: MISSION_ID,
    requestId: 'mission-start-1',
    actorUid: 'gm',
    groupId: 'fleet-1',
    opportunityId: OPPORTUNITY_ID,
    chart: 'A',
    coordinate: '1234',
    siteCode: options.siteCode ?? 'K',
    sourceCycle: 3,
    missionLeaderUid: 'alice',
    missionLeaderRoleId: 'wing-commander',
    participantSnapshots: participants,
    participantCrafts,
    availableCarrierCraftIds: ['starlight'],
    handIds: participants.map(({ uid }) => awayMissionHandId(MISSION_ID, uid)),
    cardIds: initialCards,
    dealtFrom: 0,
    dealtThrough: 2,
  };
  store.records.set(p.session, {
    phase: 'active',
    currentTurn: 3,
    turnPhase: { phase: 'coordination', turn: 3, phaseRevision: 7 },
  });
  store.records.set(p.deck, { ...deckState, dealtCount: 2 });
  store.records.set(p.mission, mission);
  store.records.set(p.start, {
    type: 'away-mission-start-snapshot',
    schemaVersion: 1,
    sessionId: SESSION_ID,
    requestId: 'mission-start-1',
    opportunityId: OPPORTUNITY_ID,
    missionId: MISSION_ID,
    groupId: 'fleet-1',
    chart: 'A',
    coordinate: '1234',
    siteCode: options.siteCode ?? 'K',
    sourceCycle: 3,
    missionLeader: { uid: 'alice', roleId: 'wing-commander' },
    stateDelta: { missionDeckDealtCountBefore: 0, missionDeckDealtCountAfter: 2 },
    revisions: { missionDeck: { before: 0, after: 2 } },
    inputs: {
      availableCarrierCraftIds: ['starlight'],
      participantSnapshots: participants,
      participantCrafts,
      missionLeaderUid: 'alice',
    },
  });
  participants.forEach((participant, index) => {
    const handId = awayMissionHandId(MISSION_ID, participant.uid);
    const card = allCards.find(({ id }) => id === initialCards[index])!;
    store.records.set(`sessions/${SESSION_ID}/awayMissionHands/${handId}`, {
      type: 'away-mission-hand',
      sessionId: SESSION_ID,
      handId,
      missionId: MISSION_ID,
      participantUid: participant.uid,
      cardId: card.id,
      rank: card.rank,
      suit: card.suit,
      value: card.value,
    });
    store.records.set(`sessions/${SESSION_ID}/awayMissionHandPointers/${handId}`, {
      type: 'away-mission-hand-pointer',
      sessionId: SESSION_ID,
      participantUid: participant.uid,
      missionId: MISSION_ID,
      handId,
      groupId: 'fleet-1',
      chart: 'A',
      coordinate: '1234',
      siteCode: options.siteCode ?? 'K',
      sourceCycle: 3,
      participantCount: 2,
      missionLeaderUid: 'alice',
      missionLeaderRoleId: 'wing-commander',
      phase: 'awaiting-card-selection',
      revision: 0,
      discarded: false,
    });
    store.records.set(`sessions/${SESSION_ID}/players/${participant.uid}`, {
      role: 'player',
      connected: true,
      assignedRoleId: participant.roleId,
    });
  });
  store.records.set(p.gmPlayer, { role: 'gm', connected: true });
  store.records.set(p.gmInstance, { uid: 'gm', connected: true, active: true });
  return store;
}

function dependencies(store: FakeStore, options: { readonly d6?: number; readonly prepareRewardDelivery?: (context: unknown) => Promise<() => void>; readonly prepareExplorationApplication?: (context: unknown) => Promise<() => void> } = {}) {
  let randomCalls = 0;
  let d6Calls = 0;
  const db = store;
  const callables = createAwayMissionLifecycleCallables({
    db,
    commandMarkers: {
      read: (transaction, sessionId, requestId) =>
        (transaction as Transaction).get(db.doc(`sessions/${sessionId}/commandReceipts/${requestId}`)),
      create: (transaction, fingerprint, result) => {
        (transaction as Transaction).create(
          db.doc(`sessions/${SESSION_ID}/commandReceipts/${fingerprint.requestId}`),
          { fingerprint, result, createdAt: 'server-time' },
        );
      },
    },
    serverTimestamp: () => 'server-time',
    listAwayMissionIds: async (_tx: unknown, sessionId: string) => {
      const prefix = `sessions/${sessionId}/serverState/awayMissions/instances/`;
      return [...store.records.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length));
    },
    requireActiveGm: async (tx: unknown, sessionId: string, actorUid: string, instanceId: string) => {
      const transaction = tx as Transaction;
      const player = await transaction.get(db.doc(`sessions/${sessionId}/players/${actorUid}`));
      const instance = await transaction.get(db.doc(`sessions/${sessionId}/gmInstances/${instanceId}`));
      if (!player.exists || player.get('role') !== 'gm' || player.get('connected') !== true ||
          !instance.exists || instance.get('uid') !== actorUid || instance.get('active') !== true) {
        throw new HttpsError('permission-denied', 'An active facilitator instance is required.');
      }
    },
    deriveParticipantCrafts: async ({ participantSnapshots, participantCrafts }) => participantCrafts ??
      participantSnapshots.map(({ uid, roleId }) => ({
        participantUid: uid,
        craftIds: roleId === 'wing-commander' ? ['starlight'] :
          roleId === 'warrior-captain' ? ['warrior'] : [],
      })),
    prepareCraftCommitments: async ({ transaction, session, nextRecord }) => {
      const commitments = nextMissionCraftCommitments(session.get('missionCraftCommitments'), {
        missionId: nextRecord.lifecycle.missionId, sourceCycle: nextRecord.sourceCycle,
        status: nextRecord.status, participantCrafts: nextRecord.participantCrafts,
      });
      if (!commitments) throw new Error('Invalid mission craft commitment.');
      return () => (transaction as Transaction).update(store.doc(paths().session), { missionCraftCommitments: commitments });
    },
    prepareExplorationApplication: options.prepareExplorationApplication ?? (async () => () => undefined),
    prepareRewardDelivery: options.prepareRewardDelivery ?? (async () => () => undefined),
    deriveContext: async ({ session }) => {
      const turnPhase = session.get('turnPhase') as Fields | undefined;
      return {
        currentCycle: session.get('currentTurn') as number,
        teamPhase: turnPhase?.phase === 'team',
        legalDropOffShipIds: ['aegis'],
        bonusSources: [],
      };
    },
    randomIndex: (upperBound: number) => {
      randomCalls += 1;
      return upperBound - 1;
    },
    rollD6: () => {
      d6Calls += 1;
      return options.d6 ?? 6;
    },
  });
  return { ...callables, get randomCalls() { return randomCalls; }, get d6Calls() { return d6Calls; } };
}

const commandRequest = (uid: string, data: Fields): { auth: { uid: string }; data: Fields } => ({ auth: { uid }, data: { sessionId: SESSION_ID, missionId: MISSION_ID, ...data } });

function currentRevision(store: FakeStore): number {
  return store.records.get(paths().mission)?.revision as number;
}

it('bootstraps only from the exact P403 record, atomically projects a participant-safe state, and returns only the caller’s hand', async () => {
  const store = seededStore();
  const { commitAwayMissionLifecycleCommand } = dependencies(store);

  const reply = await commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'request-bob-1', expectedRevision: 0, count: 1,
  }));

  expect(reply).toMatchObject({
    status: 'committed',
    sessionId: SESSION_ID,
    missionId: MISSION_ID,
    requestId: 'request-bob-1',
    revision: 1,
    publicState: { missionId: MISSION_ID, phase: 'awaiting-card-selection', requestCounts: [] },
    privateState: { missionId: MISSION_ID, participantUid: 'bob', cards: [{ id: BOB_CARD, value: 4, status: 'remaining' }] },
  });
  expect(JSON.stringify(reply)).not.toContain(ALICE_CARD);
  expect(JSON.stringify(reply.publicState)).not.toMatch(/cardId|value|choices|secretD6Rolls/);
  expect(store.records.get(paths().mission)?.lifecycleRecord).toMatchObject({
    sessionId: SESSION_ID,
    groupId: 'fleet-1',
    revision: 1,
    participantCrafts: [
      { participantUid: 'alice', craftIds: ['starlight'] },
      { participantUid: 'bob', craftIds: ['capybara-small'] },
    ],
    lifecycle: { requestsByParticipant: [{ participantUid: 'bob', count: 1 }] },
  });
  expect(store.records.get(`sessions/${SESSION_ID}/commandReceipts/request-bob-1`)).toMatchObject({
    fingerprint: {
      action: 'away-mission-lifecycle-command',
      sessionId: SESSION_ID,
      requestId: 'request-bob-1',
      actorUid: 'bob',
      instanceId: null,
      expectedRevision: 0,
    },
    result: { status: 'committed' },
  });
  expect(store.records.get(paths().bobHand)?.lifecyclePrivateState).toMatchObject({ participantUid: 'bob' });
  expect(store.records.get(paths().aliceHand)?.lifecyclePrivateState).toMatchObject({ participantUid: 'alice' });
  expect(store.records.get(paths().bobPointer)?.lifecyclePublicState).toMatchObject({
    missionId: MISSION_ID,
    revision: 1,
    requestCounts: [],
  });
  expect(store.records.get(paths().alicePointer)?.lifecyclePublicState).toMatchObject({
    requestCounts: [{ participantUid: 'bob', count: 1 }],
  });
  expect(JSON.stringify(store.records.get(paths().bobPointer)?.lifecyclePublicState)).not.toContain(ALICE_CARD);
  expect(JSON.stringify(store.records.get(paths().bobPointer)?.lifecyclePublicState)).not.toContain(BOB_CARD);
  expect(store.committedWrites.some(({ path }) => path === paths().mission)).toBe(true);
  expect(store.committedWrites.some(({ path }) => path === paths().bobHand)).toBe(true);
  expect(store.committedWrites.some(({ path }) => path === paths().aliceHand)).toBe(true);
  expect(store.committedWrites.some(({ path }) => path === paths().bobPointer)).toBe(true);
  expect(store.committedWrites.some(({ path }) => path === paths().alicePointer)).toBe(true);
  expect(store.records.get(paths().deck)?.dealtCount).toBe(2);
});

it('binds exact replays to both authenticated actor and unchanged command, and returns revision conflicts without writes', async () => {
  const store = seededStore();
  const { commitAwayMissionLifecycleCommand } = dependencies(store);
  const request = commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'shared-request-id', expectedRevision: 0, count: 1,
  });
  await commitAwayMissionLifecycleCommand(request);
  await expect(commitAwayMissionLifecycleCommand(request)).resolves.toMatchObject({
    status: 'replayed', revision: 1, privateState: { participantUid: 'bob' },
  });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('alice', {
    type: 'requestExtraCards', requestId: 'shared-request-id', expectedRevision: 0, count: 1,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'shared-request-id', expectedRevision: 1, count: 2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  const staleRequest = commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'stale-request-id', expectedRevision: 0, count: 1,
  });
  await expect(commitAwayMissionLifecycleCommand(staleRequest)).resolves.toMatchObject({
    status: 'stale', expectedRevision: 0, currentRevision: 1,
  });
  expect(store.records.get(`sessions/${SESSION_ID}/commandReceipts/stale-request-id`)).toMatchObject({
    fingerprint: { action: 'away-mission-lifecycle-command', actorUid: 'bob' },
    result: { status: 'stale' },
  });
  const writesAfterStale = store.committedWrites.length;
  await expect(commitAwayMissionLifecycleCommand(staleRequest)).resolves.toMatchObject({
    status: 'stale', expectedRevision: 0, currentRevision: 1,
  });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'stale-request-id', expectedRevision: 1, count: 2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(store.committedWrites).toHaveLength(writesAfterStale);
  expect(currentRevision(store)).toBe(1);
});

it('fails closed when a committed lifecycle record has lost its atomic event receipt', async () => {
  const store = seededStore();
  const { commitAwayMissionLifecycleCommand } = dependencies(store);
  const request = commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'lost-event-receipt', expectedRevision: 0, count: 1,
  });
  await commitAwayMissionLifecycleCommand(request);
  store.records.delete(`sessions/${SESSION_ID}/events/away-mission-lifecycle-lost-event-receipt`);

  await expect(commitAwayMissionLifecycleCommand(request)).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(currentRevision(store)).toBe(1);
  // The initial lifecycle write now also holds craft on the shared session ledger.
  expect(store.committedWrites).toHaveLength(8);
});

it('rejects nonparticipants, nonleaders, and requests without a live GM instance before writing', async () => {
  const store = seededStore();
  store.records.set(`sessions/${SESSION_ID}/players/eve`, { role: 'player', connected: true });
  const { commitAwayMissionLifecycleCommand } = dependencies(store);

  await expect(commitAwayMissionLifecycleCommand({
    auth: null,
    data: { sessionId: SESSION_ID, missionId: MISSION_ID, type: 'requestExtraCards', requestId: 'unauth', expectedRevision: 0, count: 1 },
  })).rejects.toMatchObject({ code: 'unauthenticated' });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('eve', {
    type: 'requestExtraCards', requestId: 'outsider', expectedRevision: 0, count: 1,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'distributeExtraCard', requestId: 'not-leader', expectedRevision: 0,
    participantUid: 'bob', opportunityId: 'K-1',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'openDiscards', requestId: 'not-gm', instanceId: 'gm-instance', expectedRevision: 0,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.committedWrites).toHaveLength(0);
});

it('rejects request identifiers already reserved by a different callable action', async () => {
  const store = seededStore();
  const requestId = 'belongs-to-other-action';
  store.records.set(`sessions/${SESSION_ID}/commandReceipts/${requestId}`, {
    fingerprint: {
      action: 'start-away-mission', sessionId: SESSION_ID, requestId, actorUid: 'bob',
      instanceId: 'gm-instance', expectedRevision: 0, payload: { missionId: MISSION_ID },
    },
    result: { status: 'committed' },
  });
  const { commitAwayMissionLifecycleCommand } = dependencies(store);

  await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId, expectedRevision: 0, count: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(store.committedWrites).toHaveLength(0);
});

it('executes every lifecycle command, keeps the deck cursor and projections atomic, and safely retries lost acknowledgements', async () => {
  const store = seededStore();
  const callables = dependencies(store);
  const commit = callables.commitAwayMissionLifecycleCommand;
  const send = (uid: string, type: string, fields: Fields = {}) => commit(commandRequest(uid, {
    type, requestId: `${type}-${currentRevision(store)}`, expectedRevision: currentRevision(store), ...fields,
    ...(['openDiscards', 'addFacilitatorCards', 'resolve'].includes(type) ? { instanceId: 'gm-instance' } : {}),
  }));

  await send('bob', 'requestExtraCards', { count: 1 });
  const distributed = await send('alice', 'distributeExtraCard', { participantUid: 'bob', opportunityId: 'K-1' });
  expect(distributed.status).toBe('committed');
  expect(distributed.privateState?.cards.map(({ id }) => id)).toEqual([ALICE_CARD]);
  expect(store.records.get(paths().deck)?.dealtCount).toBe(3);
  expect(store.records.get(paths().session)?.missionCraftCommitments).toMatchObject({ starlight: { missionId: MISSION_ID } });

  await send('gm', 'openDiscards');
  const aliceDiscard = await send('alice', 'discardCard', { cardId: ALICE_CARD });
  expect(aliceDiscard.privateState?.cards).toMatchObject([{ id: ALICE_CARD, status: 'discarded' }]);
  const bobDiscard = await send('bob', 'discardCard', { cardId: EXTRA_CARD });
  expect(bobDiscard.privateState?.cards).toEqual([
    expect.objectContaining({ id: BOB_CARD, status: 'remaining' }),
    expect.objectContaining({ id: EXTRA_CARD, status: 'discarded' }),
  ]);
  await send('alice', 'assignCards', { placements: [] });
  store.retryCallbacks = 1;
  store.loseNextAcknowledgement = true;
  const finalAssignment = commandRequest('bob', {
    type: 'assignCards', requestId: 'final-assignment-k', expectedRevision: currentRevision(store),
    placements: [{ cardId: BOB_CARD, opportunityId: 'K-1' }],
  });
  const beforeResolution = store.committedWrites.length;
  await expect(commit(finalAssignment)).rejects.toThrow('simulated lost acknowledgement');
  const writesAfterResolve = store.committedWrites.length;
  expect(store.records.get(paths().mission)?.lifecycleRecord).toMatchObject({ status: 'resolved' });
  expect(store.records.get(paths().deck)?.dealtCount).toBe(4);
  expect(store.records.get(paths().session)?.missionCraftCommitments).toMatchObject({
    starlight: { missionId: MISSION_ID, sourceCycle: 3 },
  });
  expect(callables.randomCalls).toBe(1);
  expect(callables.d6Calls).toBe(1);
  expect(store.committedWrites.slice(beforeResolution).map(({ path }) => path)).toEqual(expect.arrayContaining([
    paths().mission, paths().deck, paths().aliceHand, paths().bobHand,
    paths().alicePointer, paths().bobPointer,
  ]));
  // The secret d6 (X = 6) stays authoritative in the server-only record.
  expect((store.records.get(paths().mission)!.lifecycleRecord as Fields).outcomes).toEqual([
    expect.objectContaining({ opportunityId: 'K-1', difficulty: 30, criticalThreshold: 40 }),
  ]);
  for (let retry = 0; retry < 3; retry += 1) {
    const reply = await commit(finalAssignment);
    // Q3.2 (#270): 5X would reveal the facilitator's secret d6, so the exact
    // replay carries no K threshold (provisional fail-closed ruling).
    expect(reply).toMatchObject({ status: 'replayed', publicState: {
      status: 'resolved', outcomes: [expect.objectContaining({ opportunityId: 'K-1', difficulty: null, criticalThreshold: null })],
    } });
    expect(JSON.stringify(reply.publicState)).not.toMatch(/A♥|4♥|10♦|cardId|cardTotal|bonusBreakdown|secretD6Rolls/);
  }
  expect(callables.randomCalls).toBe(1);
  expect(callables.d6Calls).toBe(1);
  expect(store.committedWrites).toHaveLength(writesAfterResolve);
  expect(store.records.get(paths().session)?.missionCraftCommitments).toMatchObject({
    starlight: { missionId: MISSION_ID, sourceCycle: 3 },
  });
  const writesBeforeWrongLeaderDropoff = store.committedWrites.length;
  await expect(commit(commandRequest('bob', {
    type: 'dropOff', requestId: 'bob-dropoff', expectedRevision: currentRevision(store), shipId: 'aegis',
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.committedWrites).toHaveLength(writesBeforeWrongLeaderDropoff);
  await expect(send('alice', 'dropOff', { shipId: 'aegis' })).resolves.toMatchObject({
    status: 'committed', publicState: { status: 'complete', custody: { shipId: 'aegis' } },
  });
  expect(store.records.get(paths().session)?.missionCraftCommitments).toEqual({});
});

async function resolveSecretK(d6: number) {
  const store = seededStore();
  store.records.set(`sessions/${SESSION_ID}/players/eve`, { role: 'player', connected: true });
  const callables = dependencies(store, { d6 });
  const commit = callables.commitAwayMissionLifecycleCommand;
  const send = (uid: string, type: string, fields: Fields = {}) => commit(commandRequest(uid, {
    type, requestId: `${type}-${currentRevision(store)}-${uid}`, expectedRevision: currentRevision(store), ...fields,
    ...(uid === 'gm' ? { instanceId: 'gm-instance' } : {}),
  }));
  await send('bob', 'requestExtraCards', { count: 1 });
  await send('alice', 'distributeExtraCard', { participantUid: 'bob', opportunityId: 'K-1' });
  await send('gm', 'openDiscards');
  await send('alice', 'discardCard', { cardId: ALICE_CARD });
  await send('bob', 'discardCard', { cardId: BOB_CARD });
  await send('alice', 'assignCards', { placements: [] });
  const resolution = commandRequest('bob', {
    type: 'assignCards', requestId: 'secret-k-resolution', expectedRevision: currentRevision(store),
    placements: [{ cardId: EXTRA_CARD, opportunityId: 'K-1' }],
  });
  const resolved = await commit(resolution);
  expect(store.records.get(paths().mission)?.status).toBe('resolved');
  return { store, commit, send, resolution, resolved };
}

it.each([
  // Worked from the printed K card: difficulty 5X, critical 5X + 10; success gives 2X food, water, fuel
  // and X materials, plus 1 of each from the contributing Capybara's Bulk Haulage.
  [1, 5, 15, { food: 3, water: 3, fuel: 3, materials: 2 }],
  [6, 30, 40, {}],
] as const)('keeps a secret K d6 of %i out of every participant reply, pointer, replay and error', async (d6, difficulty, criticalThreshold, resources) => {
  const { store, commit, send, resolution, resolved } = await resolveSecretK(d6);
  const record = store.records.get(paths().mission)!.lifecycleRecord as Fields;
  expect(record.outcomes).toEqual([expect.objectContaining({ opportunityId: 'K-1', difficulty, criticalThreshold })]);
  expect(record.rewards).toEqual([expect.objectContaining({ opportunityId: 'K-1', resources })]);

  const redacted = [expect.objectContaining({ opportunityId: 'K-1', difficulty: null, criticalThreshold: null })];
  expect(resolved.publicState.outcomes).toEqual(redacted);
  // The fleet receives the printed reward, so its quantities stay on the member projection.
  expect(resolved.publicState.rewards).toEqual(record.rewards);
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    const pointerState = store.records.get(path)!.lifecyclePublicState as Fields;
    expect(pointerState.outcomes).toEqual(redacted);
    expect(JSON.stringify(pointerState)).not.toMatch(/secretD6|bonusBreakdown|cardTotal/);
  }
  for (const path of [paths().aliceHand, paths().bobHand]) {
    expect(JSON.stringify(store.records.get(path))).not.toMatch(/secretD6|difficulty|criticalThreshold/);
  }
  const event = store.records.get(`sessions/${SESSION_ID}/events/away-mission-lifecycle-${resolution.data.requestId}`);
  expect(JSON.stringify(event)).not.toMatch(/difficulty|criticalThreshold|secretD6|outcomes/);

  const writes = store.committedWrites.length;
  const replay = await commit(resolution);
  expect(replay).toEqual({ ...resolved, status: 'replayed' });
  expect(store.committedWrites).toHaveLength(writes);

  for (const wrongActor of ['alice', 'eve', 'gm']) {
    const denied = await commit({ ...resolution, auth: { uid: wrongActor } }).catch((error: unknown) => error);
    expect(denied).toMatchObject({ code: 'permission-denied' });
    expect(JSON.stringify(denied) + String((denied as Error).message)).not.toMatch(new RegExp(`\\b(${difficulty}|${criticalThreshold})\\b|secretD6`));
  }
  expect(store.committedWrites).toHaveLength(writes);

  const delivered = await send('alice', 'dropOff', { shipId: 'aegis' });
  expect(delivered.publicState).toMatchObject({ status: 'complete', outcomes: redacted });
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    expect((store.records.get(path)!.lifecyclePublicState as Fields).outcomes).toEqual(redacted);
  }
});

/** Restore the numeric K thresholds that pointers carried before the redaction deployed. */
function seedPreRedactionKPointers(store: FakeStore, override: Fields = {}): void {
  const record = store.records.get(paths().mission)!.lifecycleRecord as { outcomes: Fields[] };
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    const pointer = store.records.get(path)!;
    const state = pointer.lifecyclePublicState as { outcomes: Fields[] };
    store.records.set(path, { ...pointer, lifecyclePublicState: { ...state, outcomes: state.outcomes.map((outcome) => {
      const stored = record.outcomes.find(({ opportunityId }) => opportunityId === outcome.opportunityId)!;
      return { ...outcome, difficulty: stored.difficulty, criticalThreshold: stored.criticalThreshold, ...override };
    }) } });
  }
}

it('lets a K mission resolved before the redaction finish drop-off and replay without re-exposing its thresholds', async () => {
  const { store, commit, send, resolution, resolved } = await resolveSecretK(6);
  seedPreRedactionKPointers(store);
  const leak = /"difficulty":30|"criticalThreshold":40|secretD6/;
  const writes = store.committedWrites.length;

  const replay = await commit(resolution);
  expect(replay).toEqual({ ...resolved, status: 'replayed' });
  expect(store.committedWrites).toHaveLength(writes);

  const delivered = await send('alice', 'dropOff', { shipId: 'aegis' });
  expect(delivered.status).toBe('committed');
  expect(JSON.stringify(delivered)).not.toMatch(leak);
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    expect(store.records.get(path)!.lifecyclePublicState).toMatchObject({ status: 'complete',
      outcomes: [expect.objectContaining({ difficulty: null, criticalThreshold: null })] });
  }
  // Only the server-only mission record may keep 5X; every other write (pointers, hands, event, receipt) is redacted.
  for (const write of store.committedWrites.slice(writes).filter(({ path }) => path !== paths().mission)) {
    expect(JSON.stringify(write.data)).not.toMatch(leak);
  }
  expect((store.records.get(paths().mission)!.lifecycleRecord as { outcomes: Fields[] }).outcomes)
    .toEqual([expect.objectContaining({ difficulty: 30, criticalThreshold: 40 })]);
});

it('still rejects a pre-redaction K pointer whose thresholds disagree with the server record, without echoing them', async () => {
  const { store, send } = await resolveSecretK(6);
  seedPreRedactionKPointers(store, { difficulty: 25 });
  const writes = store.committedWrites.length;
  const denied = await send('alice', 'dropOff', { shipId: 'aegis' }).catch((error: unknown) => error);
  expect(denied).toMatchObject({ code: 'failed-precondition' });
  expect(JSON.stringify(denied) + String((denied as Error).message)).not.toMatch(/\b(25|30|40)\b/);
  expect(store.committedWrites).toHaveLength(writes);
});

it('keeps Warrior Reclamator choices and each participant’s cards private from every other command reply', async () => {
  const store = seededStore({ warrior: true, siteCode: 'D' });
  const { commitAwayMissionLifecycleCommand } = dependencies(store);
  const send = (uid: string, type: string, fields: Fields = {}) => commitAwayMissionLifecycleCommand(commandRequest(uid, {
    type,
    requestId: `${type}-${currentRevision(store)}-${uid}`,
    expectedRevision: currentRevision(store),
    ...fields,
    ...(['openDiscards'].includes(type) ? { instanceId: 'gm-instance' } : {}),
  }));

  await send('gm', 'openDiscards');
  const salvage = await send('bob', 'reclamatorSalvage', {
    opportunityId: 'D-1', choices: [{ cardId: BOB_CARD, resource: 'food' }],
  });
  expect(salvage.privateState).toMatchObject({
    participantUid: 'bob',
    reclamatorSalvage: { opportunityId: 'D-1', choices: [{ cardId: BOB_CARD, resource: 'food' }] },
  });
  expect(JSON.stringify(salvage.publicState)).not.toMatch(/4♥|choices|food|cardId/);
  expect(JSON.stringify(store.records.get(paths().bobPointer)?.lifecyclePublicState)).not.toMatch(/4♥|choices|food|cardId/);

  const aliceReply = await send('alice', 'discardCard', { cardId: ALICE_CARD });
  expect(aliceReply.privateState?.cards.map(({ id }) => id)).toEqual([ALICE_CARD]);
  expect(JSON.stringify(aliceReply)).not.toMatch(/4♥|choices|food/);
  expect(JSON.stringify(aliceReply)).not.toContain(BOB_CARD);
});

it('derives overrun from the current server phase and rejects forged authority or malformed commands', async () => {
  const store = seededStore();
  const session = store.records.get(paths().session)!;
  session.turnPhase = { phase: 'team', turn: 3, phaseRevision: 8 };
  store.records.set(paths().session, session);
  const { commitAwayMissionLifecycleCommand } = dependencies(store);

  const overrun = await commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'team-phase-request', expectedRevision: 0, count: 1,
  }));
  expect(overrun).toMatchObject({ status: 'committed', publicState: { overrun: true } });
  await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'forged-die', expectedRevision: 1, count: 1, secretD6Rolls: { 'K-1': 6 },
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(currentRevision(store)).toBe(1);
});

it('fails closed when any immutable P403 start, deck, initial hand, or pointer state is missing or inconsistent', async () => {
  const missingCases = [
    (store: FakeStore) => store.records.delete(paths().start),
    (store: FakeStore) => store.records.delete(paths().deck),
    (store: FakeStore) => store.records.delete(paths().aliceHand),
    (store: FakeStore) => store.records.delete(paths().bobPointer),
    (store: FakeStore) => { store.records.get(paths().mission)!.cardIds = [ALICE_CARD, ALICE_CARD]; },
    (store: FakeStore) => { store.records.get(paths().mission)!.cardIds = [ALICE_CARD, 'A♦']; },
    (store: FakeStore) => { store.records.get(paths().start)!.requestId = 'different-start'; },
    (store: FakeStore) => { store.records.get(paths().aliceHand)!.cardId = 'A♣'; },
    (store: FakeStore) => { store.records.get(paths().bobPointer)!.groupId = 'other-fleet'; },
  ];

  for (const breakState of missingCases) {
    const store = seededStore();
    breakState(store);
    const { commitAwayMissionLifecycleCommand } = dependencies(store);
    await expect(commitAwayMissionLifecycleCommand(commandRequest('bob', {
      type: 'requestExtraCards', requestId: 'closed-fail', expectedRevision: 0, count: 1,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.committedWrites).toHaveLength(0);
  }
});


it('commits destination rewards with custody atomically and never reapplies them after a lost acknowledgement', async () => {
  const store = seededStore({ warrior: true, siteCode: 'D' });
  let preparations = 0;
  const commit = dependencies(store, { prepareRewardDelivery: async (raw) => {
    preparations += 1;
    const context = raw as { transaction: Transaction; nextRecord: { specialRewards: unknown }; shipId: string };
    expect(context.shipId).toBe('aegis');
    expect(context.nextRecord.specialRewards).toMatchObject([{ resources: { food: 1, materials: 1 } }]);
    const destination = await context.transaction.get(store.doc(paths().session));
    const amount = destination.get('deliveredFood') as number | undefined;
    return () => context.transaction.update(store.doc(paths().session), { deliveredFood: (amount ?? 0) + 1 });
  } }).commitAwayMissionLifecycleCommand;
  const send = (uid: string, type: string, fields: Fields = {}) => commit(commandRequest(uid, {
    type, requestId: `${type}-${uid}`, expectedRevision: currentRevision(store), ...fields,
    ...(uid === 'gm' ? { instanceId: 'gm-instance' } : {}),
  }));
  await send('gm', 'openDiscards');
  await send('alice', 'discardCard', { cardId: ALICE_CARD });
  await send('bob', 'reclamatorSalvage', { opportunityId: 'D-1', choices: [{ cardId: BOB_CARD, resource: 'food' }] });
  await send('alice', 'assignCards', { placements: [] });
  // Reclamator's whole-hand discard already commits its assignment.
  const request = commandRequest('alice', {
    type: 'dropOff', requestId: 'deliver-once', expectedRevision: currentRevision(store), shipId: 'aegis',
  });
  store.retryCallbacks = 1;
  store.loseNextAcknowledgement = true;
  await expect(commit(request)).rejects.toThrow('simulated lost acknowledgement');
  expect(store.records.get(paths().session)?.deliveredFood).toBe(1);
  expect(store.records.get(paths().mission)?.status).toBe('complete');
  const writes = store.committedWrites.length;
  await expect(commit(request)).resolves.toMatchObject({ status: 'replayed' });
  expect(preparations).toBe(2);
  expect(store.records.get(paths().session)?.deliveredFood).toBe(1);
  expect(store.committedWrites).toHaveLength(writes);
});

it('binds exploration to the successful mission, current GM lease and one atomic recovery receipt', async () => {
  const store = seededStore({ siteCode: 'D' });
  let applications = 0;
  const commit = dependencies(store, { prepareExplorationApplication: async (raw) => {
    const context = raw as { transaction: Transaction; targetCoordinates: readonly string[]; opportunityId: string };
    expect(context.targetCoordinates).toEqual(['4454', '5143']);
    expect(context.opportunityId).toBe('D-3');
    return () => {
      applications += 1;
      context.transaction.update(store.doc(paths().session), { appliedKnowledge: ['alice', 'bob'] });
    };
  } }).commitAwayMissionLifecycleCommand;
  const send = (uid: string, type: string, fields: Fields = {}) => commit(commandRequest(uid, {
    type, requestId: `${type}-${currentRevision(store)}`, expectedRevision: currentRevision(store), ...fields,
    ...(uid === 'gm' ? { instanceId: 'gm-instance' } : {}),
  }));
  await send('bob', 'requestExtraCards', { count: 1 });
  await send('alice', 'requestExtraCards', { count: 1 });
  await send('alice', 'distributeExtraCard', { participantUid: 'bob', opportunityId: 'D-3' });
  await send('alice', 'distributeExtraCard', { participantUid: 'alice', opportunityId: 'D-3' });
  await send('gm', 'openDiscards');
  await send('alice', 'discardCard', { cardId: ALICE_CARD });
  await send('bob', 'discardCard', { cardId: BOB_CARD });
  await send('alice', 'assignCards', { placements: [{ cardId: 'A♦', opportunityId: 'D-3' }] });
  await send('bob', 'assignCards', { placements: [{ cardId: EXTRA_CARD, opportunityId: 'D-3' }] });
  const request = commandRequest('gm', { type: 'exploreSystems', requestId: 'exploration-once',
    instanceId: 'gm-instance', expectedRevision: currentRevision(store),
    opportunityId: 'D-3', targetCoordinates: ['4454', '5143'] });
  await expect(commit({ ...request, auth: { uid: 'alice' } })).rejects.toMatchObject({ code: 'permission-denied' });
  store.loseNextAcknowledgement = true;
  await expect(commit(request)).rejects.toThrow('simulated lost acknowledgement');
  expect(applications).toBe(1);
  const writes = store.committedWrites.length;
  const reply = await commit(request);
  expect(reply).toMatchObject({ status: 'replayed', publicState: { explorationAppliedOpportunityIds: ['D-3'] } });
  expect(JSON.stringify(reply)).not.toMatch(/4454|5143/);
  expect(applications).toBe(1);
  expect(store.committedWrites).toHaveLength(writes);
});

it('resolves the Wing Commander’s Starlight exploration choice once and replays only that private result after a lost reply', async () => {
  const store = seededStore({ siteCode: 'A' });
  const callables = dependencies(store);
  const commit = callables.commitAwayMissionLifecycleCommand;
  const send = (uid: string, type: string, fields: Fields = {}) => commit(commandRequest(uid, {
    type, requestId: `${type}-${currentRevision(store)}-${uid}`, expectedRevision: currentRevision(store), ...fields,
    ...(uid === 'gm' ? { instanceId: 'gm-instance' } : {}),
  }));
  await send('alice', 'requestExtraCards', { count: 1 });
  await send('alice', 'distributeExtraCard', { participantUid: 'alice', opportunityId: 'A-1' });
  await send('gm', 'openDiscards');
  await send('bob', 'discardCard', { cardId: BOB_CARD });
  await send('alice', 'discardCard', { cardId: ALICE_CARD });
  await send('bob', 'assignCards', { placements: [] });

  // The Wing Commander's own choice is the final assignment, so it resolves the mission.
  const wingChoice = commandRequest('alice', {
    type: 'assignCards', requestId: 'wing-starlight-choice', expectedRevision: currentRevision(store),
    placements: [{ cardId: EXTRA_CARD, opportunityId: 'A-1' }],
  });
  store.retryCallbacks = 1;
  store.loseNextAcknowledgement = true;
  await expect(commit(wingChoice)).rejects.toThrow('simulated lost acknowledgement');
  const resolvedRevision = currentRevision(store);
  const writesAfterResolution = store.committedWrites.length;
  const record = store.records.get(paths().mission)?.lifecycleRecord as Fields;
  expect(record).toMatchObject({ status: 'resolved' });
  const outcome = (record.outcomes as Fields[]).find(({ opportunityId }) => opportunityId === 'A-1')!;
  expect(outcome).toMatchObject({
    contributorCount: 1,
    bonusBreakdown: [{ participantUid: 'alice', source: { kind: 'craft', id: 'starlight' }, trait: 'exploration', amount: 3 }],
    bonusTotal: 3,
    difficulty: 17,
  });
  expect(outcome.total).toBe((outcome.cardTotal as number) + 3);
  expect(callables.randomCalls).toBe(1);

  const wingResult = {
    status: 'replayed',
    revision: resolvedRevision,
    privateState: {
      participantUid: 'alice', phase: 'resolved', assignmentCommitted: true,
      cards: [
        { id: ALICE_CARD, value: 10, status: 'discarded', opportunityId: null },
        { id: EXTRA_CARD, value: 10, status: 'assigned', opportunityId: 'A-1' },
      ],
    },
    publicState: {
      status: 'resolved',
      outcomes: expect.arrayContaining([expect.objectContaining({
        opportunityId: 'A-1', bonusTotal: 3, total: outcome.total, difficulty: 17, outcome: outcome.outcome,
      })]),
    },
  };
  const firstReplay = await commit(wingChoice);
  expect(firstReplay).toMatchObject(wingResult);
  await expect(commit(wingChoice)).resolves.toEqual(firstReplay);
  expect(JSON.stringify(firstReplay.publicState)).not.toMatch(/A♥|10♦|cardId|cardTotal|bonusBreakdown|starlight/);
  expect(callables.randomCalls).toBe(1);
  expect(store.committedWrites).toHaveLength(writesAfterResolution);

  // Another participant cannot claim the Wing Commander's request or read its hand.
  await expect(commit({ ...wingChoice, auth: { uid: 'bob' } })).rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.committedWrites).toHaveLength(writesAfterResolution);
  expect(store.records.get(paths().aliceHand)?.lifecyclePrivateState).toMatchObject(wingResult.privateState);
  expect(store.records.get(paths().bobHand)?.lifecyclePrivateState).toMatchObject({ participantUid: 'bob', phase: 'resolved' });
  for (const path of [paths().bobHand, paths().bobPointer, paths().alicePointer]) {
    expect(JSON.stringify(store.records.get(path))).not.toMatch(/10♦|bonusBreakdown|starlight/);
  }
});

const secretRollRequest = (uid: string, data: Fields = {}): { auth: { uid: string }; data: Fields } => ({
  auth: { uid },
  data: { sessionId: SESSION_ID, missionId: MISSION_ID, instanceId: 'gm-instance', ...data },
});

it('shows the committed K d6 only to a current GM of that session, through the same live GM authority', async () => {
  // Worked from the printed K card: a d6 of 4 makes the difficulty 5X = 20 and the critical 5X + 10 = 30.
  const { store } = await resolveSecretK(4);
  const callables = dependencies(store);
  store.records.set(`sessions/${SESSION_ID}/players/eve`, { role: 'player', connected: true });
  store.records.set('sessions/session-2', { phase: 'active' });
  store.records.set('sessions/session-2/players/gm2', { role: 'gm', connected: true });
  store.records.set('sessions/session-2/gmInstances/gm2-instance', { uid: 'gm2', connected: true, active: true });
  const writes = store.committedWrites.length;

  await expect(callables.readAwayMissionSecretRoll(secretRollRequest('gm'))).resolves.toEqual({
    sessionId: SESSION_ID,
    missionId: MISSION_ID,
    siteCode: 'K',
    status: 'resolved',
    rolls: [{ opportunityId: 'K-1', roll: 4, difficulty: 20, criticalThreshold: 30 }],
  });
  expect(store.committedWrites).toHaveLength(writes);

  // The Mission Leader, another participant, a non-participant member, a stranger, another session's GM.
  for (const [uid, instanceId] of [['alice', 'gm-instance'], ['bob', 'gm-instance'], ['eve', 'gm-instance'],
    ['stranger', 'gm-instance'], ['gm2', 'gm2-instance']] as const) {
    const denied = await callables.readAwayMissionSecretRoll(secretRollRequest(uid, { instanceId }))
      .catch((error: unknown) => error);
    expect(denied).toMatchObject({ code: 'permission-denied' });
    expect(JSON.stringify(denied) + String((denied as Error).message)).not.toMatch(/\b(4|20|30)\b|secretD6/);
  }
  await expect(callables.readAwayMissionSecretRoll({ auth: null, data: secretRollRequest('gm').data }))
    .rejects.toMatchObject({ code: 'unauthenticated' });
  // A former GM (no longer the GM of this session) and a GM without a live instance are refused.
  store.records.set(paths().gmInstance, { uid: 'gm', connected: true, active: false });
  await expect(callables.readAwayMissionSecretRoll(secretRollRequest('gm'))).rejects.toMatchObject({ code: 'permission-denied' });
  store.records.set(paths().gmInstance, { uid: 'gm', connected: true, active: true });
  store.records.set(paths().gmPlayer, { role: 'player', connected: true });
  await expect(callables.readAwayMissionSecretRoll(secretRollRequest('gm'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.committedWrites).toHaveLength(writes);
});

it('gives the GM no roll before one is committed and refuses missions that have no secret roll', async () => {
  const kStore = seededStore();
  const kCallables = dependencies(kStore);
  await kCallables.commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'start-lifecycle', expectedRevision: 0, count: 1,
  }));
  await expect(kCallables.readAwayMissionSecretRoll(secretRollRequest('gm'))).resolves.toMatchObject({
    siteCode: 'K', status: 'active', rolls: [],
  });

  const dStore = seededStore({ siteCode: 'D' });
  const dCallables = dependencies(dStore);
  await dCallables.commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'start-lifecycle', expectedRevision: 0, count: 1,
  }));
  await expect(dCallables.readAwayMissionSecretRoll(secretRollRequest('gm'))).rejects.toMatchObject({ code: 'failed-precondition' });
});

it.each(['resolved', 'complete'] as const)('redacts a pre-redaction K pointer of a %s mission once, inside the GM read, and keeps the mission replayable', async (stage) => {
  const { store, commit, resolution, resolved } = await resolveSecretK(6);
  const dropOff = commandRequest('alice', {
    type: 'dropOff', requestId: 'legacy-drop-off', expectedRevision: currentRevision(store), shipId: 'aegis',
  });
  if (stage === 'complete') await commit(dropOff);
  const pointerPaths = [paths().alicePointer, paths().bobPointer];
  const redactedPointers = pointerPaths.map((path) => structuredClone(store.records.get(path)));
  seedPreRedactionKPointers(store);
  const { readAwayMissionSecretRoll } = dependencies(store);
  const writes = store.committedWrites.length;

  const reply = await readAwayMissionSecretRoll(secretRollRequest('gm'));
  expect(reply.rolls).toEqual([{ opportunityId: 'K-1', roll: 6, difficulty: 30, criticalThreshold: 40 }]);
  // Each participant pointer returns to exactly what a post-redaction command would have written.
  expect(store.committedWrites.slice(writes).map(({ kind, path }) => ({ kind, path })))
    .toEqual(pointerPaths.map((path) => ({ kind: 'update', path })));
  expect(pointerPaths.map((path) => store.records.get(path))).toEqual(redactedPointers);

  // An exact repeat has nothing left to rewrite.
  const cleaned = store.committedWrites.length;
  await expect(readAwayMissionSecretRoll(secretRollRequest('gm'))).resolves.toEqual(reply);
  expect(store.committedWrites).toHaveLength(cleaned);

  // The cleaned mission still replays (with its current redacted state) and finishes drop-off.
  const replay = await commit(resolution);
  expect(replay).toMatchObject({ status: 'replayed', requestId: resolved.requestId,
    publicState: { outcomes: [expect.objectContaining({ difficulty: null, criticalThreshold: null })] } });
  const delivered = await commit(dropOff);
  expect(delivered.status).toBe(stage === 'complete' ? 'replayed' : 'committed');
  expect(JSON.stringify(delivered)).not.toMatch(/"difficulty":30|"criticalThreshold":40/);
});

// #461: old pre-0.5.77 K pointers are cleaned for the whole session in one
// facilitator pass, without the facilitator opening each mission's roll.
it.each(['resolved', 'complete'] as const)('redacts every pre-redaction K pointer of a %s mission in one session-wide facilitator pass', async (stage) => {
  const { store, commit } = await resolveSecretK(6);
  if (stage === 'complete') {
    await commit(commandRequest('alice', {
      type: 'dropOff', requestId: 'session-pass-drop-off', expectedRevision: currentRevision(store), shipId: 'aegis',
    }));
  }
  const pointerPaths = [paths().alicePointer, paths().bobPointer];
  const redactedPointers = pointerPaths.map((path) => structuredClone(store.records.get(path)));
  seedPreRedactionKPointers(store);
  const callables = dependencies(store);
  const pass = (uid: string, instanceId = 'gm-instance') => callables.redactLegacyAwayMissionPointers({
    auth: { uid }, data: { sessionId: SESSION_ID, instanceId },
  });

  // Only the current GM with a live facilitator instance may run it; a refusal writes nothing.
  const before = store.committedWrites.length;
  for (const uid of ['alice', 'bob', 'eve', 'stranger']) {
    await expect(pass(uid)).rejects.toMatchObject({ code: 'permission-denied' });
  }
  expect(store.committedWrites).toHaveLength(before);

  await expect(pass('gm')).resolves.toEqual({ sessionId: SESSION_ID, redactedPointers: 2 });
  expect(store.committedWrites.slice(before).map(({ kind, path }) => ({ kind, path })))
    .toEqual(pointerPaths.map((path) => ({ kind: 'update', path })));
  expect(pointerPaths.map((path) => store.records.get(path))).toEqual(redactedPointers);

  // A repeat has nothing left to rewrite.
  const cleaned = store.committedWrites.length;
  await expect(pass('gm')).resolves.toEqual({ sessionId: SESSION_ID, redactedPointers: 0 });
  expect(store.committedWrites).toHaveLength(cleaned);
});

it('leaves an active K mission and a mission without a secret roll untouched in the session-wide pass', async () => {
  const kStore = seededStore();
  const kCallables = dependencies(kStore);
  await kCallables.commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'start-lifecycle', expectedRevision: 0, count: 1,
  }));
  const dStore = seededStore({ siteCode: 'D' });
  const dCallables = dependencies(dStore);
  await dCallables.commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'start-lifecycle', expectedRevision: 0, count: 1,
  }));
  for (const [store, callables] of [[kStore, kCallables], [dStore, dCallables]] as const) {
    const writes = store.committedWrites.length;
    await expect(callables.redactLegacyAwayMissionPointers({ auth: { uid: 'gm' }, data: { sessionId: SESSION_ID, instanceId: 'gm-instance' } }))
      .resolves.toEqual({ sessionId: SESSION_ID, redactedPointers: 0 });
    expect(store.committedWrites).toHaveLength(writes);
  }
});

// #681: opportunity labels on a participant pointer are copied from the
// server's mission-card catalog when the pointer is written. A pointer written
// by an earlier release keeps that release's wording until its next write.
const EARLIER_RELEASE_LABEL = 'An earlier release worded this task differently.';

function seedEarlierReleaseLabels(store: FakeStore, label: unknown = EARLIER_RELEASE_LABEL): void {
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    const pointer = store.records.get(path)!;
    const state = pointer.lifecyclePublicState as { opportunities: Fields[] };
    store.records.set(path, { ...pointer, lifecyclePublicState: {
      ...state, opportunities: state.opportunities.map((opportunity) => ({ ...opportunity, label })),
    } });
  }
}

const catalogLabels = (siteCode: string) => missionCardForCode(siteCode)!.opportunities
  .map(({ id, description }) => ({ id, label: description }));

it('accepts participant pointers stored with an earlier release’s task wording and rewrites them in the current wording (#681)', async () => {
  const store = seededStore({ siteCode: 'A' });
  const { commitAwayMissionLifecycleCommand } = dependencies(store);
  await commitAwayMissionLifecycleCommand(commandRequest('bob', {
    type: 'requestExtraCards', requestId: 'before-deploy', expectedRevision: 0, count: 1,
  }));
  seedEarlierReleaseLabels(store);

  const reply = await commitAwayMissionLifecycleCommand(commandRequest('alice', {
    type: 'distributeExtraCard', requestId: 'after-deploy', expectedRevision: 1,
    participantUid: 'bob', opportunityId: 'A-1',
  }));

  expect(reply).toMatchObject({ status: 'committed', revision: 2 });
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    expect((store.records.get(path)!.lifecyclePublicState as Fields).opportunities).toEqual(catalogLabels('A'));
  }
});

it('still refuses a stored pointer whose tasks or task wording are not a valid record (#681)', async () => {
  const brokenPointers: Array<(store: FakeStore) => void> = [
    (store) => seedEarlierReleaseLabels(store, ''),
    (store) => seedEarlierReleaseLabels(store, 7),
    (store) => seedEarlierReleaseLabels(store, 'x'.repeat(501)),
    (store) => seedEarlierReleaseLabels(store, '   '),
    (store) => {
      const pointer = store.records.get(paths().bobPointer)!;
      const state = pointer.lifecyclePublicState as { opportunities: Fields[] };
      store.records.set(paths().bobPointer, { ...pointer, lifecyclePublicState: {
        ...state, opportunities: state.opportunities.map((opportunity, index) =>
          index === 0 ? { ...opportunity, difficulty: 30 } : opportunity),
      } });
    },
    (store) => {
      const pointer = store.records.get(paths().bobPointer)!;
      const state = pointer.lifecyclePublicState as { opportunities: Fields[] };
      store.records.set(paths().bobPointer, { ...pointer, lifecyclePublicState: {
        ...state, opportunities: [...state.opportunities, { id: 'A-9', label: 'An extra task.' }],
      } });
    },
    (store) => {
      const pointer = store.records.get(paths().bobPointer)!;
      const state = pointer.lifecyclePublicState as { opportunities: Fields[] };
      store.records.set(paths().bobPointer, { ...pointer, lifecyclePublicState: {
        ...state, opportunities: state.opportunities.map((opportunity) => ({ ...opportunity, id: 'B-1' })),
      } });
    },
    (store) => {
      const pointer = store.records.get(paths().bobPointer)!;
      const state = pointer.lifecyclePublicState as { opportunities: Fields[] };
      store.records.set(paths().bobPointer, { ...pointer, lifecyclePublicState: {
        ...state, opportunities: state.opportunities.slice(1),
      } });
    },
  ];
  for (const breakPointer of brokenPointers) {
    const store = seededStore({ siteCode: 'A' });
    const { commitAwayMissionLifecycleCommand } = dependencies(store);
    await commitAwayMissionLifecycleCommand(commandRequest('bob', {
      type: 'requestExtraCards', requestId: 'before-deploy', expectedRevision: 0, count: 1,
    }));
    breakPointer(store);
    const writes = store.committedWrites.length;
    await expect(commitAwayMissionLifecycleCommand(commandRequest('alice', {
      type: 'distributeExtraCard', requestId: 'after-deploy', expectedRevision: 1,
      participantUid: 'bob', opportunityId: 'A-1',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.committedWrites).toHaveLength(writes);
  }
});

it('redacts a pre-redaction K pointer stored with an earlier release’s task wording in the session-wide pass (#681)', async () => {
  const { store } = await resolveSecretK(6);
  seedPreRedactionKPointers(store);
  seedEarlierReleaseLabels(store);
  const callables = dependencies(store);

  await expect(callables.redactLegacyAwayMissionPointers({
    auth: { uid: 'gm' }, data: { sessionId: SESSION_ID, instanceId: 'gm-instance' },
  })).resolves.toEqual({ sessionId: SESSION_ID, redactedPointers: 2 });
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    const state = store.records.get(path)!.lifecyclePublicState as Fields;
    expect(state.outcomes).toEqual([expect.objectContaining({ difficulty: null, criticalThreshold: null })]);
    expect(state.opportunities).toEqual(catalogLabels('K'));
  }
});

it('lets a pre-redaction K pointer stored with an earlier release’s task wording finish drop-off (#681)', async () => {
  const { store, send } = await resolveSecretK(6);
  seedPreRedactionKPointers(store);
  seedEarlierReleaseLabels(store);

  const delivered = await send('alice', 'dropOff', { shipId: 'aegis' });

  expect(delivered.status).toBe('committed');
  expect(JSON.stringify(delivered)).not.toMatch(/"difficulty":30|"criticalThreshold":40/);
  for (const path of [paths().alicePointer, paths().bobPointer]) {
    expect((store.records.get(path)!.lifecyclePublicState as Fields).opportunities).toEqual(catalogLabels('K'));
  }
});
