import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import ShipNavigationWorkspace from './ShipNavigationWorkspace';
import { useSessionStore } from '@/store/useSessionStore';
import type { PlayerDiscoveryProjection } from '@/types/game';

// #645 SP-O2: a taxi passenger's own ship is in another part of the fleet. The server publishes
// them the navigation of the ship they are aboard instead, and their console's Navigation page
// shows that ship, saying why, rather than an empty chart of a ship they cannot reach.
const aboardShepherd: PlayerDiscoveryProjection = {
  groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], shipId: 'shepherd', currentCoordinate: '1413',
  knownCoordinates: ['0000', '1413'], knownSystems: { 'system-01': '0000', 'system-02': '1413' },
  pursuitDistance: 1, navigationLogs: [], revision: 4,
};

function seed(playerDiscovery: PlayerDiscoveryProjection) {
  useSessionStore.setState({
    session: { id: 's1', phase: 'active', currentTurn: 3, activeVesselIds: ['aegis', 'shepherd'], playerDiscovery } as never,
    me: { uid: 'u1', sessionId: 's1', role: 'player', fleetGroupId: playerDiscovery.groupId,
      assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander' } as never,
  });
}

beforeEach(() => { useSessionStore.getState().reset(); });

it('shows a taxi passenger the chart and log of the ship they are aboard, and says why', () => {
  seed(aboardShepherd);
  render(<ShipNavigationWorkspace shipId="aegis" shipName="AEGIS" currentCoordinate="0000" />);

  expect(screen.getByRole('region', { name: 'Shepherd ship log' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'AEGIS ship log' })).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'You are aboard the Shepherd, so this chart and ship log show the Shepherd. ' +
    'The AEGIS is in another part of the fleet.');
});

it('keeps showing the console\'s own ship to its crew aboard it', () => {
  seed({ ...aboardShepherd, groupId: 'fleet-1', fleetGroupVesselIds: ['aegis', 'shepherd'], shipId: 'aegis' });
  render(<ShipNavigationWorkspace shipId="aegis" shipName="AEGIS" currentCoordinate="1413" />);

  expect(screen.getByRole('region', { name: 'AEGIS ship log' })).toBeInTheDocument();
  expect(screen.queryByText(/You are aboard/)).not.toBeInTheDocument();
});

// Review T2: after the parts rejoin, a former passenger's berth can still be the host while their
// console's own ship is in the same part again. The console shows its own ship then, not the host.
it('keeps the console\'s own ship when it is in the projection\'s part, even with the berth on another ship', () => {
  seed({ ...aboardShepherd, groupId: 'fleet-1', fleetGroupVesselIds: ['aegis', 'shepherd', 'quellon'] });
  render(<ShipNavigationWorkspace shipId="aegis" shipName="AEGIS" currentCoordinate="0000" />);

  expect(screen.getByRole('region', { name: 'AEGIS ship log' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Shepherd ship log' })).not.toBeInTheDocument();
  expect(screen.queryByText(/You are aboard/)).not.toBeInTheDocument();
});
