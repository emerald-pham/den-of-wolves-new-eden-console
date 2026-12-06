import { findVessel } from '@/data/ships';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { VULCAN_LABOUR_TARGETS } from '@/data/vulcanLabour';
import { findConsoleRole } from '@/data/roles';
import { replacementRoleFor } from '@/data/replacementRoles';
import { normalizeDisplayName } from '@/lib/displayName';
import type { Seat } from '@/types/game';
import { inlineRoleName } from './inlineRoleName';

export { inlineRoleName };

/** A ship or craft by its printed name ("AEGIS", "Refinery 124", "Starlight"), never by its id (#645). */
export function vesselName(shipId: string | null | undefined): string {
  return findVessel(shipId ?? undefined)?.name
    ?? SHUTTLECRAFT.find((craft) => craft.id === shipId)?.name ?? 'a ship';
}

/**
 * A ship's console by its printed name ("Jump Drive"), never its id (#645). Damage cards can name
 * consoles a ship's own list leaves out, so the printed labour targets are read too.
 */
export function shipSystemName(shipId: string | null | undefined, systemId: string): string {
  return findVessel(shipId ?? undefined)?.systems?.find((system) => system.id === systemId)?.name
    ?? VULCAN_LABOUR_TARGETS[shipId ?? '']?.find((target) => target.id === systemId)?.name ?? 'an unlisted console';
}

/**
 * A role by its ship and printed title (#645): "Dione Engineer", "AEGIS Captain".
 * Stations without a ship of their own ("Press Officer", "Wolf Commander") read by title alone,
 * and a printed title that already carries its ship ("Capybara Recycler") names it once.
 */
export function roleTitle(roleId: string | null | undefined): string | undefined {
  if (!roleId) return undefined;
  const role = findConsoleRole(roleId);
  if (role) {
    const ship = findVessel(role.shipId)?.name;
    return ship && !role.name.startsWith(`${ship} `) ? `${ship} ${role.name}` : role.name;
  }
  // A replacement role on a fleet ship reads with that ship ("Quellon Doctor"); an extra-ship
  // captain's printed name already carries its ship ("Vulcan Captain").
  const replacement = replacementRoleFor(roleId);
  if (!replacement) return undefined;
  const ship = replacement.kind === 'role' && replacement.vesselId ? findVessel(replacement.vesselId)?.name : undefined;
  return ship ? `${ship} ${replacement.name}` : replacement.name;
}

/**
 * #645: roleTitle for a line or label that uses the UI's " // " separator: "Capybara Captain, base small ship"
 * rather than "Capybara Captain // base small ship". roleTitle itself stays as printed.
 */
export function inlineRoleTitle(roleId: string | null | undefined): string | undefined {
  const title = roleTitle(roleId);
  return title === undefined ? undefined : inlineRoleName(title);
}

export type NamedPlayer = Readonly<{ uid: string; displayName?: string | null; assignedRoleId?: string | null;
  replacementRoleId?: string | null; seatId?: string | null }>;

/**
 * A person named from what the reader can already read (#645), never by their uid:
 * - "you" for the reader;
 * - "Alice (Dione Engineer)" from a roster the reader holds (the facilitator's);
 * - "Dione Engineer" from the seat they hold, which a member reads for their own part;
 * - "another crew member" (or the caller's fallback) when the reader can read neither.
 */
export function personName(
  uid: string,
  readable: Readonly<{ readerUid?: string | null | undefined; players?: readonly NamedPlayer[] | undefined;
    seats?: readonly Seat[] | undefined; fallback?: string | undefined }>,
): string {
  if (readable.readerUid && uid === readable.readerUid) return 'you';
  const seat = readable.seats?.find((candidate) => candidate.holderUid === uid);
  const player = readable.players?.find((candidate) => candidate.uid === uid);
  // A person's name sits beside " // " on every screen that prints it, so the role reads inline (#645).
  const role = inlineRoleTitle(player?.replacementRoleId ?? player?.assignedRoleId ?? player?.seatId ?? seat?.roleId ?? seat?.id);
  if (player) {
    const name = normalizeDisplayName(player.displayName);
    return role ? `${name} (${role})` : name;
  }
  return role ?? readable.fallback ?? 'another crew member';
}
