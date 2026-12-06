import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import AwayMissionLifecycleWorkspace from './AwayMissionLifecycleWorkspace';

const mocks = vi.hoisted(() => ({
  subscribe: vi.fn(),
  makeActions: vi.fn(),
  readContext: vi.fn(),
  actions: {
    requestExtraCards: vi.fn(),
    distributeExtraCard: vi.fn(),
    openDiscards: vi.fn(),
    discardCard: vi.fn(),
    reclamatorSalvage: vi.fn(),
    assignCards: vi.fn(),
    addFacilitatorCards: vi.fn(),
    resolve: vi.fn(),
    dropOff: vi.fn(),
  },
}));

vi.mock('@/lib/awayMissionLifecycleService', () => ({
  subscribeToOwnAwayMissionLifecycles: mocks.subscribe,
  createAwayMissionLifecycleActions: mocks.makeActions,
  createCurrentAwayMissionLifecycleContext: mocks.readContext,
}));

const publicState = {
  missionId: 'mission-1',
  groupId: 'fleet-1',
  siteCode: 'D',
  revision: 3,
  phase: 'assignment-ready' as const,
  status: 'active' as const,
  overrun: false,
  missionLeaderUid: 'alice',
  participantCount: 2,
  opportunities: [{ id: 'D-1', label: 'Kitchen supplies' }],
  requestCounts: [{ participantUid: 'bob', count: 1 }],
  outcomes: null,
  rewards: null,
  specialRewards: null,
  custody: { status: 'mission-leader' as const, holderUid: 'alice', shipId: null },
  legalDropOffShipIds: ['aegis'],
};

const ownPrivateState = {
  missionId: 'mission-1',
  participantUid: 'bob',
  revision: 3,
  phase: 'assignment-ready' as const,
  cards: [{ id: 'A♥', value: 10, status: 'remaining' as const, opportunityId: null }],
  reclamatorSalvage: null,
};

function publishReadyState(privateState = ownPrivateState, currentPublicState = publicState) {
  mocks.subscribe.mockImplementation((_sessionId, _actorUid, onState) => {
    onState({
      status: 'ready',
      missions: [{ publicState: currentPublicState, privateState }],
      projectionMissing: false,
    });
    return vi.fn();
  });
}

function setAuthorizedActor(sessionId: string, uid = 'bob', roleId = 'shepherd-scientist') {
  useSessionStore.setState({
    session: { id: sessionId, phase: 'active' } as never,
    me: {
      uid,
      sessionId,
      role: 'player',
      assignedRoleId: roleId,
      activeConsoleRoleId: roleId,
      replacementRoleId: null,
      replacementStatus: null,
    } as never,
    connection: 'live',
    sessionSnapshotFreshness: 'server',
  });
}

