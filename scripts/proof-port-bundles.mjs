#!/usr/bin/env node
// Bundles every browser proof harness's component fixture with esbuild, without
// a browser and without writing files, so a stale inert port (a stub that lacks
// an export the real component now imports) fails in seconds instead of in CI's
// Playwright step. `node scripts/proof-port-bundles.mjs [--scripts-dir DIR]`
// prints any failures; src/proofPortBundles.test.ts runs it in the unit suite.
//
// Convention: a harness `scripts/NAME.browser.test.mjs` keeps its esbuild
// options in `scripts/NAME.proof-bundle.mjs`, which exports `proofBundles`, a
// record of bundle name -> async function returning the esbuild build options.
// A harness that registers esbuild ports itself (`onResolve(`) is reported, so a
// new harness is either bundled here or told how to be.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const DEFAULT_SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const BUNDLE_SUFFIX = '.proof-bundle.mjs';
const HARNESS_SUFFIX = '.browser.test.mjs';
const MISSING_EXPORT = /^No matching export in "([^"]+?):([^"]+)" for import "([^"]+)"$/;

function describeError(message) {
  const missing = MISSING_EXPORT.exec(message);
  if (!missing) return message;
  const [, namespace, module, name] = missing;
  return `port "${module}" (${namespace}) is missing export "${name}"`;
}

/** Bundles every proof-port fixture under `scriptsDir`; returns what was checked and every failure. */
export async function checkProofPortBundles({ scriptsDir = DEFAULT_SCRIPTS_DIR } = {}) {
  const files = (await readdir(scriptsDir)).sort();
  const checked = [];
  const failures = [];
  for (const harness of files.filter(name => name.endsWith(HARNESS_SUFFIX))) {
    if (!(await readFile(join(scriptsDir, harness), 'utf8')).includes('onResolve(')) continue;
    const bundleModule = harness.slice(0, -HARNESS_SUFFIX.length) + BUNDLE_SUFFIX;
    failures.push(`${harness}: defines esbuild ports inline; export its build options from ${bundleModule}`);
  }
  for (const file of files.filter(name => name.endsWith(BUNDLE_SUFFIX))) {
    const harness = file.slice(0, -BUNDLE_SUFFIX.length) + HARNESS_SUFFIX;
    const { proofBundles } = await import(pathToFileURL(join(scriptsDir, file)).href);
    for (const [bundle, options] of Object.entries(proofBundles)) {
      checked.push({ harness, bundle });
      try {
        await build({ ...(await options()), write: false, logLevel: 'silent' });
      } catch (error) {
        const messages = error?.errors?.length ? error.errors.map(entry => entry.text) : [String(error?.message ?? error)];
        for (const message of messages) failures.push(`${harness} › ${bundle}: ${describeError(message)}`);
      }
    }
  }
  return { checked, failures };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { 'scripts-dir': { type: 'string' } } });
  const { checked, failures } = await checkProofPortBundles({ scriptsDir: values['scripts-dir'] });
  for (const failure of failures) console.error(failure);
  console.log(`Bundled ${checked.length} proof-port fixture(s); ${failures.length} failure(s).`);
  process.exitCode = failures.length ? 1 : 0;
}
