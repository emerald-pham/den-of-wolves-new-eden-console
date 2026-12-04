import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import ShipPlot from './ShipPlot';

vi.mock('@/lib/sessionService', () => ({ triggerDradisContact: vi.fn() }));

const { triggerDradisContact } = await import('@/lib/sessionService');

beforeEach(() => {
  useSessionStore.getState().reset();
  vi.clearAllMocks();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(() => vi.useRealTimers());

it('offers every registered DRADIS effect in any expanded console to an active GM', async () => {
  const user = userEvent.setup();
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby' as const, ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  useSessionStore.getState().setIdentity(session, {
    uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Mac / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  vi.mocked(triggerDradisContact).mockResolvedValue(undefined);
  render(<ShipPlot hostile={false} aboard viewerId="aegis" ambientSession={session} />);

  expect(screen.queryByRole('region', { name: /gm dradis effects/i })).not.toBeInTheDocument();
  const zoom = screen.getByRole('button', { name: 'Zoom into DRADIS panel' });
  expect(zoom).toHaveTextContent('Zoom');
  expect(zoom).not.toHaveTextContent(/name/i);
  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  const effects = screen.getByRole('region', { name: /gm dradis effects/i });
  await user.click(within(effects).getByRole('button', { name: /trigger unknown contact/i }));

  expect(triggerDradisContact).toHaveBeenCalledOnce();
});

it('keeps expanded DRADIS effects disabled while the connection is unavailable', async () => {
  const user = userEvent.setup();
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby' as const, ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  useSessionStore.getState().setIdentity(session, {
    uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Mac / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('offline');

  render(<ShipPlot hostile={false} aboard viewerId="aegis" ambientSession={session} />);
  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  const trigger = screen.getByRole('button', { name: /trigger unknown contact/i });

  expect(trigger).toBeDisabled();
  await user.click(trigger);
  expect(triggerDradisContact).not.toHaveBeenCalled();
});

it('freezes expanded DRADIS effects during endgame evaluation', async () => {
  const user = userEvent.setup();
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'debrief' as const, ownerUid: 'u1',
    currentTurn: 6, turnLimit: 6 as const,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  useSessionStore.getState().setIdentity(session, {
    uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Mac / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  render(<ShipPlot hostile={false} aboard viewerId="aegis" ambientSession={session} />);

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  const effects = screen.getByRole('region', { name: /gm dradis effects/i });
  expect(screen.getByText(/endgame evaluation.*gameplay effects frozen/i)).toBeInTheDocument();
  const trigger = within(effects).getByRole('button', { name: /trigger unknown contact/i });
  expect(trigger).toBeDisabled();
  await user.click(trigger);
  expect(triggerDradisContact).not.toHaveBeenCalled();
});

it('keeps expanded DRADIS effect controls hidden from non-GMs', async () => {
  const user = userEvent.setup();
  render(<ShipPlot hostile={false} aboard viewerId="aegis" />);

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  expect(screen.queryByRole('region', { name: /gm dradis effects/i })).not.toBeInTheDocument();
});

it('opens the shipboard DRADIS with a discrete control and closes it explicitly', async () => {
  const user = userEvent.setup();
  const { container } = render(
    <ShipPlot hostile={false} aboard viewerId="aegis" />,
  );
  const plot = container.querySelector('.ship-plot');

  expect(plot).toHaveAttribute('data-expanded', 'false');
  expect(plot).toHaveClass('dradis-outline');
  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));

  expect(plot).toHaveAttribute('data-expanded', 'true');
  expect(screen.getByRole('button', { name: /close dradis/i })).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /close dradis/i }));
  expect(plot).toHaveAttribute('data-expanded', 'false');
});

it('keeps the authoritative red-alert status available in compact and expanded DRADIS', async () => {
  const user = userEvent.setup();
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby' as const, ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    fleetRedAlert: { active: true, revision: 4 },
  };
  useSessionStore.getState().setIdentity(session, {
    uid: 'u1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: 'admiral',
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  const { container } = render(<ShipPlot hostile={false} aboard viewerId="aegis" />);

  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('FLEETWIDE RED ALERT ACTIVE');
  expect(status.closest('[aria-hidden="true"]')).toBeNull();
  expect(container.querySelector('.ship-plot')).toHaveAttribute('data-expanded', 'false');

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));

  expect(container.querySelector('.ship-plot')).toHaveAttribute('data-expanded', 'true');
  expect(screen.getByRole('status')).toBe(status);
  expect(screen.getByRole('status')).toHaveTextContent('FLEETWIDE RED ALERT ACTIVE');
});

it('does not add a combat-range key to expanded DRADIS', async () => {
  const user = userEvent.setup();
  render(<ShipPlot hostile={false} aboard viewerId="aegis" />);

  expect(screen.queryByRole('complementary', { name: 'Combat range bands' }))
    .not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));

  expect(screen.queryByRole('complementary', { name: 'Combat range bands' }))
    .not.toBeInTheDocument();
});

