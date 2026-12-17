import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { REPLACEMENT_ROLE_CATALOG } from '../../functions/src/replacementRoles';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * Run with: npm run test:rules
 * (that wraps this in `firebase emulators:exec --only firestore`)
 */

const PROJECT_ID = 'dow-new-eden-rules-test';
const SESSION = 'sessions/s1';

const [firestoreHost = '127.0.0.1', firestorePort = '8080'] =
  (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: firestoreHost,
      port: Number(firestorePort),
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, SESSION), {
      name: 'Test table',
      joinCode: 'WOLF',
      phase: 'lobby',
      ownerUid: 'gm1',
    });
    await setDoc(doc(db, `${SESSION}/players/alice`), {
      uid: 'alice',
      role: 'player',
      displayName: 'Alice',
      seatId: null,
      assignedRoleId: 'admiral',
      fleetGroupId: 'fleet-1',
      connected: true,
    });
    await setDoc(doc(db, `${SESSION}/players/gm1`), {
      uid: 'gm1',
      role: 'gm',
      displayName: 'GM',
      seatId: null,
      fleetGroupId: 'fleet-1',
      connected: true,
    });
    await setDoc(doc(db, `${SESSION}/players/press`), {
      uid: 'press',
      role: 'player',
      displayName: 'Press Officer',
      seatId: null,
      fleetGroupId: 'fleet-1',
      connected: true,
      activeConsoleRoleId: 'press-officer',
    });
    await setDoc(doc(db, `${SESSION}/players/observer`), {
      uid: 'observer',
      role: 'observer',
      displayName: 'Observer',
      seatId: null,
      fleetGroupId: 'fleet-1',
      connected: true,
    });
    await setDoc(doc(db, `${SESSION}/players/captain`), {
      uid: 'captain', role: 'player', connected: true,
      assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
      replacementRoleId: null,
    });
    await setDoc(doc(db, `${SESSION}/players/commissar`), {
      uid: 'commissar', role: 'player', connected: true,
      assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: null,
      replacementRoleId: 'commissar',
    });
    await setDoc(doc(db, `${SESSION}/commissarPurgeAuthority/captain`), {
      type: 'commissar-purge-authority', sessionId: 's1', role: 'captain',
      captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', revision: 0,
      consented: true, consentTurn: 1, consentVesselRevision: 0, usedThisTurn: false,
    });
    await setDoc(doc(db, `${SESSION}/commissarPurgeAuthority/commissar`), {
      type: 'commissar-purge-authority', sessionId: 's1', role: 'commissar',
      revision: 0, consents: {}, ledger: {},
    });
    await setDoc(doc(db, `${SESSION}/commissarPurgeState/current`), {
      type: 'commissar-purge-state',
      consents: { icebreaker: { turn: 1, captainUid: 'captain', captainRoleId: 'icebreaker-captain', vesselRevision: 0 } },
      ledger: {},
    });
    await setDoc(doc(db, `${SESSION}/gmInstances/bridge`), {
      uid: 'gm1',
      name: 'Bridge laptop',
      deviceLabel: 'macOS / Chrome',
    });
    await setDoc(doc(db, `${SESSION}/gmInstances/bridge/private/shipConsoleWriteGrant`), {
      type: 'gm-ship-console-write-grant', sessionId: 's1', instanceId: 'bridge',
      uid: 'gm1', shipId: 'aegis', grantedAt: new Date().toISOString(),
    });
    await setDoc(doc(db, `${SESSION}/seats/seat1`), {
      label: 'Seat 1',
      status: 'open',
      holderUid: null,
      factionId: null,
    });
    await setDoc(doc(db, `${SESSION}/secrets/sec1`), {
      visibleToUids: ['alice'],
      payload: { hand: ['ace'] },
    });
    await setDoc(doc(db, `${SESSION}/secrets/sec2`), {
      visibleToUids: ['bob'],
      payload: { hand: ['king'] },
    });
    await setDoc(doc(db, `${SESSION}/secrets/loyalty-press`), {
      visibleToUids: ['press'],
      payload: { type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 },
    });
    await setDoc(doc(db, `${SESSION}/secrets/loyalty-alice-friend`), {
      visibleToUids: ['alice'],
      payload: {
        type: 'loyalty', kind: 'friend', suspicion: 0,
        partnerUid: 'press', partnerRoleId: 'press-officer',
      },
    });
    await setDoc(doc(db, `${SESSION}/secrets/loyalty-press-friend`), {
      visibleToUids: ['press'],
      payload: {
        type: 'loyalty', kind: 'friend', suspicion: 0,
        partnerUid: 'alice', partnerRoleId: 'admiral',
      },
    });
    await setDoc(doc(db, `${SESSION}/secrets/setup-receipt-start-1`), {
      visibleToUids: ['gm1'],
      payload: { type: 'setup-receipt', source: 'routine-start' },
    });
    await setDoc(doc(db, `${SESSION}/secrets/wolf-assignment`), {
      visibleToUids: ['gm1'],
      payload: { type: 'wolf-assignment', roleIds: ['admiral'] },
    });
    await setDoc(doc(db, `${SESSION}/roleBriefs/alice`), {
      type: 'role-brief',
      sessionId: 's1',
      assignmentUid: 'alice',
      visibleToUids: ['alice'],
      roleId: 'admiral',
      roleName: 'Admiral',
      vesselName: 'AEGIS',
      text: 'Coordinate AEGIS.',
      commonRules: 'Keep this private.',
      setupRevision: 1,
    });
    await setDoc(doc(db, `${SESSION}/roleBriefs/bob`), {
      type: 'role-brief',
      sessionId: 's1',
      assignmentUid: 'bob',
      visibleToUids: ['bob'],
      roleId: 'icebreaker-miner',
      roleName: 'Miner',
      vesselName: 'Icebreaker',
      text: 'Mine materials.',
      commonRules: 'Keep this private.',
      setupRevision: 1,
    });
    await setDoc(doc(db, `${SESSION}/loyaltyCensus/current`), {
      type: 'loyalty-census',
      revision: 3,
      entries: [{ uid: 'alice', kind: 'fleet-loyalist', suspicion: 0 }],
    });
    await setDoc(doc(db, `${SESSION}/wolfCultIntelligenceAuthority/current`), {
      type: 'wolf-cult-intelligence-authority',
      sessionId: 's1',
      recipientUid: 'alice',
      revision: 1,
    });
    await setDoc(doc(db, `${SESSION}/wolfCultIntelligence/alice`), {
      type: 'wolf-cult-intelligence',
      sessionId: 's1',
      recipientUid: 'alice',
      visibleToUids: ['alice'],
      revision: 1,
      fortressCoordinate: '4454',
      suppliesCoordinate: '1964',
      agentUid: 'press',
      codeWord: 'NIGHTFALL',
      label: 'WOLF INTEL',
    });
    await setDoc(doc(db, `${SESSION}/wolfCultIntelligence/current`), {
      type: 'wolf-cult-intelligences',
      sessionId: 's1',
      recipientUid: 'alice',
      visibleToUids: ['gm1'],
      revision: 1,
      fortressCoordinate: '4454',
      suppliesCoordinate: '1964',
      agentUid: 'press',
      codeWord: 'NIGHTFALL',
      label: 'WOLF INTEL',
    });
    await setDoc(doc(db, `${SESSION}/damageDraws/draw1`), {
      shipId: 'aegis',
      card: '10♥',
      systemId: 'reactor',
      systemName: 'Reactor',
      recycled: false,
    });
  });
});

const as = (uid: string) => env.authenticatedContext(uid).firestore();

describe('server-only GM access configuration', () => {
  it('denies every client read, listing and write of serverConfig/gmAccess', async () => {
    const digest = { passwordSha256: '6bf3552f42035f58d855c076cc36110a5b817a2f36a6da926697c8e5d7d06632' };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'serverConfig/gmAccess'), digest);
    });

    for (const client of [as('alice'), as('gm1'), env.unauthenticatedContext().firestore()]) {
      await assertFails(getDoc(doc(client, 'serverConfig/gmAccess')));
      await assertFails(getDocs(collection(client, 'serverConfig')));
      await assertFails(setDoc(doc(client, 'serverConfig/gmAccess'), digest));
      await assertFails(updateDoc(doc(client, 'serverConfig/gmAccess'), digest));
      await assertFails(deleteDoc(doc(client, 'serverConfig/gmAccess')));
      await assertFails(setDoc(doc(client, 'serverConfig/other'), digest));
    }
  });
});

describe('Commissar purge private authority boundary', () => {
  it('allows only the live exact captain or Commissar projection and denies raw state/listing', async () => {
    await assertSucceeds(getDoc(doc(as('captain'), `${SESSION}/commissarPurgeAuthority/captain`)));
    await assertSucceeds(getDoc(doc(as('commissar'), `${SESSION}/commissarPurgeAuthority/commissar`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/commissarPurgeAuthority/captain`)));
    await assertFails(getDoc(doc(as('commissar'), `${SESSION}/commissarPurgeAuthority/captain`)));
    await assertFails(getDocs(collection(as('commissar'), `${SESSION}/commissarPurgeAuthority`)));
    await assertFails(getDoc(doc(as('captain'), `${SESSION}/commissarPurgeState/current`)));
    await assertFails(getDoc(doc(as('commissar'), `${SESSION}/commissarPurgeState/current`)));
  });

  it('keeps an eligible absent projection listener authorized through create and later updates', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/new-captain`), {
        uid: 'new-captain', role: 'player', connected: true,
        assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
        replacementRoleId: null,
      });
      await setDoc(doc(db, `${SESSION}/players/new-commissar`), {
        uid: 'new-commissar', role: 'player', connected: true,
        assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: null,
        replacementRoleId: 'commissar',
      });
    });
    const captainAuthority = doc(as('new-captain'), `${SESSION}/commissarPurgeAuthority/new-captain`);
    const commissarAuthority = doc(as('new-commissar'), `${SESSION}/commissarPurgeAuthority/new-commissar`);
    await assertSucceeds(getDoc(captainAuthority));
    await assertSucceeds(getDoc(commissarAuthority));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/commissarPurgeAuthority/new-captain`), {
        type: 'commissar-purge-authority', sessionId: 's1', role: 'captain',
        captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', revision: 1,
        consented: false, usedThisTurn: false,
      });
      await setDoc(doc(db, `${SESSION}/commissarPurgeAuthority/new-commissar`), {
        type: 'commissar-purge-authority', sessionId: 's1', role: 'commissar',
        revision: 1, consents: {}, ledger: {},
      });
      await updateDoc(doc(db, `${SESSION}/commissarPurgeAuthority/new-captain`), {
        consented: true, consentTurn: 1, consentVesselRevision: 0,
      });
      await updateDoc(doc(db, `${SESSION}/commissarPurgeAuthority/new-commissar`), {
        revision: 2, ledger: { icebreaker: { turn: 1, revision: 1 } },
      });
    });
    await assertSucceeds(getDoc(captainAuthority));
    await assertSucceeds(getDoc(commissarAuthority));
  });

  it('revokes the old captain projection after handover without exposing a stale callback', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/players/captain`), {
        connected: false, activeConsoleRoleId: null,
      });
      await setDoc(doc(db, `${SESSION}/players/new-captain`), {
        uid: 'new-captain', role: 'player', connected: true,
        assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
        replacementRoleId: null,
      });
    });
    await assertFails(getDoc(doc(as('captain'), `${SESSION}/commissarPurgeAuthority/captain`)));
    await assertFails(getDoc(doc(as('new-captain'), `${SESSION}/commissarPurgeAuthority/captain`)));
  });
});

describe('role-private brief boundary', () => {
  it('lets a player read only their current assigned brief', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/bob`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/roleBriefs/alice`)));
    await assertFails(getDoc(doc(as('observer'), `${SESSION}/roleBriefs/alice`)));
    await assertFails(getDoc(doc(as('stranger'), `${SESSION}/roleBriefs/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        assignedRoleId: 'icebreaker-miner',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        assignedRoleId: null,
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/alice`)));
  });

  // #670 pins today's behaviour: an own brief that does not exist yet is
  // refused rather than read as absent, so the client must listen again when
  // the assignment arrives. Dealing it never opens another player's brief.
  it('refuses reading your own brief before it exists, and never opens another player\'s brief', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/lobby`), {
        uid: 'lobby', role: 'player', displayName: 'Lobby', seatId: null,
        fleetGroupId: 'fleet-1', connected: true,
      });
      await deleteDoc(doc(db, `${SESSION}/roleBriefs/alice`));
    });
    // Joined in the lobby, before casting: no assignment and no brief.
    await assertFails(getDoc(doc(as('lobby'), `${SESSION}/roleBriefs/lobby`)));
    // Assigned, but the brief document is absent.
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/players/lobby`), { assignedRoleId: 'shepherd-scientist' });
      await setDoc(doc(db, `${SESSION}/roleBriefs/lobby`), {
        type: 'role-brief', sessionId: 's1', assignmentUid: 'lobby', visibleToUids: ['lobby'],
        roleId: 'shepherd-scientist', roleName: 'Scientist', vesselName: 'Shepherd',
        text: 'Study the fleet.', commonRules: 'Keep this private.', setupRevision: 1,
      });
    });
    await assertSucceeds(getDoc(doc(as('lobby'), `${SESSION}/roleBriefs/lobby`)));
    await assertFails(getDoc(doc(as('lobby'), `${SESSION}/roleBriefs/bob`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/roleBriefs/lobby`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/lobby`)));
  });

  it('denies listing and every client write for role briefs', async () => {
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/roleBriefs`)));
    const own = doc(as('alice'), `${SESSION}/roleBriefs/alice`);
    await assertFails(setDoc(own, { type: 'role-brief' }));
    await assertFails(updateDoc(own, { text: 'forged' }));
    await assertFails(deleteDoc(own));
  });

  it('authorizes a replacement brief only through the replacement pointer', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/players/alice`), {
        replacementRoleId: 'wolf-commander',
      });
      await updateDoc(doc(db, `${SESSION}/roleBriefs/alice`), {
        roleId: 'wolf-commander',
      });
      await setDoc(doc(db, `${SESSION}/replacementEligibility/alice`), {
        eligible: true, reason: 'dead', revision: 1,
      });
      await setDoc(doc(db, `${SESSION}/replacementAssignments/assignment-1`), {
        targetUid: 'alice', replacementRoleId: 'wolf-commander', revision: 1,
      });
    });
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/alice`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/replacementEligibility/alice`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/replacementAssignments/assignment-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/replacementEligibility/alice`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/replacementAssignments/forged`), {
      targetUid: 'alice', replacementRoleId: 'admiral',
    }));
  });

  it('denies a historical assigned brief while the former captain awaits a new role', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        assignedRoleId: 'admiral', replacementRoleId: null,
        replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null,
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/roleBriefs/alice`)));
  });

  // #671: claiming the Press seat clears assignedRoleId, and the server records
  // the holder in session.pressHolderUid. The brief startGame deals to that
  // holder must open for them, and for nobody else.
  it('lets only the current Press holder read the press-officer brief dealt to them', async () => {
    const pressBrief = {
      type: 'role-brief', sessionId: 's1', assignmentUid: 'press', visibleToUids: ['press'],
      roleId: 'press-officer', roleName: 'Press Officer', vesselName: 'SNN Press Shuttle',
      text: 'Report the fleet.', commonRules: 'Keep this private.', setupRevision: 1,
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { phase: 'active', pressHolderUid: 'press' });
      await updateDoc(doc(db, `${SESSION}/players/press`), { assignedRoleId: null });
      await setDoc(doc(db, `${SESSION}/players/press2`), {
        uid: 'press2', role: 'player', displayName: 'Second Press', seatId: null,
        fleetGroupId: 'fleet-1', connected: true, activeConsoleRoleId: null,
      });
      await setDoc(doc(db, `${SESSION}/roleBriefs/press`), pressBrief);
    });
    const pressBriefPath = `${SESSION}/roleBriefs/press`;

    // The holder the server recorded reads the brief dealt to them.
    await assertSucceeds(getDoc(doc(as('press'), pressBriefPath)));
    // Nobody else does: another player, the facilitator, an observer, a
    // stranger or a signed-out client.
    await assertFails(getDoc(doc(as('alice'), pressBriefPath)));
    await assertFails(getDoc(doc(as('press2'), pressBriefPath)));
    await assertFails(getDoc(doc(as('gm1'), pressBriefPath)));
    await assertFails(getDoc(doc(as('observer'), pressBriefPath)));
    await assertFails(getDoc(doc(as('stranger'), pressBriefPath)));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), pressBriefPath)));

    // Holding the Press never opens a brief for any other role.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), pressBriefPath), { roleId: 'admiral' });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), pressBriefPath), pressBrief);
    });

    // A holder whose replacement is pending has no current role authority.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/press`), { replacementStatus: 'awaiting-re-role' });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/press`), { replacementStatus: null });
    });
    await assertSucceeds(getDoc(doc(as('press'), pressBriefPath)));

    // A table that turned the Press off has no Press holder.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { pressEnabled: false });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { pressEnabled: deleteField() });
    });

    // A replaced holder: the server now records another player as the Press
    // holder, even while the old player's own record still names the console.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { pressHolderUid: 'press2' });
      await updateDoc(doc(db, `${SESSION}/players/press2`), { activeConsoleRoleId: 'press-officer' });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));
    await assertFails(getDoc(doc(as('press2'), pressBriefPath)));

    // A released holder: the console and the server's holder record are cleared.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { pressHolderUid: null });
      await updateDoc(doc(db, `${SESSION}/players/press`), { activeConsoleRoleId: null });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));

    // The server's holder record alone is not enough without the Press console.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { pressHolderUid: 'press' });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));

    // Nor is the console without the server's holder record.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { pressHolderUid: deleteField() });
      await updateDoc(doc(db, `${SESSION}/players/press`), { activeConsoleRoleId: 'press-officer' });
    });
    await assertFails(getDoc(doc(as('press'), pressBriefPath)));
  });

  // #671 S2: a Press claimed after the start is dealt its brief by the claim
  // callable. The Press holder, or anyone else, still cannot deal one, change
  // one or award themselves a loyalty from the client.
  it('denies every client write of a Press brief or a Press loyalty, by the holder or anyone else', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { phase: 'active', pressHolderUid: 'press' });
    });
    const pressBrief = {
      type: 'role-brief', sessionId: 's1', assignmentUid: 'press', visibleToUids: ['press'],
      roleId: 'press-officer', roleName: 'Press Officer', vesselName: 'SNN Press Shuttle',
      text: 'Report the fleet.', commonRules: 'Keep this private.', setupRevision: 1,
    };
    for (const actor of ['press', 'alice', 'gm1']) {
      await assertFails(setDoc(doc(as(actor), `${SESSION}/roleBriefs/press`), pressBrief));
      await assertFails(setDoc(doc(as(actor), `${SESSION}/secrets/loyalty-press`), {
        visibleToUids: ['press'], payload: { type: 'loyalty', kind: 'loyal' },
      }));
    }
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/roleBriefs/press`), pressBrief);
    });
    await assertFails(updateDoc(doc(as('press'), `${SESSION}/roleBriefs/press`), { roleId: 'admiral' }));
    await assertFails(deleteDoc(doc(as('press'), `${SESSION}/roleBriefs/press`)));
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), `${SESSION}/roleBriefs/press`), pressBrief));
  });

  it('keeps historical loyalty documents stored but denies every pending-holder private projection', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/players/alice`), {
        assignedRoleId: 'admiral', replacementRoleId: null,
        replacementStatus: 'awaiting-re-role', activeConsoleRoleId: null, seatId: null,
      });
      await setDoc(doc(db, `${SESSION}/secrets/loyalty-alice`), {
        visibleToUids: ['alice'],
        payload: { type: 'loyalty', kind: 'intelligence-agent', suspicion: 6 },
      });
      await setDoc(doc(db, `${SESSION}/intelligenceInvestigations/alice`), {
        type: 'intelligence-investigation', sessionId: 's1',
        investigatorUid: 'alice', visibleToUids: ['alice'], requestId: 'investigate-awaiting',
        cycle: 2, revision: 1, targetUid: 'press', targetDisplayName: 'Press Officer',
        reportedWolf: false,
      });
      await setDoc(doc(db, `${SESSION}/arbourVisionAuthority/current`), {
        type: 'arbour-vision-authority', sessionId: 's1', recipientUid: 'alice', revision: 1,
      });
      await setDoc(doc(db, `${SESSION}/arbourVisions/alice`), {
        type: 'arbour-vision', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['alice'], revision: 1, kind: 'danger', text: 'Stored vision',
        label: 'FACILITATOR CALL',
      });
    });

    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/loyalty-alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/loyalty-alice-friend`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/intelligenceInvestigations/alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/wolfCultIntelligence/alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/secrets/sec1`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      expect((await getDoc(doc(ctx.firestore(), `${SESSION}/secrets/loyalty-alice`))).exists()).toBe(true);
    });
  });
});

describe('private projection listener bootstrap', () => {
  it('permits exact GM and entitled-holder reads before server projection creation, then reads the created documents', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, `${SESSION}/arbourVisions/current`));
      await deleteDoc(doc(db, `${SESSION}/arbourVisions/alice`));
      await setDoc(doc(db, `${SESSION}/arbourVisionAuthority/current`), {
        type: 'arbour-vision-authority', sessionId: 's1',
        recipientUid: 'alice', revision: 8,
      });
      await deleteDoc(doc(db, `${SESSION}/wolfCultIntelligence/current`));
      await deleteDoc(doc(db, `${SESSION}/wolfCultIntelligence/alice`));
      await setDoc(doc(db, `${SESSION}/wolfCultIntelligenceAuthority/current`), {
        type: 'wolf-cult-intelligence-authority', sessionId: 's1',
        recipientUid: 'alice', revision: 8,
      });
    });
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/arbourVisions/current`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/arbourVisions/alice`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/wolfCultIntelligence/current`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/wolfCultIntelligence/alice`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/wolfCultIntelligence/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/arbourVisions/current`), {
        type: 'arbour-visions', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['gm1'], revision: 1, kind: 'danger', text: 'Created',
        label: 'FACILITATOR CALL',
      });
      await setDoc(doc(db, `${SESSION}/arbourVisions/alice`), {
        type: 'arbour-vision', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['alice'], revision: 1, kind: 'danger', text: 'Created',
        label: 'FACILITATOR CALL',
      });
      await setDoc(doc(db, `${SESSION}/wolfCultIntelligence/current`), {
        type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['gm1'], revision: 1, fortressCoordinate: '4454',
        suppliesCoordinate: '1964', agentUid: 'press', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
      });
      await setDoc(doc(db, `${SESSION}/wolfCultIntelligence/alice`), {
        type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['alice'], revision: 1, fortressCoordinate: '4454',
        suppliesCoordinate: '1964', agentUid: 'press', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
      });
    });
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/arbourVisions/current`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/wolfCultIntelligence/current`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/wolfCultIntelligence/alice`)));
  });

  it('permits a canonical legacy holder while authority is absent, then requires the backfilled pointer', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/secrets/loyalty-alice`), {
        visibleToUids: ['alice'],
        payload: { type: 'loyalty', kind: 'universal-arbour', suspicion: 10 },
      });
      await deleteDoc(doc(db, `${SESSION}/arbourVisionAuthority/current`));
      await deleteDoc(doc(db, `${SESSION}/arbourVisions/alice`));

      await setDoc(doc(db, `${SESSION}/players/cult`), {
        uid: 'cult', role: 'player', connected: true, fleetGroupId: 'fleet-1',
      });
      await setDoc(doc(db, `${SESSION}/secrets/loyalty-cult`), {
        visibleToUids: ['cult'],
        payload: { type: 'loyalty', kind: 'wolf-cult', suspicion: 6 },
      });
      await deleteDoc(doc(db, `${SESSION}/wolfCultIntelligenceAuthority/current`));
      await deleteDoc(doc(db, `${SESSION}/wolfCultIntelligence/cult`));
    });

    // The exact current holders may subscribe before the first server
    // projection exists; unrelated members remain denied and no collection
    // listing is introduced by this compatibility path.
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/arbourVisions/alice`)));
    await assertSucceeds(getDoc(doc(as('cult'), `${SESSION}/wolfCultIntelligence/cult`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/wolfCultIntelligence/cult`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/arbourVisions`)));

    // A former holder cannot keep reading a stale server projection merely
    // because the authority pointer has not yet been backfilled.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/secrets/loyalty-alice`), {
        'payload.kind': 'fleet-loyalist',
      });
      await updateDoc(doc(db, `${SESSION}/secrets/loyalty-cult`), {
        'payload.kind': 'wolf-agent',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertFails(getDoc(doc(as('cult'), `${SESSION}/wolfCultIntelligence/cult`)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/secrets/loyalty-alice`), {
        'payload.kind': 'universal-arbour',
      });
      await updateDoc(doc(db, `${SESSION}/secrets/loyalty-cult`), {
        'payload.kind': 'wolf-cult',
      });
    });

    // A legacy holder may bootstrap an absent projection, but an existing
    // document must still carry the complete private projection tuple. Test
    // each tuple field while the authority pointer is absent.
    const malformedProjections = [
      { arbour: { type: 'wrong-type' }, wolf: { type: 'wrong-type' } },
      { arbour: { sessionId: 'other-session' }, wolf: { sessionId: 'other-session' } },
      { arbour: { recipientUid: 'press' }, wolf: { recipientUid: 'press' } },
      { arbour: { visibleToUids: ['alice', 'press'] }, wolf: { visibleToUids: ['cult', 'press'] } },
    ];
    for (const malformed of malformedProjections) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, `${SESSION}/arbourVisions/alice`), {
          type: 'arbour-vision', sessionId: 's1', recipientUid: 'alice',
          visibleToUids: ['alice'], ...malformed.arbour,
        });
        await setDoc(doc(db, `${SESSION}/wolfCultIntelligence/cult`), {
          type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'cult',
          visibleToUids: ['cult'], ...malformed.wolf,
        });
      });
      await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
      await assertFails(getDoc(doc(as('cult'), `${SESSION}/wolfCultIntelligence/cult`)));
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await deleteDoc(doc(db, `${SESSION}/arbourVisions/alice`));
        await deleteDoc(doc(db, `${SESSION}/wolfCultIntelligence/cult`));
      });
    }

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/arbourVisionAuthority/current`), {
        type: 'arbour-vision-authority', sessionId: 's1', recipientUid: 'alice', revision: 9,
      });
      await setDoc(doc(db, `${SESSION}/wolfCultIntelligenceAuthority/current`), {
        type: 'wolf-cult-intelligence-authority', sessionId: 's1', recipientUid: 'cult', revision: 9,
      });
    });

    // The authority pointer does not relax the existing-document shape: its
    // recipient and type must agree with the private projection as well.
    for (const malformed of malformedProjections) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, `${SESSION}/arbourVisions/alice`), {
          type: 'arbour-vision', sessionId: 's1', recipientUid: 'alice',
          visibleToUids: ['alice'], ...malformed.arbour,
        });
        await setDoc(doc(db, `${SESSION}/wolfCultIntelligence/cult`), {
          type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'cult',
          visibleToUids: ['cult'], ...malformed.wolf,
        });
      });
      await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
      await assertFails(getDoc(doc(as('cult'), `${SESSION}/wolfCultIntelligence/cult`)));
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await deleteDoc(doc(db, `${SESSION}/arbourVisions/alice`));
        await deleteDoc(doc(db, `${SESSION}/wolfCultIntelligence/cult`));
      });
    }

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/arbourVisions/alice`), {
        type: 'arbour-vision', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['alice'], revision: 1, kind: 'danger', text: 'Created', label: 'FACILITATOR CALL',
      });
    });
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertSucceeds(getDoc(doc(as('cult'), `${SESSION}/wolfCultIntelligence/cult`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/arbourVisionAuthority/current`), { recipientUid: null });
      await updateDoc(doc(ctx.firestore(), `${SESSION}/wolfCultIntelligenceAuthority/current`), { recipientUid: null });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    await assertFails(getDoc(doc(as('cult'), `${SESSION}/wolfCultIntelligence/cult`)));
  });
});

