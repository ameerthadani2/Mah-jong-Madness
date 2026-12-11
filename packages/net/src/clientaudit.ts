/**
 * The audit of a hand (`ClientAudit`, under `TableClient`): the checks run on a hand's audit when the hand ends
 * (`runAudit`) and on the record of a hand this device missed (`auditMissed`): the commitments and the shares, the seed,
 * the ceremony's attempts against what this device saw (`checkAccounting`), the replay (`clientreplay.ts`), and the
 * caveats that leave a hand amber.
 */
import { hashState, stableStringify, viewFor, WALL_RNG_VERSION, type GameState, type HandResult, type LoggedAction, type MatchSnapshot, type RuleSet, type TableView } from '@mjm/engine';
import { commitFor, deriveSeed, verifyReveals } from './fairness';
import { RESTART_CAUSES, type Audit } from './messages';
import { MAX_RUN_SCOPES } from './clientclock';
import type { LateScope, MoveJudge } from './clientmoves';
import { isAudit, isCommitSet, isInt, isObject, isRevealSet, isView, nextHand, snapshotFromView, viewDigest, withLateTurns, withPassed, type ClockAnchor, type PlayRecord, type RunScope, type SeenState } from './clientrecords';
import { AUDIT_CAVEATS, type AuditStatus, type AuditCheck, type PassedClaim } from './clientwords';
import { MAX_AUDITS, MAX_RESTART_ERAS } from './clientcore';
import { replayHand, type ReplayNotes, type ReplayInputs } from './clientreplay';
import { ClientWatch } from './clientwatch';

const PASSED_CAVEAT: Record<PassedClaim, string> = { pong: AUDIT_CAVEATS.passedPong, chow: AUDIT_CAVEATS.passedChow, kong: AUDIT_CAVEATS.passedKong };
const PASSED_LATE_CAVEAT: Record<PassedClaim, string> = { pong: AUDIT_CAVEATS.passedPongLate, chow: AUDIT_CAVEATS.passedChowLate, kong: AUDIT_CAVEATS.passedKongLate };

/** The first turn of a hand this device was shown (its earliest state on record), or +Infinity when it was shown none. */
function firstShown(play: PlayRecord | undefined): number {
  let first = Number.POSITIVE_INFINITY;
  for (const f of play?.seen ?? []) if (isInt(f.tc) && f.tc < first) first = f.tc;
  return first;
}

/** Whether `log` credits a move to seat `me` before turn `from` (an entry that names no turn counts as one). */
function movedBefore(log: unknown, me: number, from: number): boolean {
  return Array.isArray(log) && log.some((e) => isObject(e) && e.seat === me && !(isInt(e.n) && e.n >= from));
}

/** The caveats that say the table played for this seat without its watching: while its link was down, on a turn that reached it late, and each kind of claim passed in either. */
function tableMoveCaveats(notes: ReplayNotes): string[] {
  const out: string[] = [];
  if (notes.tableMoved) out.push(AUDIT_CAVEATS.tableMoved);
  if (notes.tableMovedLate) out.push(AUDIT_CAVEATS.tableMovedLate);
  const passed = notes.passedClaims ?? [];
  for (const late of [false, true]) {
    const kinds = new Set(passed.filter((p) => (p.late === true) === late).map((p) => p.claim));
    for (const k of ['pong', 'chow', 'kong'] as const) if (kinds.has(k)) out.push((late ? PASSED_LATE_CAVEAT : PASSED_CAVEAT)[k]);
  }
  return out;
}

