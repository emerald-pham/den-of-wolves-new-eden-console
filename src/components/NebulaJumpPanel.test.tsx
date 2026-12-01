import { beforeEach, describe, expect, it } from 'vitest';
import { render as renderUi, screen, within } from '@testing-library/react';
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
    expect(panel).not.toHaveTextContent(/scout|modifier|threshold|roll|total/i);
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
    ['home', 'Home rules // one die plus the fleet\u2019s Nebula preparation reaches New Eden on 9 or more. Each ship already lost here adds 1.'],
    ['deluxe', 'Deluxe rules // one die plus the fleet\u2019s Nebula preparation reaches New Eden on 8 or more. Earlier losses add nothing.'],
  ])('names the %s edition\'s reach-New-Eden mark to the crew (#586)', async (edition, line) => {
    workspace = { ...awaitingWorkspace(), edition };
    render(<NebulaJumpPanel />);
    const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });

    expect(await within(panel).findByText(line)).toBeInTheDocument();
    expect(panel).not.toHaveTextContent(/scout|modifier|threshold|roll|total/i);
  });
});
