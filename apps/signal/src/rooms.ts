/**
 * Room registry and message routing, independent of the WebSocket layer so it
 * can be unit-tested. Rooms are identified by short codes players can read out
 * loud (PokerBros-style club/table codes).
 *
 * The registry is split by concern. `RoomRegistry` is this file: what the rest of the server does to the tables it
 * hosts (the timers, a club closing a table or taking an account off one, the lookups, and stopping for a restart). It is
 * built on three layers of the same object, one file each: `roomcore.ts` (everything it keeps, the sentences a socket is
 * sent, and `ServerTransport`, through which a hosted table reaches its room), `roomtables.ts` (opening hosted and
 * quick-match tables) and `roompeers.ts` (each socket: its hello, its frames, and entering and leaving rooms). Who owns
 * which paid emote pack is in `emotepacks.ts`. This file exports what it exported before.
 */
import type { TableHost } from '@mjm/net';
import { EVICTED_BY_CLUB, TABLE_CLOSED_BY_CLUB } from './roomcore';
import { QUICK_ABANDONED_MS } from './roomtables';
import { RoomPeers } from './roompeers';

export {
  BANNED_CLOSE_CODE,
  CLUB_MEMBERS_ONLY,
  CREATE_COOLDOWN,
  DEFAULT_MAX_TABLES_PER_USER,
  EVICTED_BY_CLUB,
  HOSTED_DISABLED,
  HOSTED_ONLY,
  JOIN_THROTTLED,
  KEEP_ALIVE_MS,
  ROOM_CLOSED,
  ROOM_UNAVAILABLE,
  ROOM_UNAVAILABLE_CODE,
  SERVER_FULL,
  SESSION_ENDED,
  ServerTransport,
  TABLE_CAP,
  TABLE_CAP_CODE,
  TABLE_CLOSED_BY_CLUB,
  type ClubGate,
  type Inbound,
  type RoomEvent,
  type RoomRegistryOptions,
  type Socket,
} from './roomcore';
export { isBotSkill, QUICK_ABANDONED_MS, QUICK_START_MS, RoomLimitError, type HostedRoomOptions } from './roomtables';
export { defaultSeatName, WATCHER_DROPPED } from './roompeers';
export { EMOTE_PACKS_RECHECK_MS, EMOTE_PACKS_TTL_MS, EmotePackOwners, type EmotePackGate } from './emotepacks';

export class RoomRegistry extends RoomPeers {
  /** Drive hosted tables' timers and expire abandoned API-created rooms. */
  tick(): void {
    for (const r of [...this.rooms.values()]) {
      if (r.quick && !r.quick.started) this.autoStart(r);
      if (!this.rooms.has(r.code)) continue;
      r.table?.host.tick();
      if (r.peers.size !== 0) continue;
      // A started quick-match table with nobody connected: two minutes for a player who dropped to
      // come back, and none at all when every player walked away on purpose.
      const abandoned = r.quick?.started && r.quick.emptySince !== null && (this.now() - r.quick.emptySince >= QUICK_ABANDONED_MS || !r.table?.host.seatInfo().some((s) => !s.isBot && !s.left));
      if (abandoned || (r.keepAliveUntil !== undefined && r.keepAliveUntil <= this.now())) this.closeRoom(r);
    }
  }

  hasRoom(code: string): boolean {
    return this.rooms.has(code.toUpperCase());
  }

  closeRoomByCode(code: string): void {
    const room = this.rooms.get(code.toUpperCase());
    if (room) this.closeRoom(room);
  }

  /**
   * A club owner or admin closed this table: everyone in the room is told (`{t:'error',
   * code:'closed', message}` from the server, and `{t:'error', code:'table_closed'}` from the
   * table to each seated player) and released, then the table ends at once. Nothing is added to
   * the standings (the close reports the room as gone, not as a finished match). False when no
   * such room is live.
   */
  closeTable(code: string, message = TABLE_CLOSED_BY_CLUB): boolean {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return false;
    room.table?.host.notifySeated({ t: 'error', code: 'table_closed', message });
    const closed = JSON.stringify({ t: 'error', code: 'closed', message });
    for (const id of room.peers) {
      const peer = this.peers.get(id);
      if (!peer) continue;
      peer.room = null;
      peer.socket.send(closed);
    }
    room.peers.clear();
    this.closeRoom(room);
    return true;
  }

  /**
   * Take an account off a table (a club owner's eviction, a removed or banned member): its seat is
   * played by the table's bot to the end of the match (freed in the lobby), each of its sockets in
   * the room is told (`{t:'error', code:'closed', message}`) and leaves, and it may not come back
   * to this table, after a restart either (the evicted accounts are written with the table's
   * snapshot). Returns how many seats it held.
   */
  evictFromTable(code: string, userId: string, message = EVICTED_BY_CLUB): number {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return 0;
    (room.evicted ??= new Set()).add(userId);
    const seats = room.table?.host.evictUser(userId, message) ?? [];
    const closed = JSON.stringify({ t: 'error', code: 'closed', message });
    for (const id of [...room.peers]) {
      const peer = this.peers.get(id);
      if (!peer || peer.userId !== userId) continue;
      peer.socket.send(closed);
      this.leave(peer);
    }
    // The eviction is part of the table's snapshot, also when the account held no seat.
    if (room.table && this.rooms.has(room.code)) for (const h of this.changeHandlers) h(room.code);
    return seats.length;
  }

  /** Every live table of this club (for owner actions on a member). */
  clubRooms(clubCode: string): string[] {
    const club = clubCode.toUpperCase();
    return [...this.rooms.values()].filter((r) => r.clubCode === club).map((r) => r.code);
  }

  hostedTable(code: string): TableHost | undefined {
    return this.rooms.get(code)?.table?.host;
  }

  /** The club a room belongs to, if any. */
  clubOf(code: string): string | undefined {
    return this.rooms.get(code)?.clubCode;
  }

  /** The account that opened a room, if known. */
  createdByOf(code: string): string | undefined {
    return this.rooms.get(code)?.createdBy;
  }

  /** Codes of every table the server is hosting. */
  hostedRooms(): string[] {
    return [...this.rooms.values()].filter((r) => r.table).map((r) => r.code);
  }

  /** When an empty room will be closed (for tests and diagnostics). */
  keepAliveUntil(code: string): number | undefined {
    return this.rooms.get(code)?.keepAliveUntil;
  }

  /**
   * Stop taking input for a restart: every frame that arrives from now on is dropped (never
   * acknowledged), while the tables stay as they are so they can be written one last time.
   * `shutdown()` then closes them.
   */
  freeze(): void {
    this.closed = true;
  }

  /**
   * Stop for a restart: close every table without reporting it as finished (the snapshots stay
   * restorable and club listings stay open), and ignore everything that arrives afterwards.
   */
  shutdown(): void {
    this.closed = true;
    const rooms = [...this.rooms.values()];
    this.rooms.clear();
    for (const peer of this.peers.values()) peer.room = null;
    for (const r of rooms) r.table?.host.close();
  }
}
