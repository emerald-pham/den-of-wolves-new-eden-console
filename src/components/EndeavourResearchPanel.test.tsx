import type { ReactElement } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';

// read, advance, buildDevice, runDetector and upgrade are the in-memory server's answers to each callable.
const mocks = vi.hoisted(() => ({
  read: vi.fn(), advance: vi.fn(), upgrade: vi.fn(), buildDevice: vi.fn(), connectedPlayers: vi.fn(),
  detectorState: vi.fn(), detectorReport: vi.fn(), runDetector: vi.fn(),
}));
vi.mock('@/lib/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/firestore')>();
  return {
    ...actual,
    subscribeConnectedPlayers: mocks.connectedPlayers,
    subscribeMyWolfAgentDetectorState: mocks.detectorState,
    subscribeMyWolfAgentDetectorReport: mocks.detectorReport,
  };
});

import { wolfAgentDetectorTestAction } from '@/lib/wolfAgentDetectorService';
import EndeavourResearchPanel from './EndeavourResearchPanel';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';

// The in-memory server answers each callable the panels send through the command module.
let transport: InMemoryCommandTransport;
let client: CommandClient;
const wrap = (ui: ReactElement) => <CommandClientContext.Provider value={client}>{ui}</CommandClientContext.Provider>;

const control = {
  shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist',
  holderUid: 'scientist', revision: 4,
} as const;

const workspace = {
  status: 'ready' as const, sessionId: 's1', cycle: 3, researchRevision: 0,
  cadence: { cycle: 3, revision: 0, choices: [] },
  progress: { reactor: 1 },
  tracks: [
    { trackId: 'reactor', name: 'Reactor', crossedBoxes: 1, totalBoxes: 5, currentMaterialCost: 7, complete: false },
    { trackId: 'jump-drive', name: 'Jump Drive', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 14, complete: false },
  ],
  shepherdOre: 10,
  fieldUpgradeState: { upgradeRevision: 6, targetsUsedThisCycle: 0 },
  scienceDevices: {
    revision: 0, ecmBuilt: false, detectorBuilt: false, ecmUsed: false, shepherdMaterials: 30,
    buildCosts: { 'ecm-device': null, 'wolf-agent-detector': null },
  },
};

type Payload = Readonly<Record<string, unknown>>;
const advances = () => mocks.advance.mock.calls.map(([payload]) => payload as Payload);
const builds = () => mocks.buildDevice.mock.calls.map(([payload]) => payload as Payload);

/** The committed research reply for one advance request. */
function committedReply(payload: Payload, status: 'committed' | 'replayed' = 'committed') {
  const oreCost = payload.funding === 'standard' ? 0 : 5;
  const researchRevision = (payload.expectedResearchRevision as number) + 1;
  return {
    status, sessionId: payload.sessionId, requestId: payload.requestId,
    cycle: payload.expectedCycle, researchRevision, trackId: payload.trackId, funding: payload.funding,
    oreCost, previousMaterialCost: 7, currentMaterialCost: 6, shepherdOre: 10,
    progress: { [payload.trackId as string]: 2 },
    cadence: { cycle: payload.expectedCycle, revision: researchRevision,
      choices: [{ trackId: payload.trackId, funding: payload.funding, oreCost }] },
  };
}

function staleReply(attempt: {
  sessionId: string; requestId: string; expectedControlRevision: number;
  expectedResearchRevision: number; expectedCycle: number; trackId: string; funding: string;
}) {
  return {
    status: 'stale' as const, sessionId: attempt.sessionId, requestId: attempt.requestId,
    trackId: attempt.trackId, funding: attempt.funding,
    expected: {
      cycle: attempt.expectedCycle,
      controlRevision: attempt.expectedControlRevision,
      researchRevision: attempt.expectedResearchRevision,
    },
    current: {
      cycle: attempt.expectedCycle,
      controlRevision: attempt.expectedControlRevision,
      researchRevision: attempt.expectedResearchRevision + 1,
    },
  };
}

beforeEach(() => {
  mocks.read.mockReset();
  mocks.advance.mockReset();
  mocks.upgrade.mockReset();
  mocks.buildDevice.mockReset();
  const server: Record<string, (payload: Payload) => unknown> = {
    readEndeavourResearchWorkspace: mocks.read,
    advanceEndeavourResearchTrack: mocks.advance,
    buildEndeavourScienceDevice: mocks.buildDevice,
    runWolfAgentDetectorTest: mocks.runDetector,
    upgradeEndeavourFieldTargets: mocks.upgrade,
  };
  transport = createInMemoryCommandTransport((callable, payload) => {
    const answer = server[callable];
    if (!answer) throw new Error(`No in-memory reply for ${callable}.`);
    return answer(payload);
  });
  let requestIndex = 0;
  client = createCommandClient(transport, () => `request-${++requestIndex}`);
  mocks.connectedPlayers.mockReset();
  mocks.detectorState.mockReset();
  mocks.detectorReport.mockReset();
  mocks.runDetector.mockReset();
  mocks.read.mockResolvedValue(workspace);
  mocks.advance.mockImplementation(async (payload: Payload) => committedReply(payload));
  mocks.connectedPlayers.mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'scientist', displayName: 'Scientist', role: 'player' },
      { uid: 'target', displayName: 'Target', role: 'player' }]);
    return vi.fn();
  });
  mocks.detectorState.mockImplementation((_sessionId, _uid, onState) => {
    onState({ cycle: 0, revision: 0, testsUsed: 0 });
    return vi.fn();
  });
  mocks.detectorReport.mockImplementation((_sessionId, _uid, onReport) => {
    onReport(null);
    return vi.fn();
  });
  mocks.runDetector.mockImplementation(async (payload: Payload) => ({
    status: 'committed', type: 'wolf-agent-detector-test', sessionId: 's1', requestId: payload.requestId,
    cycle: payload.expectedCycle, revision: (payload.expectedRevision as number) + 1, investigatorUid: 'scientist',
    targetUid: payload.targetUid, targetDisplayName: 'Target', reportedWolf: false,
  }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    currentTurn: 3, activeRoleIds: ['shepherd-scientist'],
    activeVesselIds: ['shepherd'],
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'now' }],
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2099-09-23T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-23T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: { endeavour: control },
    playerDiscovery: {
      groupId: 'fleet-1', fleetGroupVesselIds: ['shepherd'],
      knownCoordinates: [], knownSystems: {}, pursuitDistance: 0, navigationLogs: [], revision: 1,
    },
    shipUpgrades: { shepherd: [] },
    createdAt: '', updatedAt: '',
  }, {
    uid: 'scientist', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: null,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('shows private left-most progress and field-upgrade cost to the current Scientist', async () => {
  render(wrap(<EndeavourResearchPanel control={control} />));
  expect(await screen.findByRole('region', { name: 'Endeavour research controls' })).toBeVisible();
  expect(screen.getByLabelText('Research track')).toHaveTextContent('Reactor');
  expect(screen.getByText(/cross the left-most research box.*reactor.*cost is 7 materials/i)).toBeVisible();
  expect(screen.getByRole('list', { name: 'Research progress' })).toHaveTextContent(
    'Reactor: 1 of 5 boxes crossed; next field-upgrade cost is 7 materials. Available for a research choice.',
  );
  expect(screen.getByText('Shepherd // 10 ore available')).toBeVisible();
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('region', { name: 'Endeavour field-upgrade purchase controls' })).toBeVisible();
  expect(screen.getByText('Purchases are available during the live Coordination window.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Purchase selected upgrades' })).toBeDisabled();
});

