import { beforeEach, describe, expect, it } from 'vitest';
import { act, render as renderUi, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import NebulaJumpPanel from './NebulaJumpPanel';

type Payload = Readonly<Record<string, unknown>>;
let transport: InMemoryCommandTransport;
let client: CommandClient;
let attemptReply: (payload: Payload) => unknown;
let workspace: Record<string, unknown>;

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });
const attempts = () => transport.calls.filter((call) => call.callable === 'attemptNebulaJump').map((call) => call.payload);

const session = {
  id: 'nebula-session', name: 'Nebula review', joinCode: '4821', phase: 'active', currentTurn: 4,
  createdAt: '2026-12-01T18:00:00.000Z', updatedAt: '2026-12-01T18:00:00.000Z',
  turnPhase: {
    turn: 4, teamPhaseEndsAt: new Date(Date.now() + 60_000).toISOString(),
    openAirspaceEndsAt: new Date(Date.now() + 120_000).toISOString(),
    airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
  },
  currentGroupCandidateReveals: {
    groupId: 'fleet-1', revision: 3, candidateReveals: [{ code: 'O', title: 'Deep Nebula' }],
  },
} as unknown as GameSession;

const admiral = {
  uid: 'admiral-1', sessionId: session.id, displayName: 'Admiral', role: 'player', seatId: 'admiral',
  assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1',
  joinedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Player;

function install(player: Player = admiral, current: GameSession = session) {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(current, player);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

function awaitingWorkspace() {
  return {
    type: 'nebula-jump-workspace', sessionId: session.id, groupId: 'fleet-1', cycle: 4, coordinate: '0408',
    ships: [
      { shipId: 'aegis', status: 'awaiting', canAttempt: true, fuelCost: 6, revision: 2 },
      { shipId: 'dione', status: 'awaiting', canAttempt: true, fuelCost: 8, revision: 5 },
    ],
  };
}

function lostReply(payload: Payload) {
  return {
    status: 'committed', sessionId: session.id, requestId: payload.requestId, shipId: 'aegis', outcome: 'lost',
    fuelSpent: 6, remainingFuel: 4, cycle: 4,
    summary: 'Long jump committed. The ship was lost within the Deep Nebula.',
    actorUid: 'admiral-1', actorRoleId: 'admiral', vesselId: 'aegis', turn: 4, phase: 'active', revision: 3,
    idempotencyKey: payload.requestId, auditId: `nebula-jump-${String(payload.requestId)}`,
  };
}

beforeEach(() => {
  workspace = awaitingWorkspace();
  attemptReply = () => { throw new Error('No attempt reply'); };
  transport = createInMemoryCommandTransport((callable, payload) =>
    callable === 'getNebulaJumpWorkspace' ? workspace : attemptReply(payload));
  client = createCommandClient(transport);
  install();
});

describe('Deep Nebula long-jump panel', () => {
  it('lets the crew attempt its own ship\'s long jump and shows only the committed outcome', async () => {
    attemptReply = lostReply;
    render(<NebulaJumpPanel />);

    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });
    expect(within(panel).getByText(/DIONE/)).toBeInTheDocument();
    expect(within(panel).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(panel).getByRole('button', { name: 'Attempt AEGIS long jump // 6 fuel' }));

    expect(attempts()).toEqual([{ sessionId: session.id, shipId: 'aegis', expectedRevision: 2, requestId: expect.any(String) }]);
    expect(await within(panel).findByRole('status')).toHaveTextContent('AEGIS was lost in the Deep Nebula // 6 fuel spent.');
    expect(panel).not.toHaveTextContent(/modifier|threshold|total/i);
  });

  it('retries an attempt whose result was lost in transit with the same request', async () => {
    let first = true;
    attemptReply = (payload) => {
      if (first) {
        first = false;
        throw Object.assign(new Error('connection result unavailable'), { code: 'functions/unavailable' });
      }
      return { ...lostReply(payload), status: 'replayed' };
    };
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Attempt AEGIS long jump // 6 fuel' }));

    const retry = await within(panel).findByRole('button', { name: 'Retry the same AEGIS long jump' });
    await userEvent.click(retry);

    const [sent, resent] = attempts();
    expect(resent).toEqual(sent);
    expect(await within(panel).findByRole('status')).toHaveTextContent('AEGIS was lost in the Deep Nebula // 6 fuel spent.');
  });

  it('recovers each ship\'s committed result after reconnect without offering another attempt', async () => {
    workspace = {
      ...awaitingWorkspace(),
      ships: [
        { shipId: 'aegis', status: 'reached', canAttempt: false, blocker: 'Original result retained.',
          result: { outcome: 'reached', fuelSpent: 6, cycle: 4 } },
        { shipId: 'dione', status: 'lost', canAttempt: false, blocker: 'Original result retained.',
          result: { outcome: 'lost', fuelSpent: 8, cycle: 4 } },
      ],
    };
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });

    expect(await within(panel).findByText('AEGIS reached New Eden in Cycle 4 // 6 fuel spent.')).toBeInTheDocument();
    expect(within(panel).getByText('DIONE was lost in the Deep Nebula in Cycle 4 // 8 fuel spent.')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Attempt/ })).not.toBeInTheDocument();
  });

  it('stays hidden from a fleet group that has not discovered the Deep Nebula', () => {
    install(admiral, { ...session, currentGroupCandidateReveals: {
      groupId: 'fleet-1', revision: 3, candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
    } } as unknown as GameSession);
    render(<NebulaJumpPanel />);
    expect(screen.queryByRole('region', { name: 'Deep Nebula long jump' })).not.toBeInTheDocument();
    expect(transport.calls).toEqual([]);
  });

  it.each([
    ['home', 'Home rules // each ship rolls one die in the open. The die plus the fleet\u2019s Nebula preparation, plus 1 for each ship already lost here, must make 9 or more to reach New Eden. Otherwise the ship and its people are lost.'],
    ['deluxe', 'Deluxe rules // each ship rolls one die in the open. The die plus the fleet\u2019s Nebula preparation must make 8 or more to reach New Eden; earlier losses add nothing. Otherwise the ship and its people are lost.'],
  ])('names the %s edition\'s reach-New-Eden mark to the crew (#586)', async (edition, line) => {
    workspace = { ...awaitingWorkspace(), edition };
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });

    expect(await within(panel).findByText(line)).toBeInTheDocument();
    expect(panel).not.toHaveTextContent(/modifier|threshold|total/i);
  });

  // 613-A-parity: at the table each ship rolls its die in the open; only the
  // scouting bonus is the facilitator's secret.
  it('tells the crew its own die face and what the roll did, never the hidden bonus', async () => {
    attemptReply = (payload) => ({ ...lostReply(payload), face: 2 });
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Attempt AEGIS long jump // 6 fuel' }));

    expect(await within(panel).findByRole('status')).toHaveTextContent(
      'AEGIS rolled 2 and was lost in the Deep Nebula // 6 fuel spent. ' +
      'The die plus the hidden Nebula preparation and earlier losses fell short of 9.');
    expect(panel).not.toHaveTextContent(/modifier|threshold|total/i);
  });

  it('shows every ship of the fleet the faces rolled in the open, with what each roll did', async () => {
    workspace = {
      ...awaitingWorkspace(), edition: 'deluxe',
      ships: [
        { shipId: 'aegis', status: 'reached', canAttempt: false, blocker: 'Original result retained.',
          result: { outcome: 'reached', face: 5, fuelSpent: 6, cycle: 4 } },
        { shipId: 'dione', status: 'lost', canAttempt: false, blocker: 'Original result retained.',
          result: { outcome: 'lost', face: 1, fuelSpent: 8, cycle: 4 } },
      ],
    };
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });
    const results = await within(panel).findByRole('list');

    expect(within(results).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'AEGIS rolled 5 and reached New Eden in Cycle 4 // 6 fuel spent. ' +
        'The die plus the hidden Nebula preparation made 8 or more.',
      'DIONE rolled 1 and was lost in the Deep Nebula in Cycle 4 // 8 fuel spent. ' +
        'The die plus the hidden Nebula preparation fell short of 8.',
    ]);
  });

  it('explains Nebula preparation where the crew meets it: what it is, what it costs and why it matters', async () => {
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });
    const help = await within(panel).findByRole('note', { name: 'Nebula preparation' });

    expect(help).toHaveTextContent('Each scouting mission flown into this nebula adds 1 to every ship\u2019s roll here.');
    expect(help).toHaveTextContent('A mission costs a scout\u2019s scan for that cycle: the Starlight, Hummingbird, Endeavour or Comms Officer.');
    expect(help).toHaveTextContent('The facilitator keeps the fleet\u2019s bonus hidden until you jump, because a Wolf agent could lie about scanning.');
    expect(help).toHaveTextContent('Scout enough and every ship gets through.');
  });
});

