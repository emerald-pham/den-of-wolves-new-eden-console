// L2.2 #244: found by the real-attack reconnect proof. A private attack-choice
// read whose reply arrives just after the browser accepts a newer server
// session snapshot is discarded as "authority changed" (correctly), but the
// panel then stayed on that error until the player pressed Refresh, holding the
// whole attack at targeting. The panel uses the real session module on the
// in-memory command transport; only the Firestore listener and the Firebase SDK
// are replaced.
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { setSessionCommandTransport } from '@/lib/sessionService';
import { acceptCallableSessionAuthority } from '@/lib/sessionSnapshotAuthority';
import type { AegisCommandAndControlView, GameSession, WolfAttackMemberView } from '@/types/game';
import AegisCommandAndControlPanel from './AegisCommandAndControlPanel';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/firebase', () => ({ auth: () => ({ currentUser: { uid: 'xo1' } }), functions: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/firestore', () => ({
  subscribeWolfAttackMemberView: vi.fn((sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView({
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId, attackId: 'attack-5', turn: 2, revision: 5,
      status: 'declared', phase: 'active', currentStep: 'targeting', range: null,
      deadlineAt: '2099-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z', visibility: 'members',
      redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'], results: [],
    });
    return vi.fn();
  }),
}));

let transport: InMemoryCommandTransport;
let restoreTransport: () => void = () => undefined;
let sessionId: string;
let snapshotSecond = 0;

const ready = (): AegisCommandAndControlView => ({
  type: 'aegis-command-and-control-view', sessionId, turn: 2, revision: 5,
  eligible: true, commanderAssigned: true, rerollsFinalized: true,
  targets: [{ rosterIndex: 0, shipId: 'wolf-fighter-wing' }],
});
const session = (): GameSession => ({ id: sessionId, name: 'Table', joinCode: '4821', phase: 'active', ownerUid: 'gm1',
  createdAt: '', updatedAt: '' });
/** The browser accepts a newer server session snapshot (another actor's change) while a read is in flight. */
const acceptNewerSnapshot = () => {
  snapshotSecond += 1;
  expect(acceptCallableSessionAuthority({ ...session(),
    updatedAt: new Date(Date.UTC(2026, 11, 1, 12, 0, snapshotSecond)).toISOString() }, 'xo1')).toBe(true);
};

beforeEach(() => {
  sessionId = `s-${crypto.randomUUID()}`;
  transport = createInMemoryCommandTransport();
  restoreTransport = setSessionCommandTransport(transport);
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity(session(), { uid: 'xo1', sessionId, displayName: 'Executive Officer', role: 'player', seatId: null,
    assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-a', joinedAt: '' });
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
});

afterEach(() => {
  restoreTransport();
  vi.useRealTimers();
});

/**
 * Let the panel's own retry timers run for this long. The panel paces raced
 * reads with real timers; fake ones keep the test from racing them under load.
 */
async function elapse(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

it('reads Command and Control again by itself when a newer session snapshot raced the first read', async () => {
  let reads = 0;
  transport.handle((callable) => {
    if (callable !== 'getAegisCommandAndControl') throw new Error(`Unexpected ${callable}`);
    reads += 1;
    if (reads === 1) acceptNewerSnapshot();
    return ready();
  });
  vi.useFakeTimers();
  render(<AegisCommandAndControlPanel />);

  await elapse(1_000);
  expect(screen.getByRole('button', { name: 'Pass Command and Control' })).toBeEnabled();
  expect(screen.queryByText(/session or authority changed/)).not.toBeInTheDocument();
});

it('stops after a bounded number of raced reads and leaves the refresh action to the player', async () => {
  transport.handle(() => { acceptNewerSnapshot(); return ready(); });
  vi.useFakeTimers();
  render(<AegisCommandAndControlPanel />);

  await elapse(1_000);
  expect(screen.getByText('The AEGIS Executive Officer session or authority changed before this response arrived.'))
    .toBeVisible();
  expect(screen.getByRole('button', { name: 'Refresh Command and Control' })).toBeEnabled();
  const attempts = transport.calls.length;
  await elapse(1_500);
  expect(transport.calls.length).toBe(attempts);
  expect(attempts).toBeLessThanOrEqual(3);
});
