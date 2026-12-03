import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { createCurrentMemberSessionReader } from './memberSessionCallable';
import { emptyFleetTickerState, publishFleetTicker, repartitionFleetTicker } from './fleetTickerState';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet). Members read the session only through
// this server projection, so it must not carry another part's broadcasts.

let records: Record<string, Record<string, unknown>>;
const snapshot = (path: string) => ({ id: path.split('/').at(-1), exists: !!records[path],
  data: () => records[path], get: (key: string) => records[path]?.[key] });
const db = { doc: (path: string) => ({ path }), collection: (path: string) => ({ path, collection: true }),
  runTransaction: async (read: (tx: unknown) => unknown) => read({ get: async ({ path, collection }: { path: string; collection?: boolean }) =>
    collection ? { docs: Object.keys(records).filter(key => key.startsWith(path + '/') && key.slice(path.length + 1).indexOf('/') < 0).map(snapshot) }
      : snapshot(path) }),
} as unknown as Firestore;
const projectSession = vi.fn((source: DocumentSnapshot, sessionId: string) => ({ ...source.data(), id: sessionId }));
const read = createCurrentMemberSessionReader({ db, projectSession });
const request = (uid: string) => ({ auth: { uid }, data: { sessionId: 's1' } });

const now = '2026-12-02T10:00:00.000Z';
const atc = {
  source: 'automatic' as const, priority: 50, text: 'AIRSPACE CONTROL // AIRSPACE OPEN',
  tone: 'normal' as const, gap: 'long' as const, passCount: 1, sourceId: 'airspace:2:lifted',
};
const convoy = {
  source: 'press' as const, priority: 50, text: 'SNN // CONVOY SIGHTED', tone: 'normal' as const,
  gap: 'long' as const, sourceId: 'd2',
};
const warning = {
  source: 'admiral' as const, priority: 80, text: 'ICSN ADMIRAL // RED ALERT', tone: 'danger' as const,
  sourceId: 'red-alert:3',
};
const pressDispatch = { dispatches: [{ id: 'd2', text: 'SNN // CONVOY SIGHTED' }], revision: 3 };
const fleetRedAlert = { active: true, revision: 3, text: 'RED ALERT' };

function splitTicker() {
  let ticker = repartitionFleetTicker(publishFleetTicker('s1', emptyFleetTickerState(), atc, now), {
    groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1'] }, { id: 'fleet-2', sourceGroupIds: ['fleet-1'] }],
    pressGroupId: 'fleet-1', aegisGroupId: 'fleet-1', salt: 'salt-for-test',
  }, now);
  ticker = publishFleetTicker('s1', ticker, { ...convoy, audienceGroupId: 'fleet-1' }, now);
  ticker = publishFleetTicker('s1', ticker, { ...warning, audienceGroupId: 'fleet-1' }, now);
  return JSON.parse(JSON.stringify(ticker)) as Record<string, unknown>;
}

