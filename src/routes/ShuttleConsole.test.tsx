import { act, fireEvent, render as renderView, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import { dockingForShuttle, SHUTTLECRAFT } from '@/data/shuttles';
import { findConsoleRole } from '@/data/roles';
import { consoleRoleRoute } from '@/lib/consoleRole';
import { recommendedRoleIds } from '@/data/rolePresets';
import type * as FirestoreModule from '@/lib/firestore';
import type * as ScoutRequestServiceModule from '@/lib/scoutRequestService';
import AssignedShuttlecraft from '@/components/AssignedShuttlecraft';
import type { TurnPhase } from '@/types/game';
import { heldCoordinationPhase } from '@/test/heldCoordinationPhase';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import ShuttleConsole from './ShuttleConsole';

/** The in-memory server for the shuttle-control commands this console sends through the command module. */
let shuttleCommands: InMemoryCommandTransport;

/**
 * The shuttle movement callables on the in-memory server. Each test answers them by payload; a
 * resolved value adds or overrides fields of the movement reply built for that request.
 */
const movementServer = vi.hoisted(() => ({
  beginShuttleTransit: vi.fn(), retargetShuttleTransit: vi.fn(), completeShuttleArrival: vi.fn(),
}));

/** The wire reply a movement callable returns for this exact request. */
function movementReply(callable: keyof typeof movementServer, payload: Readonly<Record<string, unknown>>) {
  const shared = { sessionId: payload.sessionId, shuttleId: payload.shuttleId };
  switch (callable) {
    case 'beginShuttleTransit':
      return { status: 'in-transit', ...shared, requestId: payload.expectedDepartureRequestId, transitRequestId: payload.requestId };
    case 'retargetShuttleTransit':
      return { status: 'in-transit', ...shared, requestId: 'departure-1', transitRequestId: payload.transitRequestId,
        destinationShipId: payload.destinationShipId };
    case 'completeShuttleArrival':
      return { status: 'arrived', ...shared, transitRequestId: payload.transitRequestId };
  }
}

function committedShuttleReply(callable: string, payload: Readonly<Record<string, unknown>>): unknown {
  switch (callable) {
    case 'beginShuttleTransit':
    case 'retargetShuttleTransit':
    case 'completeShuttleArrival':
      return Promise.resolve(movementServer[callable](payload)).then((extra: unknown) =>
        ({ ...movementReply(callable, payload), ...(extra as object | undefined) }));
    case 'transferShuttleControlCommand':
      return { status: 'committed', ...payload, holderUid: payload.targetUid };
    case 'evacuateShuttleSurvivorsCommand':
      return { status: 'committed', ...payload };
    case 'requestShuttleDeparture':
      return { status: 'requested', ...payload };
    case 'transferShuttleCargoCommand':
      return cargoReply(payload);
    case 'rechargeHostConsoleFromShuttle':
      return rechargeReply(payload, 'Hydroponics: spent 1 water, generated 3 food.');
    // The Endeavour research and ECM Device specs answer from the per-test Endeavour replies.
    case 'readEndeavourResearchWorkspace':
      return endeavourResearchMocks.read(payload);
    case 'advanceEndeavourResearchTrack':
      return endeavourResearchMocks.advance(payload);
    case 'readEndeavourEcmDeviceWorkspace':
      return endeavourEcmMocks.read(payload);
    case 'activateEndeavourEcmDevice':
      return endeavourEcmMocks.activate(payload);
    // The scouting-report controller reads its private inbox through the same client; it starts empty.
    case 'listMyScoutReports':
      return [];
    default:
      throw new Error(`No in-memory reply for ${callable}.`);
  }
}

type CommandPayload = Readonly<Record<string, unknown>>;

/** Answer the next commands in order, then fall back to committed replies. */
function answerShuttleCommands(...answers: ((payload: CommandPayload) => unknown)[]): void {
  shuttleCommands.handle((callable, payload) => {
    const answer = answers.shift();
    return answer ? answer(payload) : committedShuttleReply(callable, payload);
  });
}

function cargoHost(shuttleId: unknown): string | undefined {
  const session = useSessionStore.getState().session;
  return session && typeof shuttleId === 'string' ? dockingForShuttle(session, shuttleId)?.shipId : undefined;
}

function cargoReply(payload: CommandPayload, status: 'committed' | 'replayed' = 'committed') {
  return {
    status, sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: payload.shuttleId,
    hostShipId: cargoHost(payload.shuttleId), resourceId: payload.resourceId, direction: payload.direction,
    amount: payload.amount, shipAmount: 0, shuttleAmount: 0,
  };
}

function staleCargoReply(payload: CommandPayload, currentControlRevision: number) {
  return {
    status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: payload.shuttleId,
    hostShipId: cargoHost(payload.shuttleId), resourceId: payload.resourceId, direction: payload.direction,
    amount: payload.amount, expectedControlRevision: payload.expectedControlRevision, currentControlRevision,
  };
}

function rechargeReply(payload: CommandPayload, message: string, status: 'committed' | 'replayed' = 'committed') {
  return {
    status, sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: payload.shuttleId,
    hostShipId: payload.expectedHostShipId, consoleId: payload.consoleId, cycle: payload.expectedCycle,
    maintenanceRevision: (payload.expectedMaintenanceRevision as number) + 1, rechargeRevision: 1,
    immediate: true, message,
  };
}

function callableTimeout(): Error {
  return Object.assign(new Error('The callable timed out.'), { code: 'functions/deadline-exceeded' });
}

function cargoPayload(transfer: Readonly<{
  shuttleId: string; resourceId: string; direction: 'load' | 'unload'; amount: number; expectedControlRevision: number;
}>) {
  return { callable: 'transferShuttleCargoCommand', payload: { sessionId: 's1', requestId: expect.any(String), ...transfer } };
}

/** The command client the rendered console sends through, so a test can assert a panel used it. */
let shuttleClient: CommandClient;

/** The shuttle commands sent, without the scouting-report inbox read that the console's report controller makes. */
const sentShuttleCommands = () => shuttleCommands.calls.filter(({ callable }) => callable !== 'listMyScoutReports');

function render(ui: ReactElement) {
  const commands = createCommandClient(shuttleCommands);
  shuttleClient = commands;
  return renderView(ui, { wrapper: ({ children }: { children: ReactNode }) =>
    <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider> });
}

const endeavourResearchMocks = vi.hoisted(() => ({ read: vi.fn(), advance: vi.fn() }));
const endeavourEcmMocks = vi.hoisted(() => ({ read: vi.fn(), activate: vi.fn() }));
const scoutRequestMock = vi.hoisted(() => ({ request: vi.fn() }));
const dismantlingPanelMock = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('@/components/PermissionedDismantlingPanel', () => ({
  default: (props: unknown) => {
    dismantlingPanelMock.render(props);
    return null;
  },
}));
vi.mock('@/lib/scoutRequestService', async (importOriginal) => ({
  ...(await importOriginal<typeof ScoutRequestServiceModule>()),
  requestScout: scoutRequestMock.request,
}));
vi.mock('@/lib/sessionService', () => ({
  getWolfBoardingDefenceChoice: vi.fn(async () => null),
  getWolfRangeActionChoice: vi.fn(async () => null),
  getWolfForceFieldChoice: vi.fn(async () => null),
  commitWolfBoardingDefenceChoice: vi.fn(),
  commitWolfRangeActionChoice: vi.fn(),
  commitWolfForceFieldChoice: vi.fn(),
  popShipConfetti: vi.fn(),
  releaseConsoleRole: vi.fn().mockResolvedValue(undefined),
  selectConsoleRole: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/pressDispatchService', () => ({
  dismissPressDispatch: vi.fn(),
  publishPressDispatch: vi.fn(),
}));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirestoreModule>()),
  subscribeConnectedPlayers: vi.fn(() => vi.fn()),
  subscribeSessionPlayers: vi.fn(() => vi.fn()),
  subscribeShuttleDeparture: vi.fn((_sessionId, _shuttleId, onDeparture) => {
    onDeparture(null);
    return vi.fn();
  }),
}));
const { dismissPressDispatch, publishPressDispatch } = await import('@/lib/pressDispatchService');
const { releaseConsoleRole, selectConsoleRole } = await import('@/lib/sessionService');
const { subscribeConnectedPlayers, subscribeSessionPlayers } = await import('@/lib/firestore');
const { subscribeShuttleDeparture } = await import('@/lib/firestore');
const { requestScout } = await import('@/lib/scoutRequestService');

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function reachedTransit(holderUid: string, transitRequestId = 'transit-arrived') {
  return {
    status: 'in-transit' as const,
    requestId: 'departure-1', transitRequestId,
    shuttleId: 'starlight', holderUid, fleetGroupId: 'fleet-1',
    destinationShipId: 'icebreaker', cycle: 2, controlRevision: 3,
    requestedAt: '2026-01-01T00:10:00.000Z', revision: 1, currentPosition: { x: 0, y: 0, z: 0 },
    destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
    velocity: { x: 0.004, y: -0.002, z: 0.004 },
    departedAt: '2026-01-01T00:10:01.000Z', arrivesAt: '2026-01-01T00:11:01.000Z',
  };
}

function cargoPhase(state: TurnPhase['airspace']['state']): { currentTurn: number; turnPhase: TurnPhase } {
  return {
    currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state, tickerActive: true, pressAccess: false },
    },
  };
}

function prepareBlacksmithRepairState() {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    activeRoleIds: ['icebreaker-engineer'], activeVesselIds: ['icebreaker'],
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['icebreaker'], shipId: 'icebreaker',
      currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shuttleDockings: [{ shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'now' }],
    shuttleFuelled: { blacksmith: true },
    shuttleControl: { blacksmith: {
      shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'u1',
      holderUid: 'u1', revision: 2,
    } },
    shipDamage: { icebreaker: { damagedSystemIds: ['reactor', 'storage'], destroyed: false } },
    shipResources: { icebreaker: { ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2 } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'icebreaker-engineer',
    activeConsoleRoleId: 'icebreaker-engineer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  return useSessionStore.getState();
}

/** The wire stale reply for this exact Blacksmith repair request. */
function staleBlacksmithReply(payload: CommandPayload) {
  return {
    status: 'stale', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: 'blacksmith',
    expectedHostShipId: 'icebreaker', systemIds: [...(payload.systemIds as string[])].sort(),
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRepairRevision: 0, currentRepairRevision: 0,
    expectedCycle: 3, currentCycle: 3,
  };
}

/** The wire reply for a committed Blacksmith repair of this exact request. */
const blacksmithRepairReply = (patch: Readonly<Record<string, unknown>> = {}) => (payload: CommandPayload) => ({
  status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, shuttleId: 'blacksmith',
  hostShipId: 'icebreaker', systemIds: [...(payload.systemIds as string[])].sort(), materialsRemaining: 4,
  cycle: payload.expectedCycle, repairRevision: (payload.expectedRepairRevision as number) + 1, ...patch,
});

/** The Blacksmith repair commands the console sent. */
const blacksmithRepairCalls = () =>
  shuttleCommands.calls.filter(({ callable }) => callable === 'repairConsolesFromBlacksmith');

/** Answer the next Blacksmith repairs in order; every other shuttle command keeps its committed reply. */
function answerBlacksmithRepairs(...answers: ((payload: CommandPayload) => unknown)[]): void {
  shuttleCommands.handle((callable, payload) => {
    if (callable !== 'repairConsolesFromBlacksmith') return committedShuttleReply(callable, payload);
    const answer = answers.shift();
    if (!answer) throw new Error('No Blacksmith repair reply left.');
    return answer(payload);
  });
}

beforeEach(() => {
  dismantlingPanelMock.render.mockClear();
  endeavourResearchMocks.read.mockReset();
  endeavourResearchMocks.advance.mockReset();
  endeavourEcmMocks.read.mockReset();
  endeavourEcmMocks.activate.mockReset();
  endeavourResearchMocks.read.mockResolvedValue({
    status: 'ready', sessionId: 's1', cycle: 3, researchRevision: 0,
    cadence: { cycle: 3, revision: 0, choices: [] }, progress: {},
    tracks: [{ trackId: 'reactor', name: 'Reactor', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 8, complete: false }],
    shepherdOre: 10,
    fieldUpgradeState: { upgradeRevision: 0, targetsUsedThisCycle: 0 },
  });
  endeavourResearchMocks.advance.mockResolvedValue(undefined);
  endeavourEcmMocks.read.mockResolvedValue({
    status: 'ready', sessionId: 's1', cycle: 3, controlRevision: 4,
    researchComplete: false, device: { status: 'ready', revision: 0 },
    pursuit: { groupId: 'fleet-1', current: 8 },
  });
  endeavourEcmMocks.activate.mockResolvedValue(undefined);
  vi.mocked(requestScout).mockReset();
  vi.mocked(requestScout).mockResolvedValue(undefined as never);
  vi.mocked(selectConsoleRole).mockReset();
  vi.mocked(selectConsoleRole).mockResolvedValue(undefined);
  vi.mocked(releaseConsoleRole).mockReset();
  vi.mocked(releaseConsoleRole).mockResolvedValue(undefined);
  vi.mocked(publishPressDispatch).mockReset();
  vi.mocked(publishPressDispatch).mockResolvedValue(undefined);
  vi.mocked(dismissPressDispatch).mockReset();
  vi.mocked(dismissPressDispatch).mockResolvedValue(undefined);
  vi.mocked(subscribeConnectedPlayers).mockReset();
  vi.mocked(subscribeConnectedPlayers).mockReturnValue(vi.fn());
  vi.mocked(subscribeSessionPlayers).mockReset();
  vi.mocked(subscribeSessionPlayers).mockReturnValue(vi.fn());
  vi.mocked(subscribeShuttleDeparture).mockReset();
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture(null);
    return vi.fn();
  });
  shuttleCommands = createInMemoryCommandTransport(committedShuttleReply);
  movementServer.beginShuttleTransit.mockReset();
  movementServer.beginShuttleTransit.mockResolvedValue(undefined);
  movementServer.retargetShuttleTransit.mockReset();
  movementServer.retargetShuttleTransit.mockResolvedValue(undefined);
  movementServer.completeShuttleArrival.mockReset();
  movementServer.completeShuttleArrival.mockResolvedValue({
    hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:00:00.000Z',
  });
  sessionStorage.clear();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby', ownerUid: 'u1',
    activeRoleIds: ['press-officer'],
    shuttleDockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' },
    ],
    shuttleVisitLog: [{
      id: 'visit-1', shuttleId: 'snn-press-shuttle', shipId: 'dione',
      action: 'docked', occurredAt: 'SESSION START',
    }],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setMode('console');
});

