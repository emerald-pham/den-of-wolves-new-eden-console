import { act, fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import type * as MissionSupportServiceModule from '@/lib/gorgoneionMissionSupportService';

// The private Firestore listener and server-document confirmation stay outside the command transport.
const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  onProjection: undefined as ((projection: unknown) => void) | undefined,
}));

vi.mock('@/lib/gorgoneionMissionSupportService', async (importOriginal) => ({
  ...(await importOriginal<typeof MissionSupportServiceModule>()),
  confirmGorgoneionMissionSupportProjection: mocks.confirm,
  hasCurrentGorgoneionMissionSupportAuthority: () => true,
  subscribeGorgoneionMissionSupportProjection: mocks.subscribe,
}));

import GorgoneionMissionSupportWorkspace from './GorgoneionMissionSupportWorkspace';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';

let transport: InMemoryCommandTransport;
const render = (ui: ReactElement) => renderUi(
  <CommandClientContext.Provider value={createCommandClient(transport)}>{ui}</CommandClientContext.Provider>,
);
const callsTo = (callable: string) => transport.calls.filter((call) => call.callable === callable);

const projection = {
  sessionId: 's1', actorUid: 'captain', hostShipId: 'aegis', dockingRevision: 2,
  dealtCount: 0, cardIds: ['Q♣', 'A♥', '5♦', 'K♥', '4♥'],
};

function installSession(): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'captain', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: null,
    assignedRoleId: 'admiral', replacementRoleId: 'gorgoneion-captain',
    replacementStatus: null, activeConsoleRoleId: null, joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'active', activeVesselIds: ['aegis'],
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2,
        population: 1_000, unrest: 0,
        cycle: {
          step: 0, revision: 1, results: {}, charges: [], turn: 1,
          chargingSkipped: false, startedAt: '',
        },
      },
    },
  } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  // The in-memory server offers the projection and commits each apply for its request.
  transport = createInMemoryCommandTransport((callable, payload) => callable === 'getGorgoneionMissionSupportProjection'
    ? { status: 'available', ...projection }
    : { status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, cardCount: 5 });
  mocks.confirm.mockReset().mockImplementation(async (loaded: unknown) => loaded);
  mocks.unsubscribe.mockReset();
  mocks.subscribe.mockReset().mockImplementation((_sessionId, _actorUid, onProjection) => {
    mocks.onProjection = onProjection;
    return mocks.unsubscribe;
  });
  installSession();
});

afterEach(() => vi.unstubAllGlobals());

it('loads a current private projection and removes its faces when the server invalidates it', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  expect(await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' })).toBeVisible();
  expect(callsTo('getGorgoneionMissionSupportProjection')).toEqual([
    { callable: 'getGorgoneionMissionSupportProjection', payload: { sessionId: 's1' } },
  ]);
  expect(mocks.confirm).toHaveBeenCalledWith(projection);
  expect(mocks.subscribe).toHaveBeenCalledWith('s1', 'captain', expect.any(Function));

  act(() => mocks.onProjection?.(null));
  await waitFor(() => expect(within(panel).queryByRole('group', { name: 'Card 1 — Queen of clubs' }))
    .not.toBeInTheDocument());
  expect(mocks.unsubscribe).toHaveBeenCalled();
});

it('submits the exact source-order partition and clears the one-use workspace after commit', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  const ace = within(panel).getByRole('group', { name: 'Card 2 — Ace of hearts' });
  fireEvent.click(within(ace).getByLabelText('Move to bottom'));
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));

  await waitFor(() => expect(callsTo('applyGorgoneionMissionSupport')).toEqual([{
    callable: 'applyGorgoneionMissionSupport', payload: {
      sessionId: 's1', requestId: expect.any(String), actorUid: 'captain', hostShipId: 'aegis',
      dockingRevision: 2, dealtCount: 0, cardIds: projection.cardIds,
      topCardIds: ['Q♣', '5♦', 'K♥', '4♥'], bottomCardIds: ['A♥'],
    },
  }]));
  await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent(/cannot be repeated/i));
  expect(within(panel).queryByRole('group', { name: 'Card 2 — Ace of hearts' })).not.toBeInTheDocument();
});

it('does not contact the callable before active gameplay and a current docked Captain snapshot', () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'casting',
  });
  render(<GorgoneionMissionSupportWorkspace />);
  expect(screen.getByRole('status')).toHaveTextContent(/unavailable/i);
  expect(transport.calls).toEqual([]);
  expect(mocks.subscribe).not.toHaveBeenCalled();
});

