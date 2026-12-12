import { Firestore } from 'firebase-admin/firestore';
import { afterAll, describe, expect, it } from 'vitest';
import { createPermissionedDismantlingCallables } from './permissionedDismantlingCallable';
import { startTurnPhase } from './turnZero';

type Fields = Record<string, unknown>;
type Write = { readonly kind: 'set' | 'create' | 'update'; readonly path: string; readonly data: Fields };

const SESSION_ID = 's1';
const PROPOSAL_ID = 'proposal-1';
const CONSENT_ID = 'consent-1';
const APPLY_ID = 'apply-1';
// Offline SDK instance: only used to reject update maps real Firestore would refuse.
const firestoreUpdateValidator = new Firestore({ projectId: 'c1-offline-update-map-validation' });

afterAll(async () => {
  await firestoreUpdateValidator.terminate();
});

function pathSet(target: Fields, dottedPath: string, value: unknown): void {
  const parts = dottedPath.split('.');
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    cursor[part] = { ...((cursor[part] as Fields | undefined) ?? {}) };
    cursor = cursor[part] as Fields;
  }
  cursor[parts[parts.length - 1]!] = structuredClone(value);
}

class FakeStore {
  readonly records = new Map<string, Fields>();
  readonly committedWrites: Write[] = [];
  validateUpdateMapsWithFirestore = false;

  doc(path: string) {
    return { path, id: path.split('/').at(-1) ?? '' };
  }

  async runTransaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
    const staged: Write[] = [];
    const tx = {
      get: async (ref: { readonly path: string }) => {
        const value = this.records.get(ref.path);
        return {
          exists: value !== undefined,
          id: ref.path.split('/').at(-1) ?? '',
          ref: this.doc(ref.path),
          get: (field: string) => value?.[field],
          data: () => value,
        };
      },
      set: (ref: { readonly path: string }, data: Fields) => {
        staged.push({ kind: 'set', path: ref.path, data: structuredClone(data) });
      },
      create: (ref: { readonly path: string }, data: Fields) => {
        staged.push({ kind: 'create', path: ref.path, data: structuredClone(data) });
      },
      update: (ref: { readonly path: string }, data: Fields) => {
        if (this.validateUpdateMapsWithFirestore) {
          firestoreUpdateValidator.batch().update(firestoreUpdateValidator.doc(ref.path), data);
        }
        staged.push({ kind: 'update', path: ref.path, data: structuredClone(data) });
      },
    };

    const result = await work(tx);
    for (const write of staged) {
      if (write.kind === 'create' && this.records.has(write.path)) {
        throw new Error('Document already exists: ' + write.path);
      }
      if (write.kind === 'update') {
        const current = structuredClone(this.records.get(write.path) ?? {});
        for (const [key, value] of Object.entries(write.data)) pathSet(current, key, value);
        this.records.set(write.path, current);
      } else {
        this.records.set(write.path, structuredClone(write.data));
      }
      this.committedWrites.push(write);
    }
    return result;
  }
}

const paths = (sessionId = SESSION_ID) => ({
  session: 'sessions/' + sessionId,
  proposer: 'sessions/' + sessionId + '/players/engineer',
  targetPlayer: 'sessions/' + sessionId + '/players/target-player',
  otherShipPlayer: 'sessions/' + sessionId + '/players/other-ship-player',
  proposal: 'sessions/' + sessionId + '/permissionedDismantlingProposals/' + PROPOSAL_ID,
  consent: 'sessions/' + sessionId + '/permissionedDismantlingConsents/' + CONSENT_ID,
    targetState: 'sessions/' + sessionId + '/permissionedDismantlingTargetStates/dione',
    inbox: 'sessions/' + sessionId + '/permissionedDismantlingInboxes/dione',
    applyReceipt: 'sessions/' + sessionId + '/permissionedDismantlingReceipts/' + APPLY_ID,
});

function activePlayer(assignedRoleId: string): Fields {
  return {
    role: 'player',
    connected: true,
    assignedRoleId,
    replacementRoleId: null,
    replacementStatus: null,
    escapeState: null,
  };
}

function seededStore(): FakeStore {
  const store = new FakeStore();
  const p = paths();
  store.records.set(p.session, {
    phase: 'active',
    activeRoleIds: ['dione-engineer', 'dione-captain', 'icebreaker-miner'],
    activeVesselIds: ['dione', 'icebreaker'],
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleControl: {
      philia: {
        shuttleId: 'philia',
        ownerRoleId: 'dione-engineer',
        ownerUid: 'engineer',
        holderUid: 'engineer',
        revision: 4,
      },
    },
    shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
    shipResources: {
      dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 5, securityTeams: 2 },
    },
    updatedAt: 'session-v1',
  });
  store.records.set(p.proposer, activePlayer('dione-engineer'));
  store.records.set(p.targetPlayer, activePlayer('dione-captain'));
  store.records.set(p.otherShipPlayer, activePlayer('icebreaker-miner'));
  return store;
}

function dependencies(store: FakeStore) {
  return {
    db: store,
    serverTimestamp: () => 'server-time',
    now: () => new Date('2026-09-30T17:00:00.000Z'),
  };
}

const request = (uid: string, data: Fields) => ({ auth: { uid }, data });
const proposeRequest = (overrides: Fields = {}) => request('engineer', {
  sessionId: SESSION_ID,
  proposalId: PROPOSAL_ID,
  craftId: 'philia',
  targetShipId: 'dione',
  targetConsoleId: 'reactor',
  expectedTargetRevision: 0,
  expectedControlRevision: 4,
  ...overrides,
});
const consentRequest = (uid = 'target-player', overrides: Fields = {}) => request(uid, {
  sessionId: SESSION_ID,
  proposalId: PROPOSAL_ID,
  consentId: CONSENT_ID,
  expectedTargetRevision: 0,
  ...overrides,
});
const applyRequest = (overrides: Fields = {}) => request('engineer', {
  sessionId: SESSION_ID,
  requestId: APPLY_ID,
  proposalId: PROPOSAL_ID,
  consentId: CONSENT_ID,
  expectedTargetRevision: 0,
  ...overrides,
});