describe('Universal Arbour vision boundary', () => {
  it('allows only the current Arbour holder and connected GMs to read their respective projections', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/secrets/loyalty-alice`), {
        visibleToUids: ['alice'],
        payload: { type: 'loyalty', kind: 'universal-arbour', suspicion: 10 },
      });
      await setDoc(doc(db, `${SESSION}/arbourVisions/alice`), {
        type: 'arbour-vision', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['alice'], revision: 1, kind: 'danger',
        text: 'There is danger at the outer relay.', label: 'FACILITATOR CALL',
      });
      await setDoc(doc(db, `${SESSION}/arbourVisions/current`), {
        type: 'arbour-visions', sessionId: 's1', recipientUid: 'alice',
        visibleToUids: ['gm1'], revision: 1, kind: 'danger',
        text: 'There is danger at the outer relay.', label: 'FACILITATOR CALL',
      });
      await setDoc(doc(db, `${SESSION}/arbourVisionAuthority/current`), {
        type: 'arbour-vision-authority', sessionId: 's1', recipientUid: 'alice', revision: 4,
      });
    });

    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
    for (const uid of ['gm1', 'observer', 'stranger']) {
      await assertFails(getDoc(doc(as(uid), `${SESSION}/arbourVisions/alice`)));
    }
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/arbourVisions/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisionAuthority/current`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/arbourVisions`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`), { text: 'forged' }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/secrets/loyalty-alice`), {
        'payload.kind': 'fleet-loyalist',
      });
      await updateDoc(doc(ctx.firestore(), `${SESSION}/arbourVisionAuthority/current`), {
        recipientUid: null, revision: 5,
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/arbourVisions/alice`)));
  });
});

describe('Intelligence Agent investigation boundary', () => {
  it('exposes only the current holder projection and keeps truth records server-only', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/secrets/loyalty-alice`), {
        visibleToUids: ['alice'],
        payload: { type: 'loyalty', kind: 'intelligence-agent', suspicion: 6 },
      });
      await setDoc(doc(db, `${SESSION}/intelligenceInvestigations/alice`), {
        type: 'intelligence-investigation', sessionId: 's1',
        investigatorUid: 'alice', visibleToUids: ['alice'], requestId: 'investigate-1',
        cycle: 2, revision: 1, targetUid: 'press', targetDisplayName: 'Press Officer',
        reportedWolf: false,
      });
      await setDoc(doc(db, `${SESSION}/intelligenceInvestigationAudits/investigate-1`), {
        type: 'intelligence-investigation-audit', sessionId: 's1',
        investigatorUid: 'alice', targetUid: 'press', actualWolf: true,
        reportedWolf: false, accurate: false, accuracyRoll: 5,
      });
    });

    const holder = doc(as('alice'), `${SESSION}/intelligenceInvestigations/alice`);
    await assertSucceeds(getDoc(holder));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/intelligenceInvestigations/alice`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/intelligenceInvestigations/alice`)));
    await assertFails(getDoc(doc(as('observer'), `${SESSION}/intelligenceInvestigations/alice`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/intelligenceInvestigations`)));
    await assertFails(setDoc(holder, { reportedWolf: true }));

    for (const uid of ['alice', 'press', 'gm1']) {
      await assertFails(getDoc(doc(
        as(uid), `${SESSION}/intelligenceInvestigationAudits/investigate-1`,
      )));
      await assertFails(getDocs(collection(
        as(uid), `${SESSION}/intelligenceInvestigationAudits`,
      )));
    }

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/secrets/loyalty-alice`), {
        payload: { type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 },
      });
    });
    await assertFails(getDoc(holder));
  });

  it('permits an empty exact-holder listener before the first investigation', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/secrets/loyalty-alice`), {
        visibleToUids: ['alice'],
        payload: { type: 'loyalty', kind: 'intelligence-agent', suspicion: 6 },
      });
    });
    await assertSucceeds(getDoc(doc(
      as('alice'), `${SESSION}/intelligenceInvestigations/alice`,
    )));
  });
});

describe('facilitator rule-call boundary', () => {
  it('keeps GM history private and exposes only an exact selected-player projection', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/facilitatorRuleCalls/gm-current`), {
        type: 'facilitator-rule-call', sessionId: 's1', callId: 'call-1', revision: 1,
        ambiguity: 'Question', source: 'Reference', decision: 'Decision',
        audience: 'selected-player', recipientUid: 'alice', actorUid: 'gm1',
        label: 'FACILITATOR RULE CALL',
      });
      await setDoc(doc(db, `${SESSION}/facilitatorRuleCalls/history-call-1`), {
        type: 'facilitator-rule-call', sessionId: 's1', callId: 'call-1', revision: 1,
        ambiguity: 'Question', source: 'Reference', decision: 'Decision',
        audience: 'selected-player', recipientUid: 'alice', actorUid: 'gm1',
        label: 'FACILITATOR RULE CALL',
      });
      await setDoc(doc(db, `${SESSION}/facilitatorRuleCalls/audit-call-1`), {
        type: 'facilitator-rule-call-audit', sessionId: 's1', callId: 'call-1', actorUid: 'gm1',
      });
      await setDoc(doc(db, `${SESSION}/facilitatorRuleCalls/recipient-alice`), {
        type: 'facilitator-rule-call', sessionId: 's1', callId: 'call-1', revision: 1,
        ambiguity: 'Question', source: 'Reference', decision: 'Decision',
        audience: 'selected-player', recipientUid: 'alice', visibleToUids: ['alice'],
        label: 'FACILITATOR RULE CALL',
      });
    });

    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/facilitatorRuleCalls/gm-current`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/facilitatorRuleCalls/history-call-1`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/facilitatorRuleCalls/audit-call-1`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/recipient-alice`)));
    await assertSucceeds(getDoc(doc(as('press'), `${SESSION}/facilitatorRuleCalls/recipient-press`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/recipient-press`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/recipient-missing`)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/facilitatorRuleCalls/recipient-alice`), {
        actorUid: 'gm1',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/recipient-alice`)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/facilitatorRuleCalls/recipient-alice`), {
        type: 'facilitator-rule-call', sessionId: 's1', callId: 'call-1', revision: 0,
        ambiguity: 'Question', source: 'Reference', decision: 'Decision',
        audience: 'selected-player', recipientUid: 'alice', visibleToUids: ['alice'],
        label: 'FACILITATOR RULE CALL',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/recipient-alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/gm-current`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/facilitatorRuleCalls/recipient-alice`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/facilitatorRuleCalls`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/facilitatorRuleCalls/recipient-alice`), {
      type: 'facilitator-rule-call', sessionId: 's1', audience: 'selected-player', recipientUid: 'alice',
    }));
  });
});

describe('standardized action audit boundary', () => {
  it('lets facilitators query metadata records while denying players and client writes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/actionAudits/mine-1`), {
        schemaVersion: 1, sessionId: 's1', actorUid: 'captain', actorRoleId: 'icebreaker-miner',
        action: 'highwall-mining', phase: 'active', requestId: 'mine-1', revision: 1,
        outcome: 'committed', resolutionSource: 'server-random',
        redactionPolicy: 'action-audit-metadata-only-v1', createdAt: 'server-time',
      });
    });

    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/actionAudits`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/actionAudits/mine-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/actionAudits/mine-1`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/actionAudits`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/actionAudits/mine-1`)));
    await assertFails(getDoc(doc(as('observer'), `${SESSION}/actionAudits/mine-1`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/actionAudits/forged`), {
      schemaVersion: 1, sessionId: 's1', action: 'forged', outcome: 'committed',
    }));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/actionAudits/forged`), {
      schemaVersion: 1, sessionId: 's1', action: 'forged', outcome: 'committed',
    }));
  });

  it('lets facilitators query automatic-procedure choices and results while players, Press and observers cannot', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/actionAuditDetails/repair-1`), {
        schemaVersion: 1, sessionId: 's1', actorUid: 'alice', action: 'blacksmith-repair',
        requestId: 'repair-1', revision: 2, resolutionSource: 'server-rules', audience: 'facilitator',
        choice: { expectedHostShipId: 'aegis', systemIds: ['reactor'] },
        result: { status: 'committed', systemIds: ['reactor'], materialsRemaining: 1, repairRevision: 2 },
        redactionPolicy: 'action-audit-gm-detail-v1', createdAt: 'server-time',
      });
    });

    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/actionAuditDetails/repair-1`)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/actionAuditDetails`)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), `${SESSION}/actionAuditDetails/repair-1`)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/actionAuditDetails`)));
    }
    for (const uid of ['gm1', 'alice']) {
      await assertFails(setDoc(doc(as(uid), `${SESSION}/actionAuditDetails/forged`), {
        schemaVersion: 1, sessionId: 's1', action: 'blacksmith-repair', choice: {}, result: {},
      }));
    }
  });
});

