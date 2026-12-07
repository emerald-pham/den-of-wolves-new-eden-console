// esbuild options for the Fleetwide Red Alert browser smoke
// (proof-tooling-redalert.browser.test.mjs). scripts/proof-port-bundles.mjs
// bundles them without a browser so a stale port fails in the unit suite.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The real FleetAlertControl with inert store, access and command ports. */
export async function fleetAlertControlBundle() {
  return {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import FleetAlertControl from './src/components/FleetAlertControl';
        createRoot(document.querySelector('#root')).render(<FleetAlertControl />);
      `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: { '@': resolve(root, 'src') },
    plugins: [{
      name: 'proof-smoke-access-ports',
      setup(builder) {
        // The control sends through the client command module (#486), so the inert
        // ports are the action builder and the injected command client.
        builder.onResolve({ filter: /^@\/(store\/useSessionStore|lib\/(consoleAccess|fleetAlertService|commandClientContext))$/ }, args => ({
          path: args.path,
          namespace: 'proof-port',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'proof-port' }, args => ({
          loader: 'js',
          contents: args.path.endsWith('useSessionStore')
            ? 'export const useSessionStore=Object.assign(select=>select(window.__proofState),{getState:()=>window.__proofState??{},subscribe:()=>()=>{}});'
            : args.path.endsWith('consoleAccess')
              ? 'export const useConsoleAccess=()=>window.__proofAccess;'
              : args.path.endsWith('commandClientContext')
                ? 'export const useCommandClient=()=>({async send(spec){window.__proofCalls.push(spec.payload);return {kind:"reply",reply:{}};}});'
                : 'export const fleetRedAlertAction=(active,text)=>({callable:"setFleetRedAlert",payload:{active,...(text===undefined?{}:{text})}});',
        }));
      },
    }],
  };
}

export const proofBundles = { FleetAlertControl: fleetAlertControlBundle };
