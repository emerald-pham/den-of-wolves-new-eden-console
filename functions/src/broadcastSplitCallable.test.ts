import { beforeEach, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import {
  emptyFleetTickerState, fleetTickerAudienceView, publishFleetTicker, repartitionFleetTicker,
  type FleetTickerState,
} from './fleetTickerState';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet). Press dispatches and the Admiral's
// warning are ship-originated broadcasts, so they reach only their own part.

const mock = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), set: vi.fn(), receipts: new Map<string, Record<string, unknown>>(),
  post: 'press-officer', fleetGroupId: 'fleet-1',
  session: {} as Record<string, unknown>,
  randomUUID: vi.fn(() => 'dispatch-new'),
}));
vi.mock('node:crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:crypto')>(), randomUUID: mock.randomUUID,
}));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path, collection: (path: string) => path,
    runTransaction: (callback: (tx: unknown) => unknown) => callback({ get: mock.get, update: mock.update, set: mock.set }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

import { dismissPressDispatch, publishPressDispatch, setFleetRedAlert } from './index';

const now = '2026-12-02T10:00:00.000Z';
const atc = {
  source: 'automatic' as const, priority: 50, text: 'AIRSPACE CONTROL // AIRSPACE CLOSED',
  tone: 'normal' as const, gap: 'long' as const, passCount: 1, sourceId: 'airspace:2:restricted',
};
const turnPhase = {
  turn: 2, teamPhaseEndsAt: '2099-12-02T10:05:00.000Z', openAirspaceEndsAt: '2099-12-02T10:20:00.000Z',
  airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
};

/** Fleet-1 holds AEGIS, Dione and the Press Officer; fleet-2 holds Shepherd. */
function splitTicker(): FleetTickerState {
  let ticker = repartitionFleetTicker(publishFleetTicker('s1', emptyFleetTickerState(), atc, now), {
    groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1'] }, { id: 'fleet-2', sourceGroupIds: ['fleet-1'] }],
    pressGroupId: 'fleet-1', aegisGroupId: 'fleet-1', salt: 'salt-for-test',
  }, now);
  // An earlier report Press filed while taxied to fleet-2 keeps running there.
  ticker = publishFleetTicker('s1', ticker, {
    source: 'press', priority: 50, text: 'SNN // AWAY REPORT', tone: 'normal', gap: 'long',
    sourceId: 'd-away', audienceGroupId: 'fleet-2',
  }, now);
  return publishFleetTicker('s1', ticker, {
    source: 'press', priority: 50, text: 'SNN // HOME REPORT', tone: 'normal', gap: 'long',
    sourceId: 'd-home', audienceGroupId: 'fleet-1',
  }, now);
}

const sessionUpdate = () => mock.update.mock.calls.find(([path]) => path === 'sessions/s1')?.[1] as
  Record<string, unknown> | undefined;
// One request helper serves three callables with different typed payloads.
const request = (data: Record<string, unknown>) =>
  ({ data: { sessionId: 's1', ...data }, auth: { uid: 'u1' } }) as unknown as CallableRequest<never>;

beforeEach(() => {
  Object.assign(mock, { post: 'press-officer', fleetGroupId: 'fleet-1' });
  mock.session = {
    phase: 'active', currentTurn: 2, turnPhase, pressEnabled: true, pressHolderUid: 'u1',
    fleetRedAlert: { active: false, revision: 2 },
    pressDispatch: { dispatches: [
      { id: 'd-away', text: 'SNN // AWAY REPORT' }, { id: 'd-home', text: 'SNN // HOME REPORT' },
    ], revision: 4 },
    fleetTicker: JSON.parse(JSON.stringify(splitTicker())),
  };
  mock.randomUUID.mockReturnValue('dispatch-new');
  mock.update.mockReset();
  mock.set.mockReset();
  mock.receipts.clear();
  mock.set.mockImplementation((path: string, value: Record<string, unknown>) => { mock.receipts.set(path, value); });
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes('/commandReceipts/')) {
      const value = mock.receipts.get(path);
      return { exists: value !== undefined, get: (key: string) => value?.[key] };
    }
    if (path.endsWith('/players')) {
      return { docs: ['admiral', 'executive-officer', 'wing-commander'].map(post => ({ exists: true,
        get: (key: string) => ({ connected: true, role: 'player', activeConsoleRoleId: post } as Record<string, unknown>)[key] })) };
    }
    const fields: Record<string, unknown> = path.includes('/players/')
      ? { role: 'player', activeConsoleRoleId: mock.post, assignedRoleId: null, seatId: null, connected: true,
        fleetGroupId: mock.fleetGroupId }
      : mock.session;
    return { exists: true, id: path.includes('/players/') ? 'u1' : 's1', get: (key: string) => fields[key] };
  });
});

it('publishes a Press dispatch only into the Press Officer\'s part of a split fleet', async () => {
  const otherPart = fleetTickerAudienceView(mock.session.fleetTicker, 'fleet-2');

  const reply = await publishPressDispatch.run(request({ text: 'Convoy sighted', expectedRevision: 4 }));

  const update = sessionUpdate()!;
  expect(fleetTickerAudienceView(update.fleetTicker, 'fleet-2')).toEqual(otherPart);
  const ownPart = fleetTickerAudienceView(update.fleetTicker, 'fleet-1');
  expect([ownPart.current, ...ownPart.queued].map((entry) => entry?.text)).toContain('SNN // Convoy sighted');
  // The shared airspace flag would otherwise tell other parts that Press spoke.
  expect(update).not.toHaveProperty('turnPhase');
  expect(reply).toEqual({ dispatches: [
    { id: 'd-home', text: 'SNN // HOME REPORT' }, { id: 'dispatch-new', text: 'SNN // Convoy sighted' },
  ], revision: 5 });
});

