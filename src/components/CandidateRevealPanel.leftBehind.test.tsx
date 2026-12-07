import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import CandidateRevealPanel from './CandidateRevealPanel';

// #583: a crew left behind by the Ring is told privately, once, with a route back to Roles.
vi.mock('./CandidatePreparationPanel', () => ({ default: () => null }));

const session = { id: 's1', phase: 'active' as const, currentTurn: 7,
  currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 3,
    candidateReveals: [{ code: 'N' as const, title: 'Ancient Jump Ring' }] } };
const crew = (outcome?: 'left-behind' | 'crossed') => ({ uid: 'captain', sessionId: 's1', role: 'player' as const,
  fleetGroupId: 'fleet-1', ...(outcome ? { candidateDisposition: { code: 'N' as const, outcome, cycle: 6 } } : {}) });
const show = (player: ReturnType<typeof crew>) => render(<MemoryRouter>
  <CandidateRevealPanel session={session} player={player} sessionSnapshotFreshness="server" />
</MemoryRouter>);

beforeEach(() => { localStorage.clear(); });

it('tells a left-behind crew once, privately, what happened and what to do next, with a route to Roles', () => {
  show(crew('left-behind'));

  const notice = screen.getByRole('region', { name: 'Left behind at the Ancient Jump Ring' });
  expect(notice).toHaveTextContent(/your ship stayed behind/i);
  expect(notice).toHaveTextContent('Ask the facilitator what your crew does next.');
  expect(within(notice).getByRole('link', { name: 'Return to Roles' })).toHaveAttribute('href', '/roles');
  expect(screen.getAllByRole('region', { name: 'Left behind at the Ancient Jump Ring' })).toHaveLength(1);
});

it('shows nothing about being left behind to a crew that crossed or has no Ring result', () => {
  show(crew('crossed'));
  expect(screen.queryByRole('region', { name: 'Left behind at the Ancient Jump Ring' })).not.toBeInTheDocument();
  expect(screen.queryByText(/stayed behind/i)).not.toBeInTheDocument();
});

it('keeps an acknowledged message from returning after a retry or reconnect', async () => {
  const user = userEvent.setup();
  const first = show(crew('left-behind'));
  await user.click(screen.getByRole('button', { name: 'Acknowledge' }));
  expect(screen.queryByRole('region', { name: 'Left behind at the Ancient Jump Ring' })).not.toBeInTheDocument();
  first.unmount();

  show(crew('left-behind'));
  expect(screen.queryByRole('region', { name: 'Left behind at the Ancient Jump Ring' })).not.toBeInTheDocument();
});

// #645 N3, characterization (base-versus-fixed): an ended role sees no part's candidates, but its own
// left-behind result is about them, not the part, so the notice still shows. This passes on the fix and
// pins the `return leftBehind` branch of the ended-role check against a regression to `return null`.
it.each([
  ['the Wolf Commander', { replacementRoleId: 'wolf-commander' as const, replacementStatus: null }],
  ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' as const }],
])('still tells a left-behind member who is now %s, without the part\'s candidates', (_state, fields) => {
  render(<MemoryRouter>
    <CandidateRevealPanel session={session} player={{ ...crew('left-behind'), ...fields }} sessionSnapshotFreshness="server" />
  </MemoryRouter>);

  expect(screen.getByRole('region', { name: 'Left behind at the Ancient Jump Ring' })).toHaveTextContent(/your ship stayed behind/i);
  expect(screen.getAllByRole('region')).toHaveLength(1);
});
