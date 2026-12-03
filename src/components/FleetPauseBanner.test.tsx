import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';
import FleetPauseBanner from './FleetPauseBanner';

// #655 / 655-A-parity: while the facilitator decides on a pursuit emergency the
// whole fleet is paused. The console replaces the table, so every member is told
// why, in plain words, where they are; the other part of a split fleet is told
// only that play is paused for a ruling elsewhere (Facilitator's Guide, "Other
// adjudications": parts may not communicate).

const marker = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 6,
  openedAt: '2026-12-03T10:00:00.000Z' } as const;
const base: GameSession = { id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
  createdAt: '', updatedAt: '', currentTurn: 6, activeVesselIds: ['aegis', 'dione', 'shepherd', 'quellon'] };
const crew: Player = { uid: 'u1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: 'seat',
  activeConsoleRoleId: 'shepherd-captain', joinedAt: '' };

function seed(session: Partial<GameSession>, player: Player = crew) {
  useSessionStore.getState().setIdentity({ ...base, ...session }, player);
}

beforeEach(() => useSessionStore.getState().reset());

it('tells the paused part of a split fleet it reached pursuit 10, what the facilitator decides and what an emergency jump costs', () => {
  seed({ pursuitEmergencyWindow: marker, fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['shepherd', 'quellon'] } });
  render(<FleetPauseBanner />);

  const banner = screen.getByRole('region', { name: 'Fleet paused' });
  expect(banner).toHaveTextContent('Your part of the fleet reached Wolf pursuit 10.');
  expect(banner).toHaveTextContent('The facilitator is deciding whether to offer an emergency jump. If they don’t, the game ends.');
  expect(banner).toHaveTextContent('An emergency jump is once per game for each ship. It spends all of that ship’s fuel ' +
    'and damages its jump drive and half of its other working consoles, rounded up.');
  expect(banner).toHaveTextContent('Play is paused for the whole fleet until the facilitator decides.');
});

it('says the fleet, not a part, reached pursuit 10 when the fleet is not split', () => {
  seed({ pursuitEmergencyWindow: marker });
  render(<FleetPauseBanner />);

  const banner = screen.getByRole('region', { name: 'Fleet paused' });
  expect(banner).toHaveTextContent('The fleet reached Wolf pursuit 10.');
  expect(banner).not.toHaveTextContent('part of the fleet');
});

it('points the paused part to the Jump Drive once the facilitator offers the emergency jump', () => {
  seed({ pursuitEmergencyWindow: { ...marker, status: 'offered' } });
  render(<FleetPauseBanner />);

  const banner = screen.getByRole('region', { name: 'Fleet paused' });
  expect(banner).toHaveTextContent('The facilitator offered an emergency jump. Take it from a Jump Drive console.');
  expect(banner).toHaveTextContent('If pursuit is still 10 when no ship can make one, the game ends.');
  expect(banner).toHaveTextContent('once per game for each ship');
});

it('tells the other part only that play is paused for a ruling in another part', () => {
  seed({ fleetPausedForRulingElsewhere: true, fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['aegis', 'dione'] } });
  render(<FleetPauseBanner />);

  const banner = screen.getByRole('region', { name: 'Fleet paused' });
  expect(banner).toHaveTextContent(
    'Play is paused for the whole fleet while the facilitator makes a ruling for another part of the fleet.');
  expect(banner).not.toHaveTextContent(/pursuit|emergency|Shepherd|Quellon/i);
});

it('shows nothing when no ruling is open, and leaves the facilitator to their own decision panel', () => {
  seed({});
  const { container, unmount } = render(<FleetPauseBanner />);
  expect(container).toBeEmptyDOMElement();
  unmount();

  seed({ pursuitEmergencyWindow: marker }, { ...crew, role: 'gm', seatId: null, activeConsoleRoleId: null });
  expect(render(<FleetPauseBanner />).container).toBeEmptyDOMElement();
});

// #655 m4: the pause is announced from the banner, politely, when it begins and when
// the jump is offered; the tracker on the same screen stays quiet meanwhile.
it('announces the pause and then the offer from one polite status line', () => {
  seed({ pursuitEmergencyWindow: marker });
  render(<FleetPauseBanner />);
  const status = within(screen.getByRole('region', { name: 'Fleet paused' })).getByRole('status');
  expect(status).toHaveAttribute('aria-live', 'polite');
  expect(status).toHaveTextContent('The fleet reached Wolf pursuit 10. ' +
    'The facilitator is deciding whether to offer an emergency jump. If they don’t, the game ends.');

  act(() => seed({ pursuitEmergencyWindow: { ...marker, status: 'offered' } }));
  expect(status).toHaveAttribute('aria-live', 'polite');
  expect(status).toHaveTextContent('The facilitator offered an emergency jump. Take it from a Jump Drive console.');
});

it('announces the other part\'s pause from the same polite status line', () => {
  seed({ fleetPausedForRulingElsewhere: true, fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: ['aegis', 'dione'] } });
  render(<FleetPauseBanner />);
  const status = within(screen.getByRole('region', { name: 'Fleet paused' })).getByRole('status');
  expect(status).toHaveAttribute('aria-live', 'polite');
  expect(status).toHaveTextContent(
    'Play is paused for the whole fleet while the facilitator makes a ruling for another part of the fleet.');
});
