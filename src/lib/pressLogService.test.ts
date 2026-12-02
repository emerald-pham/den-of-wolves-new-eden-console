import { expect, it, vi } from 'vitest';

const firestore = vi.hoisted(() => ({
  listener: undefined as undefined | ((snapshot: unknown) => void),
  constraints: [] as unknown[],
}));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, path: string) => ({ path })),
  limit: vi.fn((count: number) => ({ limit: count })),
  orderBy: vi.fn((field: string, direction: string) => ({ orderBy: field, direction })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ where: field, op, value })),
  query: vi.fn((_collection: unknown, ...constraints: unknown[]) => { firestore.constraints = constraints; return {}; }),
  onSnapshot: vi.fn((_query: unknown, _options: unknown, next: (snapshot: unknown) => void) => {
    firestore.listener = next; return vi.fn();
  }),
}));
vi.mock('./firestore', () => ({ db: vi.fn() }));
const { subscribePressLog } = await import('./pressLogService');

const entry = (id: string, recordedAt: string) => ({ id, data: () => ({
  type: 'pdf-news-relay', sourceId: id, text: `Relay ${id}`, cycle: 2, recordedAt,
}) });

it('reads only the Press part of a split fleet, newest first, without a composite index (#649)', () => {
  const onEntries = vi.fn();
  subscribePressLog('s1', onEntries, vi.fn(), ['aegis', 'refinery-124']);

  expect(firestore.constraints).toEqual([{ where: 'audienceShipId', op: 'in', value: ['aegis', 'refinery-124'] }]);
  firestore.listener!({ metadata: { fromCache: false }, docs: [
    entry('older', '2026-12-02T10:00:00.000Z'), entry('newer', '2026-12-02T11:00:00.000Z'),
  ] });
  expect(onEntries).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: 'newer' }), expect.objectContaining({ id: 'older' }),
  ]);
});

it('keeps the fleet-wide newest-first query for a fleet that is not split', () => {
  subscribePressLog('s1', vi.fn(), vi.fn());
  expect(firestore.constraints).toEqual([{ orderBy: 'recordedAt', direction: 'desc' }, { limit: 50 }]);
});
