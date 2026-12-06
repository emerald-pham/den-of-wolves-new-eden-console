import { Profiler } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import FleetGroupPanel from './FleetGroupPanel';

it('keeps group-note controls usable when optional navigation and taxi data are absent', () => {
  let commits = 0;
  const onRender = () => {
    if (++commits > 5) throw new Error('Group-note panel entered a repeated-render loop.');
  };
  expect(() => render(<Profiler id="group-notes" onRender={onRender}>
    <FleetGroupPanel groupId="fleet-2" actorUid="player-1" notes={[]} draft="A local note"
      busy={false} notice="" onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />
  </Profiler>)).not.toThrow();
  expect(screen.getByRole('button', { name: 'Send group note' })).toBeEnabled();
  expect(commits).toBeLessThanOrEqual(3);
});

// Table parity (A3): members read their part by its ships; the facilitator reads the group's readable name (#645).
it('names the member\'s part by its ships instead of the internal group id', () => {
  const navigation = { sampledAt: '2026-12-03T10:00:00.000Z', transits: [],
    ships: [{ shipId: 'aegis', coordinate: '5143' }, { shipId: 'dione', coordinate: '5143' }] };
  const { unmount } = render(<FleetGroupPanel groupId="fleet-2" actorUid="player-1" notes={[]} draft="" busy={false}
    notice="" partShipIds={['aegis', 'dione']} navigation={navigation as never} scannedCoordinates={['6798']} canShare
    onShare={vi.fn()} onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  const panel = screen.getByRole('region', { name: 'Fleet group communication' });
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Your part of the fleet: AEGIS and Dione');
  expect(screen.getByRole('checkbox', { name: 'All ships in your part of the fleet' })).toBeInTheDocument();
  expect(panel).not.toHaveTextContent('fleet-2');
  unmount();

  render(<FleetGroupPanel groupId="fleet-2" groupName="Whole fleet" actorUid="gm" notes={[]} draft="" busy={false} notice=""
    onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Fleet group // Whole fleet');
});

// #655 N2: a member held for placement belongs to no part, so the heading names
// none instead of ending in an empty list of ships.
it('tells a member held for placement they are waiting for a place instead of naming an empty part', () => {
  render(<FleetGroupPanel groupId="fleet-2" actorUid="newcomer" notes={[]} draft="" busy={false}
    notice="" partShipIds={[]} onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  const heading = screen.getByRole('heading', { level: 2 });
  expect(heading).toHaveTextContent('Waiting for the facilitator to place you in the fleet');
  expect(heading).not.toHaveTextContent('Your part of the fleet');
});

// #655 m3: the words beside the part's name match it (docs/PLAYER_COPY_LEXICON.md):
// a member reads "your part of the fleet", and the facilitator keeps "fleet group".
it('describes the notes and positions in the words of the reader\'s part name', () => {
  const { unmount } = render(<FleetGroupPanel groupId="fleet-2" actorUid="player-1" notes={[]} draft="" busy={false}
    notice="" partShipIds={['aegis', 'dione']} onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  const panel = screen.getByRole('region', { name: 'Fleet group communication' });
  expect(panel).toHaveTextContent('Notes and announcements here stay with your part of the fleet.');
  expect(panel).not.toHaveTextContent('stay with this fleet');
  expect(screen.getByRole('region', { name: 'Ship positions' })).toBeInTheDocument();
  unmount();

  render(<FleetGroupPanel groupId="fleet-2" actorUid="gm" notes={[]} draft="" busy={false} notice=""
    onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  expect(screen.getByRole('region', { name: 'Fleet group communication' }))
    .toHaveTextContent('Notes and announcements here stay with this fleet group.');
});

// #645: the facilitator's panel names the group by the readable name it is given, and
// nothing on it reads the internal group id.
it('shows the facilitator the group\'s readable name and never its group id', () => {
  const navigation = { sampledAt: '2026-12-03T10:00:00.000Z', transits: [],
    ships: [{ shipId: 'aegis', coordinate: '5143' }, { shipId: 'dione', coordinate: '5143' }] };
  render(<FleetGroupPanel groupId="fleet-2" groupName="Part with AEGIS and Dione" actorUid="gm" notes={[]} draft=""
    busy={false} notice="" navigation={navigation as never} scannedCoordinates={['6798']} canShare onShare={vi.fn()}
    onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  const panel = screen.getByRole('region', { name: 'Fleet group communication' });
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Fleet group // Part with AEGIS and Dione');
  expect(screen.getByRole('checkbox', { name: 'All ships in this fleet group' })).toBeInTheDocument();
  expect(panel).not.toHaveTextContent(/fleet-\d/i);
});

// #645 F3: member copy never says "fleet group" (docs/PLAYER_COPY_LEXICON.md); the note
// controls say where a note goes in the lexicon's words. Facilitator controls may keep "fleet group".
it('labels a member\'s note controls by their part or the whole fleet, never "fleet group"', () => {
  const { unmount } = render(<FleetGroupPanel groupId="fleet-2" actorUid="player-1" notes={[]} draft="Hold here"
    busy={false} notice="" partShipIds={['aegis', 'dione']} onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  const split = screen.getByRole('region', { name: 'Fleet communication' });
  expect(screen.getByRole('textbox', { name: 'Note to your part of the fleet' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send note' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Refresh notes' })).toBeEnabled();
  expect(split.outerHTML).not.toMatch(/fleet group|group note/i);
  unmount();

  render(<FleetGroupPanel groupId="fleet-1" actorUid="player-1" notes={[]} draft="" busy={false} notice=""
    partShipIds={null} onDraft={vi.fn()} onSend={vi.fn()} onRefresh={vi.fn()} />);
  expect(screen.getByRole('textbox', { name: 'Note to the whole fleet' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Fleet communication' }).outerHTML).not.toMatch(/fleet group|group note/i);
});
