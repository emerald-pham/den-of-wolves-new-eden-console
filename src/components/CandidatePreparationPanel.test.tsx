import { beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import CandidatePreparationPanel from './CandidatePreparationPanel';
import type { CandidatePathView } from '@/lib/candidateService';
import { useSessionStore } from '@/store/useSessionStore';

const service = vi.hoisted(() => ({ read: vi.fn(), execute: vi.fn(), create: vi.fn(), recover: vi.fn(), grant: vi.fn(), edition: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: service.grant }));
vi.mock('@/lib/candidateService', () => ({ readCandidateWorkspace: service.read, executeCandidateAttempt: service.execute,
  createCandidateAttempt: service.create, recoverCandidateAttempt: service.recover,
  selectCandidateEdition: service.edition }));
// #620 release 1: the client reads no Station (P) candidate data, so every
// fixture is a Ring path in the client's own shape.
const path = (code: 'N', edition: 'home' | 'deluxe' = 'home'): CandidatePathView => ({ code, coordinate: '6798',
  title: 'Ancient Jump Ring', blockers: ['Contribute 10 materials.'], nextActor: 'Each ship crew chooses its next action.',
  materials: 0, materialsRequired: edition === 'deluxe' ? 15 : 10, researchCount: 0, researchRequired: 5, shuttleCommitted: false,
  repaired: false, sabotaged: false, completed: false, canSabotage: false,
  researchChoices: [{ id: 'reactor', name: 'Reactor' }], engineeringShuttles: [],
  ships: [{ shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '' }],
});
it('gives each Ring research choice a 44px checkbox activation target', async () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/components/CandidatePreparationPanel.css', 'utf8');
  document.head.append(style);
  try {
    render(<CandidatePreparationPanel />);
    const checkbox = await screen.findByRole('checkbox', { name: 'Reactor' });
    const label = checkbox.closest('label');
    expect(label).not.toBeNull();
    expect(Number.parseFloat(getComputedStyle(label!).minHeight)).toBeGreaterThanOrEqual(44);
  } finally { style.remove(); }
});
beforeEach(() => {
  vi.clearAllMocks(); service.recover.mockReturnValue(undefined);
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6, revision: 0,
    edition: 'home', editionLocked: false, paths: [path('N')] });
  service.edition.mockResolvedValue({ status: 'committed', edition: 'deluxe', revision: 1 });
  service.create.mockImplementation(choice => ({ sessionId: 's1', requestId: 'same-request', expectedRevision: 0, ...choice }));
  service.execute.mockResolvedValue({ status: 'committed', type: 'candidate-action-result', requestId: 'same-request',
    summary: 'Ring materials committed.' });
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6 } as never,
    me: { uid: 'u1', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server' });
});
// #620: replaces the retired "three distinct costs" test, whose third cost was
// the Station's (P) charge capacity; the Ring cost, next actor and no-leak
// claims are kept here.
it('explains the Ring costs and next actor through connected operations without hidden values', async () => {
  render(<CandidatePreparationPanel />);
  expect(await screen.findByRole('heading', { name: 'Ancient Jump Ring' })).toBeInTheDocument();
  expect(screen.getByText(/10 materials.*Engineering Shuttle.*five.*four crosses/i)).toBeInTheDocument();
  expect(screen.getByText(/Next actor \/\/ Each ship crew chooses its next action/)).toBeInTheDocument();
  expect(screen.queryByText(/scout bonus|hidden modifier|wolf roster/i)).not.toBeInTheDocument();
});
it('labels Home as the default and gives the GM a pre-outcome Deluxe alternative selector', async () => {
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6,
    shipFleetGroupIds: { aegis: 'fleet-1' } } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', claimedAt: '2026-10-05T12:00:00.000Z' } as never });
  render(<CandidatePreparationPanel />);
  const edition = await screen.findByRole('combobox', { name: 'Candidate edition' });
  expect(edition).toHaveValue('home');
  expect(edition).toBeEnabled();
  expect(screen.getByRole('option', { name: 'Home (default)' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Deluxe (alternative)' })).toBeInTheDocument();
  const user = userEvent.setup();
  await user.selectOptions(edition, 'deluxe');
  await waitFor(() => expect(service.edition).toHaveBeenCalledWith('fleet-1', 'deluxe', 0));
});
it('keeps the selected edition visible and locked to the GM after any fleet group starts N or O', async () => {
  service.read.mockResolvedValueOnce({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6, revision: 3,
    edition: 'deluxe', editionLocked: true, paths: [path('N')] });
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6,
    shipFleetGroupIds: { aegis: 'fleet-1', shepherd: 'fleet-2' } } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', claimedAt: '2026-10-05T12:00:00.000Z' } as never });
  render(<CandidatePreparationPanel />);
  const edition = await screen.findByRole('combobox', { name: 'Candidate edition' });
  expect(edition).toHaveValue('deluxe');
  expect(edition).toBeDisabled();
});
it('shows the selected N/O edition to players without exposing edition selection', async () => {
  render(<CandidatePreparationPanel />);
  expect(await screen.findByText(/N\/O rules.*Home.*default/i)).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Candidate edition' })).not.toBeInTheDocument();
});
it('renders Deluxe far-side sabotage without importing the Home-only Wolf-stop claim', async () => {
  const ring = path('N', 'deluxe');
  ring.repaired = true; ring.canSabotage = true;
  ring.nextActor = 'Each ship chooses passage; the GM may choose far-side sabotage.';
  service.read.mockResolvedValueOnce({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 2, edition: 'deluxe', editionLocked: true, paths: [ring] });
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6 } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', claimedAt: '2026-10-05T12:00:00.000Z' } as never });
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  expect(screen.getByText(/15 materials.*Engineering Shuttle.*five distinct fully completed Endeavour technologies.*five fuel from each ship/i)).toBeInTheDocument();
  expect(screen.getByText(/facilitator may choose far-side sabotage after a paid crossing/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Sabotage Ring from the far side' })).toBeInTheDocument();
  expect(screen.queryByText(/stop.*Wolf fleet|Wolf pursuit through the Ring/i)).not.toBeInTheDocument();
});
it('offers safe Cycle 6 planning encouragement without revealing the private GM decision', async () => {
  render(<CandidatePreparationPanel />);
  expect(await screen.findByText(/Cycle 6.*agree.*New Eden plan/i)).toBeInTheDocument();
  expect(screen.queryByText(/GM.*plan.*missing|GM.*plan.*complete/i)).not.toBeInTheDocument();
});
it('sends the actual selected ship material choice and shows its committed receipt', async () => {
  const user = userEvent.setup(); render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  await user.click(screen.getByRole('button', { name: /Contribute.*materials/i }));
  await waitFor(() => expect(service.execute).toHaveBeenCalledWith(expect.objectContaining({
    action: 'contribute-materials', shipId: 'aegis', amount: 1, requestId: 'same-request',
  })));
  expect(await screen.findByRole('status')).toHaveTextContent('Ring materials committed.');
});
it('retains one exact attempt after transport interruption and makes retry explicit', async () => {
  service.execute.mockRejectedValueOnce(new Error('Connection interrupted.'));
  const user = userEvent.setup(); render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  await user.click(screen.getByRole('button', { name: /Contribute.*materials/i }));
  const retry = await screen.findByRole('button', { name: 'Retry original candidate request' });
  await user.click(retry);
  expect(service.execute.mock.calls[0]?.[0]).toBe(service.execute.mock.calls[1]?.[0]);
});
it('clears stale group presentation and disables mutations when live authority disappears', async () => {
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  useSessionStore.setState({ sessionSnapshotFreshness: 'cache', connection: 'connecting' });
  await waitFor(() => expect(screen.queryByRole('button', { name: /Contribute.*materials/i })).not.toBeInTheDocument());
  expect(screen.getByText(/Reconnect.*candidate/i)).toBeInTheDocument();
});
// #620: replaces the retired Station (P) charge-capacity version of this test with the Ring readout.
it('refreshes current blockers when another actor commits a server session update', async () => {
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  const updated = path('N'); Object.assign(updated, { materials: 7, blockers: ['Contribute 3 materials.'] });
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 4, edition: 'home', editionLocked: false, paths: [updated] });
  act(() => useSessionStore.setState(state => ({ session: { ...state.session!, updatedAt: '2026-10-05T13:00:00.000Z' } })));
  expect(await screen.findByText(/7\/10 materials/)).toBeInTheDocument();
  expect(screen.getByText('Contribute 3 materials.')).toBeInTheDocument();
});
it('lets the GM explicitly enable the ordinary scoped ship grant before vessel candidate actions', async () => {
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6, shipFleetGroupIds: { aegis: 'fleet-1' } } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', claimedAt: '2026-10-05T12:00:00.000Z' } as never });
  const user = userEvent.setup(); render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  expect(screen.getByRole('button', { name: 'Contribute Ring materials' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Enable facilitator candidate ship control' }));
  expect(service.grant).toHaveBeenCalledWith('aegis', true, {
    shipId: 'aegis', sessionId: 's1', uid: 'gm', instanceId: 'instance1', claimedAt: '2026-10-05T12:00:00.000Z' });
});


it('explains the permanent Engineering Shuttle cost and why it cannot operate after Ring contribution', async () => {
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  expect(screen.getByText(/permanently consumes.*Engineering Shuttle.*cannot.*launch.*mission/i)).toBeInTheDocument();
});

it.each(['lobby', 'casting', 'briefing'] as const)(
  'waits for a started candidate cycle during normal %s instead of querying on setup snapshots', async phase => {
    useSessionStore.setState(state => ({ session: { ...state.session!, phase, currentTurn: 0 },
      me: { ...state.me!, uid: 'gm', role: 'gm' },
      gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', name: 'GM', deviceLabel: 'Laptop',
        claimedAt: '2026-10-05T12:00:00.000Z' } }));
    render(<CandidatePreparationPanel />);
    for (let update = 1; update <= 6; update += 1) {
      await act(async () => useSessionStore.setState(state => ({ session: { ...state.session!, updatedAt: String(update) } })));
    }
    expect(service.read).not.toHaveBeenCalled();
    expect(service.recover).not.toHaveBeenCalled();
    expect(screen.getByText(/Awaiting the facilitator's start.*candidate operations.*Cycle 1/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Refresh candidate operations' })).toBeDisabled();
  },
);