it('shows the current galactic coordinate only in the expanded display', async () => {
  const user = userEvent.setup();
  render(
    <ShipPlot
      hostile={false}
      aboard
      viewerId="aegis"
      shipGalacticCoordinates={{ aegis: '0042' }}
    />,
  );

  const zoom = screen.getByRole('button', { name: /zoom into dradis/i });
  expect(screen.queryByText('GALACTIC COORDINATES')).not.toBeInTheDocument();
  expect(screen.queryByText('0042')).not.toBeInTheDocument();

  await user.click(zoom);
  expect(screen.getByText('GALACTIC COORDINATES').parentElement)
    .toHaveTextContent('GALACTIC COORDINATES // 0042');
});

it('blinds DRADIS during a jump, then restores only ships that arrived at the destination', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-07T20:00:00.000Z'));
  const { container } = render(
    <ShipPlot
      hostile={false}
      aboard
      viewerId="aegis"
      shipGalacticCoordinates={{ aegis: '5143', dione: '5143', icebreaker: '0000' }}
      shipJumpTransitions={{
        aegis: {
          id: 'jump-1',
          shipId: 'aegis',
          origin: '0000',
          destination: '5143',
          occurredAt: '2026-09-07T20:00:00.000Z',
        },
      }}
    />,
  );

  const plot = container.querySelector('.ship-plot');
  expect(plot).toHaveAttribute('data-jump-transit', 'true');
  expect(screen.getByRole('status', { name: /contacts lost/i })).toHaveTextContent(/ftl transit/i);
  expect(container.querySelectorAll('.contact-plot__contact')).toHaveLength(0);

  act(() => { vi.advanceTimersByTime(2_000); });

  expect(plot).toHaveAttribute('data-jump-transit', 'false');
  expect(screen.queryByRole('status', { name: /contacts lost/i })).not.toBeInTheDocument();
  expect(container.querySelectorAll('.contact-plot__contact')).toHaveLength(1);
  expect(container.querySelector('.contact-plot__contact')).toHaveTextContent('DIONE');
});

it('plots only canonical active vessels when the Capybara toggle remains enabled', () => {
  const { container } = render(
    <ShipPlot
      hostile={false}
      aboard
      viewerId="aegis"
      capybaraEnabled
      activeRoleIds={['admiral']}
      activeVesselIds={['aegis']}
      shipGalacticCoordinates={{ aegis: '0000', capybara: '0000' }}
    />,
  );

  expect(container.querySelectorAll('.contact-plot__contact')).toHaveLength(0);
});

it('removes a destroyed DRADIS contact while retaining surviving contacts', () => {
  render(
    <ShipPlot
      hostile={false}
      aboard
      viewerId="aegis"
      activeVesselIds={['aegis', 'dione', 'shepherd']}
      shipDamage={{
        dione: { damagedSystemIds: [], destroyed: true },
      }}
    />,
  );

  expect(screen.queryByText('DIONE')).not.toBeInTheDocument();
  expect(screen.getByText('SHEPHERD')).toBeInTheDocument();
});

it('keeps rotation locked and presents galactic orientation as a non-interactive 3D instrument', async () => {
  const user = userEvent.setup();
  const { container } = render(
    <ShipPlot hostile={false} aboard viewerId="aegis" />,
  );
  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));

  const viewport = container.querySelector<HTMLElement>('.ship-plot__viewport');
  const rig = container.querySelector<HTMLElement>('.contact-plot__rig');
  expect(viewport).toBeInTheDocument();
  expect(rig?.style.getPropertyValue('--view-pitch')).toBe('14deg');
  expect(rig?.style.getPropertyValue('--view-yaw')).toBe('0deg');

  if (!viewport) throw new Error('Expected a DRADIS viewport.');
  fireEvent.pointerDown(viewport, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 140, clientY: 125 });
  fireEvent.pointerUp(viewport, { pointerId: 1, clientX: 140, clientY: 125 });
  fireEvent.keyDown(viewport, { key: 'ArrowRight' });

  expect(rig?.style.getPropertyValue('--view-pitch')).toBe('14deg');
  expect(rig?.style.getPropertyValue('--view-yaw')).toBe('0deg');
  expect(screen.queryByRole('application', { name: /rotatable dradis/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /reset.*galactic orientation/i }))
    .not.toBeInTheDocument();

  const compass = screen.getByRole('img', { name: /3d galactic orientation/i });
  expect(compass).toHaveTextContent(/north/i);
  expect(compass).toHaveTextContent(/south/i);
  expect(compass).toHaveTextContent(/east/i);
  expect(compass).toHaveTextContent(/west/i);
});

it('keeps contacts, names, and altitude indicators inside the oriented 3D rig', () => {
  const { container } = render(
    <ShipPlot hostile={false} aboard viewerId="aegis" />,
  );
  const rig = container.querySelector('.contact-plot__rig');

  expect(rig).toContainElement(container.querySelector('.contact-plot__blip'));
  expect(rig).toContainElement(container.querySelector('.contact-plot__tag'));
  expect(rig).toContainElement(container.querySelector('.contact-plot__drop'));
});
it('reserves space above the bottom-left warning for the expanded DRADIS compass', () => {
  const css = readFileSync('src/index.css', 'utf8');
  expect(css).toMatch(/\.ship-plot:has\(\.contact-plot__red-alert\) \.ship-plot__compass\s*\{[^}]*bottom:\s*calc\(max\(0\.75rem, env\(safe-area-inset-bottom\)\) \+ 2\.75rem\)/);
});

