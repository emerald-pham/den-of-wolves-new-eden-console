import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  delete: vi.fn(),
  // Stored documents: each test sets the fields its case needs.
  session: { phase: 'casting', configurationLocked: false, setupRevision: 2 } as Record<string, unknown>,
  actor: { connected: true, role: 'gm' } as Record<string, unknown>,
  target: { connected: true, role: 'player', assignedRoleId: 'icebreaker-miner' } as Record<string, unknown>,
  partner: { connected: true, role: 'player', assignedRoleId: 'admiral' } as Record<string, unknown>,
  instance: { uid: 'u1' } as Record<string, unknown>,
  loyaltySecrets: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  census: undefined as Record<string, unknown> | undefined,
  priorResults: {} as Record<string, Record<string, unknown>>,
  players: [] as Array<{ id: string; fields: Record<string, unknown> }>,
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => ({ path, id: path.split('/').at(-1) }),
    collection: (path: string) => ({ path }),
    runTransaction: (callback: (tx: unknown) => unknown) => callback({
      get: mock.get,
      update: mock.update,
      set: mock.set,
      delete: mock.delete,
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    private readonly value: Date;
    constructor(value: Date) { this.value = value; }
    toDate() { return this.value; }
    static now() { return new MockTimestamp(new Date('2026-09-07T12:00:00.000Z')); }
    static fromDate(value: Date) { return new MockTimestamp(value); }
  },
}));

import { assignLoyalty, releaseRole, revealAndroidProof } from './index';

function snapshot(fields: Record<string, unknown>, path: string, exists = true) {
  return { exists, id: path.split('/').at(-1), ref: { path }, get: (field: string) => fields[field] };
}

function request(data: Record<string, unknown>, uid = 'u1') {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function deletedSecretPaths(): string[] {
  return mock.delete.mock.calls
    .map(([reference]) => (reference as { path: string }).path)
    .filter((path) => path.startsWith('sessions/s1/secrets/'));
}

beforeEach(() => {
  mock.get.mockReset();
  mock.update.mockReset();
  mock.set.mockReset();
  mock.delete.mockReset();
  mock.session = { phase: 'casting', configurationLocked: false, setupRevision: 2, activeRoleIds: ['admiral', 'icebreaker-miner'] };
  mock.actor = { connected: true, role: 'gm' };
  mock.target = { connected: true, role: 'player', assignedRoleId: 'icebreaker-miner' };
  mock.partner = { connected: true, role: 'player', assignedRoleId: 'admiral' };
  mock.instance = { uid: 'u1', connected: true, lastSeenAt: new Date() };
  mock.loyaltySecrets = [];
  mock.census = undefined;
  mock.priorResults = {};
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: mock.target },
    { id: 'u3', fields: mock.partner },
  ];
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    const player = mock.players.find(({ id }) => ref.path === `sessions/s1/players/${id}`);
    if (player) return snapshot(player.fields, ref.path);
    if (ref.path === 'sessions/s1/players') {
      return {
        exists: true,
        docs: mock.players.map(({ id, fields }) => snapshot(fields, `sessions/s1/players/${id}`)),
      };
    }
    if (ref.path === 'sessions/s1/gmInstances/bridge') return snapshot(mock.instance, ref.path);
    if (ref.path === 'sessions/s1/secrets') {
      return {
        exists: true,
        docs: mock.loyaltySecrets.map(({ id, fields }) => snapshot(fields, `sessions/s1/secrets/${id}`)),
      };
    }
    if (ref.path === 'sessions/s1/loyaltyCensus/current' && mock.census) {
      return snapshot(mock.census, ref.path);
    }
    const loyaltySecret = mock.loyaltySecrets.find(({ id }) => ref.path === `sessions/s1/secrets/${id}`);
    if (loyaltySecret) return snapshot(loyaltySecret.fields, ref.path);
    const priorResult = mock.priorResults[ref.path];
    if (priorResult) return snapshot(priorResult, ref.path);
    return snapshot({}, ref.path, false);
  });
});

