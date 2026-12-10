// #666 (0.6.2), review R2-6: an uncertain note's attempt lives in the panel's fleet actions, and the replay that keeps
// it from posting twice needs those actions to outlive every render for one audience. React documents `useMemo` as a
// performance hint whose cache it may discard, so this file runs the panel under a `useMemo` whose cache the test can
// discard once, as React may: the resend must still replay the uncertain note's request id and store the note once.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type * as ReactModule from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import FleetGroupWorkspace from './FleetGroupWorkspace';

const memo = vi.hoisted(() => ({ evictions: 0 }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>();
  // Every memoised value is computed again on the first render after an eviction, and kept otherwise.
  const evictable = <T,>(factory: () => T, deps?: ReactModule.DependencyList): T =>
    actual.useMemo(factory, [...(deps ?? []), memo.evictions]);
  return { ...actual, default: { ...actual, useMemo: evictable }, useMemo: evictable };
});
vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: () => vi.fn(), subscribeSessionPlayers: () => vi.fn() }));
vi.mock('@/lib/firebase', () => ({ functions: {} }));

const projection = { groupId: 'fleet-2', navigationRevision: 1, fleetPartitionRevision: 1, sampledAt: '2026-10-02T10:00:00Z',
  ships: [{ shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' }], dockedShuttles: [], transits: [] };
let transport: InMemoryCommandTransport;
let replies: { resolve: (value: unknown) => void; reject: (error: unknown) => void; requestId: string }[] = [];
const stored: string[] = [];

beforeEach(() => {
  stored.length = 0; replies = [];
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable === 'readFleetGroupMessages') return { groupId: 'fleet-2', messages: [] };
    if (callable === 'readFleetGroupNavigation') return projection;
    if (callable === 'sendFleetGroupMessage') {
      const requestId = payload.requestId as string;
      if (!stored.includes(requestId)) stored.push(requestId);
      return new Promise((resolve, reject) => { replies.push({ resolve, reject, requestId }); });
    }
    throw Object.assign(new Error(`unexpected ${callable}`), { code: 'functions/unimplemented' });
  });
  useSessionStore.getState().reset();
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 3, activeVesselIds: ['quellon'],
    fleetPartitionRevision: 1,
    playerDiscovery: { groupId: 'fleet-2', revision: 1, knownCoordinates: ['0000'], fleetGroupVesselIds: ['quellon'],
      fleetGroupPursuitValue: 2 } } as never,
  me: { uid: 'alice', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-explorer' } as never,
  connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null });
});

it('replays an uncertain note\'s request id on resend even when React discards its memoised values between renders', async () => {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}><FleetGroupWorkspace /></CommandClientContext.Provider>);
  fireEvent.change(await screen.findByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(replies).toHaveLength(1));
  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
  await act(async () => { replies[0]!.reject(Object.assign(new Error('network'), { code: 'functions/unavailable' })); });
  expect(screen.getByText(/^Note may not have been sent:/)).toBeVisible();
  // React discards its memoised values once, as it may; the next render computes them again.
  memo.evictions += 1;
  act(() => {
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
  });

  fireEvent.click(await screen.findByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(replies).toHaveLength(2));
  const [first, second] = replies as [typeof replies[number], typeof replies[number]];
  await act(async () => { second.resolve({ status: 'committed', groupId: 'fleet-2', messageId: second.requestId }); });

  expect(second.requestId).toBe(first.requestId);
  expect(stored).toHaveLength(1);
  expect(await screen.findByText('Note sent.')).toBeVisible();
});
