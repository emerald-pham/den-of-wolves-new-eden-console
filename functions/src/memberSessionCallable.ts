import { createHash } from 'node:crypto';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isUnplacedSplitJoiner, memberSessionProjection, memberSessionScope } from './memberSession';
import { navigationStateDocumentPath } from './navigationProjection';
import { isPursuitEmergencyWindowAuthority } from './pursuitEmergencyWindow';
import { sessionDebriefProjection } from './sessionDebrief';
import { fleetGroupRecord } from './fleetGroups';
import { NEBULA_EDITION_RULES, parseNebulaJumpState, type NebulaEdition } from './nebulaJump';
import { parseShipActionClosure } from './shipActionClosures';
import { isCandidateEdition, memberCandidateSiteView, parseCandidateSite } from './candidatePaths';

function wire(value: unknown): unknown {
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    return (value.toDate() as Date).toISOString();
  }
  if (Array.isArray(value)) return value.map(wire);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, wire(entry)]));
  return value;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonical(entry)]));
  }
  return value;
}

/**
 * #623: this member's change signal. A digest of exactly the session this
 * reader receives, without the root's write time, plus (risk review 5, D5-1)
 * this reader's own part's Ring sites, through the same member view its
 * workspace is built from (#668), and the candidate edition, which its
 * candidate panel shows but the session does not carry. It moves when
 * something the reader can see changes. Writes to another part of a split
 * fleet, or to fields this reader never sees, leave it unchanged. Its inputs
 * are this reader's own projection and its own part's candidate work as the
 * workspace shows it, so it cannot reveal another part's state or how often it
 * is written. One residual: a Ring of this part that no ship now in the part
 * discovered still enters, as frozen counts and flags of the part's earlier
 * work (see partCandidateCursorInput).
 */
export function memberSessionCursor(session: Record<string, unknown>, partCandidates?: unknown): string {
  const { updatedAt: _ignored, memberSessionCursor: _previous, ...visible } = session;
  void _ignored; void _previous;
  const input = partCandidates === undefined ? visible : { session: visible, partCandidates };
  return createHash('sha256').update(JSON.stringify(canonical(input))).digest('hex');
}

function withMemberSessionCursor(session: Record<string, unknown>, partCandidates?: unknown): Record<string, unknown> {
  return { ...session, memberSessionCursor: memberSessionCursor(session, partCandidates) };
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/**
 * Risk review 5, D5-1: the candidate work this reader's panel shows but the
 * session does not carry. A research contribution (#602) or the edition choice
 * (#606) writes only serverState/candidates, so the cursor digests this part's
 * own sites and the edition. The other part's sites and the session-wide
 * candidate revision stay out, so the cursor still says nothing about the other
 * part. None of this is returned to the reader.
 *
 * #668: each site enters only as `memberCandidateSiteView`, the same view the
 * workspace is built from, and only the Ring (N) sites the workspace lists: it
 * never lists a Station (P) or Deep Nebula (O) site. A site is found by its
 * coordinate the way the workspace finds it (a part-scoped key before a legacy
 * one) and parsed as the workspace parses it; a malformed one enters only as
 * unreadable. The workspace also lists only coordinates a ship now in the part
 * discovered; the cursor does not read the navigation record to check that, so
 * a Ring this part worked but no longer has a discoverer for (after a split)
 * still enters, as frozen counts and flags of the part's earlier work.
 *
 * #669: the workspace shows this part's own candidate revision, which the
 * cursor leaves out too. When the build that commits writes per-part
 * revisions, every commit that moves this part's number changes one of this
 * part's Ring sites as this view shows it, or the edition, so the cursor moves
 * with it. A commit by a build that does not write them (0.5.95 ships that
 * write switch off, see CANDIDATE_PART_REVISION_WRITES) moves every part to
 * the session-wide revision, so a part may read a higher number without its
 * cursor moving. Once all instances compute the number the same way (0.5.95
 * and later), that part's next request is refused as stale once and the panel
 * re-reads on the refusal. Mixed with a build before 0.5.95, which checks the
 * session-wide revision directly, that does not hold (risk review 669, S1).
 */
function partCandidateCursorInput(candidates: DocumentSnapshot, groupId: string,
  vesselIds: readonly string[]): unknown {
  if (!candidates.exists) return { edition: 'home', sites: [] };
  const raw = candidates.data();
  const stored = record(raw?.sites);
  if (!stored) return { unreadable: true };
  const edition = isCandidateEdition(raw?.edition) ? raw.edition : 'home';
  const scopedPrefix = `${groupId}:`;
  const sites = new Map<string, [string, Record<string, unknown>]>();
  for (const [key, value] of Object.entries(stored)) {
    const site = record(value);
    if (!site || site.groupId !== groupId) continue;
    const scoped = key.startsWith(scopedPrefix);
    const coordinate = scoped ? key.slice(scopedPrefix.length) : key;
    if (scoped || !sites.has(coordinate)) sites.set(coordinate, [key, site]);
  }
  return { edition: raw?.edition ?? 'home', sites: [...sites.entries()]
    .filter(([, [, site]]) => site.code === 'N')
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([coordinate, [key, site]]) => {
      const parsed = parseCandidateSite(key, site, edition);
      return parsed ? { coordinate, ...memberCandidateSiteView(parsed, vesselIds) } : { coordinate, unreadable: true };
    }) };
}

