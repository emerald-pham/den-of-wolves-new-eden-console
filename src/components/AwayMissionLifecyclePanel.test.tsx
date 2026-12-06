import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AwayMissionLifecyclePanel, { type AwayMissionLifecyclePanelProps } from './AwayMissionLifecyclePanel';
import { createAwayMissionLifecycleActions } from '@/lib/awayMissionLifecycleService';
import { useSessionStore } from '@/store/useSessionStore';

const basePublicMission = {
  missionId: 'mission-1',
  groupId: 'fleet-1',
  siteCode: 'D',
  revision: 3,
  phase: 'assignment-ready' as const,
  status: 'active' as const,
  overrun: false,
  missionLeaderUid: 'alice',
  participantCount: 2,
  opportunities: [
    { id: 'D-1', label: 'Kitchen supplies' },
    { id: 'D-2', label: 'Engineering supplies' },
  ],
  requestCounts: [{ participantUid: 'bob', count: 1 }],
  outcomes: null,
  rewards: null,
  custody: { status: 'mission-leader' as const, holderUid: 'alice', shipId: null },
  legalDropOffShipIds: ['aegis'],
};

const privateHand = {
  missionId: 'mission-1',
  participantUid: 'bob',
  revision: 3,
  phase: 'assignment-ready' as const,
  cards: [
    { id: '10♦', value: 10, status: 'discarded' as const, opportunityId: null },
    { id: 'A♥', value: 10, status: 'remaining' as const, opportunityId: null },
  ],
};

function renderPanel(overrides: Record<string, unknown> = {}) {
  const actions = {
    requestExtraCards: vi.fn().mockResolvedValue(undefined),
    distributeExtraCard: vi.fn().mockResolvedValue(undefined),
    openDiscards: vi.fn().mockResolvedValue(undefined),
    discardCard: vi.fn().mockResolvedValue(undefined),
    reclamatorSalvage: vi.fn().mockResolvedValue(undefined),
    assignCards: vi.fn().mockResolvedValue(undefined),
    addFacilitatorCards: vi.fn().mockResolvedValue(undefined),
    exploreSystems: vi.fn().mockResolvedValue(undefined),
    resolve: vi.fn().mockResolvedValue(undefined),
    dropOff: vi.fn().mockResolvedValue(undefined),
  };
  const props = {
    actorUid: 'bob',
    isGm: false,
    isMissionLeader: false,
    publicState: basePublicMission,
    privateState: privateHand,
    actions,
    ...overrides,
  };
  render(<AwayMissionLifecyclePanel {...props as unknown as AwayMissionLifecyclePanelProps} />);
  return actions;
}