export abstract class ClientAudit extends ClientWatch {
  /**
   * The audit of a hand that ended while this client's link was down. It is checked as far as a
   * device that was not there can check it: the shares and the seed, a replay from where the last
   * verified hand left the match, the ceremony accounting, and whatever this client did see of the
   * hand before it left (its own reveal, the states it was shown, the moves it sent). A hand that
   * passes is `partial` (this device did not watch it) and the next hand chains onto it; one that
   * fails also fails the hand now on the table. The host cannot use this path for a hand this
   * client watched over an unbroken link.
   */
  protected auditMissed(audit: Audit): void {
    const h = audit.handNumber;
    const rules = this.pinnedRules ?? this.state.rules;
    if (!rules || !this.state.matchId) return;
    if (h === this.openHand && audit.matchId === this.state.matchId) this.openRecordOn = this.epoch;
    if (audit.matchId !== this.state.matchId) {
      this.flag(this.activeHand(), 'Host sent the record of a hand from a different match');
      return;
    }
    if (this.handsEnded.has(h)) {
      const prior = this.state.audits.find((a) => a.audit.handNumber === h && a.audit.matchId === this.state.matchId);
      if (prior && stableStringify(prior.audit) !== stableStringify(audit)) {
        const problem = 'Host sent a different audit for a hand it had already ended';
        this.flag(this.activeHand(), problem);
        this.update({ audits: [...this.state.audits, { audit, status: 'failed' as const, failures: [problem], caveats: [] }].slice(-MAX_AUDITS), matchFailed: true, matchEndVerified: false });
      }
      return;
    }
    const base = this.chainBase(h);
    // Nothing to chain from: the hands in between stay a gap, noted on the next hand this client sees.
    if (!base) return;
    if (base.matchOver || base.handNumber !== h) {
      this.flag(this.activeHand(), 'The record of the hands this device missed does not follow from the last hand it verified');
      return;
    }
    const away = this.openHand === null ? this.quietSince !== this.epoch : this.handEpoch !== this.epoch;
    if (!away) {
      const problem = 'Host reported a hand as missed although this device was connected throughout';
      this.flag(h, problem);
      this.failNow(problem);
      return;
    }
    const failures: string[] = [...(this.tamper.get(h) ?? [])];
    const caveats: string[] = [AUDIT_CAVEATS.away];
    const notes: ReplayNotes = { tableMoved: false };
    // A hand this device saw nothing of is judged from the last frame it held before it went away.
    const unseen: PlayRecord | undefined = this.lastStamp ? { hand: h, seen: [], sent: [], ledgerFrom: null, before: { ...this.lastStamp } } : undefined;
    const me = this.state.seat;
    const { commitsOk, revealsOk } = this.checkShareSets(audit, failures);
    this.checkSeed(audit, commitsOk && revealsOk, failures);
    // This client's own share counts only when it revealed in the attempt that was dealt: after
    // any other attempt an honest host stands the absent seat in.
    const rec = this.recordFor(h);
    const last = rec?.attempts[rec.attempts.length - 1];
    if (last && last.n === audit.ceremonyAttempts && this.commitHand === h) {
      if (last.committed && last.revealed && !last.stoodIn && this.secret) {
        const mine = commitsOk ? audit.commits.find((c) => c.seat === me) : undefined;
        if (!mine || mine.hash !== commitFor(this.secret)) failures.push('Host altered my commitment');
        const myReveal = revealsOk ? audit.reveals.find((r) => r.seat === me) : undefined;
        if (!myReveal || myReveal.secret !== this.secret) failures.push('Host altered my secret');
      }
      for (const c of this.setFor(h) ?? []) {
        const a = commitsOk ? audit.commits.find((x) => x.seat === c.seat) : undefined;
        if (!a || a.hash !== c.hash) failures.push(`Commitment for seat ${c.seat} changed after the fact`);
      }
    }
    let replayed: GameState | null = null;
    const end: SeenState = { tc: Number.POSITIVE_INFINITY, epoch: this.epoch, era: this.era, at: this.now(), run: this.runId, seg: this.seg(), owes: false, deadline: null, timeBank: 0, inBank: false, hash: '' };
    if (me !== null && Array.isArray(audit.log) && audit.log.some((e) => isObject(e) && e.seat === me)) this.missedMoves = true;
    try {
      replayed = this.replayChecked(base, audit.seed, rules, audit.log, h, end, failures, [], notes, unseen);
      if (hashState(replayed) !== audit.finalHash) failures.push('Replaying the action log does not reproduce the final state');
    } catch (e) {
      failures.push(`Replay failed: ${(e as Error).message}`);
    }
    failures.push(...this.checkAccounting(audit));
    if (isInt(audit.ceremonyAttempts) && audit.ceremonyAttempts > 1) caveats.push(AUDIT_CAVEATS.restarted);
    caveats.push(...tableMoveCaveats(notes));
    if (notes.lateShown) caveats.push(AUDIT_CAVEATS.lateShown);
    if (notes.appClock) caveats.push(AUDIT_CAVEATS.appClock);
    if (notes.skillUnknown) caveats.push(AUDIT_CAVEATS.skillUnknown);
    if (notes.damaged) caveats.push(AUDIT_CAVEATS.damaged);
    if (notes.overflow) caveats.push(AUDIT_CAVEATS.overflow);
    if (notes.inFlight) caveats.push(AUDIT_CAVEATS.inFlight);
    if (notes.lateCopy) caveats.push(AUDIT_CAVEATS.lateCopy);
    if (notes.noAnswer) caveats.push(AUDIT_CAVEATS.noAnswer);
    const status: AuditStatus = failures.length > 0 ? 'failed' : 'partial';
    this.handsEnded.add(h);
    if (this.openHand === h) this.openHand = null;
    this.atStart = false;
    this.expected = replayed && hashState(replayed) === audit.finalHash ? nextHand(replayed) : null;
    this.chainChecked = null;
    this.noteChainEnd(h);
    this.tamper.delete(h);
    // A record that fails is the host's doing now, not then: the hand on the table carries it too.
    if (status === 'failed') this.flag(this.activeHand(), `The record of hand ${h + 1}, played while this device was away, failed its checks`);
    this.update({ audits: [...this.state.audits, { audit, status, failures, caveats }].slice(-MAX_AUDITS), claimsPassedAway: withPassed(this.state.claimsPassedAway, h, notes.passedClaims ?? []), turnsShownLate: withLateTurns(this.state.turnsShownLate, h, { turns: notes.lateTurns ?? [], of: notes.turnsMeasured ?? 0 }), ...(status === 'failed' ? { matchFailed: true } : {}) });
  }

