import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import FleetGroupContext from './FleetGroupContext';

it('labels the current group, location, roster, pursuit, and communication boundary', () => {
  render(<FleetGroupContext
    groupId="fleet-2"
    currentCoordinate="6798"
    vesselIds={['dione', 'shepherd']}
    pursuitValue={7}
  />);

  const context = screen.getByRole('region', { name: 'Current fleet group and location' });
  expect(context).toHaveAttribute('data-fleet-group-id', 'fleet-2');
  // Table parity (A3): the internal group id is not player copy.
  expect(context).not.toHaveTextContent('FLEET-2');
  expect(context).toHaveTextContent('6798');
  expect(context).toHaveTextContent('DIONE');
  expect(context).toHaveTextContent('SHEPHERD');
  expect(context).toHaveTextContent('7 / 10');
  expect(context).toHaveTextContent('This fleet group only');
  expect(context).toHaveTextContent('Current group and entitled ship only');
});

it('fails closed when group roster or pursuit is not projected', () => {
  render(<FleetGroupContext groupId="fleet-1" currentCoordinate="5143" />);

  const context = screen.getByRole('region', { name: 'Current fleet group and location' });
  expect(context).toHaveTextContent('Roster unavailable');
  expect(context).toHaveTextContent('Pursuit unavailable');
  expect(context).not.toHaveTextContent('AEGIS');
});

it('does not turn unknown vessel identifiers into invented ship names', () => {
  render(<FleetGroupContext
    groupId="fleet-3"
    currentCoordinate="4454"
    vesselIds={['aegis', 'unknown-vessel']}
    pursuitValue={4}
  />);

  const context = screen.getByRole('region', { name: 'Current fleet group and location' });
  expect(context).toHaveTextContent('AEGIS');
  expect(context).toHaveTextContent('UNKNOWN-VESSEL');
});

// Table parity (A3): a split part is named by its ships, not by "FLEET-1".
it('names a split part by its ships and an unsplit fleet as the whole fleet', () => {
  const { unmount } = render(<FleetGroupContext groupId="fleet-2" currentCoordinate="6798"
    vesselIds={['dione', 'shepherd']} partShipIds={['dione', 'shepherd']} pursuitValue={7} />);
  expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Your part of the fleet: Dione and Shepherd');
  unmount();

  render(<FleetGroupContext groupId="fleet-1" currentCoordinate="0000" vesselIds={['aegis', 'dione']} pursuitValue={2} />);
  expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('The whole fleet');
});

// #645 F3: member copy names the fleet or the reader's part and never says "fleet group".
it('names its region and the reach of ordinary communications without saying fleet group', () => {
  const { unmount } = render(<FleetGroupContext groupId="fleet-2" currentCoordinate="6798"
    vesselIds={['dione', 'shepherd']} partShipIds={['dione', 'shepherd']} pursuitValue={7} />);
  let context = screen.getByRole('region', { name: 'Current fleet and location' });
  expect(context).toHaveTextContent('Ordinary communicationsYour part of the fleet only');
  expect(context.textContent).not.toMatch(/fleet group/i);
  unmount();

  render(<FleetGroupContext groupId="fleet-1" currentCoordinate="0000" vesselIds={['aegis', 'dione']} pursuitValue={2} />);
  context = screen.getByRole('region', { name: 'Current fleet and location' });
  expect(context).toHaveTextContent('Ordinary communicationsThe whole fleet');
  expect(context.textContent).not.toMatch(/fleet group/i);
});
