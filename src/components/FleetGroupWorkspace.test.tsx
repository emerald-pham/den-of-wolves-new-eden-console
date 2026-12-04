import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import FleetGroupWorkspace from './FleetGroupWorkspace';
import { useSessionStore } from '@/store/useSessionStore';
const mocks = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn(), confirm: vi.fn(), readNavigation: vi.fn(), share: vi.fn(), transferTaxi: vi.fn(),
  roster: [{ uid: 'crew-1', displayName: 'Pilot Mira', role: 'player', connected: true, fleetGroupId: 'fleet-2', assignedRoleId: 'quellon-engineer' }] }));
vi.mock('@/lib/fleetGroupService', () => ({ createCurrentFleetGroupActions: () => ({
  read: mocks.read, send: mocks.send, confirmPartition: mocks.confirm,
  readNavigation: mocks.readNavigation, share: mocks.share, transferTaxi: mocks.transferTaxi,
}) }));
vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: (_sessionId: string, onPlayers: (players: unknown[]) => void) => {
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
  fireEvent.change(screen.getByLabelText('Note to your fleet group'), { target: { value: 'Stay together.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send group note' }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalledWith('Stay together.'));
  expect(screen.queryByRole('button', { name: 'Confirm separated fleet groups' })).toBeNull();
});
it('mounts the facilitator partition confirmation but hides notes when context goes stale', async () => {
  seed('gm'); const result = render(<FleetGroupWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm separated fleet groups' }));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  act(() => { useSessionStore.setState({ connection: 'offline' }); }); result.rerender(<FleetGroupWorkspace />);
  expect(screen.queryByText('Hold here.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send group note' })).toBeNull();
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
  expect(notice).toHaveTextContent(/fleet-2 away mission arrival at 6837 \(Abandoned Explorer Outpost\), from the SHEPHERD, was retired: fleet group fleet-1 already holds an arrival there/);
  expect(notice).toHaveTextContent(/pending Boa choice moved to the kept arrival/);
  expect(notice).toHaveTextContent(/fleet-4 away mission arrival at 8378 \(Unstable Star\), from the QUELLON, was retired: fleet group fleet-3 already started this system’s away mission/);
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
  expect(notice).toHaveTextContent(/at 6837 \(Abandoned Explorer Outpost\), from the AEGIS, was retired: fleet group fleet-2 already started this system’s away mission, so no second one is dealt\./);
  expect(notice).toHaveTextContent(/only while Boa is with fleet group fleet-1 at this system/);
  expect(notice).toHaveTextContent(/at 8378 \(Unstable Star\), from the AEGIS, was retired: fleet group fleet-2 already started this system’s away mission, so no second one is dealt this cycle\./);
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
  const ships = await screen.findByRole('list', { name: 'Current group ships' });
  expect(ships).toHaveTextContent('1413');

  act(() => {
    useSessionStore.setState(state => ({
      me: { ...state.me!, ...fields } as never,
      ...(projectionDeleted ? { session: { ...state.session!, playerDiscovery: undefined } as never } : {}),
    }));
  });
  result.rerender(<FleetGroupWorkspace />);

  const positions = await screen.findByRole('region', { name: 'Ship positions' });
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Current group ships' })).toBeNull());
  expect(positions).not.toHaveTextContent('1413');
  expect(positions).toHaveTextContent('Your role no longer serves a ship, so ship positions are not shown.');
});

// #645 review F1: SP-O2 keeps a visitor's discovery projection, which names the host ship they are aboard.
// Its known coordinates are the host's, and the server records a share as coming from the host. A visitor
// operates no host ship (645-SP-O2, fail closed), so only a member aboard their own role's ship is offered
// "Share a scanned system".
it.each([
  ['a taxi passenger aboard the QUELLON', 'wing-commander'],
  ['a craft captain whose craft is docked at the QUELLON', 'gorgoneion-captain'],
])('does not offer %s the host ship\'s share', async (_member, assignedRoleId) => {
  seed();
  useSessionStore.setState(state => ({
    me: { ...state.me!, assignedRoleId } as never,
    session: { ...state.session!, playerDiscovery: { ...state.session!.playerDiscovery!, shipId: 'quellon' } } as never,
  }));
  render(<FleetGroupWorkspace />);

  expect(await screen.findByRole('list', { name: 'Current group ships' })).toHaveTextContent('1413');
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
