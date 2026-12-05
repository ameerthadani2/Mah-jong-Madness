/**
 * In-memory repositories for puzzle results and ratings, hand reviews, Rush runs, daily attempts, puzzle flags and the
 * leaderboards.
 * Part of the in-memory repositories that createMemoryRepos (memory.ts) assembles; the rules in memory.ts apply here too.
 */
import type {
  BoardEntry,
  BoardPage,
  BoardQuery,
  DailyAttemptRecord,
  DailyAttemptsRepo,
  HandReviewsRepo,
  LeaderboardsRepo,
  PuzzleFlagRecord,
  PuzzleFlagsRepo,
  PuzzleRatingsRepo,
  PuzzleResultRecord,
  PuzzleResultsRepo,
  RecentPuzzleResult,
  RushRunRecord,
  RushRunsRepo,
} from './types';
import { copy, type MemoryState } from './memoryShared';

export function memoryPuzzleResults(s: MemoryState): PuzzleResultsRepo {
  return {
    async record(r) {
      const row: PuzzleResultRecord = { ...copy(r), ranked: r.ranked ?? true, held: r.held ?? false, id: ++s.puzzleSeq };
      s.puzzles.push(row);
      return copy(row);
    },
    async recordDaily(r) {
      if (s.puzzles.some((p) => p.userId === r.userId && p.kind === 'daily' && p.puzzleKey === r.puzzleKey)) return null;
      return this.record({ ...r, kind: 'daily' });
    },
    async listForUser(userId, limit = 500) {
      return s.puzzles
        .filter((r) => r.userId === userId)
        .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
        .slice(0, limit)
        .map(copy);
    },
    async moveToUser(fromUserId, toUserId) {
      let n = 0;
      const dailyKeys = new Set(s.puzzles.filter((r) => r.userId === toUserId && r.kind === 'daily').map((r) => r.puzzleKey));
      for (const r of s.puzzles) {
        if (r.userId !== fromUserId) continue;
        if (r.kind === 'daily' && dailyKeys.has(r.puzzleKey)) continue;
        r.userId = toUserId;
        n++;
      }
      return n;
    },
    async listHeldDaily(limit) {
      return s.puzzles
        .filter((r) => r.held && r.kind === 'daily')
        .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
        .slice(0, Math.max(1, Math.min(1000, Math.floor(limit))))
        .map(copy);
    },
    async reviewHeldDaily(id, confirmed) {
      const r = s.puzzles.find((x) => x.id === id && x.held && x.kind === 'daily');
      if (!r) return null;
      r.held = false;
      r.ranked = confirmed;
      return copy(r);
    },
  };
}

export function memoryPuzzleRatings(s: MemoryState): PuzzleRatingsRepo {
  return {
    async get(userId) {
      const row = s.ratings.get(userId);
      return row ? copy(row) : null;
    },
    async getForUpdate(userId) {
      return this.get(userId);
    },
    async set(r) {
      s.ratings.set(r.userId, copy(r));
    },
    async mergeInto(fromUserId, toUserId) {
      const [from, into] = [s.ratings.get(fromUserId), s.ratings.get(toUserId)];
      s.ratings.delete(fromUserId);
      if (from && (!into || from.rated > into.rated)) s.ratings.set(toUserId, { ...from, userId: toUserId });
    },
  };
}

export function memoryHandReviews(s: MemoryState): HandReviewsRepo {
  const countSince = (userId: string, since: number) => [...s.handReviews.values()].filter((h) => h.userId === userId && h.at >= since).length;
  return {
    async open(userId, handKey, at, since, limit) {
      const key = `${userId} ${handKey}`;
      if (s.handReviews.has(key)) return { outcome: 'again', used: countSince(userId, since) };
      const used = countSince(userId, since);
      if (limit !== null && used >= limit) return { outcome: 'limited', used };
      s.handReviews.set(key, { userId, handKey, at });
      return { outcome: 'counted', used: used + 1 };
    },
    async countSince(userId, since) {
      return countSince(userId, since);
    },
    async moveToUser(fromUserId, toUserId) {
      let moved = 0;
      for (const [k, h] of [...s.handReviews]) {
        if (h.userId !== fromUserId) continue;
        s.handReviews.delete(k);
        const to = `${toUserId} ${h.handKey}`;
        if (s.handReviews.has(to)) continue;
        s.handReviews.set(to, { ...h, userId: toUserId });
        moved++;
      }
      return moved;
    },
    async prune(before) {
      let n = 0;
      for (const [k, h] of [...s.handReviews]) {
        if (h.at >= before) continue;
        s.handReviews.delete(k);
        n++;
      }
      return n;
    },
  };
}

