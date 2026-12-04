import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TurnPhaseCoordinator from './TurnPhaseCoordinator';
import { useSessionStore } from '@/store/useSessionStore';
import type { FleetTickerState, WolfAttackMemberView } from '@/types/game';
import {
  emptyFleetTickerState, FLEET_TICKER_PRIORITIES, publishFleetTicker,
} from '../../functions/src/fleetTickerState';

const transport = vi.hoisted(() => ({
  begin: vi.fn(), subscribe: vi.fn(), receive: undefined as undefined | ((view: WolfAttackMemberView | null) => void),
}));
vi.mock('@/lib/sessionService', () => ({ beginOpenAirspacePhase: transport.begin }));
vi.mock('@/lib/firestore', () => ({ subscribeWolfAttackMemberView: transport.subscribe }));

function audience(overrides: Partial<WolfAttackMemberView> = {}): WolfAttackMemberView {
  return {
    type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
    turn: 2, revision: 1, status: 'declared', phase: 'active', currentStep: 'targeting', range: null,
    deadlineAt: '2026-09-06T12:05:00.000Z', serverTime: '2026-09-06T12:00:00.000Z',
    visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
    results: [], ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:00:00.000Z'));
  transport.begin.mockReset().mockResolvedValue(undefined);
  transport.receive = undefined;
  transport.subscribe.mockReset().mockImplementation((_id, receive) => {
    transport.receive = receive;
    receive(null);
    return vi.fn();
  });
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'u1',
    createdAt: '2026-09-06T12:00:00.000Z', updatedAt: '2026-09-06T12:00:00.000Z', currentTurn: 2,
    turnPhase: { turn: 2, teamPhaseEndsAt: '2026-09-06T12:00:01.000Z',
      openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
  }, { uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
    joinedAt: '2026-09-06T12:00:00.000Z' });
  useSessionStore.getState().setConnection('live');
});
afterEach(() => vi.useRealTimers());

async function mountAndReceive(view: WolfAttackMemberView) {
  render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { transport.receive?.(view); });
}

it('does not repeatedly open normal airspace during a current declared attack', async () => {
  await mountAndReceive(audience());
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(transport.begin).not.toHaveBeenCalled();
});

