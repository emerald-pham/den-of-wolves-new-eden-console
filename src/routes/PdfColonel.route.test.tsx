import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import type { PdfEscortWingLaunchView, PdfEscortWingMemberView, Player, WolfAttackMemberView } from '@/types/game';
import type * as FirebaseModule from '@/lib/firebase';
import type * as FirestoreModule from '@/lib/firestore';
import type * as SessionServiceModule from '@/lib/sessionService';
import type * as FleetGroupServiceModule from '@/lib/fleetGroupService';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import ShipConsole from './ShipConsole';
import ShipRoleSelect from './ShipRoleSelect';
import SessionMode from './SessionMode';

const launchService = vi.hoisted(() => ({ read: vi.fn(), launch: vi.fn(), pass: vi.fn() }));
const aceService = vi.hoisted(() => ({ read: vi.fn(), grant: vi.fn() }));
const rangeService = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn() }));
const relayService = vi.hoisted(() => ({ relay: vi.fn() }));
const boardingService = vi.hoisted(() => ({ readSpecial: vi.fn(), commitSpecial: vi.fn(), readDefence: vi.fn() }));
// Mimics the member Wolf attack listener: each subscription starts from the latest published view.
const attackFeed = vi.hoisted(() => ({
  latest: null as unknown,
  listeners: new Set<(view: unknown) => void>(),
  publish(view: unknown): void {
    attackFeed.latest = view;
    for (const listener of attackFeed.listeners) listener(view);
  },
}));

vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('@/lib/firebase', async (importOriginal) => ({
  ...(await importOriginal<typeof FirebaseModule>()),
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));
vi.mock('@/lib/sessionService', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionServiceModule>()),
  selectConsoleRole: vi.fn(),
  releaseConsoleRole: vi.fn().mockResolvedValue(undefined),
  getPdfEscortWingLaunch: launchService.read,
  launchPdfEscortWing: launchService.launch,
  passWolfFighterLaunchChoice: launchService.pass,
  getWolfBoardingSpecialChoice: boardingService.readSpecial,
  commitWolfBoardingSpecialChoice: boardingService.commitSpecial,
  getWolfBoardingDefenceChoice: boardingService.readDefence,
}));
vi.mock('@/lib/fleetGroupService', async (importOriginal) => ({
  ...(await importOriginal<typeof FleetGroupServiceModule>()),
  createCurrentFleetGroupActions: () => ({ relayPdfNews: relayService.relay }),
}));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirestoreModule>()),
  subscribeConnectedPlayers: vi.fn(() => vi.fn()),
  subscribeShipConfetti: vi.fn(() => vi.fn()),
  subscribeDamageDraws: vi.fn((_sessionId, onDraws: (draws: never[]) => void) => {
    onDraws([]);
    return vi.fn();
  }),
  subscribeVipCards: vi.fn(() => vi.fn()),
  subscribeWolfAttackMemberView: vi.fn((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    const listener = (view: unknown) => onView(view as WolfAttackMemberView | null);
    attackFeed.listeners.add(listener);
    listener(attackFeed.latest);
    return () => { attackFeed.listeners.delete(listener); };
  }),
}));

const { selectConsoleRole } = await import('@/lib/sessionService');

const PDF_ROLE = 'refinery-124-pdf-colonel';
const colonel: Player = {
  uid: 'u1', sessionId: 's1', displayName: 'Colonel', role: 'player', seatId: PDF_ROLE,
  assignedRoleId: PDF_ROLE, activeConsoleRoleId: null, fleetGroupId: 'fleet-1', joinedAt: '2026-11-05T00:00:00.000Z',
};
const wingAtRest: PdfEscortWingMemberView = {
  type: 'pdf-escort-fighter-wing-view', revision: 0, cycle: 1, capacity: 4, fighters: 4,
  launched: false, mediumResolved: false, mediumActionCount: 0,
  shortResolved: false, shortRollCount: 0, losses: 0,
};
const eligible: PdfEscortWingLaunchView = {
  type: 'pdf-escort-wing-launch-view', sessionId: 's1', turn: 1,
  revision: 1, wingRevision: 0, launched: false, eligible: true,
};