it('begins candidate reads after the same original GM receives the real positive-cycle state', async () => {
  useSessionStore.setState(state => ({ session: { ...state.session!, phase: 'casting', currentTurn: 0 },
    me: { ...state.me!, uid: 'gm', role: 'gm' },
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', name: 'GM', deviceLabel: 'Laptop',
      claimedAt: '2026-10-05T12:00:00.000Z' } }));
  render(<CandidatePreparationPanel />);
  expect(service.read).not.toHaveBeenCalled();
  await act(async () => useSessionStore.setState(state => ({ session: { ...state.session!, phase: 'active', currentTurn: 1 } })));
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  expect(service.read).toHaveBeenCalledTimes(1);
  expect(useSessionStore.getState().me?.uid).toBe('gm');
  expect(screen.queryByText(/Awaiting the facilitator's start/)).not.toBeInTheDocument();
});

it('keeps source-valid terminal candidate reads and exact receipt recovery while withholding new choices', async () => {
  const pending = { sessionId: 's1', requestId: 'original', expectedRevision: 0, expectedGroupId: 'fleet-1',
    code: 'N', coordinate: '6798', action: 'ring-passage', shipId: 'aegis' };
  service.recover.mockReturnValue(pending);
  useSessionStore.setState(state => ({ session: { ...state.session!, phase: 'debrief' } }));
  const user = userEvent.setup();
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  expect(service.read).toHaveBeenCalledWith('fleet-1');
  expect(screen.getByText(/Game ended.*original candidate results remain available/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Commit chosen research' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Contribute Ring materials/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Retry original candidate request' }));
  expect(service.execute).toHaveBeenCalledWith(pending);
});

