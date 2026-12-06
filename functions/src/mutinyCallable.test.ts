import { beforeEach, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';
import { emptySmallShipState } from './smallShip';
import { emptyVoyage33MaintenanceState } from './voyage33Maintenance';

const mock = vi.hoisted(() => ({
  documents: new Map<string, Record<string, unknown>>(),
  set: vi.fn(), update: vi.fn(), delete: vi.fn(),
  // The transaction's operations in order, so a test can check every read comes before any write.
  ops: [] as string[],
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => ({ path, id: path.split('/').at(-1) }),
    collection: (path: string) => ({ path, collection: true }),
    runTransaction: async (callback: (tx: unknown) => unknown) => callback({
      get: async (ref: { path: string; collection?: boolean }) => (mock.ops.push(`get ${ref.path}`), ref.collection)
        ? { docs: [...mock.documents.entries()]
          .filter(([path]) => path.startsWith(`${ref.path}/`) && path.split('/').length === ref.path.split('/').length + 1)
          .map(([path, value]) => snapshot(path, value)) }
        : snapshot(ref.path, mock.documents.get(ref.path)),
      set: (ref: { path: string }, value: Record<string, unknown>) => {
        mock.ops.push(`set ${ref.path}`); mock.set(ref, value); mock.documents.set(ref.path, value);
      },
      update: (ref: { path: string }, patch: Record<string, unknown>) => {
        mock.ops.push(`update ${ref.path}`); mock.update(ref, patch);
        const value = { ...(mock.documents.get(ref.path) ?? {}) };
        for (const [key, next] of Object.entries(patch)) {
          const parts = key.split('.');
          let target = value;
          for (const part of parts.slice(0, -1)) {
            target[part] = { ...((target[part] ?? {}) as object) };
            target = target[part] as Record<string, unknown>;
          }
          target[parts.at(-1)!] = next;
        }
        mock.documents.set(ref.path, value);
      },
      delete: (ref: { path: string }) => { mock.ops.push(`delete ${ref.path}`); mock.delete(ref); mock.documents.delete(ref.path); },
    }),
  }),
  FieldValue: { serverTimestamp: () => 'server-time' },
  Timestamp: class MockTimestamp {
    static fromDate(value: Date) { return new MockTimestamp(value); }
    constructor(private readonly date = new Date()) {}
    toDate() { return this.date; }
  },
}));

import { resolveShipMutiny } from './index';
import { recommendedRoleIds } from './roleConfiguration';

function snapshot(path: string, value: Record<string, unknown> | undefined) {
  return {
    exists: Boolean(value), id: path.split('/').at(-1), ref: { path },
    get: (key: string) => value?.[key], data: () => value,
  };
}

const command = {
  sessionId: 's1', instanceId: 'bridge', requestId: 'mutiny-1',
  shipId: 'dione', newCaptainUid: 'new', reduction: 2, expectedRevision: 0,
};
const request = (data: Record<string, unknown> = command, uid = 'gm') => callableRequest(data, uid);

beforeEach(() => {
  mock.documents.clear(); mock.set.mockReset(); mock.update.mockReset(); mock.delete.mockReset();
  mock.ops.length = 0;
  mock.documents.set('sessions/s1', {
    phase: 'active', currentTurn: 1, setupRevision: 4,
    activeVesselIds: ['aegis', 'dione'], shipUnrest: { dione: 8 }, vesselActionRevisions: { dione: 0 },
    shipMutinies: { dione: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'first' } },
    unrestAlerts: { dione: { shipId: 'dione', shipName: 'Dione', targetGmInstanceIds: ['bridge'], createdAt: 'first' } },
  });
  mock.documents.set('sessions/s1/players/gm', { role: 'gm', connected: true });
  mock.documents.set('sessions/s1/gmInstances/bridge', {
    uid: 'gm', connected: true, claimedAt: new Date(), lastSeenAt: new Date(),
  });
  mock.documents.set('sessions/s1/players/old', {
    role: 'player', connected: true, assignedRoleId: 'dione-captain',
    activeConsoleRoleId: 'dione-captain', seatId: 'dione-captain',
  });
  mock.documents.set('sessions/s1/players/new', {
    role: 'player', connected: true, assignedRoleId: 'dione-engineer',
    activeConsoleRoleId: 'dione-engineer', seatId: 'dione-engineer',
  });
  mock.documents.set('sessions/s1/seats/dione-captain', {
    roleId: 'dione-captain', status: 'claimed', holderUid: 'old',
  });
  mock.documents.set('sessions/s1/seats/dione-engineer', {
    roleId: 'dione-engineer', status: 'claimed', holderUid: 'new',
  });
  mock.documents.set('sessions/s1/secrets/loyalty-old', {
    visibleToUids: ['old'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 },
  });
  mock.documents.set('sessions/s1/secrets/loyalty-new', {
    visibleToUids: ['new'], payload: { type: 'loyalty', kind: 'human', suspicion: null },
  });
  mock.documents.set('sessions/s1/secrets/wolf-assignment', {
    visibleToUids: ['gm'], payload: { type: 'wolf-assignment', roleIds: ['dione-captain'] },
  });
});

