import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { publishPressDispatch } from '@/lib/pressDispatchService';
import PressDispatch from './PressDispatch';

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('press dispatch rev 2 != 3 for uid u1'), { code: 'functions/failed-precondition' });
  });
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '', currentTurn: 2, pressDispatch: { dispatches: [], revision: 2 } },
  { uid: 'u1', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
    activeConsoleRoleId: 'press-officer', joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the dispatch through the command transport and shows normalised copy when it is refused', async () => {
  const user = userEvent.setup();
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PressDispatch shuttle={{ captainRoleId: 'press-officer', operatorShort: 'SNN' }} />
  </CommandClientContext.Provider>);

  await user.type(screen.getByRole('textbox', { name: 'Dispatch' }), 'Convoy arrival confirmed');
  await user.click(screen.getByRole('button', { name: 'Publish dispatch' }));

  expect(await screen.findByText('The command could not be completed. Refresh the live state and try again.')).toBeVisible();
  expect(transport.calls).toEqual([{ callable: 'publishPressDispatch', payload: { sessionId: 's1',
    requestId: expect.any(String), text: 'Convoy arrival confirmed', expectedRevision: 2 } }]);
  expect(screen.queryByText(/rev 2/)).not.toBeInTheDocument();
});

it('does not report a dispatch as transmitted when the same dispatch is already being sent (C3)', async () => {
  const user = userEvent.setup();
  transport.handle(() => new Promise(() => undefined));
  const commands = createCommandClient(transport);
  void publishPressDispatch('Convoy arrival confirmed', commands).catch(() => undefined);
  render(<CommandClientContext.Provider value={commands}>
    <PressDispatch shuttle={{ captainRoleId: 'press-officer', operatorShort: 'SNN' }} />
  </CommandClientContext.Provider>);

  await user.type(screen.getByRole('textbox', { name: 'Dispatch' }), 'Convoy arrival confirmed');
  await user.click(screen.getByRole('button', { name: 'Publish dispatch' }));

  expect(await screen.findByText('This command is already being sent. Wait for its result.')).toBeVisible();
  expect(screen.queryByText('Dispatch transmitted')).not.toBeInTheDocument();
  expect(transport.calls).toHaveLength(1);
});

// While the fleet is split, Press reaches only its own part (ticket 644).
it('names the ships a dispatch will reach while the fleet is split', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, broadcastAudience: { vesselIds: ['aegis', 'dione'] } });
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PressDispatch shuttle={{ captainRoleId: 'press-officer', operatorShort: 'SNN' }} />
  </CommandClientContext.Provider>);

  expect(screen.getByText('Fleet split // Dispatches reach AEGIS, DIONE only')).toBeVisible();
});

it('names no ships while the fleet is whole', () => {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <PressDispatch shuttle={{ captainRoleId: 'press-officer', operatorShort: 'SNN' }} />
  </CommandClientContext.Provider>);

  expect(screen.queryByText(/Fleet split/)).not.toBeInTheDocument();
});
