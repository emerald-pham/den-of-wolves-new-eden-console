import { beforeEach, describe, expect, it, vi } from 'vitest';
import { httpsCallable } from 'firebase/functions';
import {
  applyAegisCommandAndControl,
  assignWolfRangeTargets,
  commitAegisEnrichedWarheadChoice,
  commitWolfRangeActionChoice,
  getAegisCommandAndControl,
  getAegisEnrichedWarheadChoice,
  getWolfRangeActionChoice,
  passAegisCommandAndControl,
} from './sessionService';
import { useSessionStore } from '@/store/useSessionStore';

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ auth: () => ({ currentUser: { uid: 'admiral-1' } }), functions: () => ({}) }));

// #628 / 635-A2: with no Executive Officer seated, the Admiral operates the AEGIS Battle Sheet. The server
// decides who operates it; the web client must send the Admiral's Battle Sheet calls instead of refusing them.
function seat(activeConsoleRoleId: string) {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Fleet', joinCode: '4821', phase: 'active', ownerUid: 'gm', createdAt: '', updatedAt: '' },
    { uid: 'admiral-1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: null,
      assignedRoleId: activeConsoleRoleId, activeConsoleRoleId, fleetGroupId: 'fleet-1', joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

const battleSheetCalls = [
  ['getWolfRangeActionChoice', () => getWolfRangeActionChoice()],
  ['commitWolfRangeActionChoice', () => commitWolfRangeActionChoice(2, 5, 'long-range', [])],
  ['assignWolfRangeTargets', () => assignWolfRangeTargets(2, 5, 'long-range', [])],
  ['getAegisCommandAndControl', () => getAegisCommandAndControl()],
  ['applyAegisCommandAndControl', () => applyAegisCommandAndControl(2, 5, 0)],
  ['passAegisCommandAndControl', () => passAegisCommandAndControl(2, 5)],
  ['getAegisEnrichedWarheadChoice', () => getAegisEnrichedWarheadChoice()],
  ['commitAegisEnrichedWarheadChoice', () => commitAegisEnrichedWarheadChoice(2, 5, 'pass')],
] as const;

describe('the Admiral operating the AEGIS Battle Sheet from the web client', () => {
  beforeEach(() => vi.mocked(httpsCallable).mockReset());

  it.each(battleSheetCalls)('sends the Admiral\'s %s to the server, which decides who operates', async (name, invoke) => {
    seat('admiral');
    const serverRefusal = Object.assign(new Error('server decided'), { code: 'functions/permission-denied' });
    const call = vi.fn().mockRejectedValue(serverRefusal);
    vi.mocked(httpsCallable).mockReturnValue(call as unknown as ReturnType<typeof httpsCallable>);

    await expect(invoke()).rejects.toBe(serverRefusal);
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), name);
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1' }));
  });

  it('returns the server\'s enriched warhead view to the Admiral who asked for it', async () => {
    seat('admiral');
    const view = { type: 'aegis-enriched-warhead-view', sessionId: 's1', attackId: 'a1', turn: 2, revision: 5,
      choiceStatus: 'pending', eligible: true, oreCost: 5 };
    vi.mocked(httpsCallable).mockReturnValue(
      vi.fn().mockResolvedValue({ data: view }) as unknown as ReturnType<typeof httpsCallable>);

    await expect(getAegisEnrichedWarheadChoice()).resolves.toEqual(view);
  });

  it.each(battleSheetCalls)('still refuses %s from a console that never operates the Battle Sheet', async (_name, invoke) => {
    seat('weapons-officer');
    await expect(invoke()).rejects.toThrow(/Executive Officer|Admiral/);
    expect(httpsCallable).not.toHaveBeenCalled();
  });
});