describe('crisis state boundary', () => {
  it('allows members to read only the public current report and forbids direct publication', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/crisisReports/current`), {
        sessionId: 's1', crisisId: 'vessel', state: 'delivered', revision: 2, title: 'Report', body: 'Public facts',
      });
    });
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/crisisReports/current`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/crisisReports/current`)));
    await assertFails(getDoc(doc(as('outsider'), `${SESSION}/crisisReports/current`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/crisisReports`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/crisisReports/current`), { body: 'Forged' }));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/crisisReports/current`), { body: 'Forged' }));
  });

  it('allows members to read the admitted Voyage projection while keeping admission audit GM-only', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/voyage33Admission/current`), {
        type: 'voyage-admission', sessionId: 's1', id: 'voyage-33-0', status: 'admitted',
        crisisId: 'approach-1', crisisRevision: 3, population: 40000, unrest: 0,
        hostShipId: null,
        commitments: { requiresHostDocking: true, hostProvidesResources: true, maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1 },
      });
      await setDoc(doc(db, `${SESSION}/voyage33Admission/current/audit/admit-1`), {
        type: 'voyage-admission', actorUid: 'gm1', requestId: 'admit-1',
      });
    });
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/voyage33Admission/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/voyage33Admission/current`)));
    await assertFails(getDoc(doc(as('outsider'), `${SESSION}/voyage33Admission/current`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/voyage33Admission/current/audit/admit-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/voyage33Admission/current/audit/admit-1`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/voyage33Admission`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/voyage33Admission/current`), { forged: true }));
  });

  it('keeps Voyage 33-0 arrival activation and audit metadata GM-only', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/voyage33Arrival/current`), {
        type: 'voyage-arrival-activation', sessionId: 's1', vesselId: 'voyage-33-0',
        crisisId: 'approach-1', crisisRevision: 3, admissionRequestId: 'admit-1',
        motivatedRoleIds: ['refinery-124-captain'], actorUid: 'gm1', instanceId: 'gm-1',
      });
      await setDoc(doc(db, `${SESSION}/voyage33Arrival/current/audit/admit-1`), {
        type: 'voyage-arrival-activation', action: 'activate', actorUid: 'gm1', requestId: 'admit-1',
      });
    });
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/voyage33Arrival/current`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/voyage33Arrival/current/audit/admit-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/voyage33Arrival/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/voyage33Arrival/current/audit/admit-1`)));
    await assertFails(getDoc(doc(as('outsider'), `${SESSION}/voyage33Arrival/current`)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/voyage33Arrival`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/voyage33Arrival/current`), { forged: true }));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/voyage33Arrival/current`), { forged: true }));
  });

  it('keeps the durable crisis projection and audit private to connected GMs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/crisisState/current`), {
        type: 'crisis-state', sessionId: 's1', crisisId: 'approaching-vessel',
        state: 'debated', revision: 3, title: 'Approaching vessel', details: 'Private notes',
      });
      await setDoc(doc(db, `${SESSION}/crisisState/current/audit/revision-3`), {
        type: 'crisis-state', state: 'debated', revision: 3,
      });
    });
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/crisisState/current`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/crisisState/current/audit/revision-3`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/crisisState/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/crisisState/current/audit/revision-3`)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/crisisState`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/crisisState/current`), { forged: true }));
  });

  it('keeps Zealotry responses and their audit history private to connected GMs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const fields = {
        type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-1',
        state: 'debated', crisisRevision: 3, revision: 1,
        actions: ['pressure', 'investigate'], rationale: 'Private rationale',
        loyaltyCensusRevision: 4,
      };
      await setDoc(doc(db, `${SESSION}/zealotryResponses/current`), fields);
      await setDoc(doc(db, `${SESSION}/zealotryResponses/history-response-1`), fields);
      await setDoc(doc(db, `${SESSION}/zealotryResponses/audit-response-1`), fields);
    });
    for (const documentId of ['current', 'history-response-1', 'audit-response-1']) {
      await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/zealotryResponses/${documentId}`)));
      await assertFails(getDoc(doc(as('alice'), `${SESSION}/zealotryResponses/${documentId}`)));
      await assertFails(getDoc(doc(as('observer'), `${SESSION}/zealotryResponses/${documentId}`)));
      await assertFails(setDoc(doc(as('gm1'), `${SESSION}/zealotryResponses/${documentId}`), { forged: true }));
    }
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/zealotryResponses`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/zealotryResponses/current`), { forged: true }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/zealotryResponses/current`)));
  });

  it('keeps Civil Unrest resolution current, history, and audit private to connected GMs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const fields = {
        type: 'civil-unrest-resolution', sessionId: 's1', crisisId: 'unrest-1',
        state: 'debated', crisisRevision: 3, revision: 1,
        presidentResponse: 'Facilitator-recorded response', consequence: 'Facilitator-recorded consequence',
        rationale: 'GM-only rationale', recordedBy: 'facilitator', actorUid: 'gm1', instanceId: 'gm-instance',
        grievanceRevisions: [
          { shipId: 'dione', revision: null }, { shipId: 'icebreaker', revision: 1 },
          { shipId: 'shepherd', revision: null }, { shipId: 'quellon', revision: null }, { shipId: 'refinery-124', revision: null },
        ],
      };
      await setDoc(doc(db, `${SESSION}/civilUnrestResolutions/current`), fields);
      await setDoc(doc(db, `${SESSION}/civilUnrestResolutions/history-resolution-1`), fields);
      await setDoc(doc(db, `${SESSION}/civilUnrestResolutions/audit-resolution-1`), fields);
    });
    for (const documentId of ['current', 'history-resolution-1', 'audit-resolution-1']) {
      await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/civilUnrestResolutions/${documentId}`)));
      await assertFails(getDoc(doc(as('alice'), `${SESSION}/civilUnrestResolutions/${documentId}`)));
      await assertFails(getDoc(doc(as('press'), `${SESSION}/civilUnrestResolutions/${documentId}`)));
      await assertFails(setDoc(doc(as('gm1'), `${SESSION}/civilUnrestResolutions/${documentId}`), { forged: true }));
    }
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/civilUnrestResolutions`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/civilUnrestResolutions/current`), { forged: true }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/civilUnrestResolutions/current`)));
  });

  it('keeps private grievances to the live team, publishes public text to members, and revokes stale team reads', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), {
        activeVesselIds: ['icebreaker'],
      });
      await setDoc(doc(db, `${SESSION}/crisisState/current`), {
        type: 'crisis-state', sessionId: 's1', crisisId: 'civil-unrest', crisisKind: 'civil-unrest',
        state: 'delivered', revision: 4, title: 'Civil unrest', details: 'GM notes',
      });
      await setDoc(doc(db, `${SESSION}/civilUnrestGrievances/icebreaker`), {
        type: 'civil-unrest-grievance', sessionId: 's1', crisisId: 'civil-unrest', shipId: 'icebreaker',
        visibility: 'private', text: 'Private team concern', revision: 1, crisisRevision: 4,
      });
      await setDoc(doc(db, `${SESSION}/civilUnrestGrievances/icebreaker/audit/request-1`), {
        type: 'civil-unrest-grievance', actorUid: 'captain', text: 'Private team concern', revision: 1,
      });
      await setDoc(doc(db, `${SESSION}/civilUnrestPublic/current`), {
        type: 'civil-unrest-public', sessionId: 's1', crisisId: 'civil-unrest', state: 'delivered',
        revision: 4, grievances: [{ shipId: 'icebreaker', text: 'Public concern', revision: 1 }],
      });
    });
    await assertSucceeds(getDoc(doc(as('captain'), `${SESSION}/civilUnrestGrievances/icebreaker`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/civilUnrestGrievances/icebreaker`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/civilUnrestPublic/current`)));
    await assertSucceeds(getDoc(doc(as('press'), `${SESSION}/civilUnrestPublic/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/civilUnrestGrievances/icebreaker`)));
    await assertFails(getDoc(doc(as('captain'), `${SESSION}/civilUnrestGrievances/icebreaker/audit/request-1`)));
    await assertFails(getDocs(collection(as('captain'), `${SESSION}/civilUnrestGrievances`)));
    await assertFails(setDoc(doc(as('captain'), `${SESSION}/civilUnrestGrievances/icebreaker`), { forged: true }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/captain`), {
        replacementRoleId: null, replacementStatus: 'awaiting-re-role',
        activeConsoleRoleId: null, seatId: null,
      });
    });
    await assertFails(getDoc(doc(as('captain'), `${SESSION}/civilUnrestGrievances/icebreaker`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/captain`), {
        assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain',
      });
    });
    await assertFails(getDoc(doc(as('captain'), `${SESSION}/civilUnrestGrievances/icebreaker`)));
  });
});

describe('Hummingbird harvest boundary', () => {
  it('keeps pending dice private to the active Quellon Explorer and denies client writes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/players/alice`), {
        activeConsoleRoleId: 'quellon-explorer',
      });
      await setDoc(doc(db, `${SESSION}/hummingbirdHarvests/alice`), {
        sessionId: 's1', ownerUid: 'alice', turn: 1, hostShipId: 'quellon', revision: 1,
        status: 'pending', rolls: [2, 5], requestId: 'roll-1', createdAt: '2026-09-12T00:00:00.000Z',
      });
      await setDoc(doc(db, `${SESSION}/hummingbirdHarvestRequests/roll-1`), {
        actorUid: 'alice', reply: { status: 'committed' },
      });
    });

    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/hummingbirdHarvests/alice`)));
    for (const uid of ['gm1', 'observer', 'stranger']) {
      await assertFails(getDoc(doc(as(uid), `${SESSION}/hummingbirdHarvests/alice`)));
    }
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/hummingbirdHarvests`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/hummingbirdHarvests/alice`), { forged: true }));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/hummingbirdHarvestRequests/roll-1`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        activeConsoleRoleId: 'admiral',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/hummingbirdHarvests/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        activeConsoleRoleId: 'quellon-explorer', replacementRoleId: 'wolf-commander',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/hummingbirdHarvests/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        activeConsoleRoleId: 'quellon-explorer', replacementRoleId: null,
        replacementStatus: 'awaiting-re-role',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/hummingbirdHarvests/alice`)));
  });
});

describe('session header', () => {
  it('denies chart selection and chart-lock writes from player and GM clients', async () => {
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), SESSION), { chartId: 'C', chartSelectionLocked: true }));
      await assertFails(updateDoc(doc(as(uid), SESSION), { chartSelectionLocked: false }));
    }
  });

  it('keeps PDF Escort Wing state protected while the filtered reader supplies member views', async () => {
    const memberView = {
      type: 'pdf-escort-fighter-wing-view', revision: 1, cycle: 1,
      capacity: 4, fighters: 4, launched: true,
      mediumResolved: false, mediumActionCount: 0,
      shortResolved: false, shortRollCount: 0, losses: 0,
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { pdfEscortWing: memberView });
      await setDoc(doc(ctx.firestore(), `${SESSION}/serverState/pdfEscortWing`), {
        type: 'pdf-escort-fighter-wing-state', attackId: 'wolf-attack-private',
        attackCycle: 1, fighters: 4, mission: { eligible: true, bonuses: { salvage: 1 } },
      });
    });

    await assertFails(getDoc(doc(as('alice'), SESSION)));
    const sessionView = await assertSucceeds(getDoc(doc(as('gm1'), SESSION)));
    expect(sessionView.data()?.pdfEscortWing).toEqual(memberView);
    for (const uid of ['alice', 'gm1']) {
      const hidden = doc(as(uid), `${SESSION}/serverState/pdfEscortWing`);
      await assertFails(getDoc(hidden));
      await assertFails(setDoc(hidden, { launched: true }));
      await assertFails(updateDoc(hidden, { launched: true }));
    }
  });

  // #645 R2-N1 and R2-S2: an ended role (the Wolf Commander, or dead and awaiting a re-role) no longer
  // serves a part, so the rules withhold its candidates: a projection that names any is unreadable,
  // while the projection the server publishes to them, which omits candidates, stays readable.
  it.each([
    ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('withholds the New Eden candidates from a member who is %s', async (_state, fields) => {
    const own = doc(as('alice'), `${SESSION}/playerDiscoveries/alice`);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { phase: 'active', chartSelectionLocked: true });
      await updateDoc(doc(db, `${SESSION}/players/alice`), { ...fields, activeConsoleRoleId: null, seatId: null });
      await setDoc(doc(db, `${SESSION}/playerDiscoveries/alice`), {
        groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], knownCoordinates: ['0000'], navigationLogs: [],
        pursuitDistance: 0, pursuitValue: 3, candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }], revision: 3,
      });
    });
    await assertFails(getDoc(own));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/playerDiscoveries/alice`), { candidateReveals: deleteField() });
    });
    expect((await assertSucceeds(getDoc(own))).data()).toMatchObject({ groupId: 'fleet-1', pursuitValue: 3 });
  });

  // #645 R2-S2: the rules mirror the server's `hasEndedRole` from the replacement catalog. A
  // replacement role with a vessel serves its part and reads its candidates; one with no vessel
  // (today the Wolf Commander) does not. A roleless member of a whole fleet keeps them (#654).
  it.each([
    ...REPLACEMENT_ROLE_CATALOG.map(role => [`holding the ${role.id} replacement role`,
      { replacementRoleId: role.id }, role.vesselId !== undefined] as const),
    ['roleless in a whole fleet', { assignedRoleId: null, replacementRoleId: null }, true] as const,
  ])('lets a member %s read candidates only while serving a part', async (_state, fields, serves) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { phase: 'active', chartSelectionLocked: true });
      await updateDoc(doc(db, `${SESSION}/players/alice`), { ...fields, replacementStatus: null });
      await setDoc(doc(db, `${SESSION}/playerDiscoveries/alice`), {
        groupId: 'fleet-1', knownCoordinates: ['0000'], navigationLogs: [],
        candidateReveals: [{ code: 'O', title: 'Deep Nebula' }], revision: 2,
      });
    });
    const read = getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`));
    await (serves ? assertSucceeds(read) : assertFails(read));
  });

  // #645 S4, characterization (base-versus-fixed): the rules already read these malformed or unknown
  // replacement roles as ended, so these pass on the fixed rules and were never red. They kill the
  // review mutants that survived round 1: an unknown role must not serve, so the list stays an
  // allowlist rather than a Wolf Commander denylist (R3), and a role that is present but not a string
  // reads as ended (R5).
  it.each([
    ['an unknown replacement role', { replacementRoleId: 'retired-role' }],
    ['a numeric replacementRoleId', { replacementRoleId: 7 }],
    ['a map replacementRoleId', { replacementRoleId: { id: 'doctor' } }],
  ])('withholds candidates from a member holding %s (characterization)', async (_state, fields) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { phase: 'active', chartSelectionLocked: true });
      await updateDoc(doc(db, `${SESSION}/players/alice`), { ...fields, replacementStatus: null });
      await setDoc(doc(db, `${SESSION}/playerDiscoveries/alice`), {
        groupId: 'fleet-1', knownCoordinates: ['0000'], navigationLogs: [],
        candidateReveals: [{ code: 'O', title: 'Deep Nebula' }], revision: 2,
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`)));
  });

  it('isolates player discovery projection reads and reserves organiser lookup for GMs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/playerDiscoveries/alice`), {
        groupId: 'fleet-1', shipId: 'aegis', knownCoordinates: ['0000'], navigationLogs: [],
        pursuitValue: 2, revision: 1,
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/playerDiscoveries/press`), {
        groupId: 'fleet-2', shipId: 'dione', knownCoordinates: ['0000'], navigationLogs: [],
        pursuitValue: 7, revision: 1,
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/gmDiscovery/current`), {
        knownSystems: { 'system-01': '0000' }, organiserSites: { '0000': { code: 'START' } },
        pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
        shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2' },
        candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z' },
        revision: 1,
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/serverState/navigation`), {
        pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 }, revision: 1,
      });
    });

    const aliceProjection = await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`)));
    expect(aliceProjection.data()).toMatchObject({ groupId: 'fleet-1', pursuitValue: 2 });
    expect(aliceProjection.data()).not.toHaveProperty('pursuitGroups');
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/press`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/playerDiscoveries`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`), { groupId: 'fleet-2' }));
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`), { groupId: 'fleet-2' }));

    const gmProjection = await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/gmDiscovery/current`)));
    expect(gmProjection.data()).toMatchObject({
      pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
      shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2' },
      candidatePlanCheckpoint: { cycle: 6, planExists: true },
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/gmDiscovery/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/serverState/navigation`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/serverState/navigation`)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/gmDiscovery`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/gmDiscovery/current`), { revision: 2 }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/gmDiscovery/current`)));
  });

  it('blocks ordinary members from a legacy public Voyage coordinate while preserving GM cleanup access', async () => {
    const legacyMovement = {
      id: 'voyage-33-0', coordinate: '1413', revision: 7,
      jumpState: { lastJumpTurn: 2, emergencyJumpUsed: false },
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/players/crossFleet`), {
        uid: 'crossFleet', role: 'player', displayName: 'Other fleet', fleetGroupId: 'fleet-2', connected: true,
      });
      await updateDoc(doc(ctx.firestore(), SESSION), { voyage33Movement: legacyMovement });
      await setDoc(doc(ctx.firestore(), `${SESSION}/serverState/voyage33Movement`), {
        movementState: legacyMovement,
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/gmDiscovery/current`), {
        voyage33Movement: legacyMovement,
      });
    });

    await assertFails(getDoc(doc(as('alice'), SESSION)));
    await assertFails(getDoc(doc(as('crossFleet'), SESSION)));
    await assertFails(getDocs(collection(as('alice'), 'sessions')));
    await assertFails(getDocs(collection(as('gm1'), 'sessions')));
    const gmHeader = await assertSucceeds(getDoc(doc(as('gm1'), SESSION)));
    expect(gmHeader.data()?.voyage33Movement).toEqual(legacyMovement);
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/serverState/voyage33Movement`)));
    await assertFails(getDoc(doc(as('crossFleet'), `${SESSION}/serverState/voyage33Movement`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/serverState/voyage33Movement`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/gmDiscovery/current`)));
    await assertFails(getDoc(doc(as('crossFleet'), `${SESSION}/gmDiscovery/current`)));
    expect((await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/gmDiscovery/current`))))
      .data()?.voyage33Movement).toEqual(legacyMovement);
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/serverState`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/serverState`)));
    await assertFails(getDocs(collection(as('crossFleet'), `${SESSION}/serverState`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/serverState/voyage33Movement`), {
      movementState: { ...legacyMovement, coordinate: '5143' },
    }));
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/gmDiscovery/current`), {
      voyage33Movement: { ...legacyMovement, coordinate: '5143' },
    }));
    await assertFails(updateDoc(doc(as('alice'), SESSION), { voyage33Movement: deleteField() }));
    await assertFails(updateDoc(doc(as('gm1'), SESSION), { voyage33Movement: deleteField() }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { voyage33Movement: deleteField() });
    });
    // Ordinary players now use the authenticated, transaction-filtered reader.
    // Removing one legacy private field must never restore a raw root read.
    await assertFails(getDoc(doc(as('alice'), SESSION)));
    await assertFails(getDoc(doc(as('crossFleet'), SESSION)));
    expect((await assertSucceeds(getDoc(doc(as('gm1'), SESSION)))).data())
      .not.toHaveProperty('voyage33Movement');
  });

  it('does not expose cross-group craft, location, or mission maps in a split member root read', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { phase: 'active', fleetPartitionRevision: 1,
        shuttleDockings: [{ shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: '2026-10-02T12:00:00.000Z' }],
        shuttleControl: { starlight: { ownerUid: 'foreign-player', holderUid: 'foreign-player', revision: 2 } },
        shuttleCargo: { starlight: { food: 2 } },
        shuttleVisitLog: [{ id: 'visit-1', shuttleId: 'starlight', shipId: 'icebreaker', action: 'docked', occurredAt: '2026-10-02T12:00:00.000Z' }],
        missionCraftCommitments: { starlight: { missionId: 'foreign-mission', sourceCycle: 2 } },
      });
      await setDoc(doc(db, `${SESSION}/players/bob`), {
        uid: 'bob', role: 'player', displayName: 'Bob', fleetGroupId: 'fleet-2', connected: true,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice'], memberShipIds: { alice: 'aegis' },
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: ['bob'], memberShipIds: { bob: 'icebreaker' },
      });
    });

    await assertFails(getDoc(doc(as('alice'), SESSION)));
    await assertFails(getDoc(doc(as('bob'), SESSION)));
    await assertFails(getDoc(doc(as('press'), SESSION)));
    expect((await assertSucceeds(getDoc(doc(as('gm1'), SESSION)))).data())
      .toHaveProperty('missionCraftCommitments.starlight.missionId', 'foreign-mission');
  });

  it('keeps fleet-group membership and vessel tuples server-only', async () => {
    const group = `${SESSION}/fleetGroups/fleet-1`;
    await assertFails(getDoc(doc(as('alice'), group)));
    await assertFails(getDoc(doc(as('gm1'), group)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/fleetGroups`)));
    await assertFails(setDoc(doc(as('gm1'), group), {
      id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['gm1'],
    }));
  });

  it('exposes only the known loyalty census path to a connected GM', async () => {
    const gmCensus = doc(as('gm1'), `${SESSION}/loyaltyCensus/current`);
    const playerCensus = doc(as('alice'), `${SESSION}/loyaltyCensus/current`);

    await assertSucceeds(getDoc(gmCensus));
    await assertFails(getDoc(playerCensus));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/loyaltyCensus`)));
    await assertFails(setDoc(gmCensus, { type: 'loyalty-census', revision: 99, entries: [] }));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/loyaltyCensus/current/audit`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/loyaltyCensus/current/audit`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/loyaltyCensus/current/audit/note-1`), {
      type: 'loyalty-census-note',
    }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });
    await assertFails(getDoc(gmCensus));
  });

  it('keeps the current arrest-posse calculation readable only by a connected GM', async () => {
    const path = `${SESSION}/arrestPosseCalculations/current`;
    const gmProjection = doc(as('gm1'), path);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), {
        type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
        requestId: 'arrest-1', targetUid: 'alice', defenders: 2,
        adjustment: 1, requiredPlayers: 8, censusRevision: 3,
      });
    });

    await assertSucceeds(getDoc(gmProjection));
    await assertFails(getDoc(doc(as('alice'), path)));
    await assertFails(getDoc(doc(as('press'), path)));
    await assertFails(getDoc(doc(as('observer'), path)));
    await assertFails(getDoc(doc(as('stranger'), path)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/arrestPosseCalculations/history-arrest-1`)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/arrestPosseCalculations`)));
    await assertFails(setDoc(gmProjection, { type: 'arrest-posse-calculation', revision: 2 }));
    await assertFails(updateDoc(gmProjection, { requiredPlayers: 1 }));
    await assertFails(deleteDoc(gmProjection));
    await assertFails(setDoc(doc(as('alice'), path), { type: 'arrest-posse-calculation', revision: 2 }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });
    await assertFails(getDoc(gmProjection));
  });

  it('keeps prisoner outcomes, deadlines, and attendance audit private to connected GMs', async () => {
    const path = `${SESSION}/arrestCases/alice`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), {
        type: 'arrest-case', sessionId: 's1', targetUid: 'alice', status: 'pending-resolution',
        outcome: 'arrested', turn: 2, revision: 1, requiredPlayers: 5, presentPlayers: 5,
        deadlineCycle: 3,
      });
      await setDoc(doc(ctx.firestore(), `${path}/audit/attempt-1`), {
        type: 'arrest-posse-attendance-audit', targetUid: 'alice', presentPlayerUids: ['alice-2'],
      });
    });

    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertFails(getDoc(doc(as('alice'), path)));
    await assertFails(getDoc(doc(as('press'), path)));
    await assertFails(getDoc(doc(as('observer'), path)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/arrestCases`)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${path}/audit`)));
    await assertFails(getDocs(collection(as('alice'), `${path}/audit`)));
    await assertFails(setDoc(doc(as('gm1'), path), { status: 'released' }));
    await assertFails(updateDoc(doc(as('gm1'), path), { outcome: 'executed' }));
    await assertFails(deleteDoc(doc(as('gm1'), path)));
  });

  it('keeps Wolf Cult intelligence private to the current holder and connected GMs', async () => {
    const holderProjection = doc(as('alice'), `${SESSION}/wolfCultIntelligence/alice`);
    const otherPlayerProjection = doc(as('press'), `${SESSION}/wolfCultIntelligence/alice`);
    const observerProjection = doc(as('observer'), `${SESSION}/wolfCultIntelligence/alice`);
    const gmProjection = doc(as('gm1'), `${SESSION}/wolfCultIntelligence/current`);
    const holderCurrent = doc(as('alice'), `${SESSION}/wolfCultIntelligence/current`);
    const gmAudit = collection(as('gm1'), `${SESSION}/wolfCultIntelligence/current/audit`);

    await assertSucceeds(getDoc(holderProjection));
    await assertFails(getDoc(otherPlayerProjection));
    await assertFails(getDoc(observerProjection));
    await assertSucceeds(getDoc(gmProjection));
    await assertFails(getDoc(holderCurrent));
    await assertSucceeds(getDocs(gmAudit));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/wolfCultIntelligence`)));
    await assertFails(setDoc(holderProjection, { codeWord: 'FORGED' }));
    await assertFails(setDoc(gmProjection, { codeWord: 'FORGED' }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/wolfCultIntelligenceAuthority/current`), {
        recipientUid: null,
      });
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { connected: false });
    });
    await assertFails(getDoc(holderProjection));
    await assertFails(getDoc(gmProjection));
    await assertFails(getDocs(gmAudit));
  });

  // #645: the Cult card now names the other Wolf agent. Only the Cult holder reads it; the named
  // agent, every other member, an observer, a stranger and even a facilitator get no read of it,
  // and no client can write a name or role onto any Wolf Cult projection.
  it('keeps the named Wolf agent on the Cult card readable by the Cult holder alone', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/wolfCultIntelligence/alice`), {
        agentDisplayName: 'Press Officer', agentRoleId: 'press-officer',
      });
    });
    const card = (uid: string) => doc(as(uid), `${SESSION}/wolfCultIntelligence/alice`);

    const held = await getDoc(card('alice'));
    expect(held.get('agentDisplayName')).toBe('Press Officer');
    for (const reader of ['press', 'observer', 'captain', 'commissar', 'gm1', 'stranger']) {
      await assertFails(getDoc(card(reader)));
    }
    await assertFails(getDoc(doc(as('press'), `${SESSION}/wolfCultIntelligence/press`)));
    await assertFails(getDocs(collection(as('press'), `${SESSION}/wolfCultIntelligence`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/wolfCultIntelligenceAuthority/current`)));
    for (const writer of ['alice', 'press', 'gm1']) {
      await assertFails(updateDoc(card(writer), { agentDisplayName: 'Someone Else', agentRoleId: 'admiral' }));
      await assertFails(setDoc(doc(as(writer), `${SESSION}/wolfCultIntelligence/${writer}`), {
        type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: writer, visibleToUids: [writer],
        agentUid: 'alice', agentDisplayName: 'Alice', agentRoleId: 'admiral',
      }));
      await assertFails(updateDoc(doc(as(writer), `${SESSION}/wolfCultIntelligence/current`), { agentDisplayName: 'Forged' }));
    }
  });

  it('keeps the Wolf-attack timing marker and audit private to connected GMs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackWindow/current`), {
        status: 'due', turn: 1, revision: 1,
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackWindow/current/audit/wolf-1`), {
        type: 'wolf-attack-window', action: 'due', turn: 1, revision: 1, actorUid: 'gm1',
      });
    });
    const gmWindow = doc(as('gm1'), `${SESSION}/wolfAttackWindow/current`);
    const playerWindow = doc(as('alice'), `${SESSION}/wolfAttackWindow/current`);
    const gmAudit = collection(as('gm1'), `${SESSION}/wolfAttackWindow/current/audit`);
    const playerAudit = collection(as('alice'), `${SESSION}/wolfAttackWindow/current/audit`);

    await assertSucceeds(getDoc(gmWindow));
    await assertFails(getDoc(playerWindow));
    await assertSucceeds(getDocs(gmAudit));
    await assertFails(getDocs(playerAudit));
    await assertFails(setDoc(gmWindow, { status: 'resolved', turn: 1, revision: 2 }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { connected: false });
    });
    await assertFails(getDoc(gmWindow));
    await assertFails(getDocs(gmAudit));
  });

  it('shares the private Wolf preparation revision with every GM and no player', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackPreparation/current`), {
        turn: 1,
        revision: 1,
        shipIds: ['wolf-fighter-wing'],
        targetMode: 'pre-rolled',
        targetAssignments: [{ cardIndex: 0, targetShipId: 'aegis' }],
        modifiers: ['aegis-command-and-control'],
        notes: 'Private GM note',
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackPreparation/current/audit/wolf-1`), {
        type: 'wolf-attack-preparation', turn: 1, revision: 1, actorUid: 'gm1',
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/players/gm2`), {
        uid: 'gm2', role: 'gm', connected: true,
      });
    });
    const gmPreparation = doc(as('gm1'), `${SESSION}/wolfAttackPreparation/current`);
    const secondGmPreparation = doc(as('gm2'), `${SESSION}/wolfAttackPreparation/current`);
    const playerPreparation = doc(as('alice'), `${SESSION}/wolfAttackPreparation/current`);
    const gmAudit = collection(as('gm1'), `${SESSION}/wolfAttackPreparation/current/audit`);

    await assertSucceeds(getDoc(gmPreparation));
    await assertSucceeds(getDoc(secondGmPreparation));
    await assertFails(getDoc(playerPreparation));
    await assertSucceeds(getDocs(gmAudit));
    await assertFails(setDoc(gmPreparation, { revision: 2 }));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/wolfAttackPreparation`)));
  });

  it('keeps the declared Wolf attack state and calculation receipt GM-only', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackState/current`), {
        type: 'wolf-attack-state',
        status: 'declared',
        currentStep: 'targeting',
        calculationReceipt: { targeting: [{ initialDie: 6 }] },
        preparation: { notes: 'private' },
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackState/current/audit/declaration-1`), {
        type: 'wolf-attack-declaration', actorUid: 'gm1',
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackState/current/archives/wolf-attack-1`), {
        type: 'wolf-attack-state', attackId: 'wolf-attack-1', status: 'resolved',
      });
    });
    const gmArchive = doc(as('gm1'), `${SESSION}/wolfAttackState/current/archives/wolf-attack-1`);
    const playerArchive = doc(as('alice'), `${SESSION}/wolfAttackState/current/archives/wolf-attack-1`);
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/wolfAttackState/current`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/wolfAttackState/current`)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/wolfAttackState/current/audit`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/wolfAttackState/current/audit`)));
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/wolfAttackState/current`), { status: 'forged' }));
    await assertSucceeds(getDoc(gmArchive));
    await assertFails(getDoc(playerArchive));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/wolfAttackState/current/archives`)));
    await assertFails(setDoc(gmArchive, { status: 'forged' }));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/wolfAttackState`)));
  });

  it('allows a member-safe resolved Wolf result with survivor counts and no private receipt fields', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    const safeAudience = {
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
      turn: 1, revision: 2, status: 'resolved', phase: 'active', currentStep: 'resolved', range: null,
      deadlineAt: '2026-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z',
      visibility: 'members', remainingThreatCount: 1, returningThreatCount: 0,
      redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [],
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), audiencePath), safeAudience);
    });
    await assertSucceeds(getDocFromServer(doc(as('alice'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('stranger'), audiencePath)));

    for (const invalidCounts of [
      { remainingThreatCount: -1, returningThreatCount: 0 },
      { remainingThreatCount: 1, returningThreatCount: -1 },
      { remainingThreatCount: 1, returningThreatCount: 2 },
      { remainingThreatCount: '1', returningThreatCount: 0 },
      { remainingThreatCount: 1 },
    ]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const malformedAudience: Record<string, unknown> = { ...safeAudience, ...invalidCounts };
        if (!Object.hasOwn(invalidCounts, 'returningThreatCount')) delete malformedAudience.returningThreatCount;
        await setDoc(doc(ctx.firestore(), audiencePath), malformedAudience);
      });
      const read = await getDocFromServer(doc(as('alice'), audiencePath))
        .then((snapshot) => ({ allowed: true, data: snapshot.data() }), () => ({ allowed: false }));
      expect(read.allowed, `Malformed counts were readable: ${JSON.stringify(invalidCounts)} ${JSON.stringify('data' in read ? read.data : null)}`).toBe(false);
    }

    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), audiencePath), { ...safeAudience, calculationReceipt: { rolls: [6] } });
    });
    await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
  });

  it('lets members read which console operates the AEGIS Battle Sheet, and nothing else in that field (#628 review R3)', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    const declaredAudience = {
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
      turn: 1, revision: 2, status: 'declared', phase: 'active', currentStep: 'targeting', range: null,
      deadlineAt: '2026-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z',
      visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [],
    };
    for (const battleSheetOperator of ['executive-officer', 'admiral']) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), audiencePath), { ...declaredAudience, battleSheetOperator });
      });
      await assertSucceeds(getDocFromServer(doc(as('alice'), audiencePath)));
    }
    for (const battleSheetOperator of ['wing-commander', { uid: 'xo-1' }]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), audiencePath), { ...declaredAudience, battleSheetOperator });
      });
      await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
    }
  });

  it('lets current members observe an absent attack audience before its first server creation', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    for (const uid of ['alice', 'press', 'gm1']) {
      const snapshot = await assertSucceeds(getDocFromServer(doc(as(uid), audiencePath)));
      expect(snapshot.exists()).toBe(false);
    }
  });

  it('denies absent attack audience reads to outsiders and disconnected members, plus client creation and listing', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    await assertFails(getDocFromServer(doc(as('stranger'), audiencePath)));
    await assertFails(setDoc(doc(as('alice'), audiencePath), { status: 'declared' }));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/wolfAttackAudience`)));
    await env.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { connected: false });
    });
    await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
  });

  // #648: while the fleet is split, the attack view names the attacked part,
  // and only that part (and the facilitator) may read it.
  it('lets only the attacked part of a split fleet read the member attack view (#648)', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    const declaredAudience = {
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
      turn: 1, revision: 2, status: 'declared', phase: 'active', currentStep: 'targeting', range: null,
      deadlineAt: '2026-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z',
      visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [],
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/bob`), {
        uid: 'bob', role: 'player', displayName: 'Bob', fleetGroupId: 'fleet-2', connected: true,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice', 'press'], memberShipIds: { alice: 'aegis' },
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: ['bob'], memberShipIds: { bob: 'icebreaker' },
      });
      await setDoc(doc(db, audiencePath), { ...declaredAudience, audienceGroupId: 'fleet-2' });
    });
    await assertSucceeds(getDocFromServer(doc(as('bob'), audiencePath)));
    await assertSucceeds(getDocFromServer(doc(as('gm1'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('press'), audiencePath)));

    // An unsplit attack names no part and stays readable by every member.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), audiencePath), declaredAudience);
    });
    await assertSucceeds(getDocFromServer(doc(as('alice'), audiencePath)));
    await assertSucceeds(getDocFromServer(doc(as('bob'), audiencePath)));

    // A malformed part is readable by no member.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), audiencePath), { ...declaredAudience, audienceGroupId: 7 });
    });
    await assertFails(getDocFromServer(doc(as('bob'), audiencePath)));
  });

  // #659 E5 / C3-L: the Wolf contact cards and the locked AEGIS faces ride in the
  // member attack view. Only the attacked part (and facilitators) read them, only
  // while the attack is declared, and no client can write them.
  it('lets only the attacked part read Wolf contact cards and locked faces, while declared (#659)', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    const declaredAudience = {
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
      turn: 1, revision: 3, status: 'declared', phase: 'active', currentStep: 'medium-range', range: 'medium',
      deadlineAt: '2026-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z',
      visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [],
      contacts: [{ contactId: 'contact-1', wolfShipId: 'wolf-cruiser', targetShipId: 'icebreaker', damageCapacity: 3,
        damageLeft: 2, destroyed: false, rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } } }],
      lockedDice: [{ range: 'medium', dice: [{ actionId: 'aegis-point-defence-lasers-medium',
        sourceId: 'aegis-point-defence-lasers', faces: [3, 4], hits: 1, damagePerHit: 1 }] }],
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/bob`), {
        uid: 'bob', role: 'player', displayName: 'Bob', fleetGroupId: 'fleet-2', connected: true,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice', 'press'], memberShipIds: { alice: 'aegis' },
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: ['bob'], memberShipIds: { bob: 'icebreaker' },
      });
      await setDoc(doc(db, audiencePath), { ...declaredAudience, audienceGroupId: 'fleet-2' });
    });
    await assertSucceeds(getDocFromServer(doc(as('bob'), audiencePath)));
    await assertSucceeds(getDocFromServer(doc(as('gm1'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('press'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('stranger'), audiencePath)));

    // An unsplit attack: every member reads the cards; outsiders still cannot.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), audiencePath), declaredAudience);
    });
    await assertSucceeds(getDocFromServer(doc(as('alice'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('stranger'), audiencePath)));

    // No client, member or facilitator, writes the cards or the faces.
    for (const uid of ['alice', 'bob', 'gm1']) {
      await assertFails(setDoc(doc(as(uid), audiencePath), declaredAudience));
      await assertFails(updateDoc(doc(as(uid), audiencePath), { lockedDice: [] }));
    }

    // Cards or faces on a resolved view, or in a malformed shape, are readable by no member.
    for (const malformed of [
      { status: 'resolved', currentStep: 'resolved', range: null },
      { contacts: { 'contact-1': 'wolf-cruiser' } },
      { lockedDice: 'faces' },
    ]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), audiencePath), { ...declaredAudience, ...malformed });
      });
      await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
    }

    // Batch D risk review 3, N3: a member held for placement during a split sits in
    // the attacked part's roster with no role, seat or console, and reads none of
    // its cards or faces until the facilitator places them.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, SESSION), { name: 'Test table', joinCode: 'WOLF', phase: 'active', ownerUid: 'gm1',
        activeVesselIds: ['aegis', 'icebreaker'], fleetPartitionRevision: 1 });
      await setDoc(doc(db, `${SESSION}/players/bob`), {
        uid: 'bob', role: 'player', displayName: 'Bob', fleetGroupId: 'fleet-2', connected: true,
        assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
      });
      await setDoc(doc(db, `${SESSION}/players/carol`), {
        uid: 'carol', role: 'player', displayName: 'Carol', fleetGroupId: 'fleet-2', connected: true,
        assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['icebreaker'], memberUids: ['bob', 'carol'], memberShipIds: { bob: 'icebreaker' },
      });
      await setDoc(doc(db, audiencePath), { ...declaredAudience, audienceGroupId: 'fleet-2' });
    });
    await assertSucceeds(getDocFromServer(doc(as('bob'), audiencePath)));
    await assertFails(getDocFromServer(doc(as('carol'), audiencePath)));

    // N3: the rules bound both lists: at most 40 cards and at most the three combat ranges.
    const card = declaredAudience.contacts[0]!;
    const cards = (count: number) => Array.from({ length: count }, (_, index) => ({ ...card, contactId: `contact-${index + 1}` }));
    const ranges = (names: readonly string[]) => names.map((range) => ({ range, dice: [] }));
    for (const [shape, readable] of [
      [{ contacts: cards(40), lockedDice: ranges(['long', 'medium', 'short']) }, true],
      [{ contacts: cards(41) }, false],
      [{ lockedDice: ranges(['long', 'medium', 'short', 'boarding']) }, false],
      [{ contacts: 'contact-1' }, false],
      [{ lockedDice: { medium: [3, 4] } }, false],
    ] as const) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), audiencePath), { ...declaredAudience, audienceGroupId: 'fleet-2', ...shape });
      });
      const read = getDocFromServer(doc(as('bob'), audiencePath));
      await (readable ? assertSucceeds(read) : assertFails(read));
    }
  });

  // #596 review M1: choices lost to a lapse that name no target, or sit at Targeting, travel in
  // `lapseResults`. Members read a declared or resolved view carrying them; the rules bound the list
  // as the Functions validator does (non-empty, one line per source), and no client writes it.
  it('lets members read the choices lost to a lapse in a declared and a resolved attack view (#596 review M1)', async () => {
    const audiencePath = `${SESSION}/wolfAttackAudience/current`;
    const line = (sourceId: string, range: string, contactReference: string) => ({ range, sourceId, targetId: null,
      bearing: null, contactReference, effect: 'Lost; the holder lost their fleet link before choosing',
      outcome: {}, serverTime: '2026-10-03T12:00:00.000Z' });
    const lapseResults = [
      line('targeting-lapse-enriched-warheads', 'targeting', 'AEGIS Battle Sheet'),
      line('targeting-lapse-command-and-control', 'targeting', 'AEGIS Battle Sheet'),
      line('targeting-lapse-commander-rerolls', 'targeting', 'Wolf Commander'),
      line('boarding-lapse-commander', 'boarding', 'Wolf Commander'),
    ];
    const declared = {
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-1',
      turn: 1, revision: 9, status: 'declared', phase: 'active', currentStep: 'boarding', range: null,
      deadlineAt: '2026-10-03T12:10:00.000Z', serverTime: '2026-10-03T12:00:00.000Z',
      visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [], lapseResults,
    };
    const resolved = { ...declared, status: 'resolved', currentStep: 'resolved', remainingThreatCount: 0,
      returningThreatCount: 0, lapseResults: [lapseResults[3]] };
    for (const view of [declared, resolved]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), audiencePath), view);
      });
      await assertSucceeds(getDocFromServer(doc(as('alice'), audiencePath)));
      await assertFails(getDocFromServer(doc(as('stranger'), audiencePath)));
    }
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), audiencePath), { lapseResults: [] }));
    }
    for (const malformed of [
      'lost',
      { 'boarding-lapse-commander': lapseResults[3] },
      [],
      [...lapseResults, lapseResults[0]],
    ]) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), audiencePath), { ...declared, lapseResults: malformed });
      });
      await assertFails(getDocFromServer(doc(as('alice'), audiencePath)));
    }
  });

  it('shares drawn damage cards with members but denies strangers and every client write', async () => {
    const playerDraw = doc(as('alice'), `${SESSION}/damageDraws/draw1`);
    const gmDraw = doc(as('gm1'), `${SESSION}/damageDraws/draw1`);
    const strangerDraw = doc(as('stranger'), `${SESSION}/damageDraws/draw1`);

    await assertSucceeds(getDoc(playerDraw));
    await assertSucceeds(getDoc(gmDraw));
    await assertFails(getDoc(strangerDraw));
    await assertFails(setDoc(playerDraw, { card: 'A♠' }));
    await assertFails(setDoc(gmDraw, { card: 'A♠' }));
  });

  it('keeps raw roots GM-only while ordinary members use the current filtered callable', async () => {
    await assertFails(getDoc(doc(as('alice'), SESSION)));
    await assertFails(getDoc(doc(as('press'), SESSION)));
    await assertSucceeds(getDoc(doc(as('gm1'), SESSION)));
  });

  it('is unreadable by a signed-in stranger', async () => {
    await assertFails(getDoc(doc(as('stranger'), SESSION)));
  });

  it('is unreadable by a player who disconnected', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { connected: false });
    });
    await assertFails(getDoc(doc(as('alice'), SESSION)));
  });

  it('cannot be listed to enumerate join codes', async () => {
    await assertFails(getDocs(collection(as('stranger'), 'sessions')));
  });

  it('is unreadable when signed out', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), SESSION)));
  });

  it('cannot be phase-changed from the client', async () => {
    await assertFails(updateDoc(doc(as('gm1'), SESSION), { phase: 'active' }));
  });

  it('keeps the single-player Demo boundary server-owned', async () => {
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), SESSION), {
        singlePlayerDemo: { status: 'active', finalCycle: 1 },
      }));
      await assertFails(updateDoc(doc(as(uid), SESSION), {
        'singlePlayerDemo.status': 'complete',
      }));
    }
  });

  it('denies players and facilitators every direct political capital balance edit', async () => {
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), SESSION), {
        politicalCapital: { revision: 1, balance: 8, entries: [] },
      }));
      await assertFails(updateDoc(doc(as(uid), SESSION), {
        'politicalCapital.balance': 8,
      }));
    }
  });

  it('cannot forge turn clocks or an airspace exception from the client', async () => {
    const session = doc(as('gm1'), SESSION);
    await assertFails(updateDoc(session, {
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        openAirspaceEndsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        airspace: { state: 'lifted', tickerActive: false, pressAccess: true },
        timerPause: {
          window: 'open', remainingMs: 120_000,
          pausedAt: new Date().toISOString(),
        },
      },
    }));
  });

  it('cannot change the GM registration and Setup lock from the client', async () => {
    await assertFails(updateDoc(doc(as('gm1'), SESSION), { gmControlsLocked: true }));
  });

  it('keeps fighter-wing counts and correction receipts server-owned', async () => {
    const session = doc(as('gm1'), SESSION);
    await assertFails(updateDoc(session, {
      fighterWingCounts: {
        'fighter-wing-alpha': { count: 6, revision: 1 },
        'fighter-wing-bravo': { count: 4, revision: 0 },
      },
    }));
    const receipt = doc(as('gm1'), `${SESSION}/fighterWingCountRequests/wing-1`);
    await assertFails(getDoc(receipt));
    await assertFails(setDoc(receipt, { reply: { status: 'committed' } }));
  });

  it('keeps the Fighter Wing exchange server-owned for the Wing Commander and the GM', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        activeConsoleRoleId: 'wing-commander', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
      }, { merge: true });
      await setDoc(doc(ctx.firestore(), `${SESSION}/commandReceipts/exchange-1`), {
        fingerprint: { action: 'fighter-wing-exchange', actorUid: 'alice' },
        result: { status: 'committed', amount: 2 },
      });
    });
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), SESSION), {
        'fighterWingCounts.fighter-wing-alpha': { count: 2, revision: 3 },
        'fighterWingCounts.fighter-wing-bravo': { count: 3, revision: 6 },
      }));
      await assertFails(getDoc(doc(as(uid), `${SESSION}/commandReceipts/exchange-1`)));
      await assertFails(setDoc(doc(as(uid), `${SESSION}/commandReceipts/exchange-forged-${uid}`), {
        fingerprint: { action: 'fighter-wing-exchange', actorUid: uid },
        result: { status: 'committed', amount: 6 },
      }));
    }
  });

  it('cannot enable or retract the shared finale from a client', async () => {
    const session = doc(as('gm1'), SESSION);
    await assertFails(updateDoc(session, { debriefMode: { active: true, revision: 1 } }));
    await assertFails(updateDoc(session, { debriefMode: { active: false, revision: 2 } }));
  });

  it('cannot replay a turn transmission from the client', async () => {
    const session = doc(as('gm1'), SESSION);
    await assertFails(updateDoc(session, {
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        openAirspaceEndsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
      turnStartAnnouncement: { turn: 2, survivorPopulation: 222_500, revision: 1 },
    }));
  });

  it('cannot change active role availability from the client', async () => {
    await assertFails(updateDoc(doc(as('gm1'), SESSION), {
      activeRoleIds: ['admiral'],
    }));
  });

  it('cannot change ship availability from the client', async () => {
    const session = doc(as('gm1'), SESSION);
    await assertFails(updateDoc(session, { capybaraEnabled: false }));
    await assertFails(updateDoc(session, { dioneEnabled: false }));
  });

  it('keeps small-ship admission and the canonical core roster server-owned', async () => {
    const dockedGorgoneion = {
      id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1_000, unrest: 0,
      cycle: { step: 0, revision: 0, results: {}, charges: [] },
    };
    for (const uid of ['alice', 'gm1']) {
      const session = doc(as(uid), SESSION);
      await assertFails(updateDoc(session, { smallShipStates: { gorgoneion: dockedGorgoneion } }));
      await assertFails(updateDoc(session, { 'smallShipStates.gorgoneion': dockedGorgoneion }));
      await assertFails(updateDoc(session, { activeVesselIds: ['aegis', 'gorgoneion'] }));
    }
  });

  it('cannot change Press availability or its CAS revision from the client', async () => {
    for (const uid of ['alice', 'gm1']) {
      const session = doc(as(uid), SESSION);
      await assertFails(updateDoc(session, { pressEnabled: false }));
      await assertFails(updateDoc(session, { pressAvailabilityRevision: 1 }));
    }
  });

  it('cannot forge a fleetwide DRADIS contact trigger from the client', async () => {
    await assertFails(updateDoc(doc(as('gm1'), SESSION), {
      dradisContactTriggeredAt: new Date().toISOString(),
    }));
  });

  it('denies direct client writes to authoritative DRADIS fixes, transit, docking, and visit history', async () => {
    for (const uid of ['alice', 'gm1']) {
      const db = as(uid);
      await assertFails(setDoc(doc(db, `${SESSION}/serverState/navigation`), {
        revision: 999, shipGalacticCoordinates: { aegis: '5143' },
      }));
      await assertFails(updateDoc(doc(db, SESSION), {
        shuttleDockings: [{ shuttleId: 'starlight', shipId: 'icebreaker', dockedAt: 'forged' }],
      }));
      await assertFails(updateDoc(doc(db, SESSION), {
        shuttleVisitLog: [{ id: 'forged', shuttleId: 'starlight', shipId: 'icebreaker', action: 'docked' }],
      }));
      for (const path of [
        `${SESSION}/shuttleDepartures/starlight`,
        `${SESSION}/shuttleTransitChains/starlight`,
        `${SESSION}/shuttleArrivalReceipts/arrival-forged`,
      ]) {
        await assertFails(setDoc(doc(db, path), { status: 'in-transit', currentPosition: { x: 99, y: 99, z: 99 } }));
        await assertFails(deleteDoc(doc(db, path)));
      }
    }
  });

  it('cannot change authoritative ship stores, jump state, unrest, or unrest alerts from the client', async () => {
    const session = doc(as('gm1'), SESSION);
    await assertFails(updateDoc(session, { 'shipResources.aegis.fuel': 99 }));
    await assertFails(updateDoc(session, { 'shipResources.capybara.food': 99 }));
    await assertFails(updateDoc(session, { 'shuttleCargo.boa.scrap': 99 }));
    await assertFails(updateDoc(session, { boaRecycling: { cycle: 3, revision: 1, exchangesThisCycle: 1 } }));
    await assertFails(updateDoc(session, { 'shipJumpStates.aegis': { lastJumpTurn: 99 } }));
    await assertFails(updateDoc(session, {
      'shipJumpTransitions.aegis': {
        id: 'forged', shipId: 'aegis', origin: '0000', destination: '5143',
        occurredAt: new Date().toISOString(),
      },
    }));
    await assertFails(updateDoc(session, { 'shipUnrest.aegis': 10 }));
    await assertFails(updateDoc(session, {
      'unrestAlerts.aegis': {
        shipId: 'aegis',
        shipName: 'AEGIS',
        targetGmInstanceIds: ['bridge'],
      },
    }));
  });

  it('protects census root reads and denies player and GM client mutations', async () => {
    for (const uid of ['alice', 'gm1']) {
      const session = doc(as(uid), SESSION);
      if (uid === 'gm1') await assertSucceeds(getDoc(session));
      else await assertFails(getDoc(session));
      await assertFails(updateDoc(session, { 'shipSurvivors.capybara': 0 }));
      await assertFails(updateDoc(session, { populationAlerts: {} }));
    }
  });

  it('denies direct damage draws, repairs, and destruction changes', async () => {
    for (const uid of ['alice', 'gm1']) {
      const session = doc(as(uid), SESSION);
      await assertFails(updateDoc(session, {
        'shipDamage.aegis': { damagedSystemIds: ['reactor'], destroyed: false },
      }));
      await assertFails(updateDoc(session, {
        'shipDamage.aegis': { damagedSystemIds: [], destroyed: false },
      }));
      await assertFails(updateDoc(session, {
        'shipDamage.aegis.destroyed': true,
      }));
      await assertFails(updateDoc(session, {
        gorgoneionRepairDrones: {
          cycle: 3, revision: 1, hostShipId: 'aegis', systemId: 'reactor',
        },
      }));
      await assertFails(updateDoc(session, {
        warriorRepairDrones: {
          cycle: 3, revision: 1, hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'],
        },
      }));
      await assertFails(updateDoc(session, {
        chacauRepairs: {
          cycle: 3,
          revision: 1,
          hosts: [{ shipId: 'refinery-124', systemIds: ['reactor'] }],
        },
        allyRepairs: {
          cycle: 3,
          revision: 1,
          hosts: [{ shipId: 'shepherd', systemIds: ['reactor'] }],
        },
      }));
    }
  });

  it('keeps Gorgoneion repair member events and command receipts server-owned', async () => {
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/events/gorgoneion-repair-drones-forged`), {
      sessionId: 's1', type: 'gorgoneion-repair-drones',
      hostShipId: 'aegis', systemId: 'reactor', materialsSpent: 3,
    }));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/commandReceipts/forged-gorg-repair`), {
      actorUid: 'alice', result: { materialsRemaining: 99 },
    }));
  });

  it('keeps Warrior repair member events and command receipts server-owned', async () => {
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/events/warrior-repair-drones-forged`), {
      sessionId: 's1', type: 'warrior-repair-drones',
      smallShipId: 'warrior', hostShipId: 'icebreaker',
      systemIds: ['storage', 'reactor'], materialsSpent: 6,
    }));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/commandReceipts/forged-warrior-repair`), {
      actorUid: 'alice', result: { materialsRemaining: 99 },
    }));
  });

  it('keeps scout requests and their targets private to the callable', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/scoutRequests/request-1`), {
        type: 'scout-request', status: 'requested', resolution: 'pending',
        actorUid: 'alice', targetCoordinate: '5143',
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/scoutCadence/2-endeavour`), {
        sessionId: 's1', entitlementId: 'endeavour', cycle: 2,
        scans: [{ requestId: 'request-1', actorUid: 'alice' }],
      });
    });

    for (const uid of ['alice', 'gm1']) {
      const request = doc(as(uid), `${SESSION}/scoutRequests/request-1`);
      await assertFails(getDoc(request));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/scoutRequests`)));
      await assertFails(setDoc(doc(as(uid), `${SESSION}/scoutRequests/forged-${uid}`), {
        type: 'scout-request', status: 'requested', actorUid: uid, targetCoordinate: '5143',
      }));
      await assertFails(updateDoc(request, { targetCoordinate: '0000' }));
      await assertFails(deleteDoc(request));
      const cadence = doc(as(uid), `${SESSION}/scoutCadence/2-endeavour`);
      await assertFails(getDoc(cadence));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/scoutCadence`)));
      await assertFails(setDoc(doc(as(uid), `${SESSION}/scoutCadence/2-starlight`), {
        sessionId: 's1', entitlementId: 'starlight', cycle: 2, scans: [],
      }));
      await assertFails(updateDoc(cadence, { scans: [] }));
      await assertFails(deleteDoc(cadence));
    }
  });

  it('keeps courier visits and delivered group notes behind current callable audiences', async () => {
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/scoutTaxiCourierAudits/courier-1`), {
        visit: { authorityPath: 'scout-taxi-authority', actorUid: 'alice',
          origin: { coordinate: '1413', groupId: 'fleet-2' }, target: { coordinate: '0000', groupId: 'fleet-1' } },
      });
      await setDoc(doc(ctx.firestore(), `${SESSION}/fleetGroupMessages/fleet-1`), {
        groupId: 'fleet-1', messages: [{ text: 'Courier note', actorUid: 'alice' }],
      });
    });
    for (const uid of ['alice', 'bob', 'gm1']) {
      for (const path of ['scoutTaxiCourierAudits/courier-1', 'fleetGroupMessages/fleet-1']) {
        const reference = doc(as(uid), `${SESSION}/${path}`);
        await assertFails(getDoc(reference));
        await assertFails(setDoc(reference, { forged: true }));
        await assertFails(updateDoc(reference, { privateVisit: 'forged' }));
        await assertFails(deleteDoc(reference));
      }
      await assertFails(getDocs(collection(as(uid), `${SESSION}/scoutTaxiCourierAudits`)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/fleetGroupMessages`)));
    }
  });

  // This denial is the whole reason createSession has to be a callable: a
  // client that could write its own session header could mint a join code
  // that collides with someone else's table, and name itself owner.
  it('cannot be created from the client -- creation goes through a function', async () => {
    await assertFails(
      setDoc(doc(as('stranger'), 'sessions/s2'), {
        name: 'Mine',
        joinCode: '1234',
        phase: 'lobby',
        ownerUid: 'stranger',
      }),
    );
  });

  it('cannot be created with someone else named as owner either', async () => {
    await assertFails(
      setDoc(doc(as('stranger'), 'sessions/s3'), {
        name: 'Not mine',
        joinCode: '5678',
        phase: 'lobby',
        ownerUid: 'gm1',
      }),
    );
  });

  it('cannot be deleted from the client', async () => {
    await assertFails(deleteDoc(doc(as('gm1'), SESSION)));
  });

  it('binds candidate reveals to an active player and the live fleet-group pointer', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { phase: 'active', chartSelectionLocked: true });
      await setDoc(doc(db, `${SESSION}/playerDiscoveries/alice`), {
        groupId: 'fleet-1', shipId: 'aegis', knownCoordinates: ['0000'], navigationLogs: [],
        candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }], revision: 2,
      });
      await setDoc(doc(db, `${SESSION}/playerDiscoveries/gm1`), {
        groupId: 'fleet-1', candidateReveals: [{ code: 'P', title: 'Ancient Space Station' }], revision: 2,
      });
    });

    const currentProjection = await assertSucceeds(
      getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`)),
    );
    expect(currentProjection.data()?.candidateReveals).toEqual([
      { code: 'N', title: 'Ancient Jump Ring' },
    ]);
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/playerDiscoveries/gm1`)));
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`), {
      candidateReveals: [{ code: 'O', title: 'Deep Nebula' }],
    }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/playerDiscoveries/alice`), {
        candidateReveals: [{ code: 'O', title: 'Deep Nebula', accruedBonus: 3 }],
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/playerDiscoveries/alice`), {
        candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
      });
    });

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { fleetGroupId: 'fleet-2' });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        fleetGroupId: 'fleet-1', connected: false,
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerDiscoveries/alice`)));
  });
});

