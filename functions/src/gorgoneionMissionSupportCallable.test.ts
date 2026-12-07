import { describe, expect, it } from 'vitest';
import { emptySmallShipState } from './smallShip';
import { missionDeck, missionDeckStateFromCards, type MissionCardId } from './missionDeck';
import { createGorgoneionMissionSupportCallables } from './gorgoneionMissionSupportCallable';

type Fields = Record<string, unknown>;
type DocumentRef = Readonly<{ kind: 'document'; path: string }>;
type CollectionRef = Readonly<{ kind: 'collection'; path: string }>;
type Ref = DocumentRef | CollectionRef;
type Snapshot = Readonly<{
  exists: boolean;
  id: string;
  get(field: string): unknown;
  data(): Fields | undefined;
}>;
type QuerySnapshot = Readonly<{ docs: readonly Snapshot[] }>;
type Transaction = {
  get(ref: Ref): Promise<Snapshot | QuerySnapshot>;
  set(ref: DocumentRef, value: Fields): void;
  update(ref: DocumentRef, value: Fields): void;
  create(ref: DocumentRef, value: Fields): void;
  delete(ref: DocumentRef): void;
};
type Write = Readonly<{ kind: 'create' | 'set' | 'update'; path: string; data: Fields }> |
  Readonly<{ kind: 'delete'; path: string }>;

const SESSION_ID = 'session-1';
const CAPTAIN_UID = 'captain';
const DECK_PATH = `sessions/${SESSION_ID}/serverState/missionDeck`;
const VIEW_PATH = `sessions/${SESSION_ID}/gorgoneionMissionSupportViews/${CAPTAIN_UID}`;
const PLAYER_PATH = `sessions/${SESSION_ID}/players/${CAPTAIN_UID}`;
const cards = missionDeck();
const initialDeck = missionDeckStateFromCards(cards);
const originalTopFive = initialDeck.order.slice(0, 5);
const untouchedTail = initialDeck.order.slice(5);

class MemoryDatabase {
  readonly records = new Map<string, Fields>();
  readonly readsByTransaction: string[][] = [];
  readonly writesByTransaction: Write[][] = [];

  doc(path: string): DocumentRef {
    return { kind: 'document', path };
  }

  collection(path: string): CollectionRef {
    return { kind: 'collection', path };
  }

  async runTransaction<T>(work: (transaction: unknown) => Promise<T>): Promise<T> {
    const reads: string[] = [];
    const staged: Write[] = [];
    const transaction: Transaction = {
      get: async (ref) => {
        reads.push(ref.path);
        if (ref.kind === 'collection') {
          const prefix = `${ref.path}/`;
          const docs = [...this.records.entries()]
            .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
            .map(([path, data]) => makeSnapshot(path, data));
          return { docs };
        }
        const value = this.records.get(ref.path);
          return makeSnapshot(ref.path, value);
        },
      set: (ref, value) => staged.push({ kind: 'set', path: ref.path, data: structuredClone(value) }),
      update: (ref, value) => staged.push({ kind: 'update', path: ref.path, data: structuredClone(value) }),
      create: (ref, value) => staged.push({ kind: 'create', path: ref.path, data: structuredClone(value) }),
      delete: (ref) => staged.push({ kind: 'delete', path: ref.path }),
    };

    const result = await work(transaction);
    if (staged.some((write) => write.kind === 'create' && this.records.has(write.path))) {
      throw new Error('Document already exists.');
    }
    const next = new Map([...this.records.entries()].map(([path, value]) => [path, structuredClone(value)]));
    for (const write of staged) {
      if (write.kind === 'delete') {
        next.delete(write.path);
      } else if (write.kind === 'create' || write.kind === 'set') {
        next.set(write.path, structuredClone(write.data));
      } else {
        next.set(write.path, { ...(next.get(write.path) ?? {}), ...structuredClone(write.data) });
      }
    }
    this.records.clear();
    next.forEach((value, path) => this.records.set(path, value));
    this.readsByTransaction.push(reads);
    this.writesByTransaction.push(staged);
    return result;
  }
}

