import { expect, it, vi } from 'vitest';

// #672 review S4: the rules let a facilitator list P.D.F. news relay records only through a query whose
// filters prove each result is a relay record of this session (rules are not filters). The facilitator's
// listener must ask with exactly those filters, or the record is refused and reads as unavailable.

type Reference = { path?: string; constraints?: unknown[] };
const listeners = vi.hoisted(() => [] as {
  reference: Reference; next: (snapshot: unknown) => void; error?: (error: unknown) => void;
}[]);
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, path: string) => ({ path })),
  connectFirestoreEmulator: vi.fn(),
  doc: vi.fn((_db: unknown, path: string) => ({ path })),
  getDocFromServer: vi.fn(),
  getFirestore: vi.fn(),
  onSnapshot: vi.fn((reference: Reference, optionsOrNext: unknown, nextOrError: unknown, maybeError: unknown) => {
    const next = (typeof optionsOrNext === 'function' ? optionsOrNext : nextOrError) as (snapshot: unknown) => void;
    const error = (typeof optionsOrNext === 'function' ? nextOrError : maybeError) as ((error: unknown) => void) | undefined;
    listeners.push({ reference, next, ...(error ? { error } : {}) });
    return vi.fn();
  }),
  orderBy: vi.fn((field: string, direction: string) => ({ orderBy: field, direction })),
  limit: vi.fn((count: number) => ({ limit: count })),
  query: vi.fn((source: Reference, ...constraints: unknown[]) => ({ path: source.path, constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ where: field, op, value })),
  Timestamp: class MockTimestamp {},
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({ emulatorPorts: { firestore: 8080 }, useEmulators: false }));

const { subscribeGmPdfNewsRelayAudits } = await import('./firestore');

it('lists the facilitator relay record through the session and record-type filters the rules require', () => {
  listeners.length = 0;
  const onAudits = vi.fn();
  subscribeGmPdfNewsRelayAudits('s1', onAudits);

  expect(listeners).toHaveLength(1);
  expect(listeners[0]!.reference).toEqual({ path: 'sessions/s1/pdfNewsRelayAudits', constraints: expect.arrayContaining([
    { where: 'type', op: '==', value: 'pdf-news-relay-audit' },
    { where: 'sessionId', op: '==', value: 's1' },
  ]) });
  expect(listeners[0]!.reference.constraints).toHaveLength(2);
  listeners[0]!.next({ metadata: { fromCache: false }, docs: [{ id: 'relay-1', data: () => ({
    type: 'pdf-news-relay-audit', sessionId: 's1', requestId: 'relay-1', actorRoleId: 'refinery-124-pdf-colonel',
    groupId: 'fleet-1', cycle: 1, text: 'Outer marker clear.', handedToPress: true,
    createdAt: '2026-12-04T12:00:00.000Z',
  }) }] });
  expect(onAudits).toHaveBeenLastCalledWith([expect.objectContaining({ requestId: 'relay-1', text: 'Outer marker clear.' })]);
});
