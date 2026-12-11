/**
 * The table host's seats (`HostSeats`, under `TableHost`; host.ts names the parts): a link for a player on the same
 * device, the lobby (bots added and removed, the start), every message a peer sends (`handle`), a join (a new seat, or one
 * taken back by its rejoin token or its verified account), who may control the table, one seat per account, the chat
 * and emote allowances, a player taken off the table, and a seat that leaves or loses its link.
 */
import { viewFor } from '@mjm/engine';
import { commitFor, isSecret } from './fairness';
import { CLOCK_FRAME_MS, type ClientMessage, type HostMessage } from './messages';
import { randomHex } from './sha256';
import { cleanText } from './text';
import { isQuickChatId, isTableEmoteId } from './tabletext';
import type { Link, SeatState } from './hostcore';
import { HostCeremony } from './hostceremony';

/** Chat: one line a second with a burst of five. Emotes: one every two seconds. */
const CHAT_BUCKET = { capacity: 5, perSecond: 1 };
const EMOTE_BUCKET = { capacity: 1, perSecond: 0.5 };

/** Avatar ids handed to bots; the app draws these portraits. A bot never takes an avatar already at the table. */
const DEFAULT_BOT_AVATARS = ['shades', 'lady', 'uncle', 'auntie', 'boss', 'hoops', 'gent', 'grandma', 'cowboy', 'sporty', 'chef', 'student'];
/** Preferred portraits per default bot name (阿明, 小美, 老王, 阿花), tried before the general list. */
const BOT_AVATAR_PREFS = [
  ['shades', 'boss', 'student'],
  ['lady', 'hoops', 'sporty'],
  ['uncle', 'gent', 'cowboy'],
  ['auntie', 'grandma', 'chef'],
];

export abstract class HostSeats extends HostCeremony {
  /** Create an in-process link so the hosting device can also play. */
  localLink(peerId = `local-${randomHex(4)}`): Link {
    const handlers = new Set<(msg: HostMessage) => void>();
    this.localLinks.set(peerId, (msg) => {
      for (const h of handlers) h(msg);
    });
    return {
      send: (msg) => this.handle(peerId, msg),
      onMessage: (cb) => {
        handlers.add(cb);
        return () => handlers.delete(cb);
      },
      close: () => {
        this.localLinks.delete(peerId);
        this.onDisconnect(peerId);
      },
    };
  }

  /** Add a bot to the first free seat. */
  addBot(): number | null {
    const free = this.seats.find((s) => !s.peerId && !s.isBot);
    if (!free) return null;
    free.isBot = true;
    free.connected = true;
    free.name = this.botNames[free.seat % this.botNames.length];
    const taken = new Set(this.seats.map((s) => s.avatar).filter((a): a is string => !!a));
    const prefs = BOT_AVATAR_PREFS[free.seat % BOT_AVATAR_PREFS.length];
    free.avatar = [...prefs, ...DEFAULT_BOT_AVATARS].find((a) => !taken.has(a)) ?? DEFAULT_BOT_AVATARS[free.seat];
    this.broadcastLobby();
    return free.seat;
  }

  /**
   * Take a player off the table for good (a club owner's eviction): every seat bound to `userId`.
   * Its connection is told (`{t:'error', code:'evicted'}`) and dropped from the seat, and the seat
   * forgets the account and its rejoin token, so nobody can reclaim it. In the lobby the seat is
   * simply freed. During a match the table's bot plays the seat to the end: the seat keeps its
   * place in the deal and its human flag, because every client freezes the set of bot seats when
   * the match starts and would rightly flag a host that changed it. Returns the seats affected.
   */
  evictUser(userId: string, message = 'You were removed from this table.'): number[] {
    const seats = this.seats.filter((s) => !s.isBot && s.userId === userId);
    for (const seat of seats) {
      if (seat.peerId && seat.connected && !seat.peerId.startsWith('gone-')) this.sendTo(seat.peerId, { t: 'error', code: 'evicted', message });
      if (this.phase === 'lobby' && !this.pendingRestart) {
        Object.assign(seat, { peerId: null, name: '', connected: false, token: undefined, ready: false, userId: undefined, avatar: undefined, commit: undefined, secret: undefined, supplied: undefined, left: undefined });
        continue;
      }
      const wasHere = seat.connected;
      const gone = seat.peerId ?? 'evicted';
      seat.token = undefined;
      seat.userId = undefined;
      seat.name = this.botNames[seat.seat % this.botNames.length];
      seat.left = true;
      if (wasHere) this.onDisconnect(gone);
      else {
        seat.peerId = seat.peerId ?? `gone-evicted-${seat.seat}`;
        // The seat was held on its clock for a player who cannot come back now: the table plays it.
        if (this.phase === 'playing') {
          this.settleClock(seat.seat);
          this.runBots();
        }
      }
    }
    if (seats.length) this.broadcastLobby();
    return seats.map((s) => s.seat);
  }

