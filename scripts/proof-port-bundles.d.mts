export interface ProofPortBundleCheck {
  /** Each harness bundle that was built, by harness file name and bundle name. */
  checked: { harness: string; bundle: string }[];
  /** One line per failure, naming the harness, the bundle and the problem. */
  failures: string[];
}

export function checkProofPortBundles(options?: { scriptsDir?: string }): Promise<ProofPortBundleCheck>;