interface DebriefReaderScope {
  readonly groupId: string;
  readonly vesselIds: readonly string[];
  readonly debriefAudit?: boolean;
  readonly awaitingPlacement?: boolean;
}

/**
 * The immutable debrief, audience-filtered on the server to the reader's own
 * group and vessels, with its own group's open die faces (613-A-parity). A
 * GM's read is the facilitator audit (every group's faces): live, in any phase
 * whose session holds a `debriefSnapshot`, for a connected GM (#613), or the
 * original GM's closed-history read. The caller checks the GM role in the same transaction.
 */
function readerDebrief(session: DocumentSnapshot, scope: DebriefReaderScope) {
  const debrief = sessionDebriefProjection(session.get('debriefSnapshot'), {
    groupId: scope.groupId, vesselIds: scope.vesselIds, ...(scope.debriefAudit === true ? { gm: true } : {}),
  });
  // #654: a member held for placement belongs to no part, so reads none of the
  // holding group's candidate results: no requirements, rolls, losses or path.
  if (!debrief || scope.awaitingPlacement !== true || !debrief.candidate) return debrief;
  return { ...debrief, candidate: { ...(debrief.candidate as Record<string, unknown>), groups: [] } };
}

/** Attach the debrief for the same vessels the projection entitled (its own group's ships and small craft). */
function withReaderDebrief(session: DocumentSnapshot, projected: Record<string, unknown>, groupId: string,
  debriefAudit: boolean, awaitingPlacement: boolean) {
  const projectedScope = projected.memberSessionScope as { readonly vesselIds?: unknown } | undefined;
  const vesselIds = Array.isArray(projectedScope?.vesselIds)
    ? projectedScope.vesselIds.filter((id): id is string => typeof id === 'string') : [];
  const debriefSnapshot = readerDebrief(session, { groupId, vesselIds, debriefAudit, awaitingPlacement });
  return debriefSnapshot ? { ...projected, debriefSnapshot } : projected;
}

/**
 * The closed-retention view: the session header, the committed public outcome
 * and the reader's audience-filtered debrief. No operational, private or join
 * state survives closure into this read.
 */
function closedHistorySession(session: DocumentSnapshot, sessionId: string, scope: DebriefReaderScope, readAt: string) {
  const projected = memberSessionProjection({ id: sessionId, gameOutcome: session.get('gameOutcome') }, scope);
  const debriefSnapshot = readerDebrief(session, scope);
  const integer = (key: string) => Number.isSafeInteger(session.get(key)) ? { [key]: session.get(key) as number } : {};
  return wire({
    id: sessionId,
    name: typeof session.get('name') === 'string' ? session.get('name') : '',
    joinCode: '',
    phase: 'closed',
    currentTurn: Number.isSafeInteger(session.get('currentTurn')) ? session.get('currentTurn') : 0,
    ...integer('turnLimit'), ...integer('playerCount'),
    ...(session.get('createdAt') !== undefined ? { createdAt: session.get('createdAt') } : {}),
    ...(session.get('updatedAt') !== undefined
      ? { updatedAt: scope.groupId === 'gm' ? session.get('updatedAt') : readAt } : {}),
    ...(projected.gameOutcome !== undefined ? { gameOutcome: projected.gameOutcome } : {}),
    ...(debriefSnapshot ? { debriefSnapshot } : {}),
  }) as Record<string, unknown>;
}

/**
 * The ship a crew member is leaving after it was lost in the Deep Nebula, when
 * that ship is still one of the reader's own vessels: the loss screen then
 * shows the face the crew rolled in the open (613-A-parity).
 */
function nebulaLossShipId(session: DocumentSnapshot, actor: DocumentSnapshot,
  vesselIds: readonly string[]): string | undefined {
  const escape = actor.get('escapeState') as { readonly shipId?: unknown } | undefined;
  const shipId = typeof escape?.shipId === 'string' ? escape.shipId : undefined;
  if (actor.get('role') !== 'player' || !shipId || !vesselIds.includes(shipId)) return undefined;
  const closures = session.get('shipActionClosures') as Record<string, unknown> | undefined;
  return parseShipActionClosure(closures?.[shipId])?.reason === 'lost-in-nebula' ? shipId : undefined;
}

