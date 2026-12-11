import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;
const cryptoMock = vi.hoisted(() => ({ randomInt: vi.fn() }));
vi.mock('node:crypto', () => cryptoMock);

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const referenceReads: string[] = [];
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return { exists: fields !== undefined, id: path.split('/').at(-1) ?? '', ref: ref(path), get: (field: string) => fields?.[field], data: () => fields };
  };
  // #647: a fleet-group collection read returns every stored part.
  const groupDocs = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map((key) => snapshot(key)) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? groupDocs(target.path) : snapshot(target.path));
  const ref = (path: string) => ({
    path, id: path.split('/').at(-1) ?? '', get: async () => { referenceReads.push(path); return snapshot(path); },
  });
  const set = vi.fn((target: { path: string }, fields: Fields) => documents.set(target.path, { ...fields }));
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    const current = { ...(documents.get(target.path) ?? {}) };
    for (const [path, value] of Object.entries(fields)) {
      const parts = path.split('.');
      let cursor = current;
      for (let index = 0; index < parts.length - 1; index += 1) {
        const key = parts[index]!;
        cursor[key] = { ...((cursor[key] as Fields | undefined) ?? {}) };
        cursor = cursor[key] as Fields;
      }
      cursor[parts.at(-1)!] = value;
    }
    documents.set(target.path, current);
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback({ get, set, update }));
  return { documents, get, set, update, referenceReads, db: { doc: ref, collection: ref, runTransaction } };
});

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time' },
}));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (optionsOrHandler: unknown, maybeHandler?: (request: unknown) => unknown) => ({ run: maybeHandler ?? optionsOrHandler }),
}));

import { repairMaliades, resolveMaliadesMedium, resolveMaliadesShort } from './maliadesCallable';

const request = (data: Fields, uid = 'holder') => ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });
const baseSession = () => ({
  phase: 'active', currentTurn: 2, activeVesselIds: ['dione'],
  turnPhase: {
    turn: 2, teamPhaseEndsAt: '2099-09-22T12:00:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  },
  shuttleDockings: [{ shuttleId: 'maliades', shipId: 'dione', dockedAt: 'SESSION START' }],
  shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'holder', revision: 2 } },
  shuttleFuelled: { maliades: true },
  maliadesState: { revision: 1, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 0, destroyed: false, medium: null, short: null },
  shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
  shipResources: { dione: { ore: 0, fuel: 4, food: 10, water: 8, materials: 4, securityTeams: 2 } },
});

beforeEach(() => {
  mock.documents.clear(); mock.get.mockClear(); mock.set.mockClear(); mock.update.mockClear(); mock.referenceReads.length = 0; mock.db.runTransaction.mockClear();
  cryptoMock.randomInt.mockReset().mockReturnValue(3);
  put('sessions/s1', baseSession());
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'dione-engineer', activeConsoleRoleId: 'dione-engineer',
    replacementRoleId: null, fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['holder'] });
  put('sessions/s1/wolfAttackState/current', {
    type: 'wolf-attack-state', status: 'declared', attackId: 'attack-2', announcementId: 'attack-2', turn: 2, revision: 1, currentStep: 'medium-range', airspaceLocked: true,
    launchedCraftIds: ['maliades'], parkedCraftIds: [],
    calculationReceipt: {
      targeting: {
        ring: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
        modifierOrder: ['commander-reroll', 'target-shift', 'command-and-control-redirect'],
        rolls: [0, 1, 2].map((rosterIndex) => ({
          rosterIndex, shipId: 'wolf-fighter-wing', initialDie: rosterIndex + 1,
          finalDie: rosterIndex + 1,
          target: ['aegis', 'dione', 'icebreaker'][rosterIndex], modifiers: [],
        })),
      },
    },
    maliadesRangeEffects: { attackId: 'attack-2', cycle: 2, medium: null, short: null },
  });
});

const medium = { sessionId: 's1', requestId: 'medium-1', expectedCycle: 2, expectedRevision: 1,
  choices: [{ kind: 'attack', targetId: 'dione' }] };

const repairRequest = (overrides: Fields = {}) => ({
  sessionId: 's1', requestId: 'repair-stale-1', expectedCycle: 2, expectedControlRevision: 2,
  expectedRevision: 1, expectedHostShipId: 'dione', damageToRepair: 1, ...overrides,
});

