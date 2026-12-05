/**
 * In-memory repositories: used by the tests and by a server started without DATABASE_URL
 * (development, or a single machine whose clubs live in the JSON file). Every read and write
 * copies, so callers can never mutate stored state by accident. Nothing here survives a restart.
 *
 * All state lives in one `MemoryState` record so that `transaction()` can behave like Postgres:
 * transactions run one at a time, a snapshot is taken before `fn`, and a throw restores it. The
 * repositories always read the state through `s.<field>`, never through a captured reference,
 * so a restore (which replaces the fields) is visible to every one of them.
 *
 * This file assembles the repositories and runs transactions; each area's repositories live in a
 * module beside it, as the Postgres ones do (docs/ARCHITECTURE.md): memoryUsers.ts, memoryWallet.ts,
 * memoryModeration.ts, memoryClubs.ts, memoryTables.ts and memoryPuzzles.ts, with the state record
 * and what they share in memoryShared.ts.
 */
import type { Repos } from './types';
import { emptyState, type MemoryState } from './memoryShared';
import { memoryDevices, memoryIdentities, memorySessions, memoryUsers } from './memoryUsers';
import { memoryStoreEvents, memoryWallet } from './memoryWallet';
import { memoryBlocks, memoryModeration, memoryReports } from './memoryModeration';
import { memoryClubs, memoryJoinAllowances } from './memoryClubs';
import { memoryMatchResults, memoryQuickMatchPairs, memoryTableRatings, memoryTableSnapshots } from './memoryTables';
import { memoryDailyAttempts, memoryHandReviews, memoryLeaderboards, memoryPuzzleFlags, memoryPuzzleRatings, memoryPuzzleResults, memoryRushRuns } from './memoryPuzzles';

export { boardOrder } from './memoryPuzzles';

function build(s: MemoryState, transaction: Repos['transaction']): Repos {
  return {
    kind: 'memory',
    users: memoryUsers(s),
    identities: memoryIdentities(s),
    sessions: memorySessions(s),
    devices: memoryDevices(s),
    wallet: memoryWallet(s),
    storeEvents: memoryStoreEvents(s),
    reports: memoryReports(s),
    clubs: memoryClubs(s),
    tableSnapshots: memoryTableSnapshots(s),
    matchResults: memoryMatchResults(s),
    puzzleResults: memoryPuzzleResults(s),
    puzzleRatings: memoryPuzzleRatings(s),
    tableRatings: memoryTableRatings(s),
    quickMatchPairs: memoryQuickMatchPairs(s),
    joinAllowances: memoryJoinAllowances(s),
    rushRuns: memoryRushRuns(s),
    dailyAttempts: memoryDailyAttempts(s),
    handReviews: memoryHandReviews(s),
    puzzleFlags: memoryPuzzleFlags(s),
    leaderboards: memoryLeaderboards(s),
    blocks: memoryBlocks(s),
    moderation: memoryModeration(s),
    transaction,
  };
}

export function createMemoryRepos(): Repos {
  const state = emptyState();
  // Transactions run one after another; a throw puts every map and counter back as it was.
  let chain: Promise<unknown> = Promise.resolve();
  const transaction: Repos['transaction'] = (fn) => {
    const run = chain.then(async () => {
      const before = structuredClone(state);
      try {
        return await fn(inner);
      } catch (e) {
        Object.assign(state, before);
        throw e;
      }
    });
    chain = run.catch(() => undefined);
    return run;
  };
  const repos = build(state, transaction);
  // Inside a transaction the same repositories are used (so a test that stubs one sees the stub
  // there too); only a nested transaction() differs: it joins the outer one, as in Postgres.
  const inner: Repos = { ...repos, transaction: (fn) => fn(inner) };
  return repos;
}
