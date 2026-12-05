/**
 * In-memory repositories for reports, blocks and bans.
 * Part of the in-memory repositories that createMemoryRepos (memory.ts) assembles; the rules in memory.ts apply here too.
 */
import { withoutName, type BlockRecord, type BlocksRepo, type ModerationRepo, type ModerationStatus, type ReportRecord, type ReportsRepo } from './types';
import { copy, type MemoryState } from './memoryShared';

export function memoryReports(s: MemoryState): ReportsRepo {
  return {
    async create(r) {
      const row: ReportRecord = { ...copy(r), id: ++s.reportSeq, status: 'open' };
      s.reports.push(row);
      return copy(row);
    },
    async countByReporterSince(reporterId, since) {
      return s.reports.filter((r) => r.reporterId === reporterId && r.createdAt >= since).length;
    },
    async listAbout(reportedUserId, limit = 100) {
      return s.reports
        .filter((r) => r.reportedUserId === reportedUserId)
        .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
        .slice(0, limit)
        .map(copy);
    },
    async moveToUser(fromUserId, toUserId) {
      const before = s.reports.length;
      s.reports = s.reports.filter((r) => !((r.reporterId === fromUserId && r.reportedUserId === toUserId) || (r.reporterId === toUserId && r.reportedUserId === fromUserId)));
      let n = before - s.reports.length;
      for (const r of s.reports) {
        if (r.reporterId !== fromUserId && r.reportedUserId !== fromUserId) continue;
        if (r.reporterId === fromUserId) r.reporterId = toUserId;
        if (r.reportedUserId === fromUserId) r.reportedUserId = toUserId;
        n++;
      }
      return n;
    },
    async redactName(userId, name) {
      let n = 0;
      for (const r of s.reports) {
        if ((r.reporterId !== userId && r.reportedUserId !== userId) || r.details === null) continue;
        const details = withoutName(r.details, name);
        if (details === r.details) continue;
        r.details = details;
        n++;
      }
      return n;
    },
    async get(id) {
      const row = s.reports.find((r) => r.id === id);
      return row ? copy(row) : null;
    },
    async listByStatus(status, limit = 100) {
      return s.reports
        .filter((r) => r.status === status)
        .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
        .slice(0, limit)
        .map(copy);
    },
    async claim(id, resolution, at) {
      const row = s.reports.find((r) => r.id === id);
      if (!row || row.status !== 'open') return null;
      row.status = resolution === 'dismiss' ? 'dismissed' : 'actioned';
      row.resolution = resolution;
      row.resolvedAt = at;
      return copy(row);
    },
    async resolve(id, resolution, at) {
      return (await this.claim(id, resolution, at)) !== null;
    },
  };
}

export function memoryBlocks(s: MemoryState): BlocksRepo {
  return {
    async add(blockerId, blockedId, at) {
      if (blockerId === blockedId || !s.users.has(blockerId) || !s.users.has(blockedId)) return false;
      if (s.blocks.some((b) => b.blockerId === blockerId && b.blockedId === blockedId)) return false;
      s.blocks.push({ blockerId, blockedId, createdAt: at });
      return true;
    },
    async remove(blockerId, blockedId) {
      const before = s.blocks.length;
      s.blocks = s.blocks.filter((b) => !(b.blockerId === blockerId && b.blockedId === blockedId));
      return s.blocks.length < before;
    },
    async list(blockerId) {
      return s.blocks
        .map((b, i) => ({ b, i }))
        .filter(({ b }) => b.blockerId === blockerId)
        .sort((x, y) => y.b.createdAt - x.b.createdAt || y.i - x.i)
        .map(({ b }) => copy(b));
    },
    async blockersOf(blockedId) {
      return s.blocks.filter((b) => b.blockedId === blockedId).map((b) => b.blockerId);
    },
    async moveToUser(fromUserId, toUserId) {
      const involves = (b: BlockRecord) => b.blockerId === fromUserId || b.blockedId === fromUserId;
      // Rows already on `toUserId` win over the ones moved onto it.
      const ordered = [...s.blocks.filter((b) => !involves(b)), ...s.blocks.filter(involves)];
      const kept: BlockRecord[] = [];
      const seen = new Set<string>();
      let n = 0;
      for (const b of ordered) {
        const moved = involves(b);
        const row = moved ? { ...b, blockerId: b.blockerId === fromUserId ? toUserId : b.blockerId, blockedId: b.blockedId === fromUserId ? toUserId : b.blockedId } : b;
        if (moved) n++;
        const key = `${row.blockerId}>${row.blockedId}`;
        if (row.blockerId === row.blockedId || seen.has(key)) continue;
        seen.add(key);
        kept.push(row);
      }
      s.blocks = kept;
      return n;
    },
    async deleteForUser(userId) {
      const before = s.blocks.length;
      s.blocks = s.blocks.filter((b) => b.blockerId !== userId && b.blockedId !== userId);
      return before - s.blocks.length;
    },
  };
}

export function memoryModeration(s: MemoryState): ModerationRepo {
  const row = (userId: string): ModerationStatus => {
    let m = s.moderation.get(userId);
    if (!m) s.moderation.set(userId, (m = { bannedAt: null, banReason: null, mutedUntil: null }));
    return m;
  };
  return {
    async status(userId) {
      if (!s.users.has(userId)) return null;
      return copy(s.moderation.get(userId) ?? { bannedAt: null, banReason: null, mutedUntil: null });
    },
    async ban(userId, at, reason) {
      if (!s.users.has(userId)) return false;
      const m = row(userId);
      m.bannedAt ??= at;
      m.banReason = reason;
      for (const d of s.devices.values()) {
        if (d.userId !== userId) continue;
        for (const deviceId of new Set([d.id, d.installId ?? d.id])) {
          if (!s.bannedDevices.some((b) => b.deviceId === deviceId && b.userId === userId)) s.bannedDevices.push({ deviceId, userId });
        }
      }
      return true;
    },
    async unban(userId) {
      if (!s.users.has(userId)) return false;
      const m = row(userId);
      m.bannedAt = null;
      m.banReason = null;
      s.bannedDevices = s.bannedDevices.filter((b) => b.userId !== userId);
      return true;
    },
    async deviceBanned(deviceId) {
      const id = deviceId.toLowerCase();
      return s.bannedDevices.some((b) => b.deviceId === id);
    },
    async mute(userId, until) {
      if (!s.users.has(userId)) return false;
      row(userId).mutedUntil = until;
      return true;
    },
    async mutedAfter(at) {
      const out: Array<{ userId: string; mutedUntil: number }> = [];
      for (const [userId, m] of s.moderation) if (m.mutedUntil !== null && m.mutedUntil > at) out.push({ userId, mutedUntil: m.mutedUntil });
      return out;
    },
  };
}
