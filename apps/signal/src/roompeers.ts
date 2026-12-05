/**
 * The room registry's sockets (`RoomPeers`, under `RoomRegistry`; rooms.ts names the parts): registering one, its hello
 * and the account and name it binds, the allowances a create, join or queue spends, every frame it sends (`handle`), and
 * entering and leaving rooms, with the places a room keeps for watchers. A table `join` is bound to the account the
 * session proved here (`bindUser`).
 */
import { emotePackOf, isQuickChatId, isTableEmoteId, type SeatInfo } from '@mjm/net';
import { cleanField, type BucketTable } from './limits';
import { QUEUE_MESSAGES } from './matchmaking';
import { nameAllowed } from './moderation';
import {
  CLUB_MEMBERS_ONLY,
  CREATE_COOLDOWN,
  HOSTED_DISABLED,
  HOSTED_ONLY,
  JOIN_THROTTLED,
  KEEP_ALIVE_MS,
  ROOM_CLOSED,
  ROOM_UNAVAILABLE,
  ROOM_UNAVAILABLE_CODE,
  SERVER_FULL,
  SESSION_ENDED,
  TABLE_CAP,
  TABLE_CAP_CODE,
  type Inbound,
  type Peer,
  type Room,
  type Socket,
} from './roomcore';
import { RoomTables } from './roomtables';

/**
 * Most peers one room can hold: the four seats plus spare places for players who drop out and
 * rejoin. A player who holds a human seat is always let back in, past this limit.
 */
const MAX_ROOM_PEERS = 12;

/**
 * Places at a hosted table for peers who hold no seat (onlookers, and players about to sit down).
 * An account has one of them at most, however many sockets it opens.
 */
const MAX_ROOM_WATCHERS = 4;

/** Sent to a watcher whose place a player needed, as `{t:'error', code:'closed', message}`. */
export const WATCHER_DROPPED = 'A player needed your place at this table; join again to sit down.';

/** Table frames a quick-match player may not send: the table starts itself and its bots are the server's. */
const QUICK_BLOCKED = new Set(['start', 'add_bot']);
/** Table frames a muted account's are dropped. */
const MUTED_BLOCKED = new Set(['chat', 'emote']);

export abstract class RoomPeers extends RoomTables {
  private perfNow(): number {
    return (this.opts.perfNow ?? (() => performance.now()))();
  }

  /** Spend one token from the account's (or socket's) bucket and, when the address is known, the address's. */
  private allow(peer: Peer, byUser: BucketTable<string>, byIp: BucketTable<string>): boolean {
    if (!byUser.take(peer.userId ? `u:${peer.userId}` : `p:${peer.id}`)) return false;
    return peer.ip === undefined || byIp.take(peer.ip);
  }

  /**
   * For the socket layer, before it spends a database round trip on checking the session again:
   * when the allowance this `create`, `join` or `queue` needs is already spent, the peer is told
   * what `handle` would tell it and this returns true (the frame is done with). Nothing is taken.
   * A frame `handle` would refuse for another reason first (a full server, the table cap, a club's
   * answer) returns false and takes the usual path, so every reply stays what it was.
   */
  throttled(peerId: string, msg: Inbound): boolean {
    const peer = this.peers.get(peerId);
    if (!peer || this.closed || peer.id.startsWith('tmp-')) return false;
    const spent = (byUser: BucketTable<string>, byIp: BucketTable<string>): boolean =>
      !byUser.has(peer.userId ? `u:${peer.userId}` : `p:${peer.id}`) || (peer.ip !== undefined && !byIp.has(peer.ip));
    switch (msg.t) {
      case 'create': {
        if (typeof msg.club === 'string' && msg.club) return false;
        const hosted = msg.hosted === true;
        if (hosted ? !this.opts.allowHosted : !this.opts.allowP2P) return false;
        if (hosted && this.hostedCount() >= this.maxHostedTables()) return false;
        if (hosted && peer.userId && this.openTablesOf(peer.userId) >= this.maxTablesPerUser()) return false;
        if (!spent(this.createsByUser, this.createsByIp)) return false;
        this.error(peer, CREATE_COOLDOWN);
        return true;
      }
      case 'join':
        if (typeof msg.room !== 'string' || !spent(this.joinsByUser, this.joinsByIp)) return false;
        this.error(peer, JOIN_THROTTLED);
        return true;
      case 'queue':
        if (!this.opts.queue || !this.opts.allowHosted || !peer.userId || !spent(this.joinsByUser, this.joinsByIp)) return false;
        peer.socket.send(JSON.stringify({ t: 'queue_error', code: 'rate_limited', message: QUEUE_MESSAGES.rate_limited }));
        return true;
      default:
        return false;
    }
  }

