#!/usr/bin/env node
// Reports the GitHub Actions minutes this account has used and has left in the
// current billing month: `npm run ci:minutes [-- --included N]`. It asks gh for
// the account login and the account's billing usage report, which needs the
// `user` token scope. Without that scope it names the owner action that grants
// it and exits non-zero rather than guess. It never reads or prints a token.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Monthly included minutes for private repositories on GitHub Free. */
export const GITHUB_FREE_INCLUDED_MINUTES = 2000;
export const SCOPE_OWNER_ACTION = 'gh auth refresh -h github.com -s user';

// Hosted Windows and macOS runners use included minutes at 2x and 10x.
const RUNNER_MULTIPLIERS = [[/\bwindows\b/i, 2], [/\bmac ?os\b/i, 10]];

function multiplierFor(sku) {
  return RUNNER_MULTIPLIERS.find(([pattern]) => pattern.test(sku))?.[1] ?? 1;
}

/** Included-minute use of the Actions runner minutes in `usage` dated in year-month. */
export function actionsMinutesUsed(usage, { year, month }) {
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  return (usage?.usageItems ?? [])
    .filter((item) => String(item.product).toLowerCase() === 'actions'
      && String(item.unitType).toLowerCase() === 'minutes'
      && String(item.date).startsWith(prefix))
    .reduce((total, item) => total + Number(item.quantity) * multiplierFor(String(item.sku)), 0);
}

const count = (value) => Math.round(value).toLocaleString('en-US');

/** `gh` is { login(), billingUsage(login, { year, month }) }; returns { code, message }. */
export async function actionsMinutesReport({ gh, now = new Date(), included = GITHUB_FREE_INCLUDED_MINUTES }) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const label = `${year}-${String(month).padStart(2, '0')}`;
  let usage;
  try {
    usage = await gh.billingUsage(await gh.login(), { year, month });
  } catch (error) {
    const detail = `${error.stderr ?? ''}\n${error.message ?? ''}`;
    if (detail.includes('-s user') || /needs the "user" scope/.test(detail)) {
      return {
        code: 1,
        message: [
          'Actions minutes are unknown: the GitHub token lacks the `user` scope that the billing usage report needs.',
          `Owner action: run \`${SCOPE_OWNER_ACTION}\`, then rerun npm run ci:minutes.`,
        ].join('\n'),
      };
    }
    return { code: 1, message: `Actions minutes are unknown: gh could not read the billing usage report.\n${detail.trim()}` };
  }
  const used = actionsMinutesUsed(usage, { year, month });
  const remaining = Math.max(0, included - used);
  const over = used > included ? `, ${count(used - included)} over` : '';
  return {
    code: 0,
    message: `Actions minutes for ${label} (UTC calendar month): ${count(used)} of ${count(included)} included minutes used, ${count(remaining)} remaining${over}.`,
  };
}

async function gh(args) {
  const { stdout } = await execFileAsync('gh', args, { encoding: 'utf8' });
  return stdout;
}

export const ghCli = {
  async login() {
    return (await gh(['api', 'user', '--jq', '.login'])).trim();
  },
  async billingUsage(login, { year, month }) {
    return JSON.parse(await gh(['api', `/users/${encodeURIComponent(login)}/settings/billing/usage?year=${year}&month=${month}`]));
  },
};

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const { values } = parseArgs({ options: { included: { type: 'string' } } });
  const included = values.included === undefined ? GITHUB_FREE_INCLUDED_MINUTES : Number(values.included);
  if (!Number.isFinite(included) || included < 0) {
    console.error('--included takes a whole number of minutes.');
    process.exitCode = 2;
  } else {
    const { code, message } = await actionsMinutesReport({ gh: ghCli, included });
    (code === 0 ? console.log : console.error)(message);
    process.exitCode = code;
  }
}