it('quotes source-available device builds and retries an uncertain purchase with the same request', async () => {
  const user = userEvent.setup();
  const deviceWorkspace = {
    ...workspace,
    tracks: [
      ...workspace.tracks,
      { trackId: 'ecm-device', name: 'ECM Device', crossedBoxes: 0, totalBoxes: 5, currentMaterialCost: 18, complete: false },
      { trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 0, totalBoxes: 4, currentMaterialCost: 18, complete: false },
    ],
    scienceDevices: {
      revision: 0, ecmBuilt: false, detectorBuilt: false, ecmUsed: false, shepherdMaterials: 30,
      buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': null },
    },
  };
  mocks.read.mockResolvedValue(deviceWorkspace);
  mocks.buildDevice.mockRejectedValueOnce(new Error('connection interrupted'))
    .mockImplementationOnce(async (payload: Payload) => ({
      status: 'replayed', sessionId: 's1', requestId: payload.requestId, cycle: 3, deviceId: 'ecm-device',
      deviceRevision: 1, built: true, materialCost: 18, shepherdMaterials: 12,
    }));

  render(wrap(<EndeavourResearchPanel control={control} />));

  const devices = await screen.findByRole('region', { name: 'Science device construction controls' });
  expect(within(devices).getByText('ECM Device // Unbuilt')).toBeVisible();
  expect(within(devices).getByRole('button', { name: 'Build ECM Device for 18 materials' })).toBeEnabled();
  expect(within(devices).getByText('Purchase unavailable until more research is completed.')).toBeVisible();
  expect(within(devices).getByRole('button', { name: 'Build Wolf Agent Detector' })).toBeDisabled();

  await user.click(within(devices).getByRole('button', { name: 'Build ECM Device for 18 materials' }));
  expect(await screen.findByRole('button', { name: 'Retry same science device purchase' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Retry same science device purchase' }));

  await waitFor(() => expect(builds()).toHaveLength(2));
  expect(builds()[1]).toEqual(builds()[0]);
  expect(builds()[0]).toEqual({
    sessionId: 's1', requestId: 'request-1', deviceId: 'ecm-device', expectedResearchRevision: 0,
    expectedDeviceRevision: 0, expectedControlRevision: control.revision, expectedCycle: 3,
  });
  expect(await screen.findByRole('status')).toHaveTextContent('ECM Device built for 18 materials.');
});

it('builds a device once for its quoted cost when tapped twice and shows the committed Built result', async () => {
  const user = userEvent.setup();
  const unbuilt = {
    ...workspace,
    scienceDevices: {
      revision: 0, ecmBuilt: false, detectorBuilt: false, ecmUsed: false, shepherdMaterials: 30,
      buildCosts: { 'ecm-device': null, 'wolf-agent-detector': 12 },
    },
  };
  const built = {
    ...unbuilt,
    scienceDevices: {
      revision: 1, ecmBuilt: false, detectorBuilt: true, ecmUsed: false, shepherdMaterials: 18,
      buildCosts: { 'ecm-device': null, 'wolf-agent-detector': 12 },
    },
  };
  let settle!: (value: unknown) => void;
  mocks.read.mockResolvedValueOnce(unbuilt).mockResolvedValue(built);
  mocks.buildDevice.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));

  render(wrap(<EndeavourResearchPanel control={control} />));
  const devices = await screen.findByRole('region', { name: 'Science device construction controls' });
  const build = within(devices).getByRole('button', { name: 'Build Wolf Agent Detector for 12 materials' });
  await user.click(build);
  await user.click(build);
  expect(mocks.buildDevice).toHaveBeenCalledTimes(1);

  await act(async () => {
    settle({
      status: 'committed', sessionId: 's1', requestId: 'request-1', cycle: 3,
      deviceId: 'wolf-agent-detector', deviceRevision: 1, built: true, materialCost: 12, shepherdMaterials: 18,
    });
  });
  expect(await screen.findByRole('status')).toHaveTextContent('Wolf Agent Detector built for 12 materials.');
  await waitFor(() => expect(within(devices).getByText('Wolf Agent Detector // Built')).toBeVisible());
  expect(within(devices).getByText('Shepherd // 18 materials available')).toBeVisible();
  expect(within(devices).queryByRole('button', { name: /Build Wolf Agent Detector/ })).not.toBeInTheDocument();
  expect(mocks.buildDevice).toHaveBeenCalledTimes(1);
});

it('shows normalised copy instead of the server text when a device build is refused', async () => {
  const user = userEvent.setup();
  mocks.read.mockResolvedValue({ ...workspace, scienceDevices: {
    ...workspace.scienceDevices, buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': null },
  } });
  mocks.buildDevice.mockRejectedValueOnce(Object.assign(new Error('materials ledger 30 < 31 for shepherd'), {
    code: 'functions/failed-precondition',
  }));
  render(wrap(<EndeavourResearchPanel control={control} />));

  const devices = await screen.findByRole('region', { name: 'Science device construction controls' });
  await user.click(within(devices).getByRole('button', { name: 'Build ECM Device for 18 materials' }));

  expect(await within(devices).findByRole('alert'))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
  expect(screen.queryByText(/materials ledger/)).not.toBeInTheDocument();
  expect(within(devices).queryByRole('button', { name: 'Retry same science device purchase' })).not.toBeInTheDocument();
});

it('offers the finished detector to the current Scientist and submits a selected target', async () => {
  const user = userEvent.setup();
  mocks.read.mockResolvedValue({
    ...workspace,
    tracks: [...workspace.tracks, {
      trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 4,
      totalBoxes: 4, currentMaterialCost: null, complete: true,
    }],
    progress: { ...workspace.progress, 'wolf-agent-detector': 4 },
    scienceDevices: {
      revision: 1, ecmBuilt: false, detectorBuilt: true, ecmUsed: false, shepherdMaterials: 20,
      buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': 10 },
    },
  });
  mocks.detectorState.mockImplementation((_sessionId, _uid, onState) => {
    onState({ cycle: 3, revision: 2, testsUsed: 1 });
    return vi.fn();
  });

  render(wrap(<EndeavourResearchPanel control={control} />));

  expect(await screen.findByRole('region', { name: 'Wolf Agent Detector' })).toBeVisible();
  expect(screen.getByText('2 tests remain this cycle.')).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Player to test'), 'target');
  await user.click(screen.getByRole('button', { name: 'Run detector test' }));
  await waitFor(() => expect(mocks.runDetector).toHaveBeenCalledWith({
    sessionId: 's1', requestId: 'request-1', expectedCycle: 3, expectedRevision: 2, targetUid: 'target',
  }));
});

// #679 round 13: the server now pauses the Wolf Agent Detector test for a pursuit emergency, so the
// console closes the test with the server's line beside it and sends nothing.
it('closes the detector test with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.read.mockResolvedValue({
    ...workspace,
    tracks: [...workspace.tracks, {
      trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 4,
      totalBoxes: 4, currentMaterialCost: null, complete: true,
    }],
    progress: { ...workspace.progress, 'wolf-agent-detector': 4 },
    scienceDevices: {
      revision: 1, ecmBuilt: false, detectorBuilt: true, ecmUsed: false, shepherdMaterials: 20,
      buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': 10 },
    },
  });
  mocks.detectorState.mockImplementation((_sessionId, _uid, onState) => {
    onState({ cycle: 3, revision: 2, testsUsed: 1 });
    return vi.fn();
  });
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, ...pursuitEmergencyPause(3) });

  render(wrap(<EndeavourResearchPanel control={control} />));

  const detector = await screen.findByRole('region', { name: 'Wolf Agent Detector' });
  expect(within(detector).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  const test = within(detector).getByRole('button', { name: 'Run detector test' });
  expect(test).toBeDisabled();
  expect(test).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  await user.click(test);
  expect(mocks.runDetector).not.toHaveBeenCalled();
});

