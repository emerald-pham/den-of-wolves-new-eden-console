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
 * - `player-not-escaping`: as not-escaping, but only for a `player` record. A
 *   facilitator path uses it, because a former player who escaped and was
 *   later made GM keeps the escape state on their record.
 * - `console-holder`: the caller is the current holder of the named console.
 * - `verified-facilitator`: role `gm` plus a live GM instance owned by the caller.
 */
export type ActorRequirement =
  | 'active-player'
  | 'connected-player'
  | 'player-role'
  | 'gm-role'
  | 'not-escaping'
  | 'player-not-escaping'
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

/** The signed-in uid a callable request carries, if any; it refuses nothing. */
export function signedInUid(auth: { readonly uid?: unknown } | null | undefined): string | undefined {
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

/** Requirements answered from a player record alone, without the caller's uid. */
export type PlayerRecordRequirement = Exclude<ActorRequirement, 'console-holder' | 'verified-facilitator'>;

function recordDenial(
  required: ReadonlySet<ActorRequirement>,
  player: ActorRecord | undefined,
  now: Date,
  kicked: (kickedAt: unknown) => boolean = (kickedAt) => kickedAt != null,
): ActorDenial | undefined {
  if (!player?.exists) return 'missing-player';
  const checksPresence = required.has('active-player');
  if (checksPresence || required.has('connected-player')) {
    if (kicked(player.get('kickedAt'))) return 'kicked';
    if (player.get('connected') !== true) return 'disconnected';
    if (checksPresence && !hasFreshPresence(player, now)) return 'stale-presence';
  }
  if (required.has('player-role') && player.get('role') !== 'player') return 'not-player-role';
  if (required.has('gm-role') && player.get('role') !== 'gm') return 'not-gm-role';
  const escaping = player.get('escapeState') != null;
  if (required.has('not-escaping') && escaping) return 'escaping';
  if (required.has('player-not-escaping') && escaping && player.get('role') === 'player') return 'escaping';
  return undefined;
}

/**
 * Decide whether the caller satisfies every requirement. Requirements are
 * checked in one fixed order, so the reported denial does not depend on the
 * order a declaration lists them in.
 */
export function admitActor(requirements: readonly ActorRequirement[], snapshots: ActorSnapshots): ActorDecision {
  const uid = signedInUid(snapshots);
  if (uid === undefined) return { admitted: false, denial: 'unauthenticated' };
  const required = new Set(requirements);
  const deny = (denial: ActorDenial): ActorDecision => ({ admitted: false, denial });
  const player = snapshots.player;
  const needsRecord = [...required].some((requirement) => requirement !== 'console-holder');
  if (needsRecord) {
    const denial = recordDenial(required, player, snapshots.now);
    if (denial) return deny(denial);
  }
  if (required.has('console-holder') && snapshots.consoleHolderUid !== uid) return deny('not-console-holder');
  if (required.has('verified-facilitator') &&
      (!player?.exists || !isVerifiedFacilitator(player, uid, snapshots.facilitatorInstance, snapshots.now))) {
    return deny('not-verified-facilitator');
  }
  return { admitted: true, uid };
}

/**
 * True when a player record other than the caller's (a crew member, a trade
 * partner, the proposer of a request) meets these record requirements.
 */
export function playerRecordMeets(
  requirements: readonly PlayerRecordRequirement[],
  player: ActorRecord | undefined,
  now: Date,
): boolean {
  return recordDenial(new Set(requirements), player, now) === undefined;
}

/**
 * As `playerRecordMeets`, under the rule the original `isActivePlayer` applied
 * to another player's record: only a truthy `kickedAt` counts as kicked, so a
 * falsy stored value (0, false, '') leaves the record active. The other-player
 * checks that moved from `isActivePlayer` keep that rule (#482).
 */
export function playerRecordMeetsWithTruthyKick(
  requirements: readonly PlayerRecordRequirement[],
  player: ActorRecord | undefined,
  now: Date,
): boolean {
  return recordDenial(new Set(requirements), player, now, (kickedAt) => Boolean(kickedAt)) === undefined;
}

/**
 * A session member who can still take part: the record exists, is connected,
 * is not kicked and has fresh presence (a legacy record with no last-seen time
 * passes). It asks nothing of role or escape state. This is a fact about a
 * player record (a crew member, a target, a console holder, a GM instance's
 * owner), not an admission: a callable on the command-receipt module admits
 * its caller through its declared actor paths. Every site it serves moved from
 * `isActivePlayer`, so it keeps that rule: only a truthy `kickedAt` counts as
 * kicked (#482), where an admitted caller's record treats any non-null one so.
 */
export function isActiveSessionMember(player: ActorRecord, now: Date = new Date()): boolean {
  return playerRecordMeetsWithTruthyKick(['active-player'], player, now);
}

/**
 * The caller's own player record, in a helper that decides whether the caller
 * may act (#469): the record is the caller's, by uid, and meets these record
 * requirements. It keeps the rule those helpers always applied, from
 * `isActivePlayer`: only a truthy `kickedAt` counts as kicked.
 */
export function callerRecordMeets<T extends ActorRecord>(
  requirements: readonly PlayerRecordRequirement[],
  player: T | undefined,
  uid: string,
  now: Date = new Date(),
): player is T {
  return player?.exists === true && player.id === uid && playerRecordMeetsWithTruthyKick(requirements, player, now);
}

/** A record that carries a kick mark: any stored `kickedAt` that is not null. */
export function isKickedRecord(player: ActorRecord): boolean {
  return player.exists && player.get('kickedAt') != null;
}

/**
 * #596 (596-A11): what an explicit Leave (`disconnectFromSession`) leaves of a
 * player: the record stays, with no role, seat, console or replacement role and
 * no connection. A domain fact about another player's record (who holds a craft
 * when a ship is destroyed), never an admission. A connected player waiting for
 * a seat is still present, and a dropped connection keeps its role, so neither
 * counts.
 */
export function hasLeftSession(player: ActorRecord): boolean {
  const empty = (field: string) => {
    const value = player.get(field);
    return value === undefined || value === null || value === '';
  };
  return player.exists && player.get('role') === 'player' && player.get('connected') !== true &&
    ['assignedRoleId', 'seatId', 'activeConsoleRoleId', 'replacementRoleId'].every(empty);
}

/** The sign-in wording shared by every action that names none of its own. */
const SIGN_IN_TO_JOIN = 'Sign in before joining a session.';

/**
 * Return the signed-in uid or refuse with the action's own unauthenticated
 * message, so each action keeps the wording players already see. It is the
 * one uid helper for declared exceptions and exports that are not game
 * actions; a callable on the command-receipt module takes its caller's uid
 * from that module (`commandCallerUid`).
 */
export function requireSignedInUid(
  auth: { readonly uid?: unknown } | null | undefined,
  message: string = SIGN_IN_TO_JOIN,
): string {
  const uid = signedInUid(auth);
  if (uid === undefined) throw commandError('unauthenticated', message, 'unauthenticated');
  return uid;
}