it('proposes, grants one exact target-ship consent, and atomically applies damage with the printed materials gain', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));

  const proposed = await callables.proposePermissionedDismantling(proposeRequest());
  const proposalWrites = store.committedWrites.length;
  const replayedProposal = await callables.proposePermissionedDismantling(proposeRequest());
  expect(proposed).toMatchObject({
    status: 'proposed',
    sessionId: SESSION_ID,
    proposalId: PROPOSAL_ID,
    craftId: 'philia',
    targetShipId: 'dione',
    targetConsoleId: 'reactor',
    targetRevision: 0,
    materialGain: 3,
  });
  expect(replayedProposal).toMatchObject({ status: 'replayed', proposalId: PROPOSAL_ID });
  expect(store.records.get(paths().inbox)).toMatchObject({
    type: 'permissioned-dismantling-inbox',
    sessionId: SESSION_ID,
    targetShipId: 'dione',
    proposalId: PROPOSAL_ID,
    craftId: 'philia',
    targetConsoleId: 'reactor',
    targetRevision: 0,
    materialGain: 3,
    status: 'pending',
  });
  expect(store.committedWrites).toHaveLength(proposalWrites);

  const consented = await callables.consentToPermissionedDismantling(consentRequest());
  expect(consented).toMatchObject({
    status: 'consented',
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
    targetRevision: 0,
  });
  expect(store.records.get(paths().consent)).toMatchObject({
    type: 'permissioned-dismantling-consent',
    status: 'granted',
    actorUid: 'target-player',
    craftId: 'philia',
    targetShipId: 'dione',
    targetConsoleId: 'reactor',
    targetRevision: 0,
    materialGain: 3,
  });
  expect(store.records.get(paths().inbox)).toMatchObject({
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
    status: 'consented',
  });

  const applied = await callables.applyPermissionedDismantling(applyRequest());
  const applyWrites = store.committedWrites.length;
  expect(applied).toMatchObject({
    status: 'applied',
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
    targetShipId: 'dione',
    targetConsoleId: 'reactor',
    targetRevision: 1,
    materialsAfter: 8,
  });
  expect(store.records.get(paths().session)).toMatchObject({
    shipDamage: { dione: { damagedSystemIds: ['storage', 'reactor'], destroyed: false } },
    shipResources: { dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 8, securityTeams: 2 } },
  });
  expect(store.records.get(paths().proposal)).toMatchObject({ status: 'applied', consumedConsentId: CONSENT_ID });
  expect(store.records.get(paths().consent)).toMatchObject({
    status: 'consumed',
    actorUid: 'target-player',
    consumedByUid: 'engineer',
  });
  expect(store.records.get(paths().targetState)).toMatchObject({
    type: 'permissioned-dismantling-target-state',
    sessionId: SESSION_ID,
    targetShipId: 'dione',
    revision: 1,
  });
  expect(store.records.get(paths().inbox)).toMatchObject({
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
    status: 'applied',
    materialsAfter: 8,
  });

  const replayedApply = await callables.applyPermissionedDismantling(applyRequest());
  expect(replayedApply).toMatchObject({ status: 'replayed', requestId: APPLY_ID });
  expect(store.committedWrites).toHaveLength(applyWrites);
  await expect(callables.applyPermissionedDismantling(applyRequest({ requestId: 'apply-2' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(store.committedWrites).toHaveLength(applyWrites);
});

it('binds an omitted private target revision to the server-observed proposal state and replays safely', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  const data = { ...proposeRequest().data };
  delete data.expectedTargetRevision;

  await expect(callables.proposePermissionedDismantling(request('engineer', data)))
    .resolves.toMatchObject({ status: 'proposed', targetRevision: 0 });
  await expect(callables.proposePermissionedDismantling(request('engineer', data)))
    .resolves.toMatchObject({ status: 'replayed', targetRevision: 0 });
  expect(store.committedWrites.filter(({ path }) => path === paths().proposal)).toHaveLength(1);
});

it('keeps one active consent request visible per target ship', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  const writesAfterFirstProposal = store.committedWrites.length;

  await expect(callables.proposePermissionedDismantling(proposeRequest({
    proposalId: 'proposal-2',
    targetConsoleId: 'hydroponics',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(store.committedWrites).toHaveLength(writesAfterFirstProposal);
  expect(store.records.get(paths().inbox)).toMatchObject({ proposalId: PROPOSAL_ID, status: 'pending' });
});

it('rejects malformed requests, ineligible craft actors, self-consent, and a player assigned to another ship without writes', async () => {
  const malformedStore = seededStore();
  const malformed = createPermissionedDismantlingCallables(dependencies(malformedStore));
  await expect(malformed.proposePermissionedDismantling(proposeRequest({ unexpected: true })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(malformed.proposePermissionedDismantling(proposeRequest({ targetConsoleId: 'not-a-console' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(malformedStore.committedWrites).toHaveLength(0);

  const unauthorizedStore = seededStore();
  const unauthorized = createPermissionedDismantlingCallables(dependencies(unauthorizedStore));
  await expect(unauthorized.proposePermissionedDismantling(request('target-player', {
    sessionId: SESSION_ID,
    proposalId: PROPOSAL_ID,
    craftId: 'philia',
    targetShipId: 'dione',
    targetConsoleId: 'reactor',
    expectedTargetRevision: 0,
    expectedControlRevision: 4,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(unauthorizedStore.committedWrites).toHaveLength(0);

  const selfStore = seededStore();
  const selfConsent = createPermissionedDismantlingCallables(dependencies(selfStore));
  await selfConsent.proposePermissionedDismantling(proposeRequest());
  const beforeSelfConsent = selfStore.committedWrites.length;
  await expect(selfConsent.consentToPermissionedDismantling(consentRequest('engineer')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(selfStore.committedWrites).toHaveLength(beforeSelfConsent);
  expect(selfStore.records.has(paths().consent)).toBe(false);

  const wrongShipStore = seededStore();
  const wrongShip = createPermissionedDismantlingCallables(dependencies(wrongShipStore));
  await wrongShip.proposePermissionedDismantling(proposeRequest());
  const beforeWrongShip = wrongShipStore.committedWrites.length;
  await expect(wrongShip.consentToPermissionedDismantling(consentRequest('other-ship-player')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(wrongShipStore.committedWrites).toHaveLength(beforeWrongShip);
  expect(wrongShipStore.records.has(paths().consent)).toBe(false);
});

it('uses the current vessel-bound replacement role to identify a target-ship player', async () => {
  const store = seededStore();
  const target = store.records.get(paths().targetPlayer)!;
  target.assignedRoleId = 'admiral';
  target.replacementRoleId = 'vip-host';
  target.replacementStatus = null;
  const callables = createPermissionedDismantlingCallables(dependencies(store));

  await callables.proposePermissionedDismantling(proposeRequest());
  await expect(callables.consentToPermissionedDismantling(consentRequest())).resolves.toMatchObject({
    status: 'consented',
    consentId: CONSENT_ID,
  });
});

it('returns a stale revision without writes when the target changes after consent', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  await callables.consentToPermissionedDismantling(consentRequest());
  const before = store.committedWrites.length;
  const session = store.records.get(paths().session)!;
  session.shipDamage = { dione: { damagedSystemIds: ['storage', 'hydroponics'], destroyed: false } };
  store.records.set(paths().session, session);

  await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({
    status: 'stale',
    expectedTargetRevision: 0,
    currentTargetRevision: 1,
  });
  expect(store.committedWrites).toHaveLength(before);
  expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
  expect(store.records.get(paths().proposal)).toMatchObject({ status: 'pending' });
});

it('invalidates consent after a target change is reverted before apply', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  await callables.consentToPermissionedDismantling(consentRequest());
  const session = store.records.get(paths().session)!;
  const originalDamage = structuredClone(session.shipDamage);
  session.shipDamage = { dione: { damagedSystemIds: ['storage', 'hydroponics'], destroyed: false } };
  session.updatedAt = 'session-v2';
  store.records.set(paths().session, session);
  session.shipDamage = originalDamage;
  session.updatedAt = 'session-v3';
  store.records.set(paths().session, session);
  const before = store.committedWrites.length;

  await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({
    status: 'stale',
    expectedTargetRevision: 0,
    currentTargetRevision: 1,
  });
  expect(store.committedWrites).toHaveLength(before);
  expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
  expect(store.records.get(paths().session)).toMatchObject({
    shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
    shipResources: { dione: { materials: 5 } },
  });
});

it('requires a fresh target revision and current craft control both when proposing and when applying', async () => {
  const staleProposalStore = seededStore();
  const staleProposal = createPermissionedDismantlingCallables(dependencies(staleProposalStore));
  await expect(staleProposal.proposePermissionedDismantling(proposeRequest({ expectedTargetRevision: 1 })))
    .resolves.toMatchObject({ status: 'stale', expectedTargetRevision: 1, currentTargetRevision: 0 });
  expect(staleProposalStore.committedWrites).toHaveLength(0);

  const staleControlStore = seededStore();
  const staleControl = createPermissionedDismantlingCallables(dependencies(staleControlStore));
  await staleControl.proposePermissionedDismantling(proposeRequest());
  await staleControl.consentToPermissionedDismantling(consentRequest());
  const before = staleControlStore.committedWrites.length;
  const session = staleControlStore.records.get(paths().session)!;
  session.shuttleControl = {
    philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'engineer', holderUid: 'another-player', revision: 5 },
  };
  staleControlStore.records.set(paths().session, session);

  await expect(staleControl.applyPermissionedDismantling(applyRequest()))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(staleControlStore.committedWrites).toHaveLength(before);
  expect(staleControlStore.records.get(paths().consent)).toMatchObject({ status: 'granted' });
  expect(staleControlStore.records.get(paths().session)).toMatchObject({
    shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
  });
});

it('lets only the consenting target player revoke, and never applies a revoked or reused consent', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  await callables.consentToPermissionedDismantling(consentRequest());
  const beforeUnauthorizedRevoke = store.committedWrites.length;
  await expect(callables.revokePermissionedDismantlingConsent(request('other-ship-player', {
    sessionId: SESSION_ID,
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
  })))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.committedWrites).toHaveLength(beforeUnauthorizedRevoke);

  await callables.revokePermissionedDismantlingConsent(request('target-player', {
    sessionId: SESSION_ID,
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
  }));
  expect(store.records.get(paths().inbox)).toMatchObject({
    proposalId: PROPOSAL_ID,
    consentId: CONSENT_ID,
    status: 'revoked',
  });
  const beforeApply = store.committedWrites.length;
  await expect(callables.applyPermissionedDismantling(applyRequest()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(store.committedWrites).toHaveLength(beforeApply);
  expect(store.records.get(paths().consent)).toMatchObject({ status: 'revoked' });
  expect(store.records.get(paths().session)).toMatchObject({
    shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
    shipResources: { dione: { materials: 5 } },
  });
});

it('requires a new proposal after the target player revokes the exact request', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  await callables.consentToPermissionedDismantling(consentRequest());
  await callables.revokePermissionedDismantlingConsent(request('target-player', {
    sessionId: SESSION_ID, proposalId: PROPOSAL_ID, consentId: CONSENT_ID,
  }));
  const writesBeforeReconsent = store.committedWrites.length;

  await expect(callables.consentToPermissionedDismantling(consentRequest('target-player', {
    consentId: 'consent-new',
  }))).rejects.toThrow(/new request|pending/i);

  expect(store.committedWrites).toHaveLength(writesBeforeReconsent);
  expect(store.records.get(paths().inbox)).toMatchObject({ status: 'revoked', consentId: CONSENT_ID });
});

it('lets the target player decline a pending proposal without damage or materials changes', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  const beforeDamage = structuredClone(store.records.get(paths().session)?.shipDamage);
  const beforeResources = structuredClone(store.records.get(paths().session)?.shipResources);
  const declineRequest = request('target-player', { sessionId: SESSION_ID, proposalId: PROPOSAL_ID });

  await expect(callables.declinePermissionedDismantling(declineRequest))
    .resolves.toMatchObject({ status: 'declined', proposalId: PROPOSAL_ID });
  const writesAfterDecision = store.committedWrites.length;
  await expect(callables.declinePermissionedDismantling(declineRequest))
    .resolves.toMatchObject({ status: 'replayed', proposalId: PROPOSAL_ID });

  expect(store.committedWrites).toHaveLength(writesAfterDecision);
  expect(store.records.get(paths().session)?.shipDamage).toEqual(beforeDamage);
  expect(store.records.get(paths().session)?.shipResources).toEqual(beforeResources);
  expect(store.records.get(paths().inbox)).toMatchObject({ status: 'declined', consentId: null });
});

it('does not let the craft holder decline for the target or decline after consent', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  const beforeUnauthorized = store.committedWrites.length;

  await expect(callables.declinePermissionedDismantling(request('engineer', {
    sessionId: SESSION_ID, proposalId: PROPOSAL_ID,
  }))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.committedWrites).toHaveLength(beforeUnauthorized);

  await callables.consentToPermissionedDismantling(consentRequest());
  const afterConsent = store.committedWrites.length;
  await expect(callables.declinePermissionedDismantling(request('target-player', {
    sessionId: SESSION_ID, proposalId: PROPOSAL_ID,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(store.committedWrites).toHaveLength(afterConsent);
});

it('rejects an inactive target, changed docking, an already-damaged console, and material overflow atomically', async () => {
  const inactiveStore = seededStore();
  const inactive = createPermissionedDismantlingCallables(dependencies(inactiveStore));
  await inactive.proposePermissionedDismantling(proposeRequest());
  await inactive.consentToPermissionedDismantling(consentRequest());
  inactiveStore.records.get(paths().targetPlayer)!.connected = false;
  const beforeInactive = inactiveStore.committedWrites.length;
  await expect(inactive.applyPermissionedDismantling(applyRequest()))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(inactiveStore.committedWrites).toHaveLength(beforeInactive);

  const undockedStore = seededStore();
  const undocked = createPermissionedDismantlingCallables(dependencies(undockedStore));
  await undocked.proposePermissionedDismantling(proposeRequest());
  const session = undockedStore.records.get(paths().session)!;
  session.shuttleDockings = [{ shuttleId: 'philia', shipId: 'icebreaker', dockedAt: 'moved' }];
  undockedStore.records.set(paths().session, session);
  const beforeUndocked = undockedStore.committedWrites.length;
  await expect(undocked.consentToPermissionedDismantling(consentRequest()))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(undockedStore.committedWrites).toHaveLength(beforeUndocked);

  for (const damage of [
    { damagedSystemIds: ['reactor'], destroyed: false },
    { damagedSystemIds: ['storage'], destroyed: true },
  ]) {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    const changedSession = store.records.get(paths().session)!;
    changedSession.shipDamage = { dione: damage };
    store.records.set(paths().session, changedSession);
    const before = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .resolves.toMatchObject({ status: 'stale' });
    expect(store.committedWrites).toHaveLength(before);
  }

  const overflowStore = seededStore();
  const overflow = createPermissionedDismantlingCallables(dependencies(overflowStore));
  await overflow.proposePermissionedDismantling(proposeRequest());
  await overflow.consentToPermissionedDismantling(consentRequest());
  const overflowSession = overflowStore.records.get(paths().session)!;
  overflowSession.shipResources = {
    dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: Number.MAX_SAFE_INTEGER, securityTeams: 2 },
  };
  overflowStore.records.set(paths().session, overflowSession);
  const beforeOverflow = overflowStore.committedWrites.length;
  await expect(overflow.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({ status: 'stale' });
  expect(overflowStore.committedWrites).toHaveLength(beforeOverflow);
});

for (const replacementStatus of ['awaiting-re-role', 'awaiting-console']) {
  it(`rejects new target consent through a historical role while ${replacementStatus}`, async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    store.records.set(paths().targetPlayer, {
      ...activePlayer('dione-captain'), replacementStatus,
    });
    const writes = store.committedWrites.length;
    await expect(callables.consentToPermissionedDismantling(consentRequest()))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(writes);
  });

  it(`rechecks target consent before apply when historical role is ${replacementStatus}`, async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    store.records.set(paths().targetPlayer, {
      ...activePlayer('dione-captain'), replacementStatus,
    });
    const writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.get(paths().session)).toMatchObject({
      shipDamage: { dione: { damagedSystemIds: ['storage'] } },
      shipResources: { dione: { materials: 5 } },
    });
  });
}

describe('Macaw deliberate dismantling', () => {
  const NOW = Date.parse('2026-09-30T17:00:00.000Z');
  const capybaraInbox = 'sessions/' + SESSION_ID + '/permissionedDismantlingInboxes/capybara';
  const capybaraTargetState = 'sessions/' + SESSION_ID + '/permissionedDismantlingTargetStates/capybara';
  const fleetGroup = 'sessions/' + SESSION_ID + '/fleetGroups/fleet-1';
  const macawPropose = (overrides: Fields = {}) => proposeRequest({
    craftId: 'macaw', expectedControlRevision: 9, ...overrides,
  });

  /** The Capybara Captain ('engineer' uid) holds Macaw, docked at Dione, during live Coordination. */
  function macawStore(): FakeStore {
    const store = seededStore();
    const p = paths();
    const session = store.records.get(p.session)!;
    session.activeRoleIds = ['capybara-captain', 'capybara-recycler', 'dione-captain', 'icebreaker-miner'];
    session.activeVesselIds = ['dione', 'icebreaker', 'capybara'];
    session.currentTurn = 2;
    session.turnPhase = {
      ...startTurnPhase(2, NOW - 6 * 60_000),
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    };
    session.shuttleFuelled = { macaw: false };
    session.shuttleDockings = [{ shuttleId: 'macaw', shipId: 'dione', dockedAt: 'SESSION START' }];
    session.shuttleControl = {
      macaw: {
        shuttleId: 'macaw', ownerRoleId: 'capybara-captain', ownerUid: 'engineer',
        holderUid: 'engineer', revision: 9,
      },
    };
    session.shipDamage = {
      dione: { damagedSystemIds: ['storage'], destroyed: false },
      capybara: { damagedSystemIds: [], destroyed: false },
    };
    session.shipResources = {
      dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 5, securityTeams: 2 },
      capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 },
    };
    store.records.set(p.proposer, { ...activePlayer('capybara-captain'),
      activeConsoleRoleId: 'capybara-captain', fleetGroupId: 'fleet-1' });
    store.records.set('sessions/' + SESSION_ID + '/players/recycler', activePlayer('capybara-recycler'));
    store.records.set(fleetGroup, { id: 'fleet-1', vesselIds: ['dione', 'icebreaker', 'capybara'],
      memberUids: ['engineer', 'recycler', 'target-player', 'other-ship-player'] });
    return store;
  }

  function dockAtCapybara(store: FakeStore): void {
    store.records.get(paths().session)!.shuttleDockings = [
      { shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' },
    ];
  }

  async function proposeAndConsent(store: FakeStore) {
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(macawPropose());
    await callables.consentToPermissionedDismantling(consentRequest());
    return callables;
  }

  it('damages one consented Dione console and credits exactly one Capybara Scrap, once', async () => {
    const store = macawStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));

    const proposed = await callables.proposePermissionedDismantling(macawPropose());
    expect(proposed).toMatchObject({
      status: 'proposed', craftId: 'macaw', targetShipId: 'dione', targetConsoleId: 'reactor', scrapGain: 1,
    });
    expect(proposed).not.toHaveProperty('materialGain');
    expect(store.records.get(paths().inbox)).toEqual(expect.objectContaining({
      craftId: 'macaw', scrapGain: 1, status: 'pending', scrapAfter: null,
    }));
    expect(store.records.get(paths().inbox)).not.toHaveProperty('materialGain');
    expect(store.records.get(paths().inbox)).not.toHaveProperty('materialsAfter');

    await callables.consentToPermissionedDismantling(consentRequest());
    const applied = await callables.applyPermissionedDismantling(applyRequest());
    expect(applied).toEqual({
      status: 'applied', sessionId: SESSION_ID, requestId: APPLY_ID, proposalId: PROPOSAL_ID,
      consentId: CONSENT_ID, targetShipId: 'dione', targetConsoleId: 'reactor', targetRevision: 1,
      scrapGain: 1, scrapAfter: 4,
    });
    expect(store.records.get(paths().session)).toMatchObject({
      shipDamage: { dione: { damagedSystemIds: ['storage', 'reactor'], destroyed: false } },
      shipResources: {
        dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 5, securityTeams: 2 },
        capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 4 },
      },
      macawRepairs: { cycle: 2, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }] },
    });
    expect(store.records.get(paths().inbox)).toMatchObject({ status: 'applied', scrapAfter: 4 });

    const writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .resolves.toMatchObject({ status: 'replayed', scrapAfter: 4 });
    await expect(callables.applyPermissionedDismantling(applyRequest({ requestId: 'apply-competing' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.get(paths().session)).toMatchObject({ shipResources: { capybara: { scrap: 4 } } });
  });

  it('lets a different active Capybara player approve host dismantling, never the Macaw holder', async () => {
    const store = macawStore();
    dockAtCapybara(store);
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(macawPropose({
      targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
    }));
    expect(store.records.get(capybaraInbox)).toMatchObject({ targetShipId: 'capybara', status: 'pending', scrapGain: 1 });

    const proposedWrites = store.committedWrites.length;
    await expect(callables.consentToPermissionedDismantling(consentRequest('engineer')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(callables.consentToPermissionedDismantling(consentRequest('target-player')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(proposedWrites);
    expect(store.records.has(paths().consent)).toBe(false);

    await callables.consentToPermissionedDismantling(consentRequest('recycler'));
    store.validateUpdateMapsWithFirestore = true;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .resolves.toMatchObject({ status: 'applied', targetShipId: 'capybara', scrapGain: 1, scrapAfter: 4 });
    expect(store.records.get(paths().session)).toMatchObject({
      shipDamage: { capybara: { damagedSystemIds: ['advanced-hydroponics'], destroyed: false } },
      shipResources: { capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 4 } },
      macawRepairs: { cycle: 2, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['advanced-hydroponics'] }] },
    });
    expect(store.records.get(capybaraTargetState)).toMatchObject({ revision: 1 });

    const writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .resolves.toMatchObject({ status: 'replayed', scrapAfter: 4 });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.get(paths().session)).toMatchObject({ shipResources: { capybara: { scrap: 4 } } });
  });

  it('rejects a Macaw request from anyone but the current holder without writes', async () => {
    const store = macawStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await expect(callables.proposePermissionedDismantling({ ...macawPropose(), auth: { uid: 'recycler' } }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(0);

    await callables.proposePermissionedDismantling(macawPropose());
    await callables.consentToPermissionedDismantling(consentRequest());
    const writes = store.committedWrites.length;
    for (const uid of ['recycler', 'target-player']) {
      await expect(callables.applyPermissionedDismantling({ ...applyRequest(), auth: { uid } }))
        .rejects.toMatchObject({ code: 'permission-denied' });
    }
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
  });

  it('rejects a Macaw request that carries an engineering material gain', async () => {
    const store = macawStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await expect(callables.proposePermissionedDismantling(macawPropose({ materialGain: 3 })))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    expect(store.committedWrites).toHaveLength(0);
  });

  it.each([
    ['Team Phase', (session: Fields) => {
      session.turnPhase = { ...(session.turnPhase as Fields), airspace: { state: 'restricted', tickerActive: true, pressAccess: false } };
    }],
    ['an expired Coordination window', (session: Fields) => {
      session.turnPhase = { ...(session.turnPhase as Fields), openAirspaceEndsAt: new Date(NOW - 1).toISOString() };
    }],
    ['a stale phase cycle', (session: Fields) => { session.currentTurn = 3; }],
    ['two consoles already repaired on this ship', (session: Fields) => {
      session.macawRepairs = { cycle: 2, revision: 2, hosts: [{ shipId: 'dione', systemIds: ['storage', 'jump-drive'] }] };
    }],
    ['an unfuelled second ship', (session: Fields) => {
      session.macawRepairs = { cycle: 2, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] };
    }],
    ['a disabled Capybara', (session: Fields) => { session.activeVesselIds = ['dione', 'icebreaker']; }],
  ] as const)('rejects fresh Macaw dismantling during %s without consuming consent', async (_label, change) => {
    const store = macawStore();
    const callables = await proposeAndConsent(store);
    change(store.records.get(paths().session)!);
    const writes = store.committedWrites.length;

    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.has(paths().applyReceipt)).toBe(false);
    expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
    expect(store.records.get(paths().session)).toMatchObject({ shipResources: { capybara: { scrap: 3 } } });
  });

  // #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record.
  // The Macaw dismantles unfuelled on one ship; fuel only adds a second.
  describe('before any maintenance stored a shuttle fuel record (#691)', () => {
    function cycleOneStore(): FakeStore {
      const store = macawStore();
      const session = store.records.get(paths().session)!;
      session.currentTurn = 1;
      session.turnPhase = {
        ...startTurnPhase(1, NOW - 6 * 60_000),
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      };
      delete session.shuttleFuelled;
      return store;
    }

    it('applies an unfuelled Macaw dismantling on its first ship in cycle 1', async () => {
      const store = cycleOneStore();
      const callables = await proposeAndConsent(store);
      await expect(callables.applyPermissionedDismantling(applyRequest()))
        .resolves.toMatchObject({ status: 'applied', targetShipId: 'dione', scrapGain: 1, scrapAfter: 4 });
      expect(store.records.get(paths().session)).toMatchObject({
        macawRepairs: { cycle: 1, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }] },
      });
    });

    it('still refuses an unfuelled second ship in the same cycle', async () => {
      const store = cycleOneStore();
      const callables = await proposeAndConsent(store);
      store.records.get(paths().session)!.macawRepairs = {
        cycle: 1, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }],
      };
      const writes = store.committedWrites.length;
      await expect(callables.applyPermissionedDismantling(applyRequest()))
        .rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/on a second ship/) });
      expect(store.committedWrites).toHaveLength(writes);
    });

    it.each([
      ['a list', []],
      ['a non-boolean entry', { macaw: 'yes' }],
    ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
      const store = cycleOneStore();
      const callables = await proposeAndConsent(store);
      store.records.get(paths().session)!.shuttleFuelled = stored;
      const writes = store.committedWrites.length;
      await expect(callables.applyPermissionedDismantling(applyRequest()))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expect(store.committedWrites).toHaveLength(writes);
    });
  });

  // 0.6.3 (#691 review N4): the Macaw's apply refusal names why. An unfuelled second ship carries
  // shuttle-not-fuelled, and a spent console, ship or cycle allowance carries shuttle-allowance-used,
  // so the client shows its own line rather than the generic failure. Consent stays granted.
  describe('the Macaw apply refusal names fuel or the spent allowance (#691)', () => {
    it.each([
      ['an unfuelled second ship', 'shuttle-not-fuelled', (session: Fields) => {
        session.macawRepairs = { cycle: 2, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] };
      }],
      ['two consoles already used on this ship', 'shuttle-allowance-used', (session: Fields) => {
        session.macawRepairs = { cycle: 2, revision: 2, hosts: [{ shipId: 'dione', systemIds: ['storage', 'jump-drive'] }] };
      }],
      ['the console already used this cycle', 'shuttle-allowance-used', (session: Fields) => {
        session.macawRepairs = { cycle: 2, revision: 1, hosts: [{ shipId: 'dione', systemIds: ['reactor'] }] };
      }],
      ['two other ships already used while fuelled', 'shuttle-allowance-used', (session: Fields) => {
        session.shuttleFuelled = { macaw: true };
        session.macawRepairs = { cycle: 2, revision: 2, hosts: [
          { shipId: 'icebreaker', systemIds: ['reactor'] }, { shipId: 'capybara', systemIds: ['reactor'] }] };
      }],
    ] as const)('refuses %s with the %s reason and writes nothing', async (_label, reason, change) => {
      const store = macawStore();
      const callables = await proposeAndConsent(store);
      change(store.records.get(paths().session)!);
      const writes = store.committedWrites.length;
      await expect(callables.applyPermissionedDismantling(applyRequest())).rejects.toMatchObject({
        code: 'failed-precondition', details: { commandError: 'conflict', reason },
      });
      expect(store.committedWrites).toHaveLength(writes);
      expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
    });

    it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
      const store = macawStore();
      const callables = await proposeAndConsent(store);
      store.records.get(paths().session)!.macawRepairs = {
        cycle: 2, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }],
      };
      const writes = store.committedWrites.length;
      const refusal = await callables.applyPermissionedDismantling({ ...applyRequest(), auth: { uid: 'recycler' } })
        .catch((cause: unknown) => cause);
      expect(refusal).toMatchObject({ code: 'permission-denied' });
      expect((refusal as { details?: { reason?: unknown } }).details?.reason).toBeUndefined();
      expect(store.committedWrites).toHaveLength(writes);
    });
  });

  // #679 R89 review section 5: only the apply is timed. A Macaw request and its consent stay open in
  // Team Phase, so a crew can line one up before Coordination opens in the same cycle.
  it('takes a Macaw request and its consent in Team Phase, as only the apply is timed (#679)', async () => {
    const store = macawStore();
    const session = store.records.get(paths().session)!;
    session.turnPhase = startTurnPhase(2, NOW - 60_000);
    const callables = createPermissionedDismantlingCallables(dependencies(store));

    await expect(callables.proposePermissionedDismantling(macawPropose()))
      .resolves.toMatchObject({ status: 'proposed', craftId: 'macaw' });
    await expect(callables.consentToPermissionedDismantling(consentRequest()))
      .resolves.toMatchObject({ status: 'consented' });
    expect(store.records.get(paths().inbox)).toMatchObject({ status: 'consented', consentId: CONSENT_ID });
  });

  /**
   * #679 round 8: Macaw dismantling follows the same hold-aware Coordination window as the other
   * timed consoles. A hold with time left keeps it open past the original deadline; a hold with
   * none left, a passed deadline and an unreadable clock close it. The window check runs after the
   * receipt replay, so an exact retry of an apply committed in time still replays.
   */
  describe('follows the hold-aware Coordination window (#679)', () => {
    const MINUTE = 60_000;

    /** Records each transaction read and write in call order, before the store stages it. */
    class OrderedStore extends FakeStore {
      readonly calls: string[] = [];

      override async runTransaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
        return super.runTransaction((tx) => {
          const inner = tx as Record<'get' | 'set' | 'create' | 'update', (...args: unknown[]) => unknown>;
          const record = (kind: 'get' | 'set' | 'create' | 'update') => (...args: unknown[]) => {
            this.calls.push(kind);
            return inner[kind](...args);
          };
          return work({ get: record('get'), set: record('set'), create: record('create'), update: record('update') });
        });
      }
    }

    function windowStore(): OrderedStore {
      const store = new OrderedStore();
      for (const [path, fields] of macawStore().records) store.records.set(path, structuredClone(fields));
      return store;
    }
    function phaseOf(store: FakeStore): Fields {
      return store.records.get(paths().session)!.turnPhase as Fields;
    }
    function deadlineOf(store: FakeStore): number {
      return Date.parse(phaseOf(store).openAirspaceEndsAt as string);
    }
    function heldWith(store: FakeStore, remainingMs: number): Fields {
      return { window: 'open', remainingMs, pausedAt: new Date(deadlineOf(store) - 5 * MINUTE).toISOString() };
    }
    function setPhase(store: FakeStore, change: (phase: Fields) => Fields): void {
      store.records.get(paths().session)!.turnPhase = change({ ...phaseOf(store) });
    }
    function applyAt(store: FakeStore, instant: number) {
      return createPermissionedDismantlingCallables({ ...dependencies(store), now: () => new Date(instant) })
        .applyPermissionedDismantling;
    }
    function expectNothingApplied(store: FakeStore, writes: number): void {
      expect(store.committedWrites).toHaveLength(writes);
      expect(store.records.has(paths().applyReceipt)).toBe(false);
      expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
      expect(store.records.get(paths().session)).toMatchObject({ shipResources: { capybara: { scrap: 3 } } });
    }

    it('applies a consented request while a hold keeps time left past the original deadline, reading before writing', async () => {
      const store = windowStore();
      await proposeAndConsent(store);
      setPhase(store, (phase) => ({ ...phase, timerPause: heldWith(store, 5 * MINUTE) }));
      store.calls.length = 0;

      await expect(applyAt(store, deadlineOf(store) + 10 * MINUTE)(applyRequest()))
        .resolves.toMatchObject({ status: 'applied', scrapGain: 1, scrapAfter: 4 });
      const firstWrite = store.calls.findIndex((kind) => kind !== 'get');
      expect(firstWrite).toBeGreaterThan(0);
      expect(store.calls.slice(firstWrite)).not.toContain('get');
    });

    it('refuses a consented request once the held window has no time left, keeping the consent unused', async () => {
      const store = windowStore();
      await proposeAndConsent(store);
      setPhase(store, (phase) => ({ ...phase, timerPause: heldWith(store, 0) }));
      const writes = store.committedWrites.length;

      await expect(applyAt(store, deadlineOf(store) - 10 * MINUTE)(applyRequest()))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expectNothingApplied(store, writes);
    });

    it.each([
      ['exactly at the deadline', 0],
      ['after the deadline, before the cycle advances', 5 * MINUTE],
    ])('refuses a consented request %s with no hold, keeping the consent unused', async (_label, after) => {
      const store = windowStore();
      await proposeAndConsent(store);
      const writes = store.committedWrites.length;

      await expect(applyAt(store, deadlineOf(store) + after)(applyRequest()))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expectNothingApplied(store, writes);
    });

    it.each([
      ['an unparseable deadline', (phase: Fields): Fields => ({ ...phase, openAirspaceEndsAt: 'not-a-timestamp' })],
      ['a held window with no readable time left', (phase: Fields): Fields => ({
        ...phase, timerPause: { window: 'open', pausedAt: new Date(NOW - 5 * MINUTE).toISOString() },
      })],
    ])('refuses a consented request when the clock is unreadable (%s), keeping the consent unused', async (_label, unreadable) => {
      const store = windowStore();
      await proposeAndConsent(store);
      const instant = deadlineOf(store) - 10 * MINUTE;
      setPhase(store, unreadable);
      const writes = store.committedWrites.length;

      await expect(applyAt(store, instant)(applyRequest()))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expectNothingApplied(store, writes);
    });

    it('replays an apply committed a millisecond before the deadline exactly after it passes', async () => {
      const store = windowStore();
      await proposeAndConsent(store);
      const deadline = deadlineOf(store);

      await expect(applyAt(store, deadline - 1)(applyRequest())).resolves.toMatchObject({ status: 'applied' });
      const writes = store.committedWrites.length;
      await expect(applyAt(store, deadline + 5 * MINUTE)(applyRequest()))
        .resolves.toMatchObject({ status: 'replayed', scrapAfter: 4 });
      expect(store.committedWrites).toHaveLength(writes);
    });

    it('still refuses anyone but the holder while a hold keeps time left, keeping the consent unused', async () => {
      const store = windowStore();
      await proposeAndConsent(store);
      setPhase(store, (phase) => ({ ...phase, timerPause: heldWith(store, 5 * MINUTE) }));
      const writes = store.committedWrites.length;

      await expect(applyAt(store, deadlineOf(store) + 10 * MINUTE)({ ...applyRequest(), auth: { uid: 'recycler' } }))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expectNothingApplied(store, writes);
    });
  });

  /** Matches repairConsolesFromMacaw: current group holds the target and the Capybara, no pursuit pause. */
  it.each([
    ['a target outside the holder’s fleet group', (store: FakeStore) => {
      store.records.set(fleetGroup, { id: 'fleet-1', vesselIds: ['icebreaker', 'capybara'],
        memberUids: ['engineer', 'recycler'] });
    }, 'permission-denied'],
    ['a fleet group without the Capybara', (store: FakeStore) => {
      store.records.set(fleetGroup, { id: 'fleet-1', vesselIds: ['dione', 'icebreaker'],
        memberUids: ['engineer', 'recycler', 'target-player'] });
    }, 'permission-denied'],
    ['a holder whose group pointer is stale', (store: FakeStore) => {
      store.records.get(paths().proposer)!.fleetGroupId = 'fleet-2';
    }, 'permission-denied'],
    ['a holder not on the Capybara Captain console', (store: FakeStore) => {
      store.records.get(paths().proposer)!.activeConsoleRoleId = 'dione-captain';
    }, 'permission-denied'],
    ['a pending pursuit emergency decision', (store: FakeStore) => {
      store.records.get(paths().session)!.pursuitEmergencyWindow = { type: 'pursuit-emergency-window',
        status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-09-30T16:59:00.000Z' };
    }, 'failed-precondition'],
  ] as const)('rejects a Macaw proposal for %s without writes', async (_label, change, code) => {
    const store = macawStore();
    change(store);
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await expect(callables.proposePermissionedDismantling(macawPropose())).rejects.toMatchObject({ code });
    expect(store.committedWrites).toHaveLength(0);
  });

  it.each([
    ['the target moved to another fleet group', (store: FakeStore) => {
      store.records.set(fleetGroup, { id: 'fleet-1', vesselIds: ['icebreaker', 'capybara'],
        memberUids: ['engineer', 'recycler'] });
    }, 'permission-denied'],
    ['a pending pursuit emergency decision', (store: FakeStore) => {
      store.records.get(paths().session)!.pursuitEmergencyWindow = { type: 'pursuit-emergency-window',
        status: 'offered', cycle: 2, openedAt: '2026-09-30T16:59:00.000Z' };
    }, 'failed-precondition'],
  ] as const)('rejects a consented Macaw apply when %s, keeping the consent unused', async (_label, change, code) => {
    const store = macawStore();
    const callables = await proposeAndConsent(store);
    change(store);
    const writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest())).rejects.toMatchObject({ code });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
    expect(store.records.get(paths().session)).toMatchObject({ shipResources: { capybara: { scrap: 3 } } });
  });

  it('rejects consent once the target has left the Macaw holder’s fleet group', async () => {
    const store = macawStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(macawPropose());
    store.records.set(fleetGroup, { id: 'fleet-1', vesselIds: ['icebreaker', 'capybara'],
      memberUids: ['engineer', 'recycler'] });
    const writes = store.committedWrites.length;
    await expect(callables.consentToPermissionedDismantling(consentRequest()))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(writes);
  });

  // #679 round 12: the pause check runs after the exact replay, as for engineering dismantling and
  // every other timed or paused action, so a Macaw request or consent committed before the pause
  // replays during it; a new one, and the wrong actor, are still refused, writing nothing.
  describe('pauses with the fleet for a pursuit emergency after the exact replay (#679)', () => {
    const AWAITING = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
    function pause(store: FakeStore): void {
      store.records.get(paths().session)!.pursuitEmergencyWindow = {
        type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-09-30T16:59:00.000Z',
      };
    }

    it('replays a Macaw request committed before the pause exactly, writing nothing more', async () => {
      const store = macawStore();
      const callables = createPermissionedDismantlingCallables(dependencies(store));
      await callables.proposePermissionedDismantling(macawPropose());
      pause(store);
      const writes = store.committedWrites.length;
      await expect(callables.proposePermissionedDismantling(macawPropose()))
        .resolves.toMatchObject({ status: 'replayed', proposalId: PROPOSAL_ID, craftId: 'macaw' });
      expect(store.committedWrites).toHaveLength(writes);
    });

    it('replays a Macaw consent committed before the pause exactly, writing nothing more', async () => {
      const store = macawStore();
      const callables = await proposeAndConsent(store);
      pause(store);
      const writes = store.committedWrites.length;
      await expect(callables.consentToPermissionedDismantling(consentRequest()))
        .resolves.toMatchObject({ status: 'replayed', consentId: CONSENT_ID });
      expect(store.committedWrites).toHaveLength(writes);
    });

    it('still refuses a new Macaw request and a new Macaw consent with the pause line, writing nothing', async () => {
      const store = macawStore();
      const callables = createPermissionedDismantlingCallables(dependencies(store));
      pause(store);
      await expect(callables.proposePermissionedDismantling(macawPropose()))
        .rejects.toMatchObject({ code: 'failed-precondition', message: AWAITING });
      expect(store.committedWrites).toHaveLength(0);

      delete store.records.get(paths().session)!.pursuitEmergencyWindow;
      await callables.proposePermissionedDismantling(macawPropose());
      pause(store);
      const writes = store.committedWrites.length;
      await expect(callables.consentToPermissionedDismantling(consentRequest()))
        .rejects.toMatchObject({ code: 'failed-precondition', message: AWAITING });
      expect(store.committedWrites).toHaveLength(writes);
      expect(store.records.has(paths().consent)).toBe(false);
    });

    it('still refuses the wrong actor for a Macaw request and consent while paused, writing nothing', async () => {
      const store = macawStore();
      const callables = createPermissionedDismantlingCallables(dependencies(store));
      await callables.proposePermissionedDismantling(macawPropose());
      pause(store);
      const writes = store.committedWrites.length;
      await expect(callables.proposePermissionedDismantling({ ...macawPropose(), auth: { uid: 'recycler' } }))
        .rejects.toMatchObject({ code: 'permission-denied' });
      await expect(callables.consentToPermissionedDismantling(consentRequest('engineer')))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect(store.committedWrites).toHaveLength(writes);
      expect(store.records.has(paths().consent)).toBe(false);
    });
  });
});