it('atomically swaps captain and officer seats while preserving loyalty owners and chosen reduction', async () => {
  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({
    status: 'committed', shipId: 'dione', unrest: 6, newCaptainUid: 'new',
  });
  expect(mock.documents.get('sessions/s1/players/old')).toMatchObject({
    assignedRoleId: 'dione-engineer', seatId: 'dione-engineer', activeConsoleRoleId: null,
  });
  expect(mock.documents.get('sessions/s1/players/new')).toMatchObject({
    assignedRoleId: 'dione-captain', seatId: 'dione-captain', activeConsoleRoleId: null,
  });
  expect(mock.documents.get('sessions/s1/seats/dione-captain')).toMatchObject({ holderUid: 'new' });
  expect(mock.documents.get('sessions/s1/seats/dione-engineer')).toMatchObject({ holderUid: 'old' });
  expect(mock.documents.get('sessions/s1/secrets/loyalty-old')).toMatchObject({ visibleToUids: ['old'] });
  expect(mock.documents.get('sessions/s1/secrets/loyalty-new')).toMatchObject({ visibleToUids: ['new'] });
  expect(mock.documents.get('sessions/s1/secrets/wolf-assignment')?.payload).toMatchObject({
    roleIds: ['dione-engineer'],
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipUnrest: { dione: 6 }, unrestAlerts: {},
    shipMutinies: { dione: expect.objectContaining({ status: 'resolved', reduction: 2 }) },
  });
  expect(mock.documents.get('sessions/s1/roleBriefs/new')).toMatchObject({ visibleToUids: ['new'] });
  expect(mock.documents.get('sessions/s1/roleBriefs/old')).toMatchObject({ visibleToUids: ['old'] });
  mock.set.mockClear(); mock.update.mockClear();
  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

});

// #630 mutiny custody: a captain swap moves the whole role, so the craft printed
// to each swapped role now belong to its new holder. A craft the former role
// holder kept goes with the role; one handed to another player stays with them.
it('moves the swapped roles\' craft custody to their new role holders', async () => {
  const session = mock.documents.get('sessions/s1')!;
  mock.documents.set('sessions/s1', { ...session, shuttleControl: {
    philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'new', holderUid: 'new', revision: 2 },
    maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'new', holderUid: 'pilot', revision: 1 },
    pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo', holderUid: 'xo', revision: 0 },
  } });

  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.get('sessions/s1')?.shuttleControl).toEqual({
    philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'old', holderUid: 'old', revision: 3 },
    maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'old', holderUid: 'pilot', revision: 2 },
    pallas: { shuttleId: 'pallas', ownerRoleId: 'executive-officer', ownerUid: 'xo', holderUid: 'xo', revision: 0 },
  });
});

