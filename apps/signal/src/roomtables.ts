/**
 * Opening the tables the server hosts (`RoomTables`, under `RoomRegistry`; rooms.ts names the parts): a hosted room
 * opened from the API or restored from its snapshot, and its table with the bots' strength and who controls it; a
 * quick-match table, the one an account is still at, and its start; and what opening a table is charged.
 */
import { steadyClock, TableHost, type SerializedHost } from '@mjm/net';
import { BOT_SKILLS, sanitizeRules, type BotSkill } from '@mjm/engine';
import { HOSTED_DISABLED, KEEP_ALIVE_MS, RoomCore, SERVER_FULL, ServerTransport, TABLE_CAP, type Peer, type Room } from './roomcore';

/** The key of a socket's account in the create allowance: its account, or the socket itself without one. */
const createKey = (peer: Peer): string => (peer.userId ? `u:${peer.userId}` : `p:${peer.id}`);

/** Thrown by `createHostedRoom` when the server cannot open another table. */
export class RoomLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoomLimitError';
  }
}

export function isBotSkill(v: unknown): v is BotSkill {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(BOT_SKILLS, v);
}

export interface HostedRoomOptions {
  code?: string;
  rules?: unknown;
  botSkill?: unknown;
  keepAliveMs?: number;
  /** The club the table belongs to. */
  clubCode?: string;
  /**
   * The account opening the table. A new table is refused with `TABLE_CAP` once that account has
   * `maxTablesPerUser` unfinished tables; a restored one keeps its creator without the check.
   */
  createdBy?: string;
  /** Resume a table from its snapshot (after a restart). The room keeps the snapshot's code. */
  restore?: SerializedHost;
  /**
   * A quick-match table for these accounts: nobody else may enter it, no player may start it or
   * add bots, and it starts by itself once every one of them has sat down, or `startAfterMs`
   * after it opened with bots in the seats still empty (closed instead if nobody came).
   */
  quickMatch?: { players: string[]; linked?: Array<[string, string]>; startAfterMs?: number };
  /** Accounts taken off this table before a restart (from its snapshot): they still may not come back. */
  evicted?: string[];
}

/** How long a quick-match table waits for its players before it starts with bots in the empty seats. */
export const QUICK_START_MS = 15_000;
/**
 * How long a started quick-match table lives with none of its players connected. Much shorter
 * than `KEEP_ALIVE_MS`: nobody else can enter it, so once its humans are gone it is only bots
 * playing each other and a place taken from the server's table cap. The wait is for a player
 * whose connection dropped; when every player left on purpose the table closes at once.
 */
export const QUICK_ABANDONED_MS = 2 * 60_000;

export abstract class RoomTables extends RoomCore {
  /**
   * Create a server-hosted room with no peers yet: a club table opened from the API, or a table
   * restored from its snapshot after a restart. A restored table keeps its code; if that code is
   * malformed or already live, this throws rather than resume the table under another code. A
   * restored table is never refused for `maxHostedTables` or `maxTablesPerUser`: the caps govern
   * opening new tables only.
   */
  createHostedRoom(opts: HostedRoomOptions = {}): string {
    if (!this.opts.allowHosted) throw new RoomLimitError(HOSTED_DISABLED);
    // The cap governs opening new tables only: a live table restored at boot is never refused
    // for it (the cap may have been lowered), so no match in progress ends with a restart.
    if (!opts.restore && this.hostedCount() >= this.maxHostedTables()) throw new RoomLimitError(SERVER_FULL);
    if (!opts.restore && opts.createdBy && this.openTablesOf(opts.createdBy) >= this.maxTablesPerUser()) throw new RoomLimitError(TABLE_CAP);
    const wanted = opts.restore ? opts.restore.roomCode : opts.code;
    const usable = typeof wanted === 'string' && /^[A-Z0-9]{4,8}$/.test(wanted) && !this.rooms.has(wanted);
    if (opts.restore && !usable) throw new Error(`Cannot restore table ${String(wanted)}: the code is malformed or in use`);
    const code = usable ? wanted : this.newCode();
    const room: Room = { code, host: '', peers: new Set(), createdAt: this.now(), keepAliveUntil: this.now() + (opts.keepAliveMs ?? KEEP_ALIVE_MS), pinned: true };
    if (opts.clubCode) room.clubCode = opts.clubCode.toUpperCase();
    if (opts.createdBy) room.createdBy = opts.createdBy;
    if (opts.evicted?.length) room.evicted = new Set(opts.evicted);
    if (opts.quickMatch) room.quick = { players: new Set(opts.quickMatch.players), linked: (opts.quickMatch.linked ?? []).map(([a, b]): [string, string] => [a, b]), startBy: this.now() + (opts.quickMatch.startAfterMs ?? QUICK_START_MS), started: false, emptySince: this.now(), declined: new Set() };
    this.attachTable(room, opts.rules, opts.botSkill, opts.restore);
    this.rooms.set(code, room);
    return code;
  }

