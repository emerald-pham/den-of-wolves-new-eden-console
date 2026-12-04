import { act, fireEvent, render as renderView, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import TurnStartAnnouncement from './TurnStartAnnouncement';
let transport: InMemoryCommandTransport;
const render = (ui: ReactElement) => renderView(
  <CommandClientContext.Provider value={createCommandClient(transport)}>{ui}</CommandClientContext.Provider>);
/** Cycle-briefing clears that reached the in-memory server. */
const clears = () => transport.calls.filter(({ callable }) => callable === 'clearTurnAdvanceInterstitial').map(({ payload }) => payload);
const phase = {turn: 2, teamPhaseEndsAt: '2026-10-03T01:05:00.000Z',
  openAirspaceEndsAt: '2026-10-03T01:20:00.000Z',
  airspace: {state: 'restricted' as const, tickerActive: true, pressAccess: false},
  timerPause: {reason: 'turn-interstitial' as const, window: 'restricted' as const,
    remainingMs: 300000, pausedAt: '2026-10-03T01:00:00.000Z'}};
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-03T01:10:00.000Z'));
  useSessionStore.getState().reset();
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSession({id: 's1',name:'PC07',joinCode:'123456',ownerUid:'u1',phase:'active',
    currentTurn:2,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',
    turnStartAnnouncement:{turn:2,survivorPopulation:242500},turnPhase:phase});
  useSessionStore.getState().setMe({uid:'gm1',sessionId:'s1',role:'gm',displayName:'GM',seatId:null,joinedAt:''});
  useSessionStore.getState().setGmInstance({id:'gm-instance',sessionId:'s1',uid:'gm1',name:'GM',claimedAt:'',deviceLabel:'test'});
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  // The in-memory server clears the exact held briefing; the session projection still ends the hold.
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'cleared', cycle: payload.expectedCycle,
    pausedAt: payload.expectedPausedAt, turnPhase: phase }));
});
afterEach(() => vi.useRealTimers());
it('restores an uncleared interstitial on reconnect, hides its timer and exposes one explicit clear', async () => {
  render(<TurnStartAnnouncement />);
  expect(screen.getByText('CYCLE 2')).toBeInTheDocument();
  expect(screen.queryByRole('status',{name:/Airspace closed/,hidden:true})).not.toBeInTheDocument();
  const clear = screen.getByRole('button',{name:'Clear cycle briefing // resume clock'});
  expect(clear.closest('[aria-hidden="true"]')).toBeNull();
  for(let i=0;i<4;i++) act(() => vi.advanceTimersByTime(3000));
  expect(document.querySelector('.intrusion--fleet')).toBeInTheDocument();
  await act(async () => fireEvent.click(clear));
  expect(clears()).toEqual([{sessionId:'s1',expectedCycle:2,expectedPausedAt:phase.timerPause.pausedAt,requestId:expect.any(String)}]);
  act(() => useSessionStore.getState().setSession({...useSessionStore.getState().session!,
    turnPhase:{...phase,timerPause:undefined} as never}));
  expect(document.querySelector('.intrusion--fleet')).not.toBeInTheDocument();
});
it('keeps the same clear identity after a temporary error and blocks offline dismissal', async () => {
  transport.handle(() => { throw new Error('raw transport detail: CIC link unavailable'); });
  render(<TurnStartAnnouncement />);
  const clear = screen.getByRole('button',{name:'Clear cycle briefing // resume clock'});
  await act(async () => fireEvent.click(clear));
  expect(screen.getByRole('alert')).toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
  expect(screen.getByRole('alert')).not.toHaveTextContent('raw transport detail');
  await act(async () => fireEvent.click(clear));
  expect(clears()[0]).toEqual(clears()[1]);
  act(() => useSessionStore.getState().setConnection('offline'));
  expect(clear).toBeDisabled();
});

// The real consumer must remove the clearance action as authority changes.
it.each(['player', 'wrong-uid', 'wrong-session', 'recovery'] as const)(
  'hides cycle clearance after GM authority becomes %s and restores only current GM', change => {
    render(<TurnStartAnnouncement />);
    expect(screen.getByRole('button', {name:'Clear cycle briefing // resume clock'})).toBeEnabled();
    const gm = useSessionStore.getState().me!;
    const instance = useSessionStore.getState().gmInstance!;
    act(() => {
      if (change === 'player') useSessionStore.getState().setMe({...gm, role:'player'});
      if (change === 'wrong-uid') useSessionStore.getState().setGmInstance({...instance, uid:'foreign'});
      if (change === 'wrong-session') useSessionStore.getState().setGmInstance({...instance, sessionId:'foreign'});
      if (change === 'recovery') useSessionStore.getState().setGmRecoveryPending(true);
    });
    expect(screen.queryByRole('button', {name:'Clear cycle briefing // resume clock'})).not.toBeInTheDocument();
    expect(document.querySelector('.intrusion--fleet')).toBeInTheDocument();
    expect(clears()).toEqual([]);
    act(() => {
      useSessionStore.getState().setMe(gm);
      useSessionStore.getState().setGmInstance(instance);
      useSessionStore.getState().setGmRecoveryPending(false);
    });
    expect(screen.getByRole('button', {name:'Clear cycle briefing // resume clock'})).toBeEnabled();
  },
);
it('does not expose clearance when a player first reconnects to a held briefing', () => {
  useSessionStore.getState().setMe({...useSessionStore.getState().me!,role:'player'});
  render(<TurnStartAnnouncement />);
  expect(screen.queryByRole('button', {name:'Clear cycle briefing // resume clock'})).not.toBeInTheDocument();
  expect(screen.getByText('CYCLE 2')).toBeInTheDocument();
});

