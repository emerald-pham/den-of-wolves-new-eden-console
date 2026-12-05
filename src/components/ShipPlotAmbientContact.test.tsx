import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import ShipPlot from './ShipPlot';

vi.mock('@/lib/sessionService', () => ({ triggerDradisContact: vi.fn() }));
vi.mock('@/lib/firestore', () => ({ subscribeWolfAttackMemberView: () => () => undefined }));

// #645 review R4 and 645-AS-O4: the automatic "UNKNOWN CONTACT" is drawn only on a console DRADIS that shows its
// own ship's live position. An ended role's DRADIS, a console whose ship is in another part of the fleet, and a
// console still without its local fix show no position, so no contact may cross them either.
describe('the ambient unknown contact on a console DRADIS (#645 R4)', () => {
  const now = Date.parse('2026-12-05T12:00:00.000Z');
  // A facilitator-triggered contact ten seconds ago: on screen for two minutes wherever it is drawn.
  const ambientSession = {
    id: 's1', createdAt: '2026-12-05T11:00:00.000Z', dradisContactTriggeredAt: '2026-12-05T11:59:50.000Z',
  };
  const fleet2 = {
    groupId: 'fleet-2', sampledAt: '2026-12-05T11:59:00.000Z', navigationRevision: 4, fleetPartitionRevision: 2,
    ships: [{ shipId: 'shepherd', fleetGroupId: 'fleet-2', coordinate: '1413' }], transits: [],
  };
  const ambientTags = (container: HTMLElement) => container.querySelectorAll("[data-ambient='true']");

  beforeEach(() => {
    useSessionStore.getState().reset();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.useFakeTimers({ toFake: ['Date'], now });
  });
  afterEach(() => vi.useRealTimers());

  it('crosses a console DRADIS that shows its own ship in its part (control)', () => {
    const { container } = render(<ShipPlot hostile={false} aboard viewerId="shepherd" requireLocalAuthority
      localNavigation={fleet2} ambientSession={ambientSession} />);

    expect(screen.getByText('DRADIS // LOCAL PLOT')).toBeInTheDocument();
    expect(ambientTags(container)).toHaveLength(1);
    expect(ambientTags(container)[0]).toHaveTextContent('UNKNOWN CONTACT');
  });

  it('does not cross an ended role\'s DRADIS', () => {
    const { container } = render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority
      positionsWithheld ambientSession={ambientSession} />);

    expect(screen.getByRole('status')).toHaveTextContent('No positions. Your role serves no ship.');
    expect(ambientTags(container)).toHaveLength(0);
  });

  it('does not cross the DRADIS of a console whose ship is in another part of the fleet', () => {
    const { container } = render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority
      localNavigation={fleet2} ambientSession={ambientSession} />);

    expect(screen.getByRole('status')).toHaveTextContent('No local fix. The AEGIS is not in your part of the fleet.');
    expect(ambientTags(container)).toHaveLength(0);
  });

  it('does not cross a console DRADIS still waiting for its local fix', () => {
    const { container } = render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority
      ambientSession={ambientSession} />);

    expect(screen.getByText('DRADIS // LOCAL FIX UNAVAILABLE')).toBeInTheDocument();
    expect(ambientTags(container)).toHaveLength(0);
  });
});
