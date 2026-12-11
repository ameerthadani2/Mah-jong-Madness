/**
 * What the table client does with each frame the host sends (`ClientFrames.onMessage`, under `TableClient`): the frame
 * is checked first (`intake`), then filed under the hand it names and acted on: the welcome, the deal's ceremony, a state
 * and its clock, a hand's end and its audit, a hand missed, the end of the match, a restart notice and a refusal.
 */
import { hashState, legalActions, sanitizeRules, stableStringify, viewToState, type TableView } from '@mjm/engine';
import { commitFor, makeSecret } from './fairness';
import { CEREMONY_RETRY_MS, CEREMONY_WINDOW_MS, CLOCK_FRAME_MS, type HostMessage } from './messages';
import { intake, MOVE_REFUSALS } from './intake';
import { CLOCK_SLACK_MS, DRIFT_RATE, foldClock, LATE_MS, RTT_ALLOW_MS, STALL_SLACK_MS } from './clientclock';
import { fixedPoint, isBotSkill, type LateScope } from './clientmoves';
import { isInt, isObject, keepSeen, MAX_SENT, closedOtherDevice, MAX_REVEAL_LINKS, sharedOn, nextDeal, nextHand, sameCommitSet, snapshotFromView, viewDigest, withLateTurns, withPassed, type ClockAnchor, type SeenState } from './clientrecords';
import { MAX_AUDITS, MAX_HAND_RECORDS, MAX_RESTART_ERAS } from './clientcore';
import { ClientAudit } from './clientaudit';

/** Restart notices kept (see `noteRestore`): at most two begin a clock era per hand on show. */
const MAX_REWINDS = 4;
/** The names of restores kept with one restart notice (`restored.restore`): the first, and the latest that came with it again. */
const MAX_RESTORE_NAMES = 4;
/** First states of links waiting for an answer to a ping to place their stamps (`TableClient.lateWelcome`). */
const MAX_LATE_WELCOMES = 8;
/** Frames that may come in a link's opening, between its `welcome` and a restart notice (`TableClient.opening`). */
const OPENING_FRAMES: ReadonlySet<string> = new Set(['hand_missed', 'lobby', 'pong', 'chat', 'emote', 'restored']);
/** Frames about a hand: its deal under way, a state, a clock, a result, a hand missed (`handFrameOn`). */
const HAND_FRAMES: ReadonlySet<string> = new Set(['commit_request', 'commits', 'reveal_request', 'stand_in', 'state', 'clock', 'hand_over', 'hand_missed', 'match_over']);

/** The hand a frame names, if it names one. */
function frameHand(m: HostMessage): number | null {
  switch (m.t) {
    case 'state':
      return m.view.handNumber;
    case 'hand_over':
    case 'hand_missed':
      return m.audit.handNumber;
    case 'commit_request':
    case 'commits':
    case 'reveal_request':
    case 'stand_in':
    case 'restored':
      return m.handNumber;
    case 'clock':
      return m.hand;
    default:
      return null;
  }
}

export abstract class ClientFrames extends ClientAudit {
  /** Take up a record the app kept of the match a welcome names (`TableClient`, client.ts). */
  protected abstract lookUpKept(m: Extract<HostMessage, { t: 'welcome' }>): void;
  /** Take back the red hands the app kept apart (`TableClient.keepRed`, client.ts). */
  abstract keepRed(list: unknown): void;
  /** Take up the kept record waiting for the table's first word, or give it up (`TableClient`, client.ts). */
  protected abstract takeUp(matchId: string | null): void;

