import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import {
  classifyRiskGates,
  formatRiskGateOutputs,
  GENERATED_ROADMAP_FILES,
  isVersionMetadataOnlyPackageChange,
  ROOT_REPOSITORY_METADATA_FILES,
} from './risk-gates.mjs';

export const ALL_DEPLOYMENT_TARGETS = Object.freeze([
  'hosting',
  'firestore',
  'functions',
]);

const WEB_FILES = new Set([
  'index.html',
  'pc01-review.html',
  'pc02-review.html',
  'pc03-review.html',
  'pc04-review.html',
  'pc06-review.html',
  'pc07-review.html',
  'pc08-review.html',
  'pc09-review.html',
  'pc10-1-review.html',
  'package.json',
  'package-lock.json',
]);

const FIRESTORE_FILES = new Set([
  'firestore.rules',
  'firestore.indexes.json',
]);

const TOOLING_ONLY_FILES = new Set([
  'docs/implementation-prompts.json',
  'docs/tracker/github-crosswalk.json',
  'docs/tracker/github-snapshot.json',
  'scripts/github-prompt-tracker.mjs',
  'scripts/github-prompt-tracker.test.mjs',
  'scripts/prompt-tracker-consumers.test.mjs',
  'scripts/tracker-risk-gate.test.mjs',
  ...GENERATED_ROADMAP_FILES,
  'config/render-performance-baseline.json',
  // Read only by CI's threat-model validator; no deployed surface loads it.
  'security/threat-model.json',
  // Read only by the copy guard (scripts/player-copy-contract.mjs) and its
  // tests; no deployed surface loads it (#530, 0.6.3 security review N11).
  'config/player-copy-contract.json',
]);

const TRACKER_PACKAGE_SCRIPT_ADDITIONS = Object.freeze({
  'prompt-tracker': 'node scripts/github-prompt-tracker.mjs',
  'test:prompt-tracker': 'node --test scripts/prompt-tracker-consumers.test.mjs scripts/github-prompt-tracker.test.mjs scripts/tracker-risk-gate.test.mjs',
});

const VERIFIED_LIVE_FUNCTION_BASELINES = Object.freeze([{
  sha: '2e413cfb58b56300b6003a57d031686cc776caa8',
  callables: [
    'requestShuttleDeparture', 'beginShuttleTransit', 'retargetShuttleTransit', 'completeShuttleArrival',
  ],
}]);

function normalizeFile(file) {
  return String(file).trim().replaceAll('\\', '/').replace(/^\.\//, '');
}

function isDocumentation(file) {
  return /(?:^|\/)(?:README(?:\..*)?|.*\.md)$/i.test(file);
}

// functions/src/testing/ holds the shared Functions test fakes and case tables;
// the reach analysis refuses a runtime module that imports one.
const FUNCTIONS_TEST_HELPERS = 'functions/src/testing/';

function isTestFile(file) {
  return file.startsWith(FUNCTIONS_TEST_HELPERS) ||
    /(?:^|\/)(?:__tests__|tests)(?:\/|$)/i.test(file) ||
    /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/i.test(file);
}

function isToolingOnly(file) {
  return TOOLING_ONLY_FILES.has(file) ||
    ROOT_REPOSITORY_METADATA_FILES.includes(file) ||
    file.startsWith('.githooks/') ||
    file.startsWith('.github/') ||
    (file.startsWith('scripts/') && file !== 'scripts/build-casting-companion-core.mjs') ||
    /(?:^|\/)(?:eslint\.config\.|\.eslintrc|vitest\.config\.)/.test(file);
}

function addAllTargets(targets) {
  for (const target of ALL_DEPLOYMENT_TARGETS) targets.add(target);
}

export function classifyChangedFiles(files, {
  manual = false,
  versionMetadataOnly = false,
  packageJsonChange,
  firebaseJsonChange,
} = {}) {
  if (manual) {
    return {
      targets: [...ALL_DEPLOYMENT_TARGETS],
      unknownFiles: [],
      ignoredFiles: [],
      riskGates: classifyRiskGates([], { manual: true }),
    };
  }

  const targets = new Set();
  const unknownFiles = [];
  const ignoredFiles = [];
  const normalizedFiles = [...new Set(files.map(normalizeFile).filter(Boolean))].sort();

  for (const file of normalizedFiles) {
    if (file === 'package.json' && isTrackerPackageScriptAddition(packageJsonChange)) {
      ignoredFiles.push(file);
      continue;
    }
    if (isDocumentation(file) || isTestFile(file) || isToolingOnly(file) ||
        (file.startsWith('evidence/') && file.toLowerCase().endsWith('.png'))) {
      ignoredFiles.push(file);
      continue;
    }
    if (file === 'firebase.json') {
      const sectionTargets = firebaseJsonSectionTargets(firebaseJsonChange);
      if (sectionTargets) for (const target of sectionTargets) targets.add(target);
      else addAllTargets(targets);
    } else if (file === '.firebaserc') {
      addAllTargets(targets);
    } else if (FIRESTORE_FILES.has(file)) {
      targets.add('firestore');
    } else if (/^companion\/(?:casting|csv|session-contract)\.mjs$/.test(file) || file === 'scripts/build-casting-companion-core.mjs') {
      targets.add('functions');
      targets.add('hosting');
    } else if (file.startsWith('companion/') || file.startsWith('casting/')) {
      targets.add('hosting');
    } else if (file.startsWith('functions/')) {
      targets.add('functions');
    } else if (
      WEB_FILES.has(file) ||
      file.startsWith('src/') ||
      file.startsWith('public/') ||
      /^tsconfig[^/]*\.json$/i.test(file) ||
      /^vite\.config\.[^/]+$/i.test(file)
    ) {
      targets.add('hosting');
    } else {
      unknownFiles.push(file);
      addAllTargets(targets);
    }
  }

  return {
    targets: ALL_DEPLOYMENT_TARGETS.filter((target) => targets.has(target)),
    unknownFiles,
    ignoredFiles,
    riskGates: classifyRiskGates(normalizedFiles, { manual, versionMetadataOnly }),
  };
}

const FIREBASE_JSON_SECTION_TARGETS = Object.freeze({
  hosting: Object.freeze(['hosting']),
  firestore: Object.freeze(['firestore']),
  functions: Object.freeze(['functions']),
  emulators: Object.freeze([]),
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Returns the targets owned by the changed top-level firebase.json sections, or
// null when the change cannot be attributed (added, deleted, unparseable, or an
// unmapped key changed) so the caller fails closed to every target.
function firebaseJsonSectionTargets(change) {
  const beforeFirebase = change?.beforeFirebase;
  const afterFirebase = change?.afterFirebase;
  if (!isPlainObject(beforeFirebase) || !isPlainObject(afterFirebase)) return null;
  const selected = new Set();
  for (const key of new Set([...Object.keys(beforeFirebase), ...Object.keys(afterFirebase)])) {
    if (Object.hasOwn(beforeFirebase, key) === Object.hasOwn(afterFirebase, key) &&
        isDeepStrictEqual(beforeFirebase[key], afterFirebase[key])) continue;
    if (!Object.hasOwn(FIREBASE_JSON_SECTION_TARGETS, key)) return null;
    for (const target of FIREBASE_JSON_SECTION_TARGETS[key]) selected.add(target);
  }
  return selected;
}

function isTrackerPackageScriptAddition(change) {
  const beforePackage = change?.beforePackage;
  const afterPackage = change?.afterPackage;
  const beforeScripts = beforePackage?.scripts;
  const afterScripts = afterPackage?.scripts;
  if (!beforeScripts || !afterScripts || typeof beforeScripts !== 'object' ||
      typeof afterScripts !== 'object' || Array.isArray(beforeScripts) || Array.isArray(afterScripts)) {
    return false;
  }
  for (const [name, command] of Object.entries(TRACKER_PACKAGE_SCRIPT_ADDITIONS)) {
    if (Object.hasOwn(beforeScripts, name) || afterScripts[name] !== command) return false;
  }
  const scriptsWithoutTrackerCommands = structuredClone(afterScripts);
  for (const name of Object.keys(TRACKER_PACKAGE_SCRIPT_ADDITIONS)) {
    delete scriptsWithoutTrackerCommands[name];
  }
  return isDeepStrictEqual(beforeScripts, scriptsWithoutTrackerCommands) &&
    isDeepStrictEqual(
      Object.fromEntries(Object.entries(beforePackage).filter(([key]) => key !== 'scripts')),
      Object.fromEntries(Object.entries(afterPackage).filter(([key]) => key !== 'scripts')),
    );
}

function jsonAtRevision(revision, file, cwd = process.cwd()) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${revision}:${file}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd,
    }));
  } catch {
    return undefined;
  }
}

