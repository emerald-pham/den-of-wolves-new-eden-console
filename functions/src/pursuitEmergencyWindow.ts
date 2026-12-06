import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { commandError } from './commandErrors';
import { fleetTickerState } from './fleetTickerState';
import { FLEET_SHIP_NAMES, isFleetShipId } from './shipConfetti';

export interface PursuitEmergencyWindowMarker {
  readonly type: 'pursuit-emergency-window';
  readonly status: 'awaiting-gm-decision' | 'offered';
  readonly cycle: number;
  readonly openedAt: string;
}

export interface PursuitEmergencyWindowAuthority extends PursuitEmergencyWindowMarker {
  readonly navigationRevision: number;
  readonly groupIds: readonly string[];
  /**
   * #665 review 9 S1 (recorded assumption, literal rule): the caught ships whose emergency jump
   * in this window landed on the Level 5 Planet. Jumping there earns no Pursuit Track reduction,
   * so each stays at pursuit 10 until the window resolves. Server-only: never projected.
   */
  readonly heldAtLimitShipIds?: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function markerFieldsAreValid(value: Record<string, unknown>): boolean {
  return value.type === 'pursuit-emergency-window' &&
    (value.status === 'awaiting-gm-decision' || value.status === 'offered') &&
    Number.isSafeInteger(value.cycle) && (value.cycle as number) >= 1 &&
    typeof value.openedAt === 'string' && Number.isFinite(Date.parse(value.openedAt));
}

export function isPursuitEmergencyWindowMarker(value: unknown): value is PursuitEmergencyWindowMarker {
  return isRecord(value) && Object.keys(value).length === 4 &&
    Object.keys(value).every((key) => ['type', 'status', 'cycle', 'openedAt'].includes(key)) &&
    markerFieldsAreValid(value);
}

export function isPursuitEmergencyWindowAuthority(value: unknown): value is PursuitEmergencyWindowAuthority {
  const held = isRecord(value) ? value.heldAtLimitShipIds : undefined;
  return isRecord(value) && Object.keys(value).length === (Object.hasOwn(value, 'heldAtLimitShipIds') ? 7 : 6) &&
    Object.keys(value).every((key) => [
      'type', 'status', 'cycle', 'openedAt', 'navigationRevision', 'groupIds', 'heldAtLimitShipIds',
    ].includes(key)) && markerFieldsAreValid(value) &&
    (held === undefined || (Array.isArray(held) && held.length > 0 && new Set(held).size === held.length &&
      held.every((id) => typeof id === 'string' && isFleetShipId(id)))) &&
    Number.isSafeInteger(value.navigationRevision) && (value.navigationRevision as number) >= 0 &&
    Array.isArray(value.groupIds) && value.groupIds.length > 0 &&
    value.groupIds.every((id) => typeof id === 'string' && /^fleet-[1-9][0-9]*$/.test(id)) &&
    new Set(value.groupIds).size === value.groupIds.length;
}

export function pursuitEmergencyWindowMarker(
  session: Pick<DocumentSnapshot, 'get'>,
): PursuitEmergencyWindowMarker | undefined {
  const value = session.get('pursuitEmergencyWindow');
  if (value === undefined) return undefined;
  if (!isPursuitEmergencyWindowMarker(value)) {
    throw commandError(
      'failed-precondition',
      'The stored pursuit emergency decision is malformed.',
      'malformed-input',
    );
  }
  return value;
}

export function pursuitEmergencyWindowAuthority(
  navigation: Pick<DocumentSnapshot, 'get'>,
): PursuitEmergencyWindowAuthority | undefined {
  const value = navigation.get('pursuitEmergencyWindow');
  if (value === undefined) return undefined;
  if (!isPursuitEmergencyWindowAuthority(value)) {
    throw commandError(
      'failed-precondition',
      'The protected pursuit emergency decision is malformed.',
      'malformed-input',
    );
  }
  return value;
}

export function publicPursuitEmergencyWindow(
  authority: PursuitEmergencyWindowAuthority,
): PursuitEmergencyWindowMarker {
  return {
    type: authority.type,
    status: authority.status,
    cycle: authority.cycle,
    openedAt: authority.openedAt,
  };
}

/**
 * The ships of the paused part, in printed fleet order, while the fleet is split
 * (#655). Undefined when the whole fleet is paused, or the stored list is malformed.
 */
export function pursuitEmergencyPausedShipIds(
  session: Pick<DocumentSnapshot, 'get'>,
): readonly string[] | undefined {
  const value = session.get('pursuitEmergencyPausedShipIds');
  if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length ||
      !value.every((id) => typeof id === 'string' && isFleetShipId(id))) return undefined;
  return Object.keys(FLEET_SHIP_NAMES).filter((id) => (value as readonly string[]).includes(id));
}