it('refuses to withdraw a dispatch that runs only in another part of the fleet', async () => {
  await expect(dismissPressDispatch.run(request({ dispatchId: 'd-away', expectedRevision: 4 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('withdraws a dispatch in the Press Officer\'s part without touching other parts', async () => {
  const otherPart = fleetTickerAudienceView(mock.session.fleetTicker, 'fleet-2');

  const reply = await dismissPressDispatch.run(request({ dispatchId: 'd-home', expectedRevision: 4 }));

  const update = sessionUpdate()!;
  expect(fleetTickerAudienceView(update.fleetTicker, 'fleet-2')).toEqual(otherPart);
  const ownPart = fleetTickerAudienceView(update.fleetTicker, 'fleet-1');
  expect([ownPart.current, ...ownPart.queued].map((entry) => entry?.sourceId)).not.toContain('d-home');
  // With no dispatch left, the Press part falls back to the current airspace status.
  expect(ownPart.current?.text).toBe('AIRSPACE CONTROL // AIRSPACE CLOSED');
  expect(update.pressDispatch).toEqual({ dispatches: [{ id: 'd-away', text: 'SNN // AWAY REPORT' }], revision: 5 });
  expect(reply).toEqual({ dispatches: [], revision: 5 });
});

it('sends the Admiral\'s warning and Stand Down only to the part holding AEGIS', async () => {
  Object.assign(mock, { post: 'admiral' });
  const otherPart = fleetTickerAudienceView(mock.session.fleetTicker, 'fleet-2');

  await setFleetRedAlert.run(request({ active: true, expectedRevision: 2 }));
  const raised = sessionUpdate()!;
  expect(fleetTickerAudienceView(raised.fleetTicker, 'fleet-2')).toEqual(otherPart);
  expect(fleetTickerAudienceView(raised.fleetTicker, 'fleet-1').current).toMatchObject({ source: 'admiral' });
  expect(raised).not.toHaveProperty('turnPhase');

  mock.session = { ...mock.session, fleetTicker: raised.fleetTicker, fleetRedAlert: raised.fleetRedAlert };
  mock.update.mockReset();
  await setFleetRedAlert.run(request({ active: false, expectedRevision: 3 }));
  const stoodDown = sessionUpdate()!;
  expect(fleetTickerAudienceView(stoodDown.fleetTicker, 'fleet-2')).toEqual(otherPart);
  expect(fleetTickerAudienceView(stoodDown.fleetTicker, 'fleet-1').current)
    .toMatchObject({ sourceId: 'red-alert:4', passCount: 2 });
});

it('keeps a part\'s broadcasts out of the event stream every member can list', async () => {
  const tickerEvents = () => mock.set.mock.calls.filter(([path]) => String(path).includes('/events/fleet-ticker-'));

  await publishPressDispatch.run(request({ text: 'Convoy sighted', expectedRevision: 4 }));
  await dismissPressDispatch.run(request({ dispatchId: 'd-home', expectedRevision: 4 }));
  Object.assign(mock, { post: 'admiral' });
  await setFleetRedAlert.run(request({ active: true, expectedRevision: 2 }));

  expect(tickerEvents()).toEqual([]);
});

it('brings the automatic airspace copy up to date in every part, not only the combined stream', async () => {
  // A deploy that rewords automatic copy may land while the fleet is split (#645 N4).
  const stale = (value: unknown): unknown => Array.isArray(value) ? value.map(stale)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) =>
      [key, key === 'text' && entry === atc.text ? 'AIRSPACE CONTROL // OLD WORDING' : stale(entry)]))
    : value;
  // Fleet-2 hears only the airspace status, so it stays that part's current entry.
  const ticker = publishFleetTicker('s1', repartitionFleetTicker(publishFleetTicker('s1', emptyFleetTickerState(), atc, now), {
    groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1'] }, { id: 'fleet-2', sourceGroupIds: ['fleet-1'] }],
    pressGroupId: 'fleet-1', aegisGroupId: 'fleet-1', salt: 'salt-for-test',
  }, now), { source: 'press', priority: 50, text: 'SNN // HOME REPORT', tone: 'normal', gap: 'long',
    sourceId: 'd-home', audienceGroupId: 'fleet-1' }, now);
  mock.session.pressDispatch = { dispatches: [{ id: 'd-home', text: 'SNN // HOME REPORT' }], revision: 4 };
  mock.session.fleetTicker = stale(JSON.parse(JSON.stringify(ticker)));
  expect(JSON.stringify(fleetTickerAudienceView(mock.session.fleetTicker, 'fleet-2'))).toContain('OLD WORDING');

  await publishPressDispatch.run(request({ text: 'Convoy sighted', expectedRevision: 4 }));

  const update = sessionUpdate()!;
  const otherPart = fleetTickerAudienceView(update.fleetTicker, 'fleet-2');
  expect(JSON.stringify(otherPart)).not.toContain('OLD WORDING');
  expect(otherPart.current?.text).toBe(atc.text);
});