it('rejects Intelligence Agent setup when no Wolf remains, without writing state', async () => {
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'intelligence-without-wolf',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/wolf/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('assigns Intelligence Agent beside a Wolf with a private card and redacted event', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u3',
    fields: { visibleToUids: ['u3'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'intelligence-with-wolf',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).resolves.toEqual({ sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] });

  expect(mock.delete).toHaveBeenCalledWith(expect.objectContaining({
    path: 'sessions/s1/intelligenceInvestigations/u2',
  }));
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u2' }),
    expect.objectContaining({
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'intelligence-agent', suspicion: 6 },
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/loyaltyCensus/current' }),
    expect.objectContaining({
      type: 'loyalty-census', revision: 3,
      entries: expect.arrayContaining([
        { uid: 'u2', kind: 'intelligence-agent', suspicion: 6 },
        { uid: 'u3', kind: 'wolf-agent', suspicion: 0 },
      ]),
    }),
  );
  const eventWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/events/intelligence-with-wolf')?.[1];
  expect(eventWrite).toBeDefined();
  expect(eventWrite).not.toHaveProperty('fingerprint');
  expect(eventWrite).not.toHaveProperty('assignedUids');
  expect(eventWrite).not.toHaveProperty('result');
  expect(JSON.stringify(eventWrite)).not.toMatch(/u2|intelligence-agent|suspicion|partnerUid/);
  const receiptWrite = mock.set.mock.calls.find(
    ([ref]) => ref.path === 'sessions/s1/loyaltyAssignmentRequests/intelligence-with-wolf',
  )?.[1];
  expect(receiptWrite).toMatchObject({
    fingerprint: {
      action: 'assign-loyalty', actorUid: 'u1', instanceId: 'bridge', targetUid: 'u2',
      kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] },
  });
});

it('retains a disconnected core loyalty when an unrelated assignment rebuilds the census', async () => {
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: { ...mock.target, connected: false } },
    { id: 'u3', fields: mock.partner },
  ];
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: {
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 },
    },
  }];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'rebuild-with-disconnected-core',
    targetUid: 'u3', kind: 'android', suspicion: null,
  }))).resolves.toEqual({ sessionId: 's1', setupRevision: 3, assignedUids: ['u3'] });

  const censusWrite = mock.set.mock.calls.find(
    ([ref]) => ref.path === 'sessions/s1/loyaltyCensus/current',
  )?.[1] as { entries: Array<{ uid: string; kind: string }> } | undefined;
  expect(censusWrite?.entries).toEqual(expect.arrayContaining([
    { uid: 'u2', kind: 'fleet-loyalist', suspicion: 5 },
    { uid: 'u3', kind: 'android', suspicion: null },
  ]));
});

it('preserves a facilitator note for the same UID when loyalty census rebuilds', async () => {
  mock.census = {
    type: 'loyalty-census', revision: 2,
    entries: [{ uid: 'u2', kind: 'fleet-loyalist', suspicion: 5, note: 'Keep this identity under review' }],
  };
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: {
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 },
    },
  }];
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: mock.target },
    { id: 'u3', fields: { ...mock.partner, assignedRoleId: 'admiral' } },
  ];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'preserve-census-note',
    targetUid: 'u3', kind: 'android', suspicion: null,
  }))).resolves.toEqual({ sessionId: 's1', setupRevision: 3, assignedUids: ['u3'] });

  const censusWrite = mock.set.mock.calls.find(
    ([ref]) => ref.path === 'sessions/s1/loyaltyCensus/current',
  )?.[1] as { entries: Array<Record<string, unknown>> } | undefined;
  expect(censusWrite?.entries).toEqual(expect.arrayContaining([
    { uid: 'u2', kind: 'fleet-loyalist', suspicion: 5, note: 'Keep this identity under review' },
  ]));
});

it('removes a released core loyalty from the rebuilt census', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: {
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 },
    },
  }];

  await expect(releaseRole.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'release-census-loyalty', targetUid: 'u2',
  }))).resolves.toEqual({ sessionId: 's1', setupRevision: 3 });

  const censusWrite = mock.set.mock.calls.find(
    ([ref]) => ref.path === 'sessions/s1/loyaltyCensus/current',
  )?.[1] as { entries: Array<{ uid: string }> } | undefined;
  expect(censusWrite?.entries).toEqual([]);
  expect(mock.delete).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u2' }));
});

