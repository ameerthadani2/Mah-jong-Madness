import type { Action, BotSkill, HandResult, LoggedAction, RuleSet, TableView } from '@mjm/engine';
import type { Commitment, Reveal } from './fairness';

export interface SeatInfo {
  seat: number;
  name: string;
  peerId: string | null;
  isBot: boolean;
  connected: boolean;
  avatar?: string;
  /** Stable player id across devices and sessions. At a server-hosted table it is the verified account id: the server overwrites whatever the client sent. */
  userId?: string;
  /** Remaining time bank in seconds for the current hand. */
  timeBank?: number;
  /** The player left the table on purpose mid-match (a bot plays until they return); not a lost connection. */
  left?: boolean;
}

/** Why a seed ceremony was run again for the same hand. */
export type RestartCause = 'no_reveal' | 'disconnect' | 'host_restarted';

/**
 * The protocol's clock-frame period: while a hand is played, the longest a connected seat goes
 * without a frame from the table (the host sends a `clock` frame when it has sent nothing else for
 * this long). It is fixed by the protocol, not by the server: the table client watches the link at
 * this period whatever a `welcome` announces (see `TableClient.checkLink`).
 */
export const CLOCK_FRAME_MS = 3_000;

/**
 * The protocol's ceremony window: each step of a deal's ceremony (the commit request, then the commitments and the reveal
 * request) lasts at most this long. When it runs out the table moves on (it makes the share of a seat that did not commit,
 * deals, or starts the ceremony again, blaming the seats that did not reveal) and tells every seat: a seat waiting for a
 * deal hears something about it within this window (and the table's tick) of the last ceremony frame it got, or of its
 * welcome. The table client holds a table to it (`checkDealWait`); it is fixed by the protocol, not by the server.
 */
export const CEREMONY_WINDOW_MS = 10_000;

/**
 * After a failed ceremony (the `ceremony_failed` error, once a hand's attempts ran out), how long the table waits before it
 * tries the hand again (ms): it then asks every seat it has a link to to commit (`TableHost.tick`), on its next tick.
 */
export const CEREMONY_RETRY_MS = 5_000;

export const RESTART_CAUSES: readonly RestartCause[] = ['no_reveal', 'disconnect', 'host_restarted'];

/** One abandoned ceremony attempt: which attempt failed, the seats it names (0–3, humans only) and why. */
export interface CeremonyRestart {
  attempt: number;
  seats: number[];
  cause: RestartCause;
}

export interface Audit {
  matchId: string;
  handNumber: number;
  seed: string;
  /** Seat 0–3 are players; seat 4 is the host's own committed share. */
  commits: Commitment[];
  reveals: Reveal[];
  log: LoggedAction[];
  finalHash: string;
  /** Seed→wall construction identifier (see engine WALL_RNG_VERSION). */
  rngVersion: string;
  /** How many ceremonies were run for this hand (1 when nothing went wrong). */
  ceremonyAttempts: number;
  /** One entry per abandoned attempt; clients verify these, never the display text. */
  restarts: CeremonyRestart[];
  /** Display text derived from `restarts`. */
  restartReasons: string[];
}

/** Client → host */
export type ClientMessage =
  /**
   * `have`: on a rejoin, the last hand of this match whose end the client holds (-1: none, but it
   * sat at the table from the lobby). The host answers with the audits of the hands after it.
   * `device`: an id the client keeps for itself across reconnects and app restarts, so that the host
   * can tell it, on a rejoin, that another device held its seat in between (`welcome.elsewhere`).
   */
  | { t: 'join'; name: string; avatar?: string; wantSeat?: number; token?: string; userId?: string; have?: number; device?: string }
  | { t: 'leave' }
  | { t: 'commit'; hash: string }
  | { t: 'reveal'; secret: string }
  /** `turnCounter`: the turn of the view the player acted on (the host echoes it if it refuses the move). */
  | { t: 'action'; seat: number; action: Action; expectHash?: string; turnCounter?: number }
  | { t: 'ready' }
  /** Ask the host to start the match / add a bot (used when the host is a neutral server). */
  | { t: 'start' }
  | { t: 'add_bot' }
  /** A quick phrase: `text` is its id (tabletext.ts `QUICK_CHAT_IDS`), never free text; the host drops anything else. */
  | { t: 'chat'; text: string }
  /** An emote by id (tabletext.ts: a free emote, or one from a paid pack); the host drops anything else. */
  | { t: 'emote'; emote: string }
  | { t: 'ping'; at: number };

