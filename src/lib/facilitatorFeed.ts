import { useEffect, useState } from 'react';
import type * as FirestoreModule from '@/lib/firestore';
import { useSessionStore } from '@/store/useSessionStore';
import type {
  ArrestCase,
  ArrestPosseCalculation,
  DamageDraw,
  GmInstance,
  Player,
  ReplacementEligibilityProjection,
  SessionEvent,
  WolfActionReceipt,
  WolfAssignment,
  WolfAttackDeclarationState,
  WolfAttackPreparation,
  WolfAttackWindow,
  WolfClueDisclosure,
  WolfSuspicionHistoryEntry,
} from '@/types/game';
import type {
  ApproachingVesselResponse,
  CivilUnrestResolution,
  CrisisStateProjection,
  ZealotryResponse,
} from '@/types/crisis';


/** The facilitator-only listeners the feed opens. Production loads them lazily from the Firestore module. */
export type FacilitatorFeedListeners = Pick<typeof FirestoreModule,
  | 'subscribeConnectedPlayers'
  | 'subscribeSessionPlayers'
  | 'subscribeReplacementEligibility'
  | 'subscribeDamageDraws'
  | 'subscribeGmInstances'
  | 'subscribeGmWolfAttackPreparation'
  | 'subscribeGmWolfAttackState'
  | 'subscribeGmWolfAttackWindow'
  | 'subscribeGmWolfActionReceipt'
  | 'subscribeGmWolfSuspicionHistory'
  | 'subscribeGmWolfAssignment'
  | 'subscribeGmWolfClueDisclosure'
  | 'subscribeGmWolfCultIntelligence'
  | 'subscribeGmArbourVision'
  | 'subscribeGmFacilitatorRuleCall'
  | 'subscribeGmCrisisState'
  | 'subscribeGmApproachingVesselResponse'
  | 'subscribeGmZealotryResponse'
  | 'subscribeGmCivilUnrestResolution'
  | 'subscribeGmArrestPosseCalculation'
  | 'subscribeGmArrestCase'
  | 'subscribeSessionEvents'>;

export type LoadFacilitatorFeedListeners = () => Promise<FacilitatorFeedListeners>;

/** The production adapter: a lazy import keeps Firestore out of the landing bundle. */
export const loadFirestoreFacilitatorFeedListeners: LoadFacilitatorFeedListeners = () => import('@/lib/firestore');

type SessionStoreState = ReturnType<typeof useSessionStore.getState>;

/** The facts that establish this device's GM authority. */
export interface FacilitatorAuthority {
  readonly sessionId: string | undefined;
  /** This device's GM instance. */
  readonly instanceId: string | undefined;
  /** The device is in server-authorized GM mode. */
  readonly gmMode: boolean;
  readonly recoveryPending: boolean;
  readonly connection: SessionStoreState['connection'];
  readonly freshness: SessionStoreState['sessionSnapshotFreshness'];
}

/**
 * idle: not connected.
 * verifying: the manifest listener is open, and so are the listeners that need only this device's local
 *   authority facts. The crisis listeners (crisis state, approaching-vessel response, zealotry response,
 *   civil-unrest resolution and arrest posse calculation) wait until the live manifest lists this instance.
 * live: the manifest verified this instance and the crisis listeners are open.
 * revoked: the manifest dropped this instance, or the manifest or crisis link failed. Every listener stopped,
 *   every facilitator slice was cleared, and the store went offline for GM recovery (#502). The caller still
 *   disconnects when the authority facts change.
 */
export type FacilitatorFeedStatus = 'idle' | 'verifying' | 'live' | 'revoked';

