import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { resolve as resolvePath, sep } from 'node:path';
import { promisify } from 'node:util';
import { ALL_DEPLOYMENT_TARGETS, exportedFunctionNamesAt } from './deployment-targets.mjs';

const execFileAsync = promisify(execFile);
export const PUBLIC_FUNCTIONS = Object.freeze([
  'triggerDradisContact',
  'startSinglePlayerDemo',
  'repairConsolesFromBlacksmith',
  'upgradeEndeavourFieldTargets',
]);
export const PRIVATE_FUNCTIONS = Object.freeze([
  'parkShuttlesAtAirspaceClosure',
]);
// Gen 2 IAM is backed by Cloud Run; only its Cloud Run invoker role proves the
// deployed callable is publicly reachable.
export const PUBLIC_INVOKER_ROLES = Object.freeze([
  'roles/run.invoker',
]);
const PUBLIC_MEMBERS = Object.freeze(['allUsers', 'allAuthenticatedUsers']);

function targetList(targets) {
  return [...new Set(String(targets).split(',').map((target) => target.trim()).filter(Boolean))];
}

function functionName(record) {
  return String(record?.name ?? '').split('/').filter(Boolean).at(-1) ?? '';
}

function cloudRunService(record, name, region, projectId) {
  const service = record?.serviceConfig?.service;
  const match = typeof service === 'string'
    ? /^projects\/([^/\s]+)\/locations\/([^/\s]+)\/services\/[^/\s]+$/.exec(service)
    : null;
  if (!match || match[2] !== region || match[1] !== projectId) {
    throw new Error(`Function ${name} is missing a valid Cloud Run service resource.`);
  }
  return service;
}

function listedFunctionName(record, projectId, region) {
  const resource = record?.name;
  const match = typeof resource === 'string'
    ? /^projects\/([^/\s]+)\/locations\/([^/\s]+)\/functions\/([^/\s]+)$/.exec(resource)
    : null;
  if (!match) throw new Error('gcloud functions list returned an invalid fully qualified Function resource name.');
  if (match[1] !== projectId || match[2] !== region) {
    throw new Error(`Function ${match[3]} inventory row is outside the requested project or region.`);
  }
  if (typeof record?.state !== 'string' || !record.state.trim()) {
    throw new Error(`Function ${match[3]} inventory row is missing its state.`);
  }
  return match[3];
}

function parseJson(output, label) {
  try {
    return JSON.parse(output);
  } catch (error) {
    throw new Error(`${label} returned invalid JSON.`, { cause: error });
  }
}

async function defaultRunCommand(command, args) {
  const result = await execFileAsync(command, args, { encoding: 'utf8' });
  return result.stdout;
}

// Hosting can briefly serve the previous release, or a transient error, after
// Firebase reports deployment success. Every propagation check gets the same
// bounded budget: 7 reads, 5 seconds apart, so at most 30 seconds of waiting.
const PROPAGATION_ATTEMPTS = 7;
const PROPAGATION_DELAY_MS = 5000;

// A status that can clear while a release propagates. Any other non-OK status,
// including 404, cannot be fixed by waiting and fails at once.
function isTransientStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

class TransientHostingError extends Error {}

async function fetchHosting(url, fetchImpl, describe) {
  const response = await fetchImpl(url, { cache: 'no-store' });
  if (response.ok) return response;
  const message = `${describe} returned HTTP ${response.status}.`;
  throw isTransientStatus(response.status) ? new TransientHostingError(message) : new Error(message);
}

/**
 * Runs one read of the live site until it reports no problem. A problem string
 * or a transient HTTP status is retried within the budget; the last one is the
 * error. Any other error fails at once.
 */
async function untilPropagated(check, attempts = PROPAGATION_ATTEMPTS) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let problem;
    try {
      problem = await check();
    } catch (error) {
      if (!(error instanceof TransientHostingError)) throw error;
      problem = error.message;
    }
    if (!problem) return;
    if (attempt === attempts) throw new Error(problem);
    await new Promise((resolve) => setTimeout(resolve, PROPAGATION_DELAY_MS));
  }
}

