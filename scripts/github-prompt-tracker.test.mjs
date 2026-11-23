import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  createGitHubPromptTrackerTransport,
  readGitHubPromptCatalog,
  updateGitHubIssueState,
} from './github-prompt-tracker.mjs';
import * as tracker from './github-prompt-tracker.mjs';
import { loadPromptCatalog, stableCatalogJson, validatePromptCatalog } from './prompt-catalog.mjs';

const sourceCatalog = loadPromptCatalog();
const sourceBytes = Buffer.from(stableCatalogJson(sourceCatalog));
const evidenceReference = 'docs/README.md#tracker';
const sourceSha256 = createHash('sha256').update(sourceBytes).digest('hex');
const sourceStructureFor = (catalog, records) => {
  const initialStatuses = new Map(records.filter(({ recordKind }) => recordKind === 'prompt-acceptance')
    .map((record) => [record.legacyId.toUpperCase(), record.initialStatus]));
  const value = {
    ...catalog,
    prompts: catalog.prompts.map((prompt) => {
      const copy = initialStatuses.has(prompt.id.toUpperCase())
        ? { ...prompt, status: initialStatuses.get(prompt.id.toUpperCase()) }
        : { ...prompt };
      delete copy.definition;
      return copy;
    }),
  };
  return createHash('sha256').update(stableCatalogJson(value)).digest('hex');
};
const crosswalkFor = (records, retainedBriefReferences = []) => ({
  schemaVersion: 1,
  destination: 'emerald-pham/den-of-wolves-new-eden-console',
  sourceSha256,
  sourceStructureSha256: sourceStructureFor(sourceCatalog, records),
  records,
  retainedBriefReferences,
});
const promptRecord = (overrides = {}) => ({
  legacyId: '181',
  migrationId: 'DOW-PROMPT-181',
  recordKind: 'prompt-acceptance',
  issueId: 1810,
  issueNumber: 181,
  initialStatus: 'missing',
  parentMigrationIds: [],
  blockedByMigrationIds: [],
  sourceReferences: ['docs/implementation-prompts.json#181'],
  ...overrides,
});
const promptIssue = (overrides = {}) => ({
  id: 1810,
  number: 181,
  title: 'Legacy prompt record',
  body: 'Human note: please keep this prose.\n\nMigration ID: DOW-PROMPT-181\nSource status: missing\nSource reference: docs/implementation-prompts.json#181\n',
  state: 'open',
  state_reason: null,
  ...overrides,
});
function heldFutureFixture({ body = 'Human note: retain this note.\n\nMigration ID: DOW-BRIEF-FUTURE-01\nSource status: Prepared future scope; preserve trigger.\nHold: inactive; preserve the source trigger and sequence.\nReadiness: held\nExecution: inactive\nSource reference: docs/future-tickets/example.md#future-01\n', issue = {}, record = {} } = {}) {
  return {
    issue: { id: 5000, number: 500, title: 'Legacy execution brief', body, state: 'open', state_reason: null, ...issue },
    record: {
      legacyId: 'future-01',
      migrationId: 'DOW-BRIEF-FUTURE-01',
      recordKind: 'held-future-brief',
      issueId: 5000,
      issueNumber: 500,
      initialReadiness: 'held',
      initialExecution: 'inactive',
      holdKind: 'prepared-sequence-trigger',
      originalHoldStatus: 'Prepared future scope; preserve trigger.',
      sourceReferences: ['docs/future-tickets/example.md#future-01'],
      parentMigrationIds: [],
      blockedByMigrationIds: [],
      ...record,
    },
  };
}

test('saved tracker snapshot can export its views through the normal offline command', () => {
  const result = spawnSync(process.execPath, ['scripts/github-prompt-tracker.mjs', 'export'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, GH_TOKEN: '', GITHUB_TOKEN: '' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Exported the saved GitHub catalog snapshot to generated views \(751 prompts\)/);
});

test('offline export recovers generated views after an interrupted refresh', async () => {
  const cwd = await mkdtemp(resolve(tmpdir(), 'prompt-tracker-export-recovery-'));
  try {
    await mkdir(resolve(cwd, 'docs'), { recursive: true });
    for (const path of [
      'docs/IMPLEMENTATION_PLAN.md',
      'docs/IMPLEMENTATION_PROGRESS.md',
      'docs/IMPLEMENTATION_PROMPT_DEPENDENCIES.md',
      'docs/IMPLEMENTATION_MILESTONES.md',
    ]) await writeFile(resolve(cwd, path), await readFile(resolve(process.cwd(), path), 'utf8'));
    const savedSnapshot = stableCatalogJson(sourceCatalog);
    await writeFile(resolve(cwd, 'docs/implementation-prompts.json'), savedSnapshot);
    const progressPath = resolve(cwd, 'docs/IMPLEMENTATION_PROGRESS.md');
    const progress = await readFile(progressPath, 'utf8');
    await writeFile(progressPath, progress.replace('703 done', 'INTERRUPTED EXPORT'));

    const scriptPath = resolve(process.cwd(), 'scripts/github-prompt-tracker.mjs');
    const result = spawnSync(process.execPath, [scriptPath, 'export'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GH_TOKEN: '', GITHUB_TOKEN: '' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(await readFile(progressPath, 'utf8'), /INTERRUPTED EXPORT/);
    assert.equal(await readFile(resolve(cwd, 'docs/implementation-prompts.json'), 'utf8'), savedSnapshot);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

function fakeTransport(initialIssues, initialRelationships = [], { concurrentHumanNote = null, initialComments = [] } = {}) {
  const issues = new Map(initialIssues.map((issue) => [issue.number, structuredClone(issue)]));
  const relationships = new Map([...issues.values()].map((issue) => [issue.id, { parentIssueIds: [], blockedByIssueIds: [] }]));
  for (const [issueId, value] of initialRelationships) relationships.set(issueId, structuredClone(value));
  const calls = [];
  const comments = new Map([...issues.keys()].map((number) => [number, []]));
  for (const [issueNumber, rows] of initialComments) comments.set(issueNumber, structuredClone(rows));
  const getCounts = new Map();
  return {
    calls,
    async listIssues() { return [...issues.values()].map((issue) => structuredClone(issue)); },
    async getIssue(number) {
      const issue = issues.get(number);
      const count = getCounts.get(number) ?? 0;
      getCounts.set(number, count + 1);
      const result = structuredClone(issue);
      if (count === 0 && concurrentHumanNote) issue.body += `\n${concurrentHumanNote}\n`;
      return result;
    },
    async listComments(number) { return structuredClone(comments.get(number) ?? []); },
    async createComment({ issueNumber, body }) {
      const rows = comments.get(issueNumber) ?? [];
      const comment = { id: rows.length + 1, body, authorLogin: 'emerald-pham' };
      rows.push(comment);
      comments.set(issueNumber, rows);
      return structuredClone(comment);
    },
    async getRelationships(id) { return structuredClone(relationships.get(id)); },
    async patchIssue(patch) {
      calls.push(structuredClone(patch));
      const issue = issues.get(patch.issueNumber);
      if (Object.hasOwn(patch, 'body')) issue.body = patch.body;
      if (Object.hasOwn(patch, 'state')) issue.state = patch.state;
      if (Object.hasOwn(patch, 'stateReason')) issue.state_reason = patch.stateReason;
      return structuredClone(issue);
    },
  };
}

test('GitHub status refresh projects only mutable prompt status and preserves other catalog fields', async () => {
  const issue = promptIssue({ body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: partial\n<!-- DOW-TRACKER-OWNED-END -->\n` });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([promptRecord()]),
  });
  const source = loadPromptCatalog({ source: sourceBytes });
  const original = source.prompts.find(({ id }) => id === '181');
  const projected = result.catalog.prompts.find(({ id }) => id === '181');
  assert.equal(projected.status, 'partial');
  assert.equal(result.catalog.prompts.length, source.prompts.length);
  assert.equal(projected.description, original.description);
  assert.equal(projected.evidenceIds, original.evidenceIds);
  assert.equal(result.catalog.prompts.find(({ id }) => id === '610').status, 'done');
  assert.equal(result.issueCount, 1);
});

test('refresh can resume from its previous export while verifying imported prompt identity', async () => {
  const issue = promptIssue({ body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: partial\n<!-- DOW-TRACKER-OWNED-END -->\n` });
  const original = sourceCatalog.prompts.find(({ id }) => id === '181');
  const rowSourceSha256 = createHash('sha256').update(JSON.stringify(JSON.parse(stableCatalogJson({ ...original, status: 'missing' })))).digest('hex');
  const crosswalk = crosswalkFor([promptRecord({ sourceSha256: rowSourceSha256 })]);
  const first = await readGitHubPromptCatalog({ sourceBytes, transport: fakeTransport([issue]), crosswalk });
  const next = await readGitHubPromptCatalog({
    sourceBytes: Buffer.from(first.catalogSource),
    transport: fakeTransport([issue]),
    crosswalk,
  });
  assert.equal(next.catalog.prompts.find(({ id }) => id === '181').status, 'partial');
});

test('refresh verifies reconstructed full source SHA after status-only exports', async () => {
  const original = sourceCatalog.prompts.find(({ id }) => id === '181');
  const rowSourceSha256 = createHash('sha256').update(JSON.stringify(JSON.parse(stableCatalogJson({ ...original, status: 'missing' })))).digest('hex');
  const crosswalk = crosswalkFor([promptRecord({ sourceSha256: rowSourceSha256 })]);
  const tamperedSource = Buffer.from(stableCatalogJson({ ...sourceCatalog, untrackedSourceField: 'not in original snapshot' }));
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes: tamperedSource,
    transport: fakeTransport([promptIssue()]),
    crosswalk,
  }), /outside source-reviewed definitions/);
});

test('source-reviewed prompt definition edits preserve immutable origin provenance', async () => {
  const prompts = sourceCatalog.prompts.map((prompt) => ['181', '610'].includes(prompt.id)
    ? { ...prompt, definition: { ...prompt.definition, title: `${prompt.id} source-reviewed title update.` } }
    : prompt);
  const editedSource = Buffer.from(stableCatalogJson({ ...sourceCatalog, prompts }));
  const original = sourceCatalog.prompts.find(({ id }) => id === '181');
  const rowSourceSha256 = createHash('sha256').update(JSON.stringify(JSON.parse(stableCatalogJson({ ...original, status: 'missing' })))).digest('hex');
  const crosswalk = crosswalkFor([promptRecord({ sourceSha256: rowSourceSha256 })]);
  const result = await readGitHubPromptCatalog({
    sourceBytes: editedSource,
    transport: fakeTransport([promptIssue()]),
    crosswalk,
  });
  assert.equal(result.catalog.prompts.find(({ id }) => id === '181').definition.title, '181 source-reviewed title update.');
  assert.equal(result.catalog.prompts.find(({ id }) => id === '610').definition.title, '610 source-reviewed title update.');
  assert.equal(result.trackerSnapshot.originSourceSha256, sourceSha256);
});

test('brief-only source blocker documentation does not reinterpret prompt acceptance prose', async () => {
  const issue = promptIssue({ body: `${promptIssue().body}Blocked-by brief IDs: 22, 23\n` });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([promptRecord()]),
  });
  assert.equal(result.issueCount, 1);
});

test('accepted update exports, refreshes, and reopens without losing source fields or hash continuity', async () => {
  const transport = fakeTransport([promptIssue()]);
  const expectedRecord = promptRecord({
    sourceSha256: createHash('sha256').update(JSON.stringify(JSON.parse(stableCatalogJson({
      ...sourceCatalog.prompts.find(({ id }) => id === '181'),
      status: 'missing',
    })))).digest('hex'),
  });
  await updateGitHubIssueState({
    transport,
    issueNumber: 181,
    expectedRecord,
    changes: { status: 'done', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] },
  });
  const completedExport = await readGitHubPromptCatalog({
    sourceBytes,
    transport,
    crosswalk: crosswalkFor([expectedRecord]),
  });
  assert.equal(completedExport.catalog.prompts.find(({ id }) => id === '181').status, 'done');

  await updateGitHubIssueState({ transport, issueNumber: 181, expectedRecord, changes: { status: 'partial' } });
  const reopenedExport = await readGitHubPromptCatalog({
    sourceBytes: Buffer.from(completedExport.catalogSource),
    transport,
    crosswalk: crosswalkFor([expectedRecord]),
  });
  const original = sourceCatalog.prompts.find(({ id }) => id === '181');
  const reopened = reopenedExport.catalog.prompts.find(({ id }) => id === '181');
  assert.deepEqual(reopened, { ...original, status: 'partial' });
  const repeatedRefresh = await readGitHubPromptCatalog({
    sourceBytes: Buffer.from(reopenedExport.catalogSource),
    transport,
    crosswalk: crosswalkFor([expectedRecord]),
  });
  assert.deepEqual(repeatedRefresh.catalog.prompts.find(({ id }) => id === '181'), reopened);
});

