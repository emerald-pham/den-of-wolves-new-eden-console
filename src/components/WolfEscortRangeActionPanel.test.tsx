import { act, render as renderBase, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { WolfAttackMemberView } from '@/types/game';
const mocks = vi.hoisted(() => ({ subscribe: vi.fn(), fighterRead: vi.fn(), fighterCommit: vi.fn(), enrichedRead: vi.fn(), enrichedCommit: vi.fn() }));
vi.mock('@/lib/firestore', () => ({ subscribeWolfAttackMemberView: mocks.subscribe }));
vi.mock('@/lib/sessionService', () => ({ getWolfFighterRangeActionChoice: mocks.fighterRead, commitWolfFighterRangeActionChoice: mocks.fighterCommit,
  getAegisEnrichedWarheadChoice: mocks.enrichedRead, commitAegisEnrichedWarheadChoice: mocks.enrichedCommit }));
import { wolfEscortRangeAction, type WolfEscortChoiceView } from '@/lib/wolfEscortRangeService';
import WolfEscortRangeActionPanel from './WolfEscortRangeActionPanel';
import WolfFighterRangeActionPanel from './WolfFighterRangeActionPanel';
import AegisEnrichedWarheadPanel from './AegisEnrichedWarheadPanel';
const member: WolfAttackMemberView = { type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-2',
  turn: 2, revision: 8, status: 'declared', phase: 'active', currentStep: 'medium-range', range: 'medium',
  deadlineAt: '2099-01-01T12:00:00Z', serverTime: '2099-01-01T12:00:00Z', visibility: 'members',
  redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'], results: [] };
const common = { sessionId: 's1', attackId: 'attack-2', turn: 2, revision: 8, range: 'medium-range',
  choiceStatus: 'pending', launched: true, targets: [{ instanceId: 'contact-1', label: 'Wolf contact 1', targetNumber: 1 }] };
let publish: (view: WolfAttackMemberView | null) => void;
let transport: InMemoryCommandTransport;
function render(ui: ReactElement) {
  const commands = createCommandClient(transport);
  return renderBase(ui, { wrapper: ({ children }: { children: ReactNode }) =>
    <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider> });
}
let escortView: unknown;
/** The in-memory server answers the escort read with the current view and commits each choice with its receipt. */
function escortServer(callable: string, payload: Readonly<Record<string, unknown>>) {
  if (callable === 'getWolfEscortRangeActionChoice') return escortView;
  const choices = payload.actions ?? payload.fighterIndexes ?? payload.targetContactIds;
  return { type: 'wolf-escort-range-action-choice', status: 'committed', sessionId: payload.sessionId,
    requestId: payload.requestId, attackId: 'attack-2', turn: payload.expectedTurn,
    revision: (payload.expectedRevision as number) + 1, range: payload.range, sourceId: payload.sourceId,
    choiceStatus: 'pending-resolution', actionCount: (choices as unknown[]).length };
}
const commits = () => transport.calls.filter((call) => call.callable === 'commitWolfEscortRangeActionChoice');
function renderEscort(sourceId: 'maliades' | 'pdf-escort-fighter-wing') {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <WolfEscortRangeActionPanel sourceId={sourceId} range="medium-range" />
  </CommandClientContext.Provider>);
}
beforeEach(() => {
  useSessionStore.getState().reset();
  transport = createInMemoryCommandTransport(escortServer);
  mocks.subscribe.mockReset().mockImplementation((_session, callback) => { publish = callback; return vi.fn(); });
});
function connect(roleId: 'dione-engineer' | 'refinery-124-pdf-colonel') {
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '', currentTurn: 2,
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'u1', holderUid: 'u1', revision: 0 } },
  }, { uid: 'u1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: null,
    assignedRoleId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-1', joinedAt: '' });
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
}
it('mounts the actual PDF fighter presenter and commits a pass only for a fresh current attack', async () => {
  connect('refinery-124-pdf-colonel');
  const view = { ...common, type: 'wolf-fighter-range-action-view', wingId: 'pdf-escort-fighter-wing',
    wingLabel: 'P.D.F. Escort Fighter Wing', fighters: [{ fighterIndex: 0 }] };
  escortView = view;
  renderEscort('pdf-escort-fighter-wing');
  act(() => publish(member));
  await userEvent.click(await screen.findByRole('button', { name: 'Pass Medium Range' }));
  await waitFor(() => expect(commits()).toEqual([{ callable: 'commitWolfEscortRangeActionChoice', payload: {
    sessionId: 's1', requestId: expect.any(String), sourceId: 'pdf-escort-fighter-wing', range: 'medium-range',
    expectedTurn: 2, expectedRevision: 8, actions: [] } }]));
  act(() => useSessionStore.setState({ connection: 'offline', sessionSnapshotFreshness: 'cache' }));
  expect(screen.queryByRole('button', { name: 'Pass Medium Range' })).not.toBeInTheDocument();
});
it('mounts the actual Maliades presenter and withdraws it after custody changes', async () => {
  connect('dione-engineer');
  escortView = { ...common, type: 'dione-maliades-range-action-view', damage: 2, destroyed: false };
  renderEscort('maliades');
  act(() => publish(member));
  expect(await screen.findByText('Maliades // damage 2 of 3')).toBeVisible();
  act(() => {
    const state = useSessionStore.getState();
    state.setSession({ ...state.session!, shuttleControl: { maliades: { ...state.session!.shuttleControl!.maliades!, holderUid: 'u2', revision: 1 } } });
  });
  expect(screen.queryByRole('button', { name: 'Pass Maliades Medium Range' })).not.toBeInTheDocument();
  expect(commits()).toEqual([]);
});

