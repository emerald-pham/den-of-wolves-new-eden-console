import { CONSOLE_ROLES, findConsoleRole } from '@/data/roles';
import boa from '@/data/vessels/boa';
import type { GameSession, Player } from '@/types/game';

/**
 * The one station-eligibility predicate for Boa mission reclamation, shared by
 * its panel and its action module. It mirrors the callable's station check:
 * the Boa owner holds the craft, and exactly one docking row puts it at an
 * active host. Connection freshness and the numbered cycle stay with callers.
 */

function ownerShip(): { readonly shipId: string; readonly captainRoleId: string } {
  const shipId = findConsoleRole(boa.captainRoleId)?.shipId;
  const captainRoleId = CONSOLE_ROLES.find((role) =>
    role.shipId === shipId && role.commandAuthority === 'captain')?.id;
  if (!shipId || !captainRoleId) {
    throw new Error('Boa reclamation needs its owner ship and captain in the vessel registry.');
  }
  return { shipId, captainRoleId };
}

const { shipId: ownerShipId, captainRoleId: ownerShipCaptainRoleId } = ownerShip();

export interface BoaReclamationStation {
  readonly hostShipId: string;
  readonly controlRevision: number;
}

export function currentBoaReclamationStation(
  session: GameSession,
  me: Player,
): BoaReclamationStation | null {
  const control = session.shuttleControl?.[boa.id];
  const dockings = session.shuttleDockings?.filter(({ shuttleId }) => shuttleId === boa.id) ?? [];
  const hostShipId = dockings.length === 1 ? dockings[0]?.shipId : undefined;
  if (me.role !== 'player' || me.assignedRoleId !== boa.captainRoleId || me.sessionId !== session.id ||
      typeof me.fleetGroupId !== 'string' || !/^fleet-[1-9]\d*$/.test(me.fleetGroupId) ||
      session.phase !== 'active' || session.expansion !== 'capybara' || session.capybaraEnabled !== true ||
      session.activeRoleIds?.includes(ownerShipCaptainRoleId) !== true ||
      !session.activeRoleIds.includes(boa.captainRoleId) ||
      session.activeVesselIds?.includes(ownerShipId) !== true ||
      control?.shuttleId !== boa.id || control.ownerRoleId !== boa.captainRoleId ||
      control.holderUid !== me.uid || !Number.isSafeInteger(control.revision) || control.revision < 0 ||
      typeof hostShipId !== 'string' || !session.activeVesselIds.includes(hostShipId)) return null;
  return { hostShipId, controlRevision: control.revision };
}