async function verifyHosting({ hostingUrl, expectedVersion, fetchImpl }) {
  // Keep the exact-version requirement while the release propagates.
  await untilPropagated(async () => {
    const response = await fetchHosting(`${hostingUrl.replace(/\/$/, '')}/build-version.json`, fetchImpl,
      'Hosting build-version check');
    const metadata = await response.json();
    return metadata?.version === expectedVersion
      ? null
      : `Hosting version ${String(metadata?.version)} does not match expected ${expectedVersion}.`;
  });
}

export const SITE_ACCESS_SOURCE = 'src/lib/siteAccess.ts';
// vite.config.ts pins the site-access source to this manual chunk, so the
// built file name cannot change with Rollup's automatic chunk naming.
export const SITE_ACCESS_CHUNK = 'siteAccess';
const SITE_ACCESS_CHUNK_PATTERN = new RegExp(`/assets/${SITE_ACCESS_CHUNK}-[A-Za-z0-9_-]+\\.js`, 'g');
const SITE_GATE_PAGES = Object.freeze(['/', '/casting']);

/** The configured SHA-256 site-password hash, read from the site-access source. */
export function readSitePasswordHash(source) {
  const match = /export const SITE_PASSWORD_SHA256 = '([0-9a-f]{64})';/.exec(String(source));
  if (!match) throw new Error(`${SITE_ACCESS_SOURCE} does not declare a SHA-256 SITE_PASSWORD_SHA256.`);
  return match[1];
}

function headerTokens(response, name) {
  const value = response.headers?.get?.(name) ?? '';
  // X-Robots-Tag may scope a rule to one crawler, as in "googlebot: noindex".
  return String(value).toLowerCase().split(',').map((token) => token.split(':').at(-1).trim());
}

function fetchGatePage(baseUrl, path, fetchImpl) {
  return fetchHosting(`${baseUrl}${path}`, fetchImpl, `Hosting ${path}`);
}

// One read of the live gate. HTTP errors throw; a missing gate property is
// returned as a message so the caller can wait for propagation.
async function siteGateProblem({ baseUrl, expectedSitePasswordHash, fetchImpl }) {
  const chunks = new Set();
  for (const path of SITE_GATE_PAGES) {
    const page = await fetchGatePage(baseUrl, path, fetchImpl);
    if (!headerTokens(page, 'x-robots-tag').includes('noindex')) {
      return `Hosting ${path} is missing X-Robots-Tag: noindex.`;
    }
    if (path === '/' && !headerTokens(page, 'cache-control').includes('no-cache')) {
      return 'Hosting / is missing Cache-Control: no-cache.';
    }
    const referenced = String(await page.text()).match(SITE_ACCESS_CHUNK_PATTERN) ?? [];
    if (referenced.length === 0) return `Hosting ${path} references no site-access code.`;
    referenced.forEach((chunk) => chunks.add(chunk));
  }
  for (const chunk of chunks) {
    const code = String(await (await fetchGatePage(baseUrl, chunk, fetchImpl)).text());
    if (!code.includes(expectedSitePasswordHash)) {
      return 'Deployed site-access code does not carry the configured site-password hash.';
    }
  }
  return null;
}

async function verifySiteGate({ hostingUrl, expectedSitePasswordHash, fetchImpl, attempts = PROPAGATION_ATTEMPTS }) {
  if (!/^[0-9a-f]{64}$/.test(String(expectedSitePasswordHash))) {
    throw new Error('Site gate verification requires a SHA-256 site-password hash.');
  }
  const baseUrl = hostingUrl.replace(/\/$/, '');
  await untilPropagated(() => siteGateProblem({ baseUrl, expectedSitePasswordHash, fetchImpl }), attempts);
}

