module.exports = {
  root: true,
  env: { browser: true, es2022: true, node: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: ['dist', 'functions/lib', 'node_modules', '.eslintrc.cjs'],
  parser: '@typescript-eslint/parser',
  plugins: ['react-refresh'],
  rules: {
    'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    '@typescript-eslint/consistent-type-imports': 'warn',
  },
  overrides: [
    {
      // #617: a .mjs file is always an ES module, so it is strict code, and a
      // function declared inside a block is scoped to that block (ES2015). The
      // emulator runners declare their helpers inside their row-entry block on
      // purpose; moving them would change what they close over. ESLint 9 drops
      // this rule from eslint:recommended for the same reason.
      files: ['scripts/**/*.mjs'],
      rules: {
        'no-inner-declarations': 'off',
      },
    },
    {
      // A synchronous subprocess holds the vitest worker. Under full-suite load
      // enough of it outlasts the worker RPC timeout ("Timeout calling
      // onTaskUpdate"), so a test must yield a macrotask turn first or allowlist
      // the line with a reason.
      files: ['src/**/*.test.{ts,tsx}', 'functions/src/**/*.test.ts'],
      rules: {
        'no-restricted-syntax': ['error', {
          selector: 'CallExpression:matches([callee.name=/^(execSync|execFileSync|spawnSync)$/], [callee.property.name=/^(execSync|execFileSync|spawnSync)$/]):not(:function[async=true]:has(AwaitExpression NewExpression[callee.name="Promise"] Identifier[name=/^(setTimeout|setImmediate)$/]) CallExpression)',
          message: 'Synchronous subprocess work blocks the vitest worker. Yield first in an async test (await new Promise((resolve) => setTimeout(resolve, 0))), use the async API, or allowlist a short call with "// eslint-disable-next-line no-restricted-syntax -- <reason>".',
        }, {
          // #530: a test that awaits wall-clock time races the code's own real
          // timers, and under full-suite load the race is lost. Drive the
          // timers with vi.useFakeTimers() and vi.advanceTimersByTimeAsync().
          selector: 'AwaitExpression NewExpression[callee.name="Promise"] CallExpression[callee.name="setTimeout"][arguments.1.value>=100]',
          message: 'A test that sleeps on real time races the code under load. Use vi.useFakeTimers() and advance the clock instead.',
        }],
      },
    },
  ],
};