// #679 round 13: an uncertain detector test keeps its request id, and the server replays that exact
// request during the pause, so the same test of the same player stays open.
it('keeps the exact retry of an uncertain detector test open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.read.mockResolvedValue({
    ...workspace,
    tracks: [...workspace.tracks, {
      trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 4,
      totalBoxes: 4, currentMaterialCost: null, complete: true,
    }],
    progress: { ...workspace.progress, 'wolf-agent-detector': 4 },
    scienceDevices: {
      revision: 1, ecmBuilt: false, detectorBuilt: true, ecmUsed: false, shepherdMaterials: 20,
      buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': 10 },
    },
  });
  mocks.detectorState.mockImplementation((_sessionId, _uid, onState) => {
    onState({ cycle: 3, revision: 2, testsUsed: 1 });
    return vi.fn();
  });
  const replay = mocks.runDetector.getMockImplementation()!;
  mocks.runDetector.mockImplementationOnce(async () => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
  });

  render(wrap(<EndeavourResearchPanel control={control} />));
  const detector = await screen.findByRole('region', { name: 'Wolf Agent Detector' });
  await user.selectOptions(within(detector).getByLabelText('Player to test'), 'target');
  await user.click(within(detector).getByRole('button', { name: 'Run detector test' }));
  await within(detector).findByRole('alert');

  const session = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({ ...session, ...pursuitEmergencyPause(3) }));
  mocks.runDetector.mockImplementation(async (payload: Payload) => ({ ...(await replay(payload)), status: 'replayed' }));
  const test = within(detector).getByRole('button', { name: 'Run detector test' });
  expect(test).toBeEnabled();
  await user.click(test);
  await waitFor(() => expect(mocks.runDetector).toHaveBeenCalledTimes(2));
  expect(mocks.runDetector.mock.calls[1]?.[0]).toEqual(mocks.runDetector.mock.calls[0]?.[0]);
});

