import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPromptCatalog, stableCatalogJson, validatePromptCatalog } from './prompt-catalog.mjs';

const API_ROOT = 'https://api.github.com';
const API_VERSION = '2026-03-10';
const TRACKER_REPOSITORY = 'emerald-pham/den-of-wolves-new-eden-console';
const TRACKER_OWNER = TRACKER_REPOSITORY.split('/')[0].toLowerCase();
const BLOCK_START = '<!-- DOW-TRACKER-OWNED-START -->';
const BLOCK_END = '<!-- DOW-TRACKER-OWNED-END -->';
const STATE_COMMENT_START = '<!-- DOW-TRACKER-STATE:v1 -->';
const STATE_COMMENT_END = '<!-- /DOW-TRACKER-STATE -->';
const DEFINITION_START = '<!-- DOW-DEFINITION-START -->';
const DEFINITION_END = '<!-- DOW-DEFINITION-END -->';
const DEFINITION_PATH = /^docs\/(pc10-tickets|future-tickets)\/(refinements\/)?[a-z0-9][a-z0-9-]*\.md$/;
const REFINEMENT_PUBLICATION_PATH = 'docs/tracker/EXECUTION_REFINEMENTS_20261028.md';
const PROMPT_STATUSES = new Set(['missing', 'partial', 'blocked', 'in-progress', 'done']);
const INCOMPLETE_STATUSES = new Set(['missing', 'partial', 'blocked', 'in-progress']);
// This v1 contract admits one reviewed planning-history addition. It never
// converts planning evidence into prompt completion or gameplay acceptance.
const APPROVED_ADDITIVE_EVIDENCE_CONTRACT_V1 = Object.freeze({
  version: 1,
  sourceSha256: '8536b573f44cde0e480b12cf427c3bb5668f33d6564f393572964f1679086f3f',
  sourceStructureSha256: '2376f987ad78ef8f4a6b521295dd9af6620f07446945989d794fb841136d005e',
  evidence: Object.freeze({
    id: 'E-PC10-1-BP1-20261017',
    direction: '629;651 -> PC10.1 bounded browser-asset privacy repair',
    language: 'Owner-approved October 17 BP1 repair of the confirmed pre-existing static damage-deck exposure in executable browser assets and source maps. Isolate the four browser parser dependencies for Gorgoneion and Warrior repair drones, Macaw repairs and Voyage movement; exclude diagnostic maps from Hosting and the public deployment artifact while retaining useful diagnostics privately. Preserve current parser/projection validation, legacy/reconnect behavior, audiences and server draw rules. BP1 adds one bounded execution brief to PC10.1, not a prompt or completion credit; the canonical 751-ID endpoint and P629/P651 statuses stay unchanged. No additional billing, credential, security-setting or unrelated work is authorized.',
    source: 'docs/pc10-tickets/62-bp1.md; docs/PRODUCT_MILESTONE_FEEDBACK.md; docs/PRODUCT_MILESTONES.md',
    type: 'planning / owner-approved bounded repair / no closure credit',
  }),
  promptEvidenceIds: Object.freeze({
    '629': Object.freeze({
      before: 'E-AUDIT-629;E-CHECKPOINT-RECORDING-AUDIT-20260928;E-PC10-TICKETS-629',
      after: 'E-AUDIT-629;E-CHECKPOINT-RECORDING-AUDIT-20260928;E-PC10-TICKETS-629;E-PC10-1-BP1-20261017',
    }),
    '651': Object.freeze({
      before: 'E-AUDIT-651;E-PC10-TICKETS-651;E-PC10-RETRO-TICKETS-651',
      after: 'E-AUDIT-651;E-PC10-TICKETS-651;E-PC10-RETRO-TICKETS-651;E-PC10-1-BP1-20261017',
    }),
  }),
});
/**
 * 0.6.4 (#698, #701): the reviewed changes to the catalog's locked fields since the crosswalk was cut.
 * The repository is public. E-321-SCOUT-ENTITLEMENTS's evidence source named two rulebook files by
 * their absolute path under the owner's home folder (#698); E-AUDIT-272 and E-AUDIT-273 named a
 * rulebook file, 26 rows named private summary files (E-299, E-312, E-313 and the 23 others listed
 * below), and E-299 and E-418 followed library wording (#701). The reviewed catalog edits describe each file in plain words and reword
 * those phrases, and change nothing else. The crosswalk is immutable, so the structure it locked is
 * accepted after those edits only: the catalog's structure hash with them, and no other.
 */
const APPROVED_PATH_REDACTION_CONTRACT_V1 = Object.freeze({
  version: 1,
  sourceStructureSha256: '2376f987ad78ef8f4a6b521295dd9af6620f07446945989d794fb841136d005e',
  redactedStructureSha256: '74d5e58ec41edf746619b6f26b66b93e1b467eacc241badecd2959a93ccb8709',
  evidenceIds: Object.freeze(['E-321-SCOUT-ENTITLEMENTS', 'E-AUDIT-272', 'E-AUDIT-273', 'E-299-FAILED-JUMP-DAMAGE-OWNER',
    'E-312-ARRIVAL-PRESSURE', 'E-313-HISTORY-PERSISTENCE', 'E-418-SOURCE-VERIFIED', 'E-147-RELATED', 'E-AUDIT-145',
    'E-278-EXTRA-SHIP-CAPTAIN-WORKSPACES', 'E-287-JUMP-DISTANCE-OWNER', 'E-307-SPLIT-PURSUIT-ISOLATION', 'E-AUDIT-361',
    'E-429-DECLARATION-TARGETING', 'E-430-DECLARATION-TARGETING', 'E-286-FLEET-GROUP', 'E-337-GROUP-ROSTER', 'E-140D-VERIFIED',
    'E-515-REPLACEMENT', 'E-AUDIT-511', 'E-512-VERIFIED', 'E-588-VERIFIED', 'E-497-AUTHORIZATION', 'E-499-SUPPLY-SABOTAGE',
    'E-500-HOMING-BEACON', 'E-502-SUSPICION-CLUE', 'E-140F-RETAINED-SHUTTLES', 'E-241C-BASE-CAPYBARA-CARGO',
    'E-244-WARRIOR-REPAIR-DRONES', 'E-513-ARREST-POSSE-PRIVATE']),
});
const OWNED_FIELDS = new Set([
  'Prompt status',
  'Previous incomplete status',
  'Completion',
  'Evidence references',
  'Readiness',
  'Execution',
  'Hold',
  'Original hold status',
  'Hold release evidence',
]);

