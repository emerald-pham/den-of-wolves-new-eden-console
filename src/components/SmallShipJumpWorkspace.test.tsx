import { beforeEach, describe, expect, it } from 'vitest';
import { act, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import SmallShipJumpWorkspace from './SmallShipJumpWorkspace';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';

type Payload = Readonly<Record<string, unknown>>;
let transport: InMemoryCommandTransport;
let client: CommandClient;
let jumpReply: (payload: Payload) => unknown;
function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });
const jumps = () => transport.calls.filter((call) => call.callable === 'jumpSmallShip').map((call) => call.payload);
const charges = () => transport.calls.filter((call) => call.callable === 'runSmallShipMaintenance').map((call) => call.payload);

const session = {
  id: 'small-jump-workspace', name: 'Jump review', joinCode: '4821', phase: 'active', currentTurn: 4,
  createdAt: '2026-09-30T18:00:00.000Z', updatedAt: '2026-09-30T18:00:00.000Z',
  expansion: 'base', capybaraEnabled: true,
  turnPhase: {
    turn: 4, teamPhaseEndsAt: new Date(Date.now() + 60_000).toISOString(),
    openAirspaceEndsAt: new Date(Date.now() + 120_000).toISOString(),
    airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
  },
  smallShipStates: {
    gorgoneion: {
      id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 3, population: 1000, unrest: 0,
      cycle: { step: 0, revision: 8, results: {}, charges: ['jump-drive'], turn: 4 },
    },
  },
} as GameSession;

const projection = {
  viewer: 'captain', sessionId: session.id, smallShipId: 'gorgoneion', actorUid: 'captain-1',
  hostShipId: 'aegis', currentCoordinate: '0000', movementRevision: 2, dockingRevision: 3,
  cycleRevision: 8, currentTurn: 4, phase: 'coordination', charged: true, hostFuel: 5,
  knownDestinations: [
    { coordinate: '5143', length: 'short', fuelCost: 1 },
    { coordinate: '1413', length: 'short', fuelCost: 1 },
  ],
  arrivalCoordinates: ['0000'],
};

function installCaptain(overrides: Partial<Player> = {}) {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'captain-1', sessionId: session.id, displayName: 'Captain', role: 'player', seatId: null,
    replacementRoleId: 'gorgoneion-captain', replacementStatus: null, activeConsoleRoleId: null,
    joinedAt: '2026-01-01T00:00:00.000Z', ...overrides,
  } as Player);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

let workspaceProjection: Record<string, unknown>;

beforeEach(() => {
  workspaceProjection = projection;
  jumpReply = () => { throw new Error('No jump reply'); };
  // The in-memory server answers the workspace read with its projection, each jump with jumpReply,
  // and commits each Team Phase reactor charge.
  transport = createInMemoryCommandTransport((callable, payload) =>
    callable === 'getSmallShipJumpWorkspace' ? workspaceProjection
      : callable === 'runSmallShipMaintenance' ? { status: 'committed' } : jumpReply(payload));
  client = createCommandClient(transport);
  installCaptain();
});