  protected onMessage(raw: HostMessage): void {
    // Every frame meets the protocol's contract for its type before anything of it is used (`intake`).
    const taken = intake(raw);
    // A kept record (`fromArchive`) is taken up, or given up, at the table's first word about the table: any frame but a
    // pong or an error that refuses no move (the only frames an honest host sends a link before its welcome).
    if (this.pending && !(taken?.ok && (taken.frame.t === 'pong' || (taken.frame.t === 'error' && !MOVE_REFUSALS.has(taken.frame.code))))) this.takeUp(taken?.ok && taken.frame.t === 'welcome' ? taken.frame.matchId : null);
    // A welcome naming a match this client holds no record of: the app may keep one (`lookUpKept`).
    if (this.keptRecord && taken?.ok && taken.frame.t === 'welcome' && this.state.matchId === null) this.lookUpKept(taken.frame);
    if (taken === null) {
      // A type no seat is sent: nothing of it is read (it still ends a link's opening).
      if (isObject(raw) && typeof raw.t === 'string' && !OPENING_FRAMES.has(raw.t)) this.opening = false;
      return;
    }
    if (!taken.ok) {
      this.opening = false;
      this.malformed(taken.t, taken.field);
      return;
    }
    const m = taken.frame;
    // A link's opening ends at its first frame about the table's play (`opening`).
    if (!OPENING_FRAMES.has(m.t)) this.opening = false;
    // On a link where this client holds no seat (not yet welcomed there, or evicted there) an honest host sends only pongs
    // and errors that refuse no move (`welcomedOn`): anything else is the server's own making. It fails the hand it names
    // and the hand this client is on, and is taken as any frame is (the hands' audits carry the failure).
    if (m.t !== 'welcome' && m.t !== 'pong' && !(m.t === 'error' && !MOVE_REFUSALS.has(m.code)) && (this.welcomedOn !== this.epoch || this.evictedOn === this.epoch)) {
      const h = frameHand(m);
      if (h !== null && !this.handsEnded.has(h)) this.flag(h, 'Host sent table frames on a connection where this device held no seat');
      this.flag(this.activeHand(), 'Host sent table frames on a connection where this device held no seat');
    }
    // A frame about a hand (its deal under way, a state, a result): the table had a hand to show this link (`runFromHand`).
    // (Not a clock frame on a link that has brought no state: an honest host never sends one there, and it is not read.)
    if (HAND_FRAMES.has(m.t) && !(m.t === 'clock' && !this.stateHere())) this.handFrameOn = this.epoch;
    // A table restored at the result of the hand on show (a second restart in it, `noteRestore`) owes that result before any
    // other frame about a hand: anything else first is the server's own making.
    if (this.resultOwed !== null && HAND_FRAMES.has(m.t)) {
      const owed = this.resultOwed;
      const fh = frameHand(m);
      if ((m.t === 'hand_over' || m.t === 'hand_missed') && fh === owed) this.resultOwed = null;
      else if (!(m.t === 'stand_in' && fh === owed) && !(fh !== null && fh < owed)) {
        this.resultOwed = null;
        this.flag(owed, 'Host sent a frame about a hand or turn this device was not on');
      }
    }
    switch (m.t) {
      case 'welcome': {
        // A record taken up at this welcome (`lookUpKept`) holds the count of the last welcome its own client took, and this
        // client joined under another device id: one more than that count is this join alone, so no other device held the
        // seat since, whatever `elsewhere` says of the join.
        const ownJoin = this.tookUpAtWelcome && isInt(m.handovers) && this.handovers !== null && m.handovers === this.handovers + 1;
        this.tookUpAtWelcome = false;
        // Whatever else it says, a welcome seats this client on this link.
        this.seatedOn = this.epoch;
        this.welcomedOn = this.epoch;
        this.evictedOn = -1;
        // (A welcome that answers a join: the link's first, or one behind a join sent on it since. Only such a welcome moves
        // the deal waits below; one sent again on a link in use, which an honest host never sends, moves nothing.)
        const answersJoin = this.welcomeEpoch !== this.epoch || this.welcomeOwedOn === this.epoch;
        this.welcomeOwedOn = -1;
        // (The first welcome of the link: when it came, for the state the table owes right behind it.)
        if (this.welcomeEpoch !== this.epoch) {
          this.welcomeEpoch = this.epoch;
          this.welcomeAt = this.now();
          this.welcomeSeg = this.seg();
        }
        const seats = m.seats;
        // The rejoin token (an honest table gives one in every welcome, `intake`). The table's room code is pinned from
        // the first welcome: the app keeps the record under the room it joined, which a welcome does not move.
        const token = m.token;
        const roomCode = this.state.roomCode ?? m.roomCode;
        // The seat and the match are pinned from the first deal this client hears of until the hands
        // it verified say the match is over. Before that there is nothing a new seat could undo.
        const pinned = this.state.matchId !== null && this.state.seat !== null && this.hasEvidence() && !this.matchEnded;
        if (pinned && (m.matchId !== this.state.matchId || m.seat !== this.state.seat)) {
          // Same table, same match, same token: an honest host returns the same seat in the same match.
          const problem = m.matchId !== this.state.matchId ? 'Host moved this seat into a different match mid-match' : 'Host moved this seat to another seat mid-match';
          this.flag(this.activeHand(), problem);
          this.update({ connected: true, disconnected: false, kicked: false, seats, token, lastError: null });
          // With no hand left to audit, the flag would never be seen.
          if (this.state.matchOver) this.failNow(problem);
          return;
        }
        // A new match at this table (after the last one verifiably ended) starts a fresh record, from a new match's start:
        // its first hand must be the match's first, from the rules' starting position, whatever number the host gives it
        // (`atStart`). An honest server runs one match per table, with one match id for the table's life (apps/signal
        // attaches one `TableHost` to a room), and the app keeps one client per table; so a new match id on the same table
        // is one this client sits at from its lobby.
        if (this.state.matchId !== null && m.matchId !== this.state.matchId) {
          this.resetMatch();
          this.atStart = true;
        }
        const rules = sanitizeRules(m.rules);
        if (this.pinnedRules && stableStringify(rules) !== stableStringify(this.pinnedRules)) this.flag(this.activeHand(), 'Host changed the rules mid-match');
        if (this.state.matchId === null) {
          this.quietSince = this.epoch;
          this.quietAtWelcome = true;
          // With no token this client sat down in the lobby, unless the table gave its account its own seat back part-way
          // through the match (`fresh`): the first hand it hears of says which (`enterHand`).
          this.atStart = !this.noHistory;
        }
        this.checkBots(seats);
        // A host that stops saying (an older build after a restart) keeps the strength it had.
        this.tableSkill = isBotSkill(m.botSkill) ? m.botSkill : null;
        // Informative only: a table that leaves it out, or announces more than the protocol's period, is held to that period.
        this.clockMs = isInt(m.clockMs) && m.clockMs > 0 && m.clockMs < CLOCK_FRAME_MS ? m.clockMs : CLOCK_FRAME_MS;
        if (this.tableSkill && isBotSkill(this.pinnedSkill) && this.tableSkill !== this.pinnedSkill && !this.state.matchOver) this.flag(this.activeHand(), 'Host changed how strong its bots are during the match');
        this.update({ connected: true, disconnected: false, kicked: false, seat: m.seat, roomCode, rules: this.pinnedRules ?? rules, seats, matchId: m.matchId, token, lastError: null });
        // A rejoin to a seat another device took in between: the 'disconnected' that said so never came.
        // (The first welcome of a client restored from its record is no rejoin: the restore noted its absence.
        // Nor is a welcome after the first frame of its link: what this device was shown on the link already
        // is not to be excused after the fact, as the time before it would be.) The table also counts the seat's moves
        // from one device to another (`handovers`): two more than the last welcome this client took said is another
        // device holding the seat and this one taking it back, even when the welcome that said so was lost (its link
        // broke, or the app stopped before it came).
        const away = (m.elsewhere === true && !ownJoin) || (isInt(m.handovers) && this.handovers !== null && m.handovers >= this.handovers + 2);
        if (away && this.welcomed && !this.heardOnLink) this.takenElsewhere();
        else if (away && !this.welcomed && !this.heardOnLink) this.heldElsewhere();
        if (isInt(m.handovers) && m.handovers >= 0) this.handovers = m.handovers;
        this.welcomed = true;
        // (Seated here from this welcome on, unless it said another device holds the seat: `seatedSince`.)
        if (this.seatedSince === null && !this.state.kicked && this.welcomeAt !== null) this.seatedSince = { at: this.welcomeAt, seg: this.welcomeSeg };
        // (Welcomed in a later run of this device's clock, after a sleep: the wait is measured again from this welcome,
        // later than the mark and on a clock that has run on unbroken since. `checkSeatedBack` does the same on a link the
        // sleep did not end.)
        else if (this.seatedSince !== null && this.seatedSince.seg !== this.welcomeSeg && this.welcomeEpoch === this.epoch && this.welcomeAt !== null) this.seatedSince = { at: this.welcomeAt, seg: this.welcomeSeg };
        // Seated again while it waits for a deal: the table's step of the ceremony began before it took this join, so it ends,
        // and the table says so here, within the window of now (`checkDealWait`).
        if (answersJoin) {
          const h = this.openHand;
          const rec = h === null ? undefined : this.recordFor(h);
          // (A new link: the table may give up and try again there, and send the reveal request again behind this welcome.)
          this.retryMoved = null;
          this.revealWaitOn = this.epoch;
          this.standInWaitOn = this.epoch;
          if (h !== null && rec && !rec.dealt && !this.handsEnded.has(h)) this.waitDeal(h);
          // (So does a wait for the next hand's deal since a result: the table may have begun that hand's ceremony while
          // this device had no link, and it is in some step of it now, or still between hands, `waitNextDeal`.)
          else if (this.dealWait && this.dealWait.at < this.now()) this.waitDeal(this.dealWait.hand);
        }
        // A welcome that is its link's first frame opens it: a restarted table's notice may follow (`opening`).
        this.opening = !this.heardOnLink;
        // Red hands the app kept of the match, for a client that held no record of it: kept now that the match is known.
        if (this.redLater !== null) {
          const red = this.redLater;
          this.redLater = null;
          this.keepRed(red);
        }
        return;
      }
      case 'lobby':
        this.checkBots(m.seats);
        this.update({ seats: m.seats });
        return;
      case 'commit_request': {
        const h = m.handNumber;
        // The first deal a client with neither a token nor a record hears of may be well under way (`fresh`).
        // (So may one whose first welcome at the table came on this link, restored from a record that held no match.)
        const recordless = this.noHistory || this.fresh || (this.quietAtWelcome && this.quietSince === this.epoch);
        const v = this.state.view;
        if (v && v.handNumber === h && v.phase !== 'ended' && this.state.lastResult === null && this.state.ceremony === 'idle') {
          // A hand with this number is already being played: a fresh ceremony now would be a re-deal.
          this.flag(h, 'Host re-dealt a hand in progress');
          return;
        }
        this.enterHand(h);
        if (this.firstHand === null) this.firstHand = h;
        // The bot seats and the rules are fixed from the match's first deal on.
        if (this.frozenBots === null) this.frozenBots = this.state.seats.filter((s) => s.isBot).map((s) => s.seat).sort((a, b) => a - b);
        if (this.pinnedRules === null && this.state.rules) this.pinnedRules = this.state.rules;
        if (this.pinnedSkill === null) this.pinnedSkill = this.tableSkill ?? 'unpublished';
        let rec = this.recordFor(h);
        const last = rec?.attempts[rec.attempts.length - 1];
        const n = isInt(m.attempt) && m.attempt >= 1 ? m.attempt : (last?.n ?? 0) + 1;
        // (Asked here: a stand-in notice for this attempt may follow on this link, and every later attempt is asked here too.)
        this.askedOn = { epoch: this.epoch, hand: h, attempt: n };
        this.askOwedOn = this.epoch;
        // (A new attempt: the table may give up on it, `retryMoved`.)
        this.retryMoved = null;
        // A commitment lost with the link never reached the host, which asks for it again when the seat
        // returns. That is harmless as long as this client has not revealed in the attempt: nothing of
        // its share has been seen. After a reveal, the same attempt again would be a second deal.
        const again = !!last && n === last.n && !last.revealed && !last.stoodIn && this.ceremonyEpoch !== this.epoch;
        if (!rec) {
          // Watched from the start only when the first request it hears of is attempt 1.
          rec = { hand: h, attempts: [], fromStart: n === 1, linkLost: false, dealt: false };
          this.records.push(rec);
          this.trimHands(this.records, MAX_HAND_RECORDS, (r) => r.hand);
          if (n !== 1 && !recordless && this.quietSince === this.epoch) this.flag(h, `Host never asked this seat to commit to attempts 1–${n - 1} of this hand`);
        } else if (again) {
          // The same attempt, asked again after a lost link: a fresh secret takes the place of the one that never arrived.
        } else if (last && n <= last.n) this.flag(h, `Host ran attempt ${n} of this hand's deal twice`);
        else if (last && n !== last.n + 1 && this.ceremonyEpoch === this.epoch) this.flag(h, `Host never asked this seat to commit to attempt ${last.n + 1} of this hand`);
        if (again && last) {
          last.committed = true;
          // (This device holds the seat again and commits afresh: the deal must use the share it commits to now.)
          delete last.elsewhere;
        } else rec.attempts.push({ n, committed: true, revealed: false, stoodIn: false });
        // The deal comes after this request, which came after this device joined the link (`AttemptRecord.askedAt`): kept
        // for the latest such join in this run, when this device's clock has run on unbroken since it.
        const asked = rec.attempts[rec.attempts.length - 1];
        const join = this.joinOut;
        if (join && join.epoch === this.epoch && join.seg === this.seg() && !(asked.askedRun === this.runId && typeof asked.askedAt === 'number' && asked.askedAt >= join.at)) {
          Object.assign(asked, { askedAt: join.at, askedEpoch: this.epoch, askedRun: this.runId, askedSeg: join.seg });
        }
        this.ceremonyEpoch = this.epoch;
        this.secret = makeSecret();
        // A new attempt publishes a new set: the one held for this hand belonged to the last attempt.
        this.dropSet(h);
        this.commitHand = h;
        // This device holds the seat from before the deal: from the deal on, every move the log credits to its player in
        // this hand must be one it sent, whether or not it is shown the hand (an honest host takes a move as the player's
        // own only from the connection it seats this device on, and a seat opened on another device says so, `seatTaken`).
        const play = this.playFor(h);
        if (play.ledgerFrom === null) play.ledgerFrom = 0;
        // (Then no other device holds it: a stretch the server said another device held the seat in ends before this deal.)
        this.elsewhereOpen = false;
        if (this.standInHand === h) this.standInHand = null;
        this.waitDeal(h);
        // Record the commitment before sending it: the host may answer at once.
        this.update({ ceremony: 'committed', standIn: false });
        this.send({ t: 'commit', hash: commitFor(this.secret) });
        return;
      }
      case 'stand_in': {
        const h = m.handNumber;
        this.aboutHand(h);
        // Only the hand being dealt: a stand-in for any other is the server's own making, and makes no record. (A
        // returning seat is told again between hands about the hand that has just ended: nothing to note.)
        if (!this.dealsHand(h)) {
          if (!this.handsEnded.has(h)) this.flag(this.activeHand(), 'Host sent a frame about a hand or turn this device was not on');
          return;
        }
        // On a link where every attempt the table begins is asked of this device first (`askOwedOn`), a notice for an attempt
        // not asked there: the server kept the commit request from this device, and made the seat's share itself.
        const asked = this.askedOn;
        if (this.askOwedOn === this.epoch && this.holdsSeat() && !(asked && asked.epoch === this.epoch && asked.hand === h && (!isInt(m.attempt) || asked.attempt === m.attempt))) {
          this.flag(h, 'Host never asked this seat to commit');
        }
        const rec = this.recordFor(h);
        const cur = this.currentAttempt(h);
        const n = isInt(m.attempt) && m.attempt >= 1 ? m.attempt : (cur?.n ?? 1);
        let told = false;
        // Our secret is kept either way: the audit must still show it was not used.
        if (h === this.commitHand && this.state.ceremony === 'committed' && cur && n === cur.n && !cur.revealed) {
          // While this attempt's commitments are still being collected. (Told again: nothing new.)
          if (cur.stoodIn && this.standInHand === h) told = true;
          cur.stoodIn = true;
        } else if (this.standInHand === h && rec?.attempts.some((a) => a.n === n && a.stoodIn)) {
          // Told again on a rejoin: nothing new about the deal, but a client restored since may hold the hand's ledger now.
          told = true;
        } else if (this.ceremonyEpoch !== this.epoch && !this.handsEnded.has(h) && !rec?.dealt && !(cur && n < cur.n) && !rec?.attempts.some((a) => a.n === n && a.revealed)) {
          // Back after a lost link: the host made our share for an attempt we may never have heard of.
          const r = rec ?? { hand: h, attempts: [], fromStart: false, linkLost: true, dealt: false };
          if (!rec) {
            this.records.push(r);
            this.trimHands(this.records, MAX_HAND_RECORDS, (x) => x.hand);
          }
          const at = r.attempts.find((a) => a.n === n);
          if (at) at.stoodIn = true;
          else {
            r.attempts.push({ n, committed: false, revealed: false, stoodIn: true });
            // Commitments we hold for this hand belong to an earlier attempt, not to the one this stand-in is for.
            this.dropSet(h);
          }
          r.attempts.sort((a, b) => a.n - b.n);
          this.noteAhead(h);
        } else return;
        if (!told) this.standInHand = h;
        // (Told again: it moves the wait only right behind a welcome, where an honest host sends it again, and once per
        // welcome, `standInWaitOn`; sent again on a link in use it moves nothing, or a server that sent it every few seconds
        // could hold the deal back with no more than amber.)
        if (!rec?.dealt && (!told || this.standInWaitOn === this.epoch)) this.waitDeal(h);
        if (told) this.standInWaitOn = -1;
        // The table made this seat's share for the hand being dealt because this device had no link at its commit request,
        // and seats it here again: from the deal on, as after a commit request, every move the log credits to its player
        // must be one this device sent (an honest host takes a move as the player's own only from the link it seats this
        // device on, and a seat opened on another device says so). Only where this client knows every move it sent in the
        // hand: it kept the app's journal (`journalWhole`), the hand began in this run while it held the seat
        // (`runFromHand`), or this is the device's first run at the table (`firstRun`: the first hand of a match it sat down
        // for, say); and not while the server says another device held the seat (`elsewhereOpen`).
        const play = this.playFor(h);
        if (play.ledgerFrom === null && !this.elsewhereOpen && (this.journalWhole || this.firstRun || (this.runFromHand !== null && h >= this.runFromHand))) play.ledgerFrom = 0;
        if (!told) this.update({ standIn: true });
        return;
      }
      case 'disconnected':
        // The seat was opened on another device. Moves there are not ours to vouch for.
        this.seatTaken();
        // (The server said so on this link: it sends nothing more about the table here, `noticeLink`.)
        this.noticeLink = this.link;
        return;
      case 'commits': {
        const h = m.handNumber;
        this.aboutHand(h);
        // (A malformed set never gets here, whatever hand it names: it counts against the hand this client is on, `malformed`.)
        // Published for the hand being dealt only (a returning seat is sent it again): a set for any other hand is the
        // server's own making, and takes the place of nothing this client holds.
        if (!this.dealsHand(h)) {
          this.flag(this.activeHand(), 'Host sent a frame about a hand or turn this device was not on');
          return;
        }
        const held = this.setFor(h);
        // The set of a later attempt than the one held, agreed while another device held the seat (`laterSet`).
        let later = false;
        if (held) {
          // Published once per attempt; only a new commit_request opens the next set. An honest host
          // re-sends the same set (to a returning seat); a different one would let it re-pick its
          // own share after seeing ours.
          if (sameCommitSet(held, m.commits)) return;
          later = this.laterSet(h, held, m.commits);
          if (!later) {
            this.flag(h, 'Host changed the commitments after publishing them');
            return;
          }
        }
        if (this.secret && this.commitHand === h && this.standInHand !== h) {
          const mine = m.commits.find((c) => c.seat === this.state.seat);
          // The server said another device held the seat after this device committed in this attempt, before it revealed:
          // an honest host may have refused this device's commitment and taken that device's (`AttemptRecord.elsewhere`).
          // The set is kept, and this device reveals nothing against it (`reveal_request`). So is a later attempt's set.
          const cur = this.currentAttempt(h);
          const elsewhere = later || (!!mine && cur?.elsewhere === true && !cur.revealed);
          const foreign = !mine || mine.hash !== commitFor(this.secret);
          if (foreign && !elsewhere) {
            this.flag(h, 'Host published a different commitment for my seat');
            return;
          }
          // Sent to this device, which holds the seat (a notice on this link ends what the table sends on it, `noticeLink`):
          // the table asks this device, not the other one, for the secret, and it sends none, so a deal of this attempt
          // cannot use the other device's share (`shareElsewhere`), unless the seat goes there again (`markElsewhere`).
          if (foreign && cur && this.holdsSeat()) {
            this.setHereRun = h;
            if (!cur.setHere) {
              cur.setHere = true;
              this.update({});
            }
          }
        }
        // (A later attempt's set is at least one attempt after the one held: `setOfOtherAttempt` counts from there.)
        const heldSet = later ? this.setRecord(h) : null;
        const heldAt = heldSet?.attempt;
        const heldSeated = heldSet?.seated;
        // (Kept as a later attempt's: the seated wait goes on being measured against it, `CommitSetRecord.later`.)
        this.holdSet(h, m.commits, later ? (isInt(heldAt) ? heldAt + 1 : undefined) : this.currentAttempt(h)?.n, later);
        // (Both waits run from the same welcome, `seatedSince`: what the held set's had reached when this one came, this
        // one's has too. A set sent late, the deal right behind it, keeps the wait the phone has already waited.)
        if (later && heldSeated) {
          const now = this.setRecord(h);
          if (now) now.seated = heldSeated;
        }
        this.noteAhead(h);
        this.waitDeal(h);
        this.revealWaitOn = this.epoch;
        return;
      }
      case 'reveal_request': {
        const h = m.handNumber;
        this.aboutHand(h);
        // (The reveal request that follows the set, or a welcome: an honest host sends it once per attempt, and again only
        // right behind a welcome. Sent again on a link in use, or for a hand this device holds no set of, it moves nothing:
        // otherwise a server that sent it every few seconds could hold the deal back with no more than amber.)
        if (this.dealWait?.hand === h && this.revealWaitOn === this.epoch && this.setFor(h)) this.waitDeal(h);
        this.revealWaitOn = -1;
        // Stood in, or holding no secret for this hand (we arrived mid-ceremony): nothing to reveal.
        if (this.standInHand === h || !this.secret || this.commitHand !== h) return;
        const attempt = this.currentAttempt(h);
        // This attempt's share went out and the hand has been dealt: an honest host asks for nothing more,
        // and answering would move the time the share was sent, which the deal's fixed point is measured from.
        if (attempt?.revealed && this.recordFor(h)?.dealt) return;
        if (!this.setFor(h)) {
          // Revealing first would let the host pick its own share after seeing ours.
          this.flag(h, 'Host asked for my secret before publishing all commitments');
          return;
        }
        // A set that holds another device's commitment for this seat (see `commits`): this device's secret is in no
        // commitment the table holds, so it sends nothing, and an honest host stands the seat in.
        // (Revealed already, the set is a later attempt's, agreed with that device: `laterSet`.)
        const held = this.setFor(h)!.find((c) => c.seat === this.state.seat);
        if (attempt?.elsewhere && held?.hash !== commitFor(this.secret)) return;
        if (attempt) {
          // The host may hold the share from the first time it went out, and deal from it whenever it likes:
          // asked again, on this link or a new one, this device sends the share again but keeps that first
          // time. A deal that then comes on another link has no fixed point from the share, which is sound.
          if (!(attempt.revealed && typeof attempt.revealedAt === 'number')) {
            attempt.revealedAt = this.now();
            attempt.revealedEpoch = this.epoch;
            attempt.revealedRun = this.runId;
            attempt.revealedSeg = this.seg();
          }
          attempt.revealed = true;
          // Every link the share went out on was up before the deal (`upBeforeDeal`), not only the first one's.
          if (attempt.revealedEpoch !== this.epoch && !(attempt.revealedOn ?? []).includes(this.epoch)) attempt.revealedOn = [...(attempt.revealedOn ?? []), this.epoch].slice(-MAX_REVEAL_LINKS);
        }
        this.send({ t: 'reveal', secret: this.secret });
        this.update({ ceremony: 'revealed' });
        return;
      }
      case 'state': {
        const v = m.view;
        const h = v.handNumber;
        if (this.handsEnded.has(h)) {
          // A hand whose result this client holds is over: nothing more is played in it.
          const problem = 'Host went back to a hand that had already ended';
          this.flag(this.activeHand(), problem);
          this.failNow(problem);
          return;
        }
        this.enterHand(h);
        this.noteHand(h);
        const first = !this.state.view || this.state.view.handNumber !== h || this.state.lastResult !== null;
        if (first || !this.handStart || this.handStart.handNumber !== h) {
          this.handStart = snapshotFromView(v);
          this.checkChain(this.handStart);
        }
        this.noteWaitEnd(h);
        const rec = this.recordFor(h);
        if (rec) rec.dealt = true;
        // (A state of the hand, or of a later one: the deal it waited for came, or the table moved on past it.)
        if (this.dealWait && h >= this.dealWait.hand) this.dealWait = null;
        const stamped = this.noteStamp(m.now, true);
        const behind = this.noteOrder(m.now, h, v.turnCounter);
        // An honest host sends every turn's state to every seat it has a link to, so a link that
        // stayed up brings every turn: one skipped on it was held back. The first state of a hand
        // is its deal, on a link that was up before the deal (`upBeforeDeal`).
        const shownHere = this.linkShown && this.linkShown.epoch === this.epoch ? this.linkShown : null;
        const revealedHere = !!this.recordFor(h)?.attempts.some((x) => sharedOn(x, this.epoch));
        if (shownHere && shownHere.hand === h && v.turnCounter > shownHere.tc + 1) this.noteHeld(h, shownHere.tc + 1);
        else if (v.turnCounter > 0 && (!shownHere || shownHere.hand !== h) && this.upBeforeDeal(h, shownHere)) this.noteHeld(h, 0);
        // The link's first state, a later turn than a deal's, after the table answered a ping behind its welcome: an honest
        // host sends the hand's state right behind the welcome, before that answer, so this one was held back since this
        // device was seated here. What the table played for the seat from the latest turn this device had been shown fails.
        // The same for a turn-0 state that is no fresh deal's (an honest host deals with the seat's clock armed at the state's
        // own stamp: the whole turn clock left by its deadline and stamp, not in the bank).
        else if (!shownHere && (v.turnCounter > 0 || this.staleDeal(m)) && this.pongAfterWelcome === this.epoch) this.noteHeld(h, this.lastShown(h));
        // The same at any turn, the deal's included, of a hand this device had been shown on an earlier link, when the
        // answer came before any frame about a hand: the table said it had no hand under way when it seated this client,
        // yet this one was (`pongBeforeHand`).
        else if (!shownHere && this.pongBeforeHand === this.epoch && this.shownBefore(h)) this.noteHeld(h, this.lastShown(h));
        // The link's first state, of a later turn of a hand this device had been shown, with no answer to a ping before it
        // (the ping behind the join included), that the host itself stamped more than `LATE_MS` after the welcome came: an
        // honest host stamps it as it sends it, right behind the welcome, so a network that holds it up (a stall that
        // begins right after the welcome) leaves the stamp as it was; a server that also holds the answers back held it.
        // The stamp is placed on this device's clock by the answers to the pings it sends from the join on, on this link or
        // a later one (`checkLateWelcome`). (A state with no stamp, which no honest host sends, by when it came.)
        else if (!shownHere && this.welcomeEpoch === this.epoch && this.welcomeAt !== null && this.pongOn !== this.epoch && this.shownBefore(h) && v.turnCounter > this.lastShown(h)) {
          if (!stamped) {
            if ((this.frameAtLo ?? this.now()) - this.welcomeAt > LATE_MS) this.noteHeld(h, this.lastShown(h));
          } else if (this.seg() === this.welcomeSeg && this.joinOut?.epoch === this.epoch) {
            this.lateWelcome.push({ hand: h, from: this.lastShown(h), stamp: m.now as number, era: this.era, seg: this.welcomeSeg, welcomeAt: this.welcomeAt, after: this.joinOut.at });
            if (this.lateWelcome.length > MAX_LATE_WELCOMES) this.lateWelcome.splice(0, this.lateWelcome.length - MAX_LATE_WELCOMES);
          }
        }
        // An honest host stamps every state. One with no stamp, on a link that has brought a state, a
        // stamp or this device's share, would escape every check of when it was shown: it is not
        // believed, and counts as held back (on a new link it is judged as shown late; see `unstamped`).
        if (!stamped && (shownHere || revealedHere || this.linkStamped)) this.noteHeld(h, v.turnCounter);
        this.noteState(v, m, stamped, shownHere !== null || revealedHere, behind);
        // (The first state of a later turn on this link: the table reached that turn before this device took the frame.)
        const tf = this.turnFirst;
        if (!tf || tf.epoch !== this.epoch || tf.hand !== h || v.turnCounter > tf.tc) this.turnFirst = { epoch: this.epoch, era: this.era, hand: h, tc: v.turnCounter, at: this.now(), seg: this.seg() };
        this.linkShown = { epoch: this.epoch, hand: h, tc: v.turnCounter };
        this.viewEpoch = this.epoch;
        // What goes on show is what `noteState` filed: the same view, hash and clock figures, as `intake` took them.
        this.update({ view: v, stateHash: m.hash, deadline: m.deadline, timeBank: m.timeBank, inTimeBank: m.inTimeBank, lastResult: null, lastError: null, ceremony: 'idle', intermissionDeadline: null });
        return;
      }
      case 'hand_over': {
        const h = m.audit.handNumber;
        const stampedEnd = this.noteStamp(m.now, true);
        this.noteOrder(m.now, null, null);
        if (this.handsEnded.has(h)) {
          // A returning seat is sent the result again. Whatever this frame carries, the result, view
          // and audit this client verified stay; a frame that differs from them is kept as a failure.
          const prior = this.state.audits.find((a) => a.audit.handNumber === h && a.audit.matchId === this.state.matchId);
          const held = this.state.lastAudit?.handNumber === h && this.state.lastResult !== null && this.state.view !== null;
          let problem: string | null = null;
          if (m.audit.matchId !== this.state.matchId) problem = 'Host re-sent a hand under a different match id';
          else if (prior && stableStringify(prior.audit) !== stableStringify(m.audit)) problem = 'Host sent a different audit for a hand it had already ended';
          else if (held && (stableStringify(m.result) !== stableStringify(this.state.lastResult) || stableStringify(m.view.scores) !== stableStringify(this.state.view!.scores))) problem = 'Host re-sent a different result for a hand it had already ended';
          if (problem === null) {
            if (held) this.update({ deadline: null, intermissionDeadline: nextDeal(m) });
            // The latest result again, between hands (behind a welcome: a table that had no human left paused its
            // intermission, and starts it again), or a table restored at that result (its notice opened this link), which is
            // between hands again although this device may have heard of the next hand's ceremony: the wait for the next
            // deal runs from the end of the intermission this frame states (`waitNextDeal`). A frame that states none keeps the
            // wait as it was: an honest host states it to every seat it shows a result to. Any other copy changes nothing.
            // Only right behind a welcome, before any answer to a ping there: an honest host sends a result again only to a
            // returning seat (`TableHost.onJoin`), so one again on a live link moves no wait.
            const behindWelcome = this.welcomedOn === this.epoch && this.pongWelcomedOn !== this.epoch;
            if (h === Math.max(...this.handsEnded) && (this.restoredOn === this.epoch || !this.recordFor(h + 1))) {
              if (behindWelcome) this.waitNextDeal(h, m);
              // (Between hands on this link: the next hand's first attempt is asked here, `askOwedOn`.)
              if (this.holdsSeat()) this.askOwedOn = this.epoch;
            }
            return;
          }
          // One failed entry per offending hand: a failure already on show for it is folded into this one.
          const live = this.liveFailure && this.liveFailure.audit.handNumber === h ? this.liveFailure : null;
          const failures = [...new Set([...(this.tamper.get(h) ?? []), ...(live?.failures ?? []), problem])];
          const audits = [...this.state.audits.filter((a) => a !== live), { audit: m.audit, status: 'failed' as const, failures, caveats: [] }].slice(-MAX_AUDITS);
          this.liveFailure = null;
          this.update({ auditStatus: 'failed', auditFailures: failures, auditCaveats: [], deadline: null, audits, matchFailed: true, matchEndVerified: false });
          return;
        }
        this.enterHand(h);
        this.noteHand(h);
        this.noteWaitEnd(h);
        const rec = this.recordFor(h);
        if (rec) rec.dealt = true;
        {
          // The hand's end is its first frame on this link. On a link that was up before the deal, every state of the hand
          // was owed there first (only a hand that ended at the deal has none): whatever the table played was held back
          // (`noteHeld`). On a later link the hand began, or went on, without this device: what the table played for the
          // seat is judged from the last frame it held before (`before`), as for a hand whose first state comes there.
          const shownHere = this.linkShown && this.linkShown.epoch === this.epoch ? this.linkShown : null;
          if ((!shownHere || shownHere.hand !== h) && this.upBeforeDeal(h, shownHere)) this.noteHeld(h, 0);
          // The same after the table answered a ping behind its welcome on a link that brought no state: the hand's state
          // was owed first (a hand dealt since then sends its deal's state first, unless it ended at the deal: no moves).
          else if (!shownHere && this.pongAfterWelcome === this.epoch) this.noteHeld(h, this.lastShown(h));
          const play = this.playFor(h);
          if (play.before === undefined && play.seen.length === 0) play.before = this.lastStamp && this.lastStamp.epoch !== this.epoch ? { ...this.lastStamp } : null;
          // A hand first shown at its end since the server said another device held the seat, with no stretch for it yet:
          // that device's from the deal to the end (as `noteState` opens it up to the first state shown).
          if (this.elsewhereOpen && play.ledgerFrom === null && play.seen.length === 0) play.otherDevice = closedOtherDevice(play.otherDevice, 0, Number.MAX_SAFE_INTEGER);
        }
        // A hand that ended at the deal sends no state first: check where it started from its end.
        if (!this.handStart || this.handStart.handNumber !== h) this.checkChain(snapshotFromView(m.view, true));
        this.handsEnded.add(h);
        this.runFromHand = Math.max(this.runFromHand ?? 0, h + 1);
        if (this.openHand === h) this.openHand = null;
        this.atStart = false;
        const end: SeenState = { tc: Number.POSITIVE_INFINITY, epoch: this.epoch, era: this.era, at: this.now(), now: typeof m.now === 'number' && Number.isFinite(m.now) ? m.now : undefined, run: this.runId, seg: this.seg(), owes: false, deadline: null, timeBank: 0, inBank: false, hash: '', ...(stampedEnd ? { atLo: stampedEnd.atLo, ref: stampedEnd.ref, wref: stampedEnd.wref, live: stampedEnd.live, seg: stampedEnd.seg } : {}) };
        const { check, replayed, anchors, passed, late, beforeJoin } = this.runAudit(m.audit, m.view, m.result, end);
        if (beforeJoin) this.missedMoves = true;
        this.clockBase = foldClock(this.clockBase, this.era, { run: this.runId, seg: this.seg() }, this.plays.find((p) => p.hand === h) ?? null, end, anchors);
        // The strongest fixed point of this era, run of the app and run of this device's clock, for the
        // hands after this one: each worth no more than its round trip allows against the least arrival
        // offset known now (see `fixedPoint`), and kept with its round trip to be capped again later.
        // The pongs are weighed as they are used, each less `DRIFT_RATE` for every ms since it was taken:
        // on a phone whose clock runs a little slow the oldest answer has the highest figure of its own,
        // and kept for hours it would make the first turns of a hand look late to the Fair play count.
        {
          const seg = this.seg();
          const at = this.now();
          const ref = this.refAt(at);
          const strongest = (best: LateScope['best'], points: ClockAnchor[], aged: boolean): LateScope['best'] => {
            const worth = (b: NonNullable<LateScope['best']>) => b.value - (aged ? DRIFT_RATE * Math.max(0, at - b.at) : 0);
            let out = best && best.era === this.era && best.seg === seg ? best : null;
            for (const k of points) {
              if (k.era !== this.era || k.run !== this.runId || (k.seg ?? 0) !== seg) continue;
              const b = { era: this.era, run: this.runId, seg, value: fixedPoint(k, ref), at: k.at, ...(typeof k.fat === 'number' ? { rtt: k.fat - k.at } : {}) };
              if (!out || worth(b) > worth(out)) out = b;
            }
            return out;
          };
          this.bestAnchor = strongest(this.bestAnchor, anchors, false);
          this.bestPong = strongest(this.bestPong, this.plays.find((p) => p.hand === h)?.pongs ?? [], true);
        }
        if (typeof end.now === 'number') this.lastStamp = { at: end.at, now: end.now, epoch: this.epoch, era: this.era };
        const { status, failures, caveats } = check;
        // The next hand must start where this one, as replayed, left the match.
        this.expected = replayed && hashState(replayed) === m.audit.finalHash ? nextHand(replayed) : null;
        this.chainChecked = null;
        this.noteChainEnd(h);
        this.quietSince = this.epoch;
        this.quietAtWelcome = false;
        this.tamper.delete(h);
        if (this.gapHand === h) this.gapHand = null;
        const audits = [...this.state.audits, { audit: m.audit, status, failures, caveats }].slice(-MAX_AUDITS);
        this.update({ view: m.view, lastResult: m.result, lastAudit: m.audit, auditStatus: status, auditFailures: failures, auditCaveats: caveats, deadline: null, intermissionDeadline: nextDeal(m), audits, claimsPassedAway: withPassed(this.state.claimsPassedAway, h, passed), turnsShownLate: withLateTurns(this.state.turnsShownLate, h, late), ...(status === 'failed' ? { matchFailed: true } : {}) });
        // (The wait for the next hand's deal, from the end of the intermission this result states: `waitNextDeal`.)
        if (h === Math.max(...this.handsEnded)) {
          this.waitNextDeal(h, m);
          // (Between hands on this link: the next hand's first attempt is asked here, `askOwedOn`.)
          if (this.holdsSeat()) this.askOwedOn = this.epoch;
        }
        return;
      }
      case 'hand_missed':
        // The answer to a join that said which hands of another match this device held (`takeUp`): not this client's.
        if (this.haveOfOther === this.epoch) return;
        this.auditMissed(m.audit);
        return;
      case 'restored': {
        // Once per link, in its opening only: anywhere else a notice is the server's own making, and changes nothing.
        const opening = this.opening;
        this.opening = false;
        if (!opening) {
          this.flag(this.activeHand(), 'Host said it restarted, but not as its first word when this device joined again');
          return;
        }
        this.restoredOn = this.epoch;
        if (this.dealWait) this.waitDeal(this.dealWait.hand);
        const era = this.era;
        this.noteRestore(m.handNumber, m.turnCounter, m.restore);
        // (A restored table may hold what it had before this device was seated again: the wait is measured from here
        // (`seatedSince`). Only for a notice of a new restart of the hand the wait is for, one that began a clock era: a
        // notice repeated on every link, one naming an ended or another hand, or one past the count, costs the server
        // nothing, and would otherwise start the wait again on every link.)
        const last = this.records[this.records.length - 1];
        if (this.era !== era && last && last.hand === m.handNumber && this.seatedSince !== null && this.welcomeEpoch === this.epoch && this.welcomeAt !== null) this.seatedSince = { at: this.welcomeAt, seg: this.welcomeSeg };
        return;
      }
      case 'match_over':
        {
          this.dealWait = null;
          const verdict = this.matchEndVerdict(m.scores, m.view);
          if (verdict === 'refuse') {
            // Never taken on trust: a false end would unpin the match and let the next welcome wipe the record.
            const problem = 'Host announced the end of the match, which the hands this device verified do not support';
            this.flag(this.activeHand(), problem);
            this.failNow(problem);
            this.update({ lastError: 'The table announced the end of the match, but the hands this device checked do not support it.', lastErrorCode: null });
            return;
          }
          if (verdict === 'verified') this.matchEnded = true;
          // No hand is left to carry what was flagged since the last audit: put it on show now.
          for (const p of this.tamper.get(this.activeHand()) ?? []) this.failNow(p);
          // The end itself is checked (and frees the record for a new match), but scores that rest on a hand whose start
          // could not be checked, or that a hand this device caught the table out in led to, are not shown as verified.
          const matchEndVerified = this.matchEnded && !this.chainGap && !this.missedMoves && !this.state.matchFailed;
          // The view on show stays, whatever hand the frame's own view names: every view this device was shown is held to
          // the replay of its hand, while this one is checked by nothing (only the frame's scores are, `matchEndVerdict`).
          // The host's view goes on show only on a device that holds none (one that came to the table at its end).
          const view = this.state.view ?? m.view;
          this.update({ view, matchOver: true, finalScores: m.scores.slice(), matchEndVerified, deadline: null, intermissionDeadline: null });
        }
        return;
      case 'chat':
        this.update({ chat: [...this.state.chat.slice(-99), { seat: m.seat, name: m.name, text: m.text, at: this.now() }] });
        return;
      case 'emote':
        this.update({ emotes: [...this.state.emotes.slice(-20), { seat: m.seat, emote: m.emote, at: this.now() }] });
        return;
      case 'error':
        // The table took the seat away on this link: from here on it answers `not_seated` there, and the server takes the
        // connection out of the room, so nothing about the table follows on it (`evictedOn`).
        // A deal the table gave up on (too many attempts): it tries anew, with a commit request to every seat it has a link
        // to, once its retry pause is over (`CEREMONY_RETRY_MS`, on its next tick). So the wait for the deal goes on from
        // the end of that pause: the error does not end it (a table that sent it with no ceremony to fail would otherwise
        // turn the wait off, and hold the deal back with no more than amber).
        if (m.code === 'ceremony_failed') this.waitRetry();
        if (m.code === 'evicted') {
          this.seatedOn = -1;
          this.evictedOn = this.epoch;
          this.evictedLink = this.link;
        }
        // Sent on a link the table seated this client on, which still holds the seat, `not_seated` is the server's own
        // making: the move it answers would go unanswered (it names no turn, so it excuses no move, `noteRefusal`).
        else if (m.code === 'not_seated' && this.seatedOn === this.epoch && this.holdsSeat()) this.flag(this.activeHand(), 'Host said this device had no seat on a connection where the table had seated it');
        this.noteRefusal(m);
        this.update({ lastError: m.message, lastErrorCode: m.code });
        return;
      case 'pong': {
        // (The ping it answers, if this run sent it: whether it went out after this link's join.)
        const ping = this.pings.get(m.at);
        // (Answered where the waits measure it: on the link the ping went out on, which seats this device. An answer on
        // another link measures nothing, so the ping stays unanswered for `noteWaitEnd`.)
        if (typeof m.at === 'number' && ping && ping.epoch === this.epoch && this.welcomedOn === this.epoch && this.holdsSeat()) this.waitPings.delete(m.at);
        const afterJoin = !!ping && !!this.joinOut && ping.epoch === this.epoch && this.joinOut.epoch === this.epoch && ping.out > this.joinOut.out;
        // On a link that has brought no state, a pong's stamp does not feed the watch: an honest host sends
        // the state first. As a fixed point it counts on any link (`notePong`), and so does its place in the order of the
        // stamps (`noteOrder`): an honest host's stamps never go back on a link, so a state that arrives behind an answer
        // stamped later was held back, the deal's own state while this device waits for it included.
        if (this.stateHere()) this.noteStamp(m.now);
        this.noteOrder(m.now, null, null);
        this.notePong(m.at, m.now);
        // (Each measures a long wait on this device's clock: not on the bare wall clock, `steadyHere`.)
        if (this.steadyHere()) {
          this.checkStall(ping, m.at);
          this.checkDealWait(ping, m.at);
          this.checkSeatedBack(ping, m.at);
        }
        // An answer after the welcome, on a link that has brought no state yet: the link's first state can now only be a
        // deal's (`pongAfterWelcome`); before any frame about a hand, the table had no hand under way (`pongBeforeHand`).
        if (this.welcomedOn === this.epoch && !this.stateHere()) this.pongAfterWelcome = this.epoch;
        if (this.welcomedOn === this.epoch) this.pongWelcomedOn = this.epoch;
        // An answer to a ping sent after the join (the one behind it included): an honest host had already sent whatever it
        // had of a hand for this seat, right behind its welcome (`pongBeforeHand`, `pongOn`).
        if (afterJoin && this.handFrameOn !== this.epoch) this.pongBeforeHand = this.epoch;
        // (Then every attempt the table begins from here on is asked of this device on this link first, `askOwedOn`.)
        // (Whatever frames about a hand came behind the welcome: an honest host sends there, before this answer, the stand-in
        // for the attempt under way, and asks a connected seat to commit to every attempt it begins after it.)
        if (afterJoin && this.welcomedOn === this.epoch && this.holdsSeat()) this.askOwedOn = this.epoch;
        if (afterJoin) this.pongOn = this.epoch;
        if (afterJoin) this.checkHeldBehindWelcome();
        // An honest host sends right behind its welcome whatever it has of a hand for this seat (a deal under way, a state,
        // a result): an answer that comes first on such a link says the table had no hand under way when it seated this
        // run, so every hand after the last one this client saw end begins while it holds the seat (`runFromHand`).
        if (this.welcomedOn === this.epoch && this.handFrameOn !== this.epoch && this.state.matchId !== null) {
          const next = this.handsEnded.size > 0 ? Math.max(...this.handsEnded) + 1 : 0;
          this.runFromHand = Math.max(this.runFromHand ?? 0, next);
        }
        return;
      }
      case 'clock': {
        this.aboutHand(m.hand);
        // Nor a clock frame: an honest host sends one only to a seat it has sent the turn's state.
        if (!this.stateHere()) return;
        const shown = this.linkShown as NonNullable<ClientFrames['linkShown']>;
        // It names the turn whose state it last sent this link (`TableHost.sendClockFrames`): that turn, or a later one of
        // the same hand when it held that turn's state back. Any other hand or turn is the server's own making: the hand
        // this client is on fails, and nothing of the frame is taken (no record of another hand, no stamp, no order).
        if (m.hand !== shown.hand || m.tc < shown.tc) {
          this.flag(this.activeHand(), 'Host sent a frame about a hand or turn this device was not on');
          return;
        }
        this.noteStamp(m.now);
        this.noteOrder(m.now, m.hand, m.tc);
        // A turn this link was never shown the state of: the host sent that state and held it back.
        if (m.tc > shown.tc) this.noteHeld(m.hand, shown.tc + 1);
        return;
      }
      default:
        return;
    }
  }

