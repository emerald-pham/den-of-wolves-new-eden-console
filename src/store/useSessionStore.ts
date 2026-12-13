import { create } from 'zustand';
import { shallow } from 'zustand/shallow';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  CommissarPurgeAuthority,
  FacilitatorRuleCall,
  GameSession,
  GmInstance,
  LoyaltyCensus,
  Player,
  PrivateLoyalty,
  RoleBrief,
  Seat,
  SetupReceipt,
  TurnStartReplay,
  Voyage33MovementState,
  WolfCultIntelligence,
  ArbourVision,
  AwayMissionHand,
  AwayMissionHandPointer,
} from '@/types/game';
import type { DiseaseOutbreakDetails, CrisisKind, CrisisStateName, CrisisStateProjection, ZealotryResponse, ZealotryResponseAction, CivilUnrestResolution } from '@/types/crisis';
import { normalizeShuttleManifest } from '@/data/shuttles';
import { stripPersistedNavigationProjection } from '@/lib/navigationPrivacy';
import type { CommandErrorKind } from '@/lib/commandErrors';

export const SESSION_STORAGE_KEY = 'dow-new-eden-session';
export const GM_ACCESS_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
export type ConsoleMode = 'gm' | 'console' | 'press';

export type PendingCommand = (
  | {
      readonly kind: 'claimGmInstance';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly name: string;
        readonly deviceLabel: string;
      };
    }
  | {
      readonly kind: 'kickGmInstance' | 'releaseGmInstance';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly targetInstanceId: string;
        /** Stable server receipt identity for reconnect replay. */
        readonly requestId?: string;
      };
    }
  | {
      readonly kind: 'kickPlayer';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly targetUid: string;
        /** Stable server receipt identity for reconnect replay. */
        readonly requestId?: string;
      };
    }
  | {
      readonly kind: 'logoutGmAccess';
      readonly payload: {
        readonly sessionId: string | null;
        readonly instanceId: string | null;
      };
    }
  | {
      readonly kind: 'disconnectFromSession';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId?: string;
        /** Captured server-owned identity; absent only on legacy queued items. */
        readonly connectionGeneration?: number;
      };
    }
  | {
      readonly kind: 'fleeDestroyedShip';
      readonly payload: {
        readonly sessionId: string;
        readonly requestId: string;
        readonly expectedSetupRevision: number;
      };
    }
  | {
      readonly kind: 'setCapybaraEnabled';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly capybaraEnabled: boolean;
      };
    }
  | {
      readonly kind: 'setDioneEnabled';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly dioneEnabled: boolean;
      };
    }
  | {
      readonly kind: 'setPressEnabled';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly pressEnabled: boolean;
        readonly expectedRevision: number;
      };
    }
  | {
      readonly kind: 'setGmControlsLocked';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly locked: boolean;
      };
    }
  | {
      readonly kind: 'setDebriefMode';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly active: boolean;
      };
    }
  | {
      readonly kind: 'setActiveRoleEnabled';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly roleId: string;
        readonly enabled: boolean;
      };
    }
  | {
      readonly kind: 'applyRolePreset';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly playerCount: number;
      };
    }
  | {
      readonly kind: 'setActiveRoleConfiguration';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly activeRoleIds: readonly string[];
      };
    }
  | {
      readonly kind: 'confirmSetup';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedSetupRevision: number;
        readonly setup: {
          readonly playerCount: number;
          readonly chartId: 'A' | 'B' | 'C';
          readonly expansion: 'base' | 'capybara' | 'none';
          readonly turnLimit: 6 | 7 | 8;
          readonly dioneEnabled: boolean;
          readonly capybaraEnabled: boolean;
          readonly universalArbourEnabled: boolean;
          readonly wolfCultEnabled: boolean;
          readonly activeRoleIds: readonly string[];
        };
      };
    }
  | {
      readonly kind: 'setFacilitatorResponsibility';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedSetupRevision: number;
        readonly responsibility: 'main' | 'assistant';
        readonly mode: 'share' | 'handoff' | 'drop';
        readonly targetInstanceId?: string;
      };
    }
  | {
      readonly kind: 'setFacilitatorCensusNote';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly targetUid: string;
        readonly note: string;
      };
    }
  | {
      readonly kind: 'deliverWolfCultIntelligence';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly fortressCoordinate: string;
        readonly suppliesCoordinate: string;
        readonly agentUid: string;
        readonly codeWord: string;
      };
    }
  | {
      readonly kind: 'authorArbourVision';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly targetUid: string;
        readonly kind: ArbourVision['kind'];
        readonly text: string;
      };
    }
  | {
      readonly kind: 'authorFacilitatorRuleCall';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly ambiguity: string;
        readonly source: string;
        readonly decision: string;
        readonly audience: FacilitatorRuleCall['audience'];
        readonly recipientUid?: string;
        readonly supersedesCallId?: string;
      };
    }
  | {
      readonly kind: 'setCandidatePlanCheckpoint';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly planExists: boolean;
      };
    }
  | {
      readonly kind: 'transitionCrisis';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly crisisId: string;
        readonly state: CrisisStateName;
        readonly title: string;
        readonly details: string;
        readonly crisisKind?: CrisisKind;
        readonly configurationOverride?: string;
        readonly diseaseOutbreak?: DiseaseOutbreakDetails;
      };
    }
  | {
      readonly kind: 'setDiseaseQuarantine';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly action: 'activate' | 'release';
        readonly expectedCrisisRevision: number;
        readonly expectedQuarantineRevision: number;
      };
    }
  | {
      readonly kind: 'admitVoyage33';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly crisisId: string;
      };
    }
  | {
      readonly kind: 'recordZealotryResponse';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly crisisId: string;
        readonly actions: readonly ZealotryResponseAction[];
        readonly customResponse?: string;
        readonly rationale: string;
      };
    }
  | {
      readonly kind: 'submitCivilUnrestGrievance';
      readonly payload: {
        readonly sessionId: string;
        readonly requestId: string;
        readonly crisisId: string;
        readonly expectedCrisisRevision: number;
        readonly expectedGrievanceRevision: number;
        readonly affectedShipId?: string;
        readonly visibility: 'private' | 'public';
        readonly text: string;
      };
    }
  | {
      readonly kind: 'recordCivilUnrestResolution';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly expectedRevision: number;
        readonly crisisId: string;
        readonly presidentResponse: string;
        readonly consequence: string;
        readonly rationale: string;
      };
    }
  | {
      readonly kind: 'claimSeat';
      readonly payload: {
        readonly sessionId: string;
        readonly seatId: string;
        readonly requestId: string;
        readonly expectedSetupRevision: number;
      };
    }
  | {
      readonly kind: 'releaseSeat';
      readonly payload: {
        readonly sessionId: string;
        readonly seatId: string;
        readonly requestId: string;
        readonly expectedSetupRevision: number;
        readonly instanceId?: string;
        readonly reason?: string;
      };
    }
  | {
      readonly kind: 'assignRole';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly targetUid: string;
        readonly roleId: string;
      };
    }
  | {
      readonly kind: 'releaseRole';
      readonly payload: {
        readonly sessionId: string;
        readonly instanceId: string;
        readonly requestId: string;
        readonly targetUid: string;
      };
    }
  | {
      readonly kind: 'popShipConfetti';
      readonly payload: {
        readonly sessionId: string;
        readonly shipId: string;
        readonly roleId: string;
        readonly instanceId?: string;
      };
    }
) & {
  /** The outbox entry id; Ship Confetti also sends it as its request id. */
  readonly id: string;
  readonly createdAt: string;
  /** Present only when the original action had accepted server authority. */
  readonly queuedWithServerAuthority?: true;
};

