import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FleetGroupWorkspace from './FleetGroupWorkspace';
import { useSessionStore } from '@/store/useSessionStore';
import {
  ClientGuardError, UNCERTAIN_GROUP_ACTION_MESSAGE, UNCONFIRMED_GROUP_ACTION_MESSAGE, UncertainActionPendingError,
} from '@/lib/clientGuardError';
import { CommandFailure } from '@/lib/commandClient';
const mocks = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn(), confirm: vi.fn(), readNavigation: vi.fn(), share: vi.fn(), transferTaxi: vi.fn(),
  roster: [{ uid: 'crew-1', displayName: 'Pilot Mira', role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-engineer' }] }));
vi.mock('@/lib/fleetGroupService', () => ({ createCurrentFleetGroupActions: () => ({
  read: mocks.read, send: mocks.send, confirmPartition: mocks.confirm,
  readNavigation: mocks.readNavigation, share: mocks.share, transferTaxi: mocks.transferTaxi,
}) }));
vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: (_sessionId: string, onPlayers: (players: unknown[]) => void) => {
  onPlayers(mocks.roster); return vi.fn();
}, subscribeSessionPlayers: (_sessionId: string, onPlayers: (players: unknown[]) => void) => {
  onPlayers(mocks.roster); return vi.fn();
} }));
beforeEach(() => {
  useSessionStore.getState().reset();
  mocks.read.mockReset().mockResolvedValue({ groupId: 'fleet-2', messages: [{ id: 'r1', actorUid: 'bob', text: 'Hold here.', sentAt: '2026-09-30T10:00:00Z' }] });
  mocks.send.mockReset().mockResolvedValue({ status: 'committed', groupId: 'fleet-2', messageId: 'r2' });
  mocks.confirm.mockReset().mockResolvedValue({ status: 'committed', navigationRevision: 2, groupIds: ['fleet-1', 'fleet-2'] });
  mocks.readNavigation.mockReset().mockResolvedValue({ groupId: 'fleet-2', navigationRevision: 1, fleetPartitionRevision: 1,
    sampledAt: '2026-10-02T10:00:00Z', ships: [
      { shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' },
      { shipId: 'capybara', fleetGroupId: 'fleet-2', coordinate: '1413' },
    ], dockedShuttles: [], transits: [] });
  mocks.share.mockReset().mockResolvedValue({ status: 'committed', requestId: 'share-1', groupId: 'fleet-2',
    coordinate: '1413', recipientShipIds: ['quellon'], navigationRevision: 2 });
  mocks.transferTaxi.mockReset().mockResolvedValue({ status: 'committed', requestId: 'taxi-1', kind: 'fuel',
    sourceGroupId: 'fleet-2', targetGroupId: 'fleet-1', targetShipId: 'aegis', units: 1 });
});
function seed(role = 'player') {
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 3,
    activeVesselIds: ['aegis', 'quellon', 'capybara'],
    shuttleControl: { hummingbird: { shuttleId: 'hummingbird', ownerRoleId: 'quellon-explorer', ownerUid: 'alice', holderUid: 'alice', revision: 0 } },
    shuttleDockings: [{ shuttleId: 'hummingbird', shipId: 'quellon', dockedAt: '2026-10-02T10:00:00Z' }],
    shuttleFuelled: { hummingbird: true },
    shipResources: { quellon: { fuel: 3 } },
    playerDiscovery: { groupId: 'fleet-2', revision: 1, knownCoordinates: ['0000', '1413'],
      fleetGroupVesselIds: ['quellon', 'capybara'], fleetGroupPursuitValue: 2 } } as never,
    me: { uid: 'alice', sessionId: 's1', role, fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-explorer' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: role === 'gm' ? { id: 'bridge', sessionId: 's1', uid: 'alice' } as never : null });
}
it('renders own group notes and sends a bounded group note through the connected service', async () => {
  seed(); render(<FleetGroupWorkspace />);
  expect(await screen.findByText('Hold here.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));
  expect(screen.queryByRole('button', { name: 'Confirm separated fleet groups' })).toBeNull();
});
it('mounts the facilitator partition confirmation but hides notes when context goes stale', async () => {
  seed('gm'); const result = render(<FleetGroupWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm separated fleet groups' }));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  act(() => { useSessionStore.setState({ connection: 'offline' }); }); result.rerender(<FleetGroupWorkspace />);
  expect(screen.queryByText('Hold here.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send note' })).toBeNull();
});

// #620: when parts rejoin at a printed mission system, the confirmation names each
// arrival it retired, why, and what happened to a Boa pick on it.
it('names each retired mission arrival and why in the facilitator partition notice', async () => {
  mocks.confirm.mockResolvedValue({ status: 'committed', navigationRevision: 2, groupIds: ['fleet-1', 'fleet-3'],
    retiredArrivals: [
      { retiredOpportunityId: 'arrival-fleet-2-A-6837', keptOpportunityId: 'arrival-fleet-1-A-6837',
        fromGroupId: 'fleet-2', groupId: 'fleet-1', coordinate: '6837', siteCode: 'D',
        siteName: 'Abandoned Explorer Outpost', sourceShipId: 'shepherd', sourceCycle: 4,
        reason: 'group-holds-arrival', boaPick: 'carried' },
      { retiredOpportunityId: 'arrival-fleet-4-A-8378-cycle-4', keptOpportunityId: 'arrival-fleet-3-A-8378-cycle-4',
        fromGroupId: 'fleet-4', groupId: 'fleet-3', coordinate: '8378', siteCode: 'J', siteName: 'Unstable Star',
        sourceShipId: 'quellon', sourceCycle: 4, reason: 'site-mission-started', boaPick: 'cleared' },
    ] });
  seed('gm'); render(<FleetGroupWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm separated fleet groups' }));
  const notice = await screen.findByText(/Current ship positions confirmed/);
  expect(notice).toHaveTextContent(/Away mission arrival at 6837 \(Abandoned Explorer Outpost\), from the SHEPHERD, was retired: a part of the fleet already holds an arrival there/);
  expect(notice).toHaveTextContent(/pending Boa choice moved to the kept arrival/);
  expect(notice).toHaveTextContent(/Away mission arrival at 8378 \(Unstable Star\), from the QUELLON, was retired: a part of the fleet already started this system’s away mission/);
  expect(notice).toHaveTextContent(/pending Boa choice was cleared/);
});

// #620 risk review 7 (D7-N2): a lineage retirement credits the part that started the
// mission, and an every-cycle site is closed for this cycle only.
it('credits the part that started the mission when a lineage retirement is named', async () => {
  mocks.confirm.mockResolvedValue({ status: 'committed', navigationRevision: 2, groupIds: ['fleet-1'],
    retiredArrivals: [
      { retiredOpportunityId: 'arrival-fleet-1-A-6837', keptOpportunityId: 'arrival-fleet-2-A-6837',
        fromGroupId: 'fleet-1', groupId: 'fleet-1', coordinate: '6837', siteCode: 'D',
        siteName: 'Abandoned Explorer Outpost', sourceShipId: 'aegis', sourceCycle: 4,
        reason: 'site-mission-started', boaPick: 'cleared' },
      { retiredOpportunityId: 'arrival-fleet-1-A-8378-cycle-3', keptOpportunityId: 'arrival-fleet-2-A-8378-cycle-4',
        fromGroupId: 'fleet-1', groupId: 'fleet-1', coordinate: '8378', siteCode: 'J', siteName: 'Unstable Star',
        sourceShipId: 'aegis', sourceCycle: 3, reason: 'site-mission-started', boaPick: 'none' },
    ] });
  seed('gm'); render(<FleetGroupWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm separated fleet groups' }));
  const notice = await screen.findByText(/Current ship positions confirmed/);
  expect(notice).toHaveTextContent(/at 6837 \(Abandoned Explorer Outpost\), from the AEGIS, was retired: a part of the fleet already started this system’s away mission, so no second one is dealt\./);
  expect(notice).toHaveTextContent(/only while Boa is with a part of the fleet at this system/);
  expect(notice).toHaveTextContent(/at 8378 \(Unstable Star\), from the AEGIS, was retired: a part of the fleet already started this system’s away mission, so no second one is dealt this cycle\./);
});

it('shares only a known coordinate to selected ships from the fresh current-group projection', async () => {
  seed(); render(<FleetGroupWorkspace />);
  const system = await screen.findByLabelText('Scanned system to share');
  fireEvent.change(system, { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));
  await waitFor(() => expect(mocks.share).toHaveBeenCalledWith('1413', ['quellon']));
  expect(await screen.findByRole('status')).toHaveTextContent(/shared/i);
});

it('offers a legal taxi payload form and reports the server committed fuel result', async () => {
  seed(); render(<FleetGroupWorkspace />);
  fireEvent.change(await screen.findByLabelText('Taxi destination ship'), { target: { value: 'aegis' } });
  fireEvent.change(screen.getByLabelText('Taxi payload'), { target: { value: 'fuel' } });
  fireEvent.change(screen.getByLabelText('Fuel units'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send scout taxi' }));
  await waitFor(() => expect(mocks.transferTaxi).toHaveBeenCalledWith({ shuttleId: 'hummingbird', targetShipId: 'aegis', payload: { kind: 'fuel', units: 1 } }));
  expect(await screen.findByRole('status')).toHaveTextContent(/fuel/i);
});

it('lets the current taxi owner select at most two connected members from the server scoped group roster', async () => {
  seed(); useSessionStore.setState(state => ({ me: { ...state.me!, assignedRoleId: 'quellon-explorer' } as never }));
  render(<FleetGroupWorkspace />);
  fireEvent.change(await screen.findByLabelText('Taxi destination ship'), { target: { value: 'aegis' } });
  fireEvent.change(screen.getByLabelText('Taxi payload'), { target: { value: 'players' } });
  fireEvent.click(screen.getByLabelText('Pilot Mira'));
  fireEvent.click(screen.getByRole('button', { name: 'Send scout taxi' }));
  await waitFor(() => expect(mocks.transferTaxi).toHaveBeenCalledWith({ shuttleId: 'hummingbird', targetShipId: 'aegis',
    payload: { kind: 'players', playerUids: ['crew-1'] } }));
});

it('keeps sharing and taxi controls compact, adjacent to their labels, and tappable on short viewports', async () => {
  seed();
  const { container } = render(<div className="pc07-review-scene"><FleetGroupWorkspace /></div>);
  const checkbox = await screen.findByRole('checkbox', { name: /quellon/i });
  const stylesheet = document.createElement('style');
  stylesheet.textContent = `.pc07-review-scene input[type="checkbox"] { width: 44px; height: 44px; }\n${readFileSync('src/components/FleetGroupWorkspace.css', 'utf8')}`;
  document.head.append(stylesheet);
  try {
    const checkboxStyle = getComputedStyle(checkbox);
    const labelStyle = getComputedStyle(checkbox.closest('label')!);
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Taxi shuttle"]')!;
    const css = readFileSync('src/components/FleetGroupWorkspace.css', 'utf8');
    expect(labelStyle.display).toBe('flex');
    expect(labelStyle.alignItems).toBe('center');
    expect(Number.parseFloat(labelStyle.minHeight)).toBeGreaterThanOrEqual(44);
    expect(checkboxStyle.width).toBe('20px');
    expect(checkboxStyle.height).toBe('20px');
    expect(select).toBeInTheDocument();
    expect(css).toMatch(/font:\s*16px\/1\.35 var\(--cic-mono\)/);
    expect(css).toMatch(/max-height:\s*480px[^}]*landscape|landscape[^}]*max-height:\s*480px/s);
  } finally {
    stylesheet.remove();
  }
});

// #666: a return to the tab resumes a live view, which marks it connecting from cache until the reply. The
// panel used to unmount for that round trip (its key held the live state), losing focus and re-reading the
// notes. It now stays mounted, keeps the draft and the focused field, and holds its commands until the
// reply; a resume that fails still takes it away as before.
it('keeps the panel, its draft and the focused note field through a resume of a live view, holding its commands until the reply', async () => {
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  const panel = screen.getByRole('region', { name: 'Fleet communication' });
  const field = screen.getByLabelText('Note to the whole fleet');
  fireEvent.change(field, { target: { value: 'Stay together.' } });
  field.focus();
  const reads = mocks.read.mock.calls.length;

  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
  expect(screen.getByRole('region', { name: 'Fleet communication' })).toBe(panel);
  expect(screen.getByLabelText('Note to the whole fleet')).toBe(field);
  expect(field).toHaveFocus();
  expect(field).toHaveValue('Stay together.');
  expect(screen.getByText('Hold here.')).toBeVisible();
  const send = screen.getByRole('button', { name: 'Send note' });
  expect(send).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(send);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh notes' }));
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.read.mock.calls.length).toBe(reads);

  // A note sent while the tab was away arrives with the refresh that follows the reply, in place.
  mocks.read.mockResolvedValue({ groupId: 'fleet-2', messages: [
    { id: 'r1', actorUid: 'bob', text: 'Hold here.', sentAt: '2026-09-30T10:00:00Z' },
    { id: 'r3', actorUid: 'bob', text: 'Jump at the bell.', sentAt: '2026-09-30T10:05:00Z' }] });
  act(() => {
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
  });
  expect(screen.getByRole('region', { name: 'Fleet communication' })).toBe(panel);
  expect(field).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Send note' })).not.toHaveAttribute('aria-disabled');
  expect(await screen.findByText('Jump at the bell.')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Fleet communication' })).toBe(panel);
  expect(field).toHaveFocus();
  expect(field).toHaveValue('Stay together.');
  expect(mocks.read.mock.calls.length).toBe(reads + 1);
});

it('takes the panel away when a resume of a live view fails and leaves the view offline', async () => {
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
  expect(screen.getByRole('region', { name: 'Fleet communication' })).toBeVisible();

  act(() => { useSessionStore.getState().setConnection('offline'); });
  expect(screen.queryByRole('region', { name: 'Fleet communication' })).toBeNull();
  expect(screen.queryByText('Hold here.')).toBeNull();
});

it('does not open a panel it never showed live, or for another group, while a resume is still unverified', async () => {
  seed();
  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
  const result = render(<FleetGroupWorkspace />);
  expect(screen.queryByRole('region', { name: 'Fleet communication' })).toBeNull();
  expect(mocks.read).not.toHaveBeenCalled();
  result.unmount();

  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    const me = useSessionStore.getState().me!;
    useSessionStore.getState().setMe({ ...me, fleetGroupId: 'fleet-3' });
  });
  expect(screen.queryByRole('region', { name: 'Fleet communication' })).toBeNull();
});

// #666 review S1: a note sent just before leaving the tab can have its reply land while the panel is held.
// The server committed it, but the service's post-commit liveness guard throws a client guard error because
// the view is not live. At base the panel remounted and dropped that error silently; a held panel must drop
// it too, or it tells the player a committed note was not sent. A server refusal still shows.
function holdForResume() {
  act(() => {
    useSessionStore.getState().setConnection('connecting', { resumingLiveView: true });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
  });
}
function endResume() {
  act(() => {
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
  });
}

it('does not report a committed note as unsent when its reply lands while the panel is held', async () => {
  let settle: (error: unknown) => void = () => undefined;
  mocks.send.mockImplementation(() => new Promise((_resolve, reject) => { settle = reject; }));
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));

  holdForResume();
  mocks.read.mockResolvedValue({ groupId: 'fleet-2', messages: [
    { id: 'r1', actorUid: 'bob', text: 'Hold here.', sentAt: '2026-09-30T10:00:00Z' },
    { id: 'r2', actorUid: 'alice', text: 'Stay together.', sentAt: '2026-09-30T10:05:00Z' }] });
  await act(async () => { settle(new ClientGuardError('Wait for the live server session and current fleet group.')); });
  endResume();

  expect(await screen.findByText('Stay together.', { selector: 'p, li, span, div' })).toBeVisible();
  expect(screen.queryByText('Wait for the live server session and current fleet group.')).toBeNull();
});

// Guard, not red: only the client's own liveness guard is dropped while held. A refusal from the server
// arriving during the hold is still the player's to see.
it('still shows a server refusal that arrives while the panel is held', async () => {
  let settle: (error: unknown) => void = () => undefined;
  mocks.send.mockImplementation(() => new Promise((_resolve, reject) => { settle = reject; }));
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalled());

  holdForResume();
  await act(async () => { settle(new CommandFailure({ kind: 'conflict', message: 'Your fleet group changed.' } as never)); });
  endResume();
  expect(await screen.findByText('Your fleet group changed.')).toBeVisible();
});