it('rejects replacing the sole Wolf with Intelligence Agent before any write', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'intelligence-replaces-wolf',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/wolf/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('replays a committed Intelligence Agent request without reevaluating or writing it', async () => {
  const reply = { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] };
  mock.loyaltySecrets = [{
    id: 'loyalty-u3', fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/intelligence-replay'] = {
    action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    fingerprint: {
      action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
      targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: reply,
  };

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'intelligence-replay',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).resolves.toEqual(reply);
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('fails closed when a private loyalty receipt has a valid fingerprint but mismatched top-level binding', async () => {
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/malformed-receipt-binding'] = {
    action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
    targetUid: 'u3', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    fingerprint: {
      action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
      targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] },
  };

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'malformed-receipt-binding',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/receipt|binding|fingerprint/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('fails closed when a bound private receipt contains a result for another command', async () => {
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/malformed-receipt-result'] = {
    action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    fingerprint: {
      action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
      targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: { sessionId: 'other-session', setupRevision: 3, assignedUids: ['u3'] },
  };

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'malformed-receipt-result',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/receipt|result|replay/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a replay from a different authorized actor before touching setup', async () => {
  const reply = { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] };
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/actor-collision'] = {
    action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    fingerprint: {
      action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
      targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: reply,
  };
  mock.target = { connected: true, role: 'gm', assignedRoleId: 'icebreaker-miner' };
  mock.actor = { connected: true, role: 'player' };
  mock.instance = { uid: 'u2', connected: true, lastSeenAt: new Date() };
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: mock.target },
    { id: 'u3', fields: mock.partner },
  ];
  mock.loyaltySecrets = [{
    id: 'loyalty-u3', fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'actor-collision',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }, 'u2'))).rejects.toMatchObject({
    code: 'permission-denied',
    message: expect.stringMatching(/different facilitator|actor/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a changed payload under an existing request id', async () => {
  const reply = { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] };
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/payload-collision'] = {
    action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    fingerprint: {
      action: 'assign-loyalty', sessionId: 's1', actorUid: 'u1', instanceId: 'bridge',
      targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: reply,
  };

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'payload-collision',
    targetUid: 'u2', kind: 'android', suspicion: null,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/fingerprint|payload|collision/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a legacy unbound receipt instead of replaying or re-running setup', async () => {
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/legacy-receipt'] = {
    result: { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] },
  };
  mock.loyaltySecrets = [{
    id: 'loyalty-u3', fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'legacy-receipt',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/fingerprint|legacy|replay/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('fails closed for a malformed unbound fingerprint before actor comparison', async () => {
  mock.priorResults['sessions/s1/loyaltyAssignmentRequests/malformed-fingerprint'] = {
    fingerprint: {
      action: 'assign-loyalty', sessionId: 's1', instanceId: 'bridge',
      targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6, partnerUid: null,
    },
    result: { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] },
  };

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'malformed-fingerprint',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/legacy|fingerprint|unbound/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a legacy public-event receipt instead of replaying an unbound command', async () => {
  mock.priorResults['sessions/s1/events/legacy-event-receipt'] = {
    type: 'loyalty-assignment',
    result: { sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] },
  };
  mock.loyaltySecrets = [{
    id: 'loyalty-u3', fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'legacy-event-receipt',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/legacy|unbound|receipt/i),
  });
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'legacy-event-receipt',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/refresh|resume|not applied/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  ['missing assigned role', { connected: true, role: 'player' }],
  ['inactive assigned role', { connected: true, role: 'player', assignedRoleId: 'stale-role' }],
  ['GM holder', { connected: true, role: 'gm', assignedRoleId: 'icebreaker-miner' }],
] as const)('requires a canonical active non-GM target for loyalty setup: %s', async (label, target) => {
  mock.target = target;
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: mock.target },
    { id: 'u3', fields: mock.partner },
  ];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: `canonical-${label.replaceAll(' ', '-')}`,
    targetUid: 'u2', kind: 'android', suspicion: null,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/role|holder|roster|eligible/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects duplicate active role holders instead of assigning either stale record', async () => {
  mock.players.push({ id: 'u4', fields: { connected: true, role: 'player', assignedRoleId: 'icebreaker-miner' } });
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'duplicate-holder',
    targetUid: 'u2', kind: 'android', suspicion: null,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/duplicate|role|holder/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('requires a canonical active Friend partner as well as a canonical target', async () => {
  mock.partner = { connected: true, role: 'player', assignedRoleId: 'stale-role' };
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: mock.target },
    { id: 'u3', fields: mock.partner },
  ];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'friend-stale-partner',
    targetUid: 'u2', kind: 'friend', suspicion: 0, partnerUid: 'u3',
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/partner|role|holder|roster/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('ignores stale Wolf records when deciding whether Intelligence Agent setup is safe', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u3', fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];
  mock.partner = { connected: false, role: 'player', assignedRoleId: 'admiral' };
  mock.players = [
    { id: 'u1', fields: mock.actor },
    { id: 'u2', fields: mock.target },
    { id: 'u3', fields: mock.partner },
  ];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'stale-wolf',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/wolf/i) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not count malformed or non-loyalty secrets as a Wolf', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u3', fields: { payload: { kind: 'wolf-agent', suspicion: 0 } },
  }];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'malformed-wolf',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/wolf/i) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not count a mis-audienced loyalty secret as a Wolf', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u3',
    fields: {
      visibleToUids: ['u3', 'u1'],
      payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 },
    },
  }];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'mis-audienced-wolf',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/wolf/i) });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a second Intelligence Agent even when a Wolf remains', async () => {
  mock.players.push({ id: 'u4', fields: { connected: true, role: 'player', assignedRoleId: 'admiral' } });
  mock.loyaltySecrets = [
    {
      id: 'loyalty-u3',
      fields: { visibleToUids: ['u3'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
    },
    {
      id: 'loyalty-u4',
      fields: { visibleToUids: ['u4'], payload: { type: 'loyalty', kind: 'intelligence-agent', suspicion: 6 } },
    },
  ];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'duplicate-intelligence',
    targetUid: 'u2', kind: 'intelligence-agent', suspicion: 6,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/Intelligence Agent|already|one/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('writes Android loyalty only to the target secret and leaves the assignment event redacted', async () => {
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'loyalty-1',
    targetUid: 'u2', kind: 'android', suspicion: null,
  }))).resolves.toEqual({ sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] });

  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u2' }),
    expect.objectContaining({
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'android', suspicion: null },
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/events/loyalty-1' }),
    expect.objectContaining({ type: 'loyalty-assignment' }),
  );
  const eventWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/events/loyalty-1')?.[1];
  expect(eventWrite).not.toHaveProperty('assignedUids');
  expect(eventWrite).not.toHaveProperty('result');
  expect(JSON.stringify(eventWrite)).not.toMatch(/u2|android|suspicion|partnerUid/);
});