it('shows normalised copy instead of the server text when the escort choice cannot be read', async () => {
  connect('dione-engineer');
  transport.handle(() => {
    throw Object.assign(new Error('attack-2 revision 8 != 9 for maliades holder u1'), { code: 'functions/failed-precondition' });
  });
  render(<WolfEscortRangeActionPanel sourceId="maliades" range="medium-range" />);
  act(() => publish(member));

  expect(await screen.findByRole('status'))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
  expect(screen.queryByText(/revision 8/)).not.toBeInTheDocument();
});

it('keeps a launched AEGIS wing view mounted through the asynchronous read and choice render', async () => {
  connect('dione-engineer');
  const state = useSessionStore.getState();
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  const view = { ...common, type: 'wolf-fighter-range-action-view', wingId: 'fighter-wing-alpha', wingLabel: 'Fighter Wing Alpha', fighters: [{ fighterIndex: 0 }] };
  mocks.fighterRead.mockResolvedValue(view);
  mocks.fighterCommit.mockResolvedValue({ status: 'committed' });
  render(<WolfFighterRangeActionPanel sourceId="fighter-wing-alpha" range="medium-range" />);
  act(() => publish(member));
  await userEvent.click(await screen.findByRole('button', { name: 'Pass Medium Range' }));
  expect(mocks.fighterCommit).toHaveBeenCalledWith(2, 8, 'medium-range', 'fighter-wing-alpha', []);
});

it('keeps the attack-start enriched choice mounted and commits its explicit pass once', async () => {
  connect('dione-engineer');
  const state = useSessionStore.getState();
  state.setMe({ ...state.me!, assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer' });
  mocks.enrichedRead.mockResolvedValue({ type: 'aegis-enriched-warhead-view', sessionId: 's1', attackId: 'attack-2', turn: 2, revision: 8,
    choiceStatus: 'pending', eligible: true, oreCost: 5 });
  mocks.enrichedCommit.mockResolvedValue({ status: 'committed' });
  render(<AegisEnrichedWarheadPanel />);
  act(() => publish({ ...member, currentStep: 'targeting', range: null }));
  await userEvent.click(await screen.findByRole('button', { name: 'Pass enriched warheads' }));
  expect(mocks.enrichedCommit).toHaveBeenCalledWith(2, 8, 'pass');
});

it('shows normalised copy instead of the server text when the escort choice is rejected', async () => {
  connect('dione-engineer');
  escortView = { ...common, type: 'dione-maliades-range-action-view', damage: 2, destroyed: false };
  let rejected = false;
  transport.handle((callable, payload) => {
    if (callable === 'commitWolfEscortRangeActionChoice') {
      rejected = true;
      throw Object.assign(new Error('raw server detail: revision 8 != 9'), { code: 'functions/permission-denied' });
    }
    // Hold the refresh after the rejection so the panel keeps showing the rejection notice.
    return rejected ? new Promise(() => undefined) : escortServer(callable, payload);
  });
  renderEscort('maliades');
  act(() => publish(member));
  await userEvent.click(await screen.findByRole('button', { name: 'Pass Maliades Medium Range' }));

  expect(await screen.findByText('This command is not available to the current station.')).toBeVisible();
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('does not report the escort choice as committed when the same choice is already being sent (C3)', async () => {
  connect('dione-engineer');
  const view = { ...common, type: 'dione-maliades-range-action-view', damage: 2, destroyed: false };
  escortView = view;
  let reads = 0;
  // The earlier send never answers; hold the refresh after the click so the panel keeps its notice.
  transport.handle((callable, payload) => callable === 'commitWolfEscortRangeActionChoice' || reads++ > 0
    ? new Promise(() => undefined) : escortServer(callable, payload));
  const commands = createCommandClient(transport);
  void commands.send(wolfEscortRangeAction(view as unknown as WolfEscortChoiceView, 'maliades', []));
  renderBase(<CommandClientContext.Provider value={commands}>
    <WolfEscortRangeActionPanel sourceId="maliades" range="medium-range" />
  </CommandClientContext.Provider>);
  act(() => publish(member));

  await userEvent.click(await screen.findByRole('button', { name: 'Pass Maliades Medium Range' }));

  expect(await screen.findByText('This command is already being sent. Wait for its result.')).toBeVisible();
  expect(commits()).toHaveLength(1);
});
