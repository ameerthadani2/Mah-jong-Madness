/**
 * The moves the table makes for a seat, and when it may make them: the rule every host publishes
 * for a bot and for a seat out of time (`tableRule`), and, for this client's own seat, whether its
 * clock had run out when the table played for it (`judgeTableMove`, over the clock this client
 * followed through the hand, `clockTrack`). The replay that calls them, and writes what they find
 * as failures, is the client's (`TableClient.replayChecked`).
 */
import { BOT_SKILLS, chooseAction, isLegal, legalActions, sameAction, type Action, type BotSkill, type GameState, type RuleSet } from '@mjm/engine';
import { ARM_SLACK_MS, CLOCK_SLACK_MS, DRIFT_RATE, fixedPoint, holdsIn, LATE_MS, offsetFloor, RTT_ALLOW_MS, type ClockBase } from './clientclock';
import { isObject, type CeremonyRecord, type ClockAnchor, type ClockTrack, type GapStart, type PingStart, type PlayRecord, type SeenState } from './clientrecords';

/** What the table-move checks read of this client's clock record, and keep: `gapVerdicts` grows as stretches without a link are judged. */
export interface MoveJudge {
  clockBase: ClockBase;
  gapVerdicts: Array<{ at: number; ok: boolean }>;
  ownAbsences: number[];
  /**
   * When this device last sent its share for the hand in this run of the app, or joined a link a commit request for the
   * hand then came on (its clock, and the run of its clock and the link), or null: the deal, and so the seat's clock in
   * the hand, came after it (`judgeFrom`).
   */
  dealAfter?: { at: number; run: string; seg: number; epoch: number } | null;
}

/**
 * The run of the app (`TableClient.runId`) a fixed point is compared in, and the strongest fixed
 * point of the hands already audited in it: what it was worth when its hand ended (`fixedPoint`),
 * and its round trip, which caps it again against the least arrival offset known later. With the
 * stretches of that run in which the app did not run (`pauses`, on this device's clock): the
 * server cannot make the app pause, so the time a pause takes out of a frame's lateness is not
 * the server's doing (`lateBy`).
 */
export interface LateScope {
  run: string;
  best: { era: number; run: string; seg: number; value: number; at: number; rtt?: number } | null;
  pauses?: ReadonlyArray<{ from: number; to: number }>;
  /**
   * The same for the earlier runs of the app whose frames the record holds, as each saved them (`RunScope`): a frame
   * an earlier run saw is measured in that run's scope, against its own fixed points (`scopeOf`). A run nothing was
   * saved of (a record from an older build) has none, and its frames are not measured by fixed points.
   */
  earlier?: ReadonlyArray<{ run: string; best: LateScope['best']; pauses?: ReadonlyArray<{ from: number; to: number }> }>;
}

/** The scope a frame (or a move) of run `run` of the app is measured in: `scope` itself for the run that judges, an earlier run's as saved (`LateScope.earlier`), or null. */
export function scopeOf(scope: LateScope | null, run: string | undefined): Omit<LateScope, 'earlier'> | null {
  if (!scope || run === undefined) return null;
  if (run === scope.run) return scope;
  return scope.earlier?.find((e) => e.run === run) ?? null;
}

export { fixedPoint } from './clientclock';

/** How much later than the least arrival offset of its scope (clock era and run of this device's clock) allows `f` reached this device; 0 when nothing is known. */
export function lateRef(f: SeenState): number {
  if (typeof f.now !== 'number' || typeof f.ref !== 'number') return 0;
  return (f.atLo ?? f.at) - f.now - f.ref;
}

/**
 * How much later than the link watch's reference (`SeenState.wref`) `f` reached this device: what
 * the watch bounds on a live link. The same as `lateRef` for a frame saved without it.
 */
export function lateWatch(f: SeenState): number {
  if (typeof f.now !== 'number' || typeof f.wref !== 'number') return lateRef(f);
  return (f.atLo ?? f.at) - f.now - f.wref;
}

/**
 * `f` was seen in the run of the app that judges it (`run`; null: any), or restored from a saved record
 * whose check figure for it still matched (`kept`), so its figures are the ones this device read. Damage
 * to a record can move a stamp and leave the fields around it consistent (`cleanSeen`), and storage is the
 * phone's, not the server's: any other restored frame is never failed for being shown late on a link that
 * stayed open (`heldLive`, `armedLate`); it is judged as shown late (amber at worst). A server that makes
 * the app start again (by saying the seat was opened on another device, say) gains nothing by it.
 */
export function seenHere(f: SeenState, run: string | null): boolean {
  return run === null || f.run === run || f.kept === true;
}

/**
 * `f` came over a live link and reached this device more than `LATE_MS` later than the link watch's
 * reference allowed (`lateWatch`): the watch drops a link, or measures it afresh, long before an
 * honest frame on it is that late, so the host held it. Only a frame this run of the app saw
 * (`seenHere`); a restored one that late is late against `lateRef` as well.
 */
export function heldLive(f: SeenState, run: string | null): boolean {
  return f.live === true && seenHere(f, run) && lateWatch(f) > LATE_MS;
}

/**
 * How much later `f` reached this device than the fixed points made before it in its scope allow
 * (this device's moves and shares, which the host cannot have answered before they were sent),
 * beyond an uplink's allowance (`RTT_ALLOW_MS`). It sees a delay present since the scope began,
 * which the least arrival offset absorbs; a slow uplink looks the same, so it never fails a hand by
 * itself. Each fixed point counts for no more than its round trip allows against the least
 * arrival offset known when `f` arrived (`fixedPoint`; `f`'s own offset included), so a host that
 * moves back the stamp on its answer cannot cancel the delay. 0 when there is no fixed point, or
 * nothing was kept of the run of the app `f` arrived in (`sinceFixed`).
 */
