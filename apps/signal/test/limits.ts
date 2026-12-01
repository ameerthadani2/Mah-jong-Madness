/**
 * A test's own time limit (the third argument of `it`, or a `describe` option) for a test that runs longer than the
 * default. It overrides the limit in vitest.config.ts, which is raised under coverage, so it is raised here too: three times
 * under coverage (`npm run coverage` sets COVERAGE=1), where a slow CI runner took twice as long as a fast one. A limit
 * only stops a test that hangs.
 */
export function testLimit(ms: number): number {
  return process.env.COVERAGE ? ms * 3 : ms;
}
