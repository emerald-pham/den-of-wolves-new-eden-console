import { act, render as renderUi, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { GameSession, HummingbirdHarvest as HummingbirdHarvestState } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import HummingbirdHarvest from './HummingbirdHarvest';

let publishHarvest: ((harvest: HummingbirdHarvestState | null) => void) | undefined;
let harvestListeners: Array<(harvest: HummingbirdHarvestState | null) => void> = [];
let transport: InMemoryCommandTransport;
let client: CommandClient;
function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });
type Payload = Readonly<Record<string, unknown>>;
const sent = (callable: string) => transport.calls.filter(call => call.callable === callable).map(call => call.payload);
const unavailable = () => { throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' }); };

vi.mock('@/lib/firestore', () => ({
  subscribeHummingbirdHarvest: vi.fn((_sessionId, _uid, onHarvest) => {
    publishHarvest = onHarvest;
    harvestListeners.push(onHarvest);
    onHarvest(null);
    return vi.fn();
  }),
}));

const docking = { shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: '2026-09-12T00:00:00.000Z' } as const;
const timestamp = '2026-09-12T00:00:00.000Z';

const pending: HummingbirdHarvestState = {
  sessionId: 's1', ownerUid: 'u1', turn: 2, hostShipId: 'quellon', revision: 1,
  status: 'pending', rolls: [2, 5], requestId: 'request-1', createdAt: '2026-09-12T00:00:00.000Z',
};

function withoutTurnPhase(session: GameSession): Omit<GameSession, 'turnPhase'> {
  const copy = { ...session } as Omit<GameSession, 'turnPhase'> & {
    turnPhase?: NonNullable<GameSession['turnPhase']>;
  };
  delete copy.turnPhase;
  return copy;
}

function staleReply(
  harvest: HummingbirdHarvestState,
  requestId: string,
): Record<string, unknown> {
  return {
    status: 'stale', sessionId: 's1', requestId, harvest,
    actorUid: 'u1', actorRoleId: 'quellon-explorer', vesselId: 'hummingbird',
    hostShipId: 'quellon', turn: 2, phase: 'active', revision: harvest.revision,
    idempotencyKey: requestId, auditId: `hummingbird-harvest-${requestId}`,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1',
      currentTurn: 2, activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
      shuttleDockings: [docking], shuttleFuelled: { hummingbird: true },
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-09-12T00:05:00.000Z',
        openAirspaceEndsAt: '2026-09-12T00:20:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      createdAt: '2026-09-12T00:00:00.000Z', updatedAt: '2026-09-12T00:00:00.000Z',
    } as never,
    {
      uid: 'u1', sessionId: 's1', displayName: 'Explorer', role: 'player', seatId: null,
      assignedRoleId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer',
      joinedAt: '2026-09-12T00:00:00.000Z',
    },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  // By default the in-memory server's receipt is not usable, so the private listener is the only result.
  transport = createInMemoryCommandTransport(() => undefined);
  let nextRequest = 0;
  client = createCommandClient(transport, () => `request-${++nextRequest}`);
  publishHarvest = undefined;
  harvestListeners = [];
});

it('rolls once, exposes both choices, and activates the visible choice with Enter', async () => {
  const user = userEvent.setup();
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));
  expect(transport.calls).toEqual([{ callable: 'rollHummingbirdHarvest',
    payload: { sessionId: 's1', expectedRevision: 0, requestId: 'request-1' } }]);

  act(() => publishHarvest?.(pending));
  const firstChoice = screen.getByRole('button', { name: /die 1: 2 food \/ 5 water/i });
  expect(firstChoice).toBeVisible();
  firstChoice.focus();
  await user.keyboard('{Enter}');
  expect(sent('allocateHummingbirdHarvest')).toEqual([
    { sessionId: 's1', expectedRevision: 1, foodDieIndex: 0, requestId: 'request-2' },
  ]);
});

it('recovers the current private roll from a validated stale reply', async () => {
  const user = userEvent.setup();
  transport.handle((_callable, payload: Payload) => staleReply(pending, payload.requestId as string));
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));

  expect(await screen.findByRole('button', { name: /die 1: 2 food \/ 5 water/i })).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('uses the previous resolved revision when the next cycle starts', async () => {
  const user = userEvent.setup();
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.({
    ...pending, turn: 1, revision: 4, status: 'resolved', foodDieIndex: 0,
    food: 2, water: 5, resolvedAt: timestamp,
  }));

  expect(screen.queryByText(/resolved this cycle/i)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));

  expect(sent('rollHummingbirdHarvest')).toEqual([{ sessionId: 's1', expectedRevision: 4, requestId: 'request-1' }]);
});

it('does not expose or retry a pending roll after its cycle advances', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2026-09-12T01:05:00.000Z',
      openAirspaceEndsAt: '2026-09-12T01:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  });
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.({ ...pending, turn: 2 }));

  expect(screen.getByRole('status')).toHaveTextContent(/pending Hummingbird harvest no longer matches/i);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByText(/die 1: 2 food/i)).not.toBeInTheDocument();
});

