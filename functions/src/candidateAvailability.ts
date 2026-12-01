import { HttpsError } from 'firebase-functions/v2/https';

type SessionAuthority = { get(field: string): unknown };
type Fields = Record<string, unknown>;

const record = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const fail = (message: string): never => { throw new HttpsError('failed-precondition', message); };

function settledVessels(session: SessionAuthority): ReadonlySet<string> {
  const raw = session.get('candidateVesselOutcomes');
  if (raw === undefined) return new Set();
  if (!record(raw)) return fail('Candidate vessel availability is malformed.');
  for (const [shipId, value] of Object.entries(raw)) {
    if (!id(shipId) || !record(value) || Object.keys(value).length !== 6 ||
        Object.keys(value).some(key => !['code', 'groupId', 'shipId', 'sourceId', 'cycle', 'outcome'].includes(key)) ||
        !['N', 'O', 'P'].includes(String(value.code)) || value.shipId !== shipId ||
        typeof value.groupId !== 'string' || !/^fleet-[1-9]\d*$/.test(value.groupId) || !id(value.sourceId) ||
        !Number.isSafeInteger(value.cycle) || (value.cycle as number) < 1 ||
        !['crossed', 'reached', 'lost', 'left-behind', 'cannibalised', 'settled'].includes(String(value.outcome))) {
      return fail('Candidate vessel availability is malformed.');
    }
  }
  return new Set(Object.keys(raw));
}

/** Call only for fresh actions, after the entitled exact receipt has been returned. */
export function requireCandidateVesselsAvailable(
  session: SessionAuthority,
  vesselIds: readonly string[],
): void {
  const settled = settledVessels(session);
  if (vesselIds.some(shipId => settled.has(shipId))) {
    fail('This vessel has a committed candidate disposition and is unavailable for new actions. Original results remain available.');
  }
}

/** Engineering Shuttles that may be committed to Ring repair (preserved candidate catalog). */
export const CANDIDATE_ENGINEERING_SHUTTLES = ['philia', 'blacksmith', 'black-sheep', 'condor',
  'chacau', 'wobbly', 'ally', 'macaw'] as const;
export interface CandidateCraftReservation {
  readonly code: 'N'; readonly groupId: string; readonly coordinate: string;
  readonly sourceId: string; readonly cycle: number;
}
export type CandidateCraftReservations = Readonly<Record<string, CandidateCraftReservation>>;

export function parseCandidateCraftReservations(raw: unknown): CandidateCraftReservations {
  if (raw === undefined) return {};
  if (!record(raw)) return fail('Candidate craft availability is malformed.');
  const parsed: Record<string, CandidateCraftReservation> = {};
  for (const [craftId, value] of Object.entries(raw)) {
    if (!(CANDIDATE_ENGINEERING_SHUTTLES as readonly string[]).includes(craftId) || !record(value) ||
        Object.keys(value).length !== 5 ||
        Object.keys(value).some(key => !['code', 'groupId', 'coordinate', 'sourceId', 'cycle'].includes(key)) ||
        value.code !== 'N' || typeof value.groupId !== 'string' || !/^fleet-[1-9]\d*$/.test(value.groupId) ||
        typeof value.coordinate !== 'string' || !/^\d{4}$/.test(value.coordinate) || !id(value.sourceId) ||
        !Number.isSafeInteger(value.cycle) || (value.cycle as number) < 1) return fail('Candidate craft availability is malformed.');
    parsed[craftId] = { code: 'N', groupId: value.groupId, coordinate: value.coordinate,
      sourceId: value.sourceId, cycle: value.cycle as number };
  }
  return parsed;
}

export const RING_CONSUMED_SHUTTLE_REASON =
  'This Engineering Shuttle was used to repair the Ancient Jump Ring and cannot act again.';
/**
 * #582: a craft action refuses an Engineering Shuttle the Ring repair consumed.
 * Call it on a fresh command only, so a receipt committed before the repair still replays.
 */
export function requireCandidateCraftNotConsumed(session: SessionAuthority, craftIds: readonly string[]): void {
  const consumed = parseCandidateCraftReservations(session.get('candidateCraftReservations'));
  if (craftIds.some(craftId => Object.hasOwn(consumed, craftId))) fail(RING_CONSUMED_SHUTTLE_REASON);
}

/** Only the bound candidate contribution transaction creates this permanent private binding. */
export function reserveCandidateEngineeringCraft(raw: unknown, craftId: string,
  reservation: CandidateCraftReservation): CandidateCraftReservations {
  const existing = parseCandidateCraftReservations(raw);
  if (Object.hasOwn(existing, craftId)) return fail('This Engineering Shuttle is already consumed by Ring repair.');
  return parseCandidateCraftReservations({ ...existing, [craftId]: reservation });
}