// Firebase Hosting globs as firebase.json uses them: `**`, `*` and `{a,b}`.
// Any other glob syntax fails closed rather than matching approximately.
function hostingGlob(source) {
  let pattern = '';
  let depth = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '*' && source[index + 1] === '*') { pattern += '.*'; index += 1; }
    else if (character === '*') pattern += '[^/]*';
    else if (character === '{') { pattern += '(?:'; depth += 1; }
    else if (character === '}' && depth > 0) { pattern += ')'; depth -= 1; }
    else if (character === ',' && depth > 0) pattern += '|';
    else if ('?[]!}'.includes(character)) throw new Error(`firebase.json uses unsupported glob syntax in ${source}.`);
    else pattern += character.replace(/[.+^$()|\\]/g, '\\$&');
  }
  if (depth !== 0) throw new Error(`firebase.json has an unbalanced glob in ${source}.`);
  return new RegExp(`^${pattern}$`);
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
}

/**
 * A fetch that answers from a built dist directory the way firebase.json's
 * Hosting config serves it: files first, then clean URLs, then rewrites, with
 * every matching header rule applied to the requested path.
 */
export function builtSiteFetch({ distDirectory, hosting }) {
  const root = resolvePath(distDirectory);
  const headerRules = (hosting?.headers ?? []).map((rule) => ({ match: hostingGlob(rule.source), headers: rule.headers ?? [] }));
  const rewrites = (hosting?.rewrites ?? []).map((rule) => ({ match: hostingGlob(rule.source), destination: rule.destination }));
  const fileFor = (path) => {
    const file = resolvePath(root, `.${decodeURIComponent(path)}`);
    if (file !== root && !file.startsWith(`${root}${sep}`)) throw new Error(`Built site path ${path} leaves the dist directory.`);
    return file;
  };
  return async (input) => {
    const path = new URL(input).pathname;
    const candidates = [path, ...(hosting?.cleanUrls ? [`${path}.html`] : [])];
    const rewrite = rewrites.find((rule) => rule.match.test(path));
    if (rewrite) candidates.push(rewrite.destination);
    let body = null;
    for (const candidate of candidates) {
      const file = fileFor(candidate);
      if (await isFile(file)) { body = await readFile(file, 'utf8'); break; }
    }
    const headers = new Headers();
    for (const rule of headerRules) {
      if (rule.match.test(path)) for (const { key, value } of rule.headers) headers.set(key, value);
    }
    const status = body === null ? 404 : 200;
    return {
      ok: status === 200,
      status,
      headers,
      json: async () => JSON.parse(body ?? ''),
      text: async () => body ?? '',
    };
  };
}

/**
 * Runs the deployed-site gate check against a local web build before it is
 * uploaded, so a build whose pages lose the gate fails CI instead of Deploy.
 */
export async function verifyBuiltSiteGate({
  distDirectory,
  expectedSitePasswordHash,
  // Resolved from the working directory: CI and npm scripts run at the root.
  firebaseConfigPath = resolvePath('firebase.json'),
}) {
  const { hosting } = JSON.parse(await readFile(firebaseConfigPath, 'utf8'));
  if (!hosting || typeof hosting !== 'object') throw new Error('firebase.json has no Hosting configuration.');
  await verifySiteGate({
    hostingUrl: 'http://built-site.invalid',
    expectedSitePasswordHash,
    fetchImpl: builtSiteFetch({ distDirectory, hosting }),
    attempts: 1,
  });
}

