import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CandidateRevealPanel from './CandidateRevealPanel';
import { useSessionStore } from '@/store/useSessionStore';

// #585: with a discovery the player sees the Cycle 6 plan prompt once, not again inside the preparation panel.
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: vi.fn() }));
vi.mock('@/lib/candidateService', () => ({
  readCandidateWorkspace: vi.fn(async () => ({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1',
    cycle: 6, revision: 0, edition: 'home', editionLocked: false, paths: [] })),
  executeCandidateAttempt: vi.fn(), createCandidateAttempt: vi.fn(), recoverCandidateAttempt: vi.fn(() => undefined),
  selectCandidateEdition: vi.fn() }));

const session = { id: 's1', phase: 'active' as const, currentTurn: 6,
  currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 3,
    candidateReveals: [{ code: 'N' as const, title: 'Ancient Jump Ring' }] } };

beforeEach(() => {
  useSessionStore.setState({ session: session as never,
    me: { uid: 'u1', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never,
    gmInstance: null, connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('shows the Cycle 6 plan prompt once to a player whose group has a discovery', async () => {
  render(<CandidateRevealPanel session={session} player={{ role: 'player', fleetGroupId: 'fleet-1' }}
    sessionSnapshotFreshness="server" />);

  expect(await screen.findByText(/Scout or arrive at a candidate/)).toBeInTheDocument();
  expect(screen.getAllByText(/agree a New Eden plan/i)).toHaveLength(1);
  expect(screen.getByRole('region', { name: 'Cycle 6 plan encouragement' })).toBeVisible();
});
