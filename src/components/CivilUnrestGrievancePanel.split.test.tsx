import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CivilUnrestGrievancePanel from './CivilUnrestGrievancePanel';
import { useSessionStore } from '@/store/useSessionStore';

// While the fleet is split (#649), public grievances reach only the ships in
// the reader's own part, and a team speaks only for ships in that part.

const mocks = vi.hoisted(() => ({
  partCallbacks: [] as Array<(value: unknown) => void>,
  teamShips: [] as string[],
}));
vi.mock('@/lib/firestore', () => ({
  subscribeCivilUnrestPublic: vi.fn(() => vi.fn()),
  subscribeCivilUnrestPublicShips: vi.fn((_sessionId: string, _crisisId: string, _shipIds: readonly string[],
    callback: (value: unknown) => void) => { mocks.partCallbacks.push(callback); return vi.fn(); }),
  subscribeCivilUnrestGrievance: vi.fn((_sessionId: string, shipId: string) => { mocks.teamShips.push(shipId); return vi.fn(); }),
}));
vi.mock('@/lib/sessionService', () => ({ submitCivilUnrestGrievance: vi.fn() }));
const { subscribeCivilUnrestPublic, subscribeCivilUnrestPublicShips } = await import('@/lib/firestore');

beforeEach(() => {
  mocks.partCallbacks = [];
  mocks.teamShips = [];
  vi.mocked(subscribeCivilUnrestPublic).mockClear();
  vi.mocked(subscribeCivilUnrestPublicShips).mockClear();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm', createdAt: '', updatedAt: '',
      activeVesselIds: ['dione', 'shepherd', 'icebreaker'], currentTurn: 2, fleetPartitionRevision: 1,
      memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] },
      broadcastAudience: { vesselIds: ['shepherd'] },
      turnPhase: {
        turn: 2, teamPhaseEndsAt: '2026-12-02T12:05:00.000Z', openAirspaceEndsAt: '2026-12-02T12:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'Union', role: 'player', seatId: null,
      assignedRoleId: 'joint-engineering-shepherd-icebreaker',
      activeConsoleRoleId: 'joint-engineering-shepherd-icebreaker', joinedAt: '',
    },
  );
});
afterEach(() => cleanup());

it('reads public grievances only for the reader part and speaks only for its ships', () => {
  render(<CivilUnrestGrievancePanel crisisId="unrest-1" crisisRevision={4} crisisState="delivered" />);

  expect(subscribeCivilUnrestPublic).not.toHaveBeenCalled();
  expect(subscribeCivilUnrestPublicShips).toHaveBeenCalledWith('s1', 'unrest-1', ['shepherd'], expect.any(Function));
  expect(mocks.teamShips).toEqual(['shepherd']);
  act(() => mocks.partCallbacks[0]!({ sessionId: 's1', crisisId: 'unrest-1', state: 'delivered', revision: 4,
    grievances: [{ shipId: 'shepherd', text: 'Shepherd speaks.', revision: 1 }] }));
  expect(screen.getByText('Shepherd speaks.')).toBeVisible();
  expect(screen.getAllByText('Public — your part of the fleet').length).toBeGreaterThan(0);
  expect(screen.queryByText('Public — all session members')).not.toBeInTheDocument();
});
