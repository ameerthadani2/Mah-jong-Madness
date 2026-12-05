/**
 * What the club registry keeps (`ClubCore`, the base of `ClubRegistry`; clubs.ts names the parts): every club in memory,
 * the writes of each changed club to the store (one club at a time and in order, retried with backoff, and waited for by
 * `flush()`), the buckets of the join allowances, the event listeners, its constructor, and the steps every part takes:
 * load the clubs at boot, find a club, a member and a role, write a club, tell the listeners.
 */
import { randomBytes } from 'node:crypto';
import { randomHex } from '@mjm/engine';
import type { HexSource } from './codes';
import { BucketTable } from './limits';
import type { JoinAllowancesRepo, JoinHourRecord } from './repos/types';
import { CLUB_LIMITS, ClubError, DAY_MS, HOUR_MS, normalise, type Club, type ClubEvent, type ClubMember, type ClubRole, type ClubStore } from './clubrecords';

/** First retry after a failed club write; each further failure doubles it (up to a minute). */
const RETRY_DELAY_MS = 1_000;

export abstract class ClubCore {
  protected clubs = new Map<string, Club>();
  protected readonly now: () => number;
  protected readonly hex: HexSource;
  private readonly store: ClubStore | null;
  /** The write chain per club; each link writes the club as it is when the link runs. */
  private readonly writes = new Map<string, Promise<void>>();
  /** Clubs with a write queued that has not started yet (further changes ride along with it). */
  private readonly queued = new Set<string>();
  /** Clubs whose last write failed: how many times in a row, and the retry timer. They are written again with backoff, and by `flush()`. */
  private readonly dirty = new Map<string, { failures: number; timer: ReturnType<typeof setTimeout> | null }>();
  /** Number of writes requested (tests use it to check that no-op updates write nothing). */
  writeCount = 0;
  private readonly listeners = new Set<(ev: ClubEvent) => void>();
  private readonly retryDelayMs: number;
  /** Whether a club owner holds The Four Winds Club; null while the store is not live (no check). */
  protected ownerPlan: ((userId: string) => Promise<boolean>) | null = null;
  protected planCheck: Promise<void> | null = null;
  /**
   * Joins and join requests over the API, by the hour: per client address across all clubs (keyed
   * by the address's salted hash, `allowanceKey`) and per club (see `joinClub`).
   */
  protected readonly joinsByIp: BucketTable<string>;
  private readonly joinsByClub: BucketTable<string>;
  /** The same per-club allowance for accounts younger than `CLUB_LIMITS.newAccountMs`. */
  private readonly newJoinsByClub: BucketTable<string>;
  /** Per club and address, and per club and device, by the day (`joinsPerDayPerClubAddress`, `joinsPerDayPerClubDevice`). */
  protected readonly joinsByClubAddress: BucketTable<string>;
  protected readonly joinsByClubDevice: BucketTable<string>;
  /**
   * Where all five are kept (the repositories: the database on Postgres, so a restart, or the
   * next machine after a deploy, keeps them), keyed by the club code or a salted hash of the
   * address or device; null keeps them in this process only.
   */
  protected readonly allowances: JoinAllowancesRepo | null;
  protected allowanceSalt = randomBytes(16).toString('hex');
  /** The chain of allowance writes (`allowancesSaved`). */
  protected allowanceWrites: Promise<void> = Promise.resolve();

  constructor(opts: { store?: ClubStore; allowances?: JoinAllowancesRepo; now?: () => number; randomHex?: HexSource; retryDelayMs?: number } = {}) {
    this.allowances = opts.allowances ?? null;
    this.now = opts.now ?? Date.now;
    this.hex = opts.randomHex ?? randomHex;
    this.store = opts.store ?? null;
    this.retryDelayMs = opts.retryDelayMs ?? RETRY_DELAY_MS;
    const byHour = (n: number) => new BucketTable<string>(n, n / 3600, { now: this.now, idleMs: HOUR_MS });
    this.joinsByIp = byHour(CLUB_LIMITS.joinsPerHourPerIp);
    this.joinsByClub = byHour(CLUB_LIMITS.joinsPerHourPerClub);
    this.newJoinsByClub = byHour(CLUB_LIMITS.joinsPerHourPerClub);
    const daily = (n: number) => new BucketTable<string>(n, n / 86_400, { now: this.now, idleMs: DAY_MS });
    this.joinsByClubAddress = daily(CLUB_LIMITS.joinsPerDayPerClubAddress);
    this.joinsByClubDevice = daily(CLUB_LIMITS.joinsPerDayPerClubDevice);
  }

  /** Clubs whose last write failed and have not been written since (tests and diagnostics). */
  get unsaved(): string[] {
    return [...this.dirty.keys()];
  }