export interface FacilitatorFeedState {
  readonly status: FacilitatorFeedStatus;
  readonly loading: boolean;
  readonly instances: readonly GmInstance[];
  readonly connectedPlayers: readonly Player[];
  readonly allPlayers: readonly Player[];
  readonly replacementEligibility: readonly ReplacementEligibilityProjection[];
  readonly events: readonly SessionEvent[];
  readonly damageDraws: readonly DamageDraw[];
  readonly wolfAttackWindow: WolfAttackWindow | null;
  readonly wolfAttackPreparation: WolfAttackPreparation | null;
  readonly wolfAttackState: WolfAttackDeclarationState | null;
  readonly wolfAssignment: WolfAssignment | null;
  readonly wolfActionReceipt: WolfActionReceipt | null;
  readonly wolfSuspicionHistory: readonly WolfSuspicionHistoryEntry[];
  readonly wolfClueDisclosure: WolfClueDisclosure | null;
  readonly approachingVesselResponse: ApproachingVesselResponse | null;
  readonly arrestPosseCalculation: ArrestPosseCalculation | null;
  /** Advances whenever the calculation is replaced or cleared, so in-flight requests can tell they are stale. */
  readonly arrestPosseCalculationGeneration: number;
  readonly arrestCase: ArrestCase | null;
}

/** Projections a console may also update from a command reply. */
export type FacilitatorFeedProjection = Exclude<keyof FacilitatorFeedState,
  'status' | 'loading' | 'arrestPosseCalculationGeneration'>;

/** Console-local reactions to feed deliveries, such as refreshing drafts or clearing messages. */
export interface FacilitatorFeedReactions {
  /** Authority opened, was revoked or closed: pending crisis work and its message no longer apply. */
  readonly authorityReset?: () => void;
  readonly crisisDraft?: (crisis: CrisisStateProjection) => void;
  readonly crisisSettled?: () => void;
  /** null clears the draft. */
  readonly zealotryDraft?: (response: ZealotryResponse | null) => void;
  readonly zealotryDelivered?: () => void;
  /** null clears the draft. */
  readonly civilUnrestDraft?: (resolution: CivilUnrestResolution | null) => void;
  readonly civilUnrestDelivered?: () => void;
  readonly wolfAttackStateDelivered?: () => void;
  readonly arbourVisionDelivered?: () => void;
  readonly ruleCallDelivered?: () => void;
}

export interface FacilitatorFeed {
  getState(): FacilitatorFeedState;
  /** Notifies on every feed state change. */
  observe(listener: () => void): () => void;
  /**
   * Opens the facilitator listeners for these authority facts; the returned function closes them and clears
   * every facilitator slice. A feed supports one connection at a time: disconnect before connecting again.
   */
  connect(authority: FacilitatorAuthority, reactions?: FacilitatorFeedReactions): () => void;
  /** Follows one arrest case; the returned function stops and clears it. */
  watchArrestCase(sessionId: string, targetUid: string): () => void;
  /**
   * Applies a command reply. `authorityKey` is mutationAuthorityKey() read when the request left; the reply is
   * dropped unless the feed is still connected under that same authority (#502).
   */
  update<K extends FacilitatorFeedProjection>(
    key: K,
    next: (current: FacilitatorFeedState[K]) => FacilitatorFeedState[K],
    authorityKey: string | null,
  ): void;
  /** Empties one projection, whatever authority filled it. */
  clear(key: FacilitatorFeedProjection): void;
  /** The authority key a facilitator command must hold now. */
  mutationAuthorityKey(): string | null;
  /**
   * The authority key the live manifest last verified, or null after revoke or disconnect. It does not recheck
   * the current authority facts, so compare it with mutationAuthorityKey().
   */
  lastVerifiedAuthorityKey(): string | null;
}

const INITIAL_STATE: FacilitatorFeedState = {
  status: 'idle',
  loading: true,
  instances: [],
  connectedPlayers: [],
  allPlayers: [],
  replacementEligibility: [],
  events: [],
  damageDraws: [],
  wolfAttackWindow: null,
  wolfAttackPreparation: null,
  wolfAttackState: null,
  wolfAssignment: null,
  wolfActionReceipt: null,
  wolfSuspicionHistory: [],
  wolfClueDisclosure: null,
  approachingVesselResponse: null,
  arrestPosseCalculation: null,
  arrestPosseCalculationGeneration: 0,
  arrestCase: null,
};

