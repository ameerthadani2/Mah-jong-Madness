import { defineConfig } from 'vitest/config';

// Coverage (`vitest run --coverage`) runs the code about four times slower, so a test's default time limit grows with it.
// TIMING_FACTOR, or a CI run, scales the default limit as test/helpers/timing.ts scales the speed bounds:
// in December 2026, with four cores shared by other work, seven tests in five files ran past 5 seconds under
// TIMING_FACTOR=4 and passed when their files were run alone.
const coverageRun = process.argv.includes('--coverage');
const factor = Number(process.env.TIMING_FACTOR);
export default defineConfig({
  test: {
    testTimeout: coverageRun ? 180_000 : 5_000 * (Number.isFinite(factor) && factor > 0 ? Math.max(1, factor) : process.env.CI ? 2 : 1),
    include: ['test/**/*.test.ts'],
    // `npm run coverage` at the root. Floors sit about two points under the figures measured when they were set
    // (docs/ARCHITECTURE.md, How the app is tested): they guard what is covered without blocking work.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json-summary'],
      // Measured 2026-11-16 (lines / branches / functions): 97.79 / 92.82 / 95.77.
      thresholds: { lines: 95, branches: 90, functions: 93 },
    },
  },
});