  /** Record a state frame of the hand being played: its hash, timing and whether we owed a move. */
  private noteState(v: TableView, m: Extract<HostMessage, { t: 'state' }>, stamped: { at: number; atLo: number; ref: number | null; wref: number | null; live: boolean; working: boolean; seg: number } | null = null, onLink = false, behind = false): void {
    const play = this.playFor(v.handNumber);
    const digest = viewDigest(v);
    // (A state restored damaged may hold any hash or view, `cleanSeen`: it is not compared.) An honest host sends one
    // turn's state with one hash and exactly the view of that state for this seat, so a second copy that shows another
    // view is as much another state as one with another hash: it fails at once, and no cap on the record can then give
    // up the copy that disagrees before the audit (`keepSeen`).
    const prior = play.seen.find((s) => s.tc === v.turnCounter && s.kept !== false);
    if (prior && (prior.hash !== m.hash || (typeof prior.view === 'string' && prior.view !== digest))) this.flag(v.handNumber, `Host showed two different states for turn ${v.turnCounter}`);
    // From here on this client watched the hand, so every move credited to its player must be one it sent. A stretch the
    // server said another device held the seat in ends here (this device holds the seat again, and is shown the hand).
    if (play.ledgerFrom === null || (play.ledgerFrom === Number.POSITIVE_INFINITY && !this.state.kicked)) {
      play.ledgerFrom = v.turnCounter;
      // (So does a stretch a restore without the app's journal left open, `unjournaled`.)
      const lost = play.unjournaled?.find((x) => x.to === undefined);
      if (lost) lost.to = Math.max(lost.from, v.turnCounter);
      const open = play.otherDevice?.find((x) => x.to === undefined);
      if (open) open.to = Math.max(open.from, v.turnCounter);
      // A hand this device has no stretch for yet, first shown since the server said another device held the seat: that
      // device's from the deal up to this state.
      else if (this.elsewhereOpen && v.turnCounter > 0) play.otherDevice = closedOtherDevice(play.otherDevice, 0, v.turnCounter);
      this.elsewhereOpen = false;
    }
    const me = this.state.seat;
    let owes = false;
    if (me !== null) {
      try {
        owes = legalActions(viewToState(v), me).length > 0;
      } catch {
        owes = false;
      }
    }
    const at = this.now();
    // (A stamp, when there is one, is a finite figure: `intake`.)
    const now = m.now;
    // The hand's first frame over a later link than the last frame before it: the hand began without this device.
    if (play.before === undefined) play.before = play.seen.length === 0 && this.lastStamp && this.lastStamp.epoch !== this.epoch ? { ...this.lastStamp } : null;
    if (now !== undefined) this.lastStamp = { at, now, epoch: this.epoch, era: this.era };
    play.seen.push({
      tc: v.turnCounter,
      epoch: this.epoch,
      era: this.era,
      at,
      now,
      ...(stamped ? { atLo: stamped.atLo, ref: stamped.ref, wref: stamped.wref, live: stamped.live, working: stamped.working, seg: stamped.seg } : {}),
      run: this.runId,
      onLink,
      // It arrived behind a frame of its link stamped later (`noteOrder`): the host held it back.
      ...(behind ? { behind: true } : {}),
      owes,
      // The figures the app shows (`state`): finite, as `intake` holds every state to.
      deadline: m.deadline,
      timeBank: m.timeBank,
      inBank: m.inTimeBank,
      hash: m.hash,
      view: digest,
    });
    keepSeen(play);
  }

