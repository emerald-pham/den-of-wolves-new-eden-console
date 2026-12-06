import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  randomInt: vi.fn(() => 0),
  set: vi.fn(),
  update: vi.fn(),
  documents: new Map<string, Record<string, unknown>>(),
}));

vi.mock('node:crypto', () => ({ randomInt: mock.randomInt, randomUUID: vi.fn(() => 'vip-event') }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => ({ path, id: path.split('/').at(-1) }),
    collection: (path: string) => ({ path }),
    runTransaction: async (callback: (tx: unknown) => unknown) => callback({
      get: async (ref: { path: string }) => {
        if (ref.path === 'sessions/s1/fleetGroups') {
          return { docs: [...mock.documents].filter(([path]) => path.startsWith('sessions/s1/fleetGroups/'))
            .map(([path, fields]) => snapshot(fields, path)) };
        }
        const stored = mock.documents.get(ref.path);
        if (stored) return snapshot(stored, ref.path);
        if (ref.path === 'sessions/s1') return snapshot(sessionFields, ref.path);
        if (ref.path === 'sessions/s1/players/gm1') return snapshot(gmFields, ref.path);
        if (ref.path === 'sessions/s1/players/alice') return snapshot(aliceFields, ref.path);
        if (ref.path === 'sessions/s1/players/bob') return snapshot(bobFields, ref.path);
        if (ref.path === 'sessions/s1/players/vip') return snapshot(vipHostFields, ref.path);
        if (ref.path === 'sessions/s1/players/other') return snapshot(otherReplacementFields, ref.path);
        if (ref.path === 'sessions/s1/gmInstances/bridge') return snapshot(gmInstanceFields, ref.path);
        if (ref.path === 'sessions/s1/gmInstances/bridge/private/shipConsoleWriteGrant') {
          return gmGrantFields ? snapshot(gmGrantFields, ref.path) : snapshot({}, ref.path, false);
        }
        return snapshot({}, ref.path, false);
      },
      set: (ref: { path: string }, value: Record<string, unknown>) => {
        mock.set(ref, value);
        mock.documents.set(ref.path, value);
      },
      update: (ref: { path: string }, value: Record<string, unknown>) => {
        mock.update(ref, value);
        const current = mock.documents.get(ref.path) ?? (ref.path === 'sessions/s1' ? sessionFields : {});
        for (const [key, next] of Object.entries(value)) {
          const parts = key.split('.');
          let target = current;
          for (const part of parts.slice(0, -1)) {
            const child = target[part];
            if (!child || typeof child !== 'object' || Array.isArray(child)) target[part] = {};
            target = target[part] as Record<string, unknown>;
          }
          target[parts.at(-1)!] = next;
        }
        mock.documents.set(ref.path, current);
      },
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    static fromDate(value: Date) { return new MockTimestamp(value); }
    constructor(private readonly date = new Date()) {}
    toDate() { return this.date; }
  },
}));

import { drawVipCard, rerollVipUnrest, transferVipCard } from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { emptyVipDeckState } from './vipCards';
import { recommendedRoleIds } from './roleConfiguration';

function snapshot(fields: Record<string, unknown>, path: string, exists = true) {
  return {
    exists,
    id: path.split('/').at(-1),
    ref: { path },
    data: () => fields,
    get: (field: string) => fields[field],
  };
}

const sessionFields: Record<string, unknown> = {
  phase: 'active', currentTurn: 1, dioneEnabled: true,
  activeVesselIds: ['aegis', 'dione'],
  maintenanceCycles: {
    dione: { turn: 1, step: 5, revision: 0, charges: ['vip-lounge'], results: {}, refuelled: [] },
  },
  shipDamage: {},
};
const gmFields = { role: 'gm', connected: true, activeConsoleRoleId: undefined };
const aliceFields = { role: 'player', connected: true, activeConsoleRoleId: 'dione-captain' };
const bobFields = { role: 'player', connected: true, activeConsoleRoleId: 'dione-president' };
const vipHostFields = { role: 'player', connected: true, activeConsoleRoleId: null, replacementRoleId: 'vip-host' };
const otherReplacementFields = { role: 'player', connected: true, activeConsoleRoleId: null, replacementRoleId: 'comms-officer' };
const gmInstanceFields = {
  uid: 'gm1', connected: true, claimedAt: new Date(), lastSeenAt: new Date(),
};
let gmGrantFields: Record<string, unknown> | undefined = {
  type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'gm1',
  shipId: 'dione', grantedAt: new Date(),
};