it('denies optional loyalties when their public setup mode is disabled', async () => {
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'universal-disabled',
    targetUid: 'u2', kind: 'universal-arbour', suspicion: 10,
  }))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/optional-disabled/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('allows Wolf Cult only in the explicit two-Wolf setup and keeps its card private', async () => {
  mock.session = {
    ...mock.session,
    playerCount: 14,
    universalArbourEnabled: false,
    wolfCultEnabled: true,
  };
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'wolf-cult-enabled',
    targetUid: 'u2', kind: 'wolf-cult', suspicion: 15,
  }))).resolves.toEqual({ sessionId: 's1', setupRevision: 3, assignedUids: ['u2'] });
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u2' }),
    expect.objectContaining({
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'wolf-cult', suspicion: 15 },
    }),
  );
  const eventWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/events/wolf-cult-enabled')?.[1];
  expect(eventWrite).not.toHaveProperty('assignedUids');
  expect(eventWrite).not.toHaveProperty('result');
  expect(JSON.stringify(eventWrite)).not.toMatch(/u2|suspicion/);
});

it('pairs Friends by writing reciprocal private records and rejects malformed suspicion', async () => {
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'loyalty-2',
    targetUid: 'u2', kind: 'friend', suspicion: 0, partnerUid: 'u3',
  }))).resolves.toMatchObject({ assignedUids: ['u2', 'u3'] });
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u3' }),
    expect.objectContaining({
      visibleToUids: ['u3'],
      payload: expect.objectContaining({ partnerUid: 'u2', partnerRoleId: 'icebreaker-miner' }),
    }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u2' }),
    expect.objectContaining({
      payload: expect.objectContaining({ partnerUid: 'u3', partnerRoleId: 'admiral' }),
    }),
  );

  mock.set.mockClear();
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'loyalty-3',
    targetUid: 'u2', kind: 'fleet-loyalist', suspicion: 4,
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.set).not.toHaveBeenCalled();
});