  /**
   * The host says it was restored from a snapshot (the server restarted) and resumed hand `h` at
   * turn `r`, or before its deal (-1). A snapshot is written a moment after the fact, so the
   * players may have been shown turns it does not hold; those are played again. This client drops
   * what it was shown beyond `r`, but only what reached it over an earlier link (a restart drops
   * every link) and only once for each restart it counts (a notice to a point it took before is that notice again, unless
   * it is to before the deal, names another restore and turns were shown since, `restored.restore`): anything else is a
   * rewind and fails as before. A hand
   * with turns undone this way can only be `partial`. A hand whose result this client holds stays
   * ended whatever the notice says.
   *
   * The notice comes only in a returning link's opening (`opening`), and names the hand this client is on
   * (`activeHand`) or, when the table played on while this device had no link, a later one (at -1, the next hand
   * to be dealt, when the restored table was between hands): a hand before that is the server's own making. A
   * restarted table may keep time anew, so a notice begins a new clock era, at most `MAX_RESTART_ERAS` times per hand on
   * show (`eraHand`, `erasInHand`): a second restart makes that hand amber (`AUDIT_CAVEATS.restartedAgain`: its clock
   * was measured afresh within it), and a third fails it, as does a second that names another hand than the one on show
   * (but for the next hand before its deal while the hand on show has not ended here: restored at its result, `resultOwed`).
   * (A server restart blames nobody, and a real one may come twice in a hand; a server can say it restarted at will, so the
   * count is bounded.)
   */
  /**
   * A state of a hand's turn 0 that is not the deal's as an honest host sends it: the seat's clock is in its bank, or the
   * state's own deadline and stamp leave it less than the whole turn clock (a second's rounding allowed).
   */
  private staleDeal(m: Extract<HostMessage, { t: 'state' }>): boolean {
    const rules = this.pinnedRules ?? this.state.rules;
    if (m.inTimeBank === true) return true;
    return !!rules && typeof m.deadline === 'number' && typeof m.now === 'number' && m.deadline - m.now < rules.turnSeconds * 1000 - CLOCK_SLACK_MS;
  }

