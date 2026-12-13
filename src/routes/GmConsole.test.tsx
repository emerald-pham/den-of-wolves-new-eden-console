import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WolfBoardingSettlementHolder } from '@/types/game';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import type { ApproachingVesselResponse, CrisisStateProjection, ZealotryResponse, CivilUnrestResolution } from '@/types/crisis';
import { INITIAL_SHIP_RESOURCES } from '@/data/resources';
import { recommendedRoleIds } from '@/data/rolePresets';
import { FIGHTER_WING_IDS } from '@/data/aegisConsoles';
import { STAR_CHART_SYSTEMS as LEGACY_SYSTEMS, siteForCoordinate } from '@/data/starChart';
import { acceptCallableSessionAuthority } from '@/lib/sessionSnapshotAuthority';
import {
  acknowledgeSessionWaiver,
  SESSION_WAIVER_RESET_EVENT,
  SESSION_WAIVER_STORAGE_KEY,
} from '@/lib/sessionWaiver';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import type { FacilitatorFeedListeners } from '@/lib/facilitatorFeed';
import { readSessionDraft, writeSessionDraft } from '@/lib/sessionDraftStorage';
import GmConsole from './GmConsole';
import { replacementRoleFor } from '@/data/replacementRoles';

const ORGANISER_SYSTEMS = Object.fromEntries(LEGACY_SYSTEMS.map((system, index) => [
  `system-${String(index + 1).padStart(2, '0')}`, system.coordinate,
]));
const organiserSitesFor = (chart: 'A' | 'B' | 'C') => Object.fromEntries(LEGACY_SYSTEMS.flatMap((system) => {
  const site = siteForCoordinate(system.coordinate, chart);
  return site ? [[system.coordinate, site]] : [];
}));

vi.mock('@/lib/sessionService', () => ({
  kickGmInstance: vi.fn(),
  kickPlayer: vi.fn(),
  assignRole: vi.fn(),
  releaseRole: vi.fn(),
  setReplacementEligibility: vi.fn(),
  assignReplacementRole: vi.fn(),
  setCapybaraEnabled: vi.fn(),
  setDioneEnabled: vi.fn(),
  setPressEnabled: vi.fn(),
  setDebriefMode: vi.fn(),
  replayTurnStartAnnouncement: vi.fn(),
  setGmControlsLocked: vi.fn(),
  advanceTurn: vi.fn(),
  startGame: vi.fn(),
  setFighterWingCount: vi.fn(),
  extendAirspaceWindow: vi.fn(),
  setWolfAttackWindow: vi.fn(),
  getWolfAttackThreatWindowOptions: vi.fn(),
  stageWolfAttackPreparation: vi.fn(),
  declareWolfAttack: vi.fn(),
  advanceWolfAttackToLongRange: vi.fn(),
  recheckWolfAttackHold: vi.fn(),
  releaseWolfRangeLock: vi.fn(),
  settleWolfBoarding: vi.fn(),
  commitWolfBoardingSpecialChoice: vi.fn(),
  getWolfBoardingSpecialChoice: vi.fn(),
  getWolfAmnestyView: vi.fn(async () => ({ type: 'wolf-amnesty-view',
    sessionId: useSessionStore.getState().session?.id ?? 's1', offer: null })),
  startWolfConsoleVisit: vi.fn(),
  resolveWolfConsoleSabotage: vi.fn(),
  setEmergencyTimerPaused: vi.fn(),
  confirmSetup: vi.fn(),
  setFacilitatorResponsibility: vi.fn(),
  setFacilitatorCensusNote: vi.fn(),
  calculateArrestPosse: vi.fn(),
  deliverWolfCultIntelligence: vi.fn(),
  authorUniversalArbourVision: vi.fn(),
  authorFacilitatorRuleCall: vi.fn(),
  setCandidatePlanCheckpoint: vi.fn(),
  transitionCrisis: vi.fn(),
  startAwayMission: vi.fn(),
  setDiseaseQuarantine: vi.fn(),
  admitVoyage33: vi.fn(),
  recordZealotryResponse: vi.fn(),
  recordCivilUnrestResolution: vi.fn(),
  applyShipCounterSteps: vi.fn(),
  scavengeDestroyedShipStores: vi.fn(),
  triggerDradisContact: vi.fn(),
}));

// Child panels that own their transport outside the facilitator feed.
vi.mock('@/lib/firestore', () => ({
  subscribeGmActionAuditDetails: vi.fn(() => vi.fn()),
  subscribeWolfAttackMemberView: vi.fn(),
  subscribeGmMissionOpportunities: vi.fn(() => vi.fn()),
  subscribeGmPdfNewsRelayAudits: vi.fn(() => vi.fn()),
  subscribeGmMissionStartSnapshots: vi.fn(() => vi.fn()),
}));

vi.mock('@/lib/vipHostService', () => ({
  attestVipHostVisit: vi.fn(),
  subscribeGmVipHostVisit: vi.fn((_sessionId: string, _cycle: number,
    onVisit: (visit: null) => void) => { onVisit(null); return vi.fn(); }),
}));

const { kickGmInstance, kickPlayer, assignRole, releaseRole, setReplacementEligibility, assignReplacementRole, setCapybaraEnabled, setDioneEnabled, setPressEnabled, setDebriefMode, setGmControlsLocked,
  replayTurnStartAnnouncement, advanceTurn, startGame, extendAirspaceWindow, setWolfAttackWindow, getWolfAttackThreatWindowOptions, stageWolfAttackPreparation, declareWolfAttack, startWolfConsoleVisit, resolveWolfConsoleSabotage, setEmergencyTimerPaused, calculateArrestPosse,
  advanceWolfAttackToLongRange, recheckWolfAttackHold, releaseWolfRangeLock, settleWolfBoarding,
  confirmSetup, setFacilitatorResponsibility, setFacilitatorCensusNote, deliverWolfCultIntelligence, authorUniversalArbourVision, authorFacilitatorRuleCall, setCandidatePlanCheckpoint, transitionCrisis, setDiseaseQuarantine, admitVoyage33, recordZealotryResponse, recordCivilUnrestResolution, applyShipCounterSteps, scavengeDestroyedShipStores, triggerDradisContact,
  setFighterWingCount } =
  await import('@/lib/sessionService');
const { subscribeWolfAttackMemberView } = await import('@/lib/firestore');

// The console renders with a real facilitator feed whose listeners are these fakes.
type Listeners = FacilitatorFeedListeners;
const subscribeConnectedPlayers = vi.fn<Listeners['subscribeConnectedPlayers']>();
const subscribeSessionPlayers = vi.fn<Listeners['subscribeSessionPlayers']>();
const subscribeReplacementEligibility = vi.fn<Listeners['subscribeReplacementEligibility']>();
const subscribeGmInstances = vi.fn<Listeners['subscribeGmInstances']>();
const subscribeGmWolfAttackWindow = vi.fn<Listeners['subscribeGmWolfAttackWindow']>();
const subscribeGmWolfAttackPreparation = vi.fn<Listeners['subscribeGmWolfAttackPreparation']>();
const subscribeGmWolfAttackState = vi.fn<Listeners['subscribeGmWolfAttackState']>();
const subscribeGmWolfAssignment = vi.fn<Listeners['subscribeGmWolfAssignment']>();
const subscribeGmWolfActionReceipt = vi.fn<Listeners['subscribeGmWolfActionReceipt']>();
const subscribeGmWolfSuspicionHistory = vi.fn<Listeners['subscribeGmWolfSuspicionHistory']>();
const subscribeGmWolfClueDisclosure = vi.fn<Listeners['subscribeGmWolfClueDisclosure']>();
const subscribeGmWolfCultIntelligence = vi.fn<Listeners['subscribeGmWolfCultIntelligence']>();
const subscribeGmArbourVision = vi.fn<Listeners['subscribeGmArbourVision']>();
const subscribeGmFacilitatorRuleCall = vi.fn<Listeners['subscribeGmFacilitatorRuleCall']>();
const subscribeGmCrisisState = vi.fn<Listeners['subscribeGmCrisisState']>();
const subscribeGmApproachingVesselResponse = vi.fn<Listeners['subscribeGmApproachingVesselResponse']>(() => vi.fn());
const subscribeGmZealotryResponse = vi.fn<Listeners['subscribeGmZealotryResponse']>();
const subscribeGmCivilUnrestResolution = vi.fn<Listeners['subscribeGmCivilUnrestResolution']>();
const subscribeGmArrestPosseCalculation = vi.fn<Listeners['subscribeGmArrestPosseCalculation']>();
const subscribeGmArrestCase = vi.fn<Listeners['subscribeGmArrestCase']>(() => vi.fn());
const subscribeSessionEvents = vi.fn<Listeners['subscribeSessionEvents']>();
const subscribeDamageDraws = vi.fn<Listeners['subscribeDamageDraws']>();
const fakeFacilitatorFeedListeners: Listeners = {
  subscribeConnectedPlayers, subscribeSessionPlayers, subscribeReplacementEligibility, subscribeGmInstances,
  subscribeGmWolfAttackWindow, subscribeGmWolfAttackPreparation, subscribeGmWolfAttackState,
  subscribeGmWolfAssignment, subscribeGmWolfActionReceipt, subscribeGmWolfSuspicionHistory,
  subscribeGmWolfClueDisclosure, subscribeGmWolfCultIntelligence, subscribeGmArbourVision,
  subscribeGmFacilitatorRuleCall, subscribeGmCrisisState, subscribeGmApproachingVesselResponse,
  subscribeGmZealotryResponse, subscribeGmCivilUnrestResolution, subscribeGmArrestPosseCalculation,
  subscribeGmArrestCase, subscribeSessionEvents, subscribeDamageDraws,
};
const loadFakeFacilitatorFeedListeners = async () => fakeFacilitatorFeedListeners;

const local = {
  id: 'local-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
  deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  responsibilities: [] as readonly ('main' | 'assistant')[],
};
const other = {
  id: 'other-1', sessionId: 's1', uid: 'u2', name: 'Tablet',
  deviceLabel: 'iPad / Safari', claimedAt: '2026-01-01T00:01:00.000Z',
  responsibilities: [] as readonly ('main' | 'assistant')[],
};
const liveCrisis: CrisisStateProjection = {
  sessionId: 's1', crisisId: 'crisis-1', state: 'draft', revision: 1,
  title: 'Relay pressure', details: 'Facilitator-only deliberation.',
};

it('mounts security-team locations only for a live, fresh GM in an active session', async () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('GM test session fixture is missing.');
  useSessionStore.getState().setSession({ ...session, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  streamInstances([local]);
  commandTransport.handle((callable) => {
    if (callable !== 'getBoardingSecurityTeamLocations') throw new Error(`No in-memory reply for ${callable}.`);
    return {
      status: 'ready', sessionId: 's1', actorUid: 'u1', gmInstanceId: 'local-1', cycle: 1,
      ships: [], shuttles: [], totals: {
        shipStoredSecurityTeams: 0, aboardDockedShuttleSecurityTeams: 0,
        boardingEligibleTotal: 0, shuttleCount: 0,
      },
    };
  });

  await act(async () => {
    renderConsole();
    // Await the real shared Suspense boundary instead of treating module load
    // scheduling under full-suite CPU contention as a one-second product gate.
    await Promise.all([
      import('@/components/SmallShipOperations'),
      import('@/components/BoardingSecurityTeamWorkspace'),
      import('@/components/GmStarmapModule'),
      import('@/components/GmScoutRevealController'),
      import('@/components/SameTableTradeBaselineWorkspace'),
    ]);
  });
  expect(screen.getByRole('region', { name: 'Security team locations' })).toBeInTheDocument();
  expect(securityLocationReads()).toHaveLength(1);
});

it('does not mount security-team locations from a cached GM session', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('GM test session fixture is missing.');
  useSessionStore.getState().setSession({ ...session, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  streamInstances([local]);

  renderConsole();
  expect(screen.queryByRole('region', { name: 'Security team locations' })).not.toBeInTheDocument();
  expect(securityLocationReads()).toEqual([]);
});

let commandTransport: InMemoryCommandTransport;
const securityLocationReads = () =>
  commandTransport.calls.filter((call) => call.callable === 'getBoardingSecurityTeamLocations');
// #541: small-ship maintenance runs through the real service on the console's
// injected transport; these read what the console sent.
const smallShipMaintenanceCommands = () =>
  commandTransport.calls.filter((call) => call.callable === 'runSmallShipMaintenance').map(({ payload }) => payload);
const lastSmallShipMaintenanceCommand = () => smallShipMaintenanceCommands().at(-1);
const maintenanceCommand = (
  smallShipId: string, action: string, expectedRevision: number, choices: Record<string, unknown>,
) => ({
  sessionId: 's1', smallShipId, action, expectedRevision, ...choices,
  requestId: expect.any(String), instanceId: 'local-1',
});

/** The in-memory server for the base Capybara cycle: it commits each maintenance step into the session. */
function serveCapybaraMaintenance() {
  commandTransport.handle((callable, payload) => {
    if (callable !== 'runSmallShipMaintenance') throw new Error(`No in-memory reply for ${callable}.`);
    const { action, expectedRevision } = payload as { action: string; expectedRevision: number };
    const choices = payload as { consoles?: string[]; productionConsoleId?: string };
    const session = useSessionStore.getState().session;
    const state = session?.smallShipStates?.['capybara-small'];
    if (!session || !state) throw new Error('Expected the fixture Capybara state.');
    const nextCycle = action === 'reactor'
      ? { ...state.cycle, step: 5, revision: expectedRevision + 1, charges: [...(choices.consoles ?? [])] }
      : { ...state.cycle, revision: expectedRevision + 1, charges: state.cycle.charges.filter((charge) => charge !== choices.productionConsoleId) };
    useSessionStore.getState().setSession({
      ...session,
      smallShipStates: { ...session.smallShipStates, 'capybara-small': { ...state, cycle: nextCycle } },
    });
    return { status: 'committed' };
  });
}

function renderConsole() {
  return render(
    <CommandClientContext.Provider value={createCommandClient(commandTransport)}>
      <MemoryRouter initialEntries={['/gm']}>
        <Routes>
          <Route
            path="/console"
            element={<><p>Role selection route</p><Link to="/gm">Return to GM console</Link></>}
          />
          <Route path="/gm" element={<GmConsole loadFacilitatorFeedListeners={loadFakeFacilitatorFeedListeners} />} />
        </Routes>
      </MemoryRouter>
    </CommandClientContext.Provider>,
  );
}

/**
 * The Setup module's own controls. A screen-wide button lookup names every
 * button on the console, about 200 of them; under full-suite load the Setup
 * tests' lookups alone outlasted their 5 s budget (#530).
 */
function setupControls() {
  return within(screen.getByRole('region', { name: 'Setup' }));
}

/** The Setup toggle, once the console has rendered its Setup region. */
async function setupToggle(): Promise<HTMLElement> {
  return within(await screen.findByRole('region', { name: 'Setup' })).getByRole('button', { name: /^setup$/i });
}

/** The one open confirmation dialog's controls. */
function confirmation() {
  return within(screen.getByRole('alertdialog'));
}

// React.lazy caches each resolved module for the whole file, so a test that
// reads the fleet-operations Suspense boundary synchronously passes only after
// an earlier test has warmed it. Resolve every lazy sibling of that boundary
// here so each small-ship test stands alone in any order or shard.
async function renderConsoleWithFleetOperations() {
  await act(async () => {
    renderConsole();
    await Promise.all([
      import('@/components/SmallShipOperations'),
      import('@/components/Voyage33MovementWorkspace'),
      import('@/components/BoardingSecurityTeamWorkspace'),
      import('@/components/GmStarmapModule'),
      import('@/components/GmScoutRevealController'),
      import('@/components/SameTableTradeBaselineWorkspace'),
    ]);
  });
}

beforeEach(() => {
  commandTransport = createInMemoryCommandTransport();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby', ownerUid: 'u1',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
      joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  // This prepared GM fixture represents verified live authority; startup/cache cases opt out explicitly.
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  vi.mocked(subscribeSessionEvents).mockImplementation((_sessionId, onEvents) => {
    onEvents([]);
    return vi.fn();
  });
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([]);
    return vi.fn();
  });
  vi.mocked(subscribeReplacementEligibility).mockImplementation((_sessionId, onEntries) => {
    onEntries([]);
    return vi.fn();
  });
  vi.mocked(subscribeDamageDraws).mockImplementation((_sessionId, onDraws) => {
    onDraws([]);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_sessionId, onWindow) => {
    onWindow(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackPreparation).mockImplementation((_sessionId, onPreparation) => {
    onPreparation(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState(null);
    return vi.fn();
  });
  vi.mocked(subscribeWolfAttackMemberView).mockImplementation((_sessionId, onView) => {
    onView(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAssignment).mockImplementation((_sessionId, onAssignment) => {
    onAssignment(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfSuspicionHistory).mockImplementation((_sessionId, onHistory) => {
    onHistory([]);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfClueDisclosure).mockImplementation((_sessionId, onDisclosure) => {
    onDisclosure(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfCultIntelligence).mockImplementation((_sessionId, onIntelligence) => {
    onIntelligence(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmArbourVision).mockImplementation((_sessionId, onVision) => {
    onVision(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmFacilitatorRuleCall).mockImplementation((_sessionId, onCall) => {
    onCall(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    onState(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmZealotryResponse).mockImplementation((_sessionId, onResponse) => {
    onResponse(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmCivilUnrestResolution).mockImplementation((_sessionId, onResolution) => {
    onResolution(null);
    return vi.fn();
  });
  vi.mocked(subscribeGmArrestPosseCalculation).mockImplementation((_sessionId, onCalculation) => {
    onCalculation(null);
    return vi.fn();
  });
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([]);
    return vi.fn();
  });
});

afterEach(() => vi.clearAllMocks());

function streamInstances(instances: readonly typeof local[]) {
  vi.mocked(subscribeGmInstances).mockImplementation((_sessionId, onInstances) => {
    onInstances(instances);
    return vi.fn();
  });
}

const productionReceipt = {
  source: 'routine-start', playerCount: 8, mode: 'base',
  rosterIds: ['admiral'], pressEligibility: { enabled: true, activeClaimCount: 0, claimed: false },
  excludedGmCount: 1, wolfCount: 1 as const, wolfRule: 'one-wolf-at-8-13',
  selectedWolfRoleIds: ['admiral'], eligibleRoleIds: ['admiral'], orderedModifiers: [],
  resultCount: 8, loyaltySource: 'automatic-default' as const, request: {},
  expectedSetupRevision: 0, committedSetupRevision: 1, actorUid: 'u1',
  serverTime: '2026-09-09T00:00:00.000Z', event: 'game-started',
};

function productionReply(status: 'committed' | 'replayed' = 'committed') {
  return {
    status, sessionId: 's1', requestId: 'start-ui', currentTurn: 1, setupRevision: 1,
    turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
    setupReceipt: productionReceipt,
  } as never;
}

it('redirects browsers without a local GM claim', () => {
  renderConsole();
  expect(screen.getByText('Role selection route')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: /gm starmap/i })).not.toBeInTheDocument();
});

it('keeps the Voyage 33-0 workspace hidden until the session has an admission projection', () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  expect(screen.queryByRole('region', { name: 'Voyage 33-0 movement workspace' })).not.toBeInTheDocument();
});

it('mounts the Voyage 33-0 movement workspace inside the admitted GM console', async () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('GM test session fixture is missing.');
  useSessionStore.getState().setSession({
    ...session,
    admittedVesselIds: ['voyage-33-0'],
    voyage33Admission: {
      type: 'voyage-admission',
      sessionId: 's1',
      id: 'voyage-33-0',
      status: 'admitted',
      crisisId: 'arrival-1',
      crisisRevision: 1,
      population: 40_000,
      unrest: 0,
      hostShipId: null,
      commitments: {
        requiresHostDocking: true,
        hostProvidesResources: true,
        maintenanceSteps: [1, 2, 3, 4],
        maxConsoleCharges: 1,
      },
    },
  } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  await act(async () => {
    renderConsole();
    // Resolve every actual sibling in the shared Suspense boundary so this
    // admission assertion is independent of earlier tests warming imports.
    await Promise.all([
      import('@/components/Voyage33MovementWorkspace'),
      import('@/components/SmallShipOperations'),
      import('@/components/BoardingSecurityTeamWorkspace'),
      import('@/components/GmStarmapModule'),
      import('@/components/GmScoutRevealController'),
      import('@/components/SameTableTradeBaselineWorkspace'),
    ]);
  });

  expect(screen.getByRole('region', { name: 'Voyage 33-0 movement workspace' })).toBeInTheDocument();
});

it('shows the held-token baseline to the GM using only the active player roster', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      {
        uid: 'player-1', sessionId: 's1', role: 'player', displayName: 'Alice',
        seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        uid: 'player-offline', sessionId: 's1', role: 'player', displayName: 'Offline',
        seatId: null, connected: false, joinedAt: '2026-01-01T00:01:00.000Z',
      },
      {
        uid: 'player-gm', sessionId: 's1', role: 'gm', displayName: 'Facilitator',
        seatId: null, connected: true, joinedAt: '2026-01-01T00:02:00.000Z',
      },
    ]);
    return vi.fn();
  });
  renderConsole();

  const baseline = await screen.findByRole('region', { name: /physical tabletop baseline/i });
  const target = within(baseline).getByRole('combobox', { name: 'Player to attest' });
  expect(await within(target).findByRole('option', { name: 'Alice' })).toHaveValue('player-1');
  expect(within(target).queryByRole('option', { name: 'Offline' })).not.toBeInTheDocument();
  expect(within(target).queryByRole('option', { name: 'Facilitator' })).not.toBeInTheDocument();
});

it('lists every GM instance and only offers to kick other instances', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  renderConsole();

  expect(await screen.findByText('Bridge laptop')).toBeInTheDocument();
  expect(screen.getByText('Tablet')).toBeInTheDocument();
  expect(screen.getByText('iPad / Safari')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /kick/i })).toHaveLength(1);
});

it('shows the facilitator-only loyalty census without exposing private card extras', () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 7,
    entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10 }],
  });
  streamInstances([local]);
  renderConsole();

  const census = screen.getByRole('region', { name: 'Private loyalty census' });
  expect(census).toHaveTextContent('Crew member 1');
  expect(census).toHaveTextContent('Wolf Agent');
  expect(census).toHaveTextContent('10');
  expect(census).not.toHaveTextContent(/brief|notes|link|proof/i);
});

it('mounts the private arrest calculator only on the verified GM console and submits no suspicion', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  vi.mocked(calculateArrestPosse).mockResolvedValue({
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
    requestId: 'arrest-1', targetUid: 'u2', defenders: 2, adjustment: 1,
    requiredPlayers: 7, censusRevision: 9,
  } as never);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Arrest posse calculator' });
  expect(panel).not.toHaveTextContent('14');
  expect(panel).not.toHaveTextContent(/suspicion/i);
  fireEvent.change(within(panel).getByLabelText('Defenders'), { target: { value: '2' } });
  await user.selectOptions(within(panel).getByLabelText('Optional adjustment'), '1');
  await user.click(within(panel).getByRole('button', { name: 'Calculate required players' }));

  await waitFor(() => expect(calculateArrestPosse).toHaveBeenCalledWith('u2', 2, 1, 0));
  expect(await within(panel).findByRole('status')).toHaveTextContent('7 players needed');
});

it('clears a successful arrest reply when the live projection is invalidated', async () => {
  const user = userEvent.setup();
  let publishCalculation: ((calculation: {
    type: 'arrest-posse-calculation'; sessionId: string; revision: number; requestId: string;
    targetUid: string; defenders: number; requiredPlayers: number; censusRevision: number;
  } | null) => void) | undefined;
  vi.mocked(subscribeGmArrestPosseCalculation).mockImplementation((_sessionId, onCalculation) => {
    publishCalculation = onCalculation;
    onCalculation(null);
    return vi.fn();
  });
  vi.mocked(calculateArrestPosse).mockResolvedValue({
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
    requestId: 'arrest-reply', targetUid: 'u2', defenders: 0,
    requiredPlayers: 7, censusRevision: 9,
  } as never);
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Arrest posse calculator' });
  await user.click(within(panel).getByRole('button', { name: 'Calculate required players' }));
  expect(await within(panel).findByRole('status')).toHaveTextContent('7 players needed');

  act(() => publishCalculation?.(null));
  expect(within(panel).queryByRole('status')).not.toBeInTheDocument();
});

it('ignores a delayed arrest reply when the live projection invalidates during the request', async () => {
  const user = userEvent.setup();
  let publishCalculation: ((calculation: {
    type: 'arrest-posse-calculation'; sessionId: string; revision: number; requestId: string;
    targetUid: string; defenders: number; requiredPlayers: number; censusRevision: number;
  } | null) => void) | undefined;
  let resolveCalculation: ((value: unknown) => void) | undefined;
  vi.mocked(subscribeGmArrestPosseCalculation).mockImplementation((_sessionId, onCalculation) => {
    publishCalculation = onCalculation;
    onCalculation(null);
    return vi.fn();
  });
  vi.mocked(calculateArrestPosse).mockImplementation(() => new Promise((resolve) => {
    resolveCalculation = resolve;
  }) as never);
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Arrest posse calculator' });
  await user.click(within(panel).getByRole('button', { name: 'Calculate required players' }));
  await waitFor(() => expect(calculateArrestPosse).toHaveBeenCalled());
  act(() => publishCalculation?.(null));
  await act(async () => {
    resolveCalculation?.({
      type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
      requestId: 'arrest-delayed', targetUid: 'u2', defenders: 0,
      requiredPlayers: 7, censusRevision: 9,
    });
  });

  expect(within(panel).queryByRole('status')).not.toBeInTheDocument();
});

it('clears the arrest count and ignores late projection callbacks after GM authority is revoked', async () => {
  let publishInstances: ((instances: readonly typeof local[]) => void) | undefined;
  let publishCalculation: ((calculation: {
    type: 'arrest-posse-calculation'; sessionId: string; revision: number; requestId: string;
    targetUid: string; defenders: number; requiredPlayers: number; censusRevision: number;
  } | null) => void) | undefined;
  const stopCalculation = vi.fn();
  vi.mocked(subscribeGmInstances).mockImplementation((_sessionId, onInstances) => {
    publishInstances = onInstances;
    onInstances([local]);
    return vi.fn();
  });
  vi.mocked(subscribeGmArrestPosseCalculation).mockImplementation((_sessionId, onCalculation) => {
    publishCalculation = onCalculation;
    onCalculation(null);
    return stopCalculation;
  });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Arrest posse calculator' });
  act(() => publishCalculation?.({
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
    requestId: 'arrest-live', targetUid: 'u2', defenders: 2,
    requiredPlayers: 8, censusRevision: 9,
  }));
  expect(within(panel).getByRole('status')).toHaveTextContent('8 players needed');

  act(() => {
    useSessionStore.getState().setIdentity(
      useSessionStore.getState().session!,
      { ...useSessionStore.getState().me!, role: 'player' },
    );
    publishCalculation?.({
      type: 'arrest-posse-calculation', sessionId: 's1', revision: 2,
      requestId: 'arrest-stale', targetUid: 'u2', defenders: 2,
      requiredPlayers: 99, censusRevision: 9,
    });
  });

  expect(stopCalculation).toHaveBeenCalled();
  expect(await screen.findByText('Role selection route')).toBeInTheDocument();
  expect(screen.queryByText('99 players needed')).not.toBeInTheDocument();
  expect(useSessionStore.getState().me?.role).toBe('player');
  // Exercise the already-revoked listener and keep the route privacy boundary.
  act(() => publishInstances?.([]));
  expect(screen.queryByRole('region', { name: 'Arrest posse calculator' })).not.toBeInTheDocument();
});

it('runs the server-timed facilitator flow for random or chosen console sabotage', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione'],
    shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
  });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 4,
    entries: [{ uid: 'wolf-player', kind: 'wolf-agent', suspicion: 1 }],
  });
  const now = Date.now();
  vi.mocked(startWolfConsoleVisit).mockResolvedValue({
    status: 'observing', type: 'wolf-console-visit', sessionId: 's1', visitId: 'visit-1',
    cycle: 2, actorUid: 'wolf-player', coverRoleId: 'dione-engineer', targetShipId: 'dione',
    startedAt: new Date(now - 20_000).toISOString(),
    eligibleAt: new Date(now - 10_000).toISOString(),
    expiresAt: new Date(now + 40_000).toISOString(),
  });
  vi.mocked(resolveWolfConsoleSabotage).mockResolvedValue({
    status: 'committed', type: 'wolf-console-sabotage', sessionId: 's1',
    requestId: 'resolve-1', visitId: 'visit-1', cycle: 2, revision: 1,
    actorUid: 'wolf-player', coverRoleId: 'dione-engineer', targetShipId: 'dione',
    targetSystemId: 'reactor', targetSystemName: 'Reactor', mode: 'chosen',
    suspicion: 5, auditId: 'wolf-console-sabotage-resolve-1',
  });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Wolf console sabotage observation' });
  expect(panel).toHaveTextContent('Start when the player reaches the ship console. The server requires 10 seconds adjacent and facilitator confirmation within 1 minute.');
  await user.selectOptions(within(panel).getByLabelText('Visited ship'), 'dione');
  await user.click(within(panel).getByRole('button', { name: 'Start 10-second observation' }));
  await waitFor(() => expect(startWolfConsoleVisit).toHaveBeenCalledWith('wolf-player', 'dione'));
  expect(panel).toHaveTextContent('ELIGIBLE');
  await user.selectOptions(within(panel).getByLabelText('Target mode'), 'chosen');
  await user.selectOptions(within(panel).getByLabelText('Chosen console'), 'reactor');
  await user.click(within(panel).getByRole('button', { name: 'Confirm console sabotage' }));
  await waitFor(() => expect(resolveWolfConsoleSabotage).toHaveBeenCalledWith(
    'visit-1', 'chosen', 'reactor',
  ));
  expect(panel).toHaveTextContent('COMMITTED // Reactor damaged // +4 suspicion');
});

it('wakes the console sabotage controls at eligibility and expiry boundaries', async () => {
  vi.useFakeTimers();
  try {
    const now = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(now);
    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione'],
      shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
    });
    useSessionStore.getState().setGmInstance(local);
    useSessionStore.getState().setGmLoyaltyCensus({
      revision: 4,
      entries: [{ uid: 'wolf-player', kind: 'wolf-agent', suspicion: 1 }],
    });
    vi.mocked(startWolfConsoleVisit).mockResolvedValue({
      status: 'observing', type: 'wolf-console-visit', sessionId: 's1', visitId: 'visit-timed',
      cycle: 2, actorUid: 'wolf-player', coverRoleId: 'dione-engineer', targetShipId: 'dione',
      startedAt: new Date(now).toISOString(),
      eligibleAt: new Date(now + 10_000).toISOString(),
      expiresAt: new Date(now + 60_000).toISOString(),
    });
    streamInstances([local]);
    renderConsole();

    const panel = screen.getByRole('region', { name: 'Wolf console sabotage observation' });
    fireEvent.change(within(panel).getByLabelText('Visited ship'), { target: { value: 'dione' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start 10-second observation' }));
    await act(async () => { await Promise.resolve(); });

    const confirm = within(panel).getByRole('button', { name: 'Confirm console sabotage' });
    expect(panel).toHaveTextContent('OBSERVING // 10 seconds remain');
    expect(confirm).toBeDisabled();

    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(panel).toHaveTextContent('ELIGIBLE');
    expect(confirm).toBeEnabled();

    await act(async () => { vi.advanceTimersByTime(50_001); });
    expect(panel).toHaveTextContent('EXPIRED');
    expect(confirm).toBeDisabled();
  } finally {
    vi.useRealTimers();
  }
});

// #617 round 3 (617-A1 extension, 0.5.99): the facilitator console's clock reads the session's
// server-time floor. The session root was last written by the server 4 s after this device's clock,
// so the observation has 6 s left, not 10; the server still decides when the visit is eligible.
it('counts the Wolf console observation from the server-time floor when this device clock runs behind', async () => {
  vi.useFakeTimers();
  try {
    const now = Date.parse('2026-01-01T00:00:00.000Z');
    vi.setSystemTime(now);
    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      updatedAt: new Date(now + 4_000).toISOString(),
      phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione'],
      shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
    });
    useSessionStore.getState().setGmInstance(local);
    useSessionStore.getState().setGmLoyaltyCensus({
      revision: 4,
      entries: [{ uid: 'wolf-player', kind: 'wolf-agent', suspicion: 1 }],
    });
    vi.mocked(startWolfConsoleVisit).mockResolvedValue({
      status: 'observing', type: 'wolf-console-visit', sessionId: 's1', visitId: 'visit-floor',
      cycle: 2, actorUid: 'wolf-player', coverRoleId: 'dione-engineer', targetShipId: 'dione',
      startedAt: new Date(now).toISOString(),
      eligibleAt: new Date(now + 10_000).toISOString(),
      expiresAt: new Date(now + 60_000).toISOString(),
    });
    streamInstances([local]);
    renderConsole();

    const panel = screen.getByRole('region', { name: 'Wolf console sabotage observation' });
    fireEvent.change(within(panel).getByLabelText('Visited ship'), { target: { value: 'dione' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start 10-second observation' }));
    await act(async () => { await Promise.resolve(); });

    expect(panel).toHaveTextContent('OBSERVING // 6 seconds remain');
    await act(async () => { vi.advanceTimersByTime(6_000); });
    expect(panel).toHaveTextContent('ELIGIBLE');
  } finally {
    vi.useRealTimers();
  }
});

it('#645: names each observed Wolf by name, role and printed loyalty card, never by uid or card id', async () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 2, activeVesselIds: ['aegis', 'dione'],
  });
  useSessionStore.getState().setGmInstance(local);
  // The facilitator holds the roster; the cult member below has left it, so reads by census row.
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'wolf-player', sessionId: 's1', role: 'player', displayName: 'Alice',
      assignedRoleId: 'dione-engineer', seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 4,
    entries: [
      { uid: 'wolf-player', kind: 'wolf-agent', suspicion: 1 },
      { uid: 'cult-gone', kind: 'wolf-cult', suspicion: 0 },
    ],
  });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Wolf console sabotage observation' });
  const actor = within(panel).getByLabelText('Observed Wolf');
  await waitFor(() => expect(within(actor).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['Alice (Dione Engineer) // Wolf Agent', 'Crew member 2 // Wolf Cult']));
  expect(actor).not.toHaveTextContent(/wolf-player|cult-gone|wolf-agent|wolf-cult/);
});

it('#645: names each automatic procedure receipt actor by name and role, or facilitator console, never by uid', async () => {
  const { subscribeGmActionAuditDetails } = await import('@/lib/firestore');
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'player-alice', sessionId: 's1', role: 'player', displayName: 'Alice',
      assignedRoleId: 'dione-engineer', seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  const detail = { revision: 2, choice: {}, result: {}, createdAt: '2026-11-14T12:00:00.000Z' };
  vi.mocked(subscribeGmActionAuditDetails).mockImplementation((_sessionId, onDetails) => {
    onDetails([
      { ...detail, requestId: 'repair-1', action: 'blacksmith-repair', actorUid: 'player-alice', resolutionSource: 'server-rules' },
      { ...detail, requestId: 'click-1', action: 'ship-unrest-adjustment', actorUid: 'u1', resolutionSource: 'facilitator' },
      { ...detail, requestId: 'repair-2', action: 'blacksmith-repair', actorUid: 'left-the-game', resolutionSource: 'server-rules' },
    ] as never);
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const receipts = await screen.findByRole('region', { name: 'Automatic procedure receipts' });
  await waitFor(() => expect(within(receipts).getByRole('article', { name: /repair-1/ }))
    .toHaveTextContent('actor Alice (Dione Engineer)'));
  expect(within(receipts).getByRole('article', { name: /click-1/ })).toHaveTextContent('actor facilitator // Bridge laptop');
  expect(within(receipts).getByRole('article', { name: /repair-2/ })).toHaveTextContent('actor another crew member');
  expect(receipts).not.toHaveTextContent(/player-alice|left-the-game|actor u1/);
});

it('shows the latest Wolf clue only in the facilitator console', async () => {
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmWolfClueDisclosure).mockImplementation((_sessionId, onDisclosure) => {
    onDisclosure({
      revision: 5,
      actorUid: 'u2',
      action: 'sabotage-supplies',
      cycle: 3,
      requestId: 'wolf-supply-1',
      oldSuspicion: 8,
      increment: 2,
      newSuspicion: 10,
      roll: 6,
      total: 16,
      clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
    });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const disclosure = await screen.findByRole('region', { name: 'Latest Wolf suspicion clue' });
  expect(disclosure).toHaveTextContent('Cycle 3');
  expect(disclosure).toHaveTextContent('Supply sabotage');
  expect(disclosure).toHaveTextContent('Suspicion 8 + 2 = 10; d6 6; total 16.');
  expect(disclosure).toHaveTextContent('Tell someone a Wolf was behind this, and add a hint about who.');
});

it('shows the complete Wolf action receipt only in the facilitator console', async () => {
  useSessionStore.getState().setGmInstance(local);
  // The facilitator holds the roster, so they read who acted by name.
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'u2', sessionId: 's1', role: 'player', displayName: 'Alice', assignedRoleId: 'dione-engineer',
      seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt({
      type: 'wolf-action-receipt',
      status: 'committed',
      action: 'sabotage-supplies',
      projectionRevision: 5,
      sessionId: 's1',
      requestId: 'wolf-supply-1',
      cycle: 3,
      actorUid: 'u2',
      actorRoleId: 'dione-engineer',
      vesselId: 'philia',
      phase: 'active',
      revision: 1,
      idempotencyKey: 'wolf-supply-1',
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      resourceId: 'food',
      destroyedAmount: 2,
      remainingAmount: 3,
      oldSuspicion: 8,
      suspicionIncrement: 2,
      newSuspicion: 10,
      roll: 6,
      total: 16,
      clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
      createdAt: '2026-09-20T20:00:00.000Z',
    });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Latest Wolf action receipt' });
  expect(receipt).toHaveTextContent('COMMITTED // Cycle 3 // revision 1');
  expect(receipt).toHaveTextContent('ActorAliceCoverDione Engineer');
  expect(receipt).toHaveTextContent('CoverDione Engineer');
  expect(receipt).toHaveTextContent('CraftF.S. Philia');
  expect(receipt).toHaveTextContent('ACTIVE');
  expect(receipt).toHaveTextContent('Projection revision5');
  expect(receipt).toHaveTextContent('Requestwolf-supply-1');
  expect(receipt).toHaveTextContent('Idempotency keywolf-supply-1');
  expect(receipt).toHaveTextContent('2 food destroyed; 3 remain');
  expect(receipt).toHaveTextContent('8 + 2 = 10');
  expect(receipt).toHaveTextContent('d6 6; total 16');
  expect(receipt).toHaveTextContent('Wolf activity with hint');
  expect(receipt).toHaveTextContent('wolf-supply-sabotage-wolf-supply-1');
  expect(receipt).toHaveTextContent('2026-09-20T20:00:00.000Z');
});

it('shows a private Wolf handler message and its suspicion receipt to the facilitator', async () => {
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt({
      type: 'wolf-action-receipt', status: 'committed', action: 'provide-intel',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-intel-1', cycle: 4,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active', revision: 2,
      idempotencyKey: 'wolf-intel-1', auditId: 'wolf-intelligence-wolf-intel-1',
      message: 'Relay quiet.', oldSuspicion: 8, suspicionIncrement: 3, newSuspicion: 11,
      roll: 1, total: 12, clueTier: 'wolf-activity',
      facilitatorInstruction: 'Tell someone a Wolf was behind this.',
      createdAt: '2026-09-20T21:00:00.000Z',
    });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Latest Wolf action receipt' });
  expect(receipt).toHaveTextContent('Intelligence dispatch');
  expect(receipt).toHaveTextContent('Handler messageRelay quiet.');
  expect(receipt).toHaveTextContent('8 + 3 = 11');
  expect(receipt).toHaveTextContent('wolf-intelligence-wolf-intel-1');
  expect(receipt).not.toHaveTextContent(/destroyed|remain/i);
});

it('shows homing-beacon pressure as eligible only after the next cycle starts', async () => {
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt({
      type: 'wolf-action-receipt', status: 'committed', action: 'homing-beacon',
      projectionRevision: 7, sessionId: 's1', requestId: 'wolf-beacon-1', cycle: 4,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active', revision: 3,
      idempotencyKey: 'wolf-beacon-1', auditId: 'wolf-homing-beacon-wolf-beacon-1',
      groupId: 'fleet-1', coordinate: '5143', dueCycle: 5,
      arrivalTiming: 'after-cycle-start', oldSuspicion: 11, suspicionIncrement: 5,
      newSuspicion: 16, roll: 1, total: 17, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
    });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Latest Wolf action receipt' });
  expect(receipt).toHaveTextContent('Homing beacon');
  expect(receipt).toHaveTextContent('5143 // Part of the fleet // eligible after cycle 5 starts');
  expect(receipt).toHaveTextContent('11 + 5 = 16');
  expect(receipt).not.toHaveTextContent(/at cycle start/i);
});

it('shows durable Wolf suspicion history in the facilitator console', async () => {
  useSessionStore.getState().setGmInstance(local);
  // The facilitator holds the roster, so they read who acted by name.
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'u2', sessionId: 's1', role: 'player', displayName: 'Alice', assignedRoleId: 'dione-engineer',
      seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfSuspicionHistory).mockImplementation((_sessionId, onHistory) => {
    onHistory([{
      type: 'wolf-suspicion-history', status: 'committed',
      action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
      sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3,
      actorUid: 'u2', actorRoleId: 'dione-engineer',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      disclosure: 'Tell someone a Wolf was behind this, and add a hint about who.',
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      createdAt: '2026-09-20T20:00:00.000Z',
    }]);
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const history = await screen.findByRole('region', { name: 'Private Wolf suspicion history' });
  expect(history).toHaveTextContent('Cycle 3 // Alice // Dione Engineer');
  expect(history).toHaveTextContent('8 + 2 = 10; d6 6; total 16; Wolf activity with hint.');
  expect(history).toHaveTextContent('Tell someone a Wolf was behind this, and add a hint about who.');
  expect(history).toHaveTextContent('wolf-supply-sabotage // wolf-supply-1 // wolf-supply-sabotage-wolf-supply-1 // 2026-09-20T20:00:00.000Z');
});

// #645 round 3: the history line uses " // ", so a printed role that carries it reads with a comma.
it('names a base small-ship Capybara Captain in the Wolf suspicion history without repeating the separator', async () => {
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmWolfSuspicionHistory).mockImplementation((_sessionId, onHistory) => {
    onHistory([{
      type: 'wolf-suspicion-history', status: 'committed',
      action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
      sessionId: 's1', requestId: 'wolf-supply-2', cycle: 4,
      actorUid: 'u2', actorRoleId: 'capybara-small-captain',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      disclosure: 'Facilitator disclosure.',
      auditId: 'wolf-supply-sabotage-wolf-supply-2',
      createdAt: '2026-09-20T20:00:00.000Z',
    }]);
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const history = await screen.findByRole('region', { name: 'Private Wolf suspicion history' });
  expect(history).toHaveTextContent(/^Wolf suspicion \/\/ private historyCycle 4 \/\/ .+ \/\/ Capybara Captain, base small ship8 \+ 2/);
});

it('renders and saves facilitator notes and hydrates the hidden Wolf assignment', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 7,
    entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10, note: 'Watch the transfer window' }],
  });
  vi.mocked(setFacilitatorCensusNote).mockResolvedValue('applied');
  vi.mocked(subscribeGmWolfAssignment).mockImplementation((_sessionId, onAssignment) => {
    onAssignment({ roleIds: ['admiral'] });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const census = await screen.findByRole('region', { name: 'Private loyalty census' });
  expect(within(census).getByLabelText('Facilitator note for Crew member 1')).toHaveValue('Watch the transfer window');
  await user.click(within(census).getByRole('button', { name: 'Save note' }));
  expect(setFacilitatorCensusNote).toHaveBeenCalledWith('u2', 'Watch the transfer window');
  expect(await screen.findByRole('region', { name: 'Private Wolf assignment' })).toHaveTextContent('Admiral');
});

it('makes the facilitator-authored Wolf Cult delivery reachable from the GM console', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 7,
    entries: [
      { uid: 'u2', kind: 'wolf-cult', suspicion: 15 },
      { uid: 'u3', kind: 'wolf-agent', suspicion: 0 },
    ],
  });
  vi.mocked(deliverWolfCultIntelligence).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();

  const delivery = await screen.findByRole('region', { name: /Wolf Cult intelligence delivery/i });
  await user.type(within(delivery).getByLabelText('Active Wolf fortress coordinate'), '4454');
  await user.type(within(delivery).getByLabelText('Abandoned supplies coordinate'), '1964');
  await user.type(within(delivery).getByLabelText('Code word'), 'NIGHTFALL');
  await user.click(within(delivery).getByRole('button', { name: /deliver private Wolf intel/i }));

  await waitFor(() => expect(deliverWolfCultIntelligence).toHaveBeenCalledWith(
    '4454', '1964', 'u3', 'NIGHTFALL',
  ));
  expect(delivery).toHaveTextContent(/WOLF INTEL DELIVERED/i);
});

// #645 S3 and N6: the facilitator re-sends after a re-role or mutiny, so the form shows what was
// delivered, by name and role rather than uid, and starts from those facts.
function seedDeliveredWolfCultIntel(): void {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({ revision: 7, entries: [
    { uid: 'u2', kind: 'wolf-cult', suspicion: 15 }, { uid: 'u3', kind: 'wolf-agent', suspicion: 0 },
  ] });
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      { uid: 'u2', sessionId: 's1', role: 'player', displayName: 'Ari', assignedRoleId: 'dione-engineer',
        seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never,
      { uid: 'u3', sessionId: 's1', role: 'player', displayName: 'Bea', assignedRoleId: 'icebreaker-miner',
        seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never,
    ]);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfCultIntelligence).mockImplementation((_sessionId, onIntelligence) => {
    onIntelligence({ sessionId: 's1', recipientUid: 'u2', revision: 4, fortressCoordinate: '4454',
      suppliesCoordinate: '1964', agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL' } as never);
    return vi.fn();
  });
}

it('shows the delivered Wolf Cult facts to the facilitator by name and role, never by uid (#645)', async () => {
  seedDeliveredWolfCultIntel();
  streamInstances([local]);
  renderConsole();

  const delivery = await screen.findByRole('region', { name: /Wolf Cult intelligence delivery/i });
  const delivered = await within(delivery).findByRole('group', { name: 'Delivered Wolf intel' });
  expect(delivered).toHaveTextContent('Active Wolf fortress // 4454');
  expect(delivered).toHaveTextContent('Abandoned supplies // 1964');
  // Review R2-N4: the facilitator's projection holds no name, so this line names the agent from today's roster
  // and says so; the leader's card keeps the name and role as delivered.
  expect(delivered).toHaveTextContent('Other Wolf agent, as named now // Bea (Icebreaker Miner)');
  expect(delivered).toHaveTextContent('Code word // NIGHTFALL');
  expect(within(delivery).getByRole('option', { name: 'Bea (Icebreaker Miner)' })).toHaveValue('u3');
  expect(within(delivery).getByRole('status')).toHaveTextContent(
    'Current delivery // revision 4 // Ari (Dione Engineer)');
  expect(delivery).not.toHaveTextContent(/\bu[23]\b/);
});

it('starts the Wolf Cult form from the delivered facts, so a re-send repeats them (#645)', async () => {
  const user = userEvent.setup();
  seedDeliveredWolfCultIntel();
  vi.mocked(deliverWolfCultIntelligence).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();

  const delivery = await screen.findByRole('region', { name: /Wolf Cult intelligence delivery/i });
  await waitFor(() => expect(within(delivery).getByLabelText('Code word')).toHaveValue('NIGHTFALL'));
  expect(within(delivery).getByLabelText('Active Wolf fortress coordinate')).toHaveValue('4454');
  expect(within(delivery).getByLabelText('Abandoned supplies coordinate')).toHaveValue('1964');
  expect(within(delivery).getByLabelText('Other Wolf agent')).toHaveValue('u3');
  await user.click(within(delivery).getByRole('button', { name: /deliver private Wolf intel/i }));

  await waitFor(() => expect(deliverWolfCultIntelligence).toHaveBeenCalledWith('4454', '1964', 'u3', 'NIGHTFALL'));
});

// Review R2-S1, R2-N1 (adapted from the reviewer's R2-C, R2-D1 and R2-D2): another facilitator device may
// deliver newer facts, and a send's reply and its new revision may arrive in either order.
let cultIntelListener: ((value: never) => void) | undefined;
const cultIntelRevision = (revision: number, extra: Record<string, unknown> = {}) => ({ sessionId: 's1',
  recipientUid: 'u2', revision, fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid: 'u3',
  codeWord: 'NIGHTFALL', label: 'WOLF INTEL', ...extra });
const pushCultIntel = (value: unknown) => act(() => { cultIntelListener!(value as never); });

async function openPrefilledWolfCultForm() {
  seedDeliveredWolfCultIntel();
  vi.mocked(subscribeGmWolfCultIntelligence).mockImplementation((_sessionId, onIntelligence) => {
    cultIntelListener = onIntelligence as never;
    onIntelligence(cultIntelRevision(4) as never);
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();
  const delivery = await screen.findByRole('region', { name: /Wolf Cult intelligence delivery/i });
  await waitFor(() => expect(within(delivery).getByLabelText('Code word')).toHaveValue('NIGHTFALL'));
  return delivery;
}

it('moves the fields it filled to a newer delivery from another device, and keeps what the facilitator typed (#645)', async () => {
  const user = userEvent.setup();
  vi.mocked(deliverWolfCultIntelligence).mockResolvedValue('applied');
  const delivery = await openPrefilledWolfCultForm();
  await user.clear(within(delivery).getByLabelText('Abandoned supplies coordinate'));
  await user.type(within(delivery).getByLabelText('Abandoned supplies coordinate'), '7777');

  pushCultIntel(cultIntelRevision(5, { fortressCoordinate: '2222', suppliesCoordinate: '3333', codeWord: 'EMBER' }));

  expect(within(delivery).getByLabelText('Active Wolf fortress coordinate')).toHaveValue('2222');
  expect(within(delivery).getByLabelText('Abandoned supplies coordinate')).toHaveValue('7777');
  expect(within(delivery).getByLabelText('Code word')).toHaveValue('EMBER');
  await user.click(within(delivery).getByRole('button', { name: /deliver private Wolf intel/i }));
  await waitFor(() => expect(deliverWolfCultIntelligence).toHaveBeenCalledWith('2222', '7777', 'u3', 'EMBER'));
});

it.each([
  ['the new revision arrives before the reply', true],
  ['the reply arrives before the new revision', false],
] as const)('holds the delivered code word after a send when %s (#645)', async (_label, revisionFirst) => {
  const user = userEvent.setup();
  vi.mocked(deliverWolfCultIntelligence).mockImplementation(async () => {
    if (revisionFirst) cultIntelListener!(cultIntelRevision(5) as never);
    return 'applied';
  });
  const delivery = await openPrefilledWolfCultForm();
  await user.click(within(delivery).getByRole('button', { name: /deliver private Wolf intel/i }));
  await waitFor(() => expect(delivery).toHaveTextContent(/WOLF INTEL DELIVERED/i));
  expect(within(delivery).getByLabelText('Code word')).toHaveValue('NIGHTFALL');
  if (!revisionFirst) pushCultIntel(cultIntelRevision(5));
  expect(within(delivery).getByLabelText('Code word')).toHaveValue('NIGHTFALL');
  expect(within(delivery).getByLabelText('Active Wolf fortress coordinate')).toHaveValue('4454');
});

it('authorizes a labeled private Universal Arbour call from the GM console', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 7,
    entries: [{ uid: 'u2', kind: 'universal-arbour', suspicion: 10 }],
  });
  vi.mocked(authorUniversalArbourVision).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Universal Arbour facilitator call' });
  await user.selectOptions(within(panel).getByLabelText('Call type'), 'danger');
  await user.type(within(panel).getByLabelText('Facilitator call'), 'There is danger at the relay.');
  await user.click(within(panel).getByRole('button', { name: 'Publish private call' }));
  expect(authorUniversalArbourVision).toHaveBeenCalledWith(
    'u2', 'danger', 'There is danger at the relay.',
  );
  expect(await within(panel).findByRole('status')).toHaveTextContent(/facilitator call applied/i);
});

it('records a durable facilitator rule call for a selected player', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(authorFacilitatorRuleCall).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator rule call' });
  expect(panel).toHaveTextContent('Record a durable ruling when the session needs an ambiguity resolved.');
  await user.click(within(panel).getByLabelText('Question or ambiguity'));
  await user.paste('Does docking happen first?');
  await user.click(within(panel).getByLabelText('Source or reference'));
  await user.paste('Facilitator reference');
  await user.click(within(panel).getByLabelText('Decision'));
  await user.paste('Use the printed docking state.');
  await user.selectOptions(within(panel).getByLabelText('Audience'), 'selected-player');
  expect(within(panel).getByLabelText('Recipient')).toBeVisible();
  await user.selectOptions(within(panel).getByLabelText('Audience'), 'gm-only');
  await user.click(within(panel).getByRole('button', { name: 'Record rule call' }));
  expect(authorFacilitatorRuleCall).toHaveBeenCalledWith({
    ambiguity: 'Does docking happen first?',
    source: 'Facilitator reference',
    decision: 'Use the printed docking state.',
    audience: 'gm-only',
  });
  expect(await within(panel).findByRole('status')).toHaveTextContent(/rule call applied/i);
});

// #620 (from #616): an expired queued facilitator text command returns its text
// to the facilitator's own form; nothing is sent until the facilitator sends it again.
const facilitatorDraft = (scope: string) => ({ kind: 'facilitator-text-draft', sessionId: 's1', uid: 'u1', scope });

it('refills the census note form from an expired queued census note, without sending it (#620)', async () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({ revision: 7, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10 }] });
  writeSessionDraft(facilitatorDraft('census-note:u2'), { note: 'Watch the transfer window' });
  streamInstances([local]);
  renderConsole();

  const census = await screen.findByRole('region', { name: 'Private loyalty census' });
  await waitFor(() => expect(within(census).getByLabelText('Facilitator note for Crew member 1')).toHaveValue('Watch the transfer window'));
  expect(readSessionDraft(facilitatorDraft('census-note:u2'), (value) => value)).toBeNull();
  expect(setFacilitatorCensusNote).not.toHaveBeenCalled();
});

it('refills the rule call form from an expired queued rule call, without sending it (#620)', async () => {
  useSessionStore.getState().setGmInstance(local);
  writeSessionDraft(facilitatorDraft('rule-call'), { ambiguity: 'Does docking happen first?',
    source: 'Facilitator reference', decision: 'Use the printed docking state.', audience: 'selected-player',
    recipientUid: 'u2' });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator rule call' });
  await waitFor(() => expect(within(panel).getByLabelText('Decision')).toHaveValue('Use the printed docking state.'));
  expect(within(panel).getByLabelText('Question or ambiguity')).toHaveValue('Does docking happen first?');
  expect(within(panel).getByLabelText('Source or reference')).toHaveValue('Facilitator reference');
  expect(within(panel).getByLabelText('Audience')).toHaveValue('selected-player');
  expect(readSessionDraft(facilitatorDraft('rule-call'), (value) => value)).toBeNull();
  expect(authorFacilitatorRuleCall).not.toHaveBeenCalled();
});

it('refills the Wolf Cult intelligence form from an expired queued delivery, without sending it (#620)', async () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({ revision: 7, entries: [
    { uid: 'u2', kind: 'wolf-cult', suspicion: 15 }, { uid: 'u3', kind: 'wolf-agent', suspicion: 0 },
  ] });
  writeSessionDraft(facilitatorDraft('wolf-cult-intelligence'), { fortressCoordinate: '4454',
    suppliesCoordinate: '1964', agentUid: 'u3', codeWord: 'NIGHTFALL' });
  streamInstances([local]);
  renderConsole();

  const delivery = await screen.findByRole('region', { name: /Wolf Cult intelligence delivery/i });
  await waitFor(() => expect(within(delivery).getByLabelText('Code word')).toHaveValue('NIGHTFALL'));
  expect(within(delivery).getByLabelText('Active Wolf fortress coordinate')).toHaveValue('4454');
  expect(within(delivery).getByLabelText('Abandoned supplies coordinate')).toHaveValue('1964');
  expect(readSessionDraft(facilitatorDraft('wolf-cult-intelligence'), (value) => value)).toBeNull();
  expect(deliverWolfCultIntelligence).not.toHaveBeenCalled();
});

it('refills the Arbour vision form from an expired queued call, without sending it (#620)', async () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({ revision: 7, entries: [{ uid: 'u2', kind: 'universal-arbour', suspicion: 10 }] });
  writeSessionDraft(facilitatorDraft('arbour-vision'), { targetUid: 'u2', kind: 'danger', text: 'There is danger at the relay.' });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Universal Arbour facilitator call' });
  await waitFor(() => expect(within(panel).getByLabelText('Facilitator call')).toHaveValue('There is danger at the relay.'));
  expect(within(panel).getByLabelText('Call type')).toHaveValue('danger');
  expect(readSessionDraft(facilitatorDraft('arbour-vision'), (value) => value)).toBeNull();
  expect(authorUniversalArbourVision).not.toHaveBeenCalled();
});

it('records only the Cycle 6 candidate plan presence marker', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'active', currentTurn: 6,
  });
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(setCandidatePlanCheckpoint).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Cycle 6 candidate plan checkpoint' });
  await user.click(within(panel).getByRole('checkbox', { name: 'Candidate plan exists' }));
  await user.click(within(panel).getByRole('button', { name: 'Save Cycle 6 plan status' }));
  expect(setCandidatePlanCheckpoint).toHaveBeenCalledWith(true);
  expect(await within(panel).findByRole('status')).toHaveTextContent(/cycle 6 plan status applied/i);
  expect(panel).not.toHaveTextContent('hidden plan text');
});

it.each([undefined, 5, 7])('locks the candidate plan control outside Cycle 6 (%s)', async (currentTurn) => {
  const user = userEvent.setup();
  const candidateSession = { ...useSessionStore.getState().session! };
  if (currentTurn === undefined) delete candidateSession.currentTurn;
  else candidateSession.currentTurn = currentTurn;
  useSessionStore.getState().setSession({ ...candidateSession, phase: 'active' });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Cycle 6 candidate plan checkpoint' });
  expect(within(panel).getByRole('checkbox', { name: 'Candidate plan exists' })).toBeDisabled();
  expect(within(panel).getByRole('button', { name: 'Save Cycle 6 plan status' })).toBeDisabled();
  expect(panel).toHaveTextContent(`available during Cycle 6 only`);
  expect(setCandidatePlanCheckpoint).not.toHaveBeenCalled();
  await user.click(within(panel).getByRole('button', { name: 'Save Cycle 6 plan status' }));
});

it('lets the facilitator author and advance a crisis lifecycle from the GM console', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(transitionCrisis).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Crisis state machine' });
  await user.click(within(panel).getByRole('textbox', { name: 'Crisis title' }));
  await user.paste('Relay pressure');
  await user.click(within(panel).getByRole('textbox', { name: 'Crisis facilitator notes' }));
  await user.paste('Facilitator-only deliberation.');
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Crisis kind' }), 'approaching-vessel');
  expect(within(panel).getByText('Vessel reality and difficulty reasoning (private)')).toBeVisible();
  expect(within(panel).getByText(/Delivery publishes the scouting report/)).toBeVisible();
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Crisis kind' }), 'religious-zealotry');
  expect(within(panel).getByText(/Delivery publishes the movement report/)).toBeVisible();
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Crisis kind' }), 'presidential-election');
  expect(within(panel).getByText(/Delivery introduces the election decision/)).toBeVisible();
  await user.click(within(panel).getByRole('textbox', { name: 'Crisis configuration override' }));
  await user.paste('Alternate decision maker agreed at this table.');
  await user.click(within(panel).getByRole('button', { name: 'Mark draft' }));

  await waitFor(() => expect(transitionCrisis).toHaveBeenCalledWith(
    'crisis-1', 'draft', 'Relay pressure', 'Facilitator-only deliberation.',
    { crisisKind: 'presidential-election', configurationOverride: 'Alternate decision maker agreed at this table.' },
  ));
  expect(await within(panel).findByRole('status')).toHaveTextContent(/crisis transition committed/i);
});

it('exposes Voyage 33-0 admission only on an active Approaching Vessel crisis', async () => {
  const user = userEvent.setup();
  const approachingCrisis: CrisisStateProjection = {
    sessionId: 's1', crisisId: 'approach-1', state: 'resolved', revision: 3,
    title: 'Approaching vessel', details: 'Facilitator acceptance notes.', crisisKind: 'approaching-vessel',
  };
  const vesselRuling: ApproachingVesselResponse = {
    sessionId: 's1', crisisId: 'approach-1', crisisRevision: 3,
    state: 'debated', revision: 1, vesselReality: 'real',
    responseChoices: ['wait-briefly-then-leave'], coordinationActions: ['security'],
    responseInstructions: 'Wait briefly, then leave.',
    rationale: 'The table accepts the pilot beacon as genuine.', actorUid: 'u1',
  };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    onState(approachingCrisis);
    return vi.fn();
  });
  vi.mocked(subscribeGmApproachingVesselResponse).mockImplementation((_sessionId, onResponse) => {
    onResponse(vesselRuling);
    return vi.fn();
  });
  vi.mocked(admitVoyage33).mockResolvedValue('applied');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Crisis state machine' });
  const admission = within(panel).getByRole('region', { name: 'Voyage 33-0 admission' });
  expect(admission).toHaveTextContent(/40,000 survivors/i);
  expect(admission).toHaveTextContent(/host-docking and maintenance commitments/i);
  expect(within(panel).getByRole('button', { name: 'Admit Voyage 33-0' })).toBeEnabled();
  await user.click(within(panel).getByRole('button', { name: 'Admit Voyage 33-0' }));

  await waitFor(() => expect(admitVoyage33).toHaveBeenCalledWith('approach-1'));
  expect(await within(panel).findByText(/Voyage 33-0 admitted \/\/ host docking and maintenance remain pending/i)).toBeVisible();
});

it('records a private source-approved Zealotry response only at the debated stage', async () => {
  const user = userEvent.setup();
  const debatedZealotry: CrisisStateProjection = {
    sessionId: 's1', crisisId: 'zealotry-1', state: 'debated', revision: 3,
    title: 'Religious zealotry', details: 'The movement is growing.', crisisKind: 'religious-zealotry',
  };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    onState(debatedZealotry);
    return vi.fn();
  });
  vi.mocked(recordZealotryResponse).mockResolvedValue('applied');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  await screen.findByRole('region', { name: 'Crisis state machine' });
  act(() => useSessionStore.getState().setGmCrisisState(debatedZealotry));
  const panel = await screen.findByRole('region', { name: 'Private Religious Zealotry response' });
  await user.click(within(panel).getByRole('checkbox', { name: 'Pressure' }));
  await user.click(within(panel).getByRole('checkbox', { name: 'Investigate' }));
  await user.type(within(panel).getByRole('textbox', { name: 'Custom Religious Zealotry response' }), 'Keep it informal.');
  await user.type(within(panel).getByRole('textbox', { name: 'Private Religious Zealotry rationale' }), 'No automatic suspicion change.');
  await user.click(within(panel).getByRole('button', { name: 'Record private response' }));

  await waitFor(() => expect(recordZealotryResponse).toHaveBeenCalledWith(
    ['pressure', 'investigate'], 'Keep it informal.', 'No automatic suspicion change.',
  ));
  expect(await within(panel).findByRole('status')).toHaveTextContent(/recorded privately.*publication and law handling remain separate/i);
});

it('clears a prior Zealotry response when a later crisis arrives and ignores late hydration', async () => {
  const user = userEvent.setup();
  const crisisA: CrisisStateProjection = {
    sessionId: 's1', crisisId: 'zealotry-a', state: 'debated', revision: 3,
    title: 'Religious zealotry A', details: 'First crisis notes.', crisisKind: 'religious-zealotry',
  };
  const crisisB: CrisisStateProjection = {
    ...crisisA, crisisId: 'zealotry-b', revision: 9,
    title: 'Religious zealotry B', details: 'Second crisis notes.',
  };
  const responseA: ZealotryResponse = {
    sessionId: 's1', crisisId: 'zealotry-a', crisisRevision: 3, state: 'debated', revision: 1,
    actions: ['pressure', 'investigate'], rationale: 'Keep this private to crisis A.',
    loyaltyCensusRevision: null,
  };
  let publishCrisis: ((state: CrisisStateProjection | null) => void) | undefined;
  let publishResponse: ((response: ZealotryResponse | null) => void) | undefined;
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    publishCrisis = onState;
    onState(crisisA);
    return vi.fn();
  });
  vi.mocked(subscribeGmZealotryResponse).mockImplementation((_sessionId, onResponse) => {
    publishResponse = onResponse;
    onResponse(responseA);
    return vi.fn();
  });
  useSessionStore.getState().setGmCrisisState(crisisA);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Private Religious Zealotry response' });
  expect(within(panel).getByRole('checkbox', { name: 'Pressure' })).toBeChecked();
  expect(within(panel).getByRole('textbox', { name: 'Private Religious Zealotry rationale' })).toHaveValue(responseA.rationale);

  act(() => publishCrisis?.(crisisB));
  expect(within(panel).getByRole('checkbox', { name: 'Pressure' })).not.toBeChecked();
  expect(within(panel).getByRole('checkbox', { name: 'Investigate' })).not.toBeChecked();
  expect(within(panel).getByRole('textbox', { name: 'Custom Religious Zealotry response' })).toHaveValue('');
  expect(within(panel).getByRole('textbox', { name: 'Private Religious Zealotry rationale' })).toHaveValue('');
  expect(panel).toHaveTextContent(/no private response recorded/i);

  act(() => publishResponse?.(responseA));
  expect(within(panel).getByRole('checkbox', { name: 'Pressure' })).not.toBeChecked();
  expect(within(panel).getByRole('textbox', { name: 'Private Religious Zealotry rationale' })).toHaveValue('');
  expect(recordZealotryResponse).not.toHaveBeenCalled();
  await user.click(within(panel).getByRole('checkbox', { name: 'Leave' }));
  expect(recordZealotryResponse).not.toHaveBeenCalled();
});

it('records a facilitator-attributed Civil Unrest response with grievance links and resets stale crisis hydration', async () => {
  const user = userEvent.setup();
  const crisisA: CrisisStateProjection = {
    sessionId: 's1', crisisId: 'unrest-a', state: 'debated', revision: 3,
    title: 'Civil Unrest A', details: 'Team grievances.', crisisKind: 'civil-unrest',
  };
  const crisisB: CrisisStateProjection = { ...crisisA, crisisId: 'unrest-b', revision: 4, title: 'Civil Unrest B' };
  const responseA: CivilUnrestResolution = {
    sessionId: 's1', crisisId: 'unrest-a', crisisRevision: 3, state: 'debated', revision: 1,
    presidentResponse: 'Facilitator-recorded response A', consequence: 'No automatic change A', rationale: 'Private rationale A',
    grievanceRevisions: [
      { shipId: 'dione', revision: 2 }, { shipId: 'icebreaker', revision: null },
      { shipId: 'shepherd', revision: null }, { shipId: 'quellon', revision: null }, { shipId: 'refinery-124', revision: null },
    ], recordedBy: 'facilitator', actorUid: 'u1', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  let publishCrisis: ((state: CrisisStateProjection | null) => void) | undefined;
  let publishResolution: ((resolution: CivilUnrestResolution | null) => void) | undefined;
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    publishCrisis = onState;
    onState(crisisA);
    return vi.fn();
  });
  vi.mocked(subscribeGmCivilUnrestResolution).mockImplementation((_sessionId, onResolution) => {
    publishResolution = onResolution;
    onResolution(responseA);
    return vi.fn();
  });
  vi.mocked(recordCivilUnrestResolution).mockResolvedValue('applied');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  const panel = await screen.findByRole('region', { name: 'Private Civil Unrest resolution' });
  expect(within(panel).getByRole('textbox', { name: 'Facilitator-recorded President response' })).toHaveValue(responseA.presidentResponse);
  expect(within(panel).getByRole('textbox', { name: 'Facilitator-recorded Civil Unrest consequence' })).toHaveValue(responseA.consequence);
  expect(panel).toHaveTextContent('Decision source // Facilitator response on behalf of the President');
  expect(within(panel).getByText('Decision actor // facilitator // Bridge laptop', { exact: true })).toBeInTheDocument();
  expect(panel).toHaveTextContent('Decision time //');
  await user.click(within(panel).getByRole('button', { name: 'Record private Civil Unrest resolution' }));
  await waitFor(() => expect(recordCivilUnrestResolution).toHaveBeenCalledWith(
    responseA.presidentResponse, responseA.consequence, responseA.rationale,
  ));
  expect(within(panel).getByRole('status')).toHaveTextContent(/recorded privately.*no fleet change or public publication/i);
  act(() => publishCrisis?.(crisisB));
  expect(within(panel).getByRole('textbox', { name: 'Facilitator-recorded President response' })).toHaveValue('');
  expect(within(panel).getByRole('textbox', { name: 'Facilitator-recorded Civil Unrest consequence' })).toHaveValue('');
  act(() => publishResolution?.(responseA));
  expect(within(panel).getByRole('textbox', { name: 'Facilitator-recorded President response' })).toHaveValue('');
  expect(recordCivilUnrestResolution).toHaveBeenCalledTimes(1);
});

it('withholds the private crisis stream until the fresh manifest confirms this instance', async () => {
  const crisisSubscribe = vi.fn();
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    crisisSubscribe();
    onState(liveCrisis);
    return vi.fn();
  });
  useSessionStore.getState().setGmCrisisState(liveCrisis);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([]);
  renderConsole();

  expect(screen.queryByText('Role selection route')).not.toBeInTheDocument();
  await waitFor(() => expect(useSessionStore.getState().gmRecoveryPending).toBe(true));
  expect(crisisSubscribe).not.toHaveBeenCalled();
  expect(useSessionStore.getState().gmInstance).toEqual(local);
  expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
  expect(useSessionStore.getState().connection).toBe('offline');
  expect(useSessionStore.getState().gmCrisisState).toBeNull();
});

it('invalidates the crisis stream when the same GM is replaced by another instance', async () => {
  let publish: ((instances: readonly typeof local[]) => void) | undefined;
  let crisisPublish: ((state: CrisisStateProjection | null) => void) | undefined;
  vi.mocked(subscribeGmInstances).mockImplementation((_sessionId, onInstances) => {
    publish = onInstances;
    onInstances([local]);
    return vi.fn();
  });
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    crisisPublish = onState;
    onState(liveCrisis);
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  renderConsole();
  await screen.findByRole('region', { name: 'Crisis state machine' });

  act(() => publish?.([{ ...local, id: 'replacement-1' }]));
  act(() => crisisPublish?.(liveCrisis));

  expect(useSessionStore.getState().gmInstance).toEqual(local);
  expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
  expect(useSessionStore.getState().connection).toBe('offline');
  expect(useSessionStore.getState().gmCrisisState).toBeNull();
  expect(screen.queryByText('Role selection route')).not.toBeInTheDocument();
});

it('clears demoted GM crisis state and ignores late listener callbacks', async () => {
  let crisisPublish: ((state: CrisisStateProjection | null) => void) | undefined;
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    crisisPublish = onState;
    onState(liveCrisis);
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  await screen.findByRole('region', { name: 'Crisis state machine' });
  expect(useSessionStore.getState().gmCrisisState).toEqual(liveCrisis);

  act(() => {
    useSessionStore.getState().setIdentity(
      useSessionStore.getState().session!,
      { ...useSessionStore.getState().me!, role: 'player' },
    );
    crisisPublish?.(liveCrisis);
  });

  expect(useSessionStore.getState().gmCrisisState).toBeNull();
  expect(await screen.findByText('Role selection route')).toBeInTheDocument();
});

it('ignores a stale crisis callable result after GM instance replacement', async () => {
  const user = userEvent.setup();
  let resolveTransition: ((value: 'applied') => void) | undefined;
  vi.mocked(transitionCrisis).mockImplementation(() => new Promise((resolve) => {
    resolveTransition = resolve;
  }));
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  const panel = await screen.findByRole('region', { name: 'Crisis state machine' });
  await user.type(within(panel).getByRole('textbox', { name: 'Crisis title' }), 'Relay pressure');
  await user.click(within(panel).getByRole('button', { name: 'Mark draft' }));
  await waitFor(() => expect(transitionCrisis).toHaveBeenCalled());

  act(() => useSessionStore.getState().setGmInstance({ ...local, id: 'replacement-1' }));
  act(() => resolveTransition?.('applied'));

  expect(useSessionStore.getState().gmCrisisState).toBeNull();
  expect(screen.queryByText(/crisis transition committed/i)).not.toBeInTheDocument();
});

it('returns to role selection', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await screen.findByText('Bridge laptop');
  await user.click(screen.getByRole('link', { name: /back to role selection/i }));

  expect(screen.getByText('Role selection route')).toBeInTheDocument();
});

it('shows the facilitator the P.D.F. news relay record and still returns to role selection', async () => {
  const user = userEvent.setup();
  const { subscribeGmPdfNewsRelayAudits } = await import('@/lib/firestore');
  vi.mocked(subscribeGmPdfNewsRelayAudits).mockImplementation((_sessionId, onAudits) => {
    onAudits([{ requestId: 'relay-1', actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 2,
      text: 'Raiders sighted near the refinery.', handedToPress: false, createdAt: '2026-11-05T20:00:00.000Z' }]);
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const record = await screen.findByRole('region', { name: 'P.D.F. news relay record' });
  expect(await within(record).findByText(/cycle 2 \/\/ P\.D\.F\. Colonel \/\/ Part of the fleet \/\/ Raiders sighted/i)).toBeVisible();
  expect(record).toHaveTextContent(/not handed to the press/i);
  await user.click(screen.getByRole('link', { name: /back to role selection/i }));
  expect(screen.getByText('Role selection route')).toBeInTheDocument();
});

it('lets the active GM reset the code of conduct checklist from the GM Console', async () => {
  const user = userEvent.setup();
  const resetEvent = vi.fn();
  acknowledgeSessionWaiver(localStorage, Date.now());
  window.addEventListener(SESSION_WAIVER_RESET_EVENT, resetEvent);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const access = await screen.findByRole('region', { name: /session access controls/i });
  const reset = within(access).getByRole('button', {
    name: /reset code of conduct checklist/i,
  });

  await user.click(reset);

  expect(localStorage.getItem(SESSION_WAIVER_STORAGE_KEY)).toBeNull();
  expect(resetEvent).toHaveBeenCalledOnce();
  window.removeEventListener(SESSION_WAIVER_RESET_EVENT, resetEvent);
});

it('keeps Cycle 0 Skip separate while routing production start through Setup', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 0 });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(advanceTurn).mockImplementation(async () => {
    const session = useSessionStore.getState().session;
    if (session) useSessionStore.getState().setSession({ ...session, currentTurn: 1 });
  });
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(within(turnControls).getByText(/Cycle 0 \/\/ ordinary production start/)).toBeInTheDocument();
  const skipButton = within(turnControls).getByRole('button', { name: /skip to cycle 1/i });
  expect(within(turnControls).queryByRole('button', { name: 'Advance to Cycle 1' })).not.toBeInTheDocument();

  await user.click(skipButton);
  expect(advanceTurn).not.toHaveBeenCalled();
  expect(skipButton).toHaveClass('cic-action-button--confirm');
  expect(skipButton).toHaveTextContent('ARE YOU SURE? // Skip to Cycle 1');
  await user.click(skipButton);

  expect(advanceTurn).toHaveBeenCalledOnce();
  expect(advanceTurn).toHaveBeenCalledWith({ skipTurnStartAnnouncement: true });
  await waitFor(() => expect(within(turnControls).getByText('Cycle 1')).toBeInTheDocument());
  expect(within(turnControls).queryByRole('button', { name: /skip to cycle 1/i }))
    .not.toBeInTheDocument();
});

it('keeps Advance and Skip available for every numbered cycle', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 2 });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(advanceTurn).mockResolvedValue(undefined);
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  const advance = within(turnControls).getByRole('button', { name: 'Advance to Cycle 3' });
  const skip = within(turnControls).getByRole('button', { name: 'Skip to Cycle 3' });
  expect(advance).toBeEnabled();
  expect(skip).toBeEnabled();

  await user.click(skip);
  expect(advanceTurn).not.toHaveBeenCalled();
  expect(within(turnControls).getByRole('button', {
    name: 'ARE YOU SURE? // Skip to Cycle 3',
  })).toBeVisible();
  await user.click(within(turnControls).getByRole('button', {
    name: 'ARE YOU SURE? // Skip to Cycle 3',
  }));

  expect(advanceTurn).toHaveBeenCalledWith({ skipTurnStartAnnouncement: true });
});

it('holds the cycle control with a reason and remedy while the fleet partition is unconfirmed (#646)', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 2 });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(advanceTurn).mockRejectedValue(Object.assign(new Error('private server text'), {
    code: 'functions/failed-precondition',
    details: { commandError: 'invalid-phase', reason: 'fleet-partition-unconfirmed' },
  }));
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(within(turnControls).queryByRole('region', { name: 'Cycle advance hold' })).not.toBeInTheDocument();
  await user.click(within(turnControls).getByRole('button', { name: 'Advance to Cycle 3' }));

  const hold = await within(turnControls).findByRole('region', { name: 'Cycle advance hold' });
  expect(within(hold).getByText('Cycle held // fleet partition unconfirmed')).toBeVisible();
  expect(within(hold).getByText('A fleet group has ships in more than one system.')).toBeVisible();
  expect(within(hold).getByText('Confirm separated fleet groups in the fleet group panel, then advance the cycle.')).toBeVisible();

  vi.mocked(advanceTurn).mockResolvedValue(undefined);
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 3 });
  await waitFor(() => expect(within(turnControls).queryByRole('region', { name: 'Cycle advance hold' })).not.toBeInTheDocument());
});

it('warns before Advance while a fleet group has ships in more than one system (#655)', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 2,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' },
    shipGalacticCoordinates: { aegis: '5143', dione: '1096', shepherd: '1096' } });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  const warning = within(turnControls).getByRole('region', { name: 'Fleet partition warning' });
  expect(within(warning).getByText('Fleet partition unconfirmed // the cycle will hold at Advance')).toBeVisible();
  expect(within(warning).getByText('A fleet group has ships in more than one system.')).toBeVisible();
  expect(within(warning).getByText('Confirm separated fleet groups in the fleet group panel, then advance the cycle.')).toBeVisible();
  expect(advanceTurn).not.toHaveBeenCalled();
});

it('shows no partition warning while every fleet group is in one system (#655)', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 2,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' },
    shipGalacticCoordinates: { aegis: '5143', dione: '5143', shepherd: '1096' },
    shipDamage: {} });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(within(turnControls).queryByRole('region', { name: 'Fleet partition warning' })).not.toBeInTheDocument();
});

it('ignores a destroyed ship left in another system when warning about the partition (#655)', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, currentTurn: 2,
    activeVesselIds: ['aegis', 'dione'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1' },
    shipGalacticCoordinates: { aegis: '5143', dione: '1096' },
    shipDamage: { dione: { damagedSystemIds: [], destroyed: true } } });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(within(turnControls).queryByRole('region', { name: 'Fleet partition warning' })).not.toBeInTheDocument();
});

it('offers local and shared replay controls for the current turn transmission', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 1,
    turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(replayTurnStartAnnouncement).mockResolvedValue(undefined);
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  const gmOnly = within(turnControls).getByRole('button', {
    name: /replay last transmission \/\/ gm only/i,
  });
  const everyone = within(turnControls).getByRole('button', {
    name: /replay last transmission \/\/ everyone/i,
  });
  expect(gmOnly).toBeEnabled();
  expect(everyone).toBeEnabled();

  await user.click(gmOnly);
  expect(replayTurnStartAnnouncement).toHaveBeenCalledWith('gm');
  await user.click(everyone);
  expect(replayTurnStartAnnouncement).toHaveBeenCalledWith('everyone');
});

it('kicks another instance and removes it from the list', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  vi.mocked(kickGmInstance).mockResolvedValue('applied');
  renderConsole();

  await user.click(await screen.findByRole('button', { name: /kick tablet/i }));

  expect(kickGmInstance).toHaveBeenCalledWith('other-1');
  await waitFor(() => expect(screen.queryByText('Tablet')).not.toBeInTheDocument());
});

it('updates when the live GM instance stream changes', async () => {
  let publish: ((instances: readonly typeof local[]) => void) | undefined;
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmInstances).mockImplementation((_sessionId, onInstances) => {
    publish = onInstances;
    onInstances([local]);
    return vi.fn();
  });
  renderConsole();
  await screen.findByText('Bridge laptop');

  act(() => publish?.([local, other]));

  expect(await screen.findByText('Tablet')).toBeInTheDocument();
});

it('revokes the local GM authority when the manifest listener fails', async () => {
  let publish: ((instances: readonly typeof local[]) => void) | undefined;
  let fail: (() => void) | undefined;
  let crisisPublish: ((state: CrisisStateProjection | null) => void) | undefined;
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    crisisPublish = onState;
    onState(liveCrisis);
    return vi.fn();
  });
  vi.mocked(subscribeGmInstances).mockImplementation((_sessionId, onInstances, onError) => {
    publish = onInstances;
    fail = onError;
    onInstances([local]);
    return vi.fn();
  });
  renderConsole();
  await screen.findByText('Bridge laptop');

  act(() => fail?.());
  act(() => crisisPublish?.(liveCrisis));
  expect(useSessionStore.getState().communicationError?.code).toBe('gm-manifest-link');
  expect(useSessionStore.getState().gmInstance).toEqual(local);
  expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
  expect(useSessionStore.getState().connection).toBe('offline');
  expect(useSessionStore.getState().gmCrisisState).toBeNull();
  expect(screen.queryByText('Role selection route')).not.toBeInTheDocument();
  act(() => publish?.([local, other]));
  expect(screen.queryByText('Tablet')).not.toBeInTheDocument();
});

it('groups connected players by command role in the GM console', async () => {
  const user = userEvent.setup();
  const stopPlayers = vi.fn();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      {
        uid: 'u1', sessionId: 's1', displayName: 'Morgan', role: 'gm', seatId: null,
        activeConsoleRoleId: null, joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: null,
        activeConsoleRoleId: 'dione-captain', joinedAt: '2026-01-01T00:01:00.000Z',
      },
      {
        uid: 'u3', sessionId: 's1', displayName: 'Bea', role: 'player', seatId: null,
        activeConsoleRoleId: 'dione-captain', joinedAt: '2026-01-01T00:02:00.000Z',
      },
      {
        uid: 'u4', sessionId: 's1', displayName: 'Cy', role: 'player', seatId: null,
        activeConsoleRoleId: null, joinedAt: '2026-01-01T00:03:00.000Z',
      },
    ]);
    return stopPlayers;
  });

  const { unmount } = renderConsole();
  const roster = await screen.findByRole('region', { name: /connected players by role/i });

  expect(within(roster).getByText('Dione // Captain')).toBeInTheDocument();
  expect(within(roster).getByText('Ari')).toBeInTheDocument();
  expect(within(roster).getByText('Bea')).toBeInTheDocument();
  expect(within(roster).getByText('GM')).toBeInTheDocument();
  expect(within(roster).getByText('Morgan')).toBeInTheDocument();
  expect(within(roster).getByText('Unassigned')).toBeInTheDocument();
  expect(within(roster).getByText('Cy')).toBeInTheDocument();

  vi.mocked(kickPlayer).mockResolvedValue('applied');
  await user.click(within(roster).getByRole('button', { name: 'Kick Ari' }));
  expect(kickPlayer).toHaveBeenCalledWith('u2');

  unmount();
  expect(stopPlayers).toHaveBeenCalledOnce();
});

it('gives the live GM an explicit replacement adjudication panel with keyboard actions', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base', smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: null, dockingRevision: 0,
        population: 1000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: 'admiral',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }]);
    return vi.fn();
  });
  vi.mocked(setReplacementEligibility).mockResolvedValue({
    status: 'committed', sessionId: 's1', targetUid: 'u2', revision: 1, setupRevision: 5,
    actorUid: 'u1', recordedAt: '2026-09-20T17:00:00.000Z',
  });
  vi.mocked(assignReplacementRole).mockResolvedValue({
    status: 'committed', sessionId: 's1', targetUid: 'u2', revision: 2,
    setupRevision: 6, replacementRoleId: 'wolf-commander',
    actorUid: 'u1', recordedAt: '2026-09-20T17:01:00.000Z',
  });
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  expect(within(panel).queryByRole('option', { name: /Gorgoneion Captain/i })).not.toBeInTheDocument();
  await user.selectOptions(within(panel).getByLabelText('Player record'), 'u2');
  const record = within(panel).getByRole('button', { name: 'Record eligibility' });
  record.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(setReplacementEligibility).toHaveBeenCalledWith('u2', 'dead', 0, 0));
  expect(within(panel).getByRole('region', { name: 'Decision attribution' })).toHaveTextContent(
    'Decision actor // facilitator // Bridge laptop',
  );
  expect(within(panel).getByRole('region', { name: 'Decision attribution' })).toHaveTextContent(
    'Decision time // 9/20/2026',
  );
  expect(within(panel).getByRole('region', { name: 'Decision attribution' }).querySelector('time')).toHaveAttribute(
    'datetime', '2026-09-20T17:00:00.000Z',
  );
  await user.click(within(panel).getByRole('button', { name: 'Assign replacement role' }));
  await waitFor(() => expect(assignReplacementRole).toHaveBeenCalledWith('u2', 'wolf-commander', 1, 5));
  expect(within(panel).getByRole('region', { name: 'Decision attribution' }).querySelector('time')).toHaveAttribute(
    'datetime', '2026-09-20T17:01:00.000Z',
  );
});

// #596 (0.6.3, the 0.6.2 risk review's R3-N1 and the 660-681 copy review's N4): the replacement panel names why the
// server refused, for the one refusal no eligibility or role choice settles: a connected player whose station record
// names a seat they do not hold. Every other refusal keeps the general line.
describe('#596 the replacement panel says why it refused', () => {
  const refuse = async (details: Record<string, unknown> | undefined) => {
    const user = userEvent.setup();
    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!, phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
      activeRoleIds: ['admiral'], expansion: 'base',
    });
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([{ uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: 'admiral',
        assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: true,
        joinedAt: '2026-01-01T00:01:00.000Z' }]);
      return vi.fn();
    });
    vi.mocked(setReplacementEligibility).mockResolvedValue({
      status: 'committed', sessionId: 's1', targetUid: 'u2', revision: 1, setupRevision: 5,
      actorUid: 'u1', recordedAt: '2026-09-20T17:00:00.000Z',
    });
    vi.mocked(assignReplacementRole).mockRejectedValue(Object.assign(new Error('refused'),
      { code: 'functions/failed-precondition', ...(details ? { details } : {}) }));
    renderConsole();
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByLabelText('Player record'), 'u2');
    await user.click(within(panel).getByRole('button', { name: 'Record eligibility' }));
    await waitFor(() => expect(setReplacementEligibility).toHaveBeenCalled());
    await user.click(within(panel).getByRole('button', { name: 'Assign replacement role' }));
    await waitFor(() => expect(assignReplacementRole).toHaveBeenCalled());
    return panel;
  };

  it('names a connected player\'s out-of-date station record and how it is repaired', async () => {
    const panel = await refuse({ commandError: 'unavailable-service', reason: 'station-pointer-stale' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari is ' +
      'connected, but their station record names a seat they no longer hold. Reloading the app repairs it; then ' +
      'assign the role again.');
    expect(panel).not.toHaveTextContent('review eligibility, role availability, and station state');
  });

  // 0.6.3 risk review B1: a kicked player record stays in the list, so the panel names the kick, not the general line.
  it('names a kicked player record, which cannot take a replacement role', async () => {
    const panel = await refuse({ commandError: 'conflict', reason: 'replacement-target-kicked' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari was ' +
      'kicked from this session, so they cannot take a replacement role. Choose another player record.');
    expect(panel).not.toHaveTextContent('review eligibility, role availability, and station state');
  });

  // 0.6.3 (#681 item 6): an unreadable escape record holds the replacement; the panel names it and its repair,
  // which sits in this same panel, and keeps lane 596's stale-station and kicked lines.
  it('names an unreadable escape record and the repair in this panel', async () => {
    const panel = await refuse({ commandError: 'malformed-input', reason: 'escape-record-unreadable' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari\'s ' +
      'escape record cannot be read. Use Repair escape record in this panel, then assign the role again.');
    expect(panel).not.toHaveTextContent('review eligibility, role availability, and station state');
  });

  it.each([
    ['no reason', undefined],
    ['another reason', { commandError: 'conflict', reason: 'ship-in-mutiny' }],
  ])('keeps the general line for a refusal with %s', async (_case, details) => {
    const panel = await refuse(details);
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent(
      'ASSIGNMENT REJECTED // review eligibility, role availability, and station state');
    expect(panel).not.toHaveTextContent('station record names a seat');
  });
});

// 0.6.3 round 4 (#681, #596): the facilitator feed empties its roster while it re-verifies authority after the
// page's live link drops (#502), and the selected player stays selected. A refusal for that player still names them
// as they were last named on the roster (the 691 render saw "Player's escape record…" in WebKit); a player with no
// name on record reads "This player", never "Player".
type RosterChange = 'empty' | 'without-target';
const refuseAfterRosterChange = async (
  details: Record<string, unknown>,
  { displayName = 'Ari', change, when, returnsRenamed }: { displayName?: string; change: RosterChange;
    when: 'before-assign' | 'during-call'; returnsRenamed?: string },
) => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base',
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const target = { uid: 'u2', sessionId: 's1', displayName, role: 'player' as const, seatId: 'admiral',
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: true, joinedAt: '2026-01-01T00:01:00.000Z' };
  const other = { ...target, uid: 'u3', displayName: 'Bo', seatId: null, assignedRoleId: null, activeConsoleRoleId: null };
  let deliverPlayers: (players: never[]) => void = () => undefined;
  const changeRoster = () => deliverPlayers((change === 'empty' ? [] : [other]) as never[]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    deliverPlayers = onPlayers as (players: never[]) => void;
    onPlayers([target, other]);
    return vi.fn();
  });
  vi.mocked(setReplacementEligibility).mockResolvedValue({
    status: 'committed', sessionId: 's1', targetUid: 'u2', revision: 1, setupRevision: 5,
    actorUid: 'u1', recordedAt: '2026-09-20T17:00:00.000Z',
  });
  vi.mocked(assignReplacementRole).mockImplementation(async () => {
    if (when === 'during-call') act(changeRoster);
    if (returnsRenamed) act(() => deliverPlayers([{ ...target, displayName: returnsRenamed }, other] as never[]));
    throw Object.assign(new Error('refused'), { code: 'functions/failed-precondition', details });
  });
  renderConsole();
  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  await user.selectOptions(within(panel).getByLabelText('Player record'), 'u2');
  await user.click(within(panel).getByRole('button', { name: 'Record eligibility' }));
  await waitFor(() => expect(setReplacementEligibility).toHaveBeenCalled());
  if (when === 'before-assign') act(changeRoster);
  await user.click(within(panel).getByRole('button', { name: 'Assign replacement role' }));
  await waitFor(() => expect(assignReplacementRole).toHaveBeenCalledWith('u2', expect.anything(), 1, 5));
  return panel;
};

describe('the escape-record refusal names the player chosen, whatever the roster shows when it arrives', () => {
  const unreadable = { commandError: 'malformed-input', reason: 'escape-record-unreadable' };
  it.each([
    ['empty', 'before-assign'], ['without-target', 'before-assign'], ['empty', 'during-call'],
  ] as const)('names them when the roster is %s %s', async (change, when) => {
    const panel = await refuseAfterRosterChange(unreadable, { change, when });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari\'s ' +
      'escape record cannot be read. Use Repair escape record in this panel, then assign the role again.');
    expect(panel).not.toHaveTextContent("Player's escape record");
  });

  // 0.6.4 (0.6.3 lane risk review R4-N2, pin): a rename made while the roster is blank reaches this console only
  // when the roster returns. The line keeps the name the facilitator chose by, as designed.
  it('names them by the name the facilitator chose by when they were renamed while the roster was blank', async () => {
    const panel = await refuseAfterRosterChange(unreadable, { change: 'empty', when: 'before-assign',
      returnsRenamed: 'Ariadne' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari\'s ' +
      'escape record cannot be read. Use Repair escape record in this panel, then assign the role again.');
    expect(panel).not.toHaveTextContent("Ariadne's escape record");
  });

  it('reads "This player" when the player has no name on record', async () => {
    const panel = await refuseAfterRosterChange(unreadable, { displayName: '', change: 'empty', when: 'before-assign' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // This ' +
      'player\'s escape record cannot be read. Use Repair escape record in this panel, then assign the role again.');
  });
});

describe('the kicked-player refusal names the player chosen, whatever the roster shows when it arrives', () => {
  const kicked = { commandError: 'conflict', reason: 'replacement-target-kicked' };
  it.each(['empty', 'without-target'] as const)('names them when the roster is %s before the assignment', async (change) => {
    const panel = await refuseAfterRosterChange(kicked, { change, when: 'before-assign' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari was ' +
      'kicked from this session, so they cannot take a replacement role. Choose another player record.');
  });

  it('reads "This player" when the player has no name on record', async () => {
    const panel = await refuseAfterRosterChange(kicked, { displayName: '', change: 'empty', when: 'before-assign' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // This ' +
      'player was kicked from this session, so they cannot take a replacement role. Choose another player record.');
  });
});

// 0.6.4 (#596 X2, release 0.6.3 security review N3): a kicked record is never eligible and never offered.
// 0.6.4 (0.6.3 lane risk review N3.2, security review N9): the panel shows one name, the one every line uses.
describe('#596 the replacement panel offers only players who can take a role, under one name', () => {
  const renderPanel = async () => {
    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!, phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
      activeRoleIds: ['admiral'], expansion: 'base',
    });
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([
        { uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: 'admiral',
          assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: true,
          joinedAt: '2026-01-01T00:01:00.000Z' },
        { uid: 'u3', sessionId: 's1', displayName: 'Kit', role: 'player', seatId: null,
          assignedRoleId: null, activeConsoleRoleId: null, connected: false, kicked: true,
          joinedAt: '2026-01-01T00:02:00.000Z' },
      ] as never[]);
      return vi.fn();
    });
    renderConsole();
    return screen.findByRole('region', { name: 'Facilitator replacement roles' });
  };

  it('shows its accessible name, Facilitator replacement roles, as its visible heading', async () => {
    const panel = await renderPanel();
    expect(within(panel).getByRole('heading', { name: 'Facilitator replacement roles' })).toBeVisible();
    expect(within(panel).queryByRole('heading', { name: 'Assign replacement role' })).toBeNull();
  });

  it('does not offer a kicked player record', async () => {
    const panel = await renderPanel();
    const select = within(panel).getByLabelText('Player record');
    expect(within(select).getByRole('option', { name: 'Ari' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: /Kit/ })).toBeNull();
    expect(panel).toHaveTextContent('1 player records');
  });

  // A player kicked after the facilitator chose them: the eligibility refusal names the kick, not GM authority.
  it('names the kick when the server refuses eligibility for a player kicked after they were chosen', async () => {
    const user = userEvent.setup();
    vi.mocked(setReplacementEligibility).mockRejectedValue(Object.assign(new Error('refused'), {
      code: 'functions/failed-precondition', details: { commandError: 'conflict', reason: 'replacement-target-kicked' },
    }));
    const panel = await renderPanel();
    await user.selectOptions(within(panel).getByLabelText('Player record'), 'u2');
    await user.click(within(panel).getByRole('button', { name: 'Record eligibility' }));
    expect(await within(panel).findByText(/ELIGIBILITY REJECTED/)).toHaveTextContent('ELIGIBILITY REJECTED // Ari ' +
      'was kicked from this session, so they cannot take a replacement role. Choose another player record.');
    expect(panel).not.toHaveTextContent('active GM authority required');
  });

  it('keeps the authority line for an eligibility refusal with no reason', async () => {
    const user = userEvent.setup();
    vi.mocked(setReplacementEligibility).mockRejectedValue(Object.assign(new Error('refused'),
      { code: 'functions/permission-denied' }));
    const panel = await renderPanel();
    await user.selectOptions(within(panel).getByLabelText('Player record'), 'u2');
    await user.click(within(panel).getByRole('button', { name: 'Record eligibility' }));
    expect(await within(panel).findByText(/ELIGIBILITY REJECTED/)).toHaveTextContent(
      'ELIGIBILITY REJECTED // active GM authority required');
  });
});

describe('the stale-station refusal names the player chosen, whatever the roster shows when it arrives', () => {
  const stale = { commandError: 'unavailable-service', reason: 'station-pointer-stale' };
  it.each(['empty', 'without-target'] as const)('names them when the roster is %s before the assignment', async (change) => {
    const panel = await refuseAfterRosterChange(stale, { change, when: 'before-assign' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // Ari is ' +
      'connected, but their station record names a seat they no longer hold. Reloading the app repairs it; then ' +
      'assign the role again.');
  });

  it('reads "This player" when the player has no name on record', async () => {
    const panel = await refuseAfterRosterChange(stale, { displayName: '', change: 'empty', when: 'before-assign' });
    expect(await within(panel).findByText(/ASSIGNMENT REJECTED/)).toHaveTextContent('ASSIGNMENT REJECTED // This ' +
      'player is connected, but their station record names a seat they no longer hold. Reloading the app repairs it; ' +
      'then assign the role again.');
  });
});

// #645 round 3: a replacement choice reads "role // ship", so the printed role reads with a comma.
it('offers the base small-ship Capybara Captain replacement without repeating the separator', async () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 1,
        population: 2_000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  const capybaraVessel = replacementRoleFor('capybara-small-captain')!.vesselName;
  expect(within(panel).getByRole('option', { name: `Capybara Captain, base small ship // ${capybaraVessel}` }))
    .toBeInTheDocument();
});

it('renders charged base Capybara production controls in the live GM console', async () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 1,
        population: 2_000, unrest: 0,
        cycle: { step: 5, revision: 5, results: { '4': 'Reactor powered up.' }, charges: ['water-reclimator', 'hydroponics'] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  await renderConsoleWithFleetOperations();

  const card = screen.getByRole('region', { name: 'Capybara small-ship operations' });
  expect(within(card).getByRole('button', { name: /Run Water Reclimator/ })).toBeEnabled();
  expect(within(card).getByRole('button', { name: /Run Hydroponics/ })).toBeEnabled();
  expect(within(card).getByRole('button', { name: 'End small-ship cycle' })).toBeEnabled();
});

it('exposes the real Additional Labour consoles in the Vulcan reactor controls', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'],
    smallShipStates: {
      vulcan: {
        id: 'vulcan', hostShipId: 'aegis', dockingRevision: 1,
        population: 15_000, unrest: 0,
        cycle: { step: 4, revision: 4, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  await renderConsoleWithFleetOperations();

  const card = screen.getByRole('region', { name: 'Vulcan small-ship operations' });
  expect(within(card).getByText('Additional Labour 1')).toBeVisible();
  expect(within(card).getByText('Additional Labour 2')).toBeVisible();
  await user.click(within(card).getByLabelText('Additional Labour 1'));
  await user.click(within(card).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(smallShipMaintenanceCommands()).toContainEqual(
    maintenanceCommand('vulcan', 'reactor', 4, { consoles: ['additional-labour-1'] }),
  ));
});

it('charges named base Capybara consoles before exposing their production actions', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 1,
        population: 2_000, unrest: 0,
        cycle: { step: 4, revision: 4, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  serveCapybaraMaintenance();
  await renderConsoleWithFleetOperations();

  const card = screen.getByRole('region', { name: 'Capybara small-ship operations' });
  await user.click(within(card).getByRole('checkbox', { name: 'Water Reclimator' }));
  await user.click(within(card).getByRole('checkbox', { name: 'Hydroponics' }));
  await user.click(within(card).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(smallShipMaintenanceCommands()).toContainEqual(
    maintenanceCommand('capybara-small', 'reactor', 4, { consoles: ['water-reclimator', 'hydroponics'] }),
  ));
  await waitFor(() => expect(within(card).getByRole('button', { name: /Run Water Reclimator/ })).toBeEnabled());

  await user.click(within(card).getByRole('button', { name: /Run Water Reclimator/ }));
  await waitFor(() => expect(lastSmallShipMaintenanceCommand()).toEqual(
    maintenanceCommand('capybara-small', 'production', 5, { productionConsoleId: 'water-reclimator' }),
  ));
});

it('charges and runs the base Capybara Fuel Processor with an explicit ore amount', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 1,
        population: 2_000, unrest: 0,
        cycle: { step: 4, revision: 4, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  serveCapybaraMaintenance();
  await renderConsoleWithFleetOperations();

  const card = screen.getByRole('region', { name: 'Capybara small-ship operations' });
  await user.click(within(card).getByRole('checkbox', { name: 'Fuel Processor' }));
  await user.click(within(card).getByRole('checkbox', { name: 'Water Reclimator' }));
  await user.click(within(card).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(smallShipMaintenanceCommands()).toContainEqual(
    maintenanceCommand('capybara-small', 'reactor', 4, { consoles: ['fuel-processor', 'water-reclimator'] }),
  ));
  await waitFor(() => expect(within(card).getByRole('button', { name: /Run Fuel Processor/ })).toBeEnabled());

  await user.selectOptions(within(card).getByRole('combobox', { name: 'Fuel Processor ore amount' }), '4');
  await user.click(within(card).getByRole('button', { name: /Run Fuel Processor/ }));
  await waitFor(() => expect(lastSmallShipMaintenanceCommand()).toEqual(
    maintenanceCommand('capybara-small', 'production', 5,
    { productionConsoleId: 'fuel-processor', productionOreAmount: 4 }),
  ));
});

it('does not advertise extra-ship replacement roles for a duplicate vessel tuple', async () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis', 'gorgoneion', 'gorgoneion'],
    activeRoleIds: ['admiral'], expansion: 'base', smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: null, dockingRevision: 0,
        population: 1000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: 'admiral',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }]);
    return vi.fn();
  });
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  expect(within(panel).queryByRole('option', { name: /Gorgoneion Captain/i })).not.toBeInTheDocument();
  expect(within(panel).getByRole('option', { name: /Wolf Commander/i })).toBeInTheDocument();
});

it('offers the Gorgoneion Captain after GM docking while preserving the core vessel roster', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
        population: 1_000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: 'admiral',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }]);
    return vi.fn();
  });
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  expect(within(panel).getByRole('option', { name: /Gorgoneion Captain/i })).toBeInTheDocument();
  expect(useSessionStore.getState().session?.activeVesselIds).toEqual(['aegis']);
});

it('offers mutiny recovery only to players with a current server eligibility revision', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active', currentTurn: 1, activeVesselIds: ['aegis'],
    activeRoleIds: ['admiral', 'aegis-engineer'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
        population: 1_000, unrest: 8,
        cycle: { step: 0, revision: 4, results: {}, charges: [] },
        mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
      },
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const captain = {
    uid: 'captain', sessionId: 's1', displayName: 'Current Captain', role: 'player' as const,
    seatId: null, assignedRoleId: 'admiral', replacementRoleId: 'gorgoneion-captain',
    replacementStatus: null, activeConsoleRoleId: null,
    connected: true,
    joinedAt: '2026-01-01T00:00:00.000Z',
  };
  const eligible = {
    uid: 'eligible', sessionId: 's1', displayName: 'Eligible Player', role: 'player' as const,
    seatId: 'aegis-engineer', assignedRoleId: 'aegis-engineer', replacementRoleId: null,
    replacementStatus: null, activeConsoleRoleId: 'aegis-engineer',
    connected: true,
    joinedAt: '2026-01-01T00:01:00.000Z',
  };
  const unconfirmed = {
    uid: 'unconfirmed', sessionId: 's1', displayName: 'Unconfirmed Player', role: 'player' as const,
    seatId: 'admiral', assignedRoleId: 'admiral', replacementRoleId: null,
    replacementStatus: null, activeConsoleRoleId: 'admiral',
    connected: true,
    joinedAt: '2026-01-01T00:02:00.000Z',
  };
  const expired = {
    uid: 'expired', sessionId: 's1', displayName: 'Expired Player', role: 'player' as const,
    seatId: 'admiral', assignedRoleId: 'admiral', replacementRoleId: null,
    replacementStatus: null, activeConsoleRoleId: 'admiral', connected: true,
    lastSeenAt: new Date(Date.now() - 45_001).toISOString(), lastSeenAtValid: true,
    joinedAt: '2026-01-01T00:03:00.000Z',
  };
  const invalidPresence = {
    uid: 'invalid-presence', sessionId: 's1', displayName: 'Invalid Presence', role: 'player' as const,
    seatId: 'admiral', assignedRoleId: 'admiral', replacementRoleId: null,
    replacementStatus: null, activeConsoleRoleId: 'admiral', connected: true,
    lastSeenAtValid: false,
    joinedAt: '2026-01-01T00:04:00.000Z',
  };
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([captain, eligible, unconfirmed]);
    return vi.fn();
  });
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([captain, eligible, unconfirmed, expired, invalidPresence]);
    return vi.fn();
  });
  vi.mocked(subscribeReplacementEligibility).mockImplementation((_sessionId, onEntries) => {
    onEntries([
      { sessionId: 's1', targetUid: 'eligible', eligible: true, reason: 'dead', revision: 4 },
      { sessionId: 's1', targetUid: 'expired', eligible: true, reason: 'dead', revision: 5 },
      { sessionId: 's1', targetUid: 'invalid-presence', eligible: true, reason: 'dead', revision: 6 },
    ]);
    return vi.fn();
  });

  renderConsole();

  const recovery = await screen.findByRole('region', { name: /Gorgoneion mutiny recovery/i });
  expect(within(recovery).getByRole('option', { name: /Eligible Player/i })).toBeInTheDocument();
  expect(within(recovery).queryByRole('option', { name: /Unconfirmed Player/i })).not.toBeInTheDocument();
  expect(within(recovery).queryByRole('option', { name: /Expired Player/i })).not.toBeInTheDocument();
  expect(within(recovery).queryByRole('option', { name: /Invalid Presence/i })).not.toBeInTheDocument();
});

it('gives the facilitator an authoritative release and reassignment path during casting', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'casting',
    currentTurn: 0,
    activeRoleIds: recommendedRoleIds(8),
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(assignRole).mockResolvedValue('applied');
  vi.mocked(releaseRole).mockResolvedValue('applied');
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      {
        uid: 'u2', sessionId: 's1', displayName: 'Ari', role: 'player', seatId: 'admiral',
        assignedRoleId: 'admiral', activeConsoleRoleId: null, joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        uid: 'u3', sessionId: 's1', displayName: 'Bea', role: 'player', seatId: null,
        assignedRoleId: null, activeConsoleRoleId: null, joinedAt: '2026-01-01T00:01:00.000Z',
      },
    ]);
    return vi.fn();
  });
  renderConsole();

  const casting = await screen.findByRole('region', { name: /facilitator casting/i });
  await user.click(within(casting).getByRole('button', { name: /release role from ari/i }));
  expect(releaseRole).toHaveBeenCalledWith('u2');

  const roleSelect = within(casting).getByRole('combobox', { name: /role for bea/i });
  await user.selectOptions(roleSelect, 'wing-commander');
  await user.click(within(casting).getByRole('button', { name: /assign role to bea/i }));
  expect(assignRole).toHaveBeenCalledWith('u3', 'wing-commander');
});

it('keeps held core seats and Press stations out of facilitator casting controls', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'casting',
    currentTurn: 0,
    activeRoleIds: recommendedRoleIds(8),
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeConnectedPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      {
        uid: 'u4', sessionId: 's1', displayName: 'Seatbound', role: 'player', seatId: 'admiral',
        assignedRoleId: null, activeConsoleRoleId: null, joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        uid: 'u5', sessionId: 's1', displayName: 'Press holder', role: 'player', seatId: null,
        assignedRoleId: null, activeConsoleRoleId: 'press-officer', joinedAt: '2026-01-01T00:01:00.000Z',
      },
    ]);
    return vi.fn();
  });
  renderConsole();

  const casting = await screen.findByRole('region', { name: /facilitator casting/i });
  expect(within(casting).getByText(/station held.*admiral.*release it before casting/i)).toBeInTheDocument();
  expect(within(casting).getByText(/press station held.*release press on that device/i)).toBeInTheDocument();
  expect(within(casting).queryByRole('button', { name: /assign role to seatbound/i })).not.toBeInTheDocument();
  expect(within(casting).queryByRole('button', { name: /assign role to press holder/i })).not.toBeInTheDocument();
  expect(assignRole).not.toHaveBeenCalled();
  expect(releaseRole).not.toHaveBeenCalled();
});

it('shows fleet DRADIS and jumps between ship perspectives', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const { container } = renderConsole();

  expect(await screen.findByRole('region', { name: /fleet dradis/i })).toBeInTheDocument();
  expect(screen.getByText(/dradis perspective.*aegis/i)).toBeInTheDocument();
  expect(screen.getByText('DRADIS perspective // AEGIS // GALACTIC COORDINATES // 0000'))
    .toBeInTheDocument();
  expect(container.querySelectorAll(
    '.gm-dradis .contact-plot__contact:not([data-ambient="true"]) .contact-plot__range',
  )).toHaveLength(0);
  const aegisScan = container.querySelector('.gm-dradis .contact-plot__rig');

  await user.click(screen.getByRole('button', { name: /view dradis from shepherd/i }));

  expect(screen.getByText(/dradis perspective.*shepherd/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /view dradis from shepherd/i }))
    .toHaveAttribute('aria-pressed', 'true');
  expect(container.querySelector('.gm-dradis .contact-plot__rig')).not.toBe(aegisScan);
});

it('keeps base setup from showing the expansion ship in GM targeting controls', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    playerCount: 8,
    expansion: 'base',
    capybaraEnabled: true,
    activeRoleIds: recommendedRoleIds(8),
    activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const dradis = await screen.findByRole('region', { name: /fleet dradis/i });
  expect(within(dradis).queryByRole('button', { name: /view dradis from capybara/i }))
    .not.toBeInTheDocument();
  const starmap = screen.getByRole('region', { name: /gm starmap/i });
  expect(within(starmap).queryByRole('option', { name: 'Capybara' })).not.toBeInTheDocument();
});

it('uses the ship-console outline treatment for compact GM DRADIS', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const { container } = renderConsole();

  const dradis = await screen.findByRole('region', { name: /fleet dradis/i });
  const viewport = container.querySelector('.gm-dradis__viewport');

  expect(viewport).toHaveClass('dradis-outline');
  expect(within(dradis).getByText('DRADIS // LOCAL PLOT')).toBeInTheDocument();
});

it('shows the 3D starmap only inside the GM console and follows the organiser chart', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    chartId: 'C', organiserSystems: ORGANISER_SYSTEMS, organiserSites: organiserSitesFor('C'),
  });
  renderConsole();

  const gmMap = await screen.findByRole('region', { name: /gm starmap/i });
  expect(within(gmMap).getByRole('region', { name: '3D starmap' })).toBeInTheDocument();
  expect(within(gmMap).getByText(/FLEET FIX \/\/ 0000/i)).toBeInTheDocument();
  expect(within(gmMap).getByText('Chart C // labelled overlay')).toBeInTheDocument();
  expect(within(gmMap).queryByRole('group', { name: 'Organiser chart' })).not.toBeInTheDocument();
  expect(within(gmMap).getAllByRole('button', { name: /system /i })).toHaveLength(22);

  expect(within(gmMap).getByRole('button', { name: /system 8378.*deep nebula/i })).toBeInTheDocument();

  await user.click(within(gmMap).getByRole('button', { name: /system 8378.*deep nebula/i }));
  expect(within(gmMap).getByRole('region', { name: /selected system readout/i }))
    .toHaveTextContent(/8378.*deep nebula.*new eden candidate/i);
});

it('reuses the shared DRADIS range-display policy for the GM plot', () => {
  const console = readFileSync('src/routes/GmConsole.tsx', 'utf8');
  const shipPlot = readFileSync('src/components/ShipPlot.tsx', 'utf8');

  expect(console).toContain('layout="gm"');
  expect(shipPlot).toMatch(/color: ship\.color,\s+combatRange: ship\.combatRange,\s+showCombatRange: ship\.showCombatRange,/);
});

it('shows live resource stock for every flagged ship', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 6 },
    },
    shipUnrest: { dione: 4 },
  });
  renderConsole();

  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  for (const shipName of [
    'AEGIS', 'Dione', 'Icebreaker', 'Capybara', 'Shepherd', 'Quellon', 'Refinery 124',
  ]) {
    const ship = within(fleet).getByRole('group', { name: `${shipName} resource controls` });
    expect(within(ship).getByRole('img', { name: `${shipName} flag` })).toBeInTheDocument();
  }
  const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
  expect(within(dione).getByRole('heading', { name: 'Census' })).toBeInTheDocument();
  expect(within(dione).getByLabelText('Strytium Fuel: 6')).toBeInTheDocument();
  expect(within(dione).getByRole('img', { name: 'Strytium Fuel icon' })).toBeInTheDocument();
  expect(within(dione).getByLabelText('Civil Unrest: 4')).toBeInTheDocument();
  expect(within(dione).getByRole('img', { name: 'Civil Unrest icon' })).toBeInTheDocument();
  expect(within(dione).getByLabelText('Survivor Population: 100000')).toBeInTheDocument();
  expect(within(dione).getByRole('button', { name: /increase survivor population/i }))
    .toBeDisabled();
  expect(within(dione).getByRole('button', { name: /increase strytium fuel/i })).toBeDisabled();
  expect(within(dione).getByRole('button', { name: /decrease survivor population/i }))
    .toBeDisabled();
  expect(within(dione).getByRole('button', { name: /increase civil unrest/i })).toBeDisabled();

  await user.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));

  expect(within(dione).getByRole('button', { name: /decrease survivor population/i }))
    .toBeEnabled();
  expect(within(dione).getByRole('button', { name: /increase civil unrest/i })).toBeEnabled();
});

it('keeps fighter counts read-only until GM write mode and sends one wing correction', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    activeVesselIds: ['aegis'],
    shipUpgrades: { aegis: [] },
    fighterWingCounts: Object.fromEntries(FIGHTER_WING_IDS.map((wingId) => [wingId, { count: 4, revision: 0 }])),
  });
  vi.mocked(setFighterWingCount).mockResolvedValue({
    status: 'committed', wingId: 'fighter-wing-alpha', count: 3, revision: 1, capacity: 4,
  });
  renderConsole();

  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const aegis = within(fleet).getByRole('group', { name: 'AEGIS resource controls' });
  const alpha = within(aegis).getByRole('listitem', { name: /fighter-wing-alpha fighter count 4/i });
  expect(within(alpha).getByRole('button', { name: /apply fighter-wing-alpha fighter count/i })).toBeDisabled();

  await user.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
  const input = within(alpha).getByRole('spinbutton', { name: /set fighter-wing-alpha fighter count/i });
  await user.clear(input);
  await user.type(input, '3');
  await user.click(within(alpha).getByRole('button', { name: /apply fighter-wing-alpha fighter count/i }));

  expect(setFighterWingCount).toHaveBeenCalledWith('fighter-wing-alpha', 3);
});

it('keeps the proposed count visible and supports an explicit retry after a stale live count', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    activeVesselIds: ['aegis'],
    shipUpgrades: { aegis: [] },
    fighterWingCounts: Object.fromEntries(FIGHTER_WING_IDS.map((wingId) => [wingId, { count: 4, revision: 0 }])),
  });

  let attempts = 0;
  vi.mocked(setFighterWingCount).mockImplementation(async (wingId, count) => {
    attempts += 1;
    const current = useSessionStore.getState().session;
    if (!current) throw new Error('Expected the test session.');
    if (attempts === 1) {
      useSessionStore.getState().setSession({
        ...current,
        shipUpgrades: { ...current.shipUpgrades, aegis: ['construction-bay'] },
        fighterWingCounts: {
          ...current.fighterWingCounts,
          [wingId]: { count: 6, revision: 2 },
        },
      });
      return { status: 'stale', wingId, count: 5, currentRevision: 1, revision: 1, capacity: 6 };
    }
    useSessionStore.getState().setSession({
      ...current,
      fighterWingCounts: {
        ...current.fighterWingCounts,
        [wingId]: { count, revision: 3 },
      },
    });
    return { status: 'committed', wingId, count, revision: 3, capacity: 6 };
  });

  renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const aegis = within(fleet).getByRole('group', { name: 'AEGIS resource controls' });
  await user.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
  let alpha = within(aegis).getByRole('listitem', { name: /fighter-wing-alpha fighter count 4/i });
  let input = within(alpha).getByRole('spinbutton', { name: /set fighter-wing-alpha fighter count/i });
  await user.clear(input);
  await user.type(input, '3');
  await user.click(within(alpha).getByRole('button', { name: /apply fighter-wing-alpha fighter count/i }));

  expect(await screen.findByText('STALE // live count 6 / 6; draft preserved. Apply again to retry.'))
    .toBeInTheDocument();
  alpha = within(aegis).getByRole('listitem', { name: /fighter-wing-alpha fighter count 6/i });
  input = within(alpha).getByRole('spinbutton', { name: /set fighter-wing-alpha fighter count/i });
  expect(input).toHaveValue(3);
  const retry = within(alpha).getByRole('button', { name: /apply fighter-wing-alpha fighter count/i });
  expect(retry).toBeEnabled();
  await user.click(retry);

  expect(await within(aegis).findByRole('listitem', { name: /fighter-wing-alpha fighter count 3/i }))
    .toBeInTheDocument();
  expect(setFighterWingCount).toHaveBeenNthCalledWith(1, 'fighter-wing-alpha', 3);
  expect(setFighterWingCount).toHaveBeenNthCalledWith(2, 'fighter-wing-alpha', 3);
  expect(screen.queryByText(/draft preserved/)).not.toBeInTheDocument();
});

it('shows the authoritative group pursuit beneath every grouped ship resource control', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 4,
    pursuitGroups: { 'fleet-1': 2 },
    shipFleetGroupIds: Object.fromEntries([
      'aegis', 'dione', 'icebreaker', 'capybara', 'shepherd', 'quellon', 'refinery-124',
    ].map((shipId) => [shipId, 'fleet-1'])),
    shipGalacticCoordinates: {
      aegis: '0000',
      dione: '5143',
      icebreaker: '6837',
      capybara: '8378',
      shepherd: '0000',
      quellon: '1096',
      'refinery-124': '0408',
    },
    pursuitDistances: {
      aegis: 0, dione: 1, icebreaker: 2, capybara: 6,
      shepherd: 0, quellon: 4, 'refinery-124': 7,
    },
    fleetRedAlert: { active: true, revision: 1 },
  });
  renderConsole();

  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const expectedTrackByShip = [
    ['AEGIS', 'Start system', '2 / 10'],
    ['Dione', '-1 pursuit distance', '2 / 10'],
    ['Icebreaker', '-2 pursuit distance', '2 / 10'],
    ['Capybara', '-6 pursuit distance', '2 / 10'],
    ['Shepherd', 'Start system', '2 / 10'],
    ['Quellon', '-4 pursuit distance', '2 / 10'],
    ['Refinery 124', '-7 pursuit distance', '2 / 10'],
  ] as const;

  for (const [shipName, distance, track] of expectedTrackByShip) {
    const ship = within(fleet).getByRole('group', { name: `${shipName} resource controls` });
    const tracker = within(ship).getByRole('region', { name: 'Pursuit tracker' });

    expect(tracker).toHaveTextContent(`Distance from Home Systems // ${distance}`);
    expect(tracker).toHaveTextContent(`Current track // ${track}`);
    expect(tracker).not.toHaveTextContent('Map depth is shared; position is ship-local.');
    expect(tracker).toHaveAttribute('data-red-alert', 'true');
    expect(tracker).toHaveTextContent('RED ALERT ACTIVE');
    expect(ship.lastElementChild).toBe(tracker);
  }
});

// #655 S2: the facilitator's tracker reads the organiser chart, so a group held in
// the Ion Nebula shows no countdown there either.
it('shows pursuit holding on a facilitator ship tracker while its whole group is in a holding system', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 4,
    pursuitGroups: { 'fleet-1': 6, 'fleet-2': 6 },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', icebreaker: 'fleet-2', capybara: 'fleet-2',
      shepherd: 'fleet-2', quellon: 'fleet-2', 'refinery-124': 'fleet-2' },
    shipGalacticCoordinates: { aegis: '1096', dione: '5143', icebreaker: '5143', capybara: '5143',
      shepherd: '5143', quellon: '5143', 'refinery-124': '5143' },
    organiserSites: { '1096': { code: 'I', name: 'Ion Nebula', candidate: false, summary: '' } },
  });
  renderConsole();

  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const aegis = within(within(fleet).getByRole('group', { name: 'AEGIS resource controls' }))
    .getByRole('region', { name: 'Pursuit tracker' });
  const dione = within(within(fleet).getByRole('group', { name: 'Dione resource controls' }))
    .getByRole('region', { name: 'Pursuit tracker' });
  expect(aegis).toHaveTextContent('WOLF PURSUIT TRACK // Holding');
  expect(dione).toHaveTextContent('WOLF PURSUIT TRACK // 2 cycles');
});

// #645 (0.5.99 round 2): the facilitator reads each ship's pursuit track by the part it belongs to.
it('names each facilitator ship tracker by its part of the fleet', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 4,
    pursuitGroups: { 'fleet-1': 6, 'fleet-2': 6 },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', icebreaker: 'fleet-2', capybara: 'fleet-2',
      shepherd: 'fleet-2', quellon: 'fleet-2', 'refinery-124': 'fleet-2' },
  });
  renderConsole();

  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const tracker = (name: string) => within(within(fleet).getByRole('group', { name: `${name} resource controls` }))
    .getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker('AEGIS')).toHaveTextContent('PURSUIT // PART WITH AEGIS');
  expect(tracker('Dione')).toHaveTextContent('PURSUIT // PART WITH DIONE');
  expect(tracker('AEGIS')).not.toHaveTextContent(/GROUP-LOCAL/);
});

it('keeps resource stores read-only until enabled and resets after leaving', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
  const writeMode = within(fleet).getByRole('button', { name: /ship numbers write mode/i });
  const increaseFuel = within(dione).getByRole('button', { name: /increase strytium fuel/i });

  expect(writeMode).toHaveAttribute('aria-pressed', 'false');
  expect(within(fleet).getByText(/ship number access.*read only/i)).toBeInTheDocument();
  expect(increaseFuel).toBeDisabled();

  await user.click(writeMode);
  expect(writeMode).toHaveAttribute('aria-pressed', 'true');
  expect(within(fleet).getByText(/ship number access.*write mode/i)).toBeInTheDocument();
  expect(increaseFuel).toBeEnabled();

  await user.click(screen.getByRole('link', { name: /back to role selection/i }));
  await user.click(screen.getByRole('link', { name: /return to gm console/i }));

  const returnedFleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  expect(within(returnedFleet).getByRole('button', { name: /ship numbers write mode/i }))
    .toHaveAttribute('aria-pressed', 'false');
  expect(within(
    within(returnedFleet).getByRole('group', { name: 'Dione resource controls' }),
  ).getByRole('button', { name: /increase strytium fuel/i })).toBeDisabled();
});

it('transfers every retained store only to a living ship in the same fleet group', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    activeVesselIds: ['aegis', 'dione', 'capybara'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', capybara: 'fleet-2' },
    shipDamage: {
      aegis: { damagedSystemIds: [], destroyed: true },
      dione: { damagedSystemIds: [], destroyed: false },
      capybara: { damagedSystemIds: [], destroyed: false },
    },
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      aegis: { ore: 2, fuel: 3, food: 0, water: 1, materials: 4, securityTeams: 1 },
    },
  });
  vi.mocked(scavengeDestroyedShipStores).mockResolvedValue({
    status: 'committed', sourceShipId: 'aegis', transfers: [], inventories: {}, revisions: {},
    actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 0, phase: 'active',
    revision: 5, idempotencyKey: 'scavenge-1', auditId: 'scavenge-scavenge-1',
  });
  renderConsole();

  const aegis = await screen.findByRole('group', { name: 'AEGIS resource controls' });
  const recipient = within(aegis).getByRole('combobox', { name: 'AEGIS store recipient' });
  expect(recipient).toHaveValue('dione');
  expect(within(recipient).getByRole('option', { name: 'Dione' })).toBeInTheDocument();
  expect(within(recipient).queryByRole('option', { name: 'Capybara' })).not.toBeInTheDocument();

  await user.click(within(aegis).getByRole('button', { name: 'Transfer all retained stores' }));
  expect(scavengeDestroyedShipStores).toHaveBeenCalledWith('aegis', {
    dione: { ore: 2, fuel: 3, water: 1, materials: 4, securityTeams: 1 },
  });
  expect(await within(aegis).findByText('All retained stores transferred and reconciled.'))
    .toBeInTheDocument();
});

it('offers no store transfer from a ship lost in the Deep Nebula and names why (#595)', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    activeVesselIds: ['aegis', 'dione'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1' },
    shipActionClosures: { aegis: { reason: 'lost-in-nebula', cycle: 2, populationLost: 9 } },
    shipDamage: {
      aegis: { damagedSystemIds: [], destroyed: true },
      dione: { damagedSystemIds: [], destroyed: false },
    },
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      aegis: { ore: 2, fuel: 3, food: 0, water: 1, materials: 4, securityTeams: 1 },
    },
  });
  renderConsole();

  const aegis = await screen.findByRole('group', { name: 'AEGIS resource controls' });
  expect(within(aegis).getByText('Lost in the Deep Nebula // Its stores were lost with it.')).toBeInTheDocument();
  expect(within(aegis).queryByRole('button', { name: 'Transfer all retained stores' })).not.toBeInTheDocument();
});

it('leaves a ship that reached New Eden out of the destroyed-ship store recipients (#595)', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    activeVesselIds: ['aegis', 'dione', 'icebreaker'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', icebreaker: 'fleet-1' },
    shipActionClosures: { dione: { reason: 'reached-new-eden', via: 'ring', cycle: 2 } },
    shipDamage: {
      aegis: { damagedSystemIds: [], destroyed: true },
      dione: { damagedSystemIds: [], destroyed: false },
      icebreaker: { damagedSystemIds: [], destroyed: false },
    },
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      aegis: { ore: 2, fuel: 3, food: 0, water: 1, materials: 4, securityTeams: 1 },
    },
  });
  renderConsole();

  const aegis = await screen.findByRole('group', { name: 'AEGIS resource controls' });
  const recipient = within(aegis).getByRole('combobox', { name: 'AEGIS store recipient' });
  expect(within(recipient).getAllByRole('option').map((option) => option.textContent)).toEqual(['Icebreaker']);
});

it('updates a GM counter immediately and sends rapid changes in one ordered batch', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 6 },
    },
  });
  renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });

  vi.useFakeTimers();
  try {
    const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
    fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
    const increaseFuel = within(dione).getByRole('button', { name: /increase strytium fuel/i });
    fireEvent.click(increaseFuel);
    fireEvent.click(increaseFuel);
    fireEvent.click(increaseFuel);

    expect(within(dione).getByLabelText('Strytium Fuel: 9, pending transmission')).toBeInTheDocument();
    expect(applyShipCounterSteps).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(250); });

    expect(applyShipCounterSteps).toHaveBeenCalledTimes(1);
    expect(applyShipCounterSteps).toHaveBeenCalledWith(
      'dione', { counter: 'resource', resourceId: 'fuel' }, [1, 1, 1],
    );
  } finally {
    vi.useRealTimers();
  }
});

// #620 (table parity C4): the facilitator may write a public note for the crew; it travels with the
// next counter ruling on that ship, and the field clears once the ruling is sent.
it('sends a written crew note with the next counter ruling on that ship, then clears it (#620)', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 6 },
    },
  });
  renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
  fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
  const note = within(dione).getByRole('textbox', { name: 'Public note for the Dione crew (optional)' });
  fireEvent.change(note, { target: { value: 'A coolant leak vented the reserve.' } });
  // #620 review-2 N7: queued only once the field exists, so a failed lookup cannot leave this
  // reply for the next test.
  vi.mocked(applyShipCounterSteps).mockResolvedValueOnce({
    amount: 5, alertRaised: false, revision: 1, idempotencyKey: 'k', auditId: 'a', actorUid: 'u1',
    actorRoleId: null, vesselId: 'dione', turn: 1, phase: 'active',
  } as never);

  vi.useFakeTimers();
  try {
    fireEvent.click(within(dione).getByRole('button', { name: /decrease strytium fuel/i }));
    await act(async () => { vi.advanceTimersByTime(250); });
  } finally {
    vi.useRealTimers();
  }

  expect(applyShipCounterSteps).toHaveBeenCalledWith(
    'dione', { counter: 'resource', resourceId: 'fuel' }, [-1], 'A coolant leak vented the reserve.',
  );
  await waitFor(() => expect(note).toHaveValue(''));
});

// #620 review-2 S1/N1/N2: the facilitator's field clears only once the crew really has the
// note. A ruling that moved nothing stores no note, and a refused send stores nothing, so the
// typed note stays for the next ruling instead of vanishing unsent.
async function sendDioneFuelRulingWithNote(reply: () => Promise<unknown>): Promise<HTMLElement> {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    shipResources: { ...INITIAL_SHIP_RESOURCES, dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 6 } },
  });
  renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
  fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
  const note = within(dione).getByRole('textbox', { name: 'Public note for the Dione crew (optional)' });
  fireEvent.change(note, { target: { value: 'A coolant leak vented the reserve.' } });
  vi.mocked(applyShipCounterSteps).mockImplementationOnce(reply as never);
  vi.useFakeTimers();
  try {
    fireEvent.click(within(dione).getByRole('button', { name: /decrease strytium fuel/i }));
    await act(async () => { vi.advanceTimersByTime(250); });
  } finally {
    vi.useRealTimers();
  }
  expect(applyShipCounterSteps).toHaveBeenCalledWith(
    'dione', { counter: 'resource', resourceId: 'fuel' }, [-1], 'A coolant leak vented the reserve.',
  );
  return note;
}

it('keeps the written crew note when the ruling sent with it moved nothing (#620)', async () => {
  const note = await sendDioneFuelRulingWithNote(async () => ({
    amount: 6, alertRaised: false, revision: 1, idempotencyKey: 'k', auditId: 'a', actorUid: 'u1',
    actorRoleId: null, vesselId: 'dione', turn: 1, phase: 'active',
  }));
  await waitFor(() => expect(note).toHaveValue('A coolant leak vented the reserve.'));
});

it('keeps the written crew note when the ruling is refused before it is sent (#620)', async () => {
  const note = await sendDioneFuelRulingWithNote(async () => {
    throw new Error('An active GM instance is required.');
  });
  await waitFor(() => expect(note).toHaveValue('A coolant leak vented the reserve.'));
});

it('shows the facilitator the note each crew is reading this cycle (#620)', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 3,
    shipCounterRulingNotes: { dione: {
      population: { counter: 'population', change: -5000, note: 'The infirmary was overrun.', cycle: 3 },
      unrest: { counter: 'unrest', change: 1, note: 'An old grievance.', cycle: 2 },
    } },
  });
  renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });
  const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
  expect(within(dione).getByRole('note', { name: 'What the Dione crew reads' }))
    .toHaveTextContent('Survivor Population −5,000 survivors — The infirmary was overrun.');
  expect(within(dione).queryByText(/An old grievance/)).not.toBeInTheDocument();
});

it('keeps stale GM counter steps for an explicit retry against the refreshed value', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    vesselActionRevisions: { dione: 0 },
    shipResources: {
      ...INITIAL_SHIP_RESOURCES,
      dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 6 },
    },
  });
  vi.mocked(applyShipCounterSteps)
    .mockImplementationOnce(async () => {
      const current = useSessionStore.getState().session;
      if (current) useSessionStore.getState().setSession({
        ...current,
        vesselActionRevisions: { ...current.vesselActionRevisions, dione: 2 },
        shipResources: {
          ...current.shipResources,
          dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 7 },
        },
      });
      return { status: 'stale', amount: 7, alertRaised: false, revision: 2, currentRevision: 2 } as never;
    })
    .mockImplementationOnce(async () => {
      const current = useSessionStore.getState().session;
      if (current) useSessionStore.getState().setSession({
        ...current,
        vesselActionRevisions: { ...current.vesselActionRevisions, dione: 3 },
        shipResources: {
          ...current.shipResources,
          dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 8 },
        },
      });
      return { amount: 8, alertRaised: false, revision: 3 } as never;
    });
  const view = renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });

  vi.useFakeTimers();
  try {
    const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
    fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
    fireEvent.click(within(dione).getByRole('button', { name: /increase strytium fuel/i }));
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(within(dione).getByLabelText('Strytium Fuel: current 7, proposed 8, stale changes ready to retry')).toBeInTheDocument();
    expect(within(dione).getByText('Current amount: 7; proposed after steps: 8')).toBeInTheDocument();
    expect(within(dione).getByRole('status')).toHaveTextContent(/counter changed while these steps were pending/i);
    expect(within(dione).getByRole('button', { name: /retry.*fuel/i })).toBeEnabled();
    expect(applyShipCounterSteps).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(applyShipCounterSteps).toHaveBeenCalledTimes(1);
    renderConsole();
    const restoredFleet = screen.getByRole('region', { name: /fleet resource controls/i });
    const restoredDione = within(restoredFleet).getByRole('group', { name: 'Dione resource controls' });
    fireEvent.click(within(restoredFleet).getByRole('button', { name: /ship numbers write mode/i }));
    expect(within(restoredDione).getByRole('button', { name: /retry.*fuel/i })).toBeEnabled();
    expect(within(restoredDione).getByRole('button', { name: /discard.*fuel/i })).toBeEnabled();

    fireEvent.click(within(restoredDione).getByRole('button', { name: /retry.*fuel/i }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(applyShipCounterSteps).toHaveBeenCalledTimes(2);
    expect(applyShipCounterSteps).toHaveBeenLastCalledWith(
      'dione', { counter: 'resource', resourceId: 'fuel' }, [1],
    );
    expect(within(restoredDione).getByLabelText('Strytium Fuel: 8')).toBeInTheDocument();
    expect(within(restoredDione).queryByRole('button', { name: /retry.*fuel/i })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
    vi.mocked(applyShipCounterSteps).mockReset();
  }
});

it('keeps stale counter input when an alert blocks retry until a fresh snapshot', async () => {
  const sessionId = 'stale-counter-alert-refresh';
  const current = useSessionStore.getState();
  useSessionStore.getState().setIdentity(
    { ...current.session!, id: sessionId, updatedAt: '2026-01-01T00:00:00.000Z' },
    { ...current.me!, sessionId },
  );
  const instance = { ...local, sessionId };
  useSessionStore.getState().setGmInstance(instance);
  streamInstances([instance]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    vesselActionRevisions: { dione: 0 },
    shipUnrest: { dione: 7 },
  });
  const initialSnapshot = useSessionStore.getState().session!;
  expect(acceptCallableSessionAuthority(initialSnapshot, 'u1')).toBe(true);
  vi.mocked(applyShipCounterSteps)
    .mockImplementationOnce(async () => {
      const current = useSessionStore.getState().session;
      if (current) useSessionStore.getState().setSession({
        ...current,
        vesselActionRevisions: { ...current.vesselActionRevisions, dione: 2 },
        shipUnrest: { ...current.shipUnrest, dione: 8 },
      });
      return {
        status: 'stale', amount: 8, alertRaised: false, revision: 2,
        currentRevision: 2, retryBlockedByAlert: true,
      } as never;
    })
    .mockRejectedValueOnce(new Error('The current unrest alert must be dismissed first.'));
  const view = renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });

  vi.useFakeTimers();
  try {
    const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
    fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
    fireEvent.click(within(dione).getByRole('button', { name: /decrease civil unrest/i }));
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    const retry = within(dione).getByRole('button', { name: /retry.*unrest/i });
    expect(within(dione).getByText('Current amount: 8; proposed after steps: 7')).toBeInTheDocument();
    expect(retry).toBeDisabled();

    const beforeRetry = useSessionStore.getState().session!;
    const refreshedAfterAlert = {
      ...beforeRetry,
      updatedAt: '2026-09-23T10:01:00.000Z',
      vesselActionRevisions: { ...beforeRetry.vesselActionRevisions, dione: 2 },
      unrestAlerts: {},
    };
    expect(acceptCallableSessionAuthority(refreshedAfterAlert, 'u1')).toBe(true);
    await act(async () => useSessionStore.getState().setSession({
      ...refreshedAfterAlert,
    }));
    expect(within(dione).getByRole('button', { name: /retry.*unrest/i })).toBeEnabled();

    await act(async () => {
      fireEvent.click(within(dione).getByRole('button', { name: /retry.*unrest/i }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(within(dione).getByText(/retry is paused/i)).toHaveAttribute('role', 'status');
    expect(within(dione).getByRole('button', { name: /retry.*unrest/i })).toBeDisabled();
    expect(applyShipCounterSteps).toHaveBeenCalledTimes(2);

    const afterRejection = useSessionStore.getState().session!;
    const refreshedAfterRejection = {
      ...afterRejection,
      updatedAt: '2026-09-23T10:02:00.000Z',
      vesselActionRevisions: { ...afterRejection.vesselActionRevisions, dione: 2 },
      unrestAlerts: {},
    };
    expect(acceptCallableSessionAuthority(refreshedAfterRejection, 'u1')).toBe(true);
    await act(async () => useSessionStore.getState().setSession({
      ...refreshedAfterRejection,
    }));
    expect(within(dione).getByRole('button', { name: /retry.*unrest/i })).toBeEnabled();
    fireEvent.click(within(dione).getByRole('button', { name: /discard.*unrest/i }));
    expect(within(dione).queryByRole('button', { name: /retry.*unrest/i })).not.toBeInTheDocument();
  } finally {
    view.unmount();
    vi.useRealTimers();
    vi.mocked(applyShipCounterSteps).mockReset();
  }
});

it('uses a newer alert-free snapshot that arrives before the stale response', async () => {
  const sessionId = 'stale-counter-snapshot-first';
  const current = useSessionStore.getState();
  useSessionStore.getState().setIdentity(
    { ...current.session!, id: sessionId, updatedAt: '2026-01-01T00:00:00.000Z' },
    { ...current.me!, sessionId },
  );
  const instance = { ...local, sessionId };
  useSessionStore.getState().setGmInstance(instance);
  streamInstances([instance]);
  const activeSession = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    vesselActionRevisions: { dione: 0 },
    shipUnrest: { dione: 7 },
  });
  const initialSnapshot = useSessionStore.getState().session!;
  expect(acceptCallableSessionAuthority(initialSnapshot, 'u1')).toBe(true);
  let completeStale!: () => void;
  vi.mocked(applyShipCounterSteps).mockImplementationOnce(() => new Promise((resolve) => {
    completeStale = () => resolve({
      status: 'stale', amount: 8, alertRaised: false, revision: 2,
      currentRevision: 2, retryBlockedByAlert: true,
    } as never);
  }));
  const view = renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });

  vi.useFakeTimers();
  try {
    const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
    fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
    fireEvent.click(within(dione).getByRole('button', { name: /decrease civil unrest/i }));
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(applyShipCounterSteps).toHaveBeenCalledTimes(1);

    const beforeSnapshot = useSessionStore.getState().session!;
    const newerSnapshot = {
      ...beforeSnapshot,
      updatedAt: '2026-09-23T10:05:00.000Z',
      vesselActionRevisions: { ...beforeSnapshot.vesselActionRevisions, dione: 3 },
      shipUnrest: { ...beforeSnapshot.shipUnrest, dione: 9 },
      unrestAlerts: {},
    };
    expect(acceptCallableSessionAuthority(newerSnapshot, 'u1')).toBe(true);
    await act(async () => {
      useSessionStore.getState().setSession(newerSnapshot);
    });
    await act(async () => {
      completeStale();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(within(dione).getByText('Current amount: 9; proposed after steps: 8')).toBeInTheDocument();
    expect(within(dione).getByRole('button', { name: /retry.*unrest/i })).toBeEnabled();
    fireEvent.click(within(dione).getByRole('button', { name: /discard.*unrest/i }));
  } finally {
    view.unmount();
    vi.useRealTimers();
    vi.mocked(applyShipCounterSteps).mockReset();
  }
});

it('keeps a locally crossed threshold locked until its alert reaches the session snapshot', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({
    ...activeSession,
    shipUnrest: { dione: 7 },
  });
  vi.mocked(applyShipCounterSteps).mockImplementation(async () => {
    const current = useSessionStore.getState().session;
    if (current) useSessionStore.getState().setSession({
      ...current,
      shipUnrest: { ...current.shipUnrest, dione: 8 },
    });
    return { amount: 8, alertRaised: true } as never;
  });
  renderConsole();
  const fleet = await screen.findByRole('region', { name: /fleet resource controls/i });

  vi.useFakeTimers();
  try {
    const dione = within(fleet).getByRole('group', { name: 'Dione resource controls' });
    fireEvent.click(within(fleet).getByRole('button', { name: /ship numbers write mode/i }));
    const increaseUnrest = within(dione).getByRole('button', { name: /increase civil unrest/i });
    fireEvent.click(increaseUnrest);

    expect(within(dione).getByLabelText('Civil Unrest: 8, pending transmission')).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(within(dione).getByLabelText('Civil Unrest: 8')).toBeInTheDocument();
    expect(within(dione).getByRole('button', { name: /increase civil unrest/i })).toBeDisabled();
    expect(within(dione).getByRole('button', { name: /decrease civil unrest/i })).toBeDisabled();
  } finally {
    vi.useRealTimers();
  }
});

it('starts with a compact DRADIS and expands it on demand', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const dradis = await screen.findByRole('region', { name: /fleet dradis/i });
  expect(dradis).toHaveAttribute('data-expanded', 'false');
  expect(screen.queryByRole('complementary', { name: 'Combat range bands' }))
    .not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));

  const expandedDialog = screen.getByRole('dialog', { name: /fleet dradis/i });
  expect(expandedDialog).toHaveAttribute('data-expanded', 'true');
  expect(expandedDialog.parentElement).toBe(document.body);
  expect(screen.getByRole('button', { name: /close dradis/i })).toHaveFocus();
  expect(screen.getByRole('button', { name: /close dradis/i })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
  expect(screen.getByRole('button', { name: /zoom into dradis panel/i })).toHaveFocus();
  expect(screen.queryByRole('complementary', { name: 'Combat range bands' }))
    .not.toBeInTheDocument();
});

it('keeps each airspace-window countdown in compact and expanded fleet DRADIS', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  expect(await screen.findByRole('status', {
    name: /Airspace closed \/\/ \d{2}:\d{2} remaining/i,
  })).toHaveAttribute('data-tone', 'blue');
  fireEvent.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
  expect(screen.getByRole('status', {
    name: /Airspace closed \/\/ \d{2}:\d{2} remaining/i,
  })).toHaveAttribute('data-tone', 'blue');

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  }));

  expect(screen.getByRole('status', {
    name: /Airspace open \/\/ \d{2}:\d{2} remaining/i,
  })).toHaveAttribute('data-tone', 'blue');
});

it('lets the active GM trigger a fleetwide contact only from expanded DRADIS', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setConnection('live');
  streamInstances([local]);
  vi.mocked(triggerDradisContact).mockResolvedValue(undefined);
  renderConsole();

  await screen.findByRole('region', { name: /fleet dradis/i });
  expect(screen.queryByRole('button', { name: /trigger unknown contact/i }))
    .not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
  await user.click(screen.getByRole('button', { name: /trigger unknown contact/i }));

  expect(triggerDradisContact).toHaveBeenCalledOnce();
});

it('eases the GM DRADIS through both expansion and collapse', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await screen.findByRole('region', { name: /fleet dradis/i });
  const compact = { left: 600, top: 180, width: 320, height: 420 } as DOMRect;
  const expanded = { left: 0, top: 0, width: 1200, height: 800 } as DOMRect;
  const originalMeasure = HTMLElement.prototype.getBoundingClientRect;
  const measure = vi.fn()
    .mockReturnValueOnce(compact)
    .mockReturnValueOnce(expanded)
    .mockReturnValueOnce(expanded)
    .mockReturnValueOnce(compact);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('.gm-dradis, .gm-dradis-modal') ? measure() : originalMeasure.call(this);
  });
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }) as unknown as Animation);
  const priorAnimate = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = animate;

  await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));

  expect(animate).toHaveBeenNthCalledWith(1, [
    { transform: 'translate(600px, 180px) scale(0.26666666666666666, 0.525)' },
    { transform: 'none' },
  ], { duration: 200, easing: 'ease-in-out' });

  await user.click(screen.getByRole('button', { name: /close dradis/i }));

  expect(cancel).toHaveBeenCalledOnce();
  expect(animate).toHaveBeenNthCalledWith(2, [
    { transform: 'translate(-600px, -180px) scale(3.75, 1.9047619047619047)' },
    { transform: 'none' },
  ], { duration: 200, easing: 'ease-in-out' });
  expect(measure).toHaveBeenCalledTimes(4);
  HTMLElement.prototype.animate = priorAnimate;
});

it('keeps Capybara convoy setup under a GM Console Setup subsection', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const setup = await setupToggle();
  expect(setup).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', { name: /disable capybara/i })).not.toBeInTheDocument();

  await user.click(setup);

  expect(setup).toHaveAttribute('aria-expanded', 'true');
  expect(setupControls().getByRole('button', { name: /disable capybara/i })).toBeInTheDocument();
});

it.each([
  { pressEnabled: true, pressClaimed: true, liveInstances: [local] },
  { pressEnabled: false, pressClaimed: false, liveInstances: [local, other] },
])('shows the same copy-only Capybara balance guidance regardless of Press occupancy or GM count', async ({
  pressEnabled, pressClaimed, liveInstances,
}) => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances(liveInstances);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected a session fixture.');
  useSessionStore.getState().setSession({
    ...activeSession,
    activeRoleIds: recommendedRoleIds(19),
    expansion: 'capybara',
    capybaraEnabled: true,
    pressEnabled,
    pressClaimed,
  });

  renderConsole();

  expect(await screen.findByText(/Capybara balance/)).toHaveTextContent(
    'Capybara balance // Consider +6 Wolf damage capacity per attack. '
    + 'The facilitator chooses the adjustment; this reminder does not change attacks.',
  );
  expect(setWolfAttackWindow).not.toHaveBeenCalled();
  expect(stageWolfAttackPreparation).not.toHaveBeenCalled();
  expect(declareWolfAttack).not.toHaveBeenCalled();
});

it('does not show Capybara expansion balance guidance for the base Capybara configuration', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected a session fixture.');
  useSessionStore.getState().setSession({
    ...activeSession,
    activeRoleIds: recommendedRoleIds(18),
    expansion: 'base',
    capybaraEnabled: true,
    pressEnabled: true,
    pressClaimed: true,
  });

  renderConsole();

  await screen.findByRole('region', { name: /fleet dradis/i });
  expect(screen.queryByText(/Capybara balance/)).not.toBeInTheDocument();
});

it('gives an authorized GM a deliberate Press availability control', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  vi.mocked(setPressEnabled).mockResolvedValue('applied');
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /disable press/i }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent(/disable.*press/i);
  const confirm = confirmation().getByRole('button', { name: /are you sure.*disable press/i });
  expect(confirm).toHaveClass('cic-action-button--confirm');
  await user.click(confirm);

  expect(setPressEnabled).toHaveBeenCalledWith(false);
  expect(screen.getByRole('status', { name: /press gm projection/i }))
    .toHaveTextContent(/2 active gm instances/i);
});

it('shows server-committed Press state and accepts a second GM update independently', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  vi.mocked(setPressEnabled).mockImplementation(async (enabled) => {
    const activeSession = useSessionStore.getState().session;
    if (activeSession) {
      useSessionStore.getState().setSession({
        ...activeSession,
        pressEnabled: enabled,
        pressAvailabilityRevision: (activeSession.pressAvailabilityRevision ?? 0) + 1,
      });
    }
    return 'applied';
  });
  renderConsole();

  await user.click(await setupToggle());
  const pressToggle = setupControls().getByRole('button', { name: /disable press/i });
  await user.click(pressToggle);
  await user.click(confirmation().getByRole('button', { name: /are you sure.*disable press/i }));

  expect(await screen.findByRole('status', { name: /press availability status/i }))
    .toHaveAttribute('data-state', 'committed');
  expect(setupControls().getByRole('button', { name: /enable press/i })).toHaveTextContent(/offline/i);

  act(() => {
    const activeSession = useSessionStore.getState().session;
    if (activeSession) useSessionStore.getState().setSession({
      ...activeSession,
      pressEnabled: true,
      pressAvailabilityRevision: (activeSession.pressAvailabilityRevision ?? 0) + 1,
    });
  });
  expect(setupControls().getByRole('button', { name: /disable press/i })).toHaveTextContent(/available/i);
});

it('announces Press availability while pending and after a stale CAS rejection', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  let resolveChange: ((value: 'applied') => void) | undefined;
  vi.mocked(setPressEnabled).mockImplementation(() => new Promise((resolve) => {
    resolveChange = resolve;
  }));
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /disable press/i }));
  await user.click(confirmation().getByRole('button', { name: /are you sure.*disable press/i }));
  expect(screen.getByRole('status', { name: /press availability status/i }))
    .toHaveAttribute('data-state', 'pending');
  resolveChange?.('applied');
  await waitFor(() => expect(screen.getByRole('status', { name: /press availability status/i }))
    .toHaveAttribute('data-state', 'committed'));

  vi.mocked(setPressEnabled).mockRejectedValueOnce({
    code: 'functions/failed-precondition',
    message: 'Press availability changed. Wait for the live update and try again.',
    details: { commandError: 'stale-revision' },
  });
  await user.click(setupControls().getByRole('button', { name: /disable press/i }));
  await user.click(confirmation().getByRole('button', { name: /are you sure.*disable press/i }));
  expect(await screen.findByRole('status', { name: /press availability status/i }))
    .toHaveAttribute('data-state', 'stale');
});

it('announces a non-CAS Press rejection as rejected', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(setPressEnabled).mockRejectedValueOnce({
    code: 'functions/permission-denied',
    message: 'This GM instance is no longer active.',
  });
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /disable press/i }));
  await user.click(confirmation().getByRole('button', { name: /are you sure.*disable press/i }));

  expect(await screen.findByRole('status', { name: /press availability status/i }))
    .toHaveAttribute('data-state', 'rejected');
});

it('traps Press confirmation focus, cancels on Escape, and restores the trigger focus', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local, other]);
  renderConsole();

  await user.click(await setupToggle());
  const trigger = setupControls().getByRole('button', { name: /disable press/i });
  await user.click(trigger);
  const dialog = screen.getByRole('alertdialog', { name: /change press availability/i });
  const cancel = within(dialog).getByRole('button', { name: /cancel press change/i });
  const confirm = within(dialog).getByRole('button', { name: /are you sure.*disable press/i });
  expect(cancel).toHaveFocus();
  await user.tab();
  expect(confirm).toHaveFocus();
  await user.tab();
  expect(cancel).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog', { name: /change press availability/i }))
    .not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it('keeps roster edits local until the GM confirms one complete configuration', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(confirmSetup).mockImplementation(async (setup) => {
    const activeSession = useSessionStore.getState().session;
    if (activeSession) useSessionStore.getState().setSession({
      ...activeSession,
      activeRoleIds: setup.activeRoleIds,
      playerCount: setup.playerCount,
      chartId: setup.chartId,
      expansion: setup.expansion,
      turnLimit: setup.turnLimit,
      dioneEnabled: setup.dioneEnabled,
      capybaraEnabled: setup.capybaraEnabled,
    });
    return 'applied';
  });
  renderConsole();

  await user.click(await setupToggle());
  const playerCount = screen.getByRole('combobox', { name: /^recommended player count$/i });
  expect(screen.getByText(/edit the roster locally, then confirm it once/i)).toBeInTheDocument();
  expect(screen.getByText(/union replacements are available only in their printed low-count roster rows/i)).toBeInTheDocument();
  expect(screen.queryByRole('switch', { name: /press officer role availability/i }))
    .not.toBeInTheDocument();
  expect(screen.queryByRole('switch', {
    name: /quellon \/ refinery engineer role availability/i,
  })).not.toBeInTheDocument();

  await user.selectOptions(playerCount, '14');
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(screen.getByText(/unconfirmed changes/i)).toBeInTheDocument();
  expect(screen.getByRole('switch', {
    name: /quellon \/ refinery engineer role availability/i,
  })).toBeChecked();
  for (const switchControl of screen.getAllByRole('switch', {
    name: /^engineer role availability$/i,
  })) {
    expect(switchControl).not.toBeChecked();
  }

  await user.selectOptions(playerCount, '19');
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(screen.getByText('Unconfirmed changes // 19 roles staged')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: /capybara captain role availability/i }))
    .toBeChecked();
  expect(screen.getByRole('switch', { name: /capybara recycler role availability/i }))
    .toBeChecked();

  await user.selectOptions(playerCount, '20');
  expect(screen.queryByRole('switch', {
    name: /quellon \/ refinery engineer role availability/i,
  })).not.toBeInTheDocument();

  await user.click(screen.getByRole('switch', { name: /executive officer role availability/i }));
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(screen.getByText(/^custom$/i)).toBeInTheDocument();

  await user.click(setupControls().getByRole('button', { name: /confirm roster/i }));
  expect(confirmSetup).toHaveBeenCalledOnce();
  const confirmedRoleIds = vi.mocked(confirmSetup).mock.calls[0]?.[0]?.activeRoleIds ?? [];
  expect(confirmedRoleIds).toEqual(expect.arrayContaining(
    recommendedRoleIds(20).filter((roleId) => roleId !== 'executive-officer'),
  ));
  expect(confirmedRoleIds).toHaveLength(19);
  expect(confirmedRoleIds).not.toContain('executive-officer');
  await waitFor(() => expect(screen.getByText(/roster synchronized/i)).toBeInTheDocument());
});

it('explains every supported roster effect before the facilitator locks setup', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  const playerCount = screen.getByRole('combobox', { name: /^recommended player count$/i });
  expect(within(playerCount).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Custom roster',
    ...Array.from({ length: 13 }, (_, offset) => `${offset + 8} players`),
  ]);

  await user.selectOptions(playerCount, '8');
  let effects = screen.getByRole('region', { name: /configuration effects before lock/i });
  expect(effects).toHaveTextContent('DioneUnavailable below 12 players');
  expect(effects).toHaveTextContent('Wolf pool1 private Wolf card');
  expect(effects).toHaveTextContent(/Union.*printed replacement stations/i);
  expect(effects).toHaveTextContent('ExpansionBase Capybara configuration');

  await user.selectOptions(playerCount, '14');
  effects = screen.getByRole('region', { name: /configuration effects before lock/i });
  expect(effects).toHaveTextContent('DioneIn convoy');
  expect(effects).toHaveTextContent('Wolf pool2 private Wolf cards');

  await user.selectOptions(playerCount, '19');
  effects = screen.getByRole('region', { name: /configuration effects before lock/i });
  expect(effects).toHaveTextContent('ExpansionFull Capybara expansion');
  expect(effects).toHaveTextContent('Capybara Captain and Recycler roles staged');
});

it('stages one explicit optional loyalty mode and blocks Wolf Cult below two-Wolf rows', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(confirmSetup).mockResolvedValue('applied');
  renderConsole();

  await user.click(await setupToggle());
  const playerCount = screen.getByRole('combobox', { name: /^recommended player count$/i });
  await user.selectOptions(playerCount, '14');
  const arbour = setupControls().getByRole('button', { name: /enable universal arbour/i });
  const cult = setupControls().getByRole('button', { name: /enable wolf cult/i });
  await user.click(arbour);
  expect(arbour).toHaveAttribute('aria-pressed', 'true');
  await user.click(cult);
  expect(cult).toHaveAttribute('aria-pressed', 'true');
  expect(arbour).toHaveAttribute('aria-pressed', 'false');
  await user.click(setupControls().getByRole('button', { name: /confirm roster/i }));
  expect(confirmSetup).toHaveBeenCalledWith(expect.objectContaining({
    universalArbourEnabled: false,
    wolfCultEnabled: true,
  }));

  await user.selectOptions(playerCount, '13');
  expect(setupControls().getByRole('button', { name: /enable wolf cult/i })).toBeDisabled();
});

it('lets the facilitator clear Wolf Cult after a custom roster drops below two-Wolf rows', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(confirmSetup).mockResolvedValue('applied');
  renderConsole();

  await user.click(await setupToggle());
  const playerCount = screen.getByRole('combobox', { name: /^recommended player count$/i });
  await user.selectOptions(playerCount, '14');
  const cult = setupControls().getByRole('button', { name: /enable wolf cult/i });
  await user.click(cult);
  const firstRoleSwitch = screen.getAllByRole('switch', { name: /role availability/i })[0];
  if (!firstRoleSwitch) throw new Error('Expected an active role switch.');
  await user.click(firstRoleSwitch);

  const stagedCult = setupControls().getByRole('button', { name: /disable wolf cult/i });
  expect(stagedCult).toBeEnabled();
  await user.click(stagedCult);
  expect(stagedCult).toHaveAttribute('aria-pressed', 'false');
});

it('stages a correction when an older roster has an invalid Union replacement', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    activeRoleIds: [...recommendedRoleIds(20), 'joint-engineering-quellon-refinery'],
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());

  expect(screen.getByText(/unconfirmed changes/i)).toBeInTheDocument();
  expect(setupControls().getByRole('button', { name: /confirm roster/i })).toBeEnabled();
  await user.click(setupControls().getByRole('button', { name: /confirm roster/i }));

  const correctedRoleIds = vi.mocked(confirmSetup).mock.calls[0]?.[0]?.activeRoleIds ?? [];
  expect(correctedRoleIds).toEqual(expect.arrayContaining([...recommendedRoleIds(20)]));
  expect(correctedRoleIds).toHaveLength(recommendedRoleIds(20).length);
});

it('submits the staged player count and expansion for an already configured session', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  const currentRoleIds = recommendedRoleIds(14);
  useSessionStore.getState().setSession({
    ...activeSession,
    playerCount: 14,
    chartId: 'B',
    expansion: 'base',
    turnLimit: 7,
    dioneEnabled: false,
    capybaraEnabled: true,
    universalArbourEnabled: false,
    wolfCultEnabled: false,
    activeRoleIds: currentRoleIds,
    setupRevision: 12,
    setup: {
      playerCount: 14,
      chartId: 'B',
      expansion: 'base',
      turnLimit: 7,
      dioneEnabled: false,
      capybaraEnabled: true,
      universalArbourEnabled: false,
      wolfCultEnabled: false,
      activeRoleIds: currentRoleIds,
      activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(confirmSetup).mockResolvedValue('applied');
  renderConsole();

  await user.click(await setupToggle());
  await user.selectOptions(
    screen.getByRole('combobox', { name: /^recommended player count$/i }),
    '19',
  );
  await user.click(setupControls().getByRole('button', { name: /confirm roster/i }));

  expect(confirmSetup).toHaveBeenCalledWith({
    playerCount: 19,
    chartId: 'B',
    expansion: 'capybara',
    turnLimit: 7,
    dioneEnabled: false,
    capybaraEnabled: true,
    universalArbourEnabled: false,
    wolfCultEnabled: false,
    activeRoleIds: recommendedRoleIds(19),
  });
});

it('groups setup roles by ship and labels every ship with its flag', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());

  const activeRoles = screen.getByRole('group', { name: /^active roles$/i });
  for (const shipName of [
    'AEGIS', 'Dione', 'Icebreaker', 'Capybara', 'Shepherd', 'Quellon', 'Refinery 124',
  ]) {
    const ship = within(activeRoles).getByRole('group', { name: `${shipName} roles` });
    expect(within(ship).getByRole('img', { name: `${shipName} flag` })).toBeInTheDocument();
  }
  expect(within(
    within(activeRoles).getByRole('group', { name: 'AEGIS roles' }),
  ).getByRole('switch', { name: /admiral role availability/i })).toBeInTheDocument();
  expect(within(
    within(activeRoles).getByRole('group', { name: 'Dione roles' }),
  ).getByRole('switch', { name: /captain role availability/i })).toBeInTheDocument();

  expect(screen.queryByRole('group', { name: /^wolf eligibility$/i })).not.toBeInTheDocument();
});

it('sends only the final draft after a GM confirms it', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await userEvent.setup().click(await setupToggle());
  const playerCount = screen.getByRole('combobox', { name: /^recommended player count$/i });
  fireEvent.change(playerCount, { target: { value: '18' } });

  expect(confirmSetup).not.toHaveBeenCalled();
  await userEvent.setup().click(setupControls().getByRole('button', { name: /confirm roster/i }));
  expect(confirmSetup).toHaveBeenCalledOnce();
  expect(vi.mocked(confirmSetup).mock.calls[0]?.[0]?.activeRoleIds)
    .toEqual(expect.arrayContaining([...recommendedRoleIds(18)]));
});

it('exposes ordinary production start and retires caller-controlled Wolf assignment', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({ ...activeSession, phase: 'casting', currentTurn: 0 });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  expect(screen.queryByRole('button', { name: /randomly assign/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: /manual wolf assignment/i })).not.toBeInTheDocument();
  const start = setupControls().getByRole('button', { name: /start production/i });
  expect(screen.getByRole('group', { name: 'Ordinary production start' })).toHaveTextContent('Unfilled stations do not block start.');
  expect(start).toBeEnabled();
  await user.click(start);
  expect(setupControls().getByRole('button', { name: 'ARE YOU SURE? // ADVANCE TO CYCLE 1' })).toBeInTheDocument();
});

it('names an unplaced Wobbly in the production start panel and still allows start (#620)', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (activeSession) {
    useSessionStore.getState().setSession({ ...activeSession, phase: 'casting', currentTurn: 0, setupConfirmed: true,
      setupRevision: 4, activeRoleIds: [...recommendedRoleIds(8), 'joint-engineering-quellon-refinery'],
      activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon', 'refinery-124', 'shepherd'], shuttleDockings: [] });
  }
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  const start = screen.getByRole('group', { name: 'Ordinary production start' });
  expect(within(start).getByRole('note', { name: 'Wobbly placement' })).toHaveTextContent(
    'Wobbly has no starting host. Choose Quellon or Refinery 124 below and save it before you start production.');
  expect(within(start).getByRole('button', { name: /start production/i })).toBeEnabled();
});

it('commits ordinary production only on the second click and renders the private receipt', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({ ...activeSession, phase: 'casting', currentTurn: 0 });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmSetupReceipt(productionReceipt);
  streamInstances([local]);
  vi.mocked(startGame).mockResolvedValue(productionReply());
  renderConsole();

  await user.click(await setupToggle());
  const start = setupControls().getByRole('button', { name: /start production/i });
  await user.click(start);
  expect(startGame).not.toHaveBeenCalled();
  await user.click(setupControls().getByRole('button', { name: 'ARE YOU SURE? // ADVANCE TO CYCLE 1' }));

  expect(startGame).toHaveBeenCalledOnce();
  expect(await screen.findByText(/Start committed \/\/ Cycle 1/)).toBeInTheDocument();
  const receipt = await screen.findByRole('region', { name: /production start receipt/i });
  expect(receipt).toHaveTextContent(/Source/);
  expect(receipt).toHaveTextContent(/routine-start/);
  expect(receipt).toHaveTextContent(/base \/\/ 8 core/);
  expect(receipt).toHaveTextContent(/one-wolf-at-8-13 \/\/ target 1 \/\/ assigned 1 \/\/ 8 private cards/);
  expect(receipt).toHaveTextContent(/Press input/);
  expect(receipt).toHaveTextContent(/Setup revisions/);
  expect(screen.getByRole('button', { name: /skip to cycle 1/i })).toBeInTheDocument();
});

it('stacks production receipt fields at the narrowest phone breakpoint', () => {
  const index = readFileSync('src/index.css', 'utf8');

  expect(index).toMatch(
    /@media \(max-width: 30rem\)\s*\{[^]*?\.gm-start-receipt__list div\s*\{\s*grid-template-columns: 1fr;\s*\}/,
  );
});

it('shows pending production state and ignores a second submit while the callable is unresolved', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({ ...activeSession, phase: 'casting', currentTurn: 0 });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  let resolveStart: ((value: unknown) => void) | undefined;
  const pending = new Promise((resolve) => { resolveStart = resolve; });
  vi.mocked(startGame).mockImplementation(() => pending as never);
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /start production/i }));
  const confirm = setupControls().getByRole('button', { name: 'ARE YOU SURE? // ADVANCE TO CYCLE 1' });
  await user.click(confirm);
  expect(await screen.findByText(/Start pending \/\/ validating/i)).toBeInTheDocument();
  expect(setupControls().getByRole('button', { name: /starting production/i })).toBeDisabled();
  expect(startGame).toHaveBeenCalledOnce();
  await user.click(setupControls().getByRole('button', { name: /starting production/i }));
  expect(startGame).toHaveBeenCalledOnce();
  resolveStart?.(productionReply());
  expect(await screen.findByText(/Start committed \/\/ Cycle 1/)).toBeInTheDocument();
});

it('renders structured stale and replayed start dispositions and cancels confirmation on Escape', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({ ...activeSession, phase: 'casting', currentTurn: 0 });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(startGame).mockResolvedValue({
    status: 'stale', sessionId: 's1', requestId: 'start-ui',
    expectedSetupRevision: 0, currentSetupRevision: 1,
  } as never);
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /start production/i }));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('button', { name: 'ARE YOU SURE? // ADVANCE TO CYCLE 1' })).not.toBeInTheDocument();
  await user.click(setupControls().getByRole('button', { name: /start production/i }));
  await user.click(setupControls().getByRole('button', { name: 'ARE YOU SURE? // ADVANCE TO CYCLE 1' }));
  expect(await screen.findByText(/Start stale \/\/ setup revision 1 superseded/i)).toBeInTheDocument();
  expect(startGame).toHaveBeenCalledOnce();
});

it('shows a replayed production receipt without changing the Skip control', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (activeSession) useSessionStore.getState().setSession({ ...activeSession, phase: 'casting', currentTurn: 0 });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmSetupReceipt(productionReceipt);
  streamInstances([local]);
  vi.mocked(startGame).mockResolvedValue(productionReply('replayed'));
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /start production/i }));
  await user.click(setupControls().getByRole('button', { name: 'ARE YOU SURE? // ADVANCE TO CYCLE 1' }));
  expect(await screen.findByText(/Start replayed \/\/ the existing Cycle 1 result was preserved/i)).toBeInTheDocument();
  expect(await screen.findByRole('region', { name: /production start receipt/i })).toHaveTextContent(/replayed/i);
  expect(screen.getByRole('button', { name: /skip to cycle 1/i })).toBeInTheDocument();
});

it('toggles Capybara off for the session and removes its perspective', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  expect(setupControls().getByRole('button', { name: /disable capybara/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /view dradis from capybara/i })).toBeInTheDocument();

  await user.click(setupControls().getByRole('button', { name: /disable capybara/i }));

  expect(setCapybaraEnabled).not.toHaveBeenCalled();
  const trigger = setupControls().getByRole('button', { name: /disable capybara/i });
  const dialog = screen.getByRole('alertdialog', { name: /change convoy manifest/i });
  expect(dialog).toHaveTextContent(/remove capybara/i);
  const cancel = within(dialog).getByRole('button', { name: /cancel convoy change/i });
  const confirm = within(dialog).getByRole('button', { name: /confirm remove capybara/i });
  expect(cancel).toHaveFocus();
  await user.tab();
  expect(confirm).toHaveFocus();
  await user.tab();
  expect(cancel).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog', { name: /change convoy manifest/i })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  await user.click(trigger);
  expect(screen.getByRole('alertdialog', { name: /change convoy manifest/i }))
    .toHaveTextContent(/remove capybara/i);
  await user.click(confirmation().getByRole('button', { name: /confirm remove capybara/i }));

  expect(setCapybaraEnabled).not.toHaveBeenCalled();
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(await setupControls().findByRole('button', { name: /enable capybara/i })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /view dradis from capybara/i }))
    .not.toBeInTheDocument();
});

it('toggles Dione off for the session and removes its perspective', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  expect(setupControls().getByRole('button', { name: /disable dione/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /view dradis from dione/i })).toBeInTheDocument();

  await user.click(setupControls().getByRole('button', { name: /disable dione/i }));

  expect(setDioneEnabled).not.toHaveBeenCalled();
  expect(screen.getByRole('alertdialog', { name: /change convoy manifest/i }))
    .toHaveTextContent(/remove dione/i);
  await user.click(confirmation().getByRole('button', { name: /confirm remove dione/i }));

  expect(setDioneEnabled).not.toHaveBeenCalled();
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(await setupControls().findByRole('button', { name: /enable dione/i })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /view dradis from dione/i }))
    .not.toBeInTheDocument();
});

it('can cancel adding Capybara back to the convoy', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...session, capybaraEnabled: false });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /enable capybara/i }));
  expect(screen.getByRole('alertdialog', { name: /change convoy manifest/i }))
    .toHaveTextContent(/add capybara/i);
  await user.click(confirmation().getByRole('button', { name: /cancel convoy change/i }));

  expect(setCapybaraEnabled).not.toHaveBeenCalled();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(setupControls().getByRole('button', { name: /enable capybara/i })).toBeInTheDocument();
});

it('keeps additional authorized GM registration available from the GM surface', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  expect(await screen.findByText(/additional authorized gms.*role select/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: /gm registration/i })).not.toBeInTheDocument();
  expect(setGmControlsLocked).not.toHaveBeenCalled();
  const setup = screen.getByRole('button', { name: /^setup$/i });
  expect(setup).toBeEnabled();
});

it('shows endgame evaluation and removes GM advance controls after the final turn', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'debrief',
    currentTurn: 6,
    turnLimit: 6,
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(turnControls).toHaveTextContent(
    /final cycle complete.*endgame evaluation active.*advance and skip controls are disabled/i,
  );
  expect(within(turnControls).queryByRole('button', { name: /advance to cycle/i })).not.toBeInTheDocument();
  expect(within(turnControls).queryByRole('button', { name: /skip to cycle/i })).not.toBeInTheDocument();
  expect(advanceTurn).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /gm registration/i })).not.toBeInTheDocument();
  expect(screen.getByText(/additional authorized gms.*role select/i)).toBeVisible();
  await userEvent.setup().click(screen.getByRole('button', { name: /^setup$/i }));
  expect(setupControls().getByRole('button', { name: /disable press/i })).toBeDisabled();
  expect(screen.getByRole('status', { name: /press availability status/i })).toHaveTextContent(
    /endgame evaluation.*press availability controls are frozen/i,
  );
});

it('shows the pursuit failure outcome and freezes cycle and setup mutations', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'failure',
    currentTurn: 3,
    gameOutcome: {
      type: 'game-outcome', result: 'failure', cause: 'pursuit-limit', cycle: 3,
      navigationRevision: 9, occurredAt: '2026-09-06T12:20:07.000Z',
    },
  });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 7,
    entries: [
      { uid: 'u2', kind: 'universal-arbour', suspicion: 10, note: 'Hold position' },
      { uid: 'u3', kind: 'wolf-cult', suspicion: 15 },
      { uid: 'u4', kind: 'wolf-agent', suspicion: 0 },
    ],
  });
  streamInstances([local]);
  renderConsole();

  const cycleControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(cycleControls).toHaveTextContent(
    /pursuit reached 10 in cycle 3.*endgame evaluation active.*advance and skip controls are disabled/i,
  );
  expect(within(cycleControls).queryByRole('button', { name: /advance to cycle/i })).not.toBeInTheDocument();
  expect(within(cycleControls).queryByRole('button', { name: /skip to cycle/i })).not.toBeInTheDocument();

  await userEvent.setup().click(screen.getByRole('button', { name: /^setup$/i }));
  expect(setupControls().getByRole('button', { name: /confirm setup.*confirm roster/i })).toBeDisabled();
  expect(setupControls().getByRole('button', { name: /disable capybara/i })).toBeDisabled();
  expect(setupControls().getByRole('button', { name: /disable dione/i })).toBeDisabled();
  const census = screen.getByRole('region', { name: /private loyalty census/i });
  expect(within(census).getByLabelText(/facilitator note for crew member 1/i)).toBeDisabled();
  expect(within(census).getAllByRole('button', { name: /save note/i })[0]).toBeDisabled();
  const cultIntel = screen.getByRole('region', { name: /wolf cult intelligence delivery/i });
  expect(within(cultIntel).getByLabelText(/active wolf fortress coordinate/i)).toBeDisabled();
  expect(within(cultIntel).getByRole('button', { name: /deliver private wolf intel/i })).toBeDisabled();
  const arbour = screen.getByRole('region', { name: /universal arbour facilitator call/i });
  expect(within(arbour).getByLabelText(/facilitator call/i)).toBeDisabled();
  expect(within(arbour).getByRole('button', { name: /publish private call/i })).toBeDisabled();
  const ruleCall = screen.getByRole('region', { name: /facilitator rule call/i });
  expect(within(ruleCall).getByLabelText(/question or ambiguity/i)).toBeDisabled();
  expect(within(ruleCall).getByRole('button', { name: /record rule call/i })).toBeDisabled();
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(advanceTurn).not.toHaveBeenCalled();
  expect(setFacilitatorCensusNote).not.toHaveBeenCalled();
  expect(deliverWolfCultIntelligence).not.toHaveBeenCalled();
  expect(authorUniversalArbourVision).not.toHaveBeenCalled();
  expect(authorFacilitatorRuleCall).not.toHaveBeenCalled();
});

it('distinguishes total fleet loss while retaining survivors and small craft for evaluation', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'failure',
    currentTurn: 2,
    shipSurvivors: { aegis: 2500 },
    shuttleCargo: { starlight: { food: 2 } },
    smallShipStates: { gorgoneion: { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2, population: 1_000, unrest: 1, cycle: { step: 1, revision: 3, results: { '1': 'Rations applied.' }, charges: [], turn: 1 } } },
    gameOutcome: {
      type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss', cycle: 2,
      occurredAt: '2026-09-20T14:30:00.000Z',
    },
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const cycleControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(cycleControls).toHaveTextContent(
    /all full fleet ships lost in cycle 2.*survivors, escape pods, and small craft remain available/i,
  );
  expect(within(cycleControls).queryByRole('button', { name: /advance to cycle/i })).not.toBeInTheDocument();
});

it('closes the Press availability dialog if endgame evaluation starts', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  await user.click(await setupToggle());
  await user.click(setupControls().getByRole('button', { name: /disable press/i }));
  expect(screen.getByRole('alertdialog', { name: /change press availability/i })).toBeInTheDocument();

  useSessionStore.getState().setSession({ ...activeSession, phase: 'debrief' });

  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: /change press availability/i })).not.toBeInTheDocument());
  expect(setupControls().getByRole('button', { name: /disable press/i })).toBeDisabled();
  expect(setPressEnabled).not.toHaveBeenCalled();
});

it('requires a deliberate second GM advance while either phase timer is active', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(advanceTurn).mockResolvedValue(undefined);
  renderConsole();

  expect(within(screen.getByRole('region', { name: 'Cycle controls' })).getByText('Cycle 3')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Advance to Cycle 4' }));
  expect(advanceTurn).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'ARE YOU SURE? // Advance to Cycle 4' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'ARE YOU SURE? // Advance to Cycle 4' }));
  expect(advanceTurn).toHaveBeenCalledOnce();
  expect(advanceTurn).toHaveBeenCalledWith({ overridePhaseTimer: true });
});

it('requires a second click before extending the restricted airspace window', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(extendAirspaceWindow).mockResolvedValue(undefined);
  renderConsole();

  const restricted = await screen.findByRole('button', {
    name: /add 5 minutes \/\/ airspace restricted/i,
  });
  const open = screen.getByRole('button', { name: /add 5 minutes \/\/ airspace open/i });
  expect(restricted).toBeEnabled();
  expect(open).toBeDisabled();

  await user.click(restricted);
  expect(extendAirspaceWindow).not.toHaveBeenCalled();
  expect(screen.getByRole('button', {
    name: 'ARE YOU SURE? // Add 5 minutes // Airspace restricted',
  })).toHaveClass('cic-action-button--confirm');

  await user.click(screen.getByRole('button', {
    name: 'ARE YOU SURE? // Add 5 minutes // Airspace restricted',
  }));
  expect(extendAirspaceWindow).toHaveBeenCalledWith('restricted');
});

it('allows the same confirmed control for the live open airspace window', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: new Date(Date.now() - 1_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(extendAirspaceWindow).mockResolvedValue(undefined);
  renderConsole();

  const open = await screen.findByRole('button', {
    name: /add 5 minutes \/\/ airspace open/i,
  });
  expect(open).toBeEnabled();
  expect(screen.getByRole('button', { name: /add 5 minutes \/\/ airspace restricted/i }))
    .toBeDisabled();

  await user.click(open);
  const confirm = screen.getByRole('button', {
    name: 'ARE YOU SURE? // Add 5 minutes // Airspace open',
  });
  expect(extendAirspaceWindow).not.toHaveBeenCalled();
  await user.click(confirm);
  expect(extendAirspaceWindow).toHaveBeenCalledWith('open');
});

it('lets the facilitator mark and resolve the approximate Wolf window without starting combat', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(setWolfAttackWindow)
    .mockResolvedValueOnce({ status: 'due', turn: 1, revision: 1 })
    .mockResolvedValueOnce({ status: 'resolved', turn: 1, revision: 2 });
  renderConsole();

  const turnControls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(turnControls).toHaveTextContent(/wolf-attack timing \/\/ planned/i);
  expect(turnControls).toHaveTextContent(/Timing marker only \/\/ declaration requires a saved current draft/i);
  expect(turnControls).toHaveTextContent(/Once declared, legal stages advance automatically after current player choices/i);
  expect(turnControls).not.toHaveTextContent(/no automatic attack, combat resolution, or cycle advance/i);
  const mark = within(turnControls).getByRole('button', { name: 'Mark timing due' });
  expect(mark).toBeEnabled();

  await user.click(mark);
  expect(setWolfAttackWindow).toHaveBeenCalledWith('due', 0);
  const resolve = await within(turnControls).findByRole('button', { name: 'Resolve timing' });
  expect(resolve).toBeEnabled();
  expect(turnControls).toHaveTextContent(/wolf-attack timing \/\/ due \/\/ cycle 1 \/\/ revision 1/i);

  await user.click(resolve);
  expect(setWolfAttackWindow).toHaveBeenLastCalledWith('resolved', 1);
  await waitFor(() => expect(turnControls).toHaveTextContent(
    /wolf-attack timing \/\/ resolved \/\/ cycle 1 \/\/ revision 2/i,
  ));
});

it('uses current group pursuit and live scheduled M source in the facilitator threat controls', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession, phase: 'active', currentTurn: 3,
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
    turnPhase: { turn: 3, teamPhaseEndsAt: new Date(Date.now() - 1_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 300_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_id, onWindow) => {
    onWindow({ status: 'resolved', turn: 2, revision: 2 });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_id, onState) => {
    onState({ status: 'resolved', turn: 2, attackNumber: 1, revision: 3, currentStep: 'resolved',
      deadlineAt: new Date(Date.now()).toISOString(), airspaceLocked: false, parkedCraftIds: [], launchedCraftIds: [],
      attackId: 'attack-1' } as never);
    return vi.fn();
  });
  vi.mocked(getWolfAttackThreatWindowOptions).mockResolvedValue({
    type: 'wolf-attack-threat-window-options', sessionId: 's1', targetGroupId: 'fleet-2', cycle: 3,
    sources: [{ siteCode: 'M', sourceId: 'arrival-fortress-jump', sourceCycle: 3, coordinate: '0304' }],
  });
  vi.mocked(setWolfAttackWindow).mockResolvedValue({
    status: 'due', turn: 3, revision: 1, targetGroupId: 'fleet-2',
    threatSiteCode: 'M', threatSourceId: 'arrival-fortress-jump',
  });
  renderConsole();

  const controls = await screen.findByRole('region', { name: /cycle controls/i });
  const group = within(controls).getByRole('combobox', { name: 'Target fleet group' });
  await user.selectOptions(group, 'fleet-2');
  const source = await within(controls).findByRole('combobox', { name: 'Triggered Wolf site' });
  await user.selectOptions(source, 'arrival-fortress-jump');
  expect(controls).toHaveTextContent('Target group pursuit // 7');
  await user.click(within(controls).getByRole('button', { name: /mark threat source due/i }));
  expect(getWolfAttackThreatWindowOptions).toHaveBeenCalledWith('fleet-2');
  expect(setWolfAttackWindow).toHaveBeenCalledWith('due', 2, {
    targetGroupId: 'fleet-2', threatSiteCode: 'M', threatSourceId: 'arrival-fortress-jump',
  });
});

it('uses the finalized same-cycle P survivor repeat window without a manual repeat action', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 4,
    pursuitGroups: { 'fleet-1': 4 },
    turnPhase: { turn: 4, teamPhaseEndsAt: new Date(Date.now() - 1_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 300_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_id, onWindow) => {
    onWindow({ status: 'due', turn: 4, revision: 4, targetGroupId: 'fleet-1',
      threatSiteCode: 'P', threatSourceId: 'arrival-station-jump' });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_id, onState) => {
    onState({ status: 'resolved', turn: 4, attackNumber: 4, revision: 10, currentStep: 'resolved',
      deadlineAt: new Date(Date.now()).toISOString(), airspaceLocked: false,
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'p-attack-3' } as never);
    return vi.fn();
  });
  renderConsole();

  const controls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(controls).toHaveTextContent(/wolf-attack timing \/\/ due \/\/ cycle 4 \/\/ revision 4/i);
  expect(within(controls).getByRole('button', { name: 'Resolve timing' })).toBeEnabled();
  expect(within(controls).getByRole('button', { name: 'Mark timing due' })).toBeDisabled();
  expect(within(controls).queryByRole('button', { name: /repeat surviving P station force/i })).not.toBeInTheDocument();
  expect(setWolfAttackWindow).not.toHaveBeenCalled();
});

it('offers a later attack window only after the current attack has finalized', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active', currentTurn: 2,
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: new Date(Date.now() - 1_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_sessionId, onWindow) => {
    onWindow({ status: 'resolved', turn: 1, revision: 2 });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      type: 'wolf-attack-state', status: 'resolved', currentStep: 'resolved', turn: 1, attackNumber: 1,
      revision: 4, attackId: 'wolf-attack-first', deadlineAt: new Date(Date.now()).toISOString(),
      airspaceLocked: false, parkingReleaseCondition: 'normal-movement-reopened',
    } as never);
    return vi.fn();
  });
  vi.mocked(setWolfAttackWindow).mockResolvedValue({ status: 'due', turn: 2, revision: 3 });
  renderConsole();

  const controls = await screen.findByRole('region', { name: /cycle controls/i });
  const mark = within(controls).getByRole('button', { name: 'Mark next attack window due' });
  expect(mark).toBeEnabled();
  await user.click(mark);
  expect(setWolfAttackWindow).toHaveBeenCalledWith('due', 2);
});

it('hides later attack-window authorization while an attack is pending or the printed repeat limit is reached', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 3 });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_sessionId, onWindow) => {
    onWindow({ status: 'resolved', turn: 2, revision: 4 });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      type: 'wolf-attack-state', status: 'resolved', currentStep: 'resolved', turn: 2, attackNumber: 3,
      revision: 9, attackId: 'wolf-attack-third', deadlineAt: new Date(Date.now()).toISOString(),
      airspaceLocked: false, parkingReleaseCondition: 'normal-movement-reopened',
    } as never);
    return vi.fn();
  });
  renderConsole();

  const controls = await screen.findByRole('region', { name: /cycle controls/i });
  expect(within(controls).getByRole('button', { name: 'Mark timing due' })).toBeDisabled();
  expect(within(controls).queryByRole('button', { name: 'Mark next attack window due' })).not.toBeInTheDocument();
});

it('shows committed aftermath from the existing private GM attack subscription', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({ type: 'wolf-attack-state', status: 'resolved', currentStep: 'resolved', turn: 1, attackNumber: 1,
      revision: 4, attackId: 'wolf-attack-aftermath', deadlineAt: '2026-10-04T10:00:00.000Z',
      airspaceLocked: false, calculationReceipt: { fleetDamage: [{ target: 'aegis', amount: 1,
        populationBefore: 2_500, population: 2_500, state: { damagedSystemIds: ['storage'], destroyed: false },
        draws: [{ destroyed: false, casualty: false, recycled: false,
          card: { card: '8♦', systemId: 'storage', systemName: 'Storage' } }] }],
        ranges: [], returningInstanceIds: [], survivingWolfShips: [] }, memberResults: [] } as never);
    return vi.fn();
  });

  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Private Wolf aftermath receipt' });
  expect(within(receipt).getByText('AEGIS // 1 damage')).toBeVisible();
  expect(within(receipt).getByText(/8♦.*Storage.*no casualty/i)).toBeVisible();
  expect(within(receipt).getByText(/Repair storage on AEGIS/i)).toBeVisible();
});

it('stages the private composition with automatic server targeting', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    currentTurn: 1,
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(stageWolfAttackPreparation).mockResolvedValue({
    turn: 1,
    revision: 1,
    shipIds: [...Array<string>(10).fill('wolf-fighter-wing'), ...Array<string>(5).fill('wolf-assault-transport')],
    targetMode: 'manual',
    targetAssignments: [{ cardIndex: 0, targetShipId: 'aegis' }],
    modifiers: [],
    notes: 'Private setup',
  });
  renderConsole();

  const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
  expect(preparation).toHaveTextContent(/players receive no cards/i);
  await user.clear(within(preparation).getByRole('spinbutton', { name: 'Fighter Wing count' }));
  await user.type(within(preparation).getByRole('spinbutton', { name: 'Fighter Wing count' }), '10');
  expect(within(preparation).queryByRole('combobox', { name: 'Target for Wolf card 1' })).not.toBeInTheDocument();
  expect(preparation).toHaveTextContent('Targeting is rolled by the server; no target transcription is required.');
  await user.click(within(preparation).getByRole('button', { name: 'Save private attack draft' }));

  await waitFor(() => expect(stageWolfAttackPreparation).toHaveBeenCalledWith(expect.objectContaining({
    turn: 1,
    targetMode: 'pre-rolled', targetAssignments: [],
  }), 0));
});

it('activates the GM declaration control with Enter after the due window and draft are live', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    currentTurn: 1,
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: new Date(Date.now() - 1_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_sessionId, onWindow) => {
    onWindow({ status: 'due', turn: 1, revision: 3 });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackPreparation).mockImplementation((_sessionId, onPreparation) => {
    onPreparation({
      turn: 1,
      revision: 4,
      shipIds: ['wolf-fighter-wing'],
      targetMode: 'manual',
      targetAssignments: [],
      modifiers: [],
      notes: 'ready',
    });
    return vi.fn();
  });
  vi.mocked(declareWolfAttack).mockResolvedValue({
    status: 'committed',
    type: 'wolf-attack-declaration',
    sessionId: 's1',
    requestId: 'declare-ui',
    turn: 1,
    revision: 1,
    currentStep: 'targeting',
    deadlineAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    airspaceLocked: true,
    parkedCraftCount: 2,
    announcementId: 'wolf-attack-declare-ui',
  });
  renderConsole();

  const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
  const declare = within(preparation).getByRole('button', { name: 'Declare Wolf attack' });
  const declarationStatus = within(preparation).getByRole('status');
  expect(declare).toBeEnabled();
  expect(declarationStatus).toHaveAttribute('aria-live', 'off');
  declare.focus();
  await user.keyboard('{Enter}');

  await waitFor(() => expect(declareWolfAttack).toHaveBeenCalledWith(4));
  expect(preparation).toHaveTextContent(/declared \/\/ cycle 1 \/\/ targeting step \/\/ airspace locked \/\/ 2 craft parked/i);
  expect(declarationStatus).toHaveAttribute('aria-live', 'polite');
});

function prepareLaterWolfAttackFixture(windowStatus: 'due' | 'resolved', status: 'resolved' | 'declared' = 'resolved') {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({...session, phase: 'active', currentTurn: 4,
    turnPhase: {turn: 4, teamPhaseEndsAt: new Date(Date.now() - 1000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 300000).toISOString(),
      airspace: {state: 'lifted', tickerActive: true, pressAccess: false}},
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_id, onWindow) => {
    onWindow({status: windowStatus, turn: windowStatus === 'due' ? 4 : 2, revision: 3});
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_id, onState) => {
    onState({status, turn: 2, revision: 9, preparationRevision: 1,
      currentStep: status === 'resolved' ? 'resolved' : 'boarding',
      deadlineAt: new Date(Date.now() + 300000).toISOString(), airspaceLocked: status === 'declared',
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'prior-attack'});
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackPreparation).mockImplementation((_id, onPreparation) => {
    onPreparation({turn: 4, revision: 2,
      shipIds: [...Array<string>(10).fill('wolf-fighter-wing'), ...Array<string>(5).fill('wolf-assault-transport')],
      targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: ''});
    return vi.fn();
  });
}

it('allows the current facilitator to select a later Wolf window after a resolved attack', async () => {
  const user = userEvent.setup();
  prepareLaterWolfAttackFixture('resolved');
  vi.mocked(setWolfAttackWindow).mockResolvedValue({status: 'due', turn: 4, revision: 4});
  renderConsole();
  const due = await screen.findByRole('button', {name: 'Mark next attack window due'});
  expect(due).toBeEnabled();
  due.focus();
  await user.keyboard('{Enter}');
  expect(setWolfAttackWindow).toHaveBeenCalledWith('due', 3);
});

it('allows a later Wolf declaration from a fresh due window and saved draft after resolution', async () => {
  const user = userEvent.setup();
  prepareLaterWolfAttackFixture('due');
  vi.mocked(declareWolfAttack).mockResolvedValue({status: 'committed', type: 'wolf-attack-declaration',
    sessionId: 's1', requestId: 'later-ui', turn: 4, revision: 1, currentStep: 'targeting',
    deadlineAt: new Date(Date.now() + 300000).toISOString(), airspaceLocked: true,
    parkedCraftCount: 2, announcementId: 'later-ui'});
  renderConsole();
  const declare = await screen.findByRole('button', {name: 'Declare Wolf attack'});
  expect(declare).toBeEnabled();
  await user.click(declare);
  expect(declareWolfAttack).toHaveBeenCalledWith(2);
});

it('resumes a restaged same-cycle Station repeat after a reload and declares only its survivors', async () => {
  // Y3.1 consumer: a freshly mounted GM console (as after a reload) reads the
  // finalizer's restaged survivor draft in the same cycle as the resolved attack.
  const user = userEvent.setup();
  prepareLaterWolfAttackFixture('due');
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_id, onState) => {
    onState({status: 'resolved', turn: 4, revision: 14, preparationRevision: 2, currentStep: 'resolved',
      deadlineAt: new Date(Date.now() + 300000).toISOString(), airspaceLocked: false,
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'station-attack-1'});
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackPreparation).mockImplementation((_id, onPreparation) => {
    onPreparation({turn: 4, revision: 3, shipIds: ['wolf-battlestation', 'wolf-destroyer'],
      targetMode: 'pre-rolled', targetAssignments: [], modifiers: [], notes: ''});
    return vi.fn();
  });
  vi.mocked(declareWolfAttack).mockResolvedValue({status: 'committed', type: 'wolf-attack-declaration',
    sessionId: 's1', requestId: 'station-repeat-ui', turn: 4, revision: 15, currentStep: 'targeting',
    deadlineAt: new Date(Date.now() + 300000).toISOString(), airspaceLocked: true,
    parkedCraftCount: 0, announcementId: 'station-repeat-ui'});
  renderConsole();

  const preparation = await screen.findByRole('region', {name: 'Private Wolf attack preparation'});
  await waitFor(() =>
    expect(within(preparation).getByRole('spinbutton', {name: 'Battlestation count'})).toHaveValue(1));
  expect(within(preparation).getByRole('spinbutton', {name: 'Destroyer count'})).toHaveValue(1);
  const declare = within(preparation).getByRole('button', {name: 'Declare Wolf attack'});
  expect(declare).toBeEnabled();
  await user.click(declare);
  expect(declareWolfAttack).toHaveBeenCalledTimes(1);
  expect(declareWolfAttack).toHaveBeenCalledWith(3);
});

it('keeps a later Wolf declaration disabled while the earlier attack remains unresolved', async () => {
  prepareLaterWolfAttackFixture('due', 'declared');
  renderConsole();
  expect(await screen.findByRole('button', {name: 'Declare Wolf attack'})).toBeDisabled();
  expect(declareWolfAttack).not.toHaveBeenCalled();
});

it('lets the live GM close targeting and enter Long Range on the existing attack deadline', async () => {
  const user = userEvent.setup();
  const deadlineAt = '2026-09-24T20:00:00.000Z';
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-24T19:45:00.000Z',
      openAirspaceEndsAt: deadlineAt,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 4, preparationRevision: 2,
      currentStep: 'targeting', deadlineAt, airspaceLocked: true,
      parkedCraftIds: ['starlight'], launchedCraftIds: [],
    });
    return vi.fn();
  });
  vi.mocked(advanceWolfAttackToLongRange).mockResolvedValue({
    status: 'committed', type: 'wolf-attack-stage-advance', sessionId: 's1',
    requestId: 'advance-ui', turn: 1, revision: 5, previousStep: 'targeting',
    currentStep: 'long-range', deadlineAt,
  } as never);
  renderConsole();

  const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
  // #617: the facilitator reads the attack deadline as a clock time, never the raw ISO instant.
  const clock = String.raw`\d{1,2}[:.]\d{2}[:.]00(\s?[AaPp]\.?\s?[Mm]\.?)?`;
  await waitFor(() => expect(preparation).toHaveTextContent(
    new RegExp(`Declaration // committed // Cycle 1 // Targeting // deadline ${clock}`, 'u')));
  expect(preparation).toHaveTextContent(new RegExp(`Current revision 4 // Targeting // deadline ${clock}`, 'u'));
  // #617 round 3: the step reads by its label, never its id.
  expect(preparation).not.toHaveTextContent('// targeting //');
  expect(within(preparation).queryByText(new RegExp(`deadline ${deadlineAt}`))).not.toBeInTheDocument();
  const recovery = within(preparation).getByRole('button', { name: 'Recover targeting progress' });
  expect(recovery.closest('details')).not.toHaveAttribute('open');
  expect(recovery).not.toBeVisible();
  await user.click(within(preparation).getByText('Attack progress recovery'));
  const advance = within(preparation).getByRole('button', { name: 'Recover targeting progress' });
  expect(advance).toBeDisabled();
  const reason = within(preparation).getByRole('textbox', { name: 'Attack recovery reason' });
  await user.type(reason, 'Retry the committed targeting transition.');
  expect(advance).toBeDisabled();
  await user.click(within(preparation).getByRole('checkbox', {
    name: 'I confirm advancing the resolved targeting stage into Long Range.',
  }));
  expect(advance).toBeEnabled();
  expect(preparation).not.toHaveTextContent(/calculationReceipt|rosterIndex|die:/i);
  advance.focus();
  await user.keyboard('{Enter}');

  await waitFor(() => expect(advanceWolfAttackToLongRange).toHaveBeenCalledWith(
    1, 4, 'Retry the committed targeting transition.', true,
  ));
  expect(preparation).toHaveTextContent(new RegExp(`Targeting closed // Long Range // deadline ${clock}`, 'u'));
  expect(preparation).not.toHaveTextContent(`deadline ${deadlineAt}`);
});

it.each([
  { name: 'shows', blockerRevision: 4, visible: true },
  { name: 'hides an earlier', blockerRevision: 3, visible: false },
])('#611 $name server hold on the Wolf attack with its cause and remedy', async ({ blockerRevision, visible }) => {
  const deadlineAt = '2026-09-24T20:00:00.000Z';
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession, phase: 'active', currentTurn: 1,
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2026-09-24T19:45:00.000Z', openAirspaceEndsAt: deadlineAt,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 4, preparationRevision: 2,
      currentStep: 'targeting', deadlineAt, airspaceLocked: true,
      parkedCraftIds: [], launchedCraftIds: [],
      resolutionBlocker: {
        revision: blockerRevision, turn: 1, step: 'targeting',
        message: 'The current Dione maintenance authority is missing or malformed.',
        remedy: 'Use Attack progress recovery to enter Long Range.',
      },
    });
    return vi.fn();
  });
  renderConsole();

  const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
  const hold = within(preparation).queryByRole('region', { name: 'Wolf attack hold' });
  if (!visible) {
    expect(hold).toBeNull();
    return;
  }
  expect(hold).not.toBeNull();
  expect(hold).toHaveTextContent('Attack held // targeting');
  expect(hold).toHaveTextContent('The current Dione maintenance authority is missing or malformed.');
  expect(hold).toHaveTextContent('Use Attack progress recovery to enter Long Range.');
});

// #624: a hold whose cause was fixed on the session record is released only
// when the lifecycle runs again; the facilitator's Re-check runs it now.
it('#624 lets the facilitator re-check a held Wolf attack at the revision it shows', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(recheckWolfAttackHold).mockResolvedValue({ status: 'released', sessionId: 's1', revision: 5 } as never);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 4, preparationRevision: 2, currentStep: 'targeting',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      resolutionBlocker: { revision: 4, turn: 1, step: 'targeting',
        message: 'The current Dione maintenance authority is malformed.', remedy: 'Correct the record named above.' },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Wolf attack hold' });
  await user.click(within(hold).getByRole('button', { name: 'Re-check attack' }));
  await waitFor(() => expect(recheckWolfAttackHold).toHaveBeenCalledWith(4));
  expect(await within(hold).findByText('Hold released // the attack continues.')).toBeVisible();
});

// #596 (596-A9): a boarding held on a record no facilitator control corrects is settled from the table's result.
// Round 2 (review MF1, MF2, MF3): the offer names only the committed Philia, with each holder's counts and bounds.
const settleableHolders = [
  { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 2, max: 4, allReturned: 4, bounded: true },
  { kind: 'craft', id: 'philia', teamsNow: null, committed: 1, min: 2, max: 3, allReturned: 3, bounded: true },
] as const;
function streamSettleableBoardingHold(cause: 'boarding-stored-record' | undefined,
  holders: readonly WolfBoardingSettlementHolder[] = settleableHolders) {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 9, preparationRevision: 2, currentStep: 'boarding',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      resolutionBlocker: { revision: 9, turn: 1, step: 'boarding',
        message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
        remedy: 'No facilitator control in the app corrects this record.',
        ...(cause ? { cause, settlementTargets: [{ targetShipId: 'aegis', boardingParties: 20,
          craftIds: holders.filter((holder) => holder.kind === 'craft').map((holder) => holder.id),
          holders }] } : {}) },
    });
    return vi.fn();
  });
}

it('#596 settles a held boarding from the table result the facilitator enters, at the revision it shows', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record');
  vi.mocked(settleWolfBoarding).mockResolvedValue({ status: 'committed', type: 'wolf-boarding-settlement',
    sessionId: 's1', requestId: 'r1', attackId: 'wolf-attack-1', turn: 1, revision: 10 } as never);
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Wolf attack hold' });
  const settlement = within(hold).getByRole('group', { name: 'Settle boarding at the table' });
  const settle = within(settlement).getByRole('button', { name: 'Settle boarding' });
  expect(within(settlement).getByText('AEGIS // 20 boarding parties')).toBeVisible();
  expect(settle).toBeDisabled();
  await user.type(within(settlement).getByLabelText('AEGIS surviving boarding parties'), '2');
  // Round 2 (review MF3): each holder starts at every committed team back aboard, and the Pallas, which committed
  // nothing, is not offered.
  const aegisAfter = within(settlement).getByLabelText('AEGIS Security Teams after the boarding');
  const philiaAfter = within(settlement).getByLabelText('Philia Security Teams after the boarding');
  expect(aegisAfter).toHaveValue(4);
  expect(philiaAfter).toHaveValue(3);
  expect(within(settlement).queryByLabelText('Pallas Security Teams after the boarding')).toBeNull();
  await user.clear(aegisAfter);
  await user.type(aegisAfter, '3');
  await user.clear(philiaAfter);
  await user.type(philiaAfter, '2');
  expect(within(settlement).getByRole('checkbox',
    { name: 'The Rosal Militia Leader died on the front line at the AEGIS' })).not.toBeChecked();
  expect(settle).toBeDisabled();
  await user.type(within(settlement).getByLabelText('Settlement reason'), 'Resolved at the battle table.');
  // Round 2 (review MF3): the first click asks ARE YOU SURE? with the damage and Security Team changes.
  await user.click(settle);
  expect(settleWolfBoarding).not.toHaveBeenCalled();
  expect(settle).toHaveAccessibleName(
    'ARE YOU SURE? // AEGIS: 2 damage, Security Teams 4 to 3, Philia Security Teams 3 to 2');
  await user.click(settle);

  await waitFor(() => expect(settleWolfBoarding).toHaveBeenCalledWith(9, 'Resolved at the battle table.', [{
    targetShipId: 'aegis', survivingBoardingParties: 2, securityTeams: 3, craftSecurityTeams: { philia: 2 },
    militiaLeaderKilled: false }]));
  expect(await within(hold).findByText('Boarding settled // the attack resolves from the table result.')).toBeVisible();
});

// #596 round 2 (review MF3): the settlement form shows each holder's counts, bounds and change, requires every offered
// holder within its bounds, and sends only after a second ARE YOU SURE? click.
it('#596 shows each holder\'s teams now, committed teams, bounds and change in the settlement form', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record');
  renderConsole();

  const settlement = within(await screen.findByRole('region', { name: 'Wolf attack hold' }))
    .getByRole('group', { name: 'Settle boarding at the table' });
  const aegis = within(settlement).getByRole('group', { name: 'AEGIS Security Teams' });
  const philia = within(settlement).getByRole('group', { name: 'Philia Security Teams' });
  expect(within(aegis).getByText('Aboard now 2 // committed 2 // 4 before the boarding')).toBeVisible();
  expect(within(aegis).getByText('Allowed 2 to 4')).toBeVisible();
  expect(within(aegis).getByText('4 to 4 // none lost')).toBeVisible();
  expect(within(philia).getByText('Aboard now: record unreadable // committed 1 // 3 before the boarding')).toBeVisible();
  expect(within(philia).getByText('Allowed 2 to 3')).toBeVisible();
  await user.clear(within(philia).getByLabelText('Philia Security Teams after the boarding'));
  await user.type(within(philia).getByLabelText('Philia Security Teams after the boarding'), '2');
  expect(within(philia).getByText('3 to 2 // 1 lost')).toBeVisible();
  expect(within(settlement).queryByText(/Leave a docked craft blank/)).toBeNull();
});

it('#596 marks a holder no record bounds and accepts any count for it', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record', [
    { kind: 'ship', id: 'aegis', teamsNow: 2, committed: null, min: 2, max: 99, allReturned: null, bounded: false },
    { kind: 'craft', id: 'philia', teamsNow: null, committed: null, min: 0, max: 99, allReturned: null, bounded: false },
  ]);
  renderConsole();

  const settlement = within(await screen.findByRole('region', { name: 'Wolf attack hold' }))
    .getByRole('group', { name: 'Settle boarding at the table' });
  const philia = within(settlement).getByRole('group', { name: 'Philia Security Teams' });
  expect(within(philia).getByText('Aboard now: record unreadable // committed: record unreadable')).toBeVisible();
  expect(within(philia).getByText('Allowed 0 to 99 // not bounded: its record cannot be read')).toBeVisible();
  const after = within(philia).getByLabelText('Philia Security Teams after the boarding');
  expect(after).toHaveValue(null);
  await user.type(after, '7');
  expect(within(philia).getByText('7 after the boarding // change cannot be read')).toBeVisible();
});

it('#596 will not send a settlement with a holder left blank or outside its bounds', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record');
  renderConsole();

  const settlement = within(await screen.findByRole('region', { name: 'Wolf attack hold' }))
    .getByRole('group', { name: 'Settle boarding at the table' });
  const settle = within(settlement).getByRole('button', { name: 'Settle boarding' });
  await user.type(within(settlement).getByLabelText('AEGIS surviving boarding parties'), '2');
  await user.type(within(settlement).getByLabelText('Settlement reason'), 'Resolved at the battle table.');
  expect(settle).toBeEnabled();
  const philiaAfter = within(settlement).getByLabelText('Philia Security Teams after the boarding');
  await user.clear(philiaAfter);
  expect(settle).toBeDisabled();
  await user.type(philiaAfter, '4');
  expect(settle).toBeDisabled();
  await user.clear(philiaAfter);
  await user.type(philiaAfter, '1');
  expect(settle).toBeDisabled();
  const aegisAfter = within(settlement).getByLabelText('AEGIS Security Teams after the boarding');
  await user.clear(philiaAfter);
  await user.type(philiaAfter, '2');
  await user.clear(aegisAfter);
  await user.type(aegisAfter, '5');
  expect(settle).toBeDisabled();
  await user.clear(aegisAfter);
  await user.type(aegisAfter, '2');
  expect(settle).toBeEnabled();
});

it('#596 cancels the settlement ARE YOU SURE? with Escape, sending nothing', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record');
  renderConsole();

  const settlement = within(await screen.findByRole('region', { name: 'Wolf attack hold' }))
    .getByRole('group', { name: 'Settle boarding at the table' });
  await user.type(within(settlement).getByLabelText('AEGIS surviving boarding parties'), '0');
  await user.type(within(settlement).getByLabelText('Settlement reason'), 'Resolved at the battle table.');
  const settle = within(settlement).getByRole('button', { name: 'Settle boarding' });
  await user.click(settle);
  expect(settle).toHaveAccessibleName(
    'ARE YOU SURE? // AEGIS: 0 damage, Security Teams 4 to 4, Philia Security Teams 3 to 3');
  await user.keyboard('{Escape}');

  expect(settle).toHaveAccessibleName('Settle boarding');
  expect(settleWolfBoarding).not.toHaveBeenCalled();
});

// #596 round 3 (re-check R2-N2): leaving the button and editing a field each cancel the ARE YOU SURE? state.
it('#596 cancels the settlement ARE YOU SURE? when the facilitator leaves the button or edits a field', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record');
  renderConsole();

  const settlement = within(await screen.findByRole('region', { name: 'Wolf attack hold' }))
    .getByRole('group', { name: 'Settle boarding at the table' });
  await user.type(within(settlement).getByLabelText('AEGIS surviving boarding parties'), '2');
  await user.type(within(settlement).getByLabelText('Settlement reason'), 'Resolved at the battle table.');
  const settle = within(settlement).getByRole('button', { name: 'Settle boarding' });
  await user.click(settle);
  expect(settle).toHaveAccessibleName(/^ARE YOU SURE\? \/\/ /);
  await user.tab();
  expect(settle).toHaveAccessibleName('Settle boarding');
  await user.click(settle);
  expect(settle).toHaveAccessibleName(/^ARE YOU SURE\? \/\/ /);
  // A change that reaches the form while focus stays on the button (C4): the edit itself cancels.
  fireEvent.change(within(settlement).getByLabelText('AEGIS Security Teams after the boarding'), { target: { value: '3' } });
  expect(settle).toHaveFocus();
  expect(settle).toHaveAccessibleName('Settle boarding');
  await user.click(settle);

  expect(settleWolfBoarding).not.toHaveBeenCalled();
  expect(settle).toHaveAccessibleName(/^ARE YOU SURE\? \/\/ AEGIS: 2 damage, Security Teams 4 to 3/);
});

// #596 round 3 (re-check R2-N1): an unreadable Militia choice keeps the ship's top bound and widens only its bottom.
it('#596 says an AEGIS whose Militia choice cannot be read keeps its top bound', async () => {
  streamSettleableBoardingHold('boarding-stored-record', [
    { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 0, max: 4, allReturned: 4, bounded: false },
    { kind: 'craft', id: 'philia', teamsNow: null, committed: 1, min: 2, max: 3, allReturned: 3, bounded: true },
  ]);
  renderConsole();

  const settlement = within(await screen.findByRole('region', { name: 'Wolf attack hold' }))
    .getByRole('group', { name: 'Settle boarding at the table' });
  const aegis = within(settlement).getByRole('group', { name: 'AEGIS Security Teams' });
  expect(within(aegis).getByText('Allowed 0 to 4 // the Militia choice cannot be read, so the lowest count allows ' +
    'every loss on the front line')).toBeVisible();
  expect(within(aegis).queryByText(/its record cannot be read/)).toBeNull();
});

// #596 round 3 (re-check notes): the Settle button says the request is in flight, and a failure points to Re-check.
it('#596 says the settlement is in flight and points a failed settlement to Re-check attack', async () => {
  const user = userEvent.setup();
  streamSettleableBoardingHold('boarding-stored-record');
  let refuse: (error: Error) => void = () => undefined;
  vi.mocked(settleWolfBoarding).mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Wolf attack hold' });
  const settlement = within(hold).getByRole('group', { name: 'Settle boarding at the table' });
  await user.type(within(settlement).getByLabelText('AEGIS surviving boarding parties'), '2');
  await user.type(within(settlement).getByLabelText('Settlement reason'), 'Resolved at the battle table.');
  const settle = within(settlement).getByRole('button', { name: 'Settle boarding' });
  await user.click(settle);
  await user.click(settle);

  expect(settle).toHaveAccessibleName('Settling boarding…');
  expect(settle).toBeDisabled();
  await act(async () => { refuse(new Error('The AEGIS can end this boarding with 2 to 4 Security Teams.')); });
  expect(await within(hold).findByText('Settlement refused // use Re-check attack to read the hold\'s current ' +
    'figures, then settle again.')).toBeVisible();
});

it('#596 shows the facilitator the stored table settlement with each holder\'s Security Teams before and after', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'resolved', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'resolved',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: false, parkedCraftIds: [], launchedCraftIds: [],
      attackId: 'wolf-attack-1',
      boardingSettlement: { attackId: 'wolf-attack-1', turn: 1, actorUid: 'gm-1',
        reason: 'Resolved at the battle table.', settledAt: '2026-09-24T19:30:00.000Z', replacedHeldDraw: false,
        targets: [{ targetShipId: 'aegis', boardingParties: 20, survivingBoardingParties: 2, damage: 2,
          militiaLeaderKilled: false, holders: [
            { kind: 'ship', id: 'aegis', committed: 2, before: 4, after: 3, bounded: true },
            { kind: 'craft', id: 'philia', committed: 1, before: 3, after: 2, bounded: true }] }] },
    });
    return vi.fn();
  });
  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Boarding settled at the table' });
  expect(within(receipt).getByText('Reason // Resolved at the battle table.')).toBeVisible();
  expect(within(receipt).getByText('AEGIS // 20 boarding parties // 2 survived // 2 damage')).toBeVisible();
  expect(within(receipt).getByText('AEGIS Security Teams // 4 to 3 // 1 lost')).toBeVisible();
  expect(within(receipt).getByText('Philia Security Teams // 3 to 2 // 1 lost')).toBeVisible();
});

// #596 round 3 (re-check notes): the receipt's "not bounded" marker follows the stored flag, so an AEGIS bounded only
// by an unreadable Militia choice says so beside its before and after.
it('#596 marks a settled holder the Militia choice left unbounded on the facilitator\'s receipt', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'resolved', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'resolved',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: false, parkedCraftIds: [], launchedCraftIds: [],
      attackId: 'wolf-attack-1',
      boardingSettlement: { attackId: 'wolf-attack-1', turn: 1, actorUid: 'gm-1',
        reason: 'Resolved at the battle table.', settledAt: '2026-09-24T19:30:00.000Z', replacedHeldDraw: false,
        targets: [{ targetShipId: 'aegis', boardingParties: 20, survivingBoardingParties: 2, damage: 2,
          militiaLeaderKilled: false, holders: [
            { kind: 'ship', id: 'aegis', committed: 2, before: 4, after: 1, bounded: false },
            { kind: 'craft', id: 'philia', committed: null, before: null, after: 2, bounded: false },
            { kind: 'craft', id: 'pallas', committed: 1, before: 1, after: 1, bounded: true }] }] },
    });
    return vi.fn();
  });
  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Boarding settled at the table' });
  expect(within(receipt).getByText('AEGIS Security Teams // 4 to 1 // 3 lost // not bounded below: the Militia ' +
    'choice could not be read')).toBeVisible();
  expect(within(receipt).getByText('Philia Security Teams // 2 after // not bounded: its record could not be read'))
    .toBeVisible();
  expect(within(receipt).getByText('Pallas Security Teams // 1 to 1 // none lost')).toBeVisible();
});

it('#596 offers no table settlement for a boarding hold the facilitator resource controls clear', async () => {
  streamSettleableBoardingHold(undefined);
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Wolf attack hold' });
  expect(within(hold).getByRole('button', { name: 'Re-check attack' })).toBeVisible();
  expect(within(hold).queryByRole('group', { name: 'Settle boarding at the table' })).toBeNull();
  expect(within(hold).queryByRole('button', { name: 'Settle boarding' })).toBeNull();
});

// #635: the facilitator releases a range whose locked dice belong to a former Battle Sheet operator.
it('#635 lets the facilitator release a range held for a former Battle Sheet operator at the turn and revision it shows', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(releaseWolfRangeLock).mockResolvedValue({ status: 'committed', currentStep: 'medium-range' } as never);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'targets-required', actors: [], actionCount: 1, selectedActionCount: 1,
          reason: 'lock-holder-not-operator' } },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Range release' });
  // R2-N1: the hold says who could still assign, true whoever left and however
  // (no successor, AEGIS in the other part, or a seat nobody holds aboard AEGIS).
  expect(hold).toHaveTextContent('Nobody holds the AEGIS Battle Sheet in this attack now, ' +
    'so nobody can assign these locked dice yet.');
  expect(hold).toHaveTextContent('If an Executive Officer, or with none seated the Admiral, takes it aboard AEGIS, ' +
    'they can still assign them.');
  expect(hold).not.toHaveTextContent(/changed hands/i);
  await user.click(within(hold).getByRole('button', { name: 'Release range' }));
  await waitFor(() => expect(releaseWolfRangeLock).toHaveBeenCalledWith('long-range', 1, 7));
  expect(await within(hold).findByText('Range released // its locked dice resolved with no targets.')).toBeVisible();
});

// #635 (batch C risk review 3, R3-N2): with AEGIS destroyed nobody can take the
// Battle Sheet aboard it, so the hold must not promise that someone still can.
it('#635 says nobody can assign the locked dice once AEGIS is destroyed', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1,
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } } } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'targets-required', actors: [], actionCount: 1, selectedActionCount: 1,
          reason: 'lock-holder-not-operator' } },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Range release' });
  expect(hold).toHaveTextContent('AEGIS is destroyed, so nobody can take the Battle Sheet aboard it ' +
    'to assign these locked dice.');
  expect(hold).not.toHaveTextContent(/can still assign/i);
  expect(within(hold).getByRole('button', { name: 'Release range' })).toBeEnabled();
});

// #635 (batch C risk review 3, R3-S1): a seated Battle Sheet operator who is
// offline or away keeps the choice of targets, so Release range stays closed.
// The facilitator sees who holds the dice, that they are absent, and the way
// forward: kick reaches only a connected player, so an offline player who has
// left needs a replacement role, which frees the seat and opens the release.
it('#635 names the absent operator holding locked dice and the replacement role that opens the release', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'xo-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
      assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'targets-required', actors: [{ uid: 'xo-1', connected: false }],
          actionCount: 1, selectedActionCount: 1, reason: 'lock-holder-away' } },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Range held for an absent operator' });
  expect(hold).toHaveTextContent('Mira, the Executive Officer, holds these locked dice and is offline.');
  expect(hold).toHaveTextContent('Release range stays closed while they hold the seat, because the choice of ' +
    'targets is still theirs. When they return to the Battle Sheet, they assign the dice.');
  // Batch C risk review 4, R4-N1: freeing the Executive Officer's seat hands the
  // Battle Sheet to an Admiral seated aboard AEGIS, if there is one, so the
  // remedy no longer promises that Release range opens.
  expect(hold).toHaveTextContent('If they have left the game, record them removed in Facilitator replacement ' +
    'roles, then assign them a replacement role. That frees the seat: an Admiral seated aboard AEGIS then takes ' +
    'the Battle Sheet and assigns these dice; with none, Release range opens here.');
  expect(hold).toHaveTextContent('Kick works only on a connected player.');
  expect(within(hold).queryByRole('button', { name: 'Release range' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Range release' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Facilitator replacement roles' })).toBeVisible();
});

// Batch C risk review 4, R4-N1: with an Admiral seated aboard AEGIS, freeing the
// absent Executive Officer's seat makes the Admiral the Battle Sheet operator
// (#628), so Release range stays closed. The remedy says what happens instead.
// An absent Admiral has no successor, so freeing their seat does open the release.
it.each([
  ['executive-officer', 'Executive Officer', 'That frees the seat: an Admiral seated aboard AEGIS then takes the ' +
    'Battle Sheet and assigns these dice; with none, Release range opens here.'],
  ['admiral', 'Admiral', 'That frees the seat and opens Release range here.'],
] as const)('R4-N1 says what freeing an absent %s\'s seat does to the locked dice', async (operatorRole, operatorName, remedy) => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      { uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: operatorRole,
        assignedRoleId: operatorRole, activeConsoleRoleId: operatorRole, connected: false,
        joinedAt: '2026-01-01T00:01:00.000Z' },
      { uid: 'admiral-1', sessionId: 's1', displayName: 'Tove', role: 'player', seatId: 'admiral',
        assignedRoleId: 'admiral', activeConsoleRoleId: null, connected: true, joinedAt: '2026-01-01T00:02:00.000Z' },
    ].filter((player) => operatorRole === 'executive-officer' || player.uid === 'operator-1') as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: operatorRole, commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'targets-required', actors: [{ uid: 'operator-1', connected: false }],
          actionCount: 1, selectedActionCount: 1, reason: 'lock-holder-away' } },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Range held for an absent operator' });
  expect(hold).toHaveTextContent(`Mira, the ${operatorName}, holds these locked dice and is offline.`);
  expect(hold).toHaveTextContent(remedy);
  if (operatorRole === 'executive-officer') {
    expect(hold).not.toHaveTextContent('That frees the seat and opens Release range here.');
  }
});

// #596 (596-A1, 596-A2): a range waits for a Battle Sheet operator who still
// holds the console while offline, so the facilitator is told who the range
// waits for, why, and that it goes on by itself once the server releases their
// seat. It offers no replacement remedy: the server refuses one for a player
// whose seat it opened, and before that the operator can still return.
it.each([
  ['executive-officer', 'Executive Officer'],
  ['admiral', 'Admiral'],
] as const)('#596 says a range waits for the offline %s and goes on once their seat is released', async (operatorRole, operatorName) => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: operatorRole,
      assignedRoleId: operatorRole, activeConsoleRoleId: operatorRole, connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: operatorRole, commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'pending', actors: [{ uid: 'operator-1', connected: false }],
          actionCount: 1 } },
    });
    return vi.fn();
  });
  renderConsole();

  const wait = await screen.findByRole('region', { name: 'Range waiting for an offline operator' });
  expect(wait).toHaveTextContent('Range waiting // long range');
  expect(wait).toHaveTextContent(`Mira, the ${operatorName}, holds the AEGIS Battle Sheet and is offline.`);
  expect(wait).toHaveTextContent('The range waits while the server still holds their seat, so a short drop never ' +
    'costs the fleet its AEGIS weapons.');
  expect(wait).toHaveTextContent('If they do not reconnect, the server releases their seat within about a minute ' +
    'and the range goes on without the AEGIS weapons. The fleet, and the operator when they return, read why.');
  expect(wait).not.toHaveTextContent('replacement');
});

// #596 (0.6.1 risk review B1): the lease sweep keeps an offline Executive
// Officer's role, so #628's fail-closed rule keeps them as the Battle Sheet
// operator and the range goes on without the AEGIS weapons, even with an
// Admiral at the AEGIS console. The copy must not say the Admiral takes over.
it('#596 says the range goes on without the AEGIS weapons once an offline Executive Officer\'s seat is released, not that an Admiral takes it', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
      assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'pending', actors: [{ uid: 'operator-1', connected: false }],
          actionCount: 1 } },
    });
    return vi.fn();
  });
  renderConsole();

  const wait = await screen.findByRole('region', { name: 'Range waiting for an offline operator' });
  expect(wait).toHaveTextContent('If they do not reconnect, the server releases their seat within about a minute ' +
    'and the range goes on without the AEGIS weapons. The fleet, and the operator when they return, read why.');
  expect(wait).not.toHaveTextContent(/Admiral/);
});

// #596 (0.6.1): a support choice record the server cannot read holds the range.
// The facilitator sees a section that says so, instead of nothing.
it('#596 shows the facilitator a range held on a support record the server cannot read', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'short-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'short-range', status: 'pending', actors: [{ uid: 'operator-1', connected: true }],
          actionCount: 0, reason: 'support-record-unreadable' } },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Range held on a support record' });
  expect(hold).toHaveTextContent('Range held // short range');
  expect(hold).toHaveTextContent('A support choice recorded for this range cannot be read, so the server cannot ' +
    'resolve the range and the attack stays here.');
  expect(hold).toHaveTextContent('No facilitator control in the app corrects this record.');
});

// #596 (0.6.2, the 0.6.1 review's N3, B4 and R2-N2): every cause that holds a range gives the facilitator a section
// that names it and the remedy, from the range hold itself, beside any operator reason the summary shows.
describe('#596 a held range always says why', () => {
  const showHold = (summaryRange: Record<string, unknown>, rangeHold: Record<string, unknown>) => {
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([
        { uid: 'recycler-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'capybara-recycler',
          assignedRoleId: 'capybara-recycler', activeConsoleRoleId: 'capybara-recycler', connected: true,
          joinedAt: '2026-01-01T00:01:00.000Z' },
        { uid: 'recycler-2', sessionId: 's1', displayName: 'Tovah', role: 'player', assignedRoleId: 'capybara-recycler',
          connected: false, joinedAt: '2026-01-01T00:02:00.000Z' },
      ] as never);
      return vi.fn();
    });
    vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
      onState({
        status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'short-range',
        deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
        decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
          commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
          range: { range: 'short-range', status: 'pending', actors: [], ...summaryRange } },
        rangeHold: { range: 'short-range', ...rangeHold },
      } as never);
      return vi.fn();
    });
    renderConsole();
  };

  it('shows the support record section beside a missing Executive Officer (R2-N2, probe O1)', async () => {
    showHold({ actionCount: 1, reason: 'no-current-executive-officer' }, { reason: 'support-record-unreadable' });
    const hold = await screen.findByRole('region', { name: 'Range held on a support record' });
    expect(hold).toHaveTextContent('A support choice recorded for this range cannot be read');
  });

  it('names an AEGIS maintenance record that holds the range', async () => {
    showHold({ reason: 'aegis-maintenance-unreadable' }, { reason: 'aegis-maintenance-unreadable' });
    const hold = await screen.findByRole('region', { name: 'Range held on the AEGIS maintenance record' });
    expect(hold).toHaveTextContent('Range held // short range');
    expect(hold).toHaveTextContent('The AEGIS maintenance record cannot be read, or is dated after the current ' +
      'cycle, so the server cannot tell which AEGIS weapons are charged and the attack stays here.');
    expect(hold).toHaveTextContent('No facilitator control in the app corrects this record.');
  });

  it.each([
    ['maliades', 'Maliades'], ['pdf-escort-fighter-wing', 'P.D.F. Escort Fighter Wing'],
    ['aegis-fighter-wings', 'AEGIS fighter wing'],
  ])('names a %s state that holds the range', async (sourceId, name) => {
    showHold({ actionCount: 0, reason: 'support-state-unreadable' }, { reason: 'support-state-unreadable', sourceId });
    const hold = await screen.findByRole('region', { name: 'Range held on a support state' });
    expect(hold).toHaveTextContent(`The ${name} state for this attack cannot be read, so the server cannot ` +
      'resolve the range and the attack stays here.');
    expect(hold).toHaveTextContent('No facilitator control in the app corrects this record.');
  });

  // 0.6.3 (release security review N1): an escape record that does not read names its player and the repair.
  it('names the player whose escape record holds the range and the repair', async () => {
    showHold({ actionCount: 0, reason: 'escape-record-unreadable' }, { reason: 'escape-record-unreadable',
      holders: [{ uid: 'recycler-2', connected: false }] });
    const hold = await screen.findByRole('region', { name: 'Range held on an escape record' });
    expect(hold).toHaveTextContent('Range held // short range');
    expect(hold).toHaveTextContent("Tovah's escape record cannot be read, so the server cannot tell which roles " +
      'they hold and the attack stays here.');
    expect(hold).toHaveTextContent('Tovah // Reconnect pending');
    expect(hold).toHaveTextContent('Choose them as the Player record in Facilitator replacement roles and use ' +
      'Repair escape record. The range then resolves.');
  });

  // 0.6.3 (#596 item 4): each other cause that holds the range names itself.
  it.each([
    ['support-launch-unrecorded', 'maliades', 'Range held on a launch choice',
      'The Maliades is launched, but its launch choice for this attack is missing or does not match this attack and ' +
      'cycle, so the server cannot resolve the range and the attack stays here.'],
    ['support-launch-unrecorded', 'fighter-wing-alpha', 'Range held on a launch choice',
      'The Alpha Fighter Wing is launched, but its launch choice'],
    ['support-custody-missing', 'maliades', 'Range held on craft custody',
      'The Maliades is launched, but no player has custody of it on record, so the server cannot resolve the range ' +
      'and the attack stays here.'],
    // Lane risk review N6: the cause names each way a choice stops matching, not only its holder and dock.
    ['support-choice-mismatch', 'highwall', 'Range held on a support choice',
      'The Highwall choice recorded for this range no longer matches its craft: who holds it or where it is docked ' +
      'changed, or it can no longer fire as chosen, so the server cannot resolve the range and the attack stays here.'],
    ['support-choice-mismatch', 'gorgoneion-missile-array', 'Range held on a support choice',
      'The Gorgoneion Missile Array choice recorded for this range no longer matches its craft: who holds it or where ' +
      'it is docked changed, or it can no longer fire as chosen, so the server'],
    // The Boa's choice is read with the Wolf ship it targeted, which may no longer be a contact.
    ['support-choice-mismatch', 'boa', 'Range held on a support choice',
      'The Boa choice recorded for this range no longer matches its craft: who holds it or where it is docked ' +
      'changed, or the Wolf ship it targeted is no longer a contact, so the server'],
  ])('names a %s hold for the %s', async (reason, sourceId, region, text) => {
    showHold({ actionCount: 0, reason }, { reason, sourceId });
    const hold = await screen.findByRole('region', { name: region });
    expect(hold).toHaveTextContent(text);
    expect(hold).toHaveTextContent('No facilitator control in the app corrects this record.');
  });

  it.each([
    ['aegis-damage-unreadable', 'Range held on the AEGIS damage record',
      'The AEGIS damage record cannot be read, so the server cannot tell which AEGIS systems work and the attack ' +
      'stays here.'],
    ['aegis-upgrades-unreadable', 'Range held on the AEGIS upgrade record',
      'The AEGIS upgrade record cannot be read, so the server cannot tell which AEGIS weapons are fitted and the ' +
      'attack stays here.'],
  ])('names a %s hold', async (reason, region, text) => {
    showHold({ reason }, { reason });
    const hold = await screen.findByRole('region', { name: region });
    expect(hold).toHaveTextContent(text);
    expect(hold).toHaveTextContent('No facilitator control in the app corrects this record.');
  });

  // 0.6.3 (#596 item 3): the Gorgoneion Captain is itself a replacement role, so the replacement remedy does not
  // settle it; the section names both Captains and what does.
  it('names two Gorgoneion Captains and what settles them', async () => {
    showHold({ actionCount: 0, reason: 'support-holder-ambiguous' }, { reason: 'support-holder-ambiguous',
      roleId: 'gorgoneion-captain', holders: [{ uid: 'recycler-1', connected: true }, { uid: 'recycler-2', connected: false }] });
    const hold = await screen.findByRole('region', { name: 'Range held on a shared support role' });
    expect(hold).toHaveTextContent('Mira and Tovah each hold the Gorgoneion Captain role');
    expect(hold).toHaveTextContent('Mira // Connected at last server update');
    expect(hold).toHaveTextContent('Tovah // Reconnect pending');
    expect(hold).toHaveTextContent('The Gorgoneion Captain is itself a replacement role, so Facilitator replacement ' +
      'roles cannot settle this. A connected Captain who should not hold it can use Leave session, which ends the ' +
      'role, or Kick removes them. A Captain whose reconnect is pending keeps the role until they return, and the ' +
      'range waits for that.');
    expect(hold).not.toHaveTextContent('Record all but one');
  });

  // Round 2 (risk review B1): this row now has every holder connected, the only case the replacement-role remedy
  // settles; the offline case below has its own copy. The row's own assertions are unchanged.
  it('names the players who share a support role and how to settle it', async () => {
    showHold({ actionCount: 0, reason: 'support-holder-ambiguous' }, { reason: 'support-holder-ambiguous',
      roleId: 'capybara-recycler', holders: [{ uid: 'recycler-1', connected: true }, { uid: 'recycler-2', connected: true }] });
    const hold = await screen.findByRole('region', { name: 'Range held on a shared support role' });
    expect(hold).toHaveTextContent('Mira and Tovah each hold the Capybara Recycler role, so the server cannot ' +
      'tell whose support choice it is and the attack stays here.');
    expect(hold).toHaveTextContent('Mira // Connected at last server update');
    expect(hold).toHaveTextContent('Tovah // Connected at last server update');
    expect(hold).toHaveTextContent('Record all but one of them removed in Facilitator replacement roles, then ' +
      'assign each a replacement role. The range then reads one holder.');
  });

  // #596 round 3 (risk review R2-B1, probes N3b to N3g; replaces the round-2 row, whose copy said no control ends an
  // offline holder's claim). 0.6.3 (596-A14): Facilitator replacement roles now ends the claim of a holder whose
  // reconnect is pending even when their station record is out of date, so the round-3 copy, which said the
  // facilitator waits for a holder it refused, is no longer true. These rows change in their own test commit, before
  // the copy, and now pin that the wait sentence is gone. Presence uses the decision row's words (R2-N5).
  const OFFLINE_REMEDY = 'Facilitator replacement roles ends the claim of a holder whose reconnect is pending, even ' +
    'when their station record is out of date. Record all but one holder removed there, starting with those whose ' +
    'reconnect is pending, then assign each a replacement role. The range then reads one holder.';
  const ROUND_3_WAIT = 'until they rejoin';
  it('says to re-role the offline holder first and not to re-role the connected holder', async () => {
    showHold({ actionCount: 0, reason: 'support-holder-ambiguous' }, { reason: 'support-holder-ambiguous',
      roleId: 'capybara-recycler', holders: [{ uid: 'recycler-1', connected: true }, { uid: 'recycler-2', connected: false }] });
    const hold = await screen.findByRole('region', { name: 'Range held on a shared support role' });
    expect(hold).toHaveTextContent('Mira // Connected at last server update');
    expect(hold).toHaveTextContent('Tovah // Reconnect pending');
    expect(hold).toHaveTextContent(OFFLINE_REMEDY);
    expect(hold).not.toHaveTextContent(ROUND_3_WAIT);
    expect(hold).not.toHaveTextContent('unless it refuses them');
    expect(hold).toHaveTextContent('Do not give the connected holder a replacement role first: the range would still ' +
      'wait for a holder whose reconnect is pending.');
    expect(hold).not.toHaveTextContent('no control in the app ends it');
  });

  // #596 round 3 (risk review R2-N1, probe N3h): with every holder offline there is no connected holder to warn about.
  it('names no connected holder when every holder is offline', async () => {
    showHold({ actionCount: 0, reason: 'support-holder-ambiguous' }, { reason: 'support-holder-ambiguous',
      roleId: 'capybara-recycler', holders: [{ uid: 'recycler-1', connected: false }, { uid: 'recycler-2', connected: false }] });
    const hold = await screen.findByRole('region', { name: 'Range held on a shared support role' });
    expect(hold).toHaveTextContent('Mira // Reconnect pending');
    expect(hold).toHaveTextContent('Tovah // Reconnect pending');
    expect(hold).toHaveTextContent(OFFLINE_REMEDY);
    expect(hold).not.toHaveTextContent(ROUND_3_WAIT);
    expect(hold).not.toHaveTextContent('connected holder');
  });
});

// #596 (596-A1, 596-A2): the facilitator reads what happened to the AEGIS
// weapons at each range, in the attack module, not only in the private receipt.
it('#596 shows the facilitator why the AEGIS weapons did not fire at a range', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const effect = 'AEGIS Long Range weapons unavailable; the Admiral lost their fleet link before choosing them';
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 8, preparationRevision: 2, currentStep: 'medium-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      memberResults: [{ status: 'committed', range: 'long-range', sourceId: 'aegis-weapons', targetId: 'aegis',
        bearing: null, contactReference: 'AEGIS weapons', effect, outcome: { damage: 0 },
        serverTime: '2026-09-24T19:58:00.000Z' }],
    });
    return vi.fn();
  });
  renderConsole();

  const weapons = await screen.findByRole('region', { name: 'AEGIS weapons at each range' });
  expect(weapons).toHaveTextContent(`Long range // ${effect}`);
});

// #596 (range-wait re-check R-N3): the list covers every committed range, the
// ranges where the AEGIS weapons fired as well as those where they passed or
// were unavailable, in range order.
it('#596 lists the ranges where the AEGIS weapons fired beside those where they did not', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const state = {
    status: 'declared', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'boarding',
    deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
    memberResults: [{ status: 'committed', range: 'short-range', sourceId: 'aegis-weapons', targetId: 'aegis',
      bearing: null, contactReference: 'AEGIS weapons', effect: 'AEGIS passed Short Range weapons',
      outcome: { damage: 0, destroyed: false }, serverTime: '2026-09-24T19:59:00.000Z' }],
    aegisWeaponsFired: [{ range: 'long-range', hits: 1 }, { range: 'medium-range', hits: 0 }],
  };
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState(state as never);
    return vi.fn();
  });
  renderConsole();

  const weapons = await screen.findByRole('region', { name: 'AEGIS weapons at each range' });
  expect(within(weapons).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Long range // AEGIS Long Range weapons fired; 1 hit',
    'Medium range // AEGIS Medium Range weapons fired; no hits',
    'Short range // AEGIS passed Short Range weapons',
  ]);
});

// #596 (596-A3, review S3): the facilitator reads each boarding choice lost to a lapse, as soon as the
// server records it, in the attack module and not only in the private receipt.
it('#596 shows the facilitator which boarding choices were lost to a lapse', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const reroll = 'AEGIS boarding reroll unavailable; the Executive Officer lost their fleet link before choosing it';
  const militia = 'Rosal Militia Leader dice unused; the Militia Leader lost their fleet link before choosing them';
  const line = (sourceId: string, effect: string) => ({ status: 'committed', range: 'boarding', sourceId,
    targetId: 'aegis', bearing: null, contactReference: 'AEGIS Battle Sheet', effect, outcome: {},
    serverTime: '2026-09-24T19:58:00.000Z' });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'boarding',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      memberResults: [
        { status: 'committed', range: 'long-range', sourceId: 'aegis-weapons', targetId: 'aegis', bearing: null,
          contactReference: 'AEGIS weapons', effect: 'AEGIS Long Range weapons fired', outcome: { damage: 0 },
          serverTime: '2026-09-24T19:50:00.000Z' },
        line('boarding-lapse-militia', militia), line('boarding-lapse-aegis-reroll', reroll),
      ],
    });
    return vi.fn();
  });
  renderConsole();

  const lost = await screen.findByRole('region', { name: 'Boarding choices lost to a lapse' });
  expect(within(lost).getAllByRole('listitem').map((item) => item.textContent)).toEqual([militia, reroll]);
  expect(lost).not.toHaveTextContent('Long Range');
});

// #596: a connected operator choosing at the console, or a range with no AEGIS
// weapons to choose, is not waiting on the facilitator.
it.each([
  ['a connected operator', { status: 'pending', actors: [{ uid: 'operator-1', connected: true }], actionCount: 1 }],
  ['no AEGIS weapon actions', { status: 'pending', actors: [{ uid: 'operator-1', connected: false }], actionCount: 0,
    reason: 'automatic-progress-pending' }],
] as const)('#596 shows no offline-operator wait for %s', async (_label, range) => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'admiral',
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', connected: range.actors[0].connected,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'admiral', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', ...range } },
    });
    return vi.fn();
  });
  renderConsole();

  await screen.findByRole('group', { name: 'Long Range decisions' });
  expect(screen.queryByRole('region', { name: 'Range waiting for an offline operator' })).toBeNull();
});

// #596 (range-wait review N3): a range with no AEGIS weapon to fire still waits
// for the Battle Sheet operator to assign the hits of support sources with no
// fixed target (Highwall Cannon, Gorgoneion Missile Array, fighter wings at
// Short Range), so the facilitator is told who it waits for and on what.
it.each([
  // 0.6.1 risk review N1: the lease sweep keeps the Executive Officer as the operator, so the server assigns the
  // hits itself even with an Admiral at the AEGIS console (review probe X3).
  ['executive-officer', 'Executive Officer', 'If they do not reconnect, the server releases their seat within about ' +
    'a minute, assigns those hits itself, and the range goes on.'],
  ['admiral', 'Admiral', 'If they do not reconnect, the server releases their seat within about a minute, assigns ' +
    'those hits itself, and the range goes on.'],
] as const)('#596 says a support-only range waits for the offline %s to assign the support hits',
  async (operatorRole, operatorName, afterLapse) => {
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([{
        uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: operatorRole,
        assignedRoleId: operatorRole, activeConsoleRoleId: operatorRole, connected: false,
        joinedAt: '2026-01-01T00:01:00.000Z',
      }] as never);
      return vi.fn();
    });
    const state = {
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'short-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: operatorRole, commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'short-range', status: 'pending', actors: [{ uid: 'operator-1', connected: false }],
          actionCount: 0, reason: 'automatic-progress-pending' } },
      rangeSupportAssignments: ['highwall', 'aegis-alpha-wing'],
    };
    vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
      onState(state as never);
      return vi.fn();
    });
    renderConsole();

    const wait = await screen.findByRole('region', { name: 'Range waiting for an offline operator' });
    expect(wait).toHaveTextContent('Range waiting // short range');
    expect(wait).toHaveTextContent(`Mira, the ${operatorName}, holds the AEGIS Battle Sheet and is offline.`);
    expect(wait).toHaveTextContent('No AEGIS weapon fires at this range. The range waits for them to assign the hits ' +
      'of the Highwall Cannon and the Alpha Fighter Wing.');
    expect(wait).toHaveTextContent('The range waits while the server still holds their seat, so a short drop never ' +
      'takes the choice of targets from them.');
    expect(wait).toHaveTextContent(afterLapse);
    expect(wait).not.toHaveTextContent('without the AEGIS weapons');
    expect(wait).not.toHaveTextContent(/An Admiral/);
    expect(wait).not.toHaveTextContent('replacement');
  });

// #596 (range-wait review N3): the support-only wait names an operator only while
// they are offline; a connected operator is choosing at the console.
it('#596 shows no support-only wait for a connected operator', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const state = {
    status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
    deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
    decisionSummary: { battleSheetOperator: 'admiral', commander: { status: 'no-commander', actors: [] },
      commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
      range: { range: 'long-range', status: 'pending', actors: [{ uid: 'operator-1', connected: true }],
        actionCount: 0, reason: 'automatic-progress-pending' } },
    rangeSupportAssignments: ['gorgoneion-missile-array'],
  };
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState(state as never);
    return vi.fn();
  });
  renderConsole();

  await screen.findByRole('group', { name: 'Long Range decisions' });
  expect(screen.queryByRole('region', { name: 'Range waiting for an offline operator' })).toBeNull();
});

// #596 (boarding-lapse review S3): a 0.5.97 server names a support-only wait with its own reason, which the
// GM tab's parser hands the console in place of the general one (the state below is that merged parser
// output). The facilitator still reads who the range waits for and whose hits they assign.
it('#596 says a support-only range waits for the offline operator when the server names the support wait',
  async () => {
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([{
        uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
        assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', connected: false,
        joinedAt: '2026-01-01T00:01:00.000Z',
      }] as never);
      return vi.fn();
    });
    const state = {
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'short-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'short-range', status: 'pending', actors: [{ uid: 'operator-1', connected: false }],
          actionCount: 0, reason: 'support-targets-pending' } },
      rangeSupportAssignments: ['highwall', 'aegis-alpha-wing'],
    };
    vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
      onState(state as never);
      return vi.fn();
    });
    renderConsole();

    const wait = await screen.findByRole('region', { name: 'Range waiting for an offline operator' });
    expect(wait).toHaveTextContent('Mira, the Executive Officer, holds the AEGIS Battle Sheet and is offline.');
    expect(wait).toHaveTextContent('No AEGIS weapon fires at this range. The range waits for them to assign the hits ' +
      'of the Highwall Cannon and the Alpha Fighter Wing.');
    expect(wait).not.toHaveTextContent('without the AEGIS weapons');
  });

// #596 (boarding-lapse review N5): after a Functions-only rollback a stale support-wait note can relabel a
// range that really is automatic. With no support whose hits the operator assigns, the facilitator reads
// no wait. A characterization guard, not test-first.
it('#596 shows no support-only wait for a stale support note with no support to assign', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const state = {
    status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
    deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
    decisionSummary: { battleSheetOperator: 'admiral', commander: { status: 'no-commander', actors: [] },
      commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
      range: { range: 'long-range', status: 'pending', actors: [{ uid: 'operator-1', connected: false }],
        actionCount: 0, reason: 'support-targets-pending' } },
  };
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState(state as never);
    return vi.fn();
  });
  renderConsole();

  await screen.findByRole('group', { name: 'Long Range decisions' });
  expect(screen.queryByRole('region', { name: 'Range waiting for an offline operator' })).toBeNull();
});

// #596 (596-A3, review R-S1): locked dice wait on an offline holder only while
// the server holds their seat; after the presence sweep the release opens, so
// the hold says so. A holder who is connected but away keeps the seat.
it.each([
  ['offline', false, true],
  ['away from the Battle Sheet', true, false],
] as const)('#596 says when Release range opens for dice held by an operator who is %s', async (_label, connected, opens) => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'xo-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
      assignedRoleId: 'executive-officer', activeConsoleRoleId: connected ? null : 'executive-officer', connected,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 7, preparationRevision: 2, currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        range: { range: 'long-range', status: 'targets-required', actors: [{ uid: 'xo-1', connected }],
          actionCount: 1, selectedActionCount: 1, reason: 'lock-holder-away' } },
    });
    return vi.fn();
  });
  renderConsole();

  const hold = await screen.findByRole('region', { name: 'Range held for an absent operator' });
  const sweep = 'If they stay offline, the server releases their seat within about a minute, and Release range ' +
    'then opens here.';
  if (opens) expect(hold).toHaveTextContent(sweep);
  else expect(hold).not.toHaveTextContent(sweep);
});

// #596 (596-A3, review S2): after boarding locks AEGIS defence dice, the attack
// waits for the Battle Sheet operator's AEGIS reroll (R2), which stays theirs
// while the server holds their seat. The facilitator reads who it waits for,
// why, and the way forward, instead of only "Resolution committed".
it.each([
  ['Executive Officer', 'offline', 'executive-officer', false, 'executive-officer'],
  ['Executive Officer', 'away from the Battle Sheet', 'executive-officer', true, null],
  ['Admiral', 'offline', 'admiral', false, 'admiral'],
  ['Executive Officer', 'choosing at the Battle Sheet', 'executive-officer', true, 'executive-officer'],
] as const)('#596 names the %s the boarding AEGIS reroll waits for while they are %s',
  async (operatorName, presence, operatorRole, connected, activeConsoleRoleId) => {
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([{
        uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: operatorRole,
        assignedRoleId: operatorRole, activeConsoleRoleId, connected, joinedAt: '2026-01-01T00:01:00.000Z',
      }] as never);
      return vi.fn();
    });
    vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
      onState({
        status: 'declared', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'boarding',
        deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
        pendingAegisBoardingReroll: { lockedDice: 2 },
        decisionSummary: { battleSheetOperator: operatorRole, commander: { status: 'no-commander', actors: [] },
          commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
          boarding: { status: 'resolved', targets: [{ targetShipId: 'aegis', status: 'committed',
            actors: [{ uid: 'operator-1', connected }], boardingParties: 2, securityTeams: 2 }] } },
      });
      return vi.fn();
    });
    renderConsole();

    const wait = await screen.findByRole('region', { name: 'Boarding waiting for the AEGIS reroll' });
    expect(wait).toHaveTextContent('Boarding waiting // AEGIS reroll');
    expect(wait).toHaveTextContent(`Mira, the ${operatorName}, chooses which of the 2 locked AEGIS defence dice to reroll and is ${presence}.`);
    const holds = 'Boarding waits while they hold the seat, because the reroll is still theirs. When they return to ' +
      'the Battle Sheet, they choose.';
    const sweep = 'If they stay offline, the server releases their seat within about a minute, records the AEGIS ' +
      'reroll unavailable, and boarding goes on.';
    const remedy = 'If they have left the game, record them removed in Facilitator replacement roles, then assign ' +
      'them a replacement role.';
    if (presence === 'choosing at the Battle Sheet') {
      expect(wait).not.toHaveTextContent(holds);
      expect(wait).not.toHaveTextContent(remedy);
      return;
    }
    expect(wait).toHaveTextContent(holds);
    if (presence === 'offline') expect(wait).toHaveTextContent(sweep);
    else expect(wait).not.toHaveTextContent(sweep);
    expect(wait).toHaveTextContent(remedy);
    expect(wait).toHaveTextContent(operatorRole === 'admiral'
      ? 'That frees the seat, the AEGIS reroll is recorded unavailable, and boarding goes on.'
      : 'That frees the seat: an Admiral seated aboard AEGIS then takes the reroll; with none, the AEGIS reroll is ' +
        'recorded unavailable and boarding goes on.');
  });

// #596 review N2: the Battle Sheet rerolls up to three dice, chosen by the operator.
it.each([
  [1, 'Mira, the Executive Officer, chooses whether to reroll the 1 locked AEGIS defence die and is offline.'],
  [5, 'Mira, the Executive Officer, chooses up to three of the 5 locked AEGIS defence dice to reroll and is offline.'],
] as const)('#596 says how many of %i locked AEGIS dice the reroll can take', async (lockedDice, line) => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
      assignedRoleId: 'executive-officer', activeConsoleRoleId: null, connected: false,
      joinedAt: '2026-01-01T00:01:00.000Z',
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'boarding',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      pendingAegisBoardingReroll: { lockedDice },
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        boarding: { status: 'resolved', targets: [] } },
    });
    return vi.fn();
  });
  renderConsole();

  expect(await screen.findByRole('region', { name: 'Boarding waiting for the AEGIS reroll' })).toHaveTextContent(line);
});

// #596 review N1: the section names only a holder the server could still wait for.
it.each([
  ['awaits a new role', { replacementStatus: 'awaiting-re-role' }],
  ['is fleeing a destroyed ship', { escapeState: { status: 'pending', shipId: 'aegis', destructionEventId: 'loss-1', revision: 1 } }],
] as const)('#596 shows no AEGIS reroll wait for an operator who %s', async (_label, delta) => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
      assignedRoleId: 'executive-officer', activeConsoleRoleId: null, connected: true,
      joinedAt: '2026-01-01T00:01:00.000Z', ...delta,
    }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'boarding',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      pendingAegisBoardingReroll: { lockedDice: 2 },
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        boarding: { status: 'resolved', targets: [] } },
    });
    return vi.fn();
  });
  renderConsole();

  await screen.findByRole('group', { name: 'Boarding decisions' });
  expect(screen.queryByRole('region', { name: 'Boarding waiting for the AEGIS reroll' })).toBeNull();
});

it('#596 shows no AEGIS reroll wait once the AEGIS reroll is chosen', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 13, preparationRevision: 2, currentStep: 'boarding',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
        commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
        boarding: { status: 'resolved', targets: [] } },
    });
    return vi.fn();
  });
  renderConsole();

  await screen.findByRole('group', { name: 'Boarding decisions' });
  expect(screen.queryByRole('region', { name: 'Boarding waiting for the AEGIS reroll' })).toBeNull();
});

// #596 (596-A3): once the server opens an offline operator's seat, boarding no longer waits for
// their reroll, so the facilitator is not told it does; a seat they still hold keeps the wait.
it.each([
  ['the server opened', 'open', null, false],
  ['they still hold', 'claimed', 'operator-1', true],
] as const)('#596 shows the AEGIS reroll wait for an offline Executive Officer whose seat %s: %s',
  async (_label, status, holderUid, shown) => {
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmInstance(local);
    useSessionStore.getState().setSeats([{ id: 'executive-officer', sessionId: 's1', roleId: 'executive-officer',
      label: 'Executive Officer', factionId: 'aegis', status, holderUid, claimedAt: null }] as never);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([{
        uid: 'operator-1', sessionId: 's1', displayName: 'Mira', role: 'player', seatId: 'executive-officer',
        assignedRoleId: 'executive-officer', activeConsoleRoleId: null, connected: false,
        joinedAt: '2026-01-01T00:01:00.000Z',
      }] as never);
      return vi.fn();
    });
    vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
      onState({
        status: 'declared', turn: 1, revision: 12, preparationRevision: 2, currentStep: 'boarding',
        deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
        pendingAegisBoardingReroll: { lockedDice: 2 },
        decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
          commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
          boarding: { status: 'resolved', targets: [] } },
      });
      return vi.fn();
    });
    renderConsole();

    await screen.findByRole('group', { name: 'Boarding decisions' });
    const wait = screen.queryByRole('region', { name: 'Boarding waiting for the AEGIS reroll' });
    if (shown) expect(wait).toHaveTextContent('Mira, the Executive Officer, chooses which of the 2 locked AEGIS defence dice to reroll and is offline.');
    else expect(wait).toBeNull();
  });

// #630: craft lost with a destroyed ship are recorded only on the GM-only
// session document; the facilitator sees which craft and which ship.
it('#630 lists the craft lost with destroyed ships for the facilitator', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 2,
    lostShuttles: { 'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', destroyedHostShipId: 'dione',
      lostAt: '2026-09-24T19:00:00.000Z' } } } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const lost = await screen.findByRole('region', { name: 'Craft lost with destroyed ships' });
  expect(within(lost).getByRole('listitem')).toHaveTextContent('SNN Press Shuttle // lost with Dione');
});

// #630 (capy2 G1): a craft retained by a crew member whose console the ship's
// loss closed (a Nebula loss included) has no live holder. It returns only when
// the facilitator gives that player a replacement role, so the console says so.
it('#630 names the role-reassignment remedy for a craft retained by crew of a lost ship', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 2,
    retainedShuttles: { 'snn-press-shuttle': { status: 'retained', shuttleId: 'snn-press-shuttle',
      ownerRoleId: 'press-officer', holderUid: 'u5', destroyedHostShipId: 'dione', controlRevision: 1,
      retainedAt: '2026-09-24T19:00:00.000Z' } } } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'u5', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
      assignedRoleId: 'press-officer', activeConsoleRoleId: null, connected: true,
      joinedAt: '2026-01-01T00:01:00.000Z',
      escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'nebula-loss-1', revision: 1 },
    }] as never);
    return vi.fn();
  });
  renderConsole();

  const retained = await screen.findByRole('region', { name: 'Craft held by crew of lost ships' });
  expect(within(retained).getByRole('listitem')).toHaveTextContent(
    "SNN Press Shuttle // held by Reporter, whose console Dione's loss closed");
  expect(retained).toHaveTextContent(
    'Give that player a replacement role in Facilitator replacement roles to bring the craft back into play.');
});

// 0.6.4 round 2 (lane risk review N7): a kicked holder cannot take a replacement role, so the console does not
// suggest one for their craft; it says why instead, and keeps the remedy for any holder who can still take one.
it('#596 does not suggest a replacement role for a craft held by a kicked crew member', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 2,
    retainedShuttles: { 'snn-press-shuttle': { status: 'retained', shuttleId: 'snn-press-shuttle',
      ownerRoleId: 'press-officer', holderUid: 'u5', destroyedHostShipId: 'dione', controlRevision: 1,
      retainedAt: '2026-09-24T19:00:00.000Z' } } } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{
      uid: 'u5', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
      assignedRoleId: 'press-officer', activeConsoleRoleId: null, connected: false, kicked: true,
      joinedAt: '2026-01-01T00:01:00.000Z',
      escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'nebula-loss-1', revision: 1 },
    }] as never);
    return vi.fn();
  });
  renderConsole();

  const retained = await screen.findByRole('region', { name: 'Craft held by crew of lost ships' });
  expect(within(retained).getByRole('listitem')).toHaveTextContent(
    "SNN Press Shuttle // held by Reporter, whose console Dione's loss closed. Reporter was kicked from this " +
    'session, so a replacement role cannot bring this craft back.');
  expect(retained).not.toHaveTextContent('Give that player a replacement role');
});

// #620 (from batch C #630/#624): a crew member's escape record that no longer
// reads refuses every action that reads it, replacement roles included. The
// facilitator repairs it from the replacement panel through the server.
// Review 8 N2/N3: the confirming press says which result the repair will have,
// and the result names the control that wakes a Wolf attack held on the record.
it('#620 offers the facilitator a confirmed repair for a crew member\'s unreadable escape record', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 2,
    shipDamage: { dione: { damagedSystemIds: [], destroyed: true } } } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      { uid: 'u5', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
        assignedRoleId: 'dione-captain', activeConsoleRoleId: null, connected: true,
        joinedAt: '2026-01-01T00:01:00.000Z', escapeStateMalformed: true },
      { uid: 'u6', sessionId: 's1', displayName: 'Pilot', role: 'player', seatId: null,
        assignedRoleId: 'admiral', activeConsoleRoleId: null, connected: true,
        joinedAt: '2026-01-01T00:01:00.000Z' },
    ] as never);
    return vi.fn();
  });
  commandTransport.handle((callable, payload) => {
    if (callable !== 'repairCrewEscapeRecord') throw new Error(`No in-memory reply for ${callable}.`);
    return { status: 'committed', sessionId: 's1', requestId: payload.requestId, targetUid: 'u5', outcome: 'restored',
      escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 },
      replaced: '{"status":"pending","revision":"two"}' };
  });
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  const target = within(panel).getByRole('combobox', { name: 'Player record' });
  await user.selectOptions(target, 'u6');
  expect(within(panel).queryByRole('button', { name: /repair escape record/i })).toBeNull();

  await user.selectOptions(target, 'u5');
  expect(panel).toHaveTextContent(
    "Reporter's escape record cannot be read, so their replacement role and escape choice are refused.");
  await user.click(within(panel).getByRole('button', { name: 'Repair escape record' }));
  expect(repairCalls()).toEqual([]);
  await user.click(within(panel).getByRole('button', {
    name: 'ARE YOU SURE? // Return Reporter to the escape choice for the Dione' }));

  expect(await within(panel).findByText(
    'Escape record repaired // Reporter returns to the escape choice for the Dione. ' +
    'If a Wolf attack was held on this record, it rechecks now; if it stays held, use Re-check attack.')).toBeVisible();
  expect(repairCalls()).toEqual([
    { sessionId: 's1', instanceId: 'local-1', requestId: expect.any(String), targetUid: 'u5' },
  ]);
});

// 0.6.4 round 2 (lane risk review M1): a kicked record still counts as crew of its ship on the server, so an
// unreadable escape record on it holds every loss of that ship. The panel holds the only repair, so it keeps
// offering a kicked record that has a record to repair, marked as kicked; a kicked record with nothing to repair
// stays off the list ("does not offer a kicked player record").
it('#596 offers a kicked record with an unreadable escape record for repair only, marked as kicked', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 2,
    shipDamage: { dione: { damagedSystemIds: [], destroyed: true } } } as never);
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([
      { uid: 'u5', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
        assignedRoleId: 'dione-captain', activeConsoleRoleId: null, connected: false, kicked: true,
        joinedAt: '2026-01-01T00:01:00.000Z', escapeStateMalformed: true },
      { uid: 'u7', sessionId: 's1', displayName: 'Gone', role: 'player', seatId: null,
        assignedRoleId: 'dione-captain', activeConsoleRoleId: null, connected: false, kicked: true,
        joinedAt: '2026-01-01T00:01:00.000Z' },
    ] as never);
    return vi.fn();
  });
  commandTransport.handle((callable, payload) => {
    if (callable !== 'repairCrewEscapeRecord') throw new Error(`No in-memory reply for ${callable}.`);
    return { status: 'committed', sessionId: 's1', requestId: payload.requestId, targetUid: 'u5', outcome: 'restored',
      escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 },
      replaced: '{"status":"pending","revision":"two"}' };
  });
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
  const target = within(panel).getByRole('combobox', { name: 'Player record' });
  expect(within(target).getByRole('option', { name: /^Reporter/ })).toHaveTextContent(
    'Reporter // ESCAPE RECORD UNREADABLE // kicked');
  expect(within(target).queryByRole('option', { name: /Gone/ })).toBeNull();

  await user.selectOptions(target, 'u5');
  await user.click(within(panel).getByRole('button', { name: 'Repair escape record' }));
  await user.click(within(panel).getByRole('button', {
    name: 'ARE YOU SURE? // Return Reporter to the escape choice for the Dione' }));
  expect(await within(panel).findByText(/Escape record repaired \/\/ Reporter/)).toBeVisible();
  expect(repairCalls()).toEqual([
    { sessionId: 's1', instanceId: 'local-1', requestId: expect.any(String), targetUid: 'u5' },
  ]);
});

describe('#620 review 8: the escape record repair preview and record', () => {
  const showPlayer = (player: Record<string, unknown>, shipDamage: Record<string, unknown>) => {
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 3, shipDamage } as never);
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
      onPlayers([{ uid: 'u5', sessionId: 's1', displayName: 'Reporter', role: 'player', seatId: null,
        activeConsoleRoleId: null, connected: true, joinedAt: '2026-01-01T00:01:00.000Z', ...player }] as never);
      return vi.fn();
    });
    renderConsole();
  };
  const destroyed = { damagedSystemIds: [], destroyed: true };

  it('previews clearing a re-roled player whose new ship is in play (S1)', async () => {
    const user = userEvent.setup();
    showPlayer({ assignedRoleId: 'dione-captain', replacementRoleId: 'doctor', replacementStatus: null,
      escapeStateMalformed: true, escapeStateMalformedShipId: 'dione' }, { dione: destroyed });
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Player record' }), 'u5');
    await user.click(within(panel).getByRole('button', { name: 'Repair escape record' }));
    expect(within(panel).getByRole('button', {
      name: "ARE YOU SURE? // Clear Reporter's escape record: no lost ship is still theirs" })).toBeVisible();
  });

  it('does not offer a repair the server would refuse as unclear', async () => {
    const user = userEvent.setup();
    showPlayer({ assignedRoleId: 'dione-captain', activeConsoleRoleId: 'admiral', escapeStateMalformed: true },
      { dione: destroyed, aegis: destroyed });
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Player record' }), 'u5');
    expect(panel).toHaveTextContent(
      'Reporter holds more than one lost ship and the record names neither, so the repair cannot tell which escape to restore.');
    expect(within(panel).getByRole('button', { name: 'Repair escape record' })).toBeDisabled();
  });

  // Re-review N11: a record the old rule wrote for a re-roled player's first ship reads
  // correctly but is not theirs, so the facilitator can clear it.
  it('offers to clear a readable record for a re-roled player\'s first ship (N11)', async () => {
    const user = userEvent.setup();
    showPlayer({ assignedRoleId: 'dione-captain', replacementRoleId: 'wolf-commander', replacementStatus: null,
      escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-12', revision: 1 } },
    { dione: destroyed });
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Player record' }), 'u5');
    expect(panel).toHaveTextContent(
      "Reporter's escape record is for the Dione, which is not theirs since their replacement role.");
    await user.click(within(panel).getByRole('button', { name: 'Repair escape record' }));
    expect(within(panel).getByRole('button', {
      name: "ARE YOU SURE? // Clear Reporter's escape record: no lost ship is still theirs" })).toBeVisible();
  });

  it('previews the return to the replacement role\'s lost ship for a leftover first-ship record (N13)', async () => {
    const user = userEvent.setup();
    showPlayer({ assignedRoleId: 'dione-captain', replacementRoleId: 'doctor', replacementStatus: null,
      escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-12', revision: 1 } },
    { dione: destroyed, quellon: destroyed });
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Player record' }), 'u5');
    await user.click(within(panel).getByRole('button', { name: 'Repair escape record' }));
    expect(within(panel).getByRole('button', {
      name: 'ARE YOU SURE? // Return Reporter to the escape choice for the Quellon' })).toBeVisible();
  });

  it('offers no repair for a re-roled player\'s record for their replacement role\'s lost ship (N11)', async () => {
    const user = userEvent.setup();
    showPlayer({ assignedRoleId: 'dione-captain', replacementRoleId: 'doctor', replacementStatus: null,
      escapeState: { status: 'pending', shipId: 'quellon', destructionEventId: 'riot-12', revision: 1 } },
    { dione: destroyed, quellon: destroyed });
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Player record' }), 'u5');
    expect(within(panel).queryByRole('button', { name: 'Repair escape record' })).toBeNull();
  });

  it('shows the facilitator the last repair: when, what it did and the record it replaced (N2)', async () => {
    const user = userEvent.setup();
    showPlayer({ assignedRoleId: 'dione-captain',
      escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 },
      escapeRepair: { requestId: 'repair-1', outcome: 'restored', shipId: 'dione',
        replaced: '{"status":"pending","revision":"two"}', actorUid: 'u1', cycle: 3,
        recordedAt: '2026-12-03T14:00:00.000Z' } }, { dione: destroyed });
    const panel = await screen.findByRole('region', { name: 'Facilitator replacement roles' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Player record' }), 'u5');
    expect(panel).toHaveTextContent(
      'Escape record repaired in Cycle 3 // returned to the escape choice for the Dione. ' +
      'Replaced record: {"status":"pending","revision":"two"}');
    expect(within(within(panel).getByRole('region', { name: 'Decision attribution' }))
      .getByText('Decision actor // facilitator // Bridge laptop', { exact: true })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Repair escape record' })).toBeNull();
  });
});

const repairCalls = () =>
  commandTransport.calls.filter((call) => call.callable === 'repairCrewEscapeRecord').map(({ payload }) => payload);

it('ignores a late Long Range receipt after the active GM instance changes', async () => {
  const user = userEvent.setup();
  const deadlineAt = '2026-09-24T20:00:00.000Z';
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    phase: 'active',
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-24T19:45:00.000Z',
      openAirspaceEndsAt: deadlineAt,
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 4, preparationRevision: 2,
      currentStep: 'targeting', deadlineAt, airspaceLocked: true,
      parkedCraftIds: ['starlight'], launchedCraftIds: [],
    });
    return vi.fn();
  });
  let resolveAdvance!: (value: unknown) => void;
  vi.mocked(advanceWolfAttackToLongRange).mockImplementation(() => new Promise((resolve) => {
    resolveAdvance = resolve;
  }) as never);
  renderConsole();

  const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
  await user.click(within(preparation).getByText('Attack progress recovery'));
  await user.type(within(preparation).getByRole('textbox', { name: 'Attack recovery reason' }),
    'Retry the committed targeting transition.');
  await user.click(within(preparation).getByRole('checkbox', {
    name: 'I confirm advancing the resolved targeting stage into Long Range.',
  }));
  await user.click(within(preparation).getByRole('button', { name: 'Recover targeting progress' }));
  await waitFor(() => expect(advanceWolfAttackToLongRange).toHaveBeenCalledWith(
    1, 4, 'Retry the committed targeting transition.', true,
  ));
  act(() => useSessionStore.getState().setGmInstance({ ...local, id: 'replacement-instance' }));
  await act(async () => resolveAdvance({
    status: 'committed', type: 'wolf-attack-stage-advance', sessionId: 's1',
    requestId: 'stale-advance-ui', turn: 1, revision: 5, previousStep: 'targeting',
    currentStep: 'long-range', deadlineAt,
  }));

  // #617: the deadline in this message is a clock time, so the stale reply is refused by its whole message.
  expect(preparation).not.toHaveTextContent('Targeting closed // Long Range');
});

it('blocks ordinary cycle and window overrides while the attack is declared', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'active', currentTurn: 2,
    turnPhase: { turn: 2, teamPhaseEndsAt: new Date(Date.now()+300_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now()+900_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId,onState) => {
    onState({status:'declared',turn:2,revision:4,preparationRevision:2,currentStep:'long-range',
      deadlineAt:new Date(Date.now()+900_000).toISOString(),airspaceLocked:true,parkedCraftIds:[],launchedCraftIds:[]});
    return vi.fn();
  });
  renderConsole();
  const controls = await screen.findByRole('region', { name: 'Cycle controls' });
  const advance = within(controls).getByRole('button', { name: 'Advance to Cycle 3' });
  const skip = within(controls).getByRole('button', { name: 'Skip to Cycle 3' });
  const extension = within(controls).getByRole('button', { name: 'Add 5 minutes // Airspace restricted' });
  expect(advance).toBeDisabled();expect(skip).toBeDisabled();expect(extension).toBeDisabled();
  expect(controls).toHaveTextContent('Wait for the attack to finish before advancing cycles or extending ordinary airspace.');
  await user.click(advance);await user.click(skip);await user.click(extension);
  expect(advanceTurn).not.toHaveBeenCalled();expect(extendAirspaceWindow).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'Attack timer intervention reason' })).toBeVisible();
});

it('requires three deliberate confirmations to pause and resume the emergency timer', async () => {
  const user = userEvent.setup();
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession,
    currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(setEmergencyTimerPaused).mockImplementation(async (paused) => {
    const session = useSessionStore.getState().session;
    if (!session?.turnPhase) return;
    if (paused) {
      useSessionStore.getState().setSession({
        ...session,
        turnPhase: {
          ...session.turnPhase,
          timerPause: {
            window: 'restricted',
            remainingMs: 180_000,
            pausedAt: new Date().toISOString(),
          },
        },
      } as never);
      return;
    }
    const { timerPause: _timerPause, ...resumed } = session.turnPhase as unknown as Record<string, unknown>;
    void _timerPause;
    useSessionStore.getState().setSession({ ...session, turnPhase: resumed } as never);
  });
  renderConsole();

  const region = await screen.findByRole('region', { name: /emergency timer control/i });
  await user.click(within(region).getByRole('button', { name: /disarm interlock \/\/ pause timer/i }));
  expect(setEmergencyTimerPaused).not.toHaveBeenCalled();
  expect(within(region).getByRole('button', { name: /2 confirmations remaining/i })).toBeVisible();
  await user.click(within(region).getByRole('button', { name: /2 confirmations remaining/i }));
  expect(setEmergencyTimerPaused).not.toHaveBeenCalled();
  expect(within(region).getByRole('button', { name: /1 confirmation remaining/i })).toBeVisible();
  await user.click(within(region).getByRole('button', { name: /1 confirmation remaining/i }));
  await waitFor(() => expect(setEmergencyTimerPaused).toHaveBeenCalledWith(true));
  expect(await within(region).findByText(/emergency timer paused/i)).toBeVisible();
  expect(useSessionStore.getState().session?.turnPhase).toHaveProperty('timerPause');
  expect(screen.getByRole('button', { name: /add 5 minutes \/\/ airspace restricted/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /add 5 minutes \/\/ airspace open/i })).toBeDisabled();

  await user.click(within(region).getByRole('button', { name: /re-arm interlock \/\/ resume timer/i }));
  await user.click(within(region).getByRole('button', { name: /2 confirmations remaining/i }));
  await user.click(within(region).getByRole('button', { name: /1 confirmation remaining/i }));
  await waitFor(() => expect(setEmergencyTimerPaused).toHaveBeenLastCalledWith(false));
  expect(setEmergencyTimerPaused).toHaveBeenCalledTimes(2);
});

it('requires a deliberate second press to lower the finale, then lets the GM retract it', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(setDebriefMode).mockImplementation(async (active) => {
    const activeSession = useSessionStore.getState().session;
    if (activeSession) {
      const revision = activeSession.debriefMode?.revision ?? 0;
      useSessionStore.getState().setSession({
        ...activeSession,
        debriefMode: { active, revision: revision + 1 },
      });
    }
    return 'applied';
  });
  renderConsole();

  await user.click(await screen.findByRole('button', { name: /finale.*enable debrief mode/i }));
  expect(setDebriefMode).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /are you sure.*enable finale/i })).toBeVisible();

  await user.click(screen.getByRole('button', { name: /are you sure.*enable finale/i }));
  expect(setDebriefMode).toHaveBeenCalledWith(true);
  expect(await screen.findByRole('button', { name: /retract finale.*stop confetti/i })).toBeVisible();

  await user.click(screen.getByRole('button', { name: /retract finale.*stop confetti/i }));
  expect(setDebriefMode).toHaveBeenLastCalledWith(false);
});

it('shows Emergency Bridge Confetti Dispenser activations in the console log', async () => {
  let publish: ((events: readonly [{
    id: string; sessionId: string; type: 'ship-confetti'; shipId: string;
    shipName: string; actorName: string; actorRoleName: string; createdAt: string;
  }]) => void) | undefined;
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionEvents).mockImplementation((_sessionId, onEvents) => {
    publish = onEvents;
    onEvents([]);
    return vi.fn();
  });
  renderConsole();
  await waitFor(() => expect(publish).toBeDefined());

  act(() => publish?.([{
      id: 'event-1', sessionId: 's1', type: 'ship-confetti', shipId: 'quellon',
      shipName: 'Quellon', actorName: 'Player', actorRoleName: 'Explorer',
      createdAt: '2026-01-01T00:02:00.000Z',
  }]));

  await screen.findByText(/quellon.*emergency bridge confetti dispenser.*explorer.*player/i);
  expect(screen.getByRole('list', { name: /gm event log/i })).toHaveTextContent(
    /quellon.*emergency bridge confetti dispenser.*explorer.*player/i,
  );
});

it('relays maintenance cycle starts and completions to the GM event log', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionEvents).mockImplementation((_sessionId, onEvents) => {
    onEvents([
      {
        id: 'maintenance-complete', sessionId: 's1', type: 'maintenance',
        shipId: 'aegis', shipName: 'AEGIS', action: 'end',
        results: {},
        createdAt: '2026-01-01T00:04:00.000Z',
      },
      {
        id: 'maintenance-start', sessionId: 's1', type: 'maintenance',
        shipId: 'aegis', shipName: 'AEGIS', action: 'begin',
        results: {},
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    return vi.fn();
  });

  renderConsole();

  const log = await screen.findByRole('list', { name: /gm event log/i });
  expect(log).toHaveTextContent(/aegis.*maintenance cycle completed/i);
  expect(log).toHaveTextContent(/aegis.*maintenance cycle started/i);
});

it('flags maintenance cycles that remain incomplete for five minutes', async () => {
  vi.setSystemTime('2026-01-01T00:06:00.000Z');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    maintenanceCycles: {
      aegis: {
        step: 3, revision: 3, results: {}, charges: [], refuelled: [],
        startedAt: '2026-01-01T00:00:00.000Z',
      },
    },
  });

  renderConsole();

  const alert = await screen.findByRole('alert', { name: /overdue maintenance/i });
  expect(alert).toHaveTextContent(/aegis.*incomplete for 6 minutes/i);
  vi.useRealTimers();
});

// #617 round 3: overdue maintenance is measured on the same floor. This device reads 4 minutes
// after the cycle began, but the session root was last written at 6 minutes.
it('flags overdue maintenance from the server-time floor when this device clock runs behind', async () => {
  vi.setSystemTime('2026-01-01T00:04:00.000Z');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    updatedAt: '2026-01-01T00:06:00.000Z',
    maintenanceCycles: {
      aegis: {
        step: 3, revision: 3, results: {}, charges: [], refuelled: [],
        startedAt: '2026-01-01T00:00:00.000Z',
      },
    },
  });

  renderConsole();

  const alert = await screen.findByRole('alert', { name: /overdue maintenance/i });
  expect(alert).toHaveTextContent(/aegis.*incomplete for 6 minutes/i);
  vi.useRealTimers();
});

it('shows damage draws in the GM log obscured until hover or keyboard focus', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeDamageDraws).mockImplementation((_sessionId, onDraws) => {
    onDraws([{
      id: 'draw-1', sessionId: 's1', type: 'ship-damage', shipId: 'aegis', card: '10♥',
      systemId: 'reactor', systemName: 'Reactor', recycled: false,
      createdAt: '2026-01-01T00:02:00.000Z',
    }]);
    return vi.fn();
  });

  renderConsole();

  const concealed = await screen.findByText(/10♥.*reactor/i);
  expect(concealed).toHaveClass('gm-damage-draw__secret');
  expect(concealed).toHaveAttribute('tabindex', '0');
});

it('mirrors an in-game fullscreen alert as a red GM activity banner', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeSessionEvents).mockImplementation((_sessionId, onEvents) => {
    onEvents([{
      id: 'alert-1', sessionId: 's1', type: 'fullscreen-alert',
      sourceRoleName: 'Admiral', message: 'Reactor containment failure',
      createdAt: '2026-01-01T00:03:00.000Z',
    }]);
    return vi.fn();
  });
  renderConsole();

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/admiral.*reactor containment failure/i);
  expect(alert).toHaveClass('gm-event-alert--critical');
  expect(screen.getByRole('list', { name: /gm event log/i })).toHaveTextContent(
    /reactor containment failure/i,
  );
});

it('moves survivors by printed steps through GM controls and locks pending thresholds', async () => {
  streamInstances([local]);
  useSessionStore.getState().setGmInstance(local);
  renderConsole();
  const controls = screen.getByRole('group', { name: 'Capybara resource controls' });
  expect(within(controls).getByRole('button', { name: 'Increase Survivor Population' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /ship numbers write mode/i }));
  const decreasePopulation = within(controls).getByRole('button', { name: 'Decrease Survivor Population' });
  fireEvent.click(decreasePopulation);
  fireEvent.click(decreasePopulation);
  fireEvent.click(decreasePopulation);
  fireEvent.click(decreasePopulation);
  expect(within(controls).getByLabelText('Survivor Population: 15000, pending transmission'))
    .toBeInTheDocument();
  expect(within(controls).getByRole('button', { name: 'Decrease Survivor Population' })).toBeDisabled();
  act(() => useSessionStore.getState().setSession({ ...useSessionStore.getState().session!,
    shipSurvivors: { capybara: 15000 },
    populationAlerts: { capybara: { shipId: 'capybara', shipName: 'Capybara', population: 15000, targetGmInstanceIds: [local.id], createdAt: 'now' } },
  }));
  expect(within(controls).getByRole('button', { name: 'Decrease Survivor Population' })).toBeDisabled();
});


it('uses the role workspace with a separate persistent GM instrument rail', async () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const workspace = screen.getByRole('region', { name: 'GM operations console' });
  expect(within(workspace).getByRole('heading', { name: 'Fleet oversight' })).toBeVisible();
  expect(within(workspace).getByText('Available ships')).toBeVisible();
  expect(within(workspace).getByRole('region', { name: 'Fleet resource controls' })).toBeVisible();
  const instruments = screen.getByRole('complementary', { name: 'GM instruments' });
  expect(within(instruments).getByRole('region', { name: 'Fleet DRADIS' })).toBeVisible();
  expect(within(workspace).queryByRole('region', { name: 'Fleet DRADIS' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('link', { name: 'Back to role selection' }));
  expect(screen.getByText('Role selection route')).toBeVisible();
});

// #681: the console's own headings name the facilitator one way, matching its "GM Console" title.
it('names the facilitator as GM in every console heading, never "Game master" (#681)', () => {
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const identity = screen.getByRole('region', { name: 'GM command' });
  expect(within(identity).getByRole('heading', { level: 1, name: 'GM Console' })).toBeVisible();
  expect(within(identity).getByText('Table one // GM')).toBeVisible();
  const workspace = screen.getByRole('region', { name: 'GM operations console' });
  expect(within(workspace).getByText('GM // Session operations')).toBeVisible();
  expect(screen.queryByText(/game master/i)).not.toBeInTheDocument();
});

it('shows one-GM dual responsibility lanes and confirms the whole setup tuple', async () => {
  const user = userEvent.setup();
  const activeRoleIds = recommendedRoleIds(8);
  const setup = {
    playerCount: 8,
    chartId: 'A' as const,
    expansion: 'base' as const,
    turnLimit: 6 as const,
    dioneEnabled: false,
    capybaraEnabled: false,
    universalArbourEnabled: false,
    wolfCultEnabled: false,
    activeRoleIds,
    activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
  };
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    setupRevision: 4,
    setup,
    activeVesselIds: setup.activeVesselIds,
    playerCount: setup.playerCount,
    chartId: setup.chartId,
    expansion: setup.expansion,
    turnLimit: setup.turnLimit,
    dioneEnabled: setup.dioneEnabled,
    capybaraEnabled: setup.capybaraEnabled,
    activeRoleIds,
  });
  useSessionStore.getState().setGmInstance({
    ...local,
    responsibilities: ['main', 'assistant'],
  });
  streamInstances([{ ...local, responsibilities: ['main', 'assistant'] }]);
  vi.mocked(confirmSetup).mockResolvedValue('applied');
  vi.mocked(setFacilitatorResponsibility).mockResolvedValue('applied');
  renderConsole();

  expect(await screen.findByText(/MAIN FACILITATOR/i)).toBeInTheDocument();
  expect(screen.getByText(/ASSISTANT FACILITATOR/i)).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /^setup$/i }));
  await user.click(setupControls().getByRole('button', { name: /confirm setup/i }));

  expect(confirmSetup).toHaveBeenCalledWith(expect.objectContaining({
    playerCount: 8,
    chartId: 'A',
    expansion: 'base',
    turnLimit: 6,
    dioneEnabled: false,
    capybaraEnabled: false,
    activeRoleIds,
  }));
});

it('keeps optional GM lane sharing and handoff visible without making a second GM required', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance({ ...local, responsibilities: ['main', 'assistant'] });
  streamInstances([
    { ...local, responsibilities: ['main', 'assistant'] },
    { ...other, responsibilities: [] },
  ]);
  vi.mocked(setFacilitatorResponsibility).mockResolvedValue('applied');
  renderConsole();

  expect(await screen.findByText('Tablet')).toBeInTheDocument();
  const shareMain = screen.getByRole('button', { name: /share main facilitator/i });
  const handoffAssistant = screen.getByRole('button', { name: /hand off assistant facilitator/i });
  expect(shareMain).toBeEnabled();
  expect(handoffAssistant).toBeEnabled();

  await user.click(shareMain);
  expect(setFacilitatorResponsibility).toHaveBeenCalledWith(expect.objectContaining({
    responsibility: 'main', mode: 'share', targetInstanceId: 'other-1',
  }));
});

// #672 review S3: a lane no live facilitator holds can be picked up from this console; a lane another
// live facilitator holds offers no pickup, because only its holder may share or hand it off.
it('offers to pick up a facilitator lane no live facilitator holds, and only that lane', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance({ ...local, responsibilities: [] });
  streamInstances([
    { ...local, responsibilities: [] },
    { ...other, responsibilities: ['assistant'] },
  ]);
  vi.mocked(setFacilitatorResponsibility).mockResolvedValue('applied');
  renderConsole();

  expect(await screen.findByText('Tablet')).toBeInTheDocument();
  const pickUpMain = screen.getByRole('button', { name: 'Pick up main facilitator' });
  expect(screen.queryByRole('button', { name: 'Pick up assistant facilitator' })).not.toBeInTheDocument();

  await user.click(pickUpMain);
  expect(setFacilitatorResponsibility).toHaveBeenCalledWith({
    responsibility: 'main', mode: 'share', targetInstanceId: local.id,
  });
});

it('shows one facilitator the complete current setup queue without requiring another GM', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  const sessionWithoutSetup = { ...activeSession };
  delete sessionWithoutSetup.setup;
  useSessionStore.getState().setSession({
    ...sessionWithoutSetup,
    phase: 'casting',
    currentTurn: 0,
  });
  useSessionStore.getState().setGmInstance({ ...local, responsibilities: ['main', 'assistant'] });
  streamInstances([local]);
  renderConsole();

  const queue = await screen.findByRole('region', { name: 'Facilitator next actions' });
  expect(within(queue).getByText('Confirm setup')).toBeInTheDocument();
  expect(within(queue).getByText('Start production')).toBeInTheDocument();
  expect(queue).toHaveTextContent(/one GM owns every required step/i);
});

it('stages a star chart locally and locks it through explicit setup confirmation', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(confirmSetup).mockImplementation(async (setup) => {
    const current = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...current, chartId: setup.chartId, chartSelectionLocked: setup.lockChart === true });
    return 'applied';
  });
  renderConsole();
  await user.click(await setupToggle());
  const select = screen.getByRole('combobox', { name: 'Star chart' });
  await user.selectOptions(select, 'C');
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(screen.getByRole('status', { name: 'Star chart lock status' })).toHaveTextContent('Chart C staged');
  await user.click(setupControls().getByRole('button', { name: 'Lock star chart' }));
  expect(confirmSetup).toHaveBeenCalledWith(expect.objectContaining({ chartId: 'C', lockChart: true }));
  expect(select).toBeDisabled();
  expect(setupControls().getByRole('button', { name: 'Lock star chart' })).toBeDisabled();
  expect(screen.getByRole('status', { name: 'Star chart lock status' })).toHaveTextContent('Current chart C // Locked');
  expect(screen.getByRole('combobox', { name: 'Recommended player count' })).not.toBeDisabled();
});


it('labels outbreak fields as public and submits them separately from private notes', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(transitionCrisis).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();
  const panel = await screen.findByRole('region', { name: 'Crisis state machine' });
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Crisis kind' }), 'disease-outbreak');
  expect(within(panel).getByText('Outbreak report — visible to all session members on delivery')).toBeVisible();
  await user.click(within(panel).getByRole('checkbox', { name: /AEGIS/ }));
  await user.click(within(panel).getByLabelText('Reported work restrictions (public)'));
  await user.paste('Affected crew cannot work.');
  await user.click(within(panel).getByLabelText('Escalation risk (public)'));
  await user.paste('Further spread is possible.');
  await user.click(within(panel).getByLabelText('Crisis title'));
  await user.paste('Outbreak');
  await user.click(within(panel).getByLabelText('Crisis facilitator notes'));
  await user.paste('Private adjudication.');
  await user.click(within(panel).getByRole('button', { name: 'Mark draft' }));
  await waitFor(() => expect(transitionCrisis).toHaveBeenCalledWith(
    'crisis-1', 'draft', 'Outbreak', 'Private adjudication.',
    { crisisKind: 'disease-outbreak', configurationOverride: '', diseaseOutbreak: {
      affectedShipIds: ['aegis'], workRestrictions: 'Affected crew cannot work.', escalationRisk: 'Further spread is possible.',
    } },
  ));
});

it('records a formal crisis outcome for the next Team start only after the facilitator marks it resolved', async () => {
  const user = userEvent.setup();
  const debated = { ...liveCrisis, state: 'debated' as const, revision: 3 };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, publish) => {
    publish(debated);
    return vi.fn();
  });
  useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, phase: 'active', currentTurn: 2 });
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(transitionCrisis).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();
  const panel = await screen.findByRole('region', { name: 'Crisis state machine' });
  await user.click(within(panel).getByRole('checkbox', { name: 'Announce a binding outcome at the next Team start' }));
  await user.type(within(panel).getByRole('textbox', { name: 'Public outcome title' }), 'Mutual supply pact');
  await user.type(within(panel).getByRole('textbox', { name: 'Public outcome details' }), 'Each ship publishes its supply request.');
  await user.click(within(panel).getByRole('button', { name: 'Mark resolved' }));
  await waitFor(() => expect(transitionCrisis).toHaveBeenCalledWith(
    debated.crisisId, 'resolved', debated.title, debated.details,
    { crisisKind: 'custom', configurationOverride: '', formalAnnouncement: {
      title: 'Mutual supply pact', details: 'Each ship publishes its supply request.',
    } },
  ));
});

it('activates and releases quarantine while stating that communications remain available', async () => {
  const user = userEvent.setup();
  const outbreak = {
    ...liveCrisis, state: 'delivered' as const, revision: 2,
    crisisKind: 'disease-outbreak' as const,
    diseaseOutbreak: {
      affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.',
    },
  };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, publish) => {
    publish(outbreak);
    return vi.fn();
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'active', activeVesselIds: ['aegis'],
  });
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(setDiseaseQuarantine).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();
  const policy = await screen.findByRole('region', { name: 'Disease quarantine docking policy' });
  expect(within(policy).getByText(/Fleet communications remain available/)).toBeVisible();
  await user.click(within(policy).getByRole('button', { name: 'Activate quarantine' }));
  await waitFor(() => expect(setDiseaseQuarantine).toHaveBeenCalledWith('activate'));

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    quarantineDocking: {
      type: 'quarantine-docking', status: 'active', crisisId: outbreak.crisisId,
      crisisRevision: 2, revision: 1, affectedShipIds: ['aegis'],
      acceptedByShip: {}, communications: 'allowed',
    },
  }));
  await user.click(within(policy).getByRole('button', { name: 'Release quarantine' }));
  await waitFor(() => expect(setDiseaseQuarantine).toHaveBeenCalledWith('release'));
});


it('allows removing an affected ship disabled after drafting before delivering the corrected outbreak', async () => {
  const user = userEvent.setup();
  const diseaseOutbreak = { affectedShipIds: ['dione'], workRestrictions: 'Affected crew cannot work.', escalationRisk: 'Further spread.' };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, publish) => {
    publish({ ...liveCrisis, crisisKind: 'disease-outbreak', diseaseOutbreak });
    return vi.fn();
  });
  useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, phase: 'active', activeVesselIds: ['aegis', 'dione'], dioneEnabled: true });
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(transitionCrisis).mockResolvedValue('applied');
  streamInstances([local]);
  renderConsole();
  const panel = await screen.findByRole('region', { name: 'Crisis state machine' });
  expect(await within(panel).findByRole('checkbox', { name: /^Dione$/i })).toBeChecked();
  act(() => useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, activeVesselIds: ['aegis'], dioneEnabled: false }));
  const inactive = await within(panel).findByRole('checkbox', { name: /Dione.*inactive/i });
  expect(inactive).toBeChecked();
  await user.click(inactive);
  expect(within(panel).queryByRole('checkbox', { name: /Dione/i })).not.toBeInTheDocument();
  await user.click(within(panel).getByRole('checkbox', { name: /AEGIS/ }));
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Crisis delivery pressure' }), 'hold');
  await user.click(within(panel).getByRole('button', { name: 'Mark delivered' }));
  await waitFor(() => expect(transitionCrisis).toHaveBeenCalledWith(
    liveCrisis.crisisId, 'delivered', liveCrisis.title, liveCrisis.details,
    { crisisKind: 'disease-outbreak', configurationOverride: '', deliveryPressure: 'hold', diseaseOutbreak: { ...diseaseOutbreak, affectedShipIds: ['aegis'] } },
  ));
});

it('keeps the facilitator checklist local and read-only inside Setup', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  await user.click(screen.getByRole('button', { name: 'Setup' }));

  const checklist = await screen.findByRole('region', { name: 'Setup checklist' });
  expect(checklist).toHaveTextContent('One facilitator can run the session.');
  expect(checklist).toHaveTextContent('Assistant help is optional');
  expect(checklist).toHaveTextContent('The server validates readiness when Start Production is requested.');
  const room = within(checklist).getByRole('checkbox', { name: 'Room and components are ready' });
  await user.click(room);

  expect(room).toBeChecked();
  expect(confirmSetup).not.toHaveBeenCalled();
  expect(startGame).not.toHaveBeenCalled();
  expect(setFacilitatorResponsibility).not.toHaveBeenCalled();
  expect(useSessionStore.getState().session?.phase).toBe('lobby');
});

it('enables production start for a confirmed empty roster still in the lobby', async () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, phase: 'lobby', currentTurn: 0, setupConfirmed: true });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  await userEvent.setup().click(await setupToggle());
  expect(setupControls().getByRole('button', { name: /start production/i })).toBeEnabled();
  expect(screen.getByRole('group', { name: 'Ordinary production start' })).toHaveTextContent('Ready // confirmed roster');
});


it('normal preparation reserves source-owned targeting choices for the entitled players', async () => {
  useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local); streamInstances([local]);
  renderConsole();
  const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
  expect(within(preparation).queryByRole('checkbox', { name: /Wolf Commander.*targeting reroll/i })).not.toBeInTheDocument();
  expect(within(preparation).queryByRole('checkbox', { name: /AEGIS.*Command and Control/i })).not.toBeInTheDocument();
  expect(within(preparation).queryByRole('checkbox', { name: /Gorgoneion.*Force Field/i })).not.toBeInTheDocument();
  expect(preparation).toHaveTextContent('Source-owned targeting choices remain with the Wolf Commander, Executive Officer and Gorgoneion Captain.');
  expect(preparation).toHaveTextContent('The server advances legal stages after committed player choices.');
});

it('connects current server attack decisions to the GM and withdraws them when the snapshot goes offline', async () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the GM session.');
  useSessionStore.getState().setSession({ ...session, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local); streamInstances([local]);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'pending-commander-uid', displayName: 'Rowan', role: 'player', sessionId: 's1' }] as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({ status: 'declared', turn: 1, revision: 4, preparationRevision: 2,
      currentStep: 'targeting', deadlineAt: '2026-10-03T09:00:00.000Z', airspaceLocked: true,
      parkedCraftIds: [], launchedCraftIds: [], decisionSummary: {
        commander: { status: 'pending', actors: [{ uid: 'pending-commander-uid', connected: false }] },
        commandAndControl: { status: 'waiting-for-commander', actors: [] },
        forceField: { status: 'unavailable', reason: 'no-current-captain' },
      } } as never);
    return vi.fn();
  });
  renderConsole();
  const decisions = await screen.findByRole('region', { name: 'Current attack choices' });
  expect(decisions).toHaveTextContent('Rowan // Reconnect pending');
  expect(decisions).toHaveTextContent('No current Gorgoneion Captain');
  expect(decisions).not.toHaveTextContent('pending-commander-uid');
  act(() => useSessionStore.getState().setConnection('offline'));
  expect(decisions).not.toHaveTextContent('Rowan');
  expect(decisions).toHaveTextContent('Reconnect for current attack choices.');
});

it('ignores an abandoned GM attack callback after this browser claims another instance', async () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the GM session.');
  useSessionStore.getState().setSession({ ...session, phase: 'active', currentTurn: 1 });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local); streamInstances([local]);
  const callbacks: Array<(state: never) => void> = [];
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    callbacks.push(onState);
    onState(null);
    return vi.fn();
  });
  renderConsole();
  await waitFor(() => expect(callbacks).toHaveLength(1));
  const nextInstance = { ...local, id: 'new-gm-instance' };
  streamInstances([nextInstance]);
  act(() => useSessionStore.getState().setGmInstance(nextInstance));
  await waitFor(() => expect(callbacks).toHaveLength(2));
  const attack = { status: 'declared', turn: 1, revision: 5, preparationRevision: 2,
    currentStep: 'targeting', deadlineAt: '2026-10-03T09:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], decisionSummary: {
      commander: { status: 'committed', actors: [] },
      commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'passed' },
    } };
  act(() => callbacks[1]!(attack as never));
  expect(await screen.findByRole('region', { name: 'Current attack choices' })).toHaveTextContent('Choice committed');
  act(() => callbacks[0]!({ ...attack, revision: 99, decisionSummary: {
    ...attack.decisionSummary, commander: { status: 'pending', actors: [] },
  } } as never));
  const decisions = screen.getByRole('region', { name: 'Current attack choices' });
  expect(decisions).toHaveTextContent('Choice committed');
  expect(decisions).not.toHaveTextContent('Choice pending');
});

it('mounts the genuine private boarding ruling for the current live facilitator', async () => {
  prepareLaterWolfAttackFixture('due', 'declared');
  const { getWolfBoardingSpecialChoice } = await import('@/lib/sessionService');
  const { subscribeWolfAttackMemberView } = await import('@/lib/firestore');
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_id, onState) => {
    onState({status: 'declared', turn: 4, revision: 9, preparationRevision: 1, currentStep: 'boarding',
      deadlineAt: new Date(Date.now() + 300000).toISOString(), airspaceLocked: true,
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'current-attack'});
    return vi.fn();
  });
  vi.mocked(subscribeWolfAttackMemberView).mockImplementation((_id, onView) => {
    onView({type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'current-attack',
      turn: 4, revision: 9, status: 'declared', phase: 'active', currentStep: 'boarding', range: null,
      deadlineAt: new Date(Date.now() + 300000).toISOString(), serverTime: new Date().toISOString(),
      visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'], results: []});
    return vi.fn();
  });
  vi.mocked(getWolfBoardingSpecialChoice).mockResolvedValue({type: 'wolf-boarding-special-choice-view',
    sessionId: 's1', turn: 4, revision: 9,
    choice: {kind: 'commander-ruling', targetShipId: 'aegis', condition: 'All Commander-led Wolf Boarding Parties were destroyed.'}});
  renderConsole();
  expect(await screen.findByRole('textbox', {name: 'Facilitator ruling'})).toBeVisible();
  expect(getWolfBoardingSpecialChoice).toHaveBeenCalled();
  act(() => useSessionStore.getState().setSessionSnapshotFreshness('cache'));
  expect(screen.queryByRole('textbox', {name: 'Facilitator ruling'})).toBeNull();
});

it('holds the facilitator route without private controls while the server recovers the original claim', () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmRecoveryPending(true);
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, role: 'player' });
  renderConsole();
  expect(screen.getByRole('status', { name: 'GM connection recovery' })).toBeVisible();
  expect(screen.queryByText('Role selection route')).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Crisis state machine' })).not.toBeInTheDocument();
  expect(subscribeGmCrisisState).not.toHaveBeenCalled();
});


it('closes expanded DRADIS during recovery, releases scroll, and rebinds keyboard focus after reopening', async () => {
  const user = userEvent.setup();
  const priorOverflow = document.body.style.overflow;
  useSessionStore.getState().setGmInstance(local); streamInstances([local]); renderConsole();
  await screen.findByRole('region', { name: /fleet dradis/i });
  await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
  expect(document.body.style.overflow).toBe('hidden');
  act(() => useSessionStore.getState().setGmRecoveryPending(true));
  expect(screen.getByRole('status', { name: 'GM connection recovery' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
  expect(document.body.style.overflow).toBe(priorOverflow);
  act(() => useSessionStore.getState().setGmRecoveryPending(false));
  await screen.findByRole('region', { name: /fleet dradis/i });
  expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
  await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
  const dialog = screen.getByRole('dialog', { name: /fleet dradis/i });
  expect(screen.getByRole('button', { name: /close dradis/i })).toHaveFocus();
  await user.keyboard('{Shift>}{Tab}{/Shift}');
  expect(dialog.contains(document.activeElement)).toBe(true);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
  expect(document.body.style.overflow).toBe(priorOverflow);
  expect(screen.getByRole('button', { name: /zoom into dradis panel/i })).toHaveFocus();
});


it.each([['idle', 'cache'], ['connecting', 'server'], ['live', 'cache']] as const)(
  'waits for live server authority before private GM subscription during %s/%s startup',
  async (connection, freshness) => {
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    useSessionStore.getState().setConnection(connection);
    useSessionStore.getState().setSessionSnapshotFreshness(freshness);
    await act(async () => {
      renderConsole();
      await import('@/lib/firestore');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(subscribeGmInstances).not.toHaveBeenCalled();
    expect(subscribeGmCrisisState).not.toHaveBeenCalled();
    act(() => {
      useSessionStore.getState().setConnection('live');
      useSessionStore.getState().setSessionSnapshotFreshness('server');
    });
    await waitFor(() => expect(subscribeGmCrisisState).toHaveBeenCalledTimes(1));
    expect(useSessionStore.getState().gmInstance).toEqual(local);
    expect(useSessionStore.getState().gmRecoveryPending).toBe(false);
  },
);

it.each(['cache', 'offline'] as const)(
  'ignores an in-flight private GM callback and error after authority changes to %s',
  async (nextAuthority) => {
    let publish: ((state: CrisisStateProjection | null) => void) | undefined;
    let fail: (() => void) | undefined;
    vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState, onError) => {
      publish = onState;
      fail = onError;
      onState(liveCrisis);
      return vi.fn();
    });
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    renderConsole();
    await waitFor(() => expect(useSessionStore.getState().gmCrisisState).toEqual(liveCrisis));
    act(() => {
      if (nextAuthority === 'cache') useSessionStore.getState().setSessionSnapshotFreshness('cache');
      else useSessionStore.getState().setConnection('offline');
      // Fire before React effect cleanup, as an already queued SDK callback can.
      publish?.(liveCrisis);
      fail?.();
    });
    expect(useSessionStore.getState().gmCrisisState).toBeNull();
    expect(useSessionStore.getState().gmRecoveryPending).toBe(false);
    expect(useSessionStore.getState().communicationError).toBeNull();
    expect(useSessionStore.getState().gmInstance).toEqual(local);
    act(() => {
      useSessionStore.getState().setConnection('live');
      useSessionStore.getState().setSessionSnapshotFreshness('server');
    });
    await waitFor(() => expect(subscribeGmCrisisState).toHaveBeenCalledTimes(2));
    expect(useSessionStore.getState().gmCrisisState).toEqual(liveCrisis);
  },
);

it('withdraws current live GM authority when its verified private listener fails', async () => {
  let fail: (() => void) | undefined;
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState, onError) => {
    fail = onError;
    onState(liveCrisis);
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();
  await waitFor(() => expect(useSessionStore.getState().gmCrisisState).toEqual(liveCrisis));
  act(() => fail?.());
  expect(useSessionStore.getState().gmRecoveryPending).toBe(true);
  expect(useSessionStore.getState().gmCrisisState).toBeNull();
  expect(useSessionStore.getState().connection).toBe('offline');
  expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
  expect(useSessionStore.getState().communicationError?.code).toBe('gm-crisis-link');
});

it.each(['cache', 'offline'] as const)(
  'ignores an in-flight GM manifest error after authority changes to %s',
  async (nextAuthority) => {
    let fail: (() => void) | undefined;
    vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
      onState(liveCrisis);
      return vi.fn();
    });
    vi.mocked(subscribeGmInstances).mockImplementation((_sessionId, onInstances, onError) => {
      fail = onError;
      onInstances([local]);
      return vi.fn();
    });
    useSessionStore.getState().setGmInstance(local);
    renderConsole();
    await waitFor(() => expect(useSessionStore.getState().gmCrisisState).toEqual(liveCrisis));
    act(() => {
      if (nextAuthority === 'cache') useSessionStore.getState().setSessionSnapshotFreshness('cache');
      else useSessionStore.getState().setConnection('offline');
      fail?.();
    });
    expect(useSessionStore.getState().gmRecoveryPending).toBe(false);
    expect(useSessionStore.getState().communicationError).toBeNull();
    expect(useSessionStore.getState().gmInstance).toEqual(local);
    expect(useSessionStore.getState().gmCrisisState).toBeNull();
  },
);


it.each(['offline', 'cache'] as const)(
  'closes expanded DRADIS when verified GM connectivity becomes %s without a recovery flag',
  async (nextAuthority) => {
    const user = userEvent.setup();
    const priorOverflow = document.body.style.overflow;
    vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
      onState(liveCrisis);
      return vi.fn();
    });
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    renderConsole();
    await waitFor(() => expect(useSessionStore.getState().gmCrisisState).toEqual(liveCrisis));
    await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
    expect(document.body.style.overflow).toBe('hidden');
    act(() => {
      if (nextAuthority === 'offline') useSessionStore.getState().setConnection('offline');
      else useSessionStore.getState().setSessionSnapshotFreshness('cache');
    });
    expect(useSessionStore.getState().gmRecoveryPending).toBe(false);
    expect(useSessionStore.getState().gmInstance).toEqual(local);
    expect(useSessionStore.getState().gmCrisisState).toBeNull();
    // Offline keeps the established reconnect readout without inventing a recovery claim.
    expect(screen.queryByRole('status', { name: 'GM connection recovery' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
    expect(screen.queryByText('Role selection route')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe(priorOverflow);
    act(() => {
      useSessionStore.getState().setConnection('live');
      useSessionStore.getState().setSessionSnapshotFreshness('server');
    });
    await screen.findByRole('region', { name: /fleet dradis/i });
    expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
    await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
    expect(screen.getByRole('button', { name: /close dradis/i })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /fleet dradis/i })).toBeNull();
    expect(document.body.style.overflow).toBe(priorOverflow);
    expect(screen.getByRole('button', { name: /zoom into dradis panel/i })).toHaveFocus();
  },
);

it('shows the GM console guard copy when an Approaching Vessel ruling is recorded before live GM authority is verified (review R2)', async () => {
  const user = userEvent.setup();
  const debatedApproach: CrisisStateProjection = {
    sessionId: 's1', crisisId: 'approach-1', state: 'debated', revision: 3,
    title: 'Approaching vessel', details: 'A pilot beacon is broadcasting.', crisisKind: 'approaching-vessel',
  };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    onState(debatedApproach);
    return vi.fn();
  });
  // The instance stream has not delivered yet, so the console has not verified live GM authority.
  vi.mocked(subscribeGmInstances).mockImplementation(() => vi.fn());
  useSessionStore.getState().setGmInstance(local);
  renderConsole();
  await screen.findByRole('region', { name: 'Crisis state machine' });
  act(() => useSessionStore.getState().setGmCrisisState(debatedApproach));
  const panel = await screen.findByRole('region', { name: 'Approaching Vessel adjudication' });
  await user.click(within(panel).getAllByRole('checkbox')[0]!);
  await user.type(within(panel).getByRole('textbox', { name: 'Fleet response instructions' }), 'Wait briefly, then leave.');
  await user.click(within(panel).getByRole('button', { name: 'Commit adjudication and response' }));

  expect(await within(panel).findByText(
    'Record the response only for the current debated Approaching Vessel crisis with live GM authority.')).toBeVisible();
});

it('shows the GM console guard copy when a prisoner ruling is recorded before the setup revision loads (review R2)', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, phase: 'active', currentTurn: 2,
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as never);
  vi.mocked(subscribeGmArrestPosseCalculation).mockImplementation((_sessionId, onCalculation) => {
    onCalculation({ type: 'arrest-posse-calculation', sessionId: 's1', revision: 1, requestId: 'arrest-calc',
      targetUid: 'u2', defenders: 0, requiredPlayers: 7, censusRevision: 9 } as never);
    return vi.fn();
  });
  vi.mocked(subscribeGmArrestCase).mockImplementation((_sessionId, _targetUid, onCase) => {
    onCase({ type: 'arrest-case', sessionId: 's1', targetUid: 'u2', status: 'pending-resolution', outcome: 'arrested',
      turn: 1, revision: 2, requiredPlayers: 7, presentPlayers: 7, deadlineCycle: 2, requestId: 'arrest-1' } as never);
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  streamInstances([local]);
  renderConsole();

  const prisoner = await screen.findByRole('region', { name: 'Arrested prisoner case' });
  await user.click(within(prisoner).getByRole('button', { name: 'Release prisoner' }));

  expect(await screen.findByText('Reconnect to load the current setup revision before ruling on this case.')).toBeVisible();
});

it('#596 shows the facilitator the Wolf Commander targeting rerolls lost to a lapse', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession, phase: 'active', currentTurn: 1 } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  const rerolls = 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them';
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
    onState({
      status: 'declared', turn: 1, revision: 3, preparationRevision: 2, currentStep: 'targeting',
      deadlineAt: '2026-09-24T20:00:00.000Z', airspaceLocked: true, parkedCraftIds: [], launchedCraftIds: [],
      memberResults: [{ status: 'committed', range: 'targeting', sourceId: 'targeting-lapse-commander-rerolls',
        targetId: null, bearing: null, contactReference: 'Wolf Commander', effect: rerolls, outcome: {},
        serverTime: '2026-09-24T19:58:00.000Z' }],
    });
    return vi.fn();
  });
  renderConsole();

  const lost = await screen.findByRole('region', { name: 'Targeting choices lost to a lapse' });
  expect(within(lost).getAllByRole('listitem').map((item) => item.textContent)).toEqual([rerolls]);
  expect(screen.queryByRole('region', { name: 'Boarding choices lost to a lapse' })).not.toBeInTheDocument();
});

// #645: the facilitator picks the Wolf threat's target part by its ships, never by its group id.
it('names each target part in the facilitator threat controls by its ships, not its group id', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...activeSession, phase: 'active', currentTurn: 3,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
    turnPhase: { turn: 3, teamPhaseEndsAt: new Date(Date.now() - 1_000).toISOString(),
      openAirspaceEndsAt: new Date(Date.now() + 300_000).toISOString(),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false } },
  } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  vi.mocked(subscribeGmWolfAttackWindow).mockImplementation((_id, onWindow) => {
    onWindow({ status: 'resolved', turn: 2, revision: 2 });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfAttackState).mockImplementation((_id, onState) => {
    onState({ status: 'resolved', turn: 2, attackNumber: 1, revision: 3, currentStep: 'resolved',
      deadlineAt: new Date(Date.now()).toISOString(), airspaceLocked: false, parkedCraftIds: [], launchedCraftIds: [],
      attackId: 'attack-1' } as never);
    return vi.fn();
  });
  renderConsole();

  const controls = await screen.findByRole('region', { name: /cycle controls/i });
  const group = within(controls).getByRole('combobox', { name: 'Target fleet group' });
  expect(within(group).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['Select a fleet group', 'Part with AEGIS and Dione', 'Part with Shepherd']);
});

it('names the homing beacon\'s target part by its ships, not its group id', async () => {
  const activeSession = useSessionStore.getState().session;
  if (!activeSession) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...activeSession,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' } } as never);
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt({
      type: 'wolf-action-receipt', status: 'committed', action: 'homing-beacon',
      projectionRevision: 7, sessionId: 's1', requestId: 'wolf-beacon-1', cycle: 4,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active', revision: 3,
      idempotencyKey: 'wolf-beacon-1', auditId: 'wolf-homing-beacon-wolf-beacon-1',
      groupId: 'fleet-1', coordinate: '5143', dueCycle: 5,
      arrivalTiming: 'after-cycle-start', oldSuspicion: 11, suspicionIncrement: 5,
      newSuspicion: 16, roll: 1, total: 17, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
    });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const receipt = await screen.findByRole('region', { name: 'Latest Wolf action receipt' });
  expect(receipt).toHaveTextContent('5143 // Part with AEGIS and Dione // eligible after cycle 5 starts');
  expect(receipt).not.toHaveTextContent(/fleet-\d/i);
});

// #645 F2: the facilitator's roster readouts name players by display name and role title,
// roles and craft by their printed names, and the deciding facilitator by their console name,
// never by an account uid, a role id, a craft id or a loyalty id.
it('names players, roles and craft in the facilitator roster readouts without uids or ids (#645)', async () => {
  const raw = /\bu2\b|dione-engineer|\bphilia\b|wolf-agent/;
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'u2', sessionId: 's1', role: 'player', displayName: 'Alice', assignedRoleId: 'dione-engineer',
      seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  useSessionStore.getState().setGmLoyaltyCensus({ revision: 7, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10 }] });
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt({ type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies', projectionRevision: 5,
      sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3, actorUid: 'u2', actorRoleId: 'dione-engineer',
      vesselId: 'philia', phase: 'active', revision: 1, idempotencyKey: 'wolf-supply-1',
      auditId: 'wolf-supply-sabotage-wolf-supply-1', resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
      oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10, roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell the table a Wolf acted here.' });
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfSuspicionHistory).mockImplementation((_sessionId, onHistory) => {
    onHistory([{ type: 'wolf-suspicion-history', status: 'committed', action: 'sabotage-supplies',
      source: 'wolf-supply-sabotage', sessionId: 's1', requestId: 'wolf-supply-2', cycle: 3, actorUid: 'u2',
      actorRoleId: 'dione-engineer', oldSuspicion: 8, increment: 2, newSuspicion: 10, roll: 6, total: 16,
      clueTier: 'wolf-activity-hint', disclosure: 'Tell the table a Wolf acted here.',
      auditId: 'audit-2', createdAt: '2026-09-20T20:00:00.000Z' }]);
    return vi.fn();
  });
  vi.mocked(subscribeGmWolfClueDisclosure).mockImplementation((_sessionId, onDisclosure) => {
    onDisclosure({ revision: 5, actorUid: 'u2', action: 'sabotage-supplies', cycle: 3, requestId: 'wolf-supply-3',
      oldSuspicion: 8, increment: 2, newSuspicion: 10, roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell the table a Wolf acted here.' });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const census = await screen.findByRole('region', { name: 'Private loyalty census' });
  expect(within(census).getByRole('rowheader', { name: 'Alice (Dione Engineer)' })).toBeVisible();
  expect(within(census).getByLabelText('Facilitator note for Alice (Dione Engineer)')).toBeInTheDocument();
  expect(census).toHaveTextContent('Wolf Agent');
  const receipt = screen.getByRole('region', { name: 'Latest Wolf action receipt' });
  expect(receipt).toHaveTextContent('ActorAlice');
  expect(receipt).toHaveTextContent('CoverDione Engineer');
  expect(receipt).toHaveTextContent('CraftF.S. Philia');
  expect(screen.getByRole('region', { name: 'Private Wolf suspicion history' }))
    .toHaveTextContent('Cycle 3 // Alice // Dione Engineer');
  expect(screen.getByRole('region', { name: 'Latest Wolf suspicion clue' }))
    .toHaveTextContent('player Alice (Dione Engineer)');
  for (const name of ['Private loyalty census', 'Latest Wolf action receipt', 'Private Wolf suspicion history',
    'Latest Wolf suspicion clue']) {
    const region = screen.getByRole('region', { name });
    expect(region.textContent).not.toMatch(raw);
    for (const element of region.querySelectorAll('[aria-label]')) expect(element.getAttribute('aria-label')).not.toMatch(raw);
  }
});

it('offers rule-call recipients by name and role, not by uid (#645)', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setGmInstance(local);
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'u2', sessionId: 's1', role: 'player', displayName: 'Alice', assignedRoleId: 'dione-engineer',
      seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Facilitator rule call' });
  await user.selectOptions(within(panel).getByLabelText('Audience'), 'selected-player');
  expect(within(panel).getByRole('option', { name: 'Alice (Dione Engineer)' })).toHaveValue('u2');
});

it('names the deciding facilitator by their console name, not their uid (#645)', async () => {
  const crisis: CrisisStateProjection = { sessionId: 's1', crisisId: 'unrest-a', state: 'debated', revision: 3,
    title: 'Civil Unrest A', details: 'Team grievances.', crisisKind: 'civil-unrest' };
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => { onState(crisis); return vi.fn(); });
  vi.mocked(subscribeGmCivilUnrestResolution).mockImplementation((_sessionId, onResolution) => {
    onResolution({ sessionId: 's1', crisisId: 'unrest-a', crisisRevision: 3, state: 'debated', revision: 1,
      presidentResponse: 'Response', consequence: 'Consequence', rationale: 'Rationale', grievanceRevisions: [],
      recordedBy: 'facilitator', actorUid: 'u1', updatedAt: '2026-01-01T00:00:00.000Z' } as never);
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Private Civil Unrest resolution' });
  expect(panel).toHaveTextContent('Decision actor // facilitator // Bridge laptop');
  expect(panel.textContent).not.toMatch(/\bu1\b/);
});

// #617 attack-status follow-up 1: the facilitator reads how long is left before the attack
// deadline, beside the declaration and in the private receipt, outside the live announcement.
// The attack state has no server time, so the session root's server-written updatedAt is the
// reference when this device clock runs behind it.
it('shows the facilitator the time left before a declared attack deadline, counted down without a live announcement', async () => {
  const now = Date.parse('2026-09-24T19:57:30.000Z');
  vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
  try {
    const deadlineAt = '2026-09-24T20:00:00.000Z';
    const activeSession = useSessionStore.getState().session;
    if (!activeSession) throw new Error('Expected the test session.');
    useSessionStore.getState().setSession({
      ...activeSession,
      phase: 'active',
      currentTurn: 1,
      // The server last wrote the session at 19:58:10; this device still reads 19:57:30.
      updatedAt: '2026-09-24T19:58:10.000Z',
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: '2026-09-24T19:45:00.000Z',
        openAirspaceEndsAt: deadlineAt,
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      },
    } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmInstance(local);
    streamInstances([local]);
    vi.mocked(subscribeGmWolfAttackState).mockImplementation((_sessionId, onState) => {
      onState({
        status: 'declared', turn: 1, revision: 6, preparationRevision: 2,
        currentStep: 'long-range', deadlineAt, airspaceLocked: true,
        parkedCraftIds: [], launchedCraftIds: [],
      });
      return vi.fn();
    });
    renderConsole();

    const preparation = await screen.findByRole('region', { name: 'Private Wolf attack preparation' });
    const line = await within(preparation).findByText(/^Attack deadline/);
    expect(line).toHaveTextContent(/^Attack deadline .+ \/\/ 1 min left$/);
    expect(line.closest('[aria-live]')).toBeNull();
    expect(within(preparation).getByText(/^Current revision 6/)).toHaveTextContent(/\/\/ 1 min left$/);
    // The live announcement keeps only the clock time, so it is not re-announced every tick.
    expect(within(preparation).getByText(/^Declaration \/\/ committed/)).not.toHaveTextContent(/left/);

    // 110 s were left by the server reference; 51 s later, 59 s are left.
    act(() => { vi.advanceTimersByTime(51_000); });
    expect(line).toHaveTextContent(/\/\/ under a minute left$/);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(line).toHaveTextContent(/\/\/ deadline reached, awaiting the server$/);
  } finally {
    vi.useRealTimers();
  }
});

// #645 round 3: an actor the roster no longer holds reads by one shared rule, so the census and the
// Wolf action receipt name them alike ("Crew member N" from their census row).
it('names an actor missing from the roster the same way in the census and the Wolf action receipt', async () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({ revision: 7, entries: [
    { uid: 'u9', kind: 'fleet-loyalist', suspicion: 0 }, { uid: 'u2', kind: 'wolf-agent', suspicion: 10 },
  ] });
  vi.mocked(subscribeGmWolfActionReceipt).mockImplementation((_sessionId, onReceipt) => {
    onReceipt({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies', projectionRevision: 5,
      sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3, actorUid: 'u2', actorRoleId: 'dione-engineer',
      vesselId: 'philia', phase: 'active', revision: 1, idempotencyKey: 'wolf-supply-1',
      auditId: 'wolf-supply-sabotage-wolf-supply-1', resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
      oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10, roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Handle the clue.', createdAt: '2026-09-20T20:00:00.000Z',
    });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();
  const census = screen.getByRole('region', { name: 'Private loyalty census' });
  expect(within(census).getByRole('rowheader', { name: 'Crew member 2' })).toBeInTheDocument();
  const receipt = await screen.findByRole('region', { name: 'Latest Wolf action receipt' });
  expect(receipt).toHaveTextContent('ActorCrew member 2Cover');
});

// #645 (0.6.1): the roster's current Arbour call names its holder from the roster the facilitator holds, never a uid.
it('names the current Universal Arbour call holder by name and role', async () => {
  useSessionStore.getState().setGmInstance(local);
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 7,
    entries: [{ uid: 'u2', kind: 'universal-arbour', suspicion: 10 }],
  });
  vi.mocked(subscribeSessionPlayers).mockImplementation((_sessionId, onPlayers) => {
    onPlayers([{ uid: 'u2', sessionId: 's1', role: 'player', displayName: 'Alice', assignedRoleId: 'dione-engineer',
      seatId: null, connected: true, joinedAt: '2026-01-01T00:00:00.000Z' } as never]);
    return vi.fn();
  });
  vi.mocked(subscribeGmArbourVision).mockImplementation((_sessionId, onVision) => {
    onVision({ sessionId: 's1', recipientUid: 'u2', revision: 2, kind: 'danger', text: 'Danger at the relay.',
      label: 'FACILITATOR CALL' });
    return vi.fn();
  });
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Universal Arbour facilitator call' });
  expect(await within(panel).findByText('Current call // revision 2 // Alice (Dione Engineer)')).toBeVisible();
  expect(panel).not.toHaveTextContent(/\/\/ u2\b/);
});

// #645 (0.6.1): the Civil Unrest grievance links name each ship by its printed name, never its id.
it('names the Civil Unrest grievance links by printed ship names', async () => {
  vi.mocked(subscribeGmCrisisState).mockImplementation((_sessionId, onState) => {
    onState({ sessionId: 's1', crisisId: 'unrest-a', state: 'debated', revision: 3,
      title: 'Civil Unrest A', details: 'Team grievances.', crisisKind: 'civil-unrest' });
    return vi.fn();
  });
  vi.mocked(subscribeGmCivilUnrestResolution).mockImplementation((_sessionId, onResolution) => {
    onResolution({ sessionId: 's1', crisisId: 'unrest-a', crisisRevision: 3, state: 'debated', revision: 1,
      presidentResponse: 'Response', consequence: 'No change', rationale: 'Rationale',
      grievanceRevisions: [{ shipId: 'dione', revision: 2 }, { shipId: 'refinery-124', revision: null }],
      recordedBy: 'facilitator', actorUid: 'u1', updatedAt: '2026-01-01T00:00:00.000Z' });
    return vi.fn();
  });
  useSessionStore.getState().setGmInstance(local);
  streamInstances([local]);
  renderConsole();

  const panel = await screen.findByRole('region', { name: 'Private Civil Unrest resolution' });
  expect(within(panel).getByLabelText('Current Civil Unrest grievance links'))
    .toHaveTextContent('Current grievance links // Dione: revision 2 // Refinery 124: absent');
});