/**
 * The lost ship's open die face and the printed rules edition it was rolled
 * under. The scouting bonus, earlier losses and total stay on the server. A
 * malformed attempt record shows no face rather than failing the member read.
 */
function memberNebulaLoss(stored: DocumentSnapshot, shipId: string) {
  let attempt;
  try {
    attempt = parseNebulaJumpState(stored.exists ? stored.data() : undefined).attempts[shipId];
  } catch {
    return undefined;
  }
  const edition = (Object.keys(NEBULA_EDITION_RULES) as NebulaEdition[])
    .find(key => NEBULA_EDITION_RULES[key].threshold === attempt?.threshold);
  return attempt?.outcome === 'lost' && edition ? { shipId, face: attempt.die, edition } : undefined;
}

/** Whether the fleet is split, and the reader's whole group and its lineage, read with the same snapshot. */
function fleetSplitScope(groupValues: readonly unknown[], groupId: string) {
  const own = groupValues.map(fleetGroupRecord).find(group => group?.id === groupId);
  return { fleetSplit: groupValues.length > 1, fleetGroupVesselIds: own ? [...own.vesselIds] : [],
    fleetGroupLineageIds: [...(own?.mergedGroupIds ?? [])] };
}

/**
 * A read-only transaction keeps the actor, group and craft entitlement on one
 * current snapshot. It is declared read-only so Firestore serves it from a
 * consistent read time without locks: a read-write transaction would hold the
 * session and player documents, so every concurrent member read made writers
 * such as `resumeSession` wait and, under load, fail with a lock timeout.
 */
