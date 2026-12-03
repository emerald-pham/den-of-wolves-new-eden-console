import { describe, expect, it } from 'vitest';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';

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

  it('holds the whole split fleet and names the part whose pursuit reached the end', () => {
    expect(refusal({ pursuitEmergencyWindow: marker, pursuitEmergencyPausedShipIds: ['aegis', 'dione'] }))
      .toMatchObject({
        code: 'failed-precondition',
        message: 'Gameplay is paused while the facilitator decides whether to offer an emergency jump ' +
          'to the part of the fleet with the AEGIS and Dione.',
        details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', pausedShipIds: ['aegis', 'dione'] },
      });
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
});
