import { beforeEach, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import EndgameDialog from './EndgameDialog';

beforeEach(() => useSessionStore.getState().reset());

it('announces the server-reported pursuit failure and restores the review control', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    id: 's1', phase: 'failure',
    gameOutcome: {
      type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 4,
      navigationRevision: 12, occurredAt: '2026-09-23T12:00:00.000Z',
    },
  } as never);
  render(<main><button type="button">Continue route</button><EndgameDialog /></main>);

  const dialog = screen.getByRole('dialog', { name: 'Endgame evaluation' });
  expect(dialog).toHaveAccessibleDescription(/server-reported endgame state/i);
  expect(dialog).toHaveTextContent('Pursuit reached 10 in Cycle 4');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Endgame evaluation' }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' }));
  await user.keyboard('{Escape}');

  expect(screen.queryByRole('dialog', { name: 'Endgame evaluation' })).not.toBeInTheDocument();
  const review = screen.getByRole('button', { name: 'Review endgame evaluation' });
  expect(review).toHaveFocus();
  await user.click(review);
  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' })).toBeVisible();
});

it('announces the committed candidate ending a member reads from its own session', () => {
  useSessionStore.getState().setSession({
    id: 's1', phase: 'success',
    gameOutcome: {
      type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
      cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z',
    },
  } as never);
  render(<main><EndgameDialog /></main>);

  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' })).toHaveTextContent(
    'New Eden Station came online in Cycle 2 // Endgame evaluation active. Gameplay controls are frozen.',
  );
});

it('uses the existing generic status when no authoritative outcome explains the terminal phase', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief' } as never);
  render(<main><EndgameDialog /></main>);

  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' })).toHaveTextContent(
    'Final cycle complete // Endgame evaluation in progress. Gameplay controls are frozen.',
  );
});

it('does not announce an endgame before a terminal session phase', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'active' } as never);
  render(<EndgameDialog />);

  expect(screen.queryByRole('dialog', { name: 'Endgame evaluation' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review endgame evaluation' })).not.toBeInTheDocument();
});

it('announces a server-committed Deep Nebula arrival at New Eden', () => {
  useSessionStore.getState().setSession({
    id: 's1', phase: 'success',
    gameOutcome: {
      type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'O', cycle: 4,
      occurredAt: '2026-12-01T20:00:00.000Z',
    },
  } as never);
  render(<main><EndgameDialog /></main>);

  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' })).toHaveTextContent(
    'New Eden reached through the Deep Nebula in Cycle 4 // Gameplay controls are frozen.',
  );
});

it('F1 announces total fleet loss only from the committed failure phase, never from a loss label on live play', () => {
  const loss = {
    type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 3,
    occurredAt: '2026-12-01T12:00:00.000Z',
  };
  // Every ship reads as destroyed and a loss label is present, but the server
  // has not committed a terminal phase: the client must not show GAME OVER.
  useSessionStore.getState().setSession({
    id: 's1', phase: 'active', gameOutcome: loss,
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } },
  } as never);
  const { rerender } = render(<main><EndgameDialog /></main>);
  expect(screen.queryByRole('dialog', { name: 'Endgame evaluation' })).not.toBeInTheDocument();
  expect(screen.queryByText(/all full fleet ships lost/i)).not.toBeInTheDocument();

  useSessionStore.getState().setSession({ id: 's1', phase: 'failure', gameOutcome: loss } as never);
  rerender(<main><EndgameDialog /></main>);
  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' })).toHaveTextContent(
    'All full fleet ships lost in Cycle 3 // Survivors, escape pods, and small craft remain available for endgame evaluation. Gameplay controls are frozen.',
  );
});