  /** Exactly one commitment and one secret per seat 0–4: an extra share would let the host move the seed. */
  private checkShareSets(audit: Audit, failures: string[]): { commitsOk: boolean; revealsOk: boolean } {
    const commitsOk = isCommitSet(audit.commits);
    const revealsOk = isRevealSet(audit.reveals);
    if (!commitsOk) failures.push('Audit must list exactly one commitment for each of seats 0–4');
    if (!revealsOk) failures.push('Audit must list exactly one secret for each of seats 0–4');
    return { commitsOk, revealsOk };
  }

  /** Every secret matches its commitment, and the seed is derived from them under this match's id. */
  private checkSeed(audit: Audit, setsOk: boolean, failures: string[]): void {
    if (setsOk) {
      const rv = verifyReveals(audit.commits, audit.reveals);
      if (!rv.ok) failures.push(`Reveals do not match commitments for seats ${rv.badSeats.join(', ')}`);
      let seed: string | null = null;
      try {
        seed = deriveSeed(`${this.state.matchId}:${audit.handNumber}`, audit.reveals);
      } catch {
        seed = null;
      }
      if (seed !== audit.seed) failures.push('Seed was not derived from the revealed secrets');
    }
    if (audit.rngVersion !== WALL_RNG_VERSION) failures.push(`Unknown shuffle construction ${audit.rngVersion}`);
  }

