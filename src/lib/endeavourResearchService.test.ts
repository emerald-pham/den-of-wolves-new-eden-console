import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import {
  createEndeavourResearchAttempt,
  createEndeavourScienceDeviceAttempt,
  endeavourResearchAction,
  endeavourResearchRetryAction,
  endeavourResearchWorkspaceRead,
  endeavourScienceDeviceAction,
  endeavourScienceDeviceRetryAction,
  type EndeavourResearchAttempt,
  type EndeavourResearchWorkspace,
} from './endeavourResearchService';
import { endeavourScienceDeviceBuildCost } from '../../functions/src/endeavourScienceDevices';
import { ENDEAVOUR_RESEARCH_TRACKS } from '../../functions/src/endeavourResearch';

let transport: InMemoryCommandTransport;
let client: CommandClient;
type Payload = Readonly<Record<string, unknown>>;

/** The in-memory server answers the next request with `reply(payload)`. */
function answer(reply: (payload: Payload) => unknown): void {
  transport.handle((_callable, payload) => reply(payload));
}

/** The in-memory server holds the next request until the test settles it. */
function deferAnswer(reply: (payload: Payload) => unknown): () => void {
  let settle!: () => void;
  transport.handle((_callable, payload) => new Promise((resolve) => { settle = () => resolve(reply(payload)); }));
  return () => settle();
}

const deviceAttempt = {
  sessionId: 's1', expectedControlRevision: 4,
  expectedResearchRevision: 0, expectedDeviceRevision: 0, expectedCycle: 3, deviceId: 'ecm-device',
} as const;
const deviceReply = {
  status: 'committed', sessionId: 's1', requestId: 'request-1', cycle: 3, deviceId: 'ecm-device',
  deviceRevision: 1, built: true, materialCost: 18, shepherdMaterials: 12,
} as const;

const workspace: EndeavourResearchWorkspace = {
  status: 'ready', sessionId: 's1', cycle: 3, researchRevision: 0,
  cadence: { cycle: 3, revision: 0, choices: [] },
  progress: { reactor: 1 },
  tracks: [{
    trackId: 'reactor', name: 'Reactor', crossedBoxes: 1,
    totalBoxes: 5, currentMaterialCost: 7, complete: false,
  }],
  shepherdOre: 10,
  fieldUpgradeState: { upgradeRevision: 0, targetsUsedThisCycle: 0 },
  scienceDevices: {
    revision: 0, ecmBuilt: false, detectorBuilt: false, ecmUsed: false, shepherdMaterials: 30,
    buildCosts: { 'ecm-device': 18, 'wolf-agent-detector': null },
  },
};

function committedReply(attempt: EndeavourResearchAttempt, requestId: unknown) {
  return {
    status: 'committed', sessionId: attempt.sessionId, requestId,
    cycle: attempt.expectedCycle, researchRevision: attempt.expectedResearchRevision + 1,
    trackId: attempt.trackId, funding: attempt.funding,
    oreCost: attempt.funding === 'standard' ? 0 : 5,
    previousMaterialCost: 7, currentMaterialCost: 6, shepherdOre: 10,
    progress: { reactor: 2 },
    cadence: {
      cycle: attempt.expectedCycle, revision: attempt.expectedResearchRevision + 1,
      choices: [{ trackId: attempt.trackId, funding: attempt.funding, oreCost: attempt.funding === 'standard' ? 0 : 5 }],
    },
  };
}