/** Every facilitator projection with nothing in it: what loss of authority leaves behind (#502). */
const EMPTY_PROJECTIONS = {
  instances: INITIAL_STATE.instances,
  connectedPlayers: INITIAL_STATE.connectedPlayers,
  allPlayers: INITIAL_STATE.allPlayers,
  replacementEligibility: INITIAL_STATE.replacementEligibility,
  events: INITIAL_STATE.events,
  damageDraws: INITIAL_STATE.damageDraws,
  wolfAttackWindow: INITIAL_STATE.wolfAttackWindow,
  wolfAttackPreparation: INITIAL_STATE.wolfAttackPreparation,
  wolfAttackState: INITIAL_STATE.wolfAttackState,
  wolfAssignment: INITIAL_STATE.wolfAssignment,
  wolfActionReceipt: INITIAL_STATE.wolfActionReceipt,
  wolfSuspicionHistory: INITIAL_STATE.wolfSuspicionHistory,
  wolfClueDisclosure: INITIAL_STATE.wolfClueDisclosure,
  approachingVesselResponse: INITIAL_STATE.approachingVesselResponse,
  arrestCase: INITIAL_STATE.arrestCase,
} as const satisfies Omit<Pick<FacilitatorFeedState, FacilitatorFeedProjection>, 'arrestPosseCalculation'>;

