import { getFirestore, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { commandError } from './commandErrors';
import { fleetGroupRecord, type FleetGroupRecord } from './fleetGroups';

/**
 * One admission rule for every command that names another ship, player or
 * craft, or that runs on a role console's ship (#647). While the fleet is
 * split, each part of the fleet is one fleet group, and players may not reach
 * across parts: the only path between parts is the scout taxi, which moves
 * players and fuel through its own planned transfer.
 *
 * The rule reads no state. Callers pass the parsed fleet groups (undefined
 * while the fleet has never split), the anchor whose part decides (the acting
 * player, or a ship for an action recorded about that ship), and the named
 * targets. A craft is named by the ship it is docked at.
 *
 * - One part (undefined, or at most one group): every target is admitted,
 *   exactly as before the split existed.
 * - During a split, the anchor must belong to exactly one part, and every
 *   target ship and player must be in that part. Anything unplaced fails closed.
 *
 * Facilitator direct edits do not call this rule: a facilitator stands at
 * every table.
 */
export type FleetPartAnchor = Readonly<{ playerUid: string }> | Readonly<{ shipId: string }>;

export type FleetPartTargets = Readonly<{
  shipIds?: readonly string[];
  playerUids?: readonly string[];
}>;

export type FleetPartDecision =
  | Readonly<{ admitted: true }>
  | Readonly<{ admitted: false; reason: 'actor-unplaced' | 'target-outside' | 'craft-unplaced' }>;

/** The player-facing refusal for a target in another part of the fleet. */
export const FLEET_PART_TARGET_REFUSAL =
  'That ship or player is with another part of the fleet. Choose one in the same part; only a scout taxi crosses between parts.';

/** The player-facing refusal for a role console whose ship is in another part. */
export const FLEET_PART_CONSOLE_REFUSAL =
  'Your console’s ship is with another part of the fleet. Take a scout taxi back aboard to use it.';

/**
 * The player-facing refusal for a shuttle repair whose shuttle is docked with a
 * ship in another part (#645). The holder cannot reach the shuttle, and its
 * console's ship stays in the holder's part, so the repair waits for a rejoin.
 */
export const FLEET_PART_SHUTTLE_REPAIR_REFUSAL =
  'Your shuttle is docked with another part of the fleet. Its repairs wait until the fleet rejoins.';

/**
 * The player-facing refusal for a shuttle command (cargo, host recharge, Blacksmith repair) whose
 * shuttle is docked with a ship in another part (#645). These need no console aboard a particular
 * ship, so a holder a scout taxi carries to the shuttle's part may use it there.
 */
export const FLEET_PART_SHUTTLE_AWAY_REFUSAL =
  'Your shuttle is docked with another part of the fleet. Use it there once a scout taxi carries you across, or once the fleet rejoins.';

/**
 * The player-facing refusal for a scouting request whose shuttle is docked with a ship in another
 * part of a split fleet (#660 round 2, review N1, under #645). The request belongs to the holder's
 * console ship, which stays in the holder's part, so a taxi ride across does not help; the shuttle
 * scouts again once it docks in the holder's part. It says nothing about the other part's ship.
 */
export const FLEET_PART_SHUTTLE_SCOUT_REFUSAL =
  'Your shuttle is docked with another part of the fleet. It records scouting requests only while docked in your part of the fleet.';

/**
 * The player-facing refusal for an Endeavour upgrade whose shuttle is docked with a ship in another
 * part (#645). The Shepherd Scientist console stays in the holder's part, so the upgrades wait.
 */
export const FLEET_PART_SHUTTLE_UPGRADE_REFUSAL =
  'Your shuttle is docked with another part of the fleet. Its upgrades wait until the fleet rejoins.';

/**
 * The player-facing refusal for a Fighter Ace permission while Refinery 124, where the Ace flies from,
 * is in another part of a split fleet (#645). It speaks only of the officer's own part (risk review
 * M1): it never says where a Fighter Ace is.
 */
export const FLEET_PART_ACE_HOST_REFUSAL =
  'Refinery 124 is with another part of the fleet. Fighter Ace permission needs Refinery 124 in your part of the fleet.';

/**
 * The player-facing refusal for a Fighter Ace permission while no current Fighter Ace is aboard
 * Refinery 124 in the officer's own part of a split fleet (#645). Like the host refusal it is decided
 * from the officer's part alone, so it is the same whatever the other part's players are doing.
 */
export const FLEET_PART_FIGHTER_ACE_REFUSAL =
  'No Fighter Ace is aboard Refinery 124 in your part of the fleet. Fighter Ace permission needs a Fighter Ace aboard Refinery 124.';

export function admitFleetPart(
  groups: readonly FleetGroupRecord[] | undefined,
  anchor: FleetPartAnchor,
  targets: FleetPartTargets,
): FleetPartDecision {
  if (!groups || groups.length <= 1) return { admitted: true };
  const parts = 'playerUid' in anchor
    ? groups.filter(group => group.memberUids.includes(anchor.playerUid))
    : groups.filter(group => group.vesselIds.includes(anchor.shipId));
  const part = parts.length === 1 ? parts[0] : undefined;
  if (!part) return { admitted: false, reason: 'actor-unplaced' };
  const inside = (targets.shipIds ?? []).every(shipId => part.vesselIds.includes(shipId)) &&
    (targets.playerUids ?? []).every(uid => part.memberUids.includes(uid));
  return inside ? { admitted: true } : { admitted: false, reason: 'target-outside' };
}

/** Where a small craft is: docked at a host ship, or alone at a chart coordinate. */
export type SmallCraftPlacement =
  | Readonly<{ hostShipId: string }>
  | Readonly<{ coordinate: string; shipCoordinates: Readonly<Record<string, string>> }>;

/**
 * A small-craft Captain commands the craft only from the craft's own part of
 * the fleet. The rules are silent on where a craft stands, so this is the
 * fail-closed reading: a docked craft belongs to its host's part; an undocked
 * craft belongs to the part whose ships share its coordinate; a craft whose
 * part cannot be determined is refused during a split. `otherShipIds` are any
 * further ships the command reaches, which must be in the same part.
 */
export function admitSmallCraftCaptain(
  groups: readonly FleetGroupRecord[] | undefined,
  captainUid: string,
  placement: SmallCraftPlacement | undefined,
  otherShipIds: readonly string[] = [],
): FleetPartDecision {
  if (!groups || groups.length <= 1) return { admitted: true };
  const craftShipIds = !placement ? [] : 'hostShipId' in placement
    ? [placement.hostShipId]
    : Object.keys(placement.shipCoordinates)
      .filter(shipId => placement.shipCoordinates[shipId] === placement.coordinate);
  const craftParts = groups.filter(group => craftShipIds.some(shipId => group.vesselIds.includes(shipId)));
  const craftPart = craftParts.length === 1 ? craftParts[0] : undefined;
  if (!craftPart) return { admitted: false, reason: 'craft-unplaced' };
  const anchorShipId = craftShipIds.find(shipId => craftPart.vesselIds.includes(shipId))!;
  return admitFleetPart(groups, { playerUid: captainUid }, { shipIds: [anchorShipId, ...otherShipIds] });
}

/** Refuse a craft Captain's command from outside the craft's part of a split fleet. */
export function requireSmallCraftCaptainAdmitted(
  parts: readonly FleetGroupRecord[] | undefined,
  captainUid: string,
  placement: SmallCraftPlacement | undefined,
  otherShipIds: readonly string[] = [],
): void {
  if (!admitSmallCraftCaptain(parts, captainUid, placement, otherShipIds).admitted) {
    throw commandError('permission-denied', FLEET_PART_CONSOLE_REFUSAL, 'unauthorized');
  }
}

/** Refuse a command whose named target, or whose console's ship, is in another part of the fleet. */
export function requireFleetPartAdmitted(
  parts: readonly FleetGroupRecord[] | undefined,
  anchor: FleetPartAnchor,
  targets: FleetPartTargets,
  refusal: string = FLEET_PART_TARGET_REFUSAL,
): void {
  if (!admitFleetPart(parts, anchor, targets).admitted) throw commandError('permission-denied', refusal, 'unauthorized');
}

/**
 * The fleet's parts, read inside the caller's transaction, or undefined while
 * the fleet has never split: before the first confirmed partition
 * (`fleetPartitionRevision`) the fleet is one part and nothing more is read.
 * A malformed partition marker or part fails closed.
 */
export async function readFleetParts(
  tx: Transaction, sessionId: string, session: Pick<DocumentSnapshot, 'get'>,
): Promise<readonly FleetGroupRecord[] | undefined> {
  return readFleetPartsWith(path => tx.get(getFirestore().collection(path)), sessionId, session);
}

/** A reader for the fleet-group collection, for a module that is handed its own database. */
export type FleetPartCollectionReader =
  (path: string) => Promise<Readonly<{ docs: readonly Readonly<{ data(): unknown }>[] }>>;

/** As `readFleetParts`, through a caller-supplied collection reader. */
export async function readFleetPartsWith(
  readCollection: FleetPartCollectionReader, sessionId: string, session: Pick<DocumentSnapshot, 'get'>,
): Promise<readonly FleetGroupRecord[] | undefined> {
  const marker = session.get('fleetPartitionRevision');
  if (marker === undefined) return undefined;
  if (!Number.isSafeInteger(marker) || (marker as number) < 1) {
    throw commandError('failed-precondition', 'Fleet partition authority is malformed.', 'conflict');
  }
  const snapshots = await readCollection(`sessions/${sessionId}/fleetGroups`);
  const parts = snapshots.docs.map(snapshot => fleetGroupRecord(snapshot.data()));
  if (parts.some(part => !part)) {
    throw commandError('failed-precondition', 'Fleet group authority is malformed; refresh before continuing.', 'conflict');
  }
  return parts as FleetGroupRecord[];
}
