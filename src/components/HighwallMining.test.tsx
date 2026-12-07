import { act, render as renderUi, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import HighwallMining from './HighwallMining';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';

type Payload = Readonly<Record<string, unknown>>;
let transport: InMemoryCommandTransport;
let client: CommandClient;
function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });
const sent = (index: number) => transport.calls[index]?.payload;

/** The in-memory server mines the requested resource and echoes the request. */
function mined(status: 'committed' | 'replayed' = 'committed', rolls = [2, 5, 3]) {
  return (_callable: string, payload: Payload) => ({
    status, sessionId: payload.sessionId, requestId: payload.requestId,
    cycle: payload.expectedCycle, revision: (payload.expectedRevision as number) + 1,
    operation: { requestId: payload.requestId, resource: payload.resource, rolls,
      amount: rolls.reduce((sum, roll) => sum + roll, 0) },
    cargo: { ore: 13, materials: 2 },
  });
}

const control = {
  shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'owner', holderUid: 'u1', revision: 4,
} as const;
const docking = { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'SESSION START' } as const;
const operation = { requestId: 'mine-existing', resource: 'materials' as const, rolls: [3], amount: 3 };
const staleReply = (_callable: string, payload: Payload) => ({
  status: 'stale', sessionId: 's1', requestId: payload.requestId, resource: 'ore',
  expectedRevision: 2, currentRevision: 3, expectedControlRevision: 4,
  currentControlRevision: 5, expectedCycle: 2, currentCycle: 2, hostShipId: 'icebreaker',
});

function updateSession(patch: Record<string, unknown>): void {
  const current = useSessionStore.getState();
  act(() => current.setIdentity({ ...current.session!, ...patch } as never, current.me!));
}

function handHighwallToEngineer(): void {
  const current = useSessionStore.getState();
  act(() => current.setIdentity({
    ...current.session!,
    activeRoleIds: [...(current.session!.activeRoleIds ?? []), 'icebreaker-engineer'],
  }, {
    ...current.me!, assignedRoleId: 'icebreaker-engineer', activeConsoleRoleId: 'icebreaker-engineer',
  }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

beforeEach(() => {
  transport = createInMemoryCommandTransport(mined());
  client = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1',
    createdAt: '', updatedAt: '', currentTurn: 2,
    activeRoleIds: ['icebreaker-miner'], activeVesselIds: ['icebreaker'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2099-09-22T12:00:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleControl: { highwall: control }, shuttleDockings: [docking], shuttleFuelled: { highwall: false },
    highwallMining: { cycle: 2, revision: 2, operations: [] },
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['icebreaker'], revision: 0, knownCoordinates: [],
      knownSystems: {}, pursuitDistance: 0, navigationLogs: [],
    },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Miner', role: 'player', seatId: null,
    assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('waits for the current server state and requires an explicit fresh-CAS retry', async () => {
  const user = userEvent.setup();
  const pending = deferred<void>();
  transport.handle(async (callable, payload) => {
    await pending.promise;
    return staleReply(callable, payload);
  });
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));

  await act(async () => pending.resolve());
  const retry = screen.getByRole('button', { name: /retry selected highwall operation/i });
  expect(retry).toBeDisabled();
  expect(transport.calls).toHaveLength(1);
  transport.handle(mined());

  updateSession({
    shuttleControl: { highwall: { ...control, revision: 5 } },
    highwallMining: { cycle: 2, revision: 3, operations: [operation] },
  });
  await waitFor(() => expect(retry).toBeEnabled());
  expect(transport.calls).toHaveLength(1);
  await user.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual({ sessionId: 's1', requestId: expect.any(String), resource: 'ore',
    expectedRevision: 3, expectedControlRevision: 5, expectedCycle: 2 });
  expect(sent(1)?.requestId).not.toBe(sent(0)?.requestId);
  expect(screen.getByRole('status')).toHaveTextContent(/operation committed/i);
});

it('lets a same-group legal-dock Engineer holder explicitly retry stale mining', async () => {
  const user = userEvent.setup();
  handHighwallToEngineer();
  transport.handle(staleReply);
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  const retry = await screen.findByRole('button', { name: /retry selected highwall operation/i });
  expect(retry).toBeDisabled();

  updateSession({
    shuttleControl: { highwall: { ...control, revision: 5 } },
    highwallMining: { cycle: 2, revision: 3, operations: [operation] },
  });
  await waitFor(() => expect(retry).toBeEnabled());
  transport.handle(mined());
  await user.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual({ sessionId: 's1', requestId: expect.any(String), resource: 'ore',
    expectedRevision: 3, expectedControlRevision: 5, expectedCycle: 2 });
});

it('withholds fresh retry when the current Highwall holder changes', async () => {
  const user = userEvent.setup();
  transport.handle(staleReply);
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  const retry = await screen.findByRole('button', { name: /retry selected highwall operation/i });
  expect(retry).toBeDisabled();

  updateSession({
    shuttleControl: { highwall: { ...control, holderUid: 'other', revision: 5 } },
    highwallMining: { cycle: 2, revision: 3, operations: [operation] },
  });
  expect(retry).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent(/authority changed/i);
  await user.click(retry);
  expect(transport.calls).toHaveLength(1);
});

it('offers an exact replay after an uncertain response and preserves it across a cycle rollover', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
  });
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  const retry = await screen.findByRole('button', { name: /retry exact highwall request/i });
  expect(screen.queryByText(/raw transport detail/)).not.toBeInTheDocument();
  transport.handle(mined('replayed'));

  updateSession({
    currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-22T13:00:00.000Z', openAirspaceEndsAt: '2099-09-22T13:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: { highwall: { ...control, revision: 5 } },
    highwallMining: { cycle: 3, revision: 3, operations: [] },
  });
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual(sent(0));
  expect(sent(0)).toEqual({ sessionId: 's1', requestId: expect.any(String), resource: 'ore',
    expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2 });
  expect(await screen.findByRole('status')).toHaveTextContent(/operation replayed/i);
});

