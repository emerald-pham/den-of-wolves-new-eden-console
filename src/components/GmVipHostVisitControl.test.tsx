import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import GmVipHostVisitControl from './GmVipHostVisitControl';

// No visit is attested yet: the facilitator listener reports an empty record.
vi.mock('firebase/firestore', () => ({ doc: vi.fn(() => 'visit-doc'),
  onSnapshot: vi.fn((_reference: unknown, onNext: (snapshot: { exists: () => boolean }) => void) => {
    onNext({ exists: () => false }); return vi.fn();
  }) }));
vi.mock('@/lib/firestore', () => ({ db: () => 'firestore' }));

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('vipHostVisits/4 exists for instance-1'), { code: 'functions/already-exists' });
  });
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm-1',
    currentTurn: 4, activeVesselIds: ['dione', 'aegis'], createdAt: '', updatedAt: '' },
  { uid: 'gm-1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({ id: 'instance-1', sessionId: 's1', uid: 'gm-1' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the visit attestation through the command transport and shows normalised copy when it is refused', async () => {
  const user = userEvent.setup();
  render(<CommandClientContext.Provider value={createCommandClient(transport)}><GmVipHostVisitControl /></CommandClientContext.Provider>);

  await user.click(await screen.findByRole('button', { name: 'Record ship visit' }));

  expect(await screen.findByText('Another command won this update. Refresh the live state and retry.')).toBeVisible();
  expect(transport.calls).toEqual([{ callable: 'attestVipHostVisit', payload: { sessionId: 's1', instanceId: 'instance-1',
    requestId: expect.any(String), expectedCycle: 4, shipId: 'aegis' } }]);
  expect(screen.queryByText(/vipHostVisits/)).not.toBeInTheDocument();
});