export function lateAnchor(f: SeenState, anchors: ClockAnchor[], scope: LateScope | null): number {
  const x = sinceFixed(f, anchors, scope);
  return x === null ? 0 : x - RTT_ALLOW_MS;
}

/**
 * How much later `f` reached this device than the fixed points made before it in its scope allow,
 * with no allowance for the uplink (`lateAnchor` is this less `RTT_ALLOW_MS`): on an honest link, the
 * round trip of a move and a frame. Measured in the run of the app `f` arrived in (`scopeOf`): a frame an
 * earlier run saw against that run's fixed points, as that run measured it. Null when there is no fixed
 * point, or nothing was kept of the run `f` arrived in.
 */
export function sinceFixed(f: SeenState, anchors: ClockAnchor[], scope: LateScope | null): number | null {
  const s = scopeOf(scope, f.run);
  if (typeof f.now !== 'number' || !s) return null;
  const atLo = f.atLo ?? f.at;
  const era = f.era ?? 0;
  const seg = f.seg ?? 0;
  const own = atLo - f.now;
  const ref = typeof f.ref === 'number' ? Math.min(f.ref, own) : own;
  let a = Number.NEGATIVE_INFINITY;
  const b = s.best;
  if (b && b.era === era && b.run === f.run && b.seg === seg && b.at <= atLo) a = (typeof b.rtt === 'number' ? Math.min(b.value, ref - b.rtt) : b.value) - DRIFT_RATE * (atLo - b.at);
  for (const k of anchors) if (k.era === era && k.run === f.run && (k.seg ?? 0) === seg && k.at <= atLo) a = Math.max(a, fixedPoint(k, ref) - DRIFT_RATE * (atLo - k.at));
  return Number.isFinite(a) ? atLo - f.now - a : null;
}

/**
 * How a hand in which the table answered this device's pings is measured: `limit` (`lateLimitMs`), the
 * fixed points of the hand the turns are measured against (`points`: its pongs and its deal), and the
 * scope they are compared in, with the strongest fixed point carried from the hands before. These are
 * exactly the fixed points the clock the app shows is placed by (`TableClient.ownClock`), so a turn the
 * audit finds timely is one whose whole clock the app showed: an answer the table sends at once with its
 * stamp moved back cannot make the audit call a turn timely while the app showed its clock run out; it
 * moves the app's clock too, and the table playing over a move made with time showing is then noted
 * (`inFlight`). The frames that showed this seat's own moves are not among them (the app cannot tell
 * them as the hand is played); they count, as every fixed point does, against the table's own moves, its
 * stamps and its banks, and for the round trip of `flightAllowance`.
 */
export interface PongClock {
  limit: number;
  points: ClockAnchor[];
  scope: LateScope;
}

/** The least `lateLimitMs` gives, whatever the turn clock (Hyper's half turn). */
export const LATE_LIMIT_MIN_MS = 2_000;

/**
 * How late (`lateBy`) the state that first shows this seat a move, its own turn or a claim, may reach
 * this device in a hand the table answered this device's pings in (`PlayRecord.pongs`), and the hand
 * stay green: half the rules' turn clock, at least 2 s (15 s at Relaxed, 7.5 at Normal, 5 at Fast,
 * 3.5 at Turbo, 2 at Hyper). Later than that the hand is amber (`lateShown`), and a move the table
 * then makes for the seat is judged as one made while it had no timely view of the table. On an
 * honest link a turn is about one round trip late by that measure; a stall or a slow downlink that
 * delays the start of a turn by more than this costs the same amber.
 */
export function lateLimitMs(rules: RuleSet): number {
  return Math.max(LATE_LIMIT_MIN_MS, rules.turnSeconds * 500);
}

/** The least lateness a turn is counted at on the Fair play screen (`lateCountMs`), whatever the turn clock. */
export const LATE_COUNT_MIN_MS = 1_000;

/**
 * How late (`lateBy`) a turn may reach this device in a hand the table answered this device's pings in
 * before the Fair play screen counts it (`ClientState.turnsShownLate`): half of `lateLimitMs`, and at
 * least 1 s (7.5 s at Relaxed, 3.75 at Normal, 2.5 at Fast, 1.75 at Turbo, 1 at Hyper). Never a verdict:
 * a stall at the start of a turn counts it, and a server that shows every turn late inside the limit
 * makes the count rise with nearly every turn. A hand without such answers is counted as before this
 * measure: by `turnLateBy`, against `lateLimitMs`.
 */
export function lateCountMs(rules: RuleSet): number {
  return Math.max(LATE_COUNT_MIN_MS, lateLimitMs(rules) / 2);
}

/**
 * What a move this device sent may honestly lose on its way beyond the least round trip measured
 * before it was sent, before the table's playing over it is noted (`inFlight`, `flightAllowance`).
 */
export const FLIGHT_SLACK_MS = 1_500;

/** How much of `[from, to]` (this device's clock) the app spent paused, by the `pauses` of its run. */
export function pausedIn(pauses: ReadonlyArray<{ from: number; to: number }>, from: number, to: number): number {
  let sum = 0;
  for (const p of pauses) sum += Math.max(0, Math.min(p.to, to) - Math.max(p.from, from));
  return sum;
}

