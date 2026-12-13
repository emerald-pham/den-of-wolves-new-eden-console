import { describe, expect, it } from 'vitest';
import { normalizeCommandError } from './commandErrors';

describe('normalizeCommandError', () => {
  it.each([
    ['unauthenticated', 'unauthenticated'],
    ['permission-denied', 'unauthorized'],
    ['invalid-argument', 'malformed-input'],
    ['already-exists', 'conflict'],
    ['aborted', 'conflict'],
    ['unavailable', 'unavailable-service'],
    ['deadline-exceeded', 'unavailable-service'],
  ] as const)('maps the Firebase %s code to %s', (code, kind) => {
    expect(normalizeCommandError({ code: `functions/${code}`, message: 'private server text' })).toMatchObject({
      code,
      kind,
    });
    expect(normalizeCommandError({ code: `functions/${code}`, message: 'private server text' }).message)
      .not.toContain('private server text');
  });

  it.each([
    ['invalid-phase', 'failed-precondition'],
    ['stale-revision', 'failed-precondition'],
    ['conflict', 'failed-precondition'],
    ['terminal-session', 'not-found'],
  ] as const)('uses the explicit %s detail for ambiguous %s failures', (kind, code) => {
    const result = normalizeCommandError({ code, details: { commandError: kind }, message: 'server detail' });
    expect(result).toMatchObject({
      code,
      kind,
    });
    if (kind === 'terminal-session') {
      expect(result.message).toBe('This session is no longer available. Return to the landing screen to join another session.');
    }
  });

  it('directs a member with an invalid station binding back to role selection', () => {
    expect(normalizeCommandError({
      code: 'functions/permission-denied',
      details: { commandError: 'station-selection-required' },
      message: 'private station detail',
    })).toMatchObject({
      kind: 'station-selection-required',
      code: 'permission-denied',
      message: 'Your previous station is no longer available. Return to station select and reselect your role.',
    });
  });

  it('classifies a structured stale reply without reading its message', () => {
    const result = normalizeCommandError({ status: 'stale', message: 'revision 3' });
    expect(result.kind).toBe('stale-revision');
    expect(result.message).not.toContain('revision 3');
  });

  it('does not guess terminal session or phase from ambiguous transport codes', () => {
    expect(normalizeCommandError({ code: 'failed-precondition', message: 'This session is closed.' }).kind)
      .toBe('unknown');
    expect(normalizeCommandError({ code: 'not-found', message: 'No such ship.' }).kind)
      .toBe('unknown');
  });

  it('keeps local notices readable while callable unknowns stay generic', () => {
    expect(normalizeCommandError({ code: 'gm-event-log-link', message: 'The event log is offline.' }).message)
      .toBe('The event log is offline.');
    expect(normalizeCommandError({ code: 'functions/unknown', message: 'secret=wolf-password' }).message)
      .not.toContain('wolf-password');
  });

  it('does not trust a caller-supplied message when a stable kind is present', () => {
    expect(normalizeCommandError({
      code: 'failed-precondition', kind: 'terminal-session', message: 'secret=session-token',
    }).message).not.toContain('session-token');
  });

  it('gives the Capybara exhausted-deck ruling its own static guidance', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'conflict', reason: 'capybara-damage-deck-exhausted' },
    })).toMatchObject({
      kind: 'conflict',
      message: 'Capybara’s damage deck is exhausted. Ask the facilitator to rule on the next damage result.',
    });
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      details: { commandError: 'conflict', reason: 'unknown-reason' },
    }).message).toBe('Another command won this update. Refresh the live state and retry.');
  });

  it('gives the unconfirmed fleet partition hold its reason and remedy (#646)', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'invalid-phase', reason: 'fleet-partition-unconfirmed' },
    })).toMatchObject({
      kind: 'invalid-phase',
      message: 'Cycle advance held: a fleet group has ships in more than one system. ' +
        'Confirm separated fleet groups in the fleet group panel, then advance the cycle.',
    });
  });

  // 655-A-parity: communication between the parts of a split fleet is restricted
  // (Facilitator's Guide, "Other adjudications"), so the refusal names no ships,
  // even from a server that still sends them.
  it('names no ships while a split fleet is paused for a pursuit emergency ruling (655-A-parity)', () => {
    const normalized = normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', fleetSplit: true,
        pausedShipIds: ['icebreaker', 'quellon'] },
    });
    expect(normalized).toMatchObject({
      kind: 'invalid-phase',
      message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
    });
    expect(normalized.message).not.toMatch(/Icebreaker|Quellon/);
  });

  it('names no ships even when an older server sends the paused part without the split flag (655-A-parity)', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', pausedShipIds: ['icebreaker', 'quellon'] },
    }).message).toBe('Gameplay is paused for the whole fleet while the facilitator makes a ruling.');
  });

  it('says the whole fleet is paused when the emergency decision names no known part (#655)', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', pausedShipIds: ['<script>'] },
    })).toMatchObject({
      kind: 'invalid-phase',
      message: 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.',
    });
  });

  // #655 N4: once offered, an unsplit fleet reads that the crew may take the jump.
  it('says the emergency jump was offered once an unsplit fleet\'s window is offered', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', windowStatus: 'offered' },
    })).toMatchObject({
      kind: 'invalid-phase',
      message: 'Gameplay is paused until pursuit drops below 10. ' +
        'The facilitator offered an emergency jump; take it from a Jump Drive console.',
    });
  });

  // Review 6 N1: a split fleet's refusal carries a token that names a ruling, not the emergency.
  it('reads the generic fleet ruling pause from its own token', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'invalid-phase', reason: 'fleet-ruling-pause', fleetSplit: true },
    })).toMatchObject({
      kind: 'invalid-phase',
      message: 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
    });
  });

  // Risk review 7 N3: both split-fleet tokens ignore a stray window status.
  it.each(['pursuit-emergency-window', 'fleet-ruling-pause'])(
    'keeps a split fleet\'s refusal generic even if a window status arrives (%s)', (reason) => {
      expect(normalizeCommandError({
        code: 'functions/failed-precondition',
        message: 'private server text',
        details: { commandError: 'invalid-phase', reason, fleetSplit: true, windowStatus: 'offered' },
      }).message).toBe('Gameplay is paused for the whole fleet while the facilitator makes a ruling.');
    });

  it('preserves a bounded structured retry hint without exposing server text', () => {
    expect(normalizeCommandError({
      code: 'functions/resource-exhausted',
      details: { commandError: 'unavailable-service', retryAfterSeconds: 600 },
      message: 'private limiter details',
    })).toMatchObject({
      kind: 'unavailable-service',
      retryAfterSeconds: 600,
      message: 'The fleet service is temporarily unavailable. Reconnect and retry.',
    });
  });

  it('classifies limiter rejections with safe guidance and the server retry interval', () => {
    expect(normalizeCommandError({
      code: 'functions/resource-exhausted',
      details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
      message: 'private limiter details',
    })).toEqual({
      kind: 'rate-limited',
      code: 'resource-exhausted',
      message: 'This session is receiving too many requests. Wait for the displayed interval, then retry.',
      retryAfterSeconds: 60,
    });
  });

  it.each([0, -1, 3601, 1.5, '600'])('drops an invalid retry hint (%s)', (retryAfterSeconds) => {
    expect(normalizeCommandError({
      code: 'functions/resource-exhausted',
      details: { commandError: 'unavailable-service', retryAfterSeconds },
      message: 'private limiter details',
    })).not.toHaveProperty('retryAfterSeconds');
  });
});

