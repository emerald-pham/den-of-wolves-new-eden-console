import { beforeEach, describe, expect, it, vi } from 'vitest';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';
import type { GmInstance, Player } from '@/types/game';
import type { CivilUnrestResolution, CrisisKind, CrisisStateProjection, ZealotryResponse } from '@/types/crisis';
import {
  createFacilitatorFeed,
  type FacilitatorAuthority,
  type FacilitatorFeedListeners,
} from './facilitatorFeed';

/** The value a fake listener delivers, read from the real listener's signature. */
type Delivered<F> = F extends (sessionId: string, next: (value: infer T) => void, ...rest: never[]) => unknown
  ? T : never;

function channel<T>() {
  const subscribers = new Set<{ readonly next: (value: T) => void; readonly fail: () => void }>();
  let opened = 0;
  return {
    subscribe(_sessionId: string, next: (value: T) => void, fail: () => void = () => undefined) {
      const subscriber = { next, fail };
      subscribers.add(subscriber);
      opened += 1;
      return () => { subscribers.delete(subscriber); };
    },
    emit(value: T) { for (const subscriber of [...subscribers]) subscriber.next(value); },
    fail() { for (const subscriber of [...subscribers]) subscriber.fail(); },
    get active() { return subscribers.size; },
    get opened() { return opened; },
  };
}

type L = FacilitatorFeedListeners;

function fakeListeners() {
  const channels = {
    instances: channel<Delivered<L['subscribeGmInstances']>>(),
    connectedPlayers: channel<Delivered<L['subscribeConnectedPlayers']>>(),
    sessionPlayers: channel<Delivered<L['subscribeSessionPlayers']>>(),
    replacementEligibility: channel<Delivered<L['subscribeReplacementEligibility']>>(),
    damageDraws: channel<Delivered<L['subscribeDamageDraws']>>(),
    wolfAttackPreparation: channel<Delivered<L['subscribeGmWolfAttackPreparation']>>(),
    wolfAttackState: channel<Delivered<L['subscribeGmWolfAttackState']>>(),
    wolfAttackWindow: channel<Delivered<L['subscribeGmWolfAttackWindow']>>(),
    wolfActionReceipt: channel<Delivered<L['subscribeGmWolfActionReceipt']>>(),
    wolfSuspicionHistory: channel<Delivered<L['subscribeGmWolfSuspicionHistory']>>(),
    wolfAssignment: channel<Delivered<L['subscribeGmWolfAssignment']>>(),
    wolfClueDisclosure: channel<Delivered<L['subscribeGmWolfClueDisclosure']>>(),
    wolfCultIntelligence: channel<Delivered<L['subscribeGmWolfCultIntelligence']>>(),
    arbourVision: channel<Delivered<L['subscribeGmArbourVision']>>(),
    facilitatorRuleCall: channel<Delivered<L['subscribeGmFacilitatorRuleCall']>>(),
    crisis: channel<Delivered<L['subscribeGmCrisisState']>>(),
    approachingVesselResponse: channel<Delivered<L['subscribeGmApproachingVesselResponse']>>(),
    zealotryResponse: channel<Delivered<L['subscribeGmZealotryResponse']>>(),
    civilUnrestResolution: channel<Delivered<L['subscribeGmCivilUnrestResolution']>>(),
    arrestPosseCalculation: channel<Delivered<L['subscribeGmArrestPosseCalculation']>>(),
    events: channel<Delivered<L['subscribeSessionEvents']>>(),
  };
  const listeners: FacilitatorFeedListeners = {
    subscribeGmInstances: channels.instances.subscribe,
    subscribeConnectedPlayers: channels.connectedPlayers.subscribe,
    subscribeSessionPlayers: channels.sessionPlayers.subscribe,
    subscribeReplacementEligibility: channels.replacementEligibility.subscribe,
    subscribeDamageDraws: channels.damageDraws.subscribe,
    subscribeGmWolfAttackPreparation: channels.wolfAttackPreparation.subscribe,
    subscribeGmWolfAttackState: channels.wolfAttackState.subscribe,
    subscribeGmWolfAttackWindow: channels.wolfAttackWindow.subscribe,
    subscribeGmWolfActionReceipt: channels.wolfActionReceipt.subscribe,
    subscribeGmWolfSuspicionHistory: channels.wolfSuspicionHistory.subscribe,
    subscribeGmWolfAssignment: channels.wolfAssignment.subscribe,
    subscribeGmWolfClueDisclosure: channels.wolfClueDisclosure.subscribe,
    subscribeGmWolfCultIntelligence: channels.wolfCultIntelligence.subscribe,
    subscribeGmArbourVision: channels.arbourVision.subscribe,
    subscribeGmFacilitatorRuleCall: channels.facilitatorRuleCall.subscribe,
    subscribeGmCrisisState: channels.crisis.subscribe,
    subscribeGmApproachingVesselResponse: channels.approachingVesselResponse.subscribe,
    subscribeGmZealotryResponse: channels.zealotryResponse.subscribe,
    subscribeGmCivilUnrestResolution: channels.civilUnrestResolution.subscribe,
    subscribeGmArrestPosseCalculation: channels.arrestPosseCalculation.subscribe,
    subscribeSessionEvents: channels.events.subscribe,
    subscribeGmArrestCase: () => () => undefined,
  };
  const all = Object.values(channels);
  return {
    channels,
    listeners,
    activeCount: () => all.reduce((sum, item) => sum + item.active, 0),
    openedCount: () => all.reduce((sum, item) => sum + item.opened, 0),
  };
}

