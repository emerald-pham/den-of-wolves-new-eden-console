import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { GameSession, ShuttleControlEntry, ShuttleDocking } from '@/types/game';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import BoaMissionReclamationPanel from './BoaMissionReclamationPanel';

let transport: InMemoryCommandTransport;
let commands: CommandClient;
let workspaceReplies: unknown[];
let choiceReplies: ((payload: Readonly<Record<string, unknown>>) => unknown)[];

const workspace = (patch: Readonly<Record<string, unknown>> = {}) => ({
  status: 'available', sessionId: 's1', actorUid: 'holder', groupId: 'fleet-1',
  hostShipId: 'aegis', controlRevision: 4, cycle: 3, opportunities: [opportunity], lapsedChoices: [], ...patch,
});

/** The committed wire reply the Boa choice callable returns for a request. */
const committed = (payload: Readonly<Record<string, unknown>>) => ({
  status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId,
  missionOpportunityId: payload.missionOpportunityId, taskOpportunityId: payload.taskOpportunityId,
  choiceRevision: (payload.expectedChoiceRevision as number) + 1,
});

const choiceCalls = () => transport.calls.filter(({ callable }) => callable === 'chooseBoaMissionReclamationOpportunity');

const control = { shuttleId: 'boa', ownerRoleId: 'capybara-recycler', ownerUid: 'holder',
  holderUid: 'holder', revision: 4 } as ShuttleControlEntry;
const docking = { shuttleId: 'boa', shipId: 'aegis', dockedAt: 'now' } as ShuttleDocking;
const opportunity = {
  missionOpportunityId: 'arrival-fleet-1-A-5143', groupId: 'fleet-1', chart: 'A', coordinate: '5143',
  siteCode: 'L', siteName: 'Asterion', sourceCycle: 3, choiceRevision: 0,
  taskOpportunities: [
    { id: 'L-1', description: 'Recover the stranded survey crew.', difficulty: 15, criticalThreshold: 25 },
    { id: 'L-2', description: 'Recover the abandoned research cache.', difficulty: 10, criticalThreshold: 20 },
  ],
};

function installSession(): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'holder', sessionId: 's1', displayName: 'Recycler', role: 'player', seatId: null,
    assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 3, expansion: 'capybara', capybaraEnabled: true,
    activeRoleIds: ['capybara-captain', 'capybara-recycler'], activeVesselIds: ['capybara', 'aegis'],
    shuttleControl: { boa: control }, shuttleDockings: [docking],
  } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

function renderPanel() {
  return render(<CommandClientContext.Provider value={commands}>
    <BoaMissionReclamationPanel control={control} docking={docking} />
  </CommandClientContext.Provider>);
}

beforeEach(() => {
  workspaceReplies = [];
  choiceReplies = [];
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable === 'readBoaMissionReclamationWorkspace') return workspaceReplies.shift() ?? workspace();
    const reply = choiceReplies.shift();
    return reply ? reply(payload) : committed(payload);
  });
  commands = createCommandClient(transport);
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'boa-reclaim-request') });
  installSession();
});

