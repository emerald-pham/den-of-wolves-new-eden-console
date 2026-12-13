import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { isTrackerPath } from './tracker-paths.mjs';

const DOCUMENTATION_PATTERN = /(?:^|\/)(?:README(?:\..*)?|.*\.md)$/i;
const STORED_EVIDENCE_IMAGE_PATTERN = /^evidence\/.*\.png$/i;
const CATALOG_PATTERN = /^(?:docs\/implementation-prompts\.json|docs\/tracker\/github-crosswalk\.json)$/i;
const ROADMAP_PATTERN = /^(?:docs\/implementation-prompts\.json|docs\/tracker\/github-crosswalk\.json|docs\/IMPLEMENTATION_[^/]*\.md)$/i;
export const GENERATED_ROADMAP_FILES = Object.freeze([
  'docs/PC07_ROADMAP_GANTT.csv',
  'docs/PC07_ROADMAP_GANTT.html',
  'docs/PC07_ROADMAP_GANTT.json',
]);
// Root repository metadata that no build, lint, test or deploy step reads:
// Hosting ships dist/, the Functions deploy packages functions/ under its own
// ignore list, and no build tool here reads these files. Deploy selection
// imports this list. Root paths only; .gitattributes is excluded because its
// eol and filter rules change the bytes a checkout builds.
export const ROOT_REPOSITORY_METADATA_FILES = Object.freeze([
  '.gitignore',
  '.editorconfig',
]);
// #625 (0.6.4, review F3): the PC10.1 native proofs (`npm run test:pc10-1:emulator`) run on these as well
// as on any Functions change: the three runners, every script they import, the emulator helpers that
// start and claim their row, the rules and indexes their emulator loads, and the package and workflow
// files that name them. They select no Functions gate or deploy; they only build Functions for the proofs.
export const PC10_1_NATIVE_FILES = Object.freeze([
  'scripts/test-pc10-scientist-fieldwork.emulator.mjs',
  'scripts/test-pc10-1-candidate-discovery.emulator.mjs',
  'scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs',
  'scripts/automerge-decision.mjs',
  'scripts/branch-cleanup.mjs',
  'scripts/coordination-throughput.mjs',
  'scripts/emulator-resource-registry.mjs',
  'scripts/emulator-slots.js',
  'scripts/proof-teardown.mjs',
  'scripts/risk-gates.mjs',
  'scripts/run-emulator-command.mjs',
  'scripts/stalled-automerge.mjs',
  'scripts/tracker-paths.mjs',
  'scripts/validation-profile.mjs',
  'scripts/configure-emulator-slot.mjs',
  'firestore.rules',
  'firestore.indexes.json',
  'package.json',
  'package-lock.json',
  '.github/workflows/ci.yml',
]);
const TEST_PATTERN = /(?:^|\/)(?:__tests__|tests)(?:\/|$)|(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/i;
const FIRESTORE_TEST_PATTERN = /^tests\/rules\/.+\.test\.ts$/i;
const WEB_PATTERN = /^(?:companion\/|casting\/|scripts\/build-casting-companion-core\.mjs$|src\/|public\/|index\.html$|package(?:-lock)?\.json$|tsconfig[^/]*\.json$|vite\.config\.[^/]+$)/i;
const FUNCTIONS_PATTERN = /^(?:functions\/|companion\/(?:casting|csv|session-contract)\.mjs$|scripts\/build-casting-companion-core\.mjs$)/i;
// The Functions test type-check config sits in scripts/ so deploy selection
// treats it as tooling, but only the Functions tests step runs that check.
const FUNCTIONS_TEST_CONFIG_PATTERN = /^scripts\/tsconfig\.functions-tests\.json$/i;
const FIRESTORE_PATTERN = /^(?:firestore\.rules|firestore\.indexes\.json)$/i;
const ROOT_TOOLING_PATTERN = /^(?:scripts\/|config\/|\.github\/|\.githooks\/|eslint\.config\.|vitest\.config\.)/i;
const UI_RENDER_HARNESS_PATTERN = /^scripts\/prompt-\d+[a-z]?-(?:render|geometry)(?:-[a-z0-9-]+)?\.mjs$/i;
const UNRECOGNIZED_RENDER_HARNESS_PATTERN = /^scripts\/prompt-[^/]+-(?:render|geometry)(?:-[^/]*)?\.mjs$/i;

// The ticker is shared application chrome. Route composition, session
// projection, global styling, dependencies, and the ticker harness can all
// make it disappear or break its source handoff.
const TICKER_PATTERN = /^(?:src\/(?:App|main)\.[^/]+|src\/index\.css|src\/(?:components|routes|store|services|lib)\/|src\/styles\/|public\/|index\.html$|package(?:-lock)?\.json$|tsconfig[^/]*\.json$|vite\.config\.[^/]+$|scripts\/test-fleet-ticker-browser\.mjs$)/i;

// Font consistency can regress through CSS, rendered UI markup, font assets,
// application entry points, or dependency changes.
const FONT_PATTERN = /^(?:src\/(?:App|main)\.[^/]+|src\/index\.css|src\/(?:components|routes|styles)\/|public\/|index\.html$|package(?:-lock)?\.json$|tsconfig[^/]*\.json$|vite\.config\.[^/]+$)/i;

// The sustained-render benchmark is intentionally narrower than general UI:
// run it for the tactical canvases/styles and for its own harness or budgets.
const RENDER_PATTERN = /^(?:src\/(?:components|routes)\/[^/]*(?:Dradis|DRADIS|Starmap|StarMap|ContactPlot)[^/]*|src\/styles\/starmap\.css$|src\/index\.css$|scripts\/prompt-\d+[a-z]?-(?:render|geometry)(?:-[a-z0-9-]+)?\.mjs$|config\/render-performance[^/]*\.json$)/i;

function normalize(files) {
  return [...new Set(files.map((file) => String(file ?? '').trim()
    .replaceAll('\\', '/').replace(/^\.\//, '')).filter(Boolean))].sort();
}

function withoutRootVersion(value, { lockfile = false } = {}) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const copy = structuredClone(value);
  delete copy.version;
  if (lockfile) {
    if (typeof copy.packages !== 'object' || copy.packages === null ||
        Array.isArray(copy.packages) ||
        typeof copy.packages[''] !== 'object' || copy.packages[''] === null ||
        Array.isArray(copy.packages[''])) return undefined;
    delete copy.packages[''].version;
  }
  return copy;
}

/** Prove both root package files changed only their synchronized release version. */
export function isVersionMetadataOnlyPackageChange({
  beforePackage,
  afterPackage,
  beforeLockfile,
  afterLockfile,
}) {
  const beforeVersion = beforePackage?.version;
  const afterVersion = afterPackage?.version;
  if (typeof beforeVersion !== 'string' || typeof afterVersion !== 'string' ||
      beforeVersion === afterVersion ||
      beforeLockfile?.version !== beforeVersion || afterLockfile?.version !== afterVersion ||
      beforeLockfile?.packages?.['']?.version !== beforeVersion ||
      afterLockfile?.packages?.['']?.version !== afterVersion) return false;
  return isDeepStrictEqual(
    withoutRootVersion(beforePackage),
    withoutRootVersion(afterPackage),
  ) && isDeepStrictEqual(
    withoutRootVersion(beforeLockfile, { lockfile: true }),
    withoutRootVersion(afterLockfile, { lockfile: true }),
  );
}

export function classifyRiskGates(files, { manual = false, versionMetadataOnly = false } = {}) {
  const changedFiles = normalize(files);
  if (manual || changedFiles.includes('__unknown_diff__')) {
    // Every gate an ordinary profile names (#625, CI risk review S1).
    return {
      documentationOnly: false,
      roadmapChanged: true,
      trackerChanged: true,
      rootInstall: true,
      functionsInstall: true,
      lint: true,
      unit: true,
      functions: true,
      pc10Native: true,
      firestore: true,
      webBuild: true,
      ticker: true,
      font: true,
      typography: true,
      render: true,
      bundle: true,
    };
  }

  const nonDocumentationFiles = changedFiles.filter((file) =>
    !DOCUMENTATION_PATTERN.test(file) && !CATALOG_PATTERN.test(file) &&
    !GENERATED_ROADMAP_FILES.includes(file) && !STORED_EVIDENCE_IMAGE_PATTERN.test(file));
  // Root repository metadata is not documentation, but it selects no gate.
  const nonDocumentation = nonDocumentationFiles.filter((file) =>
    !ROOT_REPOSITORY_METADATA_FILES.includes(file));
  const productionFiles = nonDocumentation.filter((file) => !TEST_PATTERN.test(file));
  const riskProductionFiles = versionMetadataOnly
    ? productionFiles.filter((file) =>
        file !== 'package.json' && file !== 'package-lock.json' && file !== 'src/changelog.ts')
    : productionFiles;
  const web = productionFiles.some((file) => WEB_PATTERN.test(file));
  const riskWeb = riskProductionFiles.some((file) => WEB_PATTERN.test(file));
  const functions = productionFiles.some((file) => FUNCTIONS_PATTERN.test(file));
  const functionsTests = nonDocumentation.some((file) =>
    (FUNCTIONS_PATTERN.test(file) && TEST_PATTERN.test(file)) || FUNCTIONS_TEST_CONFIG_PATTERN.test(file));
  const functionsGate = functions || functionsTests;
  const firestoreTests = nonDocumentation.some((file) => FIRESTORE_TEST_PATTERN.test(file));
  const firestore = productionFiles.some((file) => FIRESTORE_PATTERN.test(file)) || firestoreTests;
  const tooling = nonDocumentation.some((file) => ROOT_TOOLING_PATTERN.test(file));
  const rootTests = nonDocumentation.some((file) =>
    TEST_PATTERN.test(file) && !FUNCTIONS_PATTERN.test(file) && !FIRESTORE_TEST_PATTERN.test(file));
  const unknown = nonDocumentation.some((file) =>
    !FIRESTORE_TEST_PATTERN.test(file) && !WEB_PATTERN.test(file) && !FUNCTIONS_PATTERN.test(file) &&
    !FIRESTORE_PATTERN.test(file) && !ROOT_TOOLING_PATTERN.test(file) &&
    file !== 'firebase.json' && file !== '.firebaserc');
  const firebaseConfig = nonDocumentation.some((file) => file === 'firebase.json' || file === '.firebaserc');
  const unrecognizedRenderHarness = nonDocumentation.some((file) =>
    UNRECOGNIZED_RENDER_HARNESS_PATTERN.test(file) && !UI_RENDER_HARNESS_PATTERN.test(file));
  const failClosed = unknown || firebaseConfig || unrecognizedRenderHarness;
  // Only a caller that passes versionMetadataOnly (deploy selection) leaves a version-only package bump out
  // here. CI's classifier and the local handoff never pass it, so for them a package.json or lockfile change
  // always runs the PC10.1 proofs (CI risk review N1).
  const pc10Native = functionsGate || failClosed || nonDocumentation.some((file) => PC10_1_NATIVE_FILES.includes(file) &&
    !(versionMetadataOnly && (file === 'package.json' || file === 'package-lock.json')));
  const ticker = riskProductionFiles.some((file) => TICKER_PATTERN.test(file)) || failClosed;
  const font = riskProductionFiles.some((file) => FONT_PATTERN.test(file)) || failClosed;
  const render = riskProductionFiles.some((file) => RENDER_PATTERN.test(file)) || failClosed;

  return {
    documentationOnly: nonDocumentationFiles.length === 0,
    roadmapChanged: changedFiles.some((file) => ROADMAP_PATTERN.test(file) || GENERATED_ROADMAP_FILES.includes(file)),
    trackerChanged: changedFiles.some(isTrackerPath),
    rootInstall: nonDocumentation.length > 0,
    functionsInstall: functionsGate || pc10Native,
    lint: nonDocumentation.length > 0,
    unit: riskWeb || tooling || rootTests || failClosed,
    functions: functionsGate || failClosed,
    pc10Native,
    firestore: firestore || failClosed,
    webBuild: web || render || failClosed,
    ticker,
    font,
    typography: font,
    render,
    bundle: riskWeb || failClosed,
  };
}

export function formatRiskGateOutputs(profile) {
  return Object.entries(profile)
    .map(([name, value]) => `${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}=${value}`)
    .join('\n');
}

function option(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

if (process.argv[1]?.endsWith('/risk-gates.mjs')) {
  const file = option(process.argv.slice(2), '--files-file');
  if (!file) throw new Error('Usage: risk-gates.mjs --files-file <path> [--manual true|false]');
  const files = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  process.stdout.write(`${formatRiskGateOutputs(classifyRiskGates(files, {
    manual: option(process.argv.slice(2), '--manual') === 'true',
  }))}\n`);
}
