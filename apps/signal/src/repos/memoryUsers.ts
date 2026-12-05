/**
 * In-memory repositories for users, sign-in identities, sessions and devices.
 * Part of the in-memory repositories that createMemoryRepos (memory.ts) assembles; the rules in memory.ts apply here too.
 */
import type {
  DevicePatch,
  DevicesRepo,
  IdentitiesRepo,
  IdentityProvider,
  PushTarget,
  SessionPatch,
  SessionsRepo,
  UserPatch,
  UserRecord,
  UsersRepo,
} from './types';
import { copy, type MemoryState } from './memoryShared';

export function memoryUsers(s: MemoryState): UsersRepo {
  return {
    async create(u) {
      if (s.users.has(u.id)) throw new Error(`User ${u.id} already exists`);
      const row: UserRecord = {
        id: u.id,
        kind: u.kind,
        displayName: u.displayName ?? '',
        avatar: u.avatar ?? null,
        email: u.email ?? null,
        birthYear: u.birthYear ?? null,
        locale: u.locale ?? null,
        createdAt: u.createdAt,
        lastSeenAt: u.createdAt,
        deletedAt: null,
        mergedInto: null,
      };
      s.users.set(row.id, row);
      return copy(row);
    },
    async get(id) {
      const row = s.users.get(id);
      return row ? copy(row) : null;
    },
    async update(id, patch: UserPatch) {
      const row = s.users.get(id);
      if (!row) return null;
      Object.assign(row, copy(patch));
      return copy(row);
    },
    async getAnalyticsConsent(id) {
      return s.users.has(id) ? (s.consent.get(id) ?? null) : null;
    },
    async setAnalyticsConsent(id, consent) {
      if (!s.users.has(id)) return false;
      if (consent === null) s.consent.delete(id);
      else s.consent.set(id, consent);
      return true;
    },
    async getLeaderboardVisible(id) {
      return !s.boardHidden.has(id);
    },
    async setLeaderboardVisible(id, visible) {
      if (!s.users.has(id)) return false;
      if (visible) s.boardHidden.delete(id);
      else s.boardHidden.add(id);
      return true;
    },
    async purgeDeleted(before) {
      return (await this.purgeDeletedIds(before)).length;
    },
    async purgeDeletedIds(before) {
      const purged: string[] = [];
      for (const [id, u] of [...s.users]) {
        if (u.deletedAt === null || u.deletedAt >= before) continue;
        if ([...s.clubs.values()].some((c) => c.ownerId === id)) continue;
        s.users.delete(id);
        for (const [k, r] of [...s.identities]) if (r.userId === id) s.identities.delete(k);
        for (const [k, r] of [...s.sessions]) if (r.userId === id) s.sessions.delete(k);
        for (const [k, r] of [...s.devices]) if (r.userId === id) s.devices.delete(k);
        s.wallets.delete(id);
        s.consent.delete(id);
        for (const [k, e] of [...s.entitlements]) if (e.userId === id) s.entitlements.delete(k);
        s.puzzles = s.puzzles.filter((p) => p.userId !== id);
        s.ratings.delete(id);
        s.tableRatings.delete(id);
        for (const [k, pr] of [...s.quickMatchPairs]) if (pr.a === id || pr.b === id) s.quickMatchPairs.delete(k);
        for (const k of [...s.quickMatchShared.keys()]) if (k.split(' ').includes(id)) s.quickMatchShared.delete(k);
        s.puzzleFlags.delete(id);
        s.boardHidden.delete(id);
        for (const [k, run] of [...s.rushRuns]) {
          if (run.userId !== id) continue;
          s.rushRuns.delete(k);
          s.rushAnswers.delete(k);
        }
        for (const [k, a] of [...s.dailyAttempts]) if (a.userId === id) s.dailyAttempts.delete(k);
        for (const [k, h] of [...s.handReviews]) if (h.userId === id) s.handReviews.delete(k);
        s.blocks = s.blocks.filter((b) => b.blockerId !== id && b.blockedId !== id);
        s.moderation.delete(id);
        s.bannedDevices = s.bannedDevices.filter((b) => b.userId !== id);
        for (const u2 of s.users.values()) if (u2.mergedInto === id) u2.mergedInto = null;
        for (const club of s.clubs.values()) {
          club.members = club.members.filter((m) => m.userId !== id);
          club.pending = club.pending.filter((p) => p.userId !== id);
          if (club.former) club.former = club.former.filter((f) => f.userId !== id);
        }
        purged.push(id);
      }
      return purged;
    },
  };
}