describe('events', () => {
  it('can be read by facilitators only and not forged by clients (#649)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/events/confetti-1`), {
        type: 'ship-confetti', shipId: 'aegis', shipName: 'AEGIS', actorName: 'Alice',
      });
    });
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/events/confetti-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/events/confetti-1`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/events/confetti-2`), {
      type: 'ship-confetti', shipId: 'aegis',
    }));
  });

  it('cannot forge the Coordination completion transition event', async () => {
    await assertFails(setDoc(doc(as('gm1'), `${SESSION}/events/turn-advanced-1`), {
      type: 'turn-advanced',
      transition: 'coordination-to-next-turn',
      fromTurn: 1,
      toTurn: 2,
    }));
  });

  it('denies event audit reads to strangers and disconnected members', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/events/decision-1`), {
        type: 'role-assignment', targetUid: 'alice', roleId: 'admiral',
      });
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { connected: false });
    });

    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/events/decision-1`)));
    await assertFails(getDoc(doc(as('stranger'), `${SESSION}/events/decision-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/events/decision-1`)));
    await assertFails(getDocs(collection(as('stranger'), `${SESSION}/events`)));
  });
});

describe('fleet-group ECM events', () => {
  it('allows only members of the affected fleet group to read a server-written ECM result', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, `${SESSION}/players/captain`), { fleetGroupId: 'fleet-2' });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['shepherd', 'aegis'], memberUids: ['alice', 'gm1'],
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['dione'], memberUids: ['captain'],
      });
      await setDoc(doc(db, `${SESSION}/fleetGroupEvents/fleet-1/events/endeavour-ecm-request-1`), {
        type: 'endeavour-ecm-device-used', sessionId: 's1', groupId: 'fleet-1',
        pursuitBefore: 8, pursuitAfter: 5,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroupEvents/fleet-2/events/endeavour-ecm-request-2`), {
        type: 'endeavour-ecm-device-used', sessionId: 's1', groupId: 'fleet-2',
        pursuitBefore: 6, pursuitAfter: 3,
      });
      await setDoc(doc(db, `${SESSION}/serverState/endeavourEcmDevice`), {
        status: 'used', revision: 1, ownerGroupId: 'fleet-1', pursuitBefore: 8, pursuitAfter: 5,
      });
    });

    await assertSucceeds(getDoc(doc(as('alice'),
      `${SESSION}/fleetGroupEvents/fleet-1/events/endeavour-ecm-request-1`)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { fleetGroupId: 'fleet-2' });
    });
    await assertFails(getDoc(doc(as('alice'),
      `${SESSION}/fleetGroupEvents/fleet-1/events/endeavour-ecm-request-1`)));
    await assertFails(getDoc(doc(as('captain'),
      `${SESSION}/fleetGroupEvents/fleet-1/events/endeavour-ecm-request-1`)));
    await assertSucceeds(getDoc(doc(as('captain'),
      `${SESSION}/fleetGroupEvents/fleet-2/events/endeavour-ecm-request-2`)));
    await assertFails(getDoc(doc(as('alice'),
      `${SESSION}/fleetGroupEvents/fleet-2/events/endeavour-ecm-request-2`)));
    await assertFails(setDoc(doc(as('alice'),
      `${SESSION}/fleetGroupEvents/fleet-1/events/forged`), {
        type: 'endeavour-ecm-device-used', groupId: 'fleet-1', pursuitBefore: 8, pursuitAfter: 0,
      }));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/serverState/endeavourEcmDevice`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/serverState/endeavourEcmDevice`), {
      status: 'ready', revision: 0,
    }));
  });
});

describe('ship confetti signals', () => {
  it('can be read by members but not forged or reset by clients', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/shipConfetti/aegis`), {
        type: 'ship-confetti', shipId: 'aegis', createdAt: new Date(),
      });
    });
    const signal = doc(as('alice'), `${SESSION}/shipConfetti/aegis`);
    await assertSucceeds(getDoc(signal));
    await assertFails(updateDoc(signal, { createdAt: new Date() }));
    await assertFails(deleteDoc(signal));
  });
});

