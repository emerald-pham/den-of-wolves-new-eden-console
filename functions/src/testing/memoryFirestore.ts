/**
 * The shared in-memory Firestore for server-module tests. It keeps documents by
 * path and runs transactions the way Firestore does where a module's
 * correctness depends on it:
 *
 * - every read must come before the first write;
 * - writes are buffered and applied only when the transaction function
 *   resolves, so a thrown refusal commits nothing;
 * - `update` merges dotted field paths into an existing document and refuses a
 *   missing one;
 * - `set` with `{ merge: true }` deep-merges maps into the document, and with
 *   `{ mergeFields }` replaces only those top-level fields; both create a
 *   missing document;
 * - `create` refuses, at commit, a document that exists by then, and commits
 *   nothing else from the transaction;
 * - `MEMORY_DELETE_FIELD` stands in for `FieldValue.delete()`: as an `update`
 *   or merging `set` value it removes that field;
 * - reading a collection reference returns its direct child documents as
 *   `docs`, with `size` and `empty`, as a query snapshot does.
 *
 * It is test-only: `functions/tsconfig.json` keeps `src/testing` out of the
 * deployed build.
 */

export type MemoryFields = Record<string, unknown>;

export type MemoryReference = Readonly<{ path: string; id: string }>;

/** A collection reference: reading it returns its direct child documents. */
export type MemoryCollectionReference = Readonly<{ path: string; id: string; kind: 'collection' }>;

/** The stand-in for `FieldValue.delete()`: a written field with this value is removed. */
export const MEMORY_DELETE_FIELD: unique symbol = Symbol('memory-delete-field');

export type MemorySnapshot = Readonly<{
  exists: boolean;
  id: string;
  ref: MemoryReference;
  get(field: string): unknown;
  data(): MemoryFields | undefined;
}>;

export type MemoryQuerySnapshot = Readonly<{
  docs: readonly MemorySnapshot[];
  size: number;
  empty: boolean;
}>;

export interface MemoryTransaction {
  get(reference: MemoryCollectionReference): Promise<MemoryQuerySnapshot>;
  get(reference: MemoryReference): Promise<MemorySnapshot>;
  set(
    reference: MemoryReference,
    fields: MemoryFields,
    options?: Readonly<{ merge?: boolean; mergeFields?: readonly string[] }>,
  ): MemoryTransaction;
  update(reference: MemoryReference, fields: MemoryFields): MemoryTransaction;
  delete(reference: MemoryReference): MemoryTransaction;
  create(reference: MemoryReference, fields: MemoryFields): MemoryTransaction;
}

export interface MemoryFirestore {
  readonly db: Readonly<{
    doc(path: string): MemoryReference;
    collection(path: string): MemoryCollectionReference;
  }>;
  runTransaction<T>(work: (tx: MemoryTransaction) => Promise<T>): Promise<T>;
  /** Write a document outside any transaction, as a test fixture. */
  seed(path: string, fields: MemoryFields): void;
  /** Read a committed document outside any transaction; undefined when absent. */
  read(path: string): MemoryFields | undefined;
  /** Remove a committed document outside any transaction. */
  remove(path: string): void;
}

function reference(path: string): MemoryReference {
  return { path, id: path.split('/').at(-1) ?? '' };
}

function fieldAt(fields: MemoryFields | undefined, field: string): unknown {
  let cursor: unknown = fields;
  for (const part of field.split('.')) {
    if (typeof cursor !== 'object' || cursor === null || Array.isArray(cursor)) return undefined;
    cursor = (cursor as MemoryFields)[part];
  }
  return cursor;
}

