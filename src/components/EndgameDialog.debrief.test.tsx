import { beforeEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import EndgameDialog from './EndgameDialog';

const lifecycle = vi.hoisted(() => ({ begin: vi.fn(), close: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({ beginSessionDebrief: lifecycle.begin, closeSession: lifecycle.close }));

beforeEach(() => {
  useSessionStore.getState().reset();
  lifecycle.begin.mockReset();
  lifecycle.close.mockReset();
});

const pursuitFailure = {
  type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 4,
  navigationRevision: 12, occurredAt: '2026-09-23T12:00:00.000Z',
};

function seatLiveGm(session: Record<string, unknown>) {
  const store = useSessionStore.getState();
  store.setIdentity({ id: 's1', ...session } as never, { uid: 'gm-1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm-1', name: 'Bridge', deviceLabel: 'Laptop' } as never);
}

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
  // #600: the route names the Ancient Jump Ring instead of the candidate letter.
  const route = within(dialog).getByRole('region', { name: 'Ancient Jump Ring route' });
  expect(within(route).getByRole('heading', { name: 'Your fleet' })).toBeVisible();
  expect(within(route).getByRole('region', { name: 'Candidate requirements' })).toHaveTextContent('Paid crossing: met');
  expect(within(route).getByRole('region', { name: 'Candidate requirements' })).toHaveTextContent('Ring repaired: unmet');
  expect(within(route).getByRole('region', { name: 'Candidate path' })).toHaveTextContent('Ring passage — crossed — Aegis // fuel spent 2');
  expect(within(route).getByRole('region', { name: 'Server rolls' })).toHaveTextContent('Passage — success // face 4');
  expect(within(route).getByRole('region', { name: 'Candidate losses' })).toHaveTextContent('Dione — Left behind');
  expect(within(route).getByRole('region', { name: 'Recorded facilitator calls' })).toHaveTextContent('Ring sabotage ruling (Cycle 5)');
});

it('#600 names the Deep Nebula route for a Nebula debrief', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief', debriefSnapshot: {
    ...candidateDebrief,
    outcome: { ...candidateDebrief.outcome, candidateCode: 'O' },
    candidate: { code: 'O', groups: [{ requirements: [], rolls: [], losses: [], humanCalls: [],
      path: [{ action: 'nebula-jump', result: 'reached', shipId: 'aegis', fuelSpent: 4 }] }] },
  } } as never);
  render(<main><EndgameDialog /></main>);

  const dialog = screen.getByRole('dialog', { name: 'Endgame evaluation' });
  expect(within(dialog).getByRole('region', { name: 'Deep Nebula route' })).toHaveTextContent('DEEP NEBULA');
  expect(dialog).not.toHaveTextContent('CANDIDATE // O');
});

it('says no facilitator calls were recorded when a fleet has none (#681)', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief', debriefSnapshot: {
    ...candidateDebrief,
    candidate: { ...candidateDebrief.candidate, groups: [{ ...candidateDebrief.candidate.groups[0], humanCalls: [] }] },
  } } as never);
  render(<main><EndgameDialog /></main>);

  expect(screen.getByRole('region', { name: 'Recorded facilitator calls' }))
    .toHaveTextContent('No facilitator calls were recorded for this fleet.');
});

// 613-A-parity: each ship's Deep Nebula die is rolled in the open, so a crew's
// debrief explains the face it reads; the scouting bonus stays unexplained by number.
it('explains what each open Deep Nebula die did in the crew\'s debrief', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief', debriefSnapshot: {
    ...candidateDebrief,
    outcome: { ...candidateDebrief.outcome, candidateCode: 'O' },
    candidate: { code: 'O', groups: [{ requirements: [], losses: [], humanCalls: [],
      rolls: [{ id: 'aegis', result: 'success' }, { id: 'aegis-die', face: 5, result: 'success' }],
      path: [{ action: 'nebula-jump', result: 'reached', shipId: 'aegis', fuelSpent: 4 }] }] },
  } } as never);
  render(<main><EndgameDialog /></main>);

  const rolls = within(screen.getByRole('region', { name: 'Deep Nebula route' })).getByRole('region', { name: 'Server rolls' });
  expect(rolls).toHaveTextContent('Aegis die — success // face 5');
  expect(rolls).toHaveTextContent('Each ship rolled one die in the open. The die plus the fleet\u2019s hidden Nebula preparation ' +
    '(1 for each scouting mission flown into the nebula), and under Home rules 1 for each ship already lost there, ' +
    'decided whether it reached New Eden.');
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

it('E1.2 lets a live GM freeze the server failure into debrief once and reports the committed result', async () => {
  const user = userEvent.setup();
  lifecycle.begin.mockResolvedValue({ phase: 'debrief', committed: false, cycle: 4, result: 'failure' });
  seatLiveGm({ phase: 'failure', gameOutcome: pursuitFailure });
  render(<main><EndgameDialog /></main>);

  const freeze = screen.getByRole('button', { name: 'Freeze failure into debrief' });
  await user.click(freeze);
  expect(lifecycle.begin).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('status')).toHaveTextContent('The failure debrief is frozen.');
});