function seedColonelSession(): void {
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1',
    currentTurn: 1, activeRoleIds: [PDF_ROLE], activeVesselIds: ['refinery-124'],
    pdfEscortWing: wingAtRest,
    createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z',
  } as never, colonel);
  state.setMode('console');
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
}

/** The in-memory server routes each console command to this file's service fixtures. */
let commands: CommandClient;
function inMemoryServer(callable: string, payload: Readonly<Record<string, unknown>>): unknown {
  if (callable === 'getWolfEscortRangeActionChoice') return rangeService.read(payload);
  if (callable === 'commitWolfEscortRangeActionChoice') return rangeService.commit(payload);
  if (callable === 'getPdfFighterAcePermissionView') return aceService.read(payload);
  if (callable === 'grantPdfFighterAcePermission') return aceService.grant(payload);
  throw new Error(`No in-memory reply for ${callable}.`);
}

function ColonelRoutes({ initial }: { readonly initial: string }) {
  return (
    <CommandClientContext.Provider value={commands}>
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/ships/:shipId/roles" element={<ShipRoleSelect />} />
        <Route path="/ships/:shipId/roles/:roleId" element={<ShipConsole />} />
      </Routes>
    </MemoryRouter>
    </CommandClientContext.Provider>
  );
}

beforeEach(() => {
  localStorage.clear();
  commands = createCommandClient(createInMemoryCommandTransport(inMemoryServer));
  launchService.read.mockReset();
  launchService.launch.mockReset();
  launchService.pass.mockReset();
  aceService.read.mockReset().mockResolvedValue(null);
  aceService.grant.mockReset();
  rangeService.read.mockReset();
  rangeService.commit.mockReset();
  relayService.relay.mockReset();
  boardingService.readSpecial.mockReset().mockResolvedValue({
    type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'no-special-choice' });
  boardingService.commitSpecial.mockReset();
  boardingService.readDefence.mockReset().mockResolvedValue(null);
  sessionStorage.clear();
  attackFeed.latest = null;
  attackFeed.listeners.clear();
  vi.mocked(selectConsoleRole).mockReset().mockImplementation(async (roleId) => {
    const me = useSessionStore.getState().me;
    if (me) useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: roleId });
  });
  seedColonelSession();
});

it('lets the P.D.F. Colonel enter from the station catalog, launch from the charged Fighter Bay and return', async () => {
  const user = userEvent.setup();
  // The server read reflects the committed launch, and the member snapshot lands first.
  const launched: PdfEscortWingLaunchView = {
    ...eligible, revision: 2, wingRevision: 1, launched: true, eligible: false, reason: 'already-launched',
  };
  let committed = false;
  launchService.read.mockImplementation(async () => committed ? launched : eligible);
  launchService.launch.mockImplementation(async () => {
    committed = true;
    act(() => {
      const session = useSessionStore.getState().session!;
      useSessionStore.getState().setSession({ ...session, pdfEscortWing: { ...wingAtRest, revision: 1, launched: true } });
    });
    return { ...launched, status: 'committed', requestId: 'launch-1' };
  });
  render(<ColonelRoutes initial="/console" />);

  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await waitFor(() => expect(selectConsoleRole).toHaveBeenCalledWith(PDF_ROLE));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }));

  const wing = await screen.findByRole('region', { name: 'PDF Escort Fighter Wing' });
  const control = within(wing).getByLabelText('PDF Escort Wing launch control');
  const launch = within(control).getByRole('button', { name: 'Launch PDF Escort Wing' });
  await waitFor(() => expect(launch).toBeEnabled());
  expect(launch).toHaveAccessibleDescription(/Refinery 8♦ Fighter Bay charged and operational/);
  expect(launchService.read).toHaveBeenCalledTimes(1);

  await user.click(launch);
  expect(launchService.launch).toHaveBeenCalledWith(1, 1, 0);
  expect(await within(control).findByText('Launched // Cycle 1')).toBeVisible();
  expect(within(control).getByRole('button', { name: 'PDF Escort Wing launched' })).toBeDisabled();
  expect(within(control).queryByRole('button', { name: 'Pass PDF Escort Wing' })).not.toBeInTheDocument();
  expect(within(wing).getByText('Launch state').nextElementSibling).toHaveTextContent('Launched');

  await user.click(screen.getByRole('link', { name: 'View ship consoles' }));
  expect(await screen.findByRole('heading', { name: /refinery 124 \/\/ station overview/i })).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Back to fleet' }));
  expect(await screen.findByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
});