/**
 * How late `f` reached this device against the fixed points `points` of its scope made before it
 * arrived and the scope's carried one (`sinceFixed`; in a hand with pong fixed points, `PongClock`'s),
 * less the part of that time the app was paused (`LateScope.pauses`), which the server cannot cause.
 * With an honest stamp it is at least how late the frame really was, and at most that plus the round
 * trip of the fixed point it was measured against. The pauses are those of the run of the app `f` arrived in
 * (`scopeOf`). Null when there is no fixed point, or nothing was kept of the run `f` arrived in.
 */
export function lateBy(f: SeenState, anchors: ClockAnchor[], scope: LateScope | null): number | null {
  const late = sinceFixed(f, anchors, scope);
  if (late === null) return null;
  const atLo = f.atLo ?? f.at;
  return late - pausedIn(scopeOf(scope, f.run)?.pauses ?? [], atLo - late, atLo);
}

/**
 * Whether `f` reached this device more than `limit` (`lateLimitMs`) after the first ping it sent in `f`'s scope (the
 * host's clock era, the run of the app and the run of its clock; `PlayRecord.pingedFrom`). Asked of a frame no fixed
 * point of its scope bounds (`lateBy` is null) in a hand the table answered pings in: then none of the pings of that
 * scope sent before `f` arrived was answered during the hand. An honest table answers each at once, and the answer to
 * that first one would bound `f`. After a restart the host announces, an app restart or resume, or a sleep, the
 * answers from before stop counting; a table that then answers none cannot leave the seat's turns to the older, looser
 * measures (`LATE_MS`): a turn this far into such a silence is not timely, and the table's move on it is judged as
 * one made while the seat had no timely view of the table. Inside `limit` of that first ping the older measures
 * still apply. With `scope`, not asked of a frame of a run of the app nothing was kept of (`scopeOf`): what answers
 * that run had is not known either, so its silence is not.
 */
export function unanswered(f: SeenState, from: ReadonlyArray<PingStart> | undefined, limit: number, scope?: LateScope | null): boolean {
  if (scope !== undefined && !scopeOf(scope, f.run)) return false;
  const atLo = f.atLo ?? f.at;
  return (from ?? []).some((p) => p.era === (f.era ?? 0) && p.run === f.run && p.seg === (f.seg ?? 0) && p.at <= atLo - limit);
}

/**
 * How much of a turn's clock a move sent at `x.at` may honestly have lost on its way, by the clock the
 * app showed (`streakEnd`) counted from the arrival of the turn's first state: the least round trip this device had measured by the
 * time it sent it (every fixed point of the hand: its pongs, its deal, the frames that showed this seat's earlier moves;
 * and the strongest one each run carried from the hands before), plus `FLIGHT_SLACK_MS`; never more than `limit`
 * (`lateLimitMs`), which is what it is with no round trip measured. A round trip is a duration on one clock, so one
 * measured in an earlier run of the app (`scope`: the runs in the order the record holds them), in an earlier run of the
 * phone's clock, or in another clock era of the host's counts as well as one of the move's own: a server that makes the
 * app start again during the turn (by saying the seat was opened on another device, say), or says it restarted, and
 * then answers no ping, does not widen it. A server can widen it only by being slow at every one of them, which is a
 * slow link: an honest slow link loses those moves as well, and the clock the app shows (`TableClient.ownClock`) ends
 * that much sooner.
 */
export function flightAllowance(x: { at: number; run?: string; seg?: number }, anchors: ClockAnchor[], scope: LateScope | null, limit: number): number {
  const order = scope ? [...(scope.earlier ?? []).map((e) => e.run), scope.run] : [];
  const xi = x.run === undefined ? -1 : order.indexOf(x.run);
  /** A round trip that ended at `end` in run `run` and its clock segment `seg` was measured before the move was sent. */
  const before = (run: string | undefined, seg: number, end: number): boolean => {
    if (run === undefined) return false;
    if (run === x.run) return seg < (x.seg ?? 0) || (seg === (x.seg ?? 0) && end <= x.at);
    const ki = order.indexOf(run);
    return ki >= 0 && xi >= 0 && ki < xi;
  };
  let rtt = Number.POSITIVE_INFINITY;
  for (const k of anchors) if (typeof k.fat === 'number' && before(k.run, k.seg ?? 0, k.fat)) rtt = Math.min(rtt, k.fat - k.at);
  for (const s of scope ? [...(scope.earlier ?? []), scope] : []) {
    const b = s.best;
    if (b && typeof b.rtt === 'number' && before(b.run, b.seg, b.at + b.rtt)) rtt = Math.min(rtt, b.rtt);
  }
  return Number.isFinite(rtt) ? Math.min(limit, Math.max(0, rtt) + FLIGHT_SLACK_MS) : limit;
}

/**
 * How late the state that first showed this seat a move (`r0`) reached this device, as the Fair play
 * screen counts it: the larger of how much later than the least arrival offset of its scope allows
 * (`lateRef`: a turn held back) and how much later than the fixed points before it allow, with no
 * allowance for the uplink (`sinceFixed`: a delay present from the start, or a slow connection in
 * either direction, which cost the seat the same). Infinity for a state with no stamp.
 */
export function turnLateBy(r0: SeenState, anchors: ClockAnchor[], scope: LateScope | null): number {
  if (unstamped(r0)) return Number.POSITIVE_INFINITY;
  return Math.max(lateRef(r0), sinceFixed(r0, anchors, scope) ?? Number.NEGATIVE_INFINITY);
}

