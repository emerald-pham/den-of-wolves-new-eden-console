// Vitest project for the command-receipt case table against the Firestore
// emulator. The default Functions project excludes these files; run them
// through `node scripts/test-command-receipt.emulator.mjs`.
import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

if (!/^[\w.:-]+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
  throw new Error('FIRESTORE_EMULATOR_HOST is required; run node scripts/test-command-receipt.emulator.mjs.');
}

export default defineConfig({
  test: {
    name: 'command-receipt-emulator',
    root: fileURLToPath(new URL('..', import.meta.url)),
    environment: 'node',
    include: ['functions/src/**/*.emulator.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
