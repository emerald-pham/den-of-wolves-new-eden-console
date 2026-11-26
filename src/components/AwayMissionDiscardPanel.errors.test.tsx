// #523: the discard panels send through the real session module on the
// in-memory command transport, so an unexpected engine error the transport
// raises (one with no transport code) reaches them exactly as it would in the
// app. Only the Firebase SDK is replaced.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { setSessionCommandTransport } from '@/lib/sessionService';
import AwayMissionDiscardPanel from './AwayMissionDiscardPanel';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/firebase', () => ({ auth: () => ({ currentUser: { uid: 'alice' } }), functions: vi.fn(), db: vi.fn() }));

const FALLBACK = 'The command could not be completed. Refresh the live state and try again.';
let transport: InMemoryCommandTransport;
let restoreTransport: () => void = () => undefined;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => {
    throw new TypeError("Cannot read properties of undefined (reading 'handRevision')");
  });
  restoreTransport = setSessionCommandTransport(transport);
  const store = useSessionStore.getState();
  store.reset();
  store.setSession({ id: 's1', phase: 'active', setupRevision: 1 } as never);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
});

afterEach(() => {
  restoreTransport();
  useSessionStore.getState().reset();
});

it('shows safe fallback copy, not the engine text, when an unexpected error without a code fails a private discard (#523)', async () => {
  const user = userEvent.setup();
  const store = useSessionStore.getState();
  store.setMe({ uid: 'alice', sessionId: 's1', role: 'player' } as never);
  store.setAwayMissionHandPointer({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'discarding', revision: 1, discarded: false,
  });
  store.setAwayMissionHand({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    cardId: 'A♥', rank: 'A', suit: 'hearts', value: 10, discarded: false,
  });
  render(<AwayMissionDiscardPanel />);

  await user.click(screen.getByRole('button', { name: /discard this card secretly/i }));

  expect(await screen.findByRole('alert')).toHaveTextContent(FALLBACK);
  expect(transport.calls.map((call) => call.callable)).toEqual(['discardPrivateMissionCard']);
  expect(screen.queryByText(/handRevision/)).not.toBeInTheDocument();
});

it('shows safe fallback copy, not the engine text, when an unexpected error without a code fails opening discards (#523)', async () => {
  const user = userEvent.setup();
  const store = useSessionStore.getState();
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1' } as never);
  store.setGmAwayMissionHandPointers([{
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false,
  }]);
  render(<AwayMissionDiscardPanel />);
  const panel = screen.getByRole('region', { name: /away mission discard readiness/i });

  await user.click(within(panel).getByRole('button', { name: /open private discards/i }));

  expect(await within(panel).findByRole('alert')).toHaveTextContent(FALLBACK);
  expect(transport.calls.map((call) => call.callable)).toEqual(['openPrivateMissionDiscards']);
  expect(screen.queryByText(/handRevision/)).not.toBeInTheDocument();
});
