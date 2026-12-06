import type { GameSession } from '@/types/game';

/**
 * #679 round 10: while the facilitator decides on a pursuit emergency, the server refuses the
 * timed console callables with this line (`requirePursuitEmergencyWindowAbsent`), and the
 * console says it beside the closed control.
 */
export const FLEET_PAUSE_AWAITING =
  'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';

/** The member-safe marker an unsplit fleet's session carries while the facilitator decides. */
export function pursuitEmergencyPause(cycle = 3): Pick<GameSession, 'pursuitEmergencyWindow'> {
  return {
    pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle, openedAt: '2026-09-30T17:00:00.000Z',
    },
  } as unknown as Pick<GameSession, 'pursuitEmergencyWindow'>;
}
