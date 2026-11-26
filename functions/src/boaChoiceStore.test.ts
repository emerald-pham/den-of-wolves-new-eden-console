import { beforeEach, describe, expect, it } from 'vitest';
import { createBoaChoiceStore, type BoaChoiceDealFacts, type BoaChoiceTransaction } from './boaChoiceStore';

type Fields = Record<string, unknown>;
const DELETE_FIELD = Symbol('delete-field');
const SESSION = 's1';
const ARRIVAL = 'arrival-fleet-1-A-5143';
const OPPORTUNITY = {
  id: ARRIVAL, groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
} as const;

/** One in-memory Firestore transaction: documents by path, dotted-field updates and the delete sentinel. */
function memoryDatabase() {
  const documents = new Map<string, Fields>();
  type Reference = { readonly path: string; readonly collection: boolean };
  const db = {
    doc: (path: string): Reference => ({ path, collection: false }),
    collection: (path: string): Reference => ({ path, collection: true }),
  };
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return { exists: fields !== undefined, id: path.split('/').at(-1) ?? '', get: (field: string) => fields?.[field],
      data: () => (fields === undefined ? undefined : structuredClone(fields)) };
  };
  const transaction: BoaChoiceTransaction = {
    async get(reference) {
      const { path, collection } = reference as Reference;
      if (!collection) return snapshot(path);
      return { docs: [...documents.keys()]
        .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
        .map(snapshot) };
    },
    set(reference, value) { documents.set((reference as Reference).path, structuredClone(value)); },
    update(reference, value) {
      const { path } = reference as Reference;
      const current = documents.get(path);
      if (!current) throw new Error(`No document to update: ${path}`);
      for (const [field, next] of Object.entries(value)) {
        const parts = field.split('.');
        let cursor = current;
        for (const part of parts.slice(0, -1)) {
          cursor[part] = { ...((cursor[part] as Fields | undefined) ?? {}) };
          cursor = cursor[part] as Fields;
        }
        if (next === DELETE_FIELD) delete cursor[parts.at(-1)!];
        else cursor[parts.at(-1)!] = next;
      }
    },
    delete(reference) { documents.delete((reference as Reference).path); },
  };
  documents.set(`sessions/${SESSION}`, {});
  return { db, transaction, session: () => documents.get(`sessions/${SESSION}`)! };
}

let memory: ReturnType<typeof memoryDatabase>;
let store: ReturnType<typeof createBoaChoiceStore>;

function createSelectedChoice(): void {
  store.createChoice(memory.transaction, {
    sessionId: SESSION, opportunity: OPPORTUNITY, actorUid: 'boa-player', taskOpportunityId: 'L-1',
    controlRevision: 2, revision: 1, requestId: 'boa-choice-1', timestamp: 'server-time',
  });
}