it('shows permissioned dismantling to the active Philia holder with a live target-ship projection', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    phase: 'active',
    activeRoleIds: ['dione-engineer', 'dione-captain'],
    activeVesselIds: ['dione'],
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleControl: {
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer',
        ownerUid: 'u1', holderUid: 'u1', revision: 2 },
    },
    shipDamage: { dione: { damagedSystemIds: ['reactor'], destroyed: false } },
  });
  state.setMe({
    ...state.me!, role: 'player', assignedRoleId: 'dione-engineer',
    activeConsoleRoleId: 'dione-engineer', replacementStatus: null,
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(<MemoryRouter initialEntries={['/shuttles/philia']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(dismantlingPanelMock.render).toHaveBeenCalledWith(expect.objectContaining({
    mode: 'proposer',
    sessionId: 's1',
    currentPlayerUid: 'u1',
    craftId: 'philia',
    targetShipId: 'dione',
    damagedSystemIds: ['reactor'],
    connection: 'live',
    canAct: true,
  }));
});

it('shows Macaw permissioned dismantling to the Capybara Captain holding it at its docked host', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    phase: 'active',
    activeRoleIds: ['capybara-captain', 'capybara-recycler', 'dione-captain'],
    activeVesselIds: ['capybara', 'dione'],
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' }],
    shuttleControl: {
      macaw: { shuttleId: 'macaw', ownerRoleId: 'capybara-captain',
        ownerUid: 'u1', holderUid: 'u1', revision: 3 },
    },
    shipDamage: { capybara: { damagedSystemIds: [], destroyed: false } },
  });
  state.setMe({
    ...state.me!, role: 'player', assignedRoleId: 'capybara-captain',
    activeConsoleRoleId: 'capybara-captain', replacementStatus: null,
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(<MemoryRouter initialEntries={['/shuttles/macaw']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(dismantlingPanelMock.render).toHaveBeenCalledWith(expect.objectContaining({
    mode: 'proposer', craftId: 'macaw', targetShipId: 'capybara', connection: 'live', canAct: true,
  }));
});

// #645 round 4: the Macaw's return names its captain's console with the ship once.
it('returns the Capybara Captain from the Macaw to "Capybara Captain console", naming the ship once', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    phase: 'active',
    activeRoleIds: ['capybara-captain', 'capybara-recycler', 'dione-captain'],
    activeVesselIds: ['capybara', 'dione'],
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' }],
    shuttleControl: {
      macaw: { shuttleId: 'macaw', ownerRoleId: 'capybara-captain',
        ownerUid: 'u1', holderUid: 'u1', revision: 3 },
    },
    shipDamage: { capybara: { damagedSystemIds: [], destroyed: false } },
  });
  state.setMe({
    ...state.me!, role: 'player', assignedRoleId: 'capybara-captain',
    activeConsoleRoleId: 'capybara-captain', replacementStatus: null,
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(<MemoryRouter initialEntries={['/shuttles/macaw']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(screen.getByRole('link', { name: 'Back to Capybara Captain console' }))
    .toHaveAttribute('href', '/ships/capybara/roles/capybara-captain');
});

it('keeps permissioned dismantling inactive for stale snapshots and out of GM consoles', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    phase: 'active',
    activeRoleIds: ['dione-engineer', 'dione-captain'],
    activeVesselIds: ['dione'],
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleControl: {
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer',
        ownerUid: 'u1', holderUid: 'u1', revision: 2 },
    },
  });
  state.setMe({
    ...state.me!, role: 'player', assignedRoleId: 'dione-engineer',
    activeConsoleRoleId: 'dione-engineer', replacementStatus: null,
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('cache');
  const staleView = render(<MemoryRouter initialEntries={['/shuttles/philia']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);
  expect(dismantlingPanelMock.render).toHaveBeenCalledWith(expect.objectContaining({
    connection: 'connecting', canAct: false,
  }));

  staleView.unmount();
  dismantlingPanelMock.render.mockClear();
  act(() => state.setMe({ ...state.me!, role: 'gm' }));
  render(<MemoryRouter initialEntries={['/shuttles/philia']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);
  expect(dismantlingPanelMock.render).not.toHaveBeenCalled();
});

it('keeps a rejected Press claim locked and provides a keyboard return to Independent Stations', async () => {
  const user = userEvent.setup();
  vi.mocked(selectConsoleRole).mockRejectedValueOnce(new Error('Role already held.'));

  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/console" element={<p>Independent Stations</p>} />
        <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
      </Routes>
    </MemoryRouter>,
  );

  const cover = screen.getByRole('button', { name: /open newspaper confetti cover/i });
  expect(cover).toBeDisabled();
  await waitFor(() => expect(selectConsoleRole).toHaveBeenCalledWith('press-officer'));
  expect(cover).toBeDisabled();
  const back = screen.getByRole('link', { name: /back to independent stations/i });
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Independent Stations')).toBeInTheDocument();
  expect(releaseConsoleRole).not.toHaveBeenCalled();
});

it('does not claim the Press role while another console is held', async () => {
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'admiral' });

  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/ships/aegis/roles/admiral" element={<p>Admiral console</p>} />
        <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Admiral console')).toBeInTheDocument();
  await act(async () => { await Promise.resolve(); });
  expect(selectConsoleRole).not.toHaveBeenCalled();
});

it('returns a Union engineer from Wobbly to the paired engineering console', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: recommendedRoleIds(14),
  });
  state.setMe({
    ...state.me!,
    activeConsoleRoleId: 'joint-engineering-quellon-refinery',
  });

  render(
    <MemoryRouter initialEntries={['/shuttles/wobbly']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/union/roles/:roleId" element={<p>Joint Engineering console</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /u\.s\. wobbly/i })).toBeInTheDocument();
  expect(screen.getByText(/security teams, strytium ore, fuel, food, water, and materials/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Recharge' })).toBeInTheDocument();
  expect(screen.getByText(/when fuelled, charge one console per coordination phase/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();
  const back = screen.getByRole('link', { name: /back to joint engineering union/i });
  expect(back).toHaveAttribute('href', '/union/roles/joint-engineering-quellon-refinery');
  back.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Joint Engineering console')).toBeInTheDocument();
});

it('opens Ally with its Shepherd / Icebreaker Union envelope and returns by keyboard', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['joint-engineering-shepherd-icebreaker'],
    shuttleDockings: [],
    shuttleFuelled: { ally: true },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'joint-engineering-shepherd-icebreaker' });

  render(
    <MemoryRouter initialEntries={['/shuttles/ally']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/union/roles/:roleId" element={<p>Joint Engineering console</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'U.S. Ally' })).toBeInTheDocument();
  expect(screen.getByText('Shepherd / Icebreaker Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(/in transit/i);
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams, strytium ore, fuel, food, water, and materials'))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Repair' })).toBeInTheDocument();
  expect(screen.getByText(/repair up to 2 consoles.*4 materials each/i))
    .toBeInTheDocument();
  expect(screen.queryByText(/permission.*damage consoles instead to gain 3 materials each/i)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Fuelled repair' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*repair consoles on a second ship/i)).toBeInTheDocument();
  expect(screen.queryByText(/fuelled.*repair or scrap/i)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();

  const back = screen.getByRole('link', { name: /back to joint engineering union/i });
  expect(back).toHaveAttribute('href', '/union/roles/joint-engineering-shepherd-icebreaker');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Joint Engineering console')).toBeInTheDocument();
});

it('gives the Press Officer a dispatch desk that publishes to the fleet ticker', async () => {
  const user = userEvent.setup();
  const me = useSessionStore.getState().me!;
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'press-officer' });
  useSessionStore.getState().setConnection('live');
  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes><Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} /></Routes>
    </MemoryRouter>,
  );

  const desk = screen.getByRole('region', { name: 'Press dispatch desk' });
  const publish = screen.getByRole('button', { name: 'Publish dispatch' });
  expect(publish).toBeDisabled();
  await user.type(screen.getByRole('textbox', { name: 'Dispatch' }), 'Convoy arrival confirmed');
  await user.click(publish);
  expect(publishPressDispatch).toHaveBeenCalledWith('Convoy arrival confirmed', shuttleClient);
  expect(desk).toHaveTextContent('Dispatch transmitted');
});

it('keeps the claimed Press Officer dispatch desk actionable during Turn 0', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setMe({ ...state.me!, activeConsoleRoleId: 'press-officer' });
  state.setSession({ ...state.session!, currentTurn: 0 });
  state.setConnection('live');
  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes><Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} /></Routes>
    </MemoryRouter>,
  );

  const desk = screen.getByRole('region', { name: 'Press dispatch desk' });
  const textbox = screen.getByRole('textbox', { name: 'Dispatch' });
  const publish = screen.getByRole('button', { name: 'Publish dispatch' });
  expect(textbox).toBeEnabled();
  await user.type(textbox, 'Turn Zero press check');
  await user.click(publish);
  expect(publishPressDispatch).toHaveBeenCalledWith('Turn Zero press check', shuttleClient);
  expect(desk).toHaveTextContent('Dispatch transmitted');
  expect(screen.queryByText('Turn 0 // Awaiting Iris Authentication')).not.toBeInTheDocument();
});

it('shows every current dispatch and dismisses only the selected dispatch', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setMe({ ...state.me!, activeConsoleRoleId: 'press-officer' });
  state.setSession({
    ...state.session!,
    pressDispatch: {
      dispatches: [
        { id: 'dispatch-1', text: 'SNN // Convoy arrival confirmed' },
        { id: 'dispatch-2', text: 'SNN // Water rationing lifted' },
      ],
      revision: 2,
    },
  });
  state.setConnection('live');
  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes><Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} /></Routes>
    </MemoryRouter>,
  );

  const desk = screen.getByRole('region', { name: 'Press dispatch desk' });
  expect(desk).toHaveTextContent('Current dispatches');
  expect(desk).toHaveTextContent('SNN // Convoy arrival confirmed');
  expect(desk).toHaveTextContent('SNN // Water rationing lifted');
  await user.click(screen.getByRole('button', {
    name: 'Dismiss dispatch: SNN // Convoy arrival confirmed',
  }));

  expect(dismissPressDispatch).toHaveBeenCalledWith('dispatch-1', shuttleClient);
  expect(desk).toHaveTextContent('Dispatch dismissed');
  expect(desk).toHaveTextContent('SNN // Convoy arrival confirmed');
  expect(desk).toHaveTextContent('SNN // Water rationing lifted');
});

it('uses the shared full-screen shuttlecraft console template for SNN', () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes><Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} /></Routes>
    </MemoryRouter>,
  );

  expect(container.querySelector('.ship-console.shuttle-console')).toHaveAttribute(
    'data-console-kind', 'shuttlecraft',
  );
  expect(screen.getByRole('heading', { name: /snn.*system news network/i })).toBeInTheDocument();
  const description = screen.getByText(/carries the system news network/i);
  const assignment = screen.getByText('Role assignment');
  const captain = screen.getByText('Press Officer // Captain');
  expect(assignment.tagName).toBe('DT');
  expect(captain.tagName).toBe('DD');
  expect(description.compareDocumentPosition(captain))
    .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getByRole('region', { name: /shuttle systems/i })).toHaveTextContent(
    /docked.*dione/i,
  );
  expect(screen.queryByText(/travel log/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: /shuttle travel log/i })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: /newspaper confetti dispenser/i })).toBeInTheDocument();
});

it('lets a GM return from the shuttle console to role selection', async () => {
  const user = userEvent.setup();
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({ ...me, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test',
    claimedAt: '2026-01-01T00:00:00.000Z',
  });
  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('link', { name: /leave shuttle/i }));
  expect(screen.getByText('Role selection')).toBeInTheDocument();
  expect(selectConsoleRole).not.toHaveBeenCalled();
});

it('lets a non-GM Press holder release authority through a keyboard return', async () => {
  const user = userEvent.setup();
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'press-officer' });

  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/console" element={<p>Independent Stations</p>} />
        <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
      </Routes>
    </MemoryRouter>,
  );

  // #671: the release control says plainly that it releases the Press.
  const back = screen.getByRole('button', { name: 'Release the Press' });
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(releaseConsoleRole).toHaveBeenCalledOnce();
  expect(await screen.findByText('Independent Stations')).toBeInTheDocument();
});

// #671: the holder's brief link is on Roles, so the Press console needs a
// visible return there that keeps the Press. Browser Back must not be the only
// way to reach Roles without giving the Press up.
it('returns a Press holder to Independent Stations with the keyboard and keeps the Press', async () => {
  const user = userEvent.setup();
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'press-officer' });

  render(
    <MemoryRouter initialEntries={['/console', '/press']} initialIndex={1}>
      <Routes>
        <Route path="/console" element={<p>Independent Stations</p>} />
        <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
      </Routes>
    </MemoryRouter>,
  );

  const back = screen.getByRole('link', { name: 'Back to Independent Stations' });
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');

  expect(await screen.findByText('Independent Stations')).toBeInTheDocument();
  expect(releaseConsoleRole).not.toHaveBeenCalled();
  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe('press-officer');
});

it('returns a Press holder to role selection when the GM disables Press', () => {
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected test session state.');
  useSessionStore.getState().setSession({ ...session, activeRoleIds: [], pressEnabled: false });
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'press-officer' });

  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Role selection')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /snn.*system news network/i })).not.toBeInTheDocument();
});

it('opens a printed shipboard shuttle for its owning role and returns by keyboard', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['quellon-explorer'],
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/hummingbird']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/quellon/roles/quellon-explorer" element={<p>Quellon Explorer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'P.S. Hummingbird' })).toBeInTheDocument();
  expect(screen.getByText('Explorer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*quellon/i,
  );
  expect(screen.getByRole('heading', { name: 'Scout system' })).toBeInTheDocument();
  expect(screen.getByText('Food and water only')).toBeInTheDocument();
  expect(screen.getByText(/one system no more than 3 jumps from Quellon/i)).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*roll 2d6.*food.*water/i)).toBeInTheDocument();
  expect(screen.getByText(/exploration checks \+3 and mining checks \+1/i)).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Press dispatch desk' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Newspaper confetti dispenser' })).not.toBeInTheDocument();
  const back = screen.getByRole('link', { name: /back to quellon explorer console/i });
  expect(back).toHaveClass('ship-console__back', 'cic-text-button');
  expect(back).toHaveAttribute('href', '/ships/quellon/roles/quellon-explorer');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Quellon Explorer parent')).toBeInTheDocument();
});

// #596 (risk review S4b): the craft's console shows its boarding defence notice from this cycle's attack only.
it.each([[2, true], [1, false]] as const)('shows a craft\'s boarding defence notice from cycle %i: %s', (turn, shown) => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    currentTurn: 2,
    activeRoleIds: ['quellon-explorer'],
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleBoardingDefence: { hummingbird: { attackId: 'wolf-attack-1', turn, shipId: 'quellon', committed: 1,
      status: 'committed', updatedAt: '2026-10-03T12:00:00.000Z' } },
  } as never);
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/hummingbird']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
      </Routes>
    </MemoryRouter>,
  );

  const notice = screen.queryByRole('status', { name: 'Boarding defence' });
  if (shown) {
    expect(notice).toHaveTextContent('Boarding defence // 1 Security Team from this craft is defending the Quellon ' +
      'against Wolf boarders.');
  } else expect(notice).toBeNull();
});

it('lets the current Highwall holder run its fuelled third mining operation', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['icebreaker-miner'], activeVesselIds: ['icebreaker'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'now' }],
    shuttleFuelled: { highwall: true },
    shuttleControl: { highwall: {
      shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    highwallMining: {
      cycle: 2, revision: 2,
      operations: [
        { requestId: 'one', resource: 'materials', rolls: [4], amount: 4 },
        { requestId: 'two', resource: 'ore', rolls: [2, 3, 5], amount: 10 },
      ],
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner',
    fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, cycle: 2, revision: 3,
    operation: { requestId: payload.requestId, resource: 'ore', rolls: [4, 5, 6], amount: 15 },
    cargo: { ore: 25, materials: 4 },
  }));

  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <MemoryRouter initialEntries={['/shuttles/highwall']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>
  </CommandClientContext.Provider>);

  const panel = screen.getByRole('region', { name: 'Highwall mining operations' });
  expect(within(panel).getByText(/operations remaining.*1 of 3/i)).toBeVisible();
  expect(within(panel).getByRole('list', { name: 'Highwall mining results' })).toHaveTextContent(
    /operation 2.*2 \+ 3 \+ 5 = 10 ore/i,
  );
  await user.click(within(panel).getByRole('button', { name: 'Roll 3d6 strytium ore' }));
  expect(transport.calls).toEqual([{ callable: 'runHighwallMining', payload: { sessionId: 's1',
    requestId: expect.any(String), resource: 'ore', expectedRevision: 2, expectedControlRevision: 4, expectedCycle: 2 } }]);
  expect(await within(panel).findByRole('status')).toHaveTextContent(/4 \+ 5 \+ 6 = 15 strytium ore/i);
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnPhase: {
      ...useSessionStore.getState().session!.turnPhase!,
      timerPause: {
        window: 'open', remainingMs: 60_000,
        pausedAt: '2099-09-21T12:01:00.000Z',
      },
    },
  }));
  expect(within(panel).getByRole('button', { name: 'Roll 1d6 materials' })).toBeDisabled();
  expect(within(panel).getByText(/requires the Coordination Phase/i)).toBeVisible();
  const unpausedPhase = { ...useSessionStore.getState().session!.turnPhase! };
  delete unpausedPhase.timerPause;
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnPhase: {
      ...unpausedPhase,
      openAirspaceEndsAt: '2020-09-21T12:15:00.000Z',
    },
  }));
  expect(within(panel).getByRole('button', { name: 'Roll 3d6 strytium ore' })).toBeDisabled();
});

it('lets the current holder transfer only Hummingbird printed cargo while docked', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  expect(cargo).toHaveTextContent('Docked at Quellon');
  expect(screen.getByRole('option', { name: 'Food' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Water' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Strytium Ore' })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Resource'), 'food');
  expect(cargo).toHaveTextContent('Host // 10 // Shuttle // 1');
  await user.clear(screen.getByLabelText('Amount'));
  await user.type(screen.getByLabelText('Amount'), '2');
  await user.click(screen.getByRole('button', { name: 'Load shuttle' }));
  await waitFor(() => expect(shuttleCommands.calls).toEqual([cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 2, expectedControlRevision: 3 })]));
  expect(await screen.findByText('Loaded 2 Food.')).toHaveAttribute('role', 'status');
});

it('shows normalised copy, not server text, and no exact retry when the server rejects a cargo transfer', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1', holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => {
    throw Object.assign(new Error('raw server detail'), {
      code: 'functions/unavailable', details: { commandError: 'stale-revision' },
    });
  });
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await waitFor(() => expect(within(cargo).getByRole('status')).toHaveTextContent(
    'The live session changed before this command committed. Refresh the live state and retry.',
  ));
  expect(cargo).not.toHaveTextContent('raw server detail');
  expect(within(cargo).queryByRole('button', { name: 'Retry exact cargo request' })).not.toBeInTheDocument();
});

it('keeps docked cargo transfers truthful outside the Coordination window for every shuttle', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('restricted'),
    activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const view = render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  expect(within(cargo).getByRole('button', { name: 'Load shuttle' })).toBeDisabled();
  expect(within(cargo).getByRole('button', { name: 'Unload shuttle' })).toBeDisabled();
  expect(within(cargo).getByText(
    'Cargo transfers are closed during Team Phase. They open when the Coordination Phase begins.',
  )).toBeVisible();
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  expect(shuttleCommands.calls).toEqual([]);

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...cargoPhase('lifted'),
  }));
  expect(within(cargo).getByRole('button', { name: 'Load shuttle' })).toBeEnabled();
  expect(within(cargo).queryByText(/Cargo transfers are closed/i)).not.toBeInTheDocument();
  view.unmount();

  // No current server phase is never treated as an open window.
  prepareColonelChepuState();
  act(() => {
    const withoutPhase = { ...useSessionStore.getState().session! };
    delete withoutPhase.turnPhase;
    useSessionStore.getState().setSession(withoutPhase);
  });
  renderColonelWorkspaceWithChepu('/shuttles/chepu');
  const chepu = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(chepu).getByLabelText('Resource'), 'securityTeams');
  expect(within(chepu).getByRole('button', { name: 'Load shuttle' })).toBeDisabled();
  expect(within(chepu).getByText('Cargo transfers open during the Coordination Phase.')).toBeVisible();
  expect(screen.getByRole('link', { name: /back to refinery 124 p.d.f. colonel console/i })).toBeVisible();
  expect(shuttleCommands.calls).toEqual([]);
});

it('shows cargo transfer pending and retries an uncertain result with the exact receipt identity', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const response = deferred<void>();
  answerShuttleCommands(() => response.promise.then(() => { throw callableTimeout(); }),
    (payload) => cargoReply(payload, 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  expect(await within(cargo).findByRole('status')).toHaveTextContent(/transferring 2 food/i);
  expect(within(cargo).getByRole('button', { name: 'Load shuttle' })).toBeDisabled();

  await act(async () => response.resolve());
  expect(await within(cargo).findByRole('button', { name: 'Retry exact cargo request' })).toBeVisible();
  expect(within(cargo).getByRole('status')).toHaveTextContent(/result is uncertain/i);

  await user.click(within(cargo).getByRole('button', { name: 'Retry exact cargo request' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[0]).toEqual(cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 2, expectedControlRevision: 3 }));
  // The exact retry reuses the original request id, so the server reads that receipt.
  expect(shuttleCommands.calls[1]).toEqual(shuttleCommands.calls[0]);
  await waitFor(() => expect(within(cargo).getByRole('status')).toHaveTextContent('Loaded 2 Food.'));
});

it('lets an already-sent uncertain cargo transfer replay its receipt after the Coordination window closes', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => { throw callableTimeout(); }, (payload) => cargoReply(payload, 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    <Route path="/console" element={<p>Role selection</p>} />
    <Route path="/ships/:shipId/roles/:roleId" element={<p>Owner console</p>} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  expect(await within(cargo).findByRole('button', { name: 'Retry exact cargo request' })).toBeEnabled();

  // Team Phase begins: new transfers close, but the sent request may still read its receipt.
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...cargoPhase('restricted'),
  }));
  expect(within(cargo).getByRole('button', { name: 'Load shuttle' })).toBeDisabled();
  const retry = within(cargo).getByRole('button', { name: 'Retry exact cargo request' });
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[0]).toEqual(cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 1, expectedControlRevision: 3 }));
  expect(shuttleCommands.calls[1]).toEqual(shuttleCommands.calls[0]);
  await waitFor(() => expect(within(cargo).getByRole('status')).toHaveTextContent('Loaded 1 Food.'));
  await user.click(screen.getByRole('link', { name: /back to/i }));
  expect(screen.getByText(/owner console|role selection/i)).toBeVisible();
});