describe('Small Ship Jump Drive workspace', () => {
  it('offers only server-projected known destinations and shows the host-fuel contract', async () => {
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    const destination = within(workspace).getByRole('combobox', { name: 'Known destination' });
    expect(within(destination).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Select a known destination',
      '5143 // short // 1 host fuel',
      '1413 // short // 1 host fuel',
    ]);
    expect(within(workspace).queryByText('9997')).not.toBeInTheDocument();
    expect(within(workspace).getByText(/host fuel is spent only after the server validates the route/i)).toBeInTheDocument();
    expect(within(workspace).getByText(/successful jump.*detaches/i)).toBeInTheDocument();
  });

  it('submits the current movement, docking, and charge revisions with a server-resolved destination', async () => {
    const user = userEvent.setup();
    jumpReply = (payload) => ({
      status: 'committed', sessionId: payload.sessionId, smallShipId: 'gorgoneion', requestId: payload.requestId,
      origin: '0000', destination: '5143', length: 'short', fuelCost: 1,
      remainingHostFuel: 4, movementRevision: 3, dockingRevision: 4, cycleRevision: 9,
    });
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));

    expect(jumps()).toEqual([{
      sessionId: session.id, smallShipId: 'gorgoneion', hostShipId: 'aegis', destination: '5143',
      expectedOrigin: '0000', expectedMovementRevision: 2, expectedDockingRevision: 3, expectedCycleRevision: 8,
      requestId: expect.stringMatching(/^[A-Za-z0-9_-]{1,128}$/),
    }]);
    expect(await within(workspace).findByText(/committed.*5143.*host fuel 4/i)).toBeInTheDocument();
  });

  it('exposes a Team Phase charge control and records its successful result', async () => {
    const user = userEvent.setup();
    workspaceProjection = {
      ...projection, phase: 'team', cycleStep: 4, cycleTurn: 4, cycleCharges: ['missile-array'], charged: false,
    };
    useSessionStore.getState().setSession({
      ...session,
      turnPhase: { ...session.turnPhase!, airspace: { state: 'restricted', tickerActive: false, pressAccess: false } },
      smallShipStates: { gorgoneion: { ...session.smallShipStates!.gorgoneion!,
        cycle: { step: 4, revision: 8, results: {}, charges: ['missile-array'], turn: 4 } } },
    } as GameSession);
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.click(within(workspace).getByRole('button', { name: 'Charge Jump Drive' }));
    await waitFor(() => expect(charges()).toEqual([{ sessionId: session.id, smallShipId: 'gorgoneion', action: 'reactor',
      expectedRevision: 8, requestId: expect.any(String), consoles: ['missile-array', 'jump-drive'] }]));
    expect(await within(workspace).findByText(/charge recorded for this cycle/i)).toBeInTheDocument();
  });

  it('keeps the same request identity when the first jump response is uncertain', async () => {
    const user = userEvent.setup();
    jumpReply = () => {
      throw Object.assign(new Error('connection result unavailable'), { code: 'functions/unavailable' });
    };
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));
    const retry = await within(workspace).findByRole('button', { name: 'Retry exact jump' });
    expect(within(workspace).queryByText(/connection result unavailable/)).not.toBeInTheDocument();
    jumpReply = (payload) => ({ status: 'replayed', sessionId: payload.sessionId, smallShipId: 'gorgoneion',
      requestId: payload.requestId, destination: '5143', remainingHostFuel: 4 });
    await user.click(retry);

    const attempts = jumps();
    expect(attempts).toHaveLength(2);
    expect(attempts[0]?.requestId).toBe(attempts[1]?.requestId);
    await waitFor(() => expect(within(workspace).getByText(/replayed.*5143/i)).toBeInTheDocument());
  });

  it('shows normalised copy instead of the server text when the jump is rejected', async () => {
    const user = userEvent.setup();
    jumpReply = () => {
      throw Object.assign(new Error('raw server detail: route 0000 -> 5143 unknown'), { code: 'functions/permission-denied' });
    };
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));

    expect(await within(workspace).findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
    expect(within(workspace).queryByText(/raw server detail/)).not.toBeInTheDocument();
  });
  it('offers no exact retry after a confirmed rejection, so a stale request is never resent without projection checks (C2)', async () => {
    const user = userEvent.setup();
    jumpReply = () => {
      throw Object.assign(new Error('raw server detail: movement rev 2 != 3'), { code: 'functions/failed-precondition' });
    };
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));

    expect(await within(workspace).findByRole('alert'))
      .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
    expect(within(workspace).queryByRole('button', { name: 'Retry exact jump' })).not.toBeInTheDocument();
    expect(within(workspace).queryByText(/result is uncertain/i)).not.toBeInTheDocument();
  });

  it('shows safe fallback copy, not the engine text, when an unexpected error without a code fails the charge (#523)', async () => {
    const user = userEvent.setup();
    workspaceProjection = {
      ...projection, phase: 'team', cycleStep: 4, cycleTurn: 4, cycleCharges: ['missile-array'], charged: false,
    };
    useSessionStore.getState().setSession({
      ...session,
      turnPhase: { ...session.turnPhase!, airspace: { state: 'restricted', tickerActive: false, pressAccess: false } },
      smallShipStates: { gorgoneion: { ...session.smallShipStates!.gorgoneion!,
        cycle: { step: 4, revision: 8, results: {}, charges: ['missile-array'], turn: 4 } } },
    } as GameSession);
    transport.handle((callable) => {
      if (callable === 'getSmallShipJumpWorkspace') return workspaceProjection;
      throw new TypeError("Cannot read properties of undefined (reading 'reactorSlots')");
    });
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.click(within(workspace).getByRole('button', { name: 'Charge Jump Drive' }));

    expect(await within(workspace).findByRole('alert'))
      .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
    expect(charges()).toHaveLength(1);
    expect(within(workspace).queryByText(/reactorSlots/)).not.toBeInTheDocument();
  });

  it('offers no exact retry when the client refuses to build the jump (C2)', async () => {
    const user = userEvent.setup();
    // The projection names a host the live craft state does not, so the builder refuses before sending.
    workspaceProjection = { ...projection, hostShipId: 'dione' };
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));

    expect(await within(workspace).findByRole('alert'))
      .toHaveTextContent('The small-craft Jump Drive projection changed. Refresh before departing.');
    expect(within(workspace).queryByRole('button', { name: 'Retry exact jump' })).not.toBeInTheDocument();
    expect(within(workspace).queryByText(/result is uncertain/i)).not.toBeInTheDocument();
    expect(jumps()).toEqual([]);
  });

  // A client guard's copy reaches the player word for word, so each one says what to do next.
  // #617 round 4: a small-craft jump closes with the Coordination window on the server clock
  // (#679), though the airspace stays lifted until the cycle advances. The console counts it on
  // the session's server-time floor and says why beside the control.
  it('closes the jump with the Coordination window on the server-time floor and says why (#617)', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    // This device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
    useSessionStore.getState().setSession({
      ...session,
      updatedAt: new Date(now + 90_000).toISOString(),
      turnPhase: {
        ...session.turnPhase!,
        teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
        openAirspaceEndsAt: new Date(now + 30_000).toISOString(),
      },
    });
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Known destination' }), '5143');
    expect(screen.getByRole('button', { name: 'Execute jump' })).toBeDisabled();
    expect(screen.getByText('Coordination window closed // Small-craft jumps are only available during Coordination Phase. Wait for the next cycle.')).toBeVisible();
    expect(jumps()).toEqual([]);
  });

  // #617 round 5 (review C-S2): the exact retry of an uncertain jump keeps its timing after the
  // window closes, so the Captain can still learn what the server recorded.
  it('still sends the exact retry of an uncertain jump after the Coordination window closes (#617)', async () => {
    const user = userEvent.setup();
    jumpReply = () => {
      throw Object.assign(new Error('connection result unavailable'), { code: 'functions/unavailable' });
    };
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));
    const retry = await within(workspace).findByRole('button', { name: 'Retry exact jump' });
    const now = Date.now();
    act(() => useSessionStore.getState().setSession({
      ...session,
      updatedAt: new Date(now + 90_000).toISOString(),
      turnPhase: { ...session.turnPhase!, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
        openAirspaceEndsAt: new Date(now + 30_000).toISOString() },
    }));
    jumpReply = (payload) => ({ status: 'replayed', sessionId: payload.sessionId, smallShipId: 'gorgoneion',
      requestId: payload.requestId, destination: '5143', remainingHostFuel: 4 });
    expect(retry).toBeEnabled();
    await user.click(retry);
    expect(jumps()).toHaveLength(2);
  });

  // #617 round 5 (review C-N4): the server refuses a small-craft jump during any hold of the shared
  // clock, so the console closes it too and says why.
  it('closes the jump while the shared clock is held and says why (#617)', async () => {
    const user = userEvent.setup();
    useSessionStore.getState().setSession({
      ...session,
      turnPhase: { ...session.turnPhase!, timerPause: {
        window: 'open', remainingMs: 60_000, pausedAt: new Date(Date.now() - 1_000).toISOString(),
      } },
    } as GameSession);
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Known destination' }), '5143');
    const execute = screen.getByRole('button', { name: 'Execute jump' });
    expect(execute).toBeDisabled();
    expect(execute).toHaveAccessibleDescription(/Coordination clock paused \/\/ Small-craft jumps wait until the facilitator resumes the clock\./);
  });

  it('tells a player whose Captain replacement is still pending how to reach the Jump Drive (#540)', async () => {
    installCaptain({ replacementStatus: 'awaiting-re-role' });
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    expect(await within(workspace).findByRole('alert')).toHaveTextContent(
      'Only the current small-craft Captain can use this Jump Drive. Return to Roles to check your station, or ask a facilitator to assign it.',
    );
  });

  it('tells a Capybara small-craft Captain in a session without base small-craft Capybara controls whom to ask (#540)', async () => {
    useSessionStore.getState().setSession({ ...session, expansion: 'capybara' } as GameSession);
    render(<SmallShipJumpWorkspace smallShipId="capybara-small" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    expect(await within(workspace).findByRole('alert')).toHaveTextContent(
      'This session’s Capybara mode has no small-craft Capybara controls. Ask a facilitator to check the session setup.',
    );
  });

  it('tells the Captain to refresh when the projected charge selection cannot be sent (#540)', async () => {
    const user = userEvent.setup();
    // An empty console id in the projection makes the charge request one the client refuses to send.
    workspaceProjection = {
      ...projection, phase: 'team', cycleStep: 4, cycleTurn: 4, cycleCharges: [''], charged: false,
    };
    useSessionStore.getState().setSession({
      ...session,
      turnPhase: { ...session.turnPhase!, airspace: { state: 'restricted', tickerActive: false, pressAccess: false } },
    } as GameSession);
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);

    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.click(await within(workspace).findByRole('button', { name: 'Charge Jump Drive' }));

    expect(await within(workspace).findByRole('alert')).toHaveTextContent(
      'The small-craft Jump Drive charge selection could not be read. Refresh the console, then charge again.',
    );
    expect(charges()).toEqual([]);
  });
});