function versionMetadataOnlyForRange(before, after, files, cwd = process.cwd()) {
  if (!files.includes('package.json') || !files.includes('package-lock.json')) return false;
  return isVersionMetadataOnlyPackageChange({
    beforePackage: jsonAtRevision(before, 'package.json', cwd),
    afterPackage: jsonAtRevision(after, 'package.json', cwd),
    beforeLockfile: jsonAtRevision(before, 'package-lock.json', cwd),
    afterLockfile: jsonAtRevision(after, 'package-lock.json', cwd),
  });
}

function revisionIsAncestor(before, after, cwd = process.cwd()) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', before, after], {
      stdio: 'ignore', cwd,
    });
    return true;
  } catch {
    return false;
  }
}

export function classifyDeploymentRange({
  before,
  verificationBefore = before,
  after,
  currentMainTip = after,
  manual = false,
  changedFiles,
  verificationChangedFiles,
  versionMetadataOnly,
  verificationVersionMetadataOnly,
  cwd = process.cwd(),
  isAncestor = revisionIsAncestor,
  sourceAtRevision = null,
  explain = null,
} = {}) {
  const currentTip = Boolean(after && currentMainTip && after === currentMainTip);
  if (!currentTip) {
    return {
      targets: [],
      unknownFiles: [],
      ignoredFiles: [],
      currentTip: false,
      staleRun: true,
      baselineAncestry: false,
      verificationBaselineAncestry: false,
    };
  }
  if (manual) {
    const classified = classifyChangedFiles([], { manual: true });
    return {
      ...classified,
      deployOnly: everyFunctionSelector({ after, targets: classified.targets, cwd, sourceAtRevision }),
      currentTip: true,
      staleRun: false,
      baselineAncestry: true,
      verificationBaselineAncestry: true,
    };
  }
  if (!before) {
    const classified = classifyChangedFiles(['__missing_diff_revision__']);
    return {
      ...classified,
      deployOnly: deploymentSelector({ targets: classified.targets }),
      currentTip: true,
      staleRun: false,
      baselineAncestry: false,
      verificationBaselineAncestry: false,
    };
  }
  const baselineAncestry = isAncestor(before, after);
  if (!baselineAncestry) {
    return {
      ...classifyChangedFiles(['__unreadable_diff__']),
      currentTip: true,
      staleRun: false,
      baselineAncestry: false,
      verificationBaselineAncestry: false,
    };
  }
  const files = changedFiles ?? filesFromGit(before, after, cwd);
  const metadataOnly = versionMetadataOnly ?? versionMetadataOnlyForRange(before, after, files, cwd);
  const firebaseJsonChange = files.includes('firebase.json') ? {
    beforeFirebase: jsonAtRevision(before, 'firebase.json', cwd),
    afterFirebase: jsonAtRevision(after, 'firebase.json', cwd),
  } : undefined;
  const classification = classifyChangedFiles(files, {
    versionMetadataOnly: metadataOnly,
    packageJsonChange: files.includes('package.json') ? {
      beforePackage: jsonAtRevision(before, 'package.json', cwd),
      afterPackage: jsonAtRevision(after, 'package.json', cwd),
    } : undefined,
    firebaseJsonChange,
  });
  const verificationBaselineAncestry = Boolean(
    verificationBefore && isAncestor(verificationBefore, after),
  );
  if (verificationBaselineAncestry) {
    const verificationFiles = verificationChangedFiles ?? (
      verificationBefore === before ? files : filesFromGit(verificationBefore, after, cwd)
    );
    const verificationMetadataOnly = verificationVersionMetadataOnly ?? versionMetadataOnlyForRange(
      verificationBefore,
      after,
      verificationFiles,
      cwd,
    );
    classification.riskGates = classifyRiskGates(verificationFiles, {
      versionMetadataOnly: verificationMetadataOnly,
    });
  } else {
    classification.riskGates = classifyRiskGates(['__unknown_diff__']);
  }
  // Keep the coarse release gate at Hosting + Functions for callable releases;
  // the Firebase selector below narrows the actual Function mutations.
  if (classification.targets.includes('functions') && !classification.targets.includes('hosting')) {
    classification.targets = ['hosting', ...classification.targets];
  }
  const { deployOnly, deleteFunctions } = deploymentPlan({
    before, after, files, targets: classification.targets, cwd, firebaseJsonChange, sourceAtRevision, explain,
  });
  if (!deleteFunctions.length && !deployOnly.split(',').some(target => target.startsWith('functions:'))) {
    classification.targets = classification.targets.filter(target => target !== 'functions');
  }
  return {
    ...classification,
    deployOnly,
    deleteFunctions,
    currentTip: true,
    staleRun: false,
    baselineAncestry: true,
    verificationBaselineAncestry,
  };
}

// Functions reach analysis. Deploying every Function at once exceeds quota, so
// a range deploys only the Functions whose code it changes. Reach is read from
// each revision's own sources, never from a hand-kept map: the entrypoint's
// exports, every module's static imports and re-exports, and the one bundled
// artifact the casting callable requires. A Function is selected when it uses,
// directly or through other top-level declarations, a declaration, import or
// export the range changes, or when a statement every Function runs at start-up
// changes. A change to a file every Function is built from selects every
// Function by name, which the deploy batches. A shape this analysis cannot
// attribute stops the run.
const FUNCTIONS_ENTRYPOINT = 'functions/src/index.ts';

// castingCompanionCallable.ts requires this esbuild bundle at call time. It is
// built from `entry` by `builder`, so a change to either, or to anything the
// entry imports, reaches the modules that require the bundle.
const BUILT_RUNTIME_ARTIFACTS = Object.freeze({
  'functions/lib/casting-companion-core.cjs': Object.freeze({
    entry: 'functions/casting-companion-entry.mjs',
    builder: 'scripts/build-casting-companion-core.mjs',
  }),
});