function incompleteFallback(fields, initialStatus) {
  const previous = fields['Previous incomplete status'];
  if (INCOMPLETE_STATUSES.has(previous)) return previous;
  if (INCOMPLETE_STATUSES.has(initialStatus)) return initialStatus;
  return 'missing';
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function stableCompactJson(value) {
  return JSON.stringify(JSON.parse(stableCatalogJson(value)));
}

/**
 * Separate the issue-owned definition block from the tracker metadata around it.
 * A malformed block is recorded, not thrown, so an unrelated issue that merely quotes a marker
 * cannot stop the listing; `requireDefinitionBlock` fails closed when the issue is one the tracker uses.
 */
function splitDefinition(body) {
  const starts = body.split(DEFINITION_START).length - 1;
  const ends = body.split(DEFINITION_END).length - 1;
  if (!starts && !ends) return { definition: null, metadata: body, malformedDefinition: false };
  const start = body.indexOf(DEFINITION_START);
  const end = body.indexOf(DEFINITION_END);
  if (starts !== 1 || ends !== 1 || end < start) return { definition: null, metadata: body, malformedDefinition: true };
  const definition = body.slice(start + DEFINITION_START.length, end).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
  return { definition, metadata: `${body.slice(0, start)}${body.slice(end + DEFINITION_END.length)}`, malformedDefinition: false };
}

/** Refuse a normalized issue the tracker reads or writes when its definition block is malformed. */
function requireDefinitionBlock(issue) {
  if (issue.malformedDefinition) throw new Error(`Issue #${issue.number} has a malformed definition block`);
  return issue;
}

function parsePromptDefinition(definition, label) {
  const match = definition.match(/^### Title\n\n([^\n]+)\n\n### Acceptance\n\n([^\n]+)$/);
  if (!match || !match[1].trim() || !match[2].trim()) {
    throw new Error(`${label} has a malformed prompt definition block; use one-line Title and Acceptance sections`);
  }
  return { title: match[1].trim(), acceptance: match[2].trim() };
}

function definitionPath(reference, label) {
  const path = String(reference ?? '').split('#', 1)[0];
  if (!DEFINITION_PATH.test(path)) throw new Error(`${label} has an unsupported definition path ${path}`);
  return path;
}

function snapshotContents(issueNumber, definition) {
  return `<!-- Generated from GitHub issue #${issueNumber}. Edit the issue, then run the prompt-tracker refresh command. -->\n${definition}\n`;
}

/** Read the immutable October 28 refinement publication table: new child issues and their snapshot paths. */
export function parseRefinementPublication(markdown) {
  const rows = [];
  for (const match of String(markdown).matchAll(/^\| [^|]+ \| \[#(\d+)\]\([^)]*\) \| #\d+ \| \[[^\]]*\]\(\.\.\/([^)]+)\) \| New child \|/gm)) {
    rows.push({ issueNumber: Number(match[1]), sourcePath: definitionPath(`docs/${match[2]}`, `Refinement #${match[1]}`) });
  }
  return rows;
}

/** List snapshot paths whose saved local file differs from the issue-owned definition. */
export function staleDefinitionSnapshots({ cwd = process.cwd(), snapshots = [] } = {}) {
  return snapshots.filter(({ path, contents }) => {
    try { return readFileSync(resolve(cwd, path), 'utf8') !== contents; } catch { return true; }
  }).map(({ path }) => path);
}

export function writeDefinitionSnapshots({ cwd = process.cwd(), snapshots = [] } = {}) {
  for (const { path, contents } of snapshots) {
    const target = resolve(cwd, definitionPath(path, 'Snapshot'));
    mkdirSync(dirname(target), { recursive: true });
    atomicWrite(target, contents);
  }
}

function normalizeIssue(issue) {
  if (!issue || !Number.isInteger(issue.id) || !Number.isInteger(issue.number)
      || typeof issue.title !== 'string' || issue.body !== null && typeof issue.body !== 'string'
      || !['open', 'closed'].includes(issue.state)) {
    throw new Error('GitHub returned an invalid issue payload');
  }
  const body = issue.body ?? '';
  const { definition, metadata, malformedDefinition } = splitDefinition(body);
  const markers = [...metadata.matchAll(/^Migration ID: ([A-Z0-9-]+)$/gm)].map((match) => match[1]);
  if (markers.length > 1) throw new Error(`Issue #${issue.number} has duplicate migration markers`);
  return {
    id: issue.id,
    number: issue.number,
    title: issue.title,
    body,
    state: issue.state,
    stateReason: issue.state_reason ?? issue.stateReason ?? null,
    migrationId: markers[0] ?? null,
    authorLogin: issue.user?.login ?? issue.authorLogin ?? null,
    definition,
    metadata,
    malformedDefinition,
  };
}

function extractOwnedBlock(body) {
  const starts = [...body.matchAll(new RegExp(BLOCK_START, 'g'))].map((match) => match.index);
  const ends = [...body.matchAll(new RegExp(BLOCK_END, 'g'))].map((match) => match.index);
  if (starts.length !== ends.length || starts.length > 1) throw new Error('Issue has a malformed tracker-owned field block');
  if (!starts.length) return { fields: {}, start: -1, end: -1 };
  const start = starts[0];
  const end = ends[0];
  if (end < start) throw new Error('Issue has a malformed tracker-owned field block');
  const endAfter = end + BLOCK_END.length;
  const block = body.slice(start + BLOCK_START.length, end);
  const fields = {};
  for (const line of block.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) {
    const match = line.match(/^([^:]+):\s*(.*)$/);
    if (!match || !OWNED_FIELDS.has(match[1])) throw new Error(`Unsupported tracker-owned field line: ${line}`);
    if (Object.hasOwn(fields, match[1])) throw new Error(`Duplicate tracker-owned field ${match[1]}`);
    fields[match[1]] = match[2];
  }
  return { fields, start, end: endAfter };
}

function legacyField(body, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return body.match(new RegExp(`^${escaped}:\\s*(.+?)\\s*$`, 'm'))?.[1] ?? null;
}

function latestCommentFields(comments = [], initialFields = {}) {
  let fields = { ...initialFields };
  let legacyBase = { ...initialFields };
  let hasTrackerEvent = false;
  const orderedComments = [...comments].sort((left, right) => Number(left?.id ?? 0) - Number(right?.id ?? 0));
  for (const comment of orderedComments) {
    if (typeof comment?.authorLogin !== 'string' || comment.authorLogin.toLowerCase() !== TRACKER_OWNER) continue;
    if (typeof comment?.body !== 'string'
        || !comment.body.includes(STATE_COMMENT_START) && !comment.body.includes(STATE_COMMENT_END)) continue;
    const match = comment.body.match(/^<!-- DOW-TRACKER-STATE:v1 -->\s*\n([\s\S]*?)\n<!-- \/DOW-TRACKER-STATE -->\s*$/);
    if (!match) throw new Error('Latest tracker-owned state comment is malformed');
    let event;
    try { event = JSON.parse(match[1]); } catch { throw new Error('Latest tracker-owned state comment has invalid JSON'); }
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new Error('Latest tracker-owned state comment has unsupported fields');
    }
    if (Object.hasOwn(event, 'set') || Object.hasOwn(event, 'clear')) {
      const { set = {}, clear = [] } = event;
      if (Object.keys(event).some((key) => !['set', 'clear'].includes(key))
          || !set || typeof set !== 'object' || Array.isArray(set)
          || !Array.isArray(clear)
          || Object.entries(set).some(([key, value]) => !OWNED_FIELDS.has(key) || typeof value !== 'string')
          || clear.some((key) => typeof key !== 'string' || !OWNED_FIELDS.has(key))
          || new Set(clear).size !== clear.length
          || clear.some((key) => Object.hasOwn(set, key))) {
        throw new Error('Latest tracker-owned state comment has unsupported fields');
      }
      Object.assign(fields, set);
      for (const key of clear) delete fields[key];
    } else {
      if (Object.entries(event).some(([key, value]) => !OWNED_FIELDS.has(key) || typeof value !== 'string')) {
        throw new Error('Latest tracker-owned state comment has unsupported fields');
      }
      // Older v1 comments carried full snapshots. Infer the fields changed
      // from their preceding full snapshot so a stale in-flight writer cannot
      // overwrite newer field deltas with unrelated values from its snapshot.
      for (const [key, value] of Object.entries(event)) {
        if (!Object.hasOwn(legacyBase, key) || legacyBase[key] !== value) fields[key] = value;
      }
      for (const key of Object.keys(legacyBase)) {
        if (!Object.hasOwn(event, key)) delete fields[key];
      }
      legacyBase = { ...event };
    }
    hasTrackerEvent = true;
  }
  return hasTrackerEvent ? fields : null;
}

function stateCommentBody(event) {
  const { set = {}, clear = [] } = event;
  if (!set || typeof set !== 'object' || Array.isArray(set) || !Array.isArray(clear)
      || Object.entries(set).some(([key, value]) => !OWNED_FIELDS.has(key) || typeof value !== 'string')
      || clear.some((key) => typeof key !== 'string' || !OWNED_FIELDS.has(key))
      || clear.some((key) => Object.hasOwn(set, key))) {
    throw new Error('Tracker state delta is invalid');
  }
  if (Object.values(set).some((value) => /@[A-Za-z0-9-]/.test(value) || /[\r\n]/.test(value))) {
    throw new Error('Tracker state comments cannot contain mentions or multiline field values');
  }
  return `${STATE_COMMENT_START}\n${JSON.stringify({ set, clear })}\n${STATE_COMMENT_END}`;
}

function stateDelta(before, after) {
  const set = {};
  const clear = [];
  for (const [key, value] of Object.entries(after)) {
    if (!Object.hasOwn(before, key) || before[key] !== value) set[key] = value;
  }
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(after, key)) clear.push(key);
  }
  return { set, clear };
}

function deltaMatches(fields, delta) {
  return Object.entries(delta.set).every(([key, value]) => fields[key] === value)
    && delta.clear.every((key) => !Object.hasOwn(fields, key));
}

function ownedFieldsForIssue(issue, comments = []) {
  requireDefinitionBlock(issue);
  const { fields } = extractOwnedBlock(issue.metadata);
  const marker = issue.migrationId;
  if (!marker) throw new Error(`Issue #${issue.number} has no stable migration marker`);
  const baseFields = { ...fields };
  if (marker.startsWith('DOW-PROMPT-')) {
    baseFields['Prompt status'] ??= legacyField(issue.metadata, 'Source status');
  } else {
    baseFields.Readiness ??= legacyField(issue.metadata, 'Readiness');
    baseFields.Execution ??= legacyField(issue.metadata, 'Execution');
    baseFields.Hold ??= legacyField(issue.metadata, 'Hold');
    baseFields['Original hold status'] ??= legacyField(issue.metadata, 'Source status');
  }
  const current = latestCommentFields(comments, baseFields) ?? baseFields;
  if (marker.startsWith('DOW-PROMPT-')) {
    const seeded = current['Prompt status'] ?? legacyField(issue.metadata, 'Source status');
    if (!PROMPT_STATUSES.has(seeded)) throw new Error(`Issue ${marker} has no valid prompt status`);
    return { ...current, 'Prompt status': seeded };
  }
  const readiness = current.Readiness ?? legacyField(issue.metadata, 'Readiness');
  const execution = current.Execution ?? legacyField(issue.metadata, 'Execution');
  if (readiness === null || execution === null) throw new Error(`Issue ${marker} has no valid brief state`);
  return {
    ...current,
    Readiness: readiness,
    Execution: execution,
    Hold: current.Hold ?? legacyField(issue.metadata, 'Hold'),
    'Original hold status': current['Original hold status'] ?? legacyField(issue.metadata, 'Source status'),
  };
}

function validateEvidenceReferences(references, cwd) {
  if (!Array.isArray(references) || references.length === 0) return false;
  return references.every((reference) => {
    if (typeof reference !== 'string' || !/^[A-Za-z0-9._/-]+#[A-Za-z0-9._-]+$/.test(reference)
        || reference.startsWith('/') || reference.includes('..')) return false;
    const path = reference.split('#', 1)[0];
    try {
      return statSync(resolve(cwd, path)).isFile();
    } catch {
      return false;
    }
  });
}

function parseList(value) {
  if (!value || value.toLowerCase() === 'none') return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function sourceStructureSha256(catalog, records) {
  const promptRecords = new Map(records.filter(({ recordKind }) => recordKind === 'prompt-acceptance')
    .map((record) => [record.legacyId.toUpperCase(), record]));
  const normalized = {
    ...catalog,
    prompts: catalog.prompts.map((prompt) => {
      const record = promptRecords.get(prompt.id.toUpperCase());
      const copy = record ? { ...prompt, status: record.initialStatus } : { ...prompt };
      delete copy.definition;
      return copy;
    }),
  };
  return sha256(stableCatalogJson(normalized));
}

function removeApprovedAdditiveEvidence(catalog, crosswalk) {
  const contract = APPROVED_ADDITIVE_EVIDENCE_CONTRACT_V1;
  if (crosswalk.sourceSha256 !== contract.sourceSha256
      || crosswalk.sourceStructureSha256 !== contract.sourceStructureSha256) return catalog;

  const evidenceRows = (catalog.evidence ?? []).filter((row) => row?.id === contract.evidence.id);
  if (evidenceRows.length !== 1 || stableCompactJson(evidenceRows[0]) !== stableCompactJson(contract.evidence)) {
    return catalog;
  }
  const promptsById = new Map();
  for (const prompt of catalog.prompts ?? []) {
    if (Object.hasOwn(contract.promptEvidenceIds, prompt.id)) {
      promptsById.set(prompt.id, [...(promptsById.get(prompt.id) ?? []), prompt]);
    }
  }
  for (const [id, { after }] of Object.entries(contract.promptEvidenceIds)) {
    if (promptsById.get(id)?.length !== 1 || promptsById.get(id)[0].evidenceIds !== after) return catalog;
  }

  return {
    ...catalog,
    evidence: catalog.evidence.filter((row) => row?.id !== contract.evidence.id),
    prompts: catalog.prompts.map((prompt) => {
      const evidenceIds = contract.promptEvidenceIds[prompt.id];
      return evidenceIds ? { ...prompt, evidenceIds: evidenceIds.before } : prompt;
    }),
  };
}

function normalizeCrosswalk(crosswalk, sourceText, catalog) {
  if (!crosswalk || !Array.isArray(crosswalk.records) || crosswalk.schemaVersion !== 1) {
    throw new Error('Public crosswalk has an unsupported schema');
  }
  if (crosswalk.destination !== TRACKER_REPOSITORY) throw new Error('Public crosswalk repository mismatch');
  const records = crosswalk.records.map((record) => ({
    ...record,
    marker: record.migrationId,
    parentMarkers: record.parentMigrationIds ?? [],
    blockedByMarkers: record.blockedByMigrationIds ?? [],
    equivalentBlockedByMarkers: record.equivalentBlockedByMigrationIds ?? [],
    sourceBlockedByBriefIds: record.sourceBlockedByBriefIds ?? null,
  }));
  if (crosswalk.sourceStructureSha256) {
    const structurallyComparableCatalog = removeApprovedAdditiveEvidence(catalog, crosswalk);
    const structure = sourceStructureSha256(structurallyComparableCatalog, records);
    const redaction = APPROVED_PATH_REDACTION_CONTRACT_V1;
    const redacted = crosswalk.sourceStructureSha256 === redaction.sourceStructureSha256
      && structure === redaction.redactedStructureSha256;
    if (structure !== crosswalk.sourceStructureSha256 && !redacted) {
      throw new Error('Catalog changes outside source-reviewed definitions; restore the original fields before refresh');
    }
  } else if (crosswalk.sourceSha256 !== sha256(sourceText)) {
    const prompts = new Map(records.filter(({ recordKind }) => recordKind === 'prompt-acceptance')
      .map((record) => [record.legacyId.toUpperCase(), record]));
    const restoredPrompts = catalog.prompts.map((prompt) => {
      const record = prompts.get(prompt.id.toUpperCase());
      if (!record) return prompt;
      if (typeof record.sourceSha256 !== 'string' || !PROMPT_STATUSES.has(record.initialStatus)) throw new Error('Public crosswalk source snapshot hash mismatch');
      const original = { ...prompt, status: record.initialStatus };
      if (sha256(stableCompactJson(original)) !== record.sourceSha256) throw new Error('Public crosswalk source snapshot hash mismatch');
      return original;
    });
    if (sha256(stableCatalogJson({ ...catalog, prompts: restoredPrompts })) !== crosswalk.sourceSha256) throw new Error('Public crosswalk source snapshot hash mismatch');
  }
  return records;
}

function markerIndex(records, label) {
  const index = new Map();
  for (const record of records) {
    if (!record || typeof record.marker !== 'string' || !record.marker.startsWith('DOW-')
        || typeof record.legacyId !== 'string') throw new Error(`${label} contains an invalid marker record`);
    if (index.has(record.marker)) throw new Error(`${label} duplicates migration marker ${record.marker}`);
    index.set(record.marker, record);
  }
  return index;
}

function relationMarkers(ids, issueById, label) {
  return [...(ids ?? [])].map((id) => {
    const issue = issueById.get(id);
    if (!issue?.migrationId) throw new Error(`${label} references an issue without a migrated marker`);
    return issue.migrationId;
  }).sort();
}

function sameSet(left, right) {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

function sameFields(left, right) {
  const ordered = (value) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
  return ordered(left) === ordered(right);
}

function atomicWrite(path, contents) {
  const temporaryPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temporaryPath, contents, 'utf8');
  renameSync(temporaryPath, path);
}

/** Read one complete tracker snapshot and overlay only issue-owned mutable prompt status. */
export async function readGitHubPromptCatalog({ sourceBytes, transport, crosswalk, refinementPublication = [], completionDecisions = {}, cwd = process.cwd(), allowInvalidCatalog = false, now = () => new Date() } = {}) {
  if (typeof transport?.listIssues !== 'function' || typeof transport?.getRelationships !== 'function') {
    throw new Error('Tracker transport must provide listIssues and getRelationships');
  }
  const sourceText = Buffer.from(sourceBytes ?? '').toString('utf8');
  if (!sourceText) throw new Error('A source catalog snapshot is required');
  const catalog = loadPromptCatalog({ source: sourceText });
  const expected = markerIndex(normalizeCrosswalk(crosswalk, sourceText, catalog), 'Public crosswalk');
  for (const [marker, record] of expected) {
    for (const [label, references] of [
      ['parent', record.parentMarkers],
      ['native blocker', record.blockedByMarkers],
      ['equivalent blocker', record.equivalentBlockedByMarkers],
    ]) {
      if (!Array.isArray(references) || references.some((reference) => typeof reference !== 'string' || !expected.has(reference))) {
        throw new Error(`Public crosswalk has an invalid ${label} reference for ${marker}`);
      }
      if (new Set(references).size !== references.length || references.includes(marker)) {
        throw new Error(`Public crosswalk has duplicate or self-referential ${label} for ${marker}`);
      }
    }
    if (record.blockedByMarkers.some((reference) => record.equivalentBlockedByMarkers.includes(reference))) {
      throw new Error(`Public crosswalk duplicates a native and equivalent blocker for ${marker}`);
    }
  }
  const issues = await transport.listIssues();
  if (!Array.isArray(issues)) throw new Error('GitHub issue snapshot is incomplete');
  const byMarker = new Map();
  const byId = new Map();
  for (const raw of issues) {
    if (!/^Migration ID: /m.test(raw?.body ?? '')) continue;
    const issue = normalizeIssue(raw);
    if (!issue.migrationId) continue;
    requireDefinitionBlock(issue);
    if (byMarker.has(issue.migrationId)) throw new Error(`Duplicate GitHub migration marker ${issue.migrationId}`);
    if (!expected.has(issue.migrationId)) throw new Error(`Unknown GitHub migration marker ${issue.migrationId}`);
    byMarker.set(issue.migrationId, issue);
    byId.set(issue.id, issue);
  }
  if (byMarker.size !== expected.size) throw new Error(`GitHub issue snapshot is incomplete (${byMarker.size}/${expected.size} migrated issues)`);

  const rows = new Map(catalog.prompts.map((prompt) => [prompt.id.toUpperCase(), prompt]));
  const issueStates = [];
  const definitionSnapshots = [];
  for (const [marker, planned] of expected) {
    const issue = byMarker.get(marker);
    if (issue.id !== planned.issueId || issue.number !== planned.issueNumber) {
      throw new Error(`GitHub issue identity mismatch for ${marker}`);
    }
    const actualSourceReference = legacyField(issue.metadata, 'Source reference');
    if (planned.sourceReferences?.length && !planned.sourceReferences.includes(actualSourceReference)) {
      throw new Error(`GitHub source reference mismatch for ${marker}`);
    }
    if (planned.recordKind === 'prompt-acceptance') {
      if (marker !== `DOW-PROMPT-${planned.legacyId.toUpperCase()}` || !rows.has(planned.legacyId.toUpperCase())) {
        throw new Error(`Crosswalk prompt identity mismatch for ${marker}`);
      }
      if (legacyField(issue.metadata, 'Source status') !== planned.initialStatus) {
        throw new Error(`GitHub initial source status mismatch for ${marker}`);
      }
    } else if (!marker.startsWith('DOW-BRIEF-')) {
      throw new Error(`Crosswalk brief identity mismatch for ${marker}`);
    }
    const relations = await transport.getRelationships(issue.id);
    if (!sameSet(relationMarkers(relations?.parentIssueIds, byId, `Parent relationship for ${marker}`), planned.parentMarkers)
        || !sameSet(relationMarkers(relations?.blockedByIssueIds, byId, `Dependency relationship for ${marker}`), planned.blockedByMarkers)) {
      throw new Error(`GitHub relationship mismatch for ${marker}`);
    }
    const logicalBlockers = [...planned.blockedByMarkers, ...planned.equivalentBlockedByMarkers];
    const sourceBlockIds = legacyField(issue.metadata, 'Blocked-by brief IDs');
    const expectedSourceBlockIds = logicalBlockers.map((blocker) => expected.get(blocker).legacyId);
    if (planned.recordKind !== 'prompt-acceptance') {
      if (planned.sourceBlockedByBriefIds !== null) {
        if (!Array.isArray(planned.sourceBlockedByBriefIds)
            || planned.sourceBlockedByBriefIds.some((id) => typeof id !== 'string')
            || new Set(planned.sourceBlockedByBriefIds).size !== planned.sourceBlockedByBriefIds.length) {
          throw new Error(`Source blocker crosswalk is invalid for ${marker}`);
        }
        const sourceIds = planned.sourceBlockedByBriefIds;
        const mapped = new Set(expectedSourceBlockIds);
        const declared = new Set(sourceIds);
        if (expectedSourceBlockIds.some((id) => !declared.has(id))
            || sourceBlockIds === null || !sameSet(parseList(sourceBlockIds), sourceIds)) {
          throw new Error(`Source blocker documentation mismatch for ${marker}`);
        }
        const retained = new Map((crosswalk.retainedBriefReferences ?? []).map((item) => [item.sourceId, item]));
        for (const id of sourceIds.filter((sourceId) => !mapped.has(sourceId))) {
          const retainedReference = retained.get(id);
          const historyReference = retainedReference && `${retainedReference.sourceReference}#${id}`;
          if (!retainedReference || !(planned.historyReferences ?? []).includes(historyReference)) {
            throw new Error(`Retained source blocker history mismatch for ${marker}`);
          }
        }
      } else if ((sourceBlockIds !== null || logicalBlockers.length > 0)
          && !sameSet(parseList(sourceBlockIds), expectedSourceBlockIds)) {
        throw new Error(`Source blocker documentation mismatch for ${marker}`);
      }
      const equivalentBody = legacyField(issue.metadata, 'Equivalent blocked-by issue references');
      if ((equivalentBody !== null || planned.equivalentBlockedByMarkers.length > 0)
          && !sameSet(parseList(equivalentBody), planned.equivalentBlockedByMarkers)) {
        throw new Error(`Equivalent blocker documentation mismatch for ${marker}`);
      }
    }
    if (issue.definition !== null) {
      if (planned.recordKind === 'prompt-acceptance') {
        rows.get(planned.legacyId.toUpperCase()).definition = parsePromptDefinition(issue.definition, `Issue ${marker}`);
      } else {
        definitionSnapshots.push({
          path: definitionPath(planned.sourceReferences?.[0], `Issue ${marker}`),
          issueNumber: issue.number,
          contents: snapshotContents(issue.number, issue.definition),
        });
      }
    }
    const comments = typeof transport.listComments === 'function' ? await transport.listComments(issue.number) : [];
    const fields = ownedFieldsForIssue(issue, comments);
    if (planned.recordKind === 'held-future-brief') {
      if (fields['Original hold status'] !== planned.originalHoldStatus) {
        throw new Error(`Future hold provenance mismatch for ${marker}`);
      }
      if (legacyField(issue.metadata, 'Source status') !== planned.originalHoldStatus) {
        throw new Error(`Original future hold provenance mismatch for ${marker}`);
      }
      if (fields.Hold === 'inactive; preserve the source trigger and sequence.') {
        if (fields.Readiness !== 'held' || fields.Execution !== 'inactive'
            || fields['Hold release evidence']) {
          throw new Error(`Future hold provenance mismatch for ${marker}`);
        }
      } else if (fields.Hold === 'released') {
        const releaseEvidence = parseList(fields['Hold release evidence'] ?? '');
        if (!releaseEvidence.length || !validateEvidenceReferences(releaseEvidence, cwd)) {
          throw new Error(`Future hold release evidence is missing or invalid for ${marker}`);
        }
      } else {
        throw new Error(`Future hold provenance mismatch for ${marker}`);
      }
    }
    const evidence = parseList(fields['Evidence references'] ?? '');
    const hasAcceptedEvidence = fields.Completion === 'reviewed-accepted'
      && validateEvidenceReferences(evidence, cwd);
    let completion = 'not-closed';
    if (issue.state === 'closed' && issue.stateReason === 'not_planned') completion = 'unresolved-not-planned';
    else if (issue.state === 'closed' && issue.stateReason === 'completed') {
      completion = hasAcceptedEvidence ? 'reviewed-complete' : 'unresolved-closed-without-evidence';
    }
    issueStates.push({
      migrationId: marker,
      recordKind: planned.recordKind,
      state: issue.state,
      stateReason: issue.stateReason,
      promptStatus: planned.recordKind === 'prompt-acceptance' ? fields['Prompt status'] : null,
      readiness: fields.Readiness ?? null,
      execution: fields.Execution ?? null,
      hold: fields.Hold ?? null,
      nativeParentMigrationIds: planned.parentMarkers,
      nativeBlockedByMigrationIds: planned.blockedByMarkers,
      blockedByMigrationIds: [...new Set([...planned.blockedByMarkers, ...planned.equivalentBlockedByMarkers])].sort(),
      completion,
      evidenceReferences: hasAcceptedEvidence ? evidence : [],
    });
    if (planned.recordKind !== 'prompt-acceptance') continue;
    const prompt = rows.get(planned.legacyId.toUpperCase());
    let status = fields['Prompt status'];
    if (!PROMPT_STATUSES.has(status)) throw new Error(`Invalid current prompt status for ${marker}`);
    if (issue.state === 'closed' && issue.stateReason === 'completed') {
      const decision = completionDecisions[marker];
      const evidence = decision?.evidenceReferences ?? parseList(fields['Evidence references'] ?? '');
      const reviewed = decision?.reviewed === true && decision?.accepted === true
        || fields.Completion === 'reviewed-accepted';
      if (reviewed && validateEvidenceReferences(evidence, cwd)) {
        if (INCOMPLETE_STATUSES.has(status)) fields['Previous incomplete status'] = status;
        status = 'done';
      } else if (status === 'done') {
        status = incompleteFallback(fields, planned.initialStatus);
      }
    } else if (issue.state === 'closed' && issue.stateReason === 'not_planned') {
      if (status === 'done') status = incompleteFallback(fields, planned.initialStatus);
    } else if (issue.state === 'open' && status === 'done') {
      status = incompleteFallback(fields, planned.initialStatus);
    }
    if (!PROMPT_STATUSES.has(status)) throw new Error(`Cannot restore an incomplete status for ${marker}`);
    prompt.status = status;
  }
  const rawByNumber = new Map(issues.map((raw) => [raw?.number, raw]));
  for (const { issueNumber, sourcePath } of refinementPublication) {
    const raw = rawByNumber.get(issueNumber);
    if (!raw) throw new Error(`Refinement #${issueNumber} is missing from the GitHub issue snapshot`);
    const issue = requireDefinitionBlock(normalizeIssue(raw));
    if (issue.authorLogin?.toLowerCase() !== TRACKER_OWNER) throw new Error(`Refinement #${issueNumber} is not an owner-authored issue`);
    if (issue.definition === null) throw new Error(`Refinement #${issueNumber} has no definition block`);
    const reference = legacyField(issue.metadata, 'Source reference');
    if (definitionPath(reference, `Refinement #${issueNumber}`) !== sourcePath) {
      throw new Error(`Refinement #${issueNumber} source reference mismatch`);
    }
    definitionSnapshots.push({ path: sourcePath, issueNumber, contents: snapshotContents(issueNumber, issue.definition) });
  }
  definitionSnapshots.sort((left, right) => left.path.localeCompare(right.path));
  const catalogValidationErrors = validatePromptCatalog(catalog);
  if (catalogValidationErrors.length && !allowInvalidCatalog) {
    throw new Error(`GitHub tracker projection is invalid: ${catalogValidationErrors.join('; ')}`);
  }
  return {
    catalog,
    catalogSource: stableCatalogJson(catalog),
    sourceSha256: sha256(sourceText),
    issueStates,
    definitionSnapshots,
    catalogValidationErrors,
    trackerSnapshot: {
      schemaVersion: 1,
      generatedAt: now().toISOString(),
      originSourceSha256: crosswalk.sourceSha256,
      catalogSha256: sha256(stableCatalogJson(catalog)),
      issueStates,
    },
    issueCount: byMarker.size,
    issueSnapshotSha256: sha256(JSON.stringify(issues.map((issue) => ({ id: issue.id, number: issue.number, body: issue.body, state: issue.state, stateReason: issue.stateReason ?? issue.state_reason ?? null })).sort((a, b) => a.number - b.number))),
  };
}

/** Completion and hold release record evidence; every other update leaves `--evidence` unused. */
function changesNeedEvidence(changes) {
  return changes.status === 'done' || changes.closeAs === 'completed' || changes.releaseHold === true;
}

/** Update only tracker-owned fields, preserving user prose and relationships, then verify readback. */
export async function updateGitHubIssueState({ transport, issueNumber, changes, expectedRecord, validateProjection, cwd = process.cwd() } = {}) {
  if (!Number.isInteger(issueNumber) || !changes || typeof changes !== 'object') throw new Error('An issue number and owned-field changes are required');
  for (const name of ['getIssue', 'getRelationships', 'patchIssue', 'listComments', 'createComment']) {
    if (typeof transport?.[name] !== 'function') throw new Error(`Tracker transport must provide ${name}`);
  }
  const current = normalizeIssue(await transport.getIssue(issueNumber));
  const beforeComments = await transport.listComments(issueNumber);
  const beforeRelationships = await transport.getRelationships(current.id);
  if (expectedRecord) {
    if (expectedRecord.issueNumber !== issueNumber || expectedRecord.issueId !== current.id
        || expectedRecord.migrationId !== current.migrationId) {
      throw new Error(`GitHub issue identity mismatch for ${expectedRecord.migrationId}`);
    }
    const listed = await transport.listIssues();
    const byId = new Map(listed.map((issue) => [issue.id, normalizeIssue(issue)]));
    if (!sameSet(relationMarkers(beforeRelationships.parentIssueIds, byId, `Parent relationship for ${current.migrationId}`), expectedRecord.parentMigrationIds ?? [])
        || !sameSet(relationMarkers(beforeRelationships.blockedByIssueIds, byId, `Dependency relationship for ${current.migrationId}`), expectedRecord.blockedByMigrationIds ?? [])) {
      throw new Error(`GitHub relationship mismatch for ${current.migrationId}`);
    }
  }
  const fields = ownedFieldsForIssue(current, beforeComments);
  const promptIssue = current.migrationId?.startsWith('DOW-PROMPT-');
  const heldFuture = expectedRecord?.recordKind === 'held-future-brief';
  if (heldFuture) {
    if (legacyField(current.metadata, 'Source status') !== expectedRecord.originalHoldStatus
        || fields['Original hold status'] !== expectedRecord.originalHoldStatus
        || !expectedRecord.holdKind
        || !expectedRecord.sourceReferences?.includes(legacyField(current.metadata, 'Source reference'))) {
      throw new Error(`Future hold provenance mismatch for ${current.migrationId}`);
    }
  }
  if (expectedRecord?.recordKind === 'held-future-brief' && changes.closeAs === 'completed') {
    if (fields.Hold !== 'released') throw new Error('Held future briefs cannot be completed while held');
  }
  const evidenceReferences = changes.evidenceReferences ?? [];
  const evidenceAccepted = changesNeedEvidence(changes) && changes.reviewed === true && changes.accepted === true
    && validateEvidenceReferences(evidenceReferences, cwd);
  let state = current.state;
  let stateReason = current.stateReason;
  const next = { ...fields };
  if (Object.hasOwn(changes, 'status')) {
    if (!promptIssue || !PROMPT_STATUSES.has(changes.status)) throw new Error('Prompt status update is invalid for this issue');
    const oldStatus = fields['Prompt status'];
    if (changes.status === 'done') {
      if (!evidenceAccepted) {
        throw new Error('Completing a prompt requires reviewed, accepted local evidence references');
      }
      if (INCOMPLETE_STATUSES.has(oldStatus)) next['Previous incomplete status'] = oldStatus;
      next.Completion = 'reviewed-accepted';
      next['Evidence references'] = evidenceReferences.join(', ');
      state = 'closed';
      stateReason = 'completed';
    } else {
      next['Prompt status'] = changes.status;
      if (state === 'closed' && stateReason === 'completed') {
        state = 'open';
        stateReason = null;
      }
      delete next.Completion;
      delete next['Evidence references'];
    }
    next['Prompt status'] = changes.status;
  }
  if (Object.hasOwn(changes, 'brief')) {
    if (promptIssue || !changes.brief || typeof changes.brief !== 'object') throw new Error('Brief state update is invalid for this issue');
    if (heldFuture && ['Hold', 'Original hold status'].some((key) => Object.hasOwn(changes.brief, key))) {
      throw new Error('Future brief hold provenance is immutable; use the explicit release operation');
    }
    if (heldFuture && fields.Hold !== 'released'
        && ['Readiness', 'Execution'].some((key) => Object.hasOwn(changes.brief, key))) {
      throw new Error('Future brief readiness and execution cannot change before hold release');
    }
    for (const key of ['Readiness', 'Execution', 'Hold', 'Original hold status']) {
      if (Object.hasOwn(changes.brief, key)) next[key] = String(changes.brief[key]);
    }
  }
  if (Object.hasOwn(changes, 'releaseHold')) {
    if (!heldFuture || changes.releaseHold !== true) throw new Error('Hold release requires an explicit future brief release operation');
    if (fields.Hold !== 'inactive; preserve the source trigger and sequence.'
        || fields.Readiness !== 'held' || fields.Execution !== 'inactive') {
      throw new Error('Only an inactive held future brief can be released');
    }
    if (!evidenceAccepted) {
      throw new Error('Hold release requires reviewed, accepted local trigger/authorization evidence');
    }
    next.Hold = 'released';
    next.Readiness = 'ready';
    next.Execution = 'inactive';
    next['Hold release evidence'] = evidenceReferences.join(', ');
  }
  if (changes.closeAs === 'completed') {
    if (promptIssue) throw new Error('Prompt completion requires a reviewed status update');
    if (!evidenceAccepted) {
      throw new Error('Completing a brief requires reviewed, accepted local evidence references');
    }
    next.Completion = 'reviewed-accepted';
    next['Evidence references'] = evidenceReferences.join(', ');
    state = 'closed';
    stateReason = 'completed';
  } else if (changes.closeAs === 'not_planned') {
    state = 'closed';
    stateReason = 'not_planned';
    if (next['Prompt status'] === 'done') next['Prompt status'] = incompleteFallback(next, expectedRecord?.initialStatus);
    delete next.Completion;
    delete next['Evidence references'];
  }
  if (changes.reopen === true) {
    state = 'open';
    stateReason = null;
    delete next.Completion;
    delete next['Evidence references'];
    if (next['Prompt status'] === 'done') next['Prompt status'] = incompleteFallback(next, expectedRecord?.initialStatus);
  }
  if (promptIssue && state === 'open' && next['Prompt status'] === 'done') {
    next['Prompt status'] = incompleteFallback(next, expectedRecord?.initialStatus);
  }
  if (promptIssue && !PROMPT_STATUSES.has(next['Prompt status'])) throw new Error(`Cannot restore an incomplete status for ${current.migrationId}`);
  if (typeof validateProjection === 'function') await validateProjection({ current, fields: next, state, stateReason });
  const delta = stateDelta(fields, next);
  const expectedComment = stateCommentBody(delta);
  const freshIssue = normalizeIssue(await transport.getIssue(issueNumber));
  const freshComments = await transport.listComments(issueNumber);
  if (freshIssue.state !== current.state || freshIssue.stateReason !== current.stateReason
      || JSON.stringify(latestCommentFields(freshComments)) !== JSON.stringify(latestCommentFields(beforeComments))) {
    throw new Error(`GitHub issue changed during update for ${current.migrationId}; retry after refresh`);
  }
  if (Object.keys(delta.set).length > 0 || delta.clear.length > 0) {
    try {
      await transport.createComment({ issueNumber, body: expectedComment });
    } catch (error) {
      const recovered = await transport.listComments(issueNumber);
      if (!recovered.some((comment) => comment?.body === expectedComment
          && typeof comment.authorLogin === 'string' && comment.authorLogin.toLowerCase() === TRACKER_OWNER)) throw error;
    }
  }
  let updated = freshIssue;
  if (freshIssue.state !== state || freshIssue.stateReason !== stateReason) {
    updated = normalizeIssue(await transport.patchIssue({ issueNumber, state, stateReason }));
  }
  const readback = normalizeIssue(await transport.getIssue(issueNumber));
  const afterComments = await transport.listComments(issueNumber);
  const afterRelationships = await transport.getRelationships(readback.id);
  const readbackFields = ownedFieldsForIssue(readback, afterComments);
  if (updated.state !== state || updated.stateReason !== stateReason || readback.state !== state || readback.stateReason !== stateReason
      || !deltaMatches(readbackFields, delta)
      || !sameSet(afterRelationships?.parentIssueIds ?? [], beforeRelationships?.parentIssueIds ?? [])
      || !sameSet(afterRelationships?.blockedByIssueIds ?? [], beforeRelationships?.blockedByIssueIds ?? [])) {
    throw new Error(`GitHub update readback mismatch for ${current.migrationId}`);
  }
  return { issue: readback, fields: readbackFields };
}

/** Explicitly construct a token-injected REST adapter; importing this module performs no network request. */
export function createGitHubPromptTrackerTransport({ owner, repo, token, fetchImpl = globalThis.fetch, apiBase = API_ROOT } = {}) {
  if (!owner || !repo || !token || typeof fetchImpl !== 'function') throw new Error('GitHub transport requires owner, repo, token and fetch');
  const root = `${String(apiBase).replace(/\/$/, '')}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': API_VERSION,
  };
  const issuesById = new Map();
  const issuesByNumber = new Map();
  async function request(path, { method = 'GET', body } = {}, allowed = []) {
    const response = await fetchImpl(`${root}${path}`, {
      method,
      headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok && !allowed.includes(response.status)) throw new Error(`GitHub REST ${response.status} for ${method} ${path}`);
    if (response.status === 204 || response.status === 404 && allowed.includes(404)) return null;
    return response.json();
  }
  async function listIssues() {
    const all = [];
    for (let page = 1; ; page += 1) {
      const rows = await request(`/issues?state=all&per_page=100&page=${page}`);
      if (!Array.isArray(rows)) throw new Error('GitHub REST issue list was not an array');
      for (const row of rows) {
        if (row.pull_request) continue;
        const issue = normalizeIssue(row);
        issuesById.set(issue.id, issue);
        issuesByNumber.set(issue.number, issue);
        all.push(issue);
      }
      if (rows.length < 100) return all;
    }
  }
  async function getByNumber(issueNumber) {
    if (!issuesByNumber.has(issueNumber)) await listIssues();
    if (!issuesByNumber.has(issueNumber)) throw new Error(`GitHub issue #${issueNumber} was not found`);
    const issue = normalizeIssue(await request(`/issues/${issueNumber}`));
    issuesById.set(issue.id, issue);
    issuesByNumber.set(issue.number, issue);
    return issue;
  }
  async function getRelationships(issueId) {
    let issue = issuesById.get(issueId);
    if (!issue) {
      await listIssues();
      issue = issuesById.get(issueId);
    }
    if (!issue) throw new Error(`GitHub issue ID ${issueId} was not found`);
    const parentRaw = await request(`/issues/${issue.number}/parent`, {}, [404]);
    const parent = parentRaw ? normalizeIssue(parentRaw) : null;
    const blockedByIssueIds = [];
    for (let page = 1; ; page += 1) {
      const rows = await request(`/issues/${issue.number}/dependencies/blocked_by?per_page=100&page=${page}`);
      if (!Array.isArray(rows)) throw new Error('GitHub REST dependency response was not an array');
      for (const row of rows) {
        if (!Number.isInteger(row.id)) throw new Error('GitHub REST returned an invalid dependency');
        blockedByIssueIds.push(row.id);
        if (Number.isInteger(row.number)) {
          const related = normalizeIssue(row);
          issuesById.set(related.id, related);
          issuesByNumber.set(related.number, related);
        }
      }
      if (rows.length < 100) break;
    }
    if (parent) {
      issuesById.set(parent.id, parent);
      issuesByNumber.set(parent.number, parent);
    }
    return { parentIssueIds: parent ? [parent.id] : [], blockedByIssueIds: blockedByIssueIds.sort((a, b) => a - b) };
  }
  async function listComments(issueNumber) {
    const all = [];
    for (let page = 1; ; page += 1) {
      const rows = await request(`/issues/${issueNumber}/comments?per_page=100&page=${page}`);
      if (!Array.isArray(rows)) throw new Error('GitHub REST comments response was not an array');
      for (const row of rows) {
        if (!Number.isInteger(row.id) || typeof row.body !== 'string') throw new Error('GitHub REST returned an invalid issue comment');
        all.push({ id: row.id, body: row.body, createdAt: row.created_at ?? null, authorLogin: row.user?.login ?? null });
      }
      if (rows.length < 100) return all;
    }
  }
  return {
    listIssues,
    getRelationships,
    async getIssue(issueNumber) { return getByNumber(issueNumber); },
    listComments,
    async createComment({ issueNumber, body }) {
      if (!Number.isInteger(issueNumber) || typeof body !== 'string' || !body.startsWith(STATE_COMMENT_START)) {
        throw new Error('Invalid tracker-state issue comment');
      }
      const comment = await request(`/issues/${issueNumber}/comments`, { method: 'POST', body: { body } });
      if (!Number.isInteger(comment?.id) || comment.body !== body
          || typeof comment.user?.login !== 'string' || comment.user.login.toLowerCase() !== TRACKER_OWNER) {
        throw new Error('GitHub comment creation readback was invalid or not authored by the tracker owner');
      }
      return { id: comment.id, body: comment.body, createdAt: comment.created_at ?? null, authorLogin: comment.user.login };
    },
    async patchIssue({ issueNumber, body, state, stateReason }) {
      if (body !== undefined || !['open', 'closed'].includes(state)
          || state === 'closed' && !['completed', 'not_planned'].includes(stateReason)
          || state === 'open' && stateReason !== null) throw new Error('Invalid field-scoped GitHub issue patch');
      const payload = { state, state_reason: stateReason };
      const updated = normalizeIssue(await request(`/issues/${issueNumber}`, { method: 'PATCH', body: payload }));
      issuesById.set(updated.id, updated);
      issuesByNumber.set(updated.number, updated);
      return updated;
    },
  };
}

export function readGitHubCliToken() {
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new Error('GitHub CLI authentication is unavailable; run gh auth login and retry');
  }
}