  private newPeerId(prefix: string): string {
    let id = `${prefix}${this.hex(8)}`;
    while (this.peers.has(id)) id = `${prefix}${this.hex(8)}`;
    return id;
  }

  /** Register a new socket; `ip` is the client address (see `clientIp`), used for the per-address limits. */
  connect(socket: Socket, ip?: string): string {
    const id = this.newPeerId('tmp-');
    const peer: Peer = { id, socket, room: null };
    if (ip !== undefined) peer.ip = ip;
    this.peers.set(id, peer);
    return id;
  }

  private error(peer: Peer, message: string, code?: string): void {
    peer.socket.send(JSON.stringify(code ? { t: 'error', code, message } : { t: 'error', message }));
  }

  /**
   * Assign the peer its permanent id (once) and bind the account its session token proved. The
   * socket layer calls this after verifying `{t:'hello', auth}`; without auth, `handle` calls it
   * with no user. Ids are always server-assigned and never change for the life of the socket, so
   * a peer cannot impersonate a departed player or the server-side host ('server-…').
   */
  hello(peerId: string, userId?: string, sessionId?: string, name?: string): string {
    const peer = this.peers.get(peerId);
    if (!peer) return peerId;
    if (peerId.startsWith('tmp-')) {
      const id = this.newPeerId('p-');
      this.peers.delete(peerId);
      peer.id = id;
      this.peers.set(id, peer);
      if (userId) peer.userId = userId;
      if (sessionId) peer.sessionId = sessionId;
      this.setPeerName(id, name);
    }
    // `peerId` is the older name of `id`, kept for clients built before accounts.
    peer.socket.send(JSON.stringify({ t: 'hello', id: peer.id, peerId: peer.id, userId: peer.userId }));
    return peer.id;
  }

  /** The verified account behind a peer, if any. */
  peerUser(peerId: string): string | undefined {
    return this.peers.get(peerId)?.userId;
  }