  /**
   * An answer to a ping sent after this client's join on this link, which seats it here (the welcome came) with no restart
   * notice in its opening, when the join said which hands it held (`have`). Right behind its welcome an honest host sends the
   * state of the hand it is playing, or the result of the hand on show, or the record of each hand that ended after `have`
   * (`TableHost.onJoin`, `sendMissed`), and it deals a hand again only after a restart, which it says first. So a hand after
   * `have` that this device was shown, has not seen end, and of which no state (and no record) came on this link before
   * this answer, was held back here: what the table plays for the seat from the latest turn this device was shown fails the
   * hand (`noteHeld`), whether or not its state ever comes on this link, and whatever frame about it (a stand-in notice)
   * came first.
   */
  private checkHeldBehindWelcome(): void {
    const j = this.joinHave;
    if (!j || j.epoch !== this.epoch || j.have === undefined || this.welcomedOn !== this.epoch || this.restoredOn === this.epoch) return;
    let marked = false;
    for (const p of this.plays) {
      const h = p.hand;
      if (h <= j.have || this.handsEnded.has(h) || p.seen.length === 0) continue;
      if (p.seen.some((f) => f.epoch === this.epoch && f.run === this.runId)) continue;
      // (Its record came on this link, whether or not this client could check it.)
      if (h === this.openHand && this.openRecordOn === this.epoch) continue;
      const before = p.held;
      this.noteHeld(h, this.lastShown(h));
      if (p.held !== before) marked = true;
    }
    // (Saved with the record: the link may end before anything else changes.)
    if (marked) this.update({});
  }