describe('Boa choice store', () => {
  beforeEach(() => {
    memory = memoryDatabase();
    store = createBoaChoiceStore(memory.db);
  });

  it('creates a selected choice that both the single and the workspace reads return', async () => {
    createSelectedChoice();

    const expected = {
      type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: SESSION,
      opportunityId: ARRIVAL, groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
      actorUid: 'boa-player', actorRoleId: 'capybara-recycler', opportunityTaskId: 'L-1', controlRevision: 2,
      revision: 1, requestId: 'boa-choice-1', updatedAt: 'server-time',
    };
    await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toEqual(expected);
    const all = await store.readChoices(memory.transaction, SESSION);
    expect(all && Object.fromEntries(all)).toEqual({ [ARRIVAL]: expected });
  });

  it('reads no choice for a location nobody chose', async () => {
    await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toBeUndefined();
    const all = await store.readChoices(memory.transaction, SESSION);
    expect(all?.size).toBe(0);
  });

  it('flags a pending choice for the facilitator deal preview without naming its task', () => {
    createSelectedChoice();

    expect(memory.session()).toEqual({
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
      requestId: 'deal-1', cycle: 2, timestamp: 'server-time', deleteField: DELETE_FIELD };

    async function dealSelection(location: Parameters<typeof store.selectionForDeal>[2] = OPPORTUNITY) {
      return store.selectionForDeal(
        await store.readChoice(memory.transaction, SESSION, ARRIVAL), SESSION, location, MISSION_TASK_IDS);
    }

    /** Settle the choice the way the deal does: its session fields join the deal's own session update. */
    async function settle(location: Parameters<typeof store.selectionForDeal>[2] = OPPORTUNITY, facts = APPLICABLE) {
      const selection = await dealSelection(location);
      if (selection.status !== 'pending') throw new Error(`Expected a pending choice, got ${selection.status}`);
      const lapseReason = store.lapseReasonAtDeal(selection, facts);
      const sessionFields = store.settleAtDeal(memory.transaction, { ...DEAL, lapseReason });
      memory.transaction.update({ path: `sessions/${SESSION}`, collection: false }, sessionFields);
      return { selection, lapseReason };
    }

    it('consumes a choice its Recycler can still apply and clears the facilitator flag', async () => {
      createSelectedChoice();

      const { selection, lapseReason } = await settle();

      expect(selection).toEqual({ status: 'pending', actorUid: 'boa-player', taskOpportunityId: 'L-1',
        controlRevision: 2, revision: 1, mismatched: false });
      expect(lapseReason).toBeUndefined();
      await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toMatchObject({
        status: 'consumed', missionId: `mission-${ARRIVAL}`, consumedByRequestId: 'deal-1', consumedAt: 'server-time',
      });
      expect(memory.session().boaReclamationPending).toEqual({});
    });

    it('lapses a choice whose stored location no longer matches the dealt location', async () => {
      createSelectedChoice();

      const { lapseReason } = await settle({ ...OPPORTUNITY, groupId: 'fleet-2' });

      expect(lapseReason).toBe('location-changed');
      await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toMatchObject({
        status: 'lapsed', missionId: `mission-${ARRIVAL}`, lapseReason: 'location-changed', lapsedCycle: 2,
        lapsedByRequestId: 'deal-1', lapsedAt: 'server-time',
      });
      expect(memory.session().boaReclamationPending).toEqual({});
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
      createSelectedChoice();

      const { lapseReason } = await settle(OPPORTUNITY, { ...APPLICABLE, ...change });

      expect(lapseReason).toBe(reason);
      await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toMatchObject({
        status: 'lapsed', lapseReason: reason, lapsedCycle: 2,
      });
    });

    it('reports no choice when nobody chose the dealt location', async () => {
      await expect(dealSelection()).resolves.toEqual({ status: 'none' });
    });

    it('reports a malformed stored choice so the deal fails closed', async () => {
      store.createChoice(memory.transaction, {
        sessionId: SESSION, opportunity: OPPORTUNITY, actorUid: 'boa-player', taskOpportunityId: 'L-99',
        controlRevision: 2, revision: 1, requestId: 'boa-choice-1', timestamp: 'server-time',
      });

      await expect(dealSelection()).resolves.toEqual({ status: 'malformed' });
    });
  });

  describe('with a fleet partition', () => {
    const SPLIT_ARRIVAL = 'arrival-fleet-2-A-5143';
    const MIGRATION = { fromId: ARRIVAL, opportunity: { id: SPLIT_ARRIVAL, groupId: 'fleet-2' } };
    const WRITE = { timestamp: 'partition-time', deleteField: DELETE_FIELD };

    /** Migrate the way the partition does: its session fields join the partition's own session update. */
    async function migrate(migrations = [MIGRATION]) {
      const plan = await store.readMigrations(memory.transaction, SESSION, migrations);
      if (plan.status !== 'ready') return plan;
      const sessionFields = store.applyMigrations(memory.transaction, SESSION, plan, WRITE);
      memory.transaction.update({ path: `sessions/${SESSION}`, collection: false }, sessionFields);
      return plan;
    }

    it('moves a selected choice and its facilitator flag to the partitioned arrival', async () => {
      createSelectedChoice();

      await migrate();

      await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toBeUndefined();
      await expect(store.readChoice(memory.transaction, SESSION, SPLIT_ARRIVAL)).resolves.toEqual({
        type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: SESSION,
        opportunityId: SPLIT_ARRIVAL, groupId: 'fleet-2', chart: 'A', coordinate: '5143', siteCode: 'L',
        sourceCycle: 2, actorUid: 'boa-player', actorRoleId: 'capybara-recycler', opportunityTaskId: 'L-1',
        controlRevision: 2, revision: 1, requestId: 'boa-choice-1', migratedFromOpportunityId: ARRIVAL,
        updatedAt: 'partition-time',
      });
      expect(memory.session().boaReclamationPending).toEqual({ [SPLIT_ARRIVAL]: true });
    });

    it('lets the migrated choice apply when its partitioned arrival is dealt', async () => {
      createSelectedChoice();
      await migrate();

      const selection = store.selectionForDeal(
        await store.readChoice(memory.transaction, SESSION, SPLIT_ARRIVAL), SESSION,
        { ...OPPORTUNITY, id: SPLIT_ARRIVAL, groupId: 'fleet-2' }, ['L-1', 'L-2', 'L-3']);

      expect(selection).toMatchObject({ status: 'pending', taskOpportunityId: 'L-1', mismatched: false });
    });

    it('leaves a choice the deal already settled where it is', async () => {
      createSelectedChoice();
      store.settleAtDeal(memory.transaction, {
        sessionId: SESSION, opportunityId: ARRIVAL, missionId: `mission-${ARRIVAL}`, requestId: 'deal-1',
        cycle: 2, lapseReason: 'recycler-not-on-mission', timestamp: 'deal-time', deleteField: DELETE_FIELD,
      });

      await expect(migrate()).resolves.toEqual({ status: 'ready', moves: [] });
      await expect(store.readChoice(memory.transaction, SESSION, ARRIVAL)).resolves.toMatchObject({ status: 'lapsed' });
      await expect(store.readChoice(memory.transaction, SESSION, SPLIT_ARRIVAL)).resolves.toBeUndefined();
    });

    it('moves nothing for an arrival nobody chose', async () => {
      await expect(migrate()).resolves.toEqual({ status: 'ready', moves: [] });
      await expect(store.readChoice(memory.transaction, SESSION, SPLIT_ARRIVAL)).resolves.toBeUndefined();
    });

    it('reports a malformed choice on a moving arrival so the partition fails closed', async () => {
      store.createChoice(memory.transaction, {
        sessionId: SESSION, opportunity: OPPORTUNITY, actorUid: 'boa-player', taskOpportunityId: 'L-99',
        controlRevision: 2, revision: 1, requestId: 'boa-choice-1', timestamp: 'server-time',
      });

      await expect(migrate()).resolves.toEqual({ status: 'malformed' });
    });
  });
});
