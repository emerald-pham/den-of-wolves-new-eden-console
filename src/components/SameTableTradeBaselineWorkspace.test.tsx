import { beforeEach, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Player } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import SameTableTradeBaselineWorkspace from './SameTableTradeBaselineWorkspace';

const player = {
  uid: 'player-1', sessionId: 's1', role: 'player', displayName: 'Alice',
  connected: true, joinedAt: '2026-09-30T00:00:00.000Z',
} as Player;

// #541: the real trade service sends on the workspace's command client; this
// in-memory server records each attestation and echoes an attested reply.
let transport: InMemoryCommandTransport;

function attestedReply(payload: Readonly<Record<string, unknown>>) {
  return {
    status: 'attested', sessionId: 's1', revision: 0,
    targetUid: payload.targetUid, attestationId: payload.attestationId,
  };
}

function renderWorkspace() {
  return render(
    <CommandClientContext.Provider value={createCommandClient(transport)}>
      <SameTableTradeBaselineWorkspace players={[player]} />
    </CommandClientContext.Provider>,
  );
}

beforeEach(() => {
  transport = createInMemoryCommandTransport((_callable, payload) => attestedReply(payload));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Aegis', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-instance-1', sessionId: 's1', uid: 'gm', name: 'Bridge laptop',
    deviceLabel: 'macOS / Chrome', claimedAt: '', responsibilities: [],
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('routes a facilitator baseline entry through the authenticated service and reports its result', async () => {
  const user = userEvent.setup();
  renderWorkspace();

  await user.selectOptions(screen.getByLabelText('Player to attest'), 'player-1');
  await user.type(screen.getByLabelText('Ore'), '3');
  await user.type(screen.getByLabelText('Fuel'), '2');
  await user.type(screen.getByLabelText('Food'), '1');
  await user.type(screen.getByLabelText('Water'), '0');
  await user.type(screen.getByLabelText('Materials'), '4');
  await user.type(screen.getByLabelText('Security Teams'), '0');
  await user.click(screen.getByRole('button', { name: 'Record tabletop counts' }));

  await waitFor(() => expect(transport.calls).toHaveLength(1));
  const { callable, payload } = transport.calls[0]!;
  expect(callable).toBe('attestPlayerHeldTokenBaseline');
  expect(payload.targetUid).toBe('player-1');
  expect(payload.balances).toEqual({ ore: 3, fuel: 2, food: 1, water: 0, materials: 4, securityTeams: 0 });
  expect(payload.attestationId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(await screen.findByRole('status', { name: 'Baseline recorded' })).toHaveTextContent(/does not grant ship inventory/i);
});

it('keeps the panel retryable when the authorized baseline call fails', async () => {
  const user = userEvent.setup();
  transport.handle(() => { throw new Error('failed-precondition'); });
  renderWorkspace();

  await user.selectOptions(screen.getByLabelText('Player to attest'), 'player-1');
  for (const label of ['Ore', 'Fuel', 'Food', 'Water', 'Materials', 'Security Teams']) {
    await user.type(screen.getByLabelText(label), '1');
  }
  await user.click(screen.getByRole('button', { name: 'Record tabletop counts' }));

  expect(await screen.findByRole('alert', { name: 'Baseline entry error' })).toHaveTextContent(/retry the same target and counts/i);
  expect(transport.calls.map(({ callable }) => callable)).toEqual(['attestPlayerHeldTokenBaseline']);
  expect(screen.getByRole('button', { name: 'Record tabletop counts' })).toBeEnabled();
});