test('closure requires accepted local evidence and not-planned remains unresolved', async () => {
  const source = loadPromptCatalog({ source: sourceBytes });
  const base = promptIssue({
    body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: partial\nCompletion: reviewed-accepted\nEvidence references: ${evidenceReference}\n<!-- DOW-TRACKER-OWNED-END -->\n`,
    state: 'closed',
    state_reason: 'completed',
  });
  const args = { sourceBytes, crosswalk: crosswalkFor([promptRecord()]) };
  const accepted = await readGitHubPromptCatalog({ ...args, transport: fakeTransport([base]), cwd: process.cwd() });
  assert.equal(accepted.catalog.prompts.find(({ id }) => id === '181').status, 'done');

  const withoutEvidence = structuredClone(base);
  withoutEvidence.body = withoutEvidence.body.replace(`Evidence references: ${evidenceReference}`, 'Evidence references: docs/missing.md#result');
  const unresolved = await readGitHubPromptCatalog({ ...args, transport: fakeTransport([withoutEvidence]) });
  assert.equal(unresolved.catalog.prompts.find(({ id }) => id === '181').status, 'partial');

  const falselyMarkedDone = structuredClone(withoutEvidence);
  falselyMarkedDone.body = falselyMarkedDone.body
    .replace('Prompt status: partial', 'Prompt status: done\nPrevious incomplete status: missing');
  const closureOnly = await readGitHubPromptCatalog({ ...args, transport: fakeTransport([falselyMarkedDone]) });
  assert.equal(closureOnly.catalog.prompts.find(({ id }) => id === '181').status, 'missing');

  const notPlanned = await readGitHubPromptCatalog({
    ...args,
    transport: fakeTransport([{ ...base, state_reason: 'not_planned' }]),
  });
  assert.equal(notPlanned.catalog.prompts.find(({ id }) => id === '181').status, 'partial');
  assert.equal(source.prompts.find(({ id }) => id === '181').status, 'missing');
});

test('reopening restores the stored incomplete status from the owned fields', async () => {
  const issue = promptIssue({
    body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: done\nPrevious incomplete status: missing\nCompletion: reviewed-accepted\nEvidence references: ${evidenceReference}\n<!-- DOW-TRACKER-OWNED-END -->\n`,
  });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([promptRecord()]),
  });
  assert.equal(result.catalog.prompts.find(({ id }) => id === '181').status, 'missing');
});

