import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const TECHNICAL_ATTRIBUTES = new Set([
  'className', 'data-state', 'data-status', 'data-slide', 'data-slide-count',
  'htmlFor', 'id', 'key', 'role', 'type',
]);

function posix(file) {
  return file.replaceAll(path.sep, '/');
}

function productionFiles(root, sourceRoots, developerOnlyDirectories = new Set()) {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!developerOnlyDirectories.has(posix(path.relative(root, absolute)))) visit(absolute);
      }
      else if (/\.(?:ts|tsx)$/.test(entry.name) &&
        !/\.(?:test|spec)\.(?:ts|tsx)$/.test(entry.name) &&
        !entry.name.endsWith('.d.ts')) files.push(absolute);
    }
  };
  // A fixture tree may hold only some roots (a scratch tree with no Functions source, for example).
  for (const sourceRoot of sourceRoots) {
    if (fs.existsSync(path.join(root, sourceRoot))) visit(path.join(root, sourceRoot));
  }
  return files;
}

/**
 * #681 (0.6.3): the server's own text. A player reads verbatim only what the server stores in documents
 * players can read (notices, ticker lines, summaries). A thrown refusal reaches a player only as the
 * client's fixed line, and logs reach no player, so literals under a throw, an error builder or a log
 * call are outside the guard; how far it should reach over refusal lines is the owner's call.
 */
function compileServerRefusals(config) {
  if (!config) return undefined;
  return {
    roots: (config.roots ?? []).map((root) => `${root.replace(/\/$/, '')}/`),
    builders: new Set(config.errorBuilders ?? []),
    loggers: new Set(config.loggers ?? []),
  };
}

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return { name: expression.text };
  if (ts.isPropertyAccessExpression(expression)) {
    return { name: expression.name.text, owner: ts.isIdentifier(expression.expression) ? expression.expression.text : undefined };
  }
  return {};
}

function insideServerRefusalOrLog(serverRefusals, relative, ancestors) {
  if (!serverRefusals?.roots.some((root) => relative.startsWith(root))) return false;
  return ancestors.some((node) => {
    if (ts.isThrowStatement(node)) return true;
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return false;
    const { name, owner } = calleeName(node.expression);
    return (name !== undefined && serverRefusals.builders.has(name)) ||
      (owner !== undefined && serverRefusals.loggers.has(owner));
  });
}

function attributeName(ancestors) {
  const attribute = ancestors.findLast((node) => ts.isJsxAttribute(node));
  return attribute && ts.isIdentifier(attribute.name) ? attribute.name.text : undefined;
}

function technicalLiteral(node, ancestors) {
  // Only a node's own parent can name it as its module specifier or property name.
  const parent = ancestors.at(-1);
  if (parent && (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) &&
      parent.moduleSpecifier === node) return true;
  if (parent && (ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent)) && parent.name === node) return true;
  const attribute = attributeName(ancestors);
  if (attribute && (TECHNICAL_ATTRIBUTES.has(attribute) || attribute.startsWith('data-'))) return true;
  // JSX text and non-technical JSX attributes are player-facing even when the
  // entire value is one lowercase word (for example, `turn`).
  if (ts.isJsxText(node) || attribute) return false;
  const text = typeof node.text === 'string' ? node.text.trim() : '';
  return Boolean(text && /^(?:--)?[a-z0-9_.:/@-]+$/.test(text));
}

function literalText(node) {
  if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
    return node.text;
  }
  return undefined;
}

