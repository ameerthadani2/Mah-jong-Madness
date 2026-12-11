/**
 * What the room registry keeps (`RoomCore`, the base of `RoomRegistry`; rooms.ts names the parts): the sockets and rooms
 * it holds, with what each record is for, the sentences and close codes a socket is sent, the registry's options, its
 * constructor, and the steps every part takes: the clock, the caps, a new code, a room's peers, closing a room. A table
 * the server hosts reaches its room through `ServerTransport`, here too.
 */
import type { HostEvent, TableHost, Transport, Unsubscribe } from '@mjm/net';
import { randomHex, type BotSkill, type RuleSet } from '@mjm/engine';
import { uniqueCode, type HexSource } from './codes';
import { LIMITS } from './config';
import { BucketTable } from './limits';
import type { QueueGate } from './matchmaking';
import type { LatencyWindow } from './metrics';
import type { EmotePackGate } from './emotepacks';

export interface Socket {
  send(json: string): void;
  /** Close the connection; `code` and `reason` go out in the close frame when given. */
  close(code?: number, reason?: string): void;
}

export type Inbound =
  | { t: 'hello'; auth?: unknown }
  | { t: 'create'; room?: string; hosted?: boolean; rules?: Partial<RuleSet>; botSkill?: BotSkill | string; club?: string }
  | { t: 'join'; room: string }
  | { t: 'to'; to: string; data: unknown }
  | { t: 'leave' }
  /** The client's heartbeat; answered with `{t:'pong'}`. */
  | { t: 'ping' }
  /** Ask for a quick match (matchmaking.ts); `preset` is reserved, only 'normal' exists. */
  | { t: 'queue'; preset?: string }
  | { t: 'leave_queue' };

export interface Peer {
  id: string;
  socket: Socket;
  room: string | null;
  /** The account behind the socket, verified from its session token in `hello` (absent only without auth). */
  userId?: string;
  /** The session that proved `userId`; a logout or revocation of it closes the socket (see `endSessions`). */
  sessionId?: string;
  /** The client address the socket came from, for the per-IP create and join buckets (absent in unit tests). */
  ip?: string;
  /** The account's display name, cleaned and passed by the name check; when set it is the name the peer sits down under. */
  name?: string;
}

export interface Room {
  code: string;
  host: string;
  peers: Set<string>;
  createdAt: number;
  /** Present when the server itself hosts the table (neutral host mode). */
  table?: { host: TableHost; transport: ServerTransport };
  /** A room with no peers stays alive until this time (refreshed while a human holds a seat). */
  keepAliveUntil?: number;
  /** Opened through the API or restored from a snapshot: kept alive even before anyone has sat down. */
  pinned?: boolean;
  /** The club this table belongs to; only its members may join. */
  clubCode?: string;
  /** The account that opened the table; counts towards that account's `maxTablesPerUser`. */
  createdBy?: string;
  /** Accounts the club took off this table: they may not come back to it. */
  evicted?: Set<string>;
  /**
   * A quick-match table: only these accounts may enter, and it starts by itself (see `autoStart`).
   * `emptySince` is when its last peer left (or when it was opened or restored), null while anyone
   * is connected: once started it closes `QUICK_ABANDONED_MS` after that.
   */
  /**
   * `linked`: the pairs of players that queued from one address or one device (a table opened with
   * one is not rated). `declined`: players who left the table on purpose before it started; it does
   * not wait for them, and they may queue again (`quickTableOf`).
   */
  quick?: { players: Set<string>; linked: Array<[string, string]>; startBy: number; started: boolean; emptySince: number | null; declined: Set<string> };
}

/**
 * Membership checks for club tables, supplied by the server (the registry knows nothing of clubs).
 * Every method is synchronous because the club registry keeps its clubs in memory.
 */
export interface ClubGate {
  /**
   * The rules a new table for this club should use (the house rules for a member) and its bots'
   * strength (the club's, replacing the opener's choice), or the reason the user may not open one.
   */
  openTable(clubCode: string, userId: string | undefined, rules: unknown): { rules: RuleSet; botSkill?: BotSkill } | { error: string };
  /** Called once the room exists, to list the table in the club. */
  tableOpened(clubCode: string, roomCode: string, userId: string, rules: RuleSet): void;
  /** True when the user is a full member of the club (pending requests do not count). */
  mayJoin(clubCode: string, userId: string | undefined): boolean;
  /** True when the user is the club's owner or an admin: they may add bots and start any of its tables. */
  isAdmin?(clubCode: string, userId: string | undefined): boolean;
}

export interface RoomEvent {
  room: string;
  event: HostEvent;
}

