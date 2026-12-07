import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { cleanup, render, screen, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import { discardPrivateMissionCard, openPrivateMissionDiscards } from '@/lib/sessionService';
import AwayMissionDiscardPanel, { AwayMissionParticipantPanel } from './AwayMissionDiscardPanel';

vi.mock('@/lib/sessionService', () => ({
  discardPrivateMissionCard: vi.fn(),
  openPrivateMissionDiscards: vi.fn(),
}));

beforeEach(() => {
  useSessionStore.getState().reset();
  vi.mocked(discardPrivateMissionCard).mockReset();
  vi.mocked(openPrivateMissionDiscards).mockReset();
});

afterEach(() => {
  cleanup();
  useSessionStore.getState().reset();
});

it('reuses the production participant hand with an injected local discard boundary', async () => {
  const user = userEvent.setup();
  const discardCard = vi.fn().mockResolvedValue(undefined);
  const pointer = {
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-review', handId: 'hand-review',
    phase: 'discarding', revision: 1, discarded: false,
    groupId: 'fleet-2', chart: 'B', coordinate: '6798', siteCode: 'L', sourceCycle: 4,
    participantCount: 2, missionLeaderUid: 'dione-engineer', missionLeaderRoleId: 'engineer',
  } as const;
  const hand = {
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-review', handId: 'hand-review',
    cardId: 'A♥', rank: 'A', suit: 'hearts', value: 10, discarded: false,
  } as const;

  render(<AwayMissionParticipantPanel pointers={[pointer]} hands={[hand]} discardCard={discardCard} />);

  const panel = screen.getByRole('region', { name: /private away mission cards/i });
  expect(panel).toHaveTextContent('The whole fleet');
  expect(panel).toHaveTextContent('A♥');
  await user.click(within(panel).getByRole('button', { name: /discard this card secretly/i }));
  expect(discardCard).toHaveBeenCalledWith(pointer, hand);
  expect(discardPrivateMissionCard).not.toHaveBeenCalled();
});

it('shows the participant-owned card and submits one private discard', async () => {
  const user = userEvent.setup();
  vi.mocked(discardPrivateMissionCard).mockResolvedValue({
    status: 'committed', sessionId: 's1', requestId: 'r1', missionId: 'mission-1', expectedSetupRevision: 1,
  });
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'alice', sessionId: 's1', role: 'player' } as never);
  store.setAwayMissionHandPointer({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'discarding', revision: 1, discarded: false,
  });
  store.setAwayMissionHand({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    cardId: 'A♥', rank: 'A', suit: 'hearts', value: 10, discarded: false,
  });

  render(<AwayMissionDiscardPanel />);

  expect(screen.getByRole('region', { name: /private away mission card/i })).toHaveTextContent('A♥');
  await user.click(screen.getByRole('button', { name: /discard this card secretly/i }));
  expect(discardPrivateMissionCard).toHaveBeenCalledWith('mission-1', 'A♥');
});

it('keeps the source group, coordinate, and team-selected Mission Leader visible beside the private hand', () => {
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'alice', sessionId: 's1', role: 'player' } as never);
  store.setAwayMissionHandPointer({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false,
    groupId: 'fleet-2', chart: 'B', coordinate: '3825', siteCode: 'O', sourceCycle: 3,
    participantCount: 2, missionLeaderUid: 'bob', missionLeaderRoleId: 'icebreaker-miner',
  });

  render(<AwayMissionDiscardPanel />);

  const panel = screen.getByRole('region', { name: /private away mission cards/i });
  expect(panel).toHaveTextContent('The whole fleet');
  expect(panel).toHaveTextContent('B // 3825');
  expect(panel).toHaveTextContent('Mission Leader // Icebreaker Miner');
});

it('shows the GM readiness control without exposing card content', async () => {
  const user = userEvent.setup();
  vi.mocked(openPrivateMissionDiscards).mockResolvedValue({
    status: 'committed', sessionId: 's1', requestId: 'r1', missionId: 'mission-1', expectedSetupRevision: 1,
  });
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1' } as never);
  store.setGmAwayMissionHandPointers([
    {
      sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
      phase: 'awaiting-card-selection', revision: 0, discarded: false,
    },
  ]);

  render(<AwayMissionDiscardPanel />);

  const panel = screen.getByRole('region', { name: /away mission discard readiness/i });
  expect(panel).toHaveTextContent('Mission 1 // 1 participant');
  expect(panel).not.toHaveTextContent('A♥');
  await user.click(within(panel).getByRole('button', { name: /open private discards/i }));
  expect(openPrivateMissionDiscards).toHaveBeenCalledWith('mission-1');
});

