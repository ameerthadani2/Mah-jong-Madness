/**
 * Table persistence: every server-hosted table is written to `table_snapshots` as it changes, so
 * a restart or a deploy resumes it where it was and players reclaim their seats with their
 * rejoin tokens.
 *
 * Writes are debounced per table (500 ms by default) and, while a hand is played, made at most
 * once every 2 s per table (`minIntervalMs`), because a hand changes state on every move; the end
 * of a hand and the end of a match are written at once, and a hand's result is shown to the players only once
 * that write has landed (`HostOptions.holdResult`; at most `resultWaitMs` later, or at once if it fails), so a
 * restart never restores a table to before a result its players saw. Writes for one table run in order, each
 * taking the table as it is when the write runs, so a burst of changes is one write. `flush()`
 * writes everything pending at once (SIGTERM, `close()`).
 *
 * At boot `restore()` reopens every snapshot that has not finished, once it passes the engine's
 * checks (restoreCheck.ts). One that fails, or that the registry cannot reopen, is not restored as
 * a live table: it is logged and kept as `damaged` for an admin (`GET /api/admin/tables/damaged`),
 * and its players find the table gone, as after any table that ended. Finished snapshots are pruned
 * once they are a day old, damaged ones after 30 days.
 *
 * The account that opened a table travels inside the snapshot as `createdBy` (Postgres also
 * exposes it as the generated column `table_snapshots.created_by`, migration 0003), so a restored
 * table still counts towards its creator's open-table cap. A quick-match table's accounts
 * (`quickPlayers`) and the accounts taken off a table (`evicted`) travel the same way, so a
 * restart neither opens a quick-match table to strangers nor lets an evicted player back in.
 */
import type { SerializedHost, TableHost } from '@mjm/net';
import type { TableSnapshotRecord, TableSnapshotsRepo, TableStatus } from './repos/types';
import { snapshotProblem } from './restoreCheck';
import { RoomLimitError, type RoomRegistry } from './rooms';

const DAY_MS = 86_400_000;
/** How long a damaged snapshot is kept for an admin before the hourly prune drops it. */
export const DAMAGED_KEEP_MS = 30 * DAY_MS;

/** Counts of table snapshot writes since this process started, and when the last ones happened (ms). */
export interface SnapshotWrites {
  saved: number;
  failed: number;
  lastSavedAt: number | null;
  lastFailedAt: number | null;
  /**
   * Hand results shown before their hand-end snapshot was written (`resultWaitMs` ran out). Each is a result a crash right
   * then could restore a table to before, which a phone shown it would take for a rewind: a count that grows means the
   * store is slower than the wait.
   */
  resultsReleasedUnwritten: number;
}

export interface TablePersisterOptions {
  /** Quiet period before a changed table is written (default 500 ms). */
  debounceMs?: number;
  /** Shortest time between two writes of one table for ordinary moves (default 2 s); hand and match ends and `flush()` do not wait. */
  minIntervalMs?: number;
  /**
   * The longest a hand's result waits for its write before the players are shown it all the same (default 5 s, well inside the time a phone waits before it calls a quiet link lost): a
   * store that fails or never answers must not stop the table (`holdResult`).
   */
  resultWaitMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

/** The snapshot status for a table: 'open' until its first deal, 'finished' once the match is over. */
export function tableStatus(host: TableHost): TableStatus {
  if (host.phase === 'match_over') return 'finished';
  if (host.phase === 'lobby' && host.match().handNumber === 0 && host.audits.length === 0) return 'open';
  return 'playing';
}

interface Tracked {
  host: TableHost;
  clubCode: string | null;
  createdBy: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Write chain for this table. */
  chain: Promise<void>;
  /** A write is queued that has not started yet. */
  queued: boolean;
  /** The room has closed; the next write marks the snapshot finished and forgets the table. */
  closed: boolean;
  /** When the last write of this table started (`now()`), for `minIntervalMs`. */
  lastWriteAt: number | null;
}

export class TablePersister {
  private readonly tables = new Map<string, Tracked>();
  private readonly unsubs: Array<() => void> = [];
  private readonly debounceMs: number;
  private readonly minIntervalMs: number;
  private readonly resultWaitMs: number;
  /** Results shown after `resultWaitMs` before their write had landed (a failed write releases at once, and counts as a failure). */
  resultsReleasedUnwritten = 0;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private stopped = false;
  /** Number of snapshot writes that reached the store. */
  writes = 0;
  /** Number of snapshot writes the store refused or that never answered. */
  failures = 0;
  /** Number of snapshots `restore()` found damaged and kept for an admin instead of restoring. */
  damaged = 0;
  /** When the last snapshot write succeeded and when the last one failed (`now()`), or null. */
  lastSavedAt: number | null = null;
  lastFailedAt: number | null = null;