export interface CommunicationError {
  readonly kind?: CommandErrorKind;
  readonly code: string;
  readonly message: string;
  readonly retryAfterSeconds?: number;
  /** A queued action was not completed while the reselect instruction was up. */
  readonly queuedCommandNotCompleted?: true;
  /** One such action was queued after this notice was raised, or when is unknown (#461 story 48). */
  readonly queuedAfterChange?: true;
  /** When the reselect instruction was raised. */
  readonly issuedAt?: string;
  /**
   * A rate-limited resume's retry time, in epoch milliseconds (#692): its wait line counts down to it, and it is up
   * until then, when the app sends the reclaiming resume.
   */
  readonly retryAt?: number;
}

/**
 * The GM claim this browser sent and has not yet heard back about (#672). The browser makes up the
 * claim's instance id, so this is the only record of it if the page reloads before the reply is
 * applied. It is a pointer, never GM authority: the reconnect adopts only an instance the server
 * lists for this member under this id.
 */
export interface GmClaimInFlight {
  readonly sessionId: string;
  readonly uid: string;
  readonly instanceId: string;
}

/**
 * A `resumeSession` the server refused for its rate limit: this session's automatic resumes wait until the retry time
 * (#692). Kept here rather than in the session service, so a view can say how long the wait has left (N8). Never
 * persisted: a reload asks the server again.
 */
