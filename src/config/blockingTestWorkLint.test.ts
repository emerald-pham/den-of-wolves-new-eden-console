// @vitest-environment node
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

type LintMessage = { ruleId: string | null; message: string };
type LintEngine = { lintText(code: string, options: { filePath: string }): Promise<Array<{ messages: LintMessage[] }>> };
const { ESLint } = createRequire(import.meta.url)('eslint') as { ESLint: new () => LintEngine };

// A test that runs a synchronous subprocess holds its vitest worker. Under
// full-suite load enough of that work outlasts the worker RPC timeout, so the
// repository lint config flags it unless the test yields first or the line
// carries an allowlist comment with a reason.
async function blockingWorkFindings(code: string, filePath = 'src/blockingFixture.test.ts') {
  const [result] = await new ESLint().lintText(code, { filePath });
  if (!result) throw new Error(`ESLint returned no result for ${filePath}`);
  return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax');
}

const UNYIELDED = `
import childProcess, { execFileSync } from 'node:child_process';
it('reads git', () => {
  execFileSync('git', ['status']);
  childProcess.spawnSync('git', ['log']);
});
`;

describe('blocking test work lint guard', () => {
  it('flags synchronous subprocess calls in a test that never yields, and only in test files', async () => {
    const findings = await blockingWorkFindings(UNYIELDED);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.message).toMatch(/yield/i);
    expect(await blockingWorkFindings(UNYIELDED, 'src/blockingFixture.ts')).toEqual([]);
  });

  it('accepts a test that yields a macrotask first, or a call with an allowlist comment', async () => {
    expect(await blockingWorkFindings(`
import { execFileSync } from 'node:child_process';
it('reads git', async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  execFileSync('git', ['status']);
});
`)).toEqual([]);
    expect(await blockingWorkFindings(`
import { execFileSync } from 'node:child_process';
it('reads git', () => {
  // eslint-disable-next-line no-restricted-syntax -- one short git query
  execFileSync('git', ['status']);
});
`)).toEqual([]);
  });
});
