import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  classifyChangedFiles, classifyDeploymentRange, deploymentPlan, deploymentSelector, formatGitHubOutputs,
} from '../scripts/deployment-targets.mjs';

// The selector reads every source through its source-at-revision seam. These
// tests feed it small synthetic Functions trees, so no case depends on a
// repository SHA except the recorded historical ranges at the end.
type SourceTree = Readonly<Record<string, string>>;

const WRAPPER = `import { onCall as firebaseOnCall } from 'firebase-functions/v2/https';
export function onCall(handler: () => unknown) {
  return firebaseOnCall(handler);
}
`;

const BASE_TREE: SourceTree = {
  'functions/src/index.ts': `import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall } from './securityDenialTelemetry';
import { formatCargo } from './cargo';
import { rollDie } from './dice';
import { RUNTIME_OPTIONS } from './runtimeOptions';
export { repairHull } from './repairCallable';

initializeApp();
setGlobalOptions(RUNTIME_OPTIONS);

function cargoLabel(): string {
  return \`cargo \${formatCargo()}\`;
}

export const loadCargo = onCall(async () => cargoLabel());
export const rollDice = onCall(async () => rollDie());
`,
  'functions/src/securityDenialTelemetry.ts': WRAPPER,
  'functions/src/runtimeOptions.ts': "export const RUNTIME_OPTIONS = { region: 'us-central1' };\n",
  'functions/src/repairCallable.ts': `import { onCall } from './securityDenialTelemetry';
import { formatCargo } from './cargo';
export const repairHull = onCall(async () => formatCargo());
`,
  'functions/src/cargo.ts': `import { clamp } from './math';
export function formatCargo(): number {
  return clamp(1);
}
`,
  'functions/src/math.ts': 'export function clamp(value: number): number {\n  return value;\n}\n',
  'functions/src/dice.ts': 'export function rollDie(): number {\n  return 4;\n}\n',
};

function changedFiles(before: SourceTree, after: SourceTree): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((file) => before[file] !== after[file])
    .sort();
}

function withChanges(changes: Readonly<Record<string, string | null>>): SourceTree {
  const tree: Record<string, string> = { ...BASE_TREE };
  for (const [file, source] of Object.entries(changes)) {
    if (source === null) delete tree[file];
    else tree[file] = source;
  }
  return tree;
}

function select(after: SourceTree, before: SourceTree = BASE_TREE) {
  const reasons = new Map<string, string[]>();
  const deployOnly = deploymentSelector({
    before: 'base',
    after: 'candidate',
    targets: ['hosting', 'functions'],
    files: changedFiles(before, after),
    sourceAtRevision: (revision, file) => (revision === 'base' ? before : after)[file] ?? '',
    isAncestor: () => false,
    explain: (name, reason) => reasons.set(name, [...(reasons.get(name) ?? []), reason]),
  });
  const functions = deployOnly.split(',').filter((target) => target.startsWith('functions:'))
    .map((target) => target.slice('functions:'.length)).sort();
  return { deployOnly, functions, reasons };
}

