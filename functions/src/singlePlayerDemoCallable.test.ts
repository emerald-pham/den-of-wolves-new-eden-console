import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  currentTurn: 0,
  connectedIds: ['u1'] as string[],
  phase: 'lobby',
  sessionOverrides: {} as Record<string, unknown>,
  playerOverrides: {} as Record<string, unknown>,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => path,
    collection: (path: string) => ({
      path,
      where: () => ({ path: `${path}/connected` }),
    }),
    runTransaction: async (callback: (tx: unknown) => unknown) =>
      callback({ get: mock.get, update: mock.update, set: mock.set }),
  }),
  FieldValue: { delete: () => 'delete-field', serverTimestamp: () => 'server-time' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));

vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
  onCall: (handler: unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: vi.fn() }));

import { startSinglePlayerDemo } from './index';

const request = (data: Record<string, unknown> = { sessionId: 's1' }) => ({
  data,
  auth: { uid: 'u1' },
}) as CallableRequest<Record<string, unknown>>;

function snapshot(path: string) {
  if (path === 'sessions/s1') {
    return {
      exists: true,
      get: (key: string) => ({
        phase: mock.phase,
        currentTurn: mock.currentTurn,
        capybaraEnabled: true,
        dioneEnabled: true,
        shipSurvivors: {},
        fleetSurvivorPopulationAdjustment: 0,
        maintenanceCycles: {},
        shuttleFuelled: {},
        ...mock.sessionOverrides,
      } as Record<string, unknown>)[key],
    };
  }
  if (path === 'sessions/s1/players/u1') {
    return { exists: true, get: (key: string) =>
      ({ connected: true, role: 'player', ...mock.playerOverrides } as Record<string, unknown>)[key] };
  }
  return {
    docs: mock.connectedIds.map((id) => ({
      id,
      exists: true,
      get: (key: string) => ({ connected: true, role: 'player' } as Record<string, unknown>)[key],
    })),
  };
}

beforeEach(() => {
  mock.currentTurn = 0;
  mock.connectedIds = ['u1'];
  mock.phase = 'lobby';
  mock.sessionOverrides = {};
  mock.playerOverrides = {};
  mock.update.mockReset();
  mock.set.mockReset();
  mock.get.mockImplementation(async (ref: string | { path: string }) =>
    snapshot(typeof ref === 'string' ? ref : ref.path));
});

it('starts Turn One for the only connected player and writes the shared transition', async () => {
  await expect(startSinglePlayerDemo.run(request())).resolves.toMatchObject({
    currentTurn: 1,
    turnStartAnnouncement: expect.objectContaining({ turn: 1 }),
    turnPhase: expect.objectContaining({ turn: 1 }),
  });
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({ currentTurn: 1 }));
  expect(mock.update).toHaveBeenCalledWith('sessions/s1', expect.objectContaining({
    singlePlayerDemo: expect.objectContaining({
      status: 'active',
      finalCycle: 1,
    }),
  }));
  // A lone demo player cannot clear a GM briefing hold, so Cycle 1 must not be held (#516).
  const sessionWrite = mock.update.mock.calls.find(([ref]) => ref === 'sessions/s1')?.[1] as
    { turnStartAnnouncement?: { turn?: number }; turnPhase?: { turn?: number; timerPause?: unknown } };
  expect(sessionWrite.turnStartAnnouncement).toMatchObject({ turn: 1 });
  expect(sessionWrite.turnPhase?.timerPause).toBeUndefined();
  expect(mock.set).not.toHaveBeenCalledWith('sessions/s1/turnInterstitials/1', expect.anything());
});

it('rejects the demo when another player is connected or Turn Zero has ended', async () => {
  mock.connectedIds = ['u1', 'u2'];
  await expect(startSinglePlayerDemo.run(request())).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update).not.toHaveBeenCalled();

  mock.connectedIds = ['u1'];
  mock.currentTurn = 1;
  await expect(startSinglePlayerDemo.run(request())).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect(mock.update).not.toHaveBeenCalled();
});

// 0.6.3 (#691 items 1 and 2): the demo enters cycle 1 the way a game start does. It stores shuttle
// control for the lone player's docked craft, so the Shuttle console mounts its control and offers the
// Blacksmith, and it stores the fuel record with every docked shuttle unfuelled. A stored record or
// control is never replaced.
describe('the demo seeds shuttle control and the fuel record (#691)', () => {
  beforeEach(() => {
    mock.sessionOverrides = {
      activeRoleIds: ['admiral', 'icebreaker-engineer', 'wing-commander'],
      activeVesselIds: ['aegis', 'icebreaker'],
      shuttleFuelled: undefined,
    };
    mock.playerOverrides = { assignedRoleId: 'icebreaker-engineer' };
  });
  const sessionWrite = () => mock.update.mock.calls.find(([ref]) => ref === 'sessions/s1')?.[1] as Record<string, unknown>;

  it('gives the lone player control of their role\'s docked Blacksmith', async () => {
    await startSinglePlayerDemo.run(request());
    expect(sessionWrite().shuttleControl).toEqual({
      blacksmith: { shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'u1', holderUid: 'u1', revision: 0 },
    });
  });

  it('stores every docked shuttle as unfuelled', async () => {
    await startSinglePlayerDemo.run(request());
    const fuelled = sessionWrite().shuttleFuelled as Record<string, unknown>;
    expect(fuelled).toMatchObject({ blacksmith: false, starlight: false });
    expect(Object.values(fuelled).every((value) => value === false)).toBe(true);
  });

  it('never replaces a stored fuel record or shuttle control', async () => {
    mock.sessionOverrides = { ...mock.sessionOverrides, shuttleFuelled: { blacksmith: true }, shuttleControl: {} };
    await startSinglePlayerDemo.run(request());
    expect(sessionWrite()).not.toHaveProperty('shuttleFuelled');
    expect(sessionWrite()).not.toHaveProperty('shuttleControl');
  });
});