it('scopes uncertain cargo recovery to its holder and reconciles a fresh transfer for the next holder', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer', 'quellon-engineer'],
    activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'quellon-explorer',
    activeConsoleRoleId: 'quellon-explorer', seatId: 'seat-1', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const originalMe = useSessionStore.getState().me!;
  const response = deferred<void>();
  answerShuttleCommands(() => response.promise.then(() => { throw callableTimeout(); }),
    (payload) => cargoReply(payload), (payload) => cargoReply(payload, 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await act(async () => response.resolve());
  expect(within(cargo).getByRole('button', { name: 'Retry exact cargo request' })).toBeVisible();

  act(() => {
    state.setSession({
      ...useSessionStore.getState().session!,
      shuttleControl: { hummingbird: {
        shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
        holderUid: 'u2', revision: 4,
      } },
    });
    state.setMe({ ...useSessionStore.getState().me!, uid: 'u2', displayName: 'New Holder',
      assignedRoleId: 'quellon-engineer', activeConsoleRoleId: 'quellon-engineer',
      seatId: 'seat-2', fleetGroupId: 'fleet-1' });
    state.setSessionSnapshotFreshness('cache');
  });

  expect(within(cargo).queryByRole('button', { name: 'Retry exact cargo request' })).not.toBeInTheDocument();
  expect(within(cargo).queryByText(/The cargo transfer result is uncertain/i)).not.toBeInTheDocument();
  expect(within(cargo).getByLabelText('Resource')).toHaveValue('');
  expect(within(cargo).getByRole('button', { name: 'Load shuttle' })).toBeDisabled();
  expect(within(cargo).getByText(/fresh live server snapshot/i)).toBeVisible();

  act(() => {
    state.setSession({
      ...useSessionStore.getState().session!,
      shipResources: { quellon: { ore: 0, fuel: 3, food: 8, water: 8, materials: 0, securityTeams: 2 } },
      shuttleCargo: { hummingbird: { food: 3, water: 2 } },
      shuttleControl: { hummingbird: {
        shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
        holderUid: 'u2', revision: 4,
      } },
    });
    state.setSessionSnapshotFreshness('server');
  });

  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '1');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[1]).toEqual(cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 1, expectedControlRevision: 4 }));
  expect(shuttleCommands.calls[1]?.payload.requestId).not.toBe(shuttleCommands.calls[0]?.payload.requestId);
  await waitFor(() => expect(within(cargo).getByRole('status')).toHaveTextContent('Loaded 1 Food.'));

  act(() => {
    state.setSession({
      ...useSessionStore.getState().session!,
      shuttleControl: { hummingbird: {
        shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
        holderUid: 'u1', revision: 5,
      } },
    });
    state.setMe({ ...originalMe });
    state.setSessionSnapshotFreshness('server');
  });

  expect(within(cargo).queryByText('Loaded 1 Food.')).not.toBeInTheDocument();
  expect(within(cargo).getByRole('button', { name: 'Retry exact cargo request' })).toBeVisible();
  expect(within(cargo).getByRole('status')).toHaveTextContent(/result is uncertain/i);
  await user.click(within(cargo).getByRole('button', { name: 'Retry exact cargo request' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(3));
  expect(shuttleCommands.calls[0]).toEqual(cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 2, expectedControlRevision: 3 }));
  expect(shuttleCommands.calls[2]).toEqual(shuttleCommands.calls[0]);
});

it('keeps the cargo draft and waits for the newer control snapshot when stale result arrives first', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const pending = deferred<void>();
  answerShuttleCommands((payload) => pending.promise.then(() => staleCargoReply(payload, 4)));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await act(async () => pending.resolve());

  expect(within(cargo).getByLabelText('Resource')).toHaveValue('food');
  expect(within(cargo).getByLabelText('Amount')).toHaveValue(2);
  expect(shuttleCommands.calls).toHaveLength(1);
  expect(within(cargo).queryByRole('button', { name: /retry cargo transfer/i })).not.toBeInTheDocument();
  expect(within(cargo).getByRole('status')).toHaveTextContent(/waiting for the live shuttle control/i);

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
  }));
  const retry = await within(cargo).findByRole('button', { name: 'Retry cargo transfer with current revision' });
  await user.click(retry);
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[1]).toEqual(cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 2, expectedControlRevision: 4 }));
});

it('uses an already-arrived newer control snapshot when stale response arrives later', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const pending = deferred<void>();
  answerShuttleCommands((payload) => pending.promise.then(() => staleCargoReply(payload, 4)));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
  }));
  await act(async () => pending.resolve());

  expect(within(cargo).getByLabelText('Resource')).toHaveValue('food');
  expect(within(cargo).getByLabelText('Amount')).toHaveValue(2);
  expect(shuttleCommands.calls).toHaveLength(1);
  await user.click(await within(cargo).findByRole('button', {
    name: 'Retry cargo transfer with current revision',
  }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[1]).toEqual(cargoPayload({ shuttleId: 'hummingbird', resourceId: 'food', direction: 'load', amount: 2, expectedControlRevision: 4 }));
});

it('drops stale cargo recovery when the acting role changes while the request is pending', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const pending = deferred<void>();
  answerShuttleCommands((payload) => pending.promise.then(() => staleCargoReply(payload, 4)));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'another-role',
  }));
  await act(async () => pending.resolve());

  expect(within(cargo).queryByRole('button', { name: /retry cargo transfer/i })).not.toBeInTheDocument();
  expect(within(cargo).queryByText(/Loaded 2 Food/i)).not.toBeInTheDocument();
});

it('drops stale cargo recovery when the fleet group changes while the request is pending', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const pending = deferred<void>();
  answerShuttleCommands((payload) => pending.promise.then(() => staleCargoReply(payload, 4)));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  act(() => {
    useSessionStore.getState().setMe({
      ...useSessionStore.getState().me!, fleetGroupId: 'fleet-2',
    });
    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      shuttleControl: { hummingbird: {
        shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
        holderUid: 'u1', revision: 4,
      } },
    });
  });
  await act(async () => pending.resolve());

  expect(within(cargo).queryByRole('button', { name: /retry cargo transfer/i })).not.toBeInTheDocument();
  expect(within(cargo).queryByText(/Loaded 2 Food/i)).not.toBeInTheDocument();
});

function prepareEvacuationState() {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 3,
    activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon', 'capybara'],
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2026-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['quellon', 'capybara'], shipId: 'quellon',
      currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shipSurvivors: { quellon: 30_000, capybara: 13_000 },
    shuttleEvacuations: { hummingbird: { cycle: 3, moved: 2_000, revision: 4 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

it('offers only printed-track survivor transfers within the shuttle cycle allowance', async () => {
  const user = userEvent.setup();
  prepareEvacuationState();
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const evacuation = screen.getByRole('region', { name: 'Survivor evacuation' });
  expect(evacuation).toHaveTextContent('3,000 of 5,000 survivors remain available for this shuttle this cycle.');
  await user.selectOptions(screen.getByLabelText('Receiving ship'), 'capybara');
  expect(screen.getByRole('option', { name: '2,000' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: '5,000' })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Survivors'), '2000');
  await user.click(screen.getByRole('button', { name: 'Move survivors' }));
  await waitFor(() => expect(shuttleCommands.calls).toEqual([{ callable: 'evacuateShuttleSurvivorsCommand', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'hummingbird', destinationShipId: 'capybara',
    amount: 2_000, expectedControlRevision: 3, expectedCycle: 3, expectedEvacuationRevision: 4,
  } }]));
  expect(await screen.findByText('Moved 2,000 survivors to Capybara.')).toHaveAttribute('role', 'status');
});

it('shows normalised copy, not server text, when a survivor evacuation is rejected', async () => {
  const user = userEvent.setup();
  prepareEvacuationState();
  shuttleCommands.handle(() => {
    throw Object.assign(new Error('raw server detail'), {
      code: 'functions/failed-precondition', details: { commandError: 'stale-revision' },
    });
  });
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await user.selectOptions(screen.getByLabelText('Receiving ship'), 'capybara');
  await user.selectOptions(screen.getByLabelText('Survivors'), '2000');
  await user.click(screen.getByRole('button', { name: 'Move survivors' }));
  expect(await screen.findByText(
    'The live session changed before this command committed. Refresh the live state and retry.',
  )).toBeVisible();
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('keeps survivor destinations inside the projected fleet group and closes invalid transfer windows', async () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 3,
    activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon', 'capybara', 'dione'],
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2026-09-21T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['quellon', 'capybara'], shipId: 'quellon',
      currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shipSurvivors: { quellon: 30_000, capybara: 13_000, dione: 12_000 },
    populationAlerts: { quellon: {
      shipId: 'quellon', shipName: 'Quellon', population: 30_000,
      targetGmInstanceIds: ['gm-1'], createdAt: '2026-09-21T12:00:00.000Z',
    } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const evacuation = screen.getByRole('region', { name: 'Survivor evacuation' });
  expect(within(evacuation).queryByRole('option', { name: 'Dione' })).not.toBeInTheDocument();
  expect(within(evacuation).getByRole('option', { name: 'Capybara' })).toBeInTheDocument();
  expect(screen.getByLabelText('Receiving ship')).toBeDisabled();
  expect(screen.getByText('Survivor transfers open during Coordination Phase.')).toBeVisible();
  expect(screen.getByText("Resolve this ship's survivor alert before another transfer.")).toBeVisible();
  expect(shuttleCommands.calls).toEqual([]);
});

it('opens Endeavour for the Shepherd Scientist with every printed registration fact', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    phase: 'active', currentTurn: 3,
    activeRoleIds: ['shepherd-scientist'],
    activeVesselIds: ['shepherd', 'aegis'],
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['shepherd', 'aegis'],
      knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2099-09-23T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-23T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'SESSION START' }],
    shuttleControl: { endeavour: {
      shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'shepherd-scientist',
    activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1' });
  // The Endeavour reads go through the command module, which needs the live server snapshot.
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  // The ECM use panel is mounted only once the server reports the ECM Device
  // as built (S1, commit 9b6ce5f0); construction is a separate panel.
  endeavourResearchMocks.read.mockResolvedValue({
    status: 'ready', sessionId: 's1', cycle: 3, researchRevision: 0,
    cadence: { cycle: 3, revision: 0, choices: [] }, progress: {},
    tracks: [{ trackId: 'reactor', name: 'Reactor', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 8, complete: false }],
    shepherdOre: 10,
    fieldUpgradeState: { upgradeRevision: 0, targetsUsedThisCycle: 0 },
    scienceDevices: {
      revision: 1, ecmBuilt: true, detectorBuilt: false, ecmUsed: false,
      shepherdMaterials: 10, buildCosts: { 'ecm-device': null, 'wolf-agent-detector': 10 },
    },
  });

  render(
    <MemoryRouter initialEntries={['/shuttles/endeavour']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/shepherd/roles/shepherd-scientist" element={<p>Shepherd Scientist parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'R.S.S. Endeavour' })).toBeInTheDocument();
  expect(screen.getByText('Scientist // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*shepherd/i,
  );
  expect(screen.getByText(/one system each cycle.*regardless of range/i)).toBeInTheDocument();
  expect(screen.getByText(/up to 2 consoles per cycle.*target ship.*material cost.*fuelled.*2 additional/i)).toBeInTheDocument();
  expect(screen.getByText(/science checks \+3/i)).toBeInTheDocument();
  expect(screen.queryByText(/cargo transfer/i)).not.toBeInTheDocument();
  expect(await screen.findByRole('region', { name: 'Endeavour research controls' })).toBeVisible();
  expect(await screen.findByRole('region', { name: 'Endeavour field-upgrade purchase controls' })).toBeVisible();
  expect(await screen.findByRole('region', { name: 'Endeavour ECM Device controls' })).toBeVisible();
  expect(await screen.findByText('Complete ECM Device research before use.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Advance standard research' })).toBeEnabled();
  expect(screen.getByRole('list', { name: 'Research progress' })).toHaveTextContent(
    'Reactor: 0 of 5 boxes crossed; next field-upgrade cost is 8 materials.',
  );
  expect(await screen.findByRole('region', { name: 'Science device construction controls' })).toHaveTextContent(
    /ECM Device \/\/ Built.*Wolf Agent Detector \/\/ Unbuilt.*10 materials from Shepherd/s,
  );
  expect(endeavourResearchMocks.read).toHaveBeenCalledTimes(1);

  const back = screen.getByRole('link', { name: /back to shepherd scientist console/i });
  expect(back).toHaveAttribute('href', '/ships/shepherd/roles/shepherd-scientist');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Shepherd Scientist parent')).toBeInTheDocument();
});

it('opens Condor on the Quellon Engineer route with its recharge and cargo envelope', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['quellon-engineer'],
    shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'SESSION START' }],
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-engineer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/condor']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/quellon/roles/quellon-engineer" element={<p>Quellon Engineer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'P.S. Condor' })).toBeInTheDocument();
  expect(screen.getByText('Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(/docked.*quellon/i);
  expect(screen.getByText('Security teams, strytium ore, fuel, food, water, and materials')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Recharge' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*charge one console.*immediate maintenance effect resolves immediately/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();
  expect(screen.getByText(/host ship.*security teams.*boarding defence/i)).toBeInTheDocument();

  const back = screen.getByRole('link', { name: /back to quellon engineer console/i });
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Quellon Engineer parent')).toBeInTheDocument();
});

it('opens Maliades on its Dione Engineer route and returns by keyboard', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['dione-engineer'],
    shuttleDockings: [{ shuttleId: 'maliades', shipId: 'dione', dockedAt: 'SESSION START' }],
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'dione-engineer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/maliades']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/dione/roles/dione-engineer" element={<p>Dione Engineer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'F.S.F. Maliades' })).toBeInTheDocument();
  expect(screen.getByText('Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*dione/i,
  );
  expect(screen.getByRole('heading', { name: 'Damage capacity' })).toBeInTheDocument();
  expect(screen.getByText(/up to 3 damage.*destroyed.*fuelled.*1 material per point/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Medium range' })).toBeInTheDocument();
  expect(screen.getByText(/at most 1 die.*4\+.*wrapping between 1 and 6/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Short range' })).toBeInTheDocument();
  expect(screen.getByText(/up to 2 dice.*2\+.*different target/i)).toBeInTheDocument();
  expect(screen.queryByText(/cargo transfer/i)).not.toBeInTheDocument();
  const back = screen.getByRole('link', { name: /back to dione engineer console/i });
  expect(back).toHaveClass('ship-console__back', 'cic-text-button');
  expect(back).toHaveAttribute('href', '/ships/dione/roles/dione-engineer');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Dione Engineer parent')).toBeInTheDocument();
});

it('opens Blacksmith on its Icebreaker Engineer route with its repair and cargo envelope', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['icebreaker-engineer'],
    shuttleDockings: [{ shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'SESSION START' }],
    shuttleFuelled: { blacksmith: true },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'icebreaker-engineer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/blacksmith']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/icebreaker/roles/icebreaker-engineer" element={<p>Icebreaker Engineer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'C.S.S. Blacksmith' })).toBeInTheDocument();
  expect(screen.getByText('Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*icebreaker/i,
  );
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams, strytium ore, fuel, food, water, and materials'))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Repair' })).toBeInTheDocument();
  expect(screen.getByText(/repair up to 2 consoles at 4 materials each.*permission.*damage consoles instead to gain 3 materials each/i))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Fuelled repair' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*repair consoles on a second ship/i)).toBeInTheDocument();
  expect(screen.queryByText(/fuelled.*repair or scrap/i)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();

  const back = screen.getByRole('link', { name: /back to icebreaker engineer console/i });
  expect(back).toHaveClass('ship-console__back', 'cic-text-button');
  expect(back).toHaveAttribute('href', '/ships/icebreaker/roles/icebreaker-engineer');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Icebreaker Engineer parent')).toBeInTheDocument();
});

it('repairs selected Icebreaker consoles through the live Blacksmith control', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    activeRoleIds: ['icebreaker-engineer'], activeVesselIds: ['icebreaker'],
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['icebreaker'], shipId: 'icebreaker',
      currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shuttleDockings: [{ shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'now' }],
    shuttleFuelled: { blacksmith: true },
    shuttleControl: { blacksmith: {
      shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'u1',
      holderUid: 'u1', revision: 2,
    } },
    shipDamage: { icebreaker: { damagedSystemIds: ['reactor', 'storage'], destroyed: false } },
    shipResources: { icebreaker: { ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2 } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'icebreaker-engineer',
    activeConsoleRoleId: 'icebreaker-engineer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  answerBlacksmithRepairs(blacksmithRepairReply());
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}>
    <Routes><Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} /></Routes>
  </MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  expect(repair).toHaveTextContent(/materials.*12.*remaining.*2/i);
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('checkbox', { name: 'Storage' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toEqual([{ callable: 'repairConsolesFromBlacksmith', payload: {
    sessionId: 's1', requestId: expect.any(String), systemIds: ['reactor', 'storage'],
    expectedControlRevision: 2, expectedRepairRevision: 0, expectedCycle: 3,
    expectedHostShipId: 'icebreaker',
  } }]));
  expect(await screen.findByText(/repaired 2 consoles.*4 materials remain/i)).toHaveAttribute('role', 'status');

  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  const liveSession = useSessionStore.getState().session!;
  act(() => {
    state.setSession({
      ...liveSession,
      turnPhase: {
        ...liveSession.turnPhase!,
        timerPause: {
          window: 'open', remainingMs: 0, pausedAt: '2099-09-21T12:01:00.000Z',
        },
      },
    });
  });
  await waitFor(() => expect(within(repair).getByRole('button', {
    name: 'Repair selected consoles',
  })).toBeDisabled());
});

it('shows normalised copy, not server text, when a Blacksmith repair is rejected', async () => {
  const user = userEvent.setup();
  answerBlacksmithRepairs(() => {
    throw Object.assign(new Error('raw server detail: repair ledger rev 0 != 1'), { code: 'functions/permission-denied' });
  });
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    activeRoleIds: ['icebreaker-engineer'], activeVesselIds: ['icebreaker'],
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['icebreaker'], shipId: 'icebreaker',
      currentCoordinate: '0000', knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shuttleDockings: [{ shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'now' }],
    shuttleFuelled: { blacksmith: true },
    shuttleControl: { blacksmith: {
      shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'u1',
      holderUid: 'u1', revision: 2,
    } },
    shipDamage: { icebreaker: { damagedSystemIds: ['reactor'], destroyed: false } },
    shipResources: { icebreaker: { ore: 0, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2 } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'icebreaker-engineer',
    activeConsoleRoleId: 'icebreaker-engineer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}>
    <Routes><Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} /></Routes>
  </MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));

  expect(await screen.findByText('This command is not available to the current station.')).toBeVisible();
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('keeps an eligible Blacksmith selection and waits for the newer live projection before explicit retry', async () => {
  const user = userEvent.setup();
  const state = prepareBlacksmithRepairState();
  const response = deferred<unknown>();
  answerBlacksmithRepairs(() => response.promise, blacksmithRepairReply());
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('checkbox', { name: 'Storage' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(1));
  const original = blacksmithRepairCalls()[0]!.payload;
  await act(async () => response.resolve(staleBlacksmithReply(original)));

  expect(await within(repair).findByText(/waiting for the current live projection before retrying/i))
    .toBeInTheDocument();
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeChecked();
  expect(within(repair).getByRole('checkbox', { name: 'Storage' })).toBeChecked();
  expect(within(repair).queryByRole('button', { name: 'Retry repair with current revisions' }))
    .not.toBeInTheDocument();
  expect(blacksmithRepairCalls()).toHaveLength(1);

  const current = useSessionStore.getState().session!;
  act(() => state.setSession({
    ...current,
    shuttleControl: { blacksmith: { ...current.shuttleControl!.blacksmith!, revision: 3 } },
  }));
  const retry = await within(repair).findByRole('button', { name: 'Retry repair with current revisions' });
  await user.click(retry);
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(2));
  const retried = blacksmithRepairCalls()[1]!.payload;
  expect(retried).toMatchObject({
    systemIds: ['reactor', 'storage'], expectedControlRevision: 3,
    expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'icebreaker',
  });
  expect(retried.requestId).not.toBe(original.requestId);
  expect(await screen.findByText(/repaired 2 consoles.*4 materials remain/i))
    .toHaveAttribute('role', 'status');
});

it('does not offer Blacksmith retry from a future-cycle repair ledger', async () => {
  const user = userEvent.setup();
  const state = prepareBlacksmithRepairState();
  const response = deferred<unknown>();
  answerBlacksmithRepairs(() => response.promise, blacksmithRepairReply());
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(1));
  const original = blacksmithRepairCalls()[0]!.payload;
  const current = state.session!;
  act(() => state.setSession({
    ...current,
    shuttleControl: { blacksmith: { ...current.shuttleControl!.blacksmith!, revision: 3 } },
    blacksmithRepairs: {
      cycle: 4, revision: 3, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }],
    },
  }));
  await act(async () => response.resolve(staleBlacksmithReply(original)));

  expect(await screen.findByText(/Blacksmith repair authority changed/i)).toBeInTheDocument();
  expect(within(repair).queryByRole('button', { name: 'Retry repair with current revisions' }))
    .not.toBeInTheDocument();
  expect(blacksmithRepairCalls()).toHaveLength(1);
});

it('allows a connected fleet-group player holding handed-off Blacksmith to repair under their role', async () => {
  const user = userEvent.setup();
  const state = prepareBlacksmithRepairState();
  const current = state.session!;
  act(() => state.setSession({
    ...current,
    shuttleControl: { blacksmith: { ...current.shuttleControl!.blacksmith!, ownerUid: 'engineer-owner' } },
  }));
  state.setMe({ ...state.me!, assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain' });
  answerBlacksmithRepairs(blacksmithRepairReply({ materialsRemaining: 8 }));
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toEqual([{ callable: 'repairConsolesFromBlacksmith', payload: {
    sessionId: 's1', requestId: expect.any(String), systemIds: ['reactor'], expectedControlRevision: 2,
    expectedRepairRevision: 0, expectedCycle: 3, expectedHostShipId: 'icebreaker',
  } }]));
  expect(await screen.findByText(/repaired 1 console.*8 materials remain/i)).toHaveAttribute('role', 'status');
});

it('uses a live Blacksmith projection that arrived before its stale response', async () => {
  const user = userEvent.setup();
  const state = prepareBlacksmithRepairState();
  const response = deferred<unknown>();
  answerBlacksmithRepairs(() => response.promise, blacksmithRepairReply());
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('checkbox', { name: 'Storage' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(1));
  const original = blacksmithRepairCalls()[0]!.payload;
  const current = state.session!;
  act(() => state.setSession({
    ...current,
    shuttleControl: { blacksmith: { ...current.shuttleControl!.blacksmith!, revision: 3 } },
  }));
  await act(async () => response.resolve(staleBlacksmithReply(original)));

  const retry = await within(repair).findByRole('button', { name: 'Retry repair with current revisions' });
  expect(retry).toBeEnabled();
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeChecked();
  await user.click(retry);
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(2));
  const retried = blacksmithRepairCalls()[1]!.payload;
  expect(retried.expectedControlRevision).toBe(3);
  expect(retried.requestId).not.toBe(original.requestId);
});

it('drops Blacksmith stale recovery when holder authority changes while the request is pending', async () => {
  const user = userEvent.setup();
  const state = prepareBlacksmithRepairState();
  const response = deferred<unknown>();
  answerBlacksmithRepairs(() => response.promise, blacksmithRepairReply());
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(1));
  const original = blacksmithRepairCalls()[0]!.payload;
  const current = state.session!;
  act(() => state.setSession({
    ...current,
    shuttleControl: { blacksmith: { ...current.shuttleControl!.blacksmith!, holderUid: 'other', revision: 3 } },
  }));
  await act(async () => response.resolve(staleBlacksmithReply(original)));

  await waitFor(() => expect(within(repair).queryByRole('button', {
    name: 'Retry repair with current revisions',
  })).not.toBeInTheDocument());
  expect(blacksmithRepairCalls()).toHaveLength(1);
});

it('opens Black Sheep on its Shepherd Engineer route with the owned recharge envelope', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['shepherd-engineer'],
    shuttleDockings: [{ shuttleId: 'black-sheep', shipId: 'shepherd', dockedAt: 'SESSION START' }],
    shuttleFuelled: { 'black-sheep': true },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'shepherd-engineer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/black-sheep']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/shepherd/roles/shepherd-engineer" element={<p>Shepherd Engineer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'R.S.S. Black Sheep' })).toBeInTheDocument();
  expect(screen.getByText('Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*shepherd/i,
  );
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams, strytium ore, fuel, food, water, and materials'))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Recharge' })).toBeInTheDocument();
  expect(screen.getByText(/when fuelled.*charge one console.*immediate maintenance effect.*resolves immediately/i))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();

  const back = screen.getByRole('link', { name: /back to shepherd engineer console/i });
  expect(back).toHaveClass('ship-console__back', 'cic-text-button');
  expect(back).toHaveAttribute('href', '/ships/shepherd/roles/shepherd-engineer');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Shepherd Engineer parent')).toBeInTheDocument();
});

