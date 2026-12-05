/**
 * In-memory repositories for clubs and their join allowances.
 * Part of the in-memory repositories that createMemoryRepos (memory.ts) assembles; the rules in memory.ts apply here too.
 */
import { anonymiseUserIn, moveMembershipsIn } from '../clubs';
import type { ClubMembership, ClubsRepo, JoinAllowancesRepo } from './types';
import { copy, type MemoryState } from './memoryShared';

export function memoryClubs(s: MemoryState): ClubsRepo {
  return {
    async save(club) {
      s.clubs.set(club.code, copy(club));
    },
    async delete(code) {
      return s.clubs.delete(code);
    },
    async get(code) {
      const club = s.clubs.get(code);
      return club ? copy(club) : null;
    },
    async loadAll() {
      return [...s.clubs.values()].map(copy);
    },
    async isMember(clubCode, userId) {
      return s.clubs.get(clubCode)?.members.some((m) => m.userId === userId) ?? false;
    },
    async clubsForUser(userId) {
      const out: ClubMembership[] = [];
      for (const club of s.clubs.values()) {
        const m = club.members.find((x) => x.userId === userId);
        if (m) out.push({ clubCode: club.code, role: m.role, status: 'member' });
        else if (club.pending.some((p) => p.userId === userId)) out.push({ clubCode: club.code, role: 'member', status: 'pending' });
      }
      return out;
    },
    async moveMemberships(fromUserId, to) {
      return moveMembershipsIn(s.clubs.values(), fromUserId, to);
    },
    async anonymiseUser(userId) {
      return anonymiseUserIn(s.clubs, userId);
    },
  };
}

export function memoryJoinAllowances(s: MemoryState): JoinAllowancesRepo {
  const id = (r: { kind: string; clubCode: string; key: string }) => `${r.kind} ${r.clubCode} ${r.key}`;
  return {
    async salt() {
      return s.counterSalt;
    },
    async list(since) {
      return [...s.joinAllowances.values()].filter((r) => r.updatedAt >= since).map(copy);
    },
    async forClub(clubCode, since) {
      return [...s.joinAllowances.values()].filter((r) => r.clubCode === clubCode && r.updatedAt >= since).map(copy);
    },
    async save(r) {
      s.joinAllowances.set(id(r), copy(r));
    },
    async prune(before) {
      let n = 0;
      for (const [k, r] of [...s.joinAllowances]) {
        if (r.updatedAt >= before) continue;
        s.joinAllowances.delete(k);
        n++;
      }
      return n;
    },
    async listHours(since) {
      return [...s.joinHours.values()].filter((r) => r.updatedAt >= since).map(copy);
    },
    async saveHour(r) {
      s.joinHours.set(`${r.kind} ${r.key}`, copy(r));
    },
    async pruneHours(before) {
      let n = 0;
      for (const [k, r] of [...s.joinHours]) {
        if (r.updatedAt >= before) continue;
        s.joinHours.delete(k);
        n++;
      }
      return n;
    },
  };
}