export function memoryIdentities(s: MemoryState): IdentitiesRepo {
  const key = (provider: IdentityProvider, subject: string) => `${provider}\u0000${subject}`;
  return {
    async get(provider, subject) {
      const row = s.identities.get(key(provider, subject));
      return row ? copy(row) : null;
    },
    async listForUser(userId) {
      return [...s.identities.values()].filter((r) => r.userId === userId).map(copy);
    },
    async create(identity) {
      const k = key(identity.provider, identity.subject);
      if (s.identities.has(k)) return false;
      s.identities.set(k, copy(identity));
      return true;
    },
    async updateSecretHash(provider, subject, secretHash) {
      const row = s.identities.get(key(provider, subject));
      if (row) row.secretHash = secretHash;
    },
    async delete(provider, subject) {
      return s.identities.delete(key(provider, subject));
    },
    async deleteForUser(userId) {
      let n = 0;
      for (const [k, r] of [...s.identities]) if (r.userId === userId && s.identities.delete(k)) n++;
      return n;
    },
  };
}

export function memorySessions(s: MemoryState): SessionsRepo {
  return {
    async create(session) {
      if (s.sessions.has(session.id) || [...s.sessions.values()].some((r) => r.tokenHash === session.tokenHash)) throw new Error('Duplicate session');
      s.sessions.set(session.id, copy(session));
    },
    async get(id) {
      const row = s.sessions.get(id);
      return row ? copy(row) : null;
    },
    async findByHash(tokenHash) {
      for (const r of s.sessions.values()) if (r.tokenHash === tokenHash) return copy(r);
      return null;
    },
    async update(id, patch: SessionPatch) {
      const row = s.sessions.get(id);
      if (row) Object.assign(row, copy(patch));
    },
    async revokeIfActive(id, at) {
      const row = s.sessions.get(id);
      if (!row || row.revokedAt !== null) return false;
      row.revokedAt = at;
      return true;
    },
    async revokeAllForUser(userId, at, exceptId) {
      let n = 0;
      for (const r of s.sessions.values()) {
        if (r.userId !== userId || r.id === exceptId) continue;
        if (r.revokedAt === null || r.revokedAt > at) {
          r.revokedAt = at;
          n++;
        }
      }
      return n;
    },
    async deleteForUser(userId) {
      let n = 0;
      for (const [id, r] of [...s.sessions]) if (r.userId === userId && s.sessions.delete(id)) n++;
      return n;
    },
    async pruneEnded(at) {
      let n = 0;
      for (const [id, r] of [...s.sessions]) if ((r.expiresAt <= at || (r.revokedAt !== null && r.revokedAt <= at)) && s.sessions.delete(id)) n++;
      return n;
    },
  };
}

export function memoryDevices(s: MemoryState): DevicesRepo {
  return {
    async create(device) {
      // As in Postgres (INSERT ... ON CONFLICT DO NOTHING): a taken id writes nothing and says so.
      if (s.devices.has(device.id)) return false;
      const row = copy(device);
      if (!row.installId) delete row.installId;
      s.devices.set(device.id, row);
      return true;
    },
    async get(id) {
      const row = s.devices.get(id);
      return row ? copy(row) : null;
    },
    async update(id, patch: DevicePatch) {
      const row = s.devices.get(id);
      if (row) Object.assign(row, copy(patch));
    },
    async listForUser(userId) {
      return [...s.devices.values()].filter((r) => r.userId === userId).map(copy);
    },
    async moveToUser(fromUserId, toUserId) {
      let n = 0;
      for (const r of s.devices.values()) {
        if (r.userId !== fromUserId) continue;
        r.userId = toUserId;
        n++;
      }
      return n;
    },
    async deleteForUser(userId) {
      let n = 0;
      for (const [id, r] of [...s.devices]) if (r.userId === userId && s.devices.delete(id)) n++;
      return n;
    },
    async clearPushToken(token, exceptDeviceId) {
      let n = 0;
      for (const r of s.devices.values()) {
        if (r.pushToken !== token || r.id === exceptDeviceId) continue;
        r.pushToken = null;
        n++;
      }
      return n;
    },
    async pushTargets(userIds) {
      const wanted = new Set(userIds);
      return [...s.devices.values()]
        .filter((r) => wanted.has(r.userId) && r.pushToken)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((r): PushTarget => ({ userId: r.userId, deviceId: r.id, token: r.pushToken as string, platform: r.platform, locale: r.locale }));
    },
  };
}
