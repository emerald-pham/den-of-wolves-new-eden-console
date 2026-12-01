import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import CandidatePreparationPanel from './CandidatePreparationPanel';
import type { CandidatePathView } from '@/lib/candidateService';
import { useSessionStore } from '@/store/useSessionStore';

// R2.1/R2.2 ordinary consumer: a repaired Ring shows each ship's own fuel
// state and committed passage result, and only a fuelled ship can cross.
const service = vi.hoisted(() => ({ read: vi.fn(), execute: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/sessionService', () => ({ setGmShipConsoleWriteGrant: vi.fn() }));
vi.mock('@/lib/candidateService', () => ({ readCandidateWorkspace: service.read, executeCandidateAttempt: service.execute,
  createCandidateAttempt: service.create, recoverCandidateAttempt: vi.fn(() => undefined), selectCandidateEdition: vi.fn() }));

const repairedRing = (ships: CandidatePathView['ships']): CandidatePathView => ({
  code: 'N', coordinate: '6798', title: 'Ancient Jump Ring', blockers: [],
  nextActor: 'Each ship chooses passage; the GM may choose opposite-side sabotage.',
  materials: 10, materialsRequired: 10, researchCount: 5, researchRequired: 5, shuttleCommitted: true, repaired: true,
  liberated: false, chargeCapacity: 0, requiredCapacity: 18, reactorShipIds: [], activated: false, sabotaged: false,
  completed: false, canSabotage: false, researchChoices: [], engineeringShuttles: [], ships,
});
const workspace = (ships: CandidatePathView['ships']) => ({ type: 'candidate-workspace', sessionId: 's1',
  groupId: 'fleet-1', cycle: 6, revision: 4, edition: 'home', editionLocked: true, paths: [repairedRing(ships)] });

beforeEach(() => {
  vi.clearAllMocks();
  service.create.mockImplementation(choice => ({ sessionId: 's1', requestId: 'passage-request', ...choice }));
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 6 } as never,
    me: { uid: 'captain', sessionId: 's1', role: 'player', fleetGroupId: 'fleet-1' } as never,
    gmInstance: null, connection: 'live', sessionSnapshotFreshness: 'server' });
});

it('keeps an unfuelled ship behind with its reason and no enabled passage control', async () => {
  service.read.mockResolvedValue(workspace([
    { shipId: 'aegis', result: 'crossed', summary: 'Ring passage committed. Five fuel spent; the ship reached safety.',
      fuelSpent: 5, fuelCost: 5, reactorCapacity: 0, canAct: false, blocker: 'Original result retained.' },
    { shipId: 'shepherd', result: 'awaiting-choice', fuelCost: 5, reactorCapacity: 0, canAct: true, blocker: 'Five fuel required.' },
  ]));
  render(<CandidatePreparationPanel />);

  expect(await screen.findByRole('button', { name: 'Cross Ring // shepherd // five fuel' })).toBeDisabled();
  const ships = screen.getByRole('heading', { name: 'Ancient Jump Ring' }).closest('article')!.querySelector('ul.candidate-preparation__ships')!;
  const rows = within(ships as HTMLElement).getAllByRole('listitem').map(row => row.textContent);
  expect(rows).toEqual([
    'aegis // Ring passage committed. Five fuel spent; the ship reached safety. // Original result retained.',
    'shepherd // awaiting-choice // Five fuel required.',
  ]);
});

it('sends a fuelled ship\'s own passage choice and shows the committed result', async () => {
  service.read.mockResolvedValue(workspace([
    { shipId: 'shepherd', result: 'awaiting-choice', fuelCost: 5, reactorCapacity: 0, canAct: true, blocker: '' },
  ]));
  service.execute.mockResolvedValue({ type: 'candidate-action-result', status: 'committed', requestId: 'passage-request',
    summary: 'Ring passage committed. Five fuel spent; the ship reached safety.' });
  const user = userEvent.setup();
  render(<CandidatePreparationPanel />);

  await user.click(await screen.findByRole('button', { name: 'Cross Ring // shepherd // five fuel' }));

  expect(service.execute).toHaveBeenCalledWith(expect.objectContaining({ action: 'ring-passage', shipId: 'shepherd',
    code: 'N', coordinate: '6798', expectedRevision: 4, expectedGroupId: 'fleet-1' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Ring passage committed. Five fuel spent; the ship reached safety.');
});