// #617 round 4: an ordinary player's long jump closes with the Coordination window on the server
// clock (#679), though the airspace stays lifted until the cycle advances. The console counts it
// on the session's server-time floor and says why beside the control.
it('closes the long jump with the Coordination window on the server-time floor and says why (#617)', async () => {
  const now = Date.now();
  // This device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  install(admiral, {
    ...session,
    updatedAt: new Date(now + 90_000).toISOString(),
    turnPhase: {
      ...session.turnPhase!,
      teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 30_000).toISOString(),
    },
  } as GameSession);
  render(<NebulaJumpPanel />);
  const attempt = await screen.findByRole('button', { name: /attempt aegis long jump/i });
  expect(attempt).toBeDisabled();
  expect(screen.getByText('Coordination window closed // Long jumps are only available during Coordination Phase. Wait for the next cycle.')).toBeVisible();
  // #617 round 5 (review C-N5): the notice describes the control it closes.
  expect(attempt).toHaveAccessibleDescription('Coordination window closed // Long jumps are only available during Coordination Phase. Wait for the next cycle.');
  expect(attempts()).toEqual([]);
});

// #682: an accepted resume makes the snapshot server-fresh before the connection is live again, so
// the panel can open while the command client still refuses its read.
it('waits for the live session when it opens while reconnecting, then reads the long-jump state (#682)', async () => {
  useSessionStore.getState().setConnection('connecting');
  render(<NebulaJumpPanel />);
  const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });

  expect(within(panel).getByText('Waiting for the live session. The long-jump state loads once the fleet link returns.'))
    .toBeVisible();
  expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
  expect(transport.calls.filter((call) => call.callable === 'getNebulaJumpWorkspace')).toHaveLength(0);

  act(() => { useSessionStore.getState().setConnection('live'); });

  expect(await within(panel).findByRole('button', { name: 'Attempt AEGIS long jump // 6 fuel' })).toBeEnabled();
  expect(transport.calls.filter((call) => call.callable === 'getNebulaJumpWorkspace')).toHaveLength(1);
  expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(panel).queryByText(/Waiting for the live session/)).not.toBeInTheDocument();
});