  /** Subscribe to club events (a table opened, a join request approved). Listeners must not throw. */
  onEvent(cb: (ev: ClubEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  protected emit(ev: ClubEvent): void {
    for (const l of this.listeners) {
      try {
        l(ev);
      } catch (e) {
        console.error('[signal] club event listener failed', (e as Error).message);
      }
    }
  }

  /** Read every club from the store (once, at boot, before the registry is used). */
  async load(): Promise<void> {
    if (this.allowances) {
      // The join allowances as they stood before the restart: by the day per club and address or
      // device, and by the hour per address and per club (a bucket a day, or an hour, old has refilled).
      this.allowanceSalt = await this.allowances.salt();
      const since = this.now() - DAY_MS;
      await this.allowances.prune(since);
      for (const a of await this.allowances.list(since)) (a.kind === 'address' ? this.joinsByClubAddress : this.joinsByClubDevice).restore(`${a.clubCode} ${a.key}`, a.tokens, a.updatedAt);
      const hourAgo = this.now() - HOUR_MS;
      await this.allowances.pruneHours(hourAgo);
      for (const h of await this.allowances.listHours(hourAgo)) this.hourly(h.kind).restore(h.key, h.tokens, h.updatedAt);
    }
    if (!this.store) return;
    for (const c of await this.store.loadAll()) this.clubs.set(c.code, this.read(c));
  }

  /** The hourly join allowance of this kind: per address across all clubs, or per club for established or new accounts. */
  protected hourly(kind: JoinHourRecord['kind']): BucketTable<string> {
    return kind === 'address' ? this.joinsByIp : kind === 'club' ? this.joinsByClub : this.newJoinsByClub;
  }

  /** A club as read from the store, cleaned up; a join request with no date starts its 30 days now. */
  private read(c: Club): Club {
    const club = normalise(c);
    for (const p of club.pending) if (typeof p.requestedAt !== 'number') p.requestedAt = this.now();
    return club;
  }

  /** Queue a write of this club. Writes for one club run in order; a burst of changes becomes one write. */
  protected persist(club: Club): void {
    this.persistCode(club.code);
  }

  /**
   * Queue a write of the club with this code as it is when the write runs (a delete when it is no
   * longer in the registry). A write that fails leaves the club dirty: it is tried again after a
   * growing delay, and `flush()` tries once more before giving up.
   */
  protected persistCode(code: string): void {
    this.writeCount++;
    const store = this.store;
    if (!store) return;
    if (this.queued.has(code)) return;
    this.queued.add(code);
    const prev = this.writes.get(code) ?? Promise.resolve();
    const next = prev
      .then(async () => {
        this.queued.delete(code);
        const current = this.clubs.get(code);
        if (current) await store.save(structuredClone(current));
        else await store.delete(code);
        this.clean(code);
      })
      .catch((e: Error) => {
        console.error(`[signal] club ${code} not saved:`, e.message);
        this.retryLater(code);
      });
    this.writes.set(code, next);
    void next.then(() => {
      if (this.writes.get(code) === next) this.writes.delete(code);
    });
  }

  private clean(code: string): void {
    const d = this.dirty.get(code);
    if (!d) return;
    if (d.timer) clearTimeout(d.timer);
    this.dirty.delete(code);
  }

  /** A failed write: keep the club dirty and write it again after 1 s, 2 s, 4 s … up to a minute. */
  private retryLater(code: string): void {
    const d = this.dirty.get(code) ?? { failures: 0, timer: null };
    d.failures++;
    if (d.timer) clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      d.timer = null;
      this.persistCode(code);
    }, Math.min(60_000, this.retryDelayMs * 2 ** (d.failures - 1)));
    d.timer.unref?.();
    this.dirty.set(code, d);
  }

  /**
   * Wait until every queued club write has reached the store. A club whose write failed is tried
   * again at once (a few times), so a shutdown does not leave a change behind; what still cannot be
   * written is logged.
   */
  async flush(): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      while (this.writes.size > 0) await Promise.all([...this.writes.values()]);
      if (this.dirty.size === 0) return;
      for (const [code, d] of this.dirty) {
        if (d.timer) clearTimeout(d.timer);
        d.timer = null;
        this.persistCode(code);
      }
    }
    while (this.writes.size > 0) await Promise.all([...this.writes.values()]);
    if (this.dirty.size) console.error(`[signal] clubs still not saved: ${[...this.dirty.keys()].join(' ')}`);
  }

  /**
   * Re-read clubs that changed underneath the registry (an account merge or deletion rewrites
   * club rows in the repositories directly).
   */
  async reload(codes: Iterable<string>): Promise<void> {
    if (!this.store) return;
    await this.flush();
    for (const code of new Set(codes)) {
      const club = await this.store.get(code);
      if (club) this.clubs.set(code, this.read(club));
      else this.clubs.delete(code);
    }
  }

  protected get(code: string): Club {
    const c = this.clubs.get(code.toUpperCase());
    if (!c) throw new ClubError('not_found', 'Club not found');
    return c;
  }

  protected member(club: Club, userId: string): ClubMember | undefined {
    return club.members.find((m) => m.userId === userId);
  }

  protected requireRole(club: Club, userId: string, roles: ClubRole[]): ClubMember {
    const m = this.member(club, userId);
    if (!m || !roles.includes(m.role)) throw new ClubError('forbidden', 'You do not have permission to do that in this club');
    return m;
  }
}
