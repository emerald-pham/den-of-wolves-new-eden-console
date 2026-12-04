import { expect, it } from 'vitest';
import type { GameSession } from '@/types/game';
import { emergencyJumpConsoleDestinations } from './emergencyJumpConsoleDestinations';

// #665 review 9 N6: the server admits an emergency jump only for a ship of a part the open window
// names, so the facilitator's Jump Drive offers the list and the button only for those ships.
const list = [{ coordinate: '5143', pursuitValue: 9 }];
const session = {
  pursuitEmergencyWindowAuthority: { type: 'pursuit-emergency-window', status: 'offered', cycle: 3,
    navigationRevision: 7, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:00:00.000Z' },
  shipFleetGroupIds: { aegis: 'fleet-1', shepherd: 'fleet-2' },
  pursuitEmergencyDestinations: { aegis: list, shepherd: list },
} as unknown as GameSession;

it('gives the facilitator a ship\'s list only while the open window names its part', () => {
  expect(emergencyJumpConsoleDestinations(session, 'aegis')).toEqual({ destinations: list, fromCrewChart: false });
  // The Shepherd is a straggler at 10 in a part the window does not name: the server would refuse it.
  expect(emergencyJumpConsoleDestinations(session, 'shepherd')).toBeUndefined();
  expect(emergencyJumpConsoleDestinations({ ...session, pursuitEmergencyWindowAuthority: undefined } as unknown as GameSession, 'aegis'))
    .toBeUndefined();
});

it('gives a crew member their own ship\'s list from their own projection', () => {
  const crew = { ...session, playerDiscovery: { shipId: 'shepherd', emergencyJumpDestinations: list } } as unknown as GameSession;
  expect(emergencyJumpConsoleDestinations(crew, 'shepherd')).toEqual({ destinations: list, fromCrewChart: true });
});