it('keeps detector testing unavailable until the Scientist has built it', async () => {
  mocks.read.mockResolvedValue({
    ...workspace,
    tracks: [...workspace.tracks, {
      trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 4,
      totalBoxes: 4, currentMaterialCost: null, complete: true,
    }],
    progress: { ...workspace.progress, 'wolf-agent-detector': 4 },
    scienceDevices: {
      revision: 0, ecmBuilt: false, detectorBuilt: false, ecmUsed: false, shepherdMaterials: 30,
      buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': 10 },
    },
  });
  mocks.detectorState.mockImplementation((_sessionId, _uid, onState) => {
    onState({ cycle: 3, revision: 0, testsUsed: 0 });
    return vi.fn();
  });

  render(wrap(<EndeavourResearchPanel control={control} />));

  expect(await screen.findByRole('region', { name: 'Endeavour research controls' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Wolf Agent Detector' })).not.toBeInTheDocument();
  expect(mocks.runDetector).not.toHaveBeenCalled();
});

it('requires the post-rejection parent refresh result before accepting a delayed private projection', async () => {
  const user = userEvent.setup();
  const earlierProjection = { ...workspace, researchRevision: 1, cadence: { ...workspace.cadence, revision: 1 } };
  const freshProjection = { ...workspace, researchRevision: 2, cadence: { ...workspace.cadence, revision: 2 } };
  let resolveEarlierRead!: (value: typeof workspace) => void;
  const earlierRead = new Promise<typeof workspace>((resolve) => { resolveEarlierRead = resolve; });
  mocks.read.mockResolvedValueOnce(workspace).mockImplementationOnce(() => earlierRead)
    .mockResolvedValueOnce(freshProjection);
  mocks.upgrade.mockRejectedValueOnce(Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' }))
    .mockRejectedValueOnce(Object.assign(new Error('no longer eligible'), { code: 'functions/failed-precondition' }));
  const session = useSessionStore.getState().session!;
  useSessionStore.setState({ session: {
    ...session,
    turnPhase: { ...session.turnPhase!, airspace: { state: 'lifted', tickerActive: false, pressAccess: false } },
  } });

  render(wrap(<EndeavourResearchPanel control={control} />));
  const target = await screen.findByLabelText('Shepherd // Reactor // 7 materials');
  await user.click(target);
  await user.click(screen.getByRole('button', { name: 'Purchase selected upgrades' }));
  await screen.findByText(/earlier request may have completed/i);
  await user.click(screen.getByRole('button', { name: 'Retry exact request' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The exact request was rejected.');

  await act(async () => { resolveEarlierRead(earlierProjection); await earlierRead; });
  expect(screen.getByRole('button', { name: 'Purchase selected upgrades' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Refresh Scientist workspace' })).toBeEnabled();

  await user.click(screen.getByRole('button', { name: 'Refresh Scientist workspace' }));
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Purchase selected upgrades' })).toBeEnabled());
  expect(screen.getByText('Cycle purchases: 0 of 2 consoles used. Choose up to 2 more.')).toBeVisible();
});

it('submits the selected standard choice and refreshes from the server without an optimistic advance', async () => {
  const user = userEvent.setup();
  const after = {
    ...workspace,
    researchRevision: 1,
    cadence: { cycle: 3, revision: 1, choices: [{ trackId: 'reactor', funding: 'standard', oreCost: 0 }] },
    progress: { reactor: 2 },
    tracks: [
      { ...workspace.tracks[0]!, crossedBoxes: 2, currentMaterialCost: 6 },
      workspace.tracks[1]!,
    ],
  };
  mocks.read.mockResolvedValueOnce(workspace).mockResolvedValueOnce(after);
  render(wrap(<EndeavourResearchPanel control={control} />));
  await screen.findByRole('region', { name: 'Endeavour research controls' });
  await user.click(screen.getByRole('button', { name: 'Advance standard research' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledWith({
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4,
    expectedResearchRevision: 0, expectedCycle: 3, trackId: 'reactor', funding: 'standard',
  }));
  expect(await screen.findByText(/reactor advanced one research box/i)).toHaveAttribute('role', 'status');
  expect(screen.getByRole('list', { name: 'Research progress' })).toHaveTextContent(
    'Reactor: 2 of 5 boxes crossed; next field-upgrade cost is 6 materials. Chosen this cycle.',
  );
  expect(mocks.read).toHaveBeenCalledTimes(2);
});

it('sends one research request when the choice is tapped twice before the server answers', async () => {
  const user = userEvent.setup();
  let settle!: (value: unknown) => void;
  mocks.advance.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  const standard = await screen.findByRole('button', { name: 'Advance standard research' });
  await user.click(standard);
  await user.click(standard);
  expect(mocks.advance).toHaveBeenCalledTimes(1);
  await act(async () => { settle(committedReply(advances()[0]!)); });
  expect(await screen.findByText(/reactor advanced one research box/i)).toBeVisible();
  expect(mocks.advance).toHaveBeenCalledTimes(1);
});

it('offers additional choices as explicit five-Shepherd-ore requests', async () => {
  const user = userEvent.setup();
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance with 5 Shepherd ore' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledWith({
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4,
    expectedResearchRevision: 0, expectedCycle: 3, trackId: 'reactor', funding: 'shepherd-ore',
  }));
});

it('waits for the current workspace before an explicit fresh-ID stale retry', async () => {
  const user = userEvent.setup();
  const current = {
    ...workspace,
    researchRevision: 1,
    cadence: { cycle: 3, revision: 1, choices: [{ trackId: 'jump-drive', funding: 'standard' as const, oreCost: 0 as const }] },
    progress: { reactor: 1, 'jump-drive': 1 },
    tracks: [workspace.tracks[0]!, { ...workspace.tracks[1]!, crossedBoxes: 1 }],
  };
  mocks.read.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce(current).mockResolvedValueOnce(current);
  mocks.advance.mockImplementationOnce(async (payload: Payload) => staleReply(payload as Parameters<typeof staleReply>[0]));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));

  const retry = await screen.findByRole('button', { name: 'Retry choice with current revisions' });
  expect(retry).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Refresh private research' }));
  await waitFor(() => expect(screen.getByRole('button', {
    name: 'Retry choice with current revisions',
  })).toBeEnabled());

  await user.click(screen.getByRole('button', { name: 'Retry choice with current revisions' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(2));
  expect(mocks.advance.mock.calls[0]![0]).toMatchObject({
    requestId: 'request-1', expectedResearchRevision: 0, trackId: 'reactor', funding: 'standard',
  });
  expect(mocks.advance.mock.calls[1]![0]).toMatchObject({
    requestId: 'request-2', expectedResearchRevision: 1, trackId: 'reactor', funding: 'standard',
  });
});

it('keeps stale refresh errors visible until a current private workspace read succeeds', async () => {
  const user = userEvent.setup();
  const current = {
    ...workspace,
    researchRevision: 1,
    cadence: { cycle: 3, revision: 1, choices: [{ trackId: 'jump-drive', funding: 'standard' as const, oreCost: 0 as const }] },
    progress: { reactor: 1, 'jump-drive': 1 },
    tracks: [workspace.tracks[0]!, { ...workspace.tracks[1]!, crossedBoxes: 1 }],
  };
  let resolveRefresh!: (value: typeof current) => void;
  mocks.read.mockResolvedValueOnce(workspace).mockRejectedValueOnce(Object.assign(
    new Error('workspace doc sessions/s1/research missing'), { code: 'functions/unavailable' }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }));
  mocks.advance.mockImplementationOnce(async (payload: Payload) => staleReply(payload as Parameters<typeof staleReply>[0]));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));

  // The read failure shows normalised copy, never the server text.
  const unavailable = 'The fleet service is temporarily unavailable. Reconnect and retry.';
  expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
  expect(screen.queryByText(/sessions\/s1/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry choice with current revisions' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Refresh private research' }));
  expect(screen.getByRole('alert')).toHaveTextContent(unavailable);

  await act(async () => { resolveRefresh(current); await Promise.resolve(); });
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole('button', {
    name: 'Retry choice with current revisions',
  })).toBeEnabled());
});

it('uses an already refreshed entitled workspace when the stale reply arrives later', async () => {
  const user = userEvent.setup();
  const current = {
    ...workspace,
    researchRevision: 1,
    cadence: { cycle: 3, revision: 1, choices: [{ trackId: 'jump-drive', funding: 'standard' as const, oreCost: 0 as const }] },
    progress: { reactor: 1, 'jump-drive': 1 },
    tracks: [workspace.tracks[0]!, { ...workspace.tracks[1]!, crossedBoxes: 1 }],
  };
  mocks.read.mockResolvedValueOnce(workspace).mockResolvedValueOnce(current).mockResolvedValueOnce(current);
  let resolve!: () => void;
  mocks.advance.mockImplementationOnce((payload: Parameters<typeof staleReply>[0]) => new Promise((done) => {
    resolve = () => done(staleReply(payload));
  }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));

  await user.click(screen.getByRole('button', { name: 'Refresh private research' }));
  await screen.findByText(/Jump Drive: 1 of 5 boxes crossed/i);
  await act(async () => {
    resolve();
    await Promise.resolve();
  });
  await waitFor(() => expect(screen.getByRole('button', {
    name: 'Retry choice with current revisions',
  })).toBeEnabled());
  expect(mocks.advance).toHaveBeenCalledTimes(1);
});

it('retries an uncertain transport with the exact same request ID and CAS values', async () => {
  const user = userEvent.setup();
  mocks.advance.mockRejectedValueOnce(new Error('connection interrupted'))
    .mockImplementationOnce(async (payload: Payload) => committedReply(payload, 'replayed'));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await user.click(await screen.findByRole('button', { name: 'Retry same research request' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(2));
  expect(advances()[1]).toEqual(advances()[0]);
  expect(advances()[1]).toMatchObject({
    requestId: 'request-1', expectedResearchRevision: 0, expectedControlRevision: 4,
  });
});

it('confirms the exact pending request after a same-holder cycle and control rollover', async () => {
  const user = userEvent.setup();
  const nextCycle = {
    ...workspace,
    cycle: 4,
    cadence: { cycle: 4, revision: 0, choices: [] },
  };
  mocks.read.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace);
  mocks.advance.mockRejectedValueOnce(new Error('connection interrupted'))
    .mockImplementationOnce(async (payload: Payload) => committedReply(payload, 'replayed'));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry same research request' })).toBeEnabled());

  const { session, me } = useSessionStore.getState();
  act(() => useSessionStore.getState().setIdentity({
    ...session!,
    currentTurn: 4,
    turnPhase: { ...session!.turnPhase!, turn: 4 },
    shuttleControl: { endeavour: { ...session!.shuttleControl!.endeavour!, revision: 5 } },
  }, { ...me! }));
  mocks.read.mockResolvedValue(nextCycle);
  await user.click(screen.getByRole('button', { name: 'Refresh private research' }));
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(3));
  expect(screen.getByRole('button', { name: 'Retry same research request' })).toBeEnabled();

  await user.click(screen.getByRole('button', { name: 'Retry same research request' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(2));
  expect(mocks.advance).toHaveBeenLastCalledWith({
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4,
    expectedResearchRevision: 0, expectedCycle: 3, trackId: 'reactor', funding: 'standard',
  });
  const research = screen.getByRole('region', { name: 'Endeavour research controls' });
  expect(await within(research).findByRole('status')).toHaveTextContent(/reactor research request was confirmed/i);
});

it('removes exact retry access when the current holder changes', async () => {
  const user = userEvent.setup();
  mocks.advance.mockRejectedValueOnce(new Error('connection interrupted'));
  const { container, rerender } = render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await screen.findByRole('button', { name: 'Retry same research request' });

  const { session, me } = useSessionStore.getState();
  const changedControl = { ...control, holderUid: 'new-scientist', revision: 5 };
  act(() => useSessionStore.getState().setIdentity({
    ...session!,
    shuttleControl: { endeavour: changedControl },
  }, { ...me! }));
  rerender(wrap(<EndeavourResearchPanel control={changedControl} />));

  await waitFor(() => expect(container).toBeEmptyDOMElement());
  expect(mocks.advance).toHaveBeenCalledTimes(1);
});

it('ignores an exact replay that settles after current Scientist authority is lost', async () => {
  const user = userEvent.setup();
  let resolveRetry!: () => void;
  mocks.advance.mockRejectedValueOnce(new Error('connection interrupted'))
    .mockImplementationOnce((payload: Payload) => new Promise((done) => {
      resolveRetry = () => done(committedReply(payload, 'replayed'));
    }));
  const { container, rerender } = render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await user.click(await screen.findByRole('button', { name: 'Retry same research request' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(2));

  const { session, me } = useSessionStore.getState();
  const changedControl = { ...control, holderUid: 'new-scientist', revision: 5 };
  act(() => useSessionStore.getState().setIdentity({
    ...session!,
    shuttleControl: { endeavour: changedControl },
  }, { ...me! }));
  rerender(wrap(<EndeavourResearchPanel control={changedControl} />));
  await waitFor(() => expect(container).toBeEmptyDOMElement());

  await act(async () => {
    resolveRetry();
    await Promise.resolve();
  });
  expect(screen.queryByText(/research request was confirmed/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Research progress' })).not.toBeInTheDocument();
});

it('discards an exact-retry stale envelope after the same holder rolls into a new cycle', async () => {
  const user = userEvent.setup();
  const nextCycle = {
    ...workspace,
    cycle: 4,
    cadence: { cycle: 4, revision: 0, choices: [] },
  };
  let resolveRetry!: () => void;
  mocks.read.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace);
  mocks.advance.mockRejectedValueOnce(new Error('connection interrupted'))
    .mockImplementationOnce((payload: Parameters<typeof staleReply>[0]) => new Promise((done) => {
      resolveRetry = () => done(staleReply(payload));
    }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await user.click(await screen.findByRole('button', { name: 'Retry same research request' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(2));

  const { session, me } = useSessionStore.getState();
  act(() => useSessionStore.getState().setIdentity({
    ...session!,
    currentTurn: 4,
    turnPhase: { ...session!.turnPhase!, turn: 4 },
    shuttleControl: { endeavour: { ...session!.shuttleControl!.endeavour!, revision: 5 } },
  }, { ...me! }));
  mocks.read.mockResolvedValue(nextCycle);
  await user.click(screen.getByRole('button', { name: 'Refresh private research' }));
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(3));

  await act(async () => {
    resolveRetry();
    await Promise.resolve();
  });
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Retry same research request' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry choice with current revisions' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Advance standard research' })).toBeEnabled();
  });
  expect(mocks.read).toHaveBeenCalledTimes(4);
});

it('discards a delayed original-submit stale envelope after the same holder rolls into a new cycle', async () => {
  const user = userEvent.setup();
  const nextCycle = {
    ...workspace,
    cycle: 4,
    cadence: { cycle: 4, revision: 0, choices: [] },
  };
  let resolveAdvance!: () => void;
  mocks.read.mockResolvedValueOnce(workspace);
  mocks.advance.mockImplementationOnce((payload: Parameters<typeof staleReply>[0]) => new Promise((done) => {
    resolveAdvance = () => done(staleReply(payload));
  }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await waitFor(() => expect(mocks.advance).toHaveBeenCalledTimes(1));

  const { session, me } = useSessionStore.getState();
  act(() => useSessionStore.getState().setIdentity({
    ...session!,
    currentTurn: 4,
    turnPhase: { ...session!.turnPhase!, turn: 4 },
    shuttleControl: { endeavour: { ...session!.shuttleControl!.endeavour!, revision: 5 } },
  }, { ...me! }));
  mocks.read.mockResolvedValue(nextCycle);
  await act(async () => {
    resolveAdvance();
    await Promise.resolve();
  });

  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  await waitFor(() => {
    expect(screen.queryByLabelText('Stale research recovery')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry same research request' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Advance standard research' })).toBeEnabled();
  });
  expect(mocks.advance).toHaveBeenCalledTimes(1);
});

it('clears stale recovery and reloads when live cycle and control later change', async () => {
  const user = userEvent.setup();
  const current = {
    ...workspace,
    researchRevision: 1,
    cadence: { cycle: 3, revision: 1, choices: [{ trackId: 'jump-drive', funding: 'standard' as const, oreCost: 0 as const }] },
    progress: { reactor: 1, 'jump-drive': 1 },
    tracks: [workspace.tracks[0]!, { ...workspace.tracks[1]!, crossedBoxes: 1 }],
  };
  const nextCycle = {
    ...workspace,
    cycle: 4,
    cadence: { cycle: 4, revision: 0, choices: [] },
  };
  mocks.read.mockResolvedValueOnce(workspace).mockResolvedValueOnce(current);
  mocks.advance.mockImplementationOnce(async (payload: Payload) => staleReply(payload as Parameters<typeof staleReply>[0]));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  await screen.findByLabelText('Stale research recovery');
  await waitFor(() => expect(screen.getByRole('button', {
    name: 'Retry choice with current revisions',
  })).toBeEnabled());

  mocks.read.mockResolvedValue(nextCycle);
  const { session, me } = useSessionStore.getState();
  act(() => useSessionStore.getState().setIdentity({
    ...session!,
    currentTurn: 4,
    turnPhase: { ...session!.turnPhase!, turn: 4 },
    shuttleControl: { endeavour: { ...session!.shuttleControl!.endeavour!, revision: 5 } },
  }, { ...me! }));

  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(3));
  await waitFor(() => {
    expect(screen.queryByLabelText('Stale research recovery')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Advance standard research' })).toBeEnabled();
  });
});

it('keeps the ore-funded choice unavailable without five current Shepherd ore', async () => {
  mocks.read.mockResolvedValue({ ...workspace, shepherdOre: 4 });
  render(wrap(<EndeavourResearchPanel control={control} />));
  expect(await screen.findByRole('button', { name: 'Advance with 5 Shepherd ore' })).toBeDisabled();
  expect(mocks.advance).not.toHaveBeenCalled();
});

it('shows completed tracks without inventing another field-upgrade price', async () => {
  mocks.read.mockResolvedValue({
    ...workspace,
    progress: { reactor: 5 },
    tracks: [{ ...workspace.tracks[0]!, crossedBoxes: 5, totalBoxes: 5, currentMaterialCost: null, complete: true }],
  });
  render(wrap(<EndeavourResearchPanel control={control} />));
  expect(await screen.findByRole('list', { name: 'Research progress' })).toHaveTextContent(
    'Reactor: 5 of 5 boxes crossed; no further field-upgrade cost. Research complete.',
  );
});

it('does not show or retain private prices after the active console role changes during a read', async () => {
  let resolve!: (value: typeof workspace) => void;
  mocks.read.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const { container } = render(wrap(<EndeavourResearchPanel control={control} />));
  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  }));
  resolve(workspace);
  await waitFor(() => expect(container).toBeEmptyDOMElement());
  expect(screen.queryByText(/costs 7 materials/i)).not.toBeInTheDocument();
});

it('hides one session private workspace immediately when an equally entitled Scientist switches sessions', async () => {
  mocks.read.mockResolvedValueOnce(workspace).mockRejectedValueOnce(Object.assign(
    new Error('session s2 research is unavailable'), { code: 'functions/unavailable' }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  expect(await screen.findByRole('list', { name: 'Research progress' })).toHaveTextContent(
    'Reactor: 1 of 5 boxes crossed; next field-upgrade cost is 7 materials.',
  );

  act(() => useSessionStore.getState().setIdentity({
    id: 's2', name: 'Second Fleet', joinCode: '5678', phase: 'active', ownerUid: 'owner',
    currentTurn: 3, activeRoleIds: ['shepherd-scientist'],
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2099-09-23T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-23T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: { endeavour: control }, createdAt: '', updatedAt: '',
  }, {
    uid: 'scientist', sessionId: 's2', displayName: 'Scientist', role: 'player', seatId: null,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', joinedAt: '',
  }));

  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('list', { name: 'Research progress' })).not.toBeInTheDocument();
  expect(screen.queryAllByText(/next field-upgrade cost is 7 materials/i)).toHaveLength(0);
  expect(await screen.findByRole('alert'))
    .toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
});

it('clears a settled in-flight action after authority loss so a returning Scientist can continue', async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  mocks.advance.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  const { container } = render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  expect(screen.getByRole('button', { name: 'Advancing research…' })).toBeDisabled();

  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  }));
  await waitFor(() => expect(container).toBeEmptyDOMElement());
  await act(async () => {
    finish();
    await Promise.resolve();
  });

  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-scientist',
  }));
  expect(await screen.findByRole('button', { name: 'Advance standard research' })).toBeEnabled();
});