test('an invalid done fallback cannot turn an open prompt into completed work', async () => {
  const issue = promptIssue({
    body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: done\nPrevious incomplete status: done\n<!-- DOW-TRACKER-OWNED-END -->\n`,
  });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([promptRecord({ initialStatus: 'missing' })]),
  });
  assert.equal(result.catalog.prompts.find(({ id }) => id === '181').status, 'missing');
});

test('a dependency reopen is rejected before the invalid catalog reaches a consumer', async () => {
  const records = [
    promptRecord({ legacyId: '541', migrationId: 'DOW-PROMPT-541', issueId: 5410, issueNumber: 541, initialStatus: 'partial', sourceReferences: ['docs/implementation-prompts.json#541'] }),
    promptRecord({ legacyId: '542', migrationId: 'DOW-PROMPT-542', issueId: 5420, issueNumber: 542, initialStatus: 'missing', sourceReferences: ['docs/implementation-prompts.json#542'], blockedByMigrationIds: ['DOW-PROMPT-541'] }),
  ];
  const makeIssue = (record, status, extra = '') => promptIssue({
    id: record.issueId,
    number: record.issueNumber,
    body: `Migration ID: ${record.migrationId}\nSource status: ${record.initialStatus}\nSource reference: ${record.sourceReferences[0]}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: ${status}${extra}\n<!-- DOW-TRACKER-OWNED-END -->\n`,
  });
  const first = { ...makeIssue(records[0], 'done', `\nPrevious incomplete status: partial\nCompletion: reviewed-accepted\nEvidence references: ${evidenceReference}`), state: 'closed', state_reason: 'completed' };
  const second = makeIssue(records[1], 'missing');
  const transport = fakeTransport([first, second], [[5420, { parentIssueIds: [], blockedByIssueIds: [5410] }]]);
  const crosswalk = crosswalkFor(records);
  await updateGitHubIssueState({ transport, issueNumber: 542, expectedRecord: records[1], changes: { status: 'done', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] } });
  const validBaseline = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk });
  await assert.rejects(updateGitHubIssueState({
    transport,
    issueNumber: 541,
    expectedRecord: records[0],
    changes: { status: 'partial' },
    validateProjection: ({ fields }) => {
      const projected = structuredClone(validBaseline.catalog);
      projected.prompts.find(({ id }) => id === '541').status = fields['Prompt status'];
      const errors = validatePromptCatalog(projected);
      if (errors.length) throw new Error(errors.join('; '));
    },
  }), /hard prerequisite|prerequisite/);
  assert.equal((await transport.getIssue(541)).state, 'closed');
  assert.doesNotReject(readGitHubPromptCatalog({ sourceBytes, transport, crosswalk }));
});

test('tracker update preserves prose added after its initial issue read', async () => {
  const transport = fakeTransport([promptIssue()], [], { concurrentHumanNote: 'Human note added during update.' });
  await updateGitHubIssueState({ transport, issueNumber: 181, expectedRecord: promptRecord(), changes: { status: 'done', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] } });
  const issue = await transport.getIssue(181);
  assert.match(issue.body, /Human note added during update\./);
  assert.equal(transport.calls.length, 1);
  assert.equal(Object.hasOwn(transport.calls[0], 'body'), false);
  assert.match((await transport.listComments(181)).at(-1).body, /DOW-TRACKER-STATE:v1/);
});

test('uncertain comment creation is recovered by exact readback without duplicating state', async () => {
  const transport = fakeTransport([promptIssue()]);
  const createComment = transport.createComment.bind(transport);
  transport.createComment = async (args) => {
    await createComment(args);
    throw new Error('simulated response loss after comment creation');
  };
  await updateGitHubIssueState({ transport, issueNumber: 181, expectedRecord: promptRecord(), changes: { status: 'partial' } });
  assert.equal((await transport.listComments(181)).length, 1);
});

test('concurrent tracker-state change aborts before appending a competing update', async () => {
  const transport = fakeTransport([promptIssue()]);
  const getIssue = transport.getIssue.bind(transport);
  let reads = 0;
  transport.getIssue = async (number) => {
    const issue = await getIssue(number);
    reads += 1;
    if (reads === 2) await transport.createComment({
      issueNumber: number,
      body: '<!-- DOW-TRACKER-STATE:v1 -->\n{"Prompt status":"blocked"}\n<!-- /DOW-TRACKER-STATE -->',
    });
    return issue;
  };
  await assert.rejects(updateGitHubIssueState({ transport, issueNumber: 181, expectedRecord: promptRecord(), changes: { status: 'partial' } }), /changed during update/);
  assert.equal((await transport.listComments(181)).length, 1);
  assert.equal(transport.calls.length, 0);
});

test('a disjoint owner update after final preflight survives a readiness update', async () => {
  const record = {
    legacyId: 'brief-61', migrationId: 'DOW-BRIEF-61', recordKind: 'execution-brief',
    issueId: 6100, issueNumber: 610, sourceReferences: ['docs/pc10-tickets/61-pt7.md#pt7'],
    parentMigrationIds: [], blockedByMigrationIds: [],
  };
  const issue = {
    id: 6100, number: 610, title: 'PT7 execution brief',
    body: 'Human note: keep this note.\n\nMigration ID: DOW-BRIEF-61\nReadiness: ready\nExecution: awaiting-verified-cutover\nSource reference: docs/pc10-tickets/61-pt7.md#pt7\n',
    state: 'open', state_reason: null,
  };
  const transport = fakeTransport([issue]);
  const listComments = transport.listComments.bind(transport);
  let reads = 0;
  transport.listComments = async (number) => {
    const snapshot = await listComments(number);
    if (number === 610 && ++reads === 2) {
      await transport.createComment({
        issueNumber: number,
        body: '<!-- DOW-TRACKER-STATE:v1 -->\n{"Readiness":"ready","Execution":"in-progress"}\n<!-- /DOW-TRACKER-STATE -->',
      });
    }
    return snapshot;
  };

  const result = await updateGitHubIssueState({
    transport,
    issueNumber: 610,
    expectedRecord: record,
    changes: { brief: { Readiness: 'blocked' } },
  });
  assert.equal(result.fields.Readiness, 'blocked');
  assert.equal(result.fields.Execution, 'in-progress');
  assert.equal((await transport.listComments(610)).length, 2);
  assert.match((await transport.getIssue(610)).body, /Human note: keep this note/);
});

test('a late legacy snapshot contributes only fields changed from its base snapshot', async () => {
  const record = {
    legacyId: 'brief-61', migrationId: 'DOW-BRIEF-61', recordKind: 'execution-brief',
    issueId: 6100, issueNumber: 610, sourceReferences: ['docs/pc10-tickets/61-pt7.md#pt7'],
    parentMigrationIds: [], blockedByMigrationIds: [],
  };
  const issue = {
    id: 6100, number: 610, title: 'PT7 execution brief',
    body: 'Migration ID: DOW-BRIEF-61\nReadiness: ready\nExecution: awaiting-verified-cutover\nSource reference: docs/pc10-tickets/61-pt7.md#pt7\n',
    state: 'open', state_reason: null,
  };
  const transport = fakeTransport([issue]);
  await updateGitHubIssueState({
    transport, issueNumber: 610, expectedRecord: record,
    changes: { brief: { Readiness: 'blocked' } },
  });
  await transport.createComment({
    issueNumber: 610,
    body: '<!-- DOW-TRACKER-STATE:v1 -->\n{"Readiness":"ready","Execution":"in-progress"}\n<!-- /DOW-TRACKER-STATE -->',
  });

  const refreshed = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk: crosswalkFor([record]) });
  assert.equal(refreshed.issueStates[0].readiness, 'blocked');
  assert.equal(refreshed.issueStates[0].execution, 'in-progress');
});

test('unauthorized public comments cannot impersonate tracker state', async () => {
  const record = {
    legacyId: 'brief-61', migrationId: 'DOW-BRIEF-61', recordKind: 'execution-brief',
    issueId: 6100, issueNumber: 610, sourceReferences: ['docs/pc10-tickets/61-pt7.md#brief'],
    parentMigrationIds: [], blockedByMigrationIds: [],
  };
  const transport = fakeTransport([{
    id: 6100, number: 610, title: 'Migration brief',
    body: 'Migration ID: DOW-BRIEF-61\nSource reference: docs/pc10-tickets/61-pt7.md#brief\nReadiness: ready\nExecution: inactive\n',
    state: 'open', state_reason: null,
  }], [], { initialComments: [[610, [{
    id: 1,
    body: '<!-- DOW-TRACKER-STATE:v1 -->\n{"Readiness":"ready","Execution":"in-progress"}\n<!-- /DOW-TRACKER-STATE -->',
    authorLogin: 'helpful-contributor',
  }]]] });
  const result = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk: crosswalkFor([record]) });
  assert.equal(result.issueStates[0].execution, 'inactive');
});

test('malformed tracker marker from an unauthorized commenter is ignored as human prose', async () => {
  const record = {
    legacyId: 'brief-61', migrationId: 'DOW-BRIEF-61', recordKind: 'execution-brief',
    issueId: 6100, issueNumber: 610, sourceReferences: ['docs/pc10-tickets/61-pt7.md#brief'],
    parentMigrationIds: [], blockedByMigrationIds: [],
  };
  const transport = fakeTransport([{
    id: 6100, number: 610, title: 'Migration brief',
    body: 'Migration ID: DOW-BRIEF-61\nSource reference: docs/pc10-tickets/61-pt7.md#brief\nReadiness: ready\nExecution: inactive\n',
    state: 'open', state_reason: null,
  }], [], { initialComments: [[610, [{
    id: 1, body: '<!-- DOW-TRACKER-STATE:v1 -->\n{broken', authorLogin: 'helpful-contributor',
  }]]] });
  const result = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk: crosswalkFor([record]) });
  assert.equal(result.issueStates[0].execution, 'inactive');
});

test('malformed latest tracker state comment from the authorized owner fails closed', async () => {
  const transport = fakeTransport([promptIssue()], [], { initialComments: [[181, [{
    id: 1,
    body: '<!-- DOW-TRACKER-STATE:v1 -->\n{broken',
    authorLogin: 'emerald-pham',
  }]]] });
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes,
    transport,
    crosswalk: crosswalkFor([promptRecord()]),
  }), /tracker-owned state comment is malformed/);
});

test('tracker snapshot captures brief execution when the catalog JSON does not change', async () => {
  const record = {
    legacyId: '61-pt7',
    migrationId: 'DOW-BRIEF-PT7',
    recordKind: 'execution-brief',
    issueId: 6100,
    issueNumber: 610,
    initialReadiness: 'ready-for-agent',
    initialExecution: 'paused',
    sourceReferences: ['docs/pc10-tickets/61-pt7.md#pt7'],
    parentMigrationIds: [],
    blockedByMigrationIds: [],
  };
  const issue = {
    id: 6100,
    number: 610,
    title: 'PT7 execution brief',
    body: 'Migration ID: DOW-BRIEF-PT7\nReadiness: ready-for-agent\nExecution: paused\nSource reference: docs/pc10-tickets/61-pt7.md#pt7\n',
    state: 'open',
    state_reason: null,
  };
  const transport = fakeTransport([issue]);
  const crosswalk = crosswalkFor([record]);
  const before = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk });
  await updateGitHubIssueState({ transport, issueNumber: 610, expectedRecord: record, changes: { brief: { Execution: 'in-progress' } } });
  const after = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk });
  assert.equal(after.catalogSource, before.catalogSource);
  assert.notDeepEqual(after.trackerSnapshot.issueStates, before.trackerSnapshot.issueStates);
  assert.equal(after.trackerSnapshot.issueStates[0].execution, 'in-progress');
});

test('held future briefs remain held and do not acquire prompt completion state', async () => {
  const { issue, record } = heldFutureFixture();
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([record]),
  });
  assert.equal(result.catalog.prompts.find(({ id }) => id === '651').status, 'missing');
  assert.equal(result.catalog.prompts.find(({ id }) => id === '181').status, 'missing');
});

test('refresh rejects drift in the imported future hold wording', async () => {
  const { issue, record } = heldFutureFixture({ body: 'Migration ID: DOW-BRIEF-FUTURE-01\nSource status: Prepared future scope; preserve trigger.\nReadiness: held\nExecution: inactive\nSource reference: docs/future-tickets/example.md#future-01\n<!-- DOW-TRACKER-OWNED-START -->\nReadiness: held\nExecution: inactive\nHold: inactive; edited hold text.\nOriginal hold status: Prepared future scope; edited trigger.\n<!-- DOW-TRACKER-OWNED-END -->\n' });
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([record]),
  }), /Future hold provenance mismatch/);
});

test('field updates cannot rewrite a held future brief source hold', async () => {
  const { issue, record } = heldFutureFixture();
  const transport = fakeTransport([issue]);
  await assert.rejects(updateGitHubIssueState({
    transport,
    issueNumber: 500,
    expectedRecord: record,
    changes: { brief: { 'Original hold status': 'Active now.' } },
  }), /Future brief hold provenance is immutable/);
  assert.equal(transport.calls.length, 0);
});

test('held future briefs cannot be completed before their trigger is active', async () => {
  const { issue, record } = heldFutureFixture();
  const transport = fakeTransport([issue]);
  await assert.rejects(updateGitHubIssueState({
    transport,
    issueNumber: 500,
    expectedRecord: record,
    changes: { closeAs: 'completed', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] },
  }), /Held future briefs cannot be completed while held/);
  assert.equal(transport.calls.length, 0);
});

test('a future hold can be deliberately released with accepted local trigger evidence and survives refresh', async () => {
  const { issue, record } = heldFutureFixture();
  const transport = fakeTransport([issue]);
  const released = await updateGitHubIssueState({
    transport,
    issueNumber: 500,
    expectedRecord: record,
    changes: {
      releaseHold: true,
      reviewed: true,
      accepted: true,
      evidenceReferences: [evidenceReference],
    },
  });
  assert.match(released.issue.body, /Hold: inactive; preserve the source trigger and sequence\./);
  assert.match(released.issue.body, /Source status: Prepared future scope; preserve trigger\./);
  assert.equal(released.fields.Hold, 'released');
  assert.equal(released.fields['Original hold status'], 'Prepared future scope; preserve trigger.');
  assert.equal(released.fields['Hold release evidence'], 'docs/README.md#tracker');
  assert.equal(released.fields.Readiness, 'ready');
  assert.equal(released.fields.Execution, 'inactive');

  await updateGitHubIssueState({ transport, issueNumber: 500, expectedRecord: record, changes: { closeAs: 'not_planned' } });
  const reopened = await updateGitHubIssueState({ transport, issueNumber: 500, expectedRecord: record, changes: { reopen: true } });
  assert.equal(reopened.issue.state, 'open');
  assert.equal(reopened.fields.Hold, 'released');
  assert.equal(reopened.fields['Hold release evidence'], 'docs/README.md#tracker');

  const crosswalk = crosswalkFor([{ ...record, legacyId: 'future-01', initialReadiness: 'held', initialExecution: 'inactive' }]);
  const refreshed = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk, cwd: process.cwd() });
  assert.equal(refreshed.issueStates[0].hold, 'released');
  assert.equal(refreshed.issueStates[0].readiness, 'ready');
  assert.equal(refreshed.issueStates[0].completion, 'not-closed');
});

test('future hold release requires reviewed accepted local evidence', async () => {
  const { issue, record } = heldFutureFixture();
  const transport = fakeTransport([issue]);
  await assert.rejects(updateGitHubIssueState({
    transport,
    issueNumber: 500,
    expectedRecord: record,
    changes: { releaseHold: true, reviewed: true, accepted: true, evidenceReferences: ['docs/missing.md#trigger'] },
  }), /Hold release requires reviewed, accepted local trigger\/authorization evidence/);
  assert.equal(transport.calls.length, 0);
});

test('field-scoped update preserves human prose and verifies native state and relationships', async () => {
  const issue = promptIssue();
  const transport = fakeTransport([issue]);
  const result = await updateGitHubIssueState({ transport, issueNumber: 181, expectedRecord: promptRecord(), changes: { status: 'done', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] } });
  assert.equal(result.issue.body.startsWith('Human note: please keep this prose.'), true);
  assert.match(result.issue.body, /Migration ID: DOW-PROMPT-181/);
  assert.equal(result.fields['Prompt status'], 'done');
  assert.equal(result.issue.state, 'closed');
  assert.equal(result.issue.stateReason, 'completed');
  assert.equal(transport.calls.length, 1);
  assert.deepEqual(transport.calls[0], {
    issueNumber: 181,
    state: 'closed',
    stateReason: 'completed',
  });
});

test('completed issue reopens with its prior incomplete status', async () => {
  const issue = promptIssue({
    body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: done\nPrevious incomplete status: partial\nCompletion: reviewed-accepted\nEvidence references: ${evidenceReference}\n<!-- DOW-TRACKER-OWNED-END -->\n`,
    state: 'closed',
    state_reason: 'completed',
  });
  const transport = fakeTransport([issue]);
  const result = await updateGitHubIssueState({ transport, issueNumber: 181, changes: { reopen: true } });
  assert.equal(result.fields['Prompt status'], 'partial');
  assert.equal(result.fields.Completion, undefined);
  assert.equal(result.fields['Evidence references'], undefined);
  assert.equal(result.issue.state, 'open');
  assert.equal(result.issue.stateReason, null);
  assert.match(result.issue.body, /Human note: please keep this prose/);
});

