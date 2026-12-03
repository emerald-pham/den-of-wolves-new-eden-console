import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet; ticket 644). The per-part ticker streams
// and the Press record live on the session root, which only a current
// facilitator may read. Members receive their own part through the
// getCurrentMemberSession projection; no member may read or write the record.

const [host = '127.0.0.1', port = '8080'] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
let env: RulesTestEnvironment;
const session = 'sessions/split-broadcast';
const pressCopy = 'SNN // CONVOY SIGHTED';
const stream = (text: string) => ({
  revision: 1, nextSequence: 1, replayCursor: 1, queued: [], draining: [], dismissed: [],
  current: { id: 'split-broadcast:fleet-ticker:a1', sequence: 1, source: 'press', priority: 50, text,
    tone: 'normal', gap: 'long', sourceId: 'd1', createdAt: '2026-12-02T10:00:00.000Z' },
});

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'dow-split-broadcast-rules-test',
    firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') } });
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, session), {
      phase: 'active', ownerUid: 'gm', pressHolderUid: 'press',
      pressDispatch: { dispatches: [{ id: 'd1', text: pressCopy }], revision: 1 },
      fleetTicker: { ...stream(pressCopy), split: { salt: 'server-only', sequence: 1,
        parts: { 'fleet-1': stream(pressCopy), 'fleet-2': { ...stream('AIRSPACE CONTROL // AIRSPACE CLOSED'), current: null } } } },
    });
    for (const [uid, role, fleetGroupId] of [
      ['press', 'player', 'fleet-1'], ['crew', 'player', 'fleet-2'], ['gm', 'gm', 'fleet-1'],
    ] as const) {
      await setDoc(doc(db, `${session}/players/${uid}`), {
        uid, sessionId: 'split-broadcast', role, connected: true, fleetGroupId,
        ...(uid === 'press' ? { activeConsoleRoleId: 'press-officer' } : {}),
      });
    }
    await setDoc(doc(db, `${session}/fleetGroups/fleet-1`), { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['press', 'gm'] });
    await setDoc(doc(db, `${session}/fleetGroups/fleet-2`), { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['crew'] });
  });
});
afterAll(async () => { await env?.cleanup(); });

it('lets only the current facilitator read the split ticker record', async () => {
  const facilitator = await assertSucceeds(getDoc(doc(env.authenticatedContext('gm').firestore(), session)));
  expect(facilitator.get('fleetTicker.split.parts.fleet-1.current.text')).toBe(pressCopy);
});

it('denies the stored dispatch to a player in another part of the fleet', async () => {
  await assertFails(getDoc(doc(env.authenticatedContext('crew').firestore(), session)));
});

it('denies the raw record even to the Press Officer, whose part reads through the projection', async () => {
  await assertFails(getDoc(doc(env.authenticatedContext('press').firestore(), session)));
});

it('denies every member a write that would move a dispatch into another part', async () => {
  for (const uid of ['press', 'crew']) {
    const db = env.authenticatedContext(uid).firestore();
    await assertFails(updateDoc(doc(db, session), { 'fleetTicker.split.parts.fleet-2': stream(pressCopy) }));
    await assertFails(updateDoc(doc(db, session), { pressDispatch: { dispatches: [], revision: 2 } }));
  }
});
