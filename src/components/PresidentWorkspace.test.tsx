import { act, render as renderBase, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it } from 'vitest';
import PresidentWorkspace from './PresidentWorkspace';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';

let transport: InMemoryCommandTransport;

function render(ui: ReactElement) {
  const commands = createCommandClient(transport);
  return renderBase(ui, { wrapper: ({ children }: { children: ReactNode }) =>
    <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider> });
}

function sent(callable: string): readonly Readonly<Record<string, unknown>>[] {
  return transport.calls.filter((call) => call.callable === callable).map((call) => call.payload);
}

beforeEach(() => {
  // The server answers with the new workspace or ledger state, which carries no request id.
  transport = createInMemoryCommandTransport(() => ({ revision: 9 }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Session', joinCode: '123456', phase: 'active', ownerUid: 'u1',
    createdAt: '', updatedAt: '', currentTurn: 2,
    presidentWorkspace: { revision: 1, entries: [{ id: 'one', kind: 'crisis',
      text: 'Accept the negotiated settlement.', cycle: 2, recordedAt: '2026-09-21T21:00:00.000Z' }] },
    politicalCapital: { revision: 1, balance: 1, entries: [{ id: 'capital-one', action: 'gain',
      amount: 1, balanceAfter: 1, crisisId: 'crisis-0', crisisRevision: 3,
      crisisTitle: 'Earlier crisis', cycle: 1, recordedAt: '2026-09-21T20:00:00.000Z' }] },
    resolvedCrisisOutcome: { crisisId: 'crisis-1', revision: 4, title: 'Approaching vessel' },
    activeVesselIds: ['dione', 'shepherd'], shipUnrest: { dione: 0, shepherd: 3 },
    turnPhase: { turn: 2, teamPhaseEndsAt: '2026-10-04T10:00:00Z', openAirspaceEndsAt: '2026-10-04T10:20:00Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true } },
    turnState: { currentTurn: 2, maxTurn: 6, phase: 'coordination', phaseRevision: 2,
      startedAt: '2026-10-04T10:00:00Z', endsAt: '2026-10-04T10:20:00Z' },
  }, { uid: 'u1', sessionId: 's1', displayName: 'President', role: 'player', seatId: null,
    activeConsoleRoleId: 'dione-president', joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('shows the server balance and authorizes one exact gain or spend', async () => {
  const user = userEvent.setup();
  render(<PresidentWorkspace writable />);
  expect(screen.getByText('Resolved crises grant political capital automatically when the ledger has room. Other mechanical effects resolve through their dedicated controls.')).toBeVisible();
  expect(screen.getByLabelText('Political capital balance')).toHaveTextContent('1 / 8');
  expect(screen.getByText('Resolved crisis // Approaching vessel')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Claim 1 legacy award' }));
  expect(sent('updatePoliticalCapital')).toEqual([expect.objectContaining({ action: 'gain', crisisId: 'crisis-1' })]);
  expect(await screen.findByText('Political capital gained.')).toBeVisible();
});

it('records each selected action family while history waits for server projection', async () => {
  const user = userEvent.setup();
  render(<PresidentWorkspace writable />);
  await user.selectOptions(screen.getByLabelText('Action family'), 'visit');
  await user.type(screen.getByLabelText('Decision record'), 'Visit Shepherd during Team Time.');
  await user.click(screen.getByRole('button', { name: 'Record presidential visit' }));
  expect(sent('recordPresidentActionCommand')).toEqual([expect.objectContaining({ kind: 'visit',
    text: 'Visit Shepherd during Team Time.' })]);
  expect(await screen.findByText('Presidential visit recorded.')).toBeVisible();
  expect(screen.getByRole('list', { name: 'President action history' })).toHaveTextContent('Crisis decision // Cycle 2');
});

it('presents a no-confirmation Coordination visit for one active ship with unrest', async () => {
  const user = userEvent.setup();
  render(<PresidentWorkspace writable />);
  const visitSection = screen.getByRole('region', { name: 'Presidential visit' });
  expect(within(visitSection).getByRole('combobox', { name: 'Ship to visit' })).toHaveValue('shepherd');
  const action = within(visitSection).getByRole('button', { name: 'Spend 1 and reduce unrest' });
  expect(action).toBeEnabled();
  await user.click(action);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Visit committed'));
  expect(visitSection).toHaveTextContent('Coordination');
  expect(within(visitSection).queryByRole('dialog')).not.toBeInTheDocument();
  expect(visitSection).toBeVisible();
  expect(sent('recordPresidentialVisit')).toEqual([expect.objectContaining({ shipId: 'shepherd' })]);
});

// #681: the President reads this rule, so it names the facilitator, not the GM.
it('says the visit needs no extra facilitator confirmation', () => {
  render(<PresidentWorkspace writable />);
  expect(screen.getByRole('region', { name: 'Presidential visit' })).toHaveTextContent(
    'Spend 1 political capital to reduce one active ship\'s unrest by 1. No route, docking, or extra facilitator confirmation is required.');
});

it('keeps the Coordination visit unavailable during Team phase', () => {
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnState: { ...useSessionStore.getState().session!.turnState!, phase: 'team' },
    turnPhase: { ...useSessionStore.getState().session!.turnPhase!, airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
  }));
  render(<PresidentWorkspace writable />);
  expect(screen.getByRole('button', { name: 'Spend 1 and reduce unrest' })).toBeDisabled();
});

it('requires role write authority and a fresh live session', () => {
  act(() => useSessionStore.getState().setSessionSnapshotFreshness('cache'));
  render(<PresidentWorkspace writable={false} />);
  expect(screen.getByLabelText('Action family')).toBeDisabled();
  expect(screen.getByText(/active President authority and live connection required/i)).toBeVisible();
});

it('shows normalised copy instead of the server text when a President action is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('workspace revision 1 != 2 for uid u1'), { code: 'functions/failed-precondition' });
  });
  const user = userEvent.setup();
  render(<PresidentWorkspace writable />);
  await user.type(screen.getByLabelText('Decision record'), 'Conserve water.');
  await user.click(screen.getByRole('button', { name: /^Record / }));

  expect(await screen.findByText('The command could not be completed. Refresh the live state and try again.')).toBeVisible();
  expect(screen.queryByText(/workspace revision/)).not.toBeInTheDocument();
});