describe('Functions deployment selection from the import graph', () => {
  it('selects every callable that imports a changed shared helper, and says which module it reaches', () => {
    const { functions, reasons } = select(withChanges({
      'functions/src/math.ts': 'export function clamp(value: number): number {\n  return Math.max(0, value);\n}\n',
    }));

    expect(functions).toEqual(['loadCargo', 'repairHull']);
    expect(reasons.get('loadCargo')).toEqual(['reaches functions/src/math.ts']);
    expect(reasons.get('repairHull')).toEqual(['reaches functions/src/math.ts']);
  });

  it('selects every wrapped callable when the security-denial wrapper changes', () => {
    const { functions } = select(withChanges({
      'functions/src/securityDenialTelemetry.ts': WRAPPER.replace('return firebaseOnCall(handler);',
        'return firebaseOnCall(async () => handler());'),
    }));

    expect(functions).toEqual(['loadCargo', 'repairHull', 'rollDice']);
  });

  it('selects every function when an entrypoint statement that runs at load changes', () => {
    const { functions, reasons } = select(withChanges({
      'functions/src/runtimeOptions.ts': "export const RUNTIME_OPTIONS = { region: 'europe-west1' };\n",
    }));

    expect(functions).toEqual(['loadCargo', 'repairHull', 'rollDice']);
    expect(reasons.get('rollDice')).toEqual(['reaches functions/src/runtimeOptions.ts']);
  });

  it('selects only the callables that reach a changed entrypoint helper', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const { functions, reasons } = select(withChanges({
      'functions/src/index.ts': index.replace('`cargo ${formatCargo()}`', '`hold ${formatCargo()}`'),
    }));

    expect(functions).toEqual(['loadCargo']);
    expect(reasons.get('loadCargo')).toEqual(['reaches entrypoint declaration cargoLabel']);
  });

  it('selects a callable added to the entrypoint and nothing it does not change', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const { functions, reasons } = select(withChanges({
      'functions/src/index.ts': `${index}export const stowCargo = onCall(async () => formatCargo());\n`,
    }));

    expect(functions).toEqual(['stowCargo']);
    expect(reasons.get('stowCargo')).toEqual(['added to the entrypoint']);
  });

  // #553: the pinned CLI refuses `--only functions:<name>` for a Function gone
  // from source, so a removed callable is planned for deletion, never named.
  it('plans the deletion of a callable removed from the entrypoint and never names it for deployment', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const after = withChanges({
      'functions/src/index.ts': index
        .replace("import { rollDie } from './dice';\n", '')
        .replace('export const rollDice = onCall(async () => rollDie());\n', ''),
      'functions/src/dice.ts': null,
    });
    const reasons = new Map<string, string[]>();
    const plan = deploymentPlan({
      before: 'base',
      after: 'candidate',
      targets: ['hosting', 'functions'],
      files: changedFiles(BASE_TREE, after),
      sourceAtRevision: (revision, file) => (revision === 'base' ? BASE_TREE : after)[file] ?? '',
      isAncestor: () => false,
      explain: (name, reason) => reasons.set(name, [...(reasons.get(name) ?? []), reason]),
    });

    expect(plan).toEqual({ deployOnly: 'hosting', deleteFunctions: ['rollDice'] });
    expect(reasons.get('rollDice')).toEqual(['removed from the entrypoint']);
  });

  it('hands Deploy a release that only removes a callable as a Functions release with a deletion and no named Function', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const after = withChanges({
      'functions/src/index.ts': index.replace('export const rollDice = onCall(async () => rollDie());\n', ''),
    });
    const files = changedFiles(BASE_TREE, after);
    const result = classifyDeploymentRange({
      before: 'base',
      after: 'candidate',
      currentMainTip: 'candidate',
      changedFiles: files,
      verificationChangedFiles: files,
      versionMetadataOnly: false,
      verificationVersionMetadataOnly: false,
      isAncestor: (ancestor: string, descendant: string) => ancestor === 'base' && descendant === 'candidate',
      sourceAtRevision: (revision, file) => (revision === 'base' ? BASE_TREE : after)[file] ?? '',
    });
    const outputs = formatGitHubOutputs(result).split('\n');

    expect(outputs).toEqual(expect.arrayContaining([
      'targets=hosting,functions', 'deploy_only=hosting', 'function_names=', 'delete_functions=rollDice', 'has_targets=true',
    ]));
  });

  it('selects no Functions for a rules-only or a Hosting-only range', () => {
    for (const [file, deployOnly] of [['firestore.rules', 'firestore'], ['src/routes/Landing.tsx', 'hosting']] as const) {
      const result = classifyDeploymentRange({
        before: 'deployed-sha',
        after: 'main-tip',
        currentMainTip: 'main-tip',
        changedFiles: [file],
        verificationChangedFiles: [file],
        versionMetadataOnly: false,
        verificationVersionMetadataOnly: false,
        isAncestor: () => true,
      });
      expect(result.deployOnly).toBe(deployOnly);
    }
  });

  // #521: an owner's manual full deployment goes through the batching helper,
  // which deploys only named Functions, so it names every exported Function.
  it('names every exported Function for a manual full deployment, so it can be batched', () => {
    const result = classifyDeploymentRange({
      after: 'main-tip',
      currentMainTip: 'main-tip',
      manual: true,
      sourceAtRevision: (revision, file) => (revision === 'main-tip' ? BASE_TREE[file] : undefined) ?? '',
    });

    expect(result.targets).toEqual(['hosting', 'firestore', 'functions']);
    expect(result.deployOnly).toBe('hosting,firestore,functions:loadCargo,functions:repairHull,functions:rollDice');
  });

  // #551 review S1: deletion trusts this analysis to see every exported
  // Function, so an entrypoint that writes `exports` directly must be refused,
  // or a live Function would be planned for deletion.
  it('refuses an entrypoint that writes exports directly, for manual and automatic releases', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const declared = 'export const rollDice = onCall(async () => rollDie());\n';
    for (const direct of [
      'exports.rollDice = onCall(async () => rollDie());\n',
      'Object.assign(exports, { rollDice: onCall(async () => rollDie()) });\n',
      'module.exports.rollDice = onCall(async () => rollDie());\n',
    ]) {
      const after = withChanges({ 'functions/src/index.ts': index.replace(declared, direct) });
      const read = (revision: string, file: string) => (revision === 'candidate' ? after : BASE_TREE)[file] ?? '';
      expect(() => classifyDeploymentRange({
        after: 'candidate', currentMainTip: 'candidate', manual: true, sourceAtRevision: read,
      }), direct).toThrow(/Cannot safely attribute Functions source functions\/src\/index\.ts: .*writes exports directly/);
      expect(() => deploymentPlan({
        before: 'base', after: 'candidate', targets: ['hosting', 'functions'],
        files: changedFiles(BASE_TREE, after), sourceAtRevision: read, isAncestor: () => false,
      }), direct).toThrow(/writes exports directly/);
    }
  });

  // #551 re-review R2: any other way of reaching `module` can write exports too.
  it('refuses an entrypoint that reaches module other than through module.exports', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const declared = 'export const rollDice = onCall(async () => rollDie());\n';
    for (const direct of [
      '(module).exports.rollDice = onCall(async () => rollDie());\n',
      'const m = module;\nm.exports.rollDice = onCall(async () => rollDie());\n',
      'register(module, onCall(async () => rollDie()));\n',
    ]) {
      const after = withChanges({ 'functions/src/index.ts': index.replace(declared, direct) });
      const read = (revision: string, file: string) => (revision === 'candidate' ? after : BASE_TREE)[file] ?? '';
      expect(() => classifyDeploymentRange({
        after: 'candidate', currentMainTip: 'candidate', manual: true, sourceAtRevision: read,
      }), direct).toThrow(/writes exports directly/);
      expect(() => deploymentPlan({
        before: 'base', after: 'candidate', targets: ['hosting', 'functions'],
        files: changedFiles(BASE_TREE, after), sourceAtRevision: read, isAncestor: () => false,
      }), direct).toThrow(/writes exports directly/);
    }
  });

  // #553 re-review R1: a tip whose entrypoint is gone or empty would otherwise
  // plan the deletion of every deployed Function.
  it('refuses an automatic release whose tip entrypoint exports no Function while the baseline exported some', () => {
    for (const [label, entrypoint] of [['missing', null], ['empty', ''], ['comment-only', '// moved to main.ts\n']] as const) {
      const after = withChanges({ 'functions/src/index.ts': entrypoint });
      expect(() => deploymentPlan({
        before: 'base', after: 'candidate', targets: ['hosting', 'functions'],
        files: changedFiles(BASE_TREE, after),
        sourceAtRevision: (revision, file) => (revision === 'candidate' ? after : BASE_TREE)[file] ?? '',
        isAncestor: () => false,
      }), label).toThrow(/exports no Function/);
    }
  });

  it('fails closed with an explanation when a changed module has a shape it cannot attribute', () => {
    const lazyImport = withChanges({
      'functions/src/cargo.ts': `import { clamp } from './math';
export async function formatCargo(): Promise<number> {
  const dice = await import('./dice');
  return clamp(dice.rollDie());
}
`,
    });
    expect(() => select(lazyImport)).toThrow(/Cannot safely attribute Functions source functions\/src\/cargo\.ts: .*dynamic import/);

    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const unknownExport = withChanges({
      'functions/src/index.ts': `${index}export const crewLimit = 6;\n`,
    });
    expect(() => select(unknownExport)).toThrow(/Cannot safely attribute Functions source functions\/src\/index\.ts: .*crewLimit/);

    const barrel = withChanges({
      'functions/src/index.ts': index.replace("export { repairHull } from './repairCallable';", "export * from './repairCallable';"),
    });
    expect(() => select(barrel)).toThrow(/Cannot safely attribute Functions source functions\/src\/index\.ts: .*export \*/);
  });

  it('selects the consumers of a comment-only module edit without any audit or re-pin', () => {
    const cargo = BASE_TREE['functions/src/cargo.ts'] ?? '';
    const { functions } = select(withChanges({
      'functions/src/cargo.ts': cargo.replace('export function', '// Cargo totals are whole units.\nexport function'),
    }));

    expect(functions).toEqual(['loadCargo', 'repairHull']);
  });

  it('selects the casting callable when a source of the bundle it requires changes', () => {
    const index = BASE_TREE['functions/src/index.ts'] ?? '';
    const castingTree = withChanges({
      'functions/src/index.ts': `import { createCastingCommands } from './castingCompanionCallable';
import { castingCallableTransport as auditedOnCall } from './castingCallableTransport';
${index}
const castingCompanionCommands = createCastingCommands();
export const castingCompanionCommand = auditedOnCall((request) => castingCompanionCommands.handle(request));
`,
      'functions/src/castingCompanionCallable.ts': `type Core = { handle(request: unknown): unknown };
const castingCore = (): Core => require('../lib/casting-companion-core.cjs') as Core;
export function createCastingCommands() {
  return { handle: (request: unknown) => castingCore().handle(request) };
}
`,
      'functions/src/castingCallableTransport.ts': `import { onCall } from 'firebase-functions/v2/https';
export function castingCallableTransport(handler: (request: unknown) => unknown) {
  return onCall(handler);
}
`,
      'functions/casting-companion-entry.mjs': "export { CastingService } from '../companion/casting.mjs';\n",
      'companion/casting.mjs': `import { parseCsv } from './csv.mjs';
export class CastingService {
  load(text) { return parseCsv(text); }
}
`,
      'companion/csv.mjs': "export function parseCsv(text) {\n  return text.split(',');\n}\n",
      'scripts/build-casting-companion-core.mjs': "await build({ entryPoints: ['functions/casting-companion-entry.mjs'] });\n",
    });
    const changed = (file: string, source: string) => select({ ...castingTree, [file]: source }, castingTree);

    const csv = changed('companion/csv.mjs', "export function parseCsv(text) {\n  return text.split(';');\n}\n");
    expect(csv.functions).toEqual(['castingCompanionCommand']);
    expect(csv.reasons.get('castingCompanionCommand')).toEqual(['reaches companion/csv.mjs']);
    expect(changed('scripts/build-casting-companion-core.mjs',
      "await build({ entryPoints: ['functions/casting-companion-entry.mjs'], minify: true });\n").functions)
      .toEqual(['castingCompanionCommand']);
  });
});

