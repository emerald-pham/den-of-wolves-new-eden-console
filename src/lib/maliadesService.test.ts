import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { maliadesRepairAction, resolveMaliadesMedium, resolveMaliadesShort } from './maliadesService';

let transport: InMemoryCommandTransport;
let requestCount: number;

/** Send one Maliades repair through the command module, answered by this handler. */
function repairMaliades(expectedCycle: number, expectedRevision: number, hostShipId: string, damage: number) {
  return createCommandClient(transport, () => `maliades-request-${++requestCount}`)
    .send(maliadesRepairAction(expectedCycle, expectedRevision, hostShipId, damage));
}

const answer = (handler: CommandHandler) => transport.handle(handler);
const payloads = () => transport.calls.map(({ payload }) => payload);

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  requestCount = 0;
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner',
    createdAt: '', updatedAt: '', currentTurn: 2, activeVesselIds: ['dione'],
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2099-09-22T12:00:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'u1', revision: 2 } },
    shuttleDockings: [{ shuttleId: 'maliades', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleFuelled: { maliades: true },
    shipResources: { dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 4, securityTeams: 2 } },
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
    maliadesState: { revision: 1, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false, medium: null, short: null },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Engineer', role: 'player', seatId: null,
    assignedRoleId: 'dione-engineer', activeConsoleRoleId: 'dione-engineer', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('does not send enemy or friendly target guesses for unavailable range choices', async () => {
  const attempts = [
    resolveMaliadesMedium(2, 1, [{ kind: 'attack', targetId: 'wolf-fighter-wing' }]),
    resolveMaliadesMedium(2, 1, [{ kind: 'attack', targetId: 'aegis' }]),
    resolveMaliadesShort(2, 1, ['wolf-fighter-wing']),
    resolveMaliadesShort(2, 1, ['aegis']),
  ];
  const messages: string[] = [];
  for (const attempt of attempts) {
    try { await attempt; } catch (error) { messages.push((error as Error).message); }
  }
  expect(messages).toEqual(Array(4).fill('Maliades range choices are not available for this attack.'));
});

it('rejects cache-backed authority before contacting a callable', async () => {
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  await expect(resolveMaliadesMedium(2, 1, [{ kind: 'attack', targetId: 'wolf-1' }]))
    .rejects.toThrow(/live session state/i);
});

it('validates the repair host, damage amount, and authoritative response', async () => {
  answer((_callable, payload) => ({
    status: 'committed', sessionId: 's1', requestId: payload.requestId, craftId: 'maliades', cycle: 2,
    revision: 2, hostShipId: 'dione', damageRepaired: 1, materialsRemaining: 3,
    state: { revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 0, destroyed: false, medium: null,
      short: { rolls: [{ targetId: 'wolf-1', die: 2, hit: true, selfDamage: 0 }], selfDamage: 0 } },
  }));
  await expect(repairMaliades(2, 1, 'dione', 1))
    .resolves.toMatchObject({ kind: 'reply', reply: { hostShipId: 'dione', damageRepaired: 1 } });
  expect(() => maliadesRepairAction(2, 1, 'dione', 0)).toThrow(/repair selection is invalid/i);
});

it('accepts a minimal stale CAS only when it is bound to this request, actor authority, host, and command', async () => {
  answer((_callable, payload) => ({
    status: 'stale', sessionId: 's1', requestId: payload.requestId, craftId: 'maliades',
    expectedHostShipId: 'dione', damageToRepair: 1,
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRevision: 1, currentRevision: 2, expectedCycle: 2, currentCycle: 2,
  }));

  const result = await repairMaliades(2, 1, 'dione', 1);

  expect(result).toMatchObject({ kind: 'reply', reply: {
    status: 'stale', expectedHostShipId: 'dione', currentControlRevision: 3, currentRevision: 2,
  } });
  expect(transport.calls).toEqual([{ callable: 'repairMaliades', payload: {
    sessionId: 's1', requestId: 'maliades-request-1', expectedCycle: 2, expectedControlRevision: 2,
    expectedRevision: 1, expectedHostShipId: 'dione', damageToRepair: 1,
  } }]);
  expect(Object.keys(result.kind === 'reply' ? result.reply : {})).not.toContain('holderUid');
});

it('rejects a stale response whose request binding does not match the call', async () => {
  answer(() => ({
    status: 'stale', sessionId: 's1', requestId: 'some-other-request', craftId: 'maliades',
    expectedHostShipId: 'dione', damageToRepair: 1,
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRevision: 1, currentRevision: 2, expectedCycle: 2, currentCycle: 2,
  }));

  await expect(repairMaliades(2, 1, 'dione', 1)).resolves.toMatchObject({ kind: 'error' });
});

it('uses a fresh request ID and the current control and repair CAS for an explicit retry', async () => {
  answer((_callable, payload) => ({
    status: 'stale', sessionId: 's1', requestId: payload.requestId, craftId: 'maliades',
    expectedHostShipId: 'dione', damageToRepair: 1,
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRevision: 2, currentRevision: 3, expectedCycle: 2, currentCycle: 2,
  }));

  await expect(repairMaliades(2, 2, 'dione', 1))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'stale', currentRevision: 3 } });
  const current = useSessionStore.getState();
  current.setIdentity({
    ...current.session!,
    shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'u1', revision: 3 } },
    maliadesState: { revision: 3, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false, medium: null, short: null },
  }, current.me!);
  answer((_callable, payload) => ({
    status: 'committed', sessionId: 's1', requestId: payload.requestId, craftId: 'maliades', cycle: 2,
    revision: 4, hostShipId: 'dione', damageRepaired: 1, materialsRemaining: 2,
    state: { revision: 4, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 0, destroyed: false, medium: null, short: null },
  }));

  await expect(repairMaliades(2, 3, 'dione', 1))
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'committed', revision: 4 } });
  expect(payloads()).toHaveLength(2);
  expect(payloads()[0]).toMatchObject({ expectedControlRevision: 2, expectedRevision: 2, expectedCycle: 2 });
  expect(payloads()[1]).toMatchObject({ expectedControlRevision: 3, expectedRevision: 3, expectedCycle: 2 });
  expect(payloads()[1]?.requestId).not.toBe(payloads()[0]?.requestId);
});

