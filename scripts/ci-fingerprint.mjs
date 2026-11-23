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
/** The one line of HANDOFF_PATH that records the supported fingerprint. */
const SUPPORTED_FINGERPRINT_LINE = /^const SUPPORTED_CI_FINGERPRINT = '([0-9a-f]{64})';$/;
const SUPPORTED_LINE = new RegExp(SUPPORTED_FINGERPRINT_LINE.source, 'm');

// The application version changes with every player-facing release; it is not
// part of the CI contract. These are the JSON key paths that hold it, in the
// root package files; every other byte of those files still counts.
const APP_VERSION_PATHS = Object.freeze({
  'package.json': Object.freeze([Object.freeze(['version'])]),
  'package-lock.json': Object.freeze([Object.freeze(['version']), Object.freeze(['packages', '', 'version'])]),
});

const JSON_LITERAL = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** The [start, end) text spans of the string values at `paths` in JSON `text`. */
function jsonStringSpans(text, paths) {
  JSON.parse(text);
  const wanted = new Set(paths.map((path) => JSON.stringify(path)));
  const spans = [];
  let index = 0;
  const skipSpace = () => { while (index < text.length && ' \t\n\r'.includes(text[index])) index += 1; };
  const expect = (character) => {
    if (text[index] !== character) throw new Error(`Unexpected JSON at offset ${index}.`);
    index += 1;
  };
  const string = () => {
    const start = index;
    expect('"');
    while (text[index] !== '"') index += text[index] === '\\' ? 2 : 1;
    index += 1;
    return { start, end: index, value: JSON.parse(text.slice(start, index)) };
  };
  const value = (path) => {
    skipSpace();
    if (text[index] === '{' || text[index] === '[') {
      const object = text[index] === '{';
      index += 1;
      skipSpace();
      if (text[index] === (object ? '}' : ']')) { index += 1; return; }
      for (let item = 0; ; item += 1) {
        skipSpace();
        let key = item;
        if (object) {
          key = string().value;
          skipSpace();
          expect(':');
        }
        value([...path, key]);
        skipSpace();
        if (text[index] === ',') { index += 1; continue; }
        expect(object ? '}' : ']');
        return;
      }
    }
    if (text[index] === '"') {
      const span = string();
      if (wanted.has(JSON.stringify(path))) spans.push([span.start, span.end]);
      return;
    }
    JSON_LITERAL.lastIndex = index;
    if (!JSON_LITERAL.test(text)) throw new Error(`Unexpected JSON at offset ${index}.`);
    index = JSON_LITERAL.lastIndex;
  };
  value([]);
  return spans;
}

/**
 * Rewrites the application version of a root package file in place, leaving
 * every other byte as written. Other files are returned unchanged.
 */
function withAppVersion(relativePath, text, version) {
  const paths = APP_VERSION_PATHS[relativePath];
  if (!paths) return text;
  let output = text;
  for (const [start, end] of jsonStringSpans(text, paths).sort((left, right) => right[0] - left[0])) {
    output = `${output.slice(0, start)}${JSON.stringify(version)}${output.slice(end)}`;
  }
  return output;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function policyFileDigest(relativePath, bytes) {
  if (!APP_VERSION_PATHS[relativePath]) return sha256(bytes);
  return sha256(withAppVersion(relativePath, bytes.toString('utf8'), ''));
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

export {
  HANDOFF_PATH,
  POLICY_FILES,
  SUPPORTED_FINGERPRINT_LINE,
  policyFingerprint,
  readSupportedFingerprint,
  supportedFingerprintIn,
  withAppVersion,
  writeSupportedFingerprint,
};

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