/** Host → client */
export type HostMessage =
  /**
   * `botSkill`: how strong the table's bots are. The table's moves for a seat (a bot's, or a
   * player's whose clock ran out) follow a published rule that depends on it, so each phone can
   * recompute them. A table that leaves it out fails every hand in which it moved for a bot or a
   * seat out of time: no host was ever deployed without it.
   */
  /**
   * `clockMs`: while a hand is played, the longest this table lets a seat go without a frame (it
   * sends a `clock` frame when nothing else was sent). Informative only: the client's bound is
   * `CLOCK_FRAME_MS` whatever this says, and a value left out or above it counts as `CLOCK_FRAME_MS`.
   */
  /**
   * `elsewhere`: on a rejoin, the seat was taken from another device (`join.device`) since this one
   * last held it: the `disconnected` that said so may never have reached it.
   */
  | { t: 'welcome'; seat: number; roomCode: string; rules: RuleSet; seats: SeatInfo[]; matchId: string; token: string; botSkill?: BotSkill; clockMs?: number; elsewhere?: boolean; handovers?: number }
  | { t: 'lobby'; seats: SeatInfo[] }
  /** `attempt`: which ceremony attempt at this hand (1 for the first). */
  | { t: 'commit_request'; handNumber: number; attempt?: number }
  | { t: 'commits'; handNumber: number; commits: Commitment[] }
  | { t: 'reveal_request'; handNumber: number }
  /** The host used a stand-in secret for this seat (it did not commit in time). */
  | { t: 'stand_in'; handNumber: number; attempt?: number }
  | { t: 'disconnected' }
  /** `now`: the host's clock when it sent the frame (the same clock as `deadline`). */
  | { t: 'state'; view: TableView; hash: string; deadline: number | null; timeBank: number; inTimeBank: boolean; now?: number }
  /**
   * `deadline`: when the host deals the next hand on its own, on the same clock as `now` (null while it
   * waits, with nobody human at the table). Optional: older hosts leave it out and older clients ignore it.
   */
  | { t: 'hand_over'; result: HandResult; audit: Audit; view: TableView; now?: number; deadline?: number | null }
  | { t: 'match_over'; scores: number[]; view: TableView }
  /** To a returning seat: the audit of a hand that ended while it was away (one frame per hand, in order). */
  | { t: 'hand_missed'; audit: Audit }
  /**
   * To a returning seat, while the hand lasts: this table was restored from a saved snapshot (the
   * server restarted). `handNumber` is the hand it resumed and `turnCounter` the turn it resumed
   * at; -1 means before that hand was dealt. Anything the seat was shown beyond that point is void.
   * `restore` names this start from a snapshot (random, new each time the table is restored; an
   * older host leaves it out): the same notice sent again on a rejoin carries the same name, so a
   * second restore to before the same deal is told apart from a repeat.
   */
  | { t: 'restored'; handNumber: number; turnCounter: number; restore?: string }
  /** `turnCounter`: on a refused action, the turn the player acted on (as it sent it). */
  | { t: 'error'; code: string; message: string; turnCounter?: number }
  /** A seat's quick phrase: `text` is the phrase id, which each app shows in its reader's language. */
  | { t: 'chat'; seat: number; name: string; text: string }
  /** A seat's emote, by id. */
  | { t: 'emote'; seat: number; emote: string }
  | { t: 'pong'; at: number; now: number }
  /**
   * While a hand is played, sent to a seat that has heard nothing else for `clockMs`: the hand and
   * the turn the table is at (whose state this seat was already sent), stamped with the host's clock.
   */
  | { t: 'clock'; now: number; hand: number; tc: number };

export type Message = ClientMessage | HostMessage;