// Only the default-loader test reaches the Firestore module; every other test injects its own fakes.
const firestoreModule = vi.hoisted(() => fakeListeners());
vi.mock('@/lib/firestore', () => firestoreModule.listeners);

const local: GmInstance = {
  id: 'local-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
  deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z', responsibilities: [],
};
const crisis: CrisisStateProjection = {
  sessionId: 's1', crisisId: 'crisis-1', state: 'draft', revision: 1,
  title: 'Relay pressure', details: 'Facilitator-only deliberation.',
};

const pilot: Player = {
  uid: 'p1', sessionId: 's1', displayName: 'Pilot', role: 'player', seatId: null,
  joinedAt: '2026-01-01T00:00:00.000Z',
};

const debatedCrisisKinds = [
  { kind: 'religious-zealotry', response: 'gmZealotryResponse' },
  { kind: 'civil-unrest', response: 'gmCivilUnrestResolution' },
] as const satisfies readonly { kind: CrisisKind; response: string }[];

/** Fills every facilitator slice, with a debated crisis of this kind and its matching private response. */
function fillEverySlice(fake: ReturnType<typeof fakeListeners>, kind: CrisisKind): void {
  const debated: CrisisStateProjection = { ...crisis, crisisId: 'crisis-2', state: 'debated', revision: 2, crisisKind: kind };
  const zealotry: ZealotryResponse = {
    sessionId: 's1', crisisId: 'crisis-2', crisisRevision: 2, state: 'debated', revision: 1,
    actions: ['investigate'], rationale: 'Quiet questions first.', loyaltyCensusRevision: null,
  };
  const civilUnrest: CivilUnrestResolution = {
    sessionId: 's1', crisisId: 'crisis-2', crisisRevision: 2, state: 'debated', revision: 1,
    presidentResponse: 'Extra rations.', consequence: 'Unrest eases.', rationale: 'The President answered.',
    grievanceRevisions: [{ shipId: 'dione', revision: 1 }], recordedBy: 'facilitator',
  };
  const { channels } = fake;
  channels.instances.emit([local]);
  channels.crisis.emit(debated);
  channels.zealotryResponse.emit(zealotry);
  channels.civilUnrestResolution.emit(civilUnrest);
  channels.approachingVesselResponse.emit({
    sessionId: 's1', crisisId: 'crisis-2', crisisRevision: 2, state: 'debated', revision: 1,
    vesselReality: 'trap', responseChoices: ['jump-away-soon'], coordinationActions: ['security'],
    responseInstructions: 'Prepare to jump.', rationale: 'The signal repeats.',
  });
  channels.arrestPosseCalculation.emit({
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 1, requestId: 'posse-1',
    targetUid: 'p1', defenders: 2, requiredPlayers: 3, censusRevision: 1,
  });
  channels.connectedPlayers.emit([pilot]);
  channels.sessionPlayers.emit([pilot]);
  channels.events.emit([{
    id: 'alert-1', sessionId: 's1', type: 'fullscreen-alert', sourceRoleName: 'Admiral',
    message: 'Brace.', createdAt: '2026-01-01T00:20:00.000Z',
  }]);
  channels.damageDraws.emit([{
    id: 'draw-1', sessionId: 's1', shipId: 'aegis', createdAt: '2026-01-01T00:25:00.000Z',
    type: 'ship-damage', card: 'D4', systemId: 'sensors', systemName: 'Sensors', recycled: false,
  }]);
  channels.wolfAttackWindow.emit({ status: 'due', turn: 3, revision: 2, targetGroupId: 'fleet' });
  channels.replacementEligibility.emit([{ sessionId: 's1', targetUid: 'p1', eligible: true, reason: 'dead', revision: 1 }]);
  channels.wolfAssignment.emit({ roleIds: ['dione-engineer'] });
  channels.wolfAttackPreparation.emit({
    turn: 3, revision: 1, shipIds: ['aegis'], targetMode: 'manual', targetAssignments: [], modifiers: [], notes: '',
  });
  channels.wolfAttackState.emit({
    status: 'declared', turn: 3, revision: 1, preparationRevision: 1, currentStep: 'targeting',
    deadlineAt: '2026-01-01T01:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
  });
  channels.wolfActionReceipt.emit({
    type: 'wolf-action-receipt', status: 'committed', action: 'provide-intel', projectionRevision: 6,
    sessionId: 's1', requestId: 'wolf-intel-1', cycle: 3, actorUid: 'p1', actorRoleId: 'dione-engineer',
    phase: 'active', revision: 1, idempotencyKey: 'wolf-intel-1', auditId: 'wolf-intelligence-wolf-intel-1',
    oldSuspicion: 8, suspicionIncrement: 3, newSuspicion: 11, roll: 1, total: 12, clueTier: 'wolf-activity',
    facilitatorInstruction: 'Point out the wolf activity to someone.',
  });
  channels.wolfSuspicionHistory.emit([{
    type: 'wolf-suspicion-history', status: 'committed', action: 'provide-intel', source: 'wolf-intelligence',
    sessionId: 's1', requestId: 'wolf-intel-1', cycle: 3, actorUid: 'p1', actorRoleId: 'dione-engineer',
    oldSuspicion: 8, increment: 3, newSuspicion: 11, roll: 1, total: 12, clueTier: 'wolf-activity',
    disclosure: 'Wolf activity.', auditId: 'wolf-intelligence-wolf-intel-1', createdAt: '2026-01-01T00:30:00.000Z',
  }]);
  channels.wolfClueDisclosure.emit({
    revision: 1, actorUid: 'p1', action: 'provide-intel', cycle: 3, requestId: 'wolf-intel-1',
    oldSuspicion: 8, increment: 3, newSuspicion: 11, roll: 1, total: 12, clueTier: 'wolf-activity',
    facilitatorInstruction: 'Point out the wolf activity to someone.',
  });
  channels.wolfCultIntelligence.emit({
    sessionId: 's1', recipientUid: 'p1', revision: 1, fortressCoordinate: '5143', suppliesCoordinate: '5144',
    agentUid: 'p1', codeWord: 'Lantern', label: 'WOLF INTEL',
  });
  channels.arbourVision.emit({
    sessionId: 's1', recipientUid: 'p1', revision: 1, kind: 'danger', text: 'Storm ahead.', label: 'FACILITATOR CALL',
  });
  channels.facilitatorRuleCall.emit({
    sessionId: 's1', callId: 'call-1', revision: 1, ambiguity: 'Timing.', source: 'Rulebook.',
    decision: 'Allowed.', audience: 'gm-only', label: 'FACILITATOR RULE CALL',
  });
}