it('shows the uncharged Fighter Bay denial on the Colonel route without offering a launch', async () => {
  const user = userEvent.setup();
  launchService.read.mockResolvedValue({ ...eligible, eligible: false, reason: 'uncharged' });
  render(<ColonelRoutes initial="/console" />);

  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }));
  const control = within(await screen.findByRole('region', { name: 'PDF Escort Fighter Wing' }))
    .getByLabelText('PDF Escort Wing launch control');
  expect(await within(control).findByText('Refinery 8♦ Fighter Bay uncharged // launch denied')).toBeVisible();
  expect(within(control).getByRole('button', { name: 'Launch PDF Escort Wing' })).toBeDisabled();
  expect(within(control).queryByRole('button', { name: 'Pass PDF Escort Wing' })).not.toBeInTheDocument();
  expect(launchService.launch).not.toHaveBeenCalled();
});

function memberView(step: 'targeting' | 'medium-range' | 'short-range' | 'boarding', revision: number): WolfAttackMemberView {
  return {
    type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
    turn: 1, revision, status: 'declared', phase: 'active', currentStep: step,
    range: step === 'medium-range' ? 'medium' : step === 'short-range' ? 'short' : step === 'boarding' ? null : 'long',
    deadlineAt: '2099-01-01T12:00:00Z', serverTime: '2099-01-01T12:00:00Z', visibility: 'members',
    redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'], results: [],
  } as WolfAttackMemberView;
}

function publishWing(wing: Partial<PdfEscortWingMemberView>): void {
  act(() => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...session, pdfEscortWing: { ...session.pdfEscortWing!, ...wing } });
  });
}

