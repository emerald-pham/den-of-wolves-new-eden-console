// A `vite build` ships whatever its env files say. A working checkout's
// `.env.local` may turn the emulators on, which points every player's Auth,
// Functions and Firestore at 127.0.0.1 and skips App Check, so a build for a
// real project refuses that. Only an explicit demo- project, which never has a
// live backend, may be built with the emulators on. The casting flag is checked
// at deploy time instead (scripts/deploy-firebase-surfaces.mjs), so a plain
// local check build keeps working.

// The committed default in src/lib/firebaseConfig.ts when no override is set.
const COMMITTED_PROJECT_ID = 'dow-new-eden-console';
const DEMO_PROJECT = /^demo-[a-z0-9-]+$/;

export function productionBuildRefusal({ command, env }) {
  if (command !== 'build') return null;
  const projectId = env.VITE_FIREBASE_PROJECT_ID ?? COMMITTED_PROJECT_ID;
  if (DEMO_PROJECT.test(projectId)) return null;
  if (env.VITE_USE_EMULATORS === '1') {
    return `Build refused: VITE_USE_EMULATORS=1 would point every player of ${projectId || '(empty project ID)'} ` +
      'at local emulators on 127.0.0.1 without App Check. Turn it off in .env.local or the exported ' +
      'environment, or build an explicit demo- project for emulator work.';
  }
  return null;
}

// Every build records what it was built for, so a Hosting release can refuse a
// dist meant for another project or wired to the emulators
// (scripts/deploy-firebase-surfaces.mjs). A demo- build passes the guard above
// but must never reach a live project's Hosting.
export const BUILD_TARGET_FILE = 'build-target.json';

export function buildTarget(env) {
  return {
    projectId: env.VITE_FIREBASE_PROJECT_ID ?? COMMITTED_PROJECT_ID,
    useEmulators: env.VITE_USE_EMULATORS === '1',
    castingEnabled: env.VITE_CASTING_ENABLED === '1',
  };
}

export function productionBuildGuardPlugin() {
  let env = {};
  return {
    name: 'production-build-guard',
    apply: 'build',
    configResolved(config) {
      const refusal = productionBuildRefusal({ command: config.command, env: config.env });
      if (refusal) throw new Error(refusal);
      env = config.env;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: BUILD_TARGET_FILE, source: `${JSON.stringify(buildTarget(env))}\n` });
    },
  };
}
