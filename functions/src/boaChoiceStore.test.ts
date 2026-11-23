import { beforeEach, describe, expect, it } from 'vitest';
import { createBoaChoiceStore, type BoaChoiceTransaction } from './boaChoiceStore';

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
});
