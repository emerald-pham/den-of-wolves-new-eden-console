import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, MaintenanceCycle, Player } from '@/types/game';
import type * as FirebaseFirestore from 'firebase/firestore';
import type * as FirestoreModule from '@/lib/firestore';

// #645 round 3: the server refuses a VIP Host maintenance reroll from a player whose part does not hold the
// ship (maintenance admission), so a passenger's console offers none and says why, as the maintenance lane does.
const mocks = vi.hoisted(() => ({ onSnapshot: vi.fn() }));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirebaseFirestore>()), doc: () => 'benefit-doc', onSnapshot: mocks.onSnapshot,
}));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirestoreModule>()), db: () => 'firestore',
}));

import MaintenanceSystems from './MaintenanceSystems';

const cycle = { turn: 4, step: 4, revision: 7, results: {}, charges: [], refuelled: [],
  unrestRolls: [2, 5], unrestBeforeCheck: 0 } as MaintenanceCycle;

function seat(shipId: string, groupId: string) {
  const session: GameSession = {
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', currentTurn: 4,
    // A whole Team Phase clock far in the future: a player's Team action fails closed without one (#679).
    turnPhase: { turn: 4, teamPhaseEndsAt: '2999-01-01T00:10:00.000Z', openAirspaceEndsAt: '2999-01-01T00:25:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    activeRoleIds: ['aegis-engineer'], activeVesselIds: ['aegis', 'shepherd'], maintenanceCycles: { aegis: cycle },
    fleetPartitionRevision: 2, createdAt: '', updatedAt: '',
    playerDiscovery: { groupId, fleetGroupVesselIds: [shipId], shipId, currentCoordinate: '1413',
      knownCoordinates: ['1413'], knownSystems: {}, pursuitDistance: 1, navigationLogs: [], revision: 4 },
  } as GameSession;
  const me: Player = { uid: 'officer-1', sessionId: 's1', displayName: 'Officer', role: 'player', seatId: 'admiral',
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: groupId, joinedAt: '' };
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, me);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  mocks.onSnapshot.mockReset().mockImplementation((_reference, onNext: (snapshot: unknown) => void) => {
    onNext({ exists: () => true, data: () => ({ type: 'vip-host-maintenance-benefit', sessionId: 's1', shipId: 'aegis',
      cycle: 4, status: 'available', revision: 1, requestId: 'grant-1', updatedAt: 'now' }) });
    return vi.fn();
  });
});

const renderLane = () => render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]}
  renderSystem={() => null} rations={null} />);

it('offers a passenger no VIP Host reroll on a ship in another part and says why', async () => {
  seat('shepherd', 'fleet-2');
  renderLane();

  const reroll = await screen.findByRole('region', { name: 'VIP Host maintenance reroll' });
  expect(within(reroll).getByRole('button', { name: 'Reroll one maintenance die' })).toBeDisabled();
  expect(within(reroll).getByText(
    'Reroll unavailable aboard the Shepherd // shown again when the AEGIS is in your part of the fleet')).toBeVisible();
  expect(reroll).not.toHaveTextContent('The reroll is available during this ship’s open unrest step.');
});

it('keeps the VIP Host reroll for crew aboard the AEGIS', async () => {
  seat('aegis', 'fleet-1');
  renderLane();

  const reroll = await screen.findByRole('region', { name: 'VIP Host maintenance reroll' });
  expect(within(reroll).getByRole('button', { name: 'Reroll one maintenance die' })).toBeEnabled();
  expect(within(reroll).queryByText(/unavailable aboard/)).not.toBeInTheDocument();
});

// #617 round 6 (review R5-S1): a player's VIP Host reroll closes with the Team deadline on the
// server-time floor (#679), even during a Coordination Wolf attack, when the airspace stays restricted.
function endTeamTime() {
  const now = Date.now();
  const current = useSessionStore.getState().session!;
  // This device still reads 30 s of Team time; the server last wrote the session 90 s ahead.
  useSessionStore.setState({ session: { ...current, updatedAt: new Date(now + 90_000).toISOString(),
    turnPhase: { turn: 4, teamPhaseEndsAt: new Date(now + 30_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } } } });
}

it('closes the VIP Host reroll for crew aboard the AEGIS once Team Time ends (#617)', async () => {
  seat('aegis', 'fleet-1');
  endTeamTime();
  renderLane();

  const reroll = await screen.findByRole('region', { name: 'VIP Host maintenance reroll' });
  expect(within(reroll).getByRole('button', { name: 'Reroll one maintenance die' })).toBeDisabled();
});

it('says the VIP Host reroll closed with Team Time, not that it waits for the unrest step (#617)', async () => {
  seat('aegis', 'fleet-1');
  endTeamTime();
  renderLane();

  const reroll = await screen.findByRole('region', { name: 'VIP Host maintenance reroll' });
  expect(within(reroll).getByText(
    'Team Time ended // The VIP Host reroll is only available during Team Phase. Wait for the next cycle.')).toBeVisible();
  expect(reroll).not.toHaveTextContent('The reroll is available during this ship’s open unrest step.');
});