  /**
   * The result of hand `h`, the latest that ended, came on this link, stating when the intermission ends (`deadline`, on the
   * host's clock, with the frame's own stamp `now`): an honest host then begins the next hand's ceremony, and tells every
   * seat it has a link to (a commit request), or ends the match, at once (`TableHost.tick`, `afterHand`; players who all
   * press "next" start it sooner). So from then on, placed on this device's clock by the time the frame came (it left the
   * host no later; the drift the two clocks may show allowed), this device waits for the next deal as it does once it hears
   * about a ceremony (`dealWait`, `checkDealWait`): a table that holds back every frame about the next hand while it
   * answers this device's pings has moved on and held them back, and every move it then plays for the seat in that hand
   * fails it. A frame with no deadline or stamp starts no wait (an honest host states both to a seat it has a link to).
   * The host states the intermission, which the protocol does not fix: a long one shows on the result sheet's countdown.
   */
  private waitNextDeal(h: number, m: { deadline?: unknown; now?: unknown }): void {
    const deadline = nextDeal(m);
    if (deadline === null || typeof m.now !== 'number' || !Number.isFinite(m.now) || this.state.matchOver) return;
    // (From the latest stamp this link has brought, this frame's included: an honest host's stamps never go back, so a result
    // stamped earlier than a frame before it on the link would only stretch the wait past the pause its sheet counts down.)
    const ls = this.linkStamp;
    const base = ls !== null && ls.epoch === this.epoch && ls.era === this.era ? Math.max(m.now, ls.now) : m.now;
    const left = Math.max(0, deadline - base) * (1 + DRIFT_RATE);
    this.dealWait = { hand: h + 1, at: this.now() + left, seg: this.seg() };
  }

