import { beforeEach, describe, expect, it, vi } from 'vitest';

interface MockCurrent {
  session: {
    id: string;
    phase: string;
    shuttleControl: Record<string, { holderUid: string; revision: number }>;
    shuttleDockings: { shuttleId: string; shipId: string; dockedAt: string }[];
  };
  me: {
    uid: string;
    sessionId: string;
    role: string;
    assignedRoleId: string | null;
    activeConsoleRoleId: string | null;
    replacementRoleId: string | null;
    replacementStatus: string | null;
  };
}

const mocks = vi.hoisted(() => ({
  onSnapshot: vi.fn(),
  doc: vi.fn((_database: unknown, path: string) => ({ path })),
  current: {} as MockCurrent,
}));

vi.mock('firebase/firestore', () => ({ doc: mocks.doc, onSnapshot: mocks.onSnapshot }));
vi.mock('./firestore', () => ({ db: vi.fn(() => 'firestore') }));
vi.mock('./sessionMutationAuthority', () => ({
  FRESH_SERVER_AUTHORITY_MESSAGE: 'Reconnect until the live session state returns.',
  hasFreshSessionAuthority: vi.fn(() => true),
  requireFreshSessionAuthority: vi.fn(),
}));
vi.mock('@/store/useSessionStore', () => ({
  useSessionStore: { getState: () => mocks.current },
}));

import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport, type CommandHandler } from './inMemoryCommandTransport';
import type { ActionSpec } from './commandClient';
import {
  permissionedDismantlingApplyAction,
  permissionedDismantlingConsentAction,
  permissionedDismantlingDeclineAction,
  permissionedDismantlingProposeAction,
  permissionedDismantlingRevokeAction,
  subscribePermissionedDismantlingInbox,
} from './permissionedDismantlingService';

/** Send one dismantling decision through the command module, answered by this reply. */
function send<Reply>(spec: ActionSpec<Reply>, reply: unknown) {
  const transport = createInMemoryCommandTransport(() => reply);
  return { transport, result: createCommandClient(transport).send(spec) };
}

/** Apply a consented request through the command module, answered by this handler. */
function apply(inbox: Parameters<typeof permissionedDismantlingApplyAction>[0], requestId: string, handler: CommandHandler) {
  const transport = createInMemoryCommandTransport(handler);
  return { transport, result: createCommandClient(transport, () => requestId).send(permissionedDismantlingApplyAction(inbox)) };
}

const inbox = {
  type: 'permissioned-dismantling-inbox' as const,
  sessionId: 's1', targetShipId: 'dione', proposalId: 'proposal-1',
  proposerUid: 'engineer', craftId: 'philia', targetConsoleId: 'reactor',
  targetRevision: 9, materialGain: 3, status: 'pending' as const,
  consentId: null, materialsAfter: null, updatedAt: new Date('2026-09-30T17:00:00.000Z'),
} as const;

beforeEach(() => {
  mocks.doc.mockClear();
  mocks.onSnapshot.mockReset();
  mocks.current = {
    session: {
      id: 's1', phase: 'active',
      shuttleControl: { philia: { holderUid: 'engineer', revision: 4 } },
      shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' }],
    },
    me: {
      uid: 'engineer', sessionId: 's1', role: 'player', assignedRoleId: 'dione-engineer',
      activeConsoleRoleId: 'dione-engineer', replacementRoleId: null, replacementStatus: null,
    },
  };
});

it('proposes against the live dock and control but leaves the private target revision server-bound', async () => {
  const { transport, result } = send(permissionedDismantlingProposeAction({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }), {
    status: 'proposed', sessionId: 's1', proposalId: 'proposal-1', craftId: 'philia',
    targetShipId: 'dione', targetConsoleId: 'reactor', targetRevision: 9,
    controlRevision: 4, materialGain: 3,
  });

  await expect(result).resolves.toMatchObject({ kind: 'reply', reply: { status: 'proposed', targetRevision: 9 } });
  // The proposal id is the idempotency key; the callable takes no request id.
  expect(transport.calls).toEqual([{ callable: 'proposePermissionedDismantling', payload: {
    sessionId: 's1', proposalId: 'proposal-1', craftId: 'philia',
    targetShipId: 'dione', targetConsoleId: 'reactor', expectedControlRevision: 4,
  } }]);
});

