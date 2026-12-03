import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, it } from 'vitest';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet; ticket 649). Public records and member
// reads stay inside the reader's own part: fleet-1 holds AEGIS and the Dione,
// fleet-2 holds the Shepherd and the Quellon. A fleet that never split, and a
// fleet whose parts have rejoined, read exactly as before.

const [host = '127.0.0.1', port = '8080'] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
let env: RulesTestEnvironment;
const split = 'sessions/split-records';
const rejoined = 'sessions/rejoined-records';
const ships = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon'];
const as = (uid: string) => env.authenticatedContext(uid).firestore();

async function seedSession(path: string, groups: Readonly<Record<string, { vesselIds: string[]; memberUids: string[] }>>) {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const groupOf = (uid: string) => Object.entries(groups).find(([, group]) => group.memberUids.includes(uid))?.[0];
    await setDoc(doc(db, path), {
      phase: 'active', ownerUid: 'gm', activeVesselIds: ships, fleetPartitionRevision: 2,
      pressEnabled: true, pressHolderUid: 'press',
    });
    for (const [uid, role, extra] of [
      ['alpha', 'player', { assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' }],
      ['bravo', 'player', { assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' }],
      ['press', 'player', { assignedRoleId: null, activeConsoleRoleId: 'press-officer' }],
      ['union', 'player', { assignedRoleId: 'joint-engineering-shepherd-icebreaker',
        activeConsoleRoleId: 'joint-engineering-shepherd-icebreaker', replacementRoleId: null }],
      ['gm', 'gm', {}],
    ] as const) {
      await setDoc(doc(db, `${path}/players/${uid}`), { uid, role, connected: true, fleetGroupId: groupOf(uid), ...extra });
    }
    for (const [id, group] of Object.entries(groups)) {
      await setDoc(doc(db, `${path}/fleetGroups/${id}`), { id, ...group });
    }
    await setDoc(doc(db, `${path}/crisisReports/current`), {
      sessionId: path.split('/')[1], crisisId: 'outbreak-1', crisisKind: 'disease-outbreak', state: 'delivered',
      revision: 2, title: 'Disease outbreak', body: 'AEGIS reports an outbreak.', audienceShipIds: ['dione', 'aegis'],
    });
    await setDoc(doc(db, `${path}/civilUnrestPublic/current`), {
      type: 'civil-unrest-public', sessionId: 's', crisisId: 'unrest', state: 'delivered', revision: 3,
      grievances: [{ shipId: 'dione', text: 'Dione public', revision: 1 }, { shipId: 'shepherd', text: 'Shepherd public', revision: 1 }],
    });
    for (const shipId of ['dione', 'shepherd']) {
      await setDoc(doc(db, `${path}/civilUnrestPublic/ship-${shipId}`), {
        type: 'civil-unrest-public-ship', sessionId: 's', crisisId: 'unrest', state: 'delivered', revision: 3,
        shipId, text: `${shipId} public`, grievanceRevision: 1,
      });
    }
    await setDoc(doc(db, `${path}/crisisState/current`), {
      type: 'crisis-state', sessionId: path.split('/')[1], crisisId: 'unrest', crisisKind: 'civil-unrest',
      state: 'delivered', revision: 3,
    });
    for (const shipId of ['shepherd', 'icebreaker']) {
      await setDoc(doc(db, `${path}/civilUnrestGrievances/${shipId}`), {
        type: 'civil-unrest-grievance', sessionId: path.split('/')[1], crisisId: 'unrest', shipId,
        visibility: 'private', text: `${shipId} private`, revision: 1, crisisRevision: 3,
      });
    }
    await setDoc(doc(db, `${path}/events/confetti-1`), { type: 'ship-confetti', shipId: 'shepherd', actorName: 'Bravo' });
    for (const shipId of ['aegis', 'shepherd']) {
      await setDoc(doc(db, `${path}/damageDraws/draw-${shipId}`), {
        type: 'damage', shipId, card: 'A♠', systemId: 'reactor', systemName: 'Reactor', createdAt: new Date(),
      });
    }
    for (const [roleId, factionId, holderUid] of [
      ['admiral', 'aegis', 'alpha'], ['shepherd-captain', 'shepherd', 'bravo'],
      ['joint-engineering-shepherd-icebreaker', 'joint-engineering-union', 'bravo'],
    ] as const) {
      await setDoc(doc(db, `${path}/seats/${roleId}`), {
        roleId, label: roleId, factionId, status: 'claimed', holderUid, claimedAt: null,
      });
    }
    for (const shipId of ['aegis', 'shepherd', 'snn-press-shuttle']) {
      await setDoc(doc(db, `${path}/shipConfetti/${shipId}`), { type: 'ship-confetti', shipId, createdAt: new Date() });
    }
    for (const [id, audienceShipId] of [['press-dione', 'dione'], ['press-shepherd', 'shepherd']] as const) {
      await setDoc(doc(db, `${path}/pressLog/${id}`), {
        type: 'survivor-change', sourceId: id, cause: 'ship-maintenance', vesselId: audienceShipId,
        cycle: 2, recordedAt: '2026-12-02T10:00:00.000Z', fromPopulation: 2_000, toPopulation: 1_900,
        audienceShipId,
      });
    }
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'dow-split-records-rules-test',
    firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') } });
  await seedSession(split, {
    'fleet-1': { vesselIds: ['aegis', 'dione', 'icebreaker'], memberUids: ['alpha', 'press', 'gm'] },
    'fleet-2': { vesselIds: ['shepherd', 'quellon'], memberUids: ['bravo', 'union'] },
  });
  await seedSession(rejoined, { 'fleet-1': { vesselIds: ships, memberUids: ['alpha', 'bravo', 'press', 'gm', 'union'] } });
});
afterAll(async () => { await env?.cleanup(); });

describe('crisis report', () => {
  it('reaches the parts holding its audience ships and no other part', async () => {
    await assertSucceeds(getDoc(doc(as('alpha'), `${split}/crisisReports/current`)));
    await assertSucceeds(getDoc(doc(as('gm'), `${split}/crisisReports/current`)));
    await assertFails(getDoc(doc(as('bravo'), `${split}/crisisReports/current`)));
  });

  it('reaches every member once the parts have rejoined', async () => {
    await assertSucceeds(getDoc(doc(as('bravo'), `${rejoined}/crisisReports/current`)));
  });
});

describe('public civil-unrest grievances', () => {
  it('give each part only its own ships and keep the fleet-wide list for the facilitator', async () => {
    await assertSucceeds(getDoc(doc(as('gm'), `${split}/civilUnrestPublic/current`)));
    for (const uid of ['alpha', 'bravo', 'press']) {
      await assertFails(getDoc(doc(as(uid), `${split}/civilUnrestPublic/current`)));
    }
    await assertSucceeds(getDoc(doc(as('alpha'), `${split}/civilUnrestPublic/ship-dione`)));
    await assertSucceeds(getDoc(doc(as('press'), `${split}/civilUnrestPublic/ship-dione`)));
    await assertSucceeds(getDoc(doc(as('bravo'), `${split}/civilUnrestPublic/ship-shepherd`)));
    await assertSucceeds(getDoc(doc(as('bravo'), `${split}/civilUnrestPublic/ship-quellon`)));
    await assertFails(getDoc(doc(as('alpha'), `${split}/civilUnrestPublic/ship-shepherd`)));
    await assertFails(getDoc(doc(as('bravo'), `${split}/civilUnrestPublic/ship-dione`)));
  });

  it('keep the fleet-wide list readable once the parts have rejoined', async () => {
    await assertSucceeds(getDoc(doc(as('bravo'), `${rejoined}/civilUnrestPublic/current`)));
    await assertSucceeds(getDoc(doc(as('bravo'), `${rejoined}/civilUnrestPublic/ship-dione`)));
  });
});

describe('private team grievances', () => {
  it('give a union team only the grievance of its ship in the reader part', async () => {
    await assertSucceeds(getDoc(doc(as('union'), `${split}/civilUnrestGrievances/shepherd`)));
    await assertFails(getDoc(doc(as('union'), `${split}/civilUnrestGrievances/icebreaker`)));
    await assertSucceeds(getDoc(doc(as('union'), `${rejoined}/civilUnrestGrievances/icebreaker`)));
  });
});

describe('session events', () => {
  it('are facilitator-only', async () => {
    await assertSucceeds(getDoc(doc(as('gm'), `${split}/events/confetti-1`)));
    await assertSucceeds(getDocs(collection(as('gm'), `${split}/events`)));
    for (const uid of ['alpha', 'bravo', 'press']) {
      await assertFails(getDoc(doc(as(uid), `${split}/events/confetti-1`)));
      await assertFails(getDocs(collection(as(uid), `${split}/events`)));
    }
  });
});

describe('damage draws', () => {
  it('give a member only the draws of ships in their own part', async () => {
    await assertSucceeds(getDoc(doc(as('bravo'), `${split}/damageDraws/draw-shepherd`)));
    await assertFails(getDoc(doc(as('alpha'), `${split}/damageDraws/draw-shepherd`)));
    await assertSucceeds(getDocs(query(collection(as('alpha'), `${split}/damageDraws`), where('shipId', '==', 'aegis'))));
    await assertFails(getDocs(query(collection(as('alpha'), `${split}/damageDraws`), where('shipId', '==', 'shepherd'))));
    await assertFails(getDocs(collection(as('alpha'), `${split}/damageDraws`)));
    await assertSucceeds(getDocs(collection(as('gm'), `${split}/damageDraws`)));
  });

  it('give every member the whole log once the parts have rejoined', async () => {
    await assertSucceeds(getDocs(collection(as('bravo'), `${rejoined}/damageDraws`)));
  });
});

describe('seats', () => {
  it('give a member only the seats of ships in their own part, and their own seat', async () => {
    await assertSucceeds(getDoc(doc(as('bravo'), `${split}/seats/shepherd-captain`)));
    await assertSucceeds(getDoc(doc(as('bravo'), `${split}/seats/joint-engineering-shepherd-icebreaker`)));
    await assertFails(getDoc(doc(as('alpha'), `${split}/seats/shepherd-captain`)));
    await assertFails(getDoc(doc(as('alpha'), `${split}/seats/joint-engineering-shepherd-icebreaker`)));
    await assertSucceeds(getDocs(query(collection(as('alpha'), `${split}/seats`), where('factionId', 'in', ['aegis', 'dione']))));
    await assertFails(getDocs(collection(as('alpha'), `${split}/seats`)));
    await assertSucceeds(getDocs(collection(as('gm'), `${split}/seats`)));
  });

  it('give a member its own seats by a holder query, the union seat included, and no one else\'s', async () => {
    // The client reads a union seat this way: it names no ship of any part (#645 S3).
    await assertSucceeds(getDocs(query(collection(as('bravo'), `${split}/seats`), where('holderUid', '==', 'bravo'))));
    await assertFails(getDocs(query(collection(as('alpha'), `${split}/seats`), where('holderUid', '==', 'bravo'))));
  });

  it('give every member every seat once the parts have rejoined', async () => {
    await assertSucceeds(getDocs(collection(as('alpha'), `${rejoined}/seats`)));
  });
});

describe('Press intake', () => {
  it('gives the Press Officer only the entries from ships in the Press part', async () => {
    await assertSucceeds(getDoc(doc(as('press'), `${split}/pressLog/press-dione`)));
    await assertFails(getDoc(doc(as('press'), `${split}/pressLog/press-shepherd`)));
    await assertSucceeds(getDocs(query(collection(as('press'), `${split}/pressLog`),
      where('audienceShipId', 'in', ['aegis', 'dione']))));
    await assertFails(getDocs(collection(as('press'), `${split}/pressLog`)));
  });

  it('gives the Press Officer the whole intake once the parts have rejoined', async () => {
    await assertSucceeds(getDocs(collection(as('press'), `${rejoined}/pressLog`)));
  });
});

describe('ship confetti dispensers', () => {
  // A dispenser pop is news from its ship; another part must not see it (#645 N2).
  it('give a member only the dispensers of ships in their own part, and the SNN dispenser', async () => {
    await assertSucceeds(getDoc(doc(as('alpha'), `${split}/shipConfetti/aegis`)));
    await assertFails(getDoc(doc(as('alpha'), `${split}/shipConfetti/shepherd`)));
    await assertSucceeds(getDoc(doc(as('bravo'), `${split}/shipConfetti/shepherd`)));
    await assertSucceeds(getDoc(doc(as('press'), `${split}/shipConfetti/snn-press-shuttle`)));
    await assertSucceeds(getDoc(doc(as('gm'), `${split}/shipConfetti/shepherd`)));
  });

  it('give every member every dispenser once the parts have rejoined', async () => {
    await assertSucceeds(getDoc(doc(as('alpha'), `${rejoined}/shipConfetti/shepherd`)));
  });
});

// 655-A-parity: while the facilitator rules on a pursuit emergency in one part,
// the whole fleet is paused, and communication between parts is restricted
// (Facilitator's Guide, "Other adjudications"). The paused part's ships live on
// the facilitator-only session root and the parts at risk in the server-only
// navigation authority; members of either part read only their projection.
describe('pursuit emergency pause', () => {
  const pausedPath = 'sessions/split-paused';
  const marker = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 3,
    openedAt: '2026-12-03T10:00:00.000Z' };

  beforeAll(async () => {
    await seedSession(pausedPath, {
      'fleet-1': { vesselIds: ['aegis', 'dione', 'icebreaker'], memberUids: ['alpha', 'press', 'gm'] },
      'fleet-2': { vesselIds: ['shepherd', 'quellon'], memberUids: ['bravo', 'union'] },
    });
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db, pausedPath), { pursuitEmergencyWindow: marker,
        pursuitEmergencyPausedShipIds: ['shepherd', 'quellon'] }, { merge: true });
      await setDoc(doc(db, `${pausedPath}/serverState/navigation`), {
        pursuitEmergencyWindow: { ...marker, navigationRevision: 4, groupIds: ['fleet-2'] },
      });
    });
  });

  it('keeps the paused ships and parts away from members of either part', async () => {
    for (const uid of ['alpha', 'press', 'bravo', 'union']) {
      await assertFails(getDoc(doc(as(uid), pausedPath)));
      await assertFails(getDoc(doc(as(uid), `${pausedPath}/serverState/navigation`)));
    }
    await assertSucceeds(getDoc(doc(as('gm'), pausedPath)));
  });
});
