/**
 * The table host's play of a hand (`HostPlay`, under `TableHost`; host.ts names the parts): the state each seat is sent
 * and its clock frames, the turn clocks and time banks, a move applied, the moves the table makes for bots and for seats
 * that left, are away or ran out of time, the end of a hand with its audit, and the next hand or the end of the match.
 */
import { advanceMatch, applyAction, chooseAction, hashState, legalActions, viewFor, type Action, type GameState } from '@mjm/engine';
import type { Commitment, Reveal } from './fairness';
import { CLOCK_FRAME_MS, type Audit, type CeremonyRestart, type HostMessage, type RestartCause } from './messages';
import { HostCore, type SeatState } from './hostcore';

export abstract class HostPlay extends HostCore {
  /** Every seat's commitment and the host's (`HostCeremony.commits`, hostceremony.ts): a hand's audit lists them. */
  protected abstract commits(): Commitment[];
  /** Every seat's secret and the host's (`HostCeremony.reveals`, hostceremony.ts): a hand's audit lists them. */
  protected abstract reveals(): Reveal[];
  /** Run the seed ceremony for the hand to deal (`HostCeremony.beginHand`, hostceremony.ts): a hand's end deals the next. */
  protected abstract beginHand(cause?: RestartCause, seats?: number[]): void;

  /**
   * While a hand is played, a seat that has heard nothing from the table for `CLOCK_FRAME_MS` gets a
   * `clock` frame: the turn the hand is at, stamped. A client that hears nothing for much longer
   * knows the link is silent, and one shown a turn it was never sent the state of knows a frame was
   * held back. Sent only to a seat that was sent that turn's state (an honest table always was).
   * A `pong` does not put it off: the app pings once a second, so its answers would leave the seat
   * without clock frames, and a link whose delay rises several seconds in one step would then bring
   * nothing for that delay plus the period, longer than the signalling heartbeat waits (`PONG_TIMEOUT_MS`).
   */
  protected sendClockFrames(): void {
    const game = this.game;
    if (!game) return;
    const now = this.now();
    for (const s of this.seats) {
      if (!s.peerId || s.isBot || !s.connected || s.peerId.startsWith('gone-')) continue;
      const shown = this.shown.get(s.peerId);
      if (!shown || shown.hand !== game.handNumber || shown.tc !== game.turnCounter) continue;
      if (now - (this.lastSent.get(s.peerId) ?? Number.NEGATIVE_INFINITY) < CLOCK_FRAME_MS) continue;
      this.sendTo(s.peerId, { t: 'clock', now: this.stamp(), hand: game.handNumber, tc: game.turnCounter });
    }
  }

  /** Expire base clocks into time banks, and auto-play seats whose bank is gone. */
  protected tickClocks(): void {
    const now = this.now();
    let changed = false;
    for (const [seat, clock] of [...this.clocks.entries()]) {
      if (now < clock.base) continue;
      if (!clock.inBank && this.banks[seat] > 0) {
        clock.inBank = true;
        changed = true;
        continue;
      }
      if (clock.inBank && now < clock.base + this.banks[seat]) continue;
      // Out of time: the bot moves for them.
      this.banks[seat] = 0;
      this.clocks.delete(seat);
      // A seat with no link has now had its whole clock: the table plays it without waiting until it returns.
      if (!this.seats[seat].connected) this.seats[seat].away = true;
      if (!this.game || legalActions(this.game, seat).length === 0) continue;
      this.apply(seat, this.timeoutAction(this.game, seat), 'timeout');
      return; // apply() re-arms clocks and may change phase
    }
    if (changed) this.broadcastState();
  }

  /**
   * What the table plays for a seat whose time has run out.
   *
   * Its own turn is played as a bot would play it, at Club strength at least, so a Beginner table
   * never punishes a lost connection with 1%-win play. An offer on another seat's discard is
   * different: the table takes it only when it is a win, and passes otherwise. A Chow, Pong or Kong
   * of a discard opens the player's hand for good, and that is theirs to decide, not the table's.
   * The same holds for every move the table makes for a seat that is away: its player may come back.
   */
  private timeoutAction(game: GameState, seat: number): Action {
    if (game.phase === 'claim') {
      const offered = legalActions(game, seat);
      if (offered.some((a) => a.type === 'hu')) return { type: 'hu' };
      if (offered.some((a) => a.type === 'pass')) return { type: 'pass' };
    }
    return chooseAction(game, seat, { seed: `timeout:${seat}`, skill: this.botSkill === 'beginner' ? 'club' : this.botSkill }) ?? { type: 'pass' };
  }