// The join-code index makes legacy four-digit and current six-digit codes
// redeemable. It is only useful to the server: if a client could read it, it
// could enumerate tables, and if it could write it, it could point an existing
// code at a session it controls.
describe('join codes', () => {
  it('cannot be read from the client', async () => {
    await assertFails(getDoc(doc(as('stranger'), 'joinCodes/1234')));
  });

  it('cannot be read by a member of a session either', async () => {
    await assertFails(getDoc(doc(as('alice'), 'joinCodes/1234')));
  });

  it('cannot be written from the client', async () => {
    await assertFails(
      setDoc(doc(as('stranger'), 'joinCodes/1234'), { sessionId: 's1' }),
    );
  });
});

describe('active membership locks', () => {
  it('cannot be read or changed by a client', async () => {
    const lock = doc(as('alice'), 'activeMemberships/alice');
    await assertFails(getDoc(lock));
    await assertFails(setDoc(lock, { sessionId: 's1' }));
  });
});

describe('join attempt limits', () => {
  it('remain server-only so a player cannot clear their own cooldown', async () => {
    const limit = doc(as('alice'), 'joinAttemptLimits/alice');
    await assertFails(getDoc(limit));
    await assertFails(setDoc(limit, { attempts: 0 }));
  });
});

describe('seats', () => {
  it('are readable by members', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/seats/seat1`)));
  });

  it('are not readable by non-members', async () => {
    await assertFails(getDoc(doc(as('stranger'), `${SESSION}/seats/seat1`)));
  });

  it('cannot be claimed by writing directly -- claims go through a function', async () => {
    await assertFails(
      updateDoc(doc(as('alice'), `${SESSION}/seats/seat1`), {
        status: 'claimed',
        holderUid: 'alice',
      }),
    );
  });

  it('denies direct setup, command-receipt, seat-receipt, responsibility-receipt, loyalty-receipt, and event writes', async () => {
    const db = as('gm1');
    const targets = [
      `${SESSION}/setupMutationRequests/request-1`,
      `${SESSION}/seatMutationRequests/request-1`,
      `${SESSION}/gmResponsibilityRequests/request-1`,
      `${SESSION}/loyaltyAssignmentRequests/request-1`,
      `${SESSION}/commandReceipts/request-1`,
      `${SESSION}/shuttleArrivalReceipts/transit-1`,
      `sessionStartRequests/s1_start-1`,
      `${SESSION}/events/setup-confirm-request-1`,
      `${SESSION}/events/seat-claim-request-1`,
      `${SESSION}/events/shuttle-retarget-request-1`,
    ];

    for (const path of targets) {
      const target = doc(db, path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
    }
    await assertFails(getDoc(doc(db, `${SESSION}/loyaltyAssignmentRequests/request-1`)));
    await assertFails(getDoc(doc(db, `${SESSION}/commandReceipts/request-1`)));
    await assertFails(getDoc(doc(db, `${SESSION}/shuttleArrivalReceipts/transit-1`)));
    await assertFails(updateDoc(doc(db, SESSION), {
      setup: {
        playerCount: 8,
        chartId: 'A',
        expansion: 'base',
        turnLimit: 6,
        dioneEnabled: true,
        capybaraEnabled: false,
        activeRoleIds: ['admiral'],
        activeVesselIds: ['aegis'],
      },
      activeVesselIds: ['aegis'],
      setupRevision: 99,
    }));
  });
});

describe('private Wolf action commitments', () => {
  it('deny the actor, other players, observers, and GMs all direct access', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/wolfActionState/alice`), {
        type: 'wolf-action-commitment', actorUid: 'alice', cycle: 2,
        action: 'sabotage-supplies', state: 'committed', revision: 1,
      });
      await setDoc(doc(db, `${SESSION}/wolfActionState/alice/audit/wolf-action-1`), {
        type: 'wolf-action-commitment', actorUid: 'alice', cycle: 2,
        action: 'sabotage-supplies', state: 'committed', revision: 1,
      });
    });

    for (const uid of ['alice', 'press', 'observer', 'gm1']) {
      const db = as(uid);
      const current = doc(db, `${SESSION}/wolfActionState/alice`);
      const audit = doc(db, `${SESSION}/wolfActionState/alice/audit/wolf-action-1`);
      await assertFails(getDoc(current));
      await assertFails(getDoc(audit));
      await assertFails(setDoc(current, { action: 'provide-intel' }));
      await assertFails(deleteDoc(current));
    }
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/wolfActionState`)));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/wolfActionState/alice/audit`)));
  });
});

describe('private Wolf console visits', () => {
  it('deny players, observers, and GMs every direct read, list, and write', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfConsoleVisits/visit-1`), {
        type: 'wolf-console-visit', status: 'observing', actorUid: 'alice',
        targetShipId: 'dione', cycle: 2, startedAtMillis: 1_000,
      });
    });
    for (const uid of ['alice', 'press', 'observer', 'gm1']) {
      const visit = doc(as(uid), `${SESSION}/wolfConsoleVisits/visit-1`);
      await assertFails(getDoc(visit));
      await assertFails(setDoc(visit, { status: 'resolved' }));
      await assertFails(deleteDoc(visit));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/wolfConsoleVisits`)));
    }
  });
});

describe('facilitator Wolf clue disclosure', () => {
  it('allows only a GM to read the fixed projection and denies every client write or list', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfClueDisclosure/current`), {
        type: 'wolf-clue-disclosure', revision: 5, actorUid: 'alice',
        action: 'sabotage-supplies', cycle: 3, requestId: 'wolf-supply-1',
        oldSuspicion: 8, increment: 2, newSuspicion: 10,
        roll: 6, total: 16, clueTier: 'wolf-activity-hint',
        facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
      });
    });

    const path = `${SESSION}/wolfClueDisclosure/current`;
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), path)));
    }
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/wolfClueDisclosure`)));
    }
  });
});

describe('Wolf action receipt audiences', () => {
  it('allows only a GM to get the full fixed receipt and denies listing and client writes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfActionReceipts/current`), {
        type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
        projectionRevision: 5, sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3, revision: 1,
        actorUid: 'alice', actorRoleId: 'dione-engineer', vesselId: 'philia',
        phase: 'active', idempotencyKey: 'wolf-supply-1',
        auditId: 'wolf-supply-sabotage-wolf-supply-1',
        resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
        oldSuspicion: 0, suspicionIncrement: 2, newSuspicion: 2,
        roll: 1, total: 3, clueTier: 'none', facilitatorInstruction: 'Nothing.',
      });
    });

    const path = `${SESSION}/wolfActionReceipts/current`;
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), path)));
    }
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/wolfActionReceipts`)));
    }
  });
});

describe('Wolf homing beacon pressure schedules', () => {
  it('allows facilitator audit and denies every lower audience and client write', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfAttackPressure/wolf-beacon-1`), {
        type: 'wolf-homing-beacon-pressure', status: 'scheduled', sessionId: 's1',
        requestId: 'wolf-beacon-1', actorUid: 'alice', actorRoleId: 'admiral',
        groupId: 'fleet-1', coordinate: '5143', sourceCycle: 2, dueCycle: 3,
        arrivalTiming: 'after-cycle-start',
      });
    });

    const path = `${SESSION}/wolfAttackPressure/wolf-beacon-1`;
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/wolfAttackPressure`)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), path)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/wolfAttackPressure`)));
    }
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
    }
  });
});

describe('first-arrival mission opportunities', () => {
  it('allows facilitator audit and denies every lower audience and client write', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/missionOpportunities/arrival-fleet-1-A-1413`), {
        type: 'mission-opportunity', status: 'available', sessionId: 's1',
        id: 'arrival-fleet-1-A-1413', groupId: 'fleet-1', chart: 'A',
        coordinate: '1413', siteCode: 'A', sourceShipId: 'aegis',
        sourceTransitionId: 'navigation-mission-first-arrival', sourceCycle: 1,
      });
    });

    const path = `${SESSION}/missionOpportunities/arrival-fleet-1-A-1413`;
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/missionOpportunities`)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), path)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/missionOpportunities`)));
    }
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
    }
  });
});

it('keeps pre-deal Boa reclamation choices server-only for every client', async () => {
  const path = `${SESSION}/boaMissionReclamationChoices/arrival-fleet-1-A-1413`;
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), {
      type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: 's1',
      opportunityId: 'arrival-fleet-1-A-1413', actorUid: 'alice', opportunityTaskId: 'D-1', revision: 1,
    });
  });
  for (const uid of ['alice', 'gm1', 'press', 'observer']) {
    const target = doc(as(uid), path);
    await assertFails(getDoc(target));
    await assertFails(getDocs(collection(as(uid), `${SESSION}/boaMissionReclamationChoices`)));
    await assertFails(setDoc(target, { status: 'selected', opportunityTaskId: 'D-2' }));
    await assertFails(updateDoc(target, { status: 'consumed' }));
    await assertFails(deleteDoc(target));
  }
});

// #620 (risk review 7, D7-N1): both records of a regroup hold the Recycler's hidden task.
it('keeps regroup Boa clearances and partition mission records server-only for every client', async () => {
  const clearancePath = `${SESSION}/boaMissionReclamationClearedChoices/arrival-fleet-2-A-6837`;
  const recordPath = `${SESSION}/serverState/fleetPartitions/missionRecords/regroup-1`;
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), clearancePath), {
      type: 'boa-mission-reclamation-cleared-choice', sessionId: 's1', opportunityId: 'arrival-fleet-2-A-6837',
      keptOpportunityId: 'arrival-fleet-1-A-6837', actorUid: 'alice', opportunityTaskId: 'D-1', chart: 'A',
      coordinate: '6837', siteCode: 'D', groupId: 'fleet-1', reason: 'site-mission-started', clearedCycle: 4,
    });
    await setDoc(doc(ctx.firestore(), recordPath), {
      type: 'fleet-partition-mission-record', sessionId: 's1', requestId: 'regroup-1', actorUid: 'gm1', cycle: 4,
      moved: [], retired: [{ retiredOpportunityId: 'arrival-fleet-2-A-6837', boaPickActorUid: 'alice', boaPickTaskId: 'D-1' }],
    });
  });
  for (const [path, collectionPath] of [
    [clearancePath, `${SESSION}/boaMissionReclamationClearedChoices`],
    [recordPath, `${SESSION}/serverState/fleetPartitions/missionRecords`],
  ] as const) {
    for (const uid of ['alice', 'gm1', 'press', 'observer']) {
      const target = doc(as(uid), path);
      await assertFails(getDoc(target));
      await assertFails(getDocs(collection(as(uid), collectionPath)));
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
    }
  }
});

it('exposes immutable mission-start receipts only to the current facilitator', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `${SESSION}/missionStartSnapshots/arrival-fleet-1-A-1413`), {
      type: 'away-mission-start-snapshot', sessionId: 's1',
      opportunityId: 'arrival-fleet-1-A-1413', missionId: 'mission-arrival-fleet-1-A-1413',
      groupId: 'fleet-1', chart: 'A', coordinate: '1413', sourceCycle: 1,
      source: { ruleId: 'new-location-mission' }, inputs: { participantUids: ['alice'] },
      modifiers: [], outcome: 'started', stateDelta: { participantCount: 1 },
      revisions: { setup: 1, phase: 1 }, replay: { requestId: 'start-1' },
      recovery: 'Retry with the same request id to inspect the committed result.',
    });
  });

  const path = `${SESSION}/missionStartSnapshots/arrival-fleet-1-A-1413`;
  await assertSucceeds(getDoc(doc(as('gm1'), path)));
  await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/missionStartSnapshots`)));
  for (const uid of ['alice', 'press', 'observer']) {
    await assertFails(getDoc(doc(as(uid), path)));
    await assertFails(getDocs(collection(as(uid), `${SESSION}/missionStartSnapshots`)));
  }
  for (const uid of ['alice', 'gm1']) {
    const target = doc(as(uid), path);
    await assertFails(setDoc(target, { forged: true }));
    await assertFails(updateDoc(target, { forged: true }));
    await assertFails(deleteDoc(target));
  }

  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
  });
  await assertFails(getDoc(doc(as('gm1'), path)));
});