async function verifyFunctions({ functionNames, exportedFunctionNames, projectId, region, runCommand }) {
  const listOutput = await runCommand('gcloud', [
    'functions', 'list', '--v2', `--project=${projectId}`, `--regions=${region}`, '--format=json',
  ]);
  const functions = parseJson(listOutput, 'gcloud functions list');
  if (!Array.isArray(functions) || functions.length === 0) {
    throw new Error('No deployed second-generation Functions were returned.');
  }

  const byName = new Map(functions.map((record) => [functionName(record), record]));
  // #639 (absorbing #558): a Function deleted by a failed release and then
  // restored in source is never named again, so check every export against
  // this same listing rather than reading production a second time.
  if (exportedFunctionNames !== undefined) {
    const missing = [...new Set(exportedFunctionNames)].filter((name) => !byName.has(name)).sort();
    if (missing.length) throw new Error(`Exported Functions missing from production: ${missing.join(', ')}.`);
  }
  for (const record of functions) {
    if (record?.state !== 'ACTIVE') {
      throw new Error(`Function ${functionName(record) || '<unknown>'} is ${String(record?.state)}.`);
    }
  }

  for (const name of PUBLIC_FUNCTIONS) {
    const record = byName.get(name);
    if (!record) throw new Error(`Required public Function ${name} is not deployed.`);
    const service = cloudRunService(record, name, region, projectId);
    // Cloud Functions v2 exposes callable invoker IAM on its backing Cloud Run
    // service; the v2 function resource policy is not the public endpoint gate.
    const policyOutput = await runCommand('gcloud', [
      'run', 'services', 'get-iam-policy', service, `--project=${projectId}`,
      `--region=${region}`, '--format=json',
    ]);
    const policy = parseJson(policyOutput, `IAM policy for ${name}`);
    const publicInvoker = Array.isArray(policy?.bindings) && policy.bindings.some((binding) =>
      PUBLIC_INVOKER_ROLES.includes(binding?.role) && Array.isArray(binding.members) &&
      binding.members.includes('allUsers'));
    if (!publicInvoker) throw new Error(`Function ${name} is missing its public invoker policy.`);
  }

  const selectedNames = new Set(String(functionNames ?? '').split(',').map((name) => name.trim()).filter(Boolean));
  for (const name of PRIVATE_FUNCTIONS) {
    if (!selectedNames.has(name)) continue;
    const record = byName.get(name);
    if (!record) throw new Error(`Required private Function ${name} is not deployed.`);
    const service = cloudRunService(record, name, region, projectId);
    const policyOutput = await runCommand('gcloud', [
      'run', 'services', 'get-iam-policy', service, `--project=${projectId}`,
      `--region=${region}`, '--format=json',
    ]);
    const policy = parseJson(policyOutput, `IAM policy for ${name}`);
    const publicInvoker = Array.isArray(policy?.bindings) && policy.bindings.some((binding) =>
      PUBLIC_INVOKER_ROLES.includes(binding?.role) && Array.isArray(binding.members) &&
      binding.members.some((member) => PUBLIC_MEMBERS.includes(member)));
    if (publicInvoker) throw new Error(`Function ${name} must remain private.`);
  }
}

function revisionFromService(service) {
  const revision = service?.status?.latestReadyRevisionName;
  if (typeof revision !== 'string' || !revision.trim()) {
    throw new Error('Cloud Run service has no ready revision name.');
  }
  return revision;
}

/**
 * The default-codebase Functions deployed in one region, each with whether the
 * Firebase CLI deployed it (its deployment-tool label). The CLI's own unnamed
 * deploy deletes only those; the rest are listed so a deletion by name can be
 * refused when it would also match them. Other codebases are left out.
 */
export async function listDefaultCodebaseFunctions({ projectId, region = 'us-central1', runCommand = defaultRunCommand } = {}) {
  const functions = parseJson(await runCommand('gcloud', [
    'functions', 'list', '--v2', `--project=${projectId}`, `--regions=${region}`, '--format=json',
  ]), 'gcloud functions list');
  if (!Array.isArray(functions)) throw new Error('gcloud functions list returned an invalid response.');
  return functions
    .map((record) => ({ name: listedFunctionName(record, projectId, region), labels: record.labels ?? {} }))
    .filter(({ labels }) => (labels['firebase-functions-codebase'] ?? 'default') === 'default')
    .map(({ name, labels }) => ({
      name, firebaseManaged: String(labels['deployment-tool'] ?? '').startsWith('cli-firebase'),
    }));
}

