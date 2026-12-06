import { describe, expect, it } from 'vitest';
import type { GameSession } from '@/types/game';
import { fleetPauseNotice } from './fleetPause';

/**
 * #679 round 10: while the facilitator rules on a pursuit emergency the server refuses the timed
 * console callables with one of three lines. A console says the same line beside its closed control.
 */
const AWAITING = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
const OFFERED = 'Gameplay is paused until pursuit drops below 10. ' +
  'The facilitator offered an emergency jump; take it from a Jump Drive console.';
const RULING = 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.';

function session(fields: Record<string, unknown> = {}): GameSession {
  return { id: 's1', phase: 'active', activeVesselIds: ['aegis', 'dione', 'shepherd'], ...fields } as unknown as GameSession;
}
const window = (status: 'awaiting-gm-decision' | 'offered') => ({
  pursuitEmergencyWindow: { type: 'pursuit-emergency-window', status, cycle: 3, openedAt: '2026-09-30T17:00:00.000Z' },
});
const splitPart = {
  fleetPartitionRevision: 2,
  memberSessionScope: { vesselIds: ['aegis'], craftIds: [] },
};

describe('fleetPauseNotice (#679)', () => {
  it('says nothing while no pursuit emergency holds the fleet', () => {
    expect(fleetPauseNotice(session())).toBeUndefined();
    expect(fleetPauseNotice(null)).toBeUndefined();
  });

  it('uses the server refusal while the facilitator decides', () => {
    expect(fleetPauseNotice(session(window('awaiting-gm-decision')))).toBe(AWAITING);
  });

  it('uses the server refusal once an emergency jump is offered', () => {
    expect(fleetPauseNotice(session(window('offered')))).toBe(OFFERED);
  });

  it('names only a ruling for a part of a split fleet, whichever part holds the window', () => {
    expect(fleetPauseNotice(session({ ...window('offered'), ...splitPart }))).toBe(RULING);
    expect(fleetPauseNotice(session({ fleetPausedForRulingElsewhere: true, ...splitPart }))).toBe(RULING);
    expect(fleetPauseNotice(session({ fleetPausedForRulingElsewhere: true }))).toBe(RULING);
  });
});