describe('private Wolf suspicion history', () => {
  it('allows facilitators to audit history and denies every lower audience and client write', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/wolfSuspicionHistory/wolf-supply-1`), {
        type: 'wolf-suspicion-history', status: 'committed',
        action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
        sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3,
        actorUid: 'alice', actorRoleId: 'dione-engineer',
        oldSuspicion: 0, increment: 2, newSuspicion: 2,
        roll: 1, total: 3, clueTier: 'none', disclosure: 'Nothing.',
        auditId: 'wolf-supply-sabotage-wolf-supply-1', createdAt: 'server-time',
      });
    });

    const path = `${SESSION}/wolfSuspicionHistory/wolf-supply-1`;
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/wolfSuspicionHistory`)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), path)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/wolfSuspicionHistory`)));
    }
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
    }
  });
});

describe('Wolf hacking alert and public notice audiences', () => {
  it('keeps pending alerts GM-only and lets members read only actor-free acknowledged notices', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/wolfHackingAlerts/sabotage-1`), {
        type: 'wolf-hacking-alert', state: 'pending', alertId: 'sabotage-1',
        sessionId: 's1', requestId: 'sabotage-1', action: 'sabotage-supplies',
        source: 'wolf-supply-sabotage', cycle: 3, actorUid: 'alice',
        actorRoleId: 'dione-engineer', auditId: 'wolf-supply-sabotage-sabotage-1',
        revision: 1, shuttleId: 'philia', resourceId: 'food', destroyedAmount: 2,
        remainingAmount: 3, clueTier: 'none', clueInstruction: 'Nothing.', createdAt: new Date(),
      });
      await setDoc(doc(db, `${SESSION}/playerHackingNotices/notice-000000000001`), {
        type: 'wolf-hacking-overlay-notice', sessionId: 's1', sequence: 1, createdAt: new Date(),
      });
      await setDoc(doc(db, `${SESSION}/playerHackingNotices/notice-000000000002`), {
        type: 'wolf-hacking-overlay-notice', sessionId: 's1', sequence: 2, createdAt: new Date(),
        actorUid: 'alice',
      });
      await setDoc(doc(db, `${SESSION}/playerHackingNoticeFeeds/current`), {
        type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 1,
      });
    });

    const alertPath = `${SESSION}/wolfHackingAlerts/sabotage-1`;
    await assertSucceeds(getDoc(doc(as('gm1'), alertPath)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/wolfHackingAlerts`)));
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), alertPath)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/wolfHackingAlerts`)));
    }
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), alertPath);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { state: 'acknowledged' }));
      await assertFails(deleteDoc(target));
    }

    const noticePath = `${SESSION}/playerHackingNotices/notice-000000000001`;
    await assertSucceeds(getDoc(doc(as('alice'), noticePath)));
    await assertSucceeds(getDoc(doc(as('press'), noticePath)));
    await assertSucceeds(getDoc(doc(as('observer'), noticePath)));
    await assertSucceeds(getDoc(doc(as('gm1'), noticePath)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerHackingNotices/notice-000000000002`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/playerHackingNotices/notice-000000000002`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/playerHackingNotices`)));
    await assertFails(getDocs(collection(as('outsider'), `${SESSION}/playerHackingNotices`)));
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/playerHackingNoticeFeeds/current`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/playerHackingNoticeFeeds/current`)));
    await assertFails(getDoc(doc(as('outsider'), `${SESSION}/playerHackingNoticeFeeds/current`)));
    for (const uid of ['alice', 'gm1']) {
      const feed = doc(as(uid), `${SESSION}/playerHackingNoticeFeeds/current`);
      await assertFails(setDoc(feed, { forged: true }));
      await assertFails(updateDoc(feed, { noticeCount: 2 }));
      await assertFails(deleteDoc(feed));
    }
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), `${SESSION}/playerHackingNoticeFeeds/current`));
    });
    const missingFeed = await assertSucceeds(
      getDoc(doc(as('alice'), `${SESSION}/playerHackingNoticeFeeds/current`)),
    );
    expect(missingFeed.exists()).toBe(false);
    const missingNotice = await assertSucceeds(
      getDoc(doc(as('alice'), `${SESSION}/playerHackingNotices/notice-000000000003`)),
    );
    expect(missingNotice.exists()).toBe(false);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/playerHackingNoticeFeeds/current`), {
        type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 1, actorUid: 'alice',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/playerHackingNoticeFeeds/current`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/playerHackingNoticeFeeds`)));
    await assertFails(getDocs(collection(as('outsider'), `${SESSION}/playerHackingNoticeFeeds`)));
    for (const uid of ['alice', 'gm1']) {
      const target = doc(as(uid), noticePath);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(updateDoc(target, { sessionId: 'other' }));
      await assertFails(deleteDoc(target));
    }
  });
});

describe('players', () => {
  it('bounds ordinary roster reads to the caller current connected fleet group', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/other-group`), {
        uid: 'other-group', role: 'player', displayName: 'Other Group', seatId: null,
        fleetGroupId: 'fleet-2', connected: true,
      });
      await setDoc(doc(db, `${SESSION}/players/disconnected`), {
        uid: 'disconnected', role: 'player', displayName: 'Disconnected', seatId: null,
        fleetGroupId: 'fleet-1', connected: false,
      });
      await setDoc(doc(db, `${SESSION}/players/malformed-group`), {
        uid: 'malformed-group', role: 'player', displayName: 'Malformed Group', seatId: null,
        fleetGroupId: ['fleet-1'], connected: true,
      });
    });

    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/players/press`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/players/other-group`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/players/disconnected`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/players/malformed-group`)));
    await assertSucceeds(getDocs(query(
      collection(as('alice'), `${SESSION}/players`),
      where('connected', '==', true),
      where('fleetGroupId', '==', 'fleet-1'),
    )));
    await assertFails(getDocs(query(
      collection(as('alice'), `${SESSION}/players`),
      where('connected', '==', true),
      where('fleetGroupId', '==', 'fleet-2'),
    )));

    // The explicit facilitator view retains the full connected roster.
    await assertSucceeds(getDocs(query(
      collection(as('gm1'), `${SESSION}/players`),
      where('connected', '==', true),
    )));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/players/other-group`)));
    await assertSucceeds(getDocs(query(
      collection(as('gm1'), `${SESSION}/players`),
      where('connected', '==', true),
      where('fleetGroupId', '==', 'fleet-1'),
    )));
  });

  it('revokes a stale group query immediately after a server membership move', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { fleetGroupId: 'fleet-2' });
    });

    await assertFails(getDocs(query(
      collection(as('alice'), `${SESSION}/players`),
      where('connected', '==', true),
      where('fleetGroupId', '==', 'fleet-1'),
    )));
    await assertSucceeds(getDocs(query(
      collection(as('alice'), `${SESSION}/players`),
      where('connected', '==', true),
      where('fleetGroupId', '==', 'fleet-2'),
    )));
  });

  // #620: a malformed crew escape record is repaired only by the facilitator's
  // callable (repairCrewEscapeRecord) inside a server transaction. No client,
  // the facilitator included, writes a player's escape record directly.
  it('denies every client write to a player\'s escape record, the facilitator\'s included', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 'two' },
      });
    });
    const repaired = { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 };
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/players/alice`), { escapeState: repaired }));
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/players/alice`), { escapeState: null }));
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/players/alice`), { escapeState: repaired }));
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/players/alice`), { escapeState: null }));
  });

  it('cannot self-register without redeeming a join code through the callable', async () => {
    await assertFails(
      setDoc(doc(as('bob'), `${SESSION}/players/bob`), {
        uid: 'bob',
        role: 'player',
        displayName: 'Bob',
        seatId: null,
        connected: true,
      }),
    );
  });

  it('a user may not register themselves as gm', async () => {
    await assertFails(
      setDoc(doc(as('bob'), `${SESSION}/players/bob`), {
        uid: 'bob',
        role: 'gm',
        displayName: 'Bob',
        seatId: null,
      }),
    );
  });

  it('a user may not self-elevate to gm afterwards', async () => {
    await assertFails(
      updateDoc(doc(as('alice'), `${SESSION}/players/alice`), { role: 'gm' }),
    );
  });

  it('a user may rename themselves', async () => {
    await assertSucceeds(
      updateDoc(doc(as('alice'), `${SESSION}/players/alice`), {
        displayName: 'Alice B.',
      }),
    );
  });

  it('rejects malformed or oversized player names', async () => {
    await assertFails(
      updateDoc(doc(as('alice'), `${SESSION}/players/alice`), {
        displayName: { text: 'Alice' },
      }),
    );
    await assertFails(
      updateDoc(doc(as('alice'), `${SESSION}/players/alice`), {
        displayName: 'A'.repeat(41),
      }),
    );
  });

  it('a user may not write another player document', async () => {
    await assertFails(
      updateDoc(doc(as('alice'), `${SESSION}/players/gm1`), {
        displayName: 'pwned',
      }),
    );
  });

  it('cannot mark its browser as kicked or clear a server kick marker', async () => {
    await assertFails(
      updateDoc(doc(as('alice'), `${SESSION}/players/alice`), {
        kickedAt: new Date(),
      }),
    );
  });

  // #596 (0.6.2): only disconnectFromSession writes the explicit Leave marker, and only join and resume clear
  // it. A client can neither mark itself or another player as gone (which would cost them a craft at a
  // destruction) nor clear the marker on a record that left. Regression pin: the player-record rule already
  // admits only a connected player's own displayName.
  it('cannot write or clear the server Leave marker on any player record (regression pin)', async () => {
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/players/alice`), { leftSessionGeneration: 1 }));
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/players/press`), { leftSessionGeneration: 1 }));
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/players/press`), { leftSessionGeneration: 1 }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), {
        connected: false, connectionGeneration: 2, leftSessionGeneration: 2,
      });
    });
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/players/alice`), { leftSessionGeneration: deleteField() }));
    await assertFails(updateDoc(doc(as('alice'), `${SESSION}/players/alice`), { displayName: 'Back' }));
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/players/alice`), { leftSessionGeneration: deleteField() }));
  });
});

describe('shuttle departure privacy', () => {
  it('moves a historical shuttle route with a rejoined group and revokes it from both later partitions', async () => {
    const path = `${SESSION}/shuttleDepartures/starlight`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/bob`), {
        uid: 'bob', role: 'player', displayName: 'Bob', seatId: null,
        fleetGroupId: 'fleet-2', connected: true,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice'], memberShipIds: { alice: 'aegis' },
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['dione', 'shepherd'], memberUids: ['bob'],
        memberShipIds: { bob: 'dione' },
      });
      await setDoc(doc(db, path), {
        status: 'in-transit', shuttleId: 'starlight', fleetGroupId: 'fleet-2',
        originShipId: 'dione', destinationShipId: 'shepherd',
      });
    });

    await assertFails(getDoc(doc(as('alice'), path)));
    await assertSucceeds(getDoc(doc(as('bob'), path)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis', 'dione', 'shepherd'], memberUids: ['alice', 'bob'],
        memberShipIds: { alice: 'aegis', bob: 'dione' }, mergedGroupIds: ['fleet-2'],
      });
      await updateDoc(doc(db, `${SESSION}/players/bob`), { fleetGroupId: 'fleet-1' });
      await deleteDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`));
      await updateDoc(doc(db, path), { fleetGroupId: 'fleet-1' });
    });
    await assertSucceeds(getDoc(doc(as('alice'), path)));
    await assertSucceeds(getDoc(doc(as('bob'), path)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice'],
        memberShipIds: { alice: 'aegis' }, mergedGroupIds: ['fleet-2'],
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-3`), {
        id: 'fleet-3', vesselIds: ['dione', 'shepherd'], memberUids: ['bob'],
        memberShipIds: { bob: 'dione' }, mergedGroupIds: ['fleet-2'],
      });
      await updateDoc(doc(db, `${SESSION}/players/bob`), { fleetGroupId: 'fleet-3' });
    });
    await assertFails(getDoc(doc(as('alice'), path)));
    await assertFails(getDoc(doc(as('bob'), path)));
  });

  it('scopes an exact pending route to its fleet group and denies enumeration or client writes', async () => {
    const path = `${SESSION}/shuttleDepartures/starlight`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/foreign`), {
        uid: 'foreign', role: 'player', displayName: 'Foreign Group', seatId: null,
        fleetGroupId: 'fleet-2', connected: true,
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: ['alice', 'gm1'],
      });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-2`), {
        id: 'fleet-2', vesselIds: ['dione'], memberUids: ['foreign'],
      });
      await setDoc(doc(db, path), {
        status: 'requested', requestId: 'departure-1', shuttleId: 'starlight',
        holderUid: 'alice', fleetGroupId: 'fleet-1', originShipId: 'aegis',
        destinationShipId: 'icebreaker', cycle: 2, controlRevision: 1,
        requestedAt: '2026-09-21T05:00:00.000Z',
      });
    });

    await assertSucceeds(getDoc(doc(as('alice'), path)));
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertFails(getDoc(doc(as('foreign'), path)));
    await assertFails(getDoc(doc(as('stranger'), path)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/shuttleDepartures`)));
    await assertFails(setDoc(doc(as('alice'), path), { destinationShipId: 'dione' }));
    await assertFails(updateDoc(doc(as('gm1'), path), { destinationShipId: 'dione' }));
    await assertFails(deleteDoc(doc(as('gm1'), path)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), {
        status: 'in-transit', shuttleId: 'starlight', fleetGroupId: 'fleet-1', destinationShipId: 'icebreaker',
      });
    });
    await assertSucceeds(getDoc(doc(as('alice'), path)));
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertFails(getDoc(doc(as('foreign'), path)));
  });

  // #645 S2: an ended role (the Wolf Commander, or dead and awaiting a re-role) no longer serves the
  // part, so the plot withholds its shuttle transits; the departure itself, with the shuttle's
  // position, velocity and destination, is withheld the same way, while serving crew keep reading it.
  it.each([
    ['the Wolf Commander', { replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('withholds an in-transit departure from a member who is %s', async (_state, fields) => {
    const path = `${SESSION}/shuttleDepartures/starlight`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/players/crew`), {
        uid: 'crew', role: 'player', displayName: 'Crew', seatId: 'icebreaker-captain', assignedRoleId: 'icebreaker-captain',
        activeConsoleRoleId: 'icebreaker-captain', fleetGroupId: 'fleet-1', connected: true,
      });
      await updateDoc(doc(db, `${SESSION}/players/alice`), { ...fields, activeConsoleRoleId: null, seatId: null });
      await setDoc(doc(db, `${SESSION}/fleetGroups/fleet-1`), {
        id: 'fleet-1', vesselIds: ['aegis', 'icebreaker'], memberUids: ['alice', 'crew', 'gm1'],
      });
      await setDoc(doc(db, path), {
        status: 'in-transit', shuttleId: 'starlight', fleetGroupId: 'fleet-1', holderUid: 'crew',
        originShipId: 'aegis', destinationShipId: 'icebreaker', currentPosition: { x: 10, y: 20 },
        destinationPosition: { x: 40, y: 50 }, velocity: { x: 1, y: 1 },
      });
    });

    await assertFails(getDoc(doc(as('alice'), path)));
    await assertSucceeds(getDoc(doc(as('crew'), path)));
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
  });

  it('keeps immutable transit history server-only', async () => {
    const path = `${SESSION}/shuttleTransitChains/starlight`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), {
        status: 'in-transit-chain', shuttleId: 'starlight', transitRequestId: 'transit-1',
        revision: 2, originShipId: 'aegis', originDepartedAt: '2026-09-21T05:00:00.000Z',
        originPosition: { x: 0, y: 0, z: 0 }, routeLegs: [],
      });
    });
    await assertFails(getDoc(doc(as('alice'), path)));
    await assertFails(getDoc(doc(as('gm1'), path)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/shuttleTransitChains`)));
    await assertFails(setDoc(doc(as('alice'), path), { status: 'forged' }));
    await assertFails(updateDoc(doc(as('gm1'), path), { revision: 99 }));
    await assertFails(deleteDoc(doc(as('alice'), path)));
  });
});

describe('player authority', () => {
  it('allows only a display-name change on the caller own connected player record', async () => {
    const ownPlayer = doc(as('alice'), SESSION + '/players/alice');
    for (const fields of [
      { connected: false },
      { seatId: 'seat1' },
      { activeConsoleRoleId: 'admiral' },
      { sessionId: 's2' },
      { role: 'gm' },
    ]) {
      await assertFails(updateDoc(ownPlayer, fields));
    }
    await assertFails(deleteDoc(ownPlayer));
  });
});

describe('GM instances', () => {
  it('are readable and listable by session members', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/gmInstances/bridge`)));
    await assertSucceeds(getDocs(collection(as('alice'), `${SESSION}/gmInstances`)));
  });

  it('are not readable by non-members', async () => {
    await assertFails(getDoc(doc(as('stranger'), `${SESSION}/gmInstances/bridge`)));
    await assertFails(getDocs(collection(as('stranger'), `${SESSION}/gmInstances`)));
  });

  it('keeps ship-console write grants server-only', async () => {
    const grant = `${SESSION}/gmInstances/bridge/private/shipConsoleWriteGrant`;
    for (const uid of ['alice', 'gm1', 'observer', 'stranger']) {
      await assertFails(getDoc(doc(as(uid), grant)));
    }
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/gmInstances/bridge/private`)));
  });

  it('cannot be claimed, changed, or released directly by a client', async () => {
    const target = doc(as('alice'), `${SESSION}/gmInstances/rogue`);
    await assertFails(setDoc(target, {
      uid: 'alice', name: 'Rogue browser', deviceLabel: 'Unknown browser',
    }));
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/gmInstances/bridge`), {
      name: 'Hijacked',
    }));
    // #672: facilitator coverage changes only through setFacilitatorResponsibility.
    await assertFails(updateDoc(doc(as('gm1'), `${SESSION}/gmInstances/bridge`), {
      responsibilities: ['main', 'assistant'], responsibility: 'main',
    }));
    await assertFails(deleteDoc(doc(as('gm1'), `${SESSION}/gmInstances/bridge`)));
  });
});

describe('secrets', () => {
  it('are readable by a listed player', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/secrets/sec1`)));
  });

  it('are readable by an allowlisted active GM', async () => {
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/secrets/setup-receipt-start-1`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/secrets/wolf-assignment`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/wolf-assignment`)));
  });

  it('revokes GM-private reads after the allowlisted GM is demoted', async () => {
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/secrets/setup-receipt-start-1`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/secrets/wolf-assignment`)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
    });

    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/secrets/setup-receipt-start-1`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/secrets/wolf-assignment`)));
    await assertFails(getDocs(query(
      collection(as('gm1'), `${SESSION}/secrets`),
      where('visibleToUids', 'array-contains', 'gm1'),
    )));
  });

  it('allows an allowlisted GM to query only its setup receipts', async () => {
    await assertSucceeds(getDocs(query(
      collection(as('gm1'), `${SESSION}/secrets`),
      where('visibleToUids', 'array-contains', 'gm1'),
    )));
    await assertFails(getDocs(collection(as('gm1'), `${SESSION}/loyaltyAssignmentRequests`)));
  });

  it('deny unlisted or stale GMs and every other non-allowlisted reader', async () => {
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/sec2`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/secrets/sec2`)));
    await assertFails(getDoc(doc(as('observer'), `${SESSION}/secrets/sec1`)));
    await assertFails(getDoc(doc(as('stranger'), `${SESSION}/secrets/sec1`)));
    await assertFails(getDoc(doc(as('alice'), 'sessions/s2/secrets/sec1')));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { connected: false });
    });
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/secrets/setup-receipt-start-1`)));
  });

  it('lets Press hydrate only its own loyalty and keeps every other secret private', async () => {
    await assertSucceeds(getDoc(doc(as('press'), `${SESSION}/secrets/loyalty-press`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/secrets/sec1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/loyalty-press`)));
    await assertFails(getDoc(doc(as('stranger'), `${SESSION}/secrets/loyalty-press`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/setup-receipt-start-1`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/secrets/sec1`)));
  });

  it('keeps reciprocal Friend cards private to their exact holders', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/secrets/loyalty-alice-friend`)));
    await assertSucceeds(getDoc(doc(as('press'), `${SESSION}/secrets/loyalty-press-friend`)));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/secrets/loyalty-alice-friend`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/secrets/loyalty-press-friend`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/secrets/loyalty-alice-friend`)));
  });

  it('denies every client write', async () => {
    for (const uid of ['alice', 'gm1']) {
      const secret = doc(as(uid), `${SESSION}/secrets/sec3`);
      await assertFails(setDoc(secret, { visibleToUids: [uid], payload: {} }));
      await assertFails(updateDoc(doc(as(uid), `${SESSION}/secrets/sec1`), { payload: {} }));
      await assertFails(deleteDoc(doc(as(uid), `${SESSION}/secrets/sec1`)));
    }
  });
});

it('denies secret collection listing that could reveal another player private record', async () => {
  await assertFails(getDocs(collection(as('alice'), SESSION + '/secrets')));
});

