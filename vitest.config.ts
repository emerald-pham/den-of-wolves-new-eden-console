import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  // #530 SP-O3: Vitest finds this file from a subfolder too, but would take the working folder as
  // the root, so `npx vitest run` inside functions/ ran its tests in the jsdom `unit` project. Every
  // project's include is written from the repository root.
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['./src/test/setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'rules',
          environment: 'node',
          include: ['tests/rules/**/*.test.ts'],
          testTimeout: 20_000,
          // #530 N6: each file's beforeAll loads and compiles the full rules file in the
          // emulator (initializeTestEnvironment). With native suites running, 8 of 10 files
          // overran vitest's 10 s default before any test ran. Only the hooks (environment
          // setup and seed writes, which assert nothing) get the longer budget; every test
          // keeps testTimeout.
          hookTimeout: 60_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'functions',
          environment: 'node',
          include: ['functions/src/**/*.test.ts'],
          // Emulator-backed tables run through their own scripts.
          exclude: [...configDefaults.exclude, 'functions/src/**/*.emulator.test.ts'],
          // Builds functions/lib inputs, or stops with one install instruction.
          globalSetup: ['./scripts/functions-test-setup.mjs'],
        },
      },
    ],
  },
});
