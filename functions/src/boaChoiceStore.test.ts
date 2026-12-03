import { beforeEach, describe, expect, it } from 'vitest';
import { createBoaChoiceStore, type BoaChoiceDealFacts } from './boaChoiceStore';
import { createMemoryFirestore, MEMORY_DELETE_FIELD, type MemoryTransaction } from './testing/memoryFirestore';

const SESSION = 's1';
const ARRIVAL = 'arrival-fleet-1-A-5143';
const OPPORTUNITY = {
  id: ARRIVAL, groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
} as const;

/** Run one step in its own transaction of the shared in-memory Firestore: reads first, writes at commit. */
function inTransaction<T>(work: (transaction: MemoryTransaction) => T | Promise<T>): Promise<T> {
  return memory.runTransaction(async (transaction) => work(transaction));
}

let memory: ReturnType<typeof createMemoryFirestore>;
let store: ReturnType<typeof createBoaChoiceStore>;

function createSelectedChoice(): Promise<void> {
  return inTransaction((transaction) => store.createChoice(transaction, {
    sessionId: SESSION, opportunity: OPPORTUNITY, actorUid: 'boa-player', taskOpportunityId: 'L-1',
    controlRevision: 2, revision: 1, requestId: 'boa-choice-1', timestamp: 'server-time',
  }));
}

const session = () => memory.read(`sessions/${SESSION}`)!;