it('keeps two overlapping participant missions visible and isolated', async () => {
  const user = userEvent.setup();
  vi.mocked(discardPrivateMissionCard).mockResolvedValue({
    status: 'committed', sessionId: 's1', requestId: 'r1', missionId: 'mission-2', expectedSetupRevision: 1,
  });
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'alice', sessionId: 's1', role: 'player' } as never);
  store.setAwayMissionHandPointers([
    { sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1', phase: 'discarding', revision: 1, discarded: false },
    { sessionId: 's1', participantUid: 'alice', missionId: 'mission-2', handId: 'hand-2', phase: 'discarding', revision: 1, discarded: false },
  ]);
  store.setAwayMissionHands([
    { sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1', cardId: 'A♥', rank: 'A', suit: 'hearts', value: 10, discarded: false },
    { sessionId: 's1', participantUid: 'alice', missionId: 'mission-2', handId: 'hand-2', cardId: '4♥', rank: '4', suit: 'hearts', value: 4, discarded: false },
  ]);

  render(<AwayMissionDiscardPanel />);

  expect(screen.getByRole('article', { name: 'Private away mission card 1' })).toHaveTextContent('A♥');
  const second = screen.getByRole('article', { name: 'Private away mission card 2' });
  expect(second).toHaveTextContent('4♥');
  await user.click(within(second).getByRole('button', { name: /discard this card secretly/i }));
  expect(discardPrivateMissionCard).toHaveBeenCalledWith('mission-2', '4♥');
});

// #645: a member reads their mission's part of the fleet by its ships, never by the
// internal group id or as a "fleet group".
it('names the member\'s own part of the fleet on a private mission card instead of its group id', () => {
  useSessionStore.setState({
    session: { id: 's1', activeVesselIds: ['aegis', 'dione', 'shepherd'], fleetPartitionRevision: 1,
      memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] } } as never,
    me: { uid: 'alice', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-2' } as never });
  const pointer = {
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-review', handId: 'hand-review',
    phase: 'discarding', revision: 1, discarded: false,
    groupId: 'fleet-2', chart: 'B', coordinate: '6798', siteCode: 'L', sourceCycle: 4,
    participantCount: 2, missionLeaderUid: 'dione-engineer', missionLeaderRoleId: 'engineer',
  } as const;
  const hand = {
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-review', handId: 'hand-review',
    cardId: 'A♥', rank: 'A', suit: 'hearts', value: 10, discarded: false,
  } as const;
  render(<AwayMissionParticipantPanel pointers={[pointer]} hands={[hand]} discardCard={vi.fn()} />);

  const panel = screen.getByRole('region', { name: /private away mission cards/i });
  expect(panel).toHaveTextContent('Your part of the fleet: Shepherd // B // 6798 // cycle 4');
  expect(panel).not.toHaveTextContent(/fleet-\d|fleet group/i);
});

// #645 F2: a private mission card reads by its system and its Mission Leader by role,
// never by the mission id or an account uid; the facilitator's readiness list likewise.
it('heads a private mission card by its system and names the Mission Leader by role (#645)', () => {
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'alice', sessionId: 's1', role: 'player' } as never);
  store.setAwayMissionHandPointer({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-arrival-fleet-2-B-3825', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false,
    groupId: 'fleet-2', chart: 'B', coordinate: '3825', siteCode: 'O', sourceCycle: 3,
    participantCount: 2, missionLeaderUid: 'Xy7fLeaderUid', missionLeaderRoleId: 'dione-engineer',
  });

  render(<AwayMissionDiscardPanel />);

  const card = screen.getByRole('article', { name: 'Private away mission card // system O' });
  expect(within(card).getByRole('heading', { name: 'Mission // system O' })).toBeVisible();
  expect(card).toHaveTextContent('Mission Leader // Dione Engineer');
  expect(document.body.innerHTML).not.toMatch(/mission-arrival|Xy7fLeaderUid/);
});

it('lists the facilitator\'s missions awaiting discards by their systems, not their ids (#645)', () => {
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1' } as never);
  store.setGmAwayMissionHandPointers([{
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-arrival-fleet-1-A-5143', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false, siteCode: 'L', coordinate: '5143',
  }]);

  render(<AwayMissionDiscardPanel />);

  const panel = screen.getByRole('region', { name: /away mission discard readiness/i });
  expect(panel).toHaveTextContent('Mission // system L // 1 participant');
  expect(panel.innerHTML).not.toMatch(/mission-arrival/);
});

// #645 round 3: the Mission Leader line uses " // ", so the printed role reads with a comma.
it('names a base small-ship Capybara Captain Mission Leader without repeating the separator', () => {
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', setupRevision: 1 } as never);
  store.setMe({ uid: 'alice', sessionId: 's1', role: 'player' } as never);
  store.setAwayMissionHandPointer({
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false,
    groupId: 'fleet-2', chart: 'B', coordinate: '3825', siteCode: 'O', sourceCycle: 3,
    participantCount: 2, missionLeaderUid: 'bob', missionLeaderRoleId: 'capybara-small-captain',
  });
  render(<AwayMissionDiscardPanel />);
  expect(screen.getByRole('region', { name: /private away mission cards/i }))
    .toHaveTextContent('Mission Leader // Capybara Captain, base small ship');
});
