import { RESOURCE_IDS, type ResourceId } from './resources';
import { SHIP_POPULATION_TRACKS } from './shipPopulation';

/**
 * #620 (table parity C4): a facilitator's public note on one counter ruling, kept beside that
 * ship's counter. The note is the facilitator's own text for the crew; nothing in it is derived
 * from the command, so a ruling that carries Wolf sabotage reads only as the facilitator framed it.
 * `change` is the counter's own unit: dial steps for unrest and resources, survivors for population.
 */
export type ShipCounterRulingNote = {
  readonly counter: 'unrest' | 'population';
  readonly change: number;
  readonly note: string;
  readonly cycle: number;
} | {
  readonly counter: 'resource';
  readonly resourceId: ResourceId;
  readonly change: number;
  readonly note: string;
  readonly cycle: number;
};

export type ShipCounterRulingNotes = Readonly<Record<string, Readonly<Record<string, ShipCounterRulingNote>>>>;

export const COUNTER_RULING_NOTE_MAX_LENGTH = 240;

/** A resource or unrest ruling moves its dial by at most one 12-step batch. */
const DIAL_NOTE_MAX_CHANGE = 12;
/**
 * #620 review-2 S1: a population ruling is stored as the survivors it moved, so its bound is the
 * largest printed survivor track (the Dione's 100,000), not the dial bound.
 */
const POPULATION_NOTE_MAX_CHANGE = Math.max(...Object.values(SHIP_POPULATION_TRACKS).map((track) => track.steps[0] ?? 0));

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

/** The stored key a ruling's note sits under: the resource id, or the counter. */
export function counterRulingNoteKey(counter: string, resourceId?: string): string {
  return counter === 'resource' && resourceId ? resourceId : counter;
}

function parseNote(key: string, value: unknown): ShipCounterRulingNote | undefined {
  const raw = record(value);
  if (!raw || Object.keys(raw).some((field) => !['counter', 'resourceId', 'change', 'note', 'cycle'].includes(field)) ||
      !Number.isSafeInteger(raw.change) || raw.change === 0 ||
      Math.abs(raw.change as number) > (raw.counter === 'population' ? POPULATION_NOTE_MAX_CHANGE : DIAL_NOTE_MAX_CHANGE) ||
      typeof raw.note !== 'string' || raw.note.trim() !== raw.note || raw.note.length === 0 ||
      raw.note.length > COUNTER_RULING_NOTE_MAX_LENGTH ||
      !Number.isSafeInteger(raw.cycle) || (raw.cycle as number) < 0) return undefined;
  const base = { change: raw.change as number, note: raw.note, cycle: raw.cycle as number };
  if (raw.counter === 'resource') {
    return typeof raw.resourceId === 'string' && raw.resourceId === key &&
      (RESOURCE_IDS as readonly string[]).includes(raw.resourceId)
      ? { counter: 'resource', resourceId: raw.resourceId as ResourceId, ...base } : undefined;
  }
  return (raw.counter === 'unrest' || raw.counter === 'population') && raw.counter === key &&
    raw.resourceId === undefined ? { counter: raw.counter, ...base } : undefined;
}

/** Every well-formed note by ship and counter; a malformed note is dropped, never partly shown. */
export function parseShipCounterRulingNotes(value: unknown): ShipCounterRulingNotes {
  return Object.fromEntries(Object.entries(record(value) ?? {}).flatMap(([shipId, notes]) => {
    if (!/^[\w-]{1,80}$/.test(shipId)) return [];
    const kept = Object.fromEntries(Object.entries(record(notes) ?? {}).flatMap(([key, note]) => {
      const parsed = parseNote(key, note);
      return parsed ? [[key, parsed]] : [];
    }));
    return Object.keys(kept).length > 0 ? [[shipId, kept]] : [];
  }));
}