it('ignores a delayed stale reply after the Scientist loses Endeavour authority', async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  mocks.advance.mockImplementationOnce((payload: Parameters<typeof staleReply>[0]) => new Promise((resolve) => {
    finish = () => resolve(staleReply(payload));
  }));
  const { container } = render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));
  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  }));
  await waitFor(() => expect(container).toBeEmptyDOMElement());
  await act(async () => {
    finish();
    await Promise.resolve();
  });
  expect(screen.queryByRole('button', { name: 'Retry choice with current revisions' })).not.toBeInTheDocument();
  expect(screen.queryByText(/research changed while this choice was being checked/i)).not.toBeInTheDocument();
});

it('does not treat a detector test that is already being sent as recorded (C3)', async () => {
  const user = userEvent.setup();
  mocks.read.mockResolvedValue({
    ...workspace,
    tracks: [...workspace.tracks, {
      trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 4,
      totalBoxes: 4, currentMaterialCost: null, complete: true,
    }],
    progress: { ...workspace.progress, 'wolf-agent-detector': 4 },
    scienceDevices: {
      revision: 1, ecmBuilt: false, detectorBuilt: true, ecmUsed: false, shepherdMaterials: 20,
      buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': 10 },
    },
  });
  mocks.detectorState.mockImplementation((_sessionId, _uid, onState) => {
    onState({ cycle: 3, revision: 2, testsUsed: 1 });
    return vi.fn();
  });
  mocks.runDetector.mockImplementation(() => new Promise(() => undefined));
  void client.send(wolfAgentDetectorTestAction('target', 2));

  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.selectOptions(await screen.findByLabelText('Player to test'), 'target');
  await user.click(screen.getByRole('button', { name: 'Run detector test' }));

  expect(await screen.findByText('The detector test could not be recorded. Refresh the console and try again.')).toBeVisible();
  expect(mocks.runDetector).toHaveBeenCalledTimes(1);
});