const ARTIFACT_BUILDERS = new Set(Object.values(BUILT_RUNTIME_ARTIFACTS).map(artifact => artifact.builder));
const RESOLVABLE_EXTENSIONS = Object.freeze(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const PARSED_SOURCE = /\.(?:[cm]?[jt]s|tsx)$/;

function unattributable(file, reason) {
  return new Error(`Cannot safely attribute Functions source ${file}: ${reason}.`);
}

const MULTI_PUNCTUATORS = Object.freeze([
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=',
  '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>',
]);
const SINGLE_PUNCTUATORS = new Set('{}()[];,<>+-*/%&|^!~?:=.@'.split(''));
// Words after which a `/` starts a regular expression rather than a division.
const REGEX_PREFIX_WORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'do', 'else', 'yield', 'await', 'extends',
]);
// Words that cannot end an expression, so a line break after them never ends a statement.
const OPERATOR_WORDS = new Set([
  ...REGEX_PREFIX_WORDS, 'as', 'satisfies', 'keyof', 'is', 'export', 'import', 'default',
  'let', 'var', 'async', 'declare', 'abstract', 'readonly', 'unique', 'infer', 'from',
]);
// Words that begin a declaration. One on a new line that does not start a new
// statement means the statement boundary is ambiguous, so the run stops.
const DECLARATION_WORDS = new Set([
  'export', 'import', 'function', 'class', 'interface', 'enum', 'const', 'let', 'var', 'namespace',
]);
// Words that continue the previous line's statement.
const CONTINUATION_WORDS = new Set([
  'as', 'satisfies', 'instanceof', 'in', 'of', 'extends', 'implements', 'else', 'catch',
  'finally', 'keyof', 'from', 'is',
]);
const IDENTIFIER = /[A-Za-z_$][\w$]*/y;
const NUMBER = /(?:0[xXoObB][\da-fA-F_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?)/y;

/**
 * Comment-free tokens of a TypeScript or JavaScript source. Each token records
 * whether a line break precedes it and its bracket depth, which is enough to
 * split top-level statements and read their references. An unterminated or
 * unbalanced construct, or a character outside a literal this lexer does not
 * know, throws rather than guessing.
 */
function tokenize(source, file) {
  const tokens = [];
  const stack = [];
  let index = source.startsWith('#!') ? source.indexOf('\n') : 0;
  if (index < 0) index = source.length;
  let newline = true;
  const fail = reason => unattributable(file, `${reason} near offset ${index}`);
  const push = (type, value, depth = stack.length) => {
    tokens.push({ type, value, nl: newline, depth });
    newline = false;
  };
  const previous = () => tokens[tokens.length - 1];
  const scanTemplate = (start) => {
    let cursor = start;
    while (cursor < source.length) {
      const char = source[cursor];
      if (char === '\\') { cursor += 2; continue; }
      if (char === '`') {
        push('template', source.slice(start - 1, cursor + 1));
        tokens[tokens.length - 1].end = true;
        return cursor + 1;
      }
      if (char === '$' && source[cursor + 1] === '{') {
        push('template', source.slice(start - 1, cursor + 2));
        stack.push('${');
        return cursor + 2;
      }
      cursor += 1;
    }
    throw fail('an unterminated template literal');
  };
  const regexAllowed = () => {
    const token = previous();
    if (!token) return true;
    if (token.type === 'punct') return ![')', ']', '++', '--'].includes(token.value);
    if (token.type === 'word') return REGEX_PREFIX_WORDS.has(token.value);
    return false;
  };
  while (index < source.length) {
    const char = source[index];
    if (char === '\n') { newline = true; index += 1; continue; }
    if (char === ' ' || char === '\t' || char === '\r' || char === '\f' || char === '\v' ||
        char === ' ' || char === '﻿' || char === ' ' || char === ' ') {
      if (char === ' ' || char === ' ') newline = true;
      index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '/') {
      const end = source.indexOf('\n', index);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      if (end < 0) throw fail('an unterminated block comment');
      if (source.slice(index, end).includes('\n')) newline = true;
      index = end + 2;
      continue;
    }
    if (char === '\'' || char === '"') {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== char) {
        if (source[cursor] === '\n') throw fail('a line break inside a string literal');
        cursor += source[cursor] === '\\' ? 2 : 1;
      }
      if (cursor >= source.length) throw fail('an unterminated string literal');
      push('string', source.slice(index, cursor + 1));
      index = cursor + 1;
      continue;
    }
    if (char === '`') { index = scanTemplate(index + 1); continue; }
    if (char === '}' && stack[stack.length - 1] === '${') {
      stack.pop();
      index = scanTemplate(index + 1);
      continue;
    }
    IDENTIFIER.lastIndex = index;
    const word = IDENTIFIER.exec(source);
    if (word) {
      push('word', word[0]);
      index += word[0].length;
      continue;
    }
    if (char === '#' && /[A-Za-z_$]/.test(source[index + 1] ?? '')) {
      IDENTIFIER.lastIndex = index + 1;
      const name = IDENTIFIER.exec(source)[0];
      push('private', `#${name}`);
      index += name.length + 1;
      continue;
    }
    NUMBER.lastIndex = index;
    const number = /[\d.]/.test(char) ? NUMBER.exec(source) : null;
    if (number && number[0] !== '.' && !(char === '.' && number[0].length === 1)) {
      push('number', number[0]);
      index += number[0].length;
      continue;
    }
    if (char === '/' && regexAllowed()) {
      let cursor = index + 1;
      let inClass = false;
      while (cursor < source.length) {
        const current = source[cursor];
        if (current === '\n') throw fail('a line break inside a regular expression');
        if (current === '\\') { cursor += 2; continue; }
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) break;
        cursor += 1;
      }
      if (cursor >= source.length) throw fail('an unterminated regular expression');
      cursor += 1;
      while (/[A-Za-z]/.test(source[cursor] ?? '')) cursor += 1;
      push('regex', source.slice(index, cursor));
      index = cursor;
      continue;
    }
    const multi = MULTI_PUNCTUATORS.find(punctuator => source.startsWith(punctuator, index));
    if (multi && !(multi === '?.' && /\d/.test(source[index + 2] ?? ''))) {
      push('punct', multi);
      index += multi.length;
      continue;
    }
    if (SINGLE_PUNCTUATORS.has(char)) {
      if (char === '{' || char === '(' || char === '[') {
        push('punct', char);
        stack.push(char);
      } else if (char === '}' || char === ')' || char === ']') {
        const open = { '}': '{', ')': '(', ']': '[' }[char];
        if (stack.pop() !== open) throw fail(`an unbalanced ${char}`);
        push('punct', char);
      } else {
        push('punct', char);
      }
      index += 1;
      continue;
    }
    throw fail(`the unexpected character ${JSON.stringify(char)}`);
  }
  if (stack.length) throw unattributable(file, `an unclosed ${stack[stack.length - 1]}`);
  return tokens;
}

function endsExpression(token) {
  if (!token) return false;
  if (token.type === 'word') return !OPERATOR_WORDS.has(token.value);
  if (token.type === 'template') return token.end === true;
  if (token.type === 'punct') return [')', ']', '}', '>', '++', '--'].includes(token.value);
  return true;
}

function startsStatement(token) {
  if (token.type === 'word') return !CONTINUATION_WORDS.has(token.value);
  return token.type === 'string' || token.type === 'number';
}

/** Top-level statements: split at `;` and at line breaks where a new statement must begin. */
function topLevelStatements(tokens, file) {
  const statements = [];
  let current = [];
  const close = () => {
    if (current.length && !(current.length === 1 && current[0].value === ';')) statements.push(current);
    current = [];
  };
  for (const token of tokens) {
    const topLevel = token.depth === 0 && !(token.type === 'punct' && [')', ']', '}'].includes(token.value));
    const last = current[current.length - 1];
    if (topLevel && current.length && token.nl && startsStatement(token) && endsExpression(last)) {
      close();
    } else if (topLevel && current.length && token.nl && token.type === 'word' && DECLARATION_WORDS.has(token.value) &&
        last.type === 'word') {
      throw unattributable(file, `it cannot tell where the statement before \`${token.value}\` ends`);
    }
    current.push(token);
    if (token.depth === 0 && token.type === 'punct' && token.value === ';') close();
  }
  close();
  return statements;
}

function isWord(token, value) {
  return token?.type === 'word' && (value === undefined || token.value === value);
}

function stringValue(token) {
  return token.value.slice(1, -1);
}

function matchingClose(tokens, openIndex) {
  const depth = tokens[openIndex].depth;
  for (let index = openIndex + 1; index < tokens.length; index += 1) {
    if (tokens[index].depth === depth && [')', ']', '}'].includes(tokens[index].value) &&
        tokens[index].type === 'punct') return index;
  }
  return -1;
}

function parseSpecifierList(tokens, start, file) {
  // tokens[start] is `{`; returns specifiers and the index after `}`.
  const end = matchingClose(tokens, start);
  if (end < 0) throw unattributable(file, 'an unclosed import or export list');
  const specifiers = [];
  let index = start + 1;
  while (index < end) {
    let typeOnly = false;
    if (isWord(tokens[index], 'type') && tokens[index + 1] && tokens[index + 1].value !== ',' &&
        tokens[index + 1].value !== '}' && !isWord(tokens[index + 1], 'as')) {
      typeOnly = true;
      index += 1;
    }
    const nameToken = tokens[index];
    if (!nameToken || (nameToken.type !== 'word' && nameToken.type !== 'string')) {
      throw unattributable(file, 'an import or export list it cannot read');
    }
    const name = nameToken.type === 'string' ? stringValue(nameToken) : nameToken.value;
    let alias = name;
    index += 1;
    if (isWord(tokens[index], 'as')) {
      const aliasToken = tokens[index + 1];
      if (!aliasToken || (aliasToken.type !== 'word' && aliasToken.type !== 'string')) {
        throw unattributable(file, 'an import or export alias it cannot read');
      }
      alias = aliasToken.type === 'string' ? stringValue(aliasToken) : aliasToken.value;
      index += 2;
    }
    specifiers.push({ name, alias, typeOnly });
    if (tokens[index]?.value === ',') index += 1;
    else if (index !== end) throw unattributable(file, 'an import or export list it cannot read');
  }
  return { specifiers, next: end + 1 };
}