it('E1.2 tells a member who acts next and offers no lifecycle control', () => {
  const store = useSessionStore.getState();
  store.setIdentity({ id: 's1', phase: 'failure', gameOutcome: pursuitFailure } as never,
    { uid: 'crew', sessionId: 's1', role: 'player' } as never);
  render(<main><EndgameDialog /></main>);

  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' }))
    .toHaveTextContent('Next actor // A live facilitator freezes the failure into a debrief.');
  expect(screen.queryByRole('button', { name: /Freeze failure|Close session/ })).not.toBeInTheDocument();
});

it('E1.2 keeps the control available and explains a refused lifecycle request', async () => {
  const user = userEvent.setup();
  lifecycle.begin.mockRejectedValue(new Error('permission-denied'));
  seatLiveGm({ phase: 'failure', gameOutcome: pursuitFailure });
  render(<main><EndgameDialog /></main>);

  await user.click(screen.getByRole('button', { name: 'Freeze failure into debrief' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The server did not commit this debrief action.');
  expect(screen.getByRole('button', { name: 'Freeze failure into debrief' })).toBeEnabled();
});

const finalCycleDebrief = {
  type: 'session-debrief', version: 1, source: 'final-cycle', result: 'completed', cause: 'final-cycle',
  cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
};

it('E2.1 lets a live GM close the reviewed debrief and reports the server closure', async () => {
  const user = userEvent.setup();
  lifecycle.close.mockResolvedValue({ phase: 'closed', committed: true, cycle: 6, result: 'completed' });
  seatLiveGm({ phase: 'debrief', debriefSnapshot: finalCycleDebrief });
  render(<main><EndgameDialog /></main>);

  await user.click(screen.getByRole('button', { name: 'Close session' }));
  expect(lifecycle.close).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('status')).toHaveTextContent('The frozen debrief is now closed.');
});

it('E2.1 offers members no close control and shows the retained result after closure', () => {
  const store = useSessionStore.getState();
  store.setIdentity({ id: 's1', phase: 'debrief', debriefSnapshot: finalCycleDebrief } as never,
    { uid: 'crew', sessionId: 's1', role: 'player' } as never);
  const { unmount } = render(<main><EndgameDialog /></main>);
  expect(screen.getByRole('dialog', { name: 'Endgame evaluation' }))
    .toHaveTextContent('Next actor // A live facilitator closes the session after the committed debrief is reviewed.');
  expect(screen.queryByRole('button', { name: 'Close session' })).not.toBeInTheDocument();
  unmount();

  store.setSession({ id: 's1', phase: 'closed', debriefSnapshot: finalCycleDebrief } as never);
  render(<main><EndgameDialog /></main>);
  const dialog = screen.getByRole('dialog', { name: 'Endgame evaluation' });
  expect(dialog).toHaveTextContent('Session closed after Cycle 6 // The server-frozen result remains available to entitled readers.');
  expect(dialog).toHaveTextContent('Server result // Completed // Cycle 6');
  expect(screen.queryByRole('button', { name: /Close session|Freeze failure/ })).not.toBeInTheDocument();
});

it('E1.2 lets a live GM freeze a committed candidate success into debrief', async () => {
  const user = userEvent.setup();
  lifecycle.begin.mockResolvedValue({ phase: 'debrief', committed: true, cycle: 2, result: 'success' });
  seatLiveGm({ phase: 'success', gameOutcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete',
    candidateCode: 'P', cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z' } });
  render(<main><EndgameDialog /></main>);

  await user.click(screen.getByRole('button', { name: 'Freeze ending into debrief' }));
  expect(lifecycle.begin).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('status')).toHaveTextContent('The ending debrief is frozen.');
});

it('E1.1 withholds a tampered or malformed debrief from every reader', () => {
  useSessionStore.getState().setSession({ id: 's1', phase: 'debrief',
    debriefSnapshot: { ...candidateDebrief, gmNotes: 'private loyalty chart' } } as never);
  render(<main><EndgameDialog /></main>);

  const dialog = screen.getByRole('dialog', { name: 'Endgame evaluation' });
  expect(dialog).not.toHaveTextContent('Server result');
  expect(within(dialog).queryByRole('region', { name: /route/ })).not.toBeInTheDocument();
});

// #645: the facilitator's debrief names each part of a split fleet by its ships, never
// by its internal group id ("Group Fleet 1").
it('names each part in the facilitator\'s candidate debrief by its ships, not its group id', () => {
  const group = candidateDebrief.candidate.groups[0]!;
  seatLiveGm({ phase: 'debrief', activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' },
    debriefSnapshot: { ...candidateDebrief, candidate: { code: 'N', groups: [
      { ...group, groupId: 'fleet-1' }, { ...group, groupId: 'fleet-2' }] } } });
  render(<main><EndgameDialog /></main>);

  const route = within(screen.getByRole('dialog', { name: 'Endgame evaluation' }))
    .getByRole('region', { name: 'Ancient Jump Ring route' });
  expect(within(route).getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent))
    .toEqual(['Part with AEGIS and Dione', 'Part with Shepherd']);
  expect(route).not.toHaveTextContent(/fleet[- ]\d/i);
});