  constructor(
    private readonly rooms: RoomRegistry,
    private readonly repo: TableSnapshotsRepo,
    opts: TablePersisterOptions = {},
  ) {
    this.debounceMs = opts.debounceMs ?? 500;
    this.minIntervalMs = opts.minIntervalMs ?? 2_000;
    this.resultWaitMs = opts.resultWaitMs ?? 5_000;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((line) => console.log(line));
  }

  /**
   * Whether tables are reaching the store, for `/health`: a deploy whose writes fail would lose
   * every table at the next restart while looking healthy.
   */
  status(): SnapshotWrites {
    return { saved: this.writes, failed: this.failures, lastSavedAt: this.lastSavedAt, lastFailedAt: this.lastFailedAt, resultsReleasedUnwritten: this.resultsReleasedUnwritten };
  }

  private failed(what: string, e: Error): void {
    this.failures++;
    this.lastFailedAt = this.now();
    console.error(what, e.message);
  }

  /** Start following the registry's hosted tables. */
  start(): void {
    this.unsubs.push(
      this.rooms.onTableChange((code) => this.schedule(code, false)),
      this.rooms.setResultGate((code, release) => this.afterWrite(code, release)),
      this.rooms.onRoomEvent(({ room, event }) => {
        if (event.type === 'match_over' && event.handNumber < 0) this.closed(room);
        else this.schedule(room, event.type === 'hand_over' || event.type === 'match_over');
      }),
    );
  }

  /** Stop following the registry. Pending debounced writes are dropped unless `flush()` ran first. */
  stop(): void {
    this.stopped = true;
    for (const u of this.unsubs.splice(0)) u();
    for (const t of this.tables.values()) if (t.timer) clearTimeout(t.timer);
  }

  private track(code: string): Tracked | undefined {
    let t = this.tables.get(code);
    if (!t) {
      const host = this.rooms.hostedTable(code);
      if (!host) return undefined;
      t = { host, clubCode: this.rooms.clubOf(code) ?? null, createdBy: this.rooms.createdByOf(code) ?? null, timer: null, chain: Promise.resolve(), queued: false, closed: false, lastWriteAt: null };
      this.tables.set(code, t);
    }
    return t;
  }

  private schedule(code: string, immediate: boolean): void {
    if (this.stopped) return;
    const t = this.track(code);
    if (!t) return;
    if (immediate) {
      if (t.timer) clearTimeout(t.timer);
      t.timer = null;
      this.enqueue(code, t);
      return;
    }
    if (t.timer) return;
    const sinceLast = t.lastWriteAt === null ? Infinity : this.now() - t.lastWriteAt;
    const delay = Math.max(this.debounceMs, this.minIntervalMs - sinceLast);
    t.timer = setTimeout(() => {
      t.timer = null;
      this.enqueue(code, t);
    }, delay);
  }

  /**
   * A hand ended at table `code`: write the table now, and call `release` (which shows the players the result) once that
   * write has landed, so a restart never restores the table to before a result its players saw (`HostOptions.holdResult`).
   * A write that fails releases it at once; one that has not landed `resultWaitMs` later releases it all the same.
   */
  private afterWrite(code: string, release: () => void): void {
    const t = this.stopped ? undefined : this.track(code);
    if (!t) return release();
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      release();
    };
    const timer = setTimeout(() => {
      this.resultsReleasedUnwritten++;
      this.log(`[signal] table ${code}: the hand-end snapshot took over ${this.resultWaitMs} ms; showing the result before it is written`);
      go();
    }, this.resultWaitMs);
    if (t.timer) clearTimeout(t.timer);
    t.timer = null;
    // (The chain ends whether the write landed or failed; a failure is counted and logged there.)
    void this.enqueue(code, t).then(go);
  }

  /** The room closed (abandoned past its keep-alive, or every player left): write it as finished so it is never restored. */
  private closed(code: string): void {
    if (this.stopped) return;
    const t = this.tables.get(code);
    if (!t) {
      // Never changed since it was written (or restored): mark the stored snapshot finished as it is.
      void this.repo
        .get(code)
        .then((s) => (s && s.status !== 'finished' ? this.repo.save({ ...s, status: 'finished', updatedAt: this.now() }) : undefined))
        .catch((e: Error) => this.failed(`[signal] table ${code} snapshot not closed:`, e));
      return;
    }
    t.closed = true;
    if (t.timer) clearTimeout(t.timer);
    t.timer = null;
    this.enqueue(code, t);
  }