it('tells the Recycler when their choice lapsed at the deal and the mission was dealt without it', async () => {
  workspaceReplies.push(workspace({ opportunities: [],
    lapsedChoices: [{ missionOpportunityId: 'arrival-fleet-1-A-5143', siteName: 'Asterion', coordinate: '5143',
      taskOpportunityId: 'L-1', reason: 'recycler-not-on-mission' }] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  const notice = await within(panel).findByText(/L-1 choice for Asterion \/\/ 5143 lapsed/);
  expect(notice).toHaveTextContent(/Boa Recycler was not on the mission/);
  expect(notice).toHaveTextContent(/dealt without the Boa adjustment/);
});

// #620: a fleet regroup retired the arrival the Recycler had picked a task on, and the
// pick could not carry over to the one away mission the regrouped fleet keeps there.
it('tells the Recycler when a regroup cleared their choice, and why', async () => {
  workspaceReplies.push(workspace({ clearedChoices: [
    { missionOpportunityId: 'arrival-fleet-2-A-5143', siteName: 'Asterion', coordinate: '5143',
      taskOpportunityId: 'L-2', reason: 'kept-arrival-has-choice' },
    { missionOpportunityId: 'arrival-fleet-3-A-5143', siteName: 'Asterion', coordinate: '5143',
      taskOpportunityId: 'L-1', reason: 'site-mission-started' },
  ] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  const kept = await within(panel).findByText(/L-2 choice for Asterion \/\/ 5143 was cleared/);
  expect(kept).toHaveTextContent(/keeps one away mission at this system/);
  expect(kept).toHaveTextContent(/already has a Boa choice/);
  const started = within(panel).getByText(/L-1 choice for Asterion \/\/ 5143 was cleared/);
  expect(started).toHaveTextContent(/already started this system’s away mission/);
});

// #620 risk review 7 (D7-S3, D7-N2): the line names the system rather than "here",
// and an Unstable Star or other every-cycle site is closed for this cycle only.
it('names where a regroup cleared the Recycler’s choice, and limits an every-cycle site to this cycle', async () => {
  workspaceReplies.push(workspace({ clearedChoices: [
    { missionOpportunityId: 'arrival-fleet-2-A-8378-cycle-3', siteName: 'Unstable Star', coordinate: '8378',
      taskOpportunityId: 'J-1', reason: 'site-mission-started' },
    { missionOpportunityId: 'arrival-fleet-3-A-5143', siteName: 'Asterion', coordinate: '5143',
      taskOpportunityId: 'L-1', reason: 'site-mission-started' },
  ] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  const star = await within(panel).findByText(/J-1 choice for Unstable Star \/\/ 8378 was cleared/);
  expect(star).toHaveTextContent(/no second one is dealt this cycle\.$/);
  expect(star).not.toHaveTextContent(/\bhere\b/);
  const outpost = within(panel).getByText(/L-1 choice for Asterion \/\/ 5143 was cleared/);
  expect(outpost).toHaveTextContent(/no second one is dealt\.$/);
  expect(outpost).not.toHaveTextContent(/\bhere\b/);
});

// #620 risk review 7 (D7R-N3): "this cycle" closes the system, not the Boa choice.
it('puts this cycle on the kept Unstable Star mission, not on its Boa choice', async () => {
  workspaceReplies.push(workspace({ clearedChoices: [
    { missionOpportunityId: 'arrival-fleet-2-A-8378-cycle-3', siteName: 'Unstable Star', coordinate: '8378',
      taskOpportunityId: 'J-2', reason: 'kept-arrival-has-choice' },
  ] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  const line = await within(panel).findByText(/J-2 choice for Unstable Star \/\/ 8378 was cleared/);
  expect(line).toHaveTextContent(/keeps one away mission at this system this cycle, which already has a Boa choice\.$/);
});

// #620 polish (D7P-N2): the regroup may have happened at another system than the one
// the line names, so the line does not place it.
it('does not place the regroup at the system whose choice was cleared', async () => {
  workspaceReplies.push(workspace({ clearedChoices: [
    { missionOpportunityId: 'arrival-fleet-2-A-6837', siteName: 'Abandoned Explorer Outpost', coordinate: '6837',
      taskOpportunityId: 'D-2', reason: 'kept-arrival-has-choice' },
    { missionOpportunityId: 'arrival-fleet-1-A-5143', siteName: 'Asterion', coordinate: '5143',
      taskOpportunityId: 'L-1', reason: 'site-mission-started' },
  ] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  for (const line of [await within(panel).findByText(/D-2 choice for Abandoned Explorer Outpost/),
    within(panel).getByText(/L-1 choice for Asterion/)]) {
    expect(line).toHaveTextContent(/was cleared because ships regrouped and the fleet /);
  }
});

it('shows only the current fleet’s mission tasks and binds the pre-deal choice to server revisions', async () => {
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  expect(await within(panel).findByText(/Asterion.*5143/)).toBeInTheDocument();
  expect(transport.calls).toEqual([{ callable: 'readBoaMissionReclamationWorkspace', payload: { sessionId: 's1' } }]);
  fireEvent.click(within(panel).getByRole('button', { name: /Review Asterion mission tasks/ }));
  const choice = within(panel).getByRole('group', { name: 'Select a mission-card task' });
  expect(within(choice).getByLabelText(/L-1.*Recover the stranded survey crew/i)).toBeInTheDocument();
  fireEvent.click(within(panel).getByRole('radio', { name: /L-1.*Recover the stranded survey crew/i }));
  fireEvent.click(within(panel).getByRole('button', { name: /Apply Boa reclamation to L-1/ }));
  await waitFor(() => expect(choiceCalls()).toEqual([{ callable: 'chooseBoaMissionReclamationOpportunity', payload: {
    sessionId: 's1', requestId: 'boa-reclaim-request',
    missionOpportunityId: opportunity.missionOpportunityId, taskOpportunityId: 'L-1',
    expectedControlRevision: 4, expectedChoiceRevision: 0, expectedCycle: 3,
  } }]));
  expect(await within(panel).findByRole('status')).toHaveTextContent(/selected L-1.*before the initial deal/i);
});

it('shows the rounded-up halved difficulty for the 17-difficulty mission task', async () => {
  workspaceReplies.push(workspace({
    opportunities: [{
      ...opportunity, missionOpportunityId: 'arrival-fleet-1-A-asteroid', siteCode: 'A',
      taskOpportunities: [{
        id: 'A-1', description: 'Harvest proto-lichen from the asteroids to feed the fleet.',
        difficulty: 17, criticalThreshold: null,
      }],
    }],
  }));

  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  fireEvent.click(await within(panel).findByRole('button', { name: /Review Asterion mission tasks/ }));

  expect(within(panel).getByText((_, element) => element?.tagName === 'SMALL' &&
    element.textContent === 'Printed difficulty 17; Boa difficulty 9 (odd halves round up).')).toBeVisible();
});

it('allows returning to the mission chooser without submitting a draft', async () => {
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  fireEvent.click(await within(panel).findByRole('button', { name: /Review Asterion mission tasks/ }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Back to mission locations' }));
  expect(within(panel).getByRole('button', { name: /Review Asterion mission tasks/ })).toBeInTheDocument();
  expect(choiceCalls()).toEqual([]);
});

it('drops an in-flight acknowledgement after the current Boa holder loses station authority', async () => {
  let resolveChoice!: (value: unknown) => void;
  choiceReplies.push(() => new Promise((resolve) => { resolveChoice = resolve; }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  fireEvent.click(await within(panel).findByRole('button', { name: /Review Asterion mission tasks/ }));
  fireEvent.click(within(panel).getByRole('radio', { name: /L-1.*Recover the stranded survey crew/i }));
  fireEvent.click(within(panel).getByRole('button', { name: /Apply Boa reclamation to L-1/ }));
  await waitFor(() => expect(choiceCalls()).toHaveLength(1));
  act(() => useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, assignedRoleId: 'capybara-captain', activeConsoleRoleId: 'capybara-captain',
  }));
  await act(async () => resolveChoice({
    status: 'committed', sessionId: 's1', requestId: 'boa-reclaim-request',
    missionOpportunityId: opportunity.missionOpportunityId, taskOpportunityId: 'L-1', choiceRevision: 1,
  }));
  expect(within(panel).queryByText(/selected L-1.*before the initial deal/i)).not.toBeInTheDocument();
  expect(within(panel).getByText(/Only the current Boa Recycler at this station/i)).toBeInTheDocument();
});

it('labels each mission location with the cycle its opportunity came from', async () => {
  workspaceReplies.push(workspace({
    opportunities: [opportunity, { ...opportunity, missionOpportunityId: 'arrival-fleet-1-A-5143-c2', sourceCycle: 2 }],
  }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  const locations = await within(panel).findByRole('region', { name: 'Current fleet mission locations' });
  expect(within(locations).getByText('Asterion // 5143 // Chart A // arrived cycle 3')).toBeVisible();
  expect(within(locations).getByText('Asterion // 5143 // Chart A // arrived cycle 2')).toBeVisible();
  fireEvent.click(within(panel).getByRole('button', { name: 'Review Asterion mission tasks (cycle 2)' }));
  expect(within(panel).getByText(/Asterion \/\/ 5143 \/\/ arrived cycle 2 \/\/ Select the printed mission-card task/)).toBeVisible();
});

it('explains a choice that lapsed because the fleet location changed before the deal', async () => {
  workspaceReplies.push(workspace({ opportunities: [],
    lapsedChoices: [{ missionOpportunityId: 'arrival-fleet-1-A-5143', siteName: 'Asterion', coordinate: '5143',
      taskOpportunityId: 'L-1', reason: 'location-changed' }] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  const notice = await within(panel).findByText(/L-1 choice for Asterion \/\/ 5143 lapsed/);
  expect(notice).toHaveTextContent(/the fleet location changed before the deal/);
});

async function chooseL1() {
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  fireEvent.click(await within(panel).findByRole('button', { name: /Review Asterion mission tasks/ }));
  fireEvent.click(within(panel).getByRole('radio', { name: /L-1.*Recover the stranded survey crew/i }));
  fireEvent.click(within(panel).getByRole('button', { name: /Apply Boa reclamation to L-1/ }));
  return panel;
}

it('shows normalised copy instead of the server text when the Boa choice is rejected', async () => {
  choiceReplies.push(() => {
    throw Object.assign(new Error('raw server detail: choice revision 0 != 1'), { code: 'functions/permission-denied' });
  });
  const panel = await chooseL1();

  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('This command is not available to the current station.');
  expect(within(panel).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('retries an unconfirmed Boa choice with the same request id', async () => {
  vi.stubGlobal('crypto', { randomUUID: vi.fn()
    .mockReturnValueOnce('boa-reclaim-first').mockReturnValueOnce('boa-reclaim-second') });
  choiceReplies.push(() => { throw Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' }); });
  const panel = await chooseL1();
  await within(panel).findByRole('alert');

  fireEvent.click(within(panel).getByRole('button', { name: 'Retry exact Boa mission choice' }));

  expect(await within(panel).findByText(/selected L-1.*before the initial deal/i)).toBeInTheDocument();
  expect(choiceCalls().map(({ payload }) => payload.requestId)).toEqual(['boa-reclaim-first', 'boa-reclaim-first']);
});

it('offers no exact retry after the server confirms it rejected the Boa choice (C2)', async () => {
  choiceReplies.push(() => {
    throw Object.assign(new Error('raw server detail: choice revision 0 != 1'), { code: 'functions/failed-precondition' });
  });
  const panel = await chooseL1();
  await within(panel).findByRole('alert');

  expect(within(panel).queryByRole('button', { name: 'Retry exact Boa mission choice' })).not.toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: /Apply Boa reclamation to L-1/ })).toBeEnabled();
});

// #645 (0.6.1): with nothing waiting, the Recycler is told to return once Boa reaches a new system, never "the group".
it('tells the Recycler to return after Boa reaches a new system', async () => {
  workspaceReplies.push(workspace({ opportunities: [] }));
  renderPanel();
  const panel = await screen.findByRole('region', { name: 'Boa mission reclamation' });
  expect(await within(panel).findByText(/No unstarted mission-card opportunity/)).toHaveTextContent(
    'No unstarted mission-card opportunity is waiting at Boa’s current fleet location. Return after Boa reaches a new system.');
  expect(panel.textContent).not.toMatch(/\bgroup\b/i);
});