/** Sent whether a code does not exist or the room is full, so the reply does not reveal which codes are live. */
export const ROOM_UNAVAILABLE = 'Room not found or full';
/** The `code` on the error frame carrying `ROOM_UNAVAILABLE`, so a client can tell a dead table from a transient failure. */
export const ROOM_UNAVAILABLE_CODE = 'room_unavailable';
/** WebSocket close code for a socket whose session has ended (logout, revocation, deletion, expiry); the same code a bad `hello` gets. */
export const SESSION_ENDED = 4401;
/** WebSocket close code for a socket whose account a moderator banned (and for a banned account's `hello`). */
export const BANNED_CLOSE_CODE = 4403;
export const HOSTED_ONLY = 'Only server-hosted tables can be created';
/** Sent for a hosted create while `HOST_TABLES=0`, instead of quietly opening a relay-only room. */
export const HOSTED_DISABLED = 'Hosted tables are disabled';
/** Sent to the peers left in a relay-only room when its host leaves, as `{t:'error', code:'closed', message}`. */
export const ROOM_CLOSED = 'The host left, so the room has closed';
export const CREATE_COOLDOWN = 'Please wait a few seconds before creating another room';
export const JOIN_THROTTLED = 'Too many join attempts; please wait a few seconds';
export const SERVER_FULL = 'The server is full right now; please try again in a few minutes';
/** Sent when an account already has `maxTablesPerUser` tables open, as `{t:'error', code:'table_cap', message}`. */
export const TABLE_CAP = 'You already have the most tables open; finish or leave one first';
export const TABLE_CAP_CODE = 'table_cap';
/** Sent when a user who is not a full member of the club tries to open or join one of its tables. */
export const CLUB_MEMBERS_ONLY = 'Join the club first';
/** Sent to everyone at a club table its owner or an admin closed, as `{t:'error', code:'closed', message}`. */
export const TABLE_CLOSED_BY_CLUB = 'The club closed this table.';
/** Sent to a player the club took off a table, as `{t:'error', code:'closed', message}` (and `code:'evicted'` from the table). */
export const EVICTED_BY_CLUB = 'The club removed you from this table.';

/** How long a table with nobody connected is kept after its last activity while a human holds a seat. */
export const KEEP_ALIVE_MS = 15 * 60_000;

export interface RoomRegistryOptions {
  /** Let the server host tables itself. Unless `allowP2P` is set, these are the only rooms players can create. */
  allowHosted?: boolean;
  /** Allow rooms the server only relays, with a peer acting as host. For development and tests only. */
  allowP2P?: boolean;
  /** Maximum number of tables hosted at once (default 500). */
  maxHostedTables?: number;
  /** Maximum number of unfinished tables one account may have opened (default `DEFAULT_MAX_TABLES_PER_USER`). */
  maxTablesPerUser?: number;
  /**
   * The clock (ms) for the registry's own timers and limits, and, when given, for the tables it
   * hosts. Without it a hosted table keeps time by `steadyClock()`: the wall time when the table
   * opened, moved on by the monotonic clock, so a server clock set back or forward moves none of its
   * stamps or deadlines.
   */
  now?: () => number;
  /** Secure random source for room codes and peer ids. Injected in tests. */
  randomHex?: HexSource;
  /** Delay before a hosted table's bot acts (default 600 ms; 0 in tests). */
  botDelayMs?: number;
  /** Membership checks for club tables. Without it, a `create` naming a club is refused. */
  clubs?: ClubGate;
  /**
   * Records how long a hosted table takes from a player's action arriving to the resulting state
   * having been sent (the host handles an action and broadcasts synchronously). Shown on `/health`.
   */
  actionLatency?: LatencyWindow;
  /** High-resolution clock in milliseconds for `actionLatency` (default `performance.now`). */
  perfNow?: () => number;
  /** The quick-match queue (matchmaking.ts). Without it, `{t:'queue'}` is refused as unavailable. */
  queue?: QueueGate;
  /** Accounts whose chat lines and emotes are dropped at every table (a moderator's mute). */
  isMuted?: (userId: string | undefined) => boolean;
  /**
   * Who owns which paid emote pack. With it, an emote from a pack is relayed only when the
   * sender's account owns that pack; without it (tests of the relay alone) every known emote is.
   */
  emotePacks?: EmotePackGate;
}

/** Default for `RoomRegistryOptions.maxTablesPerUser` (`MAX_TABLES_PER_USER`). */
export const DEFAULT_MAX_TABLES_PER_USER = 3;

export abstract class RoomCore {
  protected readonly peers = new Map<string, Peer>();
  protected readonly rooms = new Map<string, Room>();
  protected readonly eventHandlers = new Set<(ev: RoomEvent) => void>();
  protected readonly changeHandlers = new Set<(room: string) => void>();
  /** Holds a hosted table's result back until its snapshot is written (`setResultGate`); none: shown at once. */
  protected resultGate: ((room: string, release: () => void) => void) | null = null;
  protected readonly hex: HexSource;
  protected closed = false;
  /**
   * Create and join allowances, kept per account (or per socket for a peer with no account) and
   * per client address, so reconnecting does not refill them and many guest accounts from one
   * address share one allowance.
   */
  protected readonly createsByUser: BucketTable<string>;
  protected readonly createsByIp: BucketTable<string>;
  protected readonly joinsByUser: BucketTable<string>;
  protected readonly joinsByIp: BucketTable<string>;
  constructor(protected readonly opts: RoomRegistryOptions = {}) {
    this.hex = opts.randomHex ?? randomHex;
    const now = () => this.now();
    this.createsByUser = new BucketTable(1, 1000 / LIMITS.createCooldownMs, { now });
    this.createsByIp = new BucketTable(LIMITS.createsPerIpPerMinute, LIMITS.createsPerIpPerMinute / 60, { now });
    this.joinsByUser = new BucketTable(LIMITS.joinsPerWindow, (LIMITS.joinsPerWindow * 1000) / LIMITS.joinWindowMs, { now });
    this.joinsByIp = new BucketTable(LIMITS.joinsPerIpPerWindow, (LIMITS.joinsPerIpPerWindow * 1000) / LIMITS.joinWindowMs, { now });
  }

