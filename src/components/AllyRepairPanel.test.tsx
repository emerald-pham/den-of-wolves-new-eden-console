import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import { heldCoordinationPhase } from '@/test/heldCoordinationPhase';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';
import type { GameSession, ShuttleControlEntry, ShuttleDocking } from '@/types/game';

import AllyRepairPanel from './AllyRepairPanel';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider>;
}

function renderPanel(ui: ReactElement) {
  return render(ui, { wrapper: Commands });
}

/** The canonical committed wire reply the Ally callable returns for a request. */
function committed(payload: Readonly<Record<string, unknown>>, reply: Readonly<{
  systemIds: readonly string[]; materialsRemaining: number; repairRevision: number;
}>) {
  return { status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId,
    shuttleId: 'ally', hostShipId: payload.expectedHostShipId, cycle: payload.expectedCycle, ...reply };
}

function deferred() {
  let resolve!: (reply: unknown) => void;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const sent = (index: number) => transport.calls[index]?.payload;

const control = {
  shuttleId: 'ally', ownerRoleId: 'joint-engineering-shepherd-icebreaker', ownerUid: 'owner',
  holderUid: 'holder', revision: 2,
} as ShuttleControlEntry;
const docking = { shuttleId: 'ally', shipId: 'shepherd', dockedAt: 'now' } as ShuttleDocking;

function installSession(overrides: Readonly<Record<string, unknown>> = {}): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId: 'joint-engineering-shepherd-icebreaker',
    activeConsoleRoleId: 'joint-engineering-shepherd-icebreaker', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 3,
    activeRoleIds: ['joint-engineering-shepherd-icebreaker'],
    activeVesselIds: ['shepherd', 'icebreaker'],
    shuttleControl: { ally: control },
    shuttleDockings: [docking],
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-22T11:45:00.000Z',
      openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shipDamage: {
      shepherd: { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false },
      icebreaker: { damagedSystemIds: ['reactor', 'storage'], destroyed: false },
    },
    shipResources: {
      shepherd: { ore: 0, fuel: 4, food: 10, water: 8, materials: 12, securityTeams: 2 },
      icebreaker: { ore: 0, fuel: 4, food: 11, water: 9, materials: 8, securityTeams: 2 },
    },
    shuttleFuelled: { ally: false },
    ...overrides,
  } as unknown as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  commands = createCommandClient(transport);
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'ally-repair-stable-id') });
  installSession();
});

afterEach(() => vi.unstubAllGlobals());

it('keeps the second-host fuel requirement when the first host is in another group', () => {
  installSession({ allyRepairs: { cycle: 3, revision: 1, hosts: [], totalHostsUsed: 1 } });
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  expect(screen.getByText(/Fuel Ally before repairing a second ship this cycle/i)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Repair selected consoles' })).toBeDisabled();
});

it('submits the Union Ally repair authority and reports the server result', async () => {
  transport.handle((_callable, payload) => committed(payload, {
    systemIds: ['reactor', 'storage'], materialsRemaining: 4, repairRevision: 1,
  }));
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Storage' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toEqual([{ callable: 'repairConsolesFromAlly', payload: {
    sessionId: 's1', requestId: 'ally-repair-stable-id', systemIds: ['reactor', 'storage'],
    expectedControlRevision: 2, expectedRepairRevision: 0,
    expectedCycle: 3, expectedHostShipId: 'shepherd',
  } }]));
  expect(await within(repair).findByRole('status'))
    .toHaveTextContent('Repaired 2 consoles // 4 materials remain.');
});