it('carries the launched P.D.F. Escort Wing through committed Medium and Short results on the Colonel route', async () => {
  const user = userEvent.setup();
  let step: 'targeting' | 'medium-range' | 'short-range' = 'targeting';
  let committed = false;
  const launched: PdfEscortWingLaunchView = {
    ...eligible, revision: 2, wingRevision: 1, launched: true, eligible: false, reason: 'already-launched',
  };
  // Outside targeting the server read only reports 'waiting'; the member projection keeps the launch.
  launchService.read.mockImplementation(async () => step !== 'targeting'
    ? { ...eligible, revision: 0, wingRevision: 1, eligible: false, reason: 'waiting' }
    : committed ? launched : eligible);
  launchService.launch.mockImplementation(async () => {
    committed = true;
    publishWing({ revision: 1, launched: true });
    return { ...launched, status: 'committed', requestId: 'launch-1' };
  });
  const rangeChoice = (range: 'medium-range' | 'short-range', revision: number, choiceStatus: 'pending' | 'committed') => ({
    type: 'wolf-fighter-range-action-view', sessionId: 's1', attackId: 'attack-1', turn: 1, revision,
    wingId: 'pdf-escort-fighter-wing', wingLabel: 'P.D.F. Escort Fighter Wing', range, choiceStatus,
    fighters: [{ fighterIndex: 0 }, { fighterIndex: 1 }, { fighterIndex: 2 }, { fighterIndex: 3 }],
    targets: [{ instanceId: 'contact-1', label: 'Wolf contact 1', targetNumber: 4 }], launched: true,
  });
  const rangeStatus: Record<string, 'pending' | 'committed'> = { 'medium-range': 'pending', 'short-range': 'pending' };
  rangeService.read.mockImplementation(async ({ range }: { range: 'medium-range' | 'short-range' }) =>
    rangeChoice(range, range === 'medium-range' ? 3 : 4, rangeStatus[range]!));
  rangeService.commit.mockImplementation(async (payload: Record<string, unknown> & { range: 'medium-range' | 'short-range' }) => {
    rangeStatus[payload.range] = 'committed';
    publishWing(payload.range === 'medium-range'
      ? { revision: 2, mediumResolved: true, mediumActionCount: 1 }
      : { revision: 3, shortResolved: true, shortRollCount: 2, fighters: 3, losses: 1 });
    return { type: 'wolf-escort-range-action-choice', status: 'committed', sessionId: payload.sessionId,
      requestId: payload.requestId, attackId: 'attack-1', turn: payload.expectedTurn,
      revision: (payload.expectedRevision as number) + 1, range: payload.range, sourceId: payload.sourceId,
      choiceStatus: 'pending-resolution', actionCount: ((payload.actions ?? payload.fighterIndexes) as unknown[]).length };
  });
  act(() => attackFeed.publish(memberView('targeting', 1)));
  render(<ColonelRoutes initial="/console" />);

  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }));
  const wing = await screen.findByRole('region', { name: 'PDF Escort Fighter Wing' });
  const control = within(wing).getByLabelText('PDF Escort Wing launch control');
  const launch = within(control).getByRole('button', { name: 'Launch PDF Escort Wing' });
  await waitFor(() => expect(launch).toBeEnabled());
  await user.click(launch);
  expect(await within(control).findByText('Launched // Cycle 1')).toBeVisible();
  expect(screen.queryByRole('region', { name: /P\.D\.F\. Escort Fighter Wing Medium Range actions/ })).not.toBeInTheDocument();

  step = 'medium-range';
  act(() => attackFeed.publish(memberView('medium-range', 3)));
  const medium = await screen.findByRole('region', { name: 'P.D.F. Escort Fighter Wing Medium Range actions' });
  await user.selectOptions(within(medium).getByLabelText('Fighter 1 action'), 'attack');
  await user.selectOptions(within(medium).getByLabelText('Fighter 1 target'), 'contact-1');
  await user.click(within(medium).getByRole('button', { name: 'Resolve Medium actions' }));
  expect(rangeService.commit).toHaveBeenCalledWith({ sessionId: 's1', requestId: expect.any(String),
    sourceId: 'pdf-escort-fighter-wing', range: 'medium-range', expectedTurn: 1, expectedRevision: 3,
    actions: [{ kind: 'attack', targetContactId: 'contact-1', fighterIndex: 0 }] });
  expect(await within(await screen.findByRole('region', { name: 'P.D.F. Escort Fighter Wing Medium Range actions' }))
    .findByText(/This range is committed/)).toBeVisible();
  expect(within(wing).getByText('Medium Range').nextElementSibling).toHaveTextContent('Resolved // 1 fighter actions');
  expect(within(control).getByText('Launched // Cycle 1')).toBeVisible();
  expect(within(control).getByRole('button', { name: 'PDF Escort Wing launched' })).toBeDisabled();

  step = 'short-range';
  act(() => attackFeed.publish(memberView('short-range', 4)));
  const short = await screen.findByRole('region', { name: 'P.D.F. Escort Fighter Wing Short Range actions' });
  await user.click(within(short).getByRole('checkbox', { name: 'Fighter 1 Short attack' }));
  await user.click(within(short).getByRole('checkbox', { name: 'Fighter 2 Short attack' }));
  await user.click(within(short).getByRole('button', { name: 'Resolve selected Short attacks' }));
  expect(rangeService.commit).toHaveBeenLastCalledWith({ sessionId: 's1', requestId: expect.any(String),
    sourceId: 'pdf-escort-fighter-wing', range: 'short-range', expectedTurn: 1, expectedRevision: 4, fighterIndexes: [0, 1] });
  expect(await within(await screen.findByRole('region', { name: 'P.D.F. Escort Fighter Wing Short Range actions' }))
    .findByText(/This range is committed/)).toBeVisible();
  expect(within(wing).getByText('Short Range').nextElementSibling).toHaveTextContent('Resolved // 2 fighter rolls');
  expect(within(wing).getByText('Fighters remaining').nextElementSibling).toHaveTextContent('3 of 4');
  expect(within(wing).getByText('Wing losses').nextElementSibling).toHaveTextContent('1');
  expect(launchService.launch).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole('link', { name: 'View ship consoles' }));
  expect(await screen.findByRole('heading', { name: /refinery 124 \/\/ station overview/i })).toBeInTheDocument();
});

