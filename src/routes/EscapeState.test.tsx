import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import EscapeState from './EscapeState';

vi.mock('@/lib/sessionService', () => ({ fleeDestroyedShip: vi.fn(), disconnectFromSession: vi.fn() }));
const { fleeDestroyedShip, disconnectFromSession } = await import('@/lib/sessionService');

const session = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active' as const,
  ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const player = {
  uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player' as const, seatId: 'admiral',
  assignedRoleId: 'admiral', joinedAt: '2026-01-01T00:00:00.000Z',
  escapeState: {
    status: 'pending' as const, shipId: 'aegis', destructionEventId: 'damage-destroyed-aegis', revision: 1,
  },
};

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setSession(session);
  useSessionStore.getState().setMe(player);
  vi.mocked(fleeDestroyedShip).mockReset();
  vi.mocked(disconnectFromSession).mockReset();
  vi.mocked(disconnectFromSession).mockResolvedValue('applied');
});

function renderRoute() {
  return render(
    <MemoryRouter initialEntries={['/escape']}>
      <Routes>
        <Route path="/" element={<p>Landing route</p>} />
        <Route path="/escape" element={<EscapeState />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

it('keeps session exit off the escape panel while the shared Settings exit remains available', () => {
  renderRoute();

  expect(screen.queryByRole('button', { name: 'Leave session' })).not.toBeInTheDocument();
  expect(disconnectFromSession).not.toHaveBeenCalled();
  expect(useSessionStore.getState().me?.escapeState).toBeDefined();
});

it('gives the affected player a flee action and retains identity copy', async () => {
  const user = userEvent.setup();
  vi.mocked(fleeDestroyedShip).mockResolvedValue({
    status: 'committed', sessionId: 's1', requestId: 'flee-1', targetUid: 'u1', shipId: 'aegis',
    setupRevision: 2,
    escapeState: { ...player.escapeState, status: 'fled', fleeRequestId: 'flee-1' },
  });
  renderRoute();

  expect(screen.getByRole('heading', { name: /escape state/i })).toBeVisible();
  expect(screen.getByText(/printed identity remains retained/i)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /flee destroyed ship/i }));
  expect(fleeDestroyedShip).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/escape recorded/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: /flee destroyed ship/i })).not.toBeInTheDocument();
});

it('renders the forced total-loss escape route as readable endgame state without a rejected action', () => {
  useSessionStore.getState().setSession({
    ...session,
    phase: 'failure',
    currentTurn: 2,
    gameOutcome: {
      type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 2,
      occurredAt: '2026-09-20T14:30:00.000Z',
    },
  });
  renderRoute();

  expect(screen.getByRole('heading', { name: /escape state/i })).toBeVisible();
  expect(screen.getByText(/printed identity, survivor record, escape pods, and assigned craft remain available/i)).toBeVisible();
  expect(screen.getByText(/preserved for endgame/i)).toBeVisible();
  expect(screen.getByText(/total fleet loss.*active escape actions are frozen/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: /flee destroyed ship/i })).not.toBeInTheDocument();
  expect(fleeDestroyedShip).not.toHaveBeenCalled();
});


it('keeps a replacement-role holder on the authoritative flee route', async () => {
  const user = userEvent.setup();
  vi.mocked(fleeDestroyedShip).mockResolvedValue({
    status: 'committed', sessionId: 's1', requestId: 'flee-vip', targetUid: 'u1', shipId: 'dione',
    setupRevision: 2,
    escapeState: { ...player.escapeState, shipId: 'dione', status: 'fled', fleeRequestId: 'flee-vip' },
  });
  useSessionStore.getState().setMe({
    ...player, replacementRoleId: 'vip-host',
    escapeState: { ...player.escapeState, shipId: 'dione' },
  });
  renderRoute();

  expect(screen.getByText('Dione VIP Host')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /flee destroyed ship/i }));
  expect(fleeDestroyedShip).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/escape recorded/i)).toBeVisible();
});

