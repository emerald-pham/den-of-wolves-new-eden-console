import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { CommandFailure, createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { resolveArrestCaseDisposition } from './arrestCaseDispositionService';

let transport: InMemoryCommandTransport;
let client: CommandClient;

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  client = createCommandClient(transport, () => 'ruling-1');
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm', currentTurn: 4,
    setupRevision: 2, createdAt: '', updatedAt: '',
  }, { uid: 'gm', sessionId: 's1', displayName: 'Facilitator', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({
    id: 'gm-instance', sessionId: 's1', uid: 'gm', name: 'Facilitator', deviceLabel: 'test device', claimedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('submits a facilitator execution with the current case and setup revisions', async () => {
  transport.handle((_callable, payload) => ({
    status: 'committed', type: 'arrest-case-disposition', sessionId: 's1', requestId: payload.requestId,
    targetUid: 'player-2', turn: 4, revision: 2, deadlineCycle: 4, deadlineMet: true,
    disposition: 'executed', setupRevision: 3, replacementEligibilityRevision: 1,
  }));
  await expect(resolveArrestCaseDisposition({
    targetUid: 'player-2', expectedCycle: 4, expectedRevision: 1,
    expectedSetupRevision: 2, disposition: 'executed',
  }, client)).resolves.toMatchObject({ disposition: 'executed', setupRevision: 3, replacementEligibilityRevision: 1 });
  expect(transport.calls).toEqual([{ callable: 'resolveArrestCaseDisposition', payload: {
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'ruling-1', targetUid: 'player-2', expectedCycle: 4,
    expectedRevision: 1, expectedSetupRevision: 2, disposition: 'executed',
  } }]);
});

it('fails closed if the GM authority or callable receipt is malformed', async () => {
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm', currentTurn: 4,
    setupRevision: 2, createdAt: '', updatedAt: '',
  }, { uid: 'player', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null, joinedAt: '' });
  await expect(resolveArrestCaseDisposition({ targetUid: 'player-2', expectedCycle: 4,
    expectedRevision: 1, expectedSetupRevision: 2, disposition: 'released' }, client)).rejects.toThrow(/facilitator/i);
  expect(transport.calls).toEqual([]);

  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm', currentTurn: 4,
    setupRevision: 2, createdAt: '', updatedAt: '',
  }, { uid: 'gm', sessionId: 's1', displayName: 'Facilitator', role: 'gm', seatId: null, joinedAt: '' });
  transport.handle(() => ({ status: 'committed', type: 'arrest-case-disposition', sessionId: 'other' }));
  // A receipt that is not this ruling's is an unknown outcome, reported as normalised copy.
  await expect(resolveArrestCaseDisposition({ targetUid: 'player-2', expectedCycle: 4,
    expectedRevision: 1, expectedSetupRevision: 2, disposition: 'released' }, client)).rejects.toBeInstanceOf(CommandFailure);
});

it('reports a refused ruling as normalised copy, not the server text', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: case rev 1 != 2'), { code: 'functions/permission-denied' });
  });
  await expect(resolveArrestCaseDisposition({ targetUid: 'player-2', expectedCycle: 4,
    expectedRevision: 1, expectedSetupRevision: 2, disposition: 'released' }, client))
    .rejects.toThrow('This command is not available to the current station.');
});