it('retries an uncertain roll with the same request id and shows the committed server dice', async () => {
  const user = userEvent.setup();
  transport.handle(unavailable);
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));
  const retry = await screen.findByRole('button', { name: /retry roll request/i });
  const originalRequestId = sent('rollHummingbirdHarvest')[0]?.requestId;
  expect(originalRequestId).toEqual(expect.any(String));
  transport.handle((_callable, payload: Payload) => {
    const requestId = payload.requestId as string;
    return { ...staleReply({ ...pending, requestId }, requestId), status: 'committed' };
  });

  await user.click(retry);

  // The client sends only its revision and request identity; the dice shown
  // are the server's committed result for that same request.
  expect(sent('rollHummingbirdHarvest')[1]).toEqual({ sessionId: 's1', expectedRevision: 0, requestId: originalRequestId });
  expect(await screen.findByRole('button', { name: /die 1: 2 food \/ 5 water/i })).toBeVisible();
  expect(screen.getByRole('button', { name: /die 2: 5 food \/ 2 water/i })).toBeVisible();
  expect(screen.queryByRole('button', { name: /retry roll request/i })).not.toBeInTheDocument();
});

it('preserves the selected die and reuses the same request id after an uncertain allocation', async () => {
  const user = userEvent.setup();
  transport.handle(unavailable);
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.(pending));

  await user.click(screen.getByRole('button', { name: /die 2: 5 food \/ 2 water/i }));
  const retry = await screen.findByRole('button', { name: /retry die 2 allocation/i });
  expect(screen.getByRole('button', { name: /die 2: 5 food \/ 2 water/i })).toHaveAttribute('aria-pressed', 'true');
  const originalRequestId = sent('allocateHummingbirdHarvest')[0]?.requestId;
  expect(screen.queryByText(/raw transport detail/)).not.toBeInTheDocument();

  await user.click(retry);

  expect(sent('allocateHummingbirdHarvest')[1])
    .toEqual({ sessionId: 's1', expectedRevision: 1, foodDieIndex: 1, requestId: originalRequestId });
});

it('preserves a pending die choice after stale recovery and gives an explicit retry a fresh request id', async () => {
  const user = userEvent.setup();
  const newerPending = { ...pending, revision: 2, requestId: 'new-roll' };
  transport.handle((_callable, payload: Payload) => staleReply(newerPending, payload.requestId as string));
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.(pending));

  await user.click(screen.getByRole('button', { name: /die 2: 5 food \/ 2 water/i }));

  const retainedChoice = await screen.findByRole('button', { name: /die 2: 5 food \/ 2 water/i });
  expect(retainedChoice).toHaveAttribute('aria-pressed', 'true');
  expect(sent('allocateHummingbirdHarvest')).toHaveLength(1);
  const firstRequestId = sent('allocateHummingbirdHarvest')[0]?.requestId;

  await user.click(retainedChoice);

  expect(sent('allocateHummingbirdHarvest')).toHaveLength(2);
  expect(sent('allocateHummingbirdHarvest')[1])
    .toEqual({ sessionId: 's1', expectedRevision: 2, foodDieIndex: 1, requestId: expect.any(String) });
  expect(sent('allocateHummingbirdHarvest')[1]?.requestId).not.toBe(firstRequestId);
});

it('does not let a delayed stale reply replace a newer private listener snapshot', async () => {
  const user = userEvent.setup();
  const request = deferred<void>();
  transport.handle(async (_callable, payload: Payload) => {
    await request.promise;
    return staleReply(pending, payload.requestId as string);
  });
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));
  const resolved: HummingbirdHarvestState = {
    ...pending, revision: 2, status: 'resolved', foodDieIndex: 0,
    food: 2, water: 5, resolvedAt: timestamp,
  };
  act(() => publishHarvest?.(resolved));
  await act(async () => {
    request.resolve();
  });

  expect(screen.getByText(/2 food and 5 water added/i)).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('button', { name: /die 1:/i })).not.toBeInTheDocument();
});

it('discards a delayed private stale reply after the Explorer role is lost', async () => {
  const user = userEvent.setup();
  const request = deferred<void>();
  transport.handle(async (_callable, payload: Payload) => {
    await request.promise;
    return staleReply(pending, payload.requestId as string);
  });
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));
  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'quellon-captain',
  }));
  await act(async () => {
    request.resolve();
  });

  expect(screen.queryByRole('button', { name: /die 1:/i })).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(/active quellon explorer console is required/i);
});

it.each([
  ['the Hummingbird is no longer docked', () => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...session, shuttleDockings: [] });
  }, /current Hummingbird docking state/i],
  ['the phase becomes unknown', () => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession(withoutTurnPhase(session));
  }, /requires the Coordination Phase/i],
  ['the Explorer role is removed from session configuration', () => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...session, activeRoleIds: [] });
  }, /active Quellon Explorer console is required/i],
] as const)('hides a delayed private stale reply after %s', async (_label, revokeAuthority, statusPattern) => {
  const user = userEvent.setup();
  const request = deferred<void>();
  transport.handle(async (_callable, payload: Payload) => {
    await request.promise;
    return staleReply(pending, payload.requestId as string);
  });
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));
  act(revokeAuthority);
  await act(async () => {
    request.resolve();
  });

  expect(screen.queryByRole('button', { name: /die 1:/i })).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(statusPattern);
});