export function createCurrentMemberSessionReader({ db, projectSession, now = () => new Date() }: {
  readonly db: Firestore;
  readonly projectSession: (source: DocumentSnapshot, sessionId: string) => Record<string, unknown>;
  /** The server clock, read once per member read (#623). */
  readonly now?: () => Date;
}) {
  return async (request: { readonly auth?: { readonly uid: string }; readonly data?: unknown }) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in before reading this session.');
    const data = request.data as Record<string, unknown> | undefined;
    if (!data || Array.isArray(data) || Object.keys(data).length !== 1 ||
        typeof data.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(data.sessionId)) {
      throw new HttpsError('invalid-argument', 'A session ID is required.');
    }
    const sessionId = data.sessionId;
    const actorUid = request.auth.uid;
    return db.runTransaction(async tx => {
      const readAt = now().toISOString();
      const [session, actor, groups, departures, election, ballot] = await Promise.all([
        tx.get(db.doc(`sessions/${sessionId}`)),
        tx.get(db.doc(`sessions/${sessionId}/players/${actorUid}`)),
        tx.get(db.collection(`sessions/${sessionId}/fleetGroups`)),
        tx.get(db.collection(`sessions/${sessionId}/shuttleDepartures`)),
        tx.get(db.doc(`sessions/${sessionId}/presidentialElections/current`)),
        tx.get(db.doc(`sessions/${sessionId}/presidentialElections/current/ballots/${actorUid}`)),
      ]);
      if (!session.exists) throw new HttpsError('not-found', 'No such session.');
      // A closed session is read-only history. Its original, never-kicked
      // player or GM may read it after presence lapses; a live session still
      // requires current connected membership.
      const closedHistory = session.get('phase') === 'closed';
      const historicalRole = actor.get('role') === 'player' || actor.get('role') === 'gm';
      if (!actor.exists || actor.get('kickedAt') ||
          actor.get('connected') !== true && !(closedHistory && historicalRole)) {
        throw new HttpsError('permission-denied', 'Current session membership is required.');
      }
      if (closedHistory && !historicalRole) {
        throw new HttpsError('permission-denied', 'Current session membership is required.');
      }
      let scope;
      try {
        scope = actor.get('role') === 'gm'
          ? { groupId: 'gm', vesselIds: Array.isArray(session.get('activeVesselIds'))
            ? (session.get('activeVesselIds') as unknown[]).filter((id): id is string => typeof id === 'string') : [],
          ...(closedHistory ? { debriefAudit: true } : {}) }
          : memberSessionScope({ ...actor.data(), uid: actorUid, ...(closedHistory ? { connected: true } : {}) },
            groups.docs.map(group => group.data()));
      } catch {
        throw new HttpsError('permission-denied', 'Current fleet membership is unavailable.');
      }
      // #649/#654: a mid-split joiner with no role waits in a holding area and
      // belongs to no part: no ships, no part's broadcasts and no part's records,
      // live or after the session closes.
      const awaitingPlacement = scope.groupId !== 'gm' && session.get('fleetPartitionRevision') !== undefined &&
        isUnplacedSplitJoiner(actor.data(), groups.docs.length > 1);
      if (awaitingPlacement) scope = { ...scope, vesselIds: [], awaitingPlacement: true };
      if (closedHistory) {
        return {
          type: 'current-member-session' as const, sessionId, actorUid, groupId: scope.groupId,
          connectionGeneration: actor.get('connectionGeneration') ?? 1,
          assignedRoleId: null, activeConsoleRoleId: null,
          session: closedHistorySession(session, sessionId, scope, readAt),
        };
      }
      if (!Array.isArray(scope.vesselIds)) throw new HttpsError('failed-precondition', 'Session roster is unavailable.');
      const craftIds = scope.vesselIds.length === 0 ? [] : departures.docs.flatMap(departure =>
        departure.get('fleetGroupId') === scope.groupId &&
        ['requested', 'in-transit'].includes(String(departure.get('status')))
          ? [departure.id] : []);
      // #648: the parts a DRADIS contact or a pursuit emergency concern. The root
      // marker carries no part, so the protected navigation authority names the
      // parts at risk; a split fleet whose authority is unreadable shows no part.
      let pursuitEmergencyGroupIds: readonly string[] | undefined;
      if (session.get('pursuitEmergencyWindow') !== undefined) {
        const navigation = await tx.get(db.doc(navigationStateDocumentPath(sessionId)));
        const authority = navigation.exists ? navigation.get('pursuitEmergencyWindow') : undefined;
        pursuitEmergencyGroupIds = isPursuitEmergencyWindowAuthority(authority) ? [...authority.groupIds]
          : groups.docs.length > 1 ? [] : undefined;
      }
      const lostShipId = nebulaLossShipId(session, actor, scope.vesselIds);
      const nebulaLoss = lostShipId
        ? memberNebulaLoss(await tx.get(db.doc(`sessions/${sessionId}/serverState/nebulaJumps`)), lostShipId)
        : undefined;
      // Candidate work commits only while the game is active, and the panel
      // reads its workspace only then; a phase change moves the projection itself.
      const splitScope = fleetSplitScope(groups.docs.map(group => group.data()), scope.groupId);
      // #645 S1: an ended role reads no candidate workspace, so its cursor follows none of the part's sites.
      const partCandidates = scope.groupId === 'gm' || awaitingPlacement || scope.endedRole === true ||
        session.get('phase') !== 'active' ? undefined
        : partCandidateCursorInput(await tx.get(db.doc(`sessions/${sessionId}/serverState/candidates`)), scope.groupId,
          splitScope.fleetGroupVesselIds);
      // #623: the root's updatedAt is the latest write anywhere in the session,
      // the other part's included while split, so only the facilitator reads
      // it. A member's read carries the time of this read instead: it says
      // nothing about any write, and 0.5.91/0.5.92 tabs still order their
      // join/resume replies by this field (a reply without it is refused once
      // they hold one). Members follow `memberSessionCursor` for changes.
      const source = projectSession(session, sessionId);
      const raw = { ...source,
        ...(scope.groupId === 'gm' || source.updatedAt === undefined ? {} : { updatedAt: readAt }),
        pressHolderUid: session.get('pressHolderUid'),
        ...(session.get('dradisContactGroupId') !== undefined
          ? { dradisContactGroupId: session.get('dradisContactGroupId') } : {}),
        ...(pursuitEmergencyGroupIds ? { pursuitEmergencyGroupIds } : {}) };
      const projected = withReaderDebrief(session, wire(memberSessionProjection(raw, { ...scope, actorUid, craftIds,
        presidentialBallotSubmitted: election.exists && ballot.exists && ballot.get('voterUid') === actorUid,
        ...splitScope,
        ...(awaitingPlacement ? { fleetGroupVesselIds: [] } : {}) })) as Record<string, unknown>,
      scope.groupId, actor.get('role') === 'gm', awaitingPlacement);
      return {
        type: 'current-member-session' as const, sessionId, actorUid, groupId: scope.groupId,
        connectionGeneration: actor.get('connectionGeneration') ?? 1,
        assignedRoleId: actor.get('assignedRoleId') ?? null,
        activeConsoleRoleId: actor.get('activeConsoleRoleId') ?? null,
        session: withMemberSessionCursor(nebulaLoss ? { ...projected, currentMemberNebulaLoss: nebulaLoss } : projected,
          partCandidates),
      };
    }, { readOnly: true });
  };
}