describe('Boa choice store', () => {
  beforeEach(() => {
    memory = createMemoryFirestore();
    memory.seed(`sessions/${SESSION}`, {});
    store = createBoaChoiceStore(memory.db);
  });

  it('creates a selected choice that both the single and the workspace reads return', async () => {
    await createSelectedChoice();

    const expected = {
      type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: SESSION,
      opportunityId: ARRIVAL, groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
      actorUid: 'boa-player', actorRoleId: 'capybara-recycler', opportunityTaskId: 'L-1', controlRevision: 2,
      revision: 1, requestId: 'boa-choice-1', updatedAt: 'server-time',
    };
    await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toEqual(expected);
    const all = await inTransaction((transaction) => store.readChoices(transaction, SESSION));
    expect(all && Object.fromEntries(all)).toEqual({ [ARRIVAL]: expected });
  });

  it('reads no choice for a location nobody chose', async () => {
    await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toBeUndefined();
    const all = await inTransaction((transaction) => store.readChoices(transaction, SESSION));
    expect(all?.size).toBe(0);
  });

  it('flags a pending choice for the facilitator deal preview without naming its task', async () => {
    await createSelectedChoice();

    expect(session()).toEqual({
      boaReclamationPending: { [ARRIVAL]: true }, updatedAt: 'server-time',
    });
  });

  describe('at the deal', () => {
    const MISSION_TASK_IDS = ['L-1', 'L-2', 'L-3'];
    const APPLICABLE: BoaChoiceDealFacts = {
      boaControl: { holderUid: 'boa-player', ownerRoleId: 'capybara-recycler', revision: 2 },
      recycler: { active: true, role: 'player', assignedRoleId: 'capybara-recycler', replacementStatus: undefined },
      participantRoleId: 'capybara-recycler', participantCraftIds: ['boa'], carrierCraftIds: ['boa', 'raptor-1'],
    };
    const DEAL = { sessionId: SESSION, opportunityId: ARRIVAL, missionId: `mission-${ARRIVAL}`,
      requestId: 'deal-1', cycle: 2, timestamp: 'server-time', deleteField: MEMORY_DELETE_FIELD };

    async function selectionIn(
      transaction: MemoryTransaction,
      location: Parameters<typeof store.selectionForDeal>[2] = OPPORTUNITY,
    ) {
      return store.selectionForDeal(
        await store.readChoice(transaction, SESSION, ARRIVAL), SESSION, location, MISSION_TASK_IDS);
    }

    function dealSelection(location: Parameters<typeof store.selectionForDeal>[2] = OPPORTUNITY) {
      return inTransaction((transaction) => selectionIn(transaction, location));
    }

    /** Settle the choice the way the deal does: its session fields join the deal's own session update. */
    function settle(location: Parameters<typeof store.selectionForDeal>[2] = OPPORTUNITY, facts = APPLICABLE) {
      return inTransaction(async (transaction) => {
        const selection = await selectionIn(transaction, location);
        if (selection.status !== 'pending') throw new Error(`Expected a pending choice, got ${selection.status}`);
        const lapseReason = store.lapseReasonAtDeal(selection, facts);
        const sessionFields = store.settleAtDeal(transaction, { ...DEAL, lapseReason });
        transaction.update(memory.db.doc(`sessions/${SESSION}`), sessionFields);
        return { selection, lapseReason };
      });
    }

    it('consumes a choice its Recycler can still apply and clears the facilitator flag', async () => {
      await createSelectedChoice();

      const { selection, lapseReason } = await settle();

      expect(selection).toEqual({ status: 'pending', actorUid: 'boa-player', taskOpportunityId: 'L-1',
        controlRevision: 2, revision: 1, mismatched: false });
      expect(lapseReason).toBeUndefined();
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toMatchObject({
        status: 'consumed', missionId: `mission-${ARRIVAL}`, consumedByRequestId: 'deal-1', consumedAt: 'server-time',
      });
      expect(session().boaReclamationPending).toStrictEqual({});
    });

    it('lapses a choice whose stored location no longer matches the dealt location', async () => {
      await createSelectedChoice();

      const { lapseReason } = await settle({ ...OPPORTUNITY, groupId: 'fleet-2' });

      expect(lapseReason).toBe('location-changed');
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toMatchObject({
        status: 'lapsed', missionId: `mission-${ARRIVAL}`, lapseReason: 'location-changed', lapsedCycle: 2,
        lapsedByRequestId: 'deal-1', lapsedAt: 'server-time',
      });
      expect(session().boaReclamationPending).toStrictEqual({});
    });

    it.each([
      ['Boa changed hands after the choice', { boaControl: { ...APPLICABLE.boaControl!, revision: 3 } },
        'boa-control-changed'],
      ['the Recycler is no longer an active player', { recycler: { ...APPLICABLE.recycler!, active: false } },
        'recycler-unavailable'],
      ['the Recycler is not on the mission roster', { participantRoleId: undefined, participantCraftIds: undefined },
        'recycler-not-on-mission'],
      ['Boa is not a carrier for the mission', { carrierCraftIds: ['raptor-1'] }, 'recycler-not-on-mission'],
    ] as const)('lapses the choice at the deal when %s', async (_label, change, reason) => {
      await createSelectedChoice();

      const { lapseReason } = await settle(OPPORTUNITY, { ...APPLICABLE, ...change });

      expect(lapseReason).toBe(reason);
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toMatchObject({
        status: 'lapsed', lapseReason: reason, lapsedCycle: 2,
      });
    });

    it('reports no choice when nobody chose the dealt location', async () => {
      await expect(dealSelection()).resolves.toEqual({ status: 'none' });
    });

    it('reports a malformed stored choice so the deal fails closed', async () => {
      await inTransaction((transaction) => store.createChoice(transaction, {
        sessionId: SESSION, opportunity: OPPORTUNITY, actorUid: 'boa-player', taskOpportunityId: 'L-99',
        controlRevision: 2, revision: 1, requestId: 'boa-choice-1', timestamp: 'server-time',
      }));

      await expect(dealSelection()).resolves.toEqual({ status: 'malformed' });
    });
  });

  describe('with a fleet partition', () => {
    const SPLIT_ARRIVAL = 'arrival-fleet-2-A-5143';
    const MIGRATION = { fromId: ARRIVAL, opportunity: { id: SPLIT_ARRIVAL, groupId: 'fleet-2' } };
    const WRITE = { timestamp: 'partition-time', deleteField: MEMORY_DELETE_FIELD };

    /** Migrate the way the partition does: its session fields join the partition's own session update. */
    function migrate(migrations = [MIGRATION]) {
      return inTransaction(async (transaction) => {
        const plan = await store.readMigrations(transaction, SESSION, migrations);
        if (plan.status !== 'ready') return plan;
        const sessionFields = store.applyMigrations(transaction, SESSION, plan, WRITE);
        transaction.update(memory.db.doc(`sessions/${SESSION}`), sessionFields);
        return plan;
      });
    }

    it('moves a selected choice and its facilitator flag to the partitioned arrival', async () => {
      await createSelectedChoice();

      await migrate();

      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toBeUndefined();
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, SPLIT_ARRIVAL))).resolves.toEqual({
        type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: SESSION,
        opportunityId: SPLIT_ARRIVAL, groupId: 'fleet-2', chart: 'A', coordinate: '5143', siteCode: 'L',
        sourceCycle: 2, actorUid: 'boa-player', actorRoleId: 'capybara-recycler', opportunityTaskId: 'L-1',
        controlRevision: 2, revision: 1, requestId: 'boa-choice-1', migratedFromOpportunityId: ARRIVAL,
        updatedAt: 'partition-time',
      });
      expect(session().boaReclamationPending).toEqual({ [SPLIT_ARRIVAL]: true });
    });

    it('lets the migrated choice apply when its partitioned arrival is dealt', async () => {
      await createSelectedChoice();
      await migrate();

      const selection = store.selectionForDeal(
        await inTransaction((transaction) => store.readChoice(transaction, SESSION, SPLIT_ARRIVAL)), SESSION,
        { ...OPPORTUNITY, id: SPLIT_ARRIVAL, groupId: 'fleet-2' }, ['L-1', 'L-2', 'L-3']);

      expect(selection).toMatchObject({ status: 'pending', taskOpportunityId: 'L-1', mismatched: false });
    });

    it('leaves a choice the deal already settled where it is', async () => {
      await createSelectedChoice();
      await inTransaction((transaction) => store.settleAtDeal(transaction, {
        sessionId: SESSION, opportunityId: ARRIVAL, missionId: `mission-${ARRIVAL}`, requestId: 'deal-1',
        cycle: 2, lapseReason: 'recycler-not-on-mission', timestamp: 'deal-time', deleteField: MEMORY_DELETE_FIELD,
      }));

      await expect(migrate()).resolves.toEqual({ status: 'ready', moves: [] });
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toMatchObject({ status: 'lapsed' });
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, SPLIT_ARRIVAL))).resolves.toBeUndefined();
    });

    it('moves nothing for an arrival nobody chose', async () => {
      await expect(migrate()).resolves.toEqual({ status: 'ready', moves: [] });
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, SPLIT_ARRIVAL))).resolves.toBeUndefined();
    });

    it('drops the choice on a duplicate arrival the regroup retires, keeping the kept arrival choice (#646)', async () => {
      await createSelectedChoice();
      await inTransaction((transaction) => store.createChoice(transaction, {
        sessionId: SESSION, opportunity: { ...OPPORTUNITY, id: SPLIT_ARRIVAL, groupId: 'fleet-2' }, actorUid: 'boa-player',
        taskOpportunityId: 'L-2', controlRevision: 2, revision: 1, requestId: 'boa-choice-2', timestamp: 'server-time',
      }));

      await inTransaction(async (transaction) => {
        const plan = await store.readMigrations(transaction, SESSION, [{ fromId: ARRIVAL, retiredInto: SPLIT_ARRIVAL }]);
        if (plan.status !== 'ready') throw new Error('The retirement plan should be ready.');
        transaction.update(memory.db.doc(`sessions/${SESSION}`), store.applyMigrations(transaction, SESSION, plan, WRITE));
      });

      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves.toBeUndefined();
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, SPLIT_ARRIVAL))).resolves
        .toMatchObject({ status: 'selected', opportunityId: SPLIT_ARRIVAL, opportunityTaskId: 'L-2', updatedAt: 'server-time' });
      expect(session().boaReclamationPending).toEqual({ [SPLIT_ARRIVAL]: true });
    });

    it('keeps both choices when two arrivals each take the identity the other vacates', async () => {
      await createSelectedChoice();
      await inTransaction((transaction) => store.createChoice(transaction, {
        sessionId: SESSION, opportunity: { ...OPPORTUNITY, id: SPLIT_ARRIVAL, groupId: 'fleet-2' }, actorUid: 'boa-player',
        taskOpportunityId: 'L-2', controlRevision: 2, revision: 1, requestId: 'boa-choice-2', timestamp: 'server-time',
      }));

      await migrate([MIGRATION, { fromId: SPLIT_ARRIVAL, opportunity: { id: ARRIVAL, groupId: 'fleet-1' } }]);

      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, SPLIT_ARRIVAL))).resolves
        .toMatchObject({ opportunityId: SPLIT_ARRIVAL, groupId: 'fleet-2', opportunityTaskId: 'L-1' });
      await expect(inTransaction((transaction) => store.readChoice(transaction, SESSION, ARRIVAL))).resolves
        .toMatchObject({ opportunityId: ARRIVAL, groupId: 'fleet-1', opportunityTaskId: 'L-2' });
      expect(session().boaReclamationPending).toEqual({ [ARRIVAL]: true, [SPLIT_ARRIVAL]: true });
    });

    it('reports a malformed choice on a moving arrival so the partition fails closed', async () => {
      await inTransaction((transaction) => store.createChoice(transaction, {
        sessionId: SESSION, opportunity: OPPORTUNITY, actorUid: 'boa-player', taskOpportunityId: 'L-99',
        controlRevision: 2, revision: 1, requestId: 'boa-choice-1', timestamp: 'server-time',
      }));

      await expect(migrate()).resolves.toEqual({ status: 'malformed' });
    });
  });
});
