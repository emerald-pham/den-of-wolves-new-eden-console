import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import PdfEscortWingReference from './PdfEscortWingReference';
import DioneMaliadesLaunch from './DioneMaliadesLaunch';

// #645 round 4: the server lets a fighter launch owner launch only while their berth is the host ship (the
// Refinery 124 for the P.D.F. Escort Wing, the Dione for the Maliades). The launch panels went by the fleet part
// instead, so an Engineer in another part got a live Maliades launch button, and an owner taxied to another ship
// of the same part got both launch buttons. Each panel now follows the berth: no launch read, no live button and
// a truthful line about where the launch is ordered from. Crew aboard the host ship keep the launch.
const mocks = vi.hoisted(() => ({
  pdfRead: vi.fn(), pdfLaunch: vi.fn(), pass: vi.fn(), maliadesRead: vi.fn(), maliadesLaunch: vi.fn(),
}));

vi.mock('@/lib/sessionService', () => ({
  getPdfEscortWingLaunch: mocks.pdfRead,
  launchPdfEscortWing: mocks.pdfLaunch,
  passWolfFighterLaunchChoice: mocks.pass,
  getDioneMaliadesLaunch: mocks.maliadesRead,
  launchDioneMaliades: mocks.maliadesLaunch,
}));

const berth = (shipId: string, fleetGroupVesselIds: readonly string[], groupId: string) => ({
  groupId, fleetGroupVesselIds: [...fleetGroupVesselIds], shipId, currentCoordinate: '1413',
  knownCoordinates: ['0000', '1413'], knownSystems: {}, pursuitDistance: 1, navigationLogs: [], revision: 4,
});

function seat(roleId: string, playerDiscovery: ReturnType<typeof berth>) {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm1', createdAt: '', updatedAt: '',
      currentTurn: 4, fleetPartitionRevision: 2, playerDiscovery } as never,
    { uid: 'p1', sessionId: 's1', displayName: 'Owner', role: 'player', seatId: roleId, assignedRoleId: roleId,
      activeConsoleRoleId: roleId, fleetGroupId: playerDiscovery.groupId, connected: true, joinedAt: '' },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

const otherPart = (host: string) => `aboard the Shepherd // shown again when the ${host} is in your part of the fleet`;
const samePart = (host: string) => `aboard the Shepherd // the launch is ordered from aboard the ${host}`;

beforeEach(() => {
  useSessionStore.getState().reset();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.pdfRead.mockResolvedValue({
    type: 'pdf-escort-wing-launch-view', sessionId: 's1', turn: 4, revision: 5, wingRevision: 3,
    launched: false, eligible: true,
  });
  mocks.maliadesRead.mockResolvedValue({
    type: 'dione-maliades-launch-view', sessionId: 's1', turn: 4, revision: 6, launched: false, eligible: true,
  });
});

describe('the P.D.F. Escort Wing launch follows the Colonel\'s berth (#645 round 4)', () => {
  it('offers a Colonel taxied to the Shepherd in the Refinery 124\'s part no launch, and says where it is ordered', async () => {
    seat('refinery-124-pdf-colonel', berth('shepherd', ['refinery-124', 'shepherd'], 'fleet-1'));
    render(<PdfEscortWingReference writable />);

    const control = screen.getByLabelText('PDF Escort Wing launch control');
    expect(control).toHaveTextContent(`Launch unavailable ${samePart('Refinery 124')}`);
    expect(screen.getByRole('button', { name: 'Launch PDF Escort Wing' })).toBeDisabled();
    expect(screen.queryByText(/shown again when/)).not.toBeInTheDocument();
    // The wing's record is the member's own part's, so its readings stay.
    expect(screen.queryByText(/Escort wing unavailable/)).not.toBeInTheDocument();
    await Promise.resolve();
    expect(mocks.pdfRead).not.toHaveBeenCalled();
  });

  it('keeps the launch for a Colonel aboard the Refinery 124', async () => {
    seat('refinery-124-pdf-colonel', berth('refinery-124', ['refinery-124', 'shepherd'], 'fleet-1'));
    render(<PdfEscortWingReference writable />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Launch PDF Escort Wing' })).toBeEnabled());
    expect(mocks.pdfRead).toHaveBeenCalled();
    expect(screen.queryByText(/Launch unavailable/)).not.toBeInTheDocument();
  });
});

describe('the Maliades launch follows the Engineer\'s berth (#645 round 4)', () => {
  it('offers an Engineer aboard the Shepherd in another part no launch, and says what brings it back', async () => {
    seat('dione-engineer', berth('shepherd', ['shepherd'], 'fleet-2'));
    render(<DioneMaliadesLaunch writable />);

    const control = screen.getByRole('region', { name: 'Maliades launch control' });
    expect(control).toHaveTextContent(`Launch unavailable ${otherPart('Dione')}`);
    expect(screen.getByRole('button', { name: 'Launch Maliades' })).toBeDisabled();
    await Promise.resolve();
    expect(mocks.maliadesRead).not.toHaveBeenCalled();
  });

  it('offers an Engineer taxied to the Shepherd in the Dione\'s part no launch, and says where it is ordered', async () => {
    seat('dione-engineer', berth('shepherd', ['dione', 'shepherd'], 'fleet-1'));
    render(<DioneMaliadesLaunch writable />);

    const control = screen.getByRole('region', { name: 'Maliades launch control' });
    expect(control).toHaveTextContent(`Launch unavailable ${samePart('Dione')}`);
    expect(screen.getByRole('button', { name: 'Launch Maliades' })).toBeDisabled();
    await Promise.resolve();
    expect(mocks.maliadesRead).not.toHaveBeenCalled();
  });

  it('keeps the launch for an Engineer aboard the Dione', async () => {
    seat('dione-engineer', berth('dione', ['dione', 'shepherd'], 'fleet-1'));
    render(<DioneMaliadesLaunch writable />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Launch Maliades' })).toBeEnabled());
    expect(mocks.maliadesRead).toHaveBeenCalled();
    expect(screen.queryByText(/Launch unavailable/)).not.toBeInTheDocument();
  });
});