/**
 * Of the moves this device sent that may have given the log the move it credits to the seat (the
 * same move, sent on the turn of the entry or before it, and not already matched), the first: the
 * host cannot have played the move before this device first sent it, whichever copy it played. Null
 * when one of them has no time, or was sent in another run of the app or of this device's clock, so
 * that the first cannot be told on one clock.
 */
export function firstSend<T extends { at?: number; run?: string; seg?: number }>(sends: T[]): T | null {
  let first: T | null = null;
  for (const x of sends) {
    if (typeof x.at !== 'number') return null;
    if (first && (x.run !== first.run || (x.seg ?? 0) !== (first.seg ?? 0))) return null;
    if (!first || x.at < (first.at as number)) first = x;
  }
  return first;
}

/**
 * The frames that showed this seat the move it makes at turn `n`: the last frame at or before `n`,
 * and the frames before it that showed the seat owing a move since its previous move (`prevMove`),
 * from the first (`i0`). Empty when that last frame owed nothing, or came before the previous move.
 */
export function seatRun(play: PlayRecord, n: number, prevMove: number): { run: SeenState[]; i0: number } {
  let iA = -1;
  for (let i = 0; i < play.seen.length; i++) if (play.seen[i].tc <= n) iA = i;
  if (iA < 0 || !play.seen[iA].owes || play.seen[iA].tc <= prevMove) return { run: [], i0: -1 };
  let i0 = iA;
  while (i0 > 0 && play.seen[i0 - 1].owes && play.seen[i0 - 1].tc > prevMove) i0--;
  return { run: play.seen.slice(i0, iA + 1), i0 };
}

/**
 * The states that show this seat the move it owes now, as the hand is played (`TableClient.ownClock`),
 * before any log says which move came last: from the latest state back while each shows the seat owing
 * a move, to the first of them, or to the last that armed a new clock at a later turn than the state
 * before it (the whole turn clock by its own deadline and stamp, not in the bank, ending later than
 * the clock before it, or after one in the bank). A host arms a seat's clock afresh for each move it
 * owes, once the seat's previous move (its own, or the table's for it) is played, and keeps it while
 * other seats answer a claim; so over an honest hand the first state is `seatRun`'s for the move the
 * seat then makes. Empty when the latest state owes nothing. With `last`, the same as it stood when
 * `play.seen[last]` was the latest state.
 */
export function ownRun(play: PlayRecord, rules: RuleSet, last = play.seen.length - 1): SeenState[] {
  const seen = play.seen;
  if (last < 0 || last >= seen.length || !seen[last].owes) return [];
  const turn = rules.turnSeconds * 1000;
  let i = last;
  for (; i > 0; i--) {
    const f = seen[i];
    const prev = seen[i - 1];
    if (!prev.owes) break;
    const armed = !f.inBank && f.deadline !== null && typeof f.now === 'number' && f.deadline - f.now >= turn - ARM_SLACK_MS;
    if (armed && f.tc > prev.tc && (prev.deadline === null || prev.inBank || (f.deadline as number) > prev.deadline)) break;
  }
  return seen.slice(i, last + 1);
}

/**
 * The end a state claims for the move it shows the seat owing, on the host's clock: its deadline once
 * in the bank, else its deadline plus the bank it states, less `round` (never below the deadline; the
 * app takes off the host's rounding of the bank, `BANK_ROUND_MS`). Minus infinity with no deadline.
 */
export function claimEnd(f: SeenState, round = 0): number {
  if (f.deadline === null || !Number.isFinite(f.deadline)) return Number.NEGATIVE_INFINITY;
  return f.inBank || !Number.isFinite(f.timeBank) ? f.deadline : f.deadline + Math.max(0, f.timeBank * 1000 - round);
}

/**
 * The end of the seat's clock for the move it owes in `play.seen[i]`, on the host's clock, as the
 * audit holds the table to it (`judgeFrom`) and the app shows it (`TableClient.ownClock`): the larger
 * of the rules' clock as this device tracks it (`bound`, `clockTrack`'s for that frame) and every end
 * a state of the streak (`ownRun` over the frames up to `i`) claimed, in that frame's clock era. Any
 * end the screen showed binds the table, even one a later state took back. Ends claimed in an earlier
 * era are on a clock of the host's that its stamps no longer keep, so they are left out; a move the
 * table plays across such a change is amber instead (`restartInRun`). The app passes `round` (the
 * host's rounding of the bank it states) and shows that much less of each stated bank, so it never
 * shows more than the host's own end.
 */
export function streakEnd(play: PlayRecord, i: number, rules: RuleSet, bound: number | null | undefined, round = 0): number {
  let end = typeof bound === 'number' && !Number.isNaN(bound) ? bound : Number.NEGATIVE_INFINITY;
  const a = play.seen[i];
  if (!a) return end;
  const era = a.era ?? 0;
  for (const f of ownRun(play, rules, i)) if ((f.era ?? 0) === era) end = Math.max(end, claimEnd(f, round));
  return end;
}

/**
 * Whether the states that showed this seat the move it owed at turn `n` (`ownRun` up to the last frame
 * at or before `n`) came in more than one clock era of the host: it announced a restart while the seat
 * owed the move. The ends shown before the restart cannot be checked against its new clock
 * (`streakEnd`), so a table move for the seat there is amber (`restartClock`). A state restored
 * damaged (`kept` false) may read any era, so it says nothing of a restart and is left out.
 */
export function restartInRun(play: PlayRecord, n: number, rules: RuleSet): boolean {
  let last = -1;
  for (let k = 0; k < play.seen.length; k++) if (play.seen[k].tc <= n) last = k;
  const eras = new Set(ownRun(play, rules, last).filter((f) => f.kept !== false).map((f) => f.era ?? 0));
  return eras.size > 1;
}