// R5-B1: a craft its holder kept when another ship was destroyed is retained.
// Its retained record pins the holder and control revision that the cycle
// advance, the Wolf declaration, boarding and scrap all check, so the swap
// moves both records together.
it('moves a retained craft\'s retained record with its swapped custody', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const retained = (shuttleId: string, holderUid: string, controlRevision: number) => ({
    status: 'retained', shuttleId, ownerRoleId: 'dione-engineer', holderUid,
    destroyedHostShipId: 'quellon', controlRevision, retainedAt: '2026-12-03T10:00:00.000Z',
  });
  mock.documents.set('sessions/s1', { ...session,
    shuttleControl: {
      philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'new', holderUid: 'new', revision: 2 },
      maliades: { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'new', holderUid: 'pilot', revision: 1 },
    },
    retainedShuttles: { philia: retained('philia', 'new', 2), maliades: retained('maliades', 'pilot', 1) },
  });

  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'committed' });

  const after = mock.documents.get('sessions/s1')!;
  expect(after.retainedShuttles).toEqual({
    philia: retained('philia', 'old', 3), maliades: retained('maliades', 'pilot', 2),
  });
  const control = after.shuttleControl as Record<string, { holderUid: string; revision: number }>;
  for (const [shuttleId, entry] of Object.entries(after.retainedShuttles as Record<string, { holderUid: string; controlRevision: number }>)) {
    expect([entry.holderUid, entry.controlRevision]).toEqual([control[shuttleId]!.holderUid, control[shuttleId]!.revision]);
  }
});

// R5-N1: a pending departure carries the control revision it was requested at,
// so the swap clears it, as a transfer does. A craft already in transit keeps
// its holder and revision until it docks, so its route stays valid.
// R5R-N3: its stored owner still moves to the role's new holder, so no check
// that reads the owner follows the former role holder.
it('clears a swapped craft\'s pending departure and moves only the owner of a craft in transit', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const maliades = { shuttleId: 'maliades', ownerRoleId: 'dione-engineer', ownerUid: 'new', holderUid: 'new', revision: 4 };
  mock.documents.set('sessions/s1', { ...session, shuttleControl: {
    philia: { shuttleId: 'philia', ownerRoleId: 'dione-engineer', ownerUid: 'new', holderUid: 'new', revision: 2 },
    maliades,
  } });
  mock.documents.set('sessions/s1/shuttleDepartures/philia', {
    status: 'requested', requestId: 'departure-philia', shuttleId: 'philia', holderUid: 'new', controlRevision: 2,
  });
  const inTransit = { status: 'in-transit', requestId: 'departure-maliades', shuttleId: 'maliades', holderUid: 'new', controlRevision: 4 };
  const chain = { shuttleId: 'maliades', transitRequestId: 'transit-maliades', revision: 1 };
  mock.documents.set('sessions/s1/shuttleDepartures/maliades', inTransit);
  mock.documents.set('sessions/s1/shuttleTransitChains/maliades', chain);

  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.has('sessions/s1/shuttleDepartures/philia')).toBe(false);
  expect((mock.documents.get('sessions/s1')?.shuttleControl as Record<string, unknown>).maliades)
    .toEqual({ ...maliades, ownerUid: 'old' });
  expect(mock.documents.get('sessions/s1/shuttleDepartures/maliades')).toEqual(inTransit);
  expect(mock.documents.get('sessions/s1/shuttleTransitChains/maliades')).toEqual(chain);
});

