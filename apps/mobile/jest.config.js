// Render tests (`npm run test:render`): components and screens rendered with React Native Testing Library under the
// jest-expo preset. Only *.render.test.tsx files run here; vitest runs the *.test.ts logic tests (vitest.config.ts),
// and neither picks up the other's files. Mocks for what the native layer cannot provide live in jest.setup.js.
const path = require('path');

// One React for the app, React Native and the test renderer: the app's folder has its own copy of react beside the
// hoisted one, and two copies in one tree break hooks. Use the copy React Native itself resolves.
const reactDir = path.dirname(require.resolve('react/package.json', { paths: [path.dirname(require.resolve('react-native/package.json'))] }));

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  rootDir: __dirname,
  testMatch: ['<rootDir>/src/**/*.render.test.tsx'],
  setupFiles: ['<rootDir>/jest.setup.js'],
  // Under coverage (the root `npm run coverage`, which CI runs) the render tests run several times slower, and the
  // first test of a file pays for loading its screen under instrumentation: each test gets more time then, as the
  // vitest configs give theirs. CI then runs them plain as well (`npm run test:render`), with no plain transform in
  // jest's cache yet, so the first test of a file waits for its screen to be transformed: 2.2 to 2.7 s for the result
  // sheet and about 2 s for Clubs on a machine as fast as an ordinary runner (0.3 s once cached; measured 2026-12-02),
  // and the slow runners of 27 November took 1.8 times as long. A plain run on CI (GitHub sets CI) gets 20 s a test
  // for that. Anywhere else it keeps jest's 5 s, so a slow test still shows locally.
  testTimeout: process.env.COVERAGE ? 60_000 : process.env.CI ? 20_000 : 5_000,
  // `npm run coverage:render` (and the root `npm run coverage`) measures the .tsx screens and components the render
  // tests reach; the .ts modules are vitest's ground. Floors sit about two points under the figures measured when they
  // were set (docs/ARCHITECTURE.md). Measured 2026-11-17, once the daily puzzle, Quick match, Home's own buttons and the
  // privacy question, the account card and the table's Back key had render tests too (lines / branches / functions):
  // 69.96 / 61.29 / 59.85 (64.18 / 54.52 / 54.16 before them). Raised once the ranked Puzzle Rush flow and the claim,
  // defence and value puzzle views had render tests: 72.15 / 65.23 / 63.16 (70.27 / 61.89 / 60.38 before the views).
  // Raised again once the fair play screen, the avatar gallery and the update gate had render tests:
  // 78.11 / 70.55 / 69.95 (77.39 / 69.55 / 68.89 before them). Raised on 2026-12-02 once the checks that read a
  // screen's source became render tests (the real app provider, the legal pages, the privacy switches, the push bridge
  // and the table's clocks, chat and motion among them), with the test helpers in src/test left out of the count:
  // 90.49 / 82.35 / 82.54.
  collectCoverageFrom: ['src/**/*.tsx', '!src/**/*.render.test.tsx', '!src/test/**'],
  coverageDirectory: '<rootDir>/coverage-render',
  coverageReporters: ['text-summary', 'json-summary'],
  coverageThreshold: { global: { lines: 88, branches: 80, functions: 80 } },
  moduleNameMapper: {
    '^react$': reactDir,
    '^react/(.*)$': `${reactDir}/$1`,
  },
};
