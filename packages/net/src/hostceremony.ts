/**
 * The table host's seed ceremony (`HostCeremony`, under `TableHost`; host.ts names the parts): commit and reveal for each
 * hand with the host's own share, a share the host supplies for a seat that is away or late, a restart that blames a seat
 * that did not reveal, a ceremony that fails and is tried again, and the deal from the agreed seed.
 */
import { dealFromSnapshot } from '@mjm/engine';
import { commitFor, deriveSeed, makeSecret, verifyReveals, type Commitment, type Reveal } from './fairness';
import { CEREMONY_RETRY_MS, CEREMONY_WINDOW_MS, type RestartCause } from './messages';
import type { SeatState } from './hostcore';
import { HostPlay } from './hostplay';

/**
 * Most ceremonies one hand may take. Every restart that blames names at least one human seat that had
 * not been blamed yet, and a blamed seat gets a host-supplied share for every later attempt at that
 * hand (it can never be blamed again), so the blamed restarts number at most the humans (4). A server
 * restart during the deal adds an attempt that blames nobody; a phone accepts two of those per hand
 * (`MAX_RESTART_ERAS`, client side). So an honest table needs at most 1 + 4 + 2 = 7 attempts, and a
 * phone that saw the attempts takes no more than that: once every human has been blamed, the next
 * attempt uses shares the host made and cannot fail on a reveal. (It was 6, which a table of four
 * humans with two server restarts in the deal reached honestly: the hand was then given up and dealt
 * again from attempt 1, which a phone that saw the earlier attempts fails.)
 */
export const MAX_CEREMONY_ATTEMPTS = 7;


export abstract class HostCeremony extends HostPlay {
  /**
   * The host supplies this seat's random share because it missed the commit window. The seat stays
   * human and keeps playing; the audit still verifies (its own share simply was not used this hand).
   */
  protected supplyShare(seat: SeatState, notify = true): void {
    seat.secret = makeSecret();
    seat.commit = commitFor(seat.secret);
    seat.supplied = true;
    if (notify) this.notifyStandIn(seat);
  }

  /** Tell a connected player their share was supplied. Must follow any commit_request so the client drops its own secret. */
  private notifyStandIn(seat: SeatState): void {
    if (seat.connected && seat.peerId && !seat.isBot && !seat.peerId.startsWith('gone-')) this.sendTo(seat.peerId, { t: 'stand_in', handNumber: this.snapshot.handNumber, attempt: this.ceremonyAttempts });
  }

  /**
   * Seats committed but never revealed, so no fair seed exists. Restart the ceremony; the
   * delinquent seats get host-supplied shares for the rest of this hand so they cannot stall the
   * table again, but they stay human and connected players keep receiving every message.
   */
  protected restartCeremony(late: SeatState[], cause: RestartCause): void {
    // Seats register before beginHand so the next attempt already supplies their shares.
    this.prepareHandRecord();
    for (const s of late) this.standInSeats.add(s.seat);
    this.beginHand(cause, late.map((s) => s.seat));
  }

  /** Reset the per-hand ceremony record when the hand to deal is not the one it belongs to. */
  private prepareHandRecord(): boolean {
    const hand = this.snapshot.handNumber;
    if (hand === this.ceremonyHand) return false;
    this.ceremonyHand = hand;
    this.ceremonyAttempts = 0;
    this.restarts = [];
    this.standInSeats = new Set();
    return true;
  }

  /**
   * The ceremony cannot produce a seed this host is willing to deal from. Nobody is blamed: tell
   * the table and return to the lobby. The hand is tried again on a 'start' from a seated player,
   * on the next tick after a short pause while a player is connected, or when a player rejoins.
   */
  private failCeremony(message: string): void {
    this.broadcast(() => ({ t: 'error', code: 'ceremony_failed', message }));
    for (const s of this.seats) {
      s.commit = undefined;
      s.secret = undefined;
      s.supplied = undefined;
    }
    this.phase = 'lobby';
    this.pendingRestart = true;
    this.deadline = this.now() + CEREMONY_RETRY_MS;
    // The next attempt starts a fresh record; clients that saw these attempts will not pass its audit.
    this.ceremonyHand = -1;
    this.broadcastLobby();
  }

  /** Deal the waiting hand again after a failed or interrupted ceremony. */
  protected retryCeremony(): void {
    this.pendingRestart = false;
    this.deadline = null;
    this.beginHand();
  }

