// L3.1 (#247): the remaining occupied non-GM role boundaries for station loss.
// Earlier evidence covers the Shepherd Scientist (Endeavour scouting draft),
// the Quellon Explorer (route plan) and the Wing Commander (Fighter Wing
// exchange draft) in StationLossReconnect.route.test.tsx and the real-browser
// station-loss proof. Here: the P.D.F. Colonel's news relay draft, the only
// other ship-console draft; a shuttle holder's docked cargo draft (Condor,
// Quellon Engineer), the only shuttle-console draft beyond Endeavour scouting;
// and the union console's reselect after a loss.
// Same reload path: the member who lost the station reloads into the chooser,
// the draft is kept, nothing is sent, and a deliberate reselect restores it.
// Fixture and evidence class: src/test/stationLossReconnect.ts.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '@/App';
import { recommendedRoleIds } from '@/data/rolePresets';
import { useSessionStore } from '@/store/useSessionStore';
import {
  prepareReturningScientist, reloadTab, returningScientist, scientistSession, STATION_LOSS_NOTICE,
  stationLossServer, stationLostResumeReply,
} from '@/test/stationLossReconnect';
import type { GameSession, Player } from '@/types/game';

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

/** Seat a member, open their console, then lose the station while the tab is away and reload into the chooser. */
async function loseStationAndReload(session: GameSession, member: Player, route: string,
  whileHeld: () => Promise<void>) {
  stationLossServer.resumeReply = { session, player: member };
  useSessionStore.getState().setIdentity(session, member);
  window.location.hash = route;
  const first = render(<App />);
  await waitFor(() => expect(useSessionStore.getState().connection).toBe('live'));
  await whileHeld();
  first.unmount();

  stationLossServer.resumeReply = stationLostResumeReply(session, member);
  await reloadTab();
  window.location.hash = '#/';
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Stations and consoles' }, slow)).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent(STATION_LOSS_NOTICE);
  expect(useSessionStore.getState().me).toMatchObject({ uid: 'u1', seatId: null, activeConsoleRoleId: null });
}

const PDF = 'refinery-124-pdf-colonel';
const pdfSession = {
  ...scientistSession, id: 's-pdf', activeRoleIds: [PDF], activeVesselIds: ['refinery-124'],
  shuttleDockings: [], shuttleControl: {}, shipUpgrades: { 'refinery-124': [] },
  playerDiscovery: { ...scientistSession.playerDiscovery, shipId: 'refinery-124',
    fleetGroupVesselIds: ['refinery-124'] },
  createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z',
} as GameSession;
const returningPdfColonel: Player = {
  ...returningScientist, sessionId: 's-pdf', displayName: 'Colonel', seatId: PDF, assignedRoleId: PDF,
  activeConsoleRoleId: PDF,
};
const PDF_RELAY_DRAFT_KEY = 'pc10:pdf-news-relay-draft:s-pdf:u1:fleet-1';
const relayText = () => screen.findByRole('textbox', { name: 'News for your current fleet group' }, slow);

it('keeps the P.D.F. Colonel news relay draft through a station loss reload and restores it after reselect', async () => {
  const user = userEvent.setup();
  await loseStationAndReload(pdfSession, returningPdfColonel, `#/ships/refinery-124/roles/${PDF}`, async () => {
    await user.click(await screen.findByRole('button', { name: 'Ship systems' }, slow));
    await user.type(await relayText(), 'Wolf raiders sighted near the refinery.');
    expect(JSON.parse(sessionStorage.getItem(PDF_RELAY_DRAFT_KEY) ?? 'null'))
      .toMatchObject({ value: 'Wolf raiders sighted near the refinery.' });
  });
  expect(screen.queryByRole('textbox', { name: 'News for your current fleet group' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Dismiss error' }));
  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(PDF));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }, slow));
  expect(await relayText()).toHaveValue('Wolf raiders sighted near the refinery.');
  expect(stationLossServer.callsTo('relayPdfNews')).toEqual([]);
}, 60_000);

