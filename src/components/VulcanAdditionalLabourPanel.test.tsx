import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import VulcanAdditionalLabourPanel from './VulcanAdditionalLabourPanel';

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    message: 'Hydroponics: spent 1 water, generated 3 food.' }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 1,
    createdAt: '', updatedAt: '', activeVesselIds: ['aegis', 'dione'],
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2026-09-12T17:00:00.000Z', openAirspaceEndsAt: '2026-09-12T18:00:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    smallShipStates: {
      vulcan: {
        id: 'vulcan', hostShipId: 'aegis', dockingRevision: 1, population: 15_000, unrest: 0,
        cycle: { step: 5, revision: 3, turn: 1, results: {}, charges: ['additional-labour-1'] },
      },
    },
    maintenanceCycles: { dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] } },
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
    assignedRoleId: null, replacementRoleId: 'vulcan-captain', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

function renderPanel() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <VulcanAdditionalLabourPanel />
  </CommandClientContext.Provider>);
}

it('shows normalised copy instead of the server text when Additional Labour is rejected', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: dione cycle 0 != 1'), { code: 'functions/permission-denied' });
  });
  renderPanel();

  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'hydroponics');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));

  expect(await screen.findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
  expect(transport.calls).toHaveLength(1);
});

// #645 round 3: the Vulcan's host reads by its printed name, never its id.
it('names the Vulcan\'s host ship by its printed name', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, activeVesselIds: ['refinery-124', 'dione'], smallShipStates: {
    vulcan: { ...session.smallShipStates!.vulcan!, hostShipId: 'refinery-124' } } } as never);
  renderPanel();
  expect(screen.getByText(/^Remaining uses this cycle:/)).toHaveTextContent(
    'Remaining uses this cycle: 1 // docked with Refinery 124');
});