  /** Deadline (ms) shown to a seat: base clock, or base + remaining bank once in the bank. */
  private deadlineFor(seat: number): number | null {
    const c = this.clocks.get(seat);
    if (!c) return null;
    return c.inBank ? c.base + this.banks[seat] : c.base;
  }

  /** Charge the bank for time spent past the base clock when a seat acts. */
  protected settleClock(seat: number): void {
    const c = this.clocks.get(seat);
    if (!c) return;
    if (c.inBank) this.banks[seat] = Math.max(0, this.banks[seat] - (this.now() - c.base));
    this.clocks.delete(seat);
  }

  /** The state frame for `seat`, stamped `now` (by default a fresh `stamp()`). */
  protected stateMsg(seat: number, now = this.stamp()): HostMessage {
    const clock = this.clocks.get(seat);
    return {
      t: 'state',
      view: viewFor(this.game!, seat),
      hash: hashState(this.game!),
      deadline: this.deadlineFor(seat),
      timeBank: Math.round(this.banks[seat] / 1000),
      inTimeBank: clock?.inBank ?? false,
      now,
    };
  }

  /** Send every seat its state, every one stamped `now` (by default one fresh `stamp()` for all). */
  protected broadcastState(now = this.stamp()): void {
    this.broadcast((s) => this.stateMsg(s.seat, now));
    this.notify();
    this.emit('state');
  }

  /**
   * The table moves for this seat without waiting for a clock: a bot, a human who left on purpose
   * or was removed, or one whose link is down and whose clock already ran out in this absence.
   */
  private tablePlays(s: SeatState): boolean {
    return s.isBot || (!s.connected && (s.left === true || s.away === true));
  }

  /**
   * Start a clock for every human who owes an action and has none, connected or held (its link
   * dropped and its clock has not run out since); drop clocks for seats that no longer act. `t` is
   * the one reading of the clock this tick uses, for these clocks and for the stamps of the states
   * sent with them (`broadcastState(t)`, `stateMsg(seat, t)`): the state that starts a seat's turn
   * then gives it exactly the turn clock by its own deadline and stamp, whatever the process does
   * in between (a garbage-collection pause, a throttled CPU), as a client checks (`armedLate`).
   */
  protected armClocks(t = this.stamp()): void {
    if (!this.game || this.game.phase === 'ended') {
      this.clocks.clear();
      return;
    }
    for (const s of this.seats) {
      const owes = !this.tablePlays(s) && legalActions(this.game, s.seat).length > 0;
      if (owes && !this.clocks.has(s.seat)) this.clocks.set(s.seat, { base: t + this.rules.turnSeconds * 1000, inBank: false });
      else if (!owes && this.clocks.has(s.seat)) this.settleClock(s.seat);
    }
  }

  protected apply(seat: number, action: Action, source: 'player' | 'bot' | 'timeout'): void {
    if (!this.game) return;
    // The log says whether the seat's own player chose the move; its client checks that against what it sent.
    this.game = applyAction(this.game, seat, action, source === 'player' ? 'player' : 'auto');
    if (source === 'player') this.settleClock(seat);
    if (this.game.phase === 'ended') {
      this.clocks.clear();
      this.onHandOver();
      return;
    }
    const t = this.stamp();
    this.armClocks(t);
    this.broadcastState(t);
    this.runBots();
  }

  /** Let bots, and the table for seats that left or are away, act until a seat on a clock must move. */
  protected runBots(): void {
    if (this.phase !== 'playing' || !this.game || this.botTimerArmed) return;
    const actor = this.seats.find((s) => this.tablePlays(s) && legalActions(this.game!, s.seat).length > 0);
    if (!actor) return;
    const go = () => {
      this.botTimerArmed = false;
      if (this.phase !== 'playing' || !this.game) return;
      // The seat may have reconnected (or acted) while the timer was pending.
      if (!this.tablePlays(actor) || legalActions(this.game, actor.seat).length === 0) {
        this.runBots();
        return;
      }
      // A player who is away may come back: the table never takes a discard for them.
      const a = actor.away && !actor.isBot && !actor.left ? this.timeoutAction(this.game, actor.seat) : chooseAction(this.game, actor.seat, { seed: `${this.matchId}:bot${actor.seat}`, skill: this.botSkill });
      if (a) this.apply(actor.seat, a, 'bot');
      else this.runBots();
    };
    if (this.botDelayMs > 0) {
      this.botTimerArmed = true;
      this.schedule(go, this.botDelayMs);
    } else go();
  }

