import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, it } from 'vitest';

// E2.1 (#237): only the server commits the terminal transition. No client,
// the GM included, may write the lifecycle phase, the frozen debrief or a
// debrief lifecycle receipt, and receipts are not client-readable.
let env: RulesTestEnvironment;
const session = 'sessions/closure-authority';
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'dow-e2-session-closure-rules',
    firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') } });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, session), { phase: 'debrief', debriefSnapshot: { type: 'session-debrief', cycle: 6 } });
    for (const [uid, role] of [['alice', 'player'], ['gm', 'gm']]) {
      await setDoc(doc(db, `${session}/players/${uid}`), { role, connected: true, fleetGroupId: 'fleet-1' });
    }
    await setDoc(doc(db, `${session}/debriefActions/close-1`), { actorUid: 'gm', action: 'close' });
  });
});
afterAll(async () => { await env?.cleanup(); });

describe('E2.1 server-owned session closure', () => {
  it('denies every client lifecycle, debrief and receipt write', async () => {
    for (const uid of ['alice', 'gm', 'outsider']) {
      const db = env.authenticatedContext(uid).firestore();
      await assertFails(updateDoc(doc(db, session), { phase: 'closed' }));
      await assertFails(updateDoc(doc(db, session), { debriefSnapshot: { type: 'session-debrief', cycle: 1 } }));
      await assertFails(setDoc(doc(db, `${session}/debriefActions/forged-${uid}`), { actorUid: uid, action: 'close' }));
      await assertFails(getDoc(doc(db, `${session}/debriefActions/close-1`)));
    }
  });

  it('keeps the frozen debrief root readable only by the facilitator', async () => {
    await assertSucceeds(getDoc(doc(env.authenticatedContext('gm').firestore(), session)));
    await assertFails(getDoc(doc(env.authenticatedContext('alice').firestore(), session)));
  });
});
