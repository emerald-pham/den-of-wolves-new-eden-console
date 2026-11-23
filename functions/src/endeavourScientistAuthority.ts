import { getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { admitActor } from './actor';
import { boundCoreConsoleRole } from './consoleRolePolicy';
import { fleetGroupRecord } from './fleetGroups';
import { isResourceShipId } from './resources';
import { ROLE_IDS } from './roleConfiguration';
import { parseShuttleControl } from './shuttleControl';

/** The player-facing refusal for each check, so every action keeps its own wording. */
export type EndeavourScientistDenials = Readonly<{
  /** Not an active, connected, unreplaced player bound to the Shepherd Scientist role. */
  actor: string;
  /** The Scientist has a pending or completed escape. */
  escaping: string;
  /** The session roster does not include an active Shepherd Scientist. */
  roster: string;
  /** The caller does not hold Endeavour under the Scientist's control. */
  holder: string;
  /** The caller's fleet group id or the session's Shepherd vessel roster is unusable. */
  fleetState: string;
  /** The caller is outside the fleet group that carries Shepherd. */
  group: string;
}>;

/**
 * Admit the current Shepherd Scientist who holds Endeavour and is aboard the
 * Shepherd fleet group. Built on the actor module: it reads only the caller's
 * fleet group inside the caller's transaction and writes nothing, so the
 * calling action still owns every mutation.
 *
 * `actorAlsoRequires` adds an action's own extra condition on the player
 * record; failing it is refused with `denials.actor`.
 */
export async function requireEndeavourScientist(input: Readonly<{
  tx: Transaction;
  session: DocumentSnapshot;
  actor: DocumentSnapshot;
  sessionId: string;
  uid: string;
  denials: EndeavourScientistDenials;
  actorAlsoRequires?: (actor: DocumentSnapshot) => boolean;
}>): Promise<Readonly<{ controlRevision: number }>> {
  const { tx, session, actor, sessionId, uid, denials } = input;
  const now = new Date();
  if (!admitActor(['active-player', 'player-role'], { uid, player: actor, now }).admitted ||
      actor.get('replacementRoleId') != null ||
      boundCoreConsoleRole(actor.get('assignedRoleId'), actor.get('seatId')) !== 'shepherd-scientist' ||
      (input.actorAlsoRequires !== undefined && !input.actorAlsoRequires(actor))) {
    throw new HttpsError('permission-denied', denials.actor);
  }
  if (!admitActor(['not-escaping'], { uid, player: actor, now }).admitted) {
    throw new HttpsError('permission-denied', denials.escaping);
  }
  const activeRoleIds = session.get('activeRoleIds');
  if (!Array.isArray(activeRoleIds) || activeRoleIds.some((roleId) =>
    typeof roleId !== 'string' || !ROLE_IDS.includes(roleId as typeof ROLE_IDS[number])) ||
      new Set(activeRoleIds).size !== activeRoleIds.length ||
      !activeRoleIds.includes('shepherd-scientist')) {
    throw new HttpsError('permission-denied', denials.roster);
  }
  const control = parseShuttleControl(session.get('shuttleControl'))?.endeavour;
  if (!control || control.ownerRoleId !== 'shepherd-scientist' || control.holderUid !== uid) {
    throw new HttpsError('permission-denied', denials.holder);
  }
  const activeVesselIds = session.get('activeVesselIds');
  const groupId = actor.get('fleetGroupId');
  if (typeof groupId !== 'string' || groupId.length === 0 || !Array.isArray(activeVesselIds) ||
      activeVesselIds.some((shipId) => typeof shipId !== 'string' || !isResourceShipId(shipId)) ||
      new Set(activeVesselIds).size !== activeVesselIds.length || !activeVesselIds.includes('shepherd')) {
    throw new HttpsError('failed-precondition', denials.fleetState);
  }
  const groupSnapshot = await tx.get(getFirestore().doc(`sessions/${sessionId}/fleetGroups/${groupId}`));
  const group = groupSnapshot.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
  if (!group || group.id !== groupId || !group.memberUids.includes(uid) || !group.vesselIds.includes('shepherd')) {
    throw new HttpsError('permission-denied', denials.group);
  }
  return { controlRevision: control.revision };
}