  /**
   * verifyAudit, plus the replayed final state when the replay ran (to chain the next hand onto). `beforeJoin`: the log
   * credits this seat with moves this device did not watch being made (before it joined the hand part-way, or on another
   * device the server named, `otherDevice`), so the end of the match is not shown as verified (`missedMoves`).
   */
  protected runAudit(audit: Audit, finalView: TableView, announced: HandResult | undefined, end: SeenState | null): { check: AuditCheck; replayed: GameState | null; anchors: ClockAnchor[]; passed: Array<{ turn: number; claim: PassedClaim; late?: boolean }>; late: { turns: number[]; of: number }; beforeJoin: boolean } {
    const failures: string[] = [];
    const caveats: string[] = [];
    let replayed: GameState | null = null;
    const anchors: ClockAnchor[] = [];
    const notes: ReplayNotes = { tableMoved: false };
    const rules = this.pinnedRules ?? this.state.rules;
    const none = { turns: [], of: 0 };
    if (!rules || !this.state.matchId) return { check: { status: 'unverified', failures: ['No match context'], caveats }, replayed, anchors, passed: [], late: none, beforeJoin: false };
    if (!isAudit(audit) || !isView(finalView)) return { check: { status: 'failed', failures: ['The audit is malformed'], caveats }, replayed, anchors, passed: [], late: none, beforeJoin: false };
    const h = audit.handNumber;
    const me = this.state.seat;

    // 1. Anything the host did wrong while the hand was under way, and an audit for some other match.
    failures.push(...(this.tamper.get(h) ?? []));
    if (audit.matchId !== this.state.matchId) failures.push('The audit is for a different match than the one this seat is in');

    // 2. Exactly one commitment and one secret per seat 0–4.
    const { commitsOk, revealsOk } = this.checkShareSets(audit, failures);

    // 3. Participation: we committed, or the host told us it made our share.
    const stoodIn = this.standInHand === h;
    // A record restored after an app restart may lack the last thing the app did: if it holds no
    // note of the attempt that was dealt, this client cannot say whether its share was used.
    const rec = this.recordFor(h);
    // (Not when this run, holding the seat, was sent the set with another device's commitment for it, or waited for the deal
    // two ceremony windows: `setHereRun`, `seatedRun`.)
    const forgot = this.lapseHand === h && !stoodIn && !rec?.attempts.some((a) => a.n === audit.ceremonyAttempts) && this.setHereRun !== h && this.seatedRun !== h;
    const tookPart = (this.commitHand === h && !forgot) || stoodIn;
    const joined = !tookPart && this.joinedHand === h;
    if (joined) caveats.push(AUDIT_CAVEATS.joined);
    else if (forgot) caveats.push(AUDIT_CAVEATS.appRestart);
    else if (!tookPart) failures.push('Host never asked this seat to commit');
    // A hand this device came to part-way, or whose deal a restarted app holds no record of, or that the table stood in for
    // while this device's ledger did not hold it from the deal (it was told so only once back, say, with no record of the
    // hand): it did not watch the moves the log credits to the seat before the first state it was shown there. Like the
    // moves of a hand it missed, they keep the end of the match from being shown as verified.
    const play0 = this.plays.find((p) => p.hand === h);
    const heldFromDeal = play0 !== undefined && (play0.ledgerFrom === 0 || (play0.vouched ?? []).some((v) => v.from === 0));
    const beforeJoin = (joined || forgot || (stoodIn && !heldFromDeal)) && me !== null && movedBefore(audit.log, me, firstShown(play0));
    // Such a restarted app that holds the whole of what this device sent (the app's journal vouched for its record,
    // `journalWhole`), with nothing of the hand on record (no state shown, no move sent, no stretch another device held) and
    // no word of another device since: every move this device sent in the hand is on record, so a move the log credits to
    // the player that it does not hold was never made here, and an honest host takes a move as the player's own only from a
    // device that holds the seat (another one it names: a seat-taken notice, a welcome that says so). Held from the deal.
    if (forgot && this.journalWhole && !this.elsewhereOpen) {
      const play = this.plays.find((p) => p.hand === h);
      if (!play) this.playFor(h).ledgerFrom = 0;
      else if (play.ledgerFrom === null && play.seen.length === 0 && play.sent.length === 0 && !play.otherDevice) play.ledgerFrom = 0;
    }

    // 4. Our own share.
    if (tookPart && stoodIn) caveats.push(AUDIT_CAVEATS.standIn);
    else if (tookPart && this.secret) {
      const mine = commitsOk ? audit.commits.find((c) => c.seat === me) : undefined;
      const commitBad = !mine || mine.hash !== commitFor(this.secret);
      const myReveal = revealsOk ? audit.reveals.find((r) => r.seat === me) : undefined;
      const secretBad = !myReveal || myReveal.secret !== this.secret;
      // The server said another device held the seat while this device's share could still be refused: the deal may use
      // a share made there (another commitment for the seat, and its secret), as an honest host does when the takeover
      // came before this device's commitment.
      if (commitBad && this.shareElsewhere(h, audit.ceremonyAttempts)) caveats.push(AUDIT_CAVEATS.shareElsewhere);
      else {
        if (commitBad) failures.push('Host altered my commitment');
        if (secretBad) failures.push('Host altered my secret');
      }
    }

    // 5. The commitments we were shown before revealing (only our own share depended on them).
    if (forgot) {
      // Whatever set this client holds belongs to an attempt before the one that was dealt.
    } else if (this.laterSetHeldBack(h, audit, commitsOk)) {
      // Dealt from a later attempt's set, which holds another device's share for this seat, a ceremony window or more after
      // this device held the seat again (see `laterSetHeldBack`).
      if (!failures.includes('Host altered my commitment')) failures.push('Host altered my commitment');
    } else if (this.setOfOtherAttempt(h, audit, commitsOk)) {
      // The set of an earlier attempt, and the seat was opened on another device after it came: a later attempt was
      // agreed there (see `setOfOtherAttempt`).
      if (!caveats.includes(AUDIT_CAVEATS.shareElsewhere)) caveats.push(AUDIT_CAVEATS.shareElsewhere);
    } else if (this.setFor(h)) {
      for (const c of this.setFor(h) ?? []) {
        const a = commitsOk ? audit.commits.find((x) => x.seat === c.seat) : undefined;
        if (!a || a.hash !== c.hash) failures.push(`Commitment for seat ${c.seat} changed after the fact`);
      }
    } else if (tookPart && !stoodIn) {
      if (this.lapseHand === h) caveats.push(AUDIT_CAVEATS.appRestart);
      // (Published to the device that held the seat then: see step 4.)
      else if (this.shareElsewhere(h, audit.ceremonyAttempts)) {
        if (!caveats.includes(AUDIT_CAVEATS.shareElsewhere)) caveats.push(AUDIT_CAVEATS.shareElsewhere);
      } else failures.push('The commitments for this hand never arrived');
    }

    // 6. Reveals, seed and replay.
    this.checkSeed(audit, commitsOk && revealsOk, failures);
    const start = this.handStart && this.handStart.handNumber === h ? this.handStart : snapshotFromView(finalView, true);
    // The deal used this device's secret, so the hand's first frame was made after the secret was sent.
    const mySecret = revealsOk ? audit.reveals.find((r) => r.seat === me)?.secret : undefined;
    const deal = tookPart && !stoodIn && mySecret === this.secret ? this.dealFixed(h) : null;
    if (deal) anchors.push(deal);
    try {
      replayed = this.replayChecked(start, audit.seed, rules, audit.log, h, end, failures, anchors, notes);
      if (hashState(replayed) !== audit.finalHash) failures.push('Replaying the action log does not reproduce the final state');
      // The result and scores the host announced must be the ones the replay produces.
      if (announced && stableStringify(replayed.result) !== stableStringify(announced)) failures.push('Announced result differs from the replayed hand');
      if (replayed.scores.join(',') !== finalView.scores.join(',')) failures.push('Announced scores differ from the replayed hand');
      // The result's view is what the result screen shows: the replayed state's view for this seat, and nothing else.
      if (me !== null && viewDigest(finalView) !== viewDigest(viewFor(replayed, me))) failures.push(`The view of the table this seat was shown at turn ${replayed.turnCounter} is not the replayed one`);
      // The replayed state must agree with everything we were shown about our own seat.
      if (me !== null && finalView.players[me]?.hand) {
        const mine = replayed.players[me].hand.slice().sort((a, b) => a - b).join(',');
        const shown = finalView.players[me].hand!.slice().sort((a, b) => a - b).join(',');
        if (mine !== shown) failures.push('My final hand differs from the replay');
      }
    } catch (e) {
      failures.push(`Replay failed: ${(e as Error).message}`);
    }

    // 7. Ceremony accounting: restarts must be the ones an honest table could produce.
    failures.push(...this.checkAccounting(audit));

    // 8. Green only for a deal this device watched whole, in one attempt, over one unbroken link.
    if (isInt(audit.ceremonyAttempts) && audit.ceremonyAttempts > 1) caveats.push(AUDIT_CAVEATS.restarted);
    if (rec?.linkLost) caveats.push(AUDIT_CAVEATS.linkLost);
    else if (tookPart && !stoodIn && rec && !rec.fromStart) caveats.push(AUDIT_CAVEATS.missedAttempts);
    if (this.gapHand === h) caveats.push(AUDIT_CAVEATS.gap);
    if (this.brokenHand === h) caveats.push(AUDIT_CAVEATS.unchained);
    if (this.rewinds.some((x) => x.hand === h && x.undone)) caveats.push(AUDIT_CAVEATS.serverRestart);
    if (this.rewinds.some((x) => x.hand === h && x.again)) caveats.push(AUDIT_CAVEATS.restartedAgain);
    caveats.push(...tableMoveCaveats(notes));
    if (notes.restartClock) caveats.push(AUDIT_CAVEATS.restartClock);
    if (notes.appClock) caveats.push(AUDIT_CAVEATS.appClock);
    if (notes.lateShown) caveats.push(AUDIT_CAVEATS.lateShown);
    if (notes.skillUnknown) caveats.push(AUDIT_CAVEATS.skillUnknown);
    if (notes.damaged) caveats.push(AUDIT_CAVEATS.damaged);
    if (notes.overflow) caveats.push(AUDIT_CAVEATS.overflow);
    if (notes.inFlight) caveats.push(AUDIT_CAVEATS.inFlight);
    if (notes.lateCopy) caveats.push(AUDIT_CAVEATS.lateCopy);
    if (notes.noAnswer) caveats.push(AUDIT_CAVEATS.noAnswer);
    // (A ping sent while this device waited for the deal went unanswered: the waits that fail a held deal could not run.)
    if (this.hushed.includes(h)) caveats.push(AUDIT_CAVEATS.waitUnanswered);
    if (notes.otherDevice) caveats.push(AUDIT_CAVEATS.otherDevice);
    if (notes.journalLost) caveats.push(AUDIT_CAVEATS.journalLost);
    // An app restart around the deal: this device cannot say it watched all of it, whatever its record now shows.
    // (A seat that joined mid-hand has already said it took no part in the deal.)
    if (this.lapseHand === h && this.lapseDeal && !joined && !caveats.includes(AUDIT_CAVEATS.appRestart)) caveats.push(AUDIT_CAVEATS.appRestart);

    const status: AuditStatus = failures.length > 0 ? 'failed' : caveats.length > 0 ? 'partial' : 'ok';
    // (Moves this device did not watch being made, on another device the server named: the end of the match is not verified.)
    return { check: { status, failures, caveats }, replayed, anchors, passed: notes.passedClaims ?? [], late: { turns: notes.lateTurns ?? [], of: notes.turnsMeasured ?? 0 }, beforeJoin: beforeJoin || notes.otherDevice === true || notes.journalLost === true };
  }