it('opens Chacau on its Refinery 124 Engineer route with its repair and cargo envelope', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'),
    activeRoleIds: ['refinery-124-engineer'],
    shuttleDockings: [{ shuttleId: 'chacau', shipId: 'refinery-124', dockedAt: 'SESSION START' }],
    shuttleFuelled: { chacau: true },
    shuttleControl: { chacau: {
      shuttleId: 'chacau', ownerRoleId: 'refinery-124-engineer', ownerUid: 'u1',
      holderUid: 'u1', revision: 1,
    } },
    shipDamage: { 'refinery-124': { damagedSystemIds: ['reactor'], destroyed: false } },
    shipResources: { 'refinery-124': {
      ore: 2, fuel: 4, food: 11, water: 9, materials: 12, securityTeams: 2,
    } },
    shuttleCargo: { chacau: { ore: 1 } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'refinery-124-engineer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(
    <MemoryRouter initialEntries={['/shuttles/chacau']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/refinery-124/roles/refinery-124-engineer" element={<p>Refinery 124 Engineer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'G.S. Chacau' })).toBeInTheDocument();
  expect(screen.getByText('Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(/docked.*refinery 124/i);
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams, strytium ore, fuel, food, water, and materials'))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Repair' })).toBeInTheDocument();
  expect(screen.getByText(/repair up to 2 consoles.*4 materials each\./i))
    .toBeInTheDocument();
  expect(screen.queryByText(/permission.*damage consoles instead to gain 3 materials each/i)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Fuelled repair' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*repair consoles on a second ship/i)).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Chacau console repair' })).toBeInTheDocument();
  expect(screen.queryByText(/fuelled.*repair or scrap/i)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'ore');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '1');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await waitFor(() => expect(shuttleCommands.calls).toEqual([cargoPayload({ shuttleId: 'chacau', resourceId: 'ore', direction: 'load', amount: 1, expectedControlRevision: 1 })]));
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Loaded 1 Strytium Ore.');

  const back = screen.getByRole('link', { name: /back to refinery 124 engineer console/i });
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Refinery 124 Engineer parent')).toBeInTheDocument();
});

it('opens Starlight on its Wing Commander route with its routed operation envelope', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['wing-commander'],
    shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }],
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'wing-commander' });

  render(
    <MemoryRouter initialEntries={['/shuttles/starlight']}>
      <Routes><Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'I.C.S.S. Starlight' })).toBeInTheDocument();
  expect(screen.getByText('Wing Commander // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*aegis/i,
  );
  expect(screen.getByRole('heading', { name: 'Scouting' })).toBeInTheDocument();
  expect(screen.getByText(/no more than 2 jumps from AEGIS.*fuelled.*second system/i)).toBeInTheDocument();
  expect(screen.getByText(/exploration checks \+3 and salvage checks \+1/i)).toBeInTheDocument();
  expect(screen.queryByText(/cargo transfer/i)).not.toBeInTheDocument();
});

it.each([
  ['starlight', 'wing-commander', 'aegis'],
  ['hummingbird', 'quellon-explorer', 'quellon'],
  ['endeavour', 'shepherd-scientist', 'shepherd'],
] as const)('lets the current %s owner record a scouting request from the shuttle route', async (
  shuttleId, roleId, anchorShipId,
) => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: [roleId], activeVesselIds: [anchorShipId],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2099-01-01T00:00:00.000Z',
      openAirspaceEndsAt: '2099-01-01T00:10:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  });
  state.setMe({ ...state.me!, role: 'player', assignedRoleId: roleId, seatId: roleId,
    replacementRoleId: null, activeConsoleRoleId: roleId });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(<MemoryRouter initialEntries={[`/shuttles/${shuttleId}`]}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const identity = shuttleId[0]!.toUpperCase() + shuttleId.slice(1);
  const controls = await screen.findByRole('region', { name: `${identity} scouting request` });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  // The panel records the request through its command client's transport.
  await waitFor(() => expect(requestScout).toHaveBeenCalledWith(expect.objectContaining({
    entitlementId: shuttleId, targetCoordinate: '5143', requestId: expect.any(String),
  }), shuttleClient.transport));
  expect(await within(controls).findByText(/request recorded\. your private scouting report will arrive automatically/i)).toBeVisible();
});

it('opens Philia on its Dione Engineer route with its repair and cargo envelope', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['dione-engineer'],
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleFuelled: { philia: true },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'dione-engineer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/philia']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/dione/roles/dione-engineer" element={<p>Dione Engineer parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'F.S. Philia' })).toBeInTheDocument();
  expect(screen.getByText('Engineer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*dione/i,
  );
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams, strytium ore, fuel, food, water, and materials'))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Repair' })).toBeInTheDocument();
  expect(screen.getByText(/repair up to 2 consoles at 4 materials each.*permission.*damage consoles instead to gain 3 materials each/i))
    .toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Fuelled repair' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*repair consoles on a second ship/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Press dispatch desk' })).not.toBeInTheDocument();
  const back = screen.getByRole('link', { name: /back to dione engineer console/i });
  expect(back).toHaveClass('ship-console__back', 'cic-text-button');
  expect(back).toHaveAttribute('href', '/ships/dione/roles/dione-engineer');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Dione Engineer parent')).toBeInTheDocument();
});

it('opens Pallas on its Executive Officer route with its security and boarding envelope', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['executive-officer'],
    shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' }],
    shuttleFuelled: { pallas: true },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'executive-officer' });

  render(
    <MemoryRouter initialEntries={['/shuttles/pallas']}>
      <Routes><Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'I.C.S.S. Pallas' })).toBeInTheDocument();
  expect(screen.getByText('Executive Officer // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*aegis/i,
  );
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams only')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Cargo transfer' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();
  expect(screen.getByText(/defend with this craft’s security teams.*reroll up to 3 boarding dice/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Fuelled redeployment' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*chosen ship.*Boarding Action step begins/i)).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Press dispatch desk' })).not.toBeInTheDocument();
});

it('opens Chepu on its PDF Colonel route with its security and boarding envelope', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    activeRoleIds: ['refinery-124-pdf-colonel'],
    shuttleDockings: [{ shuttleId: 'chepu', shipId: 'refinery-124', dockedAt: 'SESSION START' }],
    shuttleFuelled: { chepu: true },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'refinery-124-pdf-colonel' });

  render(
    <MemoryRouter initialEntries={['/shuttles/chepu']}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/refinery-124/roles/refinery-124-pdf-colonel" element={<p>PDF Colonel parent</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'P.D.S. Chepu' })).toBeInTheDocument();
  expect(screen.getByText('P.D.F. Colonel // Captain')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(
    /docked.*refinery 124/i,
  );
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();
  expect(screen.getByText('Security teams only')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Cargo transfer' })).toBeInTheDocument();
  expect(screen.getByText(/security teams between the Chepu and its docked host ship/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Boarding defence' })).toBeInTheDocument();
  expect(screen.getByText(/host ship.*security teams.*boarding defence/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Fuelled redeployment' })).toBeInTheDocument();
  expect(screen.getByText(/fuelled.*chosen ship.*Boarding Action step begins/i)).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Chepu operational procedures' }))
    .not.toHaveTextContent(/away mission|search\s*&\s*rescue|salvage/i);

  const back = screen.getByRole('link', { name: /back to refinery 124 p.d.f. colonel console/i });
  expect(back).toHaveAttribute('href', '/ships/refinery-124/roles/refinery-124-pdf-colonel');
  back.focus();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('PDF Colonel parent')).toBeInTheDocument();
});

function prepareColonelChepuState(holderUid = 'u1') {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'),
    activeRoleIds: ['refinery-124-pdf-colonel'], activeVesselIds: ['refinery-124'],
    shipResources: { 'refinery-124': {
      ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 4,
    } },
    shuttleCargo: { chepu: { securityTeams: 1 } },
    shuttleDockings: [{ shuttleId: 'chepu', shipId: 'refinery-124', dockedAt: 'SESSION START' }],
    shuttleFuelled: { chepu: true },
    shuttleControl: { chepu: {
      shuttleId: 'chepu', ownerRoleId: 'refinery-124-pdf-colonel', ownerUid: 'u1',
      holderUid, revision: 5,
    } },
  });
  state.setMe({ ...state.me!, displayName: 'Colonel', assignedRoleId: 'refinery-124-pdf-colonel',
    activeConsoleRoleId: 'refinery-124-pdf-colonel', seatId: 'seat-colonel', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

function renderColonelWorkspaceWithChepu(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
        <Route path="/ships/refinery-124/roles/refinery-124-pdf-colonel" element={<>
          <h2>PDF Colonel workspace</h2>
          <AssignedShuttlecraft roleId="refinery-124-pdf-colonel" />
        </>} />
      </Routes>
    </MemoryRouter>,
  );
}

it('lets the Colonel open Chepu from the workspace, move only security teams, and see the committed result', async () => {
  const user = userEvent.setup();
  prepareColonelChepuState();
  answerShuttleCommands((payload) => {
    act(() => useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      shipResources: { 'refinery-124': {
        ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2,
      } },
      shuttleCargo: { chepu: { securityTeams: 3 } },
    }));
    return cargoReply(payload);
  });
  renderColonelWorkspaceWithChepu('/ships/refinery-124/roles/refinery-124-pdf-colonel');

  await user.click(screen.getByRole('link', { name: 'Open Chepu shuttle console' }));
  expect(screen.getByRole('heading', { name: 'P.D.S. Chepu' })).toBeInTheDocument();
  expect(selectConsoleRole).not.toHaveBeenCalled();
  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(control).toHaveTextContent('Current holder // Colonel');
  expect(screen.getByRole('region', { name: 'Shuttle systems' })).toHaveTextContent(/docked.*refinery 124/i);
  expect(screen.getByText('Fuelled this cycle')).toBeInTheDocument();

  const cargo = within(control).getByRole('region', { name: 'Shuttle cargo transfer' });
  expect(cargo).toHaveTextContent('Docked at Refinery 124');
  const resource = within(cargo).getByLabelText('Resource');
  expect(within(resource).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['Choose cargo', 'Security Teams']);
  await user.selectOptions(resource, 'securityTeams');
  expect(cargo).toHaveTextContent('Host // 4 // Shuttle // 1');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));

  await waitFor(() => expect(shuttleCommands.calls).toEqual([cargoPayload({ shuttleId: 'chepu', resourceId: 'securityTeams', direction: 'load', amount: 2, expectedControlRevision: 5 })]));
  expect(await within(cargo).findByRole('status')).toHaveTextContent('Loaded 2 Security Teams.');
  expect(cargo).toHaveTextContent('Host // 2 // Shuttle // 3');

  await user.click(screen.getByRole('link', { name: /back to refinery 124 p.d.f. colonel console/i }));
  expect(screen.getByRole('heading', { name: 'PDF Colonel workspace' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open Chepu shuttle console' })).toHaveAttribute('href', '/shuttles/chepu');
});

it('shows the Colonel truthful Chepu authority when another player holds it or it is not docked', () => {
  prepareColonelChepuState('u2');
  const view = renderColonelWorkspaceWithChepu('/shuttles/chepu');

  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(control).toHaveTextContent('Current holder // Connected player');
  expect(within(control).getByRole('button', { name: 'Reclaim control' })).toBeEnabled();
  expect(within(control).queryByRole('region', { name: 'Shuttle cargo transfer' })).not.toBeInTheDocument();
  expect(within(control).queryByRole('region', { name: 'Shuttle departure' })).not.toBeInTheDocument();
  expect(shuttleCommands.calls).toEqual([]);
  view.unmount();

  prepareColonelChepuState();
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, shuttleDockings: [],
  }));
  renderColonelWorkspaceWithChepu('/shuttles/chepu');
  const undocked = screen.getByRole('region', { name: 'Shuttle control' });
  expect(undocked).toHaveTextContent('Current holder // Colonel');
  expect(within(undocked).getByRole('region', { name: 'Shuttle departure' })).toBeInTheDocument();
  expect(within(undocked).queryByRole('region', { name: 'Shuttle cargo transfer' })).not.toBeInTheDocument();
});

