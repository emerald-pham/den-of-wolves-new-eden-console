import { expect, it, vi } from 'vitest';
import { createCurrentFleetGroupActions, createFleetGroupActions, type FleetGroupContext } from './fleetGroupService';
import { CommandFailure } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
vi.mock('@/lib/firebase', () => ({ functions: {} }));
let context = { sessionId: 's1', actorUid: 'alice', groupId: 'fleet-1', live: true, fresh: true, active: true,
  gmInstanceId: 'bridge', navigationRevision: 4, fleetPartitionRevision: 1 };
it('binds group notes to the current actor and group and retries an ambiguous send with the same request', async () => {
  context = { ...context, groupId: 'fleet-1', live: true };
  const transport = vi.fn().mockRejectedValueOnce({ code: 'functions/unavailable' }).mockResolvedValue({
    status: 'committed', groupId: 'fleet-1', messageId: 'request-1',
  });
  const actions = createFleetGroupActions(() => context, transport, () => 'request-1');
  await expect(actions.send('Hold position.')).rejects.toThrow(/uncertain/i);
  await actions.send('Hold position.');
  expect(transport.mock.calls[0]).toEqual(transport.mock.calls[1]);
  expect(transport).toHaveBeenCalledWith('sendFleetGroupMessage', {
    sessionId: 's1', expectedGroupId: 'fleet-1', text: 'Hold position.', requestId: 'request-1',
  });
  context = { ...context, groupId: 'fleet-2', live: false };
  await expect(actions.read()).rejects.toThrow(/live/i);
});
it('refuses a delayed read after group reassignment and confirms only a fresh GM navigation revision', async () => {
  context = { ...context, groupId: 'fleet-1', live: true };
  let finish!: (value: unknown) => void;
  const transport = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const actions = createFleetGroupActions(() => context, transport, () => 'request-1');
  const read = actions.read();
  context = { ...context, groupId: 'fleet-2' };
  finish({ groupId: 'fleet-1', messages: [] });
  await expect(read).rejects.toThrow(/changed/i);
  const confirmed = actions.confirmPartition();
  expect(transport).toHaveBeenLastCalledWith('confirmFleetPartition', {
    sessionId: 's1', instanceId: 'bridge', expectedNavigationRevision: 4, requestId: 'request-1',
  });
  finish({ status: 'committed', navigationRevision: 5, groupIds: ['fleet-1', 'fleet-2'] });
  await confirmed;
});

it('strictly accepts host-bound fighter-wing rows without exposing another group', async () => {
  context = { ...context, groupId: 'fleet-1', fleetPartitionRevision: 2 };
  const projection = {
    groupId: 'fleet-1', navigationRevision: 4, fleetPartitionRevision: 2,
    sampledAt: '2026-10-03T14:00:00.000Z',
    ships: [{ shipId: 'aegis', fleetGroupId: 'fleet-1', coordinate: '0000' }],
    dockedShuttles: [], transits: [],
    dockedFighterWings: [{ wingId: 'fighter-wing-alpha', fleetGroupId: 'fleet-1', hostShipId: 'aegis' }],
  };
  const transport = vi.fn().mockResolvedValue(projection);
  const actions = createFleetGroupActions(() => context, transport, () => 'wing-sample');
  await expect(actions.readNavigation()).resolves.toMatchObject({
    dockedFighterWings: [{ wingId: 'fighter-wing-alpha', fleetGroupId: 'fleet-1', hostShipId: 'aegis' }],
  });
  expect(transport).toHaveBeenCalledWith('readFleetGroupNavigation', {
    sessionId: 's1', expectedGroupId: 'fleet-1', expectedNavigationRevision: 4,
    expectedFleetPartitionRevision: 2, requestId: 'wing-sample',
  });

  const foreign = { ...projection, dockedFighterWings: [
    { wingId: 'pdf-escort-fighter-wing', fleetGroupId: 'fleet-2', hostShipId: 'refinery-124' },
  ] };
  const rejected = createFleetGroupActions(() => context, vi.fn().mockResolvedValue(foreign));
  await expect(rejected.readNavigation()).rejects.toThrow(/malformed/i);
});