  /** Replay the hand and check it (`replayHand`, clientreplay.ts), on what this client recorded and measured of it. */
  private replayChecked(start: MatchSnapshot, seed: string, rules: RuleSet, log: LoggedAction[], h: number, end: SeenState | null, failures: string[], anchors: ClockAnchor[] = [], notes?: ReplayNotes, unseen?: PlayRecord): GameState {
    const c: ReplayInputs = {
      state: this.state,
      plays: this.plays,
      pinnedSkill: this.pinnedSkill,
      tableSkill: this.tableSkill,
      frozenBots: this.frozenBots,
      ownAbsences: this.ownAbsences,
      clockBase: this.clockBase,
      runId: this.runId,
      recordFor: (x) => this.recordFor(x),
      lateScope: (pongs) => this.lateScope(pongs),
      moveJudge: (x) => this.moveJudge(x),
    };
    return replayHand(c, start, seed, rules, log, h, end, failures, anchors, notes, unseen);
  }

  /**
   * The run of the app, the strongest fixed point kept in it (see `lateAnchor`; with `pongs`, the strongest of its
   * answers to pings, as the Fair play count weighs them) and its pauses (see `lateBy`), with the same for each earlier
   * run of the app whose frames the record holds (`earlier`).
   */
  protected lateScope(pongs = false): LateScope {
    return {
      run: this.runId,
      best: pongs ? this.bestPong : this.bestAnchor,
      pauses: this.pauses,
      earlier: this.earlier.map((e) => ({ run: e.run, best: pongs ? e.bestPong : e.best, pauses: e.pauses })),
    };
  }