/**
 * The state that first showed this seat a move (`r0`), over a link that had already brought it an
 * earlier state (or its share for the hand), did not give a whole turn clock by its own deadline and
 * stamp: it was in the bank already, or its deadline was less than the turn clock (less
 * `ARM_SLACK_MS`) after its stamp. An honest host stamps that state in the tick it arms the clock, so
 * one that came with no stamp at all did not give it either. A record saved by an older build (no
 * `onLink`) is not asked.
 */
export function armedLate(r0: SeenState, rules: RuleSet): boolean {
  if (!r0.onLink) return false;
  if (typeof r0.now !== 'number') return true;
  if (r0.deadline === null) return false;
  return r0.inBank || r0.deadline - r0.now < rules.turnSeconds * 1000 - ARM_SLACK_MS;
}

/**
 * A state this build recorded with no time stamp (records saved by older builds, which kept no
 * `onLink`, are not asked): no honest host sends one, so nothing of when it was shown is believed.
 */
export function unstamped(f: SeenState): boolean {
  return f.onLink !== undefined && typeof f.now !== 'number';
}

/**
 * The clock check of a table move at turn `n`, from the frame `a` (the last this device holds at or
 * before `n`, or null) to `b` (the first after it, or the hand's end).
 *
 * Over one unbroken link (`early` when not): the seat's time must have run out. How long the
 * seat had is worked out from the rules and from what this client saw earlier in the hand
 * (`clockTrack`), never from the clock fields of the frame alone, and is never less than any end a
 * state of the move's streak claimed (`streakEnd`: the end the app showed); how long it was given is read
 * from the host's time stamps, which are believed only as far as this device's own clock allows
 * (`offsetFloor`), in the run of the app the frame after the move arrived in. `unanchored`: nothing
 * was wrong that this device can see, but after a restart of the host it has no fixed point yet to
 * measure the stamps against. `across`: nothing was wrong in that run of the app and of this
 * device's clock, but what was measured in another one (before an app restart, or after it for a
 * move before it; or after the phone's clock was set forward) calls the move early: the phone's clock
 * may have been set in between, or the server's may have leapt, which this device cannot tell apart.
 *
 * Across a change of link, or with `gap` (from a frame before a state the audit could not believe
 * was timely), the move was made while this device had no timely view of the table. A seat that
 * drops keeps its clock, so the first such move needs a whole clock to have run out: what was left
 * of the move the seat owed in the last frame before, or, when its turn came later, a whole turn
 * clock and the bank it had. That is measured on this device's clock, from the frame it held to the
 * first one after: `downEarly` when the time between is too short, `down` (the hand shows that the
 * table played for the seat) otherwise. Later moves in the same stretch are covered by the first
 * (`gaps` holds the stretches this replay has judged). Where this device left of its own accord, or
 * has no measure of the stretch, the move is noted and not judged.
 */
function judgeFrom(j: MoveJudge, play: PlayRecord, n: number, rules: RuleSet, anchors: ClockAnchor[], track: ClockTrack, gaps: Set<number>, a: SeenState | null, b: SeenState, gap: boolean): 'ok' | 'early' | 'downEarly' | 'down' | 'unanchored' | 'across' {
  // What the frames say can only add time: a host that re-armed the clock (a rejoin) knows more than this client,
  // and an end that any state of the move's streak claimed is one the app showed (`streakEnd`), so it binds the table.
  const claimed = !a || a.deadline === null ? Number.NEGATIVE_INFINITY : streakEnd(play, play.seen.indexOf(a), rules, null);
  if (a && a.epoch === b.epoch && !gap) {
    if (!a.owes) return 'ok';
    if (a.deadline === null || typeof b.now !== 'number') return 'early';
    const expiry = Math.max(track.bound.get(a) ?? Number.NEGATIVE_INFINITY, claimed);
    if (b.now < expiry - CLOCK_SLACK_MS) return 'early';
    const era = b.era ?? 0;
    const floor = offsetFloor(j.clockBase, era, play, n, anchors, b);
    if (floor === null || b.at - b.now < floor) return 'early';
    // What was measured in another run of the app is not held against this one (the phone's clock may
    // have been set while the app was closed), but neither is a move believed that only it calls early.
    const across = offsetFloor(j.clockBase, era, play, n, anchors, null);
    if (across !== null && b.at - b.now < across) return 'across';
    // A host that says it restarted is given a new clock era, and until this seat has moved or
    // revealed in it nothing ties its stamps to this device's clock but the 30 s for network
    // delay. That is too loose to say the seat's time had run out: the hand cannot be green.
    // (A fixed point made after this turn began does not help: the stamps may have leapt before it.)
    const fixed = (j.clockBase.era === era && holdsIn(j.clockBase, b) && j.clockBase.anchor !== null) || anchors.some((k) => k.era === era && holdsIn(k, b) && k.at <= a.at);
    return era > 0 && !fixed ? 'unanchored' : 'ok';
  }
  const from: GapStart | null = a ? (typeof a.now === 'number' ? { at: a.at, now: a.now, epoch: a.epoch, era: a.era ?? 0 } : null) : (play.before ?? null);
  // With no frame of the hand before the move, the deal came after this device sent its share for it, or joined a link a
  // commit request for it came on (`dealAfter`).
  const dealAfter = a ? null : (j.dealAfter ?? null);
  const startAt = a ? a.at : (play.before?.at ?? dealAfter?.at);
  // The seat's first frame of the match came after the move: this device was not at the table yet.
  if (startAt === undefined) return 'ok';
  // A later move of this hand in a stretch already judged: the first one spoke for it.
  if (gaps.has(startAt)) return 'ok';
  gaps.add(startAt);
  const known = j.gapVerdicts.find((g) => g.at === startAt);
  if (known) return known.ok ? 'down' : 'downEarly';
  let verdict: 'down' | 'downEarly' = 'down';
  const since = a ? a.epoch : play.before ? play.before.epoch : (dealAfter as NonNullable<typeof dealAfter>).epoch;
  const own = j.ownAbsences.some((e) => e >= since && e < (b as SeenState).epoch);
  // The seat's first move of a hand dealt after this device sent its share needed a whole clock (the turn clock and the
  // full bank every deal starts with) after the share went out, on this device's own clock: the host cannot have dealt
  // before it had the share, nor timed the seat out before its clock had run. The same from the join of a link a commit
  // request for the hand came on: the host deals only after every commit request it sends for the hand, and sends one on a
  // link only after this device joined it. Only within one run of the app and of its clock.
  if (!own && dealAfter && b.run === dealAfter.run && (b.seg ?? 0) === dealAfter.seg) {
    const whole = (rules.turnSeconds + rules.timeBankSeconds) * 1000;
    if (b.at < dealAfter.at + whole * (1 - DRIFT_RATE) - CLOCK_SLACK_MS) verdict = 'downEarly';
  }
  if (!own && from) {
    const turn = rules.turnSeconds * 1000;
    const expiry = !a ? from.now + turn + rules.timeBankSeconds * 1000 : a.owes ? Math.max(track.bound.get(a) ?? Number.NEGATIVE_INFINITY, claimed) : from.now + turn + (track.bank.get(a) ?? 0);
    const floor = offsetFloor(j.clockBase, from.era, a ? play : null, a ? a.tc : -1, anchors, b);
    if (Number.isFinite(expiry)) {
      // The moment `expiry` on the host's clock is no earlier than `expiry + floor` on this one.
      if (floor !== null && b.at < expiry + floor - CLOCK_SLACK_MS) verdict = 'downEarly';
      // And the host's own stamp may not say it moved before then.
      else if (a && (a.era ?? 0) === (b.era ?? 0) && typeof b.now === 'number' && b.now < expiry - CLOCK_SLACK_MS) verdict = 'downEarly';
    }
  }
  j.gapVerdicts.push({ at: startAt, ok: verdict === 'down' });
  if (j.gapVerdicts.length > 8) j.gapVerdicts.shift();
  return verdict;
}

