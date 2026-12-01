import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import CandidatePreparationPanel from './CandidatePreparationPanel';
import type { CandidateAttempt, CandidatePathView } from '@/lib/candidateService';
import { useSessionStore } from '@/store/useSessionStore';

// Y1 ordinary consumer: after a lost acknowledgement the reloaded panel offers
// only the original Ring request, resends it unchanged and shows the original result.
const service = vi.hoisted(() => ({ read: vi.fn(), execute: vi.fn(), create: vi.fn(), recover: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: vi.fn() }));
vi.mock('@/lib/candidateService', () => ({ readCandidateWorkspace: service.read, executeCandidateAttempt: service.execute,
  createCandidateAttempt: service.create, recoverCandidateAttempt: service.recover, selectCandidateEdition: vi.fn() }));

const ring: CandidatePathView = {
  code: 'N', coordinate: '6798', title: 'Ancient Jump Ring', blockers: [],
  nextActor: 'Each ship chooses passage; the GM may choose opposite-side sabotage.',
  materials: 10, materialsRequired: 10, researchCount: 5, researchRequired: 5, shuttleCommitted: true, repaired: true,
  liberated: false, chargeCapacity: 0, requiredCapacity: 18, reactorShipIds: [], activated: false, sabotaged: false,
  completed: false, canSabotage: false, researchChoices: [], engineeringShuttles: [],
  ships: [{ shipId: 'aegis', result: 'crossed', summary: 'Ring passage committed. Five fuel spent; the ship reached safety.',
    fuelSpent: 5, fuelCost: 5, reactorCapacity: 0, canAct: false, blocker: 'Original result retained.' },
  { shipId: 'shepherd', result: 'awaiting-choice', fuelCost: 5, reactorCapacity: 0, canAct: true, blocker: '' }],
};
const saved: CandidateAttempt = { sessionId: 's1', requestId: 'aegis-lost-ack', expectedRevision: 3,
  expectedGroupId: 'fleet-1', code: 'N', coordinate: '6798', action: 'ring-passage', shipId: 'aegis' };

beforeEach(() => {
  vi.clearAllMocks();
  // The real service keeps the attempt in local storage until its reply is verified.
  let stored: CandidateAttempt | undefined = saved;
  service.recover.mockImplementation(() => stored);
  service.read.mockResolvedValue({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
    revision: 4, edition: 'home', editionLocked: true, paths: [ring] });
  service.execute.mockImplementation(async () => {
    stored = undefined;
    return { type: 'candidate-action-result', status: 'replayed', sessionId: 's1', requestId: 'aegis-lost-ack',
      revision: 4, code: 'N', action: 'ring-passage', outcome: 'crossed', fuelSpent: 5, remainingFuel: 15,
      summary: 'Ring passage committed. Five fuel spent; the ship reached safety.' };
  });
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6 } as never,
    me: { uid: 'admiral', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never,
    gmInstance: null, connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('recovers the original Ring passage after reload without offering a new choice', async () => {
  const user = userEvent.setup();
  render(<CandidatePreparationPanel />);

  const retry = await screen.findByRole('button', { name: 'Retry original candidate request' });
  expect(screen.getByRole('button', { name: 'Cross Ring // shepherd // five fuel' })).toBeDisabled();
  await user.click(retry);

  expect(service.execute).toHaveBeenCalledTimes(1);
  expect(service.execute).toHaveBeenCalledWith(saved);
  expect(service.create).not.toHaveBeenCalled();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'ORIGINAL RESULT // Ring passage committed. Five fuel spent; the ship reached safety.');
  expect(screen.queryByRole('button', { name: 'Retry original candidate request' })).not.toBeInTheDocument();
});