// #660: a caller with no player record learns nothing about the session's phase
// or about any proposal, consent or inbox; the non-member refusal comes first.
describe('permissioned dismantling refuses a non-member the same way whatever the session phase (#660)', () => {
  type Callables = ReturnType<typeof createPermissionedDismantlingCallables>;
  const ids = { sessionId: SESSION_ID, proposalId: PROPOSAL_ID, consentId: CONSENT_ID };
  const calls: ReadonlyArray<readonly [string, (callables: Callables) => Promise<unknown>, string]> = [
    ['propose', (c) => c.proposePermissionedDismantling({ ...proposeRequest(), auth: { uid: 'outsider' } }),
      'A connected active player is required to operate this engineering craft.'],
    ['consent', (c) => c.consentToPermissionedDismantling(consentRequest('outsider')),
      'Only a different active player currently assigned to the target ship may consent.'],
    ['decline', (c) => c.declinePermissionedDismantling(request('outsider', {
      sessionId: SESSION_ID, proposalId: PROPOSAL_ID,
    })), 'Only a different active player currently assigned to the target ship may decline.'],
    ['revoke', (c) => c.revokePermissionedDismantlingConsent(request('outsider', ids)),
      'Only the player who granted this consent may revoke it.'],
    ['apply', (c) => c.applyPermissionedDismantling({ ...applyRequest(), auth: { uid: 'outsider' } }),
      'Only the original engineering-craft proposer may apply this dismantling.'],
  ];

  it.each(['active', 'lobby', 'debrief', 'closed'].flatMap((phase) =>
    calls.map(([name, call, message]) => [name, phase, call, message] as const)))(
    '%s in a %s session', async (_name, phase, call, message) => {
      const store = seededStore();
      const callables = createPermissionedDismantlingCallables(dependencies(store));
      await callables.proposePermissionedDismantling(proposeRequest());
      await callables.consentToPermissionedDismantling(consentRequest());
      store.records.get(paths().session)!.phase = phase;
      const before = store.committedWrites.length;
      await expect(call(callables)).rejects.toMatchObject({ code: 'permission-denied', message });
      expect(store.committedWrites).toHaveLength(before);
    });
});

