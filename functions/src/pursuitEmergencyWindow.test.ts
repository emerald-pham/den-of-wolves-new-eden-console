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

// #660 AC2: the server clears the facilitator-only paused list whenever the window reaches
// every part, so on a split fleet an absent list means every part is caught: each keeps the
// whole-fleet lines that say what it may do. A list that is present but unreadable cannot
// name the paused part, so while the root's ticker says the fleet is split the refusal,
// which reaches members of every part, fails closed to the generic ruling line.
describe('pursuit emergency pause on a split fleet by what the paused list holds (#660)', () => {
  const splitTicker = {
    split: { salt: 'split-salt', sequence: 0, parts: { 'fleet-1': {}, 'fleet-2': {} } },
  };

  it('keeps the offered line for every part when no list is stored (the window reaches every part)', () => {
    const error = refusal({ pursuitEmergencyWindow: { ...marker, status: 'offered' }, fleetTicker: splitTicker });
    expect(error).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused until pursuit drops below 10. ' +
        'The facilitator offered an emergency jump; take it from a Jump Drive console.',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', windowStatus: 'offered' },
    });
  });

  it('keeps the awaiting line for every part when no list is stored (the window reaches every part)', () => {
    const error = refusal({ pursuitEmergencyWindow: marker, fleetTicker: splitTicker });
    expect(error).toMatchObject({
      code: 'failed-precondition',
      message: 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window' },
    });
  });

  it.each([
    ['a list naming an unknown ship', ['aegis', 'not-a-ship']],
    ['an empty list', []],
    ['a list naming a ship twice', ['aegis', 'aegis']],
    ['a value that is not a list', 'aegis'],
  ] as const)('holds every part with the generic split pause given %s', (_label, storedList) => {
    const error = refusal({
      pursuitEmergencyWindow: { ...marker, status: 'offered' }, fleetTicker: splitTicker,
      pursuitEmergencyPausedShipIds: Array.isArray(storedList) ? [...storedList] : storedList,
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
