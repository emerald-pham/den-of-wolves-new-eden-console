import { describe, expect, it } from 'vitest';
import { sparedPartTurnPhase, turnPhaseForSparedPart, wolfAttackSparesVessels } from './wolfAttackSparedPart';

// Cycle 3: the team phase ends at 12:05 and open airspace at 12:20. The attack
// restricted the session's airspace and holds fleet-1 (AEGIS and Shepherd).
const restricted = {
  turn: 3,
  teamPhaseEndsAt: '2026-09-06T12:05:00.000Z',
  openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
  airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
};
const attack = {
  status: 'declared', airspaceLocked: true, turn: 3,
  targetGroupId: 'fleet-1', targetGroupVesselIds: ['aegis', 'shepherd'],
};
const duringOpenAirspace = Date.parse('2026-09-06T12:10:00.000Z');
const lifted = {
  turn: 3,
  teamPhaseEndsAt: '2026-09-06T12:05:00.000Z',
  openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
  airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
};

describe('a Wolf attack on one part of a split fleet (#651)', () => {
  it('spares ships wholly outside the attacked part while the open-airspace window is live', () => {
    expect(turnPhaseForSparedPart(restricted, attack, ['dione', 'icebreaker'], duringOpenAirspace)).toEqual(lifted);
  });

  it('spares from the instant the team phase ends, and not at the instant open airspace ends', () => {
    expect(sparedPartTurnPhase(restricted, attack, ['dione'], Date.parse('2026-09-06T12:05:00.000Z')))
      .toEqual(lifted);
    expect(sparedPartTurnPhase(restricted, attack, ['dione'], Date.parse('2026-09-06T12:20:00.000Z')))
      .toBeUndefined();
  });

  describe('keeps the fleet-wide hold (the stored restricted phase)', () => {
    const holds = (
      phase: unknown, attackState: unknown, vesselIds: readonly string[], now = duringOpenAirspace,
    ) => expect(turnPhaseForSparedPart(phase, attackState, vesselIds, now)).toBe(phase);

    it('before the team phase ends', () => {
      holds(restricted, attack, ['dione'], Date.parse('2026-09-06T12:04:59.999Z'));
    });

    it('after open airspace closes', () => {
      holds(restricted, attack, ['dione'], Date.parse('2026-09-06T12:30:00.000Z'));
    });

    it('while the phase timer is paused', () => {
      holds({
        ...restricted,
        timerPause: { window: 'open', remainingMs: 600_000, pausedAt: '2026-09-06T12:10:00.000Z' },
      }, attack, ['dione']);
    });

    it('when the stored phase is malformed', () => {
      holds({ ...restricted, openAirspaceEndsAt: 'not-a-time' }, attack, ['dione']);
    });

    it('when any ship is in the attacked part, including a list that spans both parts', () => {
      holds(restricted, attack, ['shepherd']);
      holds(restricted, attack, ['dione', 'aegis']);
    });

    it('when no ship is known: an unresolved dock, host or part reaches the predicate as no ships', () => {
      holds(restricted, attack, []);
    });

    it('when there is no attack, or it is resolved, unlocked or from another cycle', () => {
      holds(restricted, undefined, ['dione']);
      holds(restricted, { ...attack, status: 'resolved' }, ['dione']);
      holds(restricted, { ...attack, airspaceLocked: false }, ['dione']);
      holds(restricted, { ...attack, turn: 2 }, ['dione']);
    });

    it('when the attack stores no well-formed part', () => {
      for (const targetGroupVesselIds of [undefined, 'aegis', [], ['aegis', 7], ['aegis', '']]) {
        holds(restricted, { ...attack, targetGroupVesselIds }, ['dione']);
      }
    });
  });

  it('leaves an already-lifted phase as it is: the spared phase only answers a restriction', () => {
    expect(sparedPartTurnPhase(lifted, attack, ['dione'], duringOpenAirspace)).toBeUndefined();
  });

  it('names the part the attack holds, whichever cycle the caller reads', () => {
    expect(wolfAttackSparesVessels(attack, 3, ['dione'])).toBe(true);
    expect(wolfAttackSparesVessels(attack, 4, ['dione'])).toBe(false);
  });
});