const QR = 'joint-engineering-quellon-refinery';
const unionSession = {
  ...scientistSession, id: 's-union', activeRoleIds: recommendedRoleIds(14),
  createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z',
} as GameSession;
const returningUnionEngineer: Player = {
  ...returningScientist, sessionId: 's-union', displayName: 'Union engineer', seatId: QR, assignedRoleId: QR,
  activeConsoleRoleId: QR,
};

it('sends a union engineer who lost the station to the chooser, and a deliberate reselect reopens the union console', async () => {
  const user = userEvent.setup();
  await loseStationAndReload(unionSession, returningUnionEngineer, `#/union/roles/${QR}`, async () => {
    expect(await screen.findByRole('heading', { name: 'Joint Engineering Union' }, slow)).toBeInTheDocument();
  });
  expect(screen.queryByRole('heading', { name: 'Joint Engineering Union' })).not.toBeInTheDocument();
  const claimsBefore = stationLossServer.callsTo('refreshPresence').length;

  await user.click(screen.getByRole('link', { name: /quellon \/ refinery/i }));

  expect(await screen.findByRole('heading', { name: 'Joint Engineering Union' }, slow)).toBeInTheDocument();
  await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(QR));
  await waitFor(() => expect(screen.queryByText(STATION_LOSS_NOTICE)).not.toBeInTheDocument());
  expect(stationLossServer.callsTo('refreshPresence').slice(claimsBefore)).toEqual([
    expect.objectContaining({ data: expect.objectContaining({ activeConsoleRoleId: QR }) }),
  ]);
  expect(within(document.body).queryByRole('alert')).not.toBeInTheDocument();
}, 60_000);

const QE = 'quellon-engineer';
const condorSession = {
  ...scientistSession, id: 's-condor', activeRoleIds: [QE], activeVesselIds: ['quellon'],
  shuttleDockings: [{ shuttleId: 'condor', shipId: 'quellon', dockedAt: 'SESSION START' }],
  shuttleControl: { condor: {
    shuttleId: 'condor', ownerRoleId: QE, ownerUid: 'u1', holderUid: 'u1', revision: 4,
  } },
  shipUpgrades: { quellon: [] },
  shipResources: { quellon: { food: 10, water: 10, ore: 0, fuel: 6, materials: 0, securityTeams: 0 } },
  playerDiscovery: { ...scientistSession.playerDiscovery, shipId: 'quellon', fleetGroupVesselIds: ['quellon'] },
  createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z',
} as GameSession;
const returningQuellonEngineer: Player = {
  ...returningScientist, sessionId: 's-condor', displayName: 'Engineer', seatId: QE, assignedRoleId: QE,
  activeConsoleRoleId: QE,
};
const CONDOR_CARGO_DRAFT_KEY = 'pc10:shuttle-cargo-draft:s-condor:u1:condor';
const cargo = () => screen.findByRole('region', { name: 'Shuttle cargo transfer' }, slow);

it('keeps a shuttle holder\'s docked cargo draft through a station loss reload and restores it after reselect', async () => {
  const user = userEvent.setup();
  await loseStationAndReload(condorSession, returningQuellonEngineer, '#/shuttles/condor', async () => {
    const form = await cargo();
    await user.selectOptions(within(form).getByLabelText('Resource'), 'fuel');
    await user.clear(within(form).getByLabelText('Amount'));
    await user.type(within(form).getByLabelText('Amount'), '2');
    expect(JSON.parse(sessionStorage.getItem(CONDOR_CARGO_DRAFT_KEY) ?? 'null'))
      .toMatchObject({ value: { hostShipId: 'quellon', resourceId: 'fuel', amount: 2 } });
  });
  expect(screen.queryByRole('region', { name: 'Shuttle cargo transfer' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Dismiss error' }));
  await user.click(screen.getByRole('link', { name: /quellon \/\/ engineer/i }));
  await waitFor(() => expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe(QE));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }, slow));
  await user.click(await screen.findByRole('link', { name: /open condor shuttle console/i }, slow));
  const form = await cargo();
  expect(within(form).getByLabelText('Resource')).toHaveValue('fuel');
  expect(within(form).getByLabelText('Amount')).toHaveValue(2);
  expect(stationLossServer.callsTo('transferShuttleCargoCommand')).toEqual([]);
}, 60_000);