// #660 risk review 1, N2: with no proposal, consent or inbox stored, a caller
// with no player record still hears only its own refusal, so it cannot probe
// whether a proposal exists.
describe('permissioned dismantling refuses a non-member the same way with no proposal stored (#660)', () => {
  type Callables = ReturnType<typeof createPermissionedDismantlingCallables>;
  const ids = { sessionId: SESSION_ID, proposalId: PROPOSAL_ID, consentId: CONSENT_ID };
  const calls: ReadonlyArray<readonly [string, (callables: Callables) => Promise<unknown>, string]> = [
    ['propose', (c) => c.proposePermissionedDismantling({ ...proposeRequest(), auth: { uid: 'outsider' } }),
      'A connected active player is required to operate this engineering craft.'],
    ['consent', (c) => c.consentToPermissionedDismantling(consentRequest('outsider')),
      'Only a different active player currently assigned to the target ship may consent.'],
    ['decline', (c) => c.declinePermissionedDismantling(request('outsider', {
      sessionId: SESSION_ID, proposalId: PROPOSAL_ID,
    })), 'Only a different active player currently assigned to the target ship may decline.'],
    ['revoke', (c) => c.revokePermissionedDismantlingConsent(request('outsider', ids)),
      'Only the player who granted this consent may revoke it.'],
    ['apply', (c) => c.applyPermissionedDismantling({ ...applyRequest(), auth: { uid: 'outsider' } }),
      'Only the original engineering-craft proposer may apply this dismantling.'],
  ];

  it.each(['active', 'lobby', 'debrief', 'closed'].flatMap((phase) =>
    calls.map(([name, call, message]) => [name, phase, call, message] as const)))(
    '%s in a %s session', async (_name, phase, call, message) => {
      const store = seededStore();
      store.records.get(paths().session)!.phase = phase;
      const callables = createPermissionedDismantlingCallables(dependencies(store));
      await expect(call(callables)).rejects.toMatchObject({ code: 'permission-denied', message });
      expect(store.committedWrites).toHaveLength(0);
    });
});

