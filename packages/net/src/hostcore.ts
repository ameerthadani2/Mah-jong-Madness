/**
 * What the table host keeps (`HostCore`, the base of `TableHost`; host.ts names the parts): its options, the events it
 * publishes and its saved form, every seat and clock it keeps with what each is for, its constructor, and the steps every
 * part takes: the seats as the table shows them, the stamp on a frame, sending a frame to one seat or every seat, telling
 * the listeners, and the match so far.
 */
import { DEFAULT_RULES, matchSnapshot, sanitizeRules, type BotSkill, type GameState, type HandResult, type MatchSnapshot, type RuleSet } from '@mjm/engine';
import { clientClock } from './clientclock';
import type { Audit, CeremonyRestart, ClientMessage, HostMessage, SeatInfo } from './messages';
import type { Transport, Unsubscribe } from './transport';
import { randomHex } from './sha256';

export type HostPhase = 'lobby' | 'commit' | 'reveal' | 'playing' | 'hand_over' | 'match_over';

export interface HostOptions {
  roomCode: string;
  rules?: RuleSet;
  matchId?: string;
  /** Fill empty seats with bots when the match starts (default true). */
  fillWithBots?: boolean;
  /**
   * Clock source (ms). Defaults to clientClock(): it never steps back, and follows the wall clock only across a sleep or a
   * forward jump of more than 1 s. A forward step of the device's clock then ends turns early by that much, which players
   * on other devices see as moves made for them before their time (red): a host that serves other devices takes
   * `steadyClock()`, as the game server does. (The app's own table against bots runs host and player on one clock.)
   */
  now?: () => number;
  /**
   * Delay before a bot acts, for a natural rhythm. 0 in tests. Keep it well under a few seconds: the table client takes a
   * table that stands at one turn longer than the turn clock, a full bank and `STALL_SLACK_MS` for one that held its states
   * back (`checkStall`).
   */
  botDelayMs?: number;
  /** Scheduler used for bot delays; defaults to setTimeout. */
  schedule?: (fn: () => void, ms: number) => void;
  /** Seconds players get to confirm the next hand on the result screen. */
  intermissionSeconds?: number;
  /**
   * Called as a hand ends: the host shows no seat the hand's result, and deals no next hand, until `release` is called
   * (at once, or later). A server that saves its tables calls it once the hand-end snapshot is written, so a table it
   * restores after a crash is never behind a result a player was shown: a phone that saw a hand end and is then shown
   * the same hand again fails the table, honest or not. Default: the result is shown at once.
   */
  holdResult?: (release: () => void) => void;
  /** Names used for bots. */
  botNames?: string[];
  /** Strength of bots at this table (default 'club'). */
  botSkill?: BotSkill;
  /** Restore a previously serialised host (crash recovery). */
  restore?: SerializedHost;
  /**
   * Who may add bots and start the match, by the account bound to their seat: at a club table its
   * opener and the club's owner and admins, at a private table its creator. Asked at the moment of
   * the request, so a change of club roles applies at once. While nobody it accepts holds a
   * connected seat, any seated player may (a table is never stuck because its opener walked away).
   * Absent: every seated player may (local play, and tables opened without an account).
   */
  isController?: (userId: string | undefined) => boolean;
  /**
   * The `userId` on every `join` this host receives was verified by whoever feeds it its messages
   * (the game server writes the account its session token proved into the frame and drops any id
   * the client wrote). With it, an account that holds a seat gets that seat back by joining again,
   * without the rejoin token: a player who reinstalled the app or moved to another device is not
   * locked out of their own match. Never set it at a table a device hosts, where the id in a join
   * is whatever the client claims; there the rejoin token stays the only way back.
   */
  verifiedUserIds?: boolean;
}

export interface HostEvent {
  type: 'hand_over' | 'match_over' | 'lobby' | 'state';
  roomCode: string;
  matchId: string;
  seats: SeatInfo[];
  scores: number[];
  handNumber: number;
  /** Hands won per seat this match (a shared win counts for every winner). */
  handsWon: number[];
  /** The hand's result, on `hand_over` events. */
  result?: HandResult;
}

