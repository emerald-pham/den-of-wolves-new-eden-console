// #523: the grievance panel sends through the real session module on the
// in-memory command transport, so an unexpected engine error the transport
// raises (one with no transport code) reaches the panel exactly as it would in
// the app. Only the Firestore listeners and the Firebase SDK are replaced.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as FirestoreModule from '@/lib/firestore';
import { useSessionStore } from '@/store/useSessionStore';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { setSessionCommandTransport } from '@/lib/sessionService';
import CivilUnrestGrievancePanel from './CivilUnrestGrievancePanel';

const listeners = vi.hoisted(() => ({ team: [] as Array<(value: unknown) => void> }));

vi.mock('firebase/auth', () => ({ signInAnonymously: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/firebase', () => ({ auth: () => ({ currentUser: { uid: 'u1' } }), functions: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirestoreModule>()),
  subscribeCivilUnrestPublic: vi.fn(() => vi.fn()),
  subscribeCivilUnrestGrievance: vi.fn((_sessionId: string, _shipId: string, callback: (value: unknown) => void) => {
    listeners.team.push(callback);
    return vi.fn();
  }),
}));

let transport: InMemoryCommandTransport;
let restoreTransport: () => void = () => undefined;

beforeEach(() => {
  listeners.team = [];
  transport = createInMemoryCommandTransport();
  restoreTransport = setSessionCommandTransport(transport);
  const store = useSessionStore.getState();
  store.reset();
  store.setIdentity(
    {
      id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm', createdAt: '', updatedAt: '',
      activeVesselIds: ['icebreaker'],
      currentTurn: 1,
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: '2099-09-13T12:05:00.000Z',
        openAirspaceEndsAt: '2099-09-13T12:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'Miner', role: 'player', seatId: null,
      assignedRoleId: 'icebreaker-miner', activeConsoleRoleId: 'icebreaker-miner', joinedAt: '',
    },
  );
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
});

afterEach(() => restoreTransport());

it('shows safe fallback copy, not the engine text, when an unexpected error without a code fails the grievance (#523)', async () => {
  transport.handle(() => { throw new TypeError("Cannot read properties of undefined (reading 'grievanceRevision')"); });
  render(<CivilUnrestGrievancePanel crisisId="civil-unrest" crisisRevision={4} crisisState="delivered" />);
  act(() => listeners.team[0]!(null));

  fireEvent.change(screen.getByLabelText("Your team's grievance"), { target: { value: 'Rations are short.' } });
  fireEvent.click(screen.getByRole('button', { name: /grievance/i }));

  expect(await screen.findByText('The command could not be completed. Refresh the live state and try again.'))
    .toBeVisible();
  expect(transport.calls.map((call) => call.callable)).toEqual(['submitCivilUnrestGrievance']);
  expect(screen.queryByText(/grievanceRevision/)).not.toBeInTheDocument();
});