it('sends consent bound to the exact target revision and exposes the completed inbox result to the proposer', async () => {
  mocks.current.me = {
    uid: 'target', sessionId: 's1', role: 'player', assignedRoleId: 'dione-captain',
    activeConsoleRoleId: 'dione-captain', replacementRoleId: null, replacementStatus: null,
  };
  const consent = send(permissionedDismantlingConsentAction({ inbox, consentId: 'consent-1' }), {
    status: 'consented', consentStatus: 'granted', sessionId: 's1',
    proposalId: 'proposal-1', consentId: 'consent-1', targetRevision: 9,
  });
  await expect(consent.result)
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'consented', targetRevision: 9 } });
  expect(consent.transport.calls).toEqual([{ callable: 'consentToPermissionedDismantling', payload: {
    sessionId: 's1', proposalId: 'proposal-1', consentId: 'consent-1', expectedTargetRevision: 9,
  } }]);

  mocks.current.me = {
    uid: 'engineer', sessionId: 's1', role: 'player', assignedRoleId: 'dione-engineer',
    activeConsoleRoleId: 'dione-engineer', replacementRoleId: null, replacementStatus: null,
  };
  const acceptedInbox = { ...inbox, status: 'consented' as const, consentId: 'consent-1' };
  const { transport, result } = apply(acceptedInbox, 'apply-1', () => ({
    status: 'applied', sessionId: 's1', requestId: 'apply-1', proposalId: 'proposal-1',
    consentId: 'consent-1', targetShipId: 'dione', targetConsoleId: 'reactor',
    targetRevision: 10, materialGain: 3, materialsAfter: 8,
  }));
  await expect(result)
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'applied', targetRevision: 10, materialsAfter: 8 } });
  expect(transport.calls).toEqual([{ callable: 'applyPermissionedDismantling', payload: {
    sessionId: 's1', requestId: 'apply-1', proposalId: 'proposal-1', consentId: 'consent-1',
    expectedTargetRevision: 9,
  } }]);
});

it('subscribes to one exact ship inbox and clears cached or malformed projections', () => {
  let next: ((snapshot: unknown) => void) | undefined;
  const onInbox = vi.fn();
  const onError = vi.fn();
  mocks.onSnapshot.mockImplementation((_reference, _options, callback) => {
    next = callback;
    return vi.fn();
  });
  const unsubscribe = subscribePermissionedDismantlingInbox('s1', 'dione', { onInbox, onError });
  expect(mocks.doc).toHaveBeenCalledWith('firestore', 'sessions/s1/permissionedDismantlingInboxes/dione');
  expect(unsubscribe).toBeTypeOf('function');

  next?.({ exists: () => true, metadata: { fromCache: false }, data: () => inbox });
  expect(onInbox).toHaveBeenLastCalledWith(inbox);
  next?.({ exists: () => true, metadata: { fromCache: true }, data: () => inbox });
  expect(onInbox).toHaveBeenLastCalledWith(null);
  expect(onError).toHaveBeenCalledOnce();
  next?.({ exists: () => true, metadata: { fromCache: false }, data: () => ({ ...inbox, privatePayload: 'secret' }) });
  expect(onInbox).toHaveBeenLastCalledWith(null);
  expect(onError).toHaveBeenCalledTimes(2);
});

it('declines only the exact pending request for the current target player', async () => {
  mocks.current.me = {
    uid: 'target', sessionId: 's1', role: 'player', assignedRoleId: 'dione-captain',
    activeConsoleRoleId: 'dione-captain', replacementRoleId: null, replacementStatus: null,
  };
  const { transport, result } = send(permissionedDismantlingDeclineAction({ inbox }), {
    status: 'declined', sessionId: 's1', proposalId: 'proposal-1',
  });

  await expect(result)
    .resolves.toMatchObject({ kind: 'reply', reply: { status: 'declined', proposalId: 'proposal-1' } });
  expect(transport.calls).toEqual([{ callable: 'declinePermissionedDismantling', payload: { sessionId: 's1', proposalId: 'proposal-1' } }]);
});

