import { HttpsError } from 'firebase-functions/v2/https';
import { parseCandidateCraftReservations } from './candidateAvailability';

type SessionAuthority = { get(field: string): unknown };

/**
 * #630: a craft no player held, aboard a ship that was destroyed when no living
 * ship of that ship's fleet group could legally take it. The rules let the
 * crew flee and keep the craft they hold; nobody was aboard this one, and the
 * parts of a split fleet cannot reach each other, so it is lost with the ship
 * (assumption 630-A1). The record lives only on the GM-only session document.
 */
export interface LostShuttle {
  readonly shuttleId: string;
  readonly destroyedHostShipId: string;
  readonly lostAt: string;
}
export type LostShuttles = Readonly<Record<string, LostShuttle>>;

const MALFORMED = 'The record of craft lost with destroyed ships is malformed.';
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

export function parseLostShuttles(raw: unknown): LostShuttles {
  if (raw === undefined) return {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new HttpsError('failed-precondition', MALFORMED);
  }
  const parsed: Record<string, LostShuttle> = {};
  for (const [shuttleId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id(shuttleId) || typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new HttpsError('failed-precondition', MALFORMED);
    }
    const entry = value as Record<string, unknown>;
    if (Object.keys(entry).length !== 3 || entry.shuttleId !== shuttleId || !id(entry.destroyedHostShipId) ||
        typeof entry.lostAt !== 'string' || entry.lostAt.length === 0) {
      throw new HttpsError('failed-precondition', MALFORMED);
    }
    parsed[shuttleId] = { shuttleId, destroyedHostShipId: entry.destroyedHostShipId, lostAt: entry.lostAt };
  }
  return parsed;
}

/**
 * Every role-owned shuttle that has left play for good and so has no docking
 * row: those the Ring repair consumed (#591) and those lost with a destroyed
 * ship (#630). A malformed record of either fails closed.
 */
export function outOfPlayShuttleIds(session: SessionAuthority): string[] {
  return [...new Set([
    ...Object.keys(parseCandidateCraftReservations(session.get('candidateCraftReservations'))),
    ...Object.keys(parseLostShuttles(session.get('lostShuttles'))),
  ])];
}