it('keeps a Chepu security-team transfer pending and replays an uncertain result with its exact receipt', async () => {
  const user = userEvent.setup();
  prepareColonelChepuState();
  const response = deferred<void>();
  answerShuttleCommands(() => response.promise.then(() => { throw callableTimeout(); }),
    (payload) => cargoReply(payload, 'replayed'));
  renderColonelWorkspaceWithChepu('/shuttles/chepu');

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'securityTeams');
  await user.click(within(cargo).getByRole('button', { name: 'Unload shuttle' }));
  expect(await within(cargo).findByRole('status')).toHaveTextContent(/transferring 1 security teams/i);
  expect(within(cargo).getByRole('button', { name: 'Unload shuttle' })).toBeDisabled();

  await act(async () => response.resolve());
  expect(within(cargo).getByRole('status')).toHaveTextContent(/result is uncertain/i);
  await user.click(within(cargo).getByRole('button', { name: 'Retry exact cargo request' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[0]).toEqual(cargoPayload({ shuttleId: 'chepu', resourceId: 'securityTeams', direction: 'unload', amount: 1, expectedControlRevision: 5 }));
  expect(shuttleCommands.calls[1]).toEqual(shuttleCommands.calls[0]);
  await waitFor(() => expect(within(cargo).getByRole('status')).toHaveTextContent('Unloaded 1 Security Teams.'));
});

it('keeps the Colonel\'s unsent Chepu cargo choice through Back to the Colonel console without sending it', async () => {
  const user = userEvent.setup();
  prepareColonelChepuState();
  renderColonelWorkspaceWithChepu('/shuttles/chepu');

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'securityTeams');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(screen.getByRole('link', { name: /back to refinery 124 p.d.f. colonel console/i }));
  expect(screen.getByRole('heading', { name: 'PDF Colonel workspace' })).toBeInTheDocument();

  await user.click(screen.getByRole('link', { name: 'Open Chepu shuttle console' }));
  const restored = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  expect(within(restored).getByLabelText('Resource')).toHaveValue('securityTeams');
  expect(within(restored).getByLabelText('Amount')).toHaveValue(2);
  expect(within(restored).getByRole('button', { name: 'Load shuttle' })).toBeEnabled();
  expect(within(restored).queryByRole('status')).not.toBeInTheDocument();
  expect(shuttleCommands.calls).toEqual([]);
});

it('keeps an unsent Chepu cargo choice private to its own player, craft and dock', async () => {
  const user = userEvent.setup();
  prepareColonelChepuState();
  const view = renderColonelWorkspaceWithChepu('/shuttles/chepu');
  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'securityTeams');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '3');
  view.unmount();

  // A different holder on the same browser never sees the Colonel's draft.
  prepareColonelChepuState('u2');
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'u2' }));
  const other = renderColonelWorkspaceWithChepu('/shuttles/chepu');
  expect(within(screen.getByRole('region', { name: 'Shuttle cargo transfer' })).getByLabelText('Resource'))
    .toHaveValue('');
  other.unmount();

  // The same Colonel at a different dock starts from a clean choice.
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'u1' }));
  prepareColonelChepuState();
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    activeRoleIds: ['refinery-124-pdf-colonel', 'wing-commander'], activeVesselIds: ['refinery-124', 'aegis'],
    shuttleDockings: [{ shuttleId: 'chepu', shipId: 'aegis', dockedAt: 'CYCLE 1' }],
  }));
  renderColonelWorkspaceWithChepu('/shuttles/chepu');
  const moved = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  expect(within(moved).getByLabelText('Resource')).toHaveValue('');
  expect(within(moved).getByLabelText('Amount')).toHaveValue(1);
  expect(shuttleCommands.calls).toEqual([]);
});

it('keeps a GM-controlled Union shuttle out of the default roster', () => {
  render(
    <MemoryRouter initialEntries={['/shuttles/wobbly']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Role selection')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'U.S. Wobbly' })).not.toBeInTheDocument();
});


function ShuttleHistoryControls() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate(-1)}>History back</button><button onClick={() => navigate(1)}>History forward</button></>;
}

it('preserves owner authority and queued work through return, history and docking reconnect updates', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon', 'aegis'],
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'aegis', dockedAt: 'TURN 2' }], shuttleFuelled: { hummingbird: true } });
  state.setMe({ ...state.me!, seatId: 'held-seat', activeConsoleRoleId: 'quellon-explorer' });
  state.enqueueCommand({ id: 'pending-1', kind: 'popShipConfetti', payload: { sessionId: 's1', shipId: 'quellon', roleId: 'quellon-explorer' }, createdAt: '2026-01-01T00:00:00.000Z' });
  const identity = useSessionStore.getState().me;
  const pending = useSessionStore.getState().pendingCommands;
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><ShuttleHistoryControls /><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    <Route path="/ships/quellon/roles/quellon-explorer" element={<p>Quellon owner console</p>} />
    <Route path="/console" element={<p>Role selection parent</p>} />
  </Routes></MemoryRouter>);
  const backName = 'Back to Quellon Explorer console';
  expect(screen.getByRole('link', { name: backName })).toHaveAttribute('href', '/ships/quellon/roles/quellon-explorer');
  await user.click(screen.getByRole('link', { name: backName }));
  expect(screen.getByText('Quellon owner console')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'History back' }));
  expect(screen.getByRole('link', { name: backName })).toBeVisible();
  act(() => useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, shuttleDockings: [] }));
  expect(screen.getByRole('link', { name: backName })).toHaveAttribute('href', '/ships/quellon/roles/quellon-explorer');
  await user.click(screen.getByRole('button', { name: 'History forward' }));
  expect(screen.getByText('Quellon owner console')).toBeInTheDocument();
  expect(useSessionStore.getState().me).toEqual(identity);
  expect(useSessionStore.getState().pendingCommands).toEqual(pending);
  expect(useSessionStore.getState().session?.shuttleFuelled).toEqual({ hummingbird: true });
  expect(releaseConsoleRole).not.toHaveBeenCalled();
});

it('offers the safe role-selection parent when an ordinary shuttle owner ship becomes unavailable', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, activeRoleIds: ['dione-engineer'], activeVesselIds: ['aegis', 'dione'], dioneEnabled: true });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'dione-engineer' });
  render(<MemoryRouter initialEntries={['/shuttles/maliades']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    <Route path="/console" element={<p>Role selection parent</p>} />
  </Routes></MemoryRouter>);
  expect(screen.getByRole('link', { name: /Back to Dione Engineer console/ })).toBeVisible();
  act(() => useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, activeVesselIds: ['aegis'], dioneEnabled: false }));
  const back = screen.getByRole('link', { name: 'Back to role selection' });
  expect(back).toHaveAttribute('href', '/console');
  await user.click(back);
  expect(screen.getByText('Role selection parent')).toBeInTheDocument();
  expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe('dione-engineer');
  expect(releaseConsoleRole).not.toHaveBeenCalled();
});


it.each(SHUTTLECRAFT.filter(shuttle => {
  const role = findConsoleRole(shuttle.captainRoleId);
  return role && role.shipId !== 'press' && role.shipId !== 'joint-engineering-union';
}))('offers one canonical owning-console return for ordinary shuttle $id', (shuttle) => {
  const role = findConsoleRole(shuttle.captainRoleId)!;
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, activeRoleIds: [role.id], activeVesselIds: [role.shipId], dioneEnabled: true, capybaraEnabled: true, shuttleDockings: [] });
  state.setMe({ ...state.me!, activeConsoleRoleId: role.id });
  render(<MemoryRouter initialEntries={[`/shuttles/${shuttle.id}`]}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);
  const returns = screen.getAllByRole('link', { name: /^Back to / });
  expect(returns).toHaveLength(1);
  expect(returns[0]).toHaveAttribute('href', consoleRoleRoute(role.id));
  expect(returns[0]).toHaveAttribute('aria-label', returns[0]!.textContent);
  expect(releaseConsoleRole).not.toHaveBeenCalled();
});

it('replaces an unentitled deep link with the held console without claiming the requested shuttle', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, activeRoleIds: ['quellon-explorer', 'dione-engineer'] });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer' });
  render(<MemoryRouter initialEntries={['/console', '/shuttles/maliades']} initialIndex={1}><ShuttleHistoryControls /><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    <Route path="/ships/quellon/roles/quellon-explorer" element={<p>Held console</p>} />
    <Route path="/console" element={<p>Role selection parent</p>} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText('Held console')).toBeVisible();
  expect(selectConsoleRole).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'History back' }));
  expect(screen.getByText('Role selection parent')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'History forward' }));
  expect(screen.getByText('Held console')).toBeVisible();
  expect(selectConsoleRole).not.toHaveBeenCalled();
});

it('lets the printed owner hand shuttle control to a connected fleet-group player', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 0,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      state.me!,
      { ...state.me!, uid: 'u2', displayName: 'Miner', assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner' },
    ]);
    return vi.fn();
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await user.selectOptions(screen.getByLabelText('Hand off to'), 'u2');
  await user.click(screen.getByRole('button', { name: 'Hand off control' }));
  await waitFor(() => expect(shuttleCommands.calls).toEqual([{ callable: 'transferShuttleControlCommand', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'starlight',
    action: 'handoff', expectedRevision: 0, targetUid: 'u2',
  } }]));
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Shuttle control handed off.');
});

it('shows normalised copy, not server text, when a shuttle control handoff is rejected', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    shuttleControl: { starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1', holderUid: 'u1', revision: 0,
    } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([state.me!, { ...state.me!, uid: 'u2', displayName: 'Miner',
      assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner' }]);
    return vi.fn();
  });
  shuttleCommands.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/permission-denied' });
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await user.selectOptions(screen.getByLabelText('Hand off to'), 'u2');
  await user.click(screen.getByRole('button', { name: 'Hand off control' }));
  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(await within(control).findByText('This command is not available to the current station.')).toBeVisible();
  expect(control).not.toHaveTextContent('raw server detail');
});

it('rebinds the connected roster when a same-group GM is demoted on shuttle control', async () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 0,
      },
    },
  });
  state.setMe({
    ...state.me!, role: 'gm', assignedRoleId: 'wing-commander',
    activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1',
  });
  const stopOldRoster = vi.fn();
  vi.mocked(subscribeConnectedPlayers)
    .mockReturnValueOnce(stopOldRoster)
    .mockReturnValueOnce(vi.fn());

  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await waitFor(() => expect(subscribeConnectedPlayers).toHaveBeenCalledTimes(1));
  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, role: 'player',
  }));

  await waitFor(() => expect(subscribeConnectedPlayers).toHaveBeenCalledTimes(2));
  expect(stopOldRoster).toHaveBeenCalledTimes(1);
  expect(subscribeConnectedPlayers).toHaveBeenLastCalledWith('s1', expect.any(Function));
});

it('lets a fuelled service-shuttle holder add one host charge during Coordination', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'now' }],
    shuttleFuelled: { condor: true },
    shuttleControl: { condor: {
      shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { quellon: {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['condor'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { quellon: { damagedSystemIds: ['water-production'], destroyed: false } },
    shipResources: { quellon: {
      ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2,
    } },
    serviceShuttleRecharges: {},
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'quellon-engineer',
    activeConsoleRoleId: 'quellon-engineer', fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');

  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  expect(within(panel).queryByRole('option', { name: 'Jump Drive' })).not.toBeInTheDocument();
  expect(within(panel).queryByRole('option', { name: 'Water Production' })).not.toBeInTheDocument();
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  expect(within(panel).getByText(/effect resolves immediately/i)).toBeVisible();
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  await waitFor(() => expect(shuttleCommands.calls).toEqual([{ callable: 'rechargeHostConsoleFromShuttle', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'condor', consoleId: 'hydroponics',
    expectedControlRevision: 4, expectedMaintenanceRevision: 9, expectedCycle: 2,
    expectedHostShipId: 'quellon',
  } }]));
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent(/spent 1 water, generated 3 food/i);
});

it('shows normalised copy, not server text, when a service recharge is rejected', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'now' }],
    shuttleFuelled: { condor: true },
    shuttleControl: { condor: {
      shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: 'u1', holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { quellon: {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['condor'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { quellon: { damagedSystemIds: [], destroyed: false } },
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    serviceShuttleRecharges: {},
  });
  state.setMe({ ...state.me!, assignedRoleId: 'quellon-engineer',
    activeConsoleRoleId: 'quellon-engineer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/permission-denied' });
  });
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(await within(control).findByText('This command is not available to the current station.')).toBeVisible();
  expect(control).not.toHaveTextContent('raw server detail');
  expect(within(panel).queryByRole('button', { name: 'Retry exact recharge request' })).not.toBeInTheDocument();
});