export interface SerializedHost {
  version: 1;
  roomCode: string;
  matchId: string;
  rules: RuleSet;
  phase: HostPhase;
  game: GameState | null;
  snapshot: MatchSnapshot;
  seats: Array<Omit<SeatState, 'peerId' | 'connected'> & { peerId: null; connected: boolean }>;
  banks: number[];
  audits: Audit[];
  botSkill: BotSkill;
  hostSecret?: string;
  hostCommit?: string;
  ceremonyAttempts?: number;
  restartReasons?: string[];
  restarts?: CeremonyRestart[];
  /** Hand number the ceremony counters belong to. */
  ceremonyHand?: number;
  /** Seats blamed for a restart of `ceremonyHand`; the host supplies their shares until the hand changes. */
  standIns?: number[];
  handsWon?: number[];
  /** The table is in the lobby only because a ceremony was interrupted: only token holders may sit until it is dealt again. */
  pendingRestart?: boolean;
}

export interface SeatState extends SeatInfo {
  secret?: string;
  commit?: string;
  /** The host made this human seat's share for the current attempt (it was away or late); told again on a rejoin. */
  supplied?: boolean;
  ready: boolean;
  /** Rejoin token issued in `welcome`; lets a crashed client reclaim its seat. */
  token?: string;
  /** The device (`join.device`) that took the seat last: a rejoin from another one is told so (`welcome.elsewhere`). */
  device?: string;
  /**
   * How many times the seat went from one device to another: every welcome says it (`welcome.handovers`), so a device
   * whose welcome that said another device had held the seat was lost (with its link, or with an app that stopped) learns it
   * from the next one.
   */
  handovers?: number;
  /**
   * This seat lost its link and its clock then ran out once: the table plays it at bot pace until
   * the player returns. A seat that only dropped keeps its turn clock and time bank (it is held),
   * so a second without a signal never costs a turn.
   */
  away?: boolean;
}

export interface SeatClock {
  /** When the base turn clock expires. */
  base: number;
  /** Clock has moved into the player's time bank. */
  inBank: boolean;
}

/** A direct link for a client living in the same process as the host (the host's own player). */
export interface Link {
  send(msg: ClientMessage): void;
  onMessage(cb: (msg: HostMessage) => void): Unsubscribe;
  close(): void;
  /** Optional: fires when the transport under the link is lost. */
  onClose?(cb: () => void): Unsubscribe;
}

const DEFAULT_BOT_NAMES = ['阿明 (Bot)', '小美 (Bot)', '老王 (Bot)', '阿花 (Bot)'];

export abstract class HostCore {
  /** Take up a saved table (`TableHost.restore`, host.ts): the constructor restores `HostOptions.restore`. */
  protected abstract restore(data: SerializedHost): void;
  /** Handle one message from a peer (`HostSeats.handle`, hostseats.ts): the constructor subscribes it to the transport. */
  protected abstract handle(from: string, msg: ClientMessage): void;
  /** A peer's link is gone (`HostSeats.onDisconnect`, hostseats.ts): the constructor subscribes it to the transport. */
  protected abstract onDisconnect(peerId: string): void;