  /** Send one message to every connected human at the table (a notice from the server, such as the club closing it). */
  notifySeated(msg: HostMessage): void {
    this.broadcast(() => msg);
  }

  removeBot(seat: number): void {
    const s = this.seats[seat];
    if (!s.isBot || this.phase !== 'lobby') return;
    s.isBot = false;
    s.connected = false;
    s.name = '';
    s.avatar = undefined;
    this.broadcastLobby();
  }

  /** Begin the match: fill with bots if configured and run the first seed ceremony. */
  start(): void {
    if (this.phase !== 'lobby') return;
    if (this.fillWithBots) while (this.seats.some((s) => !s.peerId && !s.isBot)) this.addBot();
    if (this.seats.some((s) => !s.peerId && !s.isBot)) {
      throw new Error('Table is not full');
    }
    this.beginHand();
  }

  protected override handle(from: string, msg: ClientMessage): void {
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;
    switch (msg.t) {
      case 'join': {
        // Seat names reach every player at the table: cleaned like any other free text (see text.ts).
        const name = cleanText(msg.name, 24);
        const avatar = typeof msg.avatar === 'string' ? msg.avatar.slice(0, 8) : undefined;
        const wantSeat = Number.isInteger(msg.wantSeat) && (msg.wantSeat as number) >= 0 && (msg.wantSeat as number) <= 3 ? (msg.wantSeat as number) : undefined;
        const token = typeof msg.token === 'string' && /^[0-9a-f]{32}$/.test(msg.token) ? msg.token : undefined;
        const userId = typeof msg.userId === 'string' && /^[\w-]{6,64}$/.test(msg.userId) ? msg.userId : undefined;
        const have = Number.isInteger(msg.have) && (msg.have as number) >= -1 ? (msg.have as number) : undefined;
        const device = typeof msg.device === 'string' && /^[\w-]{6,64}$/.test(msg.device) ? msg.device : undefined;
        return this.onJoin(from, name, avatar, wantSeat, token, userId, have, device);
      }
      case 'leave':
        return this.onLeave(from);
      case 'ping':
        return this.sendTo(from, { t: 'pong', at: msg.at, now: this.stamp() });
      default:
        break;
    }
    const seat = this.seats.find((s) => s.peerId === from);
    if (!seat) return this.sendTo(from, { t: 'error', code: 'not_seated', message: 'Join the table first.' });
    switch (msg.t) {
      case 'commit':
        if (this.phase !== 'commit' || seat.commit) return;
        if (typeof msg.hash !== 'string' || !/^[0-9a-f]{64}$/.test(msg.hash)) return this.sendTo(from, { t: 'error', code: 'bad_commit', message: 'Commitment must be a SHA-256 hex digest.' });
        seat.commit = msg.hash;
        return this.checkCeremony();
      case 'reveal':
        if (this.phase !== 'reveal' || seat.secret) return;
        // Only hex secrets go into a seed (see deriveSeed); anything else is refused here, never at the deal.
        if (!isSecret(msg.secret)) return this.sendTo(from, { t: 'error', code: 'bad_reveal', message: 'A secret must be lowercase hex.' });
        if (commitFor(msg.secret) !== seat.commit) return this.sendTo(from, { t: 'error', code: 'bad_reveal', message: 'Secret does not match your commitment.' });
        seat.secret = msg.secret;
        return this.checkCeremony();
      case 'start':
        if (this.phase !== 'lobby') return;
        if (this.pendingRestart) {
          // The table is waiting to deal its current hand again (a failed ceremony): a seated player may restart it.
          if (seat.connected && !seat.isBot) this.retryCeremony();
          return;
        }
        if (!this.mayControl(seat)) return this.refuseControl(from);
        try {
          this.start();
        } catch (e) {
          this.sendTo(from, { t: 'error', code: 'cannot_start', message: (e as Error).message });
        }
        return;
      case 'add_bot':
        if (this.phase !== 'lobby' || this.pendingRestart) return;
        if (!this.mayControl(seat)) return this.refuseControl(from);
        this.addBot();
        return;
      case 'action': {
        if (seat.isBot) return;
        // Every refusal echoes the turn the player acted on, so its client can tell which of its moves was refused.
        const turnCounter = Number.isInteger(msg.turnCounter) ? msg.turnCounter : undefined;
        if (this.phase !== 'playing' || !this.game) return this.sendTo(from, { t: 'error', code: 'not_playing', message: 'No hand in progress.', turnCounter });
        if (msg.seat !== seat.seat) return this.sendTo(from, { t: 'error', code: 'wrong_seat', message: 'You can only act for your own seat.', turnCounter });
        try {
          this.apply(seat.seat, msg.action, 'player');
        } catch (e) {
          this.sendTo(from, { t: 'error', code: 'illegal', message: (e as Error).message, turnCounter });
          this.sendTo(from, this.stateMsg(seat.seat));
        }
        return;
      }
      case 'ready':
        if (seat.isBot || this.phase !== 'hand_over') return;
        seat.ready = true;
        if (this.seats.every((s) => s.isBot || !s.connected || s.ready)) this.afterHand();
        return;
      case 'chat': {
        // No free text at the table: a chat frame carries a quick-phrase id and anything else is dropped.
        const text = msg.text;
        if (!isQuickChatId(text)) return;
        if (!this.takeToken(`chat:${seat.seat}`, CHAT_BUCKET)) return;
        return this.broadcast(() => ({ t: 'chat', seat: seat.seat, name: seat.name, text }));
      }
      case 'emote': {
        // Only a known emote id is relayed (whether the sender owns a paid pack is the server's check: apps/signal roompeers.ts).
        const emote = msg.emote;
        if (!isTableEmoteId(emote)) return;
        if (!this.takeToken(`emote:${seat.seat}`, EMOTE_BUCKET)) return;
        return this.broadcast(() => ({ t: 'emote', seat: seat.seat, emote }));
      }
      default:
        return;
    }
  }

