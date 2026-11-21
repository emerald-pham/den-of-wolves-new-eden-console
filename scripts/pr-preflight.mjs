#!/usr/bin/env node
// Runs the required `closing-keywords` check locally before a pull request is
// opened or edited: `npm run pr:preflight -- --title TEXT --body-file PATH
// [--base REF] [--head REF]`. It hands the title, the body file and the
// base..head commit range to scripts/pr-closing-keywords.mjs exactly as the PR
// body workflow does, so the rules and the message are the required check's own.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const CHECK_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'pr-closing-keywords.mjs');
const USAGE = 'Usage: npm run pr:preflight -- --title TEXT --body-file PATH [--base origin/main] [--head HEAD]';

class UsageError extends Error {}

function commitSha(ref) {
  const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' });
  if (result.status !== 0) throw new UsageError(`Cannot resolve ${ref} to a commit. Fetch it first, or pass another --base or --head.`);
  return result.stdout.trim();
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        title: { type: 'string' },
        'body-file': { type: 'string' },
        base: { type: 'string', default: 'origin/main' },
        head: { type: 'string', default: 'HEAD' },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  if (values.title === undefined) throw new UsageError('Pass the pull request title with --title.');
  if (values['body-file'] === undefined) throw new UsageError('Pass the pull request body with --body-file.');

  let body;
  try {
    body = readFileSync(values['body-file'], 'utf8');
  } catch (error) {
    throw new UsageError(`Cannot read --body-file ${values['body-file']}: ${error.message}`);
  }

  const result = spawnSync(process.execPath, [CHECK_SCRIPT], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PR_TITLE: values.title,
      PR_BODY: body,
      PR_BASE_SHA: commitSha(values.base),
      PR_HEAD_SHA: commitSha(values.head),
    },
  });
  return result.status ?? 1;
}

try {
  process.exitCode = main();
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`${error.message}\n${USAGE}`);
  process.exitCode = 2;
}