test('reopening a completed brief clears completion and evidence state', async () => {
  const issue = {
    id: 6000, number: 600, title: 'Legacy execution brief',
    body: `Human note: preserve this too.\n\nMigration ID: DOW-BRIEF-PC10-TEST\nReadiness: ready-for-agent\nExecution: paused\nSource reference: docs/pc10-tickets/61-pt7.md#pt7\n`,
    state: 'open', state_reason: null,
  };
  const record = {
    legacyId: 'brief-test', migrationId: 'DOW-BRIEF-PC10-TEST', recordKind: 'execution-brief',
    issueId: 6000, issueNumber: 600, sourceReferences: ['docs/pc10-tickets/61-pt7.md#pt7'],
    parentMigrationIds: [], blockedByMigrationIds: [],
  };
  const transport = fakeTransport([issue]);
  await updateGitHubIssueState({
    transport,
    issueNumber: 600,
    expectedRecord: record,
    changes: { closeAs: 'completed', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] },
  });
  const reopened = await updateGitHubIssueState({ transport, issueNumber: 600, expectedRecord: record, changes: { reopen: true } });
  assert.equal(reopened.issue.state, 'open');
  assert.equal(reopened.fields.Completion, undefined);
  assert.equal(reopened.fields['Evidence references'], undefined);
  const refreshed = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk: crosswalkFor([record]) });
  assert.equal(refreshed.issueStates[0].completion, 'not-closed');
  assert.deepEqual(refreshed.issueStates[0].evidenceReferences, []);
});

test('manual incomplete status change preserves the prior reopen status', async () => {
  const issue = promptIssue({
    body: `${promptIssue().body}\n<!-- DOW-TRACKER-OWNED-START -->\nPrompt status: done\nPrevious incomplete status: partial\nCompletion: reviewed-accepted\nEvidence references: ${evidenceReference}\n<!-- DOW-TRACKER-OWNED-END -->\n`,
    state: 'closed',
    state_reason: 'completed',
  });
  const result = await updateGitHubIssueState({ transport: fakeTransport([issue]), issueNumber: 181, changes: { status: 'missing' } });
  assert.equal(result.fields['Prompt status'], 'missing');
  assert.equal(result.fields['Previous incomplete status'], 'partial');
});

test('brief closure requires accepted local evidence and refresh reports completion', async () => {
  const issue = {
    id: 6000,
    number: 600,
    title: 'Legacy execution brief',
    body: `Human note: preserve this too.\n\nMigration ID: DOW-BRIEF-PC10-TEST\nReadiness: ready-for-agent\nExecution: paused\nSource reference: docs/pc10-tickets/61-pt7.md#pt7\n`,
    state: 'open',
    state_reason: null,
  };
  const transport = fakeTransport([issue]);
  await assert.rejects(updateGitHubIssueState({
    transport,
    issueNumber: 600,
    changes: { closeAs: 'completed' },
  }), /reviewed, accepted local evidence references/);
  assert.equal(transport.calls.length, 0);
  const completed = await updateGitHubIssueState({
    transport,
    issueNumber: 600,
    changes: { closeAs: 'completed', reviewed: true, accepted: true, evidenceReferences: [evidenceReference] },
  });
  assert.equal(completed.issue.state, 'closed');
  assert.equal(completed.issue.stateReason, 'completed');
  assert.match(completed.issue.body, /Human note: preserve this too/);

  const refreshed = await readGitHubPromptCatalog({
    sourceBytes,
    transport,
    crosswalk: crosswalkFor([{
      legacyId: 'pc10-test',
      migrationId: 'DOW-BRIEF-PC10-TEST',
      recordKind: 'execution-brief',
      issueId: 6000,
      issueNumber: 600,
      sourceReferences: ['docs/pc10-tickets/61-pt7.md#pt7'],
      parentMigrationIds: [],
      blockedByMigrationIds: [],
    }]),
    cwd: process.cwd(),
  });
  assert.equal(refreshed.issueStates[0].completion, 'reviewed-complete');
  assert.equal(refreshed.catalog.prompts.find(({ id }) => id === '651').status, 'missing');
});

test('invalid completion references fail before any write', async () => {
  const transport = fakeTransport([promptIssue()]);
  await assert.rejects(updateGitHubIssueState({
    transport,
    issueNumber: 181,
    changes: { status: 'done', reviewed: true, accepted: true, evidenceReferences: ['https://example.test#proof'] },
  }), /reviewed, accepted local evidence references/);
  assert.equal(transport.calls.length, 0);
});

test('refresh rejects a missing migrated issue rather than using a stale snapshot', async () => {
  const transport = fakeTransport([]);
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes,
    transport,
    crosswalk: crosswalkFor([promptRecord()]),
  }), /snapshot is incomplete/);
});

test('logical dependency projection includes explicitly retained equivalent edges without pretending they are native', async () => {
  const records = [
    { legacyId: 'brief-1', migrationId: 'DOW-BRIEF-1', recordKind: 'execution-brief', issueId: 6100, issueNumber: 610, sourceReferences: ['docs/pc10-tickets/brief-1.md#one'], parentMigrationIds: [], blockedByMigrationIds: ['DOW-BRIEF-2'], equivalentBlockedByMigrationIds: ['DOW-BRIEF-3'], sourceBlockedByBriefIds: ['brief-2', 'brief-3', 'retained-brief'], historyReferences: ['docs/pc10-tickets/retained.md#retained-brief'] },
    { legacyId: 'brief-2', migrationId: 'DOW-BRIEF-2', recordKind: 'execution-brief', issueId: 6200, issueNumber: 620, sourceReferences: ['docs/pc10-tickets/brief-2.md#two'], parentMigrationIds: [], blockedByMigrationIds: [] },
    { legacyId: 'brief-3', migrationId: 'DOW-BRIEF-3', recordKind: 'execution-brief', issueId: 6300, issueNumber: 630, sourceReferences: ['docs/pc10-tickets/brief-3.md#three'], parentMigrationIds: [], blockedByMigrationIds: [] },
  ];
  const issue = (id, number, marker, reference, sourceBlockers = '') => ({
    id,
    number,
    title: `Brief ${number}`,
    body: `Migration ID: ${marker}\nSource reference: ${reference}\n${sourceBlockers}Readiness: ready\nExecution: inactive\n`,
    state: 'open',
    state_reason: null,
  });
  const transport = fakeTransport([
    issue(6100, 610, 'DOW-BRIEF-1', 'docs/pc10-tickets/brief-1.md#one', 'Blocked-by brief IDs: brief-2, brief-3, retained-brief\nEquivalent blocked-by issue references: DOW-BRIEF-3\n'),
    issue(6200, 620, 'DOW-BRIEF-2', 'docs/pc10-tickets/brief-2.md#two'),
    issue(6300, 630, 'DOW-BRIEF-3', 'docs/pc10-tickets/brief-3.md#three'),
  ], [[6100, { parentIssueIds: [], blockedByIssueIds: [6200] }]]);
  const retained = [{ sourceId: 'retained-brief', sourceReference: 'docs/pc10-tickets/retained.md', disposition: 'retained-acceptance-no-issue' }];
  const result = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk: crosswalkFor(records, retained) });
  const target = result.issueStates.find(({ migrationId }) => migrationId === 'DOW-BRIEF-1');
  assert.deepEqual(target.nativeBlockedByMigrationIds, ['DOW-BRIEF-2']);
  assert.deepEqual(target.blockedByMigrationIds, ['DOW-BRIEF-2', 'DOW-BRIEF-3']);

  const missingEquivalent = fakeTransport([
    issue(6100, 610, 'DOW-BRIEF-1', 'docs/pc10-tickets/brief-1.md#one', 'Blocked-by brief IDs: brief-2, brief-3, retained-brief\n'),
    issue(6200, 620, 'DOW-BRIEF-2', 'docs/pc10-tickets/brief-2.md#two'),
    issue(6300, 630, 'DOW-BRIEF-3', 'docs/pc10-tickets/brief-3.md#three'),
  ], [[6100, { parentIssueIds: [], blockedByIssueIds: [6200] }]]);
  await assert.rejects(readGitHubPromptCatalog({ sourceBytes, transport: missingEquivalent, crosswalk: crosswalkFor(records, retained) }), /Equivalent blocker documentation mismatch/);
});

test('REST adapter uses append-only state comments, body-free state PATCH, and full paging', async () => {
  const requests = [];
  let current = promptIssue();
  let issueComments = Array.from({ length: 101 }, (_, index) => ({
    id: 1000 + index,
    body: `Human comment ${index}`,
    user: { login: 'helpful-contributor' },
  }));
  const pageOne = [current, ...Array.from({ length: 99 }, (_, index) => ({
    id: 2000 + index,
    number: 2000 + index,
    title: `Page one ${index}`,
    body: '',
    state: 'open',
  }))];
  const pageTwo = [{ id: 3000, number: 3000, title: 'Page two', body: '', state: 'open' }];
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('/issues?')) {
      return { ok: true, status: 200, async json() { return String(url).includes('page=2') ? pageTwo : pageOne; } };
    }
    if (String(url).includes('/issues/181/comments?per_page=100&page=')) {
      const page = Number(new URL(String(url)).searchParams.get('page'));
      const rows = issueComments.slice((page - 1) * 100, page * 100);
      return { ok: true, status: 200, async json() { return rows; } };
    }
    if (String(url).endsWith('/issues/181/comments') && options.method === 'POST') {
      const comment = { id: 1101, body: JSON.parse(options.body).body, user: { login: 'emerald-pham' } };
      issueComments = [...issueComments, comment];
      return { ok: true, status: 201, async json() { return comment; } };
    }
    if (String(url).endsWith('/issues/181/parent')) {
      return { ok: false, status: 404, async json() { return {}; } };
    }
    if (String(url).includes('/dependencies/blocked_by')) {
      return { ok: true, status: 200, async json() { return []; } };
    }
    if (String(url).endsWith('/issues/181') && options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      current = { ...current, state: patch.state, state_reason: patch.state_reason };
      return { ok: true, status: 200, async json() { return current; } };
    }
    if (String(url).endsWith('/issues/181')) {
      return { ok: true, status: 200, async json() { return current; } };
    }
    throw new Error(`Unexpected fixture URL ${url}`);
  };
  const transport = createGitHubPromptTrackerTransport({
    owner: 'emerald-pham',
    repo: 'tracker',
    token: 'fixture-token',
    fetchImpl,
    apiBase: 'https://api.example.test',
  });
  const listed = await transport.listIssues();
  assert.equal(listed.length, 101);
  assert.match(requests[0].url, /issues\?state=all&per_page=100&page=1$/);
  assert.match(requests[1].url, /issues\?state=all&per_page=100&page=2$/);
  await transport.getRelationships(current.id);
  await transport.createComment({ issueNumber: 181, body: '<!-- DOW-TRACKER-STATE:v1 -->\n{}\n<!-- /DOW-TRACKER-STATE -->' });
  const patched = await transport.patchIssue({ issueNumber: 181, state: 'closed', stateReason: 'completed' });
  const comments = await transport.listComments(181);
  assert.equal(comments.length, 102);
  assert.equal(comments.at(-1).authorLogin, 'emerald-pham');
  assert.ok(requests.some(({ url }) => url.endsWith('/issues/181/comments?per_page=100&page=2')));
  assert.equal(patched.body, promptIssue().body);
  assert.match(issueComments.at(-1).body, /DOW-TRACKER-STATE:v1/);
  const patchRequest = requests.find(({ options }) => options.method === 'PATCH');
  assert.deepEqual(JSON.parse(patchRequest.options.body), { state: 'closed', state_reason: 'completed' });
  assert.equal(patchRequest.options.headers.Authorization, 'Bearer fixture-token');
});