it('removes only the reciprocal displaced Friend when replacing a target loyalty', async () => {
  mock.loyaltySecrets = [
    {
      id: 'loyalty-u2',
      fields: {
        visibleToUids: ['u2'],
        payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u3' },
      },
    },
    {
      id: 'loyalty-u3',
      fields: {
        visibleToUids: ['u3'],
        payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u2' },
      },
    },
  ];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replace-target-friend',
    targetUid: 'u2', kind: 'android', suspicion: null,
  }))).resolves.toMatchObject({ assignedUids: ['u2'] });

  expect(deletedSecretPaths()).toEqual(['sessions/s1/secrets/loyalty-u3']);
});

it('removes only the reciprocal displaced Friend when replacing a new Friend partner', async () => {
  mock.loyaltySecrets = [
    {
      id: 'loyalty-u3',
      fields: {
        visibleToUids: ['u3'],
        payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u4' },
      },
    },
    {
      id: 'loyalty-u4',
      fields: {
        visibleToUids: ['u4'],
        payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u3' },
      },
    },
  ];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replace-partner-friend',
    targetUid: 'u2', kind: 'friend', suspicion: 0, partnerUid: 'u3',
  }))).resolves.toMatchObject({ assignedUids: ['u2', 'u3'] });

  expect(deletedSecretPaths()).toEqual(['sessions/s1/secrets/loyalty-u4']);
});

it('never deletes a corrupt or unrelated secret while replacing a Friend target', async () => {
  mock.loyaltySecrets = [
    {
      id: 'loyalty-u2',
      fields: { payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u3' } },
    },
    {
      id: 'loyalty-u3',
      fields: { payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
    },
    {
      id: 'loyalty-u4',
      fields: { payload: { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u5' } },
    },
  ];

  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replace-corrupt-friend',
    targetUid: 'u2', kind: 'android', suspicion: null,
  }))).resolves.toMatchObject({ assignedUids: ['u2'] });

  expect(deletedSecretPaths()).toEqual([]);
});

it('allows only the Android holder to disclose proof and makes the disclosure auditable', async () => {
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') return snapshot({ connected: true, role: 'player' }, ref.path);
    if (ref.path === 'sessions/s1/secrets/loyalty-u2') {
      return snapshot({ visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'android', suspicion: null } }, ref.path);
    }
    if (ref.path === 'sessions/s1/events/android-1') return snapshot({}, ref.path, false);
    return snapshot({}, ref.path, false);
  });
  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-1',
  }, 'u2'))).resolves.toEqual({ disclosed: true });
  expect(mock.update).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/secrets/loyalty-u2' }),
    { payload: { type: 'loyalty', kind: 'android', suspicion: null, proofRevealed: true } },
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/events/android-1' }),
    expect.objectContaining({ type: 'android-proof-disclosed', actorUid: 'u2' }),
  );
  expect(mock.set).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'sessions/s1/commandReceipts/android-1' }),
    expect.objectContaining({
      fingerprint: {
        action: 'reveal-android-proof', sessionId: 's1', requestId: 'android-1', actorUid: 'u2',
        instanceId: null, expectedRevision: null, payload: {},
      },
      result: { disclosed: true },
    }),
  );
});