  readonly roomCode: string;
  readonly rules: RuleSet;
  readonly matchId: string;
  phase: HostPhase = 'lobby';
  game: GameState | null = null;
  protected snapshot: MatchSnapshot = { handNumber: 0, dealerRotations: 0, dealerSeat: 0, dealerStreak: 0, prevailingWind: 0, scores: [0, 0, 0, 0], matchOver: false };
  protected seats: SeatState[] = [0, 1, 2, 3].map((seat) => ({ seat, name: '', peerId: null, isBot: false, connected: false, ready: false }));
  /** Deadline for non-playing phases (ceremony, intermission). */
  protected deadline: number | null = null;
  /** Per-seat action clocks while playing. */
  protected clocks = new Map<number, SeatClock>();
  /** Remaining time bank per seat (ms) for the current hand. */
  protected banks: number[] = [0, 0, 0, 0];
  protected readonly botSkill: BotSkill;
  private readonly eventListeners = new Set<(ev: HostEvent) => void>();
  protected readonly now: () => number;
  protected readonly botDelayMs: number;
  protected readonly schedule: (fn: () => void, ms: number) => void;
  protected readonly fillWithBots: boolean;
  protected readonly intermissionMs: number;
  /** `HostOptions.holdResult`. */
  protected readonly holdResult?: (release: () => void) => void;
  /** The ended hand's result is held back until the server says its snapshot is written (`holdResult`). */
  protected resultHeld = false;
  /**
   * While the result is held back, every frame the host sends, in order, each going out once it is released
   * (`releaseResult`); `null` stands for the result itself, to that peer, as seat `seat` (the seat it held when the host
   * would have sent it). So each link gets the same frames in the same order as from a host that showed the result at
   * once, only later: nothing (a move's refusal, a ping's answer, a `disconnected` when the seat moves to another device
   * during the hold) overtakes the result it followed.
   */
  protected heldFrames: Array<{ peerId: string; msg: HostMessage | null; seat?: number }> = [];
  protected readonly botNames: string[];
  protected readonly localLinks = new Map<string, (msg: HostMessage) => void>();
  /** When each peer was last sent a frame other than a `pong`, on `now` (see `sendClockFrames`). */
  protected readonly lastSent = new Map<string, number>();
  /** The last state each peer was sent: its hand and turn. */
  protected readonly shown = new Map<string, { hand: number; tc: number }>();
  /** The latest stamp put on a frame (see `stamp`). */
  private lastStamp = Number.NEGATIVE_INFINITY;
  protected readonly unsubs: Unsubscribe[] = [];
  protected botTimerArmed = false;
  private readonly listeners = new Set<() => void>();
  /** All audits published this match (for the host UI / export). */
  readonly audits: Audit[] = [];
  /** The host's own share in the ceremony: a colluding table cannot bias the seed without it. */
  protected hostSecret = '';
  protected hostCommit = '';
  protected ceremonyAttempts = 0;
  protected restarts: CeremonyRestart[] = [];
  /** Hand number the attempt counter and restarts belong to; they reset only when it changes. */
  protected ceremonyHand = -1;
  protected wins: number[] = [0, 0, 0, 0];
  /** Per-seat chat and emote allowances. */
  protected readonly buckets = new Map<string, { tokens: number; at: number }>();
  protected readonly isController?: (userId: string | undefined) => boolean;
  protected readonly verifiedUserIds: boolean;

  constructor(
    protected readonly transport: Transport,
    opts: HostOptions,
  ) {
    this.roomCode = opts.restore?.roomCode ?? opts.roomCode;
    // Clients sanitise the rules they are sent and replay with them, so the host must deal with the same set.
    this.rules = sanitizeRules(opts.restore?.rules ?? opts.rules ?? DEFAULT_RULES);
    this.matchId = opts.restore?.matchId ?? opts.matchId ?? randomHex(8);
    this.now = opts.now ?? clientClock();
    this.botDelayMs = opts.botDelayMs ?? 0;
    this.schedule = opts.schedule ?? ((fn, ms) => void setTimeout(fn, ms));
    this.fillWithBots = opts.fillWithBots ?? true;
    this.intermissionMs = (opts.intermissionSeconds ?? 12) * 1000;
    this.holdResult = opts.holdResult;
    this.botNames = opts.botNames ?? DEFAULT_BOT_NAMES;
    this.botSkill = opts.botSkill ?? opts.restore?.botSkill ?? 'club';
    this.isController = opts.isController;
    this.verifiedUserIds = opts.verifiedUserIds === true;
    if (opts.restore) this.restore(opts.restore);
    this.unsubs.push(transport.onMessage((from, msg) => this.handle(from, msg as ClientMessage)));
    this.unsubs.push(
      transport.onPeer((peerId, ev) => {
        if (ev === 'leave') this.onDisconnect(peerId);
      }),
    );
  }

