// A `vite build` ships whatever its env files say. A working checkout's
// `.env.local` may turn the emulators on, which points every player's Auth,
// Functions and Firestore at 127.0.0.1 and skips App Check, so a build for a
// real project refuses that. Only an explicit demo- project, which never has a
// live backend, may be built with the emulators on. A build that writes the
// Hosting public directory must also carry the casting flag CI sets, so a
// manual deploy cannot unpublish Casting; test builds elsewhere stay free.
import { resolve } from 'node:path';

// The committed default in src/lib/firebaseConfig.ts when no override is set.
const COMMITTED_PROJECT_ID = 'dow-new-eden-console';
const DEMO_PROJECT = /^demo-[a-z0-9-]+$/;
// firebase.json `hosting.public`.
const HOSTING_DIRECTORY = 'dist';

export function productionBuildRefusal({ command, env, root, outDir, write }) {
  if (command !== 'build') return null;
  const projectId = env.VITE_FIREBASE_PROJECT_ID ?? COMMITTED_PROJECT_ID;
  if (DEMO_PROJECT.test(projectId)) return null;
  if (env.VITE_USE_EMULATORS === '1') {
    return `Build refused: VITE_USE_EMULATORS=1 would point every player of ${projectId || '(empty project ID)'} ` +
      'at local emulators on 127.0.0.1 without App Check. Turn it off in .env.local or the exported ' +
      'environment, or build an explicit demo- project for emulator work.';
  }
  const writesHosting = write !== false && resolve(root, outDir) === resolve(root, HOSTING_DIRECTORY);
  if (writesHosting && env.VITE_CASTING_ENABLED !== '1') {
    return `Build refused: a ${HOSTING_DIRECTORY}/ build of ${projectId || '(empty project ID)'} needs ` +
      'VITE_CASTING_ENABLED=1, as CI builds it. Export VITE_CASTING_ENABLED=1, or build a test ' +
      'harness into another directory.';
  }
  return null;
}

export function productionBuildGuardPlugin() {
  return {
    name: 'production-build-guard',
    apply: 'build',
    configResolved(config) {
      const refusal = productionBuildRefusal({ command: config.command, env: config.env,
        root: config.root, outDir: config.build.outDir, write: config.build.write });
      if (refusal) throw new Error(refusal);
    },
  };
}
