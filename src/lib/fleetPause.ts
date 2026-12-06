import type { GameSession } from '@/types/game';
import {
  PURSUIT_EMERGENCY_OFFERED_PAUSE,
  PURSUIT_EMERGENCY_PAUSE,
  SPLIT_FLEET_RULING_PAUSE,
} from './commandErrors';
import { readerFleetPartShipIds } from './fleetPart';

type FleetPauseSession = Pick<GameSession,
  'pursuitEmergencyWindow' | 'fleetPausedForRulingElsewhere' |
  'activeVesselIds' | 'fleetPartitionRevision' | 'broadcastAudience' | 'memberSessionScope'>;

/**
 * #679 round 10: the line beside a console control the server refuses while a pursuit emergency
 * holds the fleet (`requirePursuitEmergencyWindowAbsent`), or undefined when nothing holds it.
 * It is the server's own refusal. A part of a split fleet hears only that a ruling holds the
 * fleet, whichever part is at risk, because parts may not communicate (655-A-parity).
 */
export function fleetPauseNotice(session: FleetPauseSession | null | undefined): string | undefined {
  if (!session) return undefined;
  const window = session.pursuitEmergencyWindow;
  if (!window) return session.fleetPausedForRulingElsewhere === true ? SPLIT_FLEET_RULING_PAUSE : undefined;
  if (readerFleetPartShipIds(session)) return SPLIT_FLEET_RULING_PAUSE;
  return window.status === 'offered' ? PURSUIT_EMERGENCY_OFFERED_PAUSE : PURSUIT_EMERGENCY_PAUSE;
}
