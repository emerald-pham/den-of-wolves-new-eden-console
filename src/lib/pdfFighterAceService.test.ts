import { expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from './commandClient';
import { createInMemoryCommandTransport } from './inMemoryCommandTransport';
import {
  pdfFighterAceCombatAction,
  pdfFighterAceCombatRead,
  pdfFighterAcePermissionAction,
  pdfFighterAcePermissionRead,
} from './pdfFighterAceService';

const session = {
  id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active' as const,
  ownerUid: 'owner', currentTurn: 4, activeRoleIds: ['wing-commander', 'refinery-124-pdf-colonel'],
  activeVesselIds: ['aegis', 'refinery-124'],
  turnPhase: { turn: 4, teamPhaseEndsAt: '2099-09-23T12:00:00.000Z',
    openAirspaceEndsAt: '2099-09-23T12:15:00.000Z',
    airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false } },
  createdAt: '', updatedAt: '',
};

function setActor(role: 'source' | 'ace') {
  const uid = role === 'source' ? 'commander' : 'ace';
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid, sessionId: 's1', displayName: uid, role: 'player', seatId: null,
    assignedRoleId: role === 'source' ? 'wing-commander' : null,
    activeConsoleRoleId: role === 'source' ? 'wing-commander' : null,
    replacementRoleId: role === 'ace' ? 'pdf-fighter-ace' : null,
    replacementStatus: null,
    joinedAt: '',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

const permissionView = {
  type: 'pdf-fighter-ace-permission-view', sessionId: 's1', attackId: 'attack-4',
  turn: 4, revision: 7, range: 'medium', sourceId: 'fighter-wing-alpha',
  sourceLabel: 'AEGIS Fighter Wing Alpha', status: 'ready', reason: null,
  fighters: 4, availableFighterIndexes: [0, 1, 2, 3],
};

it('reads only the source officer’s current attack permission view', async () => {
  setActor('source');
  const transport = createInMemoryCommandTransport(() => permissionView);

  await expect(createCommandClient(transport).read(pdfFighterAcePermissionRead('fighter-wing-alpha'))).resolves.toMatchObject({
    kind: 'reply', reply: { attackId: 'attack-4', revision: 7, availableFighterIndexes: [0, 1, 2, 3] },
  });
  expect(transport.calls).toEqual([{ callable: 'getPdfFighterAcePermissionView',
    payload: { sessionId: 's1', sourceId: 'fighter-wing-alpha' } }]);
});

it('submits an explicit source officer slot grant against the displayed attack revision', async () => {
  setActor('source');
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', type: 'pdf-fighter-ace-permission', sessionId: 's1',
    requestId: payload.requestId, attackId: 'attack-4', turn: 4, revision: 8,
    sourceId: 'fighter-wing-alpha', fighterIndex: 2, permissionRevision: 1,
    actorRoleId: 'wing-commander',
  }));

  await expect(createCommandClient(transport).send(pdfFighterAcePermissionAction({
    attackId: 'attack-4', expectedRevision: 7,
    sourceId: 'fighter-wing-alpha', fighterIndex: 2,
  }))).resolves.toMatchObject({ kind: 'reply', reply: { status: 'committed', sourceId: 'fighter-wing-alpha', fighterIndex: 2 } });
  expect(transport.calls).toEqual([{ callable: 'grantPdfFighterAcePermission', payload: {
    sessionId: 's1', requestId: expect.any(String), attackId: 'attack-4', expectedRevision: 7,
    sourceId: 'fighter-wing-alpha', fighterIndex: 2,
  } }]);
});

it('commits only an opaque attack-scoped Ace action and rejects a hidden result payload', async () => {
  setActor('ace');
  const action = {
    attackId: 'attack-4', expectedRevision: 8, range: 'short' as const,
    sourceId: 'fighter-wing-alpha' as const, fighterIndex: 2,
    permissionRequestId: 'permission-1', permissionRevision: 1,
    targetId: 'contact-1', extraTargetId: 'contact-1',
  };
  const result = (requestId: unknown) => ({
    status: 'committed', type: 'pdf-fighter-ace-combat', sessionId: 's1',
    requestId, attackId: 'attack-4', turn: 4, revision: 9,
    range: 'short', sourceId: 'fighter-wing-alpha', fighterIndex: 2,
    targetId: 'contact-1', damage: 2, targetDestroyed: true,
    results: [{ targetId: 'contact-1', damage: 2, destroyed: true }],
    fighterDestroyed: true, aceDied: false, escaped: true,
  });
  const transport = createInMemoryCommandTransport((_callable, payload) => result(payload.requestId));
  const client = createCommandClient(transport);
  await expect(client.send(pdfFighterAceCombatAction(action))).resolves.toMatchObject({ kind: 'reply', reply: {
    status: 'committed', attackId: 'attack-4', range: 'short', escaped: true,
    results: [{ targetId: 'contact-1', damage: 2, destroyed: true }],
  } });
  expect(transport.calls).toEqual([{ callable: 'commitPdfFighterAceCombat',
    payload: { sessionId: 's1', requestId: expect.any(String), ...action } }]);

  transport.handle((_callable, payload) => ({ ...result(payload.requestId), targetShipId: 'wolf-cruiser' }));
  await expect(client.send(pdfFighterAceCombatAction(action))).resolves.toMatchObject({ kind: 'error' });
});

it('rejects use when the current role does not authorize the source or Ace', () => {
  setActor('ace');
  expect(() => pdfFighterAcePermissionRead('fighter-wing-alpha')).toThrow(/active AEGIS Wing Commander/i);

  setActor('source');
  expect(() => pdfFighterAceCombatRead()).toThrow(/current P.D.F. Fighter Ace/i);
});

it('discards a combat view that arrives after the Ace seat changed', async () => {
  setActor('ace');
  const transport = createInMemoryCommandTransport(() => {
    const current = useSessionStore.getState();
    current.setMe({ ...current.me!, replacementStatus: 'awaiting-re-role' });
    return { status: 'ready', type: 'pdf-fighter-ace-combat-view', sessionId: 's1', attackId: 'attack-4', turn: 4,
      revision: 8, range: 'short', actionUsed: false, targets: [], fighterSources: [] };
  });

  await expect(createCommandClient(transport).read(pdfFighterAceCombatRead())).resolves.toMatchObject({ kind: 'error' });
});
