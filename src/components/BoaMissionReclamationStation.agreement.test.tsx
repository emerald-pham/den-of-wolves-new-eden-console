import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { GameSession, ShuttleControlEntry, ShuttleDocking } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';

const mocks = vi.hoisted(() => ({ call: vi.fn(), callable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.callable }));
vi.mock('@/lib/firebase', () => ({ functions: () => 'functions' }));

import BoaMissionReclamationPanel from './BoaMissionReclamationPanel';
import { readBoaMissionReclamationWorkspace } from '@/lib/boaMissionReclamationService';
import { currentBoaReclamationStation } from '@/lib/boaReclamationStation';

const control = { shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder',
  holderUid: 'holder', revision: 4 } as ShuttleControlEntry;
const atAegis = { shuttleId: 'boa', shipId: 'aegis', dockedAt: 'now' } as ShuttleDocking;
const atCapybara = { shuttleId: 'boa', shipId: 'capybara', dockedAt: 'earlier' } as ShuttleDocking;
const STATION_REFUSAL = /Only the current Boa Recycler at this station can use this procedure/;

function installSession(shuttleDockings: readonly ShuttleDocking[]): void {
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Recycler', role: 'player', seatId: null,
    assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  store.setSession({
    ...useSessionStore.getState().session!, currentTurn: 3, expansion: 'capybara', capybaraEnabled: true,
    activeRoleIds: ['capybara-captain', 'capybara-recycler'], activeVesselIds: ['capybara', 'aegis'],
    shuttleControl: { boa: control }, shuttleDockings,
  } as GameSession);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  mocks.call.mockReset(); mocks.callable.mockReset(); mocks.callable.mockReturnValue(mocks.call);
  mocks.call.mockResolvedValue({ data: {
    status: 'available', sessionId: 's1', actorUid: 'holder', groupId: 'fleet-1',
    hostShipId: 'aegis', controlRevision: 4, cycle: 3, opportunities: [], lapsedChoices: [],
  } });
});

it('opens the procedure and accepts the read for a Boa docked once', async () => {
  installSession([atAegis]);
  const { session, me } = useSessionStore.getState();
  expect(currentBoaReclamationStation(session!, me!)).toEqual({ hostShipId: 'aegis', controlRevision: 4 });
  render(<BoaMissionReclamationPanel control={control} docking={atAegis} />);
  await waitFor(() => expect(mocks.callable).toHaveBeenCalledWith('functions', 'readBoaMissionReclamationWorkspace'));
  expect(screen.queryByText(STATION_REFUSAL)).not.toBeInTheDocument();
  await expect(readBoaMissionReclamationWorkspace('s1')).resolves.toMatchObject({ hostShipId: 'aegis' });
});

it.each([
  ['docked twice', [atAegis, atCapybara], atAegis],
  ['undocked', [], undefined],
] as const)('refuses the procedure in both the panel and the action for a Boa %s', async (_label, dockings, docking) => {
  installSession(dockings);
  const { session, me } = useSessionStore.getState();
  expect(currentBoaReclamationStation(session!, me!)).toBeNull();
  render(<BoaMissionReclamationPanel control={control} docking={docking} />);
  expect(await screen.findByText(STATION_REFUSAL)).toBeInTheDocument();
  await expect(readBoaMissionReclamationWorkspace('s1')).rejects.toThrow(/Boa Recycler station is unavailable/);
  expect(mocks.call).not.toHaveBeenCalled();
});