function staleReply(attempt: EndeavourResearchAttempt, requestId: unknown) {
  return {
    status: 'stale', sessionId: attempt.sessionId, requestId,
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
  let requestIndex = 0;
  transport = createInMemoryCommandTransport();
  client = createCommandClient(transport, () => `request-${++requestIndex}`);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    currentTurn: 3, activeRoleIds: ['shepherd-scientist'],
    shuttleControl: { endeavour: {
      shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist', ownerUid: 'scientist',
      holderUid: 'scientist', revision: 4,
    } },
    createdAt: '', updatedAt: '',
  }, {
    uid: 'scientist', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: null,
    assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('reads and validates the private research workspace through the named callable', async () => {
  answer(() => workspace);
  await expect(client.read(endeavourResearchWorkspaceRead())).resolves.toEqual({ kind: 'reply', reply: workspace });
  expect(transport.calls).toEqual([{ callable: 'readEndeavourResearchWorkspace', payload: { sessionId: 's1' } }]);
});

it('accepts the server-normalized legacy Used ECM projection at revision one', async () => {
  const legacyWorkspace: EndeavourResearchWorkspace = {
    ...workspace,
    researchRevision: 7,
    cadence: { cycle: 3, revision: 7, choices: [] },
    progress: { reactor: 1, 'ecm-device': 5, 'wolf-agent-detector': 2 },
    tracks: [
      ...workspace.tracks,
      { trackId: 'ecm-device', name: 'ECM Device', crossedBoxes: 5, totalBoxes: 5,
        currentMaterialCost: null, complete: true },
      { trackId: 'wolf-agent-detector', name: 'Wolf Agent Detector', crossedBoxes: 2, totalBoxes: 4,
        currentMaterialCost: 7, complete: false },
    ],
    scienceDevices: {
      revision: 1, ecmBuilt: true, detectorBuilt: false, ecmUsed: true, shepherdMaterials: 30,
      buildCosts: { 'ecm-device': null, 'wolf-agent-detector': 18 },
    },
  };
  answer(() => legacyWorkspace);
  await expect(client.read(endeavourResearchWorkspaceRead())).resolves.toEqual({ kind: 'reply', reply: legacyWorkspace });
  expect(createEndeavourScienceDeviceAttempt({ workspace: legacyWorkspace, deviceId: 'wolf-agent-detector' }))
    .toMatchObject({ expectedDeviceRevision: 1, deviceId: 'wolf-agent-detector' });
});

it('binds construction to the private source quote, current material stock, and observed revisions', () => {
  expect(createEndeavourScienceDeviceAttempt({ workspace, deviceId: 'ecm-device' })).toEqual(deviceAttempt);
  expect(() => createEndeavourScienceDeviceAttempt({
    workspace: { ...workspace, scienceDevices: { ...workspace.scienceDevices!, shepherdMaterials: 17 } },
    deviceId: 'ecm-device',
  })).toThrow(/enough materials/i);
  expect(() => createEndeavourScienceDeviceAttempt({
    workspace: { ...workspace, scienceDevices: { ...workspace.scienceDevices!, buildCosts: {
      'ecm-device': null, 'wolf-agent-detector': null,
    } } }, deviceId: 'ecm-device',
  })).toThrow(/unavailable/i);
});

it('submits the exact Scientist build payload and accepts only its request-bound committed result', async () => {
  answer((payload) => ({ ...deviceReply, requestId: payload.requestId }));
  await expect(client.send(endeavourScienceDeviceAction(deviceAttempt)))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'committed', requestId: 'request-1' } });
  expect(transport.calls).toEqual([{ callable: 'buildEndeavourScienceDevice', payload: {
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4, expectedResearchRevision: 0,
    expectedDeviceRevision: 0, expectedCycle: 3, deviceId: 'ecm-device',
  } }]);

  answer((payload) => ({ ...deviceReply, requestId: payload.requestId, deviceId: 'wolf-agent-detector' }));
  await expect(client.send(endeavourScienceDeviceAction(deviceAttempt))).resolves.toMatchObject({ kind: 'error' });
});

it('retries the identical build receipt after a same-Scientist cycle rollover', async () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.setState({ session: {
    ...session,
    currentTurn: 4,
    shuttleControl: { endeavour: { ...session.shuttleControl!.endeavour!, revision: 5 } },
  } });
  expect(() => endeavourScienceDeviceAction(deviceAttempt)).toThrow(/authority changed/i);
  answer((payload) => ({ ...deviceReply, requestId: payload.requestId, status: 'replayed' }));
  await expect(client.send(endeavourScienceDeviceRetryAction(deviceAttempt)))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'replayed' } });
  expect(transport.calls[0]?.payload).toMatchObject({ expectedControlRevision: 4, expectedCycle: 3 });
});

it('sends only the selected track, funding, and observed revision/cycle/control CAS', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'shepherd-ore' });
  answer((payload) => committedReply(attempt, payload.requestId));
  await expect(client.send(endeavourResearchAction(attempt)))
    .resolves.toEqual({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls).toEqual([{ callable: 'advanceEndeavourResearchTrack', payload: {
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4,
    expectedResearchRevision: 0, expectedCycle: 3, trackId: 'reactor', funding: 'shepherd-ore',
  } }]);
});

it('accepts only a minimal stale envelope bound to the exact request and observed revisions', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  answer((payload) => staleReply(attempt, payload.requestId));
  await expect(client.send(endeavourResearchAction(attempt)))
    .resolves.toEqual({ kind: 'reply', reply: staleReply(attempt, 'request-1') });
});