  /** Subscribe to events from server-hosted tables (for club standings). */
  onRoomEvent(cb: (ev: RoomEvent) => void): () => void {
    this.eventHandlers.add(cb);
    return () => this.eventHandlers.delete(cb);
  }

  /**
   * Hold the result of each hand a hosted table ends back from its players until `gate` calls `release` (`HostOptions.holdResult`):
   * the persister releases it once the hand-end snapshot is written. Returns the undo.
   */
  setResultGate(gate: (room: string, release: () => void) => void): () => void {
    this.resultGate = gate;
    return () => {
      if (this.resultGate === gate) this.resultGate = null;
    };
  }

  /** Subscribe to every state change of a hosted table (for snapshots). Fires synchronously, often. */
  onTableChange(cb: (room: string) => void): () => void {
    this.changeHandlers.add(cb);
    return () => this.changeHandlers.delete(cb);
  }

  protected now(): number {
    return (this.opts.now ?? Date.now)();
  }

  protected maxHostedTables(): number {
    return this.opts.maxHostedTables ?? 500;
  }

  protected hostedCount(): number {
    let n = 0;
    for (const r of this.rooms.values()) if (r.table) n++;
    return n;
  }

  protected maxTablesPerUser(): number {
    return this.opts.maxTablesPerUser ?? DEFAULT_MAX_TABLES_PER_USER;
  }

  /** Hosted tables this account opened that have not finished (a finished match no longer counts). */
  openTablesOf(userId: string): number {
    let n = 0;
    for (const r of this.rooms.values()) if (r.table && r.createdBy === userId && r.table.host.phase !== 'match_over') n++;
    return n;
  }

  newCode(len = 6): string {
    return uniqueCode((c) => this.rooms.has(c), len, this.hex);
  }

  /** @internal used by ServerTransport */
  sendFromServer(roomCode: string, serverId: string, to: string, data: unknown): void {
    const room = this.rooms.get(roomCode);
    if (!room || !room.peers.has(to)) return;
    this.peers.get(to)?.socket.send(JSON.stringify({ t: 'from', from: serverId, data: { ch: 'game', msg: data } }));
  }

  roomPeers(code: string): string[] {
    return [...(this.rooms.get(code)?.peers ?? [])];
  }

  stats(): { peers: number; rooms: number; hostedTables: number } {
    return { peers: this.peers.size, rooms: this.rooms.size, hostedTables: this.hostedCount() };
  }

  protected closeRoom(room: Room): void {
    room.table?.host.close();
    this.rooms.delete(room.code);
    for (const h of this.eventHandlers) h({ room: room.code, event: { type: 'match_over', roomCode: room.code, matchId: room.table?.host.matchId ?? '', seats: room.table?.host.seatInfo() ?? [], scores: room.table?.host.match().scores ?? [], handNumber: -1, handsWon: room.table?.host.handsWon() ?? [0, 0, 0, 0] } });
  }
}

/** Transport for a table hosted by the server itself: a virtual peer inside the room. */
export class ServerTransport implements Transport {
  private readonly msgHandlers = new Set<(from: string, msg: unknown) => void>();
  private readonly peerHandlers = new Set<(peerId: string, event: 'join' | 'leave') => void>();
  constructor(
    private readonly registry: RoomCore,
    private readonly roomCode: string,
    public readonly id: string,
  ) {}
  send(to: string, msg: unknown): void {
    this.registry.sendFromServer(this.roomCode, this.id, to, msg);
  }
  onMessage(cb: (from: string, msg: unknown) => void): Unsubscribe {
    this.msgHandlers.add(cb);
    return () => this.msgHandlers.delete(cb);
  }
  onPeer(cb: (peerId: string, event: 'join' | 'leave') => void): Unsubscribe {
    this.peerHandlers.add(cb);
    return () => this.peerHandlers.delete(cb);
  }
  peers(): string[] {
    return this.registry.roomPeers(this.roomCode);
  }
  close(): void {
    this.msgHandlers.clear();
    this.peerHandlers.clear();
  }
  /** @internal */
  receive(from: string, data: unknown): void {
    const env = data as { ch?: string; msg?: unknown };
    if (!env || typeof env !== 'object' || env.ch !== 'game') return;
    for (const h of this.msgHandlers) {
      try {
        h(from, env.msg);
      } catch {
        /* a misbehaving peer must not break the table for others */
      }
    }
  }
  /** @internal */
  peerLeft(peerId: string): void {
    for (const h of this.peerHandlers) h(peerId, 'leave');
  }
}