it('rejects non-GM authority, an unclaimed target seat, and stale revision without changing state', async () => {
  await expect(resolveShipMutiny.run(request(command, 'old'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.update).not.toHaveBeenCalled();
  mock.documents.set('sessions/s1/seats/dione-engineer', { roleId: 'dione-engineer', status: 'open', holderUid: null });
  await expect(resolveShipMutiny.run(request())).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
  mock.documents.set('sessions/s1/seats/dione-engineer', { roleId: 'dione-engineer', status: 'claimed', holderUid: 'new' });
  await expect(resolveShipMutiny.run(request({ ...command, expectedRevision: 1 }))).resolves.toMatchObject({ status: 'stale' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('installs an acting captain from the confirmed sparse roster without changing seats or loyalty', async () => {
  mock.documents.set('sessions/s1', {
    phase: 'active', currentTurn: 1, setupRevision: 4,
    activeRoleIds: [...recommendedRoleIds(8)],
    activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    shipUnrest: { icebreaker: 8 }, vesselActionRevisions: { icebreaker: 0 },
    shipMutinies: { icebreaker: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'first' } },
  });
  mock.documents.delete('sessions/s1/players/old');
  mock.documents.set('sessions/s1/players/new', {
    role: 'player', connected: true, assignedRoleId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner', seatId: 'icebreaker-miner',
  });
  mock.documents.set('sessions/s1/seats/icebreaker-miner', {
    roleId: 'icebreaker-miner', status: 'claimed', holderUid: 'new',
  });
  mock.documents.set('sessions/s1/secrets/loyalty-new', {
    visibleToUids: ['new'], payload: { type: 'loyalty', kind: 'human', suspicion: null },
  });
  const sparse = { ...command, shipId: 'icebreaker' };
  await expect(resolveShipMutiny.run(request(sparse))).resolves.toMatchObject({
    status: 'committed', shipId: 'icebreaker', newCaptainUid: 'new', unrest: 6,
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    activeRoleIds: [...recommendedRoleIds(8)],
    shipCommandCaptains: { icebreaker: 'new' },
    shipMutinies: { icebreaker: expect.objectContaining({ status: 'resolved' }) },
  });
  expect(mock.documents.get('sessions/s1/players/new')).toMatchObject({
    assignedRoleId: 'icebreaker-miner', seatId: 'icebreaker-miner',
    activeConsoleRoleId: 'icebreaker-miner',
  });
  expect(mock.documents.get('sessions/s1/seats/icebreaker-miner')).toMatchObject({ holderUid: 'new' });
  expect(mock.documents.get('sessions/s1/secrets/loyalty-new')).toMatchObject({ visibleToUids: ['new'] });
  expect(mock.documents.get('sessions/s1/mutinyRecoveries/mutiny-1')).toMatchObject({
    mode: 'acting-appointment', oldCaptainUid: null, newCaptainUid: 'new',
  });
  mock.set.mockClear(); mock.update.mockClear();
  await expect(resolveShipMutiny.run(request(sparse))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  const after = mock.documents.get('sessions/s1')!;
  mock.documents.set('sessions/s1', {
    ...after, shipUnrest: { icebreaker: 8 }, vesselActionRevisions: { icebreaker: 1 },
    shipMutinies: { icebreaker: { status: 'active', revision: 3, triggerUnrest: 8, triggeredAt: 'again' } },
  });
  await expect(resolveShipMutiny.run(request({ ...sparse, requestId: 'mutiny-2', expectedRevision: 1 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1')?.shipCommandCaptains).toEqual({ icebreaker: 'new' });
});

it('transfers a base-craft Captain replacement role and leaves the former holder awaiting a new role', async () => {
  const craft = emptySmallShipState('gorgoneion', 'aegis');
  mock.documents.set('sessions/s1', {
    phase: 'active', currentTurn: 1, setupRevision: 4,
    activeVesselIds: ['aegis'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      gorgoneion: {
        ...craft, dockingRevision: 1, unrest: 8, cycle: { ...craft.cycle, revision: 4 },
        mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'first' },
      },
    },
  });
  mock.documents.set('sessions/s1/players/old', {
    role: 'player', connected: true, assignedRoleId: 'aegis-admiral',
    replacementRoleId: 'gorgoneion-captain', activeConsoleRoleId: null, seatId: null,
  });
  mock.documents.set('sessions/s1/players/new', {
    role: 'player', connected: true, assignedRoleId: 'aegis-engineer',
    replacementRoleId: null, activeConsoleRoleId: 'aegis-engineer', seatId: 'aegis-engineer',
  });
  mock.documents.set('sessions/s1/seats/aegis-engineer', {
    roleId: 'aegis-engineer', status: 'claimed', holderUid: 'new',
  });
  mock.documents.set('sessions/s1/replacementEligibility/new', {
    sessionId: 's1', targetUid: 'new', eligible: true, revision: 2,
    reason: 'dead',
  });
  mock.documents.set('sessions/s1/roleBriefs/old', { visibleToUids: ['old'], payload: { roleId: 'gorgoneion-captain' } });
  const craftCommand = {
    ...command, shipId: 'gorgoneion', newCaptainUid: 'new', expectedRevision: 4,
    recoveryMode: 'replacement-transfer', expectedEligibilityRevision: 2,
  };

  await expect(resolveShipMutiny.run(request(craftCommand))).resolves.toMatchObject({
    status: 'committed', shipId: 'gorgoneion', unrest: 6, oldCaptainUid: 'old', newCaptainUid: 'new',
  });
  expect(mock.documents.get('sessions/s1')?.smallShipStates).toMatchObject({
    gorgoneion: {
      unrest: 6, cycle: { revision: 5 },
      mutiny: { status: 'resolved', revision: 2, reduction: 2 },
    },
  });
  expect(mock.documents.get('sessions/s1/players/old')).toMatchObject({
    assignedRoleId: 'aegis-admiral', replacementRoleId: null,
    replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null,
  });
  expect(mock.documents.get('sessions/s1/players/new')).toMatchObject({
    assignedRoleId: 'aegis-engineer', replacementRoleId: 'gorgoneion-captain',
    replacementStatus: null, activeConsoleRoleId: null, seatId: null,
  });
  expect(mock.documents.get('sessions/s1/seats/aegis-engineer')).toMatchObject({ status: 'open', holderUid: null });
  expect(mock.documents.get('sessions/s1/replacementEligibility/new')).toMatchObject({
    eligible: false, replacementRoleId: 'gorgoneion-captain', consumedByRequestId: 'mutiny-1', revision: 3,
  });
  expect(mock.documents.has('sessions/s1/roleBriefs/old')).toBe(false);
  expect(mock.documents.get('sessions/s1/roleBriefs/new')).toMatchObject({ visibleToUids: ['new'] });
  expect(mock.documents.get('sessions/s1/mutinyRecoveries/mutiny-1')).toMatchObject({
    mode: 'replacement-transfer', oldCaptainUid: 'old', newCaptainUid: 'new',
  });
  expect(mock.documents.get('sessions/s1/events/mutiny-mutiny-1')).not.toMatchObject({
    payload: expect.objectContaining({ oldCaptainUid: expect.anything(), newCaptainUid: expect.anything() }),
  });

  mock.set.mockClear(); mock.update.mockClear(); mock.delete.mockClear();
  await expect(resolveShipMutiny.run(request(craftCommand))).resolves.toMatchObject({ status: 'replayed' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.delete).not.toHaveBeenCalled();
});

it('binds a base-craft transfer to one positive current eligibility revision', async () => {
  const craft = emptySmallShipState('gorgoneion', 'aegis');
  mock.documents.set('sessions/s1', {
    phase: 'active', currentTurn: 1, setupRevision: 4,
    activeVesselIds: ['aegis'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      gorgoneion: {
        ...craft, dockingRevision: 1, unrest: 8, cycle: { ...craft.cycle, revision: 4 },
        mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'first' },
      },
    },
  });
  mock.documents.set('sessions/s1/players/old', {
    role: 'player', connected: true, assignedRoleId: 'aegis-admiral',
    replacementRoleId: 'gorgoneion-captain', activeConsoleRoleId: null, seatId: null,
  });
  mock.documents.set('sessions/s1/players/new', {
    role: 'player', connected: true, assignedRoleId: 'aegis-engineer',
    replacementRoleId: null, activeConsoleRoleId: null, seatId: null,
  });
  const recovery = {
    ...command, shipId: 'gorgoneion', newCaptainUid: 'new', expectedRevision: 4,
    recoveryMode: 'replacement-transfer', expectedEligibilityRevision: 2,
  };

  mock.documents.set('sessions/s1/replacementEligibility/new', {
    sessionId: 's1', targetUid: 'new', eligible: true, reason: 'dead',
  });
  await expect(resolveShipMutiny.run(request(recovery)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();

  mock.documents.set('sessions/s1/replacementEligibility/new', {
    sessionId: 's1', targetUid: 'new', eligible: true, revision: 3,
    reason: 'dead',
  });
  await expect(resolveShipMutiny.run(request({ ...recovery, requestId: 'mutiny-stale-eligibility' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.update).not.toHaveBeenCalled();
});

it('records Voyage 33-0 crew-captain attestation without granting a player role', async () => {
  const voyage = emptyVoyage33MaintenanceState('aegis');
  mock.documents.set('sessions/s1', {
    phase: 'active', currentTurn: 1, setupRevision: 4,
    activeVesselIds: ['aegis'],
    voyage33Admission: {
      type: 'voyage-admission', sessionId: 's1', id: 'voyage-33-0', status: 'admitted',
      crisisId: 'approach-1', crisisRevision: 2, population: 40_000, unrest: 0,
      hostShipId: null,
      commitments: {
        requiresHostDocking: true, hostProvidesResources: true,
        maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1,
      },
    },
    voyage33Maintenance: {
      ...voyage, unrest: 9, cycle: { ...voyage.cycle, revision: 3 },
      mutiny: { status: 'active', revision: 3, triggerUnrest: 9, triggeredAt: 'first' },
    },
  });
  const voyageCommand = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'voyage-mutiny-1',
    shipId: 'voyage-33-0', newCaptainUid: null, reduction: 2,
    expectedRevision: 3, recoveryMode: 'crew-attestation',
  };

  await expect(resolveShipMutiny.run(request(voyageCommand))).resolves.toMatchObject({
    status: 'committed', shipId: 'voyage-33-0', unrest: 7,
    oldCaptainUid: null, newCaptainUid: null,
  });
  expect(mock.documents.get('sessions/s1')?.voyage33Maintenance).toMatchObject({
    unrest: 7, cycle: { revision: 4 },
    mutiny: { status: 'resolved', revision: 4, reduction: 2 },
  });
  expect(mock.documents.get('sessions/s1/mutinyRecoveries/voyage-mutiny-1')).toMatchObject({
    mode: 'crew-attestation', oldCaptainUid: null, newCaptainUid: null,
    attestation: 'crew-installed-in-world-captain',
  });
  expect(mock.documents.get('sessions/s1/events/mutiny-voyage-mutiny-1')).not.toMatchObject({
    payload: expect.objectContaining({ newCaptainUid: expect.anything() }),
  });
  expect([...mock.documents.keys()].filter(path => path.includes('/players/'))).toHaveLength(3);

  await expect(resolveShipMutiny.run(request({
    ...voyageCommand, requestId: 'voyage-mutiny-player', newCaptainUid: 'new',
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
});

// #645 round 2 (review S1): the Wolf Cult card names the other Wolf agent by role, so a mutiny that moves
// the agent's role moves the card's role with it, in the same transaction, and leaves every other card alone.
function seedCultCard(agentUid: string, agentRoleId: string) {
  mock.documents.set('sessions/s1/wolfCultIntelligence/current', {
    type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'cult', visibleToUids: ['gm'], revision: 3,
    fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid, codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
  });
  mock.documents.set('sessions/s1/wolfCultIntelligence/cult', {
    type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'cult', visibleToUids: ['cult'], revision: 3,
    fortressCoordinate: '4454', suppliesCoordinate: '1964', agentUid, agentDisplayName: 'Bea', agentRoleId,
    codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
  });
}

function expectEveryReadBeforeAnyWrite() {
  const lastRead = mock.ops.map((op) => op.startsWith('get ')).lastIndexOf(true);
  const firstWrite = mock.ops.findIndex((op) => !op.startsWith('get '));
  expect(firstWrite).toBeGreaterThan(-1);
  expect(lastRead).toBeLessThan(firstWrite);
}

it('moves the Cult card\'s role for the Wolf agent when a captain swap moves their role', async () => {
  mock.documents.set('sessions/s1/secrets/loyalty-old', {
    visibleToUids: ['old'], payload: { type: 'loyalty', kind: 'human', suspicion: null },
  });
  mock.documents.set('sessions/s1/secrets/loyalty-new', {
    visibleToUids: ['new'], payload: { type: 'loyalty', kind: 'wolf-agent', suspicion: 0 },
  });
  mock.documents.set('sessions/s1/secrets/wolf-assignment', {
    visibleToUids: ['gm'], payload: { type: 'wolf-assignment', roleIds: ['dione-engineer'] },
  });
  seedCultCard('new', 'dione-engineer');
  const facilitatorCard = structuredClone(mock.documents.get('sessions/s1/wolfCultIntelligence/current'));

  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.get('sessions/s1/wolfCultIntelligence/cult')).toMatchObject({
    agentUid: 'new', agentDisplayName: 'Bea', agentRoleId: 'dione-captain', revision: 3, visibleToUids: ['cult'],
  });
  expect(mock.documents.get('sessions/s1/wolfCultIntelligence/current')).toEqual(facilitatorCard);
  expectEveryReadBeforeAnyWrite();
});

it('leaves a Cult card that names someone else untouched by a captain swap', async () => {
  seedCultCard('elsewhere', 'icebreaker-miner');
  const card = structuredClone(mock.documents.get('sessions/s1/wolfCultIntelligence/cult'));

  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.get('sessions/s1/wolfCultIntelligence/cult')).toEqual(card);
  expect(mock.update).not.toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1/wolfCultIntelligence/cult' }), expect.anything());
});

// Review R2-N2: the facilitator's record and the holder's card are written together, so they disagree only with
// legacy or damaged data; the card's own agent and holder are checked before its role is moved.
it.each([
  ['names another agent', { agentUid: 'elsewhere' }],
  ['belongs to another holder', { recipientUid: 'someone-else' }],
] as const)('leaves a Cult card alone when the facilitator record names the moved agent but the card %s', async (_label, drift) => {
  seedCultCard('new', 'dione-engineer');
  mock.documents.set('sessions/s1/wolfCultIntelligence/cult', {
    ...mock.documents.get('sessions/s1/wolfCultIntelligence/cult'), ...drift,
  });
  const card = structuredClone(mock.documents.get('sessions/s1/wolfCultIntelligence/cult'));

  await expect(resolveShipMutiny.run(request())).resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.get('sessions/s1/wolfCultIntelligence/cult')).toEqual(card);
});

it.each([
  ['the outgoing Captain, now awaiting a new role', 'old', null],
  ['the incoming Captain', 'new', 'gorgoneion-captain'],
] as const)('moves the Cult card\'s role when a small-craft transfer moves the Wolf agent, %s', async (_label, agentUid, role) => {
  const craft = emptySmallShipState('gorgoneion', 'aegis');
  mock.documents.set('sessions/s1', {
    phase: 'active', currentTurn: 1, setupRevision: 4,
    activeVesselIds: ['aegis'], expansion: 'base', capybaraEnabled: true,
    smallShipStates: {
      gorgoneion: {
        ...craft, dockingRevision: 1, unrest: 8, cycle: { ...craft.cycle, revision: 4 },
        mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'first' },
      },
    },
  });
  mock.documents.set('sessions/s1/players/old', {
    role: 'player', connected: true, assignedRoleId: 'aegis-admiral',
    replacementRoleId: 'gorgoneion-captain', activeConsoleRoleId: null, seatId: null,
  });
  mock.documents.set('sessions/s1/players/new', {
    role: 'player', connected: true, assignedRoleId: 'aegis-engineer',
    replacementRoleId: null, activeConsoleRoleId: 'aegis-engineer', seatId: 'aegis-engineer',
  });
  mock.documents.set('sessions/s1/seats/aegis-engineer', {
    roleId: 'aegis-engineer', status: 'claimed', holderUid: 'new',
  });
  mock.documents.set('sessions/s1/replacementEligibility/new', {
    sessionId: 's1', targetUid: 'new', eligible: true, revision: 2, reason: 'dead',
  });
  seedCultCard(agentUid, agentUid === 'old' ? 'gorgoneion-captain' : 'aegis-engineer');

  await expect(resolveShipMutiny.run(request({
    ...command, shipId: 'gorgoneion', newCaptainUid: 'new', expectedRevision: 4,
    recoveryMode: 'replacement-transfer', expectedEligibilityRevision: 2,
  }))).resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.get('sessions/s1/wolfCultIntelligence/cult')).toMatchObject({
    agentUid, agentDisplayName: 'Bea', agentRoleId: role, revision: 3,
  });
  expectEveryReadBeforeAnyWrite();
});