  /**
   * What this run of the app carries, and what the earlier runs carried, for the record: only the runs whose frames,
   * moves, answers or pings the hands on record hold, at most `MAX_RUN_SCOPES` (the latest).
   */
  protected runScopes(): RunScope[] {
    const used = new Set<string>();
    for (const p of this.plays) {
      for (const f of p.seen) if (typeof f.run === 'string') used.add(f.run);
      for (const x of p.sent) if (typeof x.run === 'string') used.add(x.run);
      for (const k of p.pongs ?? []) if (typeof k.run === 'string') used.add(k.run);
      for (const k of p.pingedFrom ?? []) used.add(k.run);
    }
    const mine = (b: LateScope['best']) => (b && b.run === this.runId ? { ...b } : null);
    const own: RunScope = { run: this.runId, best: mine(this.bestAnchor), bestPong: mine(this.bestPong), pauses: this.pauses.map((p) => ({ from: p.from, to: p.to })) };
    return [...this.earlier.filter((e) => used.has(e.run)), own].slice(-MAX_RUN_SCOPES);
  }

  /** What the table-move checks (`judgeTableMove`) read of this client's clock record for hand `h`, and keep. */
  protected moveJudge(h: number): MoveJudge {
    return { clockBase: this.clockBase, gapVerdicts: this.gapVerdicts, ownAbsences: this.ownAbsences, dealAfter: this.shareSent(h) };
  }

  /**
   * The latest point in this run of the app the deal of hand `h` came after, on this device's clock, and over which link
   * (null: none): when this device last sent its share for the hand, or joined a link a commit request for it then came on
   * (`AttemptRecord.askedAt`: the host deals only after every commit request it sends for the hand).
   */
  private shareSent(h: number): MoveJudge['dealAfter'] {
    let out: MoveJudge['dealAfter'] = null;
    for (const x of this.recordFor(h)?.attempts ?? []) {
      if (typeof x.askedAt === 'number' && x.askedRun === this.runId && isInt(x.askedSeg) && isInt(x.askedEpoch) && (!out || x.askedAt > out.at)) out = { at: x.askedAt, run: this.runId, seg: x.askedSeg, epoch: x.askedEpoch };
      if (!x.revealed || typeof x.revealedAt !== 'number' || x.revealedRun !== this.runId || !isInt(x.revealedSeg) || !isInt(x.revealedEpoch)) continue;
      if (!out || x.revealedAt > out.at) out = { at: x.revealedAt, run: this.runId, seg: x.revealedSeg, epoch: x.revealedEpoch };
    }
    return out;
  }

