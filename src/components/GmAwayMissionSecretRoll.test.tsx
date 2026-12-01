import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import GmAwayMissionLifecycleWorkspace from './GmAwayMissionLifecycleWorkspace';

// Q3.2 #270: the facilitator reads card K's committed secret d6 on the existing GM mission surface.
const resolvedK = {
  missionId: 'mission-k', groupId: 'fleet-1', siteCode: 'K', revision: 7,
  phase: 'resolved', status: 'resolved', overrun: false,
  missionLeaderUid: 'alice', participantCount: 1, opportunities: [{ id: 'K-1', label: 'Supplies' }],
  requestCounts: [],
  outcomes: [{ opportunityId: 'K-1', contributorCount: 1, total: 23, bonusTotal: 0,
    difficulty: null, criticalThreshold: null, outcome: 'success' }],
  rewards: [{ opportunityId: 'K-1', resources: { food: 8, water: 8, fuel: 8, materials: 4 } }], specialRewards: [],
  custody: { status: 'mission-leader', holderUid: 'alice', shipId: null }, legalDropOffShipIds: [],
} as const;

let transport: InMemoryCommandTransport;

function seed(publicState: Readonly<Record<string, unknown>>) {
  const store = useSessionStore.getState();
  store.reset();
  store.setSession({ id: 's1', phase: 'active' } as never);
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1' } as never);
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
  store.setGmAwayMissionHandPointers([{
    sessionId: 's1', participantUid: 'alice', missionId: publicState.missionId, handId: 'hand-1',
    phase: publicState.phase, revision: publicState.revision, discarded: true, lifecyclePublicState: publicState,
  } as never]);
}

function renderWorkspace() {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmAwayMissionLifecycleWorkspace />
  </CommandClientContext.Provider>);
}

beforeEach(() => {
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'readAwayMissionSecretRoll') throw new Error(`Unexpected ${callable}`);
    return { sessionId: payload.sessionId, missionId: payload.missionId, siteCode: 'K', status: 'resolved',
      rolls: [{ opportunityId: 'K-1', roll: 4, difficulty: 20, criticalThreshold: 30 }] };
  });
});

it('keeps the committed K roll hidden until the facilitator asks, then shows X and both thresholds', async () => {
  seed(resolvedK);
  renderWorkspace();
  const region = screen.getByRole('region', { name: 'Facilitator secret roll' });
  expect(region).not.toHaveTextContent(/20|30/);
  expect(transport.calls).toEqual([]);

  await act(async () => { fireEvent.click(within(region).getByRole('button', { name: 'Show secret roll' })); });

  expect(transport.calls).toEqual([{ callable: 'readAwayMissionSecretRoll',
    payload: { sessionId: 's1', missionId: 'mission-k', instanceId: 'bridge' } }]);
  expect(within(region).getByRole('status')).toHaveTextContent('K-1 // d6 roll 4 // difficulty 20 // critical 30');
});

it('shows a refused read as normalised copy without the server text', async () => {
  seed(resolvedK);
  transport.handle(() => {
    throw Object.assign(new Error('gm lease bridge-7 expired for gm1'), { code: 'functions/permission-denied' });
  });
  renderWorkspace();
  const region = screen.getByRole('region', { name: 'Facilitator secret roll' });

  await act(async () => { fireEvent.click(within(region).getByRole('button', { name: 'Show secret roll' })); });

  expect(within(region).getByRole('alert')).not.toHaveTextContent(/bridge-7|gm1/);
  expect(within(region).queryByRole('status')).toBeNull();
});

it('offers no secret roll before resolution or for a card without one', () => {
  seed({ ...resolvedK, phase: 'assigning', status: 'active', outcomes: null, rewards: null, specialRewards: null });
  renderWorkspace();
  expect(screen.queryByRole('region', { name: 'Facilitator secret roll' })).toBeNull();

  seed({ ...resolvedK, siteCode: 'D', opportunities: [{ id: 'D-1', label: 'Supplies' }],
    outcomes: [{ ...resolvedK.outcomes[0], opportunityId: 'D-1', difficulty: 17, criticalThreshold: null }],
    rewards: [{ opportunityId: 'D-1', resources: { food: 2 } }] });
  expect(screen.queryByRole('region', { name: 'Facilitator secret roll' })).toBeNull();
});