function makeSnapshot(path: string, value: Fields | undefined): Snapshot {
  const copy = value === undefined ? undefined : structuredClone(value);
  return {
    exists: copy !== undefined,
    id: path.split('/').at(-1) ?? '',
    get: (field) => copy?.[field],
    data: () => copy === undefined ? undefined : structuredClone(copy),
  };
}

function seededDatabase(): MemoryDatabase {
  const db = new MemoryDatabase();
  db.records.set(`sessions/${SESSION_ID}`, {
    phase: 'active',
    activeVesselIds: ['aegis', 'dione'],
    expansion: 'base',
    capybaraEnabled: true,
    smallShipStates: {
      gorgoneion: {
        ...emptySmallShipState('gorgoneion', 'aegis'),
        dockingRevision: 3,
      },
    },
  });
  db.records.set(DECK_PATH, { ...initialDeck, dealtCount: 0 });
  db.records.set(PLAYER_PATH, {
    role: 'player',
    connected: true,
    kickedAt: null,
    assignedRoleId: 'admiral',
    replacementRoleId: 'gorgoneion-captain',
    replacementStatus: null,
    activeConsoleRoleId: null,
    seatId: null,
  });
  return db;
}

function dependencies(db: MemoryDatabase) {
  return createGorgoneionMissionSupportCallables({
    db,
    serverTimestamp: () => 'server-time',
  });
}

function request(uid: string, data: unknown) {
  return { auth: { uid }, data };
}

async function availableProjection(db: MemoryDatabase, uid = CAPTAIN_UID) {
  return dependencies(db).getGorgoneionMissionSupportProjection(
    request(uid, { sessionId: SESSION_ID }),
  );
}

function applyCommand(
  projection: Awaited<ReturnType<typeof availableProjection>>,
  overrides: Partial<Fields> = {},
): Fields {
  return {
    sessionId: projection.sessionId,
    actorUid: projection.actorUid,
    hostShipId: projection.hostShipId,
    dockingRevision: projection.dockingRevision,
    dealtCount: projection.dealtCount,
    cardIds: projection.cardIds,
    requestId: 'support-1',
    topCardIds: [projection.cardIds[0], projection.cardIds[2], projection.cardIds[4]],
    bottomCardIds: [projection.cardIds[1], projection.cardIds[3]],
    ...overrides,
  };
}

async function apply(db: MemoryDatabase, uid: string, data: unknown) {
  return dependencies(db).applyGorgoneionMissionSupport(request(uid, data));
}

