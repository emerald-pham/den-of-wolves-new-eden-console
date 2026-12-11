// #672 (0.6.2), N6 of the 0.6.1 risk review: the private amnesty read's cleanup. The hook that reads the private
// amnesty view now serves the Commander and captain panels as well as the facilitator's, so its two cleanup lines are
// pinned here: an unmounted panel never reads again on its retry timer (mutant A-TIMER), and a read that fails after
// the panel has moved on to a newer read shows no alert for the old one (mutant A-CURRENT).
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ClientGuardError, OUTDATED_PRIVATE_VIEW_MESSAGE } from '@/lib/clientGuardError';
import { useSessionStore } from '@/store/useSessionStore';
import { WolfAmnestyCaptainPanel, WolfCommanderAddressAmnestyPanel } from './WolfCommanderAmnestyPanels';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({
  getWolfAmnestyView: mocks.get,
  publishWolfCommanderAddress: vi.fn(),
  createWolfAmnestyOffer: vi.fn(),
  respondToWolfAmnesty: vi.fn(),
  recordWolfAmnestyConsequence: vi.fn(),
}));

const session = { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active' as const, currentTurn: 4,
  activeVesselIds: ['dione', 'aegis'], ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const offer = { type: 'wolf-amnesty-offer' as const, offerId: 'amnesty-5-a', cycle: 5, revision: 1, targetShipId: 'dione',
  condition: 'surrender-by-medium-jump-to-0101' as const, responseDeadline: new Date(Date.now() + 60_000).toISOString(),
  status: 'offered' as const };

beforeEach(() => {
  useSessionStore.getState().reset();
  mocks.get.mockReset();
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('never reads the Commander amnesty view again once the panel is gone, though an outdated read scheduled a re-read', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    useSessionStore.getState().setIdentity(session, { uid: 'u1', sessionId: 's1', displayName: 'Commander', role: 'player',
      seatId: null, assignedRoleId: null, replacementRoleId: 'wolf-commander', fleetGroupId: 'fleet-1',
      joinedAt: '2026-01-01T00:00:00.000Z' });
    mocks.get.mockRejectedValue(new ClientGuardError(OUTDATED_PRIVATE_VIEW_MESSAGE));
    const view = render(<WolfCommanderAddressAmnestyPanel />);
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
    // Let the outdated refusal land, which schedules the re-read 250 ms later, then leave before it is due.
    await act(async () => { await Promise.resolve(); });
    view.unmount();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mocks.get).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('shows the captain no alert for an older read that fails after a newer cycle\'s read has shown the offer', async () => {
  useSessionStore.getState().setIdentity({ ...session, activeVesselIds: undefined } as never, { uid: 'captain', sessionId: 's1',
    displayName: 'Dione captain', role: 'player', seatId: null, assignedRoleId: 'dione-captain',
    activeConsoleRoleId: 'dione-captain', joinedAt: '2026-01-01T00:00:00.000Z' });
  let failOldRead: (cause: unknown) => void = () => undefined;
  mocks.get.mockReturnValueOnce(new Promise((_resolve, reject) => { failOldRead = reject; }))
    .mockResolvedValue({ type: 'wolf-amnesty-view', sessionId: 's1', offer });
  render(<WolfAmnestyCaptainPanel shipId="dione" />);
  await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));

  // The cycle moves on while the first read is in flight: the panel reads again and shows the new cycle's offer.
  act(() => { useSessionStore.setState({ session: { ...useSessionStore.getState().session!, currentTurn: 5 } }); });
  expect(await screen.findByRole('button', { name: 'Accept offer' })).toBeVisible();
  await act(async () => { failOldRead(Object.assign(new Error('down'), { code: 'functions/unavailable' })); });

  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Accept offer' })).toBeVisible();
});