function expectNoRepairWrites(requestId: string): void {
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has(`sessions/s1/commandReceipts/${requestId}`)).toBe(false);
  expect(mock.documents.has(`sessions/s1/events/maliades-repair-${requestId}`)).toBe(false);
}

it('denies enemy and friendly Medium/Short target guesses uniformly before reading attack state', async () => {
  const attempts = [
    { kind: 'medium' as const, targetId: 'wolf-fighter-wing', requestId: 'medium-enemy' },
    { kind: 'medium' as const, targetId: 'aegis', requestId: 'medium-friendly' },
    { kind: 'medium' as const, targetId: 'not-a-known-target', requestId: 'medium-absent' },
    { kind: 'short' as const, targetId: 'wolf-fighter-wing', requestId: 'short-enemy' },
    { kind: 'short' as const, targetId: 'aegis', requestId: 'short-friendly' },
    { kind: 'short' as const, targetId: 'not-a-known-target', requestId: 'short-absent' },
  ];
  const outcomes: Array<{ code: unknown; message: string }> = [];
  for (const attempt of attempts) {
    mock.referenceReads.length = 0;
    mock.get.mockClear();
    mock.set.mockClear();
    mock.update.mockClear();
    cryptoMock.randomInt.mockClear();
    const operation = attempt.kind === 'medium'
      ? resolveMaliadesMedium.run(request({
        sessionId: 's1', requestId: attempt.requestId, expectedCycle: 2, expectedRevision: 1,
        choices: [{ kind: 'attack', targetId: attempt.targetId }],
      }))
      : resolveMaliadesShort.run(request({
        sessionId: 's1', requestId: attempt.requestId, expectedCycle: 2, expectedRevision: 1,
        targetIds: [attempt.targetId],
      }));
    let caught: { code?: unknown; message: string } | undefined;
    try { await operation; } catch (error) { caught = error as { code?: unknown; message: string }; }
    expect(caught).toBeDefined();
    outcomes.push({ code: caught?.code, message: caught!.message });
    expect(mock.referenceReads).toEqual(['sessions/s1', 'sessions/s1/players/holder']);
    expect(mock.get).not.toHaveBeenCalled();
    expect(mock.db.runTransaction).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(cryptoMock.randomInt).not.toHaveBeenCalled();
  }
  expect(outcomes.slice(1)).toEqual(Array(outcomes.length - 1).fill(outcomes[0]));
});

