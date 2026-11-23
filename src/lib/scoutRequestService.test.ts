import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

const mockedSessionService = vi.hoisted(() => ({
  requireStationReselectionForCurrentSession: vi.fn(),
  importGate: null as Promise<void> | null,
  onImportStarted: null as (() => void) | null,
}));

// The scouting request module sends through the command transport port, never the Functions SDK.
vi.mock('firebase/functions', () => ({ httpsCallable: () => {
  throw new Error('The scouting request module must not call the Functions SDK directly.');
} }));
vi.mock('./sessionService', async () => {
  mockedSessionService.onImportStarted?.();
  if (mockedSessionService.importGate) await mockedSessionService.importGate;
  return { requireStationReselectionForCurrentSession: mockedSessionService.requireStationReselectionForCurrentSession };
});

const { createInMemoryCommandTransport } = await import('./inMemoryCommandTransport');
const { requestScout } = await import('./scoutRequestService');
const { isScoutEntitlementHolder } = await import('./scoutRequestAuthority');

const entitlements = [
  ['starlight', 'wing-commander', 'aegis', 'craft'],
  ['hummingbird', 'quellon-explorer', 'quellon', 'craft'],
  ['endeavour', 'shepherd-scientist', 'shepherd', 'craft'],
  ['comms-officer', 'comms-officer', 'aegis', 'replacement-role'],
] as const;

function setEntitlement(entitlementId: string): void {
  const current = useSessionStore.getState();
  const session = current.session!;
  const player = current.me!;
  const entitlement = entitlements.find(([id]) => id === entitlementId);
  if (!entitlement) throw new Error('Unknown fixture entitlement.');
  const [, ownerRoleId, , source] = entitlement;
  current.setMe(source === 'replacement-role'
    ? {
        ...player,
        assignedRoleId: 'wing-commander',
        seatId: 'wing-commander',
        replacementRoleId: 'comms-officer',
        activeConsoleRoleId: null,
      }
    : {
        ...player,
        assignedRoleId: ownerRoleId,
        seatId: ownerRoleId,
        replacementRoleId: null,
        activeConsoleRoleId: ownerRoleId,
      });
  current.setSession({ ...session });
}

let transport: ReturnType<typeof createInMemoryCommandTransport>;

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  mockedSessionService.requireStationReselectionForCurrentSession.mockReset();
  mockedSessionService.importGate = null;
  mockedSessionService.onImportStarted = null;
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table', joinCode: '4821', phase: 'active', currentTurn: 2,
      activeRoleIds: ['wing-commander', 'quellon-explorer', 'shepherd-scientist'],
      activeVesselIds: ['aegis', 'quellon', 'shepherd'],
      turnPhase: {
        turn: 2, teamPhaseEndsAt: '2099-01-01T00:00:00.000Z',
        openAirspaceEndsAt: '2099-01-01T00:10:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'Operator', role: 'player', seatId: 'wing-commander',
      assignedRoleId: 'wing-commander', replacementRoleId: null,
      activeConsoleRoleId: 'wing-commander', joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it.each(entitlements)('sends only the printed %s request identity and coordinate', async (
  entitlementId, ownerRoleId, anchorShipId, source,
) => {
  setEntitlement(entitlementId);
  transport.handle(() => ({
    status: 'requested', resolution: 'pending', requestId: 'scout-1', sessionId: 's1', cycle: 2,
    entitlementId, source, ownerRoleId, anchorShipId, receivingShipId: anchorShipId, targetCoordinate: '5143',
  }));

  await expect(requestScout({ entitlementId, targetCoordinate: '5143', requestId: 'scout-1' }, transport))
    .resolves.toEqual({
      status: 'requested', resolution: 'pending', requestId: 'scout-1', sessionId: 's1', cycle: 2,
      entitlementId, source, ownerRoleId, anchorShipId, receivingShipId: anchorShipId, targetCoordinate: '5143',
    });
  expect(transport.calls).toEqual([{ callable: 'requestScout', payload: {
    sessionId: 's1', requestId: 'scout-1', entitlementId, targetCoordinate: '5143',
  } }]);
  expect(transport.calls[0]?.payload).not.toHaveProperty('origin');
  expect(transport.calls[0]?.payload).not.toHaveProperty('chartFact');
});

it.each([
  ['wrong core role', 'starlight', { assignedRoleId: 'quellon-explorer', seatId: 'quellon-explorer', activeConsoleRoleId: 'quellon-explorer' }],
  ['replacement cannot reuse historical core role', 'starlight', { replacementRoleId: 'comms-officer', activeConsoleRoleId: null }],
  ['different replacement', 'comms-officer', { replacementRoleId: 'doctor', activeConsoleRoleId: null }],
  ['replacement with active core console', 'comms-officer', { replacementRoleId: 'comms-officer', activeConsoleRoleId: 'wing-commander' }],
  ['pending re-role with stale pointers', 'starlight', { replacementStatus: 'awaiting-re-role', replacementRoleId: null, activeConsoleRoleId: 'wing-commander' }],
] as const)('hides %s request authority from the wrong player', (_label, entitlementId, patch) => {
  setEntitlement(entitlementId);
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, ...patch });

  expect(isScoutEntitlementHolder(entitlementId, useSessionStore.getState().session, useSessionStore.getState().me))
    .toBe(false);
});

