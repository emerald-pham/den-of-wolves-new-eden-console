import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CandidateRevealPanel from './CandidateRevealPanel';
import { useSessionStore } from '@/store/useSessionStore';

// R1.1 ordinary consumer: the player's existing candidate discovery panel
// carries the live server Ring readiness, not only the printed requirements.
const service = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: vi.fn() }));
vi.mock('@/lib/candidateService', () => ({ readCandidateWorkspace: service.read, executeCandidateAttempt: vi.fn(),
  createCandidateAttempt: vi.fn(), recoverCandidateAttempt: vi.fn(() => undefined), selectCandidateEdition: vi.fn() }));

const session = { id: 's1', phase: 'active' as const, currentTurn: 4,
  currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 1,
    candidateReveals: [{ code: 'N' as const, title: 'Ancient Jump Ring' }] } };
const player = { uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player' as const,
  joinedAt: '2026-10-05T10:00:00.000Z', fleetGroupId: 'fleet-1' };

beforeEach(() => {
  vi.clearAllMocks();
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 4,
    revision: 2, edition: 'home', editionLocked: true, paths: [{
      code: 'N', coordinate: '6798', title: 'Ancient Jump Ring', nextActor: 'Ship crews, Endeavour Scientist and an Engineering Shuttle holder.',
      blockers: ['Contribute 3 materials.', 'Commit one available Engineering Shuttle.'],
      materials: 7, materialsRequired: 10, researchCount: 5, researchRequired: 5, shuttleCommitted: false, repaired: false,
      liberated: false, chargeCapacity: 0, requiredCapacity: 18, reactorShipIds: [], activated: false, sabotaged: false,
      completed: false, canSabotage: false, researchChoices: [], engineeringShuttles: [],
      ships: [{ shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, reactorCapacity: 0, canAct: true, blocker: '' }],
    }] });
  useSessionStore.setState({ session: session as never, me: player as never, gmInstance: null,
    connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('shows the current Ring progress and each remaining repair prerequisite inside the discovery panel', async () => {
  render(<CandidateRevealPanel session={session} player={player} sessionSnapshotFreshness="server" />);

  const blockers = await screen.findByRole('list', { name: 'Ancient Jump Ring blockers' });
  expect(within(blockers).getAllByRole('listitem').map(item => item.textContent))
    .toEqual(['Contribute 3 materials.', 'Commit one available Engineering Shuttle.']);
  expect(screen.getByText(/7\/10 materials \/\/ 5\/5 research \/\/ Engineering Shuttle required \/\/ repair pending/))
    .toBeInTheDocument();
  expect(service.read).toHaveBeenCalledWith('fleet-1');
});