it('preserves a service recharge selection and waits for current revisions before explicit retry', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'wobbly', shipId: 'refinery-124', dockedAt: 'now' }],
    shuttleFuelled: { wobbly: true },
    shuttleControl: { wobbly: {
      shuttleId: 'wobbly', ownerRoleId: 'joint-engineering-quellon-refinery', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { 'refinery-124': {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['wobbly'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { 'refinery-124': { damagedSystemIds: [], destroyed: false } },
    shipResources: { 'refinery-124': {
      ore: 8, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2,
    } },
    serviceShuttleRecharges: {},
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'joint-engineering-quellon-refinery',
    activeConsoleRoleId: 'joint-engineering-quellon-refinery', fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands((command) => ({
    status: 'stale', sessionId: 's1', requestId: command.requestId, actorUid: 'u1',
    shuttleId: 'wobbly', expectedHostShipId: 'refinery-124', hostShipId: 'refinery-124',
    consoleId: command.consoleId,
    expectedControlRevision: command.expectedControlRevision, currentControlRevision: 5,
    expectedMaintenanceRevision: command.expectedMaintenanceRevision, currentMaintenanceRevision: 10,
    expectedCycle: command.expectedCycle, currentCycle: 2,
    productionScrap: command.productionScrap ?? null,
    productionOreAmount: command.productionOreAmount ?? null,
  }), (command) => rechargeReply(command, 'Fuel Refinery: spent 4 ore, generated 4 fuel.'));
  render(<MemoryRouter initialEntries={['/shuttles/wobbly']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'fuel-refinery');
  await user.clear(within(panel).getByLabelText('Service recharge ore to refine'));
  await user.type(within(panel).getByLabelText('Service recharge ore to refine'), '4');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(1));
  const original = shuttleCommands.calls[0]!.payload;
  expect(within(panel).getByLabelText('Host console')).toHaveValue('fuel-refinery');
  expect(within(panel).getByLabelText('Service recharge ore to refine')).toHaveValue(4);
  expect(within(panel).getByText(/waiting for the live service recharge state/i)).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: 'Retry recharge with current revisions' }))
    .not.toBeInTheDocument();

  const current = useSessionStore.getState().session!;
  act(() => state.setSession({
    ...current,
    shuttleControl: { wobbly: { ...current.shuttleControl!.wobbly!, revision: 5 } },
    maintenanceCycles: { 'refinery-124': { ...current.maintenanceCycles!['refinery-124']!, revision: 10 } },
  }));
  await user.click(await within(panel).findByRole('button', { name: 'Retry recharge with current revisions' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  const retry = shuttleCommands.calls[1]!.payload;
  expect(retry).toMatchObject({
    shuttleId: 'wobbly', consoleId: 'fuel-refinery', expectedControlRevision: 5,
    expectedMaintenanceRevision: 10, expectedCycle: 2, expectedHostShipId: 'refinery-124',
    productionOreAmount: 4,
  });
  expect(retry.requestId).not.toBe(original.requestId);
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent(/spent 4 ore, generated 4 fuel/i);
});

it('retains the original request for exact replay after an uncertain result and closed Coordination', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'wobbly', shipId: 'refinery-124', dockedAt: 'now' }],
    shuttleFuelled: { wobbly: true },
    shuttleControl: { wobbly: {
      shuttleId: 'wobbly', ownerRoleId: 'joint-engineering-quellon-refinery', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { 'refinery-124': {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['wobbly'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { 'refinery-124': { damagedSystemIds: [], destroyed: false } },
    shipResources: { 'refinery-124': {
      ore: 8, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2,
    } },
    serviceShuttleRecharges: {},
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'joint-engineering-quellon-refinery',
    activeConsoleRoleId: 'joint-engineering-quellon-refinery', fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => {
    throw Object.assign(new Error('The recharge call is unavailable.'), { code: 'functions/unavailable' });
  }, (command) => rechargeReply(command, 'Fuel Refinery: spent 4 ore, generated 4 fuel.', 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/wobbly']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'fuel-refinery');
  await user.clear(within(panel).getByLabelText('Service recharge ore to refine'));
  await user.type(within(panel).getByLabelText('Service recharge ore to refine'), '4');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(1));
  const original = shuttleCommands.calls[0];
  expect(await within(panel).findByRole('button', { name: 'Retry exact recharge request' })).toBeVisible();

  const current = useSessionStore.getState().session!;
  act(() => state.setSession({
    ...current, currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
    },
    maintenanceCycles: { 'refinery-124': {
      ...current.maintenanceCycles!['refinery-124']!, turn: 3, revision: 10,
    } },
  }));
  await user.click(within(panel).getByRole('button', { name: 'Retry exact recharge request' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  // The exact replay resends the original payload, request id included.
  expect(shuttleCommands.calls[1]).toEqual(original);
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent(/spent 4 ore, generated 4 fuel/i);
});

it.each([
  [
    'a deterministic cross-cycle stale rejection',
    Object.assign(new Error('The Coordination cycle changed.'), {
      code: 'functions/failed-precondition', details: { commandError: 'stale-revision' },
    }),
    /old recharge request cannot carry into this cycle/i,
  ],
  [
    'a mixed transport code with a deterministic server rejection',
    Object.assign(new Error('The Coordination cycle changed.'), {
      code: 'functions/unavailable', details: { commandError: 'stale-revision' },
    }),
    /old recharge request cannot carry into this cycle/i,
  ],
])('does not offer exact replay after %s', async (_label, failure, expectedStatus) => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'wobbly', shipId: 'refinery-124', dockedAt: 'now' }],
    shuttleFuelled: { wobbly: true },
    shuttleControl: { wobbly: {
      shuttleId: 'wobbly', ownerRoleId: 'joint-engineering-quellon-refinery', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { 'refinery-124': {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['wobbly'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { 'refinery-124': { damagedSystemIds: [], destroyed: false } },
    shipResources: { 'refinery-124': {
      ore: 8, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2,
    } },
    serviceShuttleRecharges: {},
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'joint-engineering-quellon-refinery',
    activeConsoleRoleId: 'joint-engineering-quellon-refinery', fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => {
    const current = useSessionStore.getState().session!;
    act(() => state.setSession({
      ...current, currentTurn: 3,
      turnPhase: {
        turn: 3, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
        openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      },
      maintenanceCycles: { 'refinery-124': {
        ...current.maintenanceCycles!['refinery-124']!, turn: 3, revision: 10,
      } },
    }));
    throw failure;
  });
  render(<MemoryRouter initialEntries={['/shuttles/wobbly']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'fuel-refinery');
  await user.clear(within(panel).getByLabelText('Service recharge ore to refine'));
  await user.type(within(panel).getByLabelText('Service recharge ore to refine'), '4');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));

  expect(await screen.findByText(expectedStatus)).toBeVisible();
  expect(within(panel).queryByRole('button', { name: 'Retry exact recharge request' })).not.toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: 'Retry recharge with current revisions' })).not.toBeInTheDocument();
});

it('offers the exact recharge replay after an unclassified failure, whose outcome is unknown (C5)', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'wobbly', shipId: 'refinery-124', dockedAt: 'now' }],
    shuttleFuelled: { wobbly: true },
    shuttleControl: { wobbly: {
      shuttleId: 'wobbly', ownerRoleId: 'joint-engineering-quellon-refinery', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { 'refinery-124': {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['wobbly'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { 'refinery-124': { damagedSystemIds: [], destroyed: false } },
    shipResources: { 'refinery-124': {
      ore: 8, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2,
    } },
    serviceShuttleRecharges: {},
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'joint-engineering-quellon-refinery',
    activeConsoleRoleId: 'joint-engineering-quellon-refinery', fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => {
    const current = useSessionStore.getState().session!;
    act(() => state.setSession({
      ...current, currentTurn: 3,
      turnPhase: {
        turn: 3, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
        openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      },
      maintenanceCycles: { 'refinery-124': {
        ...current.maintenanceCycles!['refinery-124']!, turn: 3, revision: 10,
      } },
    }));
    throw new Error('The recharge outcome could not be classified.');
  });
  render(<MemoryRouter initialEntries={['/shuttles/wobbly']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'fuel-refinery');
  await user.clear(within(panel).getByLabelText('Service recharge ore to refine'));
  await user.type(within(panel).getByLabelText('Service recharge ore to refine'), '4');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));

  // A code-less failure may have committed, so the command module keeps its request id and the panel offers the replay.
  await user.click(await within(panel).findByRole('button', { name: 'Retry exact recharge request' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[1]).toEqual(shuttleCommands.calls[0]);
});

it.each([
  ['unfinished maintenance', {
    step: 1, revision: 8, turn: 2, results: {}, charges: [], refuelled: ['condor'],
  }, { damagedSystemIds: [], destroyed: false }, /complete host maintenance/i],
  ['stale maintenance', {
    step: 0, revision: 9, turn: 1, results: {}, charges: [], refuelled: ['condor'],
    completedAt: '2026-09-21T12:00:00.000Z',
  }, { damagedSystemIds: [], destroyed: false }, /complete host maintenance/i],
  ['destroyed host', {
    step: 0, revision: 9, turn: 2, results: {}, charges: [], refuelled: ['condor'],
    completedAt: '2026-09-21T12:00:00.000Z',
  }, { damagedSystemIds: [], destroyed: true }, /destroyed host cannot receive/i],
] as const)('does not offer eligible recharge targets for %s', (_label, maintenance, damage, guidance) => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['quellon-engineer'], activeVesselIds: ['quellon'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'now' }],
    shuttleFuelled: { condor: true },
    shuttleControl: { condor: {
      shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: 'u1',
      holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { quellon: maintenance },
    shipDamage: { quellon: damage }, serviceShuttleRecharges: {},
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'quellon-engineer',
    activeConsoleRoleId: 'quellon-engineer', fleetGroupId: 'fleet-1',
  });
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  expect(within(panel).getByText(guidance)).toBeVisible();
  expect(within(panel).getByLabelText('Host console')).toBeDisabled();
  expect(within(panel).getByRole('button', { name: 'Recharge console' })).toBeDisabled();
  expect(within(panel).queryByRole('option', { name: 'Hydroponics' })).not.toBeInTheDocument();
});

it('lets the current recipient enter without claiming the printed owner role', async () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
        holderUid: 'u1', revision: 1,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner', fleetGroupId: 'fleet-1' });
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([state.me!]);
    return vi.fn();
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(screen.getByRole('heading', { level: 1, name: /starlight/i })).toBeVisible();
  expect(screen.getByText(/current holder.*reporter/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Hand off control' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Back to assigned console' }))
    .toHaveAttribute('href', '/ships/icebreaker/roles/icebreaker-miner');
  expect(selectConsoleRole).not.toHaveBeenCalled();
});

it('lets the current holder request a local departure during open airspace without moving the shuttle', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shuttleDockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-01-01T00:00:00.000Z' },
    ],
    shuttleVisitLog: [],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 4,
      },
    },
  });
  state.setMe({
    ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(screen.getByText('Shuttle location // Docked // AEGIS')).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Destination ship'), 'icebreaker');
  await user.click(screen.getByRole('button', { name: 'Request departure' }));

  await waitFor(() => expect(sentShuttleCommands()).toEqual([{ callable: 'requestShuttleDeparture', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'starlight',
    destinationShipId: 'icebreaker', expectedControlRevision: 4, expectedCycle: 2,
  } }]));
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Departure requested to Icebreaker.');
  expect(screen.getByText('Shuttle location // Docked // AEGIS')).toBeVisible();
});

it('shows static movement copy, not server text, when the server reports a shuttle movement conflict', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'], activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-01-01T00:05:00.000Z', openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-01-01T00:00:00.000Z' }],
    shuttleControl: { starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1', holderUid: 'u1', revision: 4,
    } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  shuttleCommands.handle(() => {
    throw Object.assign(new Error('raw server detail'), {
      code: 'functions/failed-precondition',
      details: { commandError: 'conflict', movementConflict: {
        type: 'shuttle-movement-conflict', sessionId: 's1', shuttleId: 'starlight',
        current: { status: 'docked', docking: {
          shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-01-01T00:00:00.000Z',
        } },
      } },
    });
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await user.selectOptions(screen.getByLabelText('Destination ship'), 'icebreaker');
  await user.click(screen.getByRole('button', { name: 'Request departure' }));
  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(await within(control).findByText('Shuttle movement changed; the current server location is available.'))
    .toBeVisible();
  expect(control).not.toHaveTextContent('raw server detail');
});

it('disables departure as soon as the airspace deadline passes without a session update', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-28T12:00:00.000Z'));
  let unmount: () => void = () => undefined;
  try {
    const state = useSessionStore.getState();
    state.setSession({
      ...state.session!, phase: 'active', currentTurn: 2,
      activeRoleIds: ['wing-commander', 'icebreaker-miner'],
      activeVesselIds: ['aegis', 'icebreaker'],
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-09-28T11:59:00.000Z',
        openAirspaceEndsAt: '2026-09-28T12:00:30.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      shuttleDockings: [
        { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-09-28T11:00:00.000Z' },
      ],
      shuttleControl: { starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 4,
      } },
    });
    state.setMe({ ...state.me!, assignedRoleId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
    state.setConnection('live');
    state.setSessionSnapshotFreshness('server');
    ({ unmount } = render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>));

    const destination = screen.getByRole('combobox', { name: 'Destination ship' });
    const departure = screen.getByRole('button', { name: 'Request departure' });
    expect(destination).toBeEnabled();
    fireEvent.change(destination, { target: { value: 'icebreaker' } });
    expect(departure).toBeEnabled();

    act(() => vi.advanceTimersByTime(30_000));

    expect(destination).toBeDisabled();
    expect(departure).toBeDisabled();
    expect(screen.getByText('Departure requests open when airspace is open.')).toBeVisible();
    expect(sentShuttleCommands()).toEqual([]);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

// #617 round 2 (617-A1 extension, 0.5.99): the departure gate reads the session's server-time
// floor. This device clock reads 30 s before the window ends, but the session's server-written time
// is already 10 s past it. The client sends nothing; the server would refuse a late departure anyway.
it('keeps departure closed once the server-time floor has passed the airspace deadline, though this device clock runs behind', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-28T12:00:00.000Z'));
  let unmount: () => void = () => undefined;
  try {
    const state = useSessionStore.getState();
    state.setSession({
      ...state.session!, phase: 'active', currentTurn: 2,
      updatedAt: '2026-09-28T12:00:40.000Z',
      activeRoleIds: ['wing-commander', 'icebreaker-miner'],
      activeVesselIds: ['aegis', 'icebreaker'],
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-09-28T11:59:00.000Z',
        openAirspaceEndsAt: '2026-09-28T12:00:30.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      shuttleDockings: [
        { shuttleId: 'starlight', shipId: 'aegis', dockedAt: '2026-09-28T11:00:00.000Z' },
      ],
      shuttleControl: { starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 4,
      } },
    });
    state.setMe({ ...state.me!, assignedRoleId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander', fleetGroupId: 'fleet-1' });
    state.setConnection('live');
    state.setSessionSnapshotFreshness('server');
    ({ unmount } = render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>));

    expect(screen.getByRole('combobox', { name: 'Destination ship' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Request departure' })).toBeDisabled();
    expect(screen.getByText('Departure requests open when airspace is open.')).toBeVisible();
    expect(sentShuttleCommands()).toEqual([]);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

it('lets the SNN holder request departure during AEGIS-authorized restricted airspace', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2, pressEnabled: true,
    activeRoleIds: ['dione-captain'], activeVesselIds: ['dione', 'icebreaker'],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2099-01-01T00:10:00.000Z',
      openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [
      { shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-01-01T00:00:00.000Z' },
    ],
    shuttleVisitLog: [],
    shuttleControl: {
      'snn-press-shuttle': {
        shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u1',
        holderUid: 'u1', revision: 4,
      },
    },
  });
  state.setMe({
    ...state.me!, activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1',
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  render(<MemoryRouter initialEntries={['/press']}><Routes>
    <Route path="/press" element={<ShuttleConsole shuttleId="snn-press-shuttle" />} />
  </Routes></MemoryRouter>);

  const departure = screen.getByRole('region', { name: 'Shuttle departure' });
  expect(within(departure).getByLabelText('Destination ship')).toBeEnabled();
  await user.selectOptions(within(departure).getByLabelText('Destination ship'), 'icebreaker');
  await user.click(within(departure).getByRole('button', { name: 'Request departure' }));

  await waitFor(() => expect(shuttleCommands.calls).toEqual([{ callable: 'requestShuttleDeparture', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'snn-press-shuttle',
    destinationShipId: 'icebreaker', expectedControlRevision: 4, expectedCycle: 2,
  } }]));
});

it('shows an authorized departure as awaiting transit and hides departure controls from a non-holder', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'holder', revision: 3,
      },
    },
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(screen.getByRole('heading', { level: 1, name: /starlight/i })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Shuttle departure' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Request departure' })).not.toBeInTheDocument();
});

it('lets the holder enter transit from an authorized departure without a duplicate request', async () => {
  const user = userEvent.setup();
  const transitRequest = deferred<void>();
  movementServer.beginShuttleTransit.mockReturnValueOnce(transitRequest.promise);
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 3,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture({
      status: 'requested', requestId: 'departure-1', shuttleId: 'starlight',
      holderUid: 'u1', fleetGroupId: 'fleet-1', originShipId: 'aegis',
      destinationShipId: 'icebreaker', cycle: 2, controlRevision: 3,
      requestedAt: '2026-01-01T00:10:00.000Z',
    });
    return vi.fn();
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(screen.getByRole('region', { name: 'Shuttle departure' }))
    .toHaveTextContent('Departure requested to Icebreaker; ready to begin transit.');
  expect(screen.queryByRole('button', { name: 'Request departure' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Begin transit' }));
  expect(movementServer.beginShuttleTransit).toHaveBeenCalledWith({ sessionId: 's1', requestId: expect.any(String),
    shuttleId: 'starlight', expectedDepartureRequestId: 'departure-1', expectedControlRevision: 3, expectedCycle: 2 });
  expect(screen.getByText('Shuttle action pending. Waiting for the server to confirm this action.'))
    .toBeVisible();
  await act(async () => transitRequest.resolve());
  expect(within(screen.getByRole('region', { name: 'Shuttle control' })).getByRole('status', { name: '' })).toHaveTextContent('Transit begun to Icebreaker.');
});

it('shows normalised copy, not server text, when beginning transit is rejected', async () => {
  const user = userEvent.setup();
  movementServer.beginShuttleTransit.mockRejectedValueOnce(Object.assign(new Error('raw server detail'), {
    code: 'functions/permission-denied',
  }));
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'], activeVesselIds: ['aegis', 'icebreaker'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-01-01T00:05:00.000Z', openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: { starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1', holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture({
      status: 'requested', requestId: 'departure-1', shuttleId: 'starlight', holderUid: 'u1',
      fleetGroupId: 'fleet-1', originShipId: 'aegis', destinationShipId: 'icebreaker', cycle: 2,
      controlRevision: 3, requestedAt: '2026-01-01T00:10:00.000Z',
    });
    return vi.fn();
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: 'Begin transit' }));
  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(await within(control).findByText('This command is not available to the current station.')).toBeVisible();
  expect(control).not.toHaveTextContent('raw server detail');
});

it('shows authoritative transit without a docking or departure action', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'], shuttleDockings: [],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 3,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture({
      status: 'in-transit', requestId: 'departure-1', transitRequestId: 'transit-1',
      shuttleId: 'starlight', holderUid: 'u1', fleetGroupId: 'fleet-1',
      destinationShipId: 'icebreaker', cycle: 2, controlRevision: 3,
      requestedAt: '2026-01-01T00:10:00.000Z', revision: 1, currentPosition: { x: 0, y: 0, z: 0 },
      destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
      velocity: { x: 0.004, y: -0.002, z: 0.004 },
      departedAt: '2099-01-01T00:10:01.000Z', arrivesAt: '2099-01-01T00:11:01.000Z',
    });
    return vi.fn();
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(screen.getByText('Shuttle location // In transit')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Shuttle departure' })).toHaveTextContent('In transit to Icebreaker.');
  expect(screen.queryByRole('button', { name: /request departure|begin transit/i })).not.toBeInTheDocument();
  expect(movementServer.completeShuttleArrival).not.toHaveBeenCalled();
});

it('lets the current holder retarget an active shuttle leg without client position input', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker', 'dione'], shuttleDockings: [],
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 3,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture({
      status: 'in-transit', requestId: 'departure-1', transitRequestId: 'transit-1',
      shuttleId: 'starlight', holderUid: 'u1', fleetGroupId: 'fleet-1',
      destinationShipId: 'icebreaker', cycle: 2, controlRevision: 3, revision: 1, currentPosition: { x: 0, y: 0, z: 0 },
      destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
      velocity: { x: 0.004, y: -0.002, z: 0.004 },
      requestedAt: '2026-01-01T00:10:00.000Z',
      departedAt: '2099-01-01T00:10:01.000Z', arrivesAt: '2099-01-01T00:11:01.000Z',
    });
    return vi.fn();
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const departure = screen.getByRole('region', { name: 'Shuttle departure' });
  await user.selectOptions(within(departure).getByLabelText('New destination ship'), 'dione');
  await user.click(within(departure).getByRole('button', { name: 'Retarget shuttle' }));
  expect(movementServer.retargetShuttleTransit).toHaveBeenCalledWith({ sessionId: 's1', requestId: expect.any(String),
    shuttleId: 'starlight', transitRequestId: 'transit-1', destinationShipId: 'dione', expectedControlRevision: 3, expectedCycle: 2 });
  await waitFor(() => expect(within(screen.getByRole('region', { name: 'Shuttle control' })).getByRole('status', { name: '' }))
    .toHaveTextContent('Course changed to Dione.'));
});