// #666 re-check RS1: only a held panel drops a client guard. On a live panel the same kind of error, here
// the service's uncertain-result guard after a transport failure, is the player's to see.
// 0.6.2 (#666 review R2-3): for a note, the player sees it in member words, not the service's developer line.
// 0.6.2 round 2 (review N8): "its reply was lost" could read as another member's reply, so the line says the fleet
// link dropped before the member's note was confirmed.
it('still shows a client guard error on a live panel, in member words for a note', async () => {
  mocks.send.mockRejectedValue(new ClientGuardError(
    'The group action result is uncertain. Retry the exact action while this live context remains current.'));
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));

  expect(await screen.findByText('Note may not have been sent: the fleet link dropped before your note was confirmed. ' +
    'Press Send note again; it will not post twice.')).toBeVisible();
});

// #666 review S2: the in-place re-read after a confirmed resume also re-samples the plot, so a shuttle that
// departed or docked while the player was away shows. Nothing is sampled while the panel is held.
it('re-samples the plot once after a held panel\'s resume is confirmed, and not while it is held', async () => {
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  await waitFor(() => expect(mocks.readNavigation).toHaveBeenCalled());
  const samples = mocks.readNavigation.mock.calls.length;

  holdForResume();
  await act(async () => { await Promise.resolve(); });
  expect(mocks.readNavigation.mock.calls.length).toBe(samples);

  endResume();
  await waitFor(() => expect(mocks.readNavigation.mock.calls.length).toBe(samples + 1));
  await act(async () => { await Promise.resolve(); });
  expect(mocks.readNavigation.mock.calls.length).toBe(samples + 1);
});