  /**
   * Whether the share the deal of hand `h` (dealt in attempt `dealt`) used for this seat may have been made on another
   * device: the last attempt at or before the dealt one that this device committed in is marked (the server said another
   * device held the seat after that commitment and before the deal reached this device, `AttemptRecord.elsewhere`), and
   * either a later attempt was dealt (this device was asked to commit to none after it), or this device neither revealed in
   * the dealt attempt nor holds a set of its commitments with its own in it: an honest host deals from this device's share
   * once it has the secret, and holds its commitment in the set it publishes once it took it.
   */
  private shareElsewhere(h: number, dealt: unknown): boolean {
    if (!isInt(dealt)) return false;
    const last = (this.recordFor(h)?.attempts ?? []).filter((a) => a.n <= dealt && a.committed).pop();
    if (!last?.elsewhere) return false;
    // Seated here again after the mark and sent the set that holds the other share: this device revealed nothing against
    // it, so an honest table could not deal from it (`AttemptRecord.setHere`).
    if (last.setHere) return false;
    // Seated here again, and still waiting for the deal two ceremony windows later: the dealt attempt began while this
    // device held the seat, and an honest table asks the seat's holder to commit (`AttemptRecord.seated`).
    if (dealt > last.n) return (last.seated ?? 0) < 2;
    // Seated here again, and still waiting one window later: the other device's share was not all the deal waited for.
    if ((last.seated ?? 0) >= 1) return false;
    const held = this.setFor(h)?.find((c) => c.seat === this.state.seat);
    return !last.revealed && (!held || !this.secret || held.hash !== commitFor(this.secret));
  }

  /**
   * Whether hand `h` was dealt from the set of a later attempt this client holds (`CommitSetRecord.later`: agreed while
   * another device held the seat, with that device's commitment for it), after this device, seated again since the
   * notice, waited for the deal a ceremony window or more (`seated`). An honest host sends a later attempt's set to this
   * device only while the seat has not revealed in that attempt: behind the welcome (`TableHost.onJoin`), or when the
   * commit step, holding the other device's commitment, ends after this device took the seat back. Then no other device
   * can reveal for the seat (the host takes a secret only from the link that seats it), and this device reveals nothing
   * against the set, so the table cannot deal from it: at the end of the reveal step it gives up on the attempt, and asks
   * this device to commit to the next, or tells it of the share it made for the seat (either drops the set). The deal is
   * judged only after the wait of one ceremony window, as for the attempt under way when this device was seated again
   * (`shareElsewhere`): within it the hand stays amber. The deal used every commitment of the set, so it is that attempt's.
   */
  private laterSetHeldBack(h: number, audit: Audit, commitsOk: boolean): boolean {
    const set = this.setRecord(h);
    if (!set?.later || (set.seated ?? 0) < 1 || !commitsOk) return false;
    return audit.commits.length === set.commits.length && set.commits.every((c) => audit.commits.some((a) => a.seat === c.seat && a.hash === c.hash));
  }

  /**
   * Whether the commitment set this client holds for the hand of `audit` is that of an earlier attempt than the one dealt,
   * which an honest table agreed with another device: the set names its attempt (`CommitSetRecord.attempt`), below the
   * audit's count; after the set came the server said another device held the seat, before the deal reached this device
   * (`away`), and this device, seated again, did not wait for the deal two ceremony windows (`seated`: an honest host
   * asks the seat's holder to commit to an attempt it begins); and the deal used a share for the seat that is not this
   * device's (an honest host never uses a share from one attempt in another). An honest host asks a seat's holder to
   * commit to each attempt, or tells it of the share it made for the seat (`stand_in`, on its return too), and either
   * drops the set this client holds; it tells a device that held the seat elsewhere nothing of an attempt that device
   * committed to. The restarts are still held to the accounting (`checkAccounting`), and the hand is amber: restarted, and
   * a share made elsewhere.
   */
  private setOfOtherAttempt(h: number, audit: Audit, commitsOk: boolean): boolean {
    const set = this.setRecord(h);
    if (!set || !set.away || (set.seated ?? 0) >= 2 || !isInt(set.attempt) || !isInt(audit.ceremonyAttempts) || set.attempt >= audit.ceremonyAttempts) return false;
    if (!commitsOk) return false;
    const mine = audit.commits.find((c) => c.seat === this.state.seat);
    return !!mine && !(this.secret && mine.hash === commitFor(this.secret));
  }

