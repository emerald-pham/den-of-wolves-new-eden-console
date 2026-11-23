import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type * as FirebaseModule from '@/lib/firebase';
import type * as MissionServiceModule from '@/lib/awayMissionLifecycleService';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import AwayMissionLifecycleWorkspace from './AwayMissionLifecycleWorkspace';

const publicState = {
  missionId: 'mission-1', groupId: 'fleet-1', siteCode: 'D', revision: 3,
  phase: 'assignment-ready', status: 'active', overrun: false, missionLeaderUid: 'alice',
  participantCount: 2, opportunities: [{ id: 'D-1', label: 'Kitchen supplies' }],
  requestCounts: [{ participantUid: 'bob', count: 1 }], outcomes: null, rewards: null, specialRewards: null,
  custody: { status: 'mission-leader', holderUid: 'alice', shipId: null }, legalDropOffShipIds: ['aegis'],
};
const privateState = {
  missionId: 'mission-1', participantUid: 'bob', revision: 3, phase: 'assignment-ready',
  cards: [{ id: 'A♥', value: 10, status: 'remaining', opportunityId: null }], reclamatorSalvage: null,
};

vi.mock('@/lib/firebase', async (importOriginal) => ({
  ...(await importOriginal<typeof FirebaseModule>()),
  auth: () => ({ currentUser: { uid: 'bob' } }),
}));
// Only the private Firestore listener is replaced; the lifecycle actions are the real client command path.
vi.mock('@/lib/awayMissionLifecycleService', async (importOriginal) => ({
  ...(await importOriginal<typeof MissionServiceModule>()),
  subscribeToOwnAwayMissionLifecycles: vi.fn((_sessionId: string, _uid: string, onState: (state: unknown) => void) => {
    onState({ status: 'ready', projectionMissing: false, missions: [{ publicState, privateState }] });
    return vi.fn();
  }),
}));

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('mission-1 placement index 9 rejected for bob'), { code: 'functions/failed-precondition' });
  });
  useSessionStore.getState().reset();
  useSessionStore.setState({
    session: { id: 's1', phase: 'active' } as never,
    me: { uid: 'bob', sessionId: 's1', role: 'player', assignedRoleId: 'shepherd-scientist',
      activeConsoleRoleId: 'shepherd-scientist', replacementRoleId: null, replacementStatus: null } as never,
    connection: 'live',
    sessionSnapshotFreshness: 'server',
  });
});

it('shows normalised copy instead of the server text when a mission assignment is refused', async () => {
  const user = userEvent.setup();
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <AwayMissionLifecycleWorkspace sessionId="s1" actorUid="bob" actorRoleId="shepherd-scientist" />
  </CommandClientContext.Provider>);
  const panel = screen.getByRole('region', { name: 'Away mission // mission-1' });

  await user.selectOptions(within(panel).getByLabelText('Opportunity for A♥'), 'D-1');
  await user.click(within(panel).getByRole('button', { name: 'Submit mission assignments' }));

  expect(await within(panel).findByRole('alert')).toHaveTextContent(
    'The command could not be completed. Refresh the live state and try again.');
  expect(transport.calls).toEqual([{ callable: 'commitAwayMissionLifecycleCommand', payload: expect.objectContaining({
    sessionId: 's1', missionId: 'mission-1', expectedRevision: 3, type: 'assignCards',
    placements: [{ cardId: 'A♥', opportunityId: 'D-1' }],
  }) }]);
  expect(screen.queryByText(/placement index 9/)).not.toBeInTheDocument();
});

it('shows the client copy, not the panel fallback, when the mission state changed before the assignment committed (review R2)', async () => {
  const user = userEvent.setup();
  transport.handle((_callable, payload) => ({
    status: 'stale', sessionId: payload.sessionId, missionId: payload.missionId, requestId: payload.requestId,
    revision: 4, expectedRevision: 3, currentRevision: 4,
    publicState: { ...publicState, revision: 4 }, privateState: { ...privateState, revision: 4 },
  }));
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <AwayMissionLifecycleWorkspace sessionId="s1" actorUid="bob" actorRoleId="shepherd-scientist" />
  </CommandClientContext.Provider>);
  const panel = screen.getByRole('region', { name: 'Away mission // mission-1' });

  await user.selectOptions(within(panel).getByLabelText('Opportunity for A♥'), 'D-1');
  await user.click(within(panel).getByRole('button', { name: 'Submit mission assignments' }));

  expect(await within(panel).findByRole('alert')).toHaveTextContent(
    'The mission state changed while you were working. Review the refreshed mission state and retry.');
});