export interface ResumeRateLimitHold {
  readonly sessionId: string;
  readonly uid: string;
  /** The server's retry time, in epoch milliseconds. */
  readonly retryAtMs: number;
  /** The connect attempt that recorded it; only a later accepted resume ends it early. */
  readonly requestGeneration: number;
}

/**
 * Local (per-browser) view state only.
 *
 * Authoritative state lives in Firestore and is mutated through callable
 * Cloud Functions. This store holds the last snapshot the client received plus
 * purely local UI concerns, so a component never has to decide which is which.
 */
interface SessionState {
  session: GameSession | null;
  seats: readonly Seat[];
  me: Player | null;
  gmInstance: GmInstance | null;
  gmClaimInFlight: GmClaimInFlight | null;
  /** Ephemeral holding state; never a source of GM authority. */
  gmRecoveryPending: boolean;
  /** Fences recovery replies against newer own-player callbacks, even identical demotions. */
  gmRecoveryMemberRevision: number;
  gmAccessAuthenticatedAt: number | null;
  turnStartReplay: TurnStartReplay | null;
  privateLoyalty: PrivateLoyalty | null;
  roleBrief: RoleBrief | null;
  /** True only while the current identity's private subscription is hydrating. */
  roleBriefLoading: boolean;
  awayMissionHandPointer: AwayMissionHandPointer | null;
  awayMissionHand: AwayMissionHand | null;
  awayMissionHandPointers: readonly AwayMissionHandPointer[];
  awayMissionHands: readonly AwayMissionHand[];
  gmAwayMissionHandPointers: readonly AwayMissionHandPointer[];
  gmLoyaltyCensus: LoyaltyCensus | null;
  wolfCultIntelligence: WolfCultIntelligence | null;
  gmWolfCultIntelligence: WolfCultIntelligence | null;
  arbourVision: ArbourVision | null;
  gmArbourVision: ArbourVision | null;
  facilitatorRuleCall: FacilitatorRuleCall | null;
  gmFacilitatorRuleCall: FacilitatorRuleCall | null;
  gmCrisisState: CrisisStateProjection | null;
  gmZealotryResponse: ZealotryResponse | null;
  gmCivilUnrestResolution: CivilUnrestResolution | null;
  gmSetupReceipt: SetupReceipt | null;
  commissarPurgeAuthority: CommissarPurgeAuthority | null;
  pendingCommands: readonly PendingCommand[];
  communicationError: CommunicationError | null;
  resumeRateLimitHold: ResumeRateLimitHold | null;
  mode: ConsoleMode | null;
  lastRoute: string | null;
  connection: 'idle' | 'connecting' | 'live' | 'offline';
  sessionSnapshotFreshness: 'unknown' | 'cache' | 'server';
  /**
   * The current `connecting` attempt began on a live, server-fresh view (a
   * return to the tab). The view is still unverified until the attempt
   * settles; read it through `selectResumingLiveView` (#666).
   */
  resumingLiveView: boolean;
  /** A fresh server-backed GM movement projection has been accepted for this identity. */
  voyage33MovementProjectionFresh: boolean;
  /** A local-storage snapshot was restored before this browser revalidated it. */
  persistedSessionSnapshot: boolean;
  /** Changes when a join or resume replaces identity and clears private projections. */
  identityHydrationRevision: number;