export function memoryRushRuns(s: MemoryState): RushRunsRepo {
  return {
    async create(r) {
      if (s.rushRuns.has(r.id)) throw new Error(`Run ${r.id} already exists`);
      const row: RushRunRecord = { ...copy(r), finishedAt: null, solved: null, wrong: null, seconds: null, score: null, ranked: true, servedIndex: 0, servedAt: r.startedAt, inhuman: false, held: false };
      s.rushRuns.set(row.id, row);
      return copy(row);
    },
    async get(id) {
      const row = s.rushRuns.get(id);
      return row ? copy(row) : null;
    },
    async getForUpdate(id) {
      const row = s.rushRuns.get(id);
      return row ? copy(row) : null;
    },
    async answer(id, a) {
      const row = s.rushRuns.get(id);
      if (!row || row.finishedAt !== null || row.servedIndex !== a.index) return false;
      const list = s.rushAnswers.get(id) ?? [];
      if (list.some((x) => x.index === a.index)) return false;
      s.rushAnswers.set(id, [...list, copy(a)]);
      row.servedIndex = a.index + 1;
      row.servedAt = a.answeredAt;
      return true;
    },
    async answers(id) {
      return copy(s.rushAnswers.get(id) ?? []).sort((x, y) => x.index - y.index);
    },
    async finish(id, result) {
      const row = s.rushRuns.get(id);
      if (!row || row.finishedAt !== null) return null;
      Object.assign(row, copy(result), { ranked: result.ranked ?? true, inhuman: result.inhuman ?? false, held: result.held ?? false });
      return copy(row);
    },
    async listHeld(limit) {
      return [...s.rushRuns.values()]
        .filter((run) => run.held && run.finishedAt !== null)
        .sort((a, b) => a.finishedAt! - b.finishedAt! || a.id.localeCompare(b.id))
        .slice(0, Math.max(1, Math.min(1000, Math.floor(limit))))
        .map(copy);
    },
    async reviewHeld(id, confirmed) {
      const row = s.rushRuns.get(id);
      if (!row || !row.held) return null;
      Object.assign(row, { held: false, ranked: confirmed });
      return copy(row);
    },
    async countStartedSince(userId, since) {
      return [...s.rushRuns.values()].filter((run) => run.userId === userId && run.startedAt >= since).length;
    },
    async moveToUser(fromUserId, toUserId) {
      let n = 0;
      for (const run of s.rushRuns.values()) {
        if (run.userId !== fromUserId) continue;
        run.userId = toUserId;
        n++;
      }
      return n;
    },
    async pruneUnfinished(before) {
      let n = 0;
      for (const [id, run] of [...s.rushRuns]) {
        if (run.finishedAt !== null || run.expiresAt >= before) continue;
        s.rushRuns.delete(id);
        s.rushAnswers.delete(id);
        n++;
      }
      return n;
    },
  };
}

export function memoryDailyAttempts(s: MemoryState): DailyAttemptsRepo {
  const find = (userId: string, dateKey: string) => [...s.dailyAttempts.values()].find((a) => a.userId === userId && a.dateKey === dateKey);
  return {
    async start(a) {
      const existing = find(a.userId, a.dateKey);
      if (existing) return copy(existing);
      if (s.dailyAttempts.has(a.id)) throw new Error(`Attempt ${a.id} already exists`);
      const row: DailyAttemptRecord = { ...copy(a), finishedAt: null };
      s.dailyAttempts.set(row.id, row);
      return copy(row);
    },
    async get(id) {
      const row = s.dailyAttempts.get(id);
      return row ? copy(row) : null;
    },
    async finish(id, finishedAt) {
      const row = s.dailyAttempts.get(id);
      if (!row || row.finishedAt !== null) return null;
      row.finishedAt = finishedAt;
      return copy(row);
    },
    async moveToUser(fromUserId, toUserId) {
      let n = 0;
      for (const a of s.dailyAttempts.values()) {
        if (a.userId !== fromUserId || find(toUserId, a.dateKey)) continue;
        a.userId = toUserId;
        n++;
      }
      return n;
    },
    async prune(before) {
      let n = 0;
      for (const [id, a] of [...s.dailyAttempts]) {
        if (a.startedAt >= before) continue;
        s.dailyAttempts.delete(id);
        n++;
      }
      return n;
    },
  };
}