it.each([
  ['actor role', (_session: Record<string, unknown>, me: Record<string, unknown>) => { me.activeConsoleRoleId = 'other-role'; }],
  ['holder', (session: Record<string, unknown>) => {
    session.shuttleControl = { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'other', revision: 3 } };
  }],
  ['fleet group', (_session: Record<string, unknown>, me: Record<string, unknown>) => { me.fleetGroupId = 'other-group'; }],
  ['host docking', (session: Record<string, unknown>) => {
    session.shuttleDockings = [{ shuttleId: 'maliades', shipId: 'aegis', dockedAt: 'SESSION START' }];
  }],
  ['Team Phase', (session: Record<string, unknown>) => { session.turnPhase = { ...session.turnPhase as object, airspace: { state: 'lifted', tickerActive: true, pressAccess: false } }; }],
])('rejects a stale response if %s authority changes while pending', async (_label, change) => {
  let resolveCall!: (value: unknown) => void;
  answer(() => new Promise((resolve) => { resolveCall = resolve; }));
  const pending = repairMaliades(2, 1, 'dione', 1);
  const current = useSessionStore.getState();
  const changedSession = { ...current.session! } as unknown as Record<string, unknown>;
  const changedMe = { ...current.me! } as unknown as Record<string, unknown>;
  change(changedSession, changedMe);
  useSessionStore.getState().setIdentity(changedSession as never, changedMe as never);
  resolveCall({
    status: 'stale', sessionId: 's1', requestId: payloads()[0]?.requestId,
    craftId: 'maliades', expectedHostShipId: 'dione', damageToRepair: 1,
    expectedControlRevision: 2, currentControlRevision: 3,
    expectedRevision: 1, currentRevision: 2, expectedCycle: 2, currentCycle: 2,
  });

  await expect(pending).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
});

// #645 round 3: a member's refresh guidance names their place in the fleet, never a fleet group.
it('asks for the Maliades holder, place in the fleet, dock or Team Phase without saying fleet group', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, fleetGroupId: undefined });
  expect(() => maliadesRepairAction(2, 1, 'dione', 1))
    .toThrow('The current Maliades holder, place in the fleet, dock, or Team Phase is unavailable.');
});