it('offers no exact research retry after a rate-limited refusal, which proves nothing committed (C5)', async () => {
  const user = userEvent.setup();
  mocks.advance.mockRejectedValueOnce(Object.assign(new Error('limiter bucket 9 for uid scientist'), {
    code: 'functions/resource-exhausted', details: { commandError: 'rate-limited', retryAfterSeconds: 5 } }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  await user.click(await screen.findByRole('button', { name: 'Advance standard research' }));

  // The refusal settles the attempt and the panel reloads, so the next choice starts fresh.
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('button', { name: 'Advance standard research' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Retry same research request' })).not.toBeInTheDocument();
});

it('offers no exact device purchase retry after a rate-limited refusal (C5)', async () => {
  const user = userEvent.setup();
  mocks.read.mockResolvedValue({ ...workspace, scienceDevices: {
    ...workspace.scienceDevices, buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': null },
  } });
  mocks.buildDevice.mockRejectedValueOnce(Object.assign(new Error('limiter bucket 9 for uid scientist'), {
    code: 'functions/resource-exhausted', details: { commandError: 'rate-limited', retryAfterSeconds: 5 } }));
  render(wrap(<EndeavourResearchPanel control={control} />));

  const devices = await screen.findByRole('region', { name: 'Science device construction controls' });
  await user.click(within(devices).getByRole('button', { name: 'Build ECM Device for 18 materials' }));

  expect(await within(devices).findByRole('alert')).toHaveTextContent(/too many requests/i);
  expect(within(devices).queryByRole('button', { name: 'Retry same science device purchase' })).not.toBeInTheDocument();
});

// #523: the command module mints the request id before it sends; on a browser
// without crypto.randomUUID (an insecure origin) that is an engine TypeError
// with no transport code, and the panel must show its fallback, not that text.
const mintFailure = () => { throw new TypeError('crypto.randomUUID is not a function'); };

it('shows the research fallback copy, not the engine text, when an unexpected error without a code fails a choice (#523)', async () => {
  const user = userEvent.setup();
  client = createCommandClient(transport, mintFailure);
  render(wrap(<EndeavourResearchPanel control={control} />));
  await screen.findByRole('region', { name: 'Endeavour research controls' });

  await user.click(screen.getByRole('button', { name: 'Advance standard research' }));

  expect(await screen.findByText('The research choice could not be confirmed. Refresh and try again.')).toBeVisible();
  expect(screen.queryByText(/randomUUID/)).not.toBeInTheDocument();
});

it('shows the science device fallback copy, not the engine text, when an unexpected error without a code fails a build (#523)', async () => {
  const user = userEvent.setup();
  client = createCommandClient(transport, mintFailure);
  mocks.read.mockResolvedValue({ ...workspace, scienceDevices: {
    ...workspace.scienceDevices, buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': null },
  } });
  render(wrap(<EndeavourResearchPanel control={control} />));
  const devices = await screen.findByRole('region', { name: 'Science device construction controls' });

  await user.click(within(devices).getByRole('button', { name: 'Build ECM Device for 18 materials' }));

  expect(await within(devices).findByRole('alert')).toHaveTextContent('The science device purchase could not be confirmed.');
  expect(screen.queryByText(/randomUUID/)).not.toBeInTheDocument();
});

// #682: after a reload the store restores the session from cache but not the connection, so the
// panel mounts while the session is not live and the command client refuses its read.
const RESEARCH_WAITING = 'Waiting for the live session. Private research loads once the fleet link returns.';

function goLive() {
  act(() => {
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });
}

it('waits for the live session after a reload, then reads the workspace with no route change (#682)', async () => {
  useSessionStore.getState().setConnection('offline');
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  render(wrap(<EndeavourResearchPanel control={control} />));
  const panel = await screen.findByRole('region', { name: 'Endeavour research controls' });

  expect(within(panel).getByText(RESEARCH_WAITING)).toBeVisible();
  expect(within(panel).queryByRole('button', { name: 'Refresh private research' })).not.toBeInTheDocument();
  expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
  expect(mocks.read).not.toHaveBeenCalled();

  goLive();

  expect(await within(panel).findByRole('list', { name: 'Research progress' })).toHaveTextContent(
    'Reactor: 1 of 5 boxes crossed',
  );
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(within(panel).getByRole('button', { name: 'Refresh private research' })).toBeEnabled();
  expect(within(panel).queryByText(RESEARCH_WAITING)).not.toBeInTheDocument();
});

it('closes Refresh while reconnecting and reads the workspace again once the session is live (#682)', async () => {
  render(wrap(<EndeavourResearchPanel control={control} />));
  const panel = await screen.findByRole('region', { name: 'Endeavour research controls' });
  await within(panel).findByRole('list', { name: 'Research progress' });
  expect(mocks.read).toHaveBeenCalledTimes(1);

  act(() => {
    useSessionStore.getState().setConnection('connecting');
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });

  expect(within(panel).getByText(RESEARCH_WAITING)).toBeVisible();
  expect(within(panel).getByRole('button', { name: 'Refresh private research' })).toBeDisabled();
  expect(mocks.read).toHaveBeenCalledTimes(1);

  goLive();

  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  expect(within(panel).getByRole('button', { name: 'Refresh private research' })).toBeEnabled();
  expect(within(panel).queryByText(RESEARCH_WAITING)).not.toBeInTheDocument();
});

it('offers Refresh after a refused read while live, before any workspace has loaded (#682)', async () => {
  const user = userEvent.setup();
  mocks.read.mockRejectedValueOnce(Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' }));
  render(wrap(<EndeavourResearchPanel control={control} />));
  const panel = await screen.findByRole('region', { name: 'Endeavour research controls' });
  await within(panel).findByRole('alert');
  expect(within(panel).queryByRole('list', { name: 'Research progress' })).not.toBeInTheDocument();

  await user.click(within(panel).getByRole('button', { name: 'Refresh private research' }));

  expect(await within(panel).findByRole('list', { name: 'Research progress' })).toBeVisible();
  expect(mocks.read).toHaveBeenCalledTimes(2);
});

it('closes both Advance choices while reconnecting and says why beside them, then reopens them once live (#682)', async () => {
  render(wrap(<EndeavourResearchPanel control={control} />));
  const panel = await screen.findByRole('region', { name: 'Endeavour research controls' });
  await within(panel).findByRole('list', { name: 'Research progress' });
  const standard = within(panel).getByRole('button', { name: 'Advance standard research' });
  const ore = within(panel).getByRole('button', { name: 'Advance with 5 Shepherd ore' });
  expect(standard).toBeEnabled();
  expect(ore).toBeEnabled();

  act(() => {
    useSessionStore.getState().setConnection('connecting');
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });

  for (const button of [standard, ore]) {
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(RESEARCH_WAITING);
  }

  goLive();

  await waitFor(() => expect(standard).toBeEnabled());
  expect(ore).toBeEnabled();
  expect(standard).not.toHaveAccessibleDescription(RESEARCH_WAITING);
  expect(mocks.advance).not.toHaveBeenCalled();
});