it('cannot restore private candidate calculations from a late read after positive-cycle authority disappears', async () => {
  let resolveRead!: (value: unknown) => void;
  const deferred = new Promise(resolve => { resolveRead = resolve; });
  service.read.mockReturnValue(deferred);
  useSessionStore.setState(state => ({ me: { ...state.me!, uid: 'gm', role: 'gm' },
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', name: 'GM', deviceLabel: 'Laptop',
      claimedAt: '2026-10-05T12:00:00.000Z' } }));
  render(<CandidatePreparationPanel />);
  expect(service.read).toHaveBeenCalledTimes(1);
  await act(async () => useSessionStore.setState(state => ({ session: { ...state.session!, phase: 'casting', currentTurn: 0 } })));
  await act(async () => {
    resolveRead({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6, revision: 1,
      edition: 'home', editionLocked: false,
      paths: [path('N')], privateCalculations: [{ requestId: 'private-old', code: 'N', result: 'old-private-result', calculation: { total: 123 } }] });
    await deferred;
  });
  expect(service.read).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/old-private-result/)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Ancient Jump Ring' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Refresh candidate operations' })).toBeDisabled();
});
it('says what the N/O rules edition changes, including the Nebula, and when it locks (#586)', async () => {
  render(<CandidatePreparationPanel />);
  const selector = await screen.findByLabelText('N/O rules edition');
  expect(selector).toHaveTextContent(
    'Sets the Ring repair needs and the Deep Nebula reach mark: Home 9 with each earlier loss adding 1, Deluxe 8 with no loss bonus. Locks once Ring work or a Nebula long jump begins anywhere in the fleet.');
});
it('L2.3 replaces the pre-disconnect contribution readout with the current server workspace on reconnect', async () => {
  const partial = path('N'); partial.materials = 6;
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 1, edition: 'home', editionLocked: true, paths: [partial] });
  render(<CandidatePreparationPanel />);
  expect(await screen.findByText(/6\/10 materials \/\/ 0\/5 research/)).toBeInTheDocument();

  act(() => useSessionStore.setState({ sessionSnapshotFreshness: 'cache', connection: 'connecting' }));
  await waitFor(() => expect(screen.queryByText(/6\/10 materials/)).not.toBeInTheDocument());
  const repaired = path('N'); Object.assign(repaired, { materials: 10, researchCount: 5, shuttleCommitted: true, repaired: true,
    blockers: [] });
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 4, edition: 'home', editionLocked: true, paths: [repaired] });
  const readsBeforeReconnect = service.read.mock.calls.length;
  act(() => useSessionStore.setState({ sessionSnapshotFreshness: 'server', connection: 'live' }));

  expect(await screen.findByText(/10\/10 materials \/\/ 5\/5 research \/\/ Engineering Shuttle committed \/\/ Ring repaired/))
    .toBeInTheDocument();
  expect(service.read.mock.calls.length).toBeGreaterThan(readsBeforeReconnect);
  expect(screen.queryByText(/6\/10 materials/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Contribute.*materials/i })).not.toBeInTheDocument();
  expect(service.execute).not.toHaveBeenCalled();
});
// Risk review 5, D5-1: the member variant of the #602 test. A member's live
// session carries the server's per-part cursor, which the research write now
// moves; the panel re-reads on that, not on updatedAt.
it('refreshes current blockers for a member when the server moves the per-part cursor', async () => {
  useSessionStore.setState(state => ({ session: { ...state.session!, memberSessionCursor: 'a'.repeat(64),
    updatedAt: '2026-10-05T12:00:00.000Z' } }));
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  const updated = path('N'); Object.assign(updated, { researchCount: 1, blockers: ['Contribute 4 research.'] });
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 4, edition: 'home', editionLocked: false, paths: [updated] });
  act(() => useSessionStore.setState(state => ({ session: { ...state.session!, memberSessionCursor: 'b'.repeat(64),
    updatedAt: '2026-10-05T13:00:00.000Z' } })));
  expect(await screen.findByText('Contribute 4 research.')).toBeInTheDocument();
});