/** Guards the clearing tests against passing vacuously on slices that were never filled. */
function expectEverySliceFilled(
  feed: ReturnType<typeof createFacilitatorFeed>,
  response: (typeof debatedCrisisKinds)[number]['response'],
): void {
  const state = feed.getState();
  expect(state.status).toBe('live');
  for (const slice of [
    'instances', 'connectedPlayers', 'allPlayers', 'replacementEligibility', 'wolfSuspicionHistory',
    'events', 'damageDraws',
  ] as const) expect(state[slice], slice).not.toHaveLength(0);
  for (const slice of [
    'approachingVesselResponse', 'arrestPosseCalculation', 'wolfAssignment', 'wolfAttackPreparation',
    'wolfAttackState', 'wolfActionReceipt', 'wolfClueDisclosure', 'wolfAttackWindow',
  ] as const) expect(state[slice], slice).not.toBeNull();
  const store = useSessionStore.getState();
  for (const slice of [
    'gmCrisisState', response, 'gmWolfCultIntelligence', 'gmArbourVision', 'gmFacilitatorRuleCall',
  ] as const) expect(store[slice], slice).not.toBeNull();
}

function authorityNow(): FacilitatorAuthority {
  const state = useSessionStore.getState();
  return {
    sessionId: state.session?.id,
    instanceId: state.gmInstance?.id,
    gmMode: selectIsGm(state),
    recoveryPending: state.gmRecoveryPending,
    connection: state.connection,
    freshness: state.sessionSnapshotFreshness,
  };
}

