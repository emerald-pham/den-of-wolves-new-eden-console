import { describe, expect, it } from 'vitest';
import { deadlineTimeLeft, serverInstantFrom, serverNowAtLeast } from './deadlineTimeLeft';

// #617 attack-status follow-up 1: a Wolf attack deadline also says how long is left, in words a
// player reads at a glance next to the controls. The clock is injected, so these read fixed instants.
const DEADLINE = '2026-10-04T10:10:00.000Z';
const at = (iso: string) => Date.parse(iso);

describe('deadlineTimeLeft', () => {
  it('counts whole minutes down, never promising a minute the player does not have', () => {
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:05:00.000Z'))).toBe('5\u00a0min left');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:07:00.001Z'))).toBe('2\u00a0min left');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:08:59.000Z'))).toBe('1\u00a0min left');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T08:40:00.000Z'))).toBe('90\u00a0min left');
  });

  // Round 2: at 320 px with 200% text the number and its unit must stay on one line, so they are
  // joined by a no-break space (U+00A0), never an ordinary space.
  it('keeps the number and "min" together with a no-break space', () => {
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:01:00.000Z'))).toBe('9\u00a0min left');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:01:00.000Z'))).not.toMatch(/9 min/);
  });

  it('says under a minute for the final minute', () => {
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:09:00.001Z'))).toBe('under a minute left');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T10:09:59.999Z'))).toBe('under a minute left');
  });

  it('claims no outcome at or after the deadline: the server decides what happens', () => {
    expect(deadlineTimeLeft(DEADLINE, at(DEADLINE))).toBe('deadline reached, awaiting the server');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T11:00:00.000Z'))).toBe('deadline reached, awaiting the server');
  });

  it('names the hold instead of counting while the shared clock is held', () => {
    const now = at('2026-10-04T10:05:00.000Z');
    expect(deadlineTimeLeft(DEADLINE, now, {})).toBe('emergency hold');
    expect(deadlineTimeLeft(DEADLINE, now, { reason: 'empty-session' })).toBe('session hold');
    expect(deadlineTimeLeft(DEADLINE, now, { reason: 'turn-interstitial' })).toBe('cycle briefing hold');
    expect(deadlineTimeLeft(DEADLINE, at('2026-10-04T11:00:00.000Z'), {})).toBe('emergency hold');
  });

  it('shows nothing for an instant it cannot read', () => {
    expect(deadlineTimeLeft('not an instant', at(DEADLINE))).toBeUndefined();
  });
});

describe('serverNowAtLeast', () => {
  const received = at('2026-10-04T10:00:00.000Z');

  it('keeps the device clock when it is already at or past the server reference', () => {
    expect(serverNowAtLeast(received + 5_000, { serverTime: '2026-10-04T09:59:00.000Z', receivedAtMs: received }))
      .toBe(received + 5_000);
    expect(serverNowAtLeast(received + 5_000)).toBe(received + 5_000);
  });

  it('moves a device clock that runs behind the server up to the server reference plus elapsed time', () => {
    // The projection was written at 10:02 by the server; this device read 10:00 when it arrived,
    // so the server's clock is at least two minutes ahead of this one.
    const reference = { serverTime: '2026-10-04T10:02:00.000Z', receivedAtMs: received };
    expect(serverNowAtLeast(received + 30_000, reference)).toBe(at('2026-10-04T10:02:30.000Z'));
  });

  it('ignores a reference it cannot read', () => {
    expect(serverNowAtLeast(received, { serverTime: 'nope', receivedAtMs: received })).toBe(received);
  });
});

// The facilitator's attack state carries no server time; the session root's server-written
// `updatedAt` is its reference. It arrives as a Firestore Timestamp (or an ISO string in fixtures).
describe('serverInstantFrom', () => {
  it('reads a Firestore-style timestamp or an ISO string as an ISO instant', () => {
    expect(serverInstantFrom({ toMillis: () => Date.parse('2026-10-04T10:02:00.000Z') })).toBe('2026-10-04T10:02:00.000Z');
    expect(serverInstantFrom('2026-10-04T10:02:00.000Z')).toBe('2026-10-04T10:02:00.000Z');
  });

  it('gives no reference for anything else', () => {
    expect(serverInstantFrom(undefined)).toBeUndefined();
    expect(serverInstantFrom(null)).toBeUndefined();
    expect(serverInstantFrom('not an instant')).toBeUndefined();
    expect(serverInstantFrom({ toMillis: () => Number.NaN })).toBeUndefined();
    expect(serverInstantFrom({ seconds: 1 })).toBeUndefined();
  });
});