  /**
   * The table said it gave up on the deal (`ceremony_failed`): an honest one asks this seat to commit again within its
   * retry pause (and its tick), while the seat is connected there. The wait for the deal (`dealWait`), if any, runs from
   * the end of that pause, unless it already ran from later (an intermission still under way).
   */
  private waitRetry(): void {
    const dw = this.dealWait;
    if (!dw) return;
    // (Once per attempt: an honest table asks this seat to commit again before it can give up again, `retryMoved`. A
    // server that sent the error every few seconds would otherwise hold the deal back with no more than amber.)
    if (this.retryMoved === dw.hand) return;
    this.retryMoved = dw.hand;
    const at = this.now() + CEREMONY_RETRY_MS * (1 + DRIFT_RATE);
    if (dw.at < at) this.dealWait = { ...dw, at };
  }

  /** This device waits for the deal of hand `h`, and has just heard about its ceremony, or been welcomed (`dealWait`). */
  private waitDeal(h: number): void {
    this.dealWait = { hand: h, at: this.now(), seg: this.seg() };
  }

  /**
   * An answer to a ping this device sent on this link, which seats it here, while it waits for a deal (`dealWait`): each
   * step of an honest table's ceremony ends within the protocol's window (`CEREMONY_WINDOW_MS`), and the table then tells
   * every seat (it deals, sends the next step, or starts again), on the link it has to the seat or right behind its welcome
   * on the next. The ping left this device more than that (`STALL_SLACK_MS` more, for its tick) after it last heard about
   * the ceremony or was welcomed here, and the table answered it after it came: the step had ended, and what the table sent
   * about it was held back. Every move it then plays for this seat in that hand fails the hand (`noteHeld`, from the deal),
   * whoever the log credits, even if the link then ends. On this device's own clock, in one run of it.
   */
  private checkDealWait(ping: { seg: number; epoch: number } | undefined, sentAt: number): void {
    const dw = this.dealWait;
    if (!ping || !dw || ping.epoch !== this.epoch || ping.seg !== dw.seg || this.seg() !== dw.seg) return;
    if (!this.holdsSeat() || this.welcomedOn !== this.epoch || this.handsEnded.has(dw.hand) || this.recordFor(dw.hand)?.dealt || this.activeHand() !== dw.hand) return;
    if (sentAt - dw.at <= CEREMONY_WINDOW_MS * (1 + DRIFT_RATE) + STALL_SLACK_MS) return;
    this.dealWait = null;
    this.noteHeld(dw.hand, 0);
    // (Saved with the record: the link may end before anything else changes.)
    this.update({});
  }

  /**
   * An answer to a ping this device sent on the link it was welcomed on, while it holds the seat there and waits for the
   * deal of a hand whose current attempt carries the mark of a share another device may have made (`AttemptRecord.elsewhere`),
   * or whose held set does (`CommitSetRecord.away`, `later`).
   * The first welcome since the mark in this run (`seatedSince`: whatever links ended since, no welcome said another device
   * held the seat in between) came after the mark; the ping left this device more than one (two) ceremony windows after it, and the
   * table answered it before the deal came (in order: the deal went out after the answer). Each step of an honest
   * ceremony ends within the window, so a deal of the attempt under way when this device was seated again came within one
   * window of then (the other device had revealed), and a later attempt dealt more than two windows after it began while
   * this device held the seat, which an honest table asks to commit (or tells it stood in). Saved on the attempt
   * (`seated`), for the audit (`shareElsewhere`), and on the set (`setOfOtherAttempt`, `laterSetHeldBack`). On this device's
   * own clock, in one run of it.
   */
  private checkSeatedBack(ping: { seg: number; epoch: number } | undefined, sentAt: number): void {
    const since = this.seatedSince;
    if (!ping || !since || ping.epoch !== this.epoch || this.welcomedOn !== this.epoch) return;
    if (ping.seg !== this.seg() || !this.holdsSeat()) return;
    // (The device slept since, on a link that did not end: the wait is measured again from when this ping left, the first
    // answered in this run of its clock. Later than the mark, so it never asks more of the table than the wait it replaces.)
    if (since.seg !== this.seg()) {
      this.seatedSince = { at: sentAt, seg: this.seg() };
      return;
    }
    const rec = this.records[this.records.length - 1];
    const cur = rec?.attempts[rec.attempts.length - 1];
    if (!rec || !cur || rec.dealt || this.handsEnded.has(rec.hand)) return;
    const set = this.setRecord(rec.hand);
    // (A set held from before the notice, or a later attempt's taken behind it: `CommitSetRecord.away`, `later`.)
    const setAway = !!set && (set.away === true || set.later === true);
    if (!cur.elsewhere && !setAway) return;
    const window = CEREMONY_WINDOW_MS * (1 + DRIFT_RATE);
    const waited = sentAt - since.at;
    const level = waited > 2 * window + STALL_SLACK_MS ? 2 : waited > window + STALL_SLACK_MS ? 1 : 0;
    if (level === 2 && cur.elsewhere) this.seatedRun = rec.hand;
    let moved = false;
    // (The same wait for the set this device holds, `setOfOtherAttempt`.)
    if (set && setAway && level > (set.seated ?? 0)) {
      set.seated = level as 1 | 2;
      moved = true;
    }
    if (cur.elsewhere && level > (cur.seated ?? 0)) {
      cur.seated = level as 1 | 2;
      moved = true;
    }
    if (!moved) return;
    // (Saved with the record: the link may end before anything else changes.)
    this.update({});
  }

  /**
   * The hand whose deal this device, holding the seat on the link it was welcomed on, has waited for more than one ceremony
   * window (and the slack each wait allows) when it sends a ping at `at`, by either wait an answer to that ping would be
   * measured by: the deal window or the wait for the next deal (`dealWait`, as `checkDealWait` reads it), or the seated wait
   * after a seat-taken notice (`seatedSince`, as `checkSeatedBack` reads it, for level 1). Null when neither runs. On this
   * device's own clock, in one run of it, and only on a steady one (`steadyHere`), as the waits themselves.
   */
  protected waitingPast(at: number): number | null {
    if (!this.steadyHere() || !this.holdsSeat() || this.welcomedOn !== this.epoch) return null;
    const seg = this.seg();
    const window = CEREMONY_WINDOW_MS * (1 + DRIFT_RATE) + STALL_SLACK_MS;
    const dw = this.dealWait;
    if (dw && dw.seg === seg && !this.handsEnded.has(dw.hand) && !this.recordFor(dw.hand)?.dealt && this.activeHand() === dw.hand && at - dw.at > window) return dw.hand;
    const since = this.seatedSince;
    if (!since || since.seg !== seg) return null;
    const rec = this.records[this.records.length - 1];
    const cur = rec?.attempts[rec.attempts.length - 1];
    if (!rec || !cur || rec.dealt || this.handsEnded.has(rec.hand)) return null;
    const set = this.setRecord(rec.hand);
    if (!cur.elsewhere && !(set && (set.away === true || set.later === true))) return null;
    return at - since.at > window ? rec.hand : null;
  }

  /**
   * A frame of hand `h`'s play came (its deal, or its end): the waits for deals up to it are over. A ping sent during one
   * of them past its first window (`waitPings`) that is still unanswered, and went out longer ago than an honest link's
   * round trip (`RTT_ALLOW_MS`), marks the hand (`hushed`): the table stopped answering while this device waited, which
   * turns off the rules that fail a held deal, so the hand is amber with that reason. Never red: a ping that goes
   * unanswered may be lost on a bad link. The record the app saves counts such a ping still unanswered as never answered
   * (`hushedOnRecord`): a run restored from it takes no answer to a ping it did not send.
   */
  protected noteWaitEnd(h: number): void {
    if (this.waitPings.size === 0) return;
    const now = this.now();
    const seg = this.seg();
    let hushed = false;
    for (const [at, p] of [...this.waitPings]) {
      if (p.hand > h) continue;
      if (p.seg === seg && now - at > RTT_ALLOW_MS) hushed = true;
      this.waitPings.delete(at);
    }
    if (!hushed || this.hushed.includes(h)) return;
    this.hushed = [...this.hushed, h].slice(-MAX_HAND_RECORDS);
    // (Saved with the record: the link may end before anything else changes.)
    this.update({});
  }

