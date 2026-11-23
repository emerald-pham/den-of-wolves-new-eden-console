// The command-receipt case table against real Firestore transactions. Run it
// with `node scripts/test-command-receipt.emulator.mjs` after
// `npm run emulators:configure -- auto`; the default Functions project
// excludes it because it needs the Firestore emulator.
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { commandReceiptCaseTable } from './testing/commandReceiptCases';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is required; run node scripts/test-command-receipt.emulator.mjs.');
}

const app = initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? 'demo-dow-command-receipts' }, 'command-receipt-emulator');
const db = getFirestore(app);

commandReceiptCaseTable('Firestore emulator', async () => ({
  sessionId: `command-receipt-${randomUUID()}`,
  db,
  run: (work) => db.runTransaction((tx) => work(tx)),
  seed: async (path, fields) => { await db.doc(path).set(fields); },
  read: async (path) => (await db.doc(path).get()).data(),
  remove: async (path) => { await db.doc(path).delete(); },
  serverTimestamp: () => FieldValue.serverTimestamp(),
}));