const DICE_CHANGE = { 'functions/src/dice.ts': 'export function rollDie(): number {\n  return 5;\n}\n' } as const;

describe('Functions inputs outside the import graph', () => {
  // Every Function is built from these files, so a change to one redeploys
  // every Function by name, which the deploy then batches ten at a time.
  const EVERY_FUNCTION = 'hosting,functions:loadCargo,functions:repairHull,functions:rollDice';

  it('selects every Function by name when an input every Function is built from changes, even beside a source change', () => {
    for (const file of ['functions/package.json', 'functions/package-lock.json', 'functions/tsconfig.json',
      'functions/.npmrc', 'functions/.gitignore']) {
      expect(select(withChanges({ ...DICE_CHANGE, [file]: '{ "changed": true }\n' })).deployOnly, file).toBe(EVERY_FUNCTION);
      expect(select(withChanges({ [file]: '{ "changed": true }\n' })).deployOnly, file).toBe(EVERY_FUNCTION);
    }
  });

  it('still refuses a changed Functions file whose role it does not know', () => {
    expect(() => select(withChanges({ ...DICE_CHANGE, 'functions/schema.bin': 'binary\n' })))
      .toThrow(/Cannot safely attribute.*functions\/schema\.bin/);
  });

  it('selects every Function for a firebase.json Functions section change, but only the source\'s for a Hosting one', () => {
    const files = ['firebase.json', 'functions/src/dice.ts'];
    const tree = withChanges(DICE_CHANGE);
    const selectWith = (firebaseJsonChange?: { beforeFirebase: unknown; afterFirebase: unknown }) => deploymentSelector({
      before: 'base', after: 'candidate', targets: ['hosting', 'functions'], files,
      ...(firebaseJsonChange ? { firebaseJsonChange } : {}),
      sourceAtRevision: (revision, file) => (revision === 'base' ? BASE_TREE : tree)[file] ?? '',
      isAncestor: () => false,
    });
    const before = { hosting: { public: 'dist' }, functions: { source: 'functions' } };

    expect(selectWith({ beforeFirebase: before, afterFirebase: { ...before, functions: { source: 'other' } } }))
      .toBe(EVERY_FUNCTION);
    expect(selectWith()).toBe(EVERY_FUNCTION);
    expect(selectWith({ beforeFirebase: before, afterFirebase: { ...before, hosting: { public: 'site' } } }))
      .toBe('hosting,functions:rollDice');
  });
});

describe('root repository metadata', () => {
  // A range the PR check dry-runs: it reads only what the arguments give it.
  const classifyRange = (files: readonly string[]) => classifyDeploymentRange({
    before: 'base',
    after: 'candidate',
    currentMainTip: 'candidate',
    changedFiles: [...files],
    verificationChangedFiles: [...files],
    versionMetadataOnly: false,
    verificationVersionMetadataOnly: false,
    isAncestor: (ancestor: string, descendant: string) => ancestor === 'base' && descendant === 'candidate',
    sourceAtRevision: (_revision: string, file: string) => BASE_TREE[file] ?? '',
  });

  it('selects no deploy for a range that changes only the root .gitignore or .editorconfig', () => {
    for (const file of ['.gitignore', '.editorconfig']) {
      const result = classifyRange([file]);
      expect(result.targets, file).toEqual([]);
      expect(result.deployOnly, file).toBe('');
      expect(result.unknownFiles, file).toEqual([]);
    }
  });

  it('selects no deploy for a range that changes only the threat model and a Functions test', () => {
    // security/threat-model.json is read only by CI's threat-model validator;
    // no deployed surface loads it.
    const result = classifyRange(['security/threat-model.json', 'functions/src/joinSessionCallable.test.ts']);
    expect(result.targets).toEqual([]);
    expect(result.deployOnly).toBe('');
    expect(result.unknownFiles).toEqual([]);
  });

  it('still fails closed for a root file whose role it does not know, including .gitattributes', () => {
    // .gitattributes can rewrite the bytes a checkout builds from (eol, filters),
    // and a root .npmrc changes what npm ci installs for the web build.
    for (const file of ['.gitattributes', '.npmrc', 'mystery.cfg']) {
      const result = classifyChangedFiles([file]);
      expect(result.targets, file).toEqual(['hosting', 'firestore', 'functions']);
      expect(result.unknownFiles, file).toEqual([file]);
    }
  });
});

// Each recorded range must still select at least the callables its verified
// deployment needed. These are the only cases tied to repository history.
const HISTORY = JSON.parse(readFileSync('scripts/deployment-selection-history.json', 'utf8')) as {
  ranges: ReadonlyArray<{
    label: string; before: string; after: string; callables: readonly string[];
    notReached?: Readonly<Record<string, string>>;
  }>;
};

