import { Timestamp } from 'firebase-admin/firestore';
import { commandError } from './commandErrors';
import { isLiveSetupGm } from './gameSetup';
import { isPresenceStale } from './sessionLifecycle';

/**
 * The actor module answers "who may act" from snapshots an action has already
 * read inside its transaction. It performs no reads and no writes, so the
 * server transaction that loaded the snapshots still owns every mutation.
 */

/** The minimal snapshot shape the actor questions need. */
export type ActorRecord = Readonly<{
  exists: boolean;
  id?: string;
  get(field: string): unknown;
}>;

/**
 * One admission question an action may require. Declarations combine these
 * into paths; see `actionAdmission.ts`.
 *
 * - `active-player`: the caller's record exists, is not kicked, is connected
 *   and has fresh presence (a legacy record with no last-seen time passes).
 * - `connected-player`: as active-player without the presence freshness check.
 * - `player-role`: the record's role is `player`.
 * - `gm-role`: the record's role is `gm`, without verifying a GM instance.
 * - `not-escaping`: no pending or fled escape state is recorded.
 * - `console-holder`: the caller is the current holder of the named console.
 * - `verified-facilitator`: role `gm` plus a live GM instance owned by the caller.
 */
export type ActorRequirement =
  | 'active-player'
  | 'connected-player'
  | 'player-role'
  | 'gm-role'
  | 'not-escaping'
  | 'console-holder'
  | 'verified-facilitator';

/** The first requirement that failed, one stable slug per reason. */
export type ActorDenial =
  | 'unauthenticated'
  | 'missing-player'
  | 'kicked'
  | 'disconnected'
  | 'stale-presence'
  | 'not-player-role'
  | 'not-gm-role'
  | 'escaping'
  | 'not-console-holder'
  | 'not-verified-facilitator';

export type ActorSnapshots = Readonly<{
  /** The signed-in uid from the callable request, if any. */
  uid: string | undefined;
  /** The caller's `sessions/{sessionId}/players/{uid}` snapshot. */
  player?: ActorRecord;
  /** The uid currently holding the console the action names, read by the action. */
  consoleHolderUid?: unknown;
  /** The `gmInstances/{instanceId}` snapshot the caller presented. */
  facilitatorInstance?: ActorRecord;
  /** The clock used for presence freshness. */
  now: Date;
}>;

export type ActorDecision =
  | Readonly<{ admitted: true; uid: string }>
  | Readonly<{ admitted: false; denial: ActorDenial }>;

function signedInUid(auth: { readonly uid?: unknown } | undefined): string | undefined {
  return typeof auth?.uid === 'string' && auth.uid.length > 0 ? auth.uid : undefined;
}

/** Presence is the stored Firestore timestamp; any other stored type is not fresh. */
function hasFreshPresence(player: ActorRecord, now: Date): boolean {
  const lastSeenAt = player.get('lastSeenAt');
  // Legacy player records predate the presence clock; keep them usable rather
  // than evicting an older table during migration.
  if (lastSeenAt === undefined) return true;
  return lastSeenAt instanceof Timestamp && !isPresenceStale(lastSeenAt.toDate(), now);
}

function isVerifiedFacilitator(player: ActorRecord, uid: string, instance: ActorRecord | undefined, now: Date): boolean {
  if (player.get('role') !== 'gm' || !instance?.exists || instance.get('uid') !== uid) return false;
  // An absent lease is an old, unverifiable claim. The empty sentinel reaches
  // the invalid-timestamp path instead of the legacy-live undefined path.
  const lease = instance.get('lastSeenAt') ?? instance.get('claimedAt');
  return isLiveSetupGm({
    id: instance.id ?? '',
    uid,
    connected: instance.get('connected') !== false,
    lastSeenAt: (lease === undefined ? '' : lease) as string | number | Date | null,
  }, now.getTime());
}

function membershipDenial(player: ActorRecord, checksPresence: boolean, now: Date): ActorDenial | undefined {
  if (!player.exists) return 'missing-player';
  if (player.get('kickedAt') != null) return 'kicked';
  if (player.get('connected') !== true) return 'disconnected';
  if (checksPresence && !hasFreshPresence(player, now)) return 'stale-presence';
  return undefined;
}

/**
 * Decide whether the caller satisfies every requirement. Requirements are
 * checked in one fixed order, so the reported denial does not depend on the
 * order a declaration lists them in.
 */
export function admitActor(requirements: readonly ActorRequirement[], snapshots: ActorSnapshots): ActorDecision {
  const uid = typeof snapshots.uid === 'string' && snapshots.uid.length > 0 ? snapshots.uid : undefined;
  if (uid === undefined) return { admitted: false, denial: 'unauthenticated' };
  const required = new Set(requirements);
  const deny = (denial: ActorDenial): ActorDecision => ({ admitted: false, denial });
  const needsRecord = required.size > 0 && !(required.size === 1 && required.has('console-holder'));
  const player = snapshots.player;

  if (needsRecord) {
    if (!player?.exists) return deny('missing-player');
    const checksPresence = required.has('active-player');
    if (checksPresence || required.has('connected-player')) {
      const denial = membershipDenial(player, checksPresence, snapshots.now);
      if (denial) return deny(denial);
    }
    if (required.has('player-role') && player.get('role') !== 'player') return deny('not-player-role');
    if (required.has('gm-role') && player.get('role') !== 'gm') return deny('not-gm-role');
    if (required.has('not-escaping') && player.get('escapeState') != null) return deny('escaping');
  }
  if (required.has('console-holder') && snapshots.consoleHolderUid !== uid) return deny('not-console-holder');
  if (required.has('verified-facilitator') &&
      (!player?.exists || !isVerifiedFacilitator(player, uid, snapshots.facilitatorInstance, snapshots.now))) {
    return deny('not-verified-facilitator');
  }
  return { admitted: true, uid };
}

/** True when this record would pass `active-player`; used for records other than the caller's. */
export function isActivePlayer(player: ActorRecord, now: Date = new Date()): boolean {
  return membershipDenial(player, true, now) === undefined;
}

/**
 * Return the signed-in uid or refuse with the action's own unauthenticated
 * message, so each action keeps the wording players already see.
 */
export function requireSignedInUid(auth: { readonly uid?: unknown } | undefined, message: string): string {
  const uid = signedInUid(auth);
  if (uid === undefined) throw commandError('unauthenticated', message, 'unauthenticated');
  return uid;
}