describe('AwayMissionLifecyclePanel', () => {
  it('does not offer an already committed empty assignment again while others finish', () => {
    renderPanel({ publicState: { ...basePublicMission, phase: 'assigning' },
      privateState: { ...privateHand, phase: 'assigning', assignmentCommitted: true,
        cards: [{ id: '10♦', value: 10, status: 'discarded', opportunityId: null }] } });
    expect(screen.queryByRole('button', { name: 'Submit mission assignments' })).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Your mission assignment' })).toHaveTextContent(/committed.*waiting/i);
  });
  it('lets a participant see and discard only their own hand and submit every remaining placement', async () => {
    const actions = renderPanel();
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByText('A♥')).toBeInTheDocument();
    expect(within(panel).queryByText('10♥')).not.toBeInTheDocument();
    expect(within(panel).getAllByRole('status').some((status) => /private discard recorded/i.test(status.textContent ?? ''))).toBe(true);

    await act(async () => {
      fireEvent.change(within(panel).getByLabelText('Opportunity for A♥'), { target: { value: 'D-1' } });
      fireEvent.click(within(panel).getByRole('button', { name: 'Submit mission assignments' }));
      await Promise.resolve();
    });
    expect(actions.assignCards).toHaveBeenCalledWith([
      { cardId: 'A♥', opportunityId: 'D-1' },
    ]);
  });

  it('submits a participant assignment once when the button is tapped twice before the server answers', async () => {
    let settle!: () => void;
    const actions = renderPanel();
    actions.assignCards.mockReturnValueOnce(new Promise<void>((resolve) => { settle = resolve; }));
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    fireEvent.change(within(panel).getByLabelText('Opportunity for A♥'), { target: { value: 'D-1' } });
    const submit = within(panel).getByRole('button', { name: 'Submit mission assignments' });
    await act(async () => { fireEvent.click(submit); await Promise.resolve(); });
    await act(async () => { fireEvent.click(submit); await Promise.resolve(); });
    expect(actions.assignCards).toHaveBeenCalledTimes(1);
    expect(submit).toBeDisabled();
    await act(async () => { settle(); await Promise.resolve(); });
    expect(actions.assignCards).toHaveBeenCalledTimes(1);
  });

  it('lets a participant privately discard one of their own cards during the discard phase', async () => {
    const actions = renderPanel({
      publicState: { ...basePublicMission, phase: 'discarding' },
      privateState: {
        ...privateHand,
        phase: 'discarding',
        cards: [{ id: 'A♥', value: 10, status: 'remaining', opportunityId: null }],
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard A♥ secretly' }));
      await Promise.resolve();
    });
    expect(actions.discardCard).toHaveBeenCalledWith('A♥');
  });

  it('keeps remaining participant assignments available after another participant commits theirs', async () => {
    const actions = renderPanel({
      publicState: { ...basePublicMission, phase: 'assigning', revision: 4 },
      privateState: { ...privateHand, phase: 'assigning', revision: 4 },
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Opportunity for A♥'), { target: { value: 'D-1' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit mission assignments' }));
    });
    expect(actions.assignCards).toHaveBeenCalledWith([{ cardId: 'A♥', opportunityId: 'D-1' }]);
  });

  it('shows the committed reward destination after custody has completed without offering another drop', () => {
    renderPanel({
      publicState: { ...basePublicMission, status: 'complete', phase: 'complete',
        custody: { status: 'with-ship', holderUid: 'alice', shipId: 'aegis' } },
    });
    expect(screen.getByRole('status', { name: 'Mission reward delivery' })).toHaveTextContent(/delivered.*AEGIS/i);
    expect(screen.queryByRole('button', { name: 'Drop mission rewards at selected ship' })).not.toBeInTheDocument();
  });

  it('does not offer a second discard after the participant has used their one standard discard', () => {
    renderPanel({
      publicState: { ...basePublicMission, phase: 'discarding' },
      privateState: {
        ...privateHand,
        phase: 'discarding',
        cards: [
          { id: '10♦', value: 10, status: 'discarded', opportunityId: null },
          { id: 'A♥', value: 10, status: 'remaining', opportunityId: null },
        ],
      },
    });

    expect(screen.queryByRole('button', { name: 'Discard A♥ secretly' })).not.toBeInTheDocument();
  });

  it('lets an admitted Warrior choose one private resource for every card in one salvage opportunity', async () => {
    const actions = renderPanel({
      canUseReclamator: true,
      publicState: { ...basePublicMission, phase: 'discarding' },
      privateState: {
        ...privateHand,
        phase: 'discarding',
        cards: [
          { id: 'A♥', value: 10, status: 'remaining', opportunityId: null },
          { id: '4♦', value: 4, status: 'remaining', opportunityId: null },
        ],
      },
    });
    fireEvent.change(screen.getByLabelText('Reclamator salvage opportunity'), { target: { value: 'D-1' } });
    fireEvent.change(screen.getByLabelText('Resource for A♥'), { target: { value: 'food' } });
    fireEvent.change(screen.getByLabelText('Resource for 4♦'), { target: { value: 'water' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Salvage entire hand with Warrior Reclamator' }));
      await Promise.resolve();
    });
    expect(screen.getByText(/one material plus/i)).toBeVisible();
    expect(screen.queryByRole('option', { name: 'Materials' })).toBeNull();
    expect(actions.reclamatorSalvage).toHaveBeenCalledWith('D-1', [
      { cardId: 'A♥', resource: 'food' },
      { cardId: '4♦', resource: 'water' },
    ]);
  });

  it('shows a leader request count without a reason or another participant card value', () => {
    renderPanel({
      actorUid: 'alice', isMissionLeader: true, privateState: null,
      publicState: { ...basePublicMission, phase: 'awaiting-card-selection' },
    });
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByText('Crew member 1 // requested 1 extra card')).toBeInTheDocument();
    expect(within(panel).queryByText(/reason|10♦|A♥/i)).not.toBeInTheDocument();
    expect(within(panel).getByLabelText('Participant for extra card')).toBeInTheDocument();
  });

  it('gives the facilitator readiness and resolution controls without exposing private hands', () => {
    renderPanel({
      actorUid: 'gm', isGm: true, isMissionLeader: false, privateState: null,
      publicState: { ...basePublicMission, phase: 'assignments-complete' },
    });
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByRole('button', { name: 'Add facilitator cards' })).toBeInTheDocument();
    expect(within(panel).queryByText('10♦')).not.toBeInTheDocument();
    expect(within(panel).queryByText('A♥')).not.toBeInTheDocument();
  });

  it('shows resolved outcome and one legal reward drop-off, with responsive and reduced-motion styles', () => {
    renderPanel({
      actorUid: 'alice', isMissionLeader: true, privateState: null,
      publicState: {
        ...basePublicMission,
        status: 'resolved', phase: 'resolved',
        outcomes: [{ opportunityId: 'D-1', total: 20, outcome: 'critical-success' }],
        rewards: [{ opportunityId: 'D-1', resources: { food: 11, water: 9 } }],
        specialRewards: [{ opportunityId: 'D-1', resources: { food: 2, materials: 1 } }],
      },
    });
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByText(/critical success/i)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Drop mission rewards at selected ship' })).toBeInTheDocument();
    expect(within(panel).getByRole('option', { name: 'AEGIS' })).toBeInTheDocument();
    expect(within(panel).getByText(/Reclamator salvage \/\/ D-1 \/\/ food 2 \/\/ materials 1/i)).toBeInTheDocument();

    const css = readFileSync('src/components/AwayMissionLifecyclePanel.css', 'utf8');
    expect(css).toMatch(/prefers-reduced-motion/);
    expect(css).toMatch(/min-width:\s*320px|@media\s*\(max-width/);
  });
});

