// Batch-2 client review finding 1: while a station-loss notice is up, the
// chooser's links to screens that are not stations (Brief, GM join, Escape,
// GM Console) open their screen. Only an abandoned station route is sent back
// to the chooser (#461 story 8), and a link that is not a station choice still
// never lets that abandoned route claim a station (#618 item 5).
// Fixture and evidence class: src/test/stationLossReconnect.ts.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '@/App';
import { useSessionStore } from '@/store/useSessionStore';
import {
  prepareReturningScientist, reloadTab, returningScientist, scientistSession, STATION_LOSS_NOTICE,
  stationLossServer, stationLostResumeReply,
} from '@/test/stationLossReconnect';
import type { Player, RoleBrief } from '@/types/game';

vi.mock('firebase/functions', async () =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.callableBoundary());
vi.mock('@/lib/firebase', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.firebase(await importOriginal()));
vi.mock('@/lib/sessionService', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.sessionService(await importOriginal()));
vi.mock('@/lib/firestore', async (importOriginal) =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.firestore(await importOriginal()));
vi.mock('@/lib/versionUpgrade', async () =>
  (await import('@/test/stationLossReconnect')).stationLossMocks.versionUpgrade());

const slow = { timeout: 10_000 };

beforeEach(prepareReturningScientist);

const scientistBrief: RoleBrief = {
  assignmentUid: 'u1', roleId: 'shepherd-scientist', roleName: 'Scientist', vesselName: 'Shepherd',
  text: 'Private orders.', commonRules: 'Common rules.', setupRevision: 1,
};

/** The Scientist lost the station while away and reloads into the chooser with the notice up. */
async function reloadIntoChooser(member: Player = returningScientist) {
  stationLossServer.resumeReply = stationLostResumeReply(scientistSession, member);
  await reloadTab();
  window.location.hash = '#/';
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Stations and consoles' }, slow)).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent(STATION_LOSS_NOTICE);
}

/** Activate a chooser link from the keyboard. */
async function enterLink(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  (await screen.findByRole('link', { name }, slow)).focus();
  await user.keyboard('{Enter}');
}

const claims = () => stationLossServer.callsTo('refreshPresence')
  .filter((call) => typeof call.data.activeConsoleRoleId === 'string');

type Case = {
  readonly link: string | RegExp;
  readonly path: string;
  readonly member?: Player;
  readonly reveal?: () => void;
};

const cases: readonly Case[] = [
  {
    link: 'Open private brief', path: '#/brief',
    reveal: () => useSessionStore.getState().setRoleBrief(scientistBrief),
  },
  {
    link: 'GM join', path: '#/roles',
    reveal: () => useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now()),
  },
  {
    link: 'Open the escape screen', path: '#/escape',
    member: { ...returningScientist, escapeState: {
      status: 'pending', shipId: 'shepherd', destructionEventId: 'e-destroyed', revision: 1,
    } },
  },
  {
    link: 'GM Console', path: '#/gm',
    reveal: () => {
      const state = useSessionStore.getState();
      state.setMe({ ...state.me!, role: 'gm' });
      state.setGmInstance({ id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Tablet',
        claimedAt: '2026-09-12T00:00:00.000Z' });
    },
  },
];

it.each(cases)('opens $path from the chooser link "$link" while the station-loss notice is up', async ({
  link, path, member, reveal,
}) => {
  const user = userEvent.setup();
  await reloadIntoChooser(member);
  reveal?.();

  await enterLink(user, link);

  await waitFor(() => expect(
    screen.queryByRole('heading', { name: 'Stations and consoles' }),
  ).not.toBeInTheDocument(), slow);
  expect(window.location.hash).toBe(path);
  expect(claims()).toEqual([]);
}, 60_000);

it('still sends the abandoned station route back to the chooser after the Brief link, without a station claim', async () => {
  const user = userEvent.setup();
  await reloadIntoChooser();
  useSessionStore.getState().setRoleBrief(scientistBrief);
  await enterLink(user, 'Open private brief');
  await waitFor(() => expect(window.location.hash).toBe('#/brief'), slow);

  // The address bar or browser history reopens the console the station was lost on.
  window.location.hash = '#/shuttles/endeavour';

  expect(await screen.findByRole('heading', { name: 'Stations and consoles' }, slow)).toBeInTheDocument();
  await waitFor(() => expect(window.location.hash).toBe('#/console'), slow);
  expect(screen.getByRole('alert')).toHaveTextContent(STATION_LOSS_NOTICE);
  expect(claims()).toEqual([]);
}, 60_000);

// #617: the Brief mounts its lazy away-mission workspace, which watches Auth. On a loaded
// full-suite run that workspace could load before the test moved on, and the fixture's stub Auth
// then threw and unmounted the app. Here the workspace has loaded and mounted before the test
// looks, so the Brief must still be on screen.
it('keeps the Brief open once its lazy away-mission workspace has loaded and mounted', async () => {
  const user = userEvent.setup();
  await reloadIntoChooser();
  useSessionStore.getState().setRoleBrief(scientistBrief);
  await enterLink(user, 'Open private brief');
  await waitFor(() => expect(window.location.hash).toBe('#/brief'), slow);
  await screen.findByRole('heading', { level: 1, name: scientistBrief.roleName }, slow);

  await act(async () => { await import('@/components/AwayMissionLifecycleWorkspace'); });

  expect(screen.getByRole('heading', { level: 1, name: scientistBrief.roleName })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Return to station catalog' })).toBeInTheDocument();
}, 60_000);