it('tells the crew of a ship lost in the Deep Nebula what happened and what happens next (#581)', async () => {
  const user = userEvent.setup();
  vi.mocked(fleeDestroyedShip).mockResolvedValue({
    status: 'committed', sessionId: 's1', requestId: 'flee-nebula', targetUid: 'u1', shipId: 'aegis',
    setupRevision: 2,
    escapeState: { ...player.escapeState, status: 'fled', fleeRequestId: 'flee-nebula' },
  });
  useSessionStore.getState().setSession({
    ...session, currentTurn: 4,
    shipActionClosures: { aegis: { reason: 'lost-in-nebula', cycle: 4, populationLost: 3000 } },
  });
  useSessionStore.getState().setMe({
    ...player, escapeState: { ...player.escapeState, destructionEventId: 'nebula-loss-nebula-aegis-1' },
  });
  renderRoute();

  expect(screen.getByRole('heading', { name: /AEGIS lost in the Deep Nebula/i })).toBeVisible();
  expect(screen.getByText(/lost with all hands in Cycle 4/i)).toBeVisible();
  expect(screen.getByText(/facilitator will assign your next role/i)).toBeVisible();
  expect(screen.queryByText(/destroyed/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/flee/i)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Leave the lost ship’s consoles' }));
  expect(fleeDestroyedShip).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/awaiting your next role/i)).toBeVisible();
});

// #613: the crew of a ship lost in the Deep Nebula sees the face it rolled in the
// open, the printed mark it missed and why, never the hidden bonus's value.
function lostInNebula(currentMemberNebulaLoss: unknown) {
  useSessionStore.getState().setSession({
    ...session, currentTurn: 4,
    shipActionClosures: { aegis: { reason: 'lost-in-nebula', cycle: 4, populationLost: 3000 } },
    currentMemberNebulaLoss,
  } as never);
  useSessionStore.getState().setMe({
    ...player, escapeState: { ...player.escapeState, destructionEventId: 'nebula-loss-nebula-aegis-1' },
  });
}

it('shows the lost crew the face it rolled, the Home mark it missed and why the ship was lost (#613)', () => {
  lostInNebula({ shipId: 'aegis', face: 2, edition: 'home' });
  renderRoute();

  expect(screen.getByText('Die rolled').nextElementSibling).toHaveTextContent('2');
  expect(screen.getByText(/AEGIS rolled 2/)).toHaveTextContent(
    'AEGIS rolled 2 on its long jump into the Deep Nebula. Home rules: the die plus the fleet’s hidden Nebula ' +
    'preparation, plus 1 for each ship already lost here, must make 9 or more to reach New Eden. It fell short, so ' +
    'the ship was lost.');
  expect(document.body).not.toHaveTextContent(/modifier|threshold|total|\+\d/i);
});

// Table parity E6 (#659): the lost crew's roll names Nebula preparation, so the
// screen says what it is and why its value stays hidden.
it('explains Nebula preparation beside the lost crew\'s roll without its value (#659)', () => {
  lostInNebula({ shipId: 'aegis', face: 2, edition: 'home' });
  renderRoute();

  const note = screen.getByRole('note', { name: 'Nebula preparation' });
  expect(note).toHaveTextContent(/each scouting mission flown into the Deep Nebula adds 1 to every ship.s roll there/i);
  expect(note).toHaveTextContent(/the facilitator keeps the fleet.s count hidden.*Wolf agent could lie about scanning/i);
});

it('names the Deluxe mark of 8, where earlier losses add nothing (#613)', () => {
  lostInNebula({ shipId: 'aegis', face: 3, edition: 'deluxe' });
  renderRoute();

  expect(screen.getByText(/AEGIS rolled 3/)).toHaveTextContent(
    'AEGIS rolled 3 on its long jump into the Deep Nebula. Deluxe rules: the die plus the fleet’s hidden Nebula ' +
    'preparation must make 8 or more to reach New Eden. It fell short, so the ship was lost.');
  expect(screen.queryByText(/already lost here/)).not.toBeInTheDocument();
});

