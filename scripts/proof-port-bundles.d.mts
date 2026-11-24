export interface ProofPortBundleCheck {
  /** Each harness bundle that was built, by harness path, proof-bundle module path and bundle name. */
  checked: { harness: string; module: string; bundle: string }[];
  /** One line per failure, naming the harness, the bundle and the problem. */
  failures: string[];
}

export function checkProofPortBundles(options?: { scriptsDir?: string }): Promise<ProofPortBundleCheck>;

export interface ProofPortSources {
  /** Every `*.proof-bundle.mjs` under the scripts folder, relative to it. */
  bundleModules: string[];
  /** Every other `.mjs` under the scripts folder that registers esbuild ports itself. */
  inlineHarnesses: string[];
}

export function findProofPortSources(options?: { scriptsDir?: string }): Promise<ProofPortSources>;
