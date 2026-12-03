import { shipResources } from './resources';
import { shipDamage } from './shipDamage';

/**
 * #623: every committed change to a ship's damage or resource ledger advances
 * that ship's `vesselActionRevisions` entry in the same write. Permissioned
 * dismantling binds a pending consent to that revision, so a change that a
 * later write reverts within the cycle still stales the consent: a revision
 * never moves backwards, so it never returns to an observed value.
 *
 * The ships are derived from the patch itself (`shipDamage.<id>…`,
 * `shipResources.<id>…` and whole-map writes), compared on the normalised
 * values the dismantling fingerprint reads. A write that leaves a ship's
 * normalised state unchanged does not advance it, and a ship the patch already
 * advances keeps the writer's own revision, so no ship advances twice.
 */
type SessionReader = { get(field: string): unknown };
type Patch = Record<string, unknown>;

const SHIP_STATE_ROOTS = ['shipDamage', 'shipResources'] as const;
type ShipStateRoot = typeof SHIP_STATE_ROOTS[number];
const REVISIONS = 'vesselActionRevisions';
const UNDAMAGED = { damagedSystemIds: [], destroyed: false };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** Plain JSON-like data only; a Firestore sentinel or class instance is never "the same". */
function isPlainData(value: unknown): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isPlainData);
  return isPlainRecord(value) && Object.values(value).every(isPlainData);
}

function sameData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((entry, index) => sameData(entry, right[index]));
  }
  if (!isPlainRecord(left) || !isPlainRecord(right)) return false;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => sameData(left[key], right[key]));
}

function withPath(value: unknown, path: readonly string[], next: unknown): unknown {
  if (path.length === 0) return next;
  const [head, ...rest] = path as [string, ...string[]];
  const base = isPlainRecord(value) ? value : {};
  return { ...base, [head]: withPath(base[head], rest, next) };
}

function normalisedShip(root: ShipStateRoot, map: unknown, shipId: string): unknown {
  if (root === 'shipDamage') {
    const known = shipDamage(map);
    if (shipId in known) return known[shipId];
    const raw = isPlainRecord(map) ? map[shipId] : undefined;
    return raw === undefined ? UNDAMAGED : raw;
  }
  const known = shipResources(map);
  if (shipId in known) return known[shipId];
  return isPlainRecord(map) ? map[shipId] : undefined;
}

function changedShips(session: SessionReader, patch: Patch, root: ShipStateRoot): Set<string> {
  const changed = new Set<string>();
  const keys = Object.keys(patch).filter((key) => key === root || key.startsWith(`${root}.`));
  if (keys.length === 0) return changed;
  const current = session.get(root);
  let next: unknown = current;
  const touched = new Set<string>();
  for (const key of keys) {
    const value = patch[key];
    if (key === root) {
      next = value;
      for (const shipId of Object.keys(isPlainRecord(current) ? current : {})) touched.add(shipId);
      for (const shipId of Object.keys(isPlainRecord(value) ? value : {})) touched.add(shipId);
      if (!isPlainData(value)) for (const shipId of touched) changed.add(shipId);
      continue;
    }
    const path = key.split('.').slice(1);
    const shipId = path[0];
    if (!shipId) continue;
    touched.add(shipId);
    if (!isPlainData(value)) changed.add(shipId);
    next = withPath(next, path, value);
  }
  for (const shipId of touched) {
    if (changed.has(shipId)) continue;
    if (!sameData(normalisedShip(root, current, shipId), normalisedShip(root, next, shipId))) changed.add(shipId);
  }
  return changed;
}

function currentRevision(session: SessionReader, shipId: string): number {
  const revisions = session.get(REVISIONS);
  const value = isPlainRecord(revisions) ? revisions[shipId] : undefined;
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;
}

/** The `vesselActionRevisions.<id>` advances a session patch implies. */
export function vesselStateRevisionPatch(session: SessionReader, patch: Patch): Record<string, number> {
  if (REVISIONS in patch) return {};
  const ships = new Set<string>();
  for (const root of SHIP_STATE_ROOTS) for (const shipId of changedShips(session, patch, root)) ships.add(shipId);
  const result: Record<string, number> = {};
  for (const shipId of ships) {
    const key = `${REVISIONS}.${shipId}`;
    if (key in patch) continue;
    const revision = currentRevision(session, shipId);
    // An exhausted revision cannot advance safely; the fingerprint still guards net changes.
    if (revision < Number.MAX_SAFE_INTEGER) result[key] = revision + 1;
  }
  return result;
}

type RevisionAdvances = { readonly [key: `${typeof REVISIONS}.${string}`]: number | undefined };

/** The patch with every changed ship's action revision advanced (#623). */
export function withVesselStateRevisions<T extends Patch>(session: SessionReader, patch: T): T & RevisionAdvances {
  return { ...patch, ...vesselStateRevisionPatch(session, patch) };
}
