// #523: the mission-start panel sends through the real session module on the
// in-memory command transport, so an unexpected engine error the transport
// raises (one with no transport code) reaches the panel exactly as it would in
// the app. Only the Firestore listeners and the Firebase SDK are replaced.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { setSessionCommandTransport } from '@/lib/sessionService';
import AwayMissionStartPanel from './AwayMissionStartPanel';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/firebase', () => ({ auth: () => ({ currentUser: { uid: 'gm1' } }), functions: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/firestore')>()),
  subscribeGmMissionOpportunities: vi.fn((_sessionId: string, onItems: (items: unknown[]) => void) => {
    onItems([{
      id: 'arrival-fleet-1-A-5143', groupId: 'fleet-1', chart: 'A', coordinate: '5143',
      siteCode: 'L', sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-1', sourceCycle: 2,
    }]);
    return vi.fn();
  }),
  subscribeGmMissionStartSnapshots: vi.fn((_sessionId: string, onItems: (items: unknown[]) => void) => {
    onItems([]);
    return vi.fn();
  }),
}));

const players = [
  { uid: 'alice', displayName: 'Alice', role: 'player', connected: true,
    assignedRoleId: 'wing-commander', fleetGroupId: 'fleet-1' },
];
const session = {
  id: 's1', name: 'Fleet', joinCode: '1234', ownerUid: 'gm1', createdAt: '', updatedAt: '',
  phase: 'active', currentTurn: 2, turnLimit: 6, setupRevision: 4, chartId: 'A',
  chartSelectionLocked: true,
  activeRoleIds: ['wing-commander'],
  turnPhase: {
    turn: 2, teamPhaseEndsAt: '2026-01-01T00:00:00.000Z',
    openAirspaceEndsAt: '2026-01-01T00:10:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  },
  turnState: {
    currentTurn: 2, maxTurn: 6, phase: 'coordination', phaseRevision: 3,
    startedAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-01-01T00:10:00.000Z',
  },
};

let transport: InMemoryCommandTransport;
let restoreTransport: () => void = () => undefined;

beforeEach(() => {
  sessionStorage.clear();
  transport = createInMemoryCommandTransport();
  restoreTransport = setSessionCommandTransport(transport);
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity(session as never, {
    uid: 'gm1', sessionId: 's1', displayName: 'Facilitator', role: 'gm', seatId: null, joinedAt: '',
  } as never);
  store.setGmInstance({ id: 'bridge', uid: 'gm1' } as never);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
});

afterEach(() => restoreTransport());

it('shows safe fallback copy, not the engine text, when an unexpected error without a code fails the mission start (#523)', async () => {
  const user = userEvent.setup();
  transport.handle(() => { throw new TypeError("Cannot read properties of undefined (reading 'participantHands')"); });
  render(<AwayMissionStartPanel session={session as never} players={players as never} instanceId="bridge" isGm />);

  await user.click(screen.getByRole('checkbox', { name: /alice/i }));
  await user.selectOptions(screen.getByLabelText(/mission leader/i), 'alice');
  await user.click(screen.getByRole('button', { name: /start mission/i }));

  expect(await screen.findByRole('status', { name: 'Mission start result' }))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
  expect(transport.calls.map((call) => call.callable)).toEqual(['dealPrivateInitialCards']);
  expect(screen.queryByText(/participantHands/)).not.toBeInTheDocument();
});