it('allows a participant with no remaining cards to complete an empty assignment without inventing a contribution', async () => {
  const actions = renderPanel({ privateState: { ...privateHand, cards: [] } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Submit mission assignments' })));
  expect(actions.assignCards).toHaveBeenCalledWith([]);
});

it('lets the GM apply a successful exploration reward with two coordinates and hides that control from participants', async () => {
  const mission = { ...basePublicMission, status: 'resolved', phase: 'resolved',
    opportunities: [{ id: 'D-3', label: 'Exploration data' }],
    outcomes: [{ opportunityId: 'D-3', total: 30, outcome: 'success' }],
    rewards: [{ opportunityId: 'D-3', resources: {} }] };
  const actions = renderPanel({ isGm: true, actorUid: 'gm', publicState: mission, privateState: null });
  const apply = screen.getByRole('button', { name: 'Apply exploration reward D-3' });
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByLabelText('First system coordinate for D-3'), { target: { value: '4454' } });
  fireEvent.change(screen.getByLabelText('Second system coordinate for D-3'), { target: { value: '5143' } });
  await act(async () => fireEvent.click(apply));
  expect(actions.exploreSystems).toHaveBeenCalledWith('D-3', ['4454', '5143']);
});

it('explains distinct face-down assignments and the next actor before submission', () => {
  const actions = renderPanel();
  expect(screen.getByRole('button', { name: 'Submit mission assignments' })).toHaveAccessibleDescription(
    /every remaining card.*different opportunity.*face down.*automatically/i,
  );
  expect(actions.assignCards).not.toHaveBeenCalled();
});

it('lets the Wing Commander retry an interrupted choice with the same request and then shows only the Wing’s resolved result', async () => {
  const wingPublic = {
    ...basePublicMission, siteCode: 'A', requestCounts: [],
    opportunities: [{ id: 'A-1', label: 'Harvest proto-lichen' }, { id: 'A-2', label: 'Work the asteroid deposits' }],
  };
  const wingHand = {
    missionId: 'mission-1', participantUid: 'alice', revision: 3, phase: 'assignment-ready', canUseReclamator: false,
    cards: [
      { id: 'A♥', value: 10, status: 'discarded', opportunityId: null },
      { id: '4♦', value: 4, status: 'remaining', opportunityId: null },
    ],
    reclamatorSalvage: null,
  };
  const resolvedPublic = {
    ...wingPublic, revision: 4, phase: 'resolved', status: 'resolved', legalDropOffShipIds: [],
    outcomes: [
      { opportunityId: 'A-1', contributorCount: 1, total: 17, bonusTotal: 3, difficulty: 17, criticalThreshold: null, outcome: 'success' },
      { opportunityId: 'A-2', contributorCount: 0, total: 0, bonusTotal: 0, difficulty: null, criticalThreshold: null, outcome: 'automatic-failure' },
    ],
    rewards: [{ opportunityId: 'A-1', branch: 'success', resources: { food: 8 }, effects: [], bulkHaulageApplied: false }],
    specialRewards: null,
  };
  const resolvedHand = {
    ...wingHand, revision: 4, phase: 'resolved', assignmentCommitted: true,
    cards: [wingHand.cards[0], { id: '4♦', value: 4, status: 'assigned', opportunityId: 'A-1' }],
  };
  const invoke = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error('The connection was interrupted.'), { code: 'functions/unavailable' }))
    .mockResolvedValueOnce({ status: 'replayed', sessionId: 's1', missionId: 'mission-1', requestId: 'wing-choice',
      revision: 4, publicState: resolvedPublic, privateState: resolvedHand });
  const actions = createAwayMissionLifecycleActions(() => ({
    sessionId: 's1', actorUid: 'alice', authenticatedUid: 'alice', actorRole: 'player', missionId: 'mission-1',
    missionLeaderUid: 'alice', revision: 3, sessionIsActive: true, hasFreshServerAuthority: true,
  }), { invoke, createRequestId: () => 'wing-choice' });
  const props = { actorUid: 'alice', isGm: false, isMissionLeader: true, actions };
  const view = render(<AwayMissionLifecyclePanel {...props as unknown as AwayMissionLifecyclePanelProps}
    publicState={wingPublic as unknown as AwayMissionLifecyclePanelProps['publicState']}
    privateState={wingHand as unknown as AwayMissionLifecyclePanelProps['privateState']} />);
  const panel = screen.getByRole('region', { name: 'Away mission // system A' });

  fireEvent.change(within(panel).getByLabelText('Opportunity for 4♦'), { target: { value: 'A-1' } });
  await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Submit mission assignments' })); });
  // The interrupted uplink shows normalised copy, never the transport's own text.
  expect(within(panel).getByRole('alert')).toHaveTextContent('The fleet service is temporarily unavailable. Reconnect and retry.');
  expect(within(panel).getByRole('alert')).not.toHaveTextContent('The connection was interrupted.');
  await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Submit mission assignments' })); });

  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[1]?.[0]).toEqual(invoke.mock.calls[0]?.[0]);
  expect(invoke.mock.calls[0]?.[0]).toMatchObject({ requestId: 'wing-choice', expectedRevision: 3,
    type: 'assignCards', placements: [{ cardId: '4♦', opportunityId: 'A-1' }] });
  expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();

  view.rerender(<AwayMissionLifecyclePanel {...props as unknown as AwayMissionLifecyclePanelProps}
    publicState={resolvedPublic as unknown as AwayMissionLifecyclePanelProps['publicState']}
    privateState={resolvedHand as unknown as AwayMissionLifecyclePanelProps['privateState']} />);
  const opportunity = within(panel).getByRole('heading', { name: 'A-1' }).closest('article')!;
  expect(within(opportunity as HTMLElement).getByText('success // total 17')).toBeInTheDocument();
  expect(within(opportunity as HTMLElement).getByText('Reward // food 8')).toBeInTheDocument();
  const hand = within(panel).getByRole('region', { name: 'Your private mission cards' });
  expect(within(within(hand).getByRole('article', { name: 'Private card 4♦' })).getByText('Assigned face down')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: 'Submit mission assignments' })).not.toBeInTheDocument();
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('shows a resolved Boa reclamation task with its one-Scrap replacement reward and no printed bonus', () => {
  renderPanel({
    actorUid: 'alice', isMissionLeader: true, privateState: null,
    publicState: {
      ...basePublicMission,
      status: 'resolved', phase: 'resolved',
      outcomes: [
        { opportunityId: 'D-1', total: 20, outcome: 'critical-success' },
        { opportunityId: 'D-2', total: 4, outcome: 'failure' },
      ],
      rewards: [{ opportunityId: 'D-1', resources: { scrap: 1 } }, { opportunityId: 'D-2', resources: {} }],
    },
  });
  const panel = screen.getByRole('region', { name: 'Away mission // system D' });
  const boaTask = within(panel).getByRole('heading', { name: 'D-1' }).closest('article')!;
  expect(within(boaTask as HTMLElement).getByText('Reward // scrap 1')).toBeVisible();
});