function normalizedCopy(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/** A shipped changelog entry carries its own version literal; the entry being written names APP_VERSION. */
function insideShippedChangelogEntry(ancestors) {
  return ancestors.some((node) => ts.isObjectLiteralExpression(node) && node.properties.some((property) =>
    ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'version' &&
    ts.isStringLiteralLike(property.initializer)));
}

/**
 * The facilitator-wording rule (#681): copy a player can read names the facilitator. A string that only
 * the facilitator can see may keep "GM" once it is reviewed into the contract, file by file or string by
 * string, so a new "GM" anywhere else fails until someone decides who reads it.
 */
function compileFacilitatorWording(wording) {
  if (!wording?.pattern) return undefined;
  const reviewed = new Map();
  for (const entry of wording.facilitatorOnlyStrings ?? []) {
    const strings = reviewed.get(entry.file) ?? new Set();
    for (const text of entry.strings) strings.add(normalizedCopy(text));
    reviewed.set(entry.file, strings);
  }
  return {
    id: wording.id,
    guidance: wording.guidance,
    regex: new RegExp(wording.pattern, wording.flags ?? ''),
    facilitatorOnlyFiles: new Set((wording.facilitatorOnlyFiles ?? []).map((entry) => entry.file)),
    reviewed,
    changelogFile: wording.shippedChangelog?.file,
  };
}

function facilitatorWordingViolation(wording, relative, text, ancestors) {
  if (!wording || wording.facilitatorOnlyFiles.has(relative)) return false;
  if (!wording.regex.test(text)) return false;
  if (wording.reviewed.get(relative)?.has(normalizedCopy(text))) return false;
  return !(relative === wording.changelogFile && insideShippedChangelogEntry(ancestors));
}

function sourceViolations(root, absolute, rules, developerOnlyFiles, facilitatorWording, serverRefusals) {
  const relative = posix(path.relative(root, absolute));
  if (developerOnlyFiles.has(relative)) return [];
  const source = fs.readFileSync(absolute, 'utf8');
  const sourceFile = ts.createSourceFile(
    relative,
    source,
    ts.ScriptTarget.Latest,
    false,
    relative.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const violations = [];
  const visit = (node, ancestors) => {
    const text = literalText(node);
    if (text !== undefined && text.trim() && !technicalLiteral(node, ancestors) &&
        !insideServerRefusalOrLog(serverRefusals, relative, ancestors)) {
      for (const rule of rules) {
        if (rule.regex.test(text)) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          violations.push({ file: relative, line, ruleId: rule.id, text: text.trim(), guidance: rule.guidance });
        }
        rule.regex.lastIndex = 0;
      }
      if (facilitatorWordingViolation(facilitatorWording, relative, text, ancestors)) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        violations.push({ file: relative, line, ruleId: facilitatorWording.id, text: text.trim(),
          guidance: facilitatorWording.guidance });
      }
    }
    // One shared ancestor stack: copying it for every node made the scan quadratic in depth.
    ancestors.push(node);
    ts.forEachChild(node, (child) => visit(child, ancestors));
    ancestors.pop();
  };
  visit(sourceFile, []);
  return violations;
}

function staticViolations(root, file, rules) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const violations = [];
  for (const rule of rules) {
    for (const match of source.matchAll(new RegExp(rule.regex.source, `${rule.regex.flags.includes('g') ? rule.regex.flags : `${rule.regex.flags}g`}`))) {
      const line = source.slice(0, match.index).split(/\r?\n/).length;
      violations.push({ file, line, ruleId: rule.id, text: match[0], guidance: rule.guidance });
    }
  }
  return violations;
}

export function scanPlayerCopyContract({
  root = process.cwd(),
  contractPath = 'config/player-copy-contract.json',
} = {}) {
  const contract = JSON.parse(fs.readFileSync(path.join(root, contractPath), 'utf8'));
  const rules = contract.forbidden.map((rule) => ({
    ...rule,
    regex: new RegExp(rule.pattern, rule.flags),
  }));
  const developerOnlyFiles = new Set(contract.developerOnlyFiles);
  const facilitatorWording = compileFacilitatorWording(contract.facilitatorWording);
  const serverRefusals = compileServerRefusals(contract.serverRefusals);
  const developerOnlyDirectories = new Set(contract.developerOnlyDirectories ?? []);
  return [
    ...productionFiles(root, contract.sourceRoots, developerOnlyDirectories).flatMap((file) =>
      sourceViolations(root, file, rules, developerOnlyFiles, facilitatorWording, serverRefusals)),
    ...contract.staticFiles.flatMap((file) => staticViolations(root, file, rules)),
  ].sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line ||
    left.ruleId.localeCompare(right.ruleId));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = scanPlayerCopyContract();
  if (violations.length) {
    for (const violation of violations) {
      console.error(`${violation.file}:${violation.line} [${violation.ruleId}] ${JSON.stringify(violation.text)}`);
      console.error(`  ${violation.guidance}`);
    }
    process.exitCode = 1;
  } else {
    console.log('Player-facing copy contract passed.');
  }
}
