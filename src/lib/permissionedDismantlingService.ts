import { ClientGuardError } from './clientGuardError';
import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { db } from './firestore';
import type { ActionSpec } from './commandClient';
import { hasFreshSessionAuthority, requireFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import { dismantlingRewardFor, PERMISSIONED_DISMANTLING_CRAFT_IDS } from '@/data/shuttles';
import type { GameSession, Player } from '@/types/game';
import type { ShuttleId } from '@/types/identifiers';

export type PermissionedDismantlingStatus = 'pending' | 'consented' | 'declined' | 'revoked' | 'applied';

interface DismantlingInboxBase {
  readonly type: 'permissioned-dismantling-inbox';
  readonly sessionId: string;
  readonly targetShipId: string;
  readonly proposalId: string;
  readonly proposerUid: string;
  readonly targetConsoleId: string;
  readonly targetRevision: number;
  readonly status: PermissionedDismantlingStatus;
  readonly consentId: string | null;
  readonly updatedAt: unknown;
}

/** A craft whose typed shuttle config grants materials to the dismantled ship. */
export interface MaterialsDismantlingInbox extends DismantlingInboxBase {
  readonly craftId: ShuttleId;
  readonly materialGain: 3;
  readonly materialsAfter: number | null;
}

/** A craft whose typed shuttle config grants Scrap to the Capybara ledger (PC10-C1). */
export interface ScrapDismantlingInbox extends DismantlingInboxBase {
  readonly craftId: ShuttleId;
  readonly scrapGain: 1;
  readonly scrapAfter: number | null;
}

export type PermissionedDismantlingInbox = MaterialsDismantlingInbox | ScrapDismantlingInbox;

export interface DismantlingProposalCommand {
  readonly proposalId: string;
  readonly craftId: ShuttleId;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
}

export interface DismantlingProposalReply {
  readonly status: 'proposed' | 'replayed';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly craftId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly targetRevision: number;
  readonly controlRevision: number;
  readonly materialGain?: 3;
  readonly scrapGain?: 1;
}

export interface DismantlingStaleProposalReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly expectedTargetRevision: number;
  readonly currentTargetRevision: number;
  readonly expectedControlRevision: number;
  readonly currentControlRevision: number;
}

export type DismantlingProposalResult = DismantlingProposalReply | DismantlingStaleProposalReply;

export interface DismantlingConsentReply {
  readonly status: 'consented' | 'replayed';
  readonly consentStatus: 'granted' | 'revoked' | 'consumed';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly targetRevision: number;
}

export interface DismantlingRevokeReply {
  readonly status: 'revoked' | 'replayed';
  readonly sessionId: string;
  readonly proposalId: string;
  readonly consentId: string;
}

export interface DismantlingDeclineReply {
  readonly status: 'declined' | 'replayed';
  readonly sessionId: string;
  readonly proposalId: string;
}

export interface DismantlingApplyReply {
  readonly status: 'applied' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly proposalId: string;
  readonly consentId: string;
  readonly targetShipId: string;
  readonly targetConsoleId: string;
  readonly targetRevision: number;
  readonly materialGain?: 3;
  readonly materialsAfter?: number;
  readonly scrapGain?: 1;
  readonly scrapAfter?: number;
}

const INBOX_BASE_KEYS = [
  'type', 'sessionId', 'targetShipId', 'proposalId', 'proposerUid', 'craftId',
  'targetConsoleId', 'targetRevision', 'status', 'consentId', 'updatedAt',
] as const;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

type RewardKeys = Readonly<{ gain: 'materialGain' | 'scrapGain'; value: number; after: 'materialsAfter' | 'scrapAfter'; otherGain: 'materialGain' | 'scrapGain' }>;

/** Each craft carries exactly one printed reward field, from its typed shuttle config. */
function reward(craftId: unknown): RewardKeys | undefined {
  const configured = dismantlingRewardFor(craftId);
  if (!configured) return undefined;
  return configured.resource === 'scrap'
    ? { gain: 'scrapGain', value: configured.amount, after: 'scrapAfter', otherGain: 'materialGain' }
    : { gain: 'materialGain', value: configured.amount, after: 'materialsAfter', otherGain: 'scrapGain' };
}