it('fails closed on malformed, mismatched, or privacy-expanded stale envelopes', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  const invalid = (valid: ReturnType<typeof staleReply>) => [
    { ...valid, progress: { reactor: 99 } },
    { ...valid, currentMaterialCost: 7 },
    { ...valid, shepherdOre: 10 },
    { ...valid, requestId: 'another-request' },
    { ...valid, expected: { ...valid.expected, researchRevision: 8 } },
    { ...valid, current: { ...valid.current, controlRevision: 9 } },
    { ...valid, current: { ...valid.current, researchRevision: attempt.expectedResearchRevision } },
  ];
  for (let index = 0; index < invalid(staleReply(attempt, '')).length; index += 1) {
    answer((payload) => invalid(staleReply(attempt, payload.requestId))[index]);
    await expect(client.send(endeavourResearchAction(attempt))).resolves.toMatchObject({ kind: 'error' });
  }
});

it('retries uncertain transport with the identical request ID and CAS payload', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  answer(() => { throw new Error('connection interrupted'); });
  await expect(client.send(endeavourResearchAction(attempt))).resolves.toMatchObject({ kind: 'error' });
  answer((payload) => committedReply(attempt, payload.requestId));
  await expect(client.send(endeavourResearchAction(attempt)))
    .resolves.toEqual({ kind: 'reply', reply: { status: 'committed' } });
  expect(transport.calls[0]!.payload).toEqual(transport.calls[1]!.payload);
  expect(transport.calls[0]!.payload).toEqual({
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4,
    expectedResearchRevision: 0, expectedCycle: 3, trackId: 'reactor', funding: 'standard',
  });
});

it('confirms the immutable request after cycle and control rollover without exposing its private receipt', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  answer(() => { throw new Error('connection interrupted'); });
  await expect(client.send(endeavourResearchAction(attempt))).resolves.toMatchObject({ kind: 'error' });

  const { session, me } = useSessionStore.getState();
  useSessionStore.getState().setIdentity({
    ...session!,
    currentTurn: 4,
    shuttleControl: { endeavour: { ...session!.shuttleControl!.endeavour!, revision: 5 } },
  }, { ...me! });
  answer((payload) => ({ ...committedReply(attempt, payload.requestId), status: 'replayed' }));

  await expect(client.send(endeavourResearchRetryAction(attempt)))
    .resolves.toEqual({ kind: 'reply', reply: { status: 'replayed' } });
  expect(transport.calls.at(-1)?.payload).toEqual({
    sessionId: 's1', requestId: 'request-1', expectedControlRevision: 4,
    expectedResearchRevision: 0, expectedCycle: 3, trackId: 'reactor', funding: 'standard',
  });
});

it('denies exact confirmation when the current Scientist holder has changed', () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  const { session, me } = useSessionStore.getState();
  useSessionStore.getState().setIdentity({
    ...session!,
    shuttleControl: { endeavour: {
      ...session!.shuttleControl!.endeavour!, holderUid: 'new-scientist', revision: 5,
    } },
  }, { ...me! });

  expect(() => endeavourResearchRetryAction(attempt)).toThrow(/current Shepherd Scientist/i);
  expect(transport.calls).toEqual([]);
});

it('drops a delayed replay reply after the current holder changes', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  const settle = deferAnswer((payload) => ({ ...committedReply(attempt, payload.requestId), status: 'replayed' }));
  const pending = client.send(endeavourResearchRetryAction(attempt));
  expect(transport.calls[0]?.callable).toBe('advanceEndeavourResearchTrack');

  const { session, me } = useSessionStore.getState();
  useSessionStore.getState().setIdentity({
    ...session!,
    shuttleControl: { endeavour: {
      ...session!.shuttleControl!.endeavour!, holderUid: 'new-scientist', revision: 5,
    } },
  }, { ...me! });
  settle();

  await expect(pending).resolves.toMatchObject({ kind: 'error' });
});

it('accepts a delayed stale envelope after an unrelated live session snapshot refresh', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  const settle = deferAnswer((payload) => staleReply(attempt, payload.requestId));
  const pending = client.send(endeavourResearchAction(attempt));
  const { session, me } = useSessionStore.getState();
  useSessionStore.getState().setIdentity({ ...session!, name: 'Fleet refreshed' }, { ...me! });
  settle();
  await expect(pending).resolves.toMatchObject({ kind: 'reply', reply: { status: 'stale' } });
});