  /**
   * The account's display name, as the socket layer last read it (at `hello` and before each
   * create or join). A peer with an account always sits down under it, or under the generated
   * default (`Player XXXX`) when the account has no name or the name check refuses it: whatever
   * name the client puts in its table `join` is ignored. Only a peer without an account (relay
   * tests and development) keeps the client's name, cleaned and checked the same way.
   */
  setPeerName(peerId: string, name: string | undefined): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    const clean = cleanField(name, SEAT_NAME_MAX);
    if (clean && nameAllowed(clean)) peer.name = clean;
    else delete peer.name;
  }

  /**
   * Close every socket whose session has ended (code 4401), so a logout, a revocation, an account
   * deletion or a merge takes effect at the table as well as on the API: by session, or every
   * session of a user except `exceptSessionId` (the caller's own, after a link). Returns how many
   * sockets were closed. The seats stay as they are: a player who signs in again reclaims one
   * with the rejoin token like any other reconnect.
   */
  endSessions(which: { sessionId?: string; userId?: string; exceptSessionId?: string }, close: { code: number; reason: string } = { code: SESSION_ENDED, reason: 'Session ended' }): number {
    let n = 0;
    for (const peer of [...this.peers.values()]) {
      if (!peer.sessionId && !peer.userId) continue;
      const bySession = which.sessionId !== undefined && peer.sessionId === which.sessionId;
      const byUser = which.userId !== undefined && peer.userId === which.userId && peer.sessionId !== which.exceptSessionId;
      if (!bySession && !byUser) continue;
      peer.socket.close(close.code, close.reason);
      n++;
    }
    return n;
  }

  /** Handle one inbound message from the peer currently known as `peerId`. Returns the (possibly renamed) peer id. */
  handle(peerId: string, msg: Inbound): string {
    const peer = this.peers.get(peerId);
    if (!peer || this.closed) return peerId;
    switch (msg.t) {
      case 'hello':
        return this.hello(peerId);
      case 'create': {
        if (peer.id.startsWith('tmp-')) return peer.id;
        const club = typeof msg.club === 'string' && msg.club ? msg.club.toUpperCase().slice(0, 8) : undefined;
        // A club table is always hosted by the server.
        const hosted = msg.hosted === true || club !== undefined;
        // A hosted request is never downgraded to a relay-only room the creator would host.
        if (hosted && !this.opts.allowHosted) {
          this.error(peer, HOSTED_DISABLED);
          return peer.id;
        }
        if (!hosted && !this.opts.allowP2P) {
          this.error(peer, HOSTED_ONLY);
          return peer.id;
        }
        if (hosted && this.hostedCount() >= this.maxHostedTables()) {
          this.error(peer, SERVER_FULL);
          return peer.id;
        }
        if (hosted && peer.userId && this.openTablesOf(peer.userId) >= this.maxTablesPerUser()) {
          this.error(peer, TABLE_CAP, TABLE_CAP_CODE);
          return peer.id;
        }
        let rules: unknown = msg.rules;
        let botSkill: unknown = msg.botSkill;
        if (club !== undefined) {
          // Checked before the cooldown, so a refusal does not cost the peer its next create.
          const gate = this.opts.clubs?.openTable(club, peer.userId, msg.rules) ?? { error: CLUB_MEMBERS_ONLY };
          if ('error' in gate) {
            this.error(peer, gate.error);
            return peer.id;
          }
          rules = gate.rules;
          if (gate.botSkill !== undefined) botSkill = gate.botSkill;
        }
        if (!this.allow(peer, this.createsByUser, this.createsByIp)) {
          this.error(peer, CREATE_COOLDOWN);
          return peer.id;
        }
        this.opts.queue?.leave(peer.id);
        this.leave(peer);
        const wanted = typeof msg.room === 'string' ? msg.room : undefined;
        const code = wanted && /^[A-Z0-9]{4,8}$/.test(wanted) && !this.rooms.has(wanted) ? wanted : this.newCode();
        const room: Room = { code, host: peer.id, peers: new Set([peer.id]), createdAt: this.now() };
        if (club !== undefined) room.clubCode = club;
        if (hosted && peer.userId) room.createdBy = peer.userId;
        if (hosted) this.attachTable(room, rules, botSkill);
        this.rooms.set(code, room);
        peer.room = code;
        if (club !== undefined && peer.userId && room.table) {
          try {
            this.opts.clubs?.tableOpened(club, code, peer.userId, room.table.host.rules);
          } catch (e) {
            // The club refused the listing after all (a cap reached in the meantime): no unlisted club table is left open.
            peer.room = null;
            this.closeRoom(room);
            this.error(peer, (e as Error).message);
            return peer.id;
          }
        }
        this.sendRoom(peer, room);
        return peer.id;
      }
      case 'join': {
        if (peer.id.startsWith('tmp-') || typeof msg.room !== 'string') return peer.id;
        if (!this.allow(peer, this.joinsByUser, this.joinsByIp)) {
          this.error(peer, JOIN_THROTTLED);
          return peer.id;
        }
        const room = msg.room.length <= 8 ? this.rooms.get(msg.room.toUpperCase()) : undefined;
        if (!room || !this.hasPlaceFor(room, peer)) {
          this.error(peer, ROOM_UNAVAILABLE, ROOM_UNAVAILABLE_CODE);
          return peer.id;
        }
        if (room.clubCode && !(this.opts.clubs?.mayJoin(room.clubCode, peer.userId) ?? false)) {
          this.error(peer, CLUB_MEMBERS_ONLY);
          return peer.id;
        }
        if (peer.userId && room.evicted?.has(peer.userId)) {
          this.error(peer, ROOM_UNAVAILABLE, ROOM_UNAVAILABLE_CODE);
          return peer.id;
        }
        // A quick-match table is only for the players it was opened for (no onlookers either).
        if (room.quick && !(peer.userId && room.quick.players.has(peer.userId))) {
          this.error(peer, ROOM_UNAVAILABLE, ROOM_UNAVAILABLE_CODE);
          return peer.id;
        }
        this.opts.queue?.leave(peer.id);
        this.leave(peer);
        this.makeRoomFor(room, peer);
        room.peers.add(peer.id);
        if (room.quick) room.quick.emptySince = null;
        peer.room = room.code;
        this.sendRoom(peer, room);
        this.broadcast(room, { t: 'peer', peerId: peer.id, event: 'join' }, peer.id);
        return peer.id;
      }
      case 'to': {
        const room = peer.room ? this.rooms.get(peer.room) : undefined;
        if (!room || typeof msg.to !== 'string') return peer.id;
        const to = msg.to;
        if (room.table && to === room.table.transport.id) {
          const timed = this.opts.actionLatency && isAction(msg.data);
          const t0 = timed ? this.perfNow() : 0;
          const t = tableFrameType(msg.data);
          if (room.quick && t !== undefined && QUICK_BLOCKED.has(t)) return peer.id;
          if (t !== undefined && MUTED_BLOCKED.has(t) && this.opts.isMuted?.(peer.userId)) return peer.id;
          // No free text: only a quick-phrase id or a known emote id goes on to the table.
          if (t === 'chat' && !isQuickChatId(tableFrameField(msg.data, 'text'))) return peer.id;
          if (t === 'emote' && !this.mayEmote(peer, room, msg.data)) return peer.id;
          const data = bindUser(msg.data, peer.userId, peer.name);
          if (t === 'join' && peer.userId) this.opts.emotePacks?.warm?.(peer.userId);
          room.table.transport.receive(peer.id, data);
          // A quick-match table not started yet: a player who leaves it on purpose has turned it
          // down (it is not waited for and may queue again); one who sits down again is back.
          if (room.quick && !room.quick.started && peer.userId && (t === 'leave' || t === 'join')) {
            if (t === 'leave') room.quick.declined.add(peer.userId);
            else room.quick.declined.delete(peer.userId);
            const quickRoom = room;
            queueMicrotask(() => this.autoStart(quickRoom));
          }
          if (timed) this.opts.actionLatency!.record(this.perfNow() - t0);
          return peer.id;
        }
        if (!room.peers.has(to)) return peer.id;
        this.peers.get(to)?.socket.send(JSON.stringify({ t: 'from', from: peer.id, data: msg.data }));
        return peer.id;
      }
      case 'leave':
        this.leave(peer);
        return peer.id;
      case 'ping':
        peer.socket.send(PONG);
        return peer.id;
      case 'queue': {
        if (peer.id.startsWith('tmp-')) return peer.id;
        const refuse = (code: keyof typeof QUEUE_MESSAGES) => peer.socket.send(JSON.stringify({ t: 'queue_error', code, message: QUEUE_MESSAGES[code] }));
        if (!this.opts.queue || !this.opts.allowHosted) return (refuse('unavailable'), peer.id);
        if (!peer.userId) return (refuse('sign_in'), peer.id);
        // The same per-account and per-address allowance as joining a table.
        if (!this.allow(peer, this.joinsByUser, this.joinsByIp)) return (refuse('rate_limited'), peer.id);
        const socket = peer.socket;
        // The address and session let the queue keep two accounts of one address or device apart.
        void this.opts.queue.enqueue({
          peerId: peer.id,
          userId: peer.userId,
          ...(peer.ip !== undefined ? { address: peer.ip } : {}),
          ...(peer.sessionId !== undefined ? { sessionId: peer.sessionId } : {}),
          send: (m) => socket.send(JSON.stringify(m)),
        });
        return peer.id;
      }
      case 'leave_queue':
        this.opts.queue?.leave(peer.id);
        return peer.id;
      default:
        return peer.id;
    }
  }

  /**
   * Whether an `emote` frame goes on to the table now: a free emote always, an emote from a paid
   * pack only when the sender's account owns the pack. While ownership is still being read the
   * frame waits for the answer and is delivered then (if the peer is still at the table).
   */
  private mayEmote(peer: Peer, room: Room, data: unknown): boolean {
    const emote = tableFrameField(data, 'emote');
    if (!isTableEmoteId(emote)) return false;
    const pack = emotePackOf(emote);
    const gate = this.opts.emotePacks;
    if (!pack || !gate) return true;
    if (!peer.userId) return false;
    const owns = gate.owns(peer.userId, pack);
    if (typeof owns === 'boolean') return owns;
    owns.then(
      (ok) => {
        if (ok && !this.closed && peer.room === room.code && this.rooms.get(room.code) === room) room.table?.transport.receive(peer.id, data);
      },
      () => undefined,
    );
    return false;
  }

  disconnect(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.opts.queue?.leave(peerId);
    this.leave(peer);
    this.peers.delete(peerId);
  }

  protected leave(peer: Peer): void {
    if (!peer.room) return;
    const room = this.rooms.get(peer.room);
    peer.room = null;
    if (!room) return;
    room.peers.delete(peer.id);
    this.broadcast(room, { t: 'peer', peerId: peer.id, event: 'leave' });
    room.table?.transport.peerLeft(peer.id);
    // The host role never passes to another peer. A guest promoted to host would hold none of
    // the table's state and could rewrite the game. A relay-only room closes when its host leaves,
    // and the peers still in it are told so and released to create or join another room.
    if (!room.table && peer.id === room.host) {
      const closed = JSON.stringify({ t: 'error', code: 'closed', message: ROOM_CLOSED });
      for (const id of room.peers) {
        const other = this.peers.get(id);
        if (!other) continue;
        other.room = null;
        other.socket.send(closed);
      }
      room.peers.clear();
      this.closeRoom(room);
      return;
    }
    if (room.peers.size === 0) {
      if (room.quick) room.quick.emptySince = this.now();
      if (room.keepAliveUntil !== undefined && room.keepAliveUntil > this.now()) {
        // Give players time to come back (bots play for them, or the table pauses between hands).
        room.keepAliveUntil = this.now() + KEEP_ALIVE_MS;
      } else this.closeRoom(room);
    }
  }

  /**
   * Whether `peer` may enter `room`: always when its account holds a human seat there (a player
   * coming back after a drop). Otherwise it would be a watcher, a peer without a seat, and an
   * account gets one watcher place however many sockets it opens: a second one is refused. While
   * the table is in its lobby with a seat still open, a would-be player is always admitted (if the
   * room is at its limit, `makeRoomFor` gives it the place of the longest-idle watcher), so idle
   * sockets can never keep invited players out. Past that, the room holds `MAX_ROOM_PEERS` peers
   * and a hosted table `MAX_ROOM_WATCHERS` watchers.
   */
  private hasPlaceFor(room: Room, peer: Peer): boolean {
    if (room.peers.has(peer.id)) return true;
    const host = room.table?.host;
    if (!host) return room.peers.size < MAX_ROOM_PEERS;
    const seats = host.seatInfo();
    if (peer.userId && seats.some((s) => !s.isBot && s.userId === peer.userId)) return true;
    const watchers = this.watchersOf(room, seats);
    const key = watcherKey(peer);
    if (watchers.some((w) => watcherKey(w) === key)) return false;
    if (host.phase === 'lobby' && seats.some(isOpenSeat)) return true;
    if (room.peers.size >= MAX_ROOM_PEERS) return false;
    return watchers.length < MAX_ROOM_WATCHERS;
  }

  /** The peers in a hosted room that hold no seat, longest in the room first. */
  private watchersOf(room: Room, seats: SeatInfo[]): Peer[] {
    const seated = new Set(seats.filter((s) => !s.isBot && s.peerId).map((s) => s.peerId));
    const watchers: Peer[] = [];
    for (const id of room.peers) {
      const p = seated.has(id) ? undefined : this.peers.get(id);
      if (p) watchers.push(p);
    }
    return watchers;
  }

  /**
   * Called once `peer` is certain to enter `room`: when the room is at `MAX_ROOM_PEERS` (only a
   * would-be player coming to a lobby with an open seat, or a seated player coming back, gets this
   * far then), the watchers that have been there longest without sitting down are told
   * (`{t:'error', code:'closed', message: WATCHER_DROPPED}`) and leave the room, so many idle
   * accounts cannot fill a table's room either.
   */
  private makeRoomFor(room: Room, peer: Peer): void {
    if (!room.table || room.peers.has(peer.id) || room.peers.size < MAX_ROOM_PEERS) return;
    const dropped = JSON.stringify({ t: 'error', code: 'closed', message: WATCHER_DROPPED });
    for (const w of this.watchersOf(room, room.table.host.seatInfo())) {
      if (room.peers.size < MAX_ROOM_PEERS) break;
      if (w.id === peer.id) continue;
      w.socket.send(dropped);
      this.leave(w);
    }
  }

  private sendRoom(peer: Peer, room: Room): void {
    const peers = [...room.peers];
    if (room.table) peers.push(room.table.transport.id);
    peer.socket.send(JSON.stringify({ t: 'room', room: room.code, peers, host: room.host }));
  }

  /** @internal */
  broadcast(room: Room, msg: unknown, except?: string): void {
    const json = JSON.stringify(msg);
    for (const id of room.peers) if (id !== except) this.peers.get(id)?.socket.send(json);
  }
}