// Each case blocks its worker for seconds (git plus a whole-tree analysis). Under
// full-suite load the cases together outlast vitest's 60-second worker RPC
// timeout, so each one first yields a macrotask turn for pending RPC replies.
describe('recorded deployment ranges', () => {
  for (const range of HISTORY.ranges) {
    it(`the ${range.label} range still selects every callable its deployment needed`, async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const files = execFileSync('git', ['diff', '--name-only', range.before, range.after], { encoding: 'utf8' })
        .split('\n').filter(Boolean);
      const selected = deploymentSelector({
        before: range.before, after: range.after, files, targets: ['hosting', 'functions'], isAncestor: () => false,
      }).split(',');

      const needed = range.callables.filter((name) => !Object.hasOwn(range.notReached ?? {}, name));
      expect(selected).toEqual(expect.arrayContaining(needed.map((name) => `functions:${name}`)));
      expect(selected).not.toContain('functions');
    }, 120_000);
  }
});

// The casting callable requires a bundle at call time, so its modules load
// only when that callable runs, never at start-up.
const CASTING_TREE: SourceTree = withChanges({
  'functions/src/index.ts': `import { createCastingCommands } from './castingCompanionCallable';
${BASE_TREE['functions/src/index.ts'] ?? ''}
const castingCompanionCommands = createCastingCommands();
export const castingCompanionCommand = onCall(async () => castingCompanionCommands.handle());
`,
  'functions/src/castingCompanionCallable.ts': `type Core = { handle(): unknown };
const castingCore = (): Core => require('../lib/casting-companion-core.cjs') as Core;
export function createCastingCommands() {
  return { handle: () => castingCore().handle() };
}
`,
  'functions/casting-companion-entry.mjs': "export { CastingService } from '../companion/casting.mjs';\n",
  'companion/casting.mjs': `import { parseCsv } from './csv.mjs';
export class CastingService {
  load(text) { return parseCsv(text); }
}
`,
  'companion/csv.mjs': "export const SEPARATORS = [','];\nexport function parseCsv(text) {\n  return text.split(SEPARATORS[0]);\n}\n",
  'scripts/build-casting-companion-core.mjs': "await build({ entryPoints: ['functions/casting-companion-entry.mjs'] });\n",
});

describe('load-time statements outside start-up', () => {
  it('selects the casting callable when a statement that runs as its bundle loads changes', () => {
    const csv = `${CASTING_TREE['companion/csv.mjs'] ?? ''}SEPARATORS.push(';');\n`;
    const alone = select({ ...CASTING_TREE, 'companion/csv.mjs': csv }, CASTING_TREE);
    expect(alone.functions).toEqual(['castingCompanionCommand']);
    expect(alone.reasons.get('castingCompanionCommand')).toEqual(['reaches companion/csv.mjs']);

    const beside = select({ ...CASTING_TREE, ...DICE_CHANGE, 'companion/csv.mjs': csv }, CASTING_TREE);
    expect(beside.functions).toEqual(['castingCompanionCommand', 'rollDice']);
  });
});

// A start-up module whose declarations run side effects as they initialize.
const REGISTRY_TREE: SourceTree = withChanges({
  'functions/src/index.ts': `import { readRegistry } from './registry';
import { registerDefaults } from './defaults';
${BASE_TREE['functions/src/index.ts'] ?? ''}
const seeded = registerDefaults('alpha');
export const registryRead = onCall(async () => readRegistry('a'));
`,
  'functions/src/registry.ts': `const registry = new Map<string, number>();
export function readRegistry(key: string): number | undefined {
  return registry.get(key);
}
export const registered = registry.set('a', 1);
`,
  'functions/src/defaults.ts': `const defaults = new Set<string>();
export function registerDefaults(name: string): number {
  return defaults.add(name).size;
}
`,
});

describe('side-effecting declarations', () => {
  it('selects the users of a binding that a declaration initializer mutates', () => {
    const registry = REGISTRY_TREE['functions/src/registry.ts'] ?? '';
    const { functions } = select({
      ...REGISTRY_TREE, 'functions/src/registry.ts': registry.replace("registry.set('a', 1)", "registry.set('a', 2)"),
    }, REGISTRY_TREE);
    expect(functions).toEqual(['registryRead']);
  });

  it('selects every function when a start-up declaration that nothing uses runs a changed call', () => {
    const index = REGISTRY_TREE['functions/src/index.ts'] ?? '';
    const { functions } = select({
      ...REGISTRY_TREE, 'functions/src/index.ts': index.replace("registerDefaults('alpha')", "registerDefaults('beta')"),
    }, REGISTRY_TREE);
    expect(functions).toEqual(['loadCargo', 'registryRead', 'repairHull', 'rollDice']);
  });
});

describe('requires the analysis cannot read', () => {
  it('refuses a module.require, an optional-chained require and a createRequire instead of skipping them', () => {
    const cargo = BASE_TREE['functions/src/cargo.ts'] ?? '';
    for (const call of ["module.require('./dice')", "module?.require('./dice')", "createRequire(__filename)('./dice')"]) {
      const tree = withChanges({ 'functions/src/cargo.ts': `${cargo}export const loaded = ${call};\n` });
      expect(() => select(tree), call).toThrow(/Cannot safely attribute Functions source functions\/src\/cargo\.ts: .*require/);
    }
  });
});

describe('Functions sources no Function reaches', () => {
  const unreached = withChanges({ 'functions/src/clientShared.ts': 'export const CLIENT_LIMIT = 3;\n' });

  it('treats the shared Functions test helpers as test-only files', () => {
    const result = classifyChangedFiles(['functions/src/testing/memoryFirestore.ts']);
    expect(result.targets).toEqual([]);
    expect(result.ignoredFiles).toEqual(['functions/src/testing/memoryFirestore.ts']);
  });

  it('refuses a runtime module that imports a test-only helper', () => {
    const cargo = BASE_TREE['functions/src/cargo.ts'] ?? '';
    const tree = withChanges({
      'functions/src/cargo.ts': `import { fakeClock } from './testing/clock';\n${cargo}export const NOW = fakeClock;\n`,
      'functions/src/testing/clock.ts': 'export const fakeClock = 0;\n',
    });
    expect(() => select(tree)).toThrow(/Cannot safely attribute Functions source functions\/src\/cargo\.ts: .*testing/);
  });

  it('keeps Hosting and drops the Functions deploy when both graphs prove a changed source reaches no Function', () => {
    const changed: SourceTree = { ...unreached, 'functions/src/clientShared.ts': 'export const CLIENT_LIMIT = 4;\n' };
    expect(select(changed, unreached).deployOnly).toBe('hosting');

    const result = classifyDeploymentRange({
      before: 'base', after: 'candidate', currentMainTip: 'candidate',
      changedFiles: ['functions/src/clientShared.ts'], verificationChangedFiles: ['functions/src/clientShared.ts'],
      versionMetadataOnly: false, verificationVersionMetadataOnly: false, isAncestor: () => true,
      sourceAtRevision: (revision, file) => (revision === 'base' ? unreached : changed)[file] ?? '',
    });
    expect(result.targets).toEqual(['hosting']);
    expect(result.deployOnly).toBe('hosting');
  });

  it('still deploys the reached Functions when an unreached source changes beside them', () => {
    const changed = { ...unreached, ...DICE_CHANGE, 'functions/src/clientShared.ts': 'export const CLIENT_LIMIT = 4;\n' };
    expect(select(changed, unreached).deployOnly).toBe('hosting,functions:rollDice');
  });
});

