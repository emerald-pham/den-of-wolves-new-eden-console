import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, it } from 'vitest';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet; ticket 654). A member who joins mid-split
// with no role, seat or console waits in a holding area: the server keeps them
// in fleet-1 (#646), but they belong to no part and read no part's roster or
// records until the facilitator's role assignment places them with their ship.
// fleet-1 holds AEGIS and the Dione; fleet-2 holds the Shepherd and the Quellon.

const [host = '127.0.0.1', port = '8080'] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
let env: RulesTestEnvironment;
const split = 'sessions/split-late-joiner';
const legacy = 'sessions/split-late-joiner-legacy-report';
const rejoined = 'sessions/rejoined-late-joiner';
const ships = ['aegis', 'dione', 'shepherd', 'quellon'];
const as = (uid: string) => env.authenticatedContext(uid).firestore();
const roleless = { assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null };

async function seedSession(path: string, groups: Readonly<Record<string, { vesselIds: string[]; memberUids: string[] }>>,
  options: { readonly reportAudience: boolean }) {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const groupOf = (uid: string) => Object.entries(groups).find(([, group]) => group.memberUids.includes(uid))?.[0];
    await setDoc(doc(db, path), { phase: 'active', ownerUid: 'gm', activeVesselIds: ships, fleetPartitionRevision: 2 });
    for (const [uid, role, extra] of [
      ['alpha', 'player', { assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' }],
      ['bravo', 'player', { assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' }],
      ['newcomer', 'player', roleless],
      // A late joiner the facilitator has placed with the Quellon (#646).
      ['placed', 'player', { ...roleless, replacementRoleId: 'quellon-explorer' }],
      ['gm', 'gm', {}],
    ] as const) {
      await setDoc(doc(db, `${path}/players/${uid}`), { uid, role, connected: true, fleetGroupId: groupOf(uid), ...extra });
    }
    for (const [id, group] of Object.entries(groups)) {
      await setDoc(doc(db, `${path}/fleetGroups/${id}`), { id, ...group });
    }
    await setDoc(doc(db, `${path}/crisisReports/current`), {
      sessionId: path.split('/')[1], crisisId: 'outbreak-1', crisisKind: 'disease-outbreak', state: 'delivered',
      revision: 2, title: 'Disease outbreak', body: 'AEGIS reports an outbreak.',
      ...(options.reportAudience ? { audienceShipIds: ['dione', 'aegis'] } : {}),
    });
    for (const shipId of ['aegis', 'shepherd']) {
      await setDoc(doc(db, `${path}/civilUnrestPublic/ship-${shipId}`), {
        type: 'civil-unrest-public-ship', sessionId: 's', crisisId: 'unrest', state: 'delivered', revision: 3,
        shipId, text: `${shipId} public`, grievanceRevision: 1,
      });
      await setDoc(doc(db, `${path}/damageDraws/draw-${shipId}`), {
        type: 'damage', shipId, card: 'A♠', systemId: 'reactor', systemName: 'Reactor', createdAt: new Date(),
      });
    }
    for (const [roleId, factionId, holderUid] of [['admiral', 'aegis', 'alpha'], ['shepherd-captain', 'shepherd', 'bravo']] as const) {
      await setDoc(doc(db, `${path}/seats/${roleId}`), { roleId, label: roleId, factionId, status: 'claimed', holderUid, claimedAt: null });
    }
    for (const [shuttleId, fleetGroupId, destinationShipId] of [['starlight', 'fleet-1', 'dione'], ['hummingbird', 'fleet-2', 'shepherd']] as const) {
      await setDoc(doc(db, `${path}/shuttleDepartures/${shuttleId}`), {
        shuttleId, status: 'requested', fleetGroupId: groups[fleetGroupId] ? fleetGroupId : 'fleet-1', destinationShipId,
      });
    }
    for (const groupId of Object.keys(groups)) {
      await setDoc(doc(db, `${path}/fleetGroupEvents/${groupId}/events/ecm-1`), {
        sessionId: path.split('/')[1], groupId, type: 'endeavour-ecm-device-used',
      });
    }
  });
}

const splitGroups = {
  'fleet-1': { vesselIds: ['aegis', 'dione'], memberUids: ['alpha', 'newcomer', 'gm'] },
  'fleet-2': { vesselIds: ['shepherd', 'quellon'], memberUids: ['bravo', 'placed'] },
};

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'dow-split-late-joiner-rules-test',
    firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') } });
  await seedSession(split, splitGroups, { reportAudience: true });
  await seedSession(legacy, splitGroups, { reportAudience: false });
  await seedSession(rejoined, { 'fleet-1': { vesselIds: ships, memberUids: ['alpha', 'bravo', 'newcomer', 'placed', 'gm'] } },
    { reportAudience: true });
});
afterAll(async () => { await env?.cleanup(); });

