/**
 * In-memory repositories for the wallet (ledger, purchases, entitlements) and the store event log.
 * Part of the in-memory repositories that createMemoryRepos (memory.ts) assembles; the rules in memory.ts apply here too.
 */
import type { LedgerEntry, PurchaseRecord, StoreEventsRepo, WalletRecord, WalletRepo } from './types';
import { copy, type MemoryState } from './memoryShared';

export function memoryStoreEvents(s: MemoryState): StoreEventsRepo {
  return {
    async record(e) {
      if (s.storeEvents.has(e.eventId)) return false;
      s.storeEvents.set(e.eventId, copy(e));
      return true;
    },
    async get(eventId) {
      const row = s.storeEvents.get(eventId);
      return row ? copy(row) : null;
    },
    async setOutcome(eventId, outcome, userId) {
      const row = s.storeEvents.get(eventId);
      if (row) Object.assign(row, { outcome, userId });
    },
    async delete(eventId) {
      return s.storeEvents.delete(eventId);
    },
    async usersActiveSince(since) {
      const ids = new Set<string>();
      for (const e of s.storeEvents.values()) if (e.userId && e.receivedAt >= since) ids.add(e.userId);
      return [...ids].sort();
    },
    async listForUser(userId, limit) {
      const mine = [...s.storeEvents.values()].filter((e) => e.userId === userId);
      mine.sort((a, b) => b.receivedAt - a.receivedAt || (a.eventId < b.eventId ? 1 : a.eventId > b.eventId ? -1 : 0));
      return mine.slice(0, limit).map(copy);
    },
  };
}

export function memoryWallet(s: MemoryState): WalletRepo {
  const entKey = (userId: string, entitlement: string) => `${userId}\u0000${entitlement}`;
  const wallet = (userId: string): WalletRecord => s.wallets.get(userId) ?? { userId, diamonds: 0, bonusDiamonds: 0, updatedAt: 0 };
  return {
    async get(userId) {
      return copy(wallet(userId));
    },
    async apply(e, opts) {
      const w = wallet(e.userId);
      const bonus = e.bonus ?? 0;
      if ((e.delta < 0 && w.diamonds + e.delta < 0 && !opts?.allowNegative) || w.bonusDiamonds + bonus < 0) return null;
      const next: WalletRecord = { userId: e.userId, diamonds: w.diamonds + e.delta, bonusDiamonds: w.bonusDiamonds + bonus, updatedAt: e.createdAt };
      const entry: LedgerEntry = { id: ++s.ledgerSeq, userId: e.userId, delta: e.delta, bonus, reason: e.reason, ref: e.ref ?? null, createdAt: e.createdAt };
      s.wallets.set(e.userId, next);
      s.ledger.push(entry);
      return { wallet: copy(next), entry: copy(entry) };
    },
    async listLedger(userId) {
      return s.ledger.filter((l) => l.userId === userId).map(copy);
    },
    async recordPurchase(p) {
      const existing = s.purchases.find((x) => x.transactionId === p.transactionId || (p.eventId !== null && x.eventId === p.eventId));
      if (existing) return { purchase: copy(existing), inserted: false };
      const row: PurchaseRecord = { ...copy(p), periodEndsAt: p.periodEndsAt ?? null, id: ++s.purchaseSeq };
      s.purchases.push(row);
      return { purchase: copy(row), inserted: true };
    },
    async listPurchases(userId) {
      return s.purchases.filter((p) => p.userId === userId).map(copy);
    },
    async findPurchase(transactionId) {
      const row = s.purchases.find((p) => p.transactionId === transactionId);
      return row ? copy(row) : null;
    },
    async movePurchases(fromUserId, toUserId, transactionIds) {
      const ids = new Set(transactionIds);
      let moved = 0;
      for (const p of s.purchases) {
        if (p.userId !== fromUserId || !ids.has(p.transactionId)) continue;
        p.userId = toUserId;
        moved++;
      }
      return moved;
    },
    async getEntitlements(userId) {
      return [...s.entitlements.values()].filter((e) => e.userId === userId).map(copy);
    },
    async setEntitlement(e) {
      s.entitlements.set(entKey(e.userId, e.entitlement), copy(e));
    },
    async deleteEntitlement(userId, entitlement) {
      return s.entitlements.delete(entKey(userId, entitlement));
    },
    async mergeInto(fromUserId, toUserId, at) {
      const from = s.wallets.get(fromUserId);
      if (from) {
        const to = wallet(toUserId);
        s.wallets.set(toUserId, { userId: toUserId, diamonds: to.diamonds + from.diamonds, bonusDiamonds: to.bonusDiamonds + from.bonusDiamonds, updatedAt: at });
        s.wallets.delete(fromUserId);
      }
      for (const l of s.ledger) if (l.userId === fromUserId) l.userId = toUserId;
      for (const p of s.purchases) if (p.userId === fromUserId) p.userId = toUserId;
      for (const [k, e] of [...s.entitlements]) {
        if (e.userId !== fromUserId) continue;
        s.entitlements.delete(k);
        const theirs = s.entitlements.get(entKey(toUserId, e.entitlement));
        const expiresAt = !theirs ? e.expiresAt : theirs.expiresAt === null || e.expiresAt === null ? null : Math.max(theirs.expiresAt, e.expiresAt);
        const source = !theirs || (e.expiresAt !== null && theirs.expiresAt !== null && e.expiresAt > theirs.expiresAt) || (e.expiresAt === null && theirs.expiresAt !== null) ? e.source : theirs.source;
        s.entitlements.set(entKey(toUserId, e.entitlement), { userId: toUserId, entitlement: e.entitlement, expiresAt, source, updatedAt: at });
      }
    },
  };
}