  private enqueue(code: string, t: Tracked): Promise<void> {
    if (t.queued) return t.chain;
    t.queued = true;
    t.chain = t.chain
      .then(async () => {
        t.queued = false;
        t.lastWriteAt = this.now();
        const snapshot: SerializedHost & { createdBy?: string; quickPlayers?: string[]; quickLinked?: Array<[string, string]>; evicted?: string[] } = t.host.serialize();
        if (t.createdBy) snapshot.createdBy = t.createdBy;
        // A quick-match table admits only its matched accounts, after a restart too.
        const quick = this.rooms.quickPlayersOf(code);
        if (quick) snapshot.quickPlayers = quick;
        // So are the linked pairs, whose accounts the table does not rate.
        const linked = this.rooms.quickLinkedOf(code);
        if (linked?.length) snapshot.quickLinked = linked;
        // An account the club took off this table stays out of it after a restart.
        const evicted = this.rooms.evictedOf(code);
        if (evicted) snapshot.evicted = evicted;
        await this.repo.save({ roomCode: code, clubCode: t.clubCode, status: t.closed ? 'finished' : tableStatus(t.host), snapshot, updatedAt: this.now() });
        this.writes++;
        this.lastSavedAt = this.now();
        if (t.closed && this.tables.get(code) === t && !t.queued) this.tables.delete(code);
      })
      .catch((e: Error) => this.failed(`[signal] table ${code} snapshot not saved:`, e));
    return t.chain;
  }

  /**
   * Write every hosted table now (including ones with nothing pending) and wait for all writes.
   * A table that changed again while its write was in flight (a bot's move, say) is written once
   * more, so nothing the players saw is missing from what the next process restores.
   */
  async flush(): Promise<void> {
    for (const code of this.rooms.hostedRooms()) this.track(code);
    for (let round = 0; round < 3; round++) {
      const pending: Promise<void>[] = [];
      for (const [code, t] of this.tables) {
        if (round > 0 && !t.timer && !t.queued) continue;
        if (t.timer) clearTimeout(t.timer);
        t.timer = null;
        pending.push(this.enqueue(code, t));
      }
      await Promise.all(pending);
      if (![...this.tables.values()].some((t) => t.timer || t.queued)) return;
    }
  }

  /**
   * Reopen every table that had not finished, however many there are (the hosted-table cap
   * governs opening new tables only, so lowering it ends no live match). A snapshot that fails the
   * engine's checks (`snapshotProblem`: malformed, an unknown version, or a game or rules the
   * engine does not accept) or that the registry cannot reopen is never restored as a live table:
   * it is logged and kept as `damaged`, with the reason, for an admin, and not retried at the next
   * boot. With hosted tables turned off a snapshot is marked finished, as before. Returns the codes
   * restored.
   */
  async restore(): Promise<string[]> {
    const restored: string[] = [];
    for (const s of await this.repo.listActive()) {
      const problem = snapshotProblem(s.snapshot);
      if (problem) {
        await this.keepDamaged(s, problem);
        continue;
      }
      try {
        const snapshot = s.snapshot as SerializedHost & { createdBy?: unknown; quickPlayers?: unknown; quickLinked?: unknown; evicted?: unknown };
        const createdBy = snapshot && typeof snapshot.createdBy === 'string' && snapshot.createdBy ? snapshot.createdBy : undefined;
        const quickPlayers = snapshot && Array.isArray(snapshot.quickPlayers) ? snapshot.quickPlayers.filter((x): x is string => typeof x === 'string') : undefined;
        const linked = snapshot && Array.isArray(snapshot.quickLinked) ? snapshot.quickLinked.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && typeof x[1] === 'string') : [];
        const evicted = snapshot && Array.isArray(snapshot.evicted) ? snapshot.evicted.filter((x): x is string => typeof x === 'string') : undefined;
        const code = this.rooms.createHostedRoom({
          restore: snapshot,
          clubCode: s.clubCode ?? undefined,
          createdBy,
          ...(quickPlayers ? { quickMatch: { players: quickPlayers, linked } } : {}),
          ...(evicted?.length ? { evicted } : {}),
        });
        this.track(code);
        restored.push(code);
      } catch (e) {
        if (!(e instanceof RoomLimitError)) {
          await this.keepDamaged(s, (e as Error).message);
          continue;
        }
        // Hosted tables are turned off: the snapshot is sound, this server just does not host.
        this.log(`[signal] table ${s.roomCode} could not be restored (${(e as Error).message}); marking it finished`);
        await this.repo.save({ ...s, status: 'finished', updatedAt: this.now() });
      }
    }
    if (restored.length) this.log(`[signal] restored ${restored.length} table(s): ${restored.join(' ')}`);
    return restored;
  }

  /** A snapshot that cannot be restored as a live table: logged, and kept as it is, with the reason, for an admin. */
  private async keepDamaged(s: TableSnapshotRecord, problem: string): Promise<void> {
    this.damaged++;
    this.log(`[signal] table ${s.roomCode} could not be restored (${problem}); kept as damaged for an admin, not restored`);
    await this.repo.save({ ...s, status: 'damaged', problem: problem.slice(0, 500), updatedAt: this.now() });
  }

  /** Remove finished snapshots older than a day, and damaged ones found more than 30 days ago. */
  async prune(): Promise<number> {
    const finished = await this.repo.pruneFinished(this.now() - DAY_MS);
    return finished + (await this.repo.pruneDamaged(this.now() - DAMAGED_KEEP_MS));
  }
}