type RecordValue = Record<string, unknown>;
interface ActorBinding {
  readonly session: GameSession;
  readonly me: Player;
}
interface ProposalBinding extends ActorBinding {
  readonly craftId: DismantlingProposalCommand['craftId'];
  readonly targetShipId: string;
  readonly controlRevision: number;
  readonly uid: string;
}

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function requireActor(sessionId?: string): ActorBinding {
  requireFreshSessionAuthority();
  const current = useSessionStore.getState();
  const session = current.session as GameSession | undefined;
  const me = current.me as Player | undefined;
  if (!hasFreshSessionAuthority() || !session || !me || me.role !== 'player' ||
      me.sessionId !== session.id || (sessionId !== undefined && session.id !== sessionId)) {
    throw new ClientGuardError('Reconnect to the current live player session before using dismantling consent.');
  }
  return { session, me };
}

function currentProposalBinding(command: DismantlingProposalCommand): ProposalBinding {
  const { session, me } = requireActor();
  if (session.phase !== 'active' || me.replacementStatus != null ||
      !ID_PATTERN.test(command.proposalId) || !PERMISSIONED_DISMANTLING_CRAFT_IDS.includes(command.craftId) ||
      !ID_PATTERN.test(command.targetShipId) || !ID_PATTERN.test(command.targetConsoleId)) {
    throw new ClientGuardError('The dismantling request is invalid or gameplay is not active.');
  }
  const control = session.shuttleControl?.[command.craftId];
  if (!control || control.holderUid !== me.uid || !isCounter(control.revision)) {
    throw new ClientGuardError('Only the current engineering-craft holder can request dismantling.');
  }
  const dockings = session.shuttleDockings;
  const matchingDockings = Array.isArray(dockings)
    ? dockings.filter((docking) => docking.shuttleId === command.craftId)
    : [];
  const docking = matchingDockings[0];
  if (matchingDockings.length !== 1 || docking?.shipId !== command.targetShipId ||
      typeof docking.dockedAt !== 'string' || !docking.dockedAt.trim() ||
      docking.inTransit === true || docking.transit === true || docking.status === 'in-transit' ||
      docking.state === 'in-transit' || docking.dockingState === 'in-transit') {
    throw new ClientGuardError('The engineering craft must be docked at the exact target ship.');
  }
  return {
    session, me, craftId: command.craftId, targetShipId: command.targetShipId,
    controlRevision: control.revision, uid: me.uid,
  };
}

function requireSameProposalAuthority(binding: ProposalBinding): void {
  const current = useSessionStore.getState();
  const session = current.session as GameSession | undefined;
  const me = current.me as Player | undefined;
  const control = session?.shuttleControl?.[binding.craftId];
  const dockings = session?.shuttleDockings?.filter((docking) => docking.shuttleId === binding.craftId) ?? [];
  if (!hasFreshSessionAuthority() || !session || !me || session.id !== binding.session.id ||
      me.uid !== binding.uid || me.sessionId !== binding.session.id || me.role !== 'player' ||
      me.replacementStatus != null || !control || control.holderUid !== binding.uid ||
      control.revision !== binding.controlRevision || dockings.length !== 1 ||
      dockings[0]?.shipId !== binding.targetShipId || !dockings[0]?.dockedAt) {
    throw new ClientGuardError('Dismantling authority or docking changed while the request was in flight. Refresh the console.');
  }
}

function requireSameActor(binding: ActorBinding & { readonly uid: string }): void {
  const current = useSessionStore.getState();
  const session = current.session as GameSession | undefined;
  const me = current.me as Player | undefined;
  if (!hasFreshSessionAuthority() || !session || !me || session.id !== binding.session.id ||
      me.sessionId !== binding.session.id || me.uid !== binding.uid || me.role !== 'player') {
    throw new ClientGuardError('Player or session authority changed while the consent request was in flight.');
  }
}

function parseInbox(value: unknown, sessionId: string, targetShipId: string): PermissionedDismantlingInbox {
  const craftReward = reward(isRecord(value) ? value.craftId : undefined);
  const keys: readonly string[] = craftReward ? [...INBOX_BASE_KEYS, craftReward.gain, craftReward.after] : [];
  if (!craftReward || !isRecord(value) || Object.keys(value).length !== keys.length ||
      Object.keys(value).some((key) => !keys.includes(key)) ||
      value.type !== 'permissioned-dismantling-inbox' || value.sessionId !== sessionId ||
      value.targetShipId !== targetShipId || typeof value.proposalId !== 'string' ||
      !ID_PATTERN.test(value.proposalId) || typeof value.proposerUid !== 'string' ||
      !value.proposerUid || value.proposerUid.length > 128 ||
      typeof value.targetConsoleId !== 'string' || !ID_PATTERN.test(value.targetConsoleId) ||
      !isCounter(value.targetRevision) || value[craftReward.gain] !== craftReward.value ||
      !(['pending', 'consented', 'declined', 'revoked', 'applied'] as const).includes(value.status as PermissionedDismantlingStatus) ||
      (value.consentId !== null && (typeof value.consentId !== 'string' || !ID_PATTERN.test(value.consentId))) ||
      (value[craftReward.after] !== null && !isCounter(value[craftReward.after])) ||
      value.updatedAt === undefined || value.updatedAt === null) {
    throw new ClientGuardError('The target-ship dismantling inbox projection is malformed.');
  }
  return value as unknown as PermissionedDismantlingInbox;
}