it('rejects a delayed scouting receipt after the holder becomes pending re-role', async () => {
  let finish!: (value: unknown) => void;
  transport.handle(() => new Promise((resolve) => { finish = resolve; }));
  const pending = requestScout({
    entitlementId: 'starlight', targetCoordinate: '5143', requestId: 'scout-pending-role',
  }, transport);
  await vi.waitFor(() => expect(transport.calls).toHaveLength(1));
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementStatus: 'awaiting-re-role',
  });
  finish({
    status: 'requested', resolution: 'pending', requestId: 'scout-pending-role',
    sessionId: 's1', cycle: 2, entitlementId: 'starlight', source: 'craft',
    ownerRoleId: 'wing-commander', anchorShipId: 'aegis', receivingShipId: 'aegis',
    targetCoordinate: '5143',
  });
  await expect(pending).rejects.toThrow(/authority changed|reconnect|refresh/i);
});

it.each([
  ['invalid coordinate', { targetCoordinate: '9999x' }],
  ['invalid request id', { requestId: 'contains spaces' }],
] as const)('rejects %s before calling the server', async (_label, patch) => {
  await expect(requestScout({
    entitlementId: 'starlight', targetCoordinate: '5143', requestId: 'scout-1', ...patch,
  }, transport)).rejects.toThrow();
  expect(transport.calls).toEqual([]);
});

it('requires a fresh live snapshot and the active Coordination phase', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(requestScout({
    entitlementId: 'starlight', targetCoordinate: '5143', requestId: 'scout-cache',
  }, transport)).rejects.toThrow(/reconnect/i);
  expect(transport.calls).toEqual([]);

  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnPhase: {
      ...useSessionStore.getState().session!.turnPhase!,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
  await expect(requestScout({
    entitlementId: 'starlight', targetCoordinate: '5143', requestId: 'scout-team-phase',
  }, transport)).rejects.toThrow(/coordination/i);
  expect(transport.calls).toEqual([]);
});

it('rejects replies that include chart or organiser data', async () => {
  transport.handle(() => ({
    status: 'requested', resolution: 'pending', requestId: 'scout-1', sessionId: 's1', cycle: 2,
    entitlementId: 'starlight', source: 'craft', ownerRoleId: 'wing-commander', anchorShipId: 'aegis',
    targetCoordinate: '5143', receivingShipId: 'aegis', chartFact: 'GM-only',
  }));

  await expect(requestScout({
    entitlementId: 'starlight', targetCoordinate: '5143', requestId: 'scout-1',
  }, transport)).rejects.toThrow(/invalid/i);
  expect(transport.calls).toHaveLength(1);
});

it('rejects replies bound to a different target or session', async () => {
  transport.handle(() => ({
    status: 'requested', resolution: 'pending', requestId: 'scout-1', sessionId: 's2', cycle: 2,
    entitlementId: 'starlight', source: 'craft', ownerRoleId: 'wing-commander', anchorShipId: 'aegis',
    targetCoordinate: '8378', receivingShipId: 'aegis',
  }));

  await expect(requestScout({
    entitlementId: 'starlight', targetCoordinate: '5143', requestId: 'scout-1',
  }, transport)).rejects.toThrow(/invalid/i);
  expect(transport.calls).toHaveLength(1);
});

it('rechecks the original Scout actor after lazy-loading the station reset helper', async () => {
  setEntitlement('endeavour');
  let releaseImport!: () => void;
  let signalImportStarted!: () => void;
  const importStarted = new Promise<void>((resolve) => { signalImportStarted = resolve; });
  mockedSessionService.importGate = new Promise<void>((resolve) => { releaseImport = resolve; });
  mockedSessionService.onImportStarted = signalImportStarted;

  const stationLoss = Object.assign(new Error('Server station authority is no longer current.'), {
    code: 'functions/permission-denied',
    details: { commandError: 'station-selection-required' },
  });
  transport.handle(() => { throw stationLoss; });
  const pending = requestScout({
    entitlementId: 'endeavour', targetCoordinate: '5143', requestId: 'station-import-gap-scout',
  }, transport);

  await importStarted;
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'another-account' });
  releaseImport();

  await expect(pending).rejects.toBe(stationLoss);
  expect(mockedSessionService.requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
});

it('returns a lost Scientist station to the chooser after the server rejects a new scout request', async () => {
  setEntitlement('endeavour');
  const stationLoss = Object.assign(new Error('Server station authority is no longer current.'), {
    code: 'functions/permission-denied',
    details: { commandError: 'station-selection-required' },
  });
  transport.handle(() => { throw stationLoss; });

  await expect(requestScout({
    entitlementId: 'endeavour', targetCoordinate: '5143', requestId: 'station-loss-scout',
  }, transport)).rejects.toBe(stationLoss);
  expect(transport.calls.map((call) => call.callable)).toEqual(['requestScout']);

  expect(mockedSessionService.requireStationReselectionForCurrentSession).toHaveBeenCalledOnce();
});

it('does not apply a late station-loss response to a different current account', async () => {
  setEntitlement('endeavour');
  let rejectCall!: (reason: unknown) => void;
  transport.handle(() => new Promise((_resolve, reject) => { rejectCall = reject; }));
  const pending = requestScout({
    entitlementId: 'endeavour', targetCoordinate: '5143', requestId: 'late-station-loss-scout',
  }, transport);
  await vi.waitFor(() => expect(transport.calls).toHaveLength(1));
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'another-account' });
  const stationLoss = Object.assign(new Error('Server station authority is no longer current.'), {
    code: 'functions/permission-denied',
    details: { commandError: 'station-selection-required' },
  });
  rejectCall(stationLoss);

  await expect(pending).rejects.toBe(stationLoss);
  expect(mockedSessionService.requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
});