// #645: the mission header names its part of the fleet for its reader, never by the
// internal group id. A member reads only their own part by its ships; the facilitator
// reads any part by its ships.
describe('the away mission part of the fleet (#645)', () => {
  const split = { id: 's1', activeVesselIds: ['aegis', 'dione', 'shepherd'], fleetPartitionRevision: 1 };
  it('names a member\'s own part by its ships, without the group id or "fleet group"', () => {
    useSessionStore.setState({
      session: { ...split, memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'dione'], craftIds: [] } } as never,
      me: { uid: 'bob', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never });
    try {
      renderPanel();
      const header = screen.getByRole('heading', { name: 'Away mission // system D' }).parentElement!;
      expect(header).toHaveTextContent('Your part of the fleet: AEGIS and Dione // Mission Leader // another crew member');
      expect(header).not.toHaveTextContent(/fleet-\d|fleet group/i);
    } finally { useSessionStore.getState().reset(); }
  });
  it('names the part by its ships for the facilitator', () => {
    useSessionStore.setState({
      session: { ...split, shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' } } as never,
      me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-2' } as never });
    try {
      renderPanel({ actorUid: 'gm', isGm: true, privateState: null });
      const header = screen.getByRole('heading', { name: 'Away mission // system D' }).parentElement!;
      expect(header).toHaveTextContent('Part with AEGIS and Dione // Mission Leader // another crew member');
      expect(header).not.toHaveTextContent(/fleet-\d/i);
    } finally { useSessionStore.getState().reset(); }
  });
});

// #645 F2: no raw internal value on screen. The mission reads by its system, people by the
// seat they hold (a member reads seats in their own part), and ships by their printed names.
describe('the away mission names people, ships and the mission as the table does (#645 F2)', () => {
  const seat = (roleId: string, holderUid: string) => ({ id: roleId, sessionId: 's1', roleId, label: 'unused',
    factionId: null, status: 'claimed', holderUid, claimedAt: null });
  const seats = [seat('dione-engineer', 'alice'), seat('shepherd-engineer', 'bob')];
  const raw = /\balice\b|\bbob\b|mission-1|refinery-124|\baegis\b/;
  function expectNoRawValue(panel: HTMLElement) {
    expect(panel.textContent).not.toMatch(raw);
    for (const element of [panel, ...panel.querySelectorAll('*')]) {
      for (const attribute of ['aria-label', 'title']) {
        expect(element.getAttribute(attribute) ?? '').not.toMatch(raw);
      }
    }
  }
  function withSeats(run: () => void) {
    useSessionStore.setState({ seats: seats as never });
    try { run(); } finally { useSessionStore.getState().reset(); }
  }

  it('heads the mission by its system and names the Mission Leader by their seat, for a participant', () => withSeats(() => {
    renderPanel();
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByRole('heading', { name: 'Away mission // system D' })).toBeVisible();
    expect(panel).toHaveTextContent('Mission Leader // Dione Engineer');
    expectNoRawValue(panel);
  }));

  it('tells the Mission Leader they lead, and names who asked for extra cards by their seat', () => withSeats(() => {
    renderPanel({ actorUid: 'alice', isMissionLeader: true, privateState: null,
      publicState: { ...basePublicMission, phase: 'awaiting-card-selection' } });
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(panel).toHaveTextContent('You are the Mission Leader');
    expect(within(panel).getByText('Shepherd Engineer // requested 1 extra card')).toBeInTheDocument();
    expect(within(panel).getByRole('option', { name: 'Shepherd Engineer' })).toBeInTheDocument();
    expectNoRawValue(panel);
  }));

  it('offers reward drop-off ships by their printed names, and names the holder', () => withSeats(() => {
    renderPanel({ actorUid: 'alice', isMissionLeader: true, privateState: null,
      publicState: { ...basePublicMission, status: 'resolved', phase: 'resolved',
        legalDropOffShipIds: ['aegis', 'refinery-124'] } });
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByRole('option', { name: 'Refinery 124' })).toBeInTheDocument();
    expect(panel).toHaveTextContent('Mission Leader custody // held by you');
    expectNoRawValue(panel);
  }));

  it('names the ship that took the rewards, and the facilitator\'s delivery ships, by their printed names', () => withSeats(() => {
    renderPanel({ privateState: null, publicState: { ...basePublicMission, status: 'complete', phase: 'complete',
      custody: { status: 'dropped-off', holderUid: 'alice', shipId: 'refinery-124' } } });
    const delivered = screen.getByRole('status', { name: 'Mission reward delivery' });
    expect(delivered).toHaveTextContent('Mission rewards delivered to Refinery 124 // custody complete');
    cleanup();
    renderPanel({ actorUid: 'gm', isGm: true, privateState: null,
      actions: { facilitatorDropOff: vi.fn() } as never,
      facilitatorDropOffShipIds: ['refinery-124'],
      publicState: { ...basePublicMission, status: 'resolved', phase: 'resolved' } });
    const panel = screen.getByRole('region', { name: 'Away mission // system D' });
    expect(within(panel).getByRole('option', { name: 'Refinery 124' })).toBeInTheDocument();
    expectNoRawValue(panel);
  }));
});