function merged(current: MemoryFields, fields: MemoryFields): MemoryFields {
  const next = structuredClone(current);
  for (const [field, value] of Object.entries(fields)) {
    const parts = field.split('.');
    let cursor = next;
    for (const part of parts.slice(0, -1)) {
      const child = cursor[part];
      cursor[part] = typeof child === 'object' && child !== null && !Array.isArray(child)
        ? child : {};
      cursor = cursor[part] as MemoryFields;
    }
    if (value === MEMORY_DELETE_FIELD) delete cursor[parts.at(-1)!];
    else cursor[parts.at(-1)!] = structuredClone(value);
  }
  return next;
}

function isMap(value: unknown): value is MemoryFields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerged(current: MemoryFields, fields: MemoryFields): MemoryFields {
  const next = structuredClone(current);
  for (const [field, value] of Object.entries(fields)) {
    if (value === MEMORY_DELETE_FIELD) delete next[field];
    else {
      next[field] = isMap(value) && isMap(next[field])
        ? deepMerged(next[field] as MemoryFields, value)
        : structuredClone(value);
    }
  }
  return next;
}

export function createMemoryFirestore(): MemoryFirestore {
  const documents = new Map<string, MemoryFields>();

  const snapshot = (path: string): MemorySnapshot => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: reference(path).id,
      ref: reference(path),
      get: (field) => structuredClone(fieldAt(fields, field)),
      data: () => (fields === undefined ? undefined : structuredClone(fields)),
    };
  };

  async function runTransaction<T>(work: (tx: MemoryTransaction) => Promise<T>): Promise<T> {
    const writes: Array<() => void> = [];
    const creates: string[] = [];
    const pending = new Map<string, MemoryFields | undefined>();
    const current = (path: string) => (pending.has(path) ? pending.get(path) : documents.get(path));
    function read(target: MemoryCollectionReference): Promise<MemoryQuerySnapshot>;
    function read(target: MemoryReference): Promise<MemorySnapshot>;
    async function read(
      target: MemoryReference | MemoryCollectionReference,
    ): Promise<MemorySnapshot | MemoryQuerySnapshot> {
      if (writes.length > 0) throw new Error('Firestore transactions require all reads before any write.');
      if (!('kind' in target)) return snapshot(target.path);
      const prefix = `${target.path}/`;
      const docs = [...documents.keys()]
        .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
        .sort()
        .map(snapshot);
      return { docs, size: docs.length, empty: docs.length === 0 };
    }
    const tx: MemoryTransaction = {
      get: read,
      set(target, fields, options) {
        const value = options?.merge
          ? deepMerged(current(target.path) ?? {}, fields)
          : options?.mergeFields
            ? { ...structuredClone(current(target.path) ?? {}),
              ...Object.fromEntries(options.mergeFields.map((field) => [field, structuredClone(fields[field])])) }
            : structuredClone(fields);
        pending.set(target.path, value);
        writes.push(() => documents.set(target.path, value));
        return tx;
      },
      update(target, fields) {
        const existing = current(target.path);
        if (existing === undefined) throw new Error(`No document to update: ${target.path}`);
        const value = merged(existing, fields);
        pending.set(target.path, value);
        writes.push(() => documents.set(target.path, value));
        return tx;
      },
      delete(target) {
        pending.set(target.path, undefined);
        writes.push(() => documents.delete(target.path));
        return tx;
      },
      create(target, fields) {
        const value = structuredClone(fields);
        creates.push(target.path);
        pending.set(target.path, value);
        writes.push(() => documents.set(target.path, value));
        return tx;
      },
    };
    const result = await work(tx);
    const existing = creates.find((path) => documents.has(path));
    if (existing !== undefined) throw new Error(`Document already exists: ${existing}`);
    for (const write of writes) write();
    return result;
  }

  return {
    db: {
      doc: reference,
      collection: (path) => ({ ...reference(path), kind: 'collection' as const }),
    },
    runTransaction,
    seed: (path, fields) => { documents.set(path, structuredClone(fields)); },
    read: (path) => {
      const fields = documents.get(path);
      return fields === undefined ? undefined : structuredClone(fields);
    },
    remove: (path) => { documents.delete(path); },
  };
}
