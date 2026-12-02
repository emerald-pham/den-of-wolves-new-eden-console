import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { SHIPS } from '@/data/ships';
import { useSessionStore } from '@/store/useSessionStore';
import type { AegisCommandAndControlView, Seat, WolfAttackMemberView } from '@/types/game';
import FleetConsoleWorkspace from './FleetConsoleWorkspace';

// #628 owner decision: the Admiral's console carries the AEGIS Battle Sheet
// controls only while no Executive Officer is seated.
const mocks = vi.hoisted(() => ({
  getCnc: vi.fn(), redirect: vi.fn(), pass: vi.fn(), getWarheads: vi.fn(), commitWarheads: vi.fn(),
  getRange: vi.fn(), commitRange: vi.fn(), assignRange: vi.fn(), subscribe: vi.fn(),
}));
vi.mock('@/lib/sessionService', () => ({
  getAegisCommandAndControl: mocks.getCnc,
  applyAegisCommandAndControl: mocks.redirect,
  passAegisCommandAndControl: mocks.pass,
  getAegisEnrichedWarheadChoice: mocks.getWarheads,
  commitAegisEnrichedWarheadChoice: mocks.commitWarheads,
  getWolfRangeActionChoice: mocks.getRange,
  commitWolfRangeActionChoice: mocks.commitRange,
  assignWolfRangeTargets: mocks.assignRange,
}));
vi.mock('@/lib/firestore', () => ({ subscribeWolfAttackMemberView: mocks.subscribe }));
// The Admiral's own console and the shared attack panels are covered by their own tests.
vi.mock('@/components/AegisConsoleWorkspace', () => ({ default: () => <p>Admiral console</p> }));
vi.mock('./WolfAttackStatusPanel', () => ({ default: () => null }));
vi.mock('./WolfBoardingDefencePanel', () => ({ default: () => null }));
vi.mock('./WolfBoardingSpecialChoicePanel', () => ({ default: () => null }));

const aegis = SHIPS.find(ship => ship.id === 'aegis')!;
const admiral = aegis.roles.find(role => role.id === 'admiral')!;

const targeting: WolfAttackMemberView = {
  type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-5',
  turn: 2, revision: 5, status: 'declared', phase: 'active', currentStep: 'targeting',
  range: null, deadlineAt: '2026-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z',
  visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
  results: [],
};
const ready: AegisCommandAndControlView = {
  type: 'aegis-command-and-control-view', sessionId: 's1', turn: 2, revision: 5,
  eligible: true, commanderAssigned: false, rerollsFinalized: true,
  targets: [{ rosterIndex: 0, shipId: 'wolf-cruiser' }],
};

function seat(roleId: string, status: Seat['status'], holderUid: string | null): Seat {
  return { id: roleId, sessionId: 's1', roleId, label: roleId, factionId: 'aegis', status, holderUid, claimedAt: null } as Seat;
}

function admiralAtTable(seats: readonly Seat[]): void {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', createdAt: '', updatedAt: '' },
    { uid: 'admiral-1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: 'admiral',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-a', joinedAt: '' },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setSeats(seats);
}

function renderAdmiralConsole() {
  return render(<FleetConsoleWorkspace ship={aegis} role={admiral} galacticCoordinate="0000" fuel={4} writable />);
}

beforeEach(() => {
  useSessionStore.getState().reset();
  mocks.getCnc.mockReset().mockResolvedValue(ready);
  mocks.pass.mockReset().mockResolvedValue({
    status: 'committed', type: 'aegis-command-and-control-pass-result', sessionId: 's1',
    requestId: 'pass-1', turn: 2, revision: 6, commanderCompletion: 'no-commander',
    view: { ...ready, revision: 6, eligible: false, reason: 'passed', targets: [] },
  });
  mocks.getWarheads.mockReset().mockResolvedValue({ type: 'aegis-enriched-warhead-view', sessionId: 's1',
    attackId: 'attack-5', turn: 2, revision: 5, choiceStatus: 'unavailable', eligible: false, oreCost: 5 });
  mocks.getRange.mockReset().mockResolvedValue({ type: 'wolf-range-action-choice-unavailable', sessionId: 's1', reason: 'waiting' });
  mocks.subscribe.mockReset().mockImplementation((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView(targeting);
    return () => undefined;
  });
});

it('gives the Admiral the Battle Sheet, in plain words, when the Executive Officer seat is vacant', async () => {
  mocks.subscribe.mockImplementation((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView({ ...targeting, battleSheetOperator: 'admiral' } as WolfAttackMemberView);
    return () => undefined;
  });
  admiralAtTable([seat('admiral', 'claimed', 'admiral-1'), seat('executive-officer', 'locked', null)]);
  const user = userEvent.setup();
  renderAdmiralConsole();
  expect(await screen.findByRole('heading', { name: 'AEGIS Battle Sheet' })).toBeVisible();
  expect(screen.getByText('No Executive Officer is seated, so you fire the AEGIS weapons and use Command and Control.')).toBeVisible();
  await user.click(await screen.findByRole('radio', { name: 'Wolf Cruiser' }));
  await user.click(screen.getByRole('button', { name: /pass command and control/i }));
  await waitFor(() => expect(mocks.pass).toHaveBeenCalledWith(2, 5));
});

it('keeps the Battle Sheet off the Admiral\'s console while an Executive Officer is seated', async () => {
  admiralAtTable([seat('admiral', 'claimed', 'admiral-1'), seat('executive-officer', 'claimed', 'xo-1')]);
  renderAdmiralConsole();
  expect(screen.getByText('Admiral console')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'AEGIS Battle Sheet' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Command and Control' })).not.toBeInTheDocument();
  expect(mocks.getCnc).not.toHaveBeenCalled();
});

it('shows no Battle Sheet to the Admiral before the seat list has loaded', () => {
  admiralAtTable([]);
  renderAdmiralConsole();
  expect(screen.queryByRole('heading', { name: 'AEGIS Battle Sheet' })).not.toBeInTheDocument();
  expect(mocks.getCnc).not.toHaveBeenCalled();
});

it('keeps the Battle Sheet off the Admiral\'s console while the server still seats a disconnected Executive Officer (#628 review R3)', async () => {
  // A presence lapse opens the seat record, but the server keeps the bound
  // Executive Officer seated and refuses the Admiral every Battle Sheet action.
  mocks.subscribe.mockImplementation((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView({ ...targeting, battleSheetOperator: 'executive-officer' } as WolfAttackMemberView);
    return () => undefined;
  });
  admiralAtTable([seat('admiral', 'claimed', 'admiral-1'), seat('executive-officer', 'open', null)]);
  renderAdmiralConsole();
  expect(await screen.findByText('Admiral console')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'AEGIS Battle Sheet' })).not.toBeInTheDocument();
  expect(screen.queryByText(/No Executive Officer is seated/)).not.toBeInTheDocument();
  expect(mocks.getCnc).not.toHaveBeenCalled();
});