it('accepts a valid original-submit stale envelope after same-holder cycle and control rollover', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  const settle = deferAnswer((payload) => staleReply(attempt, payload.requestId));
  const pending = client.send(endeavourResearchAction(attempt));

  const { session, me } = useSessionStore.getState();
  useSessionStore.getState().setIdentity({
    ...session!,
    currentTurn: 4,
    shuttleControl: { endeavour: { ...session!.shuttleControl!.endeavour!, revision: 5 } },
  }, { ...me! });
  settle();

  await expect(pending).resolves.toMatchObject({ kind: 'reply', reply: { status: 'stale', requestId: 'request-1' } });
});

it('ignores a delayed stale envelope after Scientist authority changes', async () => {
  const attempt = createEndeavourResearchAttempt({ workspace, trackId: 'reactor', funding: 'standard' });
  const settle = deferAnswer((payload) => staleReply(attempt, payload.requestId));
  const pending = client.send(endeavourResearchAction(attempt));
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  });
  settle();
  await expect(pending).resolves.toMatchObject({ kind: 'error' });
});

it('does not request or retain private research for a different role', () => {
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  });
  expect(() => endeavourResearchWorkspaceRead()).toThrow(/current Shepherd Scientist/i);
  expect(transport.calls).toEqual([]);
});

it('drops a delayed private reply after the active console role changes', async () => {
  const settle = deferAnswer(() => workspace);
  const pending = client.read(endeavourResearchWorkspaceRead());
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, activeConsoleRoleId: 'shepherd-engineer',
  });
  settle();
  await expect(pending).resolves.toMatchObject({ kind: 'error' });
});

it('fails closed on malformed server projections', async () => {
  for (const data of [
    { ...workspace, tracks: [{ ...workspace.tracks[0]!, privateCost: 99 }] },
    { ...workspace, tracks: [{ ...workspace.tracks[0]!, totalBoxes: '5' }] },
    { ...workspace, fieldUpgradeState: { upgradeRevision: -1, targetsUsedThisCycle: 0 } },
    { ...workspace, scienceDevices: { ...workspace.scienceDevices!, revision: 1 } },
    { ...workspace, scienceDevices: { ...workspace.scienceDevices!, ecmUsed: true } },
    { ...workspace, scienceDevices: { ...workspace.scienceDevices!, buildCosts: { 'ecm-device': 0, 'wolf-agent-detector': null } } },
  ]) {
    answer(() => data);
    await expect(client.read(endeavourResearchWorkspaceRead())).resolves.toMatchObject({ kind: 'error' });
  }
});

it('accepts exactly the construction prices the server can charge for each science device', async () => {
  // The server price is the authority: collect every quote it produces across
  // all research progress, then require the client to accept those and only those.
  for (const deviceId of ['ecm-device', 'wolf-agent-detector'] as const) {
    const serverPrices = new Set<number>();
    const totalBoxes = ENDEAVOUR_RESEARCH_TRACKS[deviceId].materialCosts.length;
    for (let crossed = 0; crossed <= totalBoxes; crossed += 1) {
      const price = endeavourScienceDeviceBuildCost({ [deviceId]: crossed }, deviceId);
      if (price !== null) serverPrices.add(price);
    }
    expect(serverPrices.size).toBeGreaterThan(0);
    for (let candidate = 0; candidate <= 25; candidate += 1) {
      const quoted: EndeavourResearchWorkspace = {
        ...workspace,
        scienceDevices: { ...workspace.scienceDevices!, buildCosts: {
          'ecm-device': null, 'wolf-agent-detector': null, [deviceId]: candidate,
        } },
      };
      const accepted = serverPrices.has(candidate);
      answer(() => quoted);
      const quote = expect(client.read(endeavourResearchWorkspaceRead()), `${deviceId} quote ${candidate}`);
      if (accepted) await quote.resolves.toEqual({ kind: 'reply', reply: quoted });
      else await quote.resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
      answer((payload) => ({ ...deviceReply, requestId: payload.requestId, deviceId, materialCost: candidate }));
      const charge = expect(client.send(endeavourScienceDeviceAction({ ...deviceAttempt, deviceId })),
        `${deviceId} charge ${candidate}`);
      if (accepted) await charge.resolves.toMatchObject({ kind: 'reply', reply: { materialCost: candidate } });
      else await charge.resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
    }
  }
});