// #660 risk review 1, N1: a kicked or disconnected former member is not a
// session member, so propose, consent and decline refuse it before the
// session's phase or any proposal, as they refuse a caller with no record.
describe('propose, consent and decline refuse a former member before the session phase (#660)', () => {
  type Callables = ReturnType<typeof createPermissionedDismantlingCallables>;
  const formerPath = 'sessions/' + SESSION_ID + '/players/former';
  const calls: ReadonlyArray<readonly [string, (callables: Callables) => Promise<unknown>, string]> = [
    ['propose', (c) => c.proposePermissionedDismantling({ ...proposeRequest(), auth: { uid: 'former' } }),
      'A connected active player is required to operate this engineering craft.'],
    ['consent', (c) => c.consentToPermissionedDismantling(consentRequest('former')),
      'Only a different active player currently assigned to the target ship may consent.'],
    ['decline', (c) => c.declinePermissionedDismantling(request('former', {
      sessionId: SESSION_ID, proposalId: PROPOSAL_ID,
    })), 'Only a different active player currently assigned to the target ship may decline.'],
  ];
  const formerRecords: ReadonlyArray<readonly [string, Fields]> = [
    ['kicked', { ...activePlayer('dione-captain'), kickedAt: '2026-09-30T16:00:00.000Z' }],
    ['disconnected', { ...activePlayer('dione-captain'), connected: false }],
  ];

  it.each(['lobby', 'debrief', 'closed'].flatMap((phase) => formerRecords.flatMap(([state, record]) =>
    calls.map(([name, call, message]) => [name, state, phase, record, call, message] as const))))(
    '%s refuses a %s former member in a %s session', async (_name, _state, phase, record, call, message) => {
      const store = seededStore();
      const callables = createPermissionedDismantlingCallables(dependencies(store));
      await callables.proposePermissionedDismantling(proposeRequest());
      store.records.set(formerPath, record);
      store.records.get(paths().session)!.phase = phase;
      const before = store.committedWrites.length;
      await expect(call(callables)).rejects.toMatchObject({ code: 'permission-denied', message });
      expect(store.committedWrites).toHaveLength(before);
    });
});

