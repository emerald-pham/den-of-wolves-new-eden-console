/**
 * Server-owned escape state for players whose authoritative ship was
 * destroyed.  This is deliberately a small transition record: it identifies
 * the destruction that removed the player's ship authority, while leaving the
 * printed role, loyalty secret, resources, and craft ledgers untouched.
 */

export type EscapeStatus = 'pending' | 'fled';

export interface PlayerEscapeState {
  readonly status: EscapeStatus;
  readonly shipId: string;
  readonly destructionEventId: string;
  readonly revision: number;
  readonly fleeRequestId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A stored id the record can name: a Firestore document id, never a path.
 * The client reads escape records through this same parser (#620 review 8 N1),
 * so the console offers the facilitator's repair for exactly the records the
 * server refuses.
 */
export function isEscapeRecordId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1_500 && !value.includes('/');
}

export function parsePlayerEscapeState(value: unknown): PlayerEscapeState | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || (value.status !== 'pending' && value.status !== 'fled') ||
      !isEscapeRecordId(value.shipId) || !isEscapeRecordId(value.destructionEventId) ||
      !Number.isSafeInteger(value.revision) || (value.revision as number) < 1 ||
      (value.fleeRequestId !== undefined && !isEscapeRecordId(value.fleeRequestId))) {
    return undefined;
  }
  return {
    status: value.status,
    shipId: value.shipId,
    destructionEventId: value.destructionEventId,
    revision: value.revision as number,
    ...(typeof value.fleeRequestId === 'string' ? { fleeRequestId: value.fleeRequestId } : {}),
  };
}

export function escapeStateForDestruction(
  shipId: string,
  destructionEventId: string,
  revision: number,
): PlayerEscapeState {
  return { status: 'pending', shipId, destructionEventId, revision };
}

export function fleePlayerEscapeState(
  state: PlayerEscapeState,
  fleeRequestId: string,
): PlayerEscapeState {
  return { ...state, status: 'fled', fleeRequestId };
}

/** What a facilitator's repair of an unreadable escape record does (#620). */
export type EscapeRecordRepairPlan =
  | Readonly<{ outcome: 'restored'; escapeState: PlayerEscapeState }>
  | Readonly<{ outcome: 'cleared' }>
  | Readonly<{ outcome: 'unclear' }>;

/**
 * #620: the record an unreadable one is repaired to, shared by the server's
 * repair and the console's preview of it. `lostShipIds` are the destroyed ships
 * the crew member still holds. One who holds none has no escape to make, so the
 * record is cleared. Otherwise the record returns to that ship's escape choice,
 * keeping every part of the stored record that still reads for the same ship;
 * a stored `fled` stays fled (review 8 N1).
 */
export function planEscapeRecordRepair(
  raw: unknown, lostShipIds: readonly string[], repairEventId: string,
): EscapeRecordRepairPlan {
  if (lostShipIds.length === 0) return { outcome: 'cleared' };
  const stored = isRecord(raw) ? raw : {};
  const shipId = typeof stored.shipId === 'string' && lostShipIds.includes(stored.shipId)
    ? stored.shipId
    : lostShipIds.length === 1 ? lostShipIds[0] : undefined;
  if (shipId === undefined) return { outcome: 'unclear' };
  // Another ship's loss is not this escape, so nothing else of it is kept.
  const sameShip = stored.shipId === shipId;
  const fled = sameShip && stored.status === 'fled';
  return { outcome: 'restored', escapeState: {
    status: fled ? 'fled' : 'pending',
    shipId,
    destructionEventId: sameShip && isEscapeRecordId(stored.destructionEventId)
      ? stored.destructionEventId : repairEventId,
    revision: sameShip && Number.isSafeInteger(stored.revision) && (stored.revision as number) >= 1
      ? stored.revision as number : 1,
    ...(fled && isEscapeRecordId(stored.fleeRequestId) ? { fleeRequestId: stored.fleeRequestId } : {}),
  } };
}

/**
 * #620 review 8 S1: the ships a crew member holds for an escape repair. A
 * re-roled player holds only the replacement role's ship (none for the Wolf
 * Commander): the re-role already settled any escape from their first ship.
 * A player awaiting a replacement role holds none.
 */
export function escapeRepairHeldShipIds(player: Readonly<{
  replacementStatus: unknown;
  replacementRoleId: unknown;
  replacementShipId: string | undefined;
  roleShipIds: readonly (string | undefined)[];
}>): readonly string[] {
  if (player.replacementStatus != null) return [];
  const ships = typeof player.replacementRoleId === 'string'
    ? [player.replacementShipId]
    : player.roleShipIds;
  return [...new Set(ships.filter((shipId): shipId is string => shipId !== undefined))];
}

/**
 * #620 review 8 re-review N11: a readable record that a re-roled crew member
 * does not hold. A re-role clears any earlier record, so a record on a re-roled
 * player is theirs only for the replacement role's ship. One for any other ship
 * was written by the rule before N9, and the facilitator's repair clears it.
 */
export function escapeRecordOutsideReRole(player: Readonly<{
  replacementStatus: unknown;
  replacementRoleId: unknown;
  replacementShipId: string | undefined;
}>, state: PlayerEscapeState): boolean {
  return player.replacementStatus == null && typeof player.replacementRoleId === 'string' &&
    state.shipId !== player.replacementShipId;
}