  protected onHandOver(): void {
    const game = this.game!;
    const audit: Audit = {
      matchId: this.matchId,
      handNumber: this.snapshot.handNumber,
      seed: game.seed,
      commits: this.commits(),
      reveals: this.reveals(),
      log: game.actionLog,
      finalHash: hashState(game),
      rngVersion: game.rngVersion,
      ceremonyAttempts: this.ceremonyAttempts,
      restarts: this.restarts.map((r) => ({ ...r, seats: r.seats.slice() })),
      restartReasons: this.restarts.map(describeRestart),
    };
    this.audits.push(audit);
    if (this.restoredAt?.handNumber === audit.handNumber) this.restoredAt = null;
    for (const w of game.result?.wins ?? []) this.wins[w.seat]++;
    this.phase = 'hand_over';
    for (const s of this.seats) s.ready = false;
    if (this.holdResult) {
      // Shown once the server has written the table as it is now (`HostOptions.holdResult`): until then every frame waits
      // behind it (`heldFrames`), and the intermission has not begun.
      this.deadline = null;
      this.broadcast((s) => (this.heldFrames.push({ peerId: s.peerId!, msg: null, seat: s.seat }), null));
      this.resultHeld = true;
      this.holdResult(() => this.releaseResult(audit.handNumber));
    } else this.showResult();
    this.notify();
    this.emit('hand_over');
  }

  /** The intermission starts: when the next hand is dealt, as the result sheets count down to it (none while nobody human is here). */
  private resultDeadline(): number | null {
    this.deadline = this.now() + this.intermissionMs;
    const next = this.anyHumanConnected() ? this.deadline : null;
    // Nobody human is here to press "next": pause so a returning player finds the table where they left it.
    if (!this.anyHumanConnected()) this.deadline = null;
    return next;
  }

  /** The result of the hand that just ended, as seat `seat` is shown it. */
  private resultFrame(seat: number, now: number, next: number | null): HostMessage {
    const game = this.game!;
    return { t: 'hand_over', result: game.result!, audit: this.audits[this.audits.length - 1], view: viewFor(game, seat), now, deadline: next };
  }

  /** Show every seat the result of the hand that just ended, and start the intermission. */
  private showResult(): void {
    const next = this.resultDeadline();
    const now = this.stamp();
    this.broadcast((s) => this.resultFrame(s.seat, now, next));
  }

  /**
   * The server wrote the table at the end of hand `h` (`HostOptions.holdResult`): the intermission starts, and every frame
   * held back since goes out in order, the result where it was due, and each ping's answer stamped now, after it. The
   * result goes to the link it was due to as the seat that link held then, even if the seat has since moved to another
   * device or the link was cut: a host with no hold would have sent it there before the frames behind it (a refusal of a
   * move that came in after the hand ended, the `disconnected`), and a link shown those without the result would see a
   * legal move refused in a hand it never saw end.
   */
  private releaseResult(h: number): void {
    if (!this.resultHeld) return;
    this.resultHeld = false;
    const frames = this.heldFrames.splice(0);
    const showing = this.phase === 'hand_over' && !!this.game && this.audits[this.audits.length - 1]?.handNumber === h;
    const next = showing ? this.resultDeadline() : null;
    const now = this.stamp();
    for (const f of frames) {
      if (f.msg === null) {
        if (showing && f.seat !== undefined) this.sendTo(f.peerId, this.resultFrame(f.seat, now, next));
      } else if (f.msg.t === 'pong') this.sendTo(f.peerId, { ...f.msg, now });
      else this.sendTo(f.peerId, f.msg);
    }
    this.notify();
  }

  protected afterHand(): void {
    if (this.phase !== 'hand_over' || !this.game || this.resultHeld) return;
    this.snapshot = advanceMatch(this.game);
    if (this.snapshot.matchOver) {
      this.phase = 'match_over';
      this.deadline = null;
      const finalView = { ...this.game, scores: this.snapshot.scores };
      this.broadcast((s) => ({ t: 'match_over', scores: this.snapshot.scores, view: viewFor(finalView, s.seat) }));
      this.notify();
      this.emit('match_over');
      return;
    }
    this.beginHand();
  }
}

/** Display text for a restart (seats shown 1-based). */
export function describeRestart(r: CeremonyRestart): string {
  const who = r.seats.map((s) => s + 1).join(', ');
  if (r.cause === 'no_reveal') return `seat ${who} did not reveal in time`;
  if (r.cause === 'disconnect') return `seat ${who} disconnected before revealing`;
  return 'the table restarted during the deal';
}