function parseImport(tokens, file) {
  let index = 1;
  let typeOnly = false;
  if (isWord(tokens[index], 'type') && !isWord(tokens[index + 1], 'from') && tokens[index + 1]?.value !== ',') {
    typeOnly = true;
    index += 1;
  }
  if (tokens[index]?.type === 'string') {
    return { spec: stringValue(tokens[index]), bindings: [], sideEffect: true, typeOnly: false };
  }
  const bindings = [];
  if (isWord(tokens[index]) && !isWord(tokens[index], 'from')) {
    if (tokens[index + 1]?.value === '=') throw unattributable(file, 'an import-equals declaration');
    bindings.push({ local: tokens[index].value, imported: 'default', typeOnly });
    index += 1;
    if (tokens[index]?.value === ',') index += 1;
  }
  if (tokens[index]?.value === '*') {
    if (!isWord(tokens[index + 1], 'as') || !isWord(tokens[index + 2])) {
      throw unattributable(file, 'a namespace import it cannot read');
    }
    bindings.push({ local: tokens[index + 2].value, imported: '*', typeOnly });
    index += 3;
  } else if (tokens[index]?.value === '{') {
    const list = parseSpecifierList(tokens, index, file);
    for (const { name, alias, typeOnly: specifierType } of list.specifiers) {
      bindings.push({ local: alias, imported: name, typeOnly: typeOnly || specifierType });
    }
    index = list.next;
  }
  if (!isWord(tokens[index], 'from') || tokens[index + 1]?.type !== 'string') {
    throw unattributable(file, 'an import declaration it cannot read');
  }
  return { spec: stringValue(tokens[index + 1]), bindings, sideEffect: false, typeOnly };
}

function parseExportClause(tokens, start, file) {
  let index = start;
  let typeOnly = false;
  if (isWord(tokens[index], 'type')) { typeOnly = true; index += 1; }
  if (tokens[index]?.value === '*') {
    return { star: true };
  }
  const list = parseSpecifierList(tokens, index, file);
  let spec = null;
  if (isWord(tokens[list.next], 'from')) {
    if (tokens[list.next + 1]?.type !== 'string') throw unattributable(file, 'an export declaration it cannot read');
    spec = stringValue(tokens[list.next + 1]);
  }
  return {
    star: false,
    spec,
    entries: list.specifiers.map(({ name, alias, typeOnly: specifierType }) => ({
      local: name, exported: alias, typeOnly: typeOnly || specifierType,
    })),
  };
}

/** Names bound by a `const`, `let` or `var` statement, over-approximated for patterns and generics. */
function declaratorNames(tokens, start) {
  const names = new Set();
  const depth = tokens[start]?.depth ?? 0;
  const take = (index) => {
    const token = tokens[index];
    if (isWord(token)) { names.add(token.value); return; }
    if (token && (token.value === '{' || token.value === '[')) {
      const end = matchingClose(tokens, index);
      for (let cursor = index + 1; cursor < end; cursor += 1) {
        if (isWord(tokens[cursor])) names.add(tokens[cursor].value);
      }
    }
  };
  take(start);
  for (let index = start + 1; index < tokens.length; index += 1) {
    if (tokens[index].depth === depth && tokens[index].value === ',' && tokens[index].type === 'punct') take(index + 1);
  }
  return names;
}

/** The callee of `NAME = callee(...)` when that call is the whole initializer of the only declarator. */
function soleCallInitializer(tokens, nameIndex) {
  let index = nameIndex + 1;
  if (tokens[index]?.value === ':') {
    let angles = 0;
    for (index += 1; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.depth !== tokens[nameIndex].depth || token.type !== 'punct') continue;
      if (token.value === '<') angles += 1;
      else if (token.value === '>') angles -= 1;
      else if (token.value === '>>') angles -= 2;
      else if (token.value === '>>>') angles -= 3;
      else if (token.value === '=' && angles <= 0) break;
    }
  }
  if (tokens[index]?.value !== '=') return null;
  index += 1;
  if (!isWord(tokens[index])) return null;
  const callee = tokens[index].value;
  index += 1;
  while (tokens[index]?.value === '.' && isWord(tokens[index + 1])) index += 2;
  if (tokens[index]?.value === '<') {
    let angles = 0;
    for (; index < tokens.length; index += 1) {
      const value = tokens[index].type === 'punct' ? tokens[index].value : '';
      if (value === '<') angles += 1;
      else if (value === '>') angles -= 1;
      else if (value === '>>') angles -= 2;
      else if (value === '>>>') angles -= 3;
      if (angles <= 0 && (value === '>' || value === '>>' || value === '>>>')) { index += 1; break; }
    }
  }
  if (tokens[index]?.value !== '(') return null;
  const close = matchingClose(tokens, index);
  if (close < 0) return null;
  const rest = tokens.slice(close + 1);
  if (rest.length > 1 || (rest.length === 1 && rest[0].value !== ';')) return null;
  return callee;
}

/**
 * Bindings a declaration's initializer calls a method on while the module
 * loads (`registry.set(...)` in `const x = registry.set(...)`). Such a call may
 * mutate the receiver, so whoever uses the receiver depends on the declaration.
 * Calls inside a nested function body run later and are not counted.
 */
function initializerReceivers(tokens, start) {
  const receivers = new Set();
  for (let index = start; index < tokens.length - 3; index += 1) {
    const token = tokens[index];
    if (token.depth !== 0 || !isWord(token)) continue;
    const before = tokens[index - 1];
    if (before?.type === 'punct' && (before.value === '.' || before.value === '?.')) continue;
    const dot = tokens[index + 1];
    if (dot.type !== 'punct' || (dot.value !== '.' && dot.value !== '?.')) continue;
    if (isWord(tokens[index + 2]) && tokens[index + 3]?.value === '(') receivers.add(token.value);
  }
  return receivers;
}

/** The runtime shape of one parsed source: bindings, declarations, exports and edges. */
function parseModule(source, file) {
  const tokens = tokenize(source, file);
  const module = {
    file,
    imports: [],
    bindings: new Map(),
    declarations: new Map(),
    exportClauses: [],
    starExports: [],
    requires: [],
    statements: [],
    globals: [],
  };
  for (const tokensOfStatement of topLevelStatements(tokens, file)) {
    const statement = {
      tokens: tokensOfStatement,
      text: tokensOfStatement.map(token => token.value).join(' '),
      refs: new Set(),
      requires: [],
      declares: [],
      kind: 'global',
    };
    for (let index = 0; index < tokensOfStatement.length; index += 1) {
      const token = tokensOfStatement[index];
      if (token.type !== 'word') continue;
      const before = tokensOfStatement[index - 1];
      const after = tokensOfStatement[index + 1];
      const member = before?.type === 'punct' && (before.value === '.' || before.value === '?.');
      // `module.require(...)`, `x?.require(...)` and `createRequire(...)` load a
      // module this analysis cannot see, so they are refused, not skipped.
      if ((member && token.value === 'require' && (after?.value === '(' || after?.value === '?.')) ||
          token.value === 'createRequire') {
        throw unattributable(file, `a require it cannot read (${member ? `.${token.value}` : token.value})`);
      }
      if (member) continue;
      if (token.value === 'import' && after?.value === '(') {
        throw unattributable(file, 'a dynamic import()');
      }
      if (token.value === 'require') {
        const spec = tokensOfStatement[index + 2];
        if (after?.value !== '(' || spec?.type !== 'string' || tokensOfStatement[index + 3]?.value !== ')') {
          throw unattributable(file, 'a require() it cannot read');
        }
        module.requires.push(stringValue(spec));
        statement.requires.push(stringValue(spec));
      }
      statement.refs.add(token.value);
    }
    module.statements.push(statement);
    const first = tokensOfStatement[0];
    let index = 0;
    let exported = false;
    if (isWord(first, 'import') && tokensOfStatement[1]?.value !== '.') {
      const declaration = parseImport(tokensOfStatement, file);
      statement.kind = 'import';
      module.imports.push(declaration);
      for (const binding of declaration.bindings) module.bindings.set(binding.local, { ...binding, spec: declaration.spec });
      if (declaration.sideEffect) module.globals.push(statement);
      continue;
    }
    if (isWord(first, 'export')) { exported = true; index = 1; }
    if (exported && (tokensOfStatement[index]?.value === '{' || tokensOfStatement[index]?.value === '*' ||
        (isWord(tokensOfStatement[index], 'type') && tokensOfStatement[index + 1]?.value === '{'))) {
      const clause = parseExportClause(tokensOfStatement, index, file);
      statement.kind = 'export';
      if (clause.star) {
        const fromIndex = tokensOfStatement.findIndex(token => isWord(token, 'from'));
        const spec = tokensOfStatement[fromIndex + 1];
        if (fromIndex < 0 || spec?.type !== 'string') throw unattributable(file, 'an export * it cannot read');
        const typeOnly = isWord(tokensOfStatement[index], 'type');
        module.starExports.push({ spec: stringValue(spec), typeOnly });
      } else {
        module.exportClauses.push(clause);
      }
      continue;
    }
    if (exported && (isWord(tokensOfStatement[index], 'default') || tokensOfStatement[index]?.value === '=' ||
        isWord(tokensOfStatement[index], 'import') || isWord(tokensOfStatement[index], 'as'))) {
      throw unattributable(file, `an export form it cannot attribute (${statement.text.slice(0, 60)})`);
    }
    let ambient = false;
    if (isWord(tokensOfStatement[index], 'declare')) { ambient = true; index += 1; }
    if (isWord(tokensOfStatement[index], 'async')) index += 1;
    if (isWord(tokensOfStatement[index], 'abstract')) index += 1;
    const keyword = tokensOfStatement[index]?.type === 'word' ? tokensOfStatement[index].value : null;
    let kind = null;
    let names = [];
    if (keyword === 'module' && tokensOfStatement[index + 1]?.value === '.' &&
        tokensOfStatement[index + 2]?.value === 'exports') {
      throw unattributable(file, 'it writes exports directly');
    }
    if (keyword === 'function') {
      kind = 'function';
      const nameIndex = tokensOfStatement[index + 1]?.value === '*' ? index + 2 : index + 1;
      if (isWord(tokensOfStatement[nameIndex])) names = [tokensOfStatement[nameIndex].value];
    } else if (keyword === 'class' || keyword === 'interface' || keyword === 'enum' ||
        keyword === 'namespace' || keyword === 'module' ||
        (keyword === 'type' && isWord(tokensOfStatement[index + 1]))) {
      kind = keyword === 'type' || keyword === 'interface' ? 'type' : keyword;
      if (isWord(tokensOfStatement[index + 1])) names = [tokensOfStatement[index + 1].value];
    } else if (keyword === 'const' && isWord(tokensOfStatement[index + 1], 'enum')) {
      kind = 'enum';
      if (isWord(tokensOfStatement[index + 2])) names = [tokensOfStatement[index + 2].value];
    } else if (keyword === 'const' || keyword === 'let' || keyword === 'var') {
      const callee = keyword === 'const' && isWord(tokensOfStatement[index + 1])
        ? soleCallInitializer(tokensOfStatement, index + 1) : null;
      kind = callee ? 'call' : keyword === 'const' ? 'value' : 'variable';
      names = callee ? [tokensOfStatement[index + 1].value] : [...declaratorNames(tokensOfStatement, index + 1)];
      statement.callee = callee;
      statement.mutates = initializerReceivers(tokensOfStatement, index + 1);
    }
    if (!kind) {
      if (exported) throw unattributable(file, `an export it cannot read (${statement.text.slice(0, 60)})`);
      module.globals.push(statement);
      continue;
    }
    if (ambient) kind = 'type';
    if (!names.length) throw unattributable(file, `a ${keyword} declaration without a name it can read`);
    statement.kind = 'declaration';
    statement.declares = names;
    for (const name of names) {
      const entries = module.declarations.get(name) ?? [];
      entries.push({ statement, kind, exported, callee: statement.callee ?? null });
      module.declarations.set(name, entries);
    }
  }
  return module;
}