it('keeps Fighter Ace permission grantable through the range steps after targeting until the Ace acts', async () => {
  const user = userEvent.setup();
  publishWing({ revision: 1, launched: true });
  // Outside targeting the launch read reports only 'waiting'; the member projection keeps the launch.
  launchService.read.mockResolvedValue({ ...eligible, revision: 3, wingRevision: 1, eligible: false, reason: 'waiting' });
  rangeService.read.mockResolvedValue(null);
  const aceView = (status: 'ready' | 'granted' | 'closed', reason: string | null = null) => ({
    type: 'pdf-fighter-ace-permission-view', sessionId: 's1', attackId: 'attack-1', turn: 1, revision: 3,
    range: 'medium', sourceId: 'pdf-escort-fighter-wing', sourceLabel: 'PDF Escort Fighter Wing',
    status, reason, fighters: 4, availableFighterIndexes: status === 'ready' ? [0, 1, 2, 3] : [],
  });
  let granted = false;
  aceService.read.mockImplementation(async () => granted ? aceView('granted') : aceView('ready'));
  aceService.grant.mockImplementation(async (payload: Record<string, unknown>) => {
    granted = true;
    return { status: 'committed', type: 'pdf-fighter-ace-permission', sessionId: 's1', requestId: payload.requestId,
      attackId: 'attack-1', turn: 1, revision: 4, sourceId: 'pdf-escort-fighter-wing', fighterIndex: 0,
      permissionRevision: 1, actorRoleId: PDF_ROLE };
  });
  act(() => attackFeed.publish(memberView('medium-range', 3)));
  render(<ColonelRoutes initial="/console" />);

  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }));
  const wing = await screen.findByRole('region', { name: 'PDF Escort Fighter Wing' });
  expect(await within(wing).findByText('Launched // Cycle 1')).toBeVisible();
  const ace = await within(wing).findByRole('region', { name: 'Fighter Ace source permission' });
  const authorize = await within(ace).findByRole('button', { name: 'Authorize Fighter Ace' });
  expect(authorize).toBeEnabled();
  await user.click(authorize);
  expect(aceService.grant).toHaveBeenCalledWith({ sessionId: 's1', requestId: expect.any(String),
    attackId: 'attack-1', expectedRevision: 3, sourceId: 'pdf-escort-fighter-wing', fighterIndex: 0,
  });
  expect(await within(ace).findByText('A fighter slot is already authorized for this attack.')).toBeVisible();

  // Once the Ace has acted the server closes the grant and the Colonel sees why.
  aceService.read.mockResolvedValue(aceView('closed', 'ace-already-acted'));
  act(() => attackFeed.publish(memberView('short-range', 4)));
  publishWing({ revision: 2, mediumResolved: true, mediumActionCount: 1 });
  expect(await within(wing).findByText('The Fighter Ace has already acted in this attack.')).toBeVisible();
  const closed = within(wing).getByRole('region', { name: 'Fighter Ace source permission' });
  expect(within(closed).getByRole('button', { name: 'Authorize Fighter Ace' })).toBeDisabled();

  await user.click(screen.getByRole('link', { name: 'View ship consoles' }));
  expect(await screen.findByRole('heading', { name: /refinery 124 \/\/ station overview/i })).toBeInTheDocument();
});

