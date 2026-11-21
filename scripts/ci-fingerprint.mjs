#!/usr/bin/env node
// Computes the CI policy fingerprint that scripts/local-ci-handoff.mjs accepts.
// `node scripts/ci-fingerprint.mjs` checks the recorded value; `--write`
// records the current one after a reviewed CI contract change.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const POLICY_FILES = Object.freeze([
  '.github/workflows/ci.yml',
  'package.json',
  'package-lock.json',
  'functions/package.json',
  'functions/package-lock.json',
  'scripts/ci-changed-paths.mjs',
  'scripts/risk-gates.mjs',
  'scripts/tracker-paths.mjs',
  'scripts/install-git-hooks.mjs',
  '.githooks/pre-push',
]);

const HANDOFF_PATH = 'scripts/local-ci-handoff.mjs';
const SUPPORTED_LINE = /^const SUPPORTED_CI_FINGERPRINT = '([0-9a-f]{64})';$/m;

// The application version changes with every player-facing release; it is not
// part of the CI contract, so it is blanked before the root package files hash.
const VERSION_BLANKED_FILES = Object.freeze({
  'package.json': (manifest) => { delete manifest.version; },
  'package-lock.json': (lockfile) => {
    delete lockfile.version;
    if (lockfile.packages?.['']) delete lockfile.packages[''].version;
  },
});

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function policyFileDigest(relativePath, bytes) {
  const blankVersion = VERSION_BLANKED_FILES[relativePath];
  if (!blankVersion) return sha256(bytes);
  const parsed = JSON.parse(bytes.toString('utf8'));
  blankVersion(parsed);
  return sha256(JSON.stringify(parsed));
}

/**
 * `readPolicyFile(relativePath)` returns a policy file's bytes; by default it
 * reads the working tree, and a caller may read another tree, such as a commit.
 */
function policyFingerprint(cwd, readPolicyFile = (relativePath) => readFileSync(resolve(cwd, relativePath))) {
  const hash = createHash('sha256');
  for (const relativePath of POLICY_FILES) {
    hash.update(`${relativePath}\0${policyFileDigest(relativePath, Buffer.from(readPolicyFile(relativePath)))}\n`);
  }
  return hash.digest('hex');
}

/** The fingerprint recorded in the text of scripts/local-ci-handoff.mjs. */
function supportedFingerprintIn(handoffText) {
  const match = String(handoffText).match(SUPPORTED_LINE);
  if (!match) throw new Error(`${HANDOFF_PATH} has no single SUPPORTED_CI_FINGERPRINT line.`);
  return match[1];
}

function readSupportedFingerprint(cwd) {
  return supportedFingerprintIn(readFileSync(resolve(cwd, HANDOFF_PATH), 'utf8'));
}

function writeSupportedFingerprint(cwd) {
  const path = resolve(cwd, HANDOFF_PATH);
  const text = readFileSync(path, 'utf8');
  if (!SUPPORTED_LINE.test(text)) throw new Error(`${HANDOFF_PATH} has no single SUPPORTED_CI_FINGERPRINT line.`);
  const fingerprint = policyFingerprint(cwd);
  writeFileSync(path, text.replace(SUPPORTED_LINE, `const SUPPORTED_CI_FINGERPRINT = '${fingerprint}';`));
  return fingerprint;
}

export { POLICY_FILES, policyFingerprint, readSupportedFingerprint, supportedFingerprintIn, writeSupportedFingerprint };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cwd = process.cwd();
  try {
    if (process.argv.includes('--write')) {
      process.stdout.write(`Recorded supported CI fingerprint ${writeSupportedFingerprint(cwd)} in ${HANDOFF_PATH}.\n`);
    } else {
      const actual = policyFingerprint(cwd);
      const supported = readSupportedFingerprint(cwd);
      if (actual === supported) {
        process.stdout.write(`Supported CI fingerprint matches: ${actual}\n`);
      } else {
        process.stderr.write(`CI fingerprint ${actual} differs from the supported ${supported}. ` +
          'After reviewing the CI contract change, record it with `npm run ci:fingerprint -- --write`.\n');
        process.exitCode = 1;
      }
    }
  } catch (error) {
    process.stderr.write(`ci:fingerprint stopped: ${error.message}\n`);
    process.exitCode = 1;
  }
}
