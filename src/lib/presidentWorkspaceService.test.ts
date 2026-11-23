import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { recordPresidentAction, recordPresidentialVisit, updatePoliticalCapital } from './presidentWorkspaceService';

let transport: InMemoryCommandTransport;
let commands: CommandClient;
const sent = () => transport.calls[0]?.payload;

beforeEach(() => {
  // The server answers with the new workspace or ledger state, which carries no request id.
  transport = createInMemoryCommandTransport(() => ({ revision: 9 }));
  commands = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Session', joinCode: '123456', phase: 'active', ownerUid: 'u1',
    createdAt: '', updatedAt: '', currentTurn: 2,
    presidentWorkspace: { revision: 3, entries: [] },
    politicalCapital: { revision: 2, balance: 1, entries: [] },
    vesselActionRevisions: { dione: 5 },
    resolvedCrisisOutcome: { crisisId: 'crisis-1', revision: 4, title: 'Approaching vessel' },
  }, { uid: 'u1', sessionId: 's1', displayName: 'President', role: 'player', seatId: null,
    activeConsoleRoleId: 'dione-president', joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('sends the exact server-projected crisis outcome and capital revision', async () => {
  await updatePoliticalCapital('spend', commands);
  expect(transport.calls[0]?.callable).toBe('updatePoliticalCapital');
  expect(sent()).toEqual(expect.objectContaining({
    sessionId: 's1', action: 'spend', crisisId: 'crisis-1', crisisRevision: 4,
    expectedRevision: 2,
  }));
});

it('sends the exact live revision and bounded action category', async () => {
  await recordPresidentAction('visit', '  Visit Dione. ', commands);
  expect(transport.calls[0]?.callable).toBe('recordPresidentActionCommand');
  expect(sent()).toEqual(expect.objectContaining({ sessionId: 's1', kind: 'visit',
    text: 'Visit Dione.', expectedRevision: 3 }));
});

it('binds a Coordination visit to the current ship and capital revisions', async () => {
  await recordPresidentialVisit('dione', commands);
  expect(transport.calls[0]?.callable).toBe('recordPresidentialVisit');
  expect(sent()).toEqual(expect.objectContaining({
    sessionId: 's1', shipId: 'dione', expectedCapitalRevision: 2, expectedVesselRevision: 5,
  }));
});

it('refuses political capital without a resolved crisis before calling the server', async () => {
  const session = { ...useSessionStore.getState().session! };
  delete (session as { resolvedCrisisOutcome?: unknown }).resolvedCrisisOutcome;
  useSessionStore.getState().setSession(session);

  await expect(updatePoliticalCapital('gain', commands)).rejects.toThrow('A resolved crisis outcome is required.');
  expect(transport.calls).toEqual([]);
});