  onChange(cb: () => void): Unsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Match-level events (for club standings, analytics, persistence). */
  onEvent(cb: (ev: HostEvent) => void): Unsubscribe {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  protected emit(type: HostEvent['type']): void {
    if (this.eventListeners.size === 0) return;
    const ev: HostEvent = {
      type,
      roomCode: this.roomCode,
      matchId: this.matchId,
      seats: this.seatInfo(),
      scores: this.match().scores,
      handNumber: this.match().handNumber,
      handsWon: this.wins.slice(),
      result: type === 'hand_over' ? this.game?.result : undefined,
    };
    for (const l of this.eventListeners) l(ev);
  }

  seatInfo(): SeatInfo[] {
    return this.seats.map(({ seat, name, peerId, isBot, connected, avatar, userId, left }, i) => ({
      seat,
      name,
      peerId: peerId && peerId.startsWith('gone-') ? null : peerId,
      isBot,
      connected,
      avatar,
      userId,
      timeBank: Math.round(this.banks[i] / 1000),
      ...(left ? { left: true } : {}),
    }));
  }

  /**
   * Set when this table was restored from a snapshot: the hand it resumed and the turn it resumed
   * at (-1: before that hand was dealt), and the restore's own name (`restore`). Every returning seat is told until that hand ends.
   */
  protected restoredAt: { handNumber: number; turnCounter: number; restore: string } | null = null;
  protected pendingRestart = false;
  /** True while a round of ceremony messages is going out (see `announcing`). */
  protected ceremonyBusy = false;
  /**
   * Seats blamed for a restart of the current hand's ceremony. The host supplies their shares in
   * every later attempt at this hand (they stay human), so no seat is blamed twice. Cleared only
   * when the hand changes.
   */
  protected standInSeats = new Set<number>();

  /**
   * This host's clock for the stamps on its frames (`now`). It never goes back: a client fails a hand
   * whose frames arrive out of the order of their stamps (an ordered stream cannot reorder them; only
   * a host that held one back can). With the default clocks (`clientClock()` here, `steadyClock()` on
   * the signal server) `now()` itself never goes back, so the stamps and the deadlines keep real time
   * when the machine's wall clock is set back. That matters to a client: the state that starts a
   * seat's turn must give it the whole turn clock by its own deadline and stamp (`armedLate`), and
   * the stamps must keep up with the client's own clock (`TableClient.checkLink`).
   */
  protected stamp(): number {
    this.lastStamp = Math.max(this.lastStamp, this.now());
    return this.lastStamp;
  }

  protected sendTo(peerId: string, msg: HostMessage): void {
    if (this.resultHeld) {
      this.heldFrames.push({ peerId, msg });
      return;
    }
    // (A pong is no reason to put off the seat's next clock frame: `sendClockFrames`.)
    if (msg.t !== 'pong') this.lastSent.set(peerId, this.now());
    if (msg.t === 'state') this.shown.set(peerId, { hand: msg.view.handNumber, tc: msg.view.turnCounter });
    const local = this.localLinks.get(peerId);
    if (local) local(msg);
    else this.transport.send(peerId, msg);
  }

  protected broadcast(build: (seat: SeatState) => HostMessage | null): void {
    for (const s of this.seats) {
      if (!s.peerId || s.isBot || !s.connected || s.peerId.startsWith('gone-')) continue;
      const msg = build(s);
      if (msg) this.sendTo(s.peerId, msg);
    }
  }

  protected broadcastLobby(): void {
    this.broadcast(() => ({ t: 'lobby', seats: this.seatInfo() }));
    this.notify();
    this.emit('lobby');
  }

  protected notify(): void {
    for (const l of this.listeners) l();
  }

  protected anyHumanConnected(): boolean {
    return this.seats.some((s) => !s.isBot && s.connected);
  }

  /** Snapshot of match-level state (for the host UI). */
  match(): MatchSnapshot {
    return this.game && this.phase === 'playing' ? matchSnapshot(this.game) : this.snapshot;
  }

  /** Hands won per seat so far this match (a shared win counts for every winner). */
  handsWon(): number[] {
    return this.wins.slice();
  }
}