// #660 (0.6.0) refusal display audit: a refusal a console cannot foresee gets its
// own true line from its taxonomy reason, never the server's text and never the
// generic conflict line.
describe('normalizeCommandError gives unforeseen console refusals their own line (#660)', () => {
  it('says the acting ship is in mutiny', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'conflict', reason: 'ship-in-mutiny' },
    })).toMatchObject({
      kind: 'conflict',
      message: 'This ship is in mutiny. It can’t act until the facilitator installs a new captain.',
    });
  });

  it('says the scout target is out of range or the cycle’s request is spent', () => {
    expect(normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: 'conflict', reason: 'scout-target-unavailable' },
    })).toMatchObject({
      kind: 'conflict',
      message: 'That system is out of this scout’s range, or its request for this cycle is already used.',
    });
  });

  // #660 round 2 (review N1): a scout shuttle docked with another part of a split fleet.
  // 0.6.0 (review R2-N1): every console normalises this reason, so its shared line names no
  // action; the scout console keeps its own scouting line.
  it('says the shuttle is docked with another part of the fleet, never the mutiny line', () => {
    const normalized = normalizeCommandError({
      code: 'functions/permission-denied',
      message: 'private server text',
      details: { commandError: 'unauthorized', reason: 'fleet-part-shuttle-away' },
    });
    expect(normalized).toMatchObject({
      kind: 'unauthorized',
      message: 'Your shuttle is docked with another part of the fleet. It can’t act until it docks in your part of the fleet.',
    });
    expect(normalized.message).not.toMatch(/mutiny|scouting/);
  });

  it('keeps a reason on another code generic', () => {
    expect(normalizeCommandError({
      code: 'functions/permission-denied',
      details: { commandError: 'conflict', reason: 'ship-in-mutiny' },
    }).message).toBe('Another command won this update. Refresh the live state and retry.');
  });
});

// 0.6.3 (#691, #681): shuttle fuel, shuttle allowance and escape-record refusals each get their own
// fixed line, so a race or a corrupt record never reads as a lost race, bad input or a generic failure.
describe('normalizeCommandError names fuel, allowance and escape-record refusals (#691, #681)', () => {
  const GENERIC = [
    'Another command won this update. Refresh the live state and retry.',
    'The command could not be understood. Check the entered values and try again.',
    'The command could not be completed. Refresh the live state and try again.',
  ];

  it.each([
    ['shuttle-not-fuelled', 'conflict',
      'This shuttle isn’t fuelled this cycle. This action needs the fuel it gets in Team Phase maintenance.'],
    ['shuttle-allowance-used', 'conflict',
      'This shuttle has already used its allowance for that console, that ship or this cycle. It resets next cycle.'],
    // 0.6.4 (0.6.3 lane risk review N3.1): the command was refused, not held, so the line says it can't go ahead and
    // to try again after the repair.
    ['escape-record-unreadable', 'malformed-input',
      'A crew escape record can’t be read, so this action can’t go ahead. The facilitator can fix it with Repair ' +
      'escape record in Facilitator replacement roles. Then try again.'],
    ['escape-record-blocks-loss', 'conflict',
      'A crew member’s escape record can’t be read, so this ship can’t be lost with them aboard. Nothing was ' +
      'rolled. The facilitator can fix it with Repair escape record in Facilitator replacement roles.'],
  ])('gives %s its own line', (reason, kind, line) => {
    const normalized = normalizeCommandError({
      code: 'functions/failed-precondition',
      message: 'private server text',
      details: { commandError: kind, reason },
    });
    expect(normalized).toMatchObject({ kind, message: line });
    expect(GENERIC).not.toContain(normalized.message);
  });

  it('keeps these reasons generic on another code', () => {
    expect(normalizeCommandError({
      code: 'functions/permission-denied',
      details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    }).message).toBe('Another command won this update. Refresh the live state and retry.');
  });
});
