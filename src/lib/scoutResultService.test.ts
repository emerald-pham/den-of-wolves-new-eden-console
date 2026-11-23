import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';

// Scouting reads and the GM reveal send through the command transport port, never the Functions SDK.
vi.mock('firebase/functions', () => ({ httpsCallable: () => {
  throw new Error('The scouting result module must not call the Functions SDK directly.');
} }));

const { createInMemoryCommandTransport } = await import('./inMemoryCommandTransport');
const { CommandFailure } = await import('./commandClient');
const { commandErrorGuidance } = await import('./commandErrors');
const { listMyScoutReports, readPrivateScoutResult, resolvePendingScoutRequest, listGmScoutResolutionLog,
  listPendingScoutRequests, readMyScoutDiscoveryNote } = await import('./scoutResultService');

let transport: ReturnType<typeof createInMemoryCommandTransport>;

const result = {
  type: 'private-scout-result', sessionId: 's1', requestId: 'r1', requesterUid: 'u1',
  sourceId: 'endeavour', cycle: 2, targetCoordinate: '0408',
  systemFact: { coordinate: '0408', code: 'O', title: 'Deep Nebula' },
};

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table', joinCode: '4821', phase: 'active', currentTurn: 2,
    ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Scientist', role: 'player',
    seatId: 'shepherd-scientist', assignedRoleId: 'shepherd-scientist',
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('lists only requester-owned report identities and rejects facts in the index reply', async () => {
  transport.handle(() => [{
    requestId: 'r1', cycle: 2, entitlementId: 'endeavour',
    targetCoordinate: '0408', status: 'resolved', noteId: 'a'.repeat(64),
  }]);
  await expect(listMyScoutReports(transport)).resolves.toMatchObject([{ requestId: 'r1', status: 'resolved' }]);
  expect(transport.calls).toEqual([{ callable: 'listMyScoutReports', payload: { sessionId: 's1' } }]);
  transport.handle(() => [{
    requestId: 'r1', cycle: 2, entitlementId: 'endeavour',
    targetCoordinate: '0408', status: 'resolved', noteId: 'a'.repeat(64),
    chartId: 'A',
  }]);
  await expect(listMyScoutReports(transport)).rejects.toThrow(/invalid/i);
});

it('reads exactly one private result and discards a stale reply after account switch', async () => {
  let finish!: (value: unknown) => void;
  transport.handle(() => new Promise((resolve) => { finish = resolve; }));
  const pending = readPrivateScoutResult('r1', transport);
  expect(transport.calls).toEqual([{ callable: 'readPrivateScoutResult', payload: { sessionId: 's1', requestId: 'r1' } }]);
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'other' });
  finish(result);
  await expect(pending).rejects.toThrow(/changed|refresh|reconnect/i);
});

it('rejects pending re-role report reads before dispatch and after a delayed private reply', async () => {
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementStatus: 'awaiting-re-role',
    replacementRoleId: 'endeavour', activeConsoleRoleId: 'shepherd-scientist',
  });
  await expect(listMyScoutReports(transport)).rejects.toThrow(/scouting station|reconnect/i);
  expect(transport.calls).toEqual([]);

  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementStatus: null,
  });
  let finish!: (value: unknown) => void;
  transport.handle(() => new Promise((resolve) => { finish = resolve; }));
  const pending = readPrivateScoutResult('r1', transport);
  expect(transport.calls).toHaveLength(1);
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementStatus: 'awaiting-re-role',
  });
  finish(result);
  await expect(pending).rejects.toThrow(/changed|refresh|reconnect/i);
});

it('sends GM reveal with the current instance and rejects chart-bearing replies', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'browser-1', sessionId: 's1', uid: 'gm1', name: 'GM', deviceLabel: 'Laptop',
    claimedAt: { toMillis: () => Date.now() } as never,
  });
  transport.handle(() => ({ status: 'resolved', result: { ...result,
    requesterUid: 'u1', organiserChart: { '0408': 'O' },
  } }));
  await expect(resolvePendingScoutRequest('r1', transport)).rejects.toThrow(/invalid/i);
  expect(transport.calls).toEqual([{ callable: 'resolvePendingScoutRequest',
    payload: { sessionId: 's1', requestId: 'r1', instanceId: 'browser-1' } }]);
});


it('parses only the bounded GM scout log and rejects identity or chart fields and stale leases', async () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
  useSessionStore.getState().setGmInstance({ id: 'browser-1', sessionId: 's1', uid: 'gm1' } as never);
  const entry = { requestId: 'r1', cycle: 2, sourceId: 'comms-officer',
    originShipId: 'aegis', receivingShipId: 'aegis', targetCoordinate: '0408',
    systemFact: result.systemFact, recordedAt: '2026-09-27T21:40:00.000Z', resolutionMode: 'automatic' };
  transport.handle(() => [entry]);
  await expect(listGmScoutResolutionLog(transport)).resolves.toEqual([entry]);
  expect(transport.calls).toEqual([{ callable: 'listGmScoutResolutionLog',
    payload: { sessionId: 's1', instanceId: 'browser-1' } }]);
  for (const value of [{ ...entry, requesterUid: 'u1' }, { ...entry, chartId: 'A' },
    { ...entry, recordedAt: 'invalid' }, { ...entry, resolutionMode: 'invented' }]) {
    transport.handle(() => [value]);
    await expect(listGmScoutResolutionLog(transport)).rejects.toThrow(/invalid/i);
  }
  let finish!: (value: unknown) => void;
  transport.handle(() => new Promise(resolve => { finish = resolve; }));
  const delayed = listGmScoutResolutionLog(transport);
  useSessionStore.getState().setGmInstance({ id: 'browser-2', sessionId: 's1', uid: 'gm1' } as never);
  finish([entry]);
  await expect(delayed).rejects.toThrow(/changed|refresh|reconnect/i);
});

it.each([
  ['the report index', () => listMyScoutReports(transport), false],
  ['a private result', () => readPrivateScoutResult('r1', transport), false],
  ['a discovery note', () => readMyScoutDiscoveryNote('a'.repeat(64), transport), false],
  ['the GM scout queue', () => listPendingScoutRequests(transport), true],
  ['the GM scouting log', () => listGmScoutResolutionLog(transport), true],
  ['a GM reveal', () => resolvePendingScoutRequest('r1', transport), true],
] as const)('surfaces a refused read of %s as normalised copy, never the server text', async (_label, read, gm) => {
  if (gm) {
    useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, uid: 'gm1', role: 'gm' });
    useSessionStore.getState().setGmInstance({ id: 'browser-1', sessionId: 's1', uid: 'gm1' } as never);
  }
  transport.handle(() => {
    throw Object.assign(new Error('scoutRequests/r1 owner u1 shard 7 rejected'), { code: 'functions/permission-denied' });
  });
  const failure = await read().then(() => undefined, (error: unknown) => error);
  expect(failure).toBeInstanceOf(CommandFailure);
  expect((failure as Error).message).toBe(commandErrorGuidance('unauthorized'));
  expect((failure as Error).message).not.toMatch(/shard 7/);
  expect(transport.calls).toHaveLength(1);
});