it('binds a P.D.F. relay retry to the same text and Press choice, and rejects a mismatched reply', async () => {
  context = { ...context, groupId: 'fleet-1', live: true };
  const transport = vi.fn().mockRejectedValueOnce({ code: 'functions/unavailable' }).mockResolvedValue({
    status: 'committed', groupId: 'fleet-1', messageId: 'relay-1', handedToPress: true,
  });
  const actions = createFleetGroupActions(() => context, transport, () => 'relay-1');
  await expect(actions.relayPdfNews(' Outer marker clear. ', true)).rejects.toThrow(/uncertain/i);
  await expect(actions.relayPdfNews('Outer marker clear.', false)).rejects.toThrow(/pending/i);
  await expect(actions.relayPdfNews('Outer marker clear.', true)).resolves.toMatchObject({ handedToPress: true });
  expect(transport.mock.calls[0]).toEqual(transport.mock.calls[1]);
  expect(transport).toHaveBeenCalledWith('relayPdfColonelNews', {
    sessionId: 's1', expectedGroupId: 'fleet-1', text: 'Outer marker clear.', handToPress: true, requestId: 'relay-1',
  });

  const mismatched = createFleetGroupActions(() => context, vi.fn().mockResolvedValue({
    status: 'committed', groupId: 'fleet-1', messageId: 'relay-2', handedToPress: true,
  }), () => 'relay-2');
  await expect(mismatched.relayPdfNews('No Press copy.', false)).rejects.toThrow(/uncertain/i);
  await expect(actions.relayPdfNews('   ', false)).rejects.toThrow(/1 to 240/);
});

function seedCurrentGroup() {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '', currentTurn: 2 },
  { uid: 'alice', sessionId: 's1', displayName: 'Alice', role: 'player', seatId: null, joinedAt: '', fleetGroupId: 'fleet-1' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

it('sends the current group note through the command transport and shows normalised copy when the server refuses it', async () => {
  seedCurrentGroup();
  const transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('group fleet-1 note quota 20/20 for uid alice'), { code: 'functions/failed-precondition' });
  });

  const failure = await createCurrentFleetGroupActions(transport).send('Hold position.').catch((cause: unknown) => cause);

  expect(transport.calls).toEqual([{ callable: 'sendFleetGroupMessage', payload: {
    sessionId: 's1', expectedGroupId: 'fleet-1', text: 'Hold position.', requestId: expect.any(String) } }]);
  expect(failure).toBeInstanceOf(CommandFailure);
  expect((failure as Error).message).toBe('The command could not be completed. Refresh the live state and try again.');
});

it('shows normalised copy instead of the server text when group notes cannot be read', async () => {
  seedCurrentGroup();
  const transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('fleet-1 roster lookup failed at shard 3'), { code: 'functions/permission-denied' });
  });

  await expect(createCurrentFleetGroupActions(transport).read())
    .rejects.toThrow('This command is not available to the current station.');
});

// #645 F3: the note controls' own guard messages reach a member, so they never say "fleet group".
it('asks a member to wait or refresh without saying fleet group', async () => {
  context = { ...context, groupId: 'fleet-1', live: false };
  const transport = vi.fn();
  const waiting = createFleetGroupActions(() => context, transport, () => 'request-1');
  await expect(waiting.read()).rejects.toThrow('Wait for the live server session and your current place in the fleet.');

  context = { ...context, groupId: 'fleet-1', live: true };
  let finish!: (value: unknown) => void;
  const pending = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const moved = createFleetGroupActions(() => context, pending, () => 'request-2');
  const read = moved.read();
  context = { ...context, groupId: 'fleet-2' };
  finish({ groupId: 'fleet-1', messages: [] });
  await expect(read).rejects.toThrow('Your place in the fleet or your station changed. Refresh to continue.');
  expect(transport).not.toHaveBeenCalled();
});

