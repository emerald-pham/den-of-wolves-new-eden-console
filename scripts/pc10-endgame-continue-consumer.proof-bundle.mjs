// esbuild options for pc10-endgame-continue-consumer.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The real EndgameDialog (with the real FocusDialog and focus hook) beneath an
 * ordinary Roles return link. Only the session store is an inert port: the page
 * publishes server snapshots through window.__proofStore.publish.
 */
export async function endgameContinueBundle() {
  return {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import EndgameDialog from './src/components/EndgameDialog';
        createRoot(document.querySelector('#root')).render(
          <main>
            <a className="cic-text-button" href="#/roles">Return to Roles</a>
            <EndgameDialog />
          </main>,
        );
      `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: { '@': resolve(root, 'src') },
    plugins: [{
      name: 'endgame-continue-inert-store',
      setup(builder) {
        builder.onResolve({ filter: /^@\/store\/useSessionStore$/ }, args => ({
          path: args.path,
          namespace: 'proof-port',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'proof-port' }, () => ({
          loader: 'js',
          resolveDir: root,
          contents: `
            import { useSyncExternalStore } from 'react';
            const store = window.__proofStore;
            export const useSessionStore = select =>
              useSyncExternalStore(store.subscribe, () => select(store.state));
          `,
        }));
      },
    }],
  };
}

export const proofBundles = { EndgameDialog: endgameContinueBundle };