it('denies connected member reads and listing of the server-owned craft manifest', async () => {
  const db = as('alice');
  await assertFails(getDoc(doc(db, SESSION + '/craftOwnership/manifest')));
  await assertFails(getDocs(collection(db, SESSION + '/craftOwnership')));
});

it('keeps research, upgrade and mission-deck server state private, including from GMs', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `${SESSION}/serverState/endeavourResearch`), {
      reactor: 1,
    });
    await setDoc(doc(ctx.firestore(), `${SESSION}/serverState/endeavourFieldUpgrades`), {
      cycle: 3, revision: 1, targets: [],
    });
    await setDoc(doc(ctx.firestore(), `${SESSION}/serverState/missionDeck`), {
      schemaVersion: 1,
      deckId: 'away-mission-v1',
      order: ['A♥'],
    });
  });

  for (const uid of ['alice', 'gm1']) {
    const db = as(uid);
    await assertFails(getDoc(doc(db, `${SESSION}/serverState/endeavourResearch`)));
    await assertFails(getDoc(doc(db, `${SESSION}/serverState/endeavourFieldUpgrades`)));
    const deck = doc(db, `${SESSION}/serverState/missionDeck`);
    await assertFails(getDoc(deck));
    await assertFails(setDoc(deck, { forged: true }));
    await assertFails(updateDoc(deck, { forged: true }));
    await assertFails(deleteDoc(deck));
    await assertFails(getDocs(collection(db, `${SESSION}/serverState`)));
  }
});

it('keeps away-mission hands private to the participant and current GMs', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${SESSION}/awayMissionHands/mission-1-alice`), {
      type: 'away-mission-hand',
      sessionId: 's1',
      missionId: 'mission-1',
      participantUid: 'alice',
      cardId: 'A♥',
      rank: 'A',
      suit: 'hearts',
      value: 10,
    });
    await setDoc(doc(db, `${SESSION}/players/gm2`), {
      uid: 'gm2', role: 'gm', connected: true,
    });
  });

  const handPath = `${SESSION}/awayMissionHands/mission-1-alice`;
  await assertSucceeds(getDoc(doc(as('alice'), handPath)));
  await assertSucceeds(getDoc(doc(as('gm1'), handPath)));
  await assertFails(getDoc(doc(as('bob'), handPath)));
  await assertFails(getDocs(collection(as('alice'), `${SESSION}/awayMissionHands`)));

  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
  });
  await assertFails(getDoc(doc(as('gm1'), handPath)));
  await assertSucceeds(getDoc(doc(as('gm2'), handPath)));
});

it('exposes the Gorgoneion pre-deal face projection only to the current docked Captain', async () => {
  const projectionPath = `${SESSION}/gorgoneionMissionSupportViews/gorg`;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${SESSION}/players/gorg`), {
      uid: 'gorg', role: 'player', connected: true,
      assignedRoleId: 'admiral', replacementRoleId: 'gorgoneion-captain',
      replacementStatus: null, activeConsoleRoleId: null, seatId: null,
    });
    await updateDoc(doc(db, SESSION), {
      phase: 'active',
      activeVesselIds: ['aegis'],
      smallShipStates: { gorgoneion: { hostShipId: 'aegis', dockingRevision: 2 } },
    });
    await setDoc(doc(db, `${SESSION}/serverState/missionDeck`), {
      schemaVersion: 1, deckId: 'away-mission-v1', order: ['A♥'], dealtCount: 0,
    });
    await setDoc(doc(db, projectionPath), {
      sessionId: 's1', actorUid: 'gorg', hostShipId: 'aegis',
      dockingRevision: 2, dealtCount: 0, cardIds: ['A♥', '4♥', '5♦', 'Q♣', 'K♥'],
    });
  });

  await assertSucceeds(getDoc(doc(as('gorg'), projectionPath)));
  for (const uid of ['alice', 'gm1', 'observer', 'stranger']) {
    await assertFails(getDoc(doc(as(uid), projectionPath)));
  }
  await assertFails(getDocs(collection(as('gorg'), `${SESSION}/gorgoneionMissionSupportViews`)));

  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gorg`), {
      replacementRoleId: null,
    });
  });
  await assertFails(getDoc(doc(as('gorg'), projectionPath)));
});

it('revokes the Gorgoneion face projection when docking changes or the first card is dealt', async () => {
  const projectionPath = `${SESSION}/gorgoneionMissionSupportViews/gorg`;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${SESSION}/players/gorg`), {
      uid: 'gorg', role: 'player', connected: true,
      replacementRoleId: 'gorgoneion-captain', replacementStatus: null,
      activeConsoleRoleId: null, seatId: null,
    });
    await updateDoc(doc(db, SESSION), {
      phase: 'active',
      activeVesselIds: ['aegis'],
      smallShipStates: { gorgoneion: { hostShipId: 'aegis', dockingRevision: 2 } },
    });
    await setDoc(doc(db, `${SESSION}/serverState/missionDeck`), {
      schemaVersion: 1, deckId: 'away-mission-v1', order: ['A♥'], dealtCount: 0,
    });
    await setDoc(doc(db, projectionPath), {
      sessionId: 's1', actorUid: 'gorg', hostShipId: 'aegis',
      dockingRevision: 2, dealtCount: 0, cardIds: ['A♥', '4♥', '5♦', 'Q♣', 'K♥'],
    });
  });

  await assertSucceeds(getDoc(doc(as('gorg'), projectionPath)));
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), SESSION), { phase: 'debrief' });
  });
  await assertFails(getDoc(doc(as('gorg'), projectionPath)));
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), SESSION), { phase: 'active' });
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), SESSION), {
      'smallShipStates.gorgoneion.dockingRevision': 3,
    });
  });
  await assertFails(getDoc(doc(as('gorg'), projectionPath)));

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await updateDoc(doc(db, SESSION), {
      'smallShipStates.gorgoneion.dockingRevision': 2,
    });
    await updateDoc(doc(db, `${SESSION}/serverState/missionDeck`), { dealtCount: 1 });
  });
  await assertFails(getDoc(doc(as('gorg'), projectionPath)));
});

it('keeps overlapping away-mission pointers private and revokes stale GM access', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const pointer = (missionId: string, handId: string) => ({
      type: 'away-mission-hand-pointer',
      sessionId: 's1',
      participantUid: 'alice',
      missionId,
      handId,
      phase: 'discarding',
      revision: 1,
      discarded: false,
    });
    await setDoc(doc(db, `${SESSION}/awayMissionHandPointers/m9_mission-1u5_alice`), pointer('mission-1', 'm9_mission-1u5_alice'));
    await setDoc(doc(db, `${SESSION}/awayMissionHandPointers/m9_mission-2u5_alice`), pointer('mission-2', 'm9_mission-2u5_alice'));
    await setDoc(doc(db, `${SESSION}/awayMissionHandPointers/wrong-session`), {
      type: 'away-mission-hand-pointer', participantUid: 'alice', missionId: 'mission-x',
      handId: 'm9_mission-xu5_alice', phase: 'discarding', revision: 1, discarded: false,
      sessionId: 's2',
    });
  });

  const pointers = `${SESSION}/awayMissionHandPointers`;
  await assertSucceeds(getDoc(doc(as('alice'), `${pointers}/m9_mission-1u5_alice`)));
  await assertSucceeds(getDoc(doc(as('alice'), `${pointers}/m9_mission-2u5_alice`)));
  await assertFails(getDoc(doc(as('bob'), `${pointers}/m9_mission-1u5_alice`)));
  await assertSucceeds(getDoc(doc(as('gm1'), `${pointers}/m9_mission-1u5_alice`)));
  const gmPointers = await assertSucceeds(getDocs(query(
    collection(as('gm1'), pointers),
    where('sessionId', '==', 's1'),
  )));
  expect(gmPointers.docs.map((entry) => entry.id).sort()).toEqual([
    'm9_mission-1u5_alice', 'm9_mission-2u5_alice',
  ]);
  const alicePointers = await assertSucceeds(getDocs(query(
    collection(as('alice'), pointers),
    where('participantUid', '==', 'alice'),
    where('sessionId', '==', 's1'),
  )));
  expect(alicePointers.docs.map((entry) => entry.id).sort()).toEqual([
    'm9_mission-1u5_alice', 'm9_mission-2u5_alice',
  ]);
  await assertFails(getDocs(query(collection(as('gm1'), pointers), where('participantUid', '==', 'alice'))));
  await assertFails(getDocs(collection(as('alice'), pointers)));

  for (const uid of ['alice', 'gm1']) {
    await assertFails(setDoc(doc(as(uid), `${pointers}/forged`), { forged: true }));
    await assertFails(updateDoc(doc(as(uid), `${pointers}/m9_mission-1u5_alice`), { phase: 'assignment-ready' }));
    await assertFails(deleteDoc(doc(as(uid), `${pointers}/m9_mission-1u5_alice`)));
  }

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${SESSION}/awayMissionHandPointers/field-mismatch`), {
      type: 'away-mission-hand-pointer', sessionId: 's1', participantUid: 'bob',
      missionId: 'mission-x', handId: 'm9_mission-xu3_bob', phase: 'discarding',
      revision: 1, discarded: false,
    });
  });
  await assertFails(getDoc(doc(as('alice'), `${pointers}/wrong-session`)));
  await assertFails(getDoc(doc(as('alice'), `${pointers}/field-mismatch`)));
  await assertFails(getDoc(doc(as('gm1'), `${pointers}/wrong-session`)));
  await assertFails(getDoc(doc(as('gm1'), `${pointers}/field-mismatch`)));

  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'player' });
  });
  await assertFails(getDoc(doc(as('gm1'), `${pointers}/m9_mission-1u5_alice`)));
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), { role: 'gm', connected: false });
  });
  await assertFails(getDoc(doc(as('gm1'), `${pointers}/m9_mission-1u5_alice`)));
});

it('keeps Dione VIP hands private to the owner and server-written', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `${SESSION}/vipHands/alice`), {
      sessionId: 's1', ownerUid: 'alice', revision: 1,
      cards: [{ id: 'party-deck', name: 'Party Deck', status: 'available' }],
    });
  });

  const handPath = `${SESSION}/vipHands/alice`;
  await assertSucceeds(getDoc(doc(as('alice'), handPath)));
  await assertFails(getDoc(doc(as('press'), handPath)));
  await assertFails(getDoc(doc(as('gm1'), handPath)));
  await assertFails(getDocs(collection(as('alice'), `${SESSION}/vipHands`)));
  await assertFails(setDoc(doc(as('alice'), handPath), { forged: true }));
  await assertFails(updateDoc(doc(as('alice'), handPath), { cards: [] }));
  await assertFails(deleteDoc(doc(as('alice'), handPath)));
});

describe('same-table player-held token privacy', () => {
  it('allows only each owner to read their balance and each offer participant to query the current group offer', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const uid of ['bob', 'carol']) {
        await setDoc(doc(db, `${SESSION}/players/${uid}`), {
          uid, role: 'player', displayName: uid, assignedRoleId: uid === 'bob' ? 'aegis-captain' : 'icebreaker-miner',
          fleetGroupId: uid === 'carol' ? 'fleet-2' : 'fleet-1', connected: true,
        });
      }
      const balances = { ore: 2, fuel: 1, food: 0, water: 0, materials: 3, securityTeams: 0 };
      for (const uid of ['alice', 'bob']) {
        await setDoc(doc(db, `${SESSION}/playerHeldResourceInventories/${uid}`), {
          type: 'player-held-resource-inventory', sessionId: 's1', playerUid: uid,
          revision: 1, balances, baselineAttestation: { attestedByUid: 'gm1' },
        });
      }
      const offer = (id: string, fromUid: string, toUid: string, fleetGroupId = 'fleet-1') => ({
        type: 'same-table-trade-offer', sessionId: 's1', id, fromUid, toUid,
        fleetGroupId, tableId: 'aegis', revision: 1, quantities: { ore: 1 }, status: 'pending',
      });
      await setDoc(doc(db, `${SESSION}/sameTableTradeOffers/to-alice`), offer('to-alice', 'bob', 'alice'));
      await setDoc(doc(db, `${SESSION}/sameTableTradeOffers/from-alice`), offer('from-alice', 'alice', 'bob'));
      await setDoc(doc(db, `${SESSION}/sameTableTradeOffers/other-group`), offer('other-group', 'carol', 'alice', 'fleet-2'));
      await setDoc(doc(db, `${SESSION}/sameTableTradeOffers/other-players`), offer('other-players', 'bob', 'carol'));
      await setDoc(doc(db, `${SESSION}/sameTableTradeState/current`), { revision: 1 });
      await setDoc(doc(db, `${SESSION}/sameTableTradeReceipts/to-alice`), { offerId: 'to-alice' });
    });

    const aliceInventory = `${SESSION}/playerHeldResourceInventories/alice`;
    const bobInventory = `${SESSION}/playerHeldResourceInventories/bob`;
    await assertSucceeds(getDoc(doc(as('alice'), aliceInventory)));
    await assertFails(getDoc(doc(as('alice'), bobInventory)));
    await assertFails(getDoc(doc(as('gm1'), bobInventory)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/playerHeldResourceInventories`)));
    for (const uid of ['alice', 'gm1']) {
      await assertFails(setDoc(doc(as(uid), aliceInventory), { forged: true }));
      await assertFails(updateDoc(doc(as(uid), aliceInventory), { balances: {} }));
      await assertFails(deleteDoc(doc(as(uid), aliceInventory)));
    }

    const offers = collection(as('alice'), `${SESSION}/sameTableTradeOffers`);
    const incoming = await assertSucceeds(getDocs(query(
      offers,
      where('type', '==', 'same-table-trade-offer'),
      where('sessionId', '==', 's1'),
      where('fleetGroupId', '==', 'fleet-1'),
      where('toUid', '==', 'alice'),
    )));
    expect(incoming.docs.map((entry) => entry.id)).toEqual(['to-alice']);
    const outgoing = await assertSucceeds(getDocs(query(
      offers,
      where('type', '==', 'same-table-trade-offer'),
      where('sessionId', '==', 's1'),
      where('fleetGroupId', '==', 'fleet-1'),
      where('fromUid', '==', 'alice'),
    )));
    expect(outgoing.docs.map((entry) => entry.id)).toEqual(['from-alice']);
    await assertSucceeds(getDoc(doc(as('alice'), `${SESSION}/sameTableTradeOffers/to-alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/sameTableTradeOffers/other-players`)));
    await assertFails(getDocs(query(offers, where('toUid', '==', 'alice'))));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/sameTableTradeOffers`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/sameTableTradeOffers/to-alice`)));
    for (const uid of ['alice', 'gm1']) {
      await assertFails(setDoc(doc(as(uid), `${SESSION}/sameTableTradeOffers/forged`), { forged: true }));
      await assertFails(getDoc(doc(as(uid), `${SESSION}/sameTableTradeState/current`)));
      await assertFails(getDoc(doc(as(uid), `${SESSION}/sameTableTradeReceipts/to-alice`)));
    }
  });

  it('revokes old offer projections when the current player leaves its offering fleet group', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${SESSION}/sameTableTradeOffers/to-alice`), {
        type: 'same-table-trade-offer', sessionId: 's1', id: 'to-alice',
        fromUid: 'bob', toUid: 'alice', fleetGroupId: 'fleet-1', tableId: 'aegis',
        revision: 1, quantities: { ore: 1 }, status: 'pending',
      });
      await updateDoc(doc(db, `${SESSION}/players/alice`), { fleetGroupId: 'fleet-2' });
    });

    await assertFails(getDoc(doc(as('alice'), `${SESSION}/sameTableTradeOffers/to-alice`)));
    await assertFails(getDocs(query(
      collection(as('alice'), `${SESSION}/sameTableTradeOffers`),
      where('type', '==', 'same-table-trade-offer'),
      where('sessionId', '==', 's1'),
      where('fleetGroupId', '==', 'fleet-1'),
      where('toUid', '==', 'alice'),
    )));
  });
});

describe('complete server-owned denial matrix', () => {
  it('keeps destroyed-ship store reconciliation private from players and GMs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), SESSION + '/shipStoreScavenges/aegis'), {
        sourceShipId: 'aegis', transfers: [{ recipientShipId: 'dione' }],
      });
      await setDoc(doc(ctx.firestore(), SESSION + '/shipStoreScavenges/aegis/audit/scavenge-1'), {
        requestId: 'scavenge-1', actorUid: 'gm1',
      });
    });
    for (const uid of ['alice', 'gm1']) {
      const db = as(uid);
      for (const path of [
        SESSION + '/shipStoreScavenges/aegis',
        SESSION + '/shipStoreScavenges/aegis/audit/scavenge-1',
      ]) {
        await assertFails(getDoc(doc(db, path)));
        await assertFails(setDoc(doc(db, path), { forged: true }));
        await assertFails(deleteDoc(doc(db, path)));
      }
    }
  });

  it('denies direct lifecycle and retention changes from both players and GMs', async () => {
    for (const uid of ['alice', 'gm1']) {
      const header = doc(as(uid), SESSION);
      for (const fields of [
        { ownerUid: 'alice' },
        { joinCode: '999999' },
        { deleteAfter: new Date() },
        { deletingAt: new Date() },
      ]) {
        await assertFails(updateDoc(header, fields));
      }
    }
  });

  it('denies clients from forging final-turn lifecycle state or terminal receipts', async () => {
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), SESSION), {
        phase: 'debrief',
        currentTurn: 6,
        turnPhase: {
          turn: 6,
          airspace: { state: 'lifted' },
        },
        turnState: {
          currentTurn: 6,
          maxTurn: 6,
          phase: 'coordination',
        },
        turnStartAnnouncement: {
          turn: 6,
          survivorPopulation: 242500,
        },
      }));
      await assertFails(setDoc(doc(as(uid), SESSION + '/commandReceipts/final-turn-1'), {
        fingerprint: { action: 'advance-turn' },
        result: { currentTurn: 6, phase: 'debrief' },
      }));
    }
  });

  it('denies every client write to authority-only collections', async () => {
    const db = as('alice');
    const targets = [
      SESSION + '/events/forged',
      SESSION + '/maintenanceRequests/maintenance-1',
      SESSION + '/voyage33MaintenanceRequests/maintenance-1',
      SESSION + '/damageDraws/forged',
      SESSION + '/seats/seat1',
      SESSION + '/shipConfetti/aegis',
      SESSION + '/maintenanceUndo/aegis',
      SESSION + '/craftOwnership/manifest',
      SESSION + '/fleetGroups/fleet-1',
      SESSION + '/shipStoreScavenges/aegis',
      SESSION + '/shipStoreScavenges/aegis/audit/scavenge-1',
      SESSION + '/shuttleControlRequests/handoff-1',
      SESSION + '/shuttleControlAudit/handoff-1',
      SESSION + '/arbourVisionAuthority/current',
      'joinCodes/482109',
      'activeMemberships/alice',
    ];

    for (const path of targets) {
      const target = doc(db, path);
      await assertFails(setDoc(target, { forged: true }));
      await assertFails(deleteDoc(target));
    }
  });

  it('keeps shuttle-control receipts private and exposes server audits only to the GM', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/shuttleControlRequests/handoff-1`), { private: true });
      await setDoc(doc(ctx.firestore(), `${SESSION}/shuttleControlAudit/handoff-1`), {
        type: 'shuttle-control-audit', shuttleId: 'starlight', holderUid: 'alice',
      });
    });
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/shuttleControlRequests/handoff-1`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/shuttleControlRequests/handoff-1`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/shuttleControlAudit/handoff-1`)));
    await assertSucceeds(getDoc(doc(as('gm1'), `${SESSION}/shuttleControlAudit/handoff-1`)));
  });

  // Where unheld craft parked off a destroyed ship reveals other fleet groups'
  // ships, so it lives in the GM-only audit, not the member-readable damage draw.
  it('keeps the record of unheld craft parked off a destroyed ship from members', async () => {
    const path = `${SESSION}/shuttleControlAudit/damage-destroyed-dione`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), {
        type: 'unheld-craft-at-destroyed-host', shipId: 'dione', eventId: 'damage-destroyed-dione',
        unheldCraftAtDestroyedHosts: {
          parked: [{ shuttleId: 'snn-press-shuttle', fromShipId: 'dione', hostShipId: 'aegis', tiedHostIds: [] }],
          stranded: [],
        },
      });
    });
    await assertFails(getDoc(doc(as('alice'), path)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/shuttleControlAudit`)));
    await assertSucceeds(getDoc(doc(as('gm1'), path)));
    await assertSucceeds(getDocs(collection(as('gm1'), `${SESSION}/shuttleControlAudit`)));
  });

  it('denies signed-out and stranger reads of private session collections', async () => {
    const signedOut = env.unauthenticatedContext().firestore();
    const stranger = as('stranger');
    const protectedCollections = [
      'players',
      'seats',
      'events',
      'loyaltyAssignmentRequests',
      'commandReceipts',
      'shuttleArrivalReceipts',
      'maintenanceRequests',
      'voyage33MaintenanceRequests',
      'voyage33MovementRequests',
      'damageDraws',
      'gmInstances',
      'secrets',
      'shipConfetti',
      'craftOwnership',
      'fleetGroups',
      'shipStoreScavenges',
      'shuttleControlRequests',
      'shuttleControlAudit',
    ];

    for (const name of protectedCollections) {
      await assertFails(getDocs(collection(signedOut, SESSION + '/' + name)));
      await assertFails(getDocs(collection(stranger, SESSION + '/' + name)));
    }
  });
});

it('denies player and GM client writes to maintenance, charges, cargo and shuttle fuel', async () => {
  for (const uid of ['alice', 'gm1']) {
    const db = env.authenticatedContext(uid).firestore();
    if (uid === 'gm1') await assertSucceeds(getDoc(doc(db, SESSION)));
    else await assertFails(getDoc(doc(db, SESSION)));
    for (const field of ['currentTurn', 'maintenanceCycles', 'voyage33Movement', 'voyage33Maintenance', 'shuttleCargo', 'shuttleFuelled', 'highwallMining', 'blacksmithRepairs', 'philiaRepairs', 'macawRepairs', 'boaRecycling', 'chacauRepairs', 'allyRepairs', 'maliadesState', 'baseCapybaraCargo', 'shipUpgrades', 'pressDispatch', 'fleetTicker', 'admiralDirectives', 'attackScrapPickups']) {
      await assertFails(updateDoc(doc(db, SESSION), { [field]: { aegis: { step: 7 } } }));
    }
  }
});