it.each(['success', 'error'] as const)(
  'ignores a deferred old-session retarget %s callback without changing the new pending state',
  async (oldOutcome) => {
    const first = deferred<void>();
    const second = deferred<void>();
    movementServer.retargetShuttleTransit.mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const state = useSessionStore.getState();
    state.setSession({
      ...state.session!, phase: 'active', currentTurn: 2,
      activeRoleIds: ['wing-commander', 'icebreaker-miner'],
      activeVesselIds: ['aegis', 'icebreaker', 'dione'], shuttleDockings: [],
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2099-01-01T00:20:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      shuttleControl: {
        starlight: {
          shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
          holderUid: 'u1', revision: 3,
        },
      },
    });
    state.setMe({ ...state.me!, uid: 'u1', sessionId: state.session!.id,
      assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
    state.setConnection('live');
    state.setSessionSnapshotFreshness('server');
    vi.mocked(subscribeShuttleDeparture).mockImplementation((sessionId, _shuttleId, onDeparture) => {
      onDeparture({
        ...reachedTransit(sessionId === 's2' ? 'u2' : 'u1'),
        departedAt: '2099-01-01T00:10:01.000Z',
        arrivesAt: '2099-01-01T00:11:01.000Z',
      });
      return vi.fn();
    });
    const view = render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>);
    const departure = screen.getByRole('region', { name: 'Shuttle departure' });
    await userEvent.setup().selectOptions(within(departure).getByLabelText('New destination ship'), 'dione');
    await userEvent.setup().click(within(departure).getByRole('button', { name: 'Retarget shuttle' }));
    await waitFor(() => expect(movementServer.retargetShuttleTransit).toHaveBeenCalledTimes(1));

    const current = useSessionStore.getState();
    const currentControl = current.session!.shuttleControl?.starlight;
    if (!currentControl) throw new Error('Expected the active shuttle control.');
    const nextSession = {
      ...current.session!, id: 's2',
      shuttleControl: {
        ...current.session!.shuttleControl,
        starlight: { ...currentControl, holderUid: 'u2' },
      },
    };
    const nextMember = { ...current.me!, uid: 'u2', sessionId: 's2', displayName: 'Member two' };
    act(() => useSessionStore.getState().setIdentity(nextSession, nextMember));
    view.rerender(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>);
    const nextDeparture = screen.getByRole('region', { name: 'Shuttle departure' });
    await userEvent.setup().click(within(nextDeparture).getByRole('button', { name: 'Retarget shuttle' }));
    await waitFor(() => expect(movementServer.retargetShuttleTransit).toHaveBeenCalledTimes(2));
    expect(within(nextDeparture).getByRole('button', { name: 'Retarget shuttle' })).toBeDisabled();

    await act(async () => {
      if (oldOutcome === 'success') first.resolve();
      else first.reject(new Error('Old session retarget failed.'));
    });
    expect(within(screen.getByRole('region', { name: 'Shuttle control' })).queryByRole('status', { name: '' })).not.toBeInTheDocument();
    expect(within(nextDeparture).getByRole('button', { name: 'Retarget shuttle' })).toBeDisabled();

    await act(async () => second.resolve());
    expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Course changed to Dione.');
  },
);

it('completes a reached transit automatically and exposes the server-confirmed destination', async () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'], shuttleDockings: [],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 3,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture({
      status: 'in-transit', requestId: 'departure-1', transitRequestId: 'transit-arrived',
      shuttleId: 'starlight', holderUid: 'u1', fleetGroupId: 'fleet-1',
      destinationShipId: 'icebreaker', cycle: 2, controlRevision: 3,
      requestedAt: '2026-01-01T00:10:00.000Z', revision: 1, currentPosition: { x: 0, y: 0, z: 0 },
      destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
      velocity: { x: 0.004, y: -0.002, z: 0.004 },
      departedAt: '2026-01-01T00:10:01.000Z', arrivesAt: '2026-01-01T00:11:01.000Z',
    });
    return vi.fn();
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await waitFor(() => expect(movementServer.completeShuttleArrival).toHaveBeenCalledWith({ sessionId: 's1',
    shuttleId: 'starlight', transitRequestId: 'transit-arrived', expectedControlRevision: 3 }));
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Shuttle arrived at Icebreaker.');
});

// 0.5.99 (617-A1 extension): shuttle transit reads the same server-time floor as the attack
// deadline. The session's server-written time already passed the arrival instant, so a device clock
// ten minutes behind does not hold the arrival back; the server still decides whether it arrives.
it('asks the server to complete arrival once the server-time floor passes it, though this device clock runs behind', async () => {
  const deviceNow = Date.now();
  const arrivesAt = new Date(deviceNow + 10 * 60_000).toISOString();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    updatedAt: new Date(deviceNow + 10 * 60_000 + 5_000).toISOString(),
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'], shuttleDockings: [],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 3,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  vi.mocked(subscribeShuttleDeparture).mockImplementation((_sessionId, _shuttleId, onDeparture) => {
    onDeparture({ ...reachedTransit('u1'), departedAt: new Date(deviceNow + 9 * 60_000).toISOString(), arrivesAt });
    return vi.fn();
  });
  render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  await waitFor(() => expect(movementServer.completeShuttleArrival).toHaveBeenCalledWith({ sessionId: 's1',
    shuttleId: 'starlight', transitRequestId: 'transit-arrived', expectedControlRevision: 3 }));
});

it.each(['success', 'error'] as const)(
  'ignores a deferred old-session automatic arrival %s and lets the new identity arrive', async (outcome) => {
    const oldResponse = deferred<{ hostShipId: string; arrivedAt: string }>();
    const newResponse = deferred<{ hostShipId: string; arrivedAt: string }>();
    movementServer.completeShuttleArrival.mockReturnValueOnce(oldResponse.promise)
      .mockReturnValueOnce(newResponse.promise);
    const state = useSessionStore.getState();
    state.setSession({
      ...state.session!, phase: 'active', currentTurn: 2,
      activeRoleIds: ['wing-commander', 'icebreaker-miner'],
      activeVesselIds: ['aegis', 'icebreaker'], shuttleDockings: [],
      shuttleControl: {
        starlight: {
          shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
          holderUid: 'u1', revision: 3,
        },
      },
    });
    state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
    state.setConnection('live');
    state.setSessionSnapshotFreshness('server');
    vi.mocked(subscribeShuttleDeparture).mockImplementation((sessionId, _shuttleId, onDeparture) => {
      onDeparture(reachedTransit(sessionId === 's2' ? 'u2' : 'u1'));
      return vi.fn();
    });
    const view = render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>);

    await waitFor(() => expect(movementServer.completeShuttleArrival).toHaveBeenCalledTimes(1));
    const current = useSessionStore.getState();
    const currentControl = current.session!.shuttleControl?.starlight;
    if (!currentControl) throw new Error('Expected the active shuttle control.');
    const nextSession = {
      ...current.session!, id: 's2',
      shuttleControl: {
        ...current.session!.shuttleControl,
        starlight: { ...currentControl, holderUid: 'u2' },
      },
    };
    const nextMember = { ...current.me!, uid: 'u2', sessionId: 's2', displayName: 'Member two' };
    act(() => useSessionStore.getState().setIdentity(nextSession, nextMember));
    view.rerender(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
      <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
    </Routes></MemoryRouter>);
    await waitFor(() => expect(movementServer.completeShuttleArrival).toHaveBeenCalledTimes(2));
    const arrival = screen.getByRole('region', { name: 'Shuttle departure' });
    expect(within(arrival).getByRole('button', { name: 'Retry arrival' })).toBeDisabled();

    await act(async () => {
      if (outcome === 'success') {
        oldResponse.resolve({ hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:00:00.000Z' });
      } else {
        oldResponse.reject(new Error('Old session arrival failed.'));
      }
    });
    expect(within(screen.getByRole('region', { name: 'Shuttle control' })).queryByRole('status', { name: '' })).not.toBeInTheDocument();
    expect(within(arrival).getByRole('button', { name: 'Retry arrival' })).toBeDisabled();

    await act(async () => newResponse.resolve({
      hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:01:00.000Z',
    }));
    expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Shuttle arrived at Icebreaker.');
  },
);

it('ignores a deferred manual retry after identity changes and preserves the new arrival pending state', async () => {
  const manualResponse = deferred<{ hostShipId: string; arrivedAt: string }>();
  const newResponse = deferred<{ hostShipId: string; arrivedAt: string }>();
  movementServer.completeShuttleArrival.mockRejectedValueOnce(new Error('Retry arrival.'))
    .mockReturnValueOnce(manualResponse.promise)
    .mockReturnValueOnce(newResponse.promise);
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['wing-commander', 'icebreaker-miner'],
    activeVesselIds: ['aegis', 'icebreaker'], shuttleDockings: [],
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1',
        holderUid: 'u1', revision: 3,
      },
    },
  });
  state.setMe({ ...state.me!, assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  vi.mocked(subscribeShuttleDeparture).mockImplementation((sessionId, _shuttleId, onDeparture) => {
    onDeparture(reachedTransit(sessionId === 's2' ? 'u2' : 'u1'));
    return vi.fn();
  });
  const view = render(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' }))
    .toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
  const arrival = screen.getByRole('region', { name: 'Shuttle departure' });
  await userEvent.setup().click(within(arrival).getByRole('button', { name: 'Retry arrival' }));
  await waitFor(() => expect(movementServer.completeShuttleArrival).toHaveBeenCalledTimes(2));
  expect(within(arrival).getByRole('button', { name: 'Retry arrival' })).toBeDisabled();

  const current = useSessionStore.getState();
  const currentControl = current.session!.shuttleControl?.starlight;
  if (!currentControl) throw new Error('Expected the active shuttle control.');
  const nextSession = {
    ...current.session!, id: 's2',
    shuttleControl: {
      ...current.session!.shuttleControl,
      starlight: { ...currentControl, holderUid: 'u2' },
    },
  };
  const nextMember = { ...current.me!, uid: 'u2', sessionId: 's2', displayName: 'Member two' };
  act(() => useSessionStore.getState().setIdentity(nextSession, nextMember));
  view.rerender(<MemoryRouter initialEntries={['/shuttles/starlight']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);
  await waitFor(() => expect(movementServer.completeShuttleArrival).toHaveBeenCalledTimes(3));
  expect(within(screen.getByRole('region', { name: 'Shuttle control' })).queryByRole('status', { name: '' })).not.toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Shuttle departure' }))
    .getByRole('button', { name: 'Retry arrival' })).toBeDisabled();

  await act(async () => manualResponse.resolve({
    hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:00:00.000Z',
  }));
  expect(within(screen.getByRole('region', { name: 'Shuttle control' })).queryByRole('status', { name: '' })).not.toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Shuttle departure' }))
    .getByRole('button', { name: 'Retry arrival' })).toBeDisabled();

  await act(async () => newResponse.resolve({
    hostShipId: 'icebreaker', arrivedAt: '2026-09-22T12:01:00.000Z',
  }));
  expect(await within(screen.getByRole('region', { name: 'Shuttle control' })).findByRole('status', { name: '' })).toHaveTextContent('Shuttle arrived at Icebreaker.');
});

it('offers the exact cargo retry for every outcome the command module keeps unsettled, such as an aborted transaction (C5)', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => { throw Object.assign(new Error('transaction 7 aborted'), { code: 'functions/aborted' }); },
    (payload) => cargoReply(payload, 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.clear(within(cargo).getByLabelText('Amount'));
  await user.type(within(cargo).getByLabelText('Amount'), '2');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));

  await user.click(await within(cargo).findByRole('button', { name: 'Retry exact cargo request' }));
  await waitFor(() => expect(shuttleCommands.calls).toHaveLength(2));
  expect(shuttleCommands.calls[1]).toEqual(shuttleCommands.calls[0]);
});

// #624: with its printed owner's role unseated, a craft whose custody names
// someone else has nobody to hand it back to. The facilitator's Reclaim control
// leaves it with no holder, so it is offered even while the holder is the
// stored owner. The full GM roster decides (a disconnected owner still holds
// the role), and nothing is offered before that roster has loaded.
it('offers the facilitator Reclaim control only once the GM roster shows nobody holds the printed owner role', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active',
    shuttleControl: { 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'u3', holderUid: 'u3', revision: 2,
    } },
  });
  state.setMe({ ...state.me!, role: 'gm', assignedRoleId: null, activeConsoleRoleId: null });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const captain = { ...state.me!, uid: 'u3', role: 'player' as const, displayName: 'Captain',
    assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain' };
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([state.me!, captain]);
    return vi.fn();
  });
  const renderConsole = () => render(<MemoryRouter initialEntries={['/shuttles/snn-press-shuttle']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);
  const reclaim = () => within(screen.getByRole('region', { name: 'Shuttle control' }))
    .queryByRole('button', { name: 'Reclaim control' });

  // The roster listener has started but no server roster has arrived.
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([]);
    return vi.fn();
  });
  let view = renderConsole();
  expect(reclaim()).not.toBeInTheDocument();
  view.unmount();

  // A disconnected Press Officer still holds the role.
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([state.me!, captain, { ...captain, uid: 'u4', displayName: 'Reporter', connected: false,
      assignedRoleId: 'press-officer', activeConsoleRoleId: 'press-officer' }]);
    return vi.fn();
  });
  view = renderConsole();
  expect(reclaim()).not.toBeInTheDocument();
  view.unmount();

  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([state.me!, captain]);
    return vi.fn();
  });
  renderConsole();
  await user.click(reclaim()!);
  await waitFor(() => expect(shuttleCommands.calls).toEqual([{ callable: 'transferShuttleControlCommand', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'snn-press-shuttle',
    action: 'reclaim', expectedRevision: 2,
  } }]));
});

// R5R-N2: the printed role a player holds is read as the server reads it: the
// assigned role, or an active Press Officer console. Any other active console
// does not make a seated player the craft's printed owner.
it('offers no transfer to a seated player whose only claim to the printed role is an active console', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['admiral', 'executive-officer'],
    shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' }],
    shuttleVisitLog: [{ id: 'visit-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: 'SESSION START' }],
    shuttleControl: { pallas: {
      shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo-1', holderUid: 'xo-1', revision: 3,
    } },
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  state.setMe({ ...state.me!, uid: 'u1', displayName: 'Console visitor', assignedRoleId: null,
    activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-1' });
  render(<MemoryRouter initialEntries={['/shuttles/pallas']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(within(control).queryByRole('button', { name: 'Hand off control' })).not.toBeInTheDocument();
  expect(within(control).queryByRole('button', { name: 'Reclaim control' })).not.toBeInTheDocument();
});

// R5R-N2: the Press Officer is the one role the server reads from an active
// console (`shuttleOwnerRoleForPlayer`), so a Press Officer seated that way is
// the SNN Press shuttle's printed owner and may take it back.
it('offers Reclaim control to a Press Officer seated by console when another player holds the Press shuttle', () => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['admiral', 'executive-officer'], pressEnabled: true,
    shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleVisitLog: [{ id: 'visit-press', shuttleId: 'snn-press-shuttle', shipId: 'dione', action: 'docked',
      occurredAt: 'SESSION START' }],
    shuttleControl: { 'snn-press-shuttle': {
      shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'former-press', holderUid: 'former-press',
      revision: 2,
    } },
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  state.setMe({ ...state.me!, uid: 'u1', displayName: 'Press Officer', assignedRoleId: null,
    activeConsoleRoleId: 'press-officer', fleetGroupId: 'fleet-1' });
  render(<MemoryRouter initialEntries={['/shuttles/snn-press-shuttle']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const control = screen.getByRole('region', { name: 'Shuttle control' });
  expect(within(control).getByRole('button', { name: 'Reclaim control' })).toBeInTheDocument();
});

// R5-S1: a 0.5.91 mutiny swap left the Pallas custody naming the former
// Executive Officer, who now holds the Admiral role. The server lets the
// current Executive Officer reclaim it and refuses the former one, so Shuttle
// control offers the transfer to the player who holds the printed role.
it('offers Reclaim control to the current printed owner, not the stale custody owner, after a role swap', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', activeRoleIds: ['admiral', 'executive-officer'],
    shuttleDockings: [{ shuttleId: 'pallas', shipId: 'aegis', dockedAt: 'SESSION START' }],
    shuttleVisitLog: [{ id: 'visit-pallas', shuttleId: 'pallas', shipId: 'aegis', action: 'docked', occurredAt: 'SESSION START' }],
    shuttleControl: { pallas: {
      shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'former-xo', holderUid: 'former-xo', revision: 3,
    } },
  });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  const formerXo = { ...state.me!, uid: 'former-xo', displayName: 'Former XO', assignedRoleId: 'admiral',
    activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1' };
  const currentXo = { ...state.me!, uid: 'u1', displayName: 'Current XO', assignedRoleId: 'executive-officer',
    activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-1' };
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([formerXo, currentXo]);
    return vi.fn();
  });
  const renderConsole = () => render(<MemoryRouter initialEntries={['/shuttles/pallas']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  // The former Executive Officer still holds the Pallas, but no longer owns it.
  state.setMe(formerXo);
  let view = renderConsole();
  const staleControl = screen.getByRole('region', { name: 'Shuttle control' });
  expect(within(staleControl).queryByRole('button', { name: 'Hand off control' })).not.toBeInTheDocument();
  expect(within(staleControl).queryByRole('button', { name: 'Reclaim control' })).not.toBeInTheDocument();
  view.unmount();

  // The current Executive Officer owns it and may take it back.
  state.setMe(currentXo);
  view = renderConsole();
  await user.click(within(screen.getByRole('region', { name: 'Shuttle control' }))
    .getByRole('button', { name: 'Reclaim control' }));
  await waitFor(() => expect(shuttleCommands.calls).toEqual([{ callable: 'transferShuttleControlCommand', payload: {
    sessionId: 's1', requestId: expect.any(String), shuttleId: 'pallas', action: 'reclaim', expectedRevision: 3,
  } }]));
  view.unmount();
});

// #645 round 2: a taxi passenger's craft belongs to their console's ship in another part of the fleet. Unless the
// craft is in their own part (the member session names it among the part's craft), the session holds none of its
// docking, fuel or mining record, so the console read "In transit", "Unfuelled" and two of two operations from
// defaults. It says those readings are unavailable where the passenger stands and what brings them back instead.
function seatShuttlePassenger(roleId: string, shuttleId: string, craftHeld = false) {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'),
    activeRoleIds: [roleId], activeVesselIds: ['aegis', 'icebreaker', 'shepherd'],
    playerDiscovery: {
      groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], shipId: 'shepherd',
      currentCoordinate: '1413', knownCoordinates: ['0000', '1413'], knownSystems: {},
      pursuitDistance: 1, navigationLogs: [], revision: 4,
    },
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: craftHeld ? [shuttleId] : [] },
    shuttleDockings: craftHeld ? [{ shuttleId, shipId: 'shepherd', dockedAt: 'cycle 3' }] : [],
    shuttleVisitLog: [],
    ...(craftHeld ? { shuttleFuelled: { [shuttleId]: true } } : {}),
  });
  state.setMe({ ...state.me!, assignedRoleId: roleId, activeConsoleRoleId: roleId, fleetGroupId: 'fleet-2' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  return render(<MemoryRouter initialEntries={[`/shuttles/${shuttleId}`]}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);
}

const awayFromCraft = (craft: string) =>
  `aboard the Shepherd // shown again when the ${craft} is in your part of the fleet`;
const telemetryReading = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).closest('div')?.querySelector('dd')?.textContent ?? '';

it('says a taxi passenger\'s Pallas location and fuel are unavailable aboard the Shepherd (#645 round 2)', () => {
  seatShuttlePassenger('executive-officer', 'pallas');

  expect(telemetryReading('Shuttle location')).toBe(`Unavailable ${awayFromCraft('Pallas')}`);
  expect(telemetryReading('Fuel state')).toBe(`Unavailable ${awayFromCraft('Pallas')}`);
  expect(screen.getByRole('complementary', { name: 'I.C.S.S. Pallas instruments' }))
    .toHaveTextContent(`Shuttle location // Unavailable ${awayFromCraft('Pallas')}`);
  expect(screen.queryByText(/In transit|Unfuelled/)).not.toBeInTheDocument();
});

it('keeps a passenger\'s craft readings when the craft is in their own part (#645 round 2)', () => {
  seatShuttlePassenger('executive-officer', 'pallas', true);

  expect(telemetryReading('Shuttle location')).toBe('Docked // Shepherd');
  expect(telemetryReading('Fuel state')).toBe('Fuelled this cycle');
  expect(screen.queryByText(/shown again when/)).not.toBeInTheDocument();
});

it('says a taxi passenger\'s Highwall mining record is unavailable, not two of two left (#645 round 2)', () => {
  seatShuttlePassenger('icebreaker-miner', 'highwall');

  const mining = screen.getByRole('region', { name: 'Highwall mining operations' });
  expect(within(mining).getByText(`Mining unavailable ${awayFromCraft('Highwall')}`)).toBeVisible();
  expect(mining).not.toHaveTextContent(/Operations remaining|must be docked/);
  for (const button of within(mining).getAllByRole('button')) expect(button).toBeDisabled();
});

// #645 round 3: a member waiting to retry reads their place in the fleet, never a fleet group.
it('keeps an uncertain cargo request until the holder, role, place in the fleet and dock are current again', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', ...cargoPhase('lifted'), activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1',
      holderUid: 'u1', revision: 3,
    } },
  });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
  answerShuttleCommands(() => { throw callableTimeout(); });
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  expect(await within(cargo).findByRole('button', { name: 'Retry exact cargo request' })).toBeEnabled();

  act(() => useSessionStore.getState().setSessionSnapshotFreshness('cache'));
  expect(within(cargo).getByText('The exact cargo request is retained. Retry becomes available when the same live '
    + 'session, holder, role, place in the fleet, and dock are current.')).toBeVisible();
});