it('fails closed on malformed persisted Ally history and copied authority', () => {
  installSession({ allyRepairs: {
    cycle: 3, revision: 1, hosts: [{ shipId: 'aegis', systemIds: ['fighter-bay-alpha'] }],
  } });
  const wrongControl = { ...control, ownerRoleId: 'dione-engineer' } as ShuttleControlEntry;
  renderPanel(<AllyRepairPanel control={wrongControl} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  expect(within(repair).getByText(/repair history is unavailable/i)).toBeInTheDocument();
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeDisabled();
  expect(within(repair).getByText(/current Joint Engineering Union Engineer/i)).toBeInTheDocument();
});

function staleReply(
  requestId = 'ally-repair-stable-id',
  revisions: Readonly<{ currentControlRevision?: number; currentRepairRevision?: number }> = {},
) {
  return {
    status: 'stale', sessionId: 's1', requestId, shuttleId: 'ally',
    expectedHostShipId: 'shepherd', systemIds: ['reactor'],
    expectedControlRevision: 2, currentControlRevision: revisions.currentControlRevision ?? 2,
    expectedRepairRevision: 0, currentRepairRevision: revisions.currentRepairRevision ?? 1,
    expectedCycle: 3, currentCycle: 3,
  };
}

function advanceRepairProjection(): void {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    allyRepairs: { cycle: 3, revision: 1, hosts: [{ shipId: 'shepherd', systemIds: ['storage'] }] },
    shipDamage: {
      ...session.shipDamage,
      shepherd: { damagedSystemIds: ['reactor', 'jump-drive'], destroyed: false },
    },
    shipResources: {
      ...session.shipResources,
      shepherd: { ...(session.shipResources?.shepherd ?? {}), materials: 8 },
    },
  } as GameSession);
}

it('preserves an eligible selection and creates a fresh current-revision retry after the snapshot catches up', async () => {
  const stale = deferred();
  transport.handle(() => stale.promise);
  vi.stubGlobal('crypto', { randomUUID: vi.fn()
    .mockReturnValueOnce('ally-repair-stable-id').mockReturnValueOnce('ally-repair-fresh-id') });
  const { rerender } = renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  await act(async () => { stale.resolve(staleReply()); });
  expect(await within(repair).findByRole('status')).toHaveTextContent(/state changed/i);
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeChecked();
  expect(within(repair).getByRole('button', { name: 'Retry repair with current revision' })).toBeDisabled();
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Jump Drive' }));
  expect(within(repair).getByRole('button', { name: 'Retry repair with current revision' })).toBeDisabled();

  act(() => advanceRepairProjection());
  rerender(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const retry = within(repair).getByRole('button', { name: 'Retry repair with current revision' });
  expect(retry).toBeEnabled();
  expect(within(repair).getByRole('checkbox', { name: 'Jump Drive' })).toBeChecked();
  transport.handle((_callable, payload) => committed(payload, {
    systemIds: ['jump-drive'], materialsRemaining: 4, repairRevision: 2,
  }));
  fireEvent.click(retry);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toEqual({
    sessionId: 's1', requestId: 'ally-repair-fresh-id', systemIds: ['jump-drive'],
    expectedControlRevision: 2, expectedRepairRevision: 1,
    expectedCycle: 3, expectedHostShipId: 'shepherd',
  });
});

it('accepts a stale reply that arrives after the matching projection and offers a fresh retry', async () => {
  const stale = deferred();
  transport.handle(() => stale.promise);
  vi.stubGlobal('crypto', { randomUUID: vi.fn()
    .mockReturnValueOnce('ally-repair-stable-id').mockReturnValueOnce('ally-repair-fresh-id') });
  const { rerender } = renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  const revisedControl = { ...control, revision: 3 };
  const session = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...session, shuttleControl: { ally: revisedControl },
  } as GameSession));
  rerender(<AllyRepairPanel control={revisedControl} docking={docking} fuelled={false} />);
  await act(async () => { stale.resolve(staleReply('ally-repair-stable-id', {
    currentControlRevision: 3, currentRepairRevision: 0,
  })); });
  expect(await within(repair).findByRole('button', { name: 'Retry repair with current revision' })).toBeEnabled();
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeChecked();
});

