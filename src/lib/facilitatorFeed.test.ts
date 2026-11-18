import { beforeEach, describe, expect, it } from 'vitest';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';
import type { GmInstance } from '@/types/game';
import type { CrisisStateProjection } from '@/types/crisis';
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

const local: GmInstance = {
  id: 'local-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
  deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z', responsibilities: [],
};
const crisis: CrisisStateProjection = {
  sessionId: 's1', crisisId: 'crisis-1', state: 'draft', revision: 1,
  title: 'Relay pressure', details: 'Facilitator-only deliberation.',
};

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

  it('stops every listener and clears every facilitator slice when authority is lost', async () => {
    const fake = fakeListeners();
    const feed = createFacilitatorFeed(async () => fake.listeners);
    const disconnect = feed.connect(authorityNow());
    await listenersLoaded();
    fake.channels.instances.emit([local]);
    fake.channels.crisis.emit(crisis);
    fake.channels.connectedPlayers.emit([{
      uid: 'p1', sessionId: 's1', displayName: 'Pilot', role: 'player', seatId: null,
      joinedAt: '2026-01-01T00:00:00.000Z',
    }]);

    // Another device took over: the live manifest no longer lists this instance.
    fake.channels.instances.emit([]);

    expect(feed.getState().status).toBe('revoked');
    expect(fake.channels.instances.active).toBe(0);
    expect(fake.channels.crisis.active).toBe(0);
    expect(feed.getState().instances).toEqual([]);
    expect(feed.getState().connectedPlayers).toEqual([]);
    expect(useSessionStore.getState()).toMatchObject({
      gmCrisisState: null, gmZealotryResponse: null, gmCivilUnrestResolution: null,
      gmRecoveryPending: true, connection: 'offline', sessionSnapshotFreshness: 'cache',
    });

    // The offline transition changes the authority facts, which disconnects the feed.
    disconnect();

    expect(fake.activeCount()).toBe(0);
    expect(feed.getState()).toMatchObject({
      status: 'idle', allPlayers: [], replacementEligibility: [], wolfAssignment: null,
      wolfAttackState: null, wolfAttackPreparation: null, arrestPosseCalculation: null,
    });
    expect(useSessionStore.getState()).toMatchObject({
      gmWolfCultIntelligence: null, gmArbourVision: null, gmFacilitatorRuleCall: null,
    });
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
});