it('shows normalised copy instead of the server text when mining is rejected', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: highwall cadence 2/2'), { code: 'functions/permission-denied' });
  });
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 1d6 materials/i }));

  expect(await screen.findByRole('status')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks the member to refresh their place in the fleet, never a fleet group, when Highwall authority changes', async () => {
  const user = userEvent.setup();
  transport.handle(staleReply);
  const view = render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  await screen.findByRole('button', { name: /retry selected highwall operation/i });
  updateSession({
    shuttleControl: { highwall: { ...control, holderUid: 'other', revision: 5 } },
    highwallMining: { cycle: 2, revision: 3, operations: [operation] },
  });
  expect(screen.getByRole('status')).toHaveTextContent(
    'Highwall authority changed // Refresh the current holder, place in the fleet, and dock before retrying.');
  view.unmount();

  const current = useSessionStore.getState();
  act(() => current.setIdentity({
    ...current.session!, shuttleControl: { highwall: control }, highwallMining: undefined,
  } as never, { ...current.me!, fleetGroupId: null }));
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  expect(screen.getByRole('status')).toHaveTextContent(
    'The current Highwall holder, role, place in the fleet, or dock changed. Refresh before mining.');
});

// #617 round 2 (617-A1 extension, 0.5.99): the Coordination window gate reads the session's
// server-time floor. The session's server-written time is already past the window while this device
// clock is not; the console offers no roll, and the server would refuse a late one anyway.
it('offers no mining roll once the server-time floor has passed the Coordination window', () => {
  updateSession({ updatedAt: '2099-09-22T12:15:05.000Z' });
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  expect(screen.getByRole('button', { name: /roll 3d6 strytium ore/i })).toBeDisabled();
  expect(transport.calls).toEqual([]);
});

// #679 round 13: the server now pauses Highwall mining for a pursuit emergency, so a new roll and
// a fresh retry close with the server's line beside them. The exact retry of an uncertain request
// stays open, as the server replays it.
it('closes both Highwall rolls with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  updateSession(pursuitEmergencyPause(2));
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);

  expect(screen.getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  for (const name of [/roll 1d6 materials/i, /roll 3d6 strytium ore/i]) {
    const roll = screen.getByRole('button', { name });
    expect(roll).toBeDisabled();
    expect(roll).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
    await user.click(roll);
  }
  expect(transport.calls).toEqual([]);
});

it('closes the fresh Highwall retry while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(staleReply);
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  const retry = await screen.findByRole('button', { name: /retry selected highwall operation/i });

  updateSession({
    ...pursuitEmergencyPause(2),
    shuttleControl: { highwall: { ...control, revision: 5 } },
    highwallMining: { cycle: 2, revision: 3, operations: [operation] },
  });
  expect(retry).toBeDisabled();
  expect(screen.getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(retry);
  expect(transport.calls).toHaveLength(1);
});

it('keeps the exact Highwall retry open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
  });
  render(<HighwallMining control={control} docking={docking} fuelled={false} />);
  await user.click(screen.getByRole('button', { name: /roll 3d6 strytium ore/i }));
  const retry = await screen.findByRole('button', { name: /retry exact highwall request/i });
  transport.handle(mined('replayed'));

  updateSession(pursuitEmergencyPause(2));
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual(sent(0));
});