// #679 round 13: the server now pauses a small-craft jump for a pursuit emergency. A small craft has
// no pursuit and no emergency jump of its own, so its jump is an ordinary crew action: the console
// closes it with the server's line, and the exact retry of an uncertain jump stays open.
describe('Small Ship Jump Drive workspace during a pursuit emergency (#679)', () => {
  it('closes the jump with the fleet pause reason', async () => {
    const user = userEvent.setup();
    useSessionStore.getState().setSession({ ...session, ...pursuitEmergencyPause(4) });
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Known destination' }), '5143');
    const execute = screen.getByRole('button', { name: 'Execute jump' });
    expect(execute).toBeDisabled();
    // The jump keeps its effect help; the pause line joins it.
    expect(execute).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
    expect(screen.getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
    await user.click(execute);
    expect(jumps()).toEqual([]);
  });

  it('keeps the exact retry of an uncertain jump open', async () => {
    const user = userEvent.setup();
    jumpReply = () => {
      throw Object.assign(new Error('connection result unavailable'), { code: 'functions/unavailable' });
    };
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await user.selectOptions(within(workspace).getByRole('combobox', { name: 'Known destination' }), '5143');
    await user.click(within(workspace).getByRole('button', { name: 'Execute jump' }));
    const retry = await within(workspace).findByRole('button', { name: 'Retry exact jump' });
    act(() => useSessionStore.getState().setSession({ ...session, ...pursuitEmergencyPause(4) }));
    jumpReply = (payload) => ({ status: 'replayed', sessionId: payload.sessionId, smallShipId: 'gorgoneion',
      requestId: payload.requestId, destination: '5143', remainingHostFuel: 4 });
    expect(retry).toBeEnabled();
    await user.click(retry);
    expect(jumps()).toHaveLength(2);
    expect(jumps()[1]?.requestId).toBe(jumps()[0]?.requestId);
  });
});

// #682: after a reload the store restores the session from cache but not the connection, so the
// workspace mounts while the session is not live and the command client refuses its read.
const PROJECTION_WAITING = 'Waiting for the live session. The movement projection loads once the fleet link returns.';
const workspaceReads = () => transport.calls.filter((call) => call.callable === 'getSmallShipJumpWorkspace');

function goLive() {
  act(() => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });
}

