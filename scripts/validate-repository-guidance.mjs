#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CATALOG_PATH = 'docs/implementation-prompts.json';
const EXECUTION_POLICY_PATH = 'docs/AGENT_EXECUTION_POLICY.md';
const CORE_SURFACES = Object.freeze([
  'AGENTS.md',
  'CLAUDE.md',
  'README.md',
  'docs/README.md',
  'docs/WORKTREE_COORDINATION.md',
  'docs/AGENT_CAMPAIGN_PLAYBOOK.md',
]);

function isDocumentationFile(filePath) {
  const fileName = basename(filePath);
  return /\.mdx?$/i.test(fileName) || fileName === 'README' || /^README\./i.test(fileName);
}

function normalizeGuidance(source) {
  return String(source).replace(/[`*]/g, '').replace(/\s+/g, ' ').toLowerCase();
}

function sourceFor(sources, filePath, errors) {
  const source = sources.get(filePath);
  if (typeof source !== 'string') {
    errors.push(`${filePath}: required guidance file is missing`);
    return '';
  }
  return source;
}

function requireText(filePath, source, pattern, message, errors) {
  if (!pattern.test(normalizeGuidance(source))) errors.push(`${filePath}: ${message}`);
}

const OBSOLETE_UNIVERSAL_GATES = Object.freeze([
  [
    /every repository change except documentation-only[^.]{0,180}(?:must|required|is required) (?:be )?(?:dependency|prompt)/i,
    'must not require universal prompt registration for every repository change',
  ],
  [
    /every non-documentation commit[^.]{0,180}(?:implementation-prompt|prompt trailer)/i,
    'must not require an Implementation-Prompt trailer on every non-documentation commit',
  ],
  [
    /(?:must|required|requires|creates?) [^.]{0,100}(?:immutable|deterministic) (?:original )?(?:goal|session-goal) (?:file|artifact|representation)/i,
    'must not require immutable goal artifacts',
  ],
  [
    /(?:finish|cleanup|gate)[^.]{0,180}(?:must|required|fails?)[^.]{0,120}(?:goal|receipt) (?:digest|nonce)/i,
    'must not require nonce/digest cleanup gates',
  ],
  [
    /(?:mandatory|required|must) [^.]{0,100}(?:luna\s*(?:→|->|to)\s*(?:terra|sol)\s*(?:→|->|to)\s*luna|luna\/(?:terra|sol) loop)/i,
    'must not require a compulsory reviewer handoff cycle',
  ],
  [
    /(?:keep|keeps|retain|retains|must|required|requires|mandatory)[^.]{0,100}48-hour retention/i,
    'must not require 48-hour worktree retention',
  ],
]);

/** Any agent tool's model or model family. CLAUDE.md loads into every tool's sessions, so it names none. */
export const AGENT_TOOL_MODEL_PATTERN = /gpt-\d|\b(?:Astra|Luna|Terra|Sol|Opus|Sonnet|Haiku|Fable)\b/;

/** Validate the compact risk-based model policy on a guidance surface. */
export function validateAgentModelEscalation({ sources, errors }) {
  const policy = sourceFor(sources, EXECUTION_POLICY_PATH, errors);
  requireText(EXECUTION_POLICY_PATH, policy,
    /permitted subagents are gpt-6 luna\s*\(gpt-6-luna\), gpt-6\.1 terra\s*\(gpt-6\.1-terra\) and gpt-6\.1 sol\s*\(gpt-6\.1-sol\)/i,
    'must permit GPT-6 Luna, GPT-6.1 Terra and GPT-6.1 Sol subagents', errors);
  requireText(EXECUTION_POLICY_PATH, policy, /use only identifiers and effort levels exposed by the current runtime/i,
    'must require identifiers and effort levels exposed by the current runtime', errors);
  requireText(EXECUTION_POLICY_PATH, policy, /gpt-6 luna may use only max effort/i,
    'must require GPT-6 Luna at max only', errors);
  for (const model of ['Terra', 'Sol']) {
    requireText(EXECUTION_POLICY_PATH, policy,
      new RegExp(`gpt-6\\.1 ${model} may use all runtime-supported effort levels`, 'i'),
      `must allow all runtime-supported ${model} effort levels`, errors);
  }
  requireText(EXECUTION_POLICY_PATH, policy,
    /after a task fails, increase effort when a higher runtime-supported level is available for that permitted model/i,
    'must increase effort after failure when a higher supported level is available', errors);
  requireText(EXECUTION_POLICY_PATH, policy,
    /after repeated or looping failures, halt identical blind reruns and perform bounded diagnosis, then select a task-appropriate stronger permitted model route/i,
    'must require bounded diagnosis and a stronger permitted model route after looping failures', errors);
  requireText(EXECUTION_POLICY_PATH, policy,
    /record the actual runtime-supported model and effort, failure evidence, reason and ownership transfer/i,
    'must record the actual supported selection, evidence, reason and ownership transfer', errors);
  requireText(EXECUTION_POLICY_PATH, policy,
    /do not impose a blanket capability ranking between terra and sol/i,
    'must reject a blanket Terra/Sol capability ranking', errors);
  requireText(EXECUTION_POLICY_PATH, policy,
    /determine the selected model's effort ceiling from its runtime-supported and permitted levels\. gpt-6 luna's permitted ceiling is max\. terra and sol use their highest runtime-supported effort/i,
    'must use actual supported/permitted effort ceilings with Luna limited to max', errors);
  requireText(EXECUTION_POLICY_PATH, policy,
    /if neither a higher permitted effort nor a task-appropriate stronger approved available model route remains, halt the loop, preserve evidence and report the blocker instead of claiming escalation/i,
    'must halt without a higher permitted effort or stronger approved route and preserve/report the blocker', errors);
  const playbookPath = 'docs/AGENT_CAMPAIGN_PLAYBOOK.md';
  requireText(playbookPath, sourceFor(sources, playbookPath, errors),
    /canonical model allowance[\s\S]{0,80}agent_execution_policy\.md#model-and-effort-routing/i,
    'must point to the canonical subagent model allowance', errors);

  for (const filePath of [EXECUTION_POLICY_PATH, playbookPath, 'AGENTS.md', 'CLAUDE.md']) {
    const source = sourceFor(sources, filePath, errors);
    const normalized = normalizeGuidance(source);
    if (filePath === 'AGENTS.md' || filePath === 'CLAUDE.md') {
      requireText(filePath, source, /(?:read|follow|use)[\s\S]{0,160}docs\/agent_execution_policy\.md/i,
        'must point to the execution policy for delegation and ownership rules', errors);
    }
    // The top-level orchestrator is distinct from the delegated-model allowlist.
    const delegatedSource = source.replace(/New top-level orchestrators default to `gpt-6-astra` with medium reasoning\./g, '');
    const models = delegatedSource.match(/gpt-\d+(?:\.\d+)?-[a-z][a-z0-9-]*/g) ?? [];
    if (models.some((model) => !['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.1-terra'].includes(model))) {
      errors.push(`${filePath}: must not authorize unapproved subagent models`);
    }
    if (/luna effort is discretionary|(?:gpt-6-luna|gpt-6 luna|\bluna)\s+(?:(?:may|can|should|must) use (?:only )?|at )(?:low|medium|high|xhigh|ultra)(?: or max)? effort/i.test(normalized)) {
      errors.push(`${filePath}: must not allow non-max Luna effort`);
    }
    if (/(?:^|[.!?]\s+)(?:(?:terra|sol|luna) (?:may|can|should|must) use|use|allow|permit) unsupported effort levels\b/i.test(normalized)) {
      errors.push(`${filePath}: must not authorize unsupported effort levels`);
    }
    if (/(?:^|[.!?]\s+)(?:never use (?:max|ultra) for (?:terra|sol)(?:\.|$)|(?:terra|sol) may use only (?:low|medium|high|max) effort(?:\.|$))/i.test(normalized)) {
      errors.push(`${filePath}: must not impose a general Terra or Sol effort ceiling`);
    }
    if (/(?:^|[.!?]\s+)(?:terra is always stronger than sol|sol is always stronger than terra)\b/i.test(normalized)) {
      errors.push(`${filePath}: must not impose a blanket Terra/Sol capability ranking`);
    }
    if (/(?:^|[.!?]\s+)(?:repeat|continue) identical blind reruns after (?:repeated|looping) failures\b/i.test(normalized)) {
      errors.push(`${filePath}: must not authorize identical blind failure reruns`);
    }
    if (/(?:^|[.!?]\s+)halt (?:terra or sol|terra|sol) at max even when ultra is supported\b/i.test(normalized)) {
      errors.push(`${filePath}: must not cap Terra or Sol at max when higher supported effort is permitted`);
    }
  }
  // CLAUDE.md loads into every agent tool's sessions, so it names no tool's
  // models and points to the per-tool routing section instead.
  const claude = sourceFor(sources, 'CLAUDE.md', errors);
  if (AGENT_TOOL_MODEL_PATTERN.test(claude)
    || !/docs\/AGENT_EXECUTION_POLICY\.md#model-and-effort-routing/.test(claude)) {
    errors.push('CLAUDE.md: must name no agent-tool models; point to the model and effort routing section');
  }
  for (const filePath of [EXECUTION_POLICY_PATH, playbookPath]) {
    const source = sourceFor(sources, filePath, errors);
    requireText(filePath, source, /(?:default[\s\S]{0,60}gpt-6-luna|gpt-6-luna[\s\S]{0,160}economical)/i,
      'must name GPT-6 Luna as the default delegated worker', errors);
    requireText(filePath, source, /gpt-6\.1-sol[\s\S]{0,200}independent[\s\S]{0,100}review[\s\S]{0,180}(?:risk|session|callable|rules|deploy|auth)/i,
      'must reserve GPT-6.1 Sol independent review for risky shared/session/callable/rules or deploy/auth work', errors);
    requireText(filePath, source, /escalat[\s\S]{0,180}(?:actual|lack of progress|material failed|failed attempt)/i,
      'must escalate only after actual lack of progress or a material failure', errors);
    requireText(filePath, source, /do not (?:run|force) a (?:compulsory )?luna\s*(?:→|->)\s*sol\s*(?:→|->)\s*luna/i,
      'must reject a compulsory Luna/Sol/Luna cycle', errors);
  }
}

/** Validate the useful, non-mutating prompt/catalog workflow. */
export function validatePromptDependencyGuidance({ sources, errors }) {
  for (const filePath of CORE_SURFACES) {
    const source = sourceFor(sources, filePath, errors);
    if (!source) continue;
    const normalized = normalizeGuidance(source);
    if (filePath !== 'docs/README.md' && !normalized.includes('implementation-prompts.json')) {
      errors.push(`${filePath}: must link the JSON prompt catalog`);
    }
    if (!normalized.includes('github-crosswalk.json') || !normalized.includes('mutable authority')) {
      errors.push(`${filePath}: must identify the GitHub tracker authority and sanitized crosswalk`);
    }
    if (!normalized.includes('prompt-tracker -- export')) {
      errors.push(`${filePath}: must document offline export from the saved tracker snapshot`);
    }
    if (!/generated[\s\S]{0,180}(?:markdown|view|implementation)/i.test(normalized) &&
      !/catalog[\s\S]{0,180}(?:generate|view)/i.test(normalized)) {
      errors.push(`${filePath}: must identify generated implementation views`);
    }
    if (filePath !== 'docs/README.md' && !normalized.includes('generate-prompt-views.mjs')) {
      errors.push(`${filePath}: must document the prompt-view generator command`);
    }
    if (!/(?:coordination:dependencies[\s\S]{0,300}(?:read-only|readonly|no local|no nonce|no receipt)|(?:read-only|readonly|no local|no nonce|no receipt)[\s\S]{0,300}coordination:dependencies)/i.test(normalized)) {
      errors.push(`${filePath}: must describe dependency checks as read-only without local receipts`);
    }
    if (!/next[\s\S]{0,160}(?:advisory|hint|not a serial|not serial)/i.test(normalized)) {
      errors.push(`${filePath}: must make NEXT an advisory ready-work hint`);
    }
  }
}

/** Coordination rules every coordination surface states, CLAUDE.md included. */
function validateCoordinationEssentials(filePath, source, errors) {
  requireText(filePath, source, /coordination[\s\S]{0,100}(?:optional|lightweight)/i,
    'must make coordination optional/lightweight', errors);
  requireText(filePath, source, /coordination:status[\s\S]{0,260}(?:owner|worktree|reservation|current)/i,
    'must use coordination status for current ownership or reservations', errors);
  requireText(filePath, source, /(?:never|do not)[\s\S]{0,140}(?:infer|assume)[\s\S]{0,140}(?:stale|safe)[\s\S]{0,100}age/i,
    'must not infer stale ownership from age alone', errors);
  if (/(?:there is|requires?|must use|creates?|records?)\s+(?:an?\s+)?immutable goal artifact|\b(?:requires?|must use|records?)\s+(?:a\s+)?digest comparison/i.test(normalizeGuidance(source))) {
    errors.push(`${filePath}: must not reintroduce immutable goal or digest gates`);
  }
}

/** CLAUDE.md keeps the always-needed coordination rules and points to the reference for the rest. */
function validateClaudeCoordinationGuidance(source, errors) {
  validateCoordinationEssentials('CLAUDE.md', source, errors);
  requireText('CLAUDE.md', source, /docs\/worktree_coordination\.md#optional-coordination/i,
    'must point to the optional coordination reference', errors);
}

/** Validate lightweight coordination, ownership, parking, and scope rules. */
export function validateSessionGoalGuidance({ sources, errors }) {
  validateClaudeCoordinationGuidance(sourceFor(sources, 'CLAUDE.md', errors), errors);
  for (const filePath of ['docs/WORKTREE_COORDINATION.md', 'docs/AGENT_CAMPAIGN_PLAYBOOK.md']) {
    const source = sourceFor(sources, filePath, errors);
    validateCoordinationEssentials(filePath, source, errors);
    requireText(filePath, source, /park(?:ed|ing)[\s\S]{0,220}(?:next action|clear|status)/i,
      'must document a simple parked status and next action', errors);
    requireText(filePath, source, /(?:no|do not)[\s\S]{0,100}(?:status\/heartbeat|heartbeat\/status)[\s\S]{0,100}polling/i,
      'must prohibit status/heartbeat polling loops', errors);
    requireText(filePath, source, /(?:optional )?goals?[\s\S]{0,180}(?:chat|session record)/i,
      'must keep goals in chat or the ordinary session record', errors);
    requireText(filePath, source, /(?:no|without)[\s\S]{0,120}(?:immutable goal|goal artifact|digest comparison)/i,
      'must remove immutable goal and digest gates', errors);
  }
}

/** Validate the one-owner flow and the actual review/validation boundary. */
export function validateBlockedMergeAgentHandoff({ sources, errors }) {
  const executionPolicy = sourceFor(sources, EXECUTION_POLICY_PATH, errors);
  requireText(EXECUTION_POLICY_PATH, executionPolicy,
    /top-level orchestrator[\s\S]{0,220}task and checkpoint owner[\s\S]{0,500}merge[\s\S]{0,140}deployment verification/i,
    'must assign one owner through implementation, review, merge, and deployment', errors);
  const claude = sourceFor(sources, 'CLAUDE.md', errors);
  requireText('CLAUDE.md', claude, /agent execution policy[\s\S]{0,240}(?:checkpoint ownership|worker groups|handbacks)/i,
    'must direct delegation and ownership rules to the execution policy', errors);
  for (const filePath of ['CLAUDE.md', 'README.md', 'docs/WORKTREE_COORDINATION.md', 'docs/AGENT_CAMPAIGN_PLAYBOOK.md']) {
    const source = sourceFor(sources, filePath, errors);
    if (filePath !== 'CLAUDE.md') {
      requireText(filePath, source, /one (?:task )?owner[\s\S]{0,180}(?:implementation|review)[\s\S]{0,180}(?:merge|deployment)/i,
        'must assign one owner through implementation, review, merge, and deployment', errors);
    }
    requireText(filePath, source, /(?:focused|meaningful)[\s\S]{0,160}(?:test|check)/i,
      'must require focused meaningful checks', errors);
    requireText(filePath, source, /(?:reconcil\w*[\s\S]{0,220}(?:one|final)[\s\S]{0,120}(?:appropriate|relevant)[\s\S]{0,100}validation|(?:one|final)[\s\S]{0,160}(?:appropriate|relevant)[\s\S]{0,100}validation[\s\S]{0,180}(?:after|following)[\s\S]{0,80}reconcil)/i,
      'must require one final appropriate validation after reconciliation', errors);
    requireText(filePath, source, /rerun[\s\S]{0,220}(?:meaningful|failure|concern)/i,
      'must limit reruns to meaningful changes, failures, or unresolved concerns', errors);
    requireText(filePath, source, /(?:risk review|independent review)[\s\S]{0,260}(?:all findings|findings)[\s\S]{0,220}(?:bounded|repair)/i,
      'must collect all risk-review findings and repair them in a bounded follow-up', errors);
  }
}

/** Validate the concise campaign playbook without enforcing agent quotas. */
export function validateCampaignPlaybook({ source, errors } = {}) {
  const raw = String(source ?? '');
  const normalized = normalizeGuidance(raw);
  for (const [message, pattern] of [
    ['must provide a campaign playbook', /agent campaign playbook/i],
    ['must use one owner per task', /one owner per task/i],
    ['must state that sidecars are optional and there is no minimum-agent count', /sidecar[\s\S]{0,100}optional[\s\S]{0,140}no minimum-agent count/i],
    ['must freeze accepted scope and queue unrelated additions', /freeze[\s\S]{0,160}(?:scope|accepted)[\s\S]{0,180}queue unrelated/i],
    ['must collect all risk-review findings together', /all findings[\s\S]{0,180}(?:together|one pass)/i],
    ['must require commit before final validation', /commit[\s\S]{0,180}final[\s\S]{0,100}validation/i],
    ['must require merge, push, and deployment verification', /merge[\s\S]{0,180}push[\s\S]{0,220}(?:(?:deployment|workflow)[\s\S]{0,120}verif|verif[\s\S]{0,120}(?:deployment|workflow))/i],
  ]) {
    if (!pattern.test(normalized)) errors.push(`campaign playbook: ${message}`);
  }
}

/** Validate current prose for retired high-assurance gates. */
export function validateRiskBasedGuidance({ sources, errors }) {
  for (const [filePath, source] of sources) {
    for (const [pattern, message] of OBSOLETE_UNIVERSAL_GATES) {
      if (pattern.test(source)) errors.push(`${filePath}: ${message}`);
    }
  }
}

// Kept as a compatibility export for callers that used the former helper.
export function validatePromptDependencyConcurrency({ sources, errors }) {
  validatePromptDependencyGuidance({ sources, errors });
}

// Dependency facts now belong to the JSON catalog and its loader. This helper
// intentionally performs no Markdown-table parsing or receipt issuance.
export function validatePromptDependencyCompletion() {
  return [];
}

function changedFiles() {
  // Documentation validation is intentionally independent of a branch baseline.
  // The caller can pass an explicit file list when it wants a narrower review.
  return [];
}

function checkMarkdownFile(cwd, filePath, scripts, errors) {
  const absolutePath = resolve(cwd, filePath);
  if (!existsSync(absolutePath)) {
    errors.push(`${filePath}: file does not exist`);
    return;
  }
  const source = readFileSync(absolutePath, 'utf8');
  let fence;
  for (const line of source.split('\n')) {
    const match = line.match(/^\s*(`{3,}|~{3,})/);
    if (!match) continue;
    if (!fence) fence = match[1][0];
    else if (fence === match[1][0]) fence = undefined;
  }
  if (fence) errors.push(`${filePath}: unclosed ${fence} fenced code block`);

  for (const match of source.matchAll(/!?(?:\[[^\]]*\])\(([^)\n]+)\)/g)) {
    let target = match[1].trim();
    if (target.startsWith('<')) {
      const end = target.indexOf('>');
      target = end >= 0 ? target.slice(1, end) : target;
    } else target = target.split(/\s+/, 1)[0];
    if (!target || target.startsWith('#') || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
    const pathPart = target.split(/[?#]/, 1)[0];
    let decoded;
    try { decoded = decodeURIComponent(pathPart); }
    catch { errors.push(`${filePath}: invalid URL encoding in link target ${target}`); continue; }
    if (!existsSync(resolve(dirname(absolutePath), decoded))) {
      errors.push(`${filePath}: link target does not exist: ${target}`);
    }
  }
  for (const match of source.matchAll(/\bnpm run ([a-z0-9:_-]+)/gi)) {
    if (!scripts[match[1]]) errors.push(`${filePath}: npm script does not exist: ${match[1]}`);
  }
}

/**
 * 0.6.4 (#698): a local account path in tracked text, `/Users/<name>/` or `/home/<name>/`, one finding
 * per file and line. The repository is public; tracked text names repository-relative paths,
 * `<home>/…` or `<private-reference>/…` placeholders, or plain descriptions. Untracked and binary files
 * are not read.
 */
export const ACCOUNT_PATH_FINDING = 'names a local account path; use a repository-relative path, a <home>/… or ' +
  '<private-reference>/… placeholder, or a plain description';

export function findAccountPaths({ cwd = process.cwd() } = {}) {
  let output;
  try {
    // Any case, with or without a slash after the name, and the dash-encoded form session folders use
    // (`-Users-<name>-…`); a root inside a word or a slash list (`actor/home/…`) is prose, not a path.
    output = execFileSync('git', ['grep', '-I', '-n', '-z', '-i', '-E',
      '-e', '(^|[^a-z0-9._-])/(users|home)/[a-z0-9._-]+', '-e', '(^|[^a-z0-9._-])-(users|home)-[a-z0-9._]+-'],
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    // git grep exits 1 when nothing matches; anything else is a real failure.
    if (error?.status === 1 && !error.stderr) return [];
    throw error;
  }
  const findings = new Set();
  for (const line of output.split('\n')) {
    const [file, number] = line.split('\0');
    if (file && number) findings.add(`${file}:${number}: ${ACCOUNT_PATH_FINDING}`);
  }
  return [...findings];
}

/** Validate the deterministic, useful portion of the repository guidance. */
export function validateDocumentation({ cwd = process.cwd(), files } = {}) {
  const packagePath = resolve(cwd, 'package.json');
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
  const candidateFiles = files ?? [...CORE_SURFACES, ...changedFiles()];
  const documentationFiles = [...new Set(candidateFiles.filter(isDocumentationFile))];
  const errors = [];
  for (const filePath of documentationFiles) checkMarkdownFile(cwd, filePath, packageJson.scripts ?? {}, errors);

  const sources = new Map();
  for (const filePath of CORE_SURFACES) {
    const absolutePath = resolve(cwd, filePath);
    if (existsSync(absolutePath)) sources.set(filePath, readFileSync(absolutePath, 'utf8'));
  }
  const executionPolicyPath = resolve(cwd, EXECUTION_POLICY_PATH);
  if (existsSync(executionPolicyPath)) {
    sources.set(EXECUTION_POLICY_PATH, readFileSync(executionPolicyPath, 'utf8'));
  }
  validatePromptDependencyGuidance({ sources, errors });
  validateAgentModelEscalation({ sources, errors });
  validateSessionGoalGuidance({ sources, errors });
  validateBlockedMergeAgentHandoff({ sources, errors });
  validateRiskBasedGuidance({ sources, errors });
  validateCampaignPlaybook({ source: sources.get('docs/AGENT_CAMPAIGN_PLAYBOOK.md'), errors });

  if (!existsSync(resolve(cwd, CATALOG_PATH))) {
    errors.push(`${CATALOG_PATH}: JSON prompt catalog is missing`);
  }
  errors.push(...findAccountPaths({ cwd }));
  return errors;
}

async function main() {
  const errors = validateDocumentation();
  if (errors.length > 0) throw new Error(`Documentation validation failed:\n- ${errors.join('\n- ')}`);
  console.log('Documentation validation passed.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