it('denies Android proof while the historical holder awaits a new role', async () => {
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') {
      return snapshot({
        connected: true, role: 'player', replacementRoleId: null,
        replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null,
      }, ref.path);
    }
    if (ref.path === 'sessions/s1/secrets/loyalty-u2') {
      return snapshot({
        visibleToUids: ['u2'],
        payload: { type: 'loyalty', kind: 'android', suspicion: null },
      }, ref.path);
    }
    return snapshot({}, ref.path, false);
  });

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-awaiting-role',
  }, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('freezes Android proof disclosure after pursuit failure', async () => {
  mock.session = { ...mock.session, phase: 'failure' };
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') return snapshot({ connected: true, role: 'player' }, ref.path);
    if (ref.path === 'sessions/s1/secrets/loyalty-u2') {
      return snapshot({ visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'android', suspicion: null } }, ref.path);
    }
    return snapshot({}, ref.path, false);
  });

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-after-failure',
  }, 'u2'))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/endgame evaluation/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects stale Android holders before replay or mutation', async () => {
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') {
      return snapshot({
        connected: true,
        role: 'player',
        lastSeenAt: Timestamp.fromDate(new Date(Date.now() - 60 * 60 * 1000)),
      }, ref.path);
    }
    if (ref.path === 'sessions/s1/secrets/loyalty-u2') {
      return snapshot({ visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'android', suspicion: null } }, ref.path);
    }
    return snapshot({}, ref.path, false);
  });

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-stale-presence',
  }, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it.each([
  ['missing loyalty type', { kind: 'android', suspicion: null }],
  ['wrong loyalty type', { type: 'secret', kind: 'android', suspicion: null }],
  ['wrong suspicion', { type: 'loyalty', kind: 'android', suspicion: 0 }],
  ['incompatible partner', { type: 'loyalty', kind: 'android', suspicion: null, partnerUid: 'u3' }],
  ['malformed proof marker', { type: 'loyalty', kind: 'android', suspicion: null, proofRevealed: false }],
] as const)('rejects %s Android payload before replay or mutation', async (_label, payload) => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u2', fields: { visibleToUids: ['u2'], payload },
  }];
  mock.update.mockClear();
  mock.set.mockClear();

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: `android-malformed-${_label.replace(/\s+/g, '-')}`,
  }, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('does not replay Android proof after the holder secret is missing or stale', async () => {
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1/commandReceipts/android-stale') {
      return snapshot({
        fingerprint: {
          action: 'reveal-android-proof', sessionId: 's1', requestId: 'android-stale', actorUid: 'u2',
          instanceId: null, expectedRevision: null, payload: {},
        },
        result: { disclosed: true, privateDetail: 'prior secret result' },
      }, ref.path);
    }
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') return snapshot({ connected: true, role: 'player' }, ref.path);
    return snapshot({}, ref.path, false);
  });

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-stale',
  }, 'u2'))).rejects.toMatchObject({
    code: 'permission-denied',
    message: expect.not.stringContaining('prior secret result'),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('requires refresh before reissuing Android proof when only an old event remains', async () => {
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1/secrets/loyalty-u2') {
      return snapshot({ visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'android', suspicion: null } }, ref.path);
    }
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') return snapshot({ connected: true, role: 'player' }, ref.path);
    if (ref.path === 'sessions/s1/events/android-legacy') {
      return snapshot({ type: 'android-proof-disclosed', actorUid: 'u2', requestId: 'android-legacy' }, ref.path);
    }
    return snapshot({}, ref.path, false);
  });

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-legacy',
  }, 'u2'))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/refresh|resume|not applied/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies proof disclosure when the private card is not Android', async () => {
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path === 'sessions/s1/secrets/loyalty-u2') {
      return snapshot({ visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } }, ref.path);
    }
    if (ref.path === 'sessions/s1') return snapshot(mock.session, ref.path);
    if (ref.path === 'sessions/s1/players/u2') return snapshot({ connected: true, role: 'player' }, ref.path);
    return snapshot({}, ref.path, false);
  });
  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-2',
  }, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('denies a disconnected Android holder before any proof mutation', async () => {
  mock.players[1] = { id: 'u2', fields: { connected: false, role: 'player' } };
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: { visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'android', suspicion: null } },
  }];

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-disconnected',
  }, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies a GM or forged GM-visible Android secret before any proof mutation', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u1',
    fields: { visibleToUids: ['u1'], payload: { type: 'loyalty', kind: 'android', suspicion: null } },
  }];

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-gm',
  }, 'u1'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('rejects a second Android proof disclosure even with a fresh request id', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: {
      visibleToUids: ['u2'],
      payload: { type: 'loyalty', kind: 'android', suspicion: null, proofRevealed: true },
    },
  }];

  await expect(revealAndroidProof.run(request({
    sessionId: 's1', requestId: 'android-second',
  }, 'u2'))).rejects.toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/already been disclosed|refresh/i),
  });
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.set).not.toHaveBeenCalled();
});