  /**
   * Open a quick-match table for a matched group (decision 3): the default rules at Normal speed,
   * Club bots, restricted to these accounts, never a club table. It is not counted against
   * anyone's `maxTablesPerUser`; the queue keeps quick-match tables in bounds instead (one per
   * account at a time, `quickTableOf`, and each one charged like a create, `chargeQuickMatch`),
   * and a started one closes `QUICK_ABANDONED_MS` after its last player disconnected (at once
   * when they all left on purpose).
   */
  createQuickMatchRoom(players: string[], opts: { startAfterMs?: number; linked?: Array<[string, string]> } = {}): string {
    return this.createHostedRoom({ botSkill: 'club', quickMatch: { players, linked: opts.linked, startAfterMs: opts.startAfterMs } });
  }

  /**
   * The unfinished quick-match table this account is still at, if any: one it holds a seat at
   * (connected or not), or one that has not started and is waiting for it to sit down. A seat the
   * player left on purpose (the table's `leave`, which the app sends when the player abandons the
   * match; a bot plays it from then on) does not count, and nor does a table it left on purpose
   * before it started (`declined`): that player may queue for another table, which is charged like
   * any other (`chargeQuickMatch`). A dropped connection is not a leave.
   */
  quickTableOf(userId: string): string | undefined {
    for (const r of this.rooms.values()) {
      if (!r.quick || !r.table || !r.quick.players.has(userId) || r.table.host.phase === 'match_over') continue;
      if (!r.quick.started && !r.quick.declined.has(userId)) return r.code;
      if (r.table.host.seatInfo().some((s) => !s.isBot && s.userId === userId && !s.left)) return r.code;
    }
    return undefined;
  }

  /**
   * Charge a quick-match table to the sockets it is opened for: one create from each account's
   * allowance and one from each distinct address (the same buckets a `create` spends). Returns
   * the peer ids that had none left; the queue keeps those waiting and seats the others. Nothing
   * is spent for a socket that is refused: an account held back only by its address keeps its own
   * allowance, so its wait is the address's alone (`quickCooldown`).
   */
  chargeQuickMatch(peerIds: string[]): string[] {
    const refused: string[] = [];
    const byIp = new Map<string, Peer[]>();
    const paid: Peer[] = [];
    for (const id of peerIds) {
      const peer = this.peers.get(id);
      if (!peer) continue;
      if (!this.createsByUser.has(createKey(peer))) refused.push(id);
      else if (peer.ip !== undefined) byIp.set(peer.ip, [...(byIp.get(peer.ip) ?? []), peer]);
      else paid.push(peer);
    }
    for (const [ip, peers] of byIp) {
      if (!this.createsByIp.take(ip)) refused.push(...peers.map((p) => p.id));
      else paid.push(...peers);
    }
    for (const peer of paid) this.createsByUser.take(createKey(peer));
    return refused;
  }

  /**
   * How long until a quick-match table can be charged to this socket (`chargeQuickMatch`): until
   * its account's create allowance and its address's both hold one again (0 when they do now),
   * and which of the two holds it back the longer (`account` when neither does).
   */
  quickCooldown(peerId: string): { ms: number; by: 'account' | 'address' } {
    const peer = this.peers.get(peerId);
    if (!peer) return { ms: 0, by: 'account' };
    const byUser = this.createsByUser.msUntil(createKey(peer));
    const byIp = peer.ip !== undefined ? this.createsByIp.msUntil(peer.ip) : 0;
    return byIp > byUser ? { ms: byIp, by: 'address' } : { ms: byUser, by: 'account' };
  }

  /**
   * Charge a table opened outside the socket (a club table over the HTTP API) like a `create`: one
   * from the account's allowance (one per `createCooldownMs`) and one from the address's
   * (`createsPerIpPerMinute`), the same buckets a socket `create` and a quick-match table spend.
   * False when either is spent; the caller answers 429 and opens nothing. Call it after every
   * other check that can refuse the table, so a refusal does not cost the next create. A table
   * `createHostedRoom` is about to refuse (hosting off, the server full, the account at its table
   * cap) is not charged either: that refusal is the answer.
   */
  chargeCreate(userId: string, ip?: string): boolean {
    if (!this.opts.allowHosted || this.hostedCount() >= this.maxHostedTables() || this.openTablesOf(userId) >= this.maxTablesPerUser()) return true;
    if (!this.createsByUser.take(`u:${userId}`)) return false;
    return ip === undefined || this.createsByIp.take(ip);
  }