const listenersLoaded = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => {
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity(
    {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'u1',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
      joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  store.setGmInstance(local);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
});

describe('facilitator feed', () => {
  it('goes live and delivers private crisis data only after the manifest verifies this instance', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);

    feed.connect(authorityNow());
    await listenersLoaded();

    expect(feed.getState().status).toBe('verifying');
    expect(fake.channels.crisis.active).toBe(0);

    fake.channels.instances.emit([local]);
    fake.channels.crisis.emit(crisis);

    expect(feed.getState().status).toBe('live');
    expect(feed.getState().instances).toEqual([local]);
    expect(useSessionStore.getState().gmCrisisState).toEqual(crisis);
  });

  it('stops the private listeners and goes offline when the live manifest drops this instance', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    const disconnect = feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    fake.channels.crisis.emit(crisis);

    // Another device took over: the live manifest no longer lists this instance.
    fake.channels.instances.emit([]);

    expect(feed.getState().status).toBe('revoked');
    for (const name of [
      'instances', 'crisis', 'approachingVesselResponse', 'zealotryResponse',
      'civilUnrestResolution', 'arrestPosseCalculation',
    ] as const) expect(fake.channels[name].active, name).toBe(0);
    expect(useSessionStore.getState()).toMatchObject({
      gmCrisisState: null, gmRecoveryPending: true, connection: 'offline', sessionSnapshotFreshness: 'cache',
    });

    // The offline transition changes the authority facts, which disconnects the feed.
    disconnect();

    expect(fake.activeCount()).toBe(0);
    expect(feed.getState().status).toBe('idle');
  });

  it.each(debatedCrisisKinds)(
    'clears every slice revoke owns when the manifest link fails during a debated $kind crisis',
    async ({ kind, response }) => {
      const fake = fakeListeners();
      const feed = createFacilitatorFeed(async () => fake.listeners);
      feed.connect(authorityNow());
      await listenersLoaded();
      fillEverySlice(fake, kind);
      expectEverySliceFilled(feed, response);

      fake.channels.instances.fail();

      expect(feed.getState()).toMatchObject({
        status: 'revoked', instances: [], connectedPlayers: [], allPlayers: [], replacementEligibility: [],
        approachingVesselResponse: null, arrestPosseCalculation: null,
      });
      expect(useSessionStore.getState()).toMatchObject({
        gmCrisisState: null, gmZealotryResponse: null, gmCivilUnrestResolution: null,
      });
    },
  );

  it.each(debatedCrisisKinds)(
    'stops every listener and clears every slice disconnect owns while live during a debated $kind crisis',
    async ({ kind, response }) => {
      const fake = fakeListeners();
      const feed = createFacilitatorFeed(async () => fake.listeners);
      const disconnect = feed.connect(authorityNow());
      await listenersLoaded();
      fillEverySlice(fake, kind);
      expectEverySliceFilled(feed, response);

      disconnect();

      expect(fake.activeCount()).toBe(0);
      expect(feed.getState()).toMatchObject({
        status: 'idle', allPlayers: [], replacementEligibility: [], wolfAssignment: null,
        wolfActionReceipt: null, wolfSuspicionHistory: [], wolfClueDisclosure: null,
        wolfAttackPreparation: null, wolfAttackState: null, arrestPosseCalculation: null,
      });
      expect(useSessionStore.getState()).toMatchObject({
        gmWolfCultIntelligence: null, gmArbourVision: null, gmFacilitatorRuleCall: null,
        gmCrisisState: null, gmZealotryResponse: null, gmCivilUnrestResolution: null,
      });
    },
  );

  /** Every facilitator slice holds nothing, whichever authority filled it (#502). */
  const everySliceEmpty = {
    instances: [], connectedPlayers: [], allPlayers: [], replacementEligibility: [], events: [], damageDraws: [],
    wolfAttackWindow: null, wolfAttackPreparation: null, wolfAttackState: null, wolfAssignment: null,
    wolfActionReceipt: null, wolfSuspicionHistory: [], wolfClueDisclosure: null, approachingVesselResponse: null,
    arrestPosseCalculation: null, arrestCase: null,
  };
  const everyStoreSliceEmpty = {
    gmCrisisState: null, gmZealotryResponse: null, gmCivilUnrestResolution: null,
    gmWolfCultIntelligence: null, gmArbourVision: null, gmFacilitatorRuleCall: null,
  };

  it.each(debatedCrisisKinds)(
    'stops every listener and clears every facilitator slice when authority is revoked during a debated $kind crisis (#502)',
    async ({ kind, response }) => {
      const fake = fakeListeners();
      const feed = createFacilitatorFeed(async () => fake.listeners);
      feed.connect(authorityNow());
      await listenersLoaded();
      fillEverySlice(fake, kind);
      expectEverySliceFilled(feed, response);

      // Another device took over: the live manifest no longer lists this instance.
      fake.channels.instances.emit([]);

      expect(fake.activeCount()).toBe(0);
      expect(feed.getState()).toMatchObject({ status: 'revoked', ...everySliceEmpty });
      expect(useSessionStore.getState()).toMatchObject(everyStoreSliceEmpty);
    },
  );

  it.each(debatedCrisisKinds)(
    'clears every facilitator slice on disconnect during a debated $kind crisis (#502)',
    async ({ kind, response }) => {
      const fake = fakeListeners();
      const feed = createFacilitatorFeed(async () => fake.listeners);
      const disconnect = feed.connect(authorityNow());
      await listenersLoaded();
      fillEverySlice(fake, kind);
      expectEverySliceFilled(feed, response);

      disconnect();

      expect(feed.getState()).toMatchObject({ status: 'idle', ...everySliceEmpty });
      expect(useSessionStore.getState()).toMatchObject(everyStoreSliceEmpty);
    },
  );

  it('shows nothing from the previous instance while a newly claimed instance is verifying (#502)', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    const disconnect = feed.connect(authorityNow());
    await listenersLoaded();
    fillEverySlice(fake, 'civil-unrest');

    // The console stays mounted while this device claims a different instance.
    disconnect();
    useSessionStore.getState().setGmInstance({ ...local, id: 'local-2' });
    feed.connect(authorityNow());
    await listenersLoaded();

    expect(feed.getState()).toMatchObject({ status: 'verifying', ...everySliceEmpty });
  });

  it.each([
    { reply: 'wolf attack window', key: 'wolfAttackWindow', value: { status: 'resolved', turn: 3, revision: 3 } },
    {
      reply: 'wolf preparation', key: 'wolfAttackPreparation',
      value: { turn: 3, revision: 2, shipIds: ['aegis'], targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: '' },
    },
    {
      reply: 'arrest', key: 'arrestCase',
      value: {
        type: 'arrest-case', sessionId: 's1', targetUid: 'p1', status: 'pending-resolution', outcome: 'arrested',
        turn: 3, revision: 1, requiredPlayers: 3, presentPlayers: 3, requestId: 'arrest-1',
      },
    },
  ] as const)('drops a late $reply reply that arrives after revoke (#502)', async ({ key, value }) => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    const requestKey = feed.mutationAuthorityKey();

    fake.channels.instances.emit([]);
    feed.update(key, () => value as never, requestKey);

    expect(feed.getState()[key]).toBeNull();
  });

  it('drops a reply sent under the previous instance once a new instance connects (#502)', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    const disconnect = feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    const requestKey = feed.mutationAuthorityKey();

    disconnect();
    useSessionStore.getState().setGmInstance({ ...local, id: 'local-2' });
    feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([{ ...local, id: 'local-2' }]);
    feed.update('wolfAttackWindow', () => ({ status: 'resolved', turn: 3, revision: 3 }), requestKey);

    expect(feed.getState().wolfAttackWindow).toBeNull();
  });

  it('applies a reply sent under the current verified authority (#502)', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    const requestKey = feed.mutationAuthorityKey();

    feed.update('wolfAttackWindow', () => ({ status: 'resolved', turn: 3, revision: 3 }), requestKey);

    expect(feed.getState().wolfAttackWindow).toEqual({ status: 'resolved', turn: 3, revision: 3 });
  });

  it('resubscribes when authority is verified again', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    const disconnect = feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    fake.channels.instances.emit([]);
    disconnect();

    const store = useSessionStore.getState();
    store.setGmRecoveryPending(false);
    store.setConnection('live');
    store.setSessionSnapshotFreshness('server');
    feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    fake.channels.crisis.emit(crisis);

    expect(feed.getState().status).toBe('live');
    expect(fake.channels.crisis.active).toBe(1);
    expect(useSessionStore.getState().gmCrisisState).toEqual(crisis);
  });

  it('never subscribes for an instance that is stale before the listeners load', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);

    feed.connect(authorityNow());
    useSessionStore.getState().setGmInstance({ ...local, id: 'replacement-2' });
    await listenersLoaded();

    expect(fake.openedCount()).toBe(0);
    expect(feed.getState().status).not.toBe('live');
  });

  it('loads the Firestore listeners itself when no loader is given', async () => {
    const feed = createFacilitatorFeed();
    const disconnect = feed.connect(authorityNow());
    await vi.waitFor(() => { expect(firestoreModule.channels.instances.active).toBe(1); });

    firestoreModule.channels.instances.emit([local]);

    expect(feed.getState().status).toBe('live');
    disconnect();
  });
});
