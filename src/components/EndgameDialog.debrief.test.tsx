import { beforeEach, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import EndgameDialog from './EndgameDialog';

beforeEach(() => useSessionStore.getState().reset());

const candidateDebrief = {
  type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
  cycle: 5, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
  outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N',
    cycle: 5, occurredAt: '2026-10-05T12:00:00.000Z' },
  candidate: { code: 'N', groups: [{
    requirements: [{ id: 'paid-crossing', status: 'met' }, { id: 'ring-repaired', status: 'unmet' }],
    rolls: [{ id: 'passage', face: 4, result: 'success' }],
    losses: [{ shipId: 'dione', reason: 'left-behind' }],
    humanCalls: [{ id: 'ring-sabotage-ruling', cycle: 5 }],
    path: [{ action: 'ring-passage', result: 'crossed', shipId: 'aegis', fuelSpent: 2 }],
  }] },
};

it('E1.1 explains the committed candidate path, prerequisites, rolls, losses and recorded GM calls', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief', debriefSnapshot: candidateDebrief } as never);
  render(<main><EndgameDialog /></main>);

  const dialog = screen.getByRole('dialog', { name: 'Endgame evaluation' });
  expect(dialog).toHaveTextContent('Candidate N completed in Cycle 5');
  const route = within(dialog).getByRole('region', { name: 'Candidate N route' });
  expect(within(route).getByRole('heading', { name: 'Your fleet' })).toBeVisible();
  expect(within(route).getByRole('region', { name: 'Candidate requirements' })).toHaveTextContent('Paid crossing: met');
  expect(within(route).getByRole('region', { name: 'Candidate requirements' })).toHaveTextContent('Ring repaired: unmet');
  expect(within(route).getByRole('region', { name: 'Candidate path' })).toHaveTextContent('Ring passage — crossed — Aegis // fuel spent 2');
  expect(within(route).getByRole('region', { name: 'Server rolls' })).toHaveTextContent('Passage — success // face 4');
  expect(within(route).getByRole('region', { name: 'Candidate losses' })).toHaveTextContent('Dione — Left behind');
  expect(within(route).getByRole('region', { name: 'Recorded GM calls' })).toHaveTextContent('Ring sabotage ruling (Cycle 5)');
});

it('E1.1 shows a result without inventing a route when the reader has no entitled candidate detail', () => {
  const { candidate: _candidate, ...publicOnly } = candidateDebrief;
  void _candidate;
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief', debriefSnapshot: publicOnly } as never);
  render(<main><EndgameDialog /></main>);

  const dialog = screen.getByRole('dialog', { name: 'Endgame evaluation' });
  expect(dialog).toHaveTextContent('Server result // Success // Cycle 5');
  expect(within(dialog).queryByRole('region', { name: /route/ })).not.toBeInTheDocument();
});