// #645 round 3: the facilitator reads facilitator wording ("fleet group"), and a member never does.
it('asks the facilitator to wait or refresh in facilitator wording', async () => {
  context = { ...context, groupId: 'fleet-1', live: false, role: 'gm' } as typeof context;
  const waiting = createFleetGroupActions(() => context, vi.fn(), () => 'request-1');
  await expect(waiting.read()).rejects.toThrow('Wait for the live server session and the current fleet group.');

  context = { ...context, groupId: 'fleet-1', live: true, role: 'gm' } as typeof context;
  let finish!: (value: unknown) => void;
  const moved = createFleetGroupActions(() => context, vi.fn(() => new Promise(resolve => { finish = resolve; })), () => 'request-2');
  const read = moved.read();
  context = { ...context, groupId: 'fleet-2' };
  finish({ groupId: 'fleet-1', messages: [] });
  await expect(read).rejects.toThrow('The fleet group or facilitator console changed. Refresh the current fleet group.');
  context = { ...context, role: undefined } as typeof context;
});

it('never tells a member about another fleet group when their plot or notes go astray', async () => {
  context = { ...context, groupId: 'fleet-1', live: true, navigationRevision: 4, fleetPartitionRevision: 1,
    role: undefined } as typeof context;
  const misdirected = createFleetGroupActions(() => context, vi.fn().mockResolvedValue({ groupId: 'fleet-2',
    navigationRevision: 4, fleetPartitionRevision: 1, sampledAt: '2026-10-03T14:00:00.000Z',
    ships: [{ shipId: 'aegis', fleetGroupId: 'fleet-2', coordinate: '0000' }], dockedShuttles: [], transits: [] }), () => 'request-3');
  await expect(misdirected.readNavigation()).rejects.toThrow('The server returned another part of the fleet. Refresh before using the plot.');
  await expect(misdirected.readNavigation('aegis')).rejects.toThrow('Players cannot choose another part of the fleet.');
});

// #645 (0.5.99): the note and share guards a member reads never call the fleet a "group".
it('words a member\'s unavailable notes and share guard without a bare group', async () => {
  context = { ...context, groupId: 'fleet-1', live: true, role: undefined } as typeof context;
  const astray = createFleetGroupActions(() => context, vi.fn().mockResolvedValue({ groupId: 'fleet-2', messages: [] }),
    () => 'request-5');
  await expect(astray.read()).rejects.toThrow(/^Fleet notes are unavailable\.$/);
  const malformed = createFleetGroupActions(() => context,
    vi.fn().mockResolvedValue({ groupId: 'fleet-1', messages: [{ id: 'n1' }] }), () => 'request-6');
  await expect(malformed.read()).rejects.toThrow(/^Fleet notes are unavailable\.$/);
  await expect(malformed.share('14', 'all')).rejects.toThrow(/^Choose a known system and one or more ships travelling with you\.$/);
});

// #666 (tab-return review follow-up): once the server commits a group note, the note is sent. A client guard
// that fails in the same moment (the view stopped being live, or the member moved) says nothing about the
// note, so it must not report it as failed: a kept draft invites a second press and a duplicate note.
it.each([
  ['the view stops being live', { live: false }],
  ['the member moves to another part of the fleet', { groupId: 'fleet-2' }],
])('treats a group note the server committed as sent when %s as its reply lands', async (_moment, change) => {
  context = { ...context, groupId: 'fleet-1', live: true, role: undefined } as typeof context;
  let finish!: (value: unknown) => void;
  const transport = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const actions = createFleetGroupActions(() => context, transport, () => 'request-7');
  const sending = actions.send('Hold position.');
  context = { ...context, ...change };
  finish({ status: 'committed', groupId: 'fleet-1', messageId: 'request-7' });
  await expect(sending).resolves.toEqual({ status: 'committed', groupId: 'fleet-1', messageId: 'request-7' });
  context = { ...context, groupId: 'fleet-1', live: true };
});

// #666 round-2 risk review B3 and N1: only a group note skips the post-commit guard, and a note counts as sent
// only from a committed reply for this group under this request id.
// 0.6.2 (#666, review N3): the P.D.F. relay now skips it too, so its row moved to the relay test below; share, taxi
// and partition still run it.
const scopeBase: FleetGroupContext = { sessionId: 's1', actorUid: 'alice', groupId: 'fleet-1', live: true, fresh: true,
  active: true, role: 'player', navigationRevision: 4, fleetPartitionRevision: 1, currentCycle: 3,
  shuttleControlRevisions: { hummingbird: 0 } };