  private checkAccounting(audit: Audit): string[] {
    const failures: string[] = [];
    const h = audit.handNumber;
    const attempts = audit.ceremonyAttempts;
    const restarts = Array.isArray(audit.restarts) ? audit.restarts : null;
    if (!isInt(attempts) || attempts < 1) return ['Audit does not say how many ceremonies were run'];
    if (!restarts) return ['Audit does not list the ceremony restarts'];
    if (restarts.length !== attempts - 1) failures.push(`Audit lists ${restarts.length} restarts for ${attempts} ceremony attempts`);
    // The bot seats as they stood at the match's first deal: the host cannot add phantom humans later.
    const bots = this.frozenBots ?? this.state.seats.filter((s) => s.isBot).map((s) => s.seat);
    const humans = 4 - bots.length;
    // A restart the server made by restarting blames nobody, so it adds an attempt beyond one per human seat; a server can
    // say it restarted at will, so at most `MAX_RESTART_ERAS` such restarts count (the hand is amber either way: the server
    // could have picked its deal).
    const serverRestarts = (restarts ?? []).filter((r) => isObject(r) && r.cause === 'host_restarted').length;
    const most = 1 + humans + Math.min(serverRestarts, MAX_RESTART_ERAS);
    if (attempts > most) failures.push(`${attempts} ceremony attempts is more than ${most}, the most an honest table with ${humans} human seats needs`);
    restarts.forEach((r, i) => {
      if (!isObject(r) || r.attempt !== i + 1 || !Array.isArray(r.seats) || !RESTART_CAUSES.includes(r.cause)) {
        failures.push(`Restart ${i + 1} is malformed`);
        return;
      }
      for (const s of r.seats) {
        if (!isInt(s) || s < 0 || s > 3) failures.push(`Restart ${i + 1} names seat ${String(s)}, which is not a player seat`);
        else if (bots.includes(s)) failures.push(`Restart ${i + 1} blames seat ${s + 1}, which is a bot`);
      }
    });
    // A blamed seat gets a host-supplied share for the rest of the hand, so it is never the reason
    // for a second restart.
    const blamed = new Set<number>();
    restarts.forEach((r, i) => {
      if (!isObject(r) || !Array.isArray(r.seats)) return;
      const named = r.seats.filter(isInt);
      for (const s of named) if (blamed.has(s)) failures.push(`Restart ${i + 1} blames seat ${s + 1} again after the host had stood it in`);
      for (const s of named) blamed.add(s);
    });
    failures.push(...this.checkOwnAttempts(h, attempts, restarts));
    return failures;
  }

  /**
   * Compare the attempts and restarts with what this client saw of the ceremony itself. Every
   * attempt it heard of must be within the audit's count; when it watched from the first attempt
   * without losing its link it saw them all, so the count must match and a restart with nobody to
   * blame cannot be honest (only a host that crashed restarts that way, and that drops every link).
   * A restart that blames this seat must follow an attempt it did not reveal in, and every later
   * attempt must stand it in, whether or not the link held: otherwise the host re-dealt after
   * seeing this seat's secret.
   */
  private checkOwnAttempts(h: number, attempts: number, restarts: unknown[]): string[] {
    const rec = this.recordFor(h);
    if (!rec || rec.attempts.length === 0) return [];
    const me = this.state.seat;
    const failures: string[] = [];
    const byN = new Map(rec.attempts.map((a) => [a.n, a]));
    const highest = Math.max(...rec.attempts.map((a) => a.n));
    if (highest > attempts) failures.push(`Audit reports ${attempts} ceremony attempts but this seat was asked to commit in attempt ${highest}`);
    const sawAll = rec.fromStart && !rec.linkLost;
    if (sawAll && rec.attempts.length !== attempts) failures.push(`Audit reports ${attempts} ceremony attempts but this seat was asked to commit ${rec.attempts.length} times`);
    let blamedMe = false;
    let flaggedBlame = false;
    restarts.forEach((r, i) => {
      if (!isObject(r) || !Array.isArray(r.seats)) return;
      if (sawAll && (r.seats.length === 0 || r.cause === 'host_restarted')) failures.push(`Restart ${i + 1} blames no seat, yet this seat saw every attempt without losing its link`);
      if (me === null || !r.seats.includes(me)) return;
      blamedMe = true;
      const at = byN.get(i + 1);
      const next = byN.get(i + 2);
      if (at?.stoodIn) {
        failures.push(`Restart ${i + 1} blames this seat although the host had stood it in`);
        flaggedBlame = true;
      } else if (at?.revealed && next && !next.stoodIn) {
        failures.push(`Restart ${i + 1} blames this seat although it revealed, and the host then asked it for a new share instead of standing it in`);
        flaggedBlame = true;
      }
    });
    const dealt = byN.get(attempts);
    if (blamedMe && !flaggedBlame && dealt && dealt.committed && !dealt.stoodIn) failures.push('The audit blames this seat for a restart, yet the deal used a new share from it instead of standing it in');
    return failures;
  }
}