// #645 S3: an ended role (the Wolf Commander, or dead and awaiting a re-role) no longer serves a ship,
// so the server withholds the part's positions. The panel says so plainly instead of promising a
// sample that never comes, and it does not ask for one.
it.each([
  ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
  ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
])('tells a member who is %s why ship positions are not shown, without asking for them', async (_state, fields) => {
  seed();
  useSessionStore.setState(state => ({ me: { ...state.me!, ...fields } as never }));
  render(<FleetGroupWorkspace />);

  const positions = await screen.findByRole('region', { name: 'Ship positions' });
  expect(positions).toHaveTextContent('Your role no longer serves a ship, so ship positions are not shown. ' +
    'They return when the facilitator gives you a role aboard a ship.');
  expect(screen.queryByText(/until a fresh server sample arrives/)).not.toBeInTheDocument();
  expect(mocks.readNavigation).not.toHaveBeenCalled();
});

// #645 N7 (ended-role round-2 review): a role can end while the stations panel is open. A re-role
// to Wolf Commander rewrites the member's discovery projection at the same navigation revision,
// so only the ended state itself can clear the part's plot already on screen. A death deletes the
// projection as well. Either way the last plot goes, and the panel says why positions are not shown.
it.each([
  ['re-roled to Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }, false],
  ['killed and awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }, true],
])('clears the part\'s plot already on screen when the member is %s', async (_state, fields, projectionDeleted) => {
  seed(); const result = render(<FleetGroupWorkspace />);
  const ships = await screen.findByRole('list', { name: 'Ship coordinates' });
  expect(ships).toHaveTextContent('1413');

  act(() => {
    useSessionStore.setState(state => ({
      me: { ...state.me!, ...fields } as never,
      ...(projectionDeleted ? { session: { ...state.session!, playerDiscovery: undefined } as never } : {}),
    }));
  });
  result.rerender(<FleetGroupWorkspace />);

  const positions = await screen.findByRole('region', { name: 'Ship positions' });
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Ship coordinates' })).toBeNull());
  expect(positions).not.toHaveTextContent('1413');
  expect(positions).toHaveTextContent('Your role no longer serves a ship, so ship positions are not shown.');
});

// #645 review F1: SP-O2 keeps a visitor's discovery projection, which names the host ship they are aboard.
// Its known coordinates are the host's, and the server records a share as coming from the host. A visitor
// operates no host ship (645-SP-O2, fail closed), so only a member aboard their own role's ship is offered
// "Share a scanned system".
// A live craft captain holds the craft's role as a replacement role over their printed one.
it.each([
  ['a taxi passenger aboard the QUELLON', { assignedRoleId: 'wing-commander' }],
  ['a craft captain whose craft is docked at the QUELLON',
    { assignedRoleId: 'dione-captain', replacementRoleId: 'gorgoneion-captain', replacementStatus: null }],
])('does not offer %s the host ship\'s share', async (_member, role) => {
  seed();
  useSessionStore.setState(state => ({
    me: { ...state.me!, ...role } as never,
    session: { ...state.session!, playerDiscovery: { ...state.session!.playerDiscovery!, shipId: 'quellon' } } as never,
  }));
  render(<FleetGroupWorkspace />);

  expect(await screen.findByRole('list', { name: 'Ship coordinates' })).toHaveTextContent('1413');
  expect(screen.queryByLabelText('Scanned system to share')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Share scanned system' })).toBeNull();
});
it('still offers the share to crew aboard their own role\'s ship', async () => {
  seed();
  useSessionStore.setState(state => ({
    session: { ...state.session!, playerDiscovery: { ...state.session!.playerDiscovery!, shipId: 'quellon' } } as never,
  }));
  render(<FleetGroupWorkspace />);
  expect(await screen.findByLabelText('Scanned system to share')).toBeInTheDocument();
});

// #645: the facilitator reads each fleet group by its ships, never by its internal id.
function seedSplitFacilitator() {
  seed('gm');
  useSessionStore.setState(state => ({ session: { ...state.session!,
    shipFleetGroupIds: { aegis: 'fleet-1', quellon: 'fleet-2', capybara: 'fleet-2' } } as never }));
}

it('names the facilitator\'s fleet group by its ships, not its group id', async () => {
  seedSplitFacilitator(); render(<FleetGroupWorkspace />);
  const panel = screen.getByRole('region', { name: 'Fleet communication' });
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Fleet group // Part with Capybara and Quellon');
  expect(panel).not.toHaveTextContent(/fleet-\d/i);
});

// #645 round 2: the facilitator reads the whole roster, so a note's author is named by name and
// role; a member keeps "Another crew member", as they read no roster of the authors.
it('names a fleet note\'s author by name and role to the facilitator, and keeps a member\'s rule', async () => {
  mocks.read.mockResolvedValue({ groupId: 'fleet-2', messages: [
    { id: 'r1', actorUid: 'crew-1', text: 'Hold here.', sentAt: '2026-09-30T10:00:00Z' }] });
  seed('gm'); const facilitator = render(<FleetGroupWorkspace />);
  const note = (await screen.findByText('Hold here.')).closest('li')!;
  await waitFor(() => expect(note).toHaveTextContent(/^Hold here\.Pilot Mira \(Quellon Engineer\) \/\/ /));
  expect(note).not.toHaveTextContent(/crew member|crew-1/i);
  facilitator.unmount();
  seed(); render(<FleetGroupWorkspace />);
  const memberNote = (await screen.findByText('Hold here.')).closest('li')!;
  expect(memberNote).toHaveTextContent(/^Hold here\.Another crew member \/\/ /);
  expect(memberNote).not.toHaveTextContent(/Pilot Mira|crew-1/);
});

it('names the parts in a retired mission arrival notice by their ships, not their group ids', async () => {
  mocks.confirm.mockResolvedValue({ status: 'committed', navigationRevision: 2, groupIds: ['fleet-1'],
    retiredArrivals: [
      { retiredOpportunityId: 'arrival-fleet-2-A-6837', keptOpportunityId: 'arrival-fleet-1-A-6837',
        fromGroupId: 'fleet-2', groupId: 'fleet-1', coordinate: '6837', siteCode: 'D',
        siteName: 'Abandoned Explorer Outpost', sourceShipId: 'quellon', sourceCycle: 4,
        reason: 'group-holds-arrival', boaPick: 'cleared' },
      { retiredOpportunityId: 'arrival-fleet-1-A-8378-cycle-3', keptOpportunityId: 'arrival-fleet-2-A-8378-cycle-4',
        fromGroupId: 'fleet-1', groupId: 'fleet-1', coordinate: '8378', siteCode: 'J', siteName: 'Unstable Star',
        sourceShipId: 'aegis', sourceCycle: 3, reason: 'site-mission-started', boaPick: 'none' },
    ] });
  seedSplitFacilitator(); render(<FleetGroupWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm separated fleet groups' }));
  const notice = await screen.findByText(/Current ship positions confirmed/);
  expect(notice).toHaveTextContent('Away mission arrival at 6837 (Abandoned Explorer Outpost), from the QUELLON, ' +
    'was retired: the part with AEGIS already holds an arrival there, so the regrouped fleet keeps one away mission at this system.');
  expect(notice).toHaveTextContent('only while Boa is with the part with AEGIS at this system.');
  expect(notice).toHaveTextContent('Away mission arrival at 8378 (Unstable Star), from the AEGIS, was retired: ' +
    'the part with Capybara and Quellon already started this system’s away mission, so no second one is dealt this cycle.');
  expect(notice).not.toHaveTextContent(/fleet-\d|fleet group/i);
});

// #645 round 3: a member's note notices speak of notes and the fleet, never of a group.
it('tells a member their note was sent, or that fleet notes could not be loaded, without saying group', async () => {
  seed(); const { unmount } = render(<FleetGroupWorkspace />);
  expect(await screen.findByText('Hold here.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  expect(await screen.findByText('Note sent.')).toBeVisible();
  unmount();

  mocks.read.mockReset().mockRejectedValue(new Error('roster shard unavailable'));
  render(<FleetGroupWorkspace />);
  expect(await screen.findByText('Fleet notes could not be loaded.')).toBeVisible();
  expect(screen.queryByText(/group note/i)).toBeNull();
});

// #645 round 3: ships and shuttles read by their printed names, never their ids.
it('names the taxi shuttle, a shuttle in transit, its destination and a taxi arrival by their printed names', async () => {
  mocks.readNavigation.mockResolvedValue({ groupId: 'fleet-2', navigationRevision: 1, fleetPartitionRevision: 1,
    sampledAt: '2026-10-02T10:00:00Z', ships: [
      { shipId: 'quellon', fleetGroupId: 'fleet-2', coordinate: '0000' },
      { shipId: 'capybara', fleetGroupId: 'fleet-2', coordinate: '1413' },
    ], dockedShuttles: [], transits: [{ shuttleId: 'condor', destinationShipId: 'refinery-124', sampledAt: '2026-10-02T10:00:00Z' }] });
  mocks.transferTaxi.mockResolvedValue({ status: 'committed', requestId: 'taxi-1', kind: 'players',
    sourceGroupId: 'fleet-2', targetGroupId: 'fleet-1', targetShipId: 'refinery-124', playerUids: ['crew-1'] });
  seed(); render(<FleetGroupWorkspace />);
  const transits = await screen.findByRole('list', { name: 'Shuttles in transit' });
  expect(transits).toHaveTextContent(/^P\.S\. CONDOR in transit \/\/ REFINERY 124 \/\/ sampled /);
  expect(screen.getByRole('option', { name: 'P.S. HUMMINGBIRD' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Taxi destination ship'), { target: { value: 'aegis' } });
  fireEvent.change(screen.getByLabelText('Taxi payload'), { target: { value: 'players' } });
  fireEvent.click(screen.getByLabelText('Pilot Mira'));
  fireEvent.click(screen.getByRole('button', { name: 'Send scout taxi' }));
  expect(await screen.findByText('Scout taxi carried 1 connected player to Refinery 124.')).toBeVisible();
});

it('names the ship a retired mission arrival came from by its printed name', async () => {
  mocks.confirm.mockResolvedValue({ status: 'committed', navigationRevision: 2, groupIds: ['fleet-1'],
    retiredArrivals: [
      { retiredOpportunityId: 'arrival-fleet-2-A-6837', keptOpportunityId: 'arrival-fleet-1-A-6837',
        fromGroupId: 'fleet-2', groupId: 'fleet-1', coordinate: '6837', siteCode: 'D',
        siteName: 'Abandoned Explorer Outpost', sourceShipId: 'refinery-124', sourceCycle: 4,
        reason: 'group-holds-arrival', boaPick: 'none' },
    ] });
  seed('gm'); render(<FleetGroupWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm separated fleet groups' }));
  const notice = await screen.findByText(/Current ship positions confirmed/);
  expect(notice).toHaveTextContent(/Away mission arrival at 6837 \(Abandoned Explorer Outpost\), from the REFINERY 124, was retired/);
});

// #645 (0.5.99): member copy never calls the fleet a "group" (docs/PLAYER_COPY_LEXICON.md), in its
// lines, notices or the labels a screen reader announces.
const bareGroupWords = (root: HTMLElement) => [root.textContent ?? '',
  ...[...root.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '')]
  .filter((words) => /\bgroups?\b/i.test(words));

it('words a member\'s fleet panel, its labels and its share notice without a bare group', async () => {
  seed(); const { container } = render(<FleetGroupWorkspace />);
  expect(await screen.findByText('Hold here.')).toBeVisible();
  fireEvent.change(await screen.findByLabelText('Scanned system to share'), { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));
  expect(await screen.findByText('System 1413 shared with 1 ship travelling with you.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Taxi payload'), { target: { value: 'players' } });
  expect(bareGroupWords(container)).toEqual([]);
});

it('words a member\'s unavailable plot and passengers without a bare group', async () => {
  mocks.roster = [];
  try {
    seed(); const first = render(<FleetGroupWorkspace />);
    fireEvent.change(await screen.findByLabelText('Taxi payload'), { target: { value: 'players' } });
    expect(screen.getByText('No connected passengers are travelling with you.')).toBeVisible();
    expect(bareGroupWords(first.container)).toEqual([]);
    first.unmount();

    // The taxi and share controls need a plot, so an unavailable plot leaves its notice and the panel lines.
    mocks.readNavigation.mockReset().mockRejectedValue(new Error('navigation shard unavailable'));
    const { container } = render(<FleetGroupWorkspace />);
    expect(await screen.findByText('Ship positions are unavailable.')).toBeVisible();
    expect(screen.getByText('Ship positions are unavailable until a fresh server sample arrives.')).toBeVisible();
    expect(bareGroupWords(container)).toEqual([]);
  } finally {
    mocks.roster = [{ uid: 'crew-1', displayName: 'Pilot Mira', role: 'player', connected: true, fleetGroupId: 'fleet-2',
      assignedRoleId: 'quellon-engineer' }];
  }
});

// #666 (bounded-resume review RN1): a note whose send fails in transport while the panel is held used to be
// dropped in silence with the other client guards. The player is told it may not have been sent, in member
// wording, and keeps the draft; pressing Send note again replays the same request, so it cannot post twice.
// Round 2 (#666 risk review B1): the client cannot know whether the server committed a note whose reply was
// lost, so the notice no longer states "Note not sent" as certain.
it('tells a member a note whose send failed in transport during a hold may not have been sent, and keeps the draft', async () => {
  let settle: (error: unknown) => void = () => undefined;
  mocks.send.mockImplementation(() => new Promise((_resolve, reject) => { settle = reject; }));
  seed(); const { container } = render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));

  holdForResume();
  await act(async () => { settle(new ClientGuardError(
    'The group action result is uncertain. Retry the exact action while this live context remains current.')); });

  expect(screen.getByText(/^Note may not have been sent:/)).toBeVisible();
  expect(screen.getByLabelText('Note to the whole fleet')).toHaveValue('Stay together.');
  expect(bareGroupWords(container)).toEqual([]);
});

// Pins from the 0.6.2 risk review (N3, probe M; N5): the member wording is for notes only, and the generic catch path
// still shows a client guard on a live panel. A share whose reply was lost, whose reply did not confirm it, or that is
// refused while an earlier share is kept shows the service's line, never a note's line or "your last note" with the
// share's JSON. Mutants W-RS1-LIVE-DROP-OTHER, W-LOST-ANYKIND and W-KEPT-ANYKIND survived without these.
const PENDING_SHARE = 'An uncertain action is pending. Retry the exact action from the same station and place in the fleet.';
it.each([
  ['its reply was lost', new ClientGuardError(UNCERTAIN_GROUP_ACTION_MESSAGE), UNCERTAIN_GROUP_ACTION_MESSAGE],
  ['its reply did not confirm it', new ClientGuardError(UNCONFIRMED_GROUP_ACTION_MESSAGE), UNCONFIRMED_GROUP_ACTION_MESSAGE],
  ['an earlier share is kept', new UncertainActionPendingError(PENDING_SHARE,
    JSON.stringify({ coordinate: '1413', recipientShipIds: ['quellon'] })), PENDING_SHARE],
])('shows a share\'s client guard on a live panel, not a note\'s wording, when %s', async (_case, error, shown) => {
  mocks.share.mockRejectedValue(error);
  seed(); render(<FleetGroupWorkspace />);
  fireEvent.change(await screen.findByLabelText('Scanned system to share'), { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));

  expect(await screen.findByText(shown)).toBeVisible();
  expect(screen.queryByText(/may not have been sent|your last note/i)).toBeNull();
});

// Pin (0.6.2 risk review N3; mutant W-RS1-LIVE-DROP-OTHER survived the share pins above, which use only the guards the
// note copy names): any other client guard on a live panel, here a share's post-commit check that the member's place
// changed as its reply landed, is shown too, not dropped.
it('shows any other client guard a share gives on a live panel', async () => {
  mocks.share.mockRejectedValue(new ClientGuardError('Your place in the fleet or your station changed. Refresh to continue.'));
  seed(); render(<FleetGroupWorkspace />);
  fireEvent.change(await screen.findByLabelText('Scanned system to share'), { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));

  expect(await screen.findByText('Your place in the fleet or your station changed. Refresh to continue.')).toBeVisible();
});

// #666 (0.6.3), the 0.6.1 typography review's N2, red first: at 320 px with 200% text, a note's notice printed at the
// end of the panel, below the shared-system and taxi tools, so the member who pressed Send note did not see it without
// scrolling. A note's notice now follows the note controls; a tool's notice stays after the tools, next to its button.
it('shows a note\'s notice right after the note controls, ahead of the fleet tools, and a share\'s after the tools', async () => {
  let settle: (error: unknown) => void = () => undefined;
  mocks.send.mockImplementation(() => new Promise((_resolve, reject) => { settle = reject; }));
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));
  holdForResume();
  await act(async () => { settle(new ClientGuardError(UNCERTAIN_GROUP_ACTION_MESSAGE)); });

  const follows = (first: Node, second: Node) => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const noteNotice = screen.getByText(/^Note may not have been sent:/);
  expect(follows(screen.getByRole('button', { name: 'Send note' }), noteNotice)).toBe(true);
  expect(follows(noteNotice, screen.getByRole('region', { name: 'Share scanned system' }))).toBe(true);
  expect(follows(noteNotice, screen.getByRole('region', { name: 'Scout taxi transfer' }))).toBe(true);

  act(() => {
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
  });
  fireEvent.change(await screen.findByLabelText('Scanned system to share'), { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));
  const shareNotice = await screen.findByText(/^System 1413 shared with/);
  expect(follows(screen.getByRole('region', { name: 'Scout taxi transfer' }), shareNotice)).toBe(true);
});

// Pin (lane mutant 666-N10-NOTE-ANY-KIND): the server-answered line is a note's. A share the server answered with a
// failure keeps the service's own line, never "Note may not have been sent".
it('does not give a share the server answered with a failure the note\'s line', async () => {
  mocks.share.mockRejectedValue(new ClientGuardError(UNCERTAIN_GROUP_ACTION_MESSAGE,
    { cause: Object.assign(new Error('INTERNAL [500]'), { code: 'functions/internal' }) }));
  seed(); render(<FleetGroupWorkspace />);
  await screen.findByText('Hold here.');
  fireEvent.change(await screen.findByLabelText('Scanned system to share'), { target: { value: '1413' } });
  fireEvent.click(screen.getByLabelText(/quellon/i));
  fireEvent.click(screen.getByRole('button', { name: 'Share scanned system' }));

  expect(await screen.findByText(UNCERTAIN_GROUP_ACTION_MESSAGE)).toBeVisible();
  expect(screen.queryByText(/^Note may not have been sent/)).toBeNull();
});

// #666 (0.6.3), found by the lane's WebKit render: at 320 px with 200% text, a note's notice right after the note
// controls was still below the fold when Send note sat at the foot of the view. The notice is brought into view, by
// the least scroll that shows it, when it appears.
it('brings a note\'s notice into view, by the least scroll, when it appears', async () => {
  const scrolled: Array<{ element: Element; options: unknown }> = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: unknown) {
    scrolled.push({ element: this, options });
  } as typeof Element.prototype.scrollIntoView;
  try {
    let settle: (error: unknown) => void = () => undefined;
    mocks.send.mockImplementation(() => new Promise((_resolve, reject) => { settle = reject; }));
    seed(); render(<FleetGroupWorkspace />);
    await screen.findByText('Hold here.');
    fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));
    holdForResume();
    await act(async () => { settle(new ClientGuardError(UNCERTAIN_GROUP_ACTION_MESSAGE)); });

    const noteNotice = screen.getByText(/^Note may not have been sent:/);
    expect(scrolled.filter(({ element }) => element === noteNotice).map(({ options }) => options))
      .toEqual([{ block: 'nearest' }]);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

// Pin (#666, 0.6.3): only a notice that answers the member's own press is brought into view; a notes load failure
// when the panel opens does not move the page.
it('does not bring a notes load failure into view when the panel opens', async () => {
  const scrolled: Element[] = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); } as typeof Element.prototype.scrollIntoView;
  try {
    mocks.read.mockRejectedValue(new Error('offline'));
    seed(); render(<FleetGroupWorkspace />);
    const failure = await screen.findByText('Fleet notes could not be loaded.');
    expect(scrolled.filter((element) => element === failure)).toEqual([]);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

// 0.6.4 lane 1 not-a-weakening review P3 (#617, #666 F11): after a note's notice appears, a change in the page's height
// brings it back into view until the member next touches, scrolls or types, or for at most a minute. Scrolling that
// none of those report (a screen reader moving through the page, find in page) was pulled back to the notice. The hold
// ends on any scroll of the page, or of a scroller around the notice, that it did not cause itself; its own scrolls,
// and the member's own input or the minute, end it as before.
describe('the hold that brings a note\'s notice back', () => {
  let pageScroll = 0;
  let pageHeight = 30_000;
  let resized: Array<() => void> = [];
  let boxes = new Map<Element, Array<() => void>>();
  let reveals: Element[] = [];
  const original = Element.prototype.scrollIntoView;
  const root = document.documentElement;

  beforeEach(() => {
    pageScroll = 0;
    resized = [];
    boxes = new Map();
    reveals = [];
    Object.defineProperty(root, 'scrollTop', { configurable: true, get: () => pageScroll, set: (value: number) => { pageScroll = value; } });
    pageHeight = 30_000;
    Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => pageHeight });
    vi.stubGlobal('ResizeObserver', class {
      readonly callback: () => void;
      observing = false;
      constructor(callback: () => void) { this.callback = callback; }
      observe(target: Element) {
        this.observing = true;
        const resize = () => { if (this.observing) this.callback(); };
        if (target === root) resized.push(resize);
        else boxes.set(target, [...boxes.get(target) ?? [], resize]);
      }
      unobserve() { /* not used */ }
      disconnect() { this.observing = false; }
    });
    // The notice's own reveal scrolls the page, as a browser's least scroll would.
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      reveals.push(this);
      pageScroll = 400 + reveals.length;
    } as typeof Element.prototype.scrollIntoView;
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    vi.unstubAllGlobals();
    delete (root as { scrollTop?: number }).scrollTop;
    delete (root as { scrollHeight?: number }).scrollHeight;
  });

  async function showOwnNoteNotice(): Promise<HTMLElement> {
    let settle: (error: unknown) => void = () => undefined;
    mocks.send.mockImplementation(() => new Promise((_resolve, reject) => { settle = reject; }));
    seed(); render(<FleetGroupWorkspace />);
    await screen.findByText('Hold here.');
    fireEvent.change(screen.getByLabelText('Note to the whole fleet'), { target: { value: 'Stay together.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send note' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));
    holdForResume();
    await act(async () => { settle(new ClientGuardError(UNCERTAIN_GROUP_ACTION_MESSAGE)); });
    const noteNotice = screen.getByText(/^Note may not have been sent:/);
    expect(reveals.filter((element) => element === noteNotice)).toHaveLength(1);
    return noteNotice;
  }
  const pageResizes = () => act(() => { for (const resize of resized) resize(); });
  const frames = () => act(async () => {
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
  const revealsOf = (element: Element) => reveals.filter((revealed) => revealed === element).length;

  it('keeps bringing the notice back after its own scroll, and stops once the page is scrolled another way', async () => {
    const noteNotice = await showOwnNoteNotice();
    fireEvent.scroll(document);
    pageResizes();
    expect(revealsOf(noteNotice)).toBe(2);
    fireEvent.scroll(document);
    // The page has been still for two frames when it is scrolled another way.
    await frames();
    pageScroll = 1500;
    fireEvent.scroll(document);
    await frames();
    pageResizes();
    expect(revealsOf(noteNotice)).toBe(2);
  });

  // The #666 render in both engines: when the cycle transmission cleared after a tab return, the page grew by 1,700px
  // and moved itself 267 to 502px, with no change in the root's own box for the hold's observer to see. A scroll that
  // comes with a change in the page's scroll height is the page's own: the hold brings the notice back then, and goes on.
  it('brings the notice back on a scroll that comes with a change in the page\'s height, and goes on', async () => {
    const noteNotice = await showOwnNoteNotice();
    pageHeight += 1700;
    pageScroll = 900;
    fireEvent.scroll(document);
    expect(revealsOf(noteNotice)).toBe(2);
    pageResizes();
    expect(revealsOf(noteNotice)).toBe(3);
  });

  // The #666 render in Chromium: the page's root keeps the screen's height (html, body and #root are 100% tall), so
  // when the panels above the fleet workspace grew by 267px the root's box did not change, the page did not move and
  // the notice went below the fold with nothing to bring it back. A change in the size of any box around the notice
  // brings it back.
  it('brings the notice back when a box around it changes size', async () => {
    const noteNotice = await showOwnNoteNotice();
    const around = noteNotice.closest('section') ?? noteNotice.parentElement!;
    expect(boxes.get(around)?.length ?? 0).toBeGreaterThan(0);
    act(() => { for (const resize of boxes.get(around) ?? []) resize(); });
    expect(revealsOf(noteNotice)).toBe(2);
  });

  it.each(['pointerdown', 'wheel', 'touchstart', 'keydown'])('stops bringing the notice back after a %s', async (type) => {
    const noteNotice = await showOwnNoteNotice();
    pageResizes();
    expect(revealsOf(noteNotice)).toBe(2);
    fireEvent(window, new Event(type));
    pageResizes();
    expect(revealsOf(noteNotice)).toBe(2);
  });

  it('stops bringing the notice back after a minute', async () => {
    const timeouts: Array<[() => void, number | undefined]> = [];
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const noteNotice = await showOwnNoteNotice();
    for (const call of setTimeoutSpy.mock.calls) timeouts.push([call[0] as () => void, call[1]]);
    setTimeoutSpy.mockRestore();
    const minute = timeouts.filter(([, delay]) => delay === 60_000);
    expect(minute).toHaveLength(1);
    act(() => minute[0]?.[0]());
    pageResizes();
    expect(revealsOf(noteNotice)).toBe(1);
  });
});