  setSession: (session: GameSession | null) => void;
  setIdentity: (session: GameSession, me: Player) => void;
  setSeats: (seats: readonly Seat[]) => void;
  setMe: (me: Player | null) => void;
  setGmInstance: (instance: GmInstance | null) => void;
  setGmClaimInFlight: (claim: GmClaimInFlight | null) => void;
  setGmRecoveryPending: (pending: boolean) => void;
  setGmAccessAuthenticatedAt: (authenticatedAt: number | null) => void;
  clearGmAccess: () => void;
  setTurnStartReplay: (replay: TurnStartReplay | null) => void;
  setPrivateLoyalty: (loyalty: PrivateLoyalty | null) => void;
  setRoleBrief: (brief: RoleBrief | null, loading?: boolean) => void;
  setAwayMissionHandPointer: (pointer: AwayMissionHandPointer | null) => void;
  setAwayMissionHand: (hand: AwayMissionHand | null) => void;
  setAwayMissionHandPointers: (pointers: readonly AwayMissionHandPointer[]) => void;
  setAwayMissionHands: (hands: readonly AwayMissionHand[]) => void;
  setGmAwayMissionHandPointers: (pointers: readonly AwayMissionHandPointer[]) => void;
  setGmLoyaltyCensus: (census: LoyaltyCensus | null) => void;
  setWolfCultIntelligence: (intelligence: WolfCultIntelligence | null) => void;
  setGmWolfCultIntelligence: (intelligence: WolfCultIntelligence | null) => void;
  setArbourVision: (vision: ArbourVision | null) => void;
  setGmArbourVision: (vision: ArbourVision | null) => void;
  setFacilitatorRuleCall: (call: FacilitatorRuleCall | null) => void;
  setGmFacilitatorRuleCall: (call: FacilitatorRuleCall | null) => void;
  setGmCrisisState: (state: CrisisStateProjection | null) => void;
  setGmZealotryResponse: (response: ZealotryResponse | null) => void;
  setGmCivilUnrestResolution: (resolution: CivilUnrestResolution | null) => void;
  setGmSetupReceipt: (receipt: SetupReceipt | null) => void;
  setCommissarPurgeAuthority: (authority: CommissarPurgeAuthority | null) => void;
  enqueueCommand: (command: PendingCommand) => void;
  removeCommand: (id: string) => void;
  setCommunicationError: (error: CommunicationError | null) => void;
  setResumeRateLimitHold: (hold: ResumeRateLimitHold | null) => void;
  /**
   * Record that a queued action was not completed on the reselect instruction
   * without replacing it. Returns false when no reselect instruction is up, so
   * the caller reports the problem on its own.
   */
  /** `queuedAt` is when the action that was not completed was queued. */
  markQueuedCommandNotCompleted: (queuedAt?: string) => boolean;
  setMode: (mode: ConsoleMode | null) => void;
  setLastRoute: (lastRoute: string | null) => void;
  setConnection: (
    connection: SessionState['connection'],
    options?: { readonly resumingLiveView?: boolean },
  ) => void;
  setSessionSnapshotFreshness: (freshness: SessionState['sessionSnapshotFreshness']) => void;
  setVoyage33MovementProjectionFresh: (fresh: boolean) => void;
  setVoyage33MovementProjection: (movement: Voyage33MovementState | undefined, fresh: boolean) => void;
  disconnect: () => void;
  reset: () => void;
}

const initial = {
  session: null,
  seats: [] as readonly Seat[],
  me: null,
  gmInstance: null,
  gmClaimInFlight: null,
  gmRecoveryPending: false,
  gmRecoveryMemberRevision: 0,
  gmAccessAuthenticatedAt: null,
  turnStartReplay: null,
  privateLoyalty: null,
  roleBrief: null,
  roleBriefLoading: false,
  awayMissionHandPointer: null,
  awayMissionHand: null,
  awayMissionHandPointers: [] as readonly AwayMissionHandPointer[],
  awayMissionHands: [] as readonly AwayMissionHand[],
  gmAwayMissionHandPointers: [] as readonly AwayMissionHandPointer[],
  gmLoyaltyCensus: null,
  wolfCultIntelligence: null,
  gmWolfCultIntelligence: null,
  arbourVision: null,
  gmArbourVision: null,
  facilitatorRuleCall: null,
  gmFacilitatorRuleCall: null,
  gmCrisisState: null,
  gmZealotryResponse: null,
  gmCivilUnrestResolution: null,
  gmSetupReceipt: null,
  commissarPurgeAuthority: null,
  pendingCommands: [] as readonly PendingCommand[],
  communicationError: null,
  resumeRateLimitHold: null,
  mode: null,
  lastRoute: null,
  connection: 'idle',
  sessionSnapshotFreshness: 'unknown',
  resumingLiveView: false,
  voyage33MovementProjectionFresh: false,
  persistedSessionSnapshot: false,
  identityHydrationRevision: 0,
} satisfies Pick<
  SessionState,
  'session' | 'seats' | 'me' | 'gmInstance' | 'gmClaimInFlight' | 'gmRecoveryPending' | 'gmRecoveryMemberRevision' | 'gmAccessAuthenticatedAt' | 'turnStartReplay' | 'pendingCommands' |
  'privateLoyalty' | 'roleBrief' | 'roleBriefLoading' | 'awayMissionHandPointer' | 'awayMissionHand' | 'awayMissionHandPointers' | 'awayMissionHands' | 'gmAwayMissionHandPointers' | 'gmLoyaltyCensus' | 'wolfCultIntelligence' | 'gmWolfCultIntelligence' | 'arbourVision' | 'gmArbourVision' | 'facilitatorRuleCall' | 'gmFacilitatorRuleCall' | 'gmCrisisState' | 'gmZealotryResponse' | 'gmCivilUnrestResolution' | 'gmSetupReceipt' | 'commissarPurgeAuthority' | 'communicationError' | 'resumeRateLimitHold' | 'mode' | 'lastRoute' | 'connection' |
  'sessionSnapshotFreshness' | 'resumingLiveView' | 'voyage33MovementProjectionFresh' |
  'persistedSessionSnapshot' | 'identityHydrationRevision'
