import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import type { MaintenanceCycle } from '@/types/game';

const mocks = vi.hoisted(() => ({ onSnapshot: vi.fn() }));
vi.mock('firebase/firestore', () => ({ doc: () => 'benefit-doc', onSnapshot: mocks.onSnapshot }));
vi.mock('@/lib/firestore', () => ({ db: () => 'firestore' }));

import { hostedShipMaintenanceRerollAction } from '@/lib/vipHostService';
import VipHostMaintenanceRerollControl from './VipHostMaintenanceRerollControl';

const maintenanceCycle = { turn: 4, step: 4, revision: 7, results: {}, charges: [], refuelled: [],
  unrestRolls: [2, 5], unrestBeforeCheck: 0 } as MaintenanceCycle;
const session = {
  id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active' as const, ownerUid: 'owner', currentTurn: 4,
  activeRoleIds: ['aegis-engineer'], activeVesselIds: ['aegis'], maintenanceCycles: { aegis: maintenanceCycle },
  createdAt: '', updatedAt: '',
};

let transport: InMemoryCommandTransport;

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'officer-1', sessionId: 's1', displayName: 'Officer', role: 'player', seatId: 'aegis-engineer',
    assignedRoleId: 'aegis-engineer', activeConsoleRoleId: 'aegis-engineer', replacementRoleId: null,
    replacementStatus: null, joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  mocks.onSnapshot.mockReset().mockImplementation((_reference, onNext: (snapshot: unknown) => void) => {
    onNext({ exists: () => true, data: () => ({ type: 'vip-host-maintenance-benefit', sessionId: 's1', shipId: 'aegis',
      cycle: 4, status: 'available', revision: 1, requestId: 'grant-1', updatedAt: 'now' }) });
    return vi.fn();
  });
  // The in-memory server consumes the grant and echoes the request identity.
  transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', type: 'vip-host-maintenance-reroll', sessionId: payload.sessionId,
    requestId: payload.requestId, shipId: 'aegis', cycle: 4, grantRevision: 2, maintenanceRevision: 8, unrest: 3,
  }));
});

function renderControl() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <VipHostMaintenanceRerollControl shipId="aegis" shipLabel="AEGIS" cycle={4}
      maintenanceCycle={maintenanceCycle} canUseGrant consoleRoleId="aegis-engineer" />
  </CommandClientContext.Provider>);
}

it('sends the selected die with the current grant and maintenance revisions', async () => {
  renderControl();

  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Unrest die' }), '1');
  await userEvent.click(screen.getByRole('button', { name: 'Reroll one maintenance die' }));

  expect(transport.calls).toEqual([{ callable: 'rerollHostedShipMaintenance', payload: {
    sessionId: 's1', requestId: expect.any(String), shipId: 'aegis', expectedCycle: 4, expectedGrantRevision: 1,
    expectedMaintenanceRevision: 7, dieIndex: 1, consoleRoleId: 'aegis-engineer',
  } }]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows normalised copy instead of the server text when the hosted reroll is rejected', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: grant revision 1 != 2'), { code: 'functions/permission-denied' });
  });
  renderControl();

  await userEvent.click(await screen.findByRole('button', { name: 'Reroll one maintenance die' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The hosted maintenance reroll could not be recorded. Refresh the ship console and try again.');
  expect(transport.calls).toHaveLength(1);
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('shows static copy instead of the listener text when the hosted benefit cannot be read', async () => {
  mocks.onSnapshot.mockReset().mockImplementation((_reference, _onNext, onError: (cause: Error) => void) => {
    onError(new Error('raw server detail: Missing or insufficient permissions for vipHostMaintenanceBenefits/aegis'));
    return vi.fn();
  });
  renderControl();

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The hosted maintenance benefit is unavailable. Refresh the ship console and try again.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('does not report the reroll as recorded when the same reroll is already being sent (C3)', async () => {
  transport.handle(() => new Promise(() => undefined));
  const commands = createCommandClient(transport);
  void commands.send(hostedShipMaintenanceRerollAction({ shipId: 'aegis', expectedCycle: 4, expectedGrantRevision: 1,
    expectedMaintenanceRevision: 7, dieIndex: 0, consoleRoleId: 'aegis-engineer' }));
  render(<CommandClientContext.Provider value={commands}>
    <VipHostMaintenanceRerollControl shipId="aegis" shipLabel="AEGIS" cycle={4}
      maintenanceCycle={maintenanceCycle} canUseGrant consoleRoleId="aegis-engineer" />
  </CommandClientContext.Provider>);

  await userEvent.click(await screen.findByRole('button', { name: 'Reroll one maintenance die' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The hosted maintenance reroll could not be recorded. Refresh the ship console and try again.');
  expect(transport.calls).toHaveLength(1);
});
