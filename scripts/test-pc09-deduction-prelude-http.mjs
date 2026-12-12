import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createPc07AuthenticatedSession } from './pc07-authenticated-session.mjs';
import { runPc09DeductionPrelude } from './pc09-deduction-prelude.mjs';
import { settleCleanup } from './proof-teardown.mjs';

const directory = process.env.PC09_DEDUCTION_EVIDENCE_DIRECTORY;
assert.ok(directory, 'Set an external evidence directory.');
await mkdir(directory, { recursive: true });
const f = await createPc07AuthenticatedSession('PC09 authenticated deduction prelude', 20, {
  keepAlive: true,
  expansion: 'capybara',
  capybaraEnabled: true,
  explicitLoyaltySetup: {
    wolfAgentRoleId: 'refinery-124-pdf-colonel',
    wolfCultRoleId: 'wing-commander',
    intelligenceAgentRoleId: 'quellon-explorer',
  },
});

try {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the read throws if the fixture has no wolf agent, so it stays as written
  const targetUid = f.loyaltyActors.wolfAgent.localId;
  const result = await runPc09DeductionPrelude(f, { directory });
  assert.equal(result.arrestOutcome, undefined, 'Emulator fixture accounts do not attest physical attendance.');
  console.log(JSON.stringify({ checks: result.checks, actorRoleIds: result.actorRoleIds,
    investigation: result.investigation, arrestCalculation: result.arrestCalculation,
    arrestCase: result.arrestCase, evidencePath: result.evidencePath }, null, 2));
} finally {
  // 0.6.4 (#530): every cleanup step is bounded; a stalled or lost one is CLEANUP_INCOMPLETE, exit 1.
  await settleCleanup([{ name: 'session cleanup', timeoutMs: 120_000, run: () => f.cleanup() }]);
}