function request(data: Record<string, unknown>, uid = 'gm1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

const drawCommand = {
  sessionId: 's1', shipId: 'dione', requestId: 'draw-1', expectedRevision: 0, instanceId: 'bridge',
};

beforeEach(() => {
  mock.randomInt.mockReset();
  mock.randomInt.mockReturnValue(0);
  mock.set.mockReset();
  mock.update.mockReset();
  mock.documents.clear();
  gmInstanceFields.connected = true;
  sessionFields.phase = 'active';
  sessionFields.currentTurn = 1;
  sessionFields.turnPhase = {
    turn: 1, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };
  sessionFields.shipDamage = {};
  sessionFields.shipUnrest = { dione: 0 };
  sessionFields.shipMutinies = {};
  sessionFields.unrestAlerts = {};
  sessionFields.maintenanceCycles = {
    dione: { turn: 1, step: 5, revision: 0, charges: ['vip-lounge'], results: {}, refuelled: [] },
  };
  gmGrantFields = {
    type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'gm1',
    shipId: 'dione', grantedAt: new Date(),
  };
});

describe('rerollVipUnrest', () => {
  function setupReroll(ownerUid = 'alice') {
    sessionFields.maintenanceCycles = {
      dione: {
        turn: 1, step: 4, revision: 4, charges: [], refuelled: [],
        results: { '3': 'Rolled 1 + 1 + 15 = 17. Added 1 unrest; unrest 8.' },
        rationBonus: 15, unrestRolls: [1, 1], unrestBeforeCheck: 7,
      },
    };
    sessionFields.shipUnrest = { dione: 8 };
    sessionFields.unrestAlerts = { dione: {
      shipId: 'dione', shipName: 'Dione', targetGmInstanceIds: ['bridge'], createdAt: 'now',
    } };
    const state = emptyVipDeckState();
    mock.documents.set('sessions/s1/serverState/vipCards', {
      ...state, revision: 1,
      cards: state.cards.map((card) => card.id === 'party-deck'
        ? { ...card, ownerUid } : card),
    });
  }

  const command = {
    sessionId: 's1', shipId: 'dione', requestId: 'reroll-1',
    expectedRevision: 4, cardId: 'party-deck', dieIndex: 0,
  };

  it('spends the owner card and changes only one die, with exact replay and a private hand', async () => {
    setupReroll();
    mock.randomInt.mockReturnValue(6);
    const committed = await rerollVipUnrest.run(request(command, 'alice'));
    expect(committed).toMatchObject({ status: 'committed', unrest: 7, committedRevision: 5 });
    expect(sessionFields.shipUnrest).toEqual({ dione: 7 });
    expect(sessionFields.unrestAlerts).toEqual({});
    expect(mock.documents.get('sessions/s1/serverState/vipCards')).toMatchObject({ revision: 2 });
    expect((mock.documents.get('sessions/s1/serverState/vipCards')?.cards as unknown[])[0]).toMatchObject({
      id: 'party-deck', status: 'spent', ownerUid: 'alice',
    });
    expect(mock.documents.get('sessions/s1/vipHands/alice')).toMatchObject({
      ownerUid: 'alice', cards: [expect.objectContaining({ id: 'party-deck', status: 'spent' })],
    });
    expect(mock.randomInt).toHaveBeenCalledTimes(1);
    mock.set.mockClear(); mock.update.mockClear();
    await expect(rerollVipUnrest.run(request(command, 'alice'))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.randomInt).toHaveBeenCalledTimes(1);
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('denies a foreign card and a stale cycle before randomness or writes', async () => {
    setupReroll('bob');
    await expect(rerollVipUnrest.run(request(command, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    setupReroll();
    await expect(rerollVipUnrest.run(request({ ...command, expectedRevision: 3 }, 'alice')))
      .resolves.toMatchObject({ status: 'stale' });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('lets a Joint Engineering console reroll for a ship it serves, and for no other ship', async () => {
    setupReroll('joint');
    const { activeRoleIds, activeVesselIds } = sessionFields;
    try {
      const cycles = sessionFields.maintenanceCycles as Record<string, unknown>;
      sessionFields.activeRoleIds = [...recommendedRoleIds(8)];
      sessionFields.activeVesselIds = ['aegis', 'dione', 'quellon'];
      sessionFields.maintenanceCycles = { ...cycles, quellon: cycles.dione };
      sessionFields.shipUnrest = { dione: 8, quellon: 8 };
      mock.documents.set('sessions/s1/players/joint', {
        role: 'player', connected: true, activeConsoleRoleId: 'joint-engineering-quellon-refinery',
      });
      mock.randomInt.mockReturnValue(6);
      await expect(rerollVipUnrest.run(request({ ...command, shipId: 'quellon', requestId: 'joint-quellon' }, 'joint')))
        .resolves.toMatchObject({ status: 'committed', shipId: 'quellon', unrest: 7 });
      await expect(rerollVipUnrest.run(request({ ...command, requestId: 'joint-dione' }, 'joint')))
        .rejects.toMatchObject({ code: 'permission-denied', message: 'An active role aboard this ship is required.' });
    } finally {
      sessionFields.activeRoleIds = activeRoleIds;
      sessionFields.activeVesselIds = activeVesselIds;
    }
  });

  it('denies an invalid phase, prior riot, and an ungranted GM before randomness', async () => {
    setupReroll();
    sessionFields.turnPhase = { turn: 1, airspace: { state: 'lifted', tickerActive: true } };
    await expect(rerollVipUnrest.run(request(command, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
    setupReroll();
    sessionFields.turnPhase = { turn: 1, teamPhaseEndsAt: '2099-01-01T12:05:00.000Z', openAirspaceEndsAt: '2099-01-01T12:20:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false } };
    (sessionFields.maintenanceCycles as Record<string, Record<string, unknown>>).dione!.results = { '4': 'Riot resolved' };
    await expect(rerollVipUnrest.run(request(command, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
    setupReroll('gm1');
    gmGrantFields = undefined;
    await expect(rerollVipUnrest.run(request({ ...command, instanceId: 'bridge' }, 'gm1')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });
});

describe('drawVipCard', () => {
  it('denies use of the Dione Lounge while its ship is in mutiny', async () => {
    sessionFields.shipUnrest = { dione: 8 };
    sessionFields.shipMutinies = { dione: {
      status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now',
    } };
    await expect(drawVipCard.run(request(drawCommand))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
  it('draws privately after the charge and authority checks, and replays without rerolling', async () => {
    const committed = await drawVipCard.run(request(drawCommand));
    expect(committed).toMatchObject({ status: 'committed', deckRevision: 1 });
    expect(committed).not.toHaveProperty('cardId');
    expect(mock.randomInt).toHaveBeenCalledTimes(1);
    expect(mock.documents.get('sessions/s1/vipHands/gm1')).toMatchObject({
      ownerUid: 'gm1', cards: [{ id: 'party-deck', name: 'Party Deck', status: 'available' }],
    });

    mock.set.mockClear();
    await expect(drawVipCard.run(request(drawCommand))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.randomInt).toHaveBeenCalledTimes(1);
    expect(mock.set).not.toHaveBeenCalled();
  });

  it.each([
    ['damaged Lounge', { dione: { damagedSystemIds: ['vip-lounge'], destroyed: false } }],
    ['wrong phase', undefined],
  ])('rejects %s before server randomness', async (label, damage) => {
    if (label === 'damaged Lounge') sessionFields.shipDamage = damage;
    else sessionFields.maintenanceCycles = {
      dione: { turn: 1, step: 6, revision: 0, charges: ['vip-lounge'], results: {}, refuelled: [] },
    };
    const requestId = label === 'damaged Lounge' ? 'reject-damaged' : 'reject-phase';
    await expect(drawVipCard.run(request({ ...drawCommand, requestId }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('rejects a client-selected card and keeps the committed server card through a forged retry', async () => {
    mock.randomInt.mockReturnValue(0);
    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'forged-first', cardId: 'theme-park-deck' })))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();

    await expect(drawVipCard.run(request(drawCommand))).resolves.toMatchObject({ status: 'committed' });
    const committedHand = structuredClone(mock.documents.get('sessions/s1/vipHands/gm1'));
    expect(committedHand).toMatchObject({ cards: [{ id: 'party-deck' }] });
    mock.set.mockClear();
    mock.update.mockClear();

    for (const forged of [{ cardId: 'theme-park-deck' }, { card: { id: 'theme-park-deck' } }, { randomIndex: 8 }]) {
      await expect(drawVipCard.run(request({ ...drawCommand, ...forged })))
        .rejects.toMatchObject({ code: 'invalid-argument' });
    }
    await expect(drawVipCard.run(request(drawCommand))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.randomInt).toHaveBeenCalledTimes(1);
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.documents.get('sessions/s1/vipHands/gm1')).toEqual(committedHand);
  });

  it('rejects an actor without the active GM lease before private deck access', async () => {
    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'wrong-actor' }, 'eve'))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('rejects a fresh draw without an authoritative phase clock before randomness or writes', async () => {
    delete sessionFields.turnPhase;

    await expect(drawVipCard.run(request({
      ...drawCommand, requestId: 'missing-phase-clock',
    }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/no current server phase/i),
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('returns stale without drawing when the maintenance revision changed', async () => {
    sessionFields.maintenanceCycles = {
      dione: { turn: 1, step: 5, revision: 4, charges: ['vip-lounge'], results: {}, refuelled: [] },
    };
    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'stale-draw' }))).resolves.toMatchObject({
      status: 'stale', currentRevision: 4,
    });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('rejects a depleted deck before server randomness', async () => {
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 9,
      cards: [
        ...['party-deck', 'spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: 'owner', status: 'available' })),
      ],
    });
    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'depleted-deck' }, 'alice')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });

  it('draws uniformly from the remaining cards after partial depletion', async () => {
    mock.randomInt.mockReturnValue(2);
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 6,
      cards: [
        ...['party-deck', 'spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck']
          .map((id, index) => ({ id, name: id, ownerUid: `owner-${index}`, status: 'available' })),
        ...['art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });

    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'partial-deck' }, 'alice')))
      .resolves.toMatchObject({ status: 'committed', deckRevision: 7 });
    expect(mock.randomInt).toHaveBeenCalledWith(0, 3);
    expect(mock.documents.get('sessions/s1/vipHands/alice')).toMatchObject({
      cards: [{ id: 'theme-park-deck', status: 'available' }],
    });
  });

  it('allows the current replacement VIP Host to draw with no active console role', async () => {
    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'replacement-vip-host', consoleRoleId: 'vip-host' }, 'vip')))
      .resolves.toMatchObject({ status: 'committed', deckRevision: 1 });
    expect(mock.randomInt).toHaveBeenCalledWith(0, 9);
  });

  // #679: a VIP draw is a Team action. The stored airspace stays restricted after
  // the Team deadline until something lifts it, so the server clock closes the draw.
  it('refuses a late draw after the Team deadline without a draw or write, and still refuses another role (#679)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T12:07:00.000Z'));
    try {
      sessionFields.turnPhase = {
        turn: 1, teamPhaseEndsAt: '2026-09-06T12:05:00.000Z', openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      };
      await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'late-draw', consoleRoleId: 'vip-host' }, 'vip')))
        .rejects.toMatchObject({ code: 'failed-precondition', message: 'maintenance is only available during Team Phase.' });
      await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'late-other', consoleRoleId: 'vip-host' }, 'other')))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect(mock.randomInt).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not grant Dione VIP authority to another replacement role', async () => {
    await expect(drawVipCard.run(request({ ...drawCommand, requestId: 'other-replacement', consoleRoleId: 'vip-host' }, 'other')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.randomInt).not.toHaveBeenCalled();
  });
});

describe('transferVipCard', () => {
  beforeEach(() => {
    sessionFields.turnPhase = {
      turn: 1, airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    };
  });

  it('refuses a hand-over to a player in another part of a split fleet (#647)', async () => {
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 1,
      cards: [
        { id: 'party-deck', name: 'Party Deck', ownerUid: 'alice', status: 'available' },
        ...['spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });
    // Alice stays with Dione; Bob rode a scout taxi to AEGIS in the other part.
    mock.documents.set('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['alice'] });
    mock.documents.set('sessions/s1/fleetGroups/fleet-2', {
      id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['bob'], memberShipIds: { bob: 'aegis' },
    });
    sessionFields.fleetPartitionRevision = 1;
    try {
      await expect(transferVipCard.run(request({
        sessionId: 's1', requestId: 'split-transfer', cardId: 'party-deck', targetUid: 'bob', expectedRevision: 1,
      }, 'alice'))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.documents.has('sessions/s1/vipHands/bob')).toBe(false);
    } finally {
      delete sessionFields.fleetPartitionRevision;
    }
  });

  it('writes both private owner projections and rejects the former owner', async () => {
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 1,
      cards: [
        { id: 'party-deck', name: 'Party Deck', ownerUid: 'alice', status: 'available' },
        ...['spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });
    const command = { sessionId: 's1', requestId: 'transfer-1', cardId: 'party-deck', targetUid: 'bob', expectedRevision: 1 };
    await expect(transferVipCard.run(request(command, 'alice'))).resolves.toMatchObject({
      status: 'committed', targetUid: 'bob', committedRevision: 2,
    });
    expect(mock.documents.get('sessions/s1/vipHands/alice')).toMatchObject({ cards: [] });
    expect(mock.documents.get('sessions/s1/vipHands/bob')).toMatchObject({
      cards: [{ id: 'party-deck', status: 'available' }],
    });

    await expect(transferVipCard.run(request({ ...command, requestId: 'transfer-2', expectedRevision: 2 }, 'alice'))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it.each([0, false, ''])('transfers to a target whose kickedAt is the falsy value %j, as origin/main did', async (kickedAt) => {
    // #482 spec review b1: the original active-player rule read only a truthy kickedAt as kicked.
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 1,
      cards: [
        { id: 'party-deck', name: 'Party Deck', ownerUid: 'alice', status: 'available' },
        ...['spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });
    Object.assign(bobFields, { kickedAt });
    try {
      await expect(transferVipCard.run(request({
        sessionId: 's1', requestId: 'falsy-kicked-target', cardId: 'party-deck', targetUid: 'bob', expectedRevision: 1,
      }, 'alice'))).resolves.toMatchObject({ status: 'committed', targetUid: 'bob', committedRevision: 2 });
    } finally {
      delete (bobFields as Record<string, unknown>).kickedAt;
    }
  });

  it('rechecks a GM grant before replaying a committed transfer', async () => {
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 1,
      cards: [
        { id: 'party-deck', name: 'Party Deck', ownerUid: 'gm1', status: 'available' },
        ...['spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });
    const command = {
      sessionId: 's1', requestId: 'transfer-gm-replay', cardId: 'party-deck',
      targetUid: 'bob', expectedRevision: 1, instanceId: 'bridge',
    };
    await expect(transferVipCard.run(request(command))).resolves.toMatchObject({
      status: 'committed', targetUid: 'bob', committedRevision: 2,
    });

    gmGrantFields = undefined;
    await expect(transferVipCard.run(request(command))).rejects.toMatchObject({
      code: 'permission-denied',
    });

    gmGrantFields = {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge', uid: 'gm1',
      shipId: 'dione', grantedAt: new Date(),
    };
    gmInstanceFields.connected = false;
    await expect(transferVipCard.run(request(command))).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });

  it('rejects a fresh transfer without an authoritative phase clock before writes', async () => {
    delete sessionFields.turnPhase;
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 1,
      cards: [
        { id: 'party-deck', name: 'Party Deck', ownerUid: 'alice', status: 'available' },
        ...['spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });

    await expect(transferVipCard.run(request({
      sessionId: 's1', requestId: 'missing-phase-clock', cardId: 'party-deck',
      targetUid: 'bob', expectedRevision: 1,
    }, 'alice'))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/no current server phase/i),
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

// #651: a Wolf attack on one part of a split fleet holds only that part. A VIP
// card changes hands in the part both players stand in: Alice and Bob are with
// Dione in fleet-1, and AEGIS is in fleet-2.
describe('transferVipCard while a Wolf attack holds one part of a split fleet (#651)', () => {
  const vipPart = { id: 'fleet-1', vesselIds: ['dione'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['aegis'] };
  const command = {
    sessionId: 's1', requestId: 'split-attack-transfer', cardId: 'party-deck', targetUid: 'bob', expectedRevision: 1,
  };

  beforeEach(() => {
    mock.documents.set('sessions/s1/serverState/vipCards', {
      revision: 1,
      cards: [
        { id: 'party-deck', name: 'Party Deck', ownerUid: 'alice', status: 'available' },
        ...['spa-deck', 'gaming-deck', 'casino-deck', 'theatre-deck', 'restaurant-deck', 'art-deck', 'family-fun-deck', 'theme-park-deck']
          .map(id => ({ id, name: id, ownerUid: null, status: 'available' })),
      ],
    });
    mock.documents.set('sessions/s1/fleetGroups/fleet-1', { ...vipPart, memberUids: ['alice', 'bob'] });
    mock.documents.set('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: ['carol'] });
    sessionFields.fleetPartitionRevision = 1;
    sessionFields.turnPhase = attackRestrictedTurnPhase(1);
  });

  afterEach(() => {
    delete sessionFields.fleetPartitionRevision;
  });

  it.each([
    ['hands the card over when the attack holds the other part', otherPart, undefined],
    ['refuses when the attack holds the players\' part', vipPart, 'transfer is only available during Coordination Phase.'],
  ] as const)('%s', async (_name, target, refusal) => {
    mock.documents.set(wolfAttackStatePath('s1'), declaredSplitAttack(1, target));
    const run = transferVipCard.run(request(command, 'alice'));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed', targetUid: 'bob' });
    } else {
      await expect(run).rejects.toMatchObject({ code: 'failed-precondition', message: refusal });
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
    }
  });
});