it('still denies range actions to a non-holder before the uniform unavailable response', async () => {
  await expect(resolveMaliadesMedium.run(request(medium, 'owner')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(resolveMaliadesShort.run(request({
    sessionId: 's1', requestId: 'foreign-short', expectedCycle: 2, expectedRevision: 1, targetIds: ['wolf-fighter-wing'],
  }, 'owner'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.get).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(cryptoMock.randomInt).not.toHaveBeenCalled();
});

it('repairs one damage only with fuelled Team Phase docking', async () => {
  (mock.documents.get('sessions/s1') as Fields).maliadesState = {
    revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false,
    medium: null, short: null,
  };
  await expect(repairMaliades.run(request(repairRequest({
    requestId: 'repair-1', expectedRevision: 2,
  })))).resolves.toMatchObject({ status: 'committed', revision: 3, materialsRemaining: 3, state: { damage: 0 } });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    maliadesState: { revision: 3, damage: 0 }, shipResources: { dione: { materials: 3 } },
  });

  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2,
    openedAt: '2026-09-28T12:00:00.000Z',
  };
  await expect(repairMaliades.run(request(repairRequest({
    requestId: 'repair-1', expectedRevision: 2,
  })))).resolves.toMatchObject({ status: 'replayed', revision: 3 });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it.each([
  ['pending', {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2,
    openedAt: '2026-09-28T12:00:00.000Z',
  }],
  ['malformed', { type: 'pursuit-emergency-window', status: 'offered', cycle: 2 }],
])('blocks a fresh Maliades repair while the pursuit decision is %s', async (_label, pursuitEmergencyWindow) => {
  Object.assign(mock.documents.get('sessions/s1')!, {
    pursuitEmergencyWindow,
    maliadesState: {
      revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true,
      damage: 1, destroyed: false, medium: null, short: null,
    },
  });

  await expect(repairMaliades.run(request(repairRequest({ expectedRevision: 2 }))))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  expectNoRepairWrites('repair-stale-1');
});

it.each([
  {
    label: 'repair revision',
    command: repairRequest(),
    session: { maliadesState: { revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false, medium: null, short: null } },
    expected: { expectedControlRevision: 2, currentControlRevision: 2, expectedRevision: 1, currentRevision: 2, expectedCycle: 2, currentCycle: 2 },
  },
  {
    label: 'control revision',
    command: repairRequest({ expectedControlRevision: 1, expectedRevision: 2 }),
    session: {
      shuttleControl: { maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'holder', revision: 2 } },
      maliadesState: { revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false, medium: null, short: null },
    },
    expected: { expectedControlRevision: 1, currentControlRevision: 2, expectedRevision: 2, currentRevision: 2, expectedCycle: 2, currentCycle: 2 },
  },
  {
    label: 'Team Phase cycle',
    command: repairRequest({ expectedRevision: 2 }),
    session: {
      currentTurn: 3,
      maliadesState: { revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false, medium: null, short: null },
      turnPhase: {
        turn: 3, teamPhaseEndsAt: '2099-09-22T12:00:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    },
    expected: { expectedControlRevision: 2, currentControlRevision: 2, expectedRevision: 2, currentRevision: 2, expectedCycle: 2, currentCycle: 3 },
  },
])('returns only bound nonsecret stale CAS after current authorization for $label', async ({ command, session, expected }) => {
  Object.assign(mock.documents.get('sessions/s1')!, session);

  const reply = await repairMaliades.run(request(command));

  expect(reply).toEqual({
    status: 'stale', sessionId: 's1', requestId: command.requestId, craftId: 'maliades',
    expectedHostShipId: 'dione', damageToRepair: 1, ...expected,
  });
  expect(Object.keys(reply as Fields).sort()).toEqual([
    'craftId', 'currentControlRevision', 'currentCycle', 'currentRevision', 'damageToRepair',
    'expectedControlRevision', 'expectedCycle', 'expectedHostShipId', 'expectedRevision',
    'requestId', 'sessionId', 'status',
  ].sort());
  expect(JSON.stringify(reply)).not.toMatch(/holder|uid|roster|inventory|material|state/i);
  expectNoRepairWrites(command.requestId as string);
});

it.each([
  ['actor role changed', () => {
    mock.documents.get('sessions/s1/players/holder')!.activeConsoleRoleId = 'other-role';
  }, 'permission-denied'],
  ['Maliades holder changed', () => {
    mock.documents.get('sessions/s1')!.shuttleControl = {
      maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'owner', holderUid: 'owner', revision: 3 },
    };
  }, 'permission-denied'],
  ['fleet group membership changed', () => {
    mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = [];
  }, 'failed-precondition'],
  ['Maliades docking is ambiguous', () => {
    (mock.documents.get('sessions/s1')!.shuttleDockings as unknown[]).push({ shuttleId: 'maliades', shipId: 'aegis', dockedAt: 'SESSION START' });
  }, 'failed-precondition'],
  ['host left the current fleet group', () => {
    mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.vesselIds = ['aegis'];
  }, 'failed-precondition'],
])('fails closed on stale cycle when %s', async (_label, changeAuthority, code) => {
  Object.assign(mock.documents.get('sessions/s1')!, {
    currentTurn: 3,
    turnPhase: {
      turn: 3, teamPhaseEndsAt: '2099-09-22T12:00:00.000Z', openAirspaceEndsAt: '2099-09-22T12:15:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  });
  changeAuthority();

  await expect(repairMaliades.run(request(repairRequest()))).rejects.toMatchObject({ code });
  expectNoRepairWrites('repair-stale-1');
});

it.each([
  ['an escaping Dione Engineer', { escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'destroyed-1', revision: 2, fleeRequestId: 'flee-1' } }],
  ['a kicked Dione Engineer', { kickedAt: 'kicked' }],
  ['a disconnected Dione Engineer', { connected: false }],
] as const)('refuses %s before writing', async (_label, change) => {
  Object.assign(mock.documents.get('sessions/s1/players/holder')!, change);
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(repairMaliades.run(request(repairRequest()))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only the active Dione Engineer may use Maliades.',
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

// #647: a scout taxi carried the Dione Engineer into AEGIS's part; Dione stayed in the other part.
it('refuses a Maliades repair from a Dione Engineer console a scout taxi carried into another part of a split fleet (#647)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  put('sessions/s1', { ...session, fleetPartitionRevision: 1, activeVesselIds: ['dione', 'aegis'],
    shuttleDockings: [{ shuttleId: 'maliades', shipId: 'aegis', dockedAt: 'now' }],
    maliadesState: { revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false,
      medium: null, short: null },
    shipDamage: { ...session.shipDamage as Fields, aegis: { damagedSystemIds: [], destroyed: false } },
    shipResources: { ...session.shipResources as Fields,
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 4, securityTeams: 9 } } });
  put('sessions/s1/players/holder', { ...mock.documents.get('sessions/s1/players/holder')!, fleetGroupId: 'fleet-2' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['holder'],
    memberShipIds: { holder: 'aegis' } });
  await expect(repairMaliades.run(request(repairRequest({ requestId: 'cross-part', expectedRevision: 2,
    expectedHostShipId: 'aegis' }))))
    .rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expectNoRepairWrites('cross-part');
});

it('advances the vessel action revision of the Maliades host only (#623)', async () => {
  Object.assign(mock.documents.get('sessions/s1')!, {
    vesselActionRevisions: { dione: 4, aegis: 9 },
    maliadesState: {
      revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false,
      medium: null, short: null,
    },
  });
  await expect(repairMaliades.run(request(repairRequest({
    requestId: 'repair-revision', expectedRevision: 2,
  })))).resolves.toMatchObject({ status: 'committed', materialsRemaining: 3 });
  expect(mock.documents.get('sessions/s1')?.vesselActionRevisions).toEqual({ dione: 5, aegis: 9 });
});

// #691: in cycle 1, before any maintenance step, the session holds no shuttle fuel record. The
// Maliades repairs only when fuelled, so the repair is refused, and the refusal names the missing
// fuel rather than unavailable state; a malformed record is still refused.
it.each([
  ['no fuel record', undefined, /^Fuel the Maliades/],
  ['a malformed fuel record', [], /unavailable/],
] as const)('refuses a cycle-1 Maliades repair with %s before any maintenance (#691)', async (_label, stored, message) => {
  const session = mock.documents.get('sessions/s1')!;
  Object.assign(session, {
    currentTurn: 1, turnPhase: { ...(session.turnPhase as Fields), turn: 1 },
    maliadesState: { revision: 2, attackId: 'attack-1', attackCycle: 1, launched: true, damage: 1, destroyed: false,
      medium: null, short: null },
  });
  if (stored === undefined) delete session.shuttleFuelled; else session.shuttleFuelled = stored;
  await expect(repairMaliades.run(request(repairRequest({ requestId: 'cycle-one', expectedCycle: 1, expectedRevision: 2 }))))
    .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(message) });
  expectNoRepairWrites('cycle-one');
});

// 0.6.3 (#691): the Maliades fuel refusal carries the shuttle-not-fuelled reason, so a race past the
// console's fuel gate shows the client's fuel line rather than the generic one. A wrong actor is
// refused first, without the reason, and nothing is written.
describe('the Maliades fuel refusal names fuel (#691)', () => {
  beforeEach(() => {
    Object.assign(mock.documents.get('sessions/s1')!, {
      shuttleFuelled: { maliades: false },
      maliadesState: { revision: 2, attackId: 'attack-2', attackCycle: 2, launched: true, damage: 1, destroyed: false,
        medium: null, short: null },
    });
  });

  it('refuses an unfuelled repair with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(repairMaliades.run(request(repairRequest({ requestId: 'unfuelled', expectedRevision: 2 }))))
      .rejects.toMatchObject({
        code: 'failed-precondition',
        details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
      });
    expectNoRepairWrites('unfuelled');
  });

  it('refuses a disconnected holder first, without the fuel reason, and writes nothing', async () => {
    Object.assign(mock.documents.get('sessions/s1/players/holder')!, { connected: false });
    const refusal = await repairMaliades.run(request(repairRequest({ requestId: 'unfuelled', expectedRevision: 2 })))
      .catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: 'permission-denied' });
    expect((refusal as { details?: { reason?: unknown } }).details).not.toMatchObject({ reason: 'shuttle-not-fuelled' });
    expectNoRepairWrites('unfuelled');
  });
});