>;

function clearVoyageMovement(session: GameSession | null): GameSession | null {
  if (!session || session.voyage33Movement === undefined) return session;
  const next = { ...session };
  delete next.voyage33Movement;
  return next;
}

function normalizePersistedSession(session: GameSession | null | undefined): GameSession | null {
  if (!session) return null;
  const manifest = normalizeShuttleManifest(
    session.shuttleDockings,
    session.shuttleVisitLog,
    session.activeRoleIds,
    session.playerCount,
    Object.keys(session.retainedShuttles ?? {}),
    session.memberSessionScope !== undefined,
  );
  return {
    ...stripPersistedNavigationProjection(session),
    shuttleDockings: manifest.dockings,
    shuttleVisitLog: manifest.visits,
  };
}

function samePrivateAssignment(previous: Player | null, next: Player | null): boolean {
  return previous !== null && next !== null &&
    previous.uid === next.uid && previous.sessionId === next.sessionId &&
    previous.role === next.role &&
    (previous.assignedRoleId ?? null) === (next.assignedRoleId ?? null) &&
    (previous.replacementRoleId ?? null) === (next.replacementRoleId ?? null) &&
    (previous.replacementStatus ?? null) === (next.replacementStatus ?? null);
}

/** Disconnect and logout: the user's explicit cleanup decision, kept through local teardown and account changes. */
export function isCleanupCommand(command: PendingCommand): boolean {
  return command.kind === 'disconnectFromSession' || command.kind === 'logoutGmAccess';
}

/**
 * Queued commands carry the previous account's private payloads (census note
 * bodies, Wolf Cult intelligence). A different account on the same browser
 * inherits only the cleanup commands a disconnect would also keep. A role
 * reassignment for the same account keeps the queue: each command is replayed
 * with its original request ID and the server re-authorizes it against the
 * current roster, so a refusal writes nothing and is shown to the player.
 */
