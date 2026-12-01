import { getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { admitActor } from './actor';
import type { AdmissionDenial } from './commandReceipt';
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
  /** An action's own form for the fleet group id; failing it is refused with `denials.fleetState`. */
  fleetGroupIdPattern?: RegExp;
}>): Promise<Readonly<{ controlRevision: number; groupId: string; activeVesselIds: readonly string[] }>> {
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
  if (typeof groupId !== 'string' || groupId.length === 0 ||
      (input.fleetGroupIdPattern !== undefined && !input.fleetGroupIdPattern.test(groupId)) ||
      !Array.isArray(activeVesselIds) ||
      activeVesselIds.some((shipId) => typeof shipId !== 'string' || !isResourceShipId(shipId)) ||
      new Set(activeVesselIds).size !== activeVesselIds.length || !activeVesselIds.includes('shepherd')) {
    throw new HttpsError('failed-precondition', denials.fleetState);
  }
  await requireShepherdGroupMember({ tx, sessionId, groupId, uid, denial: denials.group });
  return { controlRevision: control.revision, groupId, activeVesselIds: activeVesselIds as string[] };
}

/**
 * Admit a caller whose fleet group, read inside the caller's transaction,
 * lists them as a member and carries Shepherd; refuse anyone else with
 * permission-denied in the action's own wording.
 */
export async function requireShepherdGroupMember(input: Readonly<{
  tx: Transaction;
  sessionId: string;
  groupId: string;
  uid: string;
  denial: string;
}>): Promise<void> {
  const { groupId, uid } = input;
  const groupSnapshot = await input.tx.get(getFirestore().doc(`sessions/${input.sessionId}/fleetGroups/${groupId}`));
  const group = groupSnapshot.exists ? fleetGroupRecord(groupSnapshot.data()) : undefined;
  if (!group || group.id !== groupId || !group.memberUids.includes(uid) || !group.vesselIds.includes('shepherd')) {
    throw new HttpsError('permission-denied', input.denial);
  }
}

/**
 * The uid holding Endeavour under the Scientist's control: the console holder
 * the Endeavour actions declare to the command-receipt module.
 */
export function endeavourScientistHolderUid(session: DocumentSnapshot): string | undefined {
  const control = parseShuttleControl(session.get('shuttleControl'))?.endeavour;
  return control?.ownerRoleId === 'shepherd-scientist' ? control.holderUid : undefined;
}

/**
 * The Scientist's current Endeavour control revision, the value
 * `requireEndeavourScientist` returns; -1, which no request expects, when there
 * is none.
 */
export function endeavourControlRevision(session: DocumentSnapshot): number {
  const control = parseShuttleControl(session.get('shuttleControl'))?.endeavour;
  return control?.ownerRoleId === 'shepherd-scientist' ? control.revision : -1;
}

/**
 * The command-receipt module's actor denials in an Endeavour action's own
 * wording. Each is permission-denied, as `requireEndeavourScientist` refuses
 * the same caller.
 */
export function endeavourScientistAdmissionWording(
  denials: Pick<EndeavourScientistDenials, 'actor' | 'holder'>,
): Readonly<Partial<Record<AdmissionDenial, string>>> {
  return Object.freeze({
    'missing-player': denials.actor,
    kicked: denials.actor,
    disconnected: denials.actor,
    'stale-presence': denials.actor,
    'not-player-role': denials.actor,
    'not-console-holder': denials.holder,
  });
}