/**
 * The ships of the part a window pauses, for the session-root field (#655). The root
 * is facilitator-only, and the member projection never copies it. Undefined (clear
 * the field) when there is no window or it reaches every part of the fleet in play.
 */
export function pursuitEmergencyPausedPartShipIds(
  window: Pick<PursuitEmergencyWindowAuthority, 'groupIds'> | undefined,
  groups: readonly { readonly id: string; readonly vesselIds: readonly string[] }[],
  activeVesselIds: readonly string[],
): readonly string[] | undefined {
  const inPlay = (group: { readonly vesselIds: readonly string[] }) =>
    group.vesselIds.filter((id) => activeVesselIds.includes(id));
  const paused = window ? groups.filter((group) => window.groupIds.includes(group.id)) : [];
  const unaffected = window ? groups.filter((group) => !window.groupIds.includes(group.id) && inPlay(group).length > 0) : [];
  const shipIds = paused.flatMap(inPlay);
  if (shipIds.length === 0 || unaffected.length === 0) return undefined;
  return Object.keys(FLEET_SHIP_NAMES).filter((id) => shipIds.includes(id));
}

const PURSUIT_EMERGENCY_PAUSE =
  'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
/** #655 N4: once offered, the crew decides whether to take it (Facilitator's Guide, "Emergency jump"). */
const PURSUIT_EMERGENCY_OFFERED_PAUSE = 'Gameplay is paused until pursuit drops below 10. ' +
  'The facilitator offered an emergency jump; take it from a Jump Drive console.';
const SPLIT_FLEET_RULING_PAUSE =
  'Gameplay is paused for the whole fleet while the facilitator makes a ruling.';

/**
 * The whole fleet holds while the facilitator decides (#655): declining ends the game
 * for every part. While the fleet is split the refusal reaches members of every part,
 * and parts may not communicate (Facilitator's Guide, "Other adjudications"), so it
 * names no ships and no pursuit emergency (655-A-parity). The paused part reads its
 * own marker in its member projection.
 *
 * `outsidePausedPart` is for a caller that has read the window's own parts and knows
 * the action is outside the paused part (#660): it gets the split pause whatever the
 * stored list holds.
 */
export function requirePursuitEmergencyWindowAbsent(
  session: Pick<DocumentSnapshot, 'get'>,
  outsidePausedPart = false,
): void {
  const marker = pursuitEmergencyWindowMarker(session);
  if (!marker) return;
  // #660: the server clears the paused list when the window reaches every part, so an
  // absent list keeps the whole-fleet lines. A list that is stored but unreadable cannot
  // name the paused part: while the root's ticker says the fleet is split, it fails
  // closed to the split pause. jumpShip reads the window's own parts instead.
  // Accepted residual: a legacy (pre-0.5.91) window with no stored list on a split fleet
  // still gives the other part the whole-fleet line here, because an absent list is also
  // the valid "reaches every part" state; only jumpShip, reading the real parts, tells them apart.
  const unreadableList = session.get('pursuitEmergencyPausedShipIds') !== undefined &&
    pursuitEmergencyPausedShipIds(session) === undefined;
  const fleetSplit = outsidePausedPart || pursuitEmergencyPausedShipIds(session) !== undefined ||
    unreadableList && fleetTickerState(session.get('fleetTicker')).split !== undefined;
  // The whole fleet is the part at risk only while it is unsplit, so only then
  // does the refusal follow the window's status.
  const offered = !fleetSplit && marker.status === 'offered';
  throw new HttpsError(
    'failed-precondition',
    fleetSplit ? SPLIT_FLEET_RULING_PAUSE : offered ? PURSUIT_EMERGENCY_OFFERED_PAUSE : PURSUIT_EMERGENCY_PAUSE,
    // Review 6 N1: for a split fleet even the token names only a ruling, not the window.
    { commandError: 'invalid-phase', reason: fleetSplit ? 'fleet-ruling-pause' : 'pursuit-emergency-window',
      ...(fleetSplit ? { fleetSplit: true } : {}), ...(offered ? { windowStatus: 'offered' } : {}) },
  );
}
