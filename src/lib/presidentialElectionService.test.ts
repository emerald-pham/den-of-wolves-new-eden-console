import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { castPresidentialBallot, configurePresidentialElection, resolvePresidentialElection } from './presidentialElectionService';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

beforeEach(() => {
  // The server answers with the election projection, which carries no request id.
  transport = createInMemoryCommandTransport(() => ({ revision: 3 }));
  commands = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '', currentTurn: 2, presidentialElection: { revision: 2 } } as never,
  { uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.setState({ gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm', name: 'GM', deviceLabel: '', claimedAt: '' } });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('casts one secret ballot against the current election revision', async () => {
  await castPresidentialBallot({ presidentCandidateId: 'candidate-a' }, commands);

  expect(transport.calls).toEqual([{ callable: 'castPresidentialBallot', payload: { sessionId: 's1',
    requestId: expect.any(String), expectedRevision: 2, presidentCandidateId: 'candidate-a' } }]);
});

it('keeps the vacancy details of a refused resolution as its cause while its message stays normalised', async () => {
  const refusal = Object.assign(new Error('A GM decision is required.'), { code: 'functions/failed-precondition',
    details: { resolutionRequired: 'vice-president-vacancy', explanation: 'Record the VP office vacant.' } });
  transport.handle(() => { throw refusal; });

  const failure = await resolvePresidentialElection(undefined, commands).catch((cause: unknown) => cause) as Error;

  expect(transport.calls[0]?.payload).toEqual({ sessionId: 's1', instanceId: 'bridge', requestId: expect.any(String),
    expectedRevision: 2 });
  expect(failure.message).toBe('The command could not be completed. Refresh the live state and try again.');
  expect(failure.cause).toBe(refusal);
});

it('sends the facilitator\'s explicit split-electorate confirmation only when given (#620)', async () => {
  const policy = { eligibleVoterUids: ['u2', 'u3'], votingSystem: 'plurality', populationWeighting: 'equal',
    openCycle: 2, closeCycle: 2, vicePresidentEnabled: false, campaigning: 'prohibited', supplyUse: 'prohibited',
    campaignInstructions: 'No supplies.', tieRule: 'current-office-remains' } as const;
  await configurePresidentialElection(policy, commands);
  await configurePresidentialElection(policy, commands, { confirmSplitElectorate: true });

  expect(transport.calls.map(({ payload }) => payload)).toEqual([
    { sessionId: 's1', instanceId: 'bridge', requestId: expect.any(String), expectedRevision: 2, policy },
    { sessionId: 's1', instanceId: 'bridge', requestId: expect.any(String), expectedRevision: 2, policy,
      confirmSplitElectorate: true },
  ]);
});