it('cancels the pending clock promotion when the attack locks before the deadline', async () => {
  render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(500); });
  await act(async () => { transport.receive?.(audience({ currentStep: 'medium-range', range: 'medium' })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(transport.begin).not.toHaveBeenCalled();
});

it('does not resume pending observed work when an attack locks before effect cleanup', async () => {
  let finish!: () => void;
  transport.begin.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the original session.');
  await act(async () => { useSessionStore.getState().setSession({ ...session }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });

  await act(async () => { transport.receive?.(audience()); finish(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
});

it.each([
  ['another session', { sessionId: 's2' }], ['an old cycle', { turn: 1 }],
  ['resolved', { status: 'resolved' as const, currentStep: 'resolved' as const }],
])('retains ordinary Team promotion when the audience is %s', async (_label, overrides) => {
  await mountAndReceive(audience(overrides));
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledWith(2);
});

// #530: a declaration re-restricts the window this console already saw opened, and publishes its
// airspace ticker entry in the same session write. The attack view is a separate document and can
// arrive after that snapshot. The server refuses a handoff during the attack hold, so the console
// reads the declaration from the session it already holds and does not ask. Every legitimate open
// still happens: a re-restriction with no declaration behind it, a new cycle, a late first view and
// a reload.
const declarationTicker = { revision: 3, nextSequence: 4, replayCursor: 0, current: {
  id: 'ticker-3', sequence: 3, source: 'automatic' as const, priority: 50, text: 'AIRSPACE CLOSED',
  tone: 'normal' as const, gap: 'long' as const, sourceId: 'wolf-attack:2', passCount: 1,
  createdAt: '2026-09-06T12:00:02.000Z' }, queued: [], draining: [], dismissed: [] };

async function openThenReRestrict(declared: boolean) {
  const view = render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
  const session = useSessionStore.getState().session;
  if (!session?.turnPhase) throw new Error('Expected the restricted session.');
  const opened = { ...session.turnPhase, airspace: { ...session.turnPhase.airspace, state: 'lifted' as const } };
  await act(async () => { useSessionStore.getState().setSession({ ...session, turnPhase: opened }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  // The same window, restricted again. A declaration's snapshot also carries its ticker entry; the
  // attack view is still on its way.
  await act(async () => { useSessionStore.getState().setSession({ ...session, turnPhase: { ...opened,
    airspace: { ...opened.airspace, state: 'restricted' as const } },
  ...(declared ? { fleetTicker: declarationTicker } : {}) }); });
  return view;
}

it('does not ask again when a declaration re-restricts an opened window before its attack view arrives', async () => {
  await openThenReRestrict(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  await act(async () => { transport.receive?.(audience()); });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
});

it('still opens a re-restricted window when no declared attack arrives', async () => {
  await openThenReRestrict(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(transport.begin).toHaveBeenCalledTimes(2);
  expect(transport.begin).toHaveBeenLastCalledWith(2);
});

it('opens at once after a reload into a re-restricted window with no declared attack', async () => {
  const view = await openThenReRestrict(false);
  view.unmount();
  render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledTimes(2);
});

it('opens the next cycle\'s window at its deadline after the last one was opened', async () => {
  await openThenReRestrict(true);
  await act(async () => { transport.receive?.(audience()); });
  const session = useSessionStore.getState().session;
  if (!session?.turnPhase) throw new Error('Expected the session.');
  await act(async () => { useSessionStore.getState().setSession({ ...session, currentTurn: 3, turnPhase: {
    turn: 3, teamPhaseEndsAt: '2026-09-06T12:00:05.000Z', openAirspaceEndsAt: '2026-09-06T12:40:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false } } }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(transport.begin).toHaveBeenCalledTimes(2);
  expect(transport.begin).toHaveBeenLastCalledWith(3);
});

it('opens at once on a device whose first view of the window comes long after its deadline', async () => {
  vi.setSystemTime(new Date('2026-09-06T12:10:00.000Z'));
  render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(500); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
});

// #530: under load the attack view can drop to nothing for a moment (a cached snapshot or a reopened
// listener) while the attack is still declared. The attack hold still refuses the handoff, so a
// console that saw this cycle's attack declared waits for the view to report the attack resolved.
it('keeps holding the airspace through a momentary loss of a declared attack view', async () => {
  await mountAndReceive(audience());
  await act(async () => { transport.receive?.(null); });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(transport.begin).not.toHaveBeenCalled();
});

it('opens the airspace once the declared attack\'s view reports it resolved', async () => {
  await mountAndReceive(audience());
  await act(async () => { transport.receive?.(null); });
  await act(async () => { transport.receive?.(audience({ status: 'resolved', currentStep: 'resolved', revision: 2 })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledWith(2);
});

it('keeps holding the airspace when a reconnect restarts the attack view', async () => {
  await mountAndReceive(audience());
  await act(async () => { useSessionStore.getState().setConnection('connecting'); });
  await act(async () => { useSessionStore.getState().setConnection('live'); });
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(30_000); });
  expect(transport.subscribe).toHaveBeenCalledTimes(2);
  expect(transport.begin).not.toHaveBeenCalled();
});

// #530: the server's airspace broadcast can add a newer "restricted" entry after the declaration's
// entry. Only a lift ends the declaration's hold.
it('keeps holding when a newer restricted airspace entry follows the declaration', async () => {
  await openThenReRestrict(true);
  const session = useSessionStore.getState().session;
  if (!session?.fleetTicker?.current) throw new Error('Expected the declaration ticker.');
  const restricted = { ...session.fleetTicker.current, id: 'ticker-4', sequence: 4, sourceId: 'airspace:2:restricted' };
  await act(async () => { useSessionStore.getState().setSession({ ...session, fleetTicker: {
    ...session.fleetTicker!, nextSequence: 5, queued: [restricted] } }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
});

// #530 review: the ticker the server really produces. Each airspace publish retires the current
// airspace entry into `draining` (functions/src/fleetTickerState.ts), so once a newer restricted
// broadcast follows a declaration, the declaration is draining and the restricted entry is current.
// These fixtures are built with the server's own reducers, in the order its callables apply them.
const atc = (sourceId: string, text = 'AIRSPACE CLOSED') => ({
  source: 'automatic' as const, priority: FLEET_TICKER_PRIORITIES.airspace, passCount: 1, text,
  tone: 'normal' as const, gap: 'long' as const, sourceId,
});

function declaredThenReRestricted() {
  const lifted = publishFleetTicker('s1', emptyFleetTickerState(), atc('airspace:2:lifted', 'AIRSPACE OPEN'),
    '2026-09-06T12:00:01.000Z');
  const declared = publishFleetTicker('s1', lifted, atc('wolf-attack:2'), '2026-09-06T12:00:02.000Z');
  return publishFleetTicker('s1', declared, atc('airspace:2:restricted'), '2026-09-06T12:00:03.000Z');
}

async function openThenReRestrictWith(fleetTicker: FleetTickerState) {
  render(<TurnPhaseCoordinator />);
  await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
  const session = useSessionStore.getState().session;
  if (!session?.turnPhase) throw new Error('Expected the restricted session.');
  const opened = { ...session.turnPhase, airspace: { ...session.turnPhase.airspace, state: 'lifted' as const } };
  await act(async () => { useSessionStore.getState().setSession({ ...session, turnPhase: opened }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  await act(async () => { useSessionStore.getState().setSession({ ...session, fleetTicker, turnPhase: { ...opened,
    airspace: { ...opened.airspace, state: 'restricted' as const } } }); });
}

it('keeps holding when the server has drained the declaration behind a newer restricted broadcast', async () => {
  const ticker = declaredThenReRestricted();
  expect(ticker.current?.sourceId).toBe('airspace:2:restricted');
  expect(ticker.draining.map(entry => entry.sourceId)).toContain('wolf-attack:2');
  await openThenReRestrictWith(ticker);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(transport.begin).toHaveBeenCalledTimes(1);
});

it('asks to open the airspace again once a lift follows the drained declaration', async () => {
  const ticker = publishFleetTicker('s1', declaredThenReRestricted(),
    atc('wolf-attack-airspace-reopened:2', 'AIRSPACE OPEN'), '2026-09-06T12:00:04.000Z');
  expect(ticker.current?.sourceId).toBe('wolf-attack-airspace-reopened:2');
  expect(ticker.draining.map(entry => entry.sourceId)).toContain('wolf-attack:2');
  await openThenReRestrictWith(ticker);
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledTimes(2);
  expect(transport.begin).toHaveBeenLastCalledWith(2);
});

it('does not read a Press dispatch that carries a declaration-shaped source as a declaration', async () => {
  const ticker = publishFleetTicker('s1', emptyFleetTickerState(), {
    source: 'press', priority: FLEET_TICKER_PRIORITIES.press, text: 'WOLVES SIGHTED NEAR THE FLEET',
    tone: 'normal', gap: 'standard', sourceId: 'wolf-attack:2',
  }, '2026-09-06T12:00:02.000Z');
  expect(ticker.current).toMatchObject({ source: 'press', sourceId: 'wolf-attack:2' });
  await openThenReRestrictWith(ticker);
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(transport.begin).toHaveBeenCalledTimes(2);
  expect(transport.begin).toHaveBeenLastCalledWith(2);
});
