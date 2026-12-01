// #622: the current-member read against real Firestore transaction locks.
// Run with
// `node scripts/test-command-receipt.emulator.mjs functions/src/memberSessionCallable.emulator.test.ts`
// after `npm run emulators:configure -- auto`; the default Functions project
// excludes it because it needs the Firestore emulator.
//
// PC10.7 sessfix proofs saw `resumeSession` fail with "Transaction lock
// timeout" while concurrent `getCurrentMemberSession` reads held the session
// and player documents. A member read writes nothing, so it must not hold a
// lock that a session writer has to wait for.
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { type DocumentSnapshot, type Firestore, getFirestore } from 'firebase-admin/firestore';
import { beforeEach, expect, it } from 'vitest';
import { createCurrentMemberSessionReader } from './memberSessionCallable';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is required; run node scripts/test-command-receipt.emulator.mjs.');
}

const app = initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? 'demo-dow-command-receipts' }, 'member-session-emulator');
const db = getFirestore(app);
let sessionId = '';

/**
 * The real Firestore, except that each transaction the reader opens stays open
 * (its reads done, not yet committed) until the test releases it. Options the
 * reader passes reach Firestore unchanged.
 */
function heldOpenFirestore() {
  let markReadsDone = () => undefined as void;
  let release = () => undefined as void;
  const readsDone = new Promise<void>(resolve => { markReadsDone = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  const held = {
    doc: (path: string) => db.doc(path),
    collection: (path: string) => db.collection(path),
    runTransaction: (<T>(update: (tx: FirebaseFirestore.Transaction) => Promise<T>, options?: object) =>
      db.runTransaction(async tx => {
        const value = await update(tx);
        markReadsDone();
        await released;
        return value;
      }, options)) as Firestore['runTransaction'],
  } as unknown as Firestore;
  return { held, readsDone, release };
}

const settleWithin = <T,>(pending: Promise<T>, ms: number) => Promise.race([
  pending.then(() => 'committed' as const, (error: unknown) => `failed: ${String(error)}` as const),
  new Promise<'still waiting'>(resolve => setTimeout(() => resolve('still waiting'), ms)),
]);

beforeEach(async () => {
  sessionId = `member-read-${randomUUID()}`;
  await Promise.all([
    db.doc(`sessions/${sessionId}`).set({ name: 'Table', phase: 'active', currentTurn: 2,
      activeVesselIds: ['shepherd'], shipResources: { shepherd: { fuel: 3 } } }),
    db.doc(`sessions/${sessionId}/players/u1`).set({ connected: true, role: 'player', fleetGroupId: 'fleet-1',
      connectionGeneration: 4, assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' }),
    db.doc(`sessions/${sessionId}/fleetGroups/fleet-1`).set({ id: 'fleet-1', vesselIds: ['shepherd'], memberUids: ['u1'] }),
  ]);
});

it('lets a resume-style write to the session and player commit while a member read is still open', async () => {
  const { held, readsDone, release } = heldOpenFirestore();
  const read = createCurrentMemberSessionReader({ db: held,
    projectSession: (source: DocumentSnapshot, id: string) => ({ ...source.data(), id }) });
  const member = read({ auth: { uid: 'u1' }, data: { sessionId } });
  await readsDone;

  const resume = db.runTransaction(async tx => {
    tx.update(db.doc(`sessions/${sessionId}`), { deleteAfter: null });
    tx.update(db.doc(`sessions/${sessionId}/players/u1`), { connected: true, connectionGeneration: 5 });
  }, { maxAttempts: 1 });
  const outcome = await settleWithin(resume, 3_000);
  release();
  await resume.catch(() => undefined);

  expect(outcome).toBe('committed');
  await expect(member).resolves.toMatchObject({ actorUid: 'u1', groupId: 'fleet-1', connectionGeneration: 4 });
  expect((await db.doc(`sessions/${sessionId}/players/u1`).get()).get('connectionGeneration')).toBe(5);
}, 30_000);