describe('AwayMissionLifecycleWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSessionStore.getState().reset();
    Object.values(mocks.actions).forEach((action) => action.mockResolvedValue(undefined));
    mocks.makeActions.mockReturnValue(mocks.actions);
    mocks.readContext.mockImplementation((mission, sessionId, actorUid) => ({
      sessionId,
      actorUid,
      authenticatedUid: actorUid,
      actorRole: 'player',
      missionId: mission.missionId,
      missionLeaderUid: 'alice',
      revision: mission.revision,
      sessionIsActive: true,
      hasFreshServerAuthority: true,
    }));
  });

  it('loads the signed-in participant’s own hand beside the public mission state', async () => {
    setAuthorizedActor('s1');
    publishReadyState();
    const user = userEvent.setup();
    render(<AwayMissionLifecycleWorkspace sessionId="s1" actorUid="bob" actorRoleId="shepherd-scientist" />);

    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByText('A♥')).toBeVisible();
    expect(within(panel).getByText('D-1')).toBeVisible();
    expect(mocks.subscribe).toHaveBeenCalledWith('s1', 'bob', expect.any(Function));

    await user.selectOptions(within(panel).getByLabelText('Opportunity for A♥'), 'D-1');
    await user.click(within(panel).getByRole('button', { name: 'Submit mission assignments' }));
    expect(mocks.actions.assignCards).toHaveBeenCalledWith([
      { cardId: 'A♥', opportunityId: 'D-1' },
    ]);
  });

  it('hides private cards if a projection is mismatched to the authenticated participant', () => {
    setAuthorizedActor('s1');
    publishReadyState({ ...ownPrivateState, participantUid: 'alice' });
    render(<AwayMissionLifecycleWorkspace sessionId="s1" actorUid="bob" actorRoleId="shepherd-scientist" />);

    expect(screen.queryByRole('region', { name: 'Away mission // system D' })).not.toBeInTheDocument();
    expect(screen.queryByText('A♥')).not.toBeInTheDocument();
    expect(mocks.makeActions).not.toHaveBeenCalled();
  });

  it('announces reconnect and waits for a server projection after a cached read', () => {
    mocks.subscribe.mockImplementation((_sessionId, _actorUid, onState) => {
      onState({ status: 'stale', missions: [], projectionMissing: false });
      return vi.fn();
    });
    render(<AwayMissionLifecycleWorkspace sessionId="s1" actorUid="bob" actorRoleId="shepherd-scientist" />);

    expect(screen.getByRole('status')).toHaveTextContent(/reconnect.*current mission state/i);
    expect(screen.queryByText('A♥')).not.toBeInTheDocument();
  });

  it('clears its Firestore subscriptions when the role brief unmounts', () => {
    const unsubscribe = vi.fn();
    mocks.subscribe.mockReturnValue(unsubscribe);
    const { unmount } = render(<AwayMissionLifecycleWorkspace sessionId="s1" actorUid="bob" actorRoleId="shepherd-scientist" />);

    act(() => unmount());

    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('restores only the current participant’s unsubmitted assignments after leaving and reselecting the role', async () => {
    const sessionId = 'assignment-draft-reselect';
    setAuthorizedActor(sessionId);
    publishReadyState();
    const user = userEvent.setup();
    const workspace = <AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="bob" actorRoleId="shepherd-scientist" />;
    const first = render(workspace);

    await user.selectOptions(screen.getByLabelText('Opportunity for A♥'), 'D-1');
    expect(mocks.actions.assignCards).not.toHaveBeenCalled();
    first.unmount();

    render(workspace);

    expect(screen.getByLabelText('Opportunity for A♥')).toHaveValue('D-1');
    expect(mocks.actions.assignCards).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Submit mission assignments' }));
    expect(mocks.actions.assignCards).toHaveBeenCalledWith([
      { cardId: 'A♥', opportunityId: 'D-1' },
    ]);
  });

  it('does not reveal a saved assignment while the station is lost, then restores it only after fresh reselection', async () => {
    const sessionId = 'assignment-draft-station-loss';
    setAuthorizedActor(sessionId);
    publishReadyState();
    const user = userEvent.setup();
    const workspace = <AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="bob" actorRoleId="shepherd-scientist" />;
    const view = render(workspace);

    await user.selectOptions(screen.getByLabelText('Opportunity for A♥'), 'D-1');
    act(() => useSessionStore.setState(state => ({
      me: { ...state.me!, activeConsoleRoleId: null } as never,
    })));

    expect(screen.getByLabelText('Opportunity for A♥')).toHaveValue('');
    expect(mocks.actions.assignCards).not.toHaveBeenCalled();

    act(() => useSessionStore.setState(state => ({
      me: { ...state.me!, activeConsoleRoleId: 'shepherd-scientist' } as never,
    })));

    expect(screen.getByLabelText('Opportunity for A♥')).toHaveValue('D-1');
    expect(mocks.actions.assignCards).not.toHaveBeenCalled();
    view.unmount();
  });

  it('does not restore assignment choices onto a changed mission revision', async () => {
    const sessionId = 'assignment-draft-revision';
    setAuthorizedActor(sessionId);
    publishReadyState();
    const user = userEvent.setup();
    const workspace = <AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="bob" actorRoleId="shepherd-scientist" />;
    const first = render(workspace);

    await user.selectOptions(screen.getByLabelText('Opportunity for A♥'), 'D-1');
    first.unmount();

    const updatedPublicState = { ...publicState, revision: 4 };
    publishReadyState({ ...ownPrivateState, revision: 4 }, updatedPublicState);
    render(workspace);

    expect(screen.getByLabelText('Opportunity for A♥')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Submit mission assignments' }));
    expect(mocks.actions.assignCards).not.toHaveBeenCalled();
  });

  it('hides the former participant hand if the current authenticated actor changes', () => {
    const sessionId = 'assignment-draft-actor-change';
    setAuthorizedActor(sessionId);
    publishReadyState();
    const workspace = <AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="bob" actorRoleId="shepherd-scientist" />;
    const view = render(workspace);
    expect(screen.getByLabelText('Opportunity for A♥')).toBeInTheDocument();

    act(() => useSessionStore.setState(state => ({
      me: { ...state.me!, uid: 'alice' } as never,
    })));
    view.rerender(workspace);

    expect(screen.queryByLabelText('Opportunity for A♥')).not.toBeInTheDocument();
    expect(screen.queryByText('A♥')).not.toBeInTheDocument();
  });
  it('reopens after an expired member’s listener is denied and shows the resolved result after the next accepted resume', () => {
    const sessionId = 'mission-listener-reopen';
    setAuthorizedActor(sessionId);
    act(() => useSessionStore.setState(state => ({ me: { ...state.me!, connectionGeneration: 2 } as never })));
    const resolvedPublic = {
      ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
      requestCounts: [], legalDropOffShipIds: [],
      outcomes: [{ opportunityId: 'D-1', contributorCount: 1, total: 10, bonusTotal: 0, difficulty: 8,
        criticalThreshold: null, outcome: 'success' }],
      rewards: [{ opportunityId: 'D-1', branch: 'success', resources: { food: 4 }, effects: [], bulkHaulageApplied: false }],
    };
    const resolvedPrivate = {
      ...ownPrivateState, revision: 4, phase: 'resolved' as const, assignmentCommitted: true,
      cards: [{ id: 'A♥', value: 10, status: 'assigned' as const, opportunityId: 'D-1' }],
    };
    // A fake listener: once it reports an error it has ended and delivers nothing more.
    const listeners: Array<{ onState: (state: unknown) => void; ended: boolean }> = [];
    mocks.subscribe.mockImplementation((_sessionId, _actorUid, onState) => {
      const listener = { onState, ended: false };
      listeners.push(listener);
      return () => { listener.ended = true; };
    });
    const deliver = (state: { status: string }) => {
      const open = listeners.filter(listener => !listener.ended);
      open.forEach((listener) => {
        listener.onState(state);
        if (state.status === 'error') listener.ended = true;
      });
    };
    render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="bob" actorRoleId="shepherd-scientist" />);
    act(() => deliver({ status: 'ready', missions: [{ publicState, privateState: ownPrivateState }], projectionMissing: false } as never));
    expect(screen.getByRole('region', { name: 'Away mission // system D' })).toBeInTheDocument();

    // While every member is away the server expires this member; the rules
    // deny the private mission listener, which reports an error and ends.
    act(() => deliver({ status: 'error', missions: [], projectionMissing: false } as never));
    expect(screen.getByRole('alert')).toHaveTextContent('Away mission state could not be loaded for this player.');

    // The accepted resume issues a new connection generation.
    act(() => useSessionStore.setState(state => ({ me: { ...state.me!, connectionGeneration: 3 } as never })));
    act(() => deliver({ status: 'ready', missions: [{ publicState: resolvedPublic, privateState: resolvedPrivate }], projectionMissing: false } as never));

    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByText('success // total 10')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the Wing Commander’s resolved private result only from a fresh server projection across reconnect', () => {
    const sessionId = 'wing-mission-reconnect';
    setAuthorizedActor(sessionId, 'alice', 'wing-commander');
    const resolvedPublic = {
      ...publicState, siteCode: 'A', revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
      requestCounts: [], legalDropOffShipIds: [],
      opportunities: [{ id: 'A-1', label: 'Harvest proto-lichen' }],
      outcomes: [{ opportunityId: 'A-1', contributorCount: 1, total: 17, bonusTotal: 3, difficulty: 17,
        criticalThreshold: null, outcome: 'success' }],
      rewards: [{ opportunityId: 'A-1', branch: 'success', resources: { food: 8 }, effects: [], bulkHaulageApplied: false }],
    };
    const wingResult = {
      missionId: 'mission-1', participantUid: 'alice', revision: 4, phase: 'resolved' as const, assignmentCommitted: true,
      cards: [{ id: '4♦', value: 4, status: 'assigned' as const, opportunityId: 'A-1' }], reclamatorSalvage: null,
    };
    let publish!: (state: unknown) => void;
    mocks.subscribe.mockImplementation((_sessionId, _actorUid, onState) => {
      publish = onState;
      return vi.fn();
    });
    render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);
    expect(mocks.subscribe).toHaveBeenCalledWith(sessionId, 'alice', expect.any(Function));

    act(() => publish({ status: 'stale', missions: [{ publicState: resolvedPublic, privateState: wingResult }], projectionMissing: false }));
    expect(screen.getByRole('status')).toHaveTextContent(/reconnect.*current mission state/i);
    expect(screen.queryByText('success // total 17')).not.toBeInTheDocument();
    expect(screen.queryByText('4♦')).not.toBeInTheDocument();

    act(() => publish({ status: 'ready', missions: [{ publicState: resolvedPublic, privateState: wingResult }], projectionMissing: false }));
    const panel = screen.getByRole('region', { name: 'Away mission // system A' });
    expect(within(panel).getByText('success // total 17')).toBeVisible();
    expect(within(within(panel).getByRole('article', { name: 'Private card 4♦' })).getByText('Assigned face down')).toBeVisible();
    expect(within(panel).queryByRole('button', { name: 'Submit mission assignments' })).not.toBeInTheDocument();

    act(() => publish({ status: 'ready', missions: [{ publicState: resolvedPublic,
      privateState: { ...wingResult, participantUid: 'bob' } }], projectionMissing: false }));
    expect(screen.queryByText('4♦')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/private mission choices are still syncing/i);
  });

  it.each(['ring', 'nebula'] as const)(
    'leaves a ship that reached New Eden by the %s out of the reward drop-off choices (#595)', async (via) => {
      const sessionId = `drop-off-arrived-${via}`;
      setAuthorizedActor(sessionId, 'alice', 'wing-commander');
      useSessionStore.setState({ session: { id: sessionId, phase: 'active',
        shipActionClosures: { aegis: { reason: 'reached-new-eden', via, cycle: 3 } } } as never });
      const resolvedPublic = {
        ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
        requestCounts: [], legalDropOffShipIds: ['aegis', 'icebreaker'],
      };
      publishReadyState({ ...ownPrivateState, participantUid: 'alice', revision: 4, phase: 'resolved' as never },
        resolvedPublic as never);
      const user = userEvent.setup();
      render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);

      const panel = screen.getByRole('region', { name: 'Away mission // system D' });
      const choices = within(panel).getByRole('combobox', { name: 'Ship for reward drop-off' });
      expect(within(choices).getAllByRole('option').map((option) => option.textContent)).toEqual(['Icebreaker']);
      expect(screen.getByText(/AEGIS reached New Eden in Cycle 3 \/\/ It takes no mission drop-off\./))
        .toBeVisible();
      await user.click(within(panel).getByRole('button', { name: 'Drop mission rewards at selected ship' }));
      expect(mocks.actions.dropOff).toHaveBeenCalledWith('icebreaker');
    },
  );

  it('names a ship that gave its Reactor to the Station by that reason in the drop-off status line (#604)', () => {
    const sessionId = 'drop-off-reactor-given';
    setAuthorizedActor(sessionId, 'alice', 'wing-commander');
    useSessionStore.setState({ session: { id: sessionId, phase: 'active',
      shipActionClosures: { aegis: { reason: 'reactor-given-to-station', cycle: 2 } } } as never });
    publishReadyState({ ...ownPrivateState, participantUid: 'alice', revision: 4, phase: 'resolved' as never }, {
      ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
      requestCounts: [], legalDropOffShipIds: ['aegis', 'icebreaker'],
    } as never);
    render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);

    expect(screen.getByText(
      'AEGIS gave its Reactor to the Ancient Space Station in Cycle 2 // It takes no mission drop-off.',
    )).toBeVisible();
    expect(screen.queryByText(/AEGIS reached New Eden/)).not.toBeInTheDocument();
  });

  it('keeps every in-play ship in the reward drop-off choices (#595)', () => {
    const sessionId = 'drop-off-in-play';
    setAuthorizedActor(sessionId, 'alice', 'wing-commander');
    publishReadyState({ ...ownPrivateState, participantUid: 'alice', revision: 4, phase: 'resolved' as never }, {
      ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
      requestCounts: [], legalDropOffShipIds: ['aegis', 'icebreaker'],
    } as never);
    render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);

    const choices = screen.getByRole('combobox', { name: 'Ship for reward drop-off' });
    expect(within(choices).getAllByRole('option').map((option) => option.textContent)).toEqual(['AEGIS', 'Icebreaker']);
    expect(screen.queryByText(/takes no mission drop-off/)).not.toBeInTheDocument();
  });

  it('tells the leader a facilitator delivers when the mission froze no drop-off ship (#605)', () => {
    const sessionId = 'drop-off-none';
    setAuthorizedActor(sessionId, 'alice', 'wing-commander');
    useSessionStore.setState({ session: { id: sessionId, phase: 'active' } as never });
    publishReadyState({ ...ownPrivateState, participantUid: 'alice', revision: 4, phase: 'resolved' as never }, {
      ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
      requestCounts: [], legalDropOffShipIds: [],
    } as never);
    render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);

    expect(screen.getByText(
      'No ship you can reach is still in play // A facilitator delivers these rewards to a ship in play.',
    )).toBeVisible();
  });

  it('tells the leader a facilitator delivers when no drop-off ship is left in play (#598)', () => {
    const sessionId = 'drop-off-stranded';
    setAuthorizedActor(sessionId, 'alice', 'wing-commander');
    useSessionStore.setState({ session: { id: sessionId, phase: 'active',
      shipActionClosures: { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } } } as never });
    publishReadyState({ ...ownPrivateState, participantUid: 'alice', revision: 4, phase: 'resolved' as never }, {
      ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
      requestCounts: [], legalDropOffShipIds: ['aegis'],
    } as never);
    render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);

    expect(screen.queryByRole('combobox', { name: 'Ship for reward drop-off' })).not.toBeInTheDocument();
    expect(screen.getByText(
      'No ship you can reach is still in play // A facilitator delivers these rewards to a ship in play.',
    )).toBeVisible();
  });
});

// #645 F2: the drop-off status line names a ship that left play by its printed name, not its id.
it('names a ship that left play by its printed name in the drop-off status line (#645)', () => {
  const sessionId = 'drop-off-printed-name';
  setAuthorizedActor(sessionId, 'alice', 'wing-commander');
  useSessionStore.setState({ session: { id: sessionId, phase: 'active',
    shipActionClosures: { 'refinery-124': { reason: 'reached-new-eden', via: 'ring', cycle: 3 } } } as never });
  publishReadyState({ ...ownPrivateState, participantUid: 'alice', revision: 4, phase: 'resolved' as never }, {
    ...publicState, revision: 4, phase: 'resolved' as const, status: 'resolved' as const,
    requestCounts: [], legalDropOffShipIds: ['refinery-124', 'icebreaker'],
  } as never);
  render(<AwayMissionLifecycleWorkspace sessionId={sessionId} actorUid="alice" actorRoleId="wing-commander" />);

  expect(screen.getByText(/^Refinery 124 reached New Eden in Cycle 3 \/\/ It takes no mission drop-off\.$/)).toBeVisible();
  expect(document.body.textContent).not.toMatch(/refinery-124/i);
});