// Cases moved from scripts/deployment-targets.test.mjs, which no CI job ran
// (#538). Classification cases need no history; the rest are the real-history
// regression cases #472 kept, so, like the recorded ranges above, they read
// fixed revisions from git and each yields a macrotask turn first.
const HISTORY_TIMEOUT = 120_000;
const yieldTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

function git(args: readonly string[]): string {
  // eslint-disable-next-line no-restricted-syntax -- the selector's source-at-revision seam is synchronous; every case that reaches this yields a macrotask turn first.
  return execFileSync('git', [...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
  });
}
const showAt = (revision: string, path: string) => git(['show', `${revision}:${path}`]);
const changedFilesBetween = (before: string, after: string) => git(['diff', '--name-only', `${before}..${after}`])
  .trim().split('\n');
const selectedFunctions = (selected: string) => selected.split(',')
  .filter((target) => target.startsWith('functions:')).sort();

describe('deploy classification of files outside the Functions graph', () => {
  it('classifies every isolated review entry as Hosting', () => {
    for (const file of ['pc01-review.html', 'pc02-review.html', 'pc03-review.html', 'pc04-review.html',
      'pc06-review.html', 'pc07-review.html', 'pc08-review.html', 'pc09-review.html', 'pc10-1-review.html']) {
      const result = classifyChangedFiles([file]);
      expect(result.targets, file).toEqual(['hosting']);
      expect(result.unknownFiles, file).toEqual([]);
    }
  });

  it('ignores only the three generated PC07 roadmap data artifacts', () => {
    const files = ['docs/PC07_ROADMAP_GANTT.csv', 'docs/PC07_ROADMAP_GANTT.html', 'docs/PC07_ROADMAP_GANTT.json'];
    const result = classifyChangedFiles(files);
    expect(result.targets).toEqual([]);
    expect(result.unknownFiles).toEqual([]);
    expect(result.ignoredFiles).toEqual(files);
    expect(result.riskGates.documentationOnly).toBe(true);
    expect(result.riskGates.roadmapChanged).toBe(true);
    for (const gate of ['unit', 'functions', 'firestore', 'webBuild', 'ticker', 'font', 'typography', 'render', 'bundle'] as const) {
      expect(result.riskGates[gate], `${gate} must not be selected for generated planning exports`).toBe(false);
    }
    const adjacent = classifyChangedFiles(['docs/PC07_ROADMAP_GANTT.js']);
    expect(adjacent.targets).toEqual(['hosting', 'firestore', 'functions']);
    expect(adjacent.unknownFiles).toEqual(['docs/PC07_ROADMAP_GANTT.js']);
  });

  it('ignores stored rendered evidence without treating it as a deployable file', () => {
    const files = [
      'evidence/prompt-428-gm-control/README.md',
      'evidence/prompt-428-gm-control/phone-320-full.png',
    ];
    const result = classifyChangedFiles(files);
    expect(result.targets).toEqual([]);
    expect(result.unknownFiles).toEqual([]);
    expect(result.ignoredFiles).toEqual(files);

    const unexpectedArtifact = classifyChangedFiles(['evidence/prompt-428-gm-control/unexpected.ts']);
    expect(unexpectedArtifact.unknownFiles).toEqual(['evidence/prompt-428-gm-control/unexpected.ts']);
    expect(unexpectedArtifact.targets).toEqual(['hosting', 'firestore', 'functions']);
  });

  it('casting bundle sources select Functions and Hosting without Firestore deployment', () => {
    for (const file of ['companion/casting.mjs', 'companion/csv.mjs', 'companion/session-contract.mjs',
      'scripts/build-casting-companion-core.mjs']) {
      const result = classifyChangedFiles([file]);
      expect(result.targets, file).toEqual(['hosting', 'functions']);
      expect(result.unknownFiles, file).toEqual([]);
    }
    expect(classifyChangedFiles(['casting/index.html']).targets).toEqual(['hosting']);
  });

  it('tracker snapshot exception is exact and unknown paths remain fail closed', () => {
    const adjacent = classifyChangedFiles(['docs/tracker/another-export.json']);
    expect(adjacent.targets).toEqual(['hosting', 'firestore', 'functions']);
    expect(adjacent.unknownFiles).toEqual(['docs/tracker/another-export.json']);
  });
});

type PackageDocument = Record<string, unknown> & {
  dependencies: Record<string, string>;
  scripts: Record<string, string>;
};
const DEPLOYMENT_BASELINE = '3d2aa54140ced8b80add86b460516568ed7c58c7';
const TRACKER_CANDIDATE = '3e8709755e9d03680c8823b0e273f71ec85462ab';
const PUBLISHED_MAIN = 'aa2c89f5d369d42b94a91ecadaa4244d0d1c2d08';
const TRACKER_SNAPSHOT = 'docs/tracker/github-snapshot.json';
const packageAt = (revision: string) => JSON.parse(showAt(revision, 'package.json')) as PackageDocument;

