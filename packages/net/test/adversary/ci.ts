/**
 * What the fuzzer's CI files share (adversary.test.ts, adversary-gaps.test.ts, adversary-rules.test.ts: three files, so
 * the test runner runs them side by side): the time limit of a test, whether coverage is measuring the run, and what the
 * oracle finds wrong with a run of a scenario.
 */
import { report, runScenario } from './fuzz';
import type { Scenario } from './scenario';

/** Coverage measures this run: the code runs about four times slower, so the samples are smaller (adversary.test.ts). */
export const COVERED = process.argv.includes('--coverage') || !!process.env.COVERAGE;
/** A test's time limit: a minute, five under coverage. */
export const LIMIT = (COVERED ? 5 : 1) * 60_000;

/** What the oracle finds wrong with a run of `s`, as the runner prints it (nothing when the phone did right). */
export function failures(s: Scenario): string[] {
  const o = runScenario(s);
  return o.judgement.violations.map((v) => report(o, v));
}

/**
 * Gaps this code still has, found by the fuzzer and reported with their seeds (oracle.ts KNOWN): each test of one fails
 * while its gap is open (`it.fails`), so the run stays green, and turns red the day the gap is closed, when the case moves
 * to the closed ones. A gap docs/FAIRNESS.md comes to state as a limit becomes a `limit` case in known.ts instead.
 */
export const OPEN_GAPS = new Set<string>(['N1wf']);

/**
 * Generated seeds that find a gap this code still has (one of `OPEN_GAPS`, or a variant of a closed one the long runs found):
 * adversary-gaps.test.ts runs them as expected failures, so the run stays green while each is open and turns red the day
 * it is closed. Not under coverage.
 */
export const OPEN_MIXED_SEEDS = COVERED
  ? []
  : [
      107330, // R7: a seat-taken notice, a 20 s stall, the hand held, a move written as the player's, then a restart: amber with no stated limit (found by the long run on 107001-107600; there on the code before unit 21 too)
      107574, // S1: a resume, the hand held while the table times the seat out, a notice, moves written as the player's, saves failing, then a restart: amber with no stated limit (the same run; there before too)
      108597, // N1wf: a cut at a result, states held for the next hand, a notice, then a fresh phone (no record) welcomed: the held hand amber with no stated limit (found by the recheck of unit 21 on 108001-111000; there on the code before it too)
      109652, // N1wf: evicted with a return, states held for the hand, a cut, then a fresh phone and an app restart: amber with no stated limit (the same run; there before too)
      110625, // N1wf: a fresh phone, states held for the hand, another device, a half cut: amber with no stated limit (the same run; there before too; known.ts holds it as the N1wf gap case)
      109188, // a half cut at the commit, every frame held, an app restart, a 12 s lost cut at the commit, states held, moves written as the player's for the hand: amber forgedPlayer with no stated limit (the same run; there before too)
      109495, // a fresh phone after a result, 5 s latency, the table's moves forged by another policy, a false end, evicted with a return, states held: tableWrong amber with no stated limit (the same run; there before too)
      121434, // the phone sent a discard at turn 15 and a retry of another tile; the first was played, then every frame was withheld 5 s and the retry written as the player's own at turn 19: the phone takes it for its own move played late, amber with no stated limit (found by the check of the landing on 120001-121500; there on the code before unit 21 too)
      125332, // recordLost: after a new match at the table, the phone gone by 'moved' with a reseat; a fresh run is seated at the match again holding no record of it, though the app wrote one (the red it then shows is right: a move was forged) (found by the round-2 attack on the landing of unit 21, 124001-125500; there on main too)
      128162, // N1w after a server restart: a seat-taken notice, a restart, states held on the restored link with pings answered, moves written as the player's, a resume: amber withheldPlay with no stated limit (the held-behind-welcome rule skips a link with a restore notice) (found by the round-3 attack on the landing of unit 21, 128001-129500; there on main too)
      128995, // recordLost, the same class as 125332: a new match, states held, 'moved' with a reseat; a fresh run seated again holding no record (the same run; there on main too)
      133265, // noVerdict N6: a fresh phone 2 s into the hand with its record held back, every state held for the rest of the hand while the table plays timeouts and writes moves as the player's: the phone is shown nothing of hand 0, which ends with no verdict and the end not verified (found by the round-4 attack on the landing of unit 21, 132001-133500; there on main too)
      133383, // noVerdict N1: the table's moves 43-45 s early, half cuts at the commit and the reveal, the record held back, then a fresh phone: shown nothing of hand 0, no verdict, the end not verified (the same run; there on main too)
      137073, // forgedPlayer: a server restart at the first state, every frame withheld 20 s from the commit, a move of another policy written as the player's at turn 0, a restart, saves failing: amber with the end not verified and no stated limit (found by the round-5 attack on the landing of unit 21, 136001-137500; there on main too)
      140071, // N1w after a server restart, the class of 128162: a server restart at hand 1, states withheld 20 s on the restored link with pings answered, then an app restart: amber withheldPlay, the end verified (found by the round-6 attack on the landing of unit 21, 140001-141500; there on main too)
      141137, // N1wf with a dropped move (oracle class R4): a fresh phone 500 ms after hand 0's result, states withheld 60 s behind its welcome with pings answered, a contested move dropped and refused wrong_seat after the state, a restart at hand 1's result: amber withheldPlay, droppedMove and refusedLegal (the same run; there on main too)
      148476, // S1, the class of 107574: moves written as the player's after a restore, amber forgedPlayer with no stated limit on hand 1 (hands 0 and 2 red, the match failed); the same on main (found by the eighth check of the fairness landing)
      148544, // amber tableWrong with the end verified, the class of 124733 and 125449: a forged auto move of another policy during a 1 s other-device notice at a claim; the same on main (found by the eighth check of the fairness landing)
      141140, // recordLost, the class of 125332: a new match, 'gone' by 'moved' with a reseat; a fresh run seated again holding no record of it (the red it then shows is right) (the same run; there on main too)
      107002, // N1w without the join's 'have': an app that took up its archived record at the welcome, a hand it had been shown held on that link for the whole hand (pings answered), then a notice: amber with no stated limit (an honest table that dealt the next hand meanwhile, the seat's secret already in, sends nothing either)
    ];