// #645: the facilitator picks a part of a split fleet by its ships, never by its group id.
it('names each fleet group the GM can prepare for by its ships, not its group id', async () => {
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' } } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', claimedAt: '2026-10-05T12:00:00.000Z' } as never });
  render(<CandidatePreparationPanel />);
  const group = await screen.findByRole('combobox', { name: 'Fleet group' });
  expect([...(group as HTMLSelectElement).options].map((option) => option.textContent))
    .toEqual(['Part with AEGIS and Dione', 'Part with Shepherd']);
  expect([...(group as HTMLSelectElement).options].map((option) => option.value)).toEqual(['fleet-1', 'fleet-2']);
});
// #645 raw values: a candidate path ship with no summary reads its result in words, never its server code.
it('reads each candidate ship result without a summary in words, never its code', async () => {
  const ring = path('N');
  ring.ships = [
    { shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '' },
    { shipId: 'dione', result: 'lost', fuelCost: 5, canAct: false, blocker: '' },
    { shipId: 'icebreaker', result: 'crossed', fuelCost: 5, canAct: false, blocker: '' },
    { shipId: 'shepherd', result: 'reached', fuelCost: 5, canAct: false, blocker: '' },
    { shipId: 'quellon', result: 'activated', fuelCost: 5, canAct: false, blocker: '' },
    { shipId: 'capybara', result: 'some-future-code', fuelCost: 5, canAct: false, blocker: '' },
  ];
  service.read.mockResolvedValueOnce({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 0, edition: 'home', editionLocked: false, paths: [ring] });
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  const rows = [...document.querySelectorAll('ul.candidate-preparation__ships li')].map(row => row.textContent);
  expect(rows).toEqual([
    'AEGIS // Awaiting a choice',
    'Dione // Lost',
    'Icebreaker // Crossed the Ring',
    'Shepherd // Reached safety',
    // #589 F1: 'activated' was a Station result; the Ring path never sends it, so it reads as recorded.
    'Quellon // Result recorded',
    'Capybara // Result recorded',
  ]);
});
// The rules line is shown to players too, so it names the facilitator, not the GM (player copy lexicon).
it('names the facilitator, never the GM, in the Ring rules players read', async () => {
  render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  expect(screen.getByText(/the facilitator may choose far-side sabotage after a paid crossing/i)).toBeInTheDocument();
  expect(screen.queryByText(/\bGM\b/)).not.toBeInTheDocument();
});
// #645 raw values: the facilitator's scoped vessel control names each ship by its printed name, keeps the id
// as the chosen value, and says "facilitator", not "GM".
it('names the facilitator candidate vessels by their printed names, keeping each id as its value', async () => {
  const ring = path('N');
  ring.ships = [
    { shipId: 'aegis', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '' },
    { shipId: 'refinery-124', result: 'awaiting-choice', fuelCost: 5, canAct: true, blocker: '' },
  ];
  service.read.mockResolvedValueOnce({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 0, edition: 'home', editionLocked: false, paths: [ring] });
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6,
    shipFleetGroupIds: { aegis: 'fleet-1', 'refinery-124': 'fleet-1' } } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'instance1', uid: 'gm', sessionId: 's1', claimedAt: '2026-10-05T12:00:00.000Z' } as never });
  const user = userEvent.setup(); render(<CandidatePreparationPanel />);
  await screen.findByRole('heading', { name: 'Ancient Jump Ring' });
  const vessel = screen.getByRole('combobox', { name: 'Facilitator candidate vessel' });
  expect([...(vessel as HTMLSelectElement).options].map(option => [option.value, option.textContent]))
    .toEqual([['aegis', 'AEGIS'], ['refinery-124', 'Refinery 124']]);
  await user.click(screen.getByRole('button', { name: 'Enable facilitator candidate ship control' }));
  expect(await screen.findByText('Facilitator vessel control enabled // AEGIS.')).toBeInTheDocument();
});
it('tells a player before the start that the facilitator starts candidate operations, never the GM', async () => {
  useSessionStore.setState(state => ({ session: { ...state.session!, phase: 'briefing', currentTurn: 0 } }));
  render(<CandidatePreparationPanel />);
  const lines = await screen.findAllByText("Awaiting the facilitator's start // candidate operations open from Cycle 1.");
  expect(lines[0]).toBeVisible();
  expect(screen.queryByText(/\bGM\b/)).not.toBeInTheDocument();
});

// #645 (0.6.1): the edition lock reads in the lexicon's words, never "fleet group".
it('says the N/O rules edition locks once that work begins anywhere in the fleet', async () => {
  render(<CandidatePreparationPanel />);
  const selector = await screen.findByLabelText('N/O rules edition');
  expect(selector).toHaveTextContent('Locks once Ring work or a Nebula long jump begins anywhere in the fleet.');
  expect(selector.textContent).not.toMatch(/fleet group/i);
});