it('ignores a superseded dock request when overlapping attempts settle in reverse order', async () => {
  const old = deferred();
  const current = deferred();
  const replies = [old.promise, current.promise];
  transport.handle(() => replies.shift());
  vi.stubGlobal('crypto', { randomUUID: vi.fn()
    .mockReturnValueOnce('ally-repair-shepherd-id').mockReturnValueOnce('ally-repair-icebreaker-id') });
  const { rerender } = renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));

  const icebreakerDocking = { ...docking, shipId: 'icebreaker' } as ShuttleDocking;
  act(() => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...session, shuttleDockings: [icebreakerDocking] } as GameSession);
  });
  rerender(<AllyRepairPanel control={control} docking={icebreakerDocking} fuelled={false} />);
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(sent(1)).toMatchObject({
    requestId: 'ally-repair-icebreaker-id', expectedHostShipId: 'icebreaker', systemIds: ['reactor'],
  });

  await act(async () => {
    current.resolve({ ...staleReply('ally-repair-icebreaker-id'), expectedHostShipId: 'icebreaker' });
  });
  const currentRetry = within(repair).getByRole('button', { name: 'Retry repair with current revision' });
  expect(currentRetry).toBeDisabled();

  await act(async () => { old.resolve(staleReply('ally-repair-shepherd-id')); });
  expect(within(repair).getByRole('button', { name: 'Retry repair with current revision' })).toBeDisabled();
  expect(within(repair).queryByRole('alert')).toBeNull();
});

it.each(['holder', 'fleet group'] as const)('drops stale recovery when %s authority is lost', async (authority) => {
  const stale = deferred();
  transport.handle(() => stale.promise);
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  if (authority === 'holder') {
    const session = useSessionStore.getState().session!;
    act(() => useSessionStore.getState().setSession({
      ...session, shuttleControl: { ally: { ...control, holderUid: 'another-player', revision: 3 } },
    } as GameSession));
  } else {
    const me = useSessionStore.getState().me!;
    act(() => useSessionStore.getState().setMe({ ...me, fleetGroupId: 'fleet-2' }));
  }
  await act(async () => { stale.resolve(staleReply()); });
  expect(await within(repair).findByRole('alert')).toHaveTextContent(/authority or Coordination changed/i);
  expect(within(repair).queryByRole('button', { name: 'Retry repair with current revision' })).toBeNull();
});

it('shows normalised copy instead of the server text when the Ally repair is rejected', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: ledger revision 4 != 5'), { code: 'functions/permission-denied' });
  });
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));

  expect(await within(repair).findByRole('alert'))
    .toHaveTextContent('This command is not available to the current station.');
  expect(within(repair).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('offers no exact retry after the server clearly refuses the Ally repair, so the next choice starts fresh', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/failed-precondition' });
  });
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);
  const panel = screen.getByRole('region', { name: 'Ally console repair' });
  fireEvent.click(within(panel).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Repair selected consoles' }));

  expect(await within(panel).findByRole('alert')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /Retry exact repair request/ })).not.toBeInTheDocument();
  expect(within(panel).queryByText(/Retry it safely with the same request id/)).not.toBeInTheDocument();
});

// #679 round 8: the server takes an Ally repair while a hold keeps Coordination time left, even
// past the original deadline, and refuses it once the held window has none. The panel mirrors it.
it('sends an Ally repair while a hold keeps Coordination time left past the original deadline (#679)', async () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 300_000) });
  transport.handle((_callable, payload) => committed(payload, {
    systemIds: ['reactor'], materialsRemaining: 10, repairRevision: 1,
  }));
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);

  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  expect(within(repair).queryByText('Ally repairs open during Coordination Phase.')).not.toBeInTheDocument();
  fireEvent.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  fireEvent.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(await within(repair).findByRole('status'))
    .toHaveTextContent('Repaired 1 console // 10 materials remain.');
});

it('closes an Ally repair with its reason once the held Coordination window has no time left (#679)', () => {
  installSession({ turnPhase: heldCoordinationPhase(3, 0) });
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);

  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  expect(within(repair).getByText('Ally repairs open during Coordination Phase.')).toBeVisible();
  const submit = within(repair).getByRole('button', { name: 'Repair selected consoles' });
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(transport.calls).toEqual([]);
});

// #679 round 11: the server now pauses an Ally repair for a pursuit emergency, as it pauses every
// crew action, so the console closes with the server's line beside it.
it('closes an Ally repair with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  installSession(pursuitEmergencyPause());
  renderPanel(<AllyRepairPanel control={control} docking={docking} fuelled={false} />);

  const repair = screen.getByRole('region', { name: 'Ally console repair' });
  expect(within(repair).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  const submit = within(repair).getByRole('button', { name: 'Repair selected consoles' });
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(transport.calls).toEqual([]);
});