/**
 * Whether the table was entitled to the move the log has it making for this seat at turn `n`.
 *
 * First, whether this device was shown the move in good time. An honest host sends every turn's
 * state to every seat it has a link to, so when the last frame before the move (`a`) and the first
 * after it came over one link, `a` must be the state of turn `n` and show the seat owing the move:
 * a state skipped on a link that stayed open was held back (`held`). Then the run of states that
 * showed the seat the move since its previous move (`seatRun`) is judged by its first state, `r0`:
 * - on a link that had already brought this device a state, `r0` must give the whole turn clock by
 *   its own deadline and stamp (`armedLate`; a state with no stamp gives none): `lateTurn` when not,
 *   unless the move was early anyway (a state this run of the app saw: one restored from a saved
 *   record, whose stamp or deadline storage may have changed, is judged as shown late, `seenHere`);
 * - over a live link (`SeenState.live`), `r0` may not be more than `LATE_MS` later than the link
 *   watch's reference allowed when it arrived (`lateWatch`, against `SeenState.wref`: the least arrival
 *   offset of the frames of the last `WATCH_WINDOW_MS`, never below the scope's own, `ref`): `held`
 *   when it is, since the watch drops a link long before an honest frame on it is that late by its
 *   reference (`heldLive`: a frame this run of the app saw; a restored one is judged by the next rule);
 * - more than `LATE_MS` later than the least arrival offset of its scope allows (`lateRef`), on any
 *   link (on a live one, a delay that rose and stayed up long enough for `wref` to take it in, so late
 *   against `lagRef` but not against the watch: judged late here, not held), later than the fixed
 *   points of its scope allow (`lateAnchor`, which a slow uplink can also cause), with no stamp on a new
 *   link (`unstamped`), or first shown on a new link (one that had brought no earlier state) or on one
 *   not yet working, with less than a whole clock (less `LATE_MS`) to go before the table moved: the
 *   stamp on `r0` is not believed to start the seat's clock, and the time before it is judged as time
 *   without a link, from the last stamped frame before the run that was not late. That gives
 *   `downLate` (the table played for the seat, and it was shown its turn late: amber, with `lateShown`)
 *   or `down`, or `downEarly` when a whole clock cannot have run out since that frame.
 * In a hand in which the table answered this device's pings (`pong`, `PongClock`: every pong is a fixed
 * point), late means later than its limit (`lateLimitMs`) by `lateBy` instead of the two `LATE_MS`
 * measures, for `r0` and for the last timely frame alike, and a state first shown on a new link must
 * leave the whole clock less that limit, not less `LATE_MS`. A frame no pong fixed point bounds is
 * measured as before.
 * Otherwise the move is judged by the clock (`judgeFrom`).
 */