function posixDirname(file) {
  const slash = file.lastIndexOf('/');
  return slash < 0 ? '' : file.slice(0, slash);
}

function posixJoin(directory, relative) {
  const parts = directory ? directory.split('/') : [];
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

function isLocalSpec(spec) {
  return spec.startsWith('./') || spec.startsWith('../');
}

/** Reads, parses and links every module the entrypoint reaches at one revision. */
function functionsGraphAtRevision(revision, read) {
  const modules = new Map();
  const edges = new Map();
  const sources = new Map();
  const sourceOf = (file) => {
    if (!sources.has(file)) {
      const source = read(revision, file);
      sources.set(file, typeof source === 'string' && source !== '' ? source : null);
    }
    return sources.get(file);
  };
  const resolve = (from, spec) => {
    const base = posixJoin(posixDirname(from), spec);
    if (base === null) throw unattributable(from, `the import ${spec} leaves the repository`);
    if (Object.hasOwn(BUILT_RUNTIME_ARTIFACTS, base)) return base;
    const candidates = /\.[cm]?[jt]sx?$|\.json$/.test(base)
      ? [base, ...(base.endsWith('.js') ? [base.replace(/\.js$/, '.ts')] : [])]
      : [...RESOLVABLE_EXTENSIONS.map(extension => `${base}${extension}`),
        ...RESOLVABLE_EXTENSIONS.map(extension => `${base}/index${extension}`)];
    const found = candidates.find(candidate => sourceOf(candidate) !== null);
    if (!found) throw unattributable(from, `the import ${spec} does not resolve at ${revision}`);
    return found;
  };
  const queue = [];
  const visit = (file) => {
    if (modules.has(file)) return;
    modules.set(file, null);
    queue.push(file);
  };
  if (sourceOf(FUNCTIONS_ENTRYPOINT) === null) return { revision, modules, edges, entry: null };
  visit(FUNCTIONS_ENTRYPOINT);
  while (queue.length) {
    const file = queue.shift();
    const targets = new Set();
    edges.set(file, targets);
    const artifact = BUILT_RUNTIME_ARTIFACTS[file];
    if (artifact) {
      modules.set(file, { file, artifact: true });
      for (const source of [artifact.entry, artifact.builder]) {
        if (sourceOf(source) === null) throw unattributable(file, `its source ${source} is absent at ${revision}`);
        targets.add(source);
        visit(source);
      }
      continue;
    }
    if (ARTIFACT_BUILDERS.has(file) || !PARSED_SOURCE.test(file)) {
      modules.set(file, { file, leaf: true });
      continue;
    }
    const module = parseModule(sourceOf(file), file);
    module.resolved = new Map();
    modules.set(file, module);
    const runtimeSpecs = [
      ...module.imports.filter(declaration => declaration.sideEffect || declaration.bindings.some(binding => !binding.typeOnly))
        .map(declaration => declaration.spec),
      ...module.exportClauses.filter(clause => clause.spec && clause.entries.some(entry => !entry.typeOnly))
        .map(clause => clause.spec),
      ...module.starExports.filter(star => !star.typeOnly).map(star => star.spec),
    ];
    for (const spec of runtimeSpecs) {
      if (!isLocalSpec(spec)) continue;
      const target = resolve(file, spec);
      if (target === FUNCTIONS_ENTRYPOINT) throw unattributable(file, 'it imports the Functions entrypoint');
      if (target.startsWith(FUNCTIONS_TEST_HELPERS)) throw unattributable(file, `it imports the test-only ${target}`);
      module.resolved.set(spec, target);
      targets.add(target);
      visit(target);
    }
    for (const spec of module.requires) {
      const target = isLocalSpec(spec) ? posixJoin(posixDirname(file), spec) : null;
      if (!target || !Object.hasOwn(BUILT_RUNTIME_ARTIFACTS, target)) {
        throw unattributable(file, `it requires ${spec}, which is not a known built artifact`);
      }
      targets.add(target);
      visit(target);
    }
  }
  return { revision, modules, edges, entry: modules.get(FUNCTIONS_ENTRYPOINT) };
}

/** Modules every Function loads at start-up: the entrypoint's static imports, not the lazily required bundle. */
function startupModules(graph) {
  const startup = new Set();
  if (!graph.entry) return startup;
  const queue = [FUNCTIONS_ENTRYPOINT];
  startup.add(FUNCTIONS_ENTRYPOINT);
  while (queue.length) {
    for (const target of graph.edges.get(queue.shift()) ?? []) {
      if (Object.hasOwn(BUILT_RUNTIME_ARTIFACTS, target) || startup.has(target)) continue;
      startup.add(target);
      queue.push(target);
    }
  }
  return startup;
}

const NON_DEPLOYING_KINDS = new Set(['function', 'class', 'type', 'enum', 'namespace', 'module']);

/**
 * Whether a declared export is a deployed Function. Every trigger is a sole
 * call (`onCall(...)`, a wrapper or a factory), so a call-shaped export counts
 * as one: an extra name fails the deploy loudly, while a missed one would
 * silently never deploy. Any other value export cannot be attributed.
 */
function classifyDeclaredExport(module, name) {
  const entries = module.declarations.get(name);
  if (entries.every(entry => NON_DEPLOYING_KINDS.has(entry.kind))) return { deploys: false };
  if (entries.length === 1 && entries[0].kind === 'call') return { deploys: true };
  throw unattributable(module.file, `export ${name} is not a function call it can attribute`);
}

function resolveModuleExport(graph, file, name, seen = new Set()) {
  const key = `${file}#${name}`;
  if (seen.has(key)) throw unattributable(file, `export ${name} re-exports itself`);
  seen.add(key);
  const module = graph.modules.get(file);
  if (!module || module.leaf || module.artifact) throw unattributable(file, `it cannot read export ${name}`);
  for (const clause of module.exportClauses) {
    for (const entry of clause.entries) {
      if (entry.exported !== name) continue;
      if (entry.typeOnly) return { deploys: false };
      if (clause.spec) {
        const target = module.resolved.get(clause.spec);
        if (!target) throw unattributable(file, `export ${name} comes from the package ${clause.spec}`);
        return resolveModuleExport(graph, target, entry.local, seen);
      }
      return resolveLocalExport(graph, module, entry.local, seen);
    }
  }
  if (module.declarations.get(name)?.some(entry => entry.exported)) return classifyDeclaredExport(module, name);
  if (module.starExports.length) throw unattributable(file, `export ${name} may come from an export *`);
  throw unattributable(file, `it does not export ${name}`);
}

function resolveLocalExport(graph, module, local, seen) {
  if (module.declarations.has(local)) return classifyDeclaredExport(module, local);
  const binding = module.bindings.get(local);
  if (!binding) throw unattributable(module.file, `it exports ${local} without declaring or importing it`);
  if (binding.typeOnly) return { deploys: false };
  const target = module.resolved.get(binding.spec);
  if (!target) throw unattributable(module.file, `export ${local} comes from the package ${binding.spec}`);
  if (binding.imported === '*' || binding.imported === 'default') {
    throw unattributable(module.file, `export ${local} re-exports a ${binding.imported === '*' ? 'namespace' : 'default'} import`);
  }
  return resolveModuleExport(graph, target, binding.imported, seen);
}

// Reach is traced between top-level parts of each module: one node per
// declared name, import binding and export-list entry, one for the statements
// that run when the module loads, and one standing for the whole module.
const nodeId = (file, key) => `${file}\u0000${key}`;

/** Comparable text of each top-level part of a parsed module. */
function moduleParts(module) {
  const parts = new Map();
  if (!module) return parts;
  if (module.leaf || module.artifact) return parts;
  for (const [local, binding] of module.bindings) {
    parts.set(`import:${local}`, `${binding.spec}|${binding.imported}|${binding.typeOnly}`);
  }
  for (const clause of module.exportClauses) {
    for (const entry of clause.entries) {
      parts.set(`export:${entry.exported}`, `${clause.spec ?? ''}|${entry.local}|${entry.typeOnly}`);
    }
  }
  for (const star of module.starExports) parts.set(`star:${star.spec}`, String(star.typeOnly));
  for (const [name, entries] of module.declarations) {
    parts.set(`decl:${name}`, entries.map(entry => entry.statement.text).join('\n'));
  }
  if (module.globals.length) parts.set('global', module.globals.map(statement => statement.text).join('\n'));
  return parts;
}

/** The node an import of `name` from `file` reaches, following export lists and `export *`. */
function exportedNode(graph, file, name, seen = new Set()) {
  const module = graph.modules.get(file);
  if (!module) throw unattributable(file, `it cannot read export ${name}`);
  if (module.leaf || module.artifact) return nodeId(file, 'module');
  const key = `${file}#${name}`;
  if (seen.has(key)) throw unattributable(file, `export ${name} re-exports itself`);
  seen.add(key);
  if (module.exportClauses.some(clause => clause.entries.some(entry => entry.exported === name))) {
    return nodeId(file, `export:${name}`);
  }
  if (module.declarations.has(name)) return nodeId(file, `decl:${name}`);
  const providers = [];
  for (const star of module.starExports) {
    if (star.typeOnly) continue;
    const target = module.resolved.get(star.spec);
    if (!target) throw unattributable(file, `export * from the package ${star.spec} may provide ${name}`);
    try {
      providers.push(exportedNode(graph, target, name, seen));
    } catch {
      // Another star export may provide the name.
    }
  }
  if (providers.length === 1) return providers[0];
  throw unattributable(file, providers.length ? `export ${name} is ambiguous` : `it does not export ${name}`);
}

/** Every part node of every module at one revision, with edges to the parts each one uses. */
function partGraph(graph) {
  const edges = new Map();
  const link = (from, to) => {
    if (!edges.has(from)) edges.set(from, new Set());
    if (to) edges.get(from).add(to);
  };
  for (const [file, module] of graph.modules) {
    const whole = nodeId(file, 'module');
    link(whole);
    if (module.artifact) {
      const artifact = BUILT_RUNTIME_ARTIFACTS[file];
      link(whole, nodeId(artifact.entry, 'module'));
      link(whole, nodeId(artifact.builder, 'module'));
      continue;
    }
    if (module.leaf) continue;
    const refsOf = (statements, from) => {
      for (const statement of statements) {
        for (const ref of statement.refs) {
          if (module.declarations.has(ref)) link(from, nodeId(file, `decl:${ref}`));
          if (module.bindings.has(ref)) link(from, nodeId(file, `import:${ref}`));
        }
        for (const spec of statement.requires) link(from, nodeId(posixJoin(posixDirname(file), spec), 'module'));
      }
    };
    for (const key of moduleParts(module).keys()) link(whole, nodeId(file, key));
    for (const [name, entries] of module.declarations) {
      refsOf(entries.map(entry => entry.statement), nodeId(file, `decl:${name}`));
    }
    const load = nodeId(file, 'global');
    link(load);
    // A declaration whose initializer may mutate a receiver is used by every
    // part that uses the receiver. One that nothing in its module uses and
    // that is not exported runs only for its side effect when the module loads.
    const referenced = new Set();
    for (const statement of module.statements) {
      for (const ref of statement.refs) if (!statement.declares.includes(ref)) referenced.add(ref);
    }
    for (const clause of module.exportClauses) for (const entry of clause.entries) referenced.add(entry.local);
    for (const [name, entries] of module.declarations) {
      const declaration = nodeId(file, `decl:${name}`);
      for (const entry of entries) {
        for (const receiver of entry.statement.mutates ?? []) {
          if (receiver === name) continue;
          if (module.declarations.has(receiver)) link(nodeId(file, `decl:${receiver}`), declaration);
          const binding = module.bindings.get(receiver);
          const target = binding && !binding.typeOnly ? module.resolved.get(binding.spec) : undefined;
          if (!binding || binding.typeOnly) continue;
          link(nodeId(file, `import:${receiver}`), declaration);
          if (target && binding.imported !== '*' && binding.imported !== 'default') {
            link(exportedNode(graph, target, binding.imported), declaration);
          } else if (target) link(nodeId(target, 'module'), declaration);
        }
      }
      if (!referenced.has(name) && entries.every(entry => !entry.exported) &&
          entries.some(entry => entry.kind === 'call')) link(load, declaration);
    }
    refsOf(module.globals.filter(statement => statement.kind !== 'import'), load);
    for (const declaration of module.imports) {
      if (declaration.sideEffect && module.resolved.has(declaration.spec)) {
        link(load, nodeId(module.resolved.get(declaration.spec), 'module'));
      }
    }
    // Using anything a module imports or re-exports loads that module first,
    // so its load-time statements reach every part that uses the binding, and
    // the importing module's own load. Start-up modules already reach every
    // Function; this carries the lazily required bundle's load-time changes.
    const loadsOf = (target) => {
      const loaded = graph.modules.get(target);
      return loaded && !loaded.leaf && !loaded.artifact ? nodeId(target, 'global') : null;
    };
    for (const target of new Set(module.resolved.values())) link(load, loadsOf(target));
    for (const [local, binding] of module.bindings) {
      const from = nodeId(file, `import:${local}`);
      link(from);
      const target = module.resolved.get(binding.spec);
      if (binding.typeOnly || !target) continue;
      link(from, binding.imported === '*' || binding.imported === 'default'
        ? nodeId(target, 'module') : exportedNode(graph, target, binding.imported));
      link(from, loadsOf(target));
    }
    for (const clause of module.exportClauses) {
      for (const entry of clause.entries) {
        const from = nodeId(file, `export:${entry.exported}`);
        link(from);
        if (entry.typeOnly) continue;
        if (clause.spec) {
          const target = module.resolved.get(clause.spec);
          if (target) {
            link(from, exportedNode(graph, target, entry.local));
            link(from, loadsOf(target));
          }
          continue;
        }
        if (module.declarations.has(entry.local)) link(from, nodeId(file, `decl:${entry.local}`));
        if (module.bindings.has(entry.local)) link(from, nodeId(file, `import:${entry.local}`));
      }
    }
    for (const star of module.starExports) {
      const target = module.resolved.get(star.spec);
      if (!star.typeOnly && target) link(nodeId(file, `star:${star.spec}`), nodeId(target, 'module'));
    }
  }
  const importers = new Map();
  for (const [from, targets] of edges) {
    for (const to of targets) {
      if (!importers.has(to)) importers.set(to, []);
      importers.get(to).push(from);
    }
  }
  return importers;
}

/** Deployed Functions the entrypoint exports, each with the part node it starts from. */
function entrypointFunctions(graph) {
  const functions = new Map();
  const index = graph.entry;
  if (!index) return functions;
  if (index.starExports.some(star => !star.typeOnly)) {
    throw unattributable(FUNCTIONS_ENTRYPOINT, 'an export * hides which Functions it deploys');
  }
  // `exports.x = ...`, `Object.assign(exports, ...)` and `module.exports` add
  // Functions this analysis cannot name, and deletion trusts it to name every one.
  // Any reference to `module` can reach its exports, e.g. `(module).exports` or an alias.
  if (index.statements.some(statement => statement.refs.has('exports') || statement.refs.has('module'))) {
    throw unattributable(FUNCTIONS_ENTRYPOINT, 'it writes exports directly');
  }
  const add = (name, node) => {
    if (functions.has(name)) throw unattributable(FUNCTIONS_ENTRYPOINT, `it exports ${name} twice`);
    functions.set(name, node);
  };
  for (const [name, entries] of index.declarations) {
    if (entries.some(entry => entry.exported) && classifyDeclaredExport(index, name).deploys) {
      add(name, nodeId(FUNCTIONS_ENTRYPOINT, `decl:${name}`));
    }
  }
  for (const clause of index.exportClauses) {
    for (const entry of clause.entries) {
      if (entry.typeOnly) continue;
      let shape;
      if (clause.spec) {
        const target = index.resolved.get(clause.spec);
        if (!target) throw unattributable(FUNCTIONS_ENTRYPOINT, `export ${entry.exported} comes from the package ${clause.spec}`);
        shape = resolveModuleExport(graph, target, entry.local);
      } else {
        shape = resolveLocalExport(graph, index, entry.local, new Set());
      }
      if (shape.deploys) add(entry.exported, nodeId(FUNCTIONS_ENTRYPOINT, `export:${entry.exported}`));
    }
  }
  return functions;
}

function entrypointKeyReason(key) {
  if (key === 'global') return 'every function runs the changed entrypoint load-time statements';
  if (key === 'module') return 'the entrypoint changed only in comments or formatting';
  const separator = key.indexOf(':');
  const [kind, name] = [key.slice(0, separator), key.slice(separator + 1)];
  if (kind === 'decl') return `reaches entrypoint declaration ${name}`;
  if (kind === 'import') return `reaches entrypoint import ${name}`;
  return 'its entrypoint export changed';
}

function functionsSourceReader(cwd, sourceAtRevision) {
  if (sourceAtRevision) {
    return (revision, file) => {
      const source = sourceAtRevision(revision, file);
      if (source === null || source === undefined || source === '') return null;
      if (typeof source !== 'string') throw new Error(`Cannot safely read ${revision}:${file}.`);
      return source;
    };
  }
  const trees = new Map();
  return (revision, file) => {
    if (!trees.has(revision)) {
      try {
        trees.set(revision, new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', revision], {
          encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd, maxBuffer: 64 * 1024 * 1024,
        }).split('\n').filter(Boolean)));
      } catch {
        throw new Error(`Cannot safely list sources at ${revision} to attribute Functions changes.`);
      }
    }
    if (!trees.get(revision).has(file)) return null;
    try {
      return execFileSync('git', ['show', `${revision}:${file}`], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd, maxBuffer: 64 * 1024 * 1024,
      });
    } catch {
      throw new Error(`Cannot safely read ${revision}:${file} to attribute Functions changes.`);
    }
  };
}