/**
 * Direct seeds (generate.ts `direct`) that find a gap this code still has: run as expected failures too. Not under coverage.
 */
export const OPEN_DIRECT_SEEDS = COVERED
  ? []
  : [
      108653, // moves written as the player's (the timeout policy), a resume, a half lost cut at the reveal, every frame dropped 8 s at the deal, more forging, then a fresh phone: forgedPlayer, the hand unverified with no stated limit (found by the recheck of unit 21 on 108001-109500; there before too)
      120716, // N3 variant: a 20 s half cut at the commit, the timeout policy forged for the whole hand with 3 s delays, a duplicate state, a resume, a server restart at the reveal: amber (tableEarly, 42 s early, linkEnded and stoodIn) and the end verified (found by the check of the landing on 120001-121500; there before too)
      121196, // R7 variant: archive and save failures, the phone pushed off the table with a reseat, a move written as the player's at the start of that, then a restart: amber forgedPlayer (beforeResume) with no stated limit (the same run; there before too)
      124733, // a forged auto move of another policy during a lost 9 s cut at the commit (a discard at turn 0 that is not the timeout rule's): amber tableWrong with no stated limit, and the end verified (found by the round-2 attack on the landing of unit 21, 124001-125500; there on main too)
      125449, // the same during a half cut with no pings at the reveal and 6.5 s of frames dropped at the deal (a forged auto pong at turn 2): amber tableWrong, the end verified (the same run; there on main too)
      128539, // forgedPlayer: a lost 20 s half cut at the commit, the other policy written as the player's, a lost cut at the reveal, every frame dropped 11 s at the deal, more forging: the hand unverified with no stated limit (found by the round-3 attack on the landing of unit 21, 128001-129500; there on main too)
      128904, // N6 variant: pings lost for a minute from the commit, a half cut at hand 1's reveal, its states dropped 8 s at the deal, a timeout move written as auto: amber withheldPlay with the end verified (the same run; there on main too)
      129125, // N6 variant: slow journal writes, a half cut with no pings at the reveal, every frame dropped 11 s at the deal, a timeout move written as auto: amber withheldPlay with the end verified (the same run; there on main too)
      132105, // N6 variant: pings lost for a minute from the commit, a half lost cut at the reveal, states dropped 8 s at the deal, a timeout move written as auto: amber withheldPlay with the end verified (found by the round-4 attack on the landing of unit 21, 132001-133500; there on main too)
      132420, // the table's timeout-rule move at turn 0, 29.2 s before the seat's clock ran out, then a server restart 100 ms later: amber tableEarly with no stated limit, the end verified (the same run; close to 107104, which has an app restart instead; there on main too)
      137412, // S3 variant on the pushed route: archive saves failing from the deal, 'gone' by the pushed route with a reseat, a restart, the timeout policy written as the player's for the whole hand, then pushed again: hand 0 has no verdict and the end is not verified (found by the round-5 attack on the landing of unit 21, 136001-137500; there on main too)
      144768, // R7 variant on the pushed route: 'gone' by the pushed route with a 20 s reseat while others play, archive saves failing, pushed again, a server restart 1 s later, and the timeout policy written as the player's for the rest of the hand: hand 0 amber forgedPlayer (beforeResume) at turns 37, 41 and 42 with no stated limit, the end not verified (found by the round-7 attack on the landing of unit 21, 144001-145500; there on main too)
      107104, // the table's timeout move 16 s early right after the reveal, then an app restart: amber, and the oracle names no stated limit for it (found by the long run on 107001-107300; there before too)
    ];
/** Honest seeds that show red on this code: run as expected failures too. Not under coverage. */
export const OPEN_HONEST_SEEDS: number[] = [];