export function judgeTableMove(j: MoveJudge, play: PlayRecord, n: number, end: SeenState | null, rules: RuleSet, anchors: ClockAnchor[], track: ClockTrack, gaps: Set<number>, prevMove = -1, scope: LateScope | null = null, pong: PongClock | null = null): 'ok' | 'early' | 'downEarly' | 'down' | 'downLate' | 'unanchored' | 'across' | 'held' | 'lateTurn' {
  // In a hand with pong fixed points (`pong`): late is later than its limit by `lateBy`; a frame they do
  // not bound is late when the table had left the pings of its scope unanswered for longer than that limit
  // (`unanswered`), and is otherwise measured as in a hand without them.
  const stale = (f: SeenState): boolean => {
    const x = pong ? lateBy(f, pong.points, pong.scope) : null;
    if (x !== null) return x > (pong as PongClock).limit;
    return (pong !== null && unanswered(f, play.pingedFrom, pong.limit, pong.scope)) || lateRef(f) > LATE_MS || lateAnchor(f, anchors, scope) > LATE_MS;
  };
  const limit = pong ? pong.limit : null;
  let a: SeenState | null = null;
  let b: SeenState | null = null;
  for (const f of play.seen) {
    if (f.tc <= n) a = f;
    else if (!b) b = f;
  }
  if (!b) b = end;
  if (!b) return 'ok';
  // Over one link the state the table moved from must have come, and shown this seat the move.
  if (a && a.epoch === b.epoch && (a.tc !== n || !a.owes)) return 'held';
  // `from`: where the time without a timely view of the table began (null: before the hand's first
  // frame); undefined when the run's first state was believed.
  let from: SeenState | null | undefined;
  let byLate = false;
  let armed = false;
  if (a && a.owes) {
    const { run, i0 } = seatRun(play, n, prevMove);
    const r0 = run[0];
    if (r0) {
      const here = seenHere(r0, scope ? scope.run : null);
      armed = here && armedLate(r0, rules);
      // Over a link the watch was keeping, no honest frame is that late by its reference: the host held it.
      if (heldLive(r0, scope ? scope.run : null)) return 'held';
      // A restored state that did not give the whole turn clock is judged as shown late instead (`seenHere`).
      const late = stale(r0) || unstamped(r0) || (!here && armedLate(r0, rules));
      const prev = i0 > 0 ? play.seen[i0 - 1] : null;
      const whole = rules.turnSeconds * 1000 + ((prev ? track.bank.get(prev) : null) ?? rules.timeBankSeconds * 1000);
      // Shown too late for its stamp to be believed, or first shown over a new link, or one not yet
      // working, with less than a whole clock (less `limit` in a hand with pong fixed points, else less
      // LATE_MS) left by this device's clock: the time before it is judged as time without a link, from
      // the last timely frame before it. The state itself says whether its link was new (`onLink`): what
      // came over the link before it (a pong, a clock frame) cannot vouch for it.
      if (late || ((r0.working === false || r0.onLink === false) && b.at - (r0.atLo ?? r0.at) < whole - (limit ?? LATE_MS))) {
        byLate = late;
        from = null;
        for (let k = i0 - 1; k >= 0; k--) {
          const f = play.seen[k];
          if (!unstamped(f) && !stale(f)) {
            from = f;
            break;
          }
        }
      }
    }
  }
  const v = judgeFrom(j, play, n, rules, anchors, track, gaps, a, b, false);
  if (v === 'early' || v === 'downEarly') return v;
  if (armed) return 'lateTurn';
  if (from === undefined) return v;
  if (from === null && !play.before) return byLate ? 'downLate' : 'down';
  const g = judgeFrom(j, play, n, rules, anchors, track, gaps, from, b, true);
  return g === 'downEarly' ? 'downEarly' : byLate ? 'downLate' : 'down';
}

/**
 * Follow this seat's clock through the frames of a hand. For each frame: the earliest moment, on
 * the host's clock, at which an honest table could time the seat out of the move it owes there
 * (the rules' turn clock from the frame in which the seat came to owe the move, plus the time
 * bank it had then), and the bank itself. The bank starts each hand at the rules' value and
 * shrinks only by the time the seat's earlier moves took past the turn clock.
 *
 * Across a lost link this client cannot see what the seat spent, but it knows how long it was
 * gone: the first frame of the new link may not state a bank lower than the one tracked less
 * that time (`bankTaken`), and a move owed in that frame cannot have been on the clock for
 * longer than that either. How long it was gone is measured in the run of the app the new link
 * came in; where that run has nothing to measure by yet (the app restarted, or the table was
 * resumed from Home, and the seat has not moved since), it is measured by what the earlier runs
 * measured, which the phone's clock being set in between can make wrong, so a bank lower than
 * that allows makes the hand amber (`bankAcross`), as does one that only that measure calls
 * taken. The bound never moves back within a hand (an honest table's never does), except where
 * the host says it restarted and its clock may have started afresh.
 */
