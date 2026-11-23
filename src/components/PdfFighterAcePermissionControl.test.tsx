import { beforeEach, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import PdfFighterAcePermissionControl from './PdfFighterAcePermissionControl';

const session = {
  id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active' as const, ownerUid: 'owner', currentTurn: 4,
  activeRoleIds: ['wing-commander'], activeVesselIds: ['aegis'], createdAt: '', updatedAt: '',
};
const view = (status: 'ready' | 'granted') => ({
  type: 'pdf-fighter-ace-permission-view', sessionId: 's1', attackId: 'attack-4', turn: 4, revision: 7,
  range: 'medium', sourceId: 'fighter-wing-alpha', sourceLabel: 'AEGIS Fighter Wing Alpha', status, reason: null,
  fighters: 4, availableFighterIndexes: status === 'ready' ? [0, 1, 2, 3] : [],
});

let transport: InMemoryCommandTransport;

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'commander', sessionId: 's1', displayName: 'Commander', role: 'player', seatId: null,
    assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', replacementRoleId: null,
    replacementStatus: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  // The in-memory server reads the permission view and records one grant with its receipt.
  let granted = false;
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable === 'getPdfFighterAcePermissionView') return view(granted ? 'granted' : 'ready');
    granted = true;
    return { status: 'committed', type: 'pdf-fighter-ace-permission', sessionId: 's1', requestId: payload.requestId,
      attackId: 'attack-4', turn: 4, revision: 8, sourceId: 'fighter-wing-alpha', fighterIndex: payload.fighterIndex,
      permissionRevision: 1, actorRoleId: 'wing-commander' };
  });
});

function renderControl() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PdfFighterAcePermissionControl sourceId="fighter-wing-alpha" enabled />
  </CommandClientContext.Provider>);
}

it('authorizes the chosen fighter slot against the displayed attack revision, then shows the grant', async () => {
  renderControl();

  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Fighter slot' }), '2');
  await userEvent.click(screen.getByRole('button', { name: 'Authorize Fighter Ace' }));

  expect(await screen.findByText('A fighter slot is already authorized for this attack.')).toBeVisible();
  expect(transport.calls.filter((call) => call.callable === 'grantPdfFighterAcePermission')).toEqual([{
    callable: 'grantPdfFighterAcePermission', payload: { sessionId: 's1', requestId: expect.any(String),
      attackId: 'attack-4', expectedRevision: 7, sourceId: 'fighter-wing-alpha', fighterIndex: 2 },
  }]);
});

it('shows normalised copy instead of the server text when the permission view is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: uid commander is not wing-commander'), { code: 'functions/permission-denied' });
  });
  renderControl();

  expect(await screen.findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});