// Issue-owned definitions (#427): GitHub issue bodies carry the authoritative
// open-work definition; refresh projects them into the saved local snapshots.
const definitionBlock = (contents) => `<!-- DOW-DEFINITION-START -->\n${contents}\n<!-- DOW-DEFINITION-END -->`;
const promptDefinitionBlock = (title, acceptance) => definitionBlock(`### Title\n\n${title}\n\n### Acceptance\n\n${acceptance}`);
const snapshotHeader = (issueNumber) => `<!-- Generated from GitHub issue #${issueNumber}. Edit the issue, then run the prompt-tracker refresh command. -->\n`;

test('refresh projects an issue-owned prompt definition and keeps other catalog fields locked', async () => {
  const issue = promptIssue({ body: `Campaign acceptance record.\n\n${promptDefinitionBlock('Issue-owned Wing title.', 'Issue-owned Wing acceptance.')}\n\n${promptIssue().body}` });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([promptRecord()]),
  });
  const original = sourceCatalog.prompts.find(({ id }) => id === '181');
  const projected = result.catalog.prompts.find(({ id }) => id === '181');
  assert.deepEqual(projected.definition, { title: 'Issue-owned Wing title.', acceptance: 'Issue-owned Wing acceptance.' });
  assert.equal(projected.description, original.description);
  assert.equal(projected.hardPromptPrerequisites, original.hardPromptPrerequisites);
  assert.equal(projected.status, 'missing');
});

test('a prompt issue without a definition block keeps the saved local definition', async () => {
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([promptIssue()]),
    crosswalk: crosswalkFor([promptRecord()]),
  });
  assert.deepEqual(result.catalog.prompts.find(({ id }) => id === '181').definition,
    sourceCatalog.prompts.find(({ id }) => id === '181').definition);
  assert.deepEqual(result.definitionSnapshots, []);
});

test('a malformed prompt definition block fails closed', async () => {
  const issue = promptIssue({ body: `${definitionBlock('### Title\n\nOnly a title.')}\n\n${promptIssue().body}` });
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([promptRecord()]),
  }), /definition block/);
});

test('a tracked issue with a duplicate, reversed or unmatched definition marker fails closed by issue number', async () => {
  const start = '<!-- DOW-DEFINITION-START -->';
  const end = '<!-- DOW-DEFINITION-END -->';
  const valid = definitionBlock('### Title\n\nOne.\n\n### Acceptance\n\nTwo.');
  for (const block of [`${valid}\n\n${valid}`, `${end}\nReversed.\n${start}`, `${start}\nNo end marker.`]) {
    await assert.rejects(readGitHubPromptCatalog({
      sourceBytes,
      transport: fakeTransport([promptIssue({ body: `${block}\n\n${promptIssue().body}` })]),
      crosswalk: crosswalkFor([promptRecord()]),
    }), /^Error: Issue #181 has a malformed definition block$/);
  }
});

test('a stray definition marker in an unrelated public issue does not stop a REST refresh', async () => {
  const listed = [
    { ...promptIssue(), user: { login: 'emerald-pham' } },
    { id: 7000, number: 700, title: 'How do definition blocks work?', body: 'I pasted <!-- DOW-DEFINITION-START --> and nothing happened.', state: 'open', user: { login: 'helpful-contributor' } },
  ];
  const json = (value) => ({ ok: true, status: 200, async json() { return value; } });
  const fetchImpl = async (url) => {
    const { pathname, search } = new URL(String(url));
    if (pathname.endsWith('/issues') && search.includes('state=all')) return json(listed);
    if (pathname.endsWith('/parent')) return { ok: false, status: 404, async json() { return {}; } };
    if (pathname.endsWith('/dependencies/blocked_by') || pathname.endsWith('/comments')) return json([]);
    throw new Error(`Unexpected fixture URL ${url}`);
  };
  const transport = createGitHubPromptTrackerTransport({
    owner: 'emerald-pham',
    repo: 'tracker',
    token: 'fixture-token',
    fetchImpl,
    apiBase: 'https://api.example.test',
  });
  const result = await readGitHubPromptCatalog({ sourceBytes, transport, crosswalk: crosswalkFor([promptRecord()]) });
  assert.equal(result.issueCount, 1);
  assert.deepEqual(result.definitionSnapshots, []);
});

test('definition text cannot override tracker metadata outside the block', async () => {
  const spoof = '# Brief\n\nReadiness: ready\nExecution: active\nSource status: done\nMigration ID: DOW-BRIEF-OTHER';
  const base = heldFutureFixture();
  const { issue, record } = heldFutureFixture({ body: `${definitionBlock(spoof)}\n\n${base.issue.body}` });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([record]),
  });
  const state = result.issueStates.find(({ migrationId }) => migrationId === 'DOW-BRIEF-FUTURE-01');
  assert.equal(state.readiness, 'held');
  assert.equal(state.execution, 'inactive');
});

test('refresh returns a brief Markdown snapshot generated from the issue definition', async () => {
  const base = heldFutureFixture();
  const { issue, record } = heldFutureFixture({ body: `${definitionBlock('# FUTURE1: Example brief\r\n\r\nBody text.\r\n')}\n\n${base.issue.body}` });
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([record]),
  });
  assert.deepEqual(result.definitionSnapshots, [{
    path: 'docs/future-tickets/example.md',
    issueNumber: 500,
    contents: `${snapshotHeader(500)}# FUTURE1: Example brief\n\nBody text.\n`,
  }]);
});

test('brief definitions cannot write outside the ticket directories', async () => {
  const base = heldFutureFixture();
  const { issue, record } = heldFutureFixture({
    body: `${definitionBlock('# Escape')}\n\n${base.issue.body.replace('docs/future-tickets/example.md', 'docs/README.md')}`,
    record: { sourceReferences: ['docs/README.md#future-01'] },
  });
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue]),
    crosswalk: crosswalkFor([record]),
  }), /definition path/);
});

const refinementIssue = (overrides = {}) => ({
  id: 9000,
  number: 900,
  title: 'W1.1: Example refinement',
  body: `${definitionBlock('# W1.1: Example refinement')}\n\nReadiness: ready\nExecution: inactive\n\nSource reference: docs/pc10-tickets/refinements/w1-01.md#w1-01\nRefinement ID: DOW-REF-20261028-W1-01\nPublication: DOW-REF-20261028\n`,
  state: 'open',
  state_reason: null,
  user: { login: 'emerald-pham' },
  ...overrides,
});

test('published refinement issues project their definitions to the mapped snapshot path', async () => {
  const { issue, record } = heldFutureFixture();
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue, refinementIssue()]),
    crosswalk: crosswalkFor([record]),
    refinementPublication: [{ issueNumber: 900, sourcePath: 'docs/pc10-tickets/refinements/w1-01.md' }],
  });
  assert.deepEqual(result.definitionSnapshots, [{
    path: 'docs/pc10-tickets/refinements/w1-01.md',
    issueNumber: 900,
    contents: `${snapshotHeader(900)}# W1.1: Example refinement\n`,
  }]);
});