it('shows the resolved allocation and withholds controls from an unavailable player', () => {
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.({
    ...pending, status: 'resolved', foodDieIndex: 1, food: 5, water: 2,
    resolvedAt: '2026-09-12T00:01:00.000Z',
  }));
  expect(screen.getByRole('status')).toHaveTextContent(/5 food and 2 water added to hummingbird cargo/i);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();

  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'aegis-admiral',
  }));
  expect(screen.getByRole('status')).toHaveTextContent(/active quellon explorer console is required/i);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('shows a plain unavailable state outside the Coordination Phase', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the render session.');
  useSessionStore.getState().setSession({
    ...session,
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-09-12T00:05:00.000Z',
      openAirspaceEndsAt: '2026-09-12T00:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  expect(screen.getByRole('status')).toHaveTextContent(/requires the coordination phase/i);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('does not retain a private roll while the session identity changes', () => {
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.(pending));
  expect(screen.getByRole('button', { name: /die 1: 2 food/i })).toBeVisible();

  const state = useSessionStore.getState();
  const session = state.session;
  const me = state.me;
  if (!session || !me) throw new Error('Expected a live Hummingbird fixture.');
  act(() => state.setIdentity({ ...session, id: 's2' }, { ...me, sessionId: 's2' }));

  expect(screen.queryByRole('button', { name: /die 1: 2 food/i })).not.toBeInTheDocument();
  act(() => harvestListeners[0]?.(pending));
  expect(screen.queryByRole('button', { name: /die 1: 2 food/i })).not.toBeInTheDocument();
});

it('clears the receipt when a replacement supersedes the Explorer console', () => {
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.(pending));
  expect(screen.getByRole('button', { name: /die 1: 2 food/i })).toBeVisible();

  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementRoleId: 'doctor', activeConsoleRoleId: 'quellon-explorer',
  }));

  expect(screen.queryByRole('button', { name: /die 1: 2 food/i })).not.toBeInTheDocument();
  act(() => harvestListeners[0]?.(pending));
  expect(screen.queryByRole('button', { name: /die 1: 2 food/i })).not.toBeInTheDocument();
});

it('shows normalised copy instead of the server text when the roll is rejected', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: harvest ledger 3 != 4'), { code: 'functions/permission-denied' });
  });
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));

  expect(await screen.findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

// #679 round 4: the server refuses a new Hummingbird harvest roll once the Coordination deadline
// passes, though the airspace stays lifted until the cycle advances. The console counts the
// deadline on the session's server-time floor, closes a new roll and says why beside it. The exact
// retry of an uncertain roll keeps its timing, and the allocation of a pending roll, which awaits
// the owner's ruling, is unchanged.
const ROLL_CLOSED = 'Coordination window closed // Hummingbird harvest rolls are only available during Coordination Phase. Wait for the next cycle.';

function setHarvestCoordination(open: boolean): void {
  const session = useSessionStore.getState().session!;
  const now = Date.now();
  // Closed: this device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  useSessionStore.getState().setSession({
    ...session,
    updatedAt: new Date(open ? now : now + 90_000).toISOString(),
    turnPhase: { ...session.turnPhase!, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + (open ? 600_000 : 30_000)).toISOString() },
  });
}

it('closes a new harvest roll with the Coordination window on the server-time floor and says why (#679)', async () => {
  const user = userEvent.setup();
  setHarvestCoordination(false);
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);

  const roll = screen.getByRole('button', { name: /roll 2d6/i });
  expect(roll).toBeDisabled();
  expect(roll).toHaveAccessibleDescription(ROLL_CLOSED);
  expect(screen.getByText(ROLL_CLOSED)).toBeVisible();
  await user.click(roll);
  expect(transport.calls).toEqual([]);
});

it('still sends the exact retry of an uncertain harvest roll after the Coordination window closes (#679)', async () => {
  const user = userEvent.setup();
  setHarvestCoordination(true);
  transport.handle(unavailable);
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  await user.click(screen.getByRole('button', { name: /roll 2d6/i }));
  const retry = await screen.findByRole('button', { name: 'Retry roll request' });

  act(() => setHarvestCoordination(false));
  expect(retry).toBeEnabled();
  await user.click(retry);
  expect(sent('rollHummingbirdHarvest')).toEqual([
    { sessionId: 's1', expectedRevision: 0, requestId: 'request-1' },
    { sessionId: 's1', expectedRevision: 0, requestId: 'request-1' },
  ]);
});

it('leaves the allocation of a pending roll open after the Coordination window closes (#679)', () => {
  setHarvestCoordination(false);
  render(<HummingbirdHarvest docking={docking} fuelled={true} />);
  act(() => publishHarvest?.(pending));

  expect(screen.getByRole('button', { name: /die 1: 2 food \/ 5 water/i })).toBeEnabled();
  expect(screen.queryByText(ROLL_CLOSED)).not.toBeInTheDocument();
});
