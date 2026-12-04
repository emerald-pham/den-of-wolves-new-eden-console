import { describe, expect, it } from 'vitest';
import { parsePlayerEscapeState } from './escapeState';

// Review 8 N1 (#620): the client reads this same definition, so the console
// offers the facilitator's repair for exactly the records the server refuses.
describe('parsePlayerEscapeState', () => {
  const readable = { status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 2, fleeRequestId: 'flee-1' };

  it('reads a well-formed record', () => {
    expect(parsePlayerEscapeState(readable)).toEqual(readable);
  });

  it.each([
    ['a null flee request', { ...readable, fleeRequestId: null }],
    ['an empty flee request', { ...readable, fleeRequestId: '' }],
    ['a ship id that is a path', { ...readable, shipId: 'dione/x' }],
    ['an event id that is a path', { ...readable, destructionEventId: 'riot/9' }],
    ['a flee request that is a path', { ...readable, fleeRequestId: 'flee/1' }],
    ['an event id longer than a document id', { ...readable, destructionEventId: 'e'.repeat(1501) }],
  ])('refuses %s', (_label, value) => {
    expect(parsePlayerEscapeState(value)).toBeUndefined();
  });
});