describe('fleet red alert authority', () => {
  it('protects raw alert reads and denies player and GM direct alert writes', async () => {
    await assertFails(getDoc(doc(as('alice'), SESSION)));
    await assertSucceeds(getDoc(doc(as('gm1'), SESSION)));
    for (const uid of ['alice', 'gm1']) {
      await assertFails(updateDoc(doc(as(uid), SESSION), { fleetRedAlert: { active: true, revision: 1, text: 'forged alert message' } }));
      await assertFails(updateDoc(doc(as(uid), SESSION), { fleetRedAlert: { active: false, revision: 2 } }));
    }
    await assertFails(getDoc(doc(as('outsider'), SESSION)));
  });
});

it('denies client access to maintenance rollback snapshots, including GM clients', async () => {
  for (const uid of ['alice', 'gm1']) {
    const undo = doc(as(uid), `${SESSION}/maintenanceUndo/aegis`);
    await assertFails(getDoc(undo));
    await assertFails(setDoc(undo, { turn: 1, entries: [] }));
    const receipt = doc(as(uid), `${SESSION}/maintenanceRollbackRequests/rollback-1`);
    await assertFails(getDoc(receipt));
    await assertFails(setDoc(receipt, { forged: true }));
  }
});

describe('Wolf Agent Detector private report', () => {
  it('allows only the current Shepherd Scientist to read the sanitized report and no client to write it', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), {
        phase: 'active',
        activeRoleIds: ['shepherd-scientist'],
        activeVesselIds: ['shepherd'],
        shuttleControl: { endeavour: { ownerRoleId: 'shepherd-scientist', holderUid: 'alice' } },
      });
      await updateDoc(doc(db, `${SESSION}/players/alice`), {
        assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
      });
      await updateDoc(doc(db, `${SESSION}/players/press`), {
        assignedRoleId: 'shepherd-engineer', activeConsoleRoleId: 'shepherd-engineer',
      });
      await setDoc(doc(db, `${SESSION}/wolfAgentDetectorReports/alice`), {
        type: 'wolf-agent-detector-test', status: 'committed', sessionId: 's1',
        requestId: 'test-1', cycle: 1, revision: 1, investigatorUid: 'alice',
        targetUid: 'press', targetDisplayName: 'Press Officer', reportedWolf: false,
        visibleToUids: ['alice'], updatedAt: Timestamp.now(),
      });
    });

    const scientist = doc(as('alice'), `${SESSION}/wolfAgentDetectorReports/alice`);
    await assertSucceeds(getDoc(scientist));
    await assertFails(getDoc(doc(as('press'), `${SESSION}/wolfAgentDetectorReports/alice`)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/wolfAgentDetectorReports/alice`)));
    await assertFails(getDoc(doc(as('alice'), `${SESSION}/wolfAgentDetectorReports/press`)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/wolfAgentDetectorReports`)));
    await assertFails(setDoc(scientist, { reportedWolf: true }));
  });

  it('lets only the current Shepherd Scientist read their own test allowance, and revokes it on reassignment (#109)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), {
        phase: 'active',
        activeRoleIds: ['shepherd-scientist'],
        activeVesselIds: ['shepherd'],
        shuttleControl: { endeavour: { ownerRoleId: 'shepherd-scientist', holderUid: 'alice' } },
      });
      await updateDoc(doc(db, `${SESSION}/players/alice`), {
        assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
      });
      await updateDoc(doc(db, `${SESSION}/players/press`), {
        assignedRoleId: 'shepherd-engineer', activeConsoleRoleId: 'shepherd-engineer',
      });
      await setDoc(doc(db, `${SESSION}/wolfAgentDetectorStates/alice`), { cycle: 1, revision: 1, testsUsed: 1 });
    });

    const allowance = doc(as('alice'), `${SESSION}/wolfAgentDetectorStates/alice`);
    await assertSucceeds(getDoc(allowance));
    for (const uid of ['press', 'gm1', 'observer', 'stranger']) {
      await assertFails(getDoc(doc(as(uid), `${SESSION}/wolfAgentDetectorStates/alice`)));
    }
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/wolfAgentDetectorStates`)));
    await assertFails(setDoc(allowance, { cycle: 1, revision: 2, testsUsed: 0 }));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/alice`), { activeConsoleRoleId: 'shepherd-engineer' });
    });
    await assertFails(getDoc(allowance));
  });
});

describe('VIP Host maintenance projection', () => {
  it('exposes only the safe benefit to current members and keeps visit, grant, and audit private', async () => {
    const benefit = `${SESSION}/vipHostMaintenanceBenefits/icebreaker/cycles/2`;
    const grant = `${SESSION}/vipHostMaintenanceGrants/icebreaker/cycles/2`;
    const visit = `${SESSION}/vipHostVisits/2`;
    const audit = `${SESSION}/vipHostVisitAudits/request-1`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, benefit), {
        type: 'vip-host-maintenance-benefit', sessionId: 's1', shipId: 'icebreaker', cycle: 2,
        status: 'available', revision: 1, requestId: 'request-1', updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, grant), {
        type: 'vip-host-maintenance-grant', hostUid: 'vip', attestedByUid: 'gm1',
      });
      await setDoc(doc(db, visit), { type: 'vip-host-physical-visit', hostUid: 'vip', shipId: 'icebreaker' });
      await setDoc(doc(db, audit), { type: 'vip-host-visit-audit', hostUid: 'vip', actorUid: 'gm1' });
    });

    await assertSucceeds(getDoc(doc(as('alice'), benefit)));
    await assertSucceeds(getDoc(doc(as('gm1'), benefit)));
    await assertFails(getDoc(doc(as('outsider'), benefit)));
    await assertFails(getDocs(collection(as('alice'), `${SESSION}/vipHostMaintenanceBenefits/icebreaker/cycles`)));
    await assertFails(setDoc(doc(as('alice'), `${SESSION}/vipHostMaintenanceBenefits/icebreaker/cycles/3`), {}));
    for (const path of [grant, visit, audit]) {
      await assertSucceeds(getDoc(doc(as('gm1'), path)));
      await assertFails(getDoc(doc(as('alice'), path)));
    }
  });

  it('rejects an identity-bearing or malformed member projection', async () => {
    const benefit = `${SESSION}/vipHostMaintenanceBenefits/icebreaker/cycles/2`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), benefit), {
        type: 'vip-host-maintenance-benefit', sessionId: 's1', shipId: 'icebreaker', cycle: 2,
        status: 'available', revision: 1, requestId: 'request-1', updatedAt: Timestamp.now(), hostUid: 'secret-host',
      });
    });
    await assertFails(getDoc(doc(as('alice'), benefit)));
  });
});

describe('P.D.F. news relay stores', () => {
  it('keeps relay text facilitator-only and every relay store server-written', async () => {
    const audit = `${SESSION}/pdfNewsRelayAudits/relay-1`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, audit), {
        type: 'pdf-news-relay-audit', sessionId: 's1', requestId: 'relay-1', actorUid: 'alice',
        actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 1, text: 'Outer marker clear.',
        handedToPress: true, createdAt: Timestamp.now(),
      });
      await setDoc(doc(db, `${SESSION}/pdfNewsRelayAudits/foreign`), {
        type: 'fleet-group-known-system-share', sessionId: 's1',
      });
    });

    await assertSucceeds(getDoc(doc(as('gm1'), audit)));
    await assertFails(getDoc(doc(as('gm1'), `${SESSION}/pdfNewsRelayAudits/foreign`)));
    for (const uid of ['alice', 'bob', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), audit)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/pdfNewsRelayAudits`)));
    }
    for (const uid of ['alice', 'press', 'gm1']) {
      await assertFails(setDoc(doc(as(uid), `${SESSION}/pdfNewsRelayAudits/forged`), {
        type: 'pdf-news-relay-audit', sessionId: 's1', text: 'Forged relay',
      }));
      await assertFails(updateDoc(doc(as(uid), audit), { text: 'Rewritten relay' }));
      await assertFails(deleteDoc(doc(as(uid), audit)));
      await assertFails(setDoc(doc(as(uid), `${SESSION}/pressLog/forged-relay`), {
        type: 'pdf-news-relay', sourceId: 'pdf-news-relay:forged', text: 'Forged hand-off', cycle: 1,
        recordedAt: '2026-11-05T00:00:00.000Z',
      }));
      await assertFails(setDoc(doc(as(uid), `${SESSION}/fleetGroupMessages/fleet-1`), {
        groupId: 'fleet-1', messages: [{ id: 'forged', actorUid: uid, text: 'Forged relay', sentAt: '2026-11-05T00:00:00.000Z' }],
      }));
    }
  });
});

describe('P.D.F. news relay facilitator list (#672 review S4)', () => {
  // Rules are not filters: the facilitator may list the relay record only with a query whose filters
  // prove every result is a relay record of this session. The console's unconstrained list is refused.
  it('lets a facilitator list relay records only through the type and session filters', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${SESSION}/pdfNewsRelayAudits/relay-1`), {
        type: 'pdf-news-relay-audit', sessionId: 's1', requestId: 'relay-1', actorUid: 'alice',
        actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 1, text: 'Outer marker clear.',
        handedToPress: true, createdAt: Timestamp.now(),
      });
    });
    const relays = collection(as('gm1'), `${SESSION}/pdfNewsRelayAudits`);

    await assertFails(getDocs(relays));
    const listed = await assertSucceeds(getDocs(query(relays,
      where('type', '==', 'pdf-news-relay-audit'), where('sessionId', '==', 's1'))));
    expect(listed.docs.map((entry) => entry.id)).toEqual(['relay-1']);
    for (const uid of ['alice', 'press', 'observer']) {
      await assertFails(getDocs(query(collection(as(uid), `${SESSION}/pdfNewsRelayAudits`),
        where('type', '==', 'pdf-news-relay-audit'), where('sessionId', '==', 's1'))));
    }
  });
});

describe('P.D.F. news relay record part ships (#672)', () => {
  // The server now stores the sending part's ships on the facilitator-only relay record. No member may
  // read them, by get or by the facilitator's filtered list, and no client may write or rewrite them.
  it('keeps the stored part ships facilitator-only and server-written', async () => {
    const audit = `${SESSION}/pdfNewsRelayAudits/relay-1`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), audit), {
        type: 'pdf-news-relay-audit', sessionId: 's1', requestId: 'relay-1', actorUid: 'alice',
        actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 1, text: 'Outer marker clear.',
        handedToPress: false, partShipIds: ['refinery-124', 'aegis'], wholeFleet: false, createdAt: Timestamp.now(),
      });
    });

    expect((await assertSucceeds(getDoc(doc(as('gm1'), audit)))).get('partShipIds')).toEqual(['refinery-124', 'aegis']);
    for (const uid of ['alice', 'captain', 'press', 'observer']) {
      await assertFails(getDoc(doc(as(uid), audit)));
      await assertFails(getDocs(query(collection(as(uid), `${SESSION}/pdfNewsRelayAudits`),
        where('type', '==', 'pdf-news-relay-audit'), where('sessionId', '==', 's1'))));
    }
    for (const uid of ['alice', 'captain', 'press', 'gm1']) {
      await assertFails(setDoc(doc(as(uid), `${SESSION}/pdfNewsRelayAudits/forged`), {
        type: 'pdf-news-relay-audit', sessionId: 's1', requestId: 'forged', actorRoleId: 'refinery-124-pdf-colonel',
        groupId: 'fleet-1', cycle: 1, text: 'Forged relay', handedToPress: false, partShipIds: ['aegis'], wholeFleet: true,
      }));
      await assertFails(updateDoc(doc(as(uid), audit), { partShipIds: ['shepherd'], wholeFleet: true }));
    }
  });
});

describe('Press log audience', () => {
  it('allows only the connected Press Officer to read incoming Press entries', async () => {
    const pressEntry = `${SESSION}/pressLog/press-entry-1`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), pressEntry), {
        type: 'president-action', sourceId: 'president:request-1', actionKind: 'address',
        text: 'The fleet will hold course.', cycle: 1, recordedAt: '2026-09-27T21:00:00.000Z',
      });
    });

    await assertSucceeds(getDoc(doc(as('press'), pressEntry)));
    await assertSucceeds(getDocs(collection(as('press'), `${SESSION}/pressLog`)));
    for (const uid of ['alice', 'gm1', 'observer', 'captain', 'commissar']) {
      await assertFails(getDoc(doc(as(uid), pressEntry)));
      await assertFails(getDocs(collection(as(uid), `${SESSION}/pressLog`)));
    }
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/gm1`), {
        activeConsoleRoleId: 'press-officer',
        assignedRoleId: null,
      });
    });
    await assertFails(getDoc(doc(as('gm1'), pressEntry)));
    await assertFails(setDoc(doc(as('press'), `${SESSION}/pressLog/forged`), {
      type: 'president-action', text: 'Client-authored report',
    }));
  });

  it('revokes the Press log reader when Press is disabled or the active role changes', async () => {
    const pressEntry = `${SESSION}/pressLog/press-entry-2`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, pressEntry), {
        type: 'survivor-change', sourceId: 'maintenance:request-2', cause: 'ship-maintenance',
        vesselId: 'aegis', cycle: 1, recordedAt: '2026-09-27T21:00:00.000Z',
        fromPopulation: 2_500, toPopulation: 2_000,
      });
    });
    await assertSucceeds(getDoc(doc(as('press'), pressEntry)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), SESSION), { pressEnabled: false });
    });
    await assertFails(getDoc(doc(as('press'), pressEntry)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), { pressEnabled: true });
      await updateDoc(doc(db, `${SESSION}/players/press`), { activeConsoleRoleId: 'admiral' });
    });
    await assertFails(getDoc(doc(as('press'), pressEntry)));
  });
});

describe('permissioned dismantling target inbox', () => {
  const inboxPath = `${SESSION}/permissionedDismantlingInboxes/dione`;

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, SESSION), {
        activeRoleIds: ['dione-captain', 'icebreaker-captain'],
        activeVesselIds: ['dione', 'icebreaker'],
      });
      await setDoc(doc(db, `${SESSION}/players/targetDione`), {
        uid: 'targetDione', role: 'player', connected: true,
        assignedRoleId: 'dione-captain', replacementRoleId: null,
        replacementStatus: null, escapeState: null,
      });
      await setDoc(doc(db, `${SESSION}/players/engineer`), {
        uid: 'engineer', role: 'player', connected: true,
      });
      await setDoc(doc(db, inboxPath), {
        type: 'permissioned-dismantling-inbox', sessionId: 's1', targetShipId: 'dione',
        proposalId: 'proposal-1', proposerUid: 'engineer', craftId: 'philia', targetConsoleId: 'reactor',
        targetRevision: 0, materialGain: 3, status: 'pending', consentId: null,
        materialsAfter: null, updatedAt: new Date('2026-09-30T17:00:00.000Z'),
      });
    });
  });

  it('allows the current target-ship player and original proposer to read the exact safe inbox', async () => {
    await assertSucceeds(getDoc(doc(as('targetDione'), inboxPath)));
    await assertSucceeds(getDoc(doc(as('engineer'), inboxPath)));
    await assertFails(getDoc(doc(as('captain'), inboxPath)));
    await assertFails(getDoc(doc(as('commissar'), inboxPath)));
    await assertFails(getDoc(doc(as('gm1'), inboxPath)));
    await assertFails(getDoc(doc(as('observer'), inboxPath)));
    await assertFails(getDocs(collection(as('targetDione'), `${SESSION}/permissionedDismantlingInboxes`)));
    await assertFails(setDoc(doc(as('targetDione'), inboxPath), { forged: true }));
  });

  it('follows the live replacement role and rejects a replacement whose authority expired', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/targetDione`), {
        assignedRoleId: 'admiral', replacementRoleId: 'vip-host', replacementStatus: null,
      });
    });
    await assertSucceeds(getDoc(doc(as('targetDione'), inboxPath)));

    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `${SESSION}/players/targetDione`), {
        replacementStatus: 'removed',
      });
    });
    await assertFails(getDoc(doc(as('targetDione'), inboxPath)));
  });

  it('fails closed for malformed server inbox projection fields', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), inboxPath), { unexpectedSecret: 'private-data' });
    });
    await assertFails(getDoc(doc(as('targetDione'), inboxPath)));
  });

  describe('Macaw Scrap dismantling', () => {
    const capybaraInbox = `${SESSION}/permissionedDismantlingInboxes/capybara`;
    const macawInbox = (targetShipId: string, overrides: Record<string, unknown> = {}) => ({
      type: 'permissioned-dismantling-inbox', sessionId: 's1', targetShipId,
      proposalId: 'proposal-macaw', proposerUid: 'macawHolder', craftId: 'macaw',
      targetConsoleId: 'reactor', targetRevision: 0, scrapGain: 1, status: 'applied',
      consentId: 'consent-macaw', scrapAfter: 4, updatedAt: new Date('2026-09-30T17:00:00.000Z'),
      ...overrides,
    });

    beforeEach(async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await updateDoc(doc(db, SESSION), {
          activeRoleIds: ['dione-captain', 'icebreaker-captain', 'capybara-captain', 'capybara-recycler'],
          activeVesselIds: ['dione', 'icebreaker', 'capybara'],
        });
        for (const [uid, assignedRoleId] of [['macawHolder', 'capybara-captain'], ['recycler', 'capybara-recycler']]) {
          await setDoc(doc(db, `${SESSION}/players/${uid}`), {
            uid, role: 'player', connected: true, assignedRoleId, replacementRoleId: null,
            replacementStatus: null, escapeState: null,
          });
        }
        await setDoc(doc(db, inboxPath), macawInbox('dione'));
        await setDoc(doc(db, capybaraInbox), macawInbox('capybara', { targetConsoleId: 'advanced-hydroponics' }));
      });
    });

    it('shows the one-Scrap result only to the target-ship players and the Macaw holder', async () => {
      await assertSucceeds(getDoc(doc(as('targetDione'), inboxPath)));
      await assertSucceeds(getDoc(doc(as('macawHolder'), inboxPath)));
      await assertFails(getDoc(doc(as('recycler'), inboxPath)));
      await assertSucceeds(getDoc(doc(as('recycler'), capybaraInbox)));
      await assertSucceeds(getDoc(doc(as('macawHolder'), capybaraInbox)));
      await assertFails(getDoc(doc(as('targetDione'), capybaraInbox)));
      await assertFails(getDoc(doc(as('gm1'), capybaraInbox)));
      await assertFails(getDoc(doc(as('observer'), capybaraInbox)));
    });

    // C5 authenticated read pair: the expansion Capybara's private ship record
    // is entitled to its own crew only. The base small-ship "Capybara Captain"
    // (same display name, replacement role on capybara-small) is denied, and
    // the expansion crew is denied once the session selects the base variant.
    it('keeps the expansion Capybara inbox from the same-name base small-ship Captain and from a base session', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `${SESSION}/players/baseCapybaraCaptain`), {
          uid: 'baseCapybaraCaptain', role: 'player', connected: true, assignedRoleId: null,
          replacementRoleId: 'capybara-small-captain', replacementStatus: null, escapeState: null,
        });
      });
      await assertSucceeds(getDoc(doc(as('recycler'), capybaraInbox)));
      await assertFails(getDoc(doc(as('baseCapybaraCaptain'), capybaraInbox)));

      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), SESSION), {
          expansion: 'base',
          activeRoleIds: ['dione-captain', 'icebreaker-captain'],
          activeVesselIds: ['dione', 'icebreaker'],
        });
      });
      await assertFails(getDoc(doc(as('recycler'), capybaraInbox)));
    });

    it.each([
      ['an engineering material gain', { materialGain: 3 }],
      ['a materials balance', { materialsAfter: 5 }],
      ['more than one Scrap', { scrapGain: 2 }],
      ['a negative Scrap balance', { scrapAfter: -1 }],
      ['a non-integer Scrap balance', { scrapAfter: 'four' }],
    ])('fails closed for a Macaw inbox carrying %s', async (_label, overrides) => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), capybaraInbox), macawInbox('capybara', overrides));
      });
      await assertFails(getDoc(doc(as('recycler'), capybaraInbox)));
    });

    it('denies every client write to Macaw dismantling records and the Scrap ledger', async () => {
      for (const uid of ['macawHolder', 'recycler', 'gm1']) {
        const db = as(uid);
        await assertFails(setDoc(doc(db, capybaraInbox), macawInbox('capybara', { scrapAfter: 99 })));
        await assertFails(updateDoc(doc(db, capybaraInbox), { status: 'applied', scrapAfter: 99 }));
        await assertFails(setDoc(doc(db, `${SESSION}/permissionedDismantlingProposals/forged`), {
          craftId: 'macaw', targetShipId: 'capybara', scrapGain: 1, status: 'pending',
        }));
        await assertFails(setDoc(doc(db, `${SESSION}/permissionedDismantlingConsents/forged`), {
          craftId: 'macaw', actorUid: uid, scrapGain: 1, status: 'granted',
        }));
        await assertFails(setDoc(doc(db, `${SESSION}/permissionedDismantlingReceipts/forged`), {
          result: { status: 'applied', scrapGain: 1, scrapAfter: 99 },
        }));
        await assertFails(setDoc(doc(db, `${SESSION}/permissionedDismantlingTargetStates/capybara`), { revision: 0 }));
        await assertFails(updateDoc(doc(db, SESSION), { 'shipResources.capybara.scrap': 99 }));
        await assertFails(updateDoc(doc(db, SESSION), { 'shipDamage.capybara': { damagedSystemIds: [], destroyed: false } }));
      }
    });
  });

  it('keeps the declined decision readable to the same authorized players', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), inboxPath), { status: 'declined' });
    });
    await assertSucceeds(getDoc(doc(as('targetDione'), inboxPath)));
    await assertSucceeds(getDoc(doc(as('engineer'), inboxPath)));
    await assertFails(getDoc(doc(as('captain'), inboxPath)));
  });
});