function pendingCommandsForIdentity(
  previous: Player | null,
  next: Player | null,
  pendingCommands: readonly PendingCommand[],
): readonly PendingCommand[] {
  return previous && next && previous.uid !== next.uid
    ? pendingCommands.filter(isCleanupCommand)
    : pendingCommands;
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set, get) => ({
      ...initial,
      setSession: (session) => set((state) => {
        const changedSession = state.session?.id !== session?.id;
        const safeSession = clearVoyageMovement(session);
        const preservedMovement = !changedSession && state.voyage33MovementProjectionFresh
          ? state.session?.voyage33Movement
          : undefined;
        return {
          session: safeSession && preservedMovement
            ? { ...safeSession, voyage33Movement: preservedMovement }
            : safeSession,
          ...(session === null ? {
            persistedSessionSnapshot: false,
            voyage33MovementProjectionFresh: false,
          } : {}),
          ...(changedSession && session !== null ? { voyage33MovementProjectionFresh: false } : {}),
        };
      }),
      setIdentity: (session, me) => set((state) => ({
        ...(state.session?.id !== session.id || state.me?.uid !== me.uid
          ? { gmRecoveryPending: false, gmClaimInFlight: null } : {}),
        pendingCommands: pendingCommandsForIdentity(state.me, me, state.pendingCommands),
        session: clearVoyageMovement(session), me, roleBrief: null, awayMissionHandPointer: null, awayMissionHand: null,
        roleBriefLoading: me.role === 'player',
        privateLoyalty: samePrivateAssignment(state.me, me) ? state.privateLoyalty : null,
        awayMissionHandPointers: [], awayMissionHands: [],
        gmAwayMissionHandPointers: [], wolfCultIntelligence: null, gmWolfCultIntelligence: null,
        arbourVision: null, gmArbourVision: null, facilitatorRuleCall: null,
        gmFacilitatorRuleCall: null, gmCrisisState: null, gmZealotryResponse: null, gmCivilUnrestResolution: null, commissarPurgeAuthority: null,
        identityHydrationRevision: state.identityHydrationRevision + 1,
        voyage33MovementProjectionFresh: false,
      })),
      setSeats: (seats) => set({ seats }),
      // Presence snapshots often carry the same player fields. Avoid notifying
      // the entire UI and serializing the full persisted session in that case.
      setMe: (me) => {
        const previous = get().me;
        if (!shallow(previous, me) || get().gmRecoveryPending) set((state) => {
          const losesGmAuthority = me?.role !== 'gm' || me.sessionId !== state.session?.id ||
            me.uid !== state.gmInstance?.uid || state.gmInstance?.sessionId !== state.session?.id;
          const pendingCommands = pendingCommandsForIdentity(previous, me, state.pendingCommands);
          return {
            me,
            ...(pendingCommands !== state.pendingCommands ? { pendingCommands } : {}),
            ...(state.gmRecoveryPending ? { gmRecoveryMemberRevision: state.gmRecoveryMemberRevision + 1 } : {}),
            ...(!samePrivateAssignment(previous, me) ? { privateLoyalty: null } : {}),
            ...(losesGmAuthority ? {
              session: clearVoyageMovement(state.session),
              voyage33MovementProjectionFresh: false,
            } : {}),
          };
        });
      },
      setGmInstance: (gmInstance) => set((state) => {
        const sameClaim = state.gmInstance?.id === gmInstance?.id &&
          state.gmInstance?.sessionId === gmInstance?.sessionId &&
          state.gmInstance?.uid === gmInstance?.uid;
        const claimMatchesCurrentGm = !!gmInstance && state.me?.role === 'gm' &&
          gmInstance.sessionId === state.session?.id && gmInstance.uid === state.me.uid;
        return {
          gmInstance,
          // A browser holds one GM claim: once it has one, no earlier claim is still in flight.
          ...(gmInstance ? { gmClaimInFlight: null } : {}),
          ...(!gmInstance || !sameClaim ? { gmRecoveryPending: false } : {}),
          ...(!sameClaim || !claimMatchesCurrentGm ? {
            session: clearVoyageMovement(state.session),
            voyage33MovementProjectionFresh: false,
          } : {}),
        };
      }),
      setGmClaimInFlight: (gmClaimInFlight) => set({ gmClaimInFlight }),
      setGmRecoveryPending: (gmRecoveryPending) => set({ gmRecoveryPending }),
      setGmAccessAuthenticatedAt: (gmAccessAuthenticatedAt) => set({ gmAccessAuthenticatedAt }),
      clearGmAccess: () => set({ gmAccessAuthenticatedAt: null }),
      setTurnStartReplay: (turnStartReplay) => set({ turnStartReplay }),
      setPrivateLoyalty: (privateLoyalty) => set({ privateLoyalty }),
      setRoleBrief: (roleBrief, loading = false) => set({ roleBrief, roleBriefLoading: roleBrief === null && loading }),
      setAwayMissionHandPointer: (awayMissionHandPointer) => set({ awayMissionHandPointer }),
      setAwayMissionHand: (awayMissionHand) => set({ awayMissionHand }),
      setAwayMissionHandPointers: (awayMissionHandPointers) => set({
        awayMissionHandPointers,
        awayMissionHandPointer: awayMissionHandPointers[0] ?? null,
      }),
      setAwayMissionHands: (awayMissionHands) => set({
        awayMissionHands,
        awayMissionHand: awayMissionHands[0] ?? null,
      }),
      setGmAwayMissionHandPointers: (gmAwayMissionHandPointers) => set({ gmAwayMissionHandPointers }),
      setGmLoyaltyCensus: (gmLoyaltyCensus) => set({ gmLoyaltyCensus }),
      setWolfCultIntelligence: (wolfCultIntelligence) => set({ wolfCultIntelligence }),
      setGmWolfCultIntelligence: (gmWolfCultIntelligence) => set({ gmWolfCultIntelligence }),
      setArbourVision: (arbourVision) => set({ arbourVision }),
      setGmArbourVision: (gmArbourVision) => set({ gmArbourVision }),
      setFacilitatorRuleCall: (facilitatorRuleCall) => set({ facilitatorRuleCall }),
      setGmFacilitatorRuleCall: (gmFacilitatorRuleCall) => set({ gmFacilitatorRuleCall }),
      setGmCrisisState: (gmCrisisState) => set({ gmCrisisState }),
      setGmZealotryResponse: (gmZealotryResponse) => set({ gmZealotryResponse }),
      setGmCivilUnrestResolution: (gmCivilUnrestResolution) => set({ gmCivilUnrestResolution }),
      setGmSetupReceipt: (gmSetupReceipt) => set({ gmSetupReceipt }),
      setCommissarPurgeAuthority: (commissarPurgeAuthority) => set({ commissarPurgeAuthority }),
      enqueueCommand: (command) =>
        set((state) => ({ pendingCommands: [...state.pendingCommands, command] })),
      removeCommand: (id) =>
        set((state) => ({
          pendingCommands: state.pendingCommands.filter((command) => command.id !== id),
        })),
      setCommunicationError: (communicationError) => set({ communicationError }),
      setResumeRateLimitHold: (resumeRateLimitHold) => set({ resumeRateLimitHold }),
      markQueuedCommandNotCompleted: (queuedAt) => {
        const notice = get().communicationError;
        if (notice?.kind !== 'station-selection-required') return false;
        const queuedTime = queuedAt === undefined ? Number.NaN : Date.parse(queuedAt);
        const issuedTime = notice.issuedAt === undefined ? Number.NaN : Date.parse(notice.issuedAt);
        // Only an action known to predate the notice is "from before the change".
        const queuedAfterChange = !(queuedTime < issuedTime);
        if (!notice.queuedCommandNotCompleted || (queuedAfterChange && !notice.queuedAfterChange)) {
          set({ communicationError: {
            ...notice,
            queuedCommandNotCompleted: true,
            ...(queuedAfterChange || notice.queuedAfterChange ? { queuedAfterChange: true } : {}),
          } });
        }
        return true;
      },
      setMode: (mode) => set({ mode }),
      setLastRoute: (lastRoute) => { if (get().lastRoute !== lastRoute) set({ lastRoute }); },
      setConnection: (connection, options) => {
        if (get().connection === connection) return;
        set((state) => ({
          connection,
          // Only a `connecting` attempt can be the resume of a live view; any
          // other connection ends it.
          resumingLiveView: connection === 'connecting' && options?.resumingLiveView === true,
          ...(connection === 'live' ? {} : {
            session: clearVoyageMovement(state.session),
            voyage33MovementProjectionFresh: false,
          }),
        }));
      },
      setSessionSnapshotFreshness: (sessionSnapshotFreshness) => {
        if (get().sessionSnapshotFreshness !== sessionSnapshotFreshness) {
          set((state) => ({
            sessionSnapshotFreshness,
            ...(sessionSnapshotFreshness === 'server' ? {} : {
              session: clearVoyageMovement(state.session),
              voyage33MovementProjectionFresh: false,
            }),
            ...(sessionSnapshotFreshness === 'server' || sessionSnapshotFreshness === 'unknown'
              ? { persistedSessionSnapshot: false }
              : {}),
          }));
        }
      },
      setVoyage33MovementProjectionFresh: (voyage33MovementProjectionFresh) => {
        if (get().voyage33MovementProjectionFresh !== voyage33MovementProjectionFresh) {
          set((state) => ({
            voyage33MovementProjectionFresh,
            ...(voyage33MovementProjectionFresh ? {} : { session: clearVoyageMovement(state.session) }),
          }));
        }
      },
      setVoyage33MovementProjection: (movement, fresh) => set((state) => {
        if (!state.session) return { voyage33MovementProjectionFresh: false };
        const next = { ...state.session };
        if (fresh && movement) next.voyage33Movement = movement;
        else delete next.voyage33Movement;
        return {
          session: next,
          voyage33MovementProjectionFresh: fresh,
        };
      }),
      disconnect: () =>
        set((state) => ({
          session: null,
          seats: [],
          me: null,
          gmInstance: null,
          gmClaimInFlight: null,
          gmRecoveryPending: false,
          turnStartReplay: null,
          privateLoyalty: null,
          roleBrief: null,
          roleBriefLoading: false,
          awayMissionHandPointer: null,
          awayMissionHand: null,
          awayMissionHandPointers: [],
          awayMissionHands: [],
          gmAwayMissionHandPointers: [],
          gmLoyaltyCensus: null,
          wolfCultIntelligence: null,
          gmWolfCultIntelligence: null,
          arbourVision: null,
          gmArbourVision: null,
          facilitatorRuleCall: null,
          gmFacilitatorRuleCall: null,
          gmCrisisState: null,
          gmZealotryResponse: null,
          gmCivilUnrestResolution: null,
          gmSetupReceipt: null,
          commissarPurgeAuthority: null,
          mode: null,
          lastRoute: null,
          sessionSnapshotFreshness: 'unknown',
          voyage33MovementProjectionFresh: false,
          persistedSessionSnapshot: false,
          identityHydrationRevision: state.identityHydrationRevision + 1,
          // Queued disconnect and logout commands must survive local teardown
          // so the server can receive the user's explicit cleanup decision.
          pendingCommands: state.pendingCommands.filter(isCleanupCommand),
        })),
      reset: () => set({ ...initial }),
    }),
    {
      name: SESSION_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ session, me, gmInstance, gmClaimInFlight, gmAccessAuthenticatedAt, pendingCommands, mode, lastRoute }) => ({
        session: session ? stripPersistedNavigationProjection(session) : null,
        me,
        gmInstance,
        // Only the id of a claim in flight survives a reload, so the reconnect can find what the server
        // committed (#672). The claim itself is never sent again.
        gmClaimInFlight,
        gmAccessAuthenticatedAt,
        // A GM claim is deliberately not replayed after a reload; access must
        // be freshly authorized by the current browser login state.
        pendingCommands: pendingCommands.filter((command) => command.kind !== 'claimGmInstance'),
        mode,
        lastRoute,
      }),
      merge: (persisted, current) => {
        const restored = persisted && typeof persisted === 'object'
          ? persisted as Partial<SessionState>
          : {};
        const hasRestoredSession = Object.hasOwn(restored, 'session');
        const restoredSession = hasRestoredSession
          ? normalizePersistedSession(restored.session)
          : current.session;
        return {
          ...current,
          ...restored,
          // Connection and freshness are runtime authority, never persisted
          // input. A restored session is renderable only as a cache snapshot.
          connection: current.connection,
          // The resume rate-limit hold is runtime state the server's refusal sets (#692 N8). One written into storage
          // by hand would hold every automatic resume for the page's life (0.6.4 lane 3 review S1).
          resumeRateLimitHold: current.resumeRateLimitHold,
          // Only object entries of the stored queue are commands; anything else would break every command that reads
          // the queue, sign-out included (review N6).
          pendingCommands: Array.isArray(restored.pendingCommands)
            ? restored.pendingCommands.filter((command): command is PendingCommand =>
              typeof command === 'object' && command !== null && !Array.isArray(command))
            : current.pendingCommands,
          gmRecoveryPending: false,
          gmRecoveryMemberRevision: current.gmRecoveryMemberRevision + 1,
          session: restoredSession,
          sessionSnapshotFreshness: hasRestoredSession && restoredSession
            ? 'cache'
            : current.sessionSnapshotFreshness,
          voyage33MovementProjectionFresh: false,
          persistedSessionSnapshot: hasRestoredSession && restoredSession !== null,
          identityHydrationRevision: current.identityHydrationRevision,
          roleBriefLoading: current.roleBriefLoading,
        };
      },
    },
  ),
);