  /** The hands the saved record marks (`hushed`), with those of the pings still unanswered that `noteWaitEnd` would count now. */
  protected hushedOnRecord(): number[] {
    const now = this.now();
    const seg = this.seg();
    const out = [...this.hushed];
    for (const [at, p] of this.waitPings) if (p.seg === seg && now - at > RTT_ALLOW_MS && !out.includes(p.hand)) out.push(p.hand);
    return out.slice(-MAX_HAND_RECORDS);
  }

  private checkStall(ping: { seg: number; epoch: number } | undefined, sentAt: number): void {
    // An answer to a ping this device sent on this link, while it holds the seat there and a hand is on show: no turn of
    // an honest table lasts longer than the turn clock and a full time bank (`STALL_SLACK_MS` more, for its tick and the
    // delay of its own moves), and an honest host sends each seat the state of each turn as the table reaches it, before
    // it answers a ping it gets later on that link. The ping left this device more than that after the first state of the
    // latest turn this link brought arrived (that turn began before then), and the host answered it after it came: the
    // table had moved on, and the state of the next turn was held back. What it plays for this seat from that turn on
    // fails the hand (`noteHeld`), whoever the log credits, even if the link then ends. On this device's own clock, in one
    // run of it (the host's stamps are not needed: a host whose clock leapt does not look stalled), and the same clock era.
    const tf = this.turnFirst;
    const rules = this.pinnedRules ?? this.state.rules;
    const v = this.state.view;
    if (!ping || !tf || !rules || ping.epoch !== this.epoch || tf.epoch !== this.epoch || tf.era !== this.era || ping.seg !== tf.seg || this.seg() !== tf.seg) return;
    if (!this.holdsSeat() || !v || v.handNumber !== tf.hand || this.state.lastResult !== null || this.handsEnded.has(tf.hand)) return;
    const whole = (rules.turnSeconds + rules.timeBankSeconds) * 1000;
    if (sentAt - tf.at <= whole * (1 + DRIFT_RATE) + STALL_SLACK_MS) return;
    const held = this.plays.find((p) => p.hand === tf.hand)?.held;
    if (held !== undefined && held <= tf.tc + 1) return;
    this.noteHeld(tf.hand, tf.tc + 1);
    // (Saved with the record: the link may end before anything else changes.)
    this.update({});
  }

  private noteRestore(h: number, r: number, id: string | undefined): void {
    // A restored table may be behind what it sent before it restarted (a later hand's deal included).
    this.aheadOf = null;
    if (this.handsEnded.has(h)) return;
    const on = this.activeHand();
    // Every rejoin during the hand brings the same notice again; a different one is another restart. So is one to before the
    // deal that names another restore (`restore`: a second restore from a snapshot written before the deal it had shown this
    // device, the write of the deal not yet landed), when this device was shown turns of the hand since, or revealed its
    // share in an attempt of it (the write of that attempt not landed either): the hand was dealt afresh, and it drops
    // those again. (Not a commitment alone: one the table never saw revealed is asked for again in the same attempt
    // anyway, and a notice that voided it would let a table swap a share it never asked this device for.) One that names none, follows a notice that named none, finds nothing to drop, or
    // names a turn (a table that stopped again before its next write landed plays on from the same turn, and the turns it
    // plays again are checked as before) is taken as the same notice. (A server that names a new restore gains nothing a
    // notice naming another turn would not: either is counted, at most two per hand.)
    const redealt = r < 0 && id !== undefined && (this.plays.some((p) => p.hand === h && p.seen.length > 0) || !!this.recordFor(h)?.attempts.some((a) => a.revealed));
    const same = this.rewinds.find((x) => x.hand === h && x.tc === r && (!redealt || x.ids === undefined || x.ids.includes(id)));
    if (same) {
      // (Taken as that notice: a name it did not carry is the restore the table runs as now, which the moves this device
      // files from here answer, and a later notice carrying it is this one again.)
      if (id !== undefined && same.ids !== undefined && !same.ids.includes(id)) same.ids = [...same.ids, id].slice(-MAX_RESTORE_NAMES);
      return;
    }
    if (h < on) {
      this.flag(on, 'Host sent a frame about a hand or turn this device was not on');
      return;
    }
    const eras = this.eraHand === on ? this.erasInHand : 0;
    if (eras >= MAX_RESTART_ERAS) {
      this.flag(on, 'Host said it restarted this hand more than twice');
      return;
    }
    // A second restart in a hand resumes the hand on show: a restored table that had moved on past it would have sent its
    // record first (`sendMissed`), and this device would be on the next hand. Or it was restored at that hand's result,
    // before the next deal (the hand-end write landed, and the server stopped before this device was shown the result):
    // it names the next hand at -1, and sends the result of the hand on show right behind (`TableHost.onJoin`), before
    // any other frame about a hand (`resultOwed`).
    const atResult = h === on + 1 && r === -1 && !this.handsEnded.has(on);
    if (eras > 0 && h !== on && !atResult) {
      this.flag(on, 'Host sent a frame about a hand or turn this device was not on');
      return;
    }
    if (eras > 0 && atResult) {
      this.resultOwed = on;
      // (Its second restart is the hand on show's, which it makes amber as any second restart in a hand: the next hand
      // begins in the new clock era, and carries none.)
      const prior = [...this.rewinds].reverse().find((x) => x.hand === on);
      if (prior) prior.again = true;
    }
    const play = this.plays.find((p) => p.hand === h);
    const rec = this.recordFor(h);
    const fresh = (epoch: number) => epoch >= this.epoch;
    let undone = false;
    if (r >= 0) {
      if (play) {
        if (play.seen.some((f) => f.tc > r && fresh(f.epoch))) return;
        const kept = play.seen.filter((f) => f.tc <= r);
        undone = kept.length !== play.seen.length;
        play.seen = kept;
        // Moves made on the turns undone are gone with them, and the turns played again may be another device's. Not a move
        // filed under this very restore (`SentAction.restore`): it answered the table as restored, after this notice.
        play.sent = play.sent.filter((x) => x.tc < r || fresh(x.epoch) || (id !== undefined && x.restore === id));
        if (play.vouched) play.vouched = play.vouched.map((v) => ({ from: v.from, to: Math.min(v.to, r) })).filter((v) => v.to > v.from);
        if (play.refusals) play.refusals = play.refusals.filter((x) => x.at <= r);
      }
    } else {
      // Back to before the deal: the attempts this client saw, and any play, are void.
      if ((play && play.seen.some((f) => fresh(f.epoch))) || (this.commitHand === h && this.ceremonyEpoch === this.epoch)) return;
      undone = (rec !== null && rec.attempts.length > 0) || (play !== undefined && play.seen.length > 0);
      if (rec) {
        rec.attempts = [];
        rec.linkLost = true;
        rec.dealt = false;
      }
      this.plays = this.plays.filter((p) => p.hand !== h);
      // (Not the moves filed under this very restore, `SentAction.restore`: an earlier run of the app took this notice and
      // was dealt the hand as restored before this record was written, and they answered that deal.)
      const after = id !== undefined && play ? play.sent.filter((x) => x.restore === id) : [];
      if (after.length > 0) this.playFor(h).sent.push(...after);
      if (this.commitHand === h) {
        this.commitHand = null;
        this.secret = null;
      }
      this.dropSet(h);
      if (this.standInHand === h) this.standInHand = null;
      if (this.handStart?.handNumber === h) this.handStart = null;
      if (this.chainChecked === h) this.chainChecked = null;
      if (this.state.view?.handNumber === h && this.state.lastResult === null) this.update({ view: null, stateHash: null, deadline: null, intermissionDeadline: null, ceremony: 'idle', standIn: false });
    }
    // The host that restarted may keep time afresh: what was learned about its clock stops here.
    this.era++;
    this.eraHand = on;
    this.erasInHand = eras + 1;
    this.rewinds.push({ hand: h, tc: r, undone, ...(eras > 0 && !atResult ? { again: true as const } : {}), ...(id !== undefined ? { ids: [id] } : {}) });
    this.trimHands(this.rewinds, MAX_REWINDS, (x) => x.hand);
  }

  /**
   * The host refused a move: mark it in the ledger so the audit does not expect it in the log, and file the refusal for
   * the audit to judge (`checkRefusals`). Only a refusal of a seated player's move counts (`MOVE_REFUSALS`: the host names
   * the turn of every such move it refuses, and `intake` holds it to that): a `not_seated`, which it sends a link that
   * holds no seat, answers no move this seat made there, with or without a turn, and nor does any other code. Such a move
   * stays as sent, unanswered, for the rules on moves the table played over and on the seat's own moves played after it.
   */
  private noteRefusal(m: Extract<HostMessage, { t: 'error' }>): void {
    const code = m.code;
    if (!MOVE_REFUSALS.has(code) || !isInt(m.turnCounter)) return;
    const tc = m.turnCounter;
    // A refusal answers a move this seat made in the hand being played, the one on show (`act` files each move
    // under it), never the hand of whichever record was made last.
    const v = this.state.view;
    const play = v && !this.handsEnded.has(v.handNumber) ? this.plays.find((p) => p.hand === v.handNumber) : undefined;
    if (!play || !v) return;
    // (An honest host answers a move on the link it came over: only this link's moves, made in this run of the app.)
    const open = play.sent.filter((s) => !s.rejected && s.tc === tc && s.epoch === this.epoch && s.run === this.runId);
    const target = open[open.length - 1];
    // Every state the host reached before it refused has arrived before the refusal (frames come in order).
    const at = v.turnCounter;
    // Only a refusal of a move made in this hand counts here (a stray answer to an older hand's move does not).
    if (target) {
      target.rejected = code;
      target.refusedAt = at;
      play.refusals = [...(play.refusals ?? []), { tc, at, epoch: this.epoch, run: this.runId }].slice(-MAX_SENT);
    }
  }
}