it('shows no face for another ship\'s loss, or before the face reaches the console (#613)', () => {
  lostInNebula({ shipId: 'dione', face: 2, edition: 'home' });
  const { unmount } = renderRoute();
  expect(screen.getByRole('heading', { name: /AEGIS lost in the Deep Nebula/i })).toBeVisible();
  expect(screen.queryByText(/rolled/)).not.toBeInTheDocument();
  expect(screen.queryByText('Die rolled')).not.toBeInTheDocument();
  unmount();

  lostInNebula(undefined);
  renderRoute();
  expect(screen.queryByText(/rolled/)).not.toBeInTheDocument();
});

// Review 8 N2 (#620): the crew member reads why their escape screen came back.
it('tells the crew member this cycle that the facilitator repaired their escape record, and what it is now', () => {
  useSessionStore.getState().setSession({ ...session, currentTurn: 2 } as never);
  useSessionStore.getState().setMe({ ...player, escapeRepair: { requestId: 'repair-1', outcome: 'restored',
    shipId: 'aegis', replaced: '{}', actorUid: 'gm1', cycle: 2, recordedAt: '2026-12-03T14:00:00.000Z' } } as never);
  renderRoute();
  expect(screen.getByRole('status', { name: 'Escape record repair' })).toHaveTextContent(
    'The facilitator repaired your escape record in Cycle 2. It is back to your escape from the AEGIS.');
});

it('says nothing of a repair from an earlier cycle', () => {
  useSessionStore.getState().setSession({ ...session, currentTurn: 3 } as never);
  useSessionStore.getState().setMe({ ...player, escapeRepair: { requestId: 'repair-1', outcome: 'restored',
    shipId: 'aegis', replaced: '{}', actorUid: 'gm1', cycle: 2, recordedAt: '2026-12-03T14:00:00.000Z' } } as never);
  renderRoute();
  expect(screen.queryByRole('status', { name: 'Escape record repair' })).toBeNull();
});

// Re-review N12 (#620): the line names the vessel as the console does, not its raw id.
it('names the vessel in the facilitator\'s repair line, not its stored id', () => {
  useSessionStore.getState().setSession({ ...session, currentTurn: 2 } as never);
  useSessionStore.getState().setMe({ ...player, escapeRepair: { requestId: 'repair-1', outcome: 'restored',
    shipId: 'refinery-124', replaced: '{}', actorUid: 'gm1', cycle: 2, recordedAt: '2026-12-03T14:00:00.000Z' } } as never);
  renderRoute();
  expect(screen.getByRole('status', { name: 'Escape record repair' })).toHaveTextContent(
    'The facilitator repaired your escape record in Cycle 2. It is back to your escape from the Refinery 124.');
});

// #645 round 3: the destroyed ship reads by its printed name, never its id.
it('names the destroyed ship by its printed name', () => {
  useSessionStore.getState().setMe({ ...player, escapeState: { ...player.escapeState, shipId: 'refinery-124',
    destructionEventId: 'damage-destroyed-refinery-124' } });
  renderRoute();
  expect(screen.getByText('Destroyed ship').nextElementSibling).toHaveTextContent(/^Refinery 124$/);
});

// #645 round 3 (found by the rendered check): the escape screen names the reader's role by its ship and
// printed title, never its role id.
it('names the reader\'s retained role by its ship and printed title', () => {
  renderRoute();
  expect(screen.getByText('Identity').nextElementSibling).toHaveTextContent(/^AEGIS Admiral$/);
});

// #681: the crew reads its escape status, so it waits for the facilitator, not the GM.
it('tells a crew that has fled it is awaiting the facilitator', () => {
  useSessionStore.getState().setMe({ ...player, escapeState: { ...player.escapeState, status: 'fled', fleeRequestId: 'flee-1' } });
  renderRoute();
  expect(screen.getByText('FLED // AWAITING FACILITATOR')).toBeVisible();
});