export function createFacilitatorFeed(
  loadListeners: LoadFacilitatorFeedListeners = loadFirestoreFacilitatorFeedListeners,
): FacilitatorFeed {
  let state = INITIAL_STATE;
  const observers = new Set<() => void>();
  let authorityGeneration = 0;
  let verifiedKey: string | null = null;

  const set = (patch: Partial<FacilitatorFeedState>): void => {
    const changed = (Object.keys(patch) as (keyof FacilitatorFeedState)[])
      .some((key) => !Object.is(patch[key], state[key]));
    if (!changed) return;
    state = { ...state, ...patch };
    for (const observer of [...observers]) observer();
  };
  const clearArrestPosseCalculation = (): void => set({
    arrestPosseCalculation: null,
    arrestPosseCalculationGeneration: state.arrestPosseCalculationGeneration + 1,
  });
  /** Clears every facilitator projection, in the feed and in the session store. */
  const clearEveryProjection = (patch: Partial<FacilitatorFeedState>): void => {
    set({ ...EMPTY_PROJECTIONS, ...patch });
    const store = useSessionStore.getState();
    store.setGmWolfCultIntelligence(null);
    store.setGmArbourVision(null);
    store.setGmFacilitatorRuleCall(null);
    store.setGmCrisisState(null);
    store.setGmZealotryResponse(null);
    store.setGmCivilUnrestResolution(null);
    clearArrestPosseCalculation();
  };

  function connect(authority: FacilitatorAuthority, reactions: FacilitatorFeedReactions = {}): () => void {
    const { sessionId, instanceId: localInstanceId } = authority;
    if (!authority.gmMode || !sessionId || authority.recoveryPending ||
        authority.connection !== 'live' || authority.freshness !== 'server') return () => undefined;
    const generation = authorityGeneration + 1;
    authorityGeneration = generation;
    let active = true;
    let authorityInvalidated = false;
    let crisisSubscribed = false;
    let stopInstances: () => void = () => undefined;
    let stopCrisisState: () => void = () => undefined;
    let stopApproachingVesselResponse: () => void = () => undefined;
    let stopZealotryResponse: () => void = () => undefined;
    let stopCivilUnrestResolution: () => void = () => undefined;
    let stopArrestPosseCalculation: () => void = () => undefined;
    let unsubscribe: () => void = () => undefined;
    // A persisted projection is not fresh GM authority. Hold no crisis data
    // while the callable-backed manifest proves this exact instance.
    useSessionStore.getState().setGmCrisisState(null);
    set({
      status: 'verifying',
      arrestPosseCalculation: null,
      arrestPosseCalculationGeneration: state.arrestPosseCalculationGeneration + 1,
    });
    reactions.authorityReset?.();
    const currentAuthorityKey = (): string | null => {
      const current = useSessionStore.getState();
      const currentInstance = current.gmInstance;
      const currentUid = current.me?.uid;
      if (
        !active || authorityInvalidated ||
        authorityGeneration !== generation ||
        current.gmRecoveryPending || current.connection !== 'live' ||
        current.sessionSnapshotFreshness !== 'server' ||
        current.session?.id !== sessionId || current.me?.role !== 'gm' ||
        !currentInstance || !currentUid ||
        currentUid !== currentInstance.uid ||
        currentInstance.sessionId !== sessionId ||
        currentInstance.id !== localInstanceId
      ) return null;
      return `${sessionId}:${currentUid}:${localInstanceId}:${generation}`;
    };
    /** A listener may still write: this connection is open and its authority was not revoked. */
    const delivering = (): boolean => active && !authorityInvalidated && authorityGeneration === generation;
    const verifiedAuthorityKey = (): string | null => {
      const currentKey = currentAuthorityKey();
      return currentKey && currentKey === verifiedKey ? currentKey : null;
    };
    const revokeAuthority = (): void => {
      if (!active || authorityInvalidated) return;
      authorityInvalidated = true;
      verifiedKey = null;
      stopCrisisState();
      stopCrisisState = () => undefined;
      stopApproachingVesselResponse();
      stopApproachingVesselResponse = () => undefined;
      stopZealotryResponse();
      stopZealotryResponse = () => undefined;
      stopCivilUnrestResolution();
      stopCivilUnrestResolution = () => undefined;
      stopArrestPosseCalculation();
      stopArrestPosseCalculation = () => undefined;
      stopInstances();
      stopInstances = () => undefined;
      unsubscribe();
      unsubscribe = () => undefined;
      clearEveryProjection({ status: 'revoked', loading: false });
      reactions.authorityReset?.();
      const store = useSessionStore.getState();
      reactions.civilUnrestDraft?.(null);
      if (
        store.session?.id === sessionId &&
        store.gmInstance?.id === localInstanceId
      ) {
        // A missing live manifest is not proof of explicit removal. Preserve
        // only the descriptor; reconnect must ask the server about its lease.
        store.setGmRecoveryPending(true);
        store.setSessionSnapshotFreshness('cache');
        store.setConnection('offline');
      }
    };
    void loadListeners().then(({
      subscribeConnectedPlayers,
      subscribeSessionPlayers,
      subscribeReplacementEligibility,
      subscribeDamageDraws,
      subscribeGmInstances,
      subscribeGmWolfAttackPreparation,
      subscribeGmWolfAttackState,
      subscribeGmWolfAttackWindow,
      subscribeGmWolfActionReceipt,
      subscribeGmWolfSuspicionHistory,
      subscribeGmWolfAssignment,
      subscribeGmWolfClueDisclosure,
      subscribeGmWolfCultIntelligence,
      subscribeGmArbourVision,
      subscribeGmFacilitatorRuleCall,
      subscribeGmCrisisState,
      subscribeGmApproachingVesselResponse,
      subscribeGmZealotryResponse,
      subscribeGmCivilUnrestResolution,
      subscribeGmArrestPosseCalculation,
      subscribeSessionEvents,
    }) => {
      if (!currentAuthorityKey()) return;
      stopInstances = subscribeGmInstances(
        sessionId,
        (next) => {
          if (!currentAuthorityKey()) return;
          set({ instances: next, loading: false });
          const store = useSessionStore.getState();
          const expected = store.gmInstance;
          const verified = next.find((instance) =>
            instance.id === localInstanceId &&
            instance.sessionId === sessionId &&
            instance.uid === store.me?.uid &&
            expected?.id === localInstanceId &&
            expected?.uid === store.me?.uid);
          if (!verified) {
            revokeAuthority();
            return;
          }
          if (store.communicationError?.code === 'gm-manifest-link') {
            store.setCommunicationError(null);
          }
          const authorityKey = currentAuthorityKey();
          if (!authorityKey || crisisSubscribed) return;
          crisisSubscribed = true;
          verifiedKey = authorityKey;
          set({ status: 'live' });
          stopArrestPosseCalculation = subscribeGmArrestPosseCalculation(sessionId, (next) => {
            if (!verifiedAuthorityKey()) return;
            const current = state.arrestPosseCalculation;
            set({
              arrestPosseCalculationGeneration: state.arrestPosseCalculationGeneration + 1,
              arrestPosseCalculation: current && next && next.revision < current.revision ? current : next,
            });
          }, () => {
            if (!verifiedAuthorityKey()) return;
            clearArrestPosseCalculation();
            useSessionStore.getState().setCommunicationError({
              code: 'gm-arrest-posse-link',
              message: 'The facilitator arrest calculation could not be refreshed.',
            });
          });
          stopCrisisState = subscribeGmCrisisState(sessionId, (crisis) => {
            if (!verifiedAuthorityKey()) return;
            const store = useSessionStore.getState();
            store.setGmCrisisState(crisis);
            if (crisis) reactions.crisisDraft?.(crisis);
            const response = store.gmZealotryResponse;
            const matchesDebatedCrisis = Boolean(
              crisis && response &&
              crisis.crisisKind === 'religious-zealotry' && crisis.state === 'debated' &&
              response.crisisId === crisis.crisisId && response.crisisRevision === crisis.revision,
            );
            if (matchesDebatedCrisis && response) {
              reactions.zealotryDraft?.(response);
            } else {
              store.setGmZealotryResponse(null);
              reactions.zealotryDraft?.(null);
            }
            reactions.crisisSettled?.();
            const civilResolution = store.gmCivilUnrestResolution;
            const matchesCivilCrisis = Boolean(
              crisis && civilResolution && crisis.crisisKind === 'civil-unrest' && crisis.state === 'debated' &&
              civilResolution.crisisId === crisis.crisisId && civilResolution.crisisRevision === crisis.revision,
            );
            if (matchesCivilCrisis && civilResolution) {
              reactions.civilUnrestDraft?.(civilResolution);
            } else if (!crisis && civilResolution) {
              // The private resolution listener may win the race with the
              // crisis listener. Hold the parsed record until the exact
              // crisis identity and revision arrive, then validate there.
              // A later mismatched crisis clears it below.
              store.setGmCivilUnrestResolution(civilResolution);
            } else {
              store.setGmCivilUnrestResolution(null);
              reactions.civilUnrestDraft?.(null);
            }
          }, () => {
            if (!verifiedAuthorityKey()) return;
            useSessionStore.getState().setCommunicationError({
              code: 'gm-crisis-link',
              message: 'The facilitator crisis projection could not be refreshed.',
            });
            revokeAuthority();
          });
          stopApproachingVesselResponse = subscribeGmApproachingVesselResponse(sessionId, (response) => {
            if (!verifiedAuthorityKey()) return;
            set({ approachingVesselResponse: response });
          });
          stopCivilUnrestResolution = subscribeGmCivilUnrestResolution(sessionId, (resolution) => {
            if (!verifiedAuthorityKey()) return;
            const store = useSessionStore.getState();
            const crisis = store.gmCrisisState;
            const matchesCivilCrisis = Boolean(
              crisis && resolution && crisis.crisisKind === 'civil-unrest' && crisis.state === 'debated' &&
              resolution.crisisId === crisis.crisisId && resolution.crisisRevision === crisis.revision,
            );
            if (matchesCivilCrisis && resolution) {
              store.setGmCivilUnrestResolution(resolution);
              reactions.civilUnrestDraft?.(resolution);
            } else if (!resolution) {
              store.setGmCivilUnrestResolution(null);
              reactions.civilUnrestDraft?.(null);
            } else if (!crisis) {
              store.setGmCivilUnrestResolution(resolution);
            } else {
              store.setGmCivilUnrestResolution(null);
              reactions.civilUnrestDraft?.(null);
            }
            reactions.civilUnrestDelivered?.();
          });
          stopZealotryResponse = subscribeGmZealotryResponse(sessionId, (response) => {
            if (!verifiedAuthorityKey()) return;
            const store = useSessionStore.getState();
            store.setGmZealotryResponse(response);
            const crisis = store.gmCrisisState;
            const matchesDebatedCrisis = Boolean(
              crisis && response &&
              crisis.crisisKind === 'religious-zealotry' && crisis.state === 'debated' &&
              response.crisisId === crisis.crisisId && response.crisisRevision === crisis.revision,
            );
            if (matchesDebatedCrisis && response) {
              reactions.zealotryDraft?.(response);
            } else {
              store.setGmZealotryResponse(null);
              reactions.zealotryDraft?.(null);
            }
            reactions.zealotryDelivered?.();
          });
        },
        () => {
          if (!currentAuthorityKey()) return;
          set({ loading: false });
          useSessionStore.getState().setCommunicationError({
            code: 'gm-manifest-link',
            message: 'The live GM instance manifest could not be refreshed.',
          });
          revokeAuthority();
        },
      );
      if (!currentAuthorityKey()) {
        stopInstances();
        stopInstances = () => undefined;
        return;
      }
      const stopWolfAttackWindow = subscribeGmWolfAttackWindow(
        sessionId,
        (next) => {
          if (!delivering()) return;
          const current = state.wolfAttackWindow;
          set({ wolfAttackWindow: current && next && next.revision < current.revision ? current : next });
        },
      );
      const stopWolfAttackPreparation = subscribeGmWolfAttackPreparation(
        sessionId,
        (next) => {
          if (!delivering()) return;
          const current = state.wolfAttackPreparation;
          set({ wolfAttackPreparation: current && next && next.revision < current.revision ? current : next });
        },
      );
      const stopWolfAttackState = subscribeGmWolfAttackState(
        sessionId,
        (next) => {
          if (!currentAuthorityKey()) return;
          reactions.wolfAttackStateDelivered?.();
          const current = state.wolfAttackState;
          set({ wolfAttackState: current && next && next.revision < current.revision ? current : next });
        },
      );
      const stopWolfAssignment = subscribeGmWolfAssignment(
        sessionId,
        (wolfAssignment) => { if (delivering()) set({ wolfAssignment }); },
      );
      const stopWolfActionReceipt = subscribeGmWolfActionReceipt(
        sessionId,
        (wolfActionReceipt) => { if (delivering()) set({ wolfActionReceipt }); },
      );
      const stopWolfSuspicionHistory = subscribeGmWolfSuspicionHistory(
        sessionId,
        (wolfSuspicionHistory) => { if (delivering()) set({ wolfSuspicionHistory }); },
      );
      const stopWolfClueDisclosure = subscribeGmWolfClueDisclosure(
        sessionId,
        (wolfClueDisclosure) => { if (delivering()) set({ wolfClueDisclosure }); },
      );
      const stopWolfCultIntelligence = subscribeGmWolfCultIntelligence(
        sessionId,
        (next) => {
          if (!delivering()) return;
          useSessionStore.getState().setGmWolfCultIntelligence(next);
        },
      );
      const stopArbourVision = subscribeGmArbourVision(sessionId, (next) => {
        if (!delivering()) return;
        reactions.arbourVisionDelivered?.();
        useSessionStore.getState().setGmArbourVision(next);
      });
      const stopFacilitatorRuleCall = subscribeGmFacilitatorRuleCall(sessionId, (next) => {
        if (!delivering()) return;
        reactions.ruleCallDelivered?.();
        useSessionStore.getState().setGmFacilitatorRuleCall(next);
      });
      const stopEvents = subscribeSessionEvents(
        sessionId,
        (events) => { if (delivering()) set({ events }); },
        () => useSessionStore.getState().setCommunicationError({
          code: 'gm-event-log-link',
          message: 'The live GM event log could not be refreshed.',
        }),
      );
      const stopDamageDraws = subscribeDamageDraws(
        sessionId,
        (damageDraws) => { if (delivering()) set({ damageDraws }); },
        () => useSessionStore.getState().setCommunicationError({
          code: 'gm-damage-log-link',
          message: 'The damage draw log could not be refreshed.',
        }),
      );
      const stopPlayers = subscribeConnectedPlayers(
        sessionId,
        (connectedPlayers) => { if (delivering()) set({ connectedPlayers }); },
        () => useSessionStore.getState().setCommunicationError({
          code: 'gm-player-roster-link',
          message: 'The connected player roster could not be refreshed.',
        }),
      );
      const stopAllPlayers = subscribeSessionPlayers(
        sessionId,
        (allPlayers) => { if (delivering()) set({ allPlayers }); },
        () => useSessionStore.getState().setCommunicationError({
          code: 'gm-replacement-roster-link',
          message: 'The replacement roster could not be refreshed.',
        }),
      );
      const stopReplacementEligibility = subscribeReplacementEligibility(
        sessionId,
        (replacementEligibility) => { if (delivering()) set({ replacementEligibility }); },
        () => useSessionStore.getState().setCommunicationError({
          code: 'gm-replacement-eligibility-link',
          message: 'Current replacement eligibility could not be refreshed.',
        }),
      );
      unsubscribe = () => {
        stopInstances();
        stopWolfAttackWindow();
        stopWolfAttackPreparation();
        stopWolfAttackState();
        stopWolfAssignment();
        stopWolfActionReceipt();
        stopWolfSuspicionHistory();
        stopWolfClueDisclosure();
        stopWolfCultIntelligence();
        stopArbourVision();
        stopFacilitatorRuleCall();
        stopCrisisState();
        stopApproachingVesselResponse();
        stopZealotryResponse();
        stopCivilUnrestResolution();
        stopArrestPosseCalculation();
        stopEvents();
        stopDamageDraws();
        stopPlayers();
        stopAllPlayers();
        stopReplacementEligibility();
      };
    });
    return () => {
      active = false;
      authorityInvalidated = true;
      authorityGeneration = Math.max(authorityGeneration, generation + 1);
      verifiedKey = null;
      unsubscribe();
      stopCrisisState();
      stopApproachingVesselResponse();
      stopZealotryResponse();
      stopCivilUnrestResolution();
      stopArrestPosseCalculation();
      clearEveryProjection({ status: 'idle', loading: true });
      reactions.civilUnrestDraft?.(null);
      reactions.authorityReset?.();
    };
  }

  function mutationAuthorityKey(): string | null {
    const current = useSessionStore.getState();
    if (
      current.me?.role !== 'gm' || !current.session?.id ||
      !current.gmInstance || current.gmInstance.sessionId !== current.session.id ||
      current.gmInstance.uid !== current.me.uid
    ) return null;
    return `${current.session.id}:${current.me.uid}:${current.gmInstance.id}:${authorityGeneration}`;
  }

  function watchArrestCase(sessionId: string, targetUid: string): () => void {
    let active = true;
    let stop: (() => void) | undefined;
    void loadListeners().then(({ subscribeGmArrestCase }) => {
      if (!active) return;
      stop = subscribeGmArrestCase(sessionId, targetUid, (next) => {
        if (active) set({ arrestCase: next });
      }, () => {
        if (active) set({ arrestCase: null });
      });
    });
    return () => {
      active = false;
      stop?.();
      set({ arrestCase: null });
    };
  }

  return {
    getState: () => state,
    observe(listener) {
      observers.add(listener);
      return () => { observers.delete(listener); };
    },
    connect,
    watchArrestCase,
    update(key, next, authorityKey) {
      if (state.status === 'idle' || state.status === 'revoked' ||
          authorityKey === null || authorityKey !== mutationAuthorityKey()) return;
      set({ [key]: next(state[key]) });
    },
    clear(key) {
      if (key === 'arrestPosseCalculation') clearArrestPosseCalculation();
      else set({ [key]: EMPTY_PROJECTIONS[key] });
    },
    mutationAuthorityKey,
    lastVerifiedAuthorityKey: () => verifiedKey,
  };
}

/** One facilitator feed for the lifetime of the calling component, and its current state. */
export function useFacilitatorFeed(
  loadListeners?: LoadFacilitatorFeedListeners,
): readonly [FacilitatorFeedState, FacilitatorFeed] {
  const [feed] = useState(() => createFacilitatorFeed(loadListeners));
  const [state, setState] = useState(feed.getState);
  useEffect(() => {
    const sync = () => setState(feed.getState());
    const stop = feed.observe(sync);
    sync();
    return stop;
  }, [feed]);
  return [state, feed];
}