/** The `t` of a table frame (`{ch:'game', msg:{t}}`), if it is one. */
function tableFrameType(data: unknown): string | undefined {
  const env = data as { ch?: unknown; msg?: { t?: unknown } } | null;
  if (!env || typeof env !== 'object' || env.ch !== 'game' || !env.msg || typeof env.msg !== 'object') return undefined;
  return typeof env.msg.t === 'string' ? env.msg.t : undefined;
}

/** One field of a table frame's message (`{ch:'game', msg:{[field]}}`). */
function tableFrameField(data: unknown, field: string): unknown {
  return (data as { msg?: Record<string, unknown> } | null)?.msg?.[field];
}

/** A game action for the table (`{ch:'game', msg:{t:'action'}}`). */
function isAction(data: unknown): boolean {
  const env = data as { ch?: unknown; msg?: { t?: unknown } } | null;
  return !!env && typeof env === 'object' && env.ch === 'game' && !!env.msg && typeof env.msg === 'object' && env.msg.t === 'action';
}

const PONG = JSON.stringify({ t: 'pong' });

/** What a peer without a seat counts as among a table's watchers: its account, or the socket itself without one. */
function watcherKey(peer: Peer): string {
  return peer.userId ? `u:${peer.userId}` : `p:${peer.id}`;
}