type ScopeCase = readonly [string, FleetGroupContext, Partial<FleetGroupContext>,
  (actions: ReturnType<typeof createFleetGroupActions>) => Promise<unknown>, (id: string) => Record<string, unknown>, RegExp];
const scopeCases: readonly ScopeCase[] = [
  ['a system share', scopeBase, { groupId: 'fleet-2' }, (a) => a.share('1413', ['quellon']),
    (id) => ({ status: 'committed', groupId: 'fleet-1', requestId: id, coordinate: '1413', recipientShipIds: ['quellon'],
      navigationRevision: 4 }), /place in the fleet/],
  ['a scout taxi', scopeBase, { groupId: 'fleet-2' },
    (a) => a.transferTaxi({ shuttleId: 'hummingbird', targetShipId: 'aegis', payload: { kind: 'fuel', units: 1 } }),
    (id) => ({ status: 'committed', requestId: id, shuttleId: 'hummingbird', sourceGroupId: 'fleet-1', targetShipId: 'aegis',
      kind: 'fuel', units: 1, sourceFuelRemaining: 2 }), /place in the fleet/],
  ['the partition confirmation', { ...scopeBase, role: 'gm', gmInstanceId: 'bridge' }, { gmInstanceId: 'tablet' },
    (a) => a.confirmPartition(), () => ({ status: 'committed', navigationRevision: 5, groupIds: ['fleet-1'] }),
    /facilitator console changed/],
];

it.each(scopeCases)('still runs the post-commit guard for %s when the audience changes as its reply lands',
  async (_name, start, change, run, reply, message) => {
    let scoped = start;
    let finish!: (value: unknown) => void;
    let requestId = '';
    const transport = vi.fn((_action: string, payload: Record<string, unknown>) => {
      requestId = String(payload.requestId ?? '');
      return new Promise((resolve) => { finish = resolve; });
    });
    const actions = createFleetGroupActions(() => scoped, transport);
    const pending = run(actions);
    await vi.waitFor(() => expect(transport).toHaveBeenCalled());
    scoped = { ...scoped, ...change };
    finish(reply(requestId));
    await expect(pending).rejects.toThrow(message);
  });

// #666 (0.6.2), review N3: a P.D.F. relay the server committed is relayed, whatever the view did while its reply was in
// flight, as a note is. Reporting it failed would keep the draft and invite a second relay under a fresh request id.
it.each([
  ['the audience changes', { groupId: 'fleet-2' }],
  ['the view stops being live', { live: false }],
] as const)('counts a committed P.D.F. relay as relayed when %s as its reply lands', async (_name, change) => {
  let scoped: FleetGroupContext = scopeBase;
  let finish!: (value: unknown) => void;
  let requestId = '';
  const transport = vi.fn((_action: string, payload: Record<string, unknown>) => {
    requestId = String(payload.requestId ?? '');
    return new Promise((resolve) => { finish = resolve; });
  });
  const actions = createFleetGroupActions(() => scoped, transport);
  const pending = actions.relayPdfNews('Fleet news.', false);
  await vi.waitFor(() => expect(transport).toHaveBeenCalled());
  scoped = { ...scoped, ...change };
  finish({ status: 'committed', groupId: 'fleet-1', messageId: requestId, handedToPress: false });
  await expect(pending).resolves.toEqual({ status: 'committed', groupId: 'fleet-1', messageId: requestId, handedToPress: false });
});

it.each([
  ['a reply that is not committed', (id: string) => ({ status: 'rejected', groupId: 'fleet-1', messageId: id })],
  ['a reply under another message id', () => ({ status: 'committed', groupId: 'fleet-1', messageId: 'someone-else' })],
  ['a reply for another group', (id: string) => ({ status: 'committed', groupId: 'fleet-9', messageId: id })],
])('does not count a group note as sent from %s', async (_name, reply) => {
  const transport = vi.fn(async (_action: string, payload: Record<string, unknown>) => reply(String(payload.requestId)));
  const actions = createFleetGroupActions(() => scopeBase, transport);
  await expect(actions.send('Hold position.')).rejects.toThrow(/uncertain/i);
});