// #666: a held screen without the clear control says who releases it, or the table reads it as frozen.
it('tells a player on a held briefing that the facilitator clears it', () => {
  useSessionStore.getState().setMe({...useSessionStore.getState().me!,role:'player',uid:'p1'});
  useSessionStore.getState().setGmInstance(null);
  render(<TurnStartAnnouncement />);
  const notice = screen.getByRole('region', {name:'Cycle briefing hold'});
  expect(notice.closest('[aria-hidden="true"]')).toBeNull();
  expect(notice).toHaveTextContent('Cycle clock held // the facilitator clears this briefing to resume the clock. Stand by.');
  act(() => useSessionStore.getState().setSession({...useSessionStore.getState().session!,
    turnPhase:{...phase,timerPause:undefined} as never}));
  expect(screen.queryByRole('region', {name:'Cycle briefing hold'})).not.toBeInTheDocument();
});

// #666: a failed GM recovery drops this device's local claim while the server keeps the member a facilitator.
// The server admits any active member to the clear, so the facilitator keeps the control rather than the table stalling.
it('keeps the clear control for a facilitator member whose device lost its local GM claim', async () => {
  useSessionStore.getState().setGmInstance(null);
  render(<TurnStartAnnouncement />);
  const clear = screen.getByRole('button',{name:'Clear cycle briefing // resume clock'});
  expect(clear).toBeEnabled();
  expect(screen.queryByRole('region', {name:'Cycle briefing hold'})).not.toBeInTheDocument();
  await act(async () => fireEvent.click(clear));
  expect(clears()).toEqual([{sessionId:'s1',expectedCycle:2,expectedPausedAt:phase.timerPause.pausedAt,requestId:expect.any(String)}]);
});

// #666: the held overlay covers GM join, so a facilitator on a fresh device who logged in to GM access
// before joining could not reach the clear control. That device is the facilitator's; the server admits the member.
it('gives the clear control to a member device logged in to GM access before it joined', async () => {
  useSessionStore.getState().setMe({...useSessionStore.getState().me!,role:'player',uid:'fresh'});
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now() - 60_000);
  render(<TurnStartAnnouncement />);
  const clear = screen.getByRole('button',{name:'Clear cycle briefing // resume clock'});
  await act(async () => fireEvent.click(clear));
  expect(clears()).toHaveLength(1);
});

// #666 review 10 N2: the GM-access branch shows the control only to a device with no local GM claim,
// no pending recovery, unexpired access, and a member record for this session.
it.each([
  ['a claim held by another uid', () => useSessionStore.getState().setGmInstance({id:'gm-instance',sessionId:'s1',uid:'foreign',name:'GM',claimedAt:'',deviceLabel:'test'})],
  ['a claim for another session', () => useSessionStore.getState().setGmInstance({id:'gm-instance',sessionId:'other',uid:'fresh',name:'GM',claimedAt:'',deviceLabel:'test'})],
  ['a GM recovery pending', () => useSessionStore.getState().setGmRecoveryPending(true)],
  ['expired GM access', () => useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now() - 7 * 24 * 60 * 60 * 1000 - 1)],
  ['a member record for another session', () => useSessionStore.getState().setMe({...useSessionStore.getState().me!, sessionId:'other'})],
] as const)('keeps the clear control from a GM-access device with %s', (_case, arrange) => {
  useSessionStore.getState().setMe({...useSessionStore.getState().me!,role:'player',uid:'fresh'});
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now() - 60_000);
  arrange();
  render(<TurnStartAnnouncement />);
  expect(screen.queryByRole('button',{name:'Clear cycle briefing // resume clock'})).not.toBeInTheDocument();
});

// #666 review 10 N1: claimGmInstance refuses a member seated or cast in a core station, so a
// GM-access device seated at the table is a player there, not the facilitator.
it.each([
  ['seated at a core station', {seatId:'admiral'}],
  ['cast to a core station', {assignedRoleId:'admiral'}],
] as const)('keeps the clear control from a GM-access member %s', (_case, station) => {
  useSessionStore.getState().setMe({...useSessionStore.getState().me!,role:'player',uid:'fresh',...station});
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now() - 60_000);
  render(<TurnStartAnnouncement />);
  expect(screen.queryByRole('button',{name:'Clear cycle briefing // resume clock'})).not.toBeInTheDocument();
});