it('shows static copy instead of the server text when the projection read is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: deck cursor 3'), { code: 'functions/failed-precondition' });
  });
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });

  await waitFor(() => expect(within(panel).getByRole('status'))
    .toHaveTextContent('Mission support has already been used or is not available for the current docking. It cannot be repeated.'));
  expect(within(panel).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('clears the inspected cards with static copy when the server refuses the apply', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: belongs to another player'), { code: 'functions/permission-denied' });
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));

  await waitFor(() => expect(within(panel).getByRole('status'))
    .toHaveTextContent('The server no longer authorizes this projection. The inspected cards were cleared.'));
  expect(within(panel).queryByRole('group', { name: 'Card 1 — Queen of clubs' })).not.toBeInTheDocument();
  expect(within(panel).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('shows normalised copy, not exact-retry copy, when the server confirms it rejected the apply (C2)', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: dealt count 1'), { code: 'functions/failed-precondition' });
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));

  await waitFor(() => expect(within(panel).getByRole('status'))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.'));
  expect(within(panel).queryByText(/reuse its request receipt/i)).not.toBeInTheDocument();
});

it('offers no exact retry when the client refuses to build the apply (C2)', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  // The panel accepts an absent console role, but the builder requires an explicit null.
  act(() => {
    const state = useSessionStore.getState();
    const me: Record<string, unknown> = { ...state.me! };
    delete me.activeConsoleRoleId;
    state.setMe(me as unknown as NonNullable<typeof state.me>);
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));

  await waitFor(() => expect(within(panel).getByRole('status'))
    .toHaveTextContent('Only the current Gorgoneion Captain may inspect mission support.'));
  expect(within(panel).queryByText(/reuse its request receipt/i)).not.toBeInTheDocument();
  expect(callsTo('applyGorgoneionMissionSupport')).toEqual([]);
});

// #679 round 13: the server now pauses the mission-support apply for a pursuit emergency. The
// projection stays readable, the apply closes with the server's line beside it, and the exact
// retry of an uncertain apply (the unchanged partition, which reuses its request) stays open.
const pauseFleet = () => act(() => useSessionStore.getState().setSession({
  ...useSessionStore.getState().session!, ...pursuitEmergencyPause(1),
}));

it('closes the mission-support apply with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  pauseFleet();
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  const apply = within(panel).getByRole('button', { name: 'Apply deck support' });
  expect(apply).toBeDisabled();
  // The apply keeps its effect help; the pause line joins it.
  expect(apply).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  fireEvent.click(apply);
  expect(callsTo('applyGorgoneionMissionSupport')).toEqual([]);
});

it('keeps the exact retry of an uncertain mission-support apply open while a pursuit emergency holds the fleet (#679)', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));
  await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent(/reuse its request receipt/i));

  pauseFleet();
  transport.handle((_callable, payload) => ({
    status: 'replayed', sessionId: payload.sessionId, requestId: payload.requestId, cardCount: 5,
  }));
  const apply = within(panel).getByRole('button', { name: 'Apply deck support' });
  expect(apply).toBeEnabled();
  fireEvent.click(apply);
  await waitFor(() => expect(callsTo('applyGorgoneionMissionSupport')).toHaveLength(2));
  const [first, second] = callsTo('applyGorgoneionMissionSupport');
  expect(second?.payload).toEqual(first?.payload);
});

// #679 round 14 (review R13-N3): only an unknown outcome keeps the apply open during the pause.
// After a confirmed refusal the server would refuse the same partition again, so it closes.
it('closes the same partition after a confirmed refusal while a pursuit emergency holds the fleet (#679)', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/failed-precondition' });
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));
  await waitFor(() => expect(callsTo('applyGorgoneionMissionSupport')).toHaveLength(1));
  await waitFor(() => expect(within(panel).getByRole('button', { name: 'Apply deck support' })).toBeEnabled());

  pauseFleet();
  const apply = within(panel).getByRole('button', { name: 'Apply deck support' });
  expect(apply).toBeDisabled();
  expect(apply).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  fireEvent.click(apply);
  expect(callsTo('applyGorgoneionMissionSupport')).toHaveLength(1);
});

it('closes a changed partition after an uncertain apply while a pursuit emergency holds the fleet (#679)', async () => {
  render(<GorgoneionMissionSupportWorkspace />);
  const panel = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  await within(panel).findByRole('group', { name: 'Card 1 — Queen of clubs' });
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Apply deck support' }));
  await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent(/reuse its request receipt/i));

  pauseFleet();
  // A different partition is a new request, which the server refuses while the fleet is paused.
  fireEvent.click(within(within(panel).getByRole('group', { name: 'Card 2 — Ace of hearts' })).getByLabelText('Move to bottom'));
  const apply = within(panel).getByRole('button', { name: 'Apply deck support' });
  expect(apply).toBeDisabled();
  // The apply keeps its effect help; the pause line joins it.
  expect(apply).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  fireEvent.click(apply);
  expect(callsTo('applyGorgoneionMissionSupport')).toHaveLength(1);
});
