// Seed the emulator's server-only GM access config so emulator rehearsals can
// log in as GM. The passphrase is test-only: production reads its own digest
// from serverConfig/gmAccess, which no repository file holds. The digest was
// computed independently with `printf '%s' 'test-gm-passphrase' | shasum -a 256`.
export const EMULATOR_GM_PASSWORD = 'test-gm-passphrase';
const EMULATOR_GM_PASSWORD_SHA256 = '6bf3552f42035f58d855c076cc36110a5b817a2f36a6da926697c8e5d7d06632';

export async function seedEmulatorGmAccess({ firestorePort, projectId }, fetcher = fetch) {
  const response = await fetcher(
    `http://127.0.0.1:${firestorePort}/v1/projects/${projectId}/databases/(default)/documents/serverConfig/gmAccess`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ fields: { passwordSha256: { stringValue: EMULATOR_GM_PASSWORD_SHA256 } } }),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) throw Error(`Emulator GM access config could not be saved (${response.status}).`);
}