/** A seat nobody holds: not a bot's, no connection, and no player (connected or away) bound to it. */
function isOpenSeat(s: SeatInfo): boolean {
  return !s.isBot && !s.peerId && !s.userId && s.name === '';
}

/** Longest seat name and avatar id the table keeps. */
const SEAT_NAME_MAX = 24;
const AVATAR_MAX = 8;

/** The seat name of an account that has no usable display name: `Player` and the first four hex digits of its id. */
export function defaultSeatName(userId: string): string {
  return `Player ${userId.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
}

/**
 * The table's `join` carries the verified account, never the one the client claims, so the host
 * (which reads `msg.userId`) binds the seat to the user the session proved. An unauthenticated
 * peer's claim is dropped. An account's seat name is its display name (`accountName`, already
 * cleaned and checked by `setPeerName`) or the generated default, never the name in the frame;
 * a peer without an account keeps the frame's name, cleaned like every other piece of free text
 * (a NUL in a seat name used to stop the table's snapshot being saved) and dropped when the name
 * check refuses it. Avatars are cleaned too.
 */
function bindUser(data: unknown, userId: string | undefined, accountName?: string): unknown {
  const env = data as { ch?: unknown; msg?: unknown } | null;
  if (!env || typeof env !== 'object' || env.ch !== 'game' || !env.msg || typeof env.msg !== 'object') return data;
  const t = (env.msg as { t?: unknown }).t;
  if (t !== 'join') return data;
  const msg: Record<string, unknown> = { ...(env.msg as Record<string, unknown>) };
  if (userId) msg.userId = userId;
  else delete msg.userId;
  let name = accountName || (userId ? defaultSeatName(userId) : '');
  if (!name && typeof msg.name === 'string') {
    const claimed = cleanField(msg.name, SEAT_NAME_MAX);
    if (claimed && nameAllowed(claimed)) name = claimed;
  }
  if (name) msg.name = name;
  else delete msg.name;
  if (typeof msg.avatar === 'string') {
    const avatar = cleanField(msg.avatar, AVATAR_MAX);
    if (avatar) msg.avatar = avatar;
    else delete msg.avatar;
  }
  return { ...env, msg };
}
