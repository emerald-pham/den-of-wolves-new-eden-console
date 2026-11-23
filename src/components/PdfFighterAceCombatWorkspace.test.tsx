import { beforeEach, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfFighterAceCombatWorkspace from './PdfFighterAceCombatWorkspace';

const session = {
  id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active' as const, ownerUid: 'owner', currentTurn: 4,
  activeRoleIds: ['wing-commander'], activeVesselIds: ['aegis'], createdAt: '', updatedAt: '',
};
const combatView = {
  status: 'ready', type: 'pdf-fighter-ace-combat-view', sessionId: 's1', attackId: 'attack-4', turn: 4,
  revision: 8, range: 'long', actionUsed: false,
  targets: [{ targetId: 'contact-1', label: 'Wolf contact 1', available: true }],
  fighterSources: [{ id: 'fighter-wing-alpha', label: 'AEGIS Fighter Wing Alpha', fighters: 2, fighterIndex: 0,
    permissionRequestId: 'permission-1', permissionRevision: 1 }],
};

let transport: InMemoryCommandTransport;

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'ace', sessionId: 's1', displayName: 'Ace', role: 'player', seatId: null,
    assignedRoleId: null, activeConsoleRoleId: null, replacementRoleId: 'pdf-fighter-ace',
    replacementStatus: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  // The in-memory server reads the Ace's combat view and resolves one Long Range hit.
  transport = createInMemoryCommandTransport((callable, payload) => callable === 'getPdfFighterAceCombatView'
    ? combatView
    : { status: 'committed', type: 'pdf-fighter-ace-combat', sessionId: 's1', requestId: payload.requestId,
      attackId: 'attack-4', turn: 4, revision: 9, range: 'long', sourceId: 'fighter-wing-alpha', fighterIndex: 0,
      targetId: 'contact-1', damage: 1, targetDestroyed: false,
      results: [{ targetId: 'contact-1', damage: 1, destroyed: false }],
      fighterDestroyed: false, aceDied: false, escaped: false });
});

function renderWorkspace() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PdfFighterAceCombatWorkspace />
  </CommandClientContext.Provider>);
}

it('commits the authorized fighter slot against the current attack and shows the server result', async () => {
  renderWorkspace();

  await userEvent.click(await screen.findByRole('button', { name: 'Commit Fighter Ace action' }));

  expect(await screen.findByText('Action resolved: hit // 1 damage')).toBeVisible();
  expect(transport.calls.filter((call) => call.callable === 'commitPdfFighterAceCombat')).toEqual([{
    callable: 'commitPdfFighterAceCombat', payload: { sessionId: 's1', requestId: expect.any(String),
      attackId: 'attack-4', expectedRevision: 8, range: 'long', sourceId: 'fighter-wing-alpha', fighterIndex: 0,
      permissionRequestId: 'permission-1', permissionRevision: 1, targetId: 'contact-1' },
  }]);
});

it('shows normalised copy instead of the server text when the combat view is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: ace seat held by uid other'), { code: 'functions/permission-denied' });
  });
  renderWorkspace();

  expect(await screen.findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});