  /** The accounts a quick-match table was opened for (undefined for any other room); for its snapshot. */
  quickPlayersOf(code: string): string[] | undefined {
    const quick = this.rooms.get(code.toUpperCase())?.quick;
    return quick ? [...quick.players] : undefined;
  }

  /** The pairs of a quick-match table's players that queued from one address or device (undefined for any other room); for the rating and the snapshot. */
  quickLinkedOf(code: string): Array<[string, string]> | undefined {
    const quick = this.rooms.get(code.toUpperCase())?.quick;
    return quick ? quick.linked.map(([a, b]): [string, string] => [a, b]) : undefined;
  }

  /** The accounts taken off a table, which may not come back to it (undefined when there are none); for its snapshot. */
  evictedOf(code: string): string[] | undefined {
    const evicted = this.rooms.get(code.toUpperCase())?.evicted;
    return evicted?.size ? [...evicted] : undefined;
  }

  /** Whether a room is a quick-match table. */
  isQuickMatch(code: string): boolean {
    return this.rooms.get(code.toUpperCase())?.quick !== undefined;
  }

  /**
   * Start a quick-match table once every matched player holds a connected seat (those who left it
   * on purpose before it started are not waited for), or at its deadline with whoever came (bots
   * take the other seats); with nobody there by then, or once every player has left it, it closes.
   */
  protected autoStart(room: Room): void {
    const quick = room.quick;
    const host = room.table?.host;
    if (!quick || quick.started || !host || !this.rooms.has(room.code)) return;
    if (host.phase !== 'lobby') {
      quick.started = true;
      return;
    }
    const seated = new Set(host.seatInfo().filter((s) => !s.isBot && s.connected && s.userId).map((s) => s.userId!));
    const everyone = [...quick.players].every((id) => seated.has(id) || quick.declined.has(id));
    if (!everyone && this.now() < quick.startBy) return;
    quick.started = true;
    if (seated.size === 0) {
      this.closeRoom(room);
      return;
    }
    try {
      host.start();
    } catch {
      /* the table refused to start (it never should with bots to fill it) */
    }
  }

  /** Rules and bot skill come in from the network, so both are sanitised before the table sees them. */
  protected attachTable(room: Room, rules: unknown, botSkill: unknown, restore?: SerializedHost): void {
    const transport = new ServerTransport(this, room.code, `server-${room.code}`);
    const host = new TableHost(transport, {
      roomCode: room.code,
      rules: sanitizeRules(rules),
      botDelayMs: this.opts.botDelayMs ?? 600,
      botSkill: isBotSkill(botSkill) ? botSkill : undefined,
      now: this.opts.now ?? steadyClock(),
      restore,
      isController: this.controllersOf(room),
      // The user id in a table join is the account the socket's session proved (`bindUser`), never the client's claim: an account may take its own seat back without the rejoin token.
      verifiedUserIds: true,
      // A hand's result goes out once the snapshot of the table at that point is written (`setResultGate`, persist.ts).
      holdResult: (release) => {
        const gate = this.resultGate;
        if (gate) gate(room.code, release);
        else release();
      },
    });
    host.onEvent((event) => {
      // While a human holds a seat (connected or not) the table lives 15 minutes past its last activity.
      // A room opened over the socket with nobody seated any more closes as soon as its last peer leaves.
      if (event.seats.some((s) => !s.isBot && s.name !== '')) room.keepAliveUntil = this.now() + KEEP_ALIVE_MS;
      else if (!room.pinned) room.keepAliveUntil = undefined;
      for (const h of this.eventHandlers) h({ room: room.code, event });
      // A player sat down at a quick-match table: start it once this frame has been handled.
      if (room.quick && !room.quick.started && event.type === 'lobby') queueMicrotask(() => this.autoStart(room));
    });
    host.onChange(() => {
      for (const h of this.changeHandlers) h(room.code);
    });
    room.table = { host, transport };
    room.host = transport.id;
  }

  /**
   * Who may add bots and start at this table (see `HostOptions.isController`): its opener, and at
   * a club table the club's owner and admins as the club says now. A table opened without an
   * account has no controllers (anyone seated may).
   */
  private controllersOf(room: Room): ((userId: string | undefined) => boolean) | undefined {
    if (!room.createdBy) return undefined;
    return (userId) => {
      if (!userId) return false;
      if (userId === room.createdBy) return true;
      return room.clubCode !== undefined && (this.opts.clubs?.isAdmin?.(room.clubCode, userId) ?? false);
    };
  }
}