function analyzeFunctionsAt(revision, read) {
  const graph = functionsGraphAtRevision(revision, read);
  return { graph, importers: partGraph(graph), startup: startupModules(graph), functions: entrypointFunctions(graph) };
}

/**
 * Changed part keys of one changed file. A file this analysis does not parse,
 * or an edit that changes no part (comments or formatting only), changes every
 * part, so its consumers are still selected.
 */
function changedParts(file, previous, current) {
  const before = previous.graph.modules.get(file);
  const after = current.graph.modules.get(file);
  const beforeParts = moduleParts(before);
  const afterParts = moduleParts(after);
  const allKeys = [...new Set(['module', ...beforeParts.keys(), ...afterParts.keys()])];
  if ((before && (before.leaf || before.artifact)) || (after && (after.leaf || after.artifact))) return allKeys;
  const keys = allKeys.filter(key => key !== 'module' && beforeParts.get(key) !== afterParts.get(key));
  return keys.length ? keys : allKeys;
}

/**
 * Deployed Functions the range changes, each with the reasons it was chosen.
 * Both revisions are traced, so a Function that reached a changed part before
 * the range, or reaches one after it, is selected. An added or removed export
 * is selected so the deploy creates or deletes it. A changed statement that
 * runs when a start-up module loads reaches every Function.
 */
