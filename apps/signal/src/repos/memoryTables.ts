/**
 * In-memory repositories for table snapshots, match results, the table rating and the quick-match pair counts.
 * Part of the in-memory repositories that createMemoryRepos (memory.ts) assembles; the rules in memory.ts apply here too.
 */
import {
  DELETED_PLAYER_NAME,
  KEEP_APART_SHARED_PER_DAY,
  type MatchResultRecord,
  type MatchResultsRepo,
  type QuickMatchPairsRepo,
  type TableRatingsRepo,
  type TableSnapshotsRepo,
} from './types';
import { copy, type MemoryState } from './memoryShared';

const DAY_MS = 86_400_000;

export function memoryTableSnapshots(s: MemoryState): TableSnapshotsRepo {
  return {
    async save(snapshot) {
      s.snapshots.set(snapshot.roomCode, copy(snapshot));
    },
    async get(roomCode) {
      const row = s.snapshots.get(roomCode);
      return row ? copy(row) : null;
    },
    async listActive() {
      return [...s.snapshots.values()].filter((r) => r.status === 'open' || r.status === 'playing').map(copy);
    },
    async listDamaged(limit) {
      return [...s.snapshots.values()]
        .filter((r) => r.status === 'damaged')
        .sort((x, y) => y.updatedAt - x.updatedAt || (x.roomCode < y.roomCode ? -1 : 1))
        .slice(0, limit)
        .map(copy);
    },
    async delete(roomCode) {
      return s.snapshots.delete(roomCode);
    },
    async pruneFinished(before) {
      let n = 0;
      for (const [k, r] of [...s.snapshots]) if (r.status === 'finished' && r.updatedAt < before && s.snapshots.delete(k)) n++;
      return n;
    },
    async pruneDamaged(before) {
      let n = 0;
      for (const [k, r] of [...s.snapshots]) if (r.status === 'damaged' && r.updatedAt < before && s.snapshots.delete(k)) n++;
      return n;
    },
  };
}

export function memoryMatchResults(s: MemoryState): MatchResultsRepo {
  return {
    async record(r) {
      const row: MatchResultRecord = { ...copy(r), id: ++s.matchSeq };
      s.matches.push(row);
      return copy(row);
    },
    async listForClub(clubCode, limit = 50) {
      return s.matches
        .filter((r) => r.clubCode === clubCode)
        .sort((a, b) => b.finishedAt - a.finishedAt || b.id - a.id)
        .slice(0, limit)
        .map(copy);
    },
    async listForRoom(roomCode) {
      return s.matches.filter((r) => r.roomCode === roomCode).map(copy);
    },
    async anonymiseUser(userId, opts = {}) {
      let n = 0;
      for (const r of s.matches) {
        const seats = r.players.filter((p) => p.userId === userId);
        if (!seats.length) continue;
        for (const p of seats) {
          p.name = DELETED_PLAYER_NAME;
          if (opts.forget) p.userId = null;
        }
        n++;
      }
      return n;
    },
    async moveToUser(fromUserId, toUserId) {
      let n = 0;
      for (const r of s.matches) {
        const seats = r.players.filter((p) => p.userId === fromUserId);
        if (!seats.length) continue;
        for (const p of seats) p.userId = toUserId;
        n++;
      }
      return n;
    },
  };
}

export function memoryTableRatings(s: MemoryState): TableRatingsRepo {
  return {
    async get(userId) {
      const row = s.tableRatings.get(userId);
      return row ? copy(row) : null;
    },
    async getMany(userIds) {
      return [...new Set(userIds)].flatMap((id) => {
        const row = s.tableRatings.get(id);
        return row ? [copy(row)] : [];
      });
    },
    async getManyForUpdate(userIds) {
      return this.getMany(userIds);
    },
    async set(r) {
      s.tableRatings.set(r.userId, copy(r));
    },
    async mergeInto(fromUserId, toUserId) {
      const [from, into] = [s.tableRatings.get(fromUserId), s.tableRatings.get(toUserId)];
      s.tableRatings.delete(fromUserId);
      if (from && (!into || from.matches > into.matches)) s.tableRatings.set(toUserId, { ...from, userId: toUserId });
    },
  };
}

export function memoryQuickMatchPairs(s: MemoryState): QuickMatchPairsRepo {
  return {
    async record(pairs, at, max) {
      for (const { a, b, shared } of pairs) {
        if (a >= b) continue;
        const key = `${a} ${b}`;
        const p = s.quickMatchPairs.get(key) ?? { a, b, tables: 0, sharedAddress: 0, lastAt: at };
        s.quickMatchPairs.delete(key);
        s.quickMatchPairs.set(key, { a, b, tables: p.tables + 1, sharedAddress: p.sharedAddress + (shared ? 1 : 0), lastAt: at });
        if (shared) {
          const day = Math.floor(at / DAY_MS);
          const d = s.quickMatchShared.get(key);
          const today = d && d.day === day ? d.today + 1 : 1;
          // Kept apart for the rest of this UTC day only: a new day starts the count again.
          s.quickMatchShared.set(key, { day, today, apart: today >= KEEP_APART_SHARED_PER_DAY });
        }
        // Past `max` pairs, the least recently seen go first; a pair kept apart today stays until its day is over.
        const keptToday = (k: string) => {
          const d = s.quickMatchShared.get(k);
          return !!d && d.apart && d.day === Math.floor(at / DAY_MS);
        };
        let over = [...s.quickMatchPairs.keys()].filter((k) => !keptToday(k)).length - max;
        for (const k of [...s.quickMatchPairs.keys()]) {
          if (over <= 0) break;
          if (keptToday(k)) continue;
          s.quickMatchPairs.delete(k);
          s.quickMatchShared.delete(k);
          over--;
        }
      }
    },
    async keptApart(userId, at) {
      const day = Math.floor(at / DAY_MS);
      const out: string[] = [];
      for (const [k, d] of s.quickMatchShared) {
        const [a, b] = k.split(' ');
        if (d.apart && d.day === day && (a === userId || b === userId)) out.push(a === userId ? b : a);
      }
      return out.sort();
    },
    async frequent(min, limit) {
      return [...s.quickMatchPairs.values()]
        .filter((p) => p.tables >= min)
        .sort((x, y) => y.tables - x.tables || (x.a < y.a ? -1 : x.a > y.a ? 1 : x.b < y.b ? -1 : x.b > y.b ? 1 : 0))
        .slice(0, limit)
        .map(copy);
    },
  };
}