describe('tracker tooling in a recorded deployment range', () => {
  it('tracker snapshot and reviewed command aliases do not select application deployment', async () => {
    await yieldTurn();
    const snapshot = classifyChangedFiles([TRACKER_SNAPSHOT]);
    expect(snapshot.targets).toEqual([]);
    expect(snapshot.unknownFiles).toEqual([]);
    expect(snapshot.ignoredFiles).toEqual([TRACKER_SNAPSHOT]);

    const packageResult = classifyChangedFiles(['package.json'], {
      packageJsonChange: {
        beforePackage: packageAt(DEPLOYMENT_BASELINE),
        afterPackage: packageAt(TRACKER_CANDIDATE),
      },
    });
    expect(packageResult.targets).toEqual([]);
    expect(packageResult.unknownFiles).toEqual([]);
    expect(packageResult.ignoredFiles).toEqual(['package.json']);
    expect(packageResult.riskGates.lint).toBe(true);
    expect(packageResult.riskGates.unit).toBe(true);
    expect(packageResult.riskGates.webBuild).toBe(true);
  }, HISTORY_TIMEOUT);

  it('the real deployment range keeps tracker tooling out of app targets and retains its gates', async () => {
    await yieldTurn();
    const result = classifyDeploymentRange({
      before: DEPLOYMENT_BASELINE,
      verificationBefore: PUBLISHED_MAIN,
      after: TRACKER_CANDIDATE,
      currentMainTip: TRACKER_CANDIDATE,
    });
    expect(result.targets).toEqual([]);
    expect(result.unknownFiles).toEqual([]);
    expect(result.ignoredFiles).toContain(TRACKER_SNAPSHOT);
    expect(result.ignoredFiles).toContain('package.json');
    expect(result.riskGates.lint).toBe(true);
    expect(result.riskGates.unit).toBe(true);
  }, HISTORY_TIMEOUT);

  it('package deploy suppression requires the exact aliases and fails closed for other changes', async () => {
    await yieldTurn();
    const beforePackage = packageAt(DEPLOYMENT_BASELINE);
    const afterPackage = packageAt(TRACKER_CANDIDATE);

    const exactAliasResult = classifyChangedFiles(['package.json'], {
      packageJsonChange: { beforePackage, afterPackage },
    });
    expect(exactAliasResult.targets).toEqual([]);
    expect(exactAliasResult.ignoredFiles).toEqual(['package.json']);

    const changedDependency = structuredClone(afterPackage);
    changedDependency.dependencies.firebase = '^12.99.0';
    const dependencyResult = classifyChangedFiles(['package.json'], {
      packageJsonChange: { beforePackage, afterPackage: changedDependency },
    });
    expect(dependencyResult.targets).toEqual(['hosting']);
    expect(dependencyResult.ignoredFiles).toEqual([]);

    const changedCommand = structuredClone(afterPackage);
    changedCommand.scripts['prompt-tracker'] = 'node scripts/other.mjs';
    const commandResult = classifyChangedFiles(['package.json'], {
      packageJsonChange: { beforePackage, afterPackage: changedCommand },
    });
    expect(commandResult.targets).toEqual(['hosting']);

    const missingComparison = classifyChangedFiles(['package.json']);
    expect(missingComparison.targets).toEqual(['hosting']);
  }, HISTORY_TIMEOUT);
});

type FirebaseConfig = Record<string, Record<string, unknown> | undefined>;
const FIREBASE_HEADER_BASELINE = '56bc3d0fbac935ceb7a11e05fa44675f9b69ea3f';
const FIREBASE_HEADER_CANDIDATE = 'e0a6eed9085b0d597e9fbdae23ee81568c8145fc';
const firebaseAt = (revision: string) => JSON.parse(showAt(revision, 'firebase.json')) as FirebaseConfig;

describe('firebase.json changes in recorded revisions', () => {
  it('a firebase.json change confined to hosting selects Hosting only', async () => {
    await yieldTurn();
    const result = classifyChangedFiles(['firebase.json'], {
      firebaseJsonChange: {
        beforeFirebase: firebaseAt(FIREBASE_HEADER_BASELINE),
        afterFirebase: firebaseAt(FIREBASE_HEADER_CANDIDATE),
      },
    });
    expect(result.targets).toEqual(['hosting']);
    expect(result.unknownFiles).toEqual([]);
  }, HISTORY_TIMEOUT);

  it('the site-wide robots header range deploys Hosting without demanding a callable proof', async () => {
    await yieldTurn();
    const result = classifyDeploymentRange({
      before: FIREBASE_HEADER_BASELINE,
      after: FIREBASE_HEADER_CANDIDATE,
      currentMainTip: FIREBASE_HEADER_CANDIDATE,
      changedFiles: ['firebase.json'],
      verificationChangedFiles: ['firebase.json'],
    });
    expect(result.targets).toEqual(['hosting']);
    expect(result.deployOnly).toBe('hosting');
  }, HISTORY_TIMEOUT);

  it('firebase.json sections map to their own targets and emulators deploy nothing', async () => {
    await yieldTurn();
    const beforeFirebase = firebaseAt(FIREBASE_HEADER_BASELINE);
    const classify = (mutate: (config: FirebaseConfig) => void) => {
      const afterFirebase = structuredClone(beforeFirebase);
      mutate(afterFirebase);
      return classifyChangedFiles(['firebase.json'], { firebaseJsonChange: { beforeFirebase, afterFirebase } }).targets;
    };
    expect(classify((config) => { config.firestore = { ...config.firestore, rules: 'other.rules' }; })).toEqual(['firestore']);
    expect(classify((config) => { config.functions = { source: 'other-functions' }; })).toEqual(['functions']);
    expect(classify((config) => { config.emulators = { ui: { enabled: false } }; })).toEqual([]);
  }, HISTORY_TIMEOUT);

  it('a functions section change in firebase.json still requires a named callable proof', async () => {
    await yieldTurn();
    const beforeFirebase = firebaseAt(FIREBASE_HEADER_BASELINE);
    const afterFirebase = structuredClone(beforeFirebase);
    afterFirebase.functions = { source: 'other-functions' };
    const { targets } = classifyChangedFiles(['firebase.json'], { firebaseJsonChange: { beforeFirebase, afterFirebase } });
    expect(targets).toContain('functions');
    expect(() => deploymentSelector({
      before: 'base', after: 'candidate', files: ['firebase.json'], targets,
      sourceAtRevision: () => '', isAncestor: () => false,
    })).toThrow(/no named callable deployment could be proven/);
  }, HISTORY_TIMEOUT);

  it('firebase.json falls back to every target when unreadable, added, removed, or another key changes', async () => {
    await yieldTurn();
    const config = firebaseAt(FIREBASE_HEADER_BASELINE);
    const all = ['hosting', 'firestore', 'functions'];
    const classify = (firebaseJsonChange?: { beforeFirebase: unknown; afterFirebase: unknown }) =>
      classifyChangedFiles(['firebase.json'], firebaseJsonChange ? { firebaseJsonChange } : {}).targets;
    expect(classify(undefined)).toEqual(all);
    expect(classify({ beforeFirebase: undefined, afterFirebase: config })).toEqual(all);
    expect(classify({ beforeFirebase: config, afterFirebase: undefined })).toEqual(all);
    expect(classify({ beforeFirebase: config, afterFirebase: { ...config, storage: { rules: 'storage.rules' } } })).toEqual(all);
    expect(classify({ beforeFirebase: config, afterFirebase: ['not', 'an', 'object'] })).toEqual(all);
  }, HISTORY_TIMEOUT);
});

