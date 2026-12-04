import { describe, expect, it } from 'vitest';
import { isPursuitEmergencyWindowAuthority, requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';

const marker = {
  type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3,
  openedAt: '2026-09-06T12:20:07.000Z',
};

function session(fields: Record<string, unknown>) {
  return { get: (key: string) => fields[key] };
}

function refusal(fields: Record<string, unknown>): unknown {
  try {
    requirePursuitEmergencyWindowAbsent(session(fields));
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('pursuit emergency pause admission (#655)', () => {
  it('admits gameplay when no emergency decision is open', () => {
    expect(refusal({})).toBeUndefined();
  });

  // 655-A-parity: communication between the parts of a split fleet is restricted
  // (Facilitator's Guide, "Other adjudications"). The refusal reaches members of
  // every part, so it names no ships; the paused part reads its own banner.
  it('holds the whole split fleet without naming the paused part', () => {
    const error = refusal({ pursuitEmergencyWindow: marker, pursuitEmergencyPausedShipIds: ['aegis', 'dione'] });
    expect(error).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
      // #655 review 6 N1: the token names a ruling, not the pursuit emergency window.
      details: { commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true },
    });
    expect((error as { details: Record<string, unknown> }).details).not.toHaveProperty('pausedShipIds');
    expect((error as Error).message).not.toMatch(/AEGIS|Dione/);
  });

  it('keeps the whole-fleet wording when the fleet is not split', () => {
    expect(refusal({ pursuitEmergencyWindow: marker })).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window' },
    });
  });

  it('falls back to the whole-fleet wording when the paused part is malformed', () => {
    const error = refusal({ pursuitEmergencyWindow: marker, pursuitEmergencyPausedShipIds: ['aegis', 'not-a-ship'] });
    expect(error).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.',
    });
    expect((error as { details: Record<string, unknown> }).details).not.toHaveProperty('pausedShipIds');
  });
  // #655 N4: once offered, the crew decides whether to take the jump, as the banner says.
  it('says the jump was offered once the facilitator offers it to an unsplit fleet', () => {
    const error = refusal({ pursuitEmergencyWindow: { ...marker, status: 'offered' } });
    expect(error).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused until pursuit drops below 10. ' +
        'The facilitator offered an emergency jump; take it from a Jump Drive console.',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', windowStatus: 'offered' },
    });
    expect((error as Error).message).not.toContain('decides whether to offer');
  });

  it('keeps the split fleet\'s refusal generic after the offer, with no window status', () => {
    const error = refusal({ pursuitEmergencyWindow: { ...marker, status: 'offered' },
      pursuitEmergencyPausedShipIds: ['aegis', 'dione'] });
    expect(error).toMatchObject({
      message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
      details: { commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true },
    });
    expect((error as { details: Record<string, unknown> }).details).not.toHaveProperty('windowStatus');
  });
});

// #660 AC2: a legacy window stores no paused list, and a malformed list is unreadable. The
// session root still says the fleet is split (its ticker keeps one stream per part), so the
// refusal, which reaches members of every part, may not fall back to the whole-fleet lines.
describe('pursuit emergency pause on a split fleet with no readable paused list (#660)', () => {
  const splitTicker = {
    split: { salt: 'split-salt', sequence: 0, parts: { 'fleet-1': {}, 'fleet-2': {} } },
  };

  it.each([
    ['no list', 'offered', undefined],
    ['no list', 'awaiting-gm-decision', undefined],
    ['a malformed list', 'offered', ['aegis', 'not-a-ship']],
  ] as const)('holds every part with the generic split pause given %s (window %s)', (_label, status, storedList) => {
    const error = refusal({
      pursuitEmergencyWindow: { ...marker, status }, fleetTicker: splitTicker,
      ...(storedList ? { pursuitEmergencyPausedShipIds: [...storedList] } : {}),
    });
    expect(error).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
      details: { commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true },
    });
    expect((error as { details: Record<string, unknown> }).details).not.toHaveProperty('windowStatus');
    expect((error as Error).message).not.toMatch(/emergency|offer|pursuit/i);
  });
});

// Review 9 S1: the protected window may name the caught ships held at pursuit 10 by an
// emergency jump to the Level 5 Planet. Only fleet ships, listed once each, are accepted.
describe('the protected window\'s held-at-limit ships (#665 review 9 S1)', () => {
  const authority = { ...marker, status: 'offered', navigationRevision: 4, groupIds: ['fleet-1'] };
  it('accepts a window without the list, or with a list of distinct fleet ships', () => {
    expect(isPursuitEmergencyWindowAuthority(authority)).toBe(true);
    expect(isPursuitEmergencyWindowAuthority({ ...authority, heldAtLimitShipIds: ['dione'] })).toBe(true);
  });
  it('refuses an empty, repeated or unknown held-at-limit list', () => {
    expect(isPursuitEmergencyWindowAuthority({ ...authority, heldAtLimitShipIds: [] })).toBe(false);
    expect(isPursuitEmergencyWindowAuthority({ ...authority, heldAtLimitShipIds: ['dione', 'dione'] })).toBe(false);
    expect(isPursuitEmergencyWindowAuthority({ ...authority, heldAtLimitShipIds: ['not-a-ship'] })).toBe(false);
    expect(isPursuitEmergencyWindowAuthority({ ...authority, heldAtLimitShipIds: 'dione' })).toBe(false);
  });
});
