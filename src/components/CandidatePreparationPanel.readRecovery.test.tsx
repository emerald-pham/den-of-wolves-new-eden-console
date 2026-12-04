import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CandidatePreparationPanel from './CandidatePreparationPanel';
import { ClientGuardError } from '@/lib/clientGuardError';
import { useSessionStore } from '@/store/useSessionStore';

// V1 finding: a newer accepted session snapshot during the workspace read left
// the panel on "authority changed" until the player pressed Refresh. The read is
// retried automatically within a small budget; other refusals are not.
const service = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: vi.fn() }));
vi.mock('@/lib/candidateService', () => ({ readCandidateWorkspace: service.read, executeCandidateAttempt: vi.fn(),
  createCandidateAttempt: vi.fn(), recoverCandidateAttempt: vi.fn(() => undefined), selectCandidateEdition: vi.fn() }));

const moved = () => Object.assign(new ClientGuardError('Candidate session authority changed. Refresh the live report.'),
  { name: 'CandidateReadMovedError' });
const workspace = { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 1, revision: 0,
  edition: 'home', editionLocked: false, paths: [{ code: 'N', coordinate: '6798', title: 'Ancient Jump Ring',
    blockers: ['Contribute 10 materials.'], nextActor: 'Ship crews.', materials: 0, materialsRequired: 10,
    researchCount: 0, researchRequired: 5, shuttleCommitted: false, repaired: false, liberated: false,
    chargeCapacity: 0, requiredCapacity: 18, reactorShipIds: [], activated: false, sabotaged: false, completed: false,
    canSabotage: false, researchChoices: [], engineeringShuttles: [], ships: [] }] };

/** Let the panel's real retry timers run for this long, on fake timers so the test cannot race them under load. */
async function elapse(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

afterEach(() => vi.useRealTimers());

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 1 } as never,
    me: { uid: 'u1', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never,
    gmInstance: null, connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('reads the workspace again by itself when the session moved during the read', async () => {
  service.read.mockRejectedValueOnce(moved()).mockResolvedValue(workspace);
  render(<CandidatePreparationPanel />);

  await elapse(3_000);
  expect(screen.getByRole('heading', { name: 'Ancient Jump Ring' })).toBeInTheDocument();
  expect(service.read).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/authority changed/i)).not.toBeInTheDocument();
});

it('stops after its retry budget and leaves the refresh route with the honest reason', async () => {
  service.read.mockImplementation(async () => { throw moved(); });
  render(<CandidatePreparationPanel />);

  await elapse(4_000);
  expect(screen.getByText('Candidate session authority changed. Refresh the live report.')).toBeInTheDocument();
  const attempts = service.read.mock.calls.length;
  expect(attempts).toBe(4);
  await elapse(1_500);
  expect(service.read).toHaveBeenCalledTimes(attempts);
  expect(screen.getByRole('button', { name: 'Refresh candidate operations' })).toBeEnabled();
});

it('does not repeat a refused read', async () => {
  service.read.mockRejectedValue(new ClientGuardError('Join the session to use candidate operations.'));
  render(<CandidatePreparationPanel />);

  await elapse(1_000);
  expect(screen.getByText('Join the session to use candidate operations.')).toBeInTheDocument();
  await elapse(600);
  expect(service.read).toHaveBeenCalledTimes(1);
});

// #623: the workspace re-read on every session-root write, including writes to
// the other part of a split fleet. It now follows the member's per-part cursor.
it('does not read the workspace again when only another part of the session was written', async () => {
  service.read.mockResolvedValue(workspace);
  const touch = (updatedAt: string, memberSessionCursor: string) => act(() => {
    const next = { ...useSessionStore.getState().session!, updatedAt, memberSessionCursor };
    useSessionStore.setState({ session: next });
  });
  touch('2026-10-03T01:00:00.000Z', 'part-a');
  render(<CandidatePreparationPanel />);
  await elapse(0);
  expect(service.read).toHaveBeenCalledTimes(1);

  touch('2026-10-03T01:00:01.000Z', 'part-a');
  touch('2026-10-03T01:00:02.000Z', 'part-a');
  await elapse(1_000);
  expect(service.read).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('heading', { name: 'Ancient Jump Ring' })).toBeInTheDocument();

  touch('2026-10-03T01:00:03.000Z', 'part-b');
  await elapse(0);
  expect(service.read).toHaveBeenCalledTimes(2);
});
