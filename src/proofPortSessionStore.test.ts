// @vitest-environment node
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { TURN_ONE_TEAM_PHASE_DURATION_MS, startTurnPhase } from '../functions/src/turnZero';

const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url));
const STORE_MODULE = pathToFileURL(join(SCRIPTS, 'proof-port-session-store.mjs')).href;
const MAINTENANCE_BUNDLE = pathToFileURL(join(SCRIPTS, 'pc10-base-maintenance-readiness.proof-bundle.mjs')).href;

type SessionStoreStub = {
  useSessionStore: ((select: (state: unknown) => unknown) => unknown) & {
    getState: () => unknown;
    subscribe: (listener: () => void) => () => void;
  };
  selectHasLiveServerSnapshot: (state: { connection?: string; sessionSnapshotFreshness?: string }) => boolean;
};

// #530 (0.5.99 not-a-weakening review): the browser proof bundles each wrote their own inert
// session store, with its own getState and subscribe. One shared stub keeps them alike, so a
// bundle cannot drift from what the app's store offers a component.
describe('the shared inert proof-bundle session store', () => {
  /** Bundles the stub source as a bundle would and evaluates it in its own context, whose global holds the fixture. */
  async function loadStub(read: string, context: Record<string, unknown>) {
    const shared = (await import(/* @vite-ignore */ STORE_MODULE).catch(() => undefined)) as
      | { inertSessionStoreSource?: (read: string) => string } | undefined;
    expect(shared?.inertSessionStoreSource, 'scripts/proof-port-session-store.mjs exports the stub source').toBeTypeOf('function');
    const result = await build({ stdin: { contents: shared!.inertSessionStoreSource!(read), loader: 'js' },
      bundle: true, write: false, format: 'iife', globalName: 'proofStoreStub' });
    runInNewContext(result.outputFiles[0]!.text, context);
    return context.proofStoreStub as SessionStoreStub;
  }

  it('reads the fixture state each time, as the store hook and getState do, and never notifies', async () => {
    const context: Record<string, unknown> = { __proofStoreFixture: { mode: 'console' } };
    const stub = await loadStub('globalThis.__proofStoreFixture', context);
    expect(stub.useSessionStore((state) => (state as { mode: string }).mode)).toBe('console');
    context.__proofStoreFixture = { mode: 'gm' };
    expect(stub.useSessionStore((state) => (state as { mode: string }).mode)).toBe('gm');
    expect(JSON.stringify(stub.useSessionStore.getState())).toBe('{"mode":"gm"}');
    context.__proofStoreFixture = undefined;
    expect(JSON.stringify(stub.useSessionStore.getState()), 'An unset fixture reads as an empty state.').toBe('{}');
    let notified = false;
    const unsubscribe = stub.useSessionStore.subscribe(() => { notified = true; });
    expect(unsubscribe).toBeTypeOf('function');
    unsubscribe();
    expect(notified).toBe(false);
  });

  it('answers the live-snapshot selector as the app store does', async () => {
    const stub = await loadStub('globalThis.__proofStoreFixture', { __proofStoreFixture: {} });
    expect(stub.selectHasLiveServerSnapshot({ connection: 'live', sessionSnapshotFreshness: 'server' })).toBe(true);
    expect(stub.selectHasLiveServerSnapshot({ connection: 'live', sessionSnapshotFreshness: 'cache' })).toBe(false);
    expect(stub.selectHasLiveServerSnapshot({ connection: 'connecting', sessionSnapshotFreshness: 'server' })).toBe(false);
  });

  it('is the only session store stub any proof bundle defines', async () => {
    const bundles = (await readdir(SCRIPTS)).filter((name) => name.endsWith('.proof-bundle.mjs'));
    const ownStubs: string[] = [];
    for (const name of bundles) {
      if (/getState\s*:/.test(await readFile(join(SCRIPTS, name), 'utf8'))) ownStubs.push(name);
    }
    expect(ownStubs).toEqual([]);
  });
});

// #530 (0.5.99 not-a-weakening review): the PC10 base maintenance fixture's turn 1 clock was
// written by hand. It must be the clock the server starts turn 1 with, startTurnPhase(1).
describe('the PC10 base maintenance proof clock', () => {
  it('is the turn 1 phase the server starts', async () => {
    const { proofBundles } = (await import(/* @vite-ignore */ MAINTENANCE_BUNDLE)) as {
      proofBundles: { MaintenanceSystems: () => Promise<Parameters<typeof build>[0] & { plugins: NonNullable<Parameters<typeof build>[0]['plugins']> }> };
    };
    const options = await proofBundles.MaintenanceSystems();
    const result = await build({ ...options, stdin: { resolveDir: options.stdin!.resolveDir, loader: 'js',
      contents: "import { useSessionStore } from '@/store/useSessionStore';" +
        'globalThis.fixtureTurnPhase = useSessionStore.getState().session.turnPhase;' }, write: false, format: 'iife' });
    const sandbox: { fixtureTurnPhase?: { teamPhaseEndsAt: string } } = {};
    runInNewContext(result.outputFiles![0]!.text, sandbox);
    const fixture = sandbox.fixtureTurnPhase;
    expect(fixture?.teamPhaseEndsAt).toBeTypeOf('string');
    const startedAt = Date.parse(fixture!.teamPhaseEndsAt) - TURN_ONE_TEAM_PHASE_DURATION_MS;
    expect(JSON.parse(JSON.stringify(fixture))).toEqual(startTurnPhase(1, startedAt));
  });
});