  /**
   * Run the seed ceremony for the current hand. A repeat for the same hand number (a restart, or a
   * table restored mid-ceremony) is recorded in `restarts`; the counters reset only for a new hand.
   * Never runs while a hand is being played or after the match.
   */
  protected override beginHand(cause?: RestartCause, seats: number[] = []): void {
    if (this.phase !== 'lobby' && this.phase !== 'hand_over' && this.phase !== 'commit' && this.phase !== 'reveal') return;
    if (!this.prepareHandRecord() && this.ceremonyAttempts > 0) {
      this.restarts.push({ attempt: this.ceremonyAttempts, seats, cause: cause ?? 'host_restarted' });
    }
    this.ceremonyAttempts++;
    if (this.ceremonyAttempts > MAX_CEREMONY_ATTEMPTS) {
      this.failCeremony(`The deal could not be agreed after ${MAX_CEREMONY_ATTEMPTS} attempts.`);
      return;
    }
    this.phase = 'commit';
    this.clocks.clear();
    this.banks = [0, 1, 2, 3].map(() => this.rules.timeBankSeconds * 1000);
    this.hostSecret = makeSecret();
    this.hostCommit = commitFor(this.hostSecret);
    const supplied = this.standInSeats;
    for (const s of this.seats) {
      s.commit = undefined;
      s.secret = undefined;
      s.supplied = undefined;
      s.ready = false;
      if (s.isBot || !s.connected) {
        s.secret = makeSecret();
        s.commit = commitFor(s.secret);
        // A human who is away now gets the same notice on return as one stood in on purpose.
        if (!s.isBot) s.supplied = true;
      } else if (supplied.has(s.seat)) {
        this.supplyShare(s, false);
      }
    }
    this.deadline = this.now() + CEREMONY_WINDOW_MS;
    const attempt = this.ceremonyAttempts;
    this.announcing(() => {
      this.broadcast(() => ({ t: 'commit_request', handNumber: this.snapshot.handNumber, attempt }));
      for (const n of supplied) this.notifyStandIn(this.seats[n]);
    });
    this.notify();
    this.checkCeremony();
  }

  /**
   * Send a round of ceremony messages without reacting to answers that arrive during it (an
   * in-process peer answers synchronously). Every seat then sees the same order: commit_request,
   * stand_in, commits, reveal_request.
   */
  private announcing(send: () => void): void {
    this.ceremonyBusy = true;
    try {
      send();
    } finally {
      this.ceremonyBusy = false;
    }
  }

  protected checkCeremony(): void {
    if (this.ceremonyBusy) return;
    if (this.phase === 'commit') {
      if (this.seats.some((s) => !s.commit)) return;
      this.phase = 'reveal';
      this.deadline = this.now() + CEREMONY_WINDOW_MS;
      const commits = this.commits();
      this.announcing(() => {
        this.broadcast(() => ({ t: 'commits', handNumber: this.snapshot.handNumber, commits }));
        this.broadcast(() => ({ t: 'reveal_request', handNumber: this.snapshot.handNumber }));
      });
      this.notify();
    }
    if (this.phase === 'reveal') {
      if (this.seats.some((s) => !s.secret)) return;
      const check = verifyReveals(this.commits(), this.reveals());
      if (!check.ok) {
        // Human reveals are checked on receipt and the rest are the host's own, so this is a host
        // fault: never pin it on a seat (that would let a host abort deals it dislikes).
        console.error(`ceremony: shares for seats ${check.badSeats.join(', ')} do not match their commitments`);
        this.failCeremony('The host could not verify its own shares for this deal.');
        return;
      }
      const seed = deriveSeed(`${this.matchId}:${this.snapshot.handNumber}`, this.reveals());
      this.game = dealFromSnapshot(this.snapshot, seed, this.rules);
      this.phase = 'playing';
      this.deadline = null;
      // A hand can be over at the deal (a flower win): publish it straight away.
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
  }

  protected override commits(): Commitment[] {
    return [...this.seats.map((s) => ({ seat: s.seat, hash: s.commit! })), { seat: 4, hash: this.hostCommit }];
  }

  protected override reveals(): Reveal[] {
    return [...this.seats.map((s) => ({ seat: s.seat, secret: s.secret! })), { seat: 4, secret: this.hostSecret }];
  }
}
