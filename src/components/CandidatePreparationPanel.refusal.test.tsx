import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import CandidatePreparationPanel from './CandidatePreparationPanel';
import { useSessionStore } from '@/store/useSessionStore';

// A server refusal of a Ring choice is final: the panel with the real candidate
// service must let the player choose again instead of offering only a retry
// that the server refuses the same way forever.
const transport = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: (_: unknown, name: string) => (payload: unknown) => transport.call(name, payload) }));
vi.mock('@/lib/firebase', () => ({ functions: () => ({}) }));
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: vi.fn() }));

// The server's wire reply, which still carries the Station (P) fields until #620 release 2.
const ring = {
  code: 'N', coordinate: '6798', title: 'Ancient Jump Ring', blockers: [],
  nextActor: 'Each ship chooses passage; the GM may choose opposite-side sabotage.',
  materials: 10, materialsRequired: 10, researchCount: 5, researchRequired: 5, shuttleCommitted: true, repaired: true,
  liberated: false, chargeCapacity: 0, requiredCapacity: 18, reactorShipIds: [], activated: false, sabotaged: false,
  completed: false, canSabotage: false, researchChoices: [], engineeringShuttles: [],
  ships: [{ shipId: 'shepherd', result: 'awaiting-choice', fuelCost: 5, reactorCapacity: 0, canAct: true, blocker: '' }],
};
const workspace = (revision: number) => ({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
  revision, edition: 'home', editionLocked: true, paths: [ring] });

beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
  let revision = 4;
  transport.call.mockImplementation(async (name: string) => {
    if (name === 'readCandidateWorkspace') return { data: workspace(revision) };
    revision = 5;
    throw Object.assign(new Error('Candidate revision changed; refresh the live record.'), { code: 'functions/failed-precondition' });
  });
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6 } as never,
    me: { uid: 'captain', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never,
    gmInstance: null, connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('lets the player choose again after the server refuses a Ring choice, also after a reload', async () => {
  const user = userEvent.setup();
  const first = render(<CandidatePreparationPanel />);

  await user.click(await screen.findByRole('button', { name: 'Cross Ring // shepherd // five fuel' }));

  expect(await screen.findByRole('status')).toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
  expect(screen.queryByRole('button', { name: 'Retry original candidate request' })).not.toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Cross Ring // shepherd // five fuel' })).toBeEnabled();
  first.unmount();

  render(<CandidatePreparationPanel />);
  expect(await screen.findByRole('button', { name: 'Cross Ring // shepherd // five fuel' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Retry original candidate request' })).not.toBeInTheDocument();
});
