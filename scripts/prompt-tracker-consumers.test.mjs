import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { generatePromptViews } from './generate-prompt-views.mjs';
import { loadPromptCatalog, stableCatalogJson } from './prompt-catalog.mjs';

test('generated views use one tracker-resolved catalog snapshot', async () => {
  const cwd = await mkdtemp(resolve(tmpdir(), 'prompt-tracker-consumer-'));
  try {
    await mkdir(resolve(cwd, 'docs'), { recursive: true });
    for (const path of [
      'docs/IMPLEMENTATION_PLAN.md',
      'docs/IMPLEMENTATION_PROGRESS.md',
      'docs/IMPLEMENTATION_PROMPT_DEPENDENCIES.md',
      'docs/IMPLEMENTATION_MILESTONES.md',
    ]) {
      const source = await readFile(resolve(process.cwd(), path), 'utf8');
      await writeFile(resolve(cwd, path), source);
    }

    const sourceCatalog = loadPromptCatalog();
    const catalog = structuredClone(sourceCatalog);
    // Any still-missing prompt will do, so a closeout of one never breaks this test.
    const prompt = catalog.prompts.find(({ status }) => status === 'missing');
    assert.ok(prompt, 'the saved catalog has a missing prompt to move');
    prompt.status = 'partial';
    const count = (status) => sourceCatalog.prompts.filter((row) => row.status === status).length;
    await writeFile(resolve(cwd, 'docs/implementation-prompts.json'), stableCatalogJson(sourceCatalog));

    await generatePromptViews({ cwd, catalog });

    const progress = await readFile(resolve(cwd, 'docs/IMPLEMENTATION_PROGRESS.md'), 'utf8');
    const plan = await readFile(resolve(cwd, 'docs/IMPLEMENTATION_PLAN.md'), 'utf8');
    const dependencies = await readFile(resolve(cwd, 'docs/IMPLEMENTATION_PROMPT_DEPENDENCIES.md'), 'utf8');
    // The views count the passed catalog, so the moved prompt shifts one from missing to partial.
    assert.ok(progress.includes(`${count('done')} done · ${count('partial') + 1} partial · ${count('missing') - 1} missing`), progress.slice(0, 400));
    assert.match(progress, new RegExp(`^\\| ${prompt.id} \\| partial \\|`, 'm'));
    assert.match(plan, new RegExp(`^- \\[ \\] Prompt ${prompt.id}$`, 'm'));
    assert.match(dependencies, new RegExp(`^\\| ${prompt.id} \\|[^\\n]*\\| partial \\|`, 'm'));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