export function readCatalogSnapshot(path, cwd = process.cwd()) {
  return readFileSync(resolve(cwd, path), 'utf8');
}

function parseCommand(args) {
  const [command, ...rest] = args;
  if (!['export', 'refresh', 'update'].includes(command)) throw new Error('Use export, refresh or update');
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument ${arg}`);
    const name = arg.slice(2);
    if (['reviewed', 'accepted', 'reopen', 'check', 'release-hold'].includes(name)) {
      options[name] = true;
      continue;
    }
    const value = rest[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
    if (REPEATABLE_OPTIONS.has(name)) options[name] = [...(options[name] ?? []), value];
    else options[name] = value;
    index += 1;
  }
  return { command, options };
}

const REPEATABLE_OPTIONS = new Set(['issue', 'evidence']);

/** Parse `--issue` values (repeated or comma-separated) into distinct issue numbers in the given order. */
function parseIssueNumbers(values = []) {
  const numbers = values.flatMap((value) => value.split(',')).map((item) => item.trim().replace(/^#/, ''));
  if (numbers.length === 0 || numbers.some((item) => !/^[1-9][0-9]*$/.test(item) || !Number.isSafeInteger(Number(item)))) {
    throw new Error('update requires a valid --issue number');
  }
  const issueNumbers = numbers.map(Number);
  if (new Set(issueNumbers).size !== issueNumbers.length) throw new Error('update lists an issue more than once');
  return issueNumbers;
}

/**
 * Map each issue to its evidence references. A plain `--evidence <path#anchor>[,...]` is shared by every
 * listed issue; `--evidence <issue>=<path#anchor>[,...]`, repeated, gives each issue its own references.
 */
function parseEvidenceByIssue(values = [], issueNumbers) {
  const split = (value) => value.split(',').map((item) => item.trim()).filter(Boolean);
  const keyed = values.map((value) => value.match(/^#?([1-9][0-9]*)=(.*)$/));
  if (values.length === 0) return new Map();
  if (keyed.every((match) => match === null)) {
    if (values.length > 1) throw new Error('Give shared --evidence once, or give every issue its own --evidence <issue>=<path#anchor>');
    return new Map(issueNumbers.map((number) => [number, split(values[0])]));
  }
  if (keyed.some((match) => match === null)) throw new Error('Do not mix shared --evidence with per-issue --evidence <issue>=<path#anchor>');
  const byIssue = new Map();
  for (const [, number, references] of keyed) {
    const issueNumber = Number(number);
    if (!issueNumbers.includes(issueNumber)) throw new Error(`--evidence names #${issueNumber}, which is not a listed --issue`);
    if (byIssue.has(issueNumber)) throw new Error(`--evidence is given more than once for #${issueNumber}`);
    byIssue.set(issueNumber, split(references));
  }
  const missing = issueNumbers.filter((number) => !byIssue.has(number));
  if (missing.length) throw new Error(`Per-issue --evidence is missing for ${missing.map((number) => `#${number}`).join(', ')}`);
  return byIssue;
}

function validateCutoverCrosswalk(crosswalk) {
  const counts = crosswalk.records.reduce((summary, record) => {
    summary[record.recordKind] = (summary[record.recordKind] ?? 0) + 1;
    return summary;
  }, {});
  if (crosswalk.records.length !== 148 || counts['prompt-acceptance'] !== 48
      || counts['execution-brief'] !== 68 || counts['held-future-brief'] !== 32
      || crosswalk.completedPromptHistoryCount !== 703) {
    throw new Error('Verified crosswalk does not cover the approved 148-record cutover scope');
  }
}

const TRACKER_TRANSPORT_METHODS = ['listIssues', 'getRelationships', 'getIssue', 'listComments', 'createComment', 'patchIssue'];

/**
 * The CLI's GitHub transport. It reads the `gh` token and builds the REST transport on the first tracker
 * request, so a command that fails its local checks, or never contacts GitHub, reads no credential.
 */
function createCommandTransport() {
  const [owner, repo] = TRACKER_REPOSITORY.split('/');
  let transport;
  const connect = () => {
    transport ??= createGitHubPromptTrackerTransport({ owner, repo, token: readGitHubCliToken() });
    return transport;
  };
  return Object.fromEntries(TRACKER_TRANSPORT_METHODS.map((name) => [name, (...args) => connect()[name](...args)]));
}

/**
 * The saved snapshot set: the files refresh and update write from one complete GitHub readback, in the
 * order refresh --check compares them. Adding a snapshot file is one member here. The generated views
 * have no `stale` check, as before: `generate-prompt-views --check` compares them with the saved catalog.
 */
const SNAPSHOT_SET = [
  {
    write: ({ cwd, paths, readback }) => atomicWrite(resolve(cwd, paths.catalog), readback.catalogSource),
    stale: ({ sourceBytes, readback }) => stableCatalogJson(loadPromptCatalog({ source: sourceBytes })) !== readback.catalogSource
      && 'Saved GitHub catalog snapshot is stale; run refresh to export current tracker state',
  },
  {
    write: ({ cwd, paths, readback }) => atomicWrite(resolve(cwd, paths.trackerSnapshot), `${JSON.stringify(readback.trackerSnapshot, null, 2)}\n`),
    stale: ({ cwd, paths, readback }) => {
      let saved;
      try { saved = JSON.parse(readCatalogSnapshot(paths.trackerSnapshot, cwd)); } catch {
        return 'Saved GitHub tracker-state snapshot is missing or invalid; run refresh to export current tracker state';
      }
      const current = saved.schemaVersion === 1
        && saved.originSourceSha256 === readback.trackerSnapshot.originSourceSha256
        && saved.catalogSha256 === readback.trackerSnapshot.catalogSha256
        && sameFields({ issueStates: saved.issueStates }, { issueStates: readback.trackerSnapshot.issueStates });
      return !current && 'Saved GitHub tracker-state snapshot is stale; run refresh to export current tracker state';
    },
  },
  {
    write: ({ cwd, readback }) => writeDefinitionSnapshots({ cwd, snapshots: readback.definitionSnapshots }),
    stale: ({ cwd, readback }) => {
      const stale = staleDefinitionSnapshots({ cwd, snapshots: readback.definitionSnapshots });
      return stale.length > 0 && `Saved definition snapshots are stale (${stale.join(', ')}); run refresh to export current issue definitions`;
    },
  },
  {
    write: async ({ cwd, readback }) => {
      const { generatePromptViews } = await import('./generate-prompt-views.mjs');
      await generatePromptViews({ cwd, catalog: readback.catalog });
    },
  },
];

async function writeSnapshotSet(context) {
  for (const member of SNAPSHOT_SET) await member.write(context);
}

/** Throw the first member's drift message when a saved snapshot differs from the readback. */
function checkSnapshotSet(context) {
  for (const member of SNAPSHOT_SET) {
    const drift = member.stale?.(context);
    if (drift) throw new Error(drift);
  }
}

/**
 * Run one tracker command (`export`, `refresh` or `update`) with its parsed CLI options against the given
 * tracker transport and working directory. `now` stamps the saved tracker-state snapshot. `export` needs no
 * transport; `refresh` and `update` use only the one they are given.
 */
export async function runTrackerCommand({ command, options = {}, transport, cwd = process.cwd(), now = () => new Date() } = {}) {
  const sourcePath = options.source ?? 'docs/implementation-prompts.json';
  const catalogPath = options.catalog ?? sourcePath;
  const sourceBytes = readCatalogSnapshot(sourcePath, cwd);
  if (command === 'export') {
    const { generatePromptViews } = await import('./generate-prompt-views.mjs');
    const catalog = loadPromptCatalog({ source: sourceBytes });
    const result = await generatePromptViews({ cwd, catalog });
    return { message: `Exported the saved GitHub catalog snapshot to generated views (${result.promptCount} prompts).`, result };
  }
  if (!['refresh', 'update'].includes(command)) throw new Error('Use export, refresh or update');

  const crosswalkPath = options.crosswalk ?? 'docs/tracker/github-crosswalk.json';
  const paths = { catalog: catalogPath, trackerSnapshot: options.snapshot ?? 'docs/tracker/github-snapshot.json' };
  const crosswalk = JSON.parse(readCatalogSnapshot(crosswalkPath, cwd));
  validateCutoverCrosswalk(crosswalk);
  const refinementPublication = parseRefinementPublication(readCatalogSnapshot(options.publication ?? REFINEMENT_PUBLICATION_PATH, cwd));
  if (!transport || typeof transport !== 'object') throw new Error(`${command} requires a tracker transport`);
  const readAll = (readTransport, extra = {}) => readGitHubPromptCatalog({ sourceBytes, transport: readTransport, crosswalk, refinementPublication, cwd, now, ...extra });
  if (command === 'refresh') {
    const result = await readAll(transport);
    if (options.check) {
      checkSnapshotSet({ cwd, paths, sourceBytes, readback: result });
      return { message: `Tracker snapshot is current (${result.issueCount} issues; source ${result.sourceSha256.slice(0, 12)}).`, result };
    }
    await writeSnapshotSet({ cwd, paths, readback: result });
    return { message: `Refreshed ${result.issueCount} GitHub issues, ${result.definitionSnapshots.length} definition snapshots and generated catalog views.`, result };
  }

  const issueNumbers = parseIssueNumbers(options.issue);
  const evidenceByIssue = parseEvidenceByIssue(options.evidence, issueNumbers);
  const records = issueNumbers.map((issueNumber) => {
    const record = crosswalk.records.find(({ issueNumber: number }) => number === issueNumber);
    if (!record) throw new Error(`Issue #${issueNumber} is not in the verified public crosswalk`);
    return record;
  });
  const sharedChanges = {};
  if (options.status) sharedChanges.status = options.status;
  if (options.reviewed) sharedChanges.reviewed = true;
  if (options.accepted) sharedChanges.accepted = true;
  if (options.reopen) sharedChanges.reopen = true;
  if (options['release-hold']) sharedChanges.releaseHold = true;
  if (options['close-as']) sharedChanges.closeAs = options['close-as'];
  const brief = {};
  for (const [option, field] of [['readiness', 'Readiness'], ['execution', 'Execution'], ['hold', 'Hold'], ['original-hold-status', 'Original hold status']]) {
    if (options[option] !== undefined) brief[field] = options[option];
  }
  if (Object.keys(brief).length) sharedChanges.brief = brief;
  const changesFor = (issueNumber) => ({
    ...structuredClone(sharedChanges),
    ...(evidenceByIssue.has(issueNumber) ? { evidenceReferences: evidenceByIssue.get(issueNumber) } : {}),
  });
  // When the update records evidence, reject a malformed or missing reference for any listed issue
  // before the first GitHub write. Other updates leave --evidence unused, as a single update always has.
  if (changesNeedEvidence(sharedChanges)) {
    for (const issueNumber of issueNumbers) {
      if (!validateEvidenceReferences(evidenceByIssue.get(issueNumber) ?? [], cwd)) {
        throw new Error(`Evidence for #${issueNumber} must be reviewed, accepted local references (path#anchor to an existing file)`);
      }
    }
  }

  // One full read before the batch. Its issue listing also resolves relationship markers for every
  // issue in the batch, so a per-issue update does not list the whole repository again.
  let listedIssues;
  const listingTransport = { ...transport, async listIssues() { listedIssues = await transport.listIssues(); return listedIssues; } };
  const baseline = await readAll(listingTransport, { allowInvalidCatalog: true });
  const batchTransport = { ...transport, async listIssues() { return listedIssues; } };
  const projected = structuredClone(baseline.catalog);
  const updated = [];
  let failure = null;
  for (const [index, issueNumber] of issueNumbers.entries()) {
    const record = records[index];
    const promptRecord = record.recordKind === 'prompt-acceptance';
    const prompt = promptRecord
      ? projected.prompts.find(({ id }) => id.toUpperCase() === record.legacyId.toUpperCase())
      : null;
    if (promptRecord && !prompt) {
      failure = new Error(`Prompt ${record.legacyId} is missing from the saved catalog`);
      break;
    }
    // Earlier issues in the batch are already projected, so prerequisites see the batch's own changes.
    const validateProjection = prompt
      ? ({ fields }) => {
        const candidate = structuredClone(projected);
        candidate.prompts.find(({ id }) => id === prompt.id).status = fields['Prompt status'];
        const errors = validatePromptCatalog(candidate);
        if (errors.length) throw new Error(`Prompt update would violate catalog prerequisites: ${errors.join('; ')}`);
      }
      : undefined;
    try {
      const result = await updateGitHubIssueState({ transport: batchTransport, issueNumber, changes: changesFor(issueNumber), expectedRecord: record, validateProjection, cwd });
      if (prompt) prompt.status = result.fields['Prompt status'];
      updated.push({ record, issue: result.issue });
    } catch (error) {
      failure = error;
      break;
    }
  }
  if (failure && updated.length === 0) throw failure;

  // One full re-read after the batch refreshes every saved snapshot and generated view.
  await writeSnapshotSet({ cwd, paths, readback: await readAll(transport) });
  const landed = updated.map(({ record }) => `#${record.issueNumber}`).join(', ');
  if (failure) {
    const stopped = issueNumbers[updated.length];
    throw new Error(`Updated ${landed} and refreshed the snapshot, then stopped at #${stopped} (later issues were not attempted): ${failure instanceof Error ? failure.message : String(failure)}`);
  }
  const message = updated.length === 1
    ? `Updated ${updated[0].record.migrationId} with verified GitHub readback.`
    : `Updated ${updated.length} issues (${landed}) with verified GitHub readback.`;
  return { message, issue: updated[0].issue, issues: updated.map(({ issue }) => issue), catalog: baseline.catalog };
}

async function main() {
  try {
    if (['--help', '-h'].includes(process.argv[2])) {
      console.log([
        'Prompt tracker commands (GitHub access occurs only when invoked):',
        '  npm run prompt-tracker -- refresh [--check] [--crosswalk <verified-crosswalk.json>] [--source <catalog.json>]',
        '  npm run prompt-tracker -- update --issue <number> --status <missing|partial|blocked|in-progress>',
        '  npm run prompt-tracker -- update --issue <number> --status done --reviewed --accepted --evidence <path#anchor>',
        '  npm run prompt-tracker -- update --issue <number> --close-as not_planned',
        '  npm run prompt-tracker -- update --issue <number> --close-as completed --reviewed --accepted --evidence <path#anchor>',
        '  npm run prompt-tracker -- update --issue <number> --release-hold --reviewed --accepted --evidence <path#anchor>',
        '  npm run prompt-tracker -- update --issue <number> --readiness <value> --execution <value>',
        '  npm run prompt-tracker -- update --issue <n>,<n> --close-as completed --reviewed --accepted --evidence <n>=<path#anchor> --evidence <n>=<path#anchor>',
        '  npm run prompt-tracker -- export [--source <catalog.json>]',
        'Updates preserve issue prose, verify native state and relationships, and require local evidence for completion or future hold release.',
        'Several issues share one full read before and after the batch; give per-issue --evidence <n>=<path#anchor> or one shared --evidence.',
      ].join('\n'));
      return;
    }
    const { command, options } = parseCommand(process.argv.slice(2));
    const transport = command === 'export' ? undefined : createCommandTransport();
    const result = await runTrackerCommand({ command, options, transport });
    console.log(result.message);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'GitHub prompt tracker operation failed');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