/** The connection is live and the session snapshot came from the server: current authority. */
export const selectHasLiveServerSnapshot = (
  state: Pick<SessionState, 'connection' | 'sessionSnapshotFreshness'>,
): boolean => state.connection === 'live' && state.sessionSnapshotFreshness === 'server';

/**
 * A reconnect that began on a live, server-fresh view is still in flight. The
 * view is unverified (it is not `selectHasLiveServerSnapshot`), but it was
 * live a moment ago, so it may stay on screen, held, and marked reconnecting
 * rather than offline (#666).
 */
export const selectResumingLiveView = (
  state: Pick<SessionState, 'connection' | 'resumingLiveView' | 'session'>,
): boolean => state.resumingLiveView && state.connection === 'connecting' && state.session !== null;

export const selectIsGm = (state: SessionState): boolean =>
  state.me?.role === 'gm' && state.gmInstance !== null &&
  state.gmInstance.sessionId === state.session?.id;

export const selectGmAccessAuthenticated = (
  state: { gmAccessAuthenticatedAt: number | null },
  now = Date.now(),
): boolean => {
  const authenticatedAt = state.gmAccessAuthenticatedAt;
  return typeof authenticatedAt === 'number' && Number.isFinite(authenticatedAt) &&
    now >= authenticatedAt && now - authenticatedAt < GM_ACCESS_TIMEOUT_MS;
};

/**
 * What the status light in the header shows.
 *
 * Two independent connections matter to a player: the one to Firebase, and the
 * one to a session. Green means both; yellow means Firebase only; red means the
 * Firebase link is down, which makes any session state on screen stale whether
 * or not a session is still loaded.
 */
export type ConnectionStatus = 'red' | 'yellow' | 'green';

export const selectConnectionStatus = (state: SessionState): ConnectionStatus => {
  if (state.connection !== 'live') return 'red';
  return state.session && state.me ? 'green' : 'yellow';
};