export async function captureFunctionRevisions({ functionNames, projectId, region = 'us-central1', runCommand = defaultRunCommand } = {}) {
  const names = [...new Set(String(functionNames ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
  if (!names.length) throw new Error('At least one named Function is required for revision capture.');
  const listOutput = await runCommand('gcloud', [
    'functions', 'list', '--v2', `--project=${projectId}`, `--regions=${region}`, '--format=json',
  ]);
  const functions = parseJson(listOutput, 'gcloud functions list');
  if (!Array.isArray(functions)) throw new Error('gcloud functions list returned an invalid response.');
  const byName = new Map();
  for (const record of functions) {
    const name = listedFunctionName(record, projectId, region);
    if (byName.has(name)) {
      throw new Error(`Function ${name} appears more than once in the regional inventory.`);
    }
    cloudRunService(record, name, region, projectId);
    byName.set(name, record);
  }
  const revisions = {};
  for (const name of names) {
    const functionRecord = byName.get(name);
    if (!functionRecord) {
      // A successful, region-scoped list is the only evidence that a named
      // Function has not yet been deployed. Command/API failures remain fatal.
      revisions[name] = null;
      continue;
    }
    const serviceResource = cloudRunService(functionRecord, name, region, projectId);
    const serviceName = serviceResource.split('/').at(-1);
    const serviceState = parseJson(await runCommand('gcloud', [
      'run', 'services', 'describe', serviceName, `--project=${projectId}`, `--region=${region}`, '--format=json',
    ]), `Cloud Run service for ${name}`);
    revisions[name] = revisionFromService(serviceState);
  }
  return revisions;
}

async function verifySelectedFunctionRevisions({ functionNames, previousRevisions, projectId, region, runCommand }) {
  const names = [...new Set(String(functionNames ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
  if (!names.length) return;
  if (!previousRevisions || typeof previousRevisions !== 'object') {
    throw new Error('Selected Function deployment verification requires pre-deploy revisions.');
  }
  const current = await captureFunctionRevisions({ functionNames: names.join(','), projectId, region, runCommand });
  for (const name of names) {
    const before = previousRevisions[name];
    const after = current[name];
    if (typeof after !== 'string' || !after.trim()) {
      throw new Error(`Function ${name} did not publish a ready revision.`);
    }
    if (before === null) continue;
    if (typeof before !== 'string' || !before.trim()) {
      throw new Error(`No pre-deploy ready revision was captured for ${name}.`);
    }
    if (after === before) {
      throw new Error(`Function ${name} did not publish a new ready revision; still ${before}.`);
    }
  }
}

async function verifyFirestore({ projectId, runCommand }) {
  const output = await runCommand('gcloud', [
    'firestore', 'databases', 'describe', '--database=(default)',
    `--project=${projectId}`, '--format=json',
  ]);
  const database = parseJson(output, 'gcloud firestore databases describe');
  const expectedName = `projects/${projectId}/databases/(default)`;
  const validResource = database?.name === expectedName &&
    database?.type === 'FIRESTORE_NATIVE' && !database?.deleteTime;
  if (!validResource) {
    throw new Error('The expected default Firestore Native database does not exist.');
  }
}

export async function verifyDeployment({
  targets,
  projectId,
  expectedVersion,
  hostingUrl = `https://${projectId}.web.app`,
  region = 'us-central1',
  functionNames = '',
  exportedFunctionNames,
  previousFunctionRevisions,
  expectedSitePasswordHash,
  fetchImpl = globalThis.fetch,
  runCommand = defaultRunCommand,
} = {}) {
  const selectedTargets = targetList(targets);
  const result = { hosting: false, firestore: false, functions: false };
  if (selectedTargets.includes('hosting')) {
    if (typeof fetchImpl !== 'function') throw new Error('Hosting verification requires fetch.');
    await verifyHosting({ hostingUrl, expectedVersion, fetchImpl });
    if (expectedSitePasswordHash !== undefined) {
      await verifySiteGate({ hostingUrl, expectedSitePasswordHash, fetchImpl });
    }
    result.hosting = true;
  }
  if (selectedTargets.includes('functions')) {
    await verifyFunctions({ functionNames, exportedFunctionNames, projectId, region, runCommand });
    await verifySelectedFunctionRevisions({ functionNames, previousRevisions: previousFunctionRevisions, projectId, region, runCommand });
    result.functions = true;
  }
  if (selectedTargets.includes('firestore')) {
    await verifyFirestore({ projectId, runCommand });
    result.firestore = true;
  }
  return result;
}

/** The verifier options for a deployment named on the command line. */
export function verificationOptions(options, { previousFunctionRevisions, expectedSitePasswordHash } = {}) {
  return {
    targets: options.targets,
    projectId: options.project,
    expectedVersion: options.version,
    hostingUrl: options['hosting-url'] || undefined,
    region: options.region || undefined,
    functionNames: options['function-names'] || '',
    // The checkout Deploy runs from is the commit it deploys.
    exportedFunctionNames: targetList(options.targets).includes('functions')
      ? exportedFunctionNamesAt('HEAD') : undefined,
    previousFunctionRevisions,
    expectedSitePasswordHash,
  };
}

/**
 * What a command-line run lacks before it may verify anything. A run that
 * names no surface, project or version would verify nothing and report a
 * green deployment, so each mode lists the inputs it cannot do without.
 */
export function deploymentInputProblems(options) {
  const present = (name) => typeof options[name] === 'string' && options[name].trim() !== '';
  if (present('built-dist')) return [];
  const required = present('capture-functions') ? ['capture-functions', 'project', 'output'] : ['targets', 'project', 'version'];
  const targets = present('targets') ? targetList(options.targets) : [];
  if (!present('capture-functions') && targets.includes('functions') && present('function-names')) {
    required.push('function-revisions-file');
  }
  const problems = [];
  const missing = required.filter((name) => !present(name));
  if (missing.length) problems.push(`Missing required deployment inputs: ${missing.map((name) => `--${name}`).join(', ')}.`);
  const unknown = targets.filter((target) => !ALL_DEPLOYMENT_TARGETS.includes(target));
  if (unknown.length) problems.push(`Unknown deployment targets: ${unknown.join(', ')}.`);
  return problems;
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!name?.startsWith('--') || value === undefined) {
      throw new Error('Usage: verify-deployment.mjs --targets <targets> --project <project> --version <version> [--function-names <names> --function-revisions-file <path>] | --capture-functions <names> --project <project> --output <path> | --built-dist <directory>');
    }
    options[name.slice(2)] = value;
    index += 1;
  }
  return options;
}

if (process.argv[1] && process.argv[1].endsWith('/verify-deployment.mjs')) {
  const options = parseOptions(process.argv.slice(2));
  const problems = deploymentInputProblems(options);
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  if (options['built-dist']) {
    verifyBuiltSiteGate({
      distDirectory: options['built-dist'],
      expectedSitePasswordHash: readSitePasswordHash(await readFile(new URL(`../${SITE_ACCESS_SOURCE}`, import.meta.url), 'utf8')),
    }).then(() => {
      console.log(`Built site gate check passed for ${options['built-dist']}.`);
    }).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  } else if (options['capture-functions']) {
    captureFunctionRevisions({
      functionNames: options['capture-functions'],
      projectId: options.project,
      region: options.region || undefined,
    }).then(async (revisions) => {
      const { writeFile } = await import('node:fs/promises');
      await writeFile(options.output, `${JSON.stringify(revisions, null, 2)}\n`, 'utf8');
      console.log('Pre-deploy Function revisions captured.');
    }).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  } else {
    const previousFunctionRevisions = options['function-revisions-file']
      ? JSON.parse(await readFile(options['function-revisions-file'], 'utf8'))
      : undefined;
    // A Hosting deploy always proves the site gate against the source hash.
    const expectedSitePasswordHash = targetList(options.targets).includes('hosting')
      ? readSitePasswordHash(await readFile(new URL(`../${SITE_ACCESS_SOURCE}`, import.meta.url), 'utf8'))
      : undefined;
    verifyDeployment(verificationOptions(options, { previousFunctionRevisions, expectedSitePasswordHash })).then(() => {
    console.log('Deployment verification passed.');
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
  }
}