  /** Token bucket on the injected clock: false when the seat has used up its allowance. */
  private takeToken(key: string, rate: { capacity: number; perSecond: number }): boolean {
    const now = this.now();
    const b = this.buckets.get(key) ?? { tokens: rate.capacity, at: now };
    b.tokens = Math.min(rate.capacity, b.tokens + (Math.max(0, now - b.at) / 1000) * rate.perSecond);
    b.at = now;
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  private onJoin(from: string, name: string, avatar: string | undefined, wantSeat?: number, token?: string, userId?: string, have?: number, device?: string): void {
    let seat = this.seats.find((s) => s.peerId === from && s.connected);
    let newOccupant = false;
    if (!seat && token) {
      // Reconnect with the rejoin token: at a table a device hosts, the only way to reclaim a seat. Names are public, and so are user ids there: neither is trusted.
      seat = this.seats.find((s) => s.token === token);
      if (seat && this.seatedElsewhere(userId, seat)) return this.refuseSecondSeat(from);
      if (seat) {
        if (seat.connected && seat.peerId && seat.peerId !== from) {
          // The token is live on another connection: kick the old one (the newest device wins, like PokerBros).
          this.sendTo(seat.peerId, { t: 'disconnected' });
        }
        seat.peerId = from;
      }
    }
    if (!seat && this.verifiedUserIds && userId) {
      // Where the user id is the account the server verified, the account itself reclaims its seat:
      // no token (a reinstall, another device) or one that no longer matches. Only ever the seat
      // bound to this very account; the connection that held it is told and dropped, as with a token.
      seat = this.seats.find((s) => !s.isBot && s.userId === userId);
      if (seat) {
        if (seat.connected && seat.peerId && seat.peerId !== from) this.sendTo(seat.peerId, { t: 'disconnected' });
        seat.peerId = from;
        // The old token is not what proved this join: it stops working and the welcome carries a new one.
        seat.token = undefined;
      }
    }
    if (!seat) {
      // Mid-match (or a restored table waiting for its players) only token holders may sit.
      if (this.phase !== 'lobby' || this.pendingRestart) return this.sendTo(from, { t: 'error', code: 'full', message: 'Match already in progress.' });
      if (this.seatedElsewhere(userId)) return this.refuseSecondSeat(from);
      seat = (wantSeat !== undefined && this.seats[wantSeat] && !this.seats[wantSeat].peerId && !this.seats[wantSeat].isBot ? this.seats[wantSeat] : undefined) ?? this.seats.find((s) => !s.peerId && !s.isBot);
      if (!seat) return this.sendTo(from, { t: 'error', code: 'full', message: 'Table is full.' });
      seat.peerId = from;
      newOccupant = true;
    }
    // Hosts serialised by older builds marked departed humans as bots named '… (away)'. A human binding to the seat takes it back.
    if (seat.isBot && seat.name.endsWith('(away)')) seat.isBot = false;
    seat.name = name || `Player ${seat.seat + 1}`;
    seat.avatar = avatar;
    seat.userId = userId ?? seat.userId;
    seat.connected = true;
    seat.left = undefined;
    seat.away = undefined;
    // A new occupant never inherits a previous player's token (that would let the old player kick them).
    if (newOccupant || !seat.token) seat.token = randomHex(16);
    // A seat taken back from another device: its client is told, in case the 'disconnected' that ended its
    // last link never reached it (it would then take that device's moves for ones forged in its name).
    const elsewhere = !newOccupant && (seat.device ?? null) !== (device ?? null);
    if (elsewhere) seat.handovers = (seat.handovers ?? 0) + 1;
    seat.device = device;
    this.sendTo(from, { t: 'welcome', seat: seat.seat, roomCode: this.roomCode, rules: this.rules, seats: this.seatInfo(), matchId: this.matchId, token: seat.token, botSkill: this.botSkill, clockMs: CLOCK_FRAME_MS, handovers: seat.handovers ?? 0, ...(elsewhere ? { elsewhere: true } : {}) });
    // A returning seat first gets the audits of the hands that ended without it, so its client can
    // check them and carry its record of the match forward to the hand now on the table.
    if (!newOccupant && have !== undefined) this.sendMissed(from, have);
    if (!newOccupant && this.restoredAt && this.phase !== 'match_over') this.sendTo(from, { t: 'restored', ...this.restoredAt });
    this.broadcastLobby();
    if (this.pendingRestart && this.anyHumanConnected()) {
      this.retryCeremony();
      return;
    }
    // The host made this seat's share while it was away: say so before anything else about the hand,
    // or the returning client would expect its own share in the audit.
    if (seat.supplied && this.phase !== 'lobby' && this.phase !== 'match_over') this.sendTo(from, { t: 'stand_in', handNumber: this.snapshot.handNumber, attempt: this.ceremonyAttempts });
    if (this.phase === 'playing' && this.game) {
      const t = this.stamp();
      this.armClocks(t);
      this.sendTo(from, this.stateMsg(seat.seat, t));
      this.runBots();
    } else if (this.phase === 'hand_over' && this.game && this.resultHeld) {
      // The result goes out behind this welcome once it is released (`holdResult`).
      this.heldFrames.push({ peerId: from, msg: null, seat: seat.seat });
    } else if (this.phase === 'hand_over' && this.game) {
      const last = this.audits[this.audits.length - 1];
      if (this.deadline === null) this.deadline = this.now() + this.intermissionMs;
      if (last) this.sendTo(from, { t: 'hand_over', result: this.game.result!, audit: last, view: viewFor(this.game, seat.seat), now: this.stamp(), deadline: this.deadline });
    }
    else if (this.phase === 'match_over' && this.game) {
      const finalView = { ...this.game, scores: this.snapshot.scores };
      this.sendTo(from, { t: 'match_over', scores: this.snapshot.scores, view: viewFor(finalView, seat.seat) });
    }
    else if (this.phase === 'commit' && !seat.commit) this.sendTo(from, { t: 'commit_request', handNumber: this.snapshot.handNumber, attempt: this.ceremonyAttempts });
    else if (this.phase === 'reveal' && !seat.secret) {
      // Clients refuse to reveal before they hold every commitment, so a returning seat gets them first.
      this.sendTo(from, { t: 'commits', handNumber: this.snapshot.handNumber, commits: this.commits() });
      this.sendTo(from, { t: 'reveal_request', handNumber: this.snapshot.handNumber });
    }
  }

  /** The audits of the hands after `have`, oldest first. The hand whose result is on show goes out as `hand_over` itself. */
  private sendMissed(peerId: string, have: number): void {
    const ended = this.phase === 'hand_over' ? this.audits.slice(0, -1) : this.audits;
    for (const audit of ended) if (audit.handNumber > have) this.sendTo(peerId, { t: 'hand_missed', audit });
  }

  /**
   * Whether this seated player may add bots or start the match (see `HostOptions.isController`).
   * A bot never asks; a human seat with no controller connected at the table may.
   */
  private mayControl(seat: SeatState): boolean {
    const accepts = this.isController;
    if (!accepts) return true;
    if (accepts(seat.userId)) return true;
    return !this.seats.some((s) => !s.isBot && s.connected && s.userId !== undefined && accepts(s.userId));
  }

  private refuseControl(from: string): void {
    this.sendTo(from, { t: 'error', code: 'not_controller', message: "Only the table's host or a club admin can add bots or start the match." });
  }

  /**
   * One seat per account: true when `userId` already holds a human seat other than `except`. Two
   * seats would show one player two concealed hands. Tables without accounts (local play) send no id.
   */
  private seatedElsewhere(userId: string | undefined, except?: SeatState): boolean {
    if (!userId) return false;
    return this.seats.some((s) => s !== except && !s.isBot && s.userId === userId && (s.peerId !== null || this.phase !== 'lobby'));
  }

  private refuseSecondSeat(from: string): void {
    this.sendTo(from, { t: 'error', code: 'already_seated', message: 'This account already has a seat at this table.' });
  }

  /**
   * A deliberate `leave`: the same as a lost connection, except the seat is marked as left on
   * purpose, so nobody tells the player their table is waiting for them.
   */
  private onLeave(peerId: string): void {
    const seat = this.seats.find((s) => s.peerId === peerId);
    if (!seat) return;
    if (this.phase !== 'lobby' || this.pendingRestart) seat.left = true;
    this.onDisconnect(peerId);
  }

  protected override onDisconnect(peerId: string): void {
    const seat = this.seats.find((s) => s.peerId === peerId);
    if (!seat) return;
    seat.connected = false;
    seat.peerId = this.phase === 'lobby' ? null : `gone-${peerId}`;
    if (this.phase === 'lobby' && !this.pendingRestart) {
      // Vacated lobby seat: forget everything about the previous occupant, including the rejoin token.
      Object.assign(seat, { peerId: null, name: '', token: undefined, ready: false, userId: undefined, avatar: undefined, commit: undefined, secret: undefined });
    } else if (this.phase === 'commit') {
      if (!seat.commit) this.supplyShare(seat);
      this.checkCeremony();
    } else if (this.phase === 'reveal') {
      if (!seat.secret) {
        this.restartCeremony([seat], 'disconnect');
        return;
      }
      this.checkCeremony();
    } else if (this.phase === 'playing') {
      // A seat that left on purpose is played at once. One that only dropped keeps its clock and
      // its turn: the table moves for it only when that clock runs out (see `tickClocks`).
      if (seat.left) {
        this.settleClock(seat.seat);
        this.runBots();
      }
    } else if (this.phase === 'hand_over') {
      if (!this.anyHumanConnected()) this.deadline = null;
      else if (this.seats.every((s) => s.isBot || !s.connected || s.ready)) this.afterHand();
    }
    this.broadcastLobby();
  }
}