/**
 * Files every Function is built or configured from, which no import graph
 * attributes: the Functions package, lockfile, compiler and npm settings and
 * ignore list. A change to one (or to the firebase.json functions section)
 * selects every Function by name, so the deploy still batches them.
 */
const EVERY_FUNCTION_INPUTS = new Set([
  'functions/package.json',
  'functions/package-lock.json',
  'functions/tsconfig.json',
  'functions/.npmrc',
  'functions/.gitignore',
]);

function callablesChangedInRange({ before, after, files, cwd, sourceAtRevision, everyFunctionInputs = [], explain = null }) {
  const read = functionsSourceReader(cwd, sourceAtRevision);
  const previous = analyzeFunctionsAt(before, read);
  const current = analyzeFunctionsAt(after, read);
  // A missing, renamed or emptied entrypoint would otherwise read as removing
  // every Function, and Deploy deletes removed Functions.
  if (previous.functions.size && !current.functions.size) {
    throw unattributable(FUNCTIONS_ENTRYPOINT, `it exports no Function at ${after}, while ${before} exported ` +
      `${previous.functions.size}`);
  }
  const analyses = [previous, current];
  const normalized = [...new Set(files.map(normalizeFile).filter(Boolean))].sort();
  const changedFiles = normalized.filter(file => analyses.some(analysis => analysis.graph.modules.has(file)));
  // A source neither revision's graph reaches is loaded by no Function.
  const unreached = new Set();
  const everyFunction = new Set(everyFunctionInputs);
  for (const file of normalized) {
    if (changedFiles.includes(file) || !file.startsWith('functions/')) continue;
    if (isDocumentation(file) || isTestFile(file)) continue;
    if (file.startsWith('functions/src/') && PARSED_SOURCE.test(file)) { unreached.add(file); continue; }
    if (EVERY_FUNCTION_INPUTS.has(file)) { everyFunction.add(file); continue; }
    throw unattributable(file, 'its role in the Functions deploy is unknown');
  }
  const starts = new Map();
  for (const file of changedFiles) {
    for (const key of changedParts(file, previous, current)) {
      const reason = file === FUNCTIONS_ENTRYPOINT ? entrypointKeyReason(key) : `reaches ${file}`;
      if (!starts.has(reason)) starts.set(reason, []);
      starts.get(reason).push(nodeId(file, key));
    }
  }

  const reasons = new Map();
  const note = (name, reason) => reasons.set(name, new Set([...(reasons.get(name) ?? []), reason]));
  const previousFunctions = previous.functions;
  const currentFunctions = current.functions;
  for (const name of currentFunctions.keys()) if (!previousFunctions.has(name)) note(name, 'added to the entrypoint');
  for (const name of previousFunctions.keys()) if (!currentFunctions.has(name)) note(name, 'removed from the entrypoint');
  const kept = [...currentFunctions.keys()].filter(name => previousFunctions.has(name));
  for (const file of everyFunction) for (const name of kept) note(name, `${file} is an input of every Function`);
  // A module that starts or stops loading at start-up runs its load-time statements in every Function.
  for (const [loaded, other] of [[current, previous], [previous, current]]) {
    for (const file of loaded.startup) {
      if (other.startup.has(file) || !loaded.graph.modules.get(file)?.globals?.length) continue;
      for (const name of kept) note(name, `every function now loads or stops loading ${file} at start-up`);
    }
  }
  for (const analysis of analyses) {
    const roots = new Map([...analysis.functions].map(([name, node]) => [node, name]));
    const loadTimeNodes = new Set([...analysis.startup].map(file => nodeId(file, 'global')));
    for (const [reason, nodes] of starts) {
      const queue = [...nodes];
      const seen = new Set(queue);
      let everyFunction = false;
      while (queue.length) {
        const node = queue.pop();
        if (loadTimeNodes.has(node)) everyFunction = true;
        const name = roots.get(node);
        if (name && previousFunctions.has(name) && currentFunctions.has(name)) note(name, reason);
        for (const importer of analysis.importers.get(node) ?? []) {
          if (!seen.has(importer)) { seen.add(importer); queue.push(importer); }
        }
      }
      if (everyFunction) for (const name of kept) note(name, reason);
    }
  }
  const names = [...reasons.keys()].sort();
  if (explain) for (const name of names) for (const reason of [...reasons.get(name)].sort()) explain(name, reason);
  const removed = [...previousFunctions.keys()].filter(name => !currentFunctions.has(name)).sort();
  return { names, unreached, removed };
}

