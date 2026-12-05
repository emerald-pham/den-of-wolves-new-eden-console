// esbuild options for pc10-endgame-continue-consumer.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The real EndgameDialog (with the real FocusDialog and focus hook) beneath an
 * ordinary Roles return link. The session store and the GM lifecycle commands
 * are inert ports: the page publishes server snapshots through
 * window.__proofStore.publish.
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
    // The part names (#645) read the ship definitions, which import their flag images.
    loader: { '.css': 'empty', '.png': 'dataurl' },
    plugins: [{
      name: 'endgame-continue-inert-store',
      setup(builder) {
        builder.onResolve({ filter: /^@\/(store\/useSessionStore|lib\/sessionService)$/ }, args => ({
          path: args.path,
          namespace: 'proof-port',
        }));
        // The dialog's GM lifecycle commands are inert here: this harness
        // proves the member Continue route, not a server debrief action.
        builder.onLoad({ filter: /^@\/lib\/sessionService$/, namespace: 'proof-port' }, () => ({
          loader: 'js',
          contents: `
            const unavailable = () => Promise.reject(new Error('Lifecycle commands are not part of this proof.'));
            export const beginSessionDebrief = unavailable;
            export const closeSession = unavailable;
          `,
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