function proposalReply(value: unknown, binding: ProposalBinding, command: DismantlingProposalCommand): DismantlingProposalResult | undefined {
  if (!isRecord(value) || value.sessionId !== binding.session.id || value.proposalId !== command.proposalId) return undefined;
  if (value.status === 'stale') {
    return isCounter(value.expectedTargetRevision) && isCounter(value.currentTargetRevision) &&
      isCounter(value.expectedControlRevision) && isCounter(value.currentControlRevision)
      ? value as unknown as DismantlingStaleProposalReply : undefined;
  }
  const craftReward = reward(command.craftId);
  if (!craftReward || (value.status !== 'proposed' && value.status !== 'replayed') ||
      value.craftId !== command.craftId || value.targetShipId !== command.targetShipId ||
      value.targetConsoleId !== command.targetConsoleId || !isCounter(value.targetRevision) ||
      value.controlRevision !== binding.controlRevision ||
      value[craftReward.gain] !== craftReward.value || Object.hasOwn(value, craftReward.otherGain)) {
    return undefined;
  }
  return value as unknown as DismantlingProposalReply;
}

/** Accept a reply only while the same authority still holds; otherwise its outcome is unknown. */
function whileAuthorityHolds<Reply>(reply: Reply | undefined, check: () => void): Reply | undefined {
  if (reply === undefined) return undefined;
  try {
    check();
  } catch {
    return undefined;
  }
  return reply;
}

/**
 * A target-ship or proposer decision, sent through the command module. These
 * callables take no request id: the client-minted proposal and consent ids in
 * the payload are their idempotency keys, so each reply is bound to them.
 */
function decisionAction<Reply>(
  callable: string,
  payload: Readonly<Record<string, unknown>>,
  parseReply: (data: unknown) => Reply | undefined,
): ActionSpec<Reply> {
  return { callable, payload, offline: 'fail-fast', sendsRequestId: false, parseReply };
}

/** Ask the target-ship player to permit dismantling one exact console. */
export function permissionedDismantlingProposeAction(
  command: DismantlingProposalCommand,
): ActionSpec<DismantlingProposalResult> {
  const binding = currentProposalBinding(command);
  return decisionAction('proposePermissionedDismantling', {
    proposalId: command.proposalId,
    craftId: command.craftId,
    targetShipId: command.targetShipId,
    targetConsoleId: command.targetConsoleId,
    expectedControlRevision: binding.controlRevision,
  }, (data) => whileAuthorityHolds(proposalReply(data, binding, command), () => requireSameProposalAuthority(binding)));
}

/** Grant consent to the exact pending request shown in the target ship's inbox. */
export function permissionedDismantlingConsentAction(input: Readonly<{
  inbox: PermissionedDismantlingInbox;
  consentId: string;
}>): ActionSpec<DismantlingConsentReply> {
  const binding = requireActor(input.inbox.sessionId);
  if (!ID_PATTERN.test(input.consentId) || input.inbox.targetShipId === '' ||
      input.inbox.status !== 'pending') {
    throw new ClientGuardError('Only a current pending dismantling request can receive consent.');
  }
  return decisionAction('consentToPermissionedDismantling', {
    proposalId: input.inbox.proposalId,
    consentId: input.consentId, expectedTargetRevision: input.inbox.targetRevision,
  }, (data) => whileAuthorityHolds(isRecord(data) && (data.status === 'consented' || data.status === 'replayed') &&
      ['granted', 'revoked', 'consumed'].includes(String(data.consentStatus)) &&
      data.sessionId === binding.session.id && data.proposalId === input.inbox.proposalId &&
      data.consentId === input.consentId && data.targetRevision === input.inbox.targetRevision
    ? data as unknown as DismantlingConsentReply : undefined,
  () => requireSameActor({ ...binding, uid: binding.me.uid })));
}