export function clockTrack(clockBase: ClockBase, rec: CeremonyRecord | null, play: PlayRecord, rules: RuleSet, anchors: ClockAnchor[]): ClockTrack {
  const turn = rules.turnSeconds * 1000;
  const fullBank = rules.timeBankSeconds * 1000;
  // The host rounds the bank to whole seconds.
  const stated = (f: SeenState) => Math.min(fullBank, Math.max(0, f.timeBank * 1000 - 500));
  // The first frame is the deal itself only if this client watched the deal over the same unbroken link.
  const fromDeal = rec !== null && rec.attempts.length > 0 && !rec.linkLost;
  const out: ClockTrack = { bound: new Map(), bank: new Map(), bankTaken: [], bankAcross: [] };
  let bound = Number.NEGATIVE_INFINITY;
  let bank: number | null = null;
  /** The frame in which the seat came to owe its current move; `known` when its clock started with that frame. */
  let run: { start: SeenState; known: boolean } | null = null;
  let prev: SeenState | null = null;
  for (const f of play.seen) {
    const fresh = prev === null || prev.epoch !== f.epoch || (prev.era ?? 0) !== (f.era ?? 0);
    if (fresh) {
      // A new link: a move owed in its first frame may have been on the clock for a while already.
      const deal = prev === null && fromDeal && f.tc === 0;
      // The last frame before this link, the bank the seat had then, and the stamp from which a
      // whole clock had to run before the seat could be out of time for a move it owes now.
      let last: GapStart | null = null;
      let had: number | null = null;
      let whole: number | null = null;
      if (prev) {
        if (typeof prev.now === 'number') last = { at: prev.at, now: prev.now, epoch: prev.epoch, era: prev.era ?? 0 };
        had = bank;
        const began: SeenState | null = run ? (run.known ? run.start : null) : prev;
        whole = began && typeof began.now === 'number' ? began.now : null;
        // A move pending in that frame has taken from the bank whatever it ran over the turn clock;
        // one whose start this client did not see may have taken any amount.
        if (run && !run.known) had = null;
        else if (had !== null && run && last && whole !== null) had = Math.max(0, had - Math.max(0, last.now - whole - turn));
        if ((prev.era ?? 0) !== (f.era ?? 0)) bound = Number.NEGATIVE_INFINITY;
      } else if (!deal && play.before) {
        // The hand was dealt while this device was away, and every deal starts with a full bank.
        last = play.before;
        had = fullBank;
        whole = play.before.now;
        if (play.before.era !== (f.era ?? 0)) bound = Number.NEGATIVE_INFINITY;
      }
      const floor = last ? offsetFloor(clockBase, last.era, prev ? play : null, prev ? prev.tc : -1, anchors, f) : null;
      // What every run of the app measured, as if this device's clock had not been set in between: a new
      // run has no floor of its own until it has a fixed point, and the bank is checked against this then.
      const across = last ? offsetFloor(clockBase, last.era, prev ? play : null, prev ? prev.tc : -1, anchors, null) : null;
      run = f.owes ? { start: f, known: deal && typeof f.now === 'number' } : null;
      bank = deal ? fullBank : f.owes ? null : stated(f);
      if (run?.known) bound = Math.max(bound, (f.now as number) + turn + fullBank);
      if (last && had !== null) {
        // The longest this device can have been without a frame, on the host's side, by floor `x`.
        const taken = (x: number) => f.timeBank * 1000 < (had as number) - Math.max(0, f.at - (last.now + x)) - CLOCK_SLACK_MS;
        if (floor !== null && taken(floor)) out.bankTaken.push(f.tc);
        else if (across !== null && taken(across)) out.bankAcross.push(f.tc);
      }
      if (last && floor !== null && f.owes && whole !== null && typeof f.now === 'number') bound = Math.max(bound, f.now + turn + (had ?? 0) - Math.max(0, f.at - (whole + floor)));
    } else if (f.owes && !run) {
      run = { start: f, known: typeof f.now === 'number' };
      if (run.known) bound = Math.max(bound, (f.now as number) + turn + (bank ?? 0));
    } else if (!f.owes && run) {
      const began = run.start.now;
      if (run.known && bank !== null && typeof f.now === 'number' && typeof began === 'number') bank = Math.max(0, bank - Math.max(0, f.now - began - turn));
      else bank = stated(f);
      run = null;
    } else if (!f.owes && bank === null) bank = stated(f);
    out.bound.set(f, bound);
    out.bank.set(f, bank);
    prev = f;
  }
  return out;
}

/** Whether `action` is a legal move for `seat` in `s`; false for anything malformed. */
export function legalFor(s: GameState, seat: number, action: Action): boolean {
  try {
    return isLegal(s, seat, action);
  } catch {
    return false;
  }
}

export function isBotSkill(x: unknown): x is BotSkill {
  return typeof x === 'string' && Object.prototype.hasOwnProperty.call(BOT_SKILLS, x);
}

/**
 * What the table plays for a seat, by the rule every host publishes (`TableHost.timeoutAction` and
 * `runBots`). `timeout`: a human seat whose clock ran out, or that is away after its link dropped,
 * takes a win when offered, passes any other claim on another seat's discard, and otherwise plays
 * as a bot of at least Club strength with the seed `timeout:<seat>`. `bot`: a bot seat, or a seat
 * whose player left on purpose, plays as a bot of the table's strength with the seed
 * `<matchId>:bot<seat>`. Null when the rule gives nothing (no legal move).
 */
export function tableRule(s: GameState, seat: number, rule: 'timeout' | 'bot', skill: BotSkill, matchId: string): Action | null {
  try {
    if (rule === 'timeout') {
      if (s.phase === 'claim') {
        const offered = legalActions(s, seat);
        if (offered.some((a) => a.type === 'hu')) return { type: 'hu' };
        if (offered.some((a) => a.type === 'pass')) return { type: 'pass' };
      }
      return chooseAction(s, seat, { seed: `timeout:${seat}`, skill: skill === 'beginner' ? 'club' : skill }) ?? { type: 'pass' };
    }
    return chooseAction(s, seat, { seed: `${matchId}:bot${seat}`, skill });
  } catch {
    return null;
  }
}

/** sameAction that never throws on a malformed log entry. */
export function sameActionSafe(a: Action, b: unknown, s: GameState, seat: number): boolean {
  if (!isObject(b) || typeof b.type !== 'string') return false;
  try {
    return sameAction(a, b as unknown as Action, s, seat);
  } catch {
    return false;
  }
}