beforeEach(() => {
  records = {
    'sessions/s1': { name: 'Table', phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione', 'shepherd'],
      turnPhase: { turn: 2 }, pressEnabled: true, pressHolderUid: 'press', pressDispatch, fleetRedAlert,
      fleetTicker: splitTicker(), shuttleDockings: [] },
    'sessions/s1/players/crew': { connected: true, role: 'player', fleetGroupId: 'fleet-2', connectionGeneration: 1,
      assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' },
    'sessions/s1/players/press': { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
      assignedRoleId: null, activeConsoleRoleId: 'press-officer' },
    'sessions/s1/fleetGroups/fleet-1': { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['press'] },
    'sessions/s1/fleetGroups/fleet-2': { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['crew'] },
  };
});

it('gives a reader in another part of a split fleet no Press dispatch or Admiral warning', async () => {
  const { session } = await read(request('crew'));
  const wire = JSON.stringify(session);

  expect(wire).not.toContain('CONVOY SIGHTED');
  expect(wire).not.toContain('RED ALERT');
  expect(session).not.toHaveProperty('fleetRedAlert');
  expect(session.pressDispatch).toEqual({ dispatches: [], revision: 0 });
  expect(session.fleetTicker).not.toHaveProperty('split');
  expect((session.fleetTicker as { current: { text: string } }).current.text).toBe('AIRSPACE CONTROL // AIRSPACE OPEN');
});

it('gives the Press Officer\'s part its dispatches and warning, and names the ships they reach', async () => {
  const { session } = await read(request('press'));
  const ticker = session.fleetTicker as { current: { text: string }; queued: { text: string }[] };

  expect(ticker).not.toHaveProperty('split');
  expect(ticker.current.text).toBe('ICSN ADMIRAL // RED ALERT');
  expect(ticker.queued.map(({ text }) => text)).toEqual(['SNN // CONVOY SIGHTED']);
  expect(session.pressDispatch).toEqual(pressDispatch);
  expect(session.fleetRedAlert).toEqual(fleetRedAlert);
  expect(session.broadcastAudience).toEqual({ vesselIds: ['aegis', 'dione'] });
});

it('projects an unsplit fleet\'s ticker, dispatches and alert unchanged', async () => {
  const unsplit = JSON.parse(JSON.stringify(publishFleetTicker('s1',
    publishFleetTicker('s1', emptyFleetTickerState(), atc, now), convoy, now))) as Record<string, unknown>;
  records['sessions/s1']!.fleetTicker = unsplit;
  delete records['sessions/s1/fleetGroups/fleet-2'];
  records['sessions/s1/fleetGroups/fleet-1'] = { id: 'fleet-1', vesselIds: ['aegis', 'dione', 'shepherd'],
    memberUids: ['press', 'crew'] };
  records['sessions/s1/players/crew']!.fleetGroupId = 'fleet-1';

  for (const uid of ['crew', 'press']) {
    const { session } = await read(request(uid));
    expect(session.fleetTicker).toEqual(unsplit);
    expect(session.pressDispatch).toEqual(pressDispatch);
    expect(session.fleetRedAlert).toEqual(fleetRedAlert);
    expect(session).not.toHaveProperty('broadcastAudience');
  }
});

it('gives a facilitator reading through the projection the combined stream without the split key', async () => {
  records['sessions/s1/players/gm'] = { connected: true, role: 'gm', connectionGeneration: 1 };
  const { session } = await read(request('gm'));
  const wire = JSON.stringify(session.fleetTicker);

  expect(wire).toContain('SNN // CONVOY SIGHTED');
  expect(wire).toContain('ICSN ADMIRAL // RED ALERT');
  expect(wire).not.toContain('salt-for-test');
  expect(session.fleetTicker).not.toHaveProperty('split');
});

it('claims no limited reach while the stored ticker has not yet been split for the parts', async () => {
  // A fleet split before this release keeps one stream until the next partition confirmation.
  records['sessions/s1']!.fleetTicker = JSON.parse(JSON.stringify(
    publishFleetTicker('s1', emptyFleetTickerState(), atc, now))) as Record<string, unknown>;
  const { session } = await read(request('press'));
  expect(session).not.toHaveProperty('broadcastAudience');
});

it('gives a member its own part stream, never the combined one, while the group count and ticker disagree', async () => {
  // Groups and ticker are written in one transaction; if they ever disagree,
  // only a facilitator may read the combined stream (#645 N1).
  delete records['sessions/s1/fleetGroups/fleet-1'];
  records['sessions/s1/fleetGroups/fleet-2'] = { id: 'fleet-2', vesselIds: ['aegis', 'dione', 'shepherd'],
    memberUids: ['crew'] };
  const { session } = await read(request('crew'));
  const wire = JSON.stringify(session.fleetTicker);

  expect(wire).not.toContain('CONVOY SIGHTED');
  expect(wire).not.toContain('RED ALERT');
  expect((session.fleetTicker as { current: { text: string } }).current.text).toBe('AIRSPACE CONTROL // AIRSPACE OPEN');
});