// #623 (capy F1): at a full table the session root is written constantly, so a
// consent bound to the session's updatedAt went stale on any unrelated write.
// A current session keeps a per-ship action revision; the consent is bound to
// the target ship's own values and that revision instead.
describe('#623 dismantling consent is bound to the target ship, not the whole session', () => {
  function scopedStore(): FakeStore {
    const store = seededStore();
    const session = store.records.get(paths().session)!;
    session.vesselActionRevisions = { dione: 3, icebreaker: 7 };
    session.shipResources = { ...(session.shipResources as Fields),
      icebreaker: { ore: 2, fuel: 4, food: 9, water: 9, materials: 1, securityTeams: 1 } };
    return store;
  }
  function unrelatedWrite(store: FakeStore, version: string): void {
    const session = store.records.get(paths().session)!;
    // Another crew's action on another ship, and a presence-driven root write.
    session.shipResources = { ...(session.shipResources as Fields),
      icebreaker: { ore: 2, fuel: 3, food: 9, water: 9, materials: 1, securityTeams: 1 } };
    session.vesselActionRevisions = { ...(session.vesselActionRevisions as Fields), icebreaker: 8 };
    session.fleetTicker = { revision: version };
    session.updatedAt = version;
  }

  it('grants consent after an unrelated session write between proposal and consent', async () => {
    const store = scopedStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    unrelatedWrite(store, 'session-v2');

    await expect(callables.consentToPermissionedDismantling(consentRequest())).resolves.toMatchObject({
      status: 'consented', consentId: CONSENT_ID, targetRevision: 0,
    });
  });

  it('applies after an unrelated session write between consent and apply', async () => {
    const store = scopedStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    unrelatedWrite(store, 'session-v2');

    await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({
      status: 'applied', targetShipId: 'dione', targetRevision: 1, materialsAfter: 8,
    });
  });

  it('still refuses as stale after a target ship action changed the target and reverted it', async () => {
    const store = scopedStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    const session = store.records.get(paths().session)!;
    // A Dione action spends fuel, a later one restores it: the values match again.
    session.shipResources = { ...(session.shipResources as Fields),
      dione: { ore: 0, fuel: 2, food: 13, water: 14, materials: 5, securityTeams: 2 } };
    session.vesselActionRevisions = { ...(session.vesselActionRevisions as Fields), dione: 4 };
    session.shipResources = { ...(session.shipResources as Fields),
      dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 5, securityTeams: 2 } };
    session.vesselActionRevisions = { ...(session.vesselActionRevisions as Fields), dione: 5 };
    session.updatedAt = 'session-v3';
    const before = store.committedWrites.length;

    await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({
      status: 'stale', expectedTargetRevision: 0, currentTargetRevision: 1,
    });
    expect(store.committedWrites).toHaveLength(before);
  });

  it('still refuses as stale when the target damage changed after consent', async () => {
    const store = scopedStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    const session = store.records.get(paths().session)!;
    session.shipDamage = { dione: { damagedSystemIds: ['storage', 'hydroponics'], destroyed: false } };
    session.updatedAt = 'session-v2';

    await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({
      status: 'stale', expectedTargetRevision: 0, currentTargetRevision: 1,
    });
  });
});