it('shows the Colonel the committed Chepu boarding relocation and its host on the Colonel route', async () => {
  const user = userEvent.setup();
  launchService.read.mockResolvedValue({ ...eligible, eligible: false, reason: 'waiting' });
  boardingService.readSpecial.mockResolvedValueOnce({ type: 'wolf-boarding-special-choice-view', sessionId: 's1',
    turn: 1, revision: 12, choice: { kind: 'relocation', craftId: 'chepu', currentHostId: 'refinery-124',
      fuelled: true, controlRevision: 0, legalHostIds: ['dione', 'refinery-124'] } })
    .mockResolvedValue({ type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'not-your-choice',
      committedRelocation: { turn: 1, craftId: 'chepu', selectedHostId: 'dione', hostShipId: 'dione' } });
  boardingService.commitSpecial.mockResolvedValue({ status: 'committed' });
  act(() => attackFeed.publish(memberView('boarding', 12)));
  render(<ColonelRoutes initial="/console" />);

  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await user.click(await screen.findByRole('button', { name: 'Move Chepu to Dione' }));
  expect(boardingService.commitSpecial).toHaveBeenCalledExactlyOnceWith(1, 12,
    { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione', expectedControlRevision: 0 });
  act(() => attackFeed.publish(memberView('boarding', 13)));
  const result = await screen.findByRole('region', { name: 'Chepu boarding relocation' });
  expect(await within(result).findByText('Chepu is now docked at Dione.')).toBeVisible();
  expect(within(result).getByText('Chepu host // Dione')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Move Chepu/ })).not.toBeInTheDocument();

  await user.click(screen.getByRole('link', { name: 'View ship consoles' }));
  expect(await screen.findByRole('heading', { name: /refinery 124 \/\/ station overview/i })).toBeInTheDocument();
});

it('relays P.D.F. news from the Colonel console with an explicit Press hand-off, then returns to the chooser', async () => {
  const user = userEvent.setup();
  launchService.read.mockResolvedValue({ ...eligible, eligible: false, reason: 'waiting' });
  relayService.relay.mockResolvedValue({ status: 'committed', groupId: 'fleet-1', messageId: 'relay-1', handedToPress: true });
  act(() => {
    const session = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...session, pressEnabled: true } as never);
  });
  render(<ColonelRoutes initial="/console" />);

  await user.click(screen.getByRole('link', { name: /refinery 124 \/\/ p\.d\.f\. colonel/i }));
  await user.click(await screen.findByRole('button', { name: 'Ship systems' }));
  const relay = await screen.findByRole('region', { name: 'P.D.F. Colonel news relay' });
  const handOff = within(relay).getByRole('checkbox', { name: 'Also hand to the Press' });
  expect(handOff).not.toBeChecked();
  await user.type(within(relay).getByRole('textbox', { name: 'News for your current fleet group' }), 'Outer marker clear.');
  await user.click(handOff);
  await user.click(within(relay).getByRole('button', { name: 'Relay to current fleet group' }));
  expect(relayService.relay).toHaveBeenCalledWith('Outer marker clear.', true);
  expect(await within(relay).findByRole('status')).toHaveTextContent(/Handed to the Press; the Press decides/);

  await user.click(screen.getByRole('link', { name: 'View ship consoles' }));
  expect(await screen.findByRole('heading', { name: /refinery 124 \/\/ station overview/i })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'P.D.F. Colonel news relay' })).not.toBeInTheDocument();
});