describe('a member held for placement during a split', () => {
  it('reads no part\'s roster, but still reads their own player record', async () => {
    await assertFails(getDocs(query(collection(as('newcomer'), `${split}/players`),
      where('connected', '==', true), where('fleetGroupId', '==', 'fleet-1'))));
    await assertFails(getDoc(doc(as('newcomer'), `${split}/players/alpha`)));
    await assertSucceeds(getDoc(doc(as('newcomer'), `${split}/players/newcomer`)));
    await assertSucceeds(getDocs(query(collection(as('alpha'), `${split}/players`),
      where('connected', '==', true), where('fleetGroupId', '==', 'fleet-1'))));
  });

  it('reads no part\'s seats', async () => {
    await assertFails(getDoc(doc(as('newcomer'), `${split}/seats/admiral`)));
    await assertFails(getDocs(query(collection(as('newcomer'), `${split}/seats`), where('factionId', 'in', ['aegis', 'dione']))));
  });

  it('reads no crisis report, including one written without an audience', async () => {
    await assertFails(getDoc(doc(as('newcomer'), `${split}/crisisReports/current`)));
    await assertFails(getDoc(doc(as('newcomer'), `${legacy}/crisisReports/current`)));
    await assertSucceeds(getDoc(doc(as('alpha'), `${split}/crisisReports/current`)));
    await assertSucceeds(getDoc(doc(as('bravo'), `${legacy}/crisisReports/current`)));
  });

  it('reads no part\'s public grievances or damage cards', async () => {
    await assertFails(getDoc(doc(as('newcomer'), `${split}/civilUnrestPublic/ship-aegis`)));
    await assertFails(getDoc(doc(as('newcomer'), `${split}/damageDraws/draw-aegis`)));
    await assertFails(getDocs(query(collection(as('newcomer'), `${split}/damageDraws`), where('shipId', '==', 'aegis'))));
  });

  it('reads no part\'s shuttle routes or group events', async () => {
    await assertFails(getDoc(doc(as('newcomer'), `${split}/shuttleDepartures/starlight`)));
    await assertFails(getDoc(doc(as('newcomer'), `${split}/fleetGroupEvents/fleet-1/events/ecm-1`)));
    await assertSucceeds(getDoc(doc(as('alpha'), `${split}/shuttleDepartures/starlight`)));
    await assertSucceeds(getDoc(doc(as('alpha'), `${split}/fleetGroupEvents/fleet-1/events/ecm-1`)));
  });

  // Not specific to #654: the session root is GM-only for every member. The held
  // member's ticker is withheld by the member-session callable (memberSessionLateJoiner.test.ts).
  it('is denied the GM-only session root, like every member', async () => {
    await assertFails(getDoc(doc(as('newcomer'), split)));
  });
});

describe('a late joiner placed with their ship', () => {
  it('reads their own part and nothing of fleet-1', async () => {
    await assertSucceeds(getDocs(query(collection(as('placed'), `${split}/players`),
      where('connected', '==', true), where('fleetGroupId', '==', 'fleet-2'))));
    await assertFails(getDocs(query(collection(as('placed'), `${split}/players`),
      where('connected', '==', true), where('fleetGroupId', '==', 'fleet-1'))));
    await assertSucceeds(getDoc(doc(as('placed'), `${split}/seats/shepherd-captain`)));
    await assertFails(getDoc(doc(as('placed'), `${split}/seats/admiral`)));
    await assertFails(getDoc(doc(as('placed'), `${split}/crisisReports/current`)));
    await assertSucceeds(getDoc(doc(as('placed'), `${split}/damageDraws/draw-shepherd`)));
    await assertFails(getDoc(doc(as('placed'), `${split}/damageDraws/draw-aegis`)));
    await assertFails(getDoc(doc(as('placed'), `${split}/shuttleDepartures/starlight`)));
    await assertFails(getDoc(doc(as('placed'), `${split}/fleetGroupEvents/fleet-1/events/ecm-1`)));
  });
});

describe('a roleless member once the parts have rejoined', () => {
  it('reads the whole fleet as before', async () => {
    await assertSucceeds(getDocs(query(collection(as('newcomer'), `${rejoined}/players`),
      where('connected', '==', true), where('fleetGroupId', '==', 'fleet-1'))));
    await assertSucceeds(getDocs(collection(as('newcomer'), `${rejoined}/seats`)));
    await assertSucceeds(getDoc(doc(as('newcomer'), `${rejoined}/crisisReports/current`)));
    await assertSucceeds(getDocs(collection(as('newcomer'), `${rejoined}/damageDraws`)));
  });
});