/** Revoke the target ship's current consent before it is applied. */
export function permissionedDismantlingRevokeAction(input: Readonly<{
  inbox: PermissionedDismantlingInbox;
}>): ActionSpec<DismantlingRevokeReply> {
  const binding = requireActor(input.inbox.sessionId);
  const consentId = input.inbox.consentId;
  if (input.inbox.status !== 'consented' || !consentId) {
    throw new ClientGuardError('Only the current target-ship consent can be revoked.');
  }
  return decisionAction('revokePermissionedDismantlingConsent', {
    proposalId: input.inbox.proposalId, consentId,
  }, (data) => whileAuthorityHolds(isRecord(data) && (data.status === 'revoked' || data.status === 'replayed') &&
      data.sessionId === binding.session.id && data.proposalId === input.inbox.proposalId &&
      data.consentId === consentId
    ? data as unknown as DismantlingRevokeReply : undefined,
  () => requireSameActor({ ...binding, uid: binding.me.uid })));
}

/** Decline the exact pending request, which closes it. */
export function permissionedDismantlingDeclineAction(input: Readonly<{
  inbox: PermissionedDismantlingInbox;
}>): ActionSpec<DismantlingDeclineReply> {
  const binding = requireActor(input.inbox.sessionId);
  if (input.inbox.status !== 'pending') {
    throw new ClientGuardError('Only the current pending target-ship request can be declined.');
  }
  return decisionAction('declinePermissionedDismantling', {
    proposalId: input.inbox.proposalId,
  }, (data) => whileAuthorityHolds(isRecord(data) && (data.status === 'declined' || data.status === 'replayed') &&
      data.sessionId === binding.session.id && data.proposalId === input.inbox.proposalId
    ? data as unknown as DismantlingDeclineReply : undefined,
  () => requireSameActor({ ...binding, uid: binding.me.uid })));
}

/**
 * Apply the exact consented request, sent through the command module. Only the
 * original craft holder, still docked at the target, can build it, and only a
 * reply for this request while that holder keeps authority is accepted.
 */
export function permissionedDismantlingApplyAction(
  inbox: PermissionedDismantlingInbox,
): ActionSpec<DismantlingApplyReply> {
  const { session, me } = requireActor(inbox.sessionId);
  const proposalBinding = currentProposalBinding({
    proposalId: inbox.proposalId,
    craftId: inbox.craftId,
    targetShipId: inbox.targetShipId,
    targetConsoleId: inbox.targetConsoleId,
  });
  if (session.id !== proposalBinding.session.id || me.uid !== proposalBinding.uid ||
      inbox.status !== 'consented' || !inbox.consentId) {
    throw new ClientGuardError('Only the original engineering-craft holder can apply an exact current consent.');
  }
  const consentId = inbox.consentId;
  const craftReward = reward(inbox.craftId);
  if (!craftReward) throw new ClientGuardError('This craft cannot perform permissioned dismantling.');
  return {
    callable: 'applyPermissionedDismantling',
    payload: { proposalId: inbox.proposalId, consentId, expectedTargetRevision: inbox.targetRevision },
    offline: 'fail-fast',
    parseReply: (data, request) => {
      if (!isRecord(data) || (data.status !== 'applied' && data.status !== 'replayed') ||
          data.sessionId !== request.sessionId || data.requestId !== request.requestId ||
          data.proposalId !== inbox.proposalId || data.consentId !== consentId ||
          data.targetShipId !== inbox.targetShipId || data.targetConsoleId !== inbox.targetConsoleId ||
          !isCounter(data.targetRevision) ||
          data[craftReward.gain] !== craftReward.value || !isCounter(data[craftReward.after])) {
        return undefined;
      }
      try {
        requireSameProposalAuthority(proposalBinding);
      } catch {
        return undefined;
      }
      return data as unknown as DismantlingApplyReply;
    },
  };
}

export function subscribePermissionedDismantlingInbox(
  sessionId: string,
  targetShipId: string,
  handlers: Readonly<{
    onInbox: (inbox: PermissionedDismantlingInbox | null) => void;
    onError: (message: string) => void;
  }>,
): Unsubscribe {
  requireActor(sessionId);
  const reference = doc(db(), `sessions/${sessionId}/permissionedDismantlingInboxes/${targetShipId}`);
  return onSnapshot(reference, { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache) {
      handlers.onInbox(null);
      handlers.onError('Waiting for a server-verified dismantling request.');
      return;
    }
    if (!snapshot.exists()) {
      handlers.onInbox(null);
      return;
    }
    try {
      handlers.onInbox(parseInbox(snapshot.data(), sessionId, targetShipId));
    } catch (error) {
      handlers.onInbox(null);
      handlers.onError(error instanceof Error ? error.message : 'The dismantling inbox is malformed.');
    }
  }, () => {
    handlers.onInbox(null);
    handlers.onError('The current player cannot read this dismantling request.');
  });
}
