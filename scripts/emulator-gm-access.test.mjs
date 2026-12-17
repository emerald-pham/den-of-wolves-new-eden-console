import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMULATOR_GM_PASSWORD, seedEmulatorGmAccess } from './emulator-gm-access.mjs';

test('seeds only the loopback emulator with the test passphrase digest as the emulator owner', async () => {
  const calls = [];
  await seedEmulatorGmAccess({ firestorePort: 8120, projectId: 'demo-gm-seed' }, async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200 };
  });

  assert.equal(EMULATOR_GM_PASSWORD, 'test-gm-passphrase');
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    'http://127.0.0.1:8120/v1/projects/demo-gm-seed/databases/(default)/documents/serverConfig/gmAccess',
  );
  assert.equal(calls[0].init.method, 'PATCH');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer owner');
  // Digest of 'test-gm-passphrase', computed independently with shasum.
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    fields: {
      passwordSha256: { stringValue: '6bf3552f42035f58d855c076cc36110a5b817a2f36a6da926697c8e5d7d06632' },
    },
  });
});

test('fails loudly when the emulator refuses the seed', async () => {
  await assert.rejects(
    seedEmulatorGmAccess({ firestorePort: 8120, projectId: 'demo-gm-seed' }, async () => ({ ok: false, status: 403 })),
    /could not be saved \(403\)/,
  );
});