// Risk review 5, D5-2 (coordinator decision): consent to dismantle is given for
// the cycle it was asked in. Bound to the target ship's own revision, it had
// outlived the cycle and changes by writers that do not advance that revision.
// A new cycle now makes the proposal and its consent stale, as a whole-session
// write did before #623.
describe('#623 D5-2 dismantling consent does not survive a cycle change', () => {
  function cycleStore(): FakeStore {
    const store = seededStore();
    const session = store.records.get(paths().session)!;
    session.vesselActionRevisions = { dione: 3 };
    session.currentTurn = 1;
    return store;
  }
  function nextCycle(store: FakeStore): void {
    const session = store.records.get(paths().session)!;
    session.currentTurn = 2;
    session.updatedAt = 'session-cycle-2';
  }

  it('refuses consent after the cycle changed since the proposal', async () => {
    const store = cycleStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    nextCycle(store);

    await expect(callables.consentToPermissionedDismantling(consentRequest()))
      .rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('returns stale for an apply after the cycle changed since the consent, writing nothing', async () => {
    const store = cycleStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    nextCycle(store);
    const before = store.committedWrites.length;

    await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({
      status: 'stale', expectedTargetRevision: 0, currentTargetRevision: 1,
    });
    expect(store.committedWrites).toHaveLength(before);
  });

  it('still applies within the same cycle', async () => {
    const store = cycleStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());

    await expect(callables.applyPermissionedDismantling(applyRequest())).resolves.toMatchObject({ status: 'applied' });
  });
});

// #679 round 11: engineering dismantling pauses with the fleet for a pursuit emergency, as every
// other crew action does (Macaw dismantling already did). A new request, consent or apply is
// refused with the server's pause line after any exact replay; the wrong actor is still refused
// first; declining a request stays open, as it is for the Macaw.
describe('engineering dismantling pauses with the fleet for a pursuit emergency (#679)', () => {
  const AWAITING = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
  const OFFERED = 'Gameplay is paused until pursuit drops below 10. The facilitator offered an emergency jump; take it from a Jump Drive console.';

  function pause(store: FakeStore, status: 'awaiting-gm-decision' | 'offered' = 'awaiting-gm-decision'): void {
    store.records.get(paths().session)!.pursuitEmergencyWindow = {
      type: 'pursuit-emergency-window', status, cycle: 1, openedAt: '2026-09-30T16:59:00.000Z',
    };
  }
  function resume(store: FakeStore): void {
    delete store.records.get(paths().session)!.pursuitEmergencyWindow;
  }

  it('refuses a new proposal with the pause line, writing nothing', async () => {
    const store = seededStore();
    pause(store);
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await expect(callables.proposePermissionedDismantling(proposeRequest()))
      .rejects.toMatchObject({ code: 'failed-precondition', message: AWAITING });
    expect(store.committedWrites).toHaveLength(0);
  });

  it('refuses consent with the offered line, keeping the request pending', async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    pause(store, 'offered');
    const writes = store.committedWrites.length;
    await expect(callables.consentToPermissionedDismantling(consentRequest()))
      .rejects.toMatchObject({ code: 'failed-precondition', message: OFFERED });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.has(paths().consent)).toBe(false);
    expect(store.records.get(paths().inbox)).toMatchObject({ status: 'pending' });
  });

  it('refuses apply with the pause line, keeping the consent unused and the target unchanged', async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    await callables.consentToPermissionedDismantling(consentRequest());
    pause(store);
    const writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .rejects.toMatchObject({ code: 'failed-precondition', message: AWAITING });
    expect(store.committedWrites).toHaveLength(writes);
    expect(store.records.get(paths().consent)).toMatchObject({ status: 'granted' });
    expect(store.records.get(paths().session)).toMatchObject({
      shipDamage: { dione: { damagedSystemIds: ['storage'], destroyed: false } },
      shipResources: { dione: { materials: 5 } },
    });
  });

  it('still refuses the wrong actor at each step while paused, writing nothing', async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    pause(store);
    await expect(callables.proposePermissionedDismantling(request('target-player', proposeRequest().data)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    resume(store);
    await callables.proposePermissionedDismantling(proposeRequest());
    pause(store);
    let writes = store.committedWrites.length;
    await expect(callables.consentToPermissionedDismantling(consentRequest('engineer')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(writes);
    resume(store);
    await callables.consentToPermissionedDismantling(consentRequest());
    pause(store);
    writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling({ ...applyRequest(), auth: { uid: 'target-player' } }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.committedWrites).toHaveLength(writes);
  });

  it('replays a proposal, a consent and an apply taken before the pause exactly, writing nothing more', async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    pause(store);
    let writes = store.committedWrites.length;
    await expect(callables.proposePermissionedDismantling(proposeRequest()))
      .resolves.toMatchObject({ status: 'replayed', proposalId: PROPOSAL_ID });
    expect(store.committedWrites).toHaveLength(writes);

    resume(store);
    await callables.consentToPermissionedDismantling(consentRequest());
    pause(store);
    writes = store.committedWrites.length;
    await expect(callables.consentToPermissionedDismantling(consentRequest()))
      .resolves.toMatchObject({ status: 'replayed', consentId: CONSENT_ID });
    expect(store.committedWrites).toHaveLength(writes);

    resume(store);
    await callables.applyPermissionedDismantling(applyRequest());
    pause(store);
    writes = store.committedWrites.length;
    await expect(callables.applyPermissionedDismantling(applyRequest()))
      .resolves.toMatchObject({ status: 'replayed', requestId: APPLY_ID });
    expect(store.committedWrites).toHaveLength(writes);
  });

  it('lets the target player decline a request while paused', async () => {
    const store = seededStore();
    const callables = createPermissionedDismantlingCallables(dependencies(store));
    await callables.proposePermissionedDismantling(proposeRequest());
    pause(store);
    await expect(callables.declinePermissionedDismantling(
      request('target-player', { sessionId: SESSION_ID, proposalId: PROPOSAL_ID }),
    )).resolves.toMatchObject({ status: 'declined', proposalId: PROPOSAL_ID });
    expect(store.records.get(paths().inbox)).toMatchObject({ status: 'declined' });
  });
});

// #679 round 13 (R1012-N2): revoking a consent only withdraws a request, so it stays open during a
// pursuit emergency pause, as declining does.
it('lets the consenting target player revoke a consent while a pursuit emergency holds the fleet (#679)', async () => {
  const store = seededStore();
  const callables = createPermissionedDismantlingCallables(dependencies(store));
  await callables.proposePermissionedDismantling(proposeRequest());
  await callables.consentToPermissionedDismantling(consentRequest());
  store.records.get(paths().session)!.pursuitEmergencyWindow = {
    type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 1, openedAt: '2026-09-30T16:59:00.000Z',
  };

  await expect(callables.revokePermissionedDismantlingConsent(request('target-player', {
    sessionId: SESSION_ID, proposalId: PROPOSAL_ID, consentId: CONSENT_ID,
  }))).resolves.toMatchObject({ status: 'revoked', proposalId: PROPOSAL_ID, consentId: CONSENT_ID });
  expect(store.records.get(paths().consent)).toMatchObject({ status: 'revoked' });
  expect(store.records.get(paths().inbox)).toMatchObject({ status: 'revoked' });
});