describe('Gorgoneion mission-support callable', () => {
  it('normalizes the absent production-start cursor before publishing a rules-readable private view', async () => {
    const db = seededDatabase();
    db.records.set(DECK_PATH, { ...initialDeck });
    const reply = await availableProjection(db);
    expect(reply.cardIds).toEqual(originalTopFive);
    expect(db.records.get(DECK_PATH)).toEqual({ ...initialDeck, dealtCount: 0 });
    expect(db.writesByTransaction[0]).toEqual([
      expect.objectContaining({ kind: 'update', path: DECK_PATH, data: { dealtCount: 0 } }),
      expect.objectContaining({ kind: 'set', path: VIEW_PATH }),
    ]);
    await availableProjection(db);
    expect(db.writesByTransaction[1]).toEqual([
      expect.objectContaining({ kind: 'set', path: VIEW_PATH }),
    ]);
  });

  it('returns only the current Captain’s inspected top five and docking projection', async () => {
    const db = seededDatabase();
    const reply = await availableProjection(db);

    expect(reply).toEqual({
      status: 'available',
      sessionId: SESSION_ID,
      actorUid: CAPTAIN_UID,
      hostShipId: 'aegis',
      dockingRevision: 3,
      dealtCount: 0,
      cardIds: originalTopFive,
    });
    expect(Object.keys(reply).sort()).toEqual([
      'actorUid', 'cardIds', 'dealtCount', 'dockingRevision', 'hostShipId', 'sessionId', 'status',
    ]);
    expect(reply.cardIds).toHaveLength(5);
    expect(reply).not.toHaveProperty('order');
    expect(db.records.get(VIEW_PATH)).toEqual({
      sessionId: SESSION_ID,
      actorUid: CAPTAIN_UID,
      hostShipId: 'aegis',
      dockingRevision: 3,
      dealtCount: 0,
      cardIds: originalTopFive,
    });
    expect(db.readsByTransaction[0]).toContain(DECK_PATH);
    expect(db.writesByTransaction[0]).toEqual([
      expect.objectContaining({ kind: 'set', path: VIEW_PATH }),
    ]);
  });

  it.each([
    ['historical Captain', { replacementRoleId: null }],
    ['pending replacement', { replacementStatus: 'awaiting-re-role' }],
    ['disconnected Captain', { connected: false }],
    ['non-player actor', { role: 'observer' }],
    ['Captain with a core seat', { seatId: 'admiral' }],
    ['Captain with an active console role', { activeConsoleRoleId: 'admiral' }],
  ] as const)('denies a %s without disclosing the projection', async (_label, playerPatch) => {
    const db = seededDatabase();
    Object.assign(db.records.get(PLAYER_PATH)!, playerPatch);

    await expect(availableProjection(db)).rejects.toMatchObject({ code: 'permission-denied' });
    expect(db.writesByTransaction.flat()).toEqual([]);
  });

  it('denies a caller who is not the current Captain even when the session is admitted', async () => {
    const db = seededDatabase();

    await expect(availableProjection(db, 'outsider')).rejects.toMatchObject({ code: 'permission-denied' });
    expect(JSON.stringify(db.writesByTransaction)).not.toContain(originalTopFive[0]);
  });

  it('fails closed outside active gameplay', async () => {
    const db = seededDatabase();
    db.records.get(`sessions/${SESSION_ID}`)!.phase = 'debrief';

    await expect(availableProjection(db)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writesByTransaction.flat()).toEqual([]);
  });

  it('fails closed when the server-only one-use marker is already set', async () => {
    const db = seededDatabase();
    db.records.get(DECK_PATH)!.gorgoneionSupportApplied = true;

    await expect(availableProjection(db)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.records.has(VIEW_PATH)).toBe(false);
    expect(db.writesByTransaction.flat()).toEqual([]);
  });

  it.each([
    ['missing deck', (db: MemoryDatabase) => { db.records.delete(DECK_PATH); }],
    ['malformed deck order', (db: MemoryDatabase) => {
      db.records.get(DECK_PATH)!.order = [...initialDeck.order.slice(0, -1), initialDeck.order[0]];
    }],
    ['dealt deck', (db: MemoryDatabase) => { db.records.get(DECK_PATH)!.dealtCount = 1; }],
    ['malformed deck cursor', (db: MemoryDatabase) => { db.records.get(DECK_PATH)!.dealtCount = -1; }],
  ] as const)('fails closed for a %s', async (_label, damageDeck) => {
    const db = seededDatabase();
    damageDeck(db);

    await expect(availableProjection(db)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writesByTransaction.flat()).toEqual([]);
  });

  it.each([
    ['missing docking record', (session: Fields) => { session.smallShipStates = {}; }],
    ['unadvanced docking record', (session: Fields) => {
      ((session.smallShipStates as Fields).gorgoneion as Fields).dockingRevision = 0;
    }],
    ['host outside the active core fleet', (session: Fields) => {
      session.activeVesselIds = ['dione'];
    }],
    ['malformed active core fleet', (session: Fields) => { session.activeVesselIds = ['gorgoneion']; }],
  ] as const)('fails closed for %s', async (_label, damageSession) => {
    const db = seededDatabase();
    damageSession(db.records.get(`sessions/${SESSION_ID}`)!);

    await expect(availableProjection(db)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writesByTransaction.flat()).toEqual([]);
  });

  it.each([
    ['changed host', { hostShipId: 'dione' }],
    ['stale docking revision', { dockingRevision: 2 }],
  ] as const)('rejects an apply command with a %s projection', async (_label, projectionPatch) => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const command = applyCommand(projection, projectionPatch);
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, command)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('rejects an inspected top five that changed after projection', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const order = [...initialDeck.order];
    [order[0], order[5]] = [order[5]!, order[0]!];
    db.records.get(DECK_PATH)!.order = order;
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, applyCommand(projection))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('rejects a dock revision that changes after the projection was issued', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const smallShipStates = db.records.get(`sessions/${SESSION_ID}`)!.smallShipStates as Fields;
    (smallShipStates.gorgoneion as Fields).dockingRevision = 4;
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, applyCommand(projection))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('refuses support while the fleet is split, because the one shared deck reaches every part (#647)', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    db.records.get(`sessions/${SESSION_ID}`)!.fleetPartitionRevision = 1;
    db.records.set(`sessions/${SESSION_ID}/fleetGroups/fleet-1`, { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [CAPTAIN_UID] });
    db.records.set(`sessions/${SESSION_ID}/fleetGroups/fleet-2`, { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] });
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, applyCommand(projection))).rejects.toMatchObject({
      code: 'permission-denied', message: expect.stringMatching(/split/),
    });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
    expect(db.records.get(DECK_PATH)!.order).toEqual(initialDeck.order);
  });

  it('shows no mission deck cards while the fleet is split, because the one shared deck reaches every part (#649)', async () => {
    const db = seededDatabase();
    db.records.get(`sessions/${SESSION_ID}`)!.fleetPartitionRevision = 1;
    db.records.set(`sessions/${SESSION_ID}/fleetGroups/fleet-1`, { id: 'fleet-1', vesselIds: ['aegis'], memberUids: [CAPTAIN_UID] });
    db.records.set(`sessions/${SESSION_ID}/fleetGroups/fleet-2`, { id: 'fleet-2', vesselIds: ['dione'], memberUids: [] });

    await expect(availableProjection(db)).rejects.toMatchObject({
      code: 'permission-denied', message: expect.stringMatching(/split/),
    });
  });

  it('applies one exact partition, preserves destination order and deck tail, and writes one atomic receipt', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const command = applyCommand(projection);

    const reply = await apply(db, CAPTAIN_UID, command);
    expect(reply).toEqual({
      status: 'committed', sessionId: SESSION_ID, requestId: 'support-1', cardCount: 5,
    });
    expect(Object.keys(reply).sort()).toEqual(['cardCount', 'requestId', 'sessionId', 'status']);
    expect(reply).not.toHaveProperty('order');
    expect(reply).not.toHaveProperty('cardIds');

    const deck = db.records.get(DECK_PATH)!;
    expect(deck.order).toEqual([
      originalTopFive[0], originalTopFive[2], originalTopFive[4],
      ...untouchedTail,
      originalTopFive[1], originalTopFive[3],
    ]);
    expect(deck.dealtCount).toBe(0);
    expect(deck.gorgoneionSupportApplied).toBe(true);
    expect(deck.gorgoneionMissionSupport).toMatchObject({
      action: 'gorgoneion-mission-support',
      requestId: 'support-1',
      actorUid: CAPTAIN_UID,
      hostShipId: 'aegis',
      dockingRevision: 3,
      inspectedCardIds: originalTopFive,
      topCardIds: [originalTopFive[0], originalTopFive[2], originalTopFive[4]],
      bottomCardIds: [originalTopFive[1], originalTopFive[3]],
    });
    expect(db.records.get(`sessions/${SESSION_ID}`)!.activeVesselIds).toEqual(['aegis', 'dione']);
    expect(db.records.get(`sessions/${SESSION_ID}`)!.activeVesselIds).not.toContain('gorgoneion');

    expect(db.readsByTransaction.at(-1)).toContain(DECK_PATH);
    expect(db.records.has(VIEW_PATH)).toBe(false);
    expect(db.writesByTransaction.at(-1)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'update', path: DECK_PATH }),
      expect.objectContaining({ kind: 'delete', path: VIEW_PATH }),
      expect.objectContaining({ kind: 'create', path: `sessions/${SESSION_ID}/commandReceipts/support-1` }),
    ]));
    expect(db.writesByTransaction.at(-1)).toHaveLength(3);
    expect(db.records.get(`sessions/${SESSION_ID}/commandReceipts/support-1`)).toMatchObject({
      fingerprint: { action: 'gorgoneion-mission-support', actorUid: CAPTAIN_UID },
      result: { status: 'committed', sessionId: SESSION_ID, requestId: 'support-1', cardCount: 5 },
    });
  });

  it.each([
    ['missing card', { topCardIds: [originalTopFive[0], originalTopFive[2]], bottomCardIds: [originalTopFive[1], originalTopFive[3]] }],
    ['duplicate card', { topCardIds: [originalTopFive[0], originalTopFive[0], originalTopFive[2]], bottomCardIds: [originalTopFive[1], originalTopFive[3]] }],
    ['card outside inspected five', { topCardIds: [untouchedTail[0]], bottomCardIds: [originalTopFive[0], originalTopFive[1], originalTopFive[2], originalTopFive[3]] }],
  ] as const)('rejects a partition with a %s', async (_label, partition) => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, applyCommand(projection, partition))).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    expect(db.records.get(DECK_PATH)!.order).toEqual(initialDeck.order);
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('rejects a changed command with the same request id as a collision', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const command = applyCommand(projection);
    await apply(db, CAPTAIN_UID, command);
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, {
      ...command,
      topCardIds: [originalTopFive[0], originalTopFive[1], originalTopFive[2]],
      bottomCardIds: [originalTopFive[3], originalTopFive[4]],
    })).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('replays the exact command without a second deck or receipt write', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const command = applyCommand(projection);
    await expect(apply(db, CAPTAIN_UID, command)).resolves.toMatchObject({ status: 'committed' });
    const priorWrites = db.writesByTransaction.flat().length;

    await expect(apply(db, CAPTAIN_UID, command)).resolves.toEqual({
      status: 'replayed', sessionId: SESSION_ID, requestId: 'support-1', cardCount: 5,
    });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWrites);
  });

  it('denies cross-actor replay and denies a second support action', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const command = applyCommand(projection);
    await apply(db, CAPTAIN_UID, command);
    const priorWriteCount = db.writesByTransaction.flat().length;

    db.records.get(PLAYER_PATH)!.replacementRoleId = null;
    db.records.set(`sessions/${SESSION_ID}/players/next-captain`, {
      role: 'player', connected: true, kickedAt: null,
      replacementRoleId: 'gorgoneion-captain', replacementStatus: null,
      activeConsoleRoleId: null, seatId: null,
    });
    await expect(apply(db, 'next-captain', {
      ...command,
      actorUid: 'next-captain',
    })).rejects.toMatchObject({ code: 'permission-denied' });

    const nextProjection = {
      ...projection,
      actorUid: 'next-captain',
      cardIds: (db.records.get(DECK_PATH)!.order as MissionCardId[]).slice(0, 5),
    };
    await expect(apply(db, 'next-captain', applyCommand(nextProjection, { requestId: 'support-2' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('fails closed when the deal cursor advances after projection and before apply', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const priorWriteCount = db.writesByTransaction.flat().length;
    db.records.get(DECK_PATH)!.dealtCount = 2;

    await expect(apply(db, CAPTAIN_UID, applyCommand(projection))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
  });

  it('refuses a non-holder\'s first request with the Gorgoneion Captain refusal it always gave', async () => {
    // Regression guard (#481, risk review 2 N11): the row dropped console-holder; authorize/the step still refuses a non-holder.
    const db = seededDatabase();
    db.records.set(`sessions/${SESSION_ID}/players/doctor-holder`, {
      // No lastSeenAt: this file's snapshots structuredClone records, so a Timestamp would read as
      // stale presence; an absent clock is the actor model's fresh legacy presence.
      role: 'player', connected: true, kickedAt: null,
      assignedRoleId: 'doctor', replacementRoleId: null, replacementStatus: null,
      activeConsoleRoleId: 'doctor', seatId: 'doctor',
    });
    const projection = await availableProjection(db);
    const priorWriteCount = db.writesByTransaction.flat().length;

    await expect(apply(db, 'doctor-holder', applyCommand(projection, {
      actorUid: 'doctor-holder', requestId: 'non-holder-first',
    }))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the connected current Gorgoneion Captain may use mission support.',
    });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWriteCount);
    expect(db.records.get(DECK_PATH)!.order).toEqual(initialDeck.order);
    expect(db.records.has(`sessions/${SESSION_ID}/commandReceipts/non-holder-first`)).toBe(false);
  });
});

// #679 round 13: arranging the mission deck is a crew action that does not resolve a pursuit
// emergency, so the apply pauses with the fleet after the Captain check and the exact replay.
// The projection only shows the Captain the deck top and stays open.
describe('Gorgoneion mission support pauses with the fleet for a pursuit emergency (#679)', () => {
  const AWAITING = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
  const OFFERED = 'Gameplay is paused until pursuit drops below 10. ' +
    'The facilitator offered an emergency jump; take it from a Jump Drive console.';
  function openWindow(db: MemoryDatabase, status: 'awaiting-gm-decision' | 'offered'): void {
    db.records.get(`sessions/${SESSION_ID}`)!.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status, cycle: 1, openedAt: '2026-09-30T16:59:00.000Z',
    };
  }

  it.each([
    ['while the facilitator decides', 'awaiting-gm-decision', AWAITING],
    ['once an emergency jump is offered', 'offered', OFFERED],
  ] as const)('refuses a new arrangement %s with the pause line, writing nothing', async (_label, status, line) => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const priorWrites = db.writesByTransaction.flat().length;
    openWindow(db, status);

    await expect(apply(db, CAPTAIN_UID, applyCommand(projection)))
      .rejects.toMatchObject({ code: 'failed-precondition', message: line });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWrites);
  });

  it('still refuses a caller who is not the Captain while the fleet is paused, writing nothing', async () => {
    const db = seededDatabase();
    const projection = await availableProjection(db);
    const priorWrites = db.writesByTransaction.flat().length;
    openWindow(db, 'awaiting-gm-decision');

    await expect(apply(db, 'outsider', { ...applyCommand(projection), actorUid: 'outsider' }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWrites);
  });

  it('replays an arrangement committed before the pause opened exactly, writing nothing more', async () => {
    const db = seededDatabase();
    const command = applyCommand(await availableProjection(db));
    await expect(apply(db, CAPTAIN_UID, command)).resolves.toMatchObject({ status: 'committed' });
    const priorWrites = db.writesByTransaction.flat().length;
    openWindow(db, 'awaiting-gm-decision');

    await expect(apply(db, CAPTAIN_UID, command)).resolves.toMatchObject({ status: 'replayed' });
    expect(db.writesByTransaction.flat()).toHaveLength(priorWrites);
  });

  it('takes the arrangement again once the window closes', async () => {
    const db = seededDatabase();
    const command = applyCommand(await availableProjection(db));
    openWindow(db, 'offered');
    await expect(apply(db, CAPTAIN_UID, command)).rejects.toMatchObject({ code: 'failed-precondition' });
    delete db.records.get(`sessions/${SESSION_ID}`)!.pursuitEmergencyWindow;

    await expect(apply(db, CAPTAIN_UID, command)).resolves.toMatchObject({ status: 'committed' });
  });
});