function firebaseJsonFromSources(before, after, cwd, sourceAtRevision) {
  const read = functionsSourceReader(cwd, sourceAtRevision);
  const parse = (revision) => {
    try { return JSON.parse(read(revision, 'firebase.json') ?? ''); } catch { return undefined; }
  };
  return { beforeFirebase: parse(before), afterFirebase: parse(after) };
}

/**
 * Every Function the entrypoint exports at a revision, sorted: the set an
 * owner's manual full deployment names, and the set post-deploy verification
 * expects to find in production (#639).
 */
export function exportedFunctionNamesAt(revision, { cwd = process.cwd(), sourceAtRevision = null } = {}) {
  return [...analyzeFunctionsAt(revision, functionsSourceReader(cwd, sourceAtRevision)).functions.keys()].sort();
}

export function deploymentSelector(options = {}) {
  return deploymentPlan(options).deployOnly;
}

/**
 * The Firebase selector for a range, and the Functions it removed from the
 * entrypoint. The pinned CLI refuses `--only functions:<name>` for a Function
 * gone from source, so a removed Function is never named: Deploy deletes it.
 */
export function deploymentPlan({ before, after, files, targets, cwd = process.cwd(), manual = false, sourceAtRevision = null, isAncestor = (ancestor, descendant) => revisionIsAncestor(ancestor, descendant, cwd), filesSinceBaseline, firebaseJsonChange, explain = null } = {}) {
  if (!targets?.includes('functions')) return { deployOnly: (targets ?? []).join(','), deleteFunctions: [] };
  if (manual) throw new Error('Manual deployment with Functions requires an audited named-function selector.');
  if (!before || !after) throw new Error('Functions deployment requires a known successful deployment baseline.');
  const everyFunctionInputs = [];
  if ((files ?? []).map(normalizeFile).includes('firebase.json')) {
    // An unreadable comparison cannot prove the functions section unchanged.
    const sections = firebaseJsonSectionTargets(firebaseJsonChange ?? firebaseJsonFromSources(before, after, cwd, sourceAtRevision));
    if (!sections || sections.has('functions')) everyFunctionInputs.push('firebase.json');
  }
  let callableBaseline = before;
  for (const receipt of VERIFIED_LIVE_FUNCTION_BASELINES) {
    if (receipt.sha === before || !isAncestor(before, receipt.sha) || !isAncestor(receipt.sha, after)) continue;
    const priorFiles = filesFromGit(before, receipt.sha, cwd);
    const priorCallables = callablesChangedInRange({
      before, after: receipt.sha, files: priorFiles, cwd, sourceAtRevision,
    }).names;
    if (priorCallables.join('|') !== [...receipt.callables].sort().join('|')) {
      throw new Error(`Changes before verified live Function baseline ${receipt.sha} do not match its audited callable receipt.`);
    }
    callableBaseline = receipt.sha;
    break;
  }
  const rangeFiles = callableBaseline === before ? files : filesSinceBaseline ?? filesFromGit(callableBaseline, after, cwd);
  const { names: selected, unreached, removed } = callablesChangedInRange({
    before: callableBaseline, after, files: rangeFiles, cwd, sourceAtRevision, everyFunctionInputs, explain,
  });
  const deployTargets = (targets ?? []).filter((target) => target !== 'functions');
  if (selected.length === 0) {
    // Every file that asked for Functions is a source both graphs prove no
    // Function loads: nothing to deploy there, but Hosting may still ship it.
    const inputs = [...new Set((rangeFiles ?? []).map(normalizeFile).filter(Boolean))]
      .filter(file => file !== 'firebase.json' && classifyChangedFiles([file]).targets.includes('functions'));
    if (!inputs.length || !inputs.every(file => unreached.has(file))) {
      throw new Error('Functions changed but no named callable deployment could be proven.');
    }
  }
  if (!deployTargets.includes('hosting')) deployTargets.unshift('hosting');
  deployTargets.push(...selected.filter((name) => !removed.includes(name)).map((name) => `functions:${name}`));
  return { deployOnly: deployTargets.join(','), deleteFunctions: removed };
}

/**
 * An owner's manual full deployment: every surface, with every Function the
 * entrypoint exports at this commit named, so the deploy helper can check the
 * Hosting dist and deploy the Functions in batches like any other release.
 */
function everyFunctionSelector({ after, targets, cwd, sourceAtRevision }) {
  const surfaces = targets.filter((target) => target !== 'functions');
  if (surfaces.length === targets.length) return surfaces.join(',');
  const names = [...analyzeFunctionsAt(after, functionsSourceReader(cwd, sourceAtRevision)).functions.keys()].sort();
  if (!names.length) throw new Error(`Manual deployment found no exported Functions at ${after}.`);
  return [...surfaces, ...names.map((name) => `functions:${name}`)].join(',');
}

export function formatGitHubOutputs(result) {
  return [
    `targets=${result.targets.join(',')}`,
    `deploy_only=${result.deployOnly ?? result.targets.join(',')}`,
    `function_names=${(result.deployOnly ?? '').split(',').filter((target) => target.startsWith('functions:')).map((target) => target.slice('functions:'.length)).join(',')}`,
    `delete_functions=${(result.deleteFunctions ?? []).join(',')}`,
    `has_targets=${result.targets.length > 0}`,
    `unknown_files=${JSON.stringify(result.unknownFiles)}`,
    `ignored_files=${JSON.stringify(result.ignoredFiles)}`,
    `current_tip=${result.currentTip !== false}`,
    `stale_run=${result.staleRun === true}`,
    `baseline_ancestry=${result.baselineAncestry !== false}`,
    `verification_baseline_ancestry=${result.verificationBaselineAncestry !== false}`,
    formatRiskGateOutputs(result.riskGates ?? classifyRiskGates(['__unknown_diff__'])),
  ].join('\n');
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!name?.startsWith('--') || value === undefined) {
      throw new Error('Usage: deployment-targets.mjs --before <sha> --verification-before <sha> --after <sha> [--current-main-tip <sha>] [--manual true|false]');
    }
    options[name.slice(2)] = value;
    index += 1;
  }
  return options;
}

function filesFromGit(before, after, cwd = process.cwd()) {
  if (!before || !after) return ['__missing_diff_revision__'];
  try {
    return execFileSync('git', ['diff', '--name-only', before, after], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd,
    }).split('\n').filter(Boolean);
  } catch {
    return ['__unreadable_diff__'];
  }
}

if (process.argv[1] && process.argv[1].endsWith('/deployment-targets.mjs')) {
  const options = parseOptions(process.argv.slice(2));
  const result = classifyDeploymentRange({
    before: options.before,
    verificationBefore: options['verification-before'],
    after: options.after,
    currentMainTip: options['current-main-tip'] || options.after,
    manual: options.manual === 'true',
    // Reasons go to stderr: stdout is appended to $GITHUB_OUTPUT as key=value lines.
    explain: (name, reason) => process.stderr.write(`functions:${name} selected: ${reason}\n`),
  });
  process.stdout.write(`${formatGitHubOutputs(result)}\n`);
}