export function memoryPuzzleFlags(s: MemoryState): PuzzleFlagsRepo {
  return {
    async get(userId) {
      const f = s.puzzleFlags.get(userId);
      return f ? copy(f) : null;
    },
    async flag(userId, reason, at) {
      const f = s.puzzleFlags.get(userId);
      if (f?.status === 'confirmed') return copy(f);
      const row: PuzzleFlagRecord = { userId, status: 'flagged', reason, flaggedAt: at, reviewedAt: null };
      s.puzzleFlags.set(userId, row);
      return copy(row);
    },
    async review(userId, status, at) {
      const f = s.puzzleFlags.get(userId);
      if (!f) return null;
      Object.assign(f, { status, reviewedAt: at });
      return copy(f);
    },
    async list(status, limit) {
      return [...s.puzzleFlags.values()]
        .filter((f) => f.status === status)
        .sort((a, b) => a.flaggedAt - b.flaggedAt || (a.userId < b.userId ? -1 : 1))
        .slice(0, limit)
        .map(copy);
    },
    async recentResults(userId, after, limit) {
      const out: RecentPuzzleResult[] = [];
      for (const p of s.puzzles) {
        if (p.userId === userId && p.kind === 'daily' && p.createdAt > after) out.push({ kind: 'daily', at: p.createdAt, seconds: p.seconds, answers: 1, solved: p.correct ? 1 : 0, wrong: p.correct ? 0 : 1 });
      }
      for (const r of s.rushRuns.values()) {
        if (r.userId !== userId || r.finishedAt === null || r.finishedAt <= after) continue;
        out.push({ kind: 'rush', at: r.finishedAt, seconds: r.seconds ?? 0, answers: (r.solved ?? 0) + (r.wrong ?? 0), solved: r.solved ?? 0, wrong: r.wrong ?? 0, inhuman: r.inhuman });
      }
      return out.sort((a, b) => b.at - a.at).slice(0, limit);
    },
    async moveToUser(fromUserId, toUserId) {
      const from = s.puzzleFlags.get(fromUserId);
      s.puzzleFlags.delete(fromUserId);
      const into = s.puzzleFlags.get(toUserId);
      if (from && from.status !== 'cleared' && (!into || into.status === 'cleared')) s.puzzleFlags.set(toUserId, { ...from, userId: toUserId });
    },
  };
}

/** Whether an automation flag keeps the account off the boards (flagged or confirmed; a cleared flag does not). */
const flaggedIn = (s: MemoryState, userId: string) => {
  const f = s.puzzleFlags.get(userId);
  return f !== undefined && f.status !== 'cleared';
};

/** The boards' order: score high first, tiebreak low, earlier, then user id. */
export function boardOrder(a: Pick<BoardEntry, 'score' | 'tiebreak' | 'at' | 'userId'>, b: Pick<BoardEntry, 'score' | 'tiebreak' | 'at' | 'userId'>): number {
  return b.score - a.score || a.tiebreak - b.tiebreak || a.at - b.at || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
}

export function memoryLeaderboards(s: MemoryState): LeaderboardsRepo {
  /** Ranks raw entries (user id plus the order fields) for one query. */
  const page = (raw: Array<Omit<BoardEntry, 'displayName' | 'avatar'>>, q: BoardQuery): BoardPage => {
    const scope = q.userIds ? new Set(q.userIds) : null;
    const entries: Array<BoardEntry & { visible: boolean; flagged: boolean }> = [];
    for (const e of raw) {
      const u = s.users.get(e.userId);
      if (!u || u.deletedAt !== null) continue;
      if (scope && !scope.has(e.userId)) continue;
      const flagged = flaggedIn(s, u.id);
      const visible = !s.boardHidden.has(u.id) && (s.moderation.get(u.id)?.bannedAt ?? null) === null && !flagged;
      entries.push({ ...e, displayName: u.displayName, avatar: u.avatar, visible, flagged });
    }
    const listed = entries.filter((e) => e.visible).sort(boardOrder);
    const strip = ({ visible: _v, flagged: _f, ...e }: BoardEntry & { visible: boolean; flagged: boolean }) => e;
    const rows = listed.slice(0, q.limit).map((e, i) => ({ ...strip(e), rank: i + 1 }));
    const mine = entries.find((e) => e.userId === q.viewerId);
    const me = mine ? { ...strip(mine), rank: 1 + listed.filter((e) => e.userId !== mine.userId && boardOrder(e, mine) < 0).length, hidden: !mine.visible, flagged: mine.flagged } : null;
    return copy({ rows, me });
  };
  return {
    async daily(dateKey, q) {
      const raw = s.puzzles.filter((p) => p.kind === 'daily' && p.puzzleKey === dateKey && p.ranked).map((p) => ({ userId: p.userId, score: p.correct ? 1 : 0, tiebreak: p.seconds, count: 0, at: p.createdAt }));
      return page(raw, q);
    },
    async rush(since, q) {
      const best = new Map<string, RushRunRecord>();
      const better = (a: RushRunRecord, b: RushRunRecord) => a.score! > b.score! || (a.score === b.score && (a.finishedAt! < b.finishedAt! || (a.finishedAt === b.finishedAt && a.id < b.id)));
      for (const run of s.rushRuns.values()) {
        if (run.finishedAt === null || run.finishedAt < since || !run.score || !run.ranked) continue;
        const cur = best.get(run.userId);
        if (!cur || better(run, cur)) best.set(run.userId, run);
      }
      return page([...best.values()].map((r) => ({ userId: r.userId, score: r.score!, tiebreak: 0, count: r.solved ?? 0, at: r.finishedAt! })), q);
    },
    async rating(minRated, q) {
      return page([...s.ratings.values()].filter((r) => r.rated >= minRated).map((r) => ({ userId: r.userId, score: r.rating, tiebreak: 0, count: r.rated, at: r.updatedAt })), q);
    },
  };
}