describe('Small Ship Jump Drive workspace across a reload or reconnect (#682)', () => {
  it('waits for the live session after a reload, then reads the projection with no route change', async () => {
    useSessionStore.getState().setConnection('offline');
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });

    expect(within(workspace).getByText(PROJECTION_WAITING)).toBeVisible();
    expect(within(workspace).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(workspace).queryByText('Loading current server movement projection…')).not.toBeInTheDocument();
    expect(workspaceReads()).toHaveLength(0);

    goLive();

    expect(await within(workspace).findByRole('combobox', { name: 'Known destination' })).toBeVisible();
    expect(workspaceReads()).toHaveLength(1);
    expect(within(workspace).getByRole('button', { name: 'Refresh movement projection' })).toBeEnabled();
    expect(within(workspace).queryByText(PROJECTION_WAITING)).not.toBeInTheDocument();
  });

  it('closes Refresh while reconnecting and reads the projection again once the session is live', async () => {
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await within(workspace).findByRole('combobox', { name: 'Known destination' });
    expect(workspaceReads()).toHaveLength(1);

    act(() => {
      useSessionStore.getState().setConnection('connecting');
      useSessionStore.getState().setSessionSnapshotFreshness('cache');
    });

    expect(within(workspace).getByText(PROJECTION_WAITING)).toBeVisible();
    expect(within(workspace).getByRole('button', { name: 'Refresh movement projection' })).toBeDisabled();
    expect(workspaceReads()).toHaveLength(1);

    goLive();

    await waitFor(() => expect(workspaceReads()).toHaveLength(2));
    expect(within(workspace).getByRole('button', { name: 'Refresh movement projection' })).toBeEnabled();
    expect(within(workspace).queryByText(PROJECTION_WAITING)).not.toBeInTheDocument();
  });

  it('offers Refresh after a refused read while live, before any projection has loaded', async () => {
    const user = userEvent.setup();
    let refused = false;
    transport = createInMemoryCommandTransport((callable) => {
      if (callable !== 'getSmallShipJumpWorkspace') throw new Error(`No reply for ${callable}`);
      if (!refused) {
        refused = true;
        throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
      }
      return workspaceProjection;
    });
    client = createCommandClient(transport);
    render(<SmallShipJumpWorkspace smallShipId="gorgoneion" />);
    const workspace = await screen.findByRole('region', { name: 'Small-craft Jump Drive workspace' });
    await within(workspace).findByRole('alert');
    expect(within(workspace).queryByRole('combobox', { name: 'Known destination' })).not.toBeInTheDocument();

    await user.click(within(workspace).getByRole('button', { name: 'Refresh movement projection' }));

    expect(await within(workspace).findByRole('combobox', { name: 'Known destination' })).toBeVisible();
    expect(workspaceReads()).toHaveLength(2);
    expect(within(workspace).queryByRole('alert')).not.toBeInTheDocument();
  });
});