it('keeps both airspace-window countdowns at the lower left of compact and expanded DRADIS', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:00:00.000Z'));
  const restrictedPhase = {
    turn: 1,
    teamPhaseEndsAt: '2026-09-06T12:10:00.000Z',
    openAirspaceEndsAt: '2026-09-06T12:30:00.000Z',
    airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false },
  };

  const view = render(<ShipPlot hostile={false} aboard viewerId="aegis" turnPhase={restrictedPhase} />);

  expect(screen.getByRole('status', { name: 'Airspace closed // 10:00 remaining' }))
    .toHaveAttribute('data-tone', 'blue');
  fireEvent.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  expect(screen.getByRole('status', { name: 'Airspace closed // 10:00 remaining' }))
    .toHaveAttribute('data-tone', 'blue');

  view.unmount();
  render(<ShipPlot hostile={false} aboard viewerId="aegis" turnPhase={{
    ...restrictedPhase,
    teamPhaseEndsAt: '2026-09-06T11:50:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
  }} />);

  expect(screen.getByRole('status', { name: 'Airspace open // 30:00 remaining' }))
    .toHaveAttribute('data-tone', 'blue');
  fireEvent.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  expect(screen.getByRole('status', { name: 'Airspace open // 30:00 remaining' }))
    .toHaveAttribute('data-tone', 'blue');

  const css = readFileSync('src/index.css', 'utf8');
  expect(css).toMatch(/\.turn-phase-timer\[data-tone=['"]blue['"]\][^}]*color:\s*var\(--cic-cyan-hot\)/);
});

// #648: the expanded DRADIS names its perspective ship with the contact, so a
// split fleet's contact reaches only the part holding that ship.
it('triggers an unknown contact from the expanded DRADIS perspective ship (#648)', async () => {
  const user = userEvent.setup();
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active' as const, ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  useSessionStore.getState().setIdentity(session, {
    uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Mac / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  vi.mocked(triggerDradisContact).mockResolvedValue(undefined);
  render(<ShipPlot hostile={false} aboard viewerId="icebreaker" ambientSession={session} />);

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  const effects = screen.getByRole('region', { name: /gm dradis effects/i });
  await user.click(within(effects).getByRole('button', { name: /trigger unknown contact/i }));
  expect(triggerDradisContact).toHaveBeenCalledWith('icebreaker');
});

// #655: while the fleet is split, the GM DRADIS control names the part a contact reaches.
function setUpGmDradis(extra: Record<string, unknown>) {
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active' as const, ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon'], ...extra,
  };
  useSessionStore.getState().setIdentity(session, {
    uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Mac / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  return session;
}

it('names the part of a split fleet that an unknown contact will reach (#655)', async () => {
  const user = userEvent.setup();
  const session = setUpGmDradis({ shipFleetGroupIds: {
    aegis: 'fleet-1', dione: 'fleet-1', icebreaker: 'fleet-2', quellon: 'fleet-2',
  } });
  render(<ShipPlot hostile={false} aboard viewerId="quellon" ambientSession={session} />);

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  const effects = screen.getByRole('region', { name: /gm dradis effects/i });
  expect(effects).toHaveTextContent('Fleet split // a contact reaches only the part of the fleet with the Icebreaker and Quellon.');
});

it('names no part while the fleet is together (#655)', async () => {
  const user = userEvent.setup();
  const session = setUpGmDradis({ shipFleetGroupIds: {
    aegis: 'fleet-1', dione: 'fleet-1', icebreaker: 'fleet-1', quellon: 'fleet-1',
  } });
  render(<ShipPlot hostile={false} aboard viewerId="quellon" ambientSession={session} />);

  await user.click(screen.getByRole('button', { name: /zoom into dradis/i }));
  const effects = screen.getByRole('region', { name: /gm dradis effects/i });
  expect(effects).not.toHaveTextContent(/part of the fleet/i);
});

// #645 review F4: an ended role's console DRADIS has no ship to centre on (the Wolf Commander's console
// falls back to the AEGIS). With positions withheld it marks no ship at its centre, compact or expanded,
// so nothing sits under the reason; a console still waiting for its own ship's fix keeps its centre.
it('marks no ship at the centre while an ended role\'s positions are withheld', async () => {
  const user = userEvent.setup();
  const { container, rerender } = render(
    <ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority positionsWithheld />,
  );
  expect(container.querySelector('.contact-plot__origin')).toBeNull();
  expect(screen.queryByText('AEGIS')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Zoom into DRADIS panel' }));
  expect(container.querySelector('.contact-plot__origin')).toBeNull();
  rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority />);
  expect(container.querySelector('.contact-plot__origin')).toHaveTextContent('AEGIS');
});
