import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionsMinutesReport } from './actions-minutes.mjs';

const NOVEMBER = new Date('2026-11-21T12:00:00Z');
const SCOPE_HINT = 'gh auth refresh -h github.com -s user';

/** A fake gh that answers only for the account login it reports and the month it was asked for. */
function fakeGh({ login = 'octo-owner', usage = {}, usageError } = {}) {
  return {
    async login() {
      return login;
    },
    async billingUsage(account, { year, month }) {
      if (usageError) throw usageError;
      if (account !== login) throw new Error(`asked for ${account}`);
      const answer = usage[`${year}-${month}`];
      if (!answer) throw new Error(`no fake usage for ${year}-${month}`);
      return answer;
    },
  };
}

const item = (date, sku, quantity, extra = {}) => ({
  date,
  product: 'actions',
  sku,
  quantity,
  unitType: 'minutes',
  ...extra,
});

test('reports Actions minutes used and remaining for the current billing month', async () => {
  const report = await actionsMinutesReport({
    now: NOVEMBER,
    gh: fakeGh({
      usage: {
        '2026-11': {
          usageItems: [
            item('2026-11-02', 'Actions Linux', 90),
            item('2026-11-20', 'Actions Linux', 30),
            // Windows and macOS runners use included minutes at 2x and 10x.
            item('2026-11-20', 'Actions Windows', 10),
            item('2026-11-20', 'Actions macOS', 3),
            item('2026-11-20', 'Actions storage', 500, { unitType: 'GigabyteHours' }),
            item('2026-11-20', 'Copilot', 40, { product: 'copilot' }),
            item('2026-10-31', 'Actions Linux', 999),
          ],
        },
      },
    }),
  });
  assert.equal(report.code, 0);
  assert.match(report.message, /\b2026-11\b/);
  assert.match(report.message, /170 of 2,000 included minutes used/);
  assert.match(report.message, /1,830 remaining/);
});

test('reports no minutes remaining, and the overage, once the included minutes are spent', async () => {
  const report = await actionsMinutesReport({
    now: NOVEMBER,
    gh: fakeGh({ usage: { '2026-11': { usageItems: [item('2026-11-20', 'Actions Linux', 2045)] } } }),
  });
  assert.equal(report.code, 0);
  assert.match(report.message, /2,045 of 2,000 included minutes used/);
  assert.match(report.message, /0 remaining/);
  assert.match(report.message, /45 over/);
});

test('reports zero use for a month with no Actions usage yet', async () => {
  const report = await actionsMinutesReport({
    now: NOVEMBER,
    gh: fakeGh({ usage: { '2026-11': { usageItems: [] } } }),
  });
  assert.equal(report.code, 0);
  assert.match(report.message, /0 of 2,000 included minutes used/);
  assert.match(report.message, /2,000 remaining/);
});

test('without the user token scope, names the exact owner action and reports no number', async () => {
  const error = Object.assign(new Error('gh api failed'), {
    stderr: `gh: Not Found (HTTP 404)\ngh: This API operation needs the "user" scope. To request it, run:  ${SCOPE_HINT}\n`,
  });
  const report = await actionsMinutesReport({ now: NOVEMBER, gh: fakeGh({ usageError: error }) });
  assert.notEqual(report.code, 0);
  assert.ok(report.message.includes(SCOPE_HINT), report.message);
  assert.doesNotMatch(report.message, /\d+ of [\d,]+ included|remaining/);
});

test('any other gh failure exits non-zero with gh\'s error and no number', async () => {
  const error = Object.assign(new Error('gh api failed'), { stderr: 'gh: Server Error (HTTP 500)\n' });
  const report = await actionsMinutesReport({ now: NOVEMBER, gh: fakeGh({ usageError: error }) });
  assert.notEqual(report.code, 0);
  assert.match(report.message, /HTTP 500/);
  assert.doesNotMatch(report.message, /remaining/);
});