test('refinement definitions require the owner author and the published path', async () => {
  const { issue, record } = heldFutureFixture();
  const publication = [{ issueNumber: 900, sourcePath: 'docs/pc10-tickets/refinements/w1-01.md' }];
  for (const [refinement, message] of [
    [refinementIssue({ user: { login: 'someone-else' } }), /^Error: Refinement #900 is not an owner-authored issue$/],
    [refinementIssue({ number: 901, id: 9010 }), /^Error: Refinement #900 is missing from the GitHub issue snapshot$/],
    [refinementIssue({ body: refinementIssue().body.replace(/<!-- DOW-DEFINITION-START -->[\s\S]*<!-- DOW-DEFINITION-END -->/, '') }),
      /^Error: Refinement #900 has no definition block$/],
    [refinementIssue({ body: `<!-- DOW-DEFINITION-START -->\n${refinementIssue().body}` }), /^Error: Issue #900 has a malformed definition block$/],
  ]) {
    await assert.rejects(readGitHubPromptCatalog({
      sourceBytes,
      transport: fakeTransport([issue, refinement]),
      crosswalk: crosswalkFor([record]),
      refinementPublication: publication,
    }), message);
  }
  await assert.rejects(readGitHubPromptCatalog({
    sourceBytes,
    transport: fakeTransport([issue, refinementIssue({ body: refinementIssue().body.replace('w1-01.md#', 'w1-02.md#') })]),
    crosswalk: crosswalkFor([record]),
    refinementPublication: publication,
  }), /source reference mismatch/);
});

test('the immutable refinement publication table yields new-child issue paths only', () => {
  const table = [
    '| W1.1 | [#184](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/184) | #74 | [W1.1](../pc10-tickets/refinements/w1-01.md) | New child | None |',
    '| C1.1 | [#82](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/82) | #82 | [C1.1](../pc10-tickets/09-c1.md) | Retained atomic issue | None |',
  ].join('\n');
  assert.deepEqual(tracker.parseRefinementPublication(table), [{ issueNumber: 184, sourcePath: 'docs/pc10-tickets/refinements/w1-01.md' }]);
});

test('definition snapshot check reports stale and missing local files', async () => {
  const cwd = await mkdtemp(resolve(tmpdir(), 'prompt-tracker-definitions-'));
  try {
    await mkdir(resolve(cwd, 'docs/pc10-tickets'), { recursive: true });
    await writeFile(resolve(cwd, 'docs/pc10-tickets/current.md'), 'same\n');
    await writeFile(resolve(cwd, 'docs/pc10-tickets/stale.md'), 'old\n');
    const snapshots = [
      { path: 'docs/pc10-tickets/current.md', issueNumber: 1, contents: 'same\n' },
      { path: 'docs/pc10-tickets/stale.md', issueNumber: 2, contents: 'new\n' },
      { path: 'docs/pc10-tickets/missing.md', issueNumber: 3, contents: 'new\n' },
    ];
    assert.deepEqual(tracker.staleDefinitionSnapshots({ cwd, snapshots }), ['docs/pc10-tickets/stale.md', 'docs/pc10-tickets/missing.md']);
    tracker.writeDefinitionSnapshots({ cwd, snapshots });
    assert.deepEqual(tracker.staleDefinitionSnapshots({ cwd, snapshots }), []);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

const approvedBp1Evidence = {
  direction: '629;651 -> PC10.1 bounded browser-asset privacy repair',
  id: 'E-PC10-1-BP1-20261017',
  language: 'Owner-approved October 17 BP1 repair of the confirmed pre-existing static damage-deck exposure in executable browser assets and source maps. Isolate the four browser parser dependencies for Gorgoneion and Warrior repair drones, Macaw repairs and Voyage movement; exclude diagnostic maps from Hosting and the public deployment artifact while retaining useful diagnostics privately. Preserve current parser/projection validation, legacy/reconnect behavior, audiences and server draw rules. BP1 adds one bounded execution brief to PC10.1, not a prompt or completion credit; the canonical 751-ID endpoint and P629/P651 statuses stay unchanged. No additional billing, credential, security-setting or unrelated work is authorized.',
  source: 'docs/pc10-tickets/62-bp1.md; docs/PRODUCT_MILESTONE_FEEDBACK.md; docs/PRODUCT_MILESTONES.md',
  type: 'planning / owner-approved bounded repair / no closure credit',
};

function makeBp1TrackerFixture(crosswalk, snapshot) {
  const stateByMarker = new Map(snapshot.issueStates.map((row) => [row.migrationId, row]));
  const recordByMarker = new Map(crosswalk.records.map((row) => [row.migrationId, row]));
  const issues = crosswalk.records.map((record) => {
    const state = stateByMarker.get(record.migrationId);
    assert.ok(state, 'fixture contains saved state for ' + record.migrationId);
    const lines = [
      'Human note: deterministic offline fixture.',
      '',
      'Migration ID: ' + record.migrationId,
      'Source reference: ' + record.sourceReferences[0],
    ];
    const fields = {};
    if (record.recordKind === 'prompt-acceptance') {
      lines.push('Source status: ' + record.initialStatus);
      fields['Prompt status'] = state.promptStatus;
    } else {
      if (record.recordKind === 'held-future-brief') {
        lines.push('Source status: ' + record.originalHoldStatus);
        fields['Original hold status'] = record.originalHoldStatus;
      }
      lines.push('Readiness: ' + state.readiness);
      lines.push('Execution: ' + state.execution);
      if (state.hold !== null) lines.push('Hold: ' + state.hold);
      const blockerIds = record.sourceBlockedByBriefIds
        ?? [...(record.blockedByMigrationIds ?? []), ...(record.equivalentBlockedByMigrationIds ?? [])]
          .map((marker) => recordByMarker.get(marker).legacyId);
      lines.push('Blocked-by brief IDs: ' + (blockerIds.length ? blockerIds.join(', ') : 'none'));
      if ((record.equivalentBlockedByMigrationIds ?? []).length) {
        lines.push('Equivalent blocked-by issue references: ' + record.equivalentBlockedByMigrationIds.join(', '));
      }
    }
    if (state.completion === 'reviewed-complete') {
      fields.Completion = 'reviewed-accepted';
      fields['Evidence references'] = state.evidenceReferences.join(', ');
    }
    if (Object.keys(fields).length) {
      lines.push('<!-- DOW-TRACKER-OWNED-START -->');
      for (const [key, value] of Object.entries(fields)) lines.push(key + ': ' + value);
      lines.push('<!-- DOW-TRACKER-OWNED-END -->');
    }
    return {
      id: record.issueId,
      number: record.issueNumber,
      title: record.migrationId,
      body: lines.join('\n') + '\n',
      state: state.state,
      state_reason: state.stateReason,
    };
  });
  const relations = Object.fromEntries(crosswalk.records.map((record) => [
    String(record.issueNumber),
    {
      parentIssueIds: (record.parentMigrationIds ?? []).map((marker) => recordByMarker.get(marker).issueId),
      blockedByIssueIds: (record.blockedByMigrationIds ?? []).map((marker) => recordByMarker.get(marker).issueId),
    },
  ]));
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const transport = {
    async listIssues() { return issues; },
    async getRelationships(issueId) {
      const issue = byId.get(issueId);
      assert.ok(issue, 'fixture contains issue ID ' + issueId);
      return relations[String(issue.number)];
    },
    async listComments() { return []; },
  };
  return { issues, relations, transport };
}

/** Owner-authored refinement issues whose definition blocks reproduce the saved snapshot files. */
async function savedRefinementIssues() {
  const table = await readFile(resolve(process.cwd(), 'docs/tracker/EXECUTION_REFINEMENTS_20261028.md'), 'utf8');
  return Promise.all(tracker.parseRefinementPublication(table).map(async ({ issueNumber, sourcePath }) => {
    const saved = await readFile(resolve(process.cwd(), sourcePath), 'utf8');
    const header = snapshotHeader(issueNumber);
    assert.ok(saved.startsWith(header), sourcePath + ' carries its generated header');
    return {
      id: 1_000_000 + issueNumber,
      number: issueNumber,
      title: 'Refinement #' + issueNumber,
      body: definitionBlock(saved.slice(header.length, -1)) + '\n\nSource reference: ' + sourcePath + '\n',
      state: 'open',
      state_reason: null,
      user: { login: 'emerald-pham' },
    };
  }));
}

const bp1CliPreload = String.raw`
import { appendFileSync, readFileSync } from 'node:fs';
const logPath = process.env.BP1_FETCH_LOG;
const fixturePath = process.env.BP1_FIXTURE_DATA;
if (!logPath || !fixturePath) throw new Error('BP1 fetch log and fixture data are required');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const byNumber = new Map(fixture.issues.map((issue) => [issue.number, issue]));
const byId = new Map(fixture.issues.map((issue) => [issue.id, issue]));
const reply = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json' },
});
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = init.method ?? 'GET';
  appendFileSync(logPath, method + ' ' + url.pathname + url.search + '\n');
  if (url.origin !== 'https://api.github.com') throw new Error('Blocked unexpected network origin');
  if (method !== 'GET') throw new Error('Blocked GitHub write in reproduction fixture');
  if (url.pathname.endsWith('/issues')) {
    const page = Number(url.searchParams.get('page') ?? '1');
    const start = (page - 1) * 100;
    return reply(fixture.issues.slice(start, start + 100));
  }
  const parentMatch = url.pathname.match(/\/issues\/(\d+)\/parent$/);
  if (parentMatch) {
    const issue = byNumber.get(Number(parentMatch[1]));
    if (!issue) return reply({}, 404);
    const parentId = fixture.relations[String(issue.number)]?.parentIssueIds?.[0];
    return parentId ? reply(byId.get(parentId)) : reply({}, 404);
  }
  const blockedMatch = url.pathname.match(/\/issues\/(\d+)\/dependencies\/blocked_by$/);
  if (blockedMatch) {
    const issue = byNumber.get(Number(blockedMatch[1]));
    if (!issue) return reply({}, 404);
    const blockedIds = fixture.relations[String(issue.number)]?.blockedByIssueIds ?? [];
    return reply(blockedIds.map((id) => byId.get(id)));
  }
  if (/\/issues\/\d+\/comments$/.test(url.pathname)) return reply([]);
  throw new Error('Blocked unrecognized GitHub path: ' + url.pathname + url.search);
};
`;

test('approved BP1 historical evidence round-trips through the exported reader unchanged', async () => {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const savedTrackerSnapshot = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-snapshot.json'), 'utf8'));
  const fixture = makeBp1TrackerFixture(crosswalk, savedTrackerSnapshot);
  const result = await readGitHubPromptCatalog({
    sourceBytes,
    transport: fixture.transport,
    crosswalk,
    cwd: process.cwd(),
  });

  assert.equal(result.issueCount, 148);
  assert.deepEqual(result.catalog.evidence.find(({ id }) => id === approvedBp1Evidence.id), approvedBp1Evidence);
  assert.equal(result.catalog.prompts.find(({ id }) => id === '629').evidenceIds,
    'E-AUDIT-629;E-CHECKPOINT-RECORDING-AUDIT-20260928;E-PC10-TICKETS-629;E-PC10-1-BP1-20261017');
  assert.equal(result.catalog.prompts.find(({ id }) => id === '651').evidenceIds,
    'E-AUDIT-651;E-PC10-TICKETS-651;E-PC10-RETRO-TICKETS-651;E-PC10-1-BP1-20261017');
  assert.equal(result.catalog.prompts.find(({ id }) => id === '629').status, 'partial');
  assert.equal(result.catalog.prompts.find(({ id }) => id === '651').status, 'missing');
  assert.deepEqual(result.issueStates, savedTrackerSnapshot.issueStates);
  assert.equal(result.trackerSnapshot.originSourceSha256,
    '8536b573f44cde0e480b12cf427c3bb5668f33d6564f393572964f1679086f3f');
});
test('normal refresh check accepts BP1 history with complete read-only GitHub transport', async () => {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const savedTrackerSnapshot = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-snapshot.json'), 'utf8'));
  const fixture = makeBp1TrackerFixture(crosswalk, savedTrackerSnapshot);
  const candidateSnapshot = {
    ...savedTrackerSnapshot,
    catalogSha256: createHash('sha256').update(stableCatalogJson(sourceCatalog)).digest('hex'),
  };
  const cwd = await mkdtemp(resolve(tmpdir(), 'bp1-tracker-cli-'));
  try {
    const bin = resolve(cwd, 'bin');
    await mkdir(bin, { recursive: true });
    const fixturePath = resolve(cwd, 'transport.json');
    const snapshotPath = resolve(cwd, 'candidate-snapshot.json');
    const preloadPath = resolve(cwd, 'preload.mjs');
    const fetchLogPath = resolve(cwd, 'fetch.log');
    const refinements = await savedRefinementIssues();
    assert.equal(refinements.length, 237);
    await writeFile(fixturePath, JSON.stringify({ issues: [...fixture.issues, ...refinements], relations: fixture.relations }));
    await writeFile(snapshotPath, JSON.stringify(candidateSnapshot));
    await writeFile(preloadPath, bp1CliPreload);
    await writeFile(fetchLogPath, '');
    await writeFile(resolve(bin, 'gh'), '#!/bin/sh\n[ "$1" = "auth" ] && [ "$2" = "token" ] && printf "fixture-token\\n"\n', { mode: 0o755 });

    const runCheck = () => spawnSync('npm', [
      'run', 'prompt-tracker', '--', 'refresh', '--check', '--snapshot', snapshotPath,
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: bin + ':' + (process.env.PATH ?? ''),
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + preloadPath].filter(Boolean).join(' '),
        BP1_FIXTURE_DATA: fixturePath,
        BP1_FETCH_LOG: fetchLogPath,
      },
    });
    const result = runCheck();
    const calls = (await readFile(fetchLogPath, 'utf8')).split(/\r?\n/).filter(Boolean);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const savedCatalogSha256 = createHash('sha256').update(await readFile(resolve(process.cwd(), 'docs/implementation-prompts.json'))).digest('hex');
    assert.ok(result.stdout.includes(`Tracker snapshot is current (148 issues; source ${savedCatalogSha256.slice(0, 12)}).`), result.stdout);
    assert.ok(calls.some((call) => call.includes('/issues?state=all&per_page=100&page=1')));
    assert.ok(calls.some((call) => call.includes('/issues/26/comments?per_page=100&page=1')));
    assert.ok(calls.every((call) => call.startsWith('GET /')));
    assert.equal(calls.filter((call) => call.includes('/issues?state=all')).length, 4);
    assert.equal(calls.length, 448);
    assert.equal(calls.filter((call) => /\/issues\/\d+\/parent$/.test(call)).length, 148);
    assert.equal(calls.filter((call) => /\/issues\/\d+\/dependencies\/blocked_by(?:\?|$)/.test(call)).length, 148);
    assert.equal(calls.filter((call) => /\/issues\/\d+\/comments\?/.test(call)).length, 148);

    const [edited, ...unchanged] = refinements;
    const editedPath = edited.body.match(/^Source reference: (.+)$/m)[1];
    const editedIssue = { ...edited, body: edited.body.replace('<!-- DOW-DEFINITION-END -->', 'Edited on GitHub.\n<!-- DOW-DEFINITION-END -->') };
    await writeFile(fixturePath, JSON.stringify({ issues: [...fixture.issues, editedIssue, ...unchanged], relations: fixture.relations }));
    const stale = runCheck();
    assert.equal(stale.status, 1, stale.stdout + stale.stderr);
    assert.match(stale.stdout + stale.stderr, new RegExp('Saved definition snapshots are stale \\(' + editedPath + '\\)'));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

async function readBeforeTrackerTransport(source, crosswalk) {
  return readGitHubPromptCatalog({
    sourceBytes: Buffer.from(stableCatalogJson(source)),
    transport: {
      async listIssues() { throw new Error('Unexpected tracker transport read'); },
      async getRelationships() { throw new Error('Unexpected tracker relationship read'); },
    },
    crosswalk,
    cwd: process.cwd(),
  });
}

test('BP1 compatibility does not admit changed or unapproved evidence wording', async () => {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const altered = structuredClone(sourceCatalog);
  const bp1 = altered.evidence.find(({ id }) => id === approvedBp1Evidence.id);
  bp1.language += ' An extra unreviewed promise.';

  await assert.rejects(readBeforeTrackerTransport(altered, crosswalk),
    /Catalog changes outside source-reviewed definitions/);
});

test('catalog validation still rejects malformed BP1 evidence before tracker access', async () => {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const malformed = structuredClone(sourceCatalog);
  delete malformed.evidence.find(({ id }) => id === approvedBp1Evidence.id).language;

  await assert.rejects(readBeforeTrackerTransport(malformed, crosswalk),
    /dependency evidence E-PC10-1-BP1-20261017 has empty language/);
});

test('BP1 compatibility does not admit evidence under another source identity', async () => {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  crosswalk.sourceStructureSha256 = '0'.repeat(64);

  await assert.rejects(readBeforeTrackerTransport(sourceCatalog, crosswalk),
    /Catalog changes outside source-reviewed definitions/);
});

test('BP1 compatibility rejects a missing evidence row or either required history link', async () => {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const withoutRow = structuredClone(sourceCatalog);
  withoutRow.evidence = withoutRow.evidence.filter(({ id }) => id !== approvedBp1Evidence.id);
  await assert.rejects(readBeforeTrackerTransport(withoutRow, crosswalk),
    /references unknown dependency evidence E-PC10-1-BP1-20261017/);

  for (const promptId of ['629', '651']) {
    const withoutLink = structuredClone(sourceCatalog);
    const prompt = withoutLink.prompts.find(({ id }) => id === promptId);
    prompt.evidenceIds = prompt.evidenceIds
      .split(';')
      .filter((id) => id !== approvedBp1Evidence.id)
      .join(';');
    await assert.rejects(readBeforeTrackerTransport(withoutLink, crosswalk),
      /Catalog changes outside source-reviewed definitions/);
  }
});

/** A stateful GitHub REST double for CLI runs: writes persist to the fixture file between processes. */
const writableTrackerPreload = String.raw`
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const logPath = process.env.TRACKER_FETCH_LOG;
const fixturePath = process.env.TRACKER_FIXTURE_DATA;
if (!logPath || !fixturePath) throw new Error('Tracker fetch log and fixture data are required');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
fixture.comments ??= {};
const byNumber = new Map(fixture.issues.map((issue) => [issue.number, issue]));
const byId = new Map(fixture.issues.map((issue) => [issue.id, issue]));
const save = () => writeFileSync(fixturePath, JSON.stringify(fixture));
const reply = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json' },
});
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = init.method ?? 'GET';
  appendFileSync(logPath, method + ' ' + url.pathname + url.search + '\n');
  if (url.origin !== 'https://api.github.com') throw new Error('Blocked unexpected network origin');
  const page = Number(url.searchParams.get('page') ?? '1');
  if (url.pathname.endsWith('/issues') && method === 'GET') {
    return reply(fixture.issues.slice((page - 1) * 100, page * 100));
  }
  const issueMatch = url.pathname.match(/\/issues\/(\d+)$/);
  if (issueMatch) {
    const issue = byNumber.get(Number(issueMatch[1]));
    if (!issue) return reply({}, 404);
    if (method === 'PATCH') {
      const patch = JSON.parse(init.body);
      issue.state = patch.state;
      issue.state_reason = patch.state_reason;
      save();
    } else if (method !== 'GET') throw new Error('Blocked unexpected issue write');
    return reply(issue);
  }
  const parentMatch = url.pathname.match(/\/issues\/(\d+)\/parent$/);
  if (parentMatch) {
    const issue = byNumber.get(Number(parentMatch[1]));
    const parentId = issue && fixture.relations[String(issue.number)]?.parentIssueIds?.[0];
    return parentId ? reply(byId.get(parentId)) : reply({}, 404);
  }
  const blockedMatch = url.pathname.match(/\/issues\/(\d+)\/dependencies\/blocked_by$/);
  if (blockedMatch) {
    const blockedIds = fixture.relations[blockedMatch[1]]?.blockedByIssueIds ?? [];
    return reply(blockedIds.map((id) => byId.get(id)));
  }
  const commentsMatch = url.pathname.match(/\/issues\/(\d+)\/comments$/);
  if (commentsMatch) {
    const rows = fixture.comments[commentsMatch[1]] ?? [];
    if (method === 'POST') {
      const comment = {
        id: 9_000_000 + Object.values(fixture.comments).flat().length,
        body: JSON.parse(init.body).body,
        created_at: new Date().toISOString(),
        user: { login: 'emerald-pham' },
      };
      fixture.comments[commentsMatch[1]] = [...rows, comment];
      save();
      return reply(comment, 201);
    }
    return reply(rows.slice((page - 1) * 100, page * 100));
  }
  throw new Error('Blocked unrecognized GitHub path: ' + method + ' ' + url.pathname + url.search);
};
`;

/** Run the real tracker CLI in a disposable copy of docs/ against the stateful GitHub double. */
async function withTrackerCli(run) {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const savedTrackerSnapshot = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-snapshot.json'), 'utf8'));
  const fixture = makeBp1TrackerFixture(crosswalk, savedTrackerSnapshot);
  const refinements = await savedRefinementIssues();
  const cwd = await mkdtemp(resolve(tmpdir(), 'prompt-tracker-update-cli-'));
  try {
    await cp(resolve(process.cwd(), 'docs'), resolve(cwd, 'docs'), { recursive: true });
    const bin = resolve(cwd, 'bin');
    await mkdir(bin, { recursive: true });
    const fixturePath = resolve(cwd, 'transport.json');
    const preloadPath = resolve(cwd, 'preload.mjs');
    const fetchLogPath = resolve(cwd, 'fetch.log');
    await writeFile(fixturePath, JSON.stringify({ issues: [...fixture.issues, ...refinements], relations: fixture.relations, comments: {} }));
    await writeFile(preloadPath, writableTrackerPreload);
    await writeFile(resolve(bin, 'gh'), '#!/bin/sh\n[ "$1" = "auth" ] && [ "$2" = "token" ] && printf "fixture-token\\n"\n', { mode: 0o755 });
    const scriptPath = resolve(process.cwd(), 'scripts/github-prompt-tracker.mjs');
    const cli = async (...args) => {
      await writeFile(fetchLogPath, '');
      const result = spawnSync(process.execPath, [scriptPath, ...args], {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: bin + ':' + (process.env.PATH ?? ''),
          NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + preloadPath].filter(Boolean).join(' '),
          TRACKER_FIXTURE_DATA: fixturePath,
          TRACKER_FETCH_LOG: fetchLogPath,
        },
      });
      const calls = (await readFile(fetchLogPath, 'utf8')).split(/\r?\n/).filter(Boolean);
      return { ...result, output: result.stdout + result.stderr, calls };
    };
    const github = async () => JSON.parse(await readFile(fixturePath, 'utf8'));
    await run({ cli, github, cwd });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const FULL_TRACKER_READ_REQUESTS = 448;

test('one update closes several briefs with their own evidence and refreshes the snapshot once', async () => {
  await withTrackerCli(async ({ cli, github }) => {
    const evidence = {
      91: 'docs/PC10_4_EXECUTION_RECORD.md#acceptance-matrix',
      92: 'docs/README.md#tracker',
      93: 'docs/agents/issue-tracker.md#normal-commands',
      94: 'docs/PC10_4_EXECUTION_RECORD.md#residual-notes-not-gaps',
    };
    const result = await cli('update', '--issue', '91,92,93,94', '--close-as', 'completed', '--reviewed', '--accepted',
      ...Object.entries(evidence).flatMap(([number, reference]) => ['--evidence', `${number}=${reference}`]));
    assert.equal(result.status, 0, result.output);
    assert.match(result.stdout, /Updated 4 issues \(#91, #92, #93, #94\) with verified GitHub readback/);

    const after = await github();
    for (const [number, reference] of Object.entries(evidence)) {
      const issue = after.issues.find((row) => row.number === Number(number));
      assert.deepEqual([issue.state, issue.state_reason], ['closed', 'completed'], `#${number} is closed as completed`);
      const comments = after.comments[number] ?? [];
      assert.equal(comments.length, 1, `#${number} has one tracker-state comment`);
      const state = JSON.parse(comments[0].body.split('\n')[1]);
      assert.deepEqual(state.set, { Completion: 'reviewed-accepted', 'Evidence references': reference });
    }

    assert.equal(result.calls.filter((call) => call.startsWith('GET /') && call.includes('/issues?state=all&per_page=100&page=1')).length, 2,
      'the full issue list is read once before and once after the batch');
    assert.equal(result.calls.filter((call) => /\/issues\/\d+\/comments\?/.test(call) && call.startsWith('GET')).length, 148 * 2 + 4 * 3);
    assert.ok(result.calls.length <= 2 * FULL_TRACKER_READ_REQUESTS + 15 * 4,
      `four issues cost ${result.calls.length} requests, within two full reads plus a small per-issue budget`);

    const check = await cli('refresh', '--check');
    assert.equal(check.status, 0, check.output);
    assert.match(check.stdout, /Tracker snapshot is current \(148 issues;/);
  });
});

test('a multi-issue update rejects missing or invalid evidence for any listed issue before writing', async () => {
  await withTrackerCli(async ({ cli, github }) => {
    const close = ['update', '--issue', '91,92', '--close-as', 'completed', '--reviewed', '--accepted'];
    for (const [evidence, message] of [
      [['--evidence', '91=docs/README.md#tracker'], /Per-issue --evidence is missing for #92/],
      [['--evidence', '91=docs/README.md#tracker', '--evidence', '92=docs/no-such-report.md#result'], /Evidence for #92 must be reviewed, accepted local references/],
      [['--evidence', '91=docs/README.md#tracker', '--evidence', '93=docs/README.md#tracker'], /--evidence names #93, which is not a listed --issue/],
      [['--evidence', 'docs/README.md#tracker', '--evidence', '92=docs/README.md#tracker'], /Do not mix shared --evidence with per-issue/],
    ]) {
      const result = await cli(...close, ...evidence);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, message);
      assert.deepEqual(result.calls.filter((call) => !call.startsWith('GET ')), [], 'no GitHub write happens');
    }
    const after = await github();
    assert.deepEqual(after.issues.filter(({ number }) => [91, 92].includes(number)).map(({ state }) => state), ['open', 'open']);
    assert.deepEqual(after.comments, {});
  });
});

test('one shared evidence reference applies to every listed issue', async () => {
  await withTrackerCli(async ({ cli, github }) => {
    const result = await cli('update', '--issue', '91', '--issue', '92', '--close-as', 'completed', '--reviewed', '--accepted',
      '--evidence', 'docs/PC10_4_EXECUTION_RECORD.md#acceptance-matrix');
    assert.equal(result.status, 0, result.output);
    const after = await github();
    for (const number of ['91', '92']) {
      const state = JSON.parse(after.comments[number][0].body.split('\n')[1]);
      assert.equal(state.set['Evidence references'], 'docs/PC10_4_EXECUTION_RECORD.md#acceptance-matrix');
    }
  });
});

test('a batch that fails part-way keeps the landed updates, refreshes the snapshot and names where it stopped', async () => {
  await withTrackerCli(async ({ cli, github }) => {
    const result = await cli('update', '--issue', '91,26,92', '--close-as', 'completed', '--reviewed', '--accepted',
      '--evidence', 'docs/README.md#tracker');
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Updated #91 and refreshed the snapshot, then stopped at #26 \(later issues were not attempted\): Prompt completion requires a reviewed status update/);
    const after = await github();
    const states = Object.fromEntries(after.issues.filter(({ number }) => [91, 92, 26].includes(number)).map(({ number, state }) => [number, state]));
    assert.deepEqual(states, { 26: 'open', 91: 'closed', 92: 'open' });
    assert.deepEqual(Object.keys(after.comments), ['91']);

    const check = await cli('refresh', '--check');
    assert.equal(check.status, 0, check.output);
  });
});

test('a single-issue readiness update ignores a stray --evidence, as before multi-issue updates', async () => {
  await withTrackerCli(async ({ cli, github }) => {
    const result = await cli('update', '--issue', '91', '--readiness', 'blocked', '--evidence', 'docs/no-such-report.md#result');
    assert.equal(result.status, 0, result.output);
    assert.match(result.stdout, /Updated DOW-BRIEF-16-R1 with verified GitHub readback/);
    const after = await github();
    assert.equal(after.issues.find(({ number }) => number === 91).state, 'open');
    const state = JSON.parse(after.comments['91'][0].body.split('\n')[1]);
    assert.deepEqual(state.set, { Readiness: 'blocked' });
  });
});

const TRACKER_CLOCK = '2026-11-22T12:00:00.000Z';
const SNAPSHOT_SET_PATHS = [
  'docs/implementation-prompts.json',
  'docs/tracker/github-snapshot.json',
  'docs/IMPLEMENTATION_PLAN.md',
  'docs/IMPLEMENTATION_PROGRESS.md',
  'docs/IMPLEMENTATION_PROMPT_DEPENDENCIES.md',
];

/**
 * Run tracker commands in-process in a disposable copy of docs/ against the in-memory GitHub fake,
 * loaded with issues that reproduce the saved tracker state. `editIssues` changes that GitHub state first.
 */
async function withTrackerCommands(run, { editIssues = (issues) => issues, initialComments = [] } = {}) {
  const crosswalk = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-crosswalk.json'), 'utf8'));
  const savedTrackerSnapshot = JSON.parse(await readFile(resolve(process.cwd(), 'docs/tracker/github-snapshot.json'), 'utf8'));
  const fixture = makeBp1TrackerFixture(crosswalk, savedTrackerSnapshot);
  const refinements = await savedRefinementIssues();
  const issues = editIssues([...fixture.issues, ...refinements]);
  const transport = fakeTransport(issues, fixture.issues.map(({ id, number }) => [id, fixture.relations[String(number)]]), { initialComments });
  const cwd = await mkdtemp(resolve(tmpdir(), 'prompt-tracker-commands-'));
  try {
    await cp(resolve(process.cwd(), 'docs'), resolve(cwd, 'docs'), { recursive: true });
    const command = (name, options = {}) => tracker.runTrackerCommand({
      command: name,
      options,
      transport,
      cwd,
      now: () => new Date(TRACKER_CLOCK),
    });
    const read = (path) => readFile(resolve(cwd, path), 'utf8');
    const saved = async (paths = SNAPSHOT_SET_PATHS) => Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await read(path)])));
    await run({ command, read, saved, transport, cwd });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/** Give one issue a new definition block, as an owner edit on GitHub would. */
const withDefinition = (issues, number, definition) => issues.map((issue) => {
  if (issue.number !== number) return issue;
  const body = issue.body.includes('<!-- DOW-DEFINITION-START -->')
    ? issue.body.replace(/<!-- DOW-DEFINITION-START -->[\s\S]*<!-- DOW-DEFINITION-END -->/, definitionBlock(definition))
    : `${definitionBlock(definition)}\n\n${issue.body}`;
  return { ...issue, body };
});
const firstRefinementNumber = (issues) => issues.find(({ title }) => title.startsWith('Refinement #')).number;
const editedPromptDefinition = '### Title\n\nCreate the Wing Commander workspace on GitHub.\n\n### Acceptance\n\nEdited acceptance.';

test('refresh writes the catalog, tracker-state and definition snapshots and the generated views from one readback', async () => {
  let refinementNumber;
  await withTrackerCommands(async ({ command, read, saved }) => {
    const before = await saved();
    const result = await command('refresh');
    assert.match(result.message, /^Refreshed 148 GitHub issues, \d+ definition snapshots and generated catalog views\.$/);

    const catalogSource = await read('docs/implementation-prompts.json');
    assert.equal(loadPromptCatalog({ source: catalogSource }).prompts.find(({ id }) => id === '181').definition.title,
      'Create the Wing Commander workspace on GitHub.');
    const trackerSnapshot = JSON.parse(await read('docs/tracker/github-snapshot.json'));
    assert.equal(trackerSnapshot.generatedAt, TRACKER_CLOCK);
    assert.equal(trackerSnapshot.catalogSha256, createHash('sha256').update(catalogSource).digest('hex'));
    assert.match(await read('docs/IMPLEMENTATION_PLAN.md'),
      /^- \*\*Prompt 181 — \[[^\]]+\] Create the Wing Commander workspace on GitHub\.\*\* Acceptance: Edited acceptance\.$/m);
    const after = await saved();
    for (const path of ['docs/implementation-prompts.json', 'docs/tracker/github-snapshot.json', 'docs/IMPLEMENTATION_PLAN.md']) {
      assert.notEqual(after[path], before[path], `${path} is rewritten from the GitHub readback`);
    }

    const publication = tracker.parseRefinementPublication(await read('docs/tracker/EXECUTION_REFINEMENTS_20261028.md'));
    const { sourcePath } = publication.find(({ issueNumber }) => issueNumber === refinementNumber);
    assert.equal(await read(sourcePath), `${snapshotHeader(refinementNumber)}Edited on GitHub.\n`);
  }, {
    editIssues: (issues) => {
      refinementNumber = firstRefinementNumber(issues);
      return withDefinition(withDefinition(issues, 26, editedPromptDefinition), refinementNumber, 'Edited on GitHub.');
    },
  });
});

test('refresh --check passes on clean snapshots and writes nothing', async () => {
  await withTrackerCommands(async ({ command, read, saved }) => {
    const before = await saved();
    const catalogSha256 = createHash('sha256').update(await read('docs/implementation-prompts.json')).digest('hex');
    const result = await command('refresh', { check: true });
    assert.equal(result.message, `Tracker snapshot is current (148 issues; source ${catalogSha256.slice(0, 12)}).`);
    assert.deepEqual(await saved(), before);
  });
});

test('refresh --check names each kind of drift and writes nothing', async () => {
  const drifts = [
    [(issues) => withDefinition(issues, 26, editedPromptDefinition), () => /Saved GitHub catalog snapshot is stale; run refresh/],
    [(issues) => issues.map((issue) => issue.number === 91 ? { ...issue, body: issue.body.replace(/^Readiness: .*$/m, 'Readiness: blocked') } : issue),
      () => /Saved GitHub tracker-state snapshot is stale; run refresh/],
    [(issues) => withDefinition(issues, firstRefinementNumber(issues), 'Edited on GitHub.'),
      () => /Saved definition snapshots are stale \(docs\/pc10-tickets\/[^,)]+\.md\); run refresh/],
  ];
  for (const [editIssues, message] of drifts) {
    await withTrackerCommands(async ({ command, saved }) => {
      const before = await saved();
      await assert.rejects(command('refresh', { check: true }), message());
      assert.deepEqual(await saved(), before);
    }, { editIssues });
  }
});

test('update writes the same snapshot set a refresh of the same GitHub state writes', async () => {
  await withTrackerCommands(async ({ command, read, saved, transport }) => {
    const result = await command('update', { issue: ['91'], readiness: 'blocked' });
    assert.equal(result.message, 'Updated DOW-BRIEF-16-R1 with verified GitHub readback.');
    const comments = await transport.listComments(91);
    assert.equal(comments.length, 1);
    const trackerSnapshot = JSON.parse(await read('docs/tracker/github-snapshot.json'));
    assert.equal(trackerSnapshot.generatedAt, TRACKER_CLOCK);
    assert.equal(trackerSnapshot.issueStates.find(({ migrationId }) => migrationId === 'DOW-BRIEF-16-R1').readiness, 'blocked');

    const afterUpdate = await saved();
    await command('refresh');
    assert.deepEqual(await saved(), afterUpdate);
    await command('refresh', { check: true });
  });
});

test('a malformed owner-authored state comment stops refresh and update before they write', async () => {
  const initialComments = [[91, [{ id: 1, body: '<!-- DOW-TRACKER-STATE:v1 -->\n{broken', authorLogin: 'emerald-pham' }]]];
  await withTrackerCommands(async ({ command, saved, transport }) => {
    const before = await saved();
    await assert.rejects(command('refresh'), /tracker-owned state comment is malformed/);
    await assert.rejects(command('update', { issue: ['91'], readiness: 'blocked' }), /tracker-owned state comment is malformed/);
    assert.deepEqual(await saved(), before);
    assert.deepEqual(transport.calls, []);
    assert.equal((await transport.listComments(91)).length, 1);
  }, { initialComments });
});

test('an update whose evidence path is missing fails before any GitHub write', async () => {
  await withTrackerCommands(async ({ command, saved, transport }) => {
    const before = await saved();
    await assert.rejects(command('update', {
      issue: ['91'], 'close-as': 'completed', reviewed: true, accepted: true, evidence: ['docs/no-such-report.md#result'],
    }), /Evidence for #91 must be reviewed, accepted local references/);
    assert.deepEqual(await saved(), before);
    assert.deepEqual(transport.calls, []);
    assert.deepEqual(await transport.listComments(91), []);
  });
});

test('the CLI wires refresh to the gh-backed transport and fails closed without gh authentication', async () => {
  const bin = await mkdtemp(resolve(tmpdir(), 'prompt-tracker-gh-'));
  try {
    await writeFile(resolve(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const result = spawnSync(process.execPath, ['scripts/github-prompt-tracker.mjs', 'refresh', '--check'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, PATH: bin + ':' + (process.env.PATH ?? ''), GH_TOKEN: '', GITHUB_TOKEN: '' },
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stderr.trim(), 'GitHub CLI authentication is unavailable; run gh auth login and retry');
  } finally {
    await rm(bin, { recursive: true, force: true });
  }
});