// #679 round 4: the server refuses a new docked cargo transfer and a new service recharge once
// the Coordination deadline passes, though the airspace stays lifted until the cycle advances.
// The console counts the deadline on the session's server-time floor, closes the new request and
// says why beside it. The exact retry of an uncertain request keeps its timing, so the holder can
// still learn what the server recorded.
const CARGO_CLOSED = 'Coordination window closed // Cargo transfers are only available during Coordination Phase. Wait for the next cycle.';
const RECHARGE_CLOSED = 'Coordination window closed // Service recharges are only available during Coordination Phase. Wait for the next cycle.';

/** A lifted Coordination phase whose deadline the server-time floor has passed, or not. */
function coordinationTiming(closed: boolean): { updatedAt: string; turnPhase: TurnPhase } {
  const now = Date.now();
  const turn = useSessionStore.getState().session!.currentTurn ?? 3;
  // Closed: this device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  return {
    updatedAt: new Date(closed ? now + 90_000 : now).toISOString(),
    turnPhase: {
      turn, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + (closed ? 30_000 : 600_000)).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  };
}

function prepareHummingbirdCargo(closed: boolean): void {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 3, activeRoleIds: ['quellon-explorer'], activeVesselIds: ['quellon'],
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    shuttleCargo: { hummingbird: { food: 1, water: 2 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: 'SESSION START' }],
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1', holderUid: 'u1', revision: 3,
    } },
  });
  state.setSession({ ...useSessionStore.getState().session!, ...coordinationTiming(closed) });
  state.setMe({ ...state.me!, activeConsoleRoleId: 'quellon-explorer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

function prepareCondorRecharge(closed: boolean): void {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!, phase: 'active', currentTurn: 2,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'now' }],
    shuttleFuelled: { condor: true },
    shuttleControl: { condor: {
      shuttleId: 'condor', ownerRoleId: 'quellon-engineer', ownerUid: 'u1', holderUid: 'u1', revision: 4,
    } },
    maintenanceCycles: { quellon: {
      step: 0, revision: 9, turn: 2, results: { '7': 'Maintenance cycle complete.' },
      charges: ['jump-drive'], refuelled: ['condor'], completedAt: '2026-09-21T12:00:00.000Z',
    } },
    shipDamage: { quellon: { damagedSystemIds: [], destroyed: false } },
    shipResources: { quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 } },
    serviceShuttleRecharges: {},
  });
  state.setSession({ ...useSessionStore.getState().session!, ...coordinationTiming(closed) });
  state.setMe({ ...state.me!, assignedRoleId: 'quellon-engineer',
    activeConsoleRoleId: 'quellon-engineer', fleetGroupId: 'fleet-1' });
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

it('closes a new docked cargo transfer with the Coordination window on the server-time floor and says why (#679)', async () => {
  const user = userEvent.setup();
  prepareHummingbirdCargo(true);
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  for (const name of ['Load shuttle', 'Unload shuttle']) {
    const button = within(cargo).getByRole('button', { name });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(CARGO_CLOSED);
  }
  expect(within(cargo).getByText(CARGO_CLOSED)).toBeVisible();
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  expect(sentShuttleCommands()).toEqual([]);
});

it('still sends the exact retry of an uncertain cargo transfer after the Coordination deadline passes (#679)', async () => {
  const user = userEvent.setup();
  prepareHummingbirdCargo(false);
  answerShuttleCommands(() => { throw callableTimeout(); }, (payload) => cargoReply(payload, 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  const retry = await within(cargo).findByRole('button', { name: 'Retry exact cargo request' });
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...coordinationTiming(true),
  }));
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(2));
  expect(sentShuttleCommands()[1]).toEqual(sentShuttleCommands()[0]);
});

it('closes a new service recharge with the Coordination window on the server-time floor and says why (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(true);
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  expect(within(panel).getByLabelText('Host console')).toBeDisabled();
  const recharge = within(panel).getByRole('button', { name: 'Recharge console' });
  expect(recharge).toBeDisabled();
  expect(recharge).toHaveAccessibleDescription(RECHARGE_CLOSED);
  expect(within(panel).getByText(RECHARGE_CLOSED)).toBeVisible();
  await user.click(recharge);
  expect(sentShuttleCommands()).toEqual([]);
});

it('still sends the exact retry of an uncertain service recharge after the Coordination deadline passes (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  answerShuttleCommands(() => { throw callableTimeout(); },
    (payload) => rechargeReply(payload, 'Hydroponics: spent 1 water, generated 3 food.', 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  const retry = await within(panel).findByRole('button', { name: 'Retry exact recharge request' });
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...coordinationTiming(true),
  }));
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(2));
  expect(sentShuttleCommands()[1]).toEqual(sentShuttleCommands()[0]);
});

// #679 round 5 (review R4-S1): a stale cargo or recharge retry is a new request with a fresh id,
// which the server refuses after the deadline, so the console closes it too.
it('closes the stale cargo retry with current revision once the Coordination deadline passes (#679)', async () => {
  const user = userEvent.setup();
  prepareHummingbirdCargo(false);
  answerShuttleCommands((payload) => staleCargoReply(payload, 4));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(1));
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1', holderUid: 'u1', revision: 4,
    } },
  }));
  const retry = await within(cargo).findByRole('button', { name: 'Retry cargo transfer with current revision' });
  expect(retry).toBeEnabled();

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...coordinationTiming(true),
  }));
  expect(retry).toBeDisabled();
  expect(retry).toHaveAccessibleDescription(CARGO_CLOSED);
  await user.click(retry);
  expect(sentShuttleCommands()).toHaveLength(1);
});

it('withdraws the stale recharge retry with current revisions once the Coordination deadline passes (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  answerShuttleCommands((command) => ({
    status: 'stale', sessionId: 's1', requestId: command.requestId, actorUid: 'u1',
    shuttleId: 'condor', expectedHostShipId: 'quellon', hostShipId: 'quellon',
    consoleId: command.consoleId,
    expectedControlRevision: command.expectedControlRevision, currentControlRevision: 5,
    expectedMaintenanceRevision: command.expectedMaintenanceRevision, currentMaintenanceRevision: 10,
    expectedCycle: command.expectedCycle, currentCycle: 2,
    productionScrap: command.productionScrap ?? null,
    productionOreAmount: command.productionOreAmount ?? null,
  }));
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(1));
  const current = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...current,
    shuttleControl: { condor: { ...current.shuttleControl!.condor!, revision: 5 } },
    maintenanceCycles: { quellon: { ...current.maintenanceCycles!.quellon!, revision: 10 } },
  }));
  expect(await within(panel).findByRole('button', { name: 'Retry recharge with current revisions' })).toBeEnabled();

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...coordinationTiming(true),
  }));
  expect(within(panel).queryByRole('button', { name: 'Retry recharge with current revisions' })).not.toBeInTheDocument();
  expect(within(panel).getByText(RECHARGE_CLOSED)).toBeVisible();
  expect(sentShuttleCommands()).toHaveLength(1);
});

// #679 round 7: the server takes a new service recharge and a new Blacksmith repair while a hold
// keeps Coordination time left, even past the original deadline, and refuses them once the held
// window has none. The console mirrors it: open during such a hold, closed with its reason after.
function holdCoordination(remainingMs: number): void {
  const current = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...current, turnPhase: heldCoordinationPhase(current.currentTurn ?? 1, remainingMs),
  }));
}

it('sends a new service recharge while a hold keeps Coordination time left past the deadline (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  holdCoordination(300_000);
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  expect(within(panel).queryByText('Service recharge opens during Coordination Phase.')).not.toBeInTheDocument();
  expect(within(panel).queryByText(RECHARGE_CLOSED)).not.toBeInTheDocument();
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  const recharge = within(panel).getByRole('button', { name: 'Recharge console' });
  expect(recharge).toBeEnabled();
  await user.click(recharge);
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(1));
  expect(sentShuttleCommands()[0]).toMatchObject({
    callable: 'rechargeHostConsoleFromShuttle', payload: { consoleId: 'hydroponics', expectedHostShipId: 'quellon' },
  });
});

it('closes a new service recharge with its reason once the held Coordination window has no time left (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  holdCoordination(0);
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  expect(within(panel).getByLabelText('Host console')).toBeDisabled();
  const recharge = within(panel).getByRole('button', { name: 'Recharge console' });
  expect(recharge).toBeDisabled();
  expect(recharge).toHaveAccessibleDescription(RECHARGE_CLOSED);
  expect(within(panel).getByText(RECHARGE_CLOSED)).toBeVisible();
  await user.click(recharge);
  expect(sentShuttleCommands()).toEqual([]);
});

it('sends a Blacksmith repair while a hold keeps Coordination time left past the deadline (#679)', async () => {
  const user = userEvent.setup();
  prepareBlacksmithRepairState();
  holdCoordination(300_000);
  answerBlacksmithRepairs(blacksmithRepairReply());
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  expect(within(repair).queryByText('Blacksmith repairs open during Coordination Phase.')).not.toBeInTheDocument();
  await user.click(within(repair).getByRole('checkbox', { name: 'Reactor' }));
  await user.click(within(repair).getByRole('button', { name: 'Repair selected consoles' }));
  await waitFor(() => expect(blacksmithRepairCalls()).toHaveLength(1));
  expect(await screen.findByText(/repaired 1 console.*4 materials remain/i)).toHaveAttribute('role', 'status');
});

it('closes a Blacksmith repair with its reason once the held Coordination window has no time left (#679)', async () => {
  const user = userEvent.setup();
  prepareBlacksmithRepairState();
  holdCoordination(0);
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  expect(within(repair).getByText('Blacksmith repairs open during Coordination Phase.')).toBeVisible();
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeDisabled();
  const submit = within(repair).getByRole('button', { name: 'Repair selected consoles' });
  expect(submit).toBeDisabled();
  await user.click(submit);
  expect(blacksmithRepairCalls()).toEqual([]);
});

// #679 round 10: while a pursuit emergency holds the fleet the server refuses a new service
// recharge and a new Blacksmith repair, so the console closes each with the server's line beside it.
function pauseFleetForPursuitEmergency(): void {
  const current = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({ ...current, ...pursuitEmergencyPause(current.currentTurn ?? 1) }));
}

it('closes a new service recharge with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  pauseFleetForPursuitEmergency();
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  expect(within(panel).getByLabelText('Host console')).toBeDisabled();
  const recharge = within(panel).getByRole('button', { name: 'Recharge console' });
  expect(recharge).toBeDisabled();
  expect(recharge).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(recharge);
  expect(sentShuttleCommands()).toEqual([]);
});

it('closes a Blacksmith repair with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareBlacksmithRepairState();
  pauseFleetForPursuitEmergency();
  render(<MemoryRouter initialEntries={['/shuttles/blacksmith']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const repair = screen.getByRole('region', { name: 'Blacksmith console repair' });
  expect(within(repair).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  expect(within(repair).getByRole('checkbox', { name: 'Reactor' })).toBeDisabled();
  const submit = within(repair).getByRole('button', { name: 'Repair selected consoles' });
  expect(submit).toBeDisabled();
  await user.click(submit);
  expect(blacksmithRepairCalls()).toEqual([]);
});

// #679 round 11: the server already refuses a new shuttle cargo transfer while a pursuit emergency
// holds the fleet; the console now closes it with the server's line, and an exact retry of an
// uncertain request stays open, as the server replays it.
it('closes a new shuttle cargo transfer with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareHummingbirdCargo(false);
  pauseFleetForPursuitEmergency();
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  for (const name of ['Load shuttle', 'Unload shuttle']) {
    const button = within(cargo).getByRole('button', { name });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  }
  expect(within(cargo).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  expect(sentShuttleCommands()).toEqual([]);
});

it('still sends the exact retry of an uncertain cargo transfer while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareHummingbirdCargo(false);
  answerShuttleCommands(() => { throw callableTimeout(); }, (payload) => cargoReply(payload, 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  const retry = await within(cargo).findByRole('button', { name: 'Retry exact cargo request' });
  pauseFleetForPursuitEmergency();
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(2));
  expect(sentShuttleCommands()[1]).toEqual(sentShuttleCommands()[0]);
});

// #679 round 13 (R1012-N2): the server replays an exact recharge request during a pursuit emergency
// pause, so its retry stays open; this pins the round 11 behaviour.
it('keeps the exact retry of an uncertain service recharge open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  answerShuttleCommands(() => { throw callableTimeout(); },
    (payload) => rechargeReply(payload, 'Hydroponics: spent 1 water, generated 3 food.', 'replayed'));
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  const retry = await within(panel).findByRole('button', { name: 'Retry exact recharge request' });
  pauseFleetForPursuitEmergency();
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(2));
  expect(sentShuttleCommands()[1]).toEqual(sentShuttleCommands()[0]);
});

// #679 round 13 (R1012-N2): a stale recharge retry is a new request with a fresh id, which the
// server refuses during a pursuit emergency pause, so the console withdraws it and shows the line.
it('withdraws the stale recharge retry with current revisions while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareCondorRecharge(false);
  answerShuttleCommands((command) => ({
    status: 'stale', sessionId: 's1', requestId: command.requestId, actorUid: 'u1',
    shuttleId: 'condor', expectedHostShipId: 'quellon', hostShipId: 'quellon',
    consoleId: command.consoleId,
    expectedControlRevision: command.expectedControlRevision, currentControlRevision: 5,
    expectedMaintenanceRevision: command.expectedMaintenanceRevision, currentMaintenanceRevision: 10,
    expectedCycle: command.expectedCycle, currentCycle: 2,
    productionScrap: command.productionScrap ?? null,
    productionOreAmount: command.productionOreAmount ?? null,
  }));
  render(<MemoryRouter initialEntries={['/shuttles/condor']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const panel = screen.getByRole('region', { name: 'Service shuttle recharge' });
  await user.selectOptions(within(panel).getByLabelText('Host console'), 'hydroponics');
  await user.click(within(panel).getByRole('button', { name: 'Recharge console' }));
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(1));
  const current = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({
    ...current,
    shuttleControl: { condor: { ...current.shuttleControl!.condor!, revision: 5 } },
    maintenanceCycles: { quellon: { ...current.maintenanceCycles!.quellon!, revision: 10 } },
  }));
  expect(await within(panel).findByRole('button', { name: 'Retry recharge with current revisions' })).toBeEnabled();

  pauseFleetForPursuitEmergency();
  expect(within(panel).queryByRole('button', { name: 'Retry recharge with current revisions' })).not.toBeInTheDocument();
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  expect(sentShuttleCommands()).toHaveLength(1);
});

// #679 round 13 (R1012-N2): a stale cargo retry is a new request with a fresh id, which the server
// refuses during a pursuit emergency pause, so the console closes it with the server's line.
it('closes the stale cargo retry with current revision while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  prepareHummingbirdCargo(false);
  answerShuttleCommands((payload) => staleCargoReply(payload, 4));
  render(<MemoryRouter initialEntries={['/shuttles/hummingbird']}><Routes>
    <Route path="/shuttles/:shuttleId" element={<ShuttleConsole />} />
  </Routes></MemoryRouter>);

  const cargo = screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  await user.selectOptions(within(cargo).getByLabelText('Resource'), 'food');
  await user.click(within(cargo).getByRole('button', { name: 'Load shuttle' }));
  await waitFor(() => expect(sentShuttleCommands()).toHaveLength(1));
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    shuttleControl: { hummingbird: {
      shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'u1', holderUid: 'u1', revision: 4,
    } },
  }));
  const retry = await within(cargo).findByRole('button', { name: 'Retry cargo transfer with current revision' });
  expect(retry).toBeEnabled();

  pauseFleetForPursuitEmergency();
  expect(retry).toBeDisabled();
  expect(retry).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  await user.click(retry);
  expect(sentShuttleCommands()).toHaveLength(1);
});