it('denies caller-chosen Wolf designation in ordinary automatic setup', async () => {
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'manual-ordinary-wolf',
    targetUid: 'u2', kind: 'wolf-agent', suspicion: 0,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/automatic.*wolf|wolf.*automatic/i),
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not remove an existing ordinary Wolf through an unrelated manual loyalty request', async () => {
  mock.loyaltySecrets = [{
    id: 'loyalty-u2',
    fields: { visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } },
  }];
  await expect(assignLoyalty.run(request({
    sessionId: 's1', instanceId: 'bridge', requestId: 'replace-ordinary-wolf',
    targetUid: 'u2', kind: 'fleet-loyalist', suspicion: 0,
  }))).rejects.toMatchObject({
    code: 'failed-precondition', message: expect.stringMatching(/automatic.*wolf|wolf.*automatic/i),
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

describe('Android proof admits its holder before the pause or phase, and replays first (#660)', () => {
  const pause = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-09-06T12:00:00.000Z' };
  const closed: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['a pursuit emergency pause', { phase: 'active', pursuitEmergencyWindow: pause }],
    ['endgame evaluation', { phase: 'failure' }],
  ];
  const android = { type: 'loyalty', kind: 'android', suspicion: null };

  it.each(closed)('refuses an identity with no Android proof for that during %s', async (_label, fields) => {
    mock.session = { ...mock.session, ...fields };
    await expect(revealAndroidProof.run(request({ sessionId: 's1', requestId: 'android-none' }, 'u2'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'No private Android proof is assigned to this identity.',
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it.each(closed)('refuses a loyalty card that is not Android for that during %s', async (_label, fields) => {
    mock.session = { ...mock.session, ...fields };
    mock.loyaltySecrets = [{ id: 'loyalty-u2', fields: { visibleToUids: ['u2'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 } } }];
    await expect(revealAndroidProof.run(request({ sessionId: 's1', requestId: 'android-wolf' }, 'u2'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the Android holder may disclose Android proof.',
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it.each(closed)('replays the holder\'s exact retry of a committed disclosure during %s, and refuses a new one', async (_label, fields) => {
    mock.session = { ...mock.session, phase: 'active', ...fields };
    mock.loyaltySecrets = [{ id: 'loyalty-u2', fields: { visibleToUids: ['u2'], payload: { ...android, proofRevealed: true } } }];
    mock.priorResults['sessions/s1/commandReceipts/android-1'] = {
      fingerprint: {
        action: 'reveal-android-proof', sessionId: 's1', requestId: 'android-1', actorUid: 'u2',
        instanceId: null, expectedRevision: null, payload: {},
      },
      result: { disclosed: true },
    };
    mock.priorResults['sessions/s1/events/android-1'] = { type: 'android-proof-disclosed', actorUid: 'u2', requestId: 'android-1' };
    await expect(revealAndroidProof.run(request({ sessionId: 's1', requestId: 'android-1' }, 'u2')))
      .resolves.toEqual({ disclosed: true });
    await expect(revealAndroidProof.run(request({ sessionId: 's1', requestId: 'android-2' }, 'u2')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  // #660 round 2 (review SF1): the holder's proof is not yet disclosed, so only the live-game and
  // pause check after the replay refuses this fresh disclosure, with its own line.
  it.each([
    ['a pursuit emergency pause', { phase: 'active', pursuitEmergencyWindow: pause }, /^Gameplay is paused/],
    ['endgame evaluation', { phase: 'failure' }, /^Gameplay actions are unavailable during endgame evaluation/],
  ] as const)('refuses the holder\'s fresh disclosure of an undisclosed proof during %s, writing nothing', async (_label, fields, line) => {
    mock.session = { ...mock.session, ...fields };
    mock.loyaltySecrets = [{ id: 'loyalty-u2', fields: { visibleToUids: ['u2'], payload: android } }];
    await expect(revealAndroidProof.run(request({ sessionId: 's1', requestId: 'android-fresh' }, 'u2'))).rejects.toMatchObject({
      code: 'failed-precondition', message: expect.stringMatching(line),
    });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });
});
