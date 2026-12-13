import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '@/App';
import { useSessionStore } from '@/store/useSessionStore';
import { acknowledgeSessionWaiver } from '@/lib/sessionWaiver';
import { MOTION_SAFETY_STORAGE_KEY } from '@/lib/motionSafety';
import type { GameSession, Player, WolfAttackMemberView } from '@/types/game';
import type * as FirebaseModule from '@/lib/firebase';
import type * as FirestoreModule from '@/lib/firestore';
import type * as SessionServiceModule from '@/lib/sessionService';

// #589 F1, in the real app shell (App routes, fixed header, ticker): the Shepherd
// Captain's console shows the fleet's Ring preparation through the ordinary
// workspace read. A candidate ship result the panel has no words for reads
// "Result recorded", never a Station label: the Ring path sends no Station result.
// The callable boundary answers the workspace read; every other read is empty.
const server = vi.hoisted(() => ({
  reads: [] as string[],
  workspace: undefined as unknown,
  call: async (name: string) => {
    server.reads.push(name);
    if (name === 'readCandidateWorkspace') return { data: server.workspace };
    return { data: null };
  },
}));

vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn((_functions: unknown, name: string) => () => server.call(name)),
}));
vi.mock('@/lib/firebase', async (importOriginal) => ({
  ...(await importOriginal<typeof FirebaseModule>()),
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));
// Keep the real station-loss handling; stub only network and presence side effects.
vi.mock('@/lib/sessionService', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionServiceModule>()),
  connectAutomatically: vi.fn().mockResolvedValue(undefined),
  refreshPresence: vi.fn().mockResolvedValue(undefined),
  reconcileGmAuthority: vi.fn().mockResolvedValue(undefined),
  refreshCommissarPurgeAuthority: vi.fn().mockResolvedValue(null),
  listGmInstances: vi.fn().mockResolvedValue([]),
  releaseConsoleRole: vi.fn().mockResolvedValue(undefined),
  selectConsoleRole: vi.fn(),
  getWolfBoardingDefenceChoice: vi.fn(async () => null),
  getWolfRangeActionChoice: vi.fn(async () => null),
  getWolfForceFieldChoice: vi.fn(async () => null),
  popShipConfetti: vi.fn(),
}));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirestoreModule>()),
  sessionSnapshotAuthorityFor: vi.fn(() => ({ hasServerSessionAuthority: false })),
  subscribeSessionState: vi.fn(() => vi.fn()),
  subscribeCrisisReport: vi.fn(() => vi.fn()),
  subscribeConnectedPlayers: vi.fn(() => vi.fn()),
  subscribeLoyaltyCensus: vi.fn(() => vi.fn()),
  subscribeGmWolfHackingAlerts: vi.fn(() => vi.fn()),
  subscribePlayerHackingNotices: vi.fn(() => vi.fn()),
  subscribeGmInstances: vi.fn(() => vi.fn()),
  subscribeShipConfetti: vi.fn(() => vi.fn()),
  subscribeSessionEvents: vi.fn((_sessionId: string, onEvents: (events: never[]) => void) => {
    onEvents([]);
    return vi.fn();
  }),
  subscribeDamageDraws: vi.fn((_sessionId: string, onDraws: (draws: never[]) => void) => {
    onDraws([]);
    return vi.fn();
  }),
  subscribeVipCards: vi.fn(() => vi.fn()),
  subscribeWolfAttackMemberView: vi.fn((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView(null);
    return vi.fn();
  }),
  subscribeShuttleDeparture: vi.fn((_sessionId, _shuttleId, onDeparture: (departure: null) => void) => {
    onDeparture(null);
    return vi.fn();
  }),
}));
vi.mock('@/lib/versionUpgrade', () => ({ startVersionUpgradeMonitor: vi.fn(() => vi.fn()) }));

const captain: Player = {
  uid: 'u1', sessionId: 's1', displayName: 'Captain', role: 'player', seatId: 'shepherd-captain',
  assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain', fleetGroupId: 'fleet-1',
  joinedAt: '2026-09-12T00:00:00.000Z',
};
const session = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1',
  currentTurn: 3, activeRoleIds: ['shepherd-captain'], activeVesselIds: ['shepherd', 'aegis'],
  shipFleetGroupIds: { shepherd: 'fleet-1', aegis: 'fleet-1' },
  currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 1,
    candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }] },
  shipUpgrades: { shepherd: [], aegis: [] },
  turnPhase: {
    turn: 3, teamPhaseEndsAt: '2026-09-12T00:00:00.000Z', openAirspaceEndsAt: '2099-01-01T00:15:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  },
  createdAt: '2026-09-12T00:00:00.000Z', updatedAt: '2026-09-12T00:00:00.000Z',
} as unknown as GameSession;
const ship = (shipId: string, result: string) => ({ shipId, result, fuelCost: 5, canAct: false, blocker: '' });

// Lazy route chunks can load slowly when the whole suite runs in parallel.
const slow = { timeout: 10_000 };

beforeEach(() => {
  window.location.hash = '#/';
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem(MOTION_SAFETY_STORAGE_KEY, JSON.stringify({ acknowledgedAt: Date.now(), choice: 'reduce' }));
  acknowledgeSessionWaiver(localStorage, Date.now());
  server.reads.length = 0;
  server.workspace = { type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 3, revision: 2,
    edition: 'home', editionLocked: true, paths: [{ code: 'N', coordinate: '6798', title: 'Ancient Jump Ring',
      blockers: [], nextActor: 'Each ship chooses passage; the facilitator may choose opposite-side sabotage.',
      materials: 10, materialsRequired: 10, researchCount: 5, researchRequired: 5, shuttleCommitted: true,
      repaired: true, sabotaged: false, completed: false, canSabotage: false, researchChoices: [], engineeringShuttles: [],
      ships: [ship('shepherd', 'crossed'), ship('aegis', 'activated')] }] };
  const state = useSessionStore.getState();
  state.reset();
  state.setIdentity(session, captain);
  state.setMode('console');
  state.setConnection('live');
  state.setSessionSnapshotFreshness('server');
});

it('reads a candidate ship result it has no words for as recorded, never as a Station activation', async () => {
  window.location.hash = '#/ships/shepherd/roles/shepherd-captain';
  render(<App />);

  const preparation = await screen.findByRole('region', { name: 'Candidate preparation and actions' }, slow);
  expect(await within(preparation).findByRole('heading', { name: 'Ancient Jump Ring' }, slow)).toBeInTheDocument();
  // The real shell around it: the app's banners and the Shepherd console's own heading.
  expect(screen.getAllByRole('banner').length).toBeGreaterThan(0);
  expect(screen.getByRole('heading', { level: 1, name: 'Shepherd' })).toBeInTheDocument();
  const rows = [...preparation.querySelectorAll('ul.candidate-preparation__ships li')].map(row => row.textContent);
  expect(rows).toEqual(['Shepherd // Crossed the Ring', 'AEGIS // Result recorded']);
  expect(within(preparation).queryByText(/Station/)).not.toBeInTheDocument();
  expect(server.reads).toContain('readCandidateWorkspace');
}, 60_000);
