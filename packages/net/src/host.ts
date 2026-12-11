/**
 * Authoritative table host. Online tables run it on the game server; offline
 * play against bots runs the same code on the player's own device.
 *
 * Responsibilities: seating, commit–reveal seed ceremony, validating actions,
 * broadcasting per-seat views, auto-playing bots / departed / timed-out
 * seats, and publishing an audit after every hand.
 *
 * The host is split by concern. `TableHost` is this file: what the server or the app drives it with (`tick`,
 * `nextDeadline`, `close`) and saving and restoring a table (`serialize`, `restore`). It is built on four layers of the
 * same object, one file each: `hostcore.ts` (everything it keeps, its options and saved form, and the steps every part
 * takes: stamping and sending frames), `hostplay.ts` (the play of a hand: states, clocks, moves, bots, the end of a hand
 * and its audit), `hostceremony.ts` (the seed ceremony and the deal) and `hostseats.ts` (the seats: joins, the lobby,
 * every message a peer sends, leaving). This file exports what it exported before, so `index.ts` is unchanged.
 */
import { advanceMatch } from '@mjm/engine';
import type { SerializedHost } from './hostcore';
import { describeRestart } from './hostplay';
import { HostSeats } from './hostseats';

/** Restores this process has made (`restored.restore`). */
let restoresMade = 0;

export type { HostEvent, HostOptions, HostPhase, Link, SerializedHost } from './hostcore';
export { MAX_CEREMONY_ATTEMPTS } from './hostceremony';

export class TableHost extends HostSeats {
  /**
   * Snapshot everything needed to resume this table after the hosting app
   * restarts. Peers are marked disconnected; they reclaim seats with their
   * rejoin tokens. Call after every `onChange`.
   */
  serialize(): SerializedHost {
    return {
      version: 1,
      roomCode: this.roomCode,
      matchId: this.matchId,
      rules: this.rules,
      phase: this.phase,
      game: this.game,
      snapshot: this.snapshot,
      seats: this.seats.map((s) => ({ ...s, peerId: null, connected: s.isBot })),
      banks: this.banks.slice(),
      audits: this.audits.slice(),
      botSkill: this.botSkill,
      hostSecret: this.hostSecret,
      hostCommit: this.hostCommit,
      ceremonyAttempts: this.ceremonyAttempts,
      restartReasons: this.restarts.map(describeRestart),
      restarts: this.restarts.map((r) => ({ ...r, seats: r.seats.slice() })),
      ceremonyHand: this.ceremonyHand,
      standIns: [...this.standInSeats],
      handsWon: this.wins.slice(),
      pendingRestart: this.pendingRestart,
    };
  }

  protected override restore(data: SerializedHost): void {
    if (data.version !== 1) throw new Error(`Unknown table snapshot version ${String(data.version)}`);
    this.phase = data.phase;
    this.game = data.game;
    this.snapshot = data.snapshot;
    this.seats = data.seats.map((s) => ({ ...s, peerId: null, connected: s.isBot }));
    this.banks = data.banks.slice();
    this.audits.push(...data.audits);
    this.hostSecret = data.hostSecret ?? '';
    this.hostCommit = data.hostCommit ?? '';
    this.ceremonyAttempts = data.ceremonyAttempts ?? 1;
    this.restarts = data.restarts?.map((r) => ({ ...r, seats: r.seats.slice() })) ?? [];
    this.ceremonyHand = data.ceremonyHand ?? (this.phase === 'lobby' ? -1 : this.snapshot.handNumber);
    this.standInSeats = new Set((data.standIns ?? []).filter((s) => Number.isInteger(s) && s >= 0 && s <= 3));
    this.wins = data.handsWon?.slice() ?? [0, 0, 0, 0];
    // A table written while it waited to deal again (a restart during a restart) is still waiting.
    this.pendingRestart = data.pendingRestart === true;
    // Any ceremony in flight cannot continue without the peers' secrets; restart it when they return.
    if (this.phase === 'commit' || this.phase === 'reveal') {
      for (const s of this.seats) {
        s.commit = undefined;
        s.secret = undefined;
        s.supplied = undefined;
      }
      this.phase = 'lobby';
      this.pendingRestart = true;
    }
    if (this.phase === 'playing') this.clocks.clear();
    // Players may have been shown more than the snapshot holds (it is written a moment after the
    // fact): say where this table resumed, so their clients can tell a restart from a rewind.
    // Each restore names itself (`restore`, new for each start from a snapshot): a table restored twice from snapshots that
    // name the same point (the second before its latest write landed) sends two notices a client can tell apart from one
    // notice sent again on every rejoin. The name is the table's clock at the restore and a count of the restores this
    // process made, not a draw of the random source (which the deal's own shares come from): two starts of a table never
    // share a millisecond of its clock and a count.
    const restore = `${Math.round(this.now()).toString(36)}.${(++restoresMade).toString(36)}`;
    if (this.phase === 'playing' && this.game) this.restoredAt = { handNumber: this.game.handNumber, turnCounter: this.game.turnCounter, restore };
    else if (this.pendingRestart) this.restoredAt = { handNumber: this.snapshot.handNumber, turnCounter: -1, restore };
    else if (this.phase === 'hand_over' && this.game) {
      const next = advanceMatch(this.game);
      if (!next.matchOver) this.restoredAt = { handNumber: next.handNumber, turnCounter: -1, restore };
    }
  }

  /** Call periodically (e.g. every 500 ms) to enforce timers. */
  tick(): void {
    if (this.phase === 'playing' && this.game) {
      this.tickClocks();
      if (this.phase === 'playing') this.sendClockFrames();
      return;
    }
    if (this.deadline === null || this.now() < this.deadline) return;
    if (this.phase === 'lobby') {
      // A failed ceremony: try the hand again while a player is still here (otherwise a returning one restarts it).
      if (this.pendingRestart && this.anyHumanConnected()) this.retryCeremony();
      return;
    }
    if (this.phase === 'hand_over') {
      this.deadline = null;
      this.afterHand();
    } else if (this.phase === 'commit' || this.phase === 'reveal') {
      // Some peers missed the ceremony window. Decide for all of them at once so a restart
      // never gives later seats a zero-length commit window.
      this.deadline = null;
      const phase = this.phase;
      const late = this.seats.filter((s) => !s.isBot && (phase === 'commit' ? !s.commit : !s.secret));
      if (phase === 'commit') {
        for (const s of late) this.supplyShare(s);
      } else if (late.length > 0) {
        this.restartCeremony(late, 'no_reveal');
        return;
      }
      this.checkCeremony();
    }
  }

  nextDeadline(): number | null {
    return this.deadline;
  }

  close(): void {
    for (const u of this.unsubs) u();
    this.transport.close();
  }
}