it('revokes only the current consent and accepts only a reply for that consent', async () => {
  const consented = { ...inbox, status: 'consented' as const, consentId: 'consent-1' };
  const revoke = send(permissionedDismantlingRevokeAction({ inbox: consented }), {
    status: 'revoked', sessionId: 's1', proposalId: 'proposal-1', consentId: 'consent-1',
  });
  await expect(revoke.result).resolves.toMatchObject({ kind: 'reply', reply: { status: 'revoked' } });
  expect(revoke.transport.calls).toEqual([{ callable: 'revokePermissionedDismantlingConsent', payload: {
    sessionId: 's1', proposalId: 'proposal-1', consentId: 'consent-1' } }]);

  await expect(send(permissionedDismantlingRevokeAction({ inbox: consented }), {
    status: 'revoked', sessionId: 's1', proposalId: 'proposal-1', consentId: 'another-consent',
  }).result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  expect(() => permissionedDismantlingRevokeAction({ inbox })).toThrow(/current target-ship consent/);
});

describe('Macaw deliberate dismantling', () => {
  const macawInbox = {
    type: 'permissioned-dismantling-inbox' as const,
    sessionId: 's1', targetShipId: 'capybara', proposalId: 'proposal-macaw',
    proposerUid: 'captain', craftId: 'macaw' as const, targetConsoleId: 'advanced-hydroponics',
    targetRevision: 2, scrapGain: 1 as const, status: 'pending' as const,
    consentId: null, scrapAfter: null, updatedAt: new Date('2026-09-30T17:00:00.000Z'),
  };

  beforeEach(() => {
    mocks.current.session.shuttleControl = { macaw: { holderUid: 'captain', revision: 9 } };
    mocks.current.session.shuttleDockings = [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' }];
    mocks.current.me = {
      uid: 'captain', sessionId: 's1', role: 'player', assignedRoleId: 'capybara-captain',
      activeConsoleRoleId: 'capybara-captain', replacementRoleId: null, replacementStatus: null,
    };
  });

  it('proposes and applies a one-Scrap request and returns the Capybara Scrap balance', async () => {
    await expect(send(permissionedDismantlingProposeAction({
      proposalId: 'proposal-macaw', craftId: 'macaw', targetShipId: 'capybara',
      targetConsoleId: 'advanced-hydroponics',
    }), {
      status: 'proposed', sessionId: 's1', proposalId: 'proposal-macaw', craftId: 'macaw',
      targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics', targetRevision: 2,
      controlRevision: 9, scrapGain: 1,
    }).result).resolves.toMatchObject({ kind: 'reply', reply: { status: 'proposed', scrapGain: 1 } });

    await expect(apply({ ...macawInbox, status: 'consented', consentId: 'consent-macaw' }, 'apply-macaw', () => ({
      status: 'applied', sessionId: 's1', requestId: 'apply-macaw', proposalId: 'proposal-macaw',
      consentId: 'consent-macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
      targetRevision: 3, scrapGain: 1, scrapAfter: 4,
    })).result).resolves.toMatchObject({ kind: 'reply', reply: { status: 'applied', scrapGain: 1, scrapAfter: 4 } });
  });

  it('rejects a Macaw reply that claims an engineering material gain', async () => {
    await expect(send(permissionedDismantlingProposeAction({
      proposalId: 'proposal-macaw', craftId: 'macaw', targetShipId: 'capybara',
      targetConsoleId: 'advanced-hydroponics',
    }), {
      status: 'proposed', sessionId: 's1', proposalId: 'proposal-macaw', craftId: 'macaw',
      targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics', targetRevision: 2,
      controlRevision: 9, materialGain: 3,
    }).result).resolves.toMatchObject({ kind: 'error', error: { kind: 'unknown' } });
  });

  it('accepts only the exact Macaw Scrap inbox projection', () => {
    let next: ((snapshot: unknown) => void) | undefined;
    const onInbox = vi.fn();
    mocks.onSnapshot.mockImplementation((_reference, _options, callback) => {
      next = callback;
      return vi.fn();
    });
    subscribePermissionedDismantlingInbox('s1', 'capybara', { onInbox, onError: vi.fn() });
    next?.({ exists: () => true, metadata: { fromCache: false }, data: () => macawInbox });
    expect(onInbox).toHaveBeenLastCalledWith(macawInbox);
    next?.({ exists: () => true, metadata: { fromCache: false }, data: () => ({ ...macawInbox, scrapGain: 2 }) });
    expect(onInbox).toHaveBeenLastCalledWith(null);
    next?.({ exists: () => true, metadata: { fromCache: false }, data: () => ({ ...macawInbox, materialsAfter: null }) });
    expect(onInbox).toHaveBeenLastCalledWith(null);
  });
});
