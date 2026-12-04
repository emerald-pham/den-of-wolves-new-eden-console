import { describe, expect, it } from 'vitest';
import type { GameSession } from '@/types/game';
import { stripGmNavigationProjection, stripPersistedNavigationProjection } from './navigationPrivacy';

describe('navigation privacy helpers', () => {
  it('removes Voyage movement with the other GM-only coordinate projections', () => {
    const session = {
      id: 's1',
      name: 'Table one',
      joinCode: '4821',
      phase: 'active',
      voyage33Movement: {
        id: 'voyage-33-0', coordinate: '1413', revision: 4,
        jumpState: { lastJumpTurn: 2 },
      },
      shipGalacticCoordinates: { aegis: '1413' },
      organiserSystems: { 'system-17': '1413' },
    } as unknown as GameSession;

    expect(stripGmNavigationProjection(session)).not.toHaveProperty('voyage33Movement');
    expect(stripPersistedNavigationProjection(session)).not.toHaveProperty('voyage33Movement');
  });

  // #620 review-2 S3: the facilitator's copy of every part's pursuit receipt is dropped on role
  // loss and never reaches the persisted cache.
  it('removes every part\'s pursuit receipt with the other GM-only projections', () => {
    const session = {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'active',
      pursuitPartReceipts: { 'fleet-1': {
        cause: 'jump', scoreBefore: 5, scoreAfter: 3, distanceBefore: 1, distanceAfter: 3, cycleRise: 0,
      } },
    } as unknown as GameSession;

    expect(stripGmNavigationProjection(session)).not.toHaveProperty('pursuitPartReceipts');
    expect(stripPersistedNavigationProjection(session)).not.toHaveProperty('pursuitPartReceipts');
  });

  // #665: every caught ship's emergency destinations are facilitator-only.
  it('removes every caught ship\'s emergency destinations with the other GM-only projections', () => {
    const session = {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'active',
      pursuitEmergencyDestinations: { shepherd: [{ coordinate: '1836', pursuitValue: 3 }] },
    } as unknown as GameSession;

    expect(stripGmNavigationProjection(session)).not.toHaveProperty('pursuitEmergencyDestinations');
    expect(stripPersistedNavigationProjection(session)).not.toHaveProperty('pursuitEmergencyDestinations');
  });
});
