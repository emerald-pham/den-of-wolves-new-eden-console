// esbuild options for pc10-source-population-alert-consumer.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The real PopulationAlert with inert store and session service ports. */
export async function populationAlertBundle() {
  return {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import PopulationAlert from './src/components/PopulationAlert';
        createRoot(document.querySelector('#root')).render(<PopulationAlert />);
      `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: { '@': resolve(root, 'src') },
    plugins: [{
      name: 'population-alert-inert-ports',
      setup(builder) {
        builder.onResolve({ filter: /^@\/(store\/useSessionStore|lib\/sessionService)$/ }, args => ({
          path: args.path,
          namespace: 'proof-port',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'proof-port' }, args => ({
          loader: 'js',
          contents: args.path.endsWith('useSessionStore')
            ? 'export const useSessionStore=select=>select(window.__proofState);'
            : 'export async function dismissPopulationAlert(shipId){window.__proofCalls.push(shipId);}',
        }));
      },
    }],
  };
}

export const proofBundles = { PopulationAlert: populationAlertBundle };