describe('recorded real-history Functions selections', () => {
  it('PC01 selects its new callables and existing ship-map writers for deployment', async () => {
    await yieldTurn();
    const before = '9fc824f5';
    const after = '33fb746d';
    const selected = deploymentSelector({
      before, after, files: changedFilesBetween(before, after), targets: ['hosting', 'firestore', 'functions'],
    });
    for (const name of [
      'requestScout', 'resolvePendingScoutRequest', 'readPrivateScoutResult',
      'listPendingScoutRequests', 'listMyScoutReports', 'readMyScoutDiscoveryNote',
      'activateEndeavourEcmDevice', 'readEndeavourEcmDeviceWorkspace',
      'advanceTurn', 'jumpShip', 'moveShipToLocation', 'runMaintenance', 'joinSession', 'resumeSession',
    ]) {
      expect(selected.includes(`functions:${name}`), `${name} must receive the PC01 ship-map contract`).toBe(true);
    }
  }, HISTORY_TIMEOUT);

  // PC10.4 integration tip: every game callable imports the telemetry onCall.
  const SECURITY_DENIAL_WIRED_REVISION = '35c5366f0cdf74ef36ab74918cb3d7eefd5969fe';
  it('a security-denial telemetry change redeploys every wrapped callable and nothing else', async () => {
    await yieldTurn();
    const file = 'functions/src/securityDenialTelemetry.ts';
    const atWired = (path: string) => showAt(SECURITY_DENIAL_WIRED_REVISION, path);
    const selected = selectedFunctions(deploymentSelector({
      before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
      isAncestor: () => false,
      sourceAtRevision: (revision, path) => path === file && revision === 'candidate'
        ? `${atWired(path)}\n// later telemetry change\n` : atWired(path),
    }));
    // 207 index onCall exports, 19 module onCall exports and 2 factory-built
    // callables (TypeScript symbol trace of the wired revision).
    expect(selected.length).toBe(228);
    for (const name of ['rollDice', 'joinSession', 'addShipDamage', 'repairConsolesFromAlly',
      'listGmScoutResolutionLog', 'resolvePendingScoutRequest', 'completeShuttleArrival',
      'repairMaliades', 'runWolfAgentDetectorTest', 'buildEndeavourScienceDevice']) {
      expect(selected.includes(`functions:${name}`), `${name} runs through the telemetry wrapper`).toBe(true);
    }
    for (const name of ['castingCompanionCommand', 'expireStalePlayers', 'deleteInactiveSessions',
      'automaticallyResolveScoutRequest', 'parkShuttlesAtAirspaceClosure', 'scheduleAirspaceClosureParking',
      'advanceWolfAttackLifecycle']) {
      expect(selected.includes(`functions:${name}`), `${name} does not use the telemetry wrapper`).toBe(false);
    }
  }, HISTORY_TIMEOUT);

  // PC10.4 fix branch: casting and the game wrapper share callableDenialReporting.ts.
  const SHARED_DENIAL_REPORTING_REVISION = '086c545ac';
  it('a shared denial-reporting change redeploys every wrapped callable and the casting command', async () => {
    await yieldTurn();
    const file = 'functions/src/callableDenialReporting.ts';
    const atRevision = (path: string) => showAt(SHARED_DENIAL_REPORTING_REVISION, path);
    const selected = selectedFunctions(deploymentSelector({
      before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
      isAncestor: () => false,
      sourceAtRevision: (revision, path) => path === file && revision === 'base'
        ? `${atRevision(path)}\n// earlier shared reporting\n` : atRevision(path),
    }));
    expect(selected.length).toBe(229);
    for (const name of ['castingCompanionCommand', 'rollDice', 'repairConsolesFromAlly', 'completeShuttleArrival']) {
      expect(selected.includes(`functions:${name}`), `${name} reports denials through the shared helper`).toBe(true);
    }
    expect(selected).not.toContain('functions:expireStalePlayers');
  }, HISTORY_TIMEOUT);

  // PC10.4 fix tip: every wrapped callable is built with the telemetry onCall,
  // which shares callableDenialReporting.ts with the casting transport.
  const PC10_4_FIX_TIP = '36d62736f7ea7fa32d8c8dad5ba3c32ffc4f5545';
  it('the telemetry resolver lists every wrapped callable at the fix tip', async () => {
    await yieldTurn();
    const file = 'functions/src/securityDenialTelemetry.ts';
    const atFixTip = (path: string) => showAt(PC10_4_FIX_TIP, path);
    const selected = selectedFunctions(deploymentSelector({
      before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
      isAncestor: () => false,
      sourceAtRevision: (revision, path) => revision === 'base' && path === file
        ? `${atFixTip(path)}\n// earlier helper\n` : atFixTip(path),
    }));
    expect(selected.length).toBe(228);
    expect(selected).toContain('functions:runWolfAgentDetectorTest');
  }, HISTORY_TIMEOUT);

  const PC05_REVIEWED_CANDIDATE = 'c27842ff6d9e240209bbfc5798f7dbeff519110a';
  it('PC05 setup and maintenance candidate selects runtime consumers before release', async () => {
    await yieldTurn();
    const before = '7782840d';
    const after = PC05_REVIEWED_CANDIDATE;
    const selected = deploymentSelector({
      before, after, files: changedFilesBetween(before, after), targets: ['hosting', 'functions'],
    }).split(',');
    for (const name of [
      'startGame', 'confirmSetup', 'joinSession', 'resumeSession', 'assignLoyalty',
      'runMaintenance', 'rerollVipUnrest', 'resolveShipMutiny',
      'runSmallShipMaintenance', 'runVoyage33Maintenance', 'jumpShip',
    ]) {
      expect(selected.includes(`functions:${name}`), `${name} must receive the PC05 contract`).toBe(true);
    }
  }, HISTORY_TIMEOUT);

  it('includes unchanged callable bodies affected by PC05 index-local authority helpers', async () => {
    await yieldTurn();
    const selected = deploymentSelector({
      before: '7782840d', after: PC05_REVIEWED_CANDIDATE, files: ['functions/src/index.ts'], targets: ['functions'],
    }).split(',');
    for (const name of ['transferShuttleCargoCommand', 'recycleWithBoa', 'requestShuttleDeparture',
      'beginShuttleTransit', 'retargetShuttleTransit', 'publishPressDispatch', 'dismissPressDispatch',
      'getWolfCommanderTargeting', 'applyWolfCommanderTargetRerolls', 'finishWolfCommanderTargetingRerolls',
      'startGame', 'setReplacementEligibility', 'assignReplacementRole', 'setFacilitatorCensusNote',
      'calculateArrestPosse', 'deliverWolfCultIntelligence', 'transitionCrisis', 'setDiseaseQuarantine',
      'recordZealotryResponse', 'recordCivilUnrestResolution', 'submitCivilUnrestGrievance',
      'authorArbourVision', 'authorFacilitatorRuleCall', 'setCandidatePlanCheckpoint', 'revealAndroidProof',
      'triggerDradisContact', 'setPressEnabled', 'setGmControlsLocked', 'advanceTurn',
      'startSinglePlayerDemo', 'replayTurnStartAnnouncement', 'beginOpenAirspacePhase',
      'extendAirspaceWindow', 'setEmergencyTimerPaused', 'declareWolfAttack',
      'advanceWolfAttackToLongRange', 'startWolfConsoleVisit', 'resolveWolfConsoleSabotage',
      'submitWolfSupplySabotage', 'submitWolfHomingBeacon', 'submitWolfIntelligence',
      'investigateAsIntelligenceAgent', 'fleeDestroyedShip', 'rollDice']) {
      expect(selected.includes(`functions:${name}`), `${name} consumes a changed shared authority helper`).toBe(true);
    }
  }, HISTORY_TIMEOUT);

  // These gates prove a historical PC06 source transition. New checkpoint code is
  // covered by its own exact current candidate audit; it cannot rewrite history.
  const PC06_RELEASE_SHA = 'bf222fbaf4661ed31c154528a49e8f47344b1846';
  const PC06_IMPLEMENTATION_CANDIDATE = '033260dede184135406aba608a3f58093e94df0a';
  const pc06SourceAtRevision = (revision: string, file: string) => {
    if (revision === PC06_IMPLEMENTATION_CANDIDATE && file === 'functions/src/missionCraftCommitment.ts') {
      return showAt(PC06_RELEASE_SHA, file);
    }
    try { return showAt(revision, file); } catch {
      if (revision === PC05_REVIEWED_CANDIDATE) return '';
      throw new Error(`Missing candidate source ${file}`);
    }
  };
  const selectPc06 = (files: readonly string[]) => deploymentSelector({
    before: PC05_REVIEWED_CANDIDATE, after: PC06_IMPLEMENTATION_CANDIDATE,
    files, targets: ['functions'], sourceAtRevision: pc06SourceAtRevision, isAncestor: () => false,
  });
  it('selects the PC06 private navigation and shared index helper writers', async () => {
    await yieldTurn();
    const navigation = selectedFunctions(selectPc06(['functions/src/navigationProjection.ts']));
    for (const name of ['commitAwayMissionLifecycleCommand', 'confirmFleetPartition', 'joinSession', 'resumeSession',
      'jumpShip', 'moveShipToLocation']) {
      expect(navigation, name).toContain(`functions:${name}`);
    }
    const index = selectedFunctions(selectPc06(['functions/src/index.ts']));
    for (const name of ['recycleWithBoa', 'publishPressDispatch', 'runMaintenance', 'sendFleetGroupMessage', 'jumpSmallShip']) {
      expect(index, name).toContain(`functions:${name}`);
    }
  }, HISTORY_TIMEOUT);

  // Each PC06 repair reads both revisions' real sources and must select exactly
  // the callables its fix reached.
  const selectRepair = (baseRevision: string, candidateRevision: string, files: readonly string[],
    absentAtBase: readonly string[] = []) => selectedFunctions(deploymentSelector({
    before: 'base', after: 'candidate', files, targets: ['functions'], isAncestor: () => false,
    sourceAtRevision: (revision, file) => (revision === 'base' && absentAtBase.includes(file)
      ? '' : showAt(revision === 'base' ? baseRevision : candidateRevision, file)),
  }));

  it('deploys the fleet partition repair and its exact mission eligibility helper', async () => {
    await yieldTurn();
    expect(selectRepair('a43a7acd2037941a05108588515b8c7e12564551', 'db16d3ee615d3c2e78f79e877b01cf261e76485a',
      ['functions/src/index.ts', 'functions/src/missionEligibility.ts'])).toEqual(['functions:confirmFleetPartition']);
  }, HISTORY_TIMEOUT);

  it('deploys the separate scout taxi courier and only its exact new contract consumer', async () => {
    await yieldTurn();
    expect(selectRepair('de80e029d242f750690fa0460a46dc9ef9c82b00', '137bd64b',
      ['functions/src/index.ts', 'functions/src/scoutTaxiCommunication.ts'], ['functions/src/scoutTaxiCommunication.ts']))
      .toEqual(['functions:sendScoutTaxiCourier']);
  }, HISTORY_TIMEOUT);

  it('deploys both exact current Starlight fuel policy consumers', async () => {
    await yieldTurn();
    expect(selectRepair('a1fd66dc5014ff3c9ea8035edecd8ca394e3d76c', 'f274dd44', ['functions/src/starlightScout.ts']))
      .toEqual(['functions:requestScout', 'functions:sendScoutTaxiCourier']);
  }, HISTORY_TIMEOUT);

  it('deploys the captured-cycle Voyage command and its sole local receipt helper consumer', async () => {
    await yieldTurn();
    expect(selectRepair('a1fd66dc5014ff3c9ea8035edecd8ca394e3d76c', 'ebd0e6fd', ['functions/src/index.ts']))
      .toEqual(['functions:runVoyage33Maintenance']);
  }, HISTORY_TIMEOUT);

  // #477: the command-receipt module is a shared dependency of every callable
  // that runs its envelope, so a change to it redeploys each of them and no
  // callable that does not import it.
  it('a command-receipt module change redeploys every callable that runs through it', async () => {
    await yieldTurn();
    const file = 'functions/src/commandReceipt.ts';
    const working = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
    const selected = selectedFunctions(deploymentSelector({
      before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
      isAncestor: () => false,
      sourceAtRevision: (revision, path) => {
        const source = working(path);
        return revision === 'base' && path === file && source !== null ? `${source}\n// earlier receipt module\n` : source;
      },
    }));
    expect(selected, 'fighter builds run through the command-receipt module').toContain('functions:buildFighter');
    // #481 moved the Fighter Wing exchange onto the module.
    expect(selected, 'the Fighter Wing exchange runs through the command-receipt module')
      .toContain('functions:exchangeAegisFighterWings');
    // #481 part 6 moved the fighter-wing correction onto the module.
    expect(selected, 'the fighter-wing correction runs through the command-receipt module')
      .toContain('functions:setFighterWingCount');
    // releaseGmInstance and applyPermissionedDismantling are declared own-receipt exceptions, so they never
    // run the module.
    for (const name of ['releaseGmInstance', 'applyPermissionedDismantling', 'expireStalePlayers']) {
      expect(selected, `${name} keeps its hand-written envelope`).not.toContain(`functions:${name}`);
    }
  }, HISTORY_TIMEOUT);

  // The lane A review range changed functions/tsconfig.json, an input every
  // Function is built from, so it redeploys every Function by name in batches.
  it('the review range that changed the Functions compiler settings deploys every Function by name', async () => {
    await yieldTurn();
    const before = '627852b83';
    const after = '17e58229e';
    const result = classifyDeploymentRange({ before, after, currentMainTip: after, isAncestor: () => true });
    const names = selectedFunctions(result.deployOnly ?? '');
    expect(names.length, `selected ${names.length} Functions`).toBeGreaterThan(200);
    for (const name of ['functions:buildFighter', 'functions:parkShuttlesAtAirspaceClosure', 'functions:expireStalePlayers']) {
      expect(names, name).toContain(name);
    }
  }, HISTORY_TIMEOUT);
});
