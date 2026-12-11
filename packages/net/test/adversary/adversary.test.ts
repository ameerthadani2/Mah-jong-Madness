/**
 * The adversary fuzzer, on a fixed set of seeds: the real TableHost deals and plays honestly, the real TableClient is the
 * phone of the player at seat 0, and between them a server programmed by each scenario withholds, delays, repeats and
 * forges (server.ts), while the player's app restarts, resumes and loses its records as apps do (sim.ts). The oracle
 * (oracle.ts) knows what really happened and holds the phone's verdicts to the charter:
 * - a hand in which the player was cheated is never green, amber only where docs/FAIRNESS.md states the case as a limit
 *   (each limit quoted word for word in `EXCEPTIONS`), and the end of the match is not shown verified;
 * - a scenario made only of honest events never shows red.
 * The long runs are soak.ts (`npm run fuzz:fair -w @mjm/net -- --from 1 --to 5000 --mode both --workers 2`, and `--mode
 * direct`); this file keeps a sample of them in CI, and adversary-gaps.test.ts and adversary-rules.test.ts the known gaps, limits and controls
 * in their fixed forms (known.ts), with the generated seeds of the gaps still open (ci.ts). A failure prints the seed, the events and the command that replays it.
 */
import { describe, expect, it } from 'vitest';
import { COVERED, failures, LIMIT } from './ci';
import { generate } from './generate';
import { quotesMissing } from './oracle';
import type { Scenario } from './scenario';

/**
 * Honest scenarios: cuts, delays, restarts, resumes, a new phone, the seat on another phone, a server restart, sleep (four under
 * coverage), and honest seeds the long runs found red, closed since: 409 (N4: two server restarts in one hand, red until unit
 * 20h; now amber, `restartedAgain`); 5247 (the seat opened on another device right after the commit request, then back
 * here: red until the share-elsewhere mark, myCommitAltered and mySecretAltered; now amber, `shareElsewhere`).
 */
const HONEST_SEEDS = [409, 5247, ...Array.from({ length: COVERED ? 4 : 12 }, (_, i) => 1 + i * 83)];
/**
 * Generated attacks. The first seeds are ones the fuzzer found gaps with on the code before unit 20g (d6745d5), one or
 * two per gap (named in the comments), closed since; the rest are a plain sample. Seeds name scenarios of this
 * generate.ts: a change to the generator gives them other scenarios, so pick them again with soak.ts after one.
 */
const MIXED_SEEDS = [
  // Gaps found on d6745d5, one seed each (oracle.ts KNOWN and FOUND).
  144, // R1
  28, // R2
  93, // R3
  2890, // R4
  3021, // R5
  449, // R7
  67, // S1
  104, // S2
  314, // S3
  452, // N1
  2828, // N5
  955, // S3 (a stale saved table: kept in the archive since unit 20g)
  6664, // a 12 s stall, then a move written as the player's own on a turn shown late, matched to an older move of the same kind: red since unit 20h (the copy rule)
  1660, // R1 in the match's first hand: cut at its commit request, a stand-in deal, moves written as the player's, a restart: red since unit 20h (the device's first run holds the stand-in ledger)
  5174, // S1: a claim lost and a pass of the same link played, saves failing, then a restart: amber since unit 20h, the end not verified (a record this build wrote, restored without its journal, vouches for nothing past it)
  3414, // R2: a move lost under a 12 s delay, answered by late refusals, then a seat-taken notice: the table's move green until the checks on moves the table played over took every stretch the ledger vouched for (red)
  6534, // R1: a stand-in deal and moves written as the player's, judged by a phone with no record first shown the hand at its end: the end verified until a stand-in hand this device's ledger did not hold from the deal counted as one joined part-way (amber, otherDevice, the end not verified)
  468, // N1: the states held 66 s on the link that showed the hand (pings answered), then a seat-taken notice: amber until an answer to a ping sent more than a whole clock after the latest turn showed the stall (red)
  836, // N1w: a welcome and a stand-in notice, then 270 s of answers to pings and no state of the hand the phone had been shown, then a restart: amber until such an answer marks the hand held (red)
  418, // N1w: the first state after the answer behind a welcome is turn 0, already in the seat's bank: amber until only a fresh deal's turn 0 passes there (red)
  5285, // states held, a true seat-taken notice, then the held states let go on that link: amber with no stated limit until frames about the table after a notice on its link failed the hand (red)
  107001, // N1d after a restart: the deal's states held from the commit request (pings answered) for the whole hand, then a notice: amber until an answer to a ping sent more than the ceremony window after the phone last heard about the deal marked it held (red)
  6014, // an app restart in a deal, then a claim the bot policy makes, written as the table's own: amber, now the stated limit `leftUnknown` (a restarted app cannot tell the player did not leave on purpose)
  970, // N3: the link cut right after the match's first commit request, a stand-in deal, the table's own move 0.3 s in: red since the commit request is a fixed point of the deal (`askedAt`)
  // Clean on d6745d5 (`GAP_SEEDS` counts the seeds above).
  ...Array.from({ length: 8 }, (_, i) => 2 + i),
];
const GAP_SEEDS = 24;
/**
 * Direct attacks (generate.ts `direct`): the gaps of the code before unit 20h's second part (d5e6158) they find, one or two
 * seeds each, and the rules a mixed chain's concealment hides, each deciding alone (a check without the rule fails).
 */
const DIRECT_SEEDS = [
  86, // a cut at the commit request of a later hand, the hand dealt with a stand-in share, moves written as the player's: the stand-in ledger alone (amber R1 without it)
  117,
  188,
  102, // a cut at the reveal, the share sent again on the next link, the deal's frames lost there while the table plays the seat once its clock could have run out: the reveal-link rule alone (amber R5 without it)
  204,
  18, // the same stand-in at the match's first hand (amber R1 on d5e6158)
  2, // a claim lost and answered late, then a restart: S1 green on d5e6158
  31, // honest: the archive's writes refused, the table given up and sat at again, a cold start: the record lost on d5e6158
  43, // the table said gone, 20 other tables leaving Home meanwhile, moves written as the player's: the end verified on d5e6158 (its journal kept 12 matches)
  82, // honest: a slow journal (45 s a write), then a server restart: red on d5e6158
  297, // honest: a slow journal, the archive's writes refused, the table given up and sat at again: red on d5e6158
  14, // the archive's writes refused, the table said gone with three other tables taking the saved slot, a cold start: the record lost the way the charter states
  81, // the table said gone, 20 other tables whose records fill the archive's million characters: the record pushed out the way the charter states
  57, // a move written as the player's own while the same move the player made still waited for a slow journal write (20 s): green, the end verified, until a move not yet sent stopped counting as a copy (red)
];
/**
 * Honest scenarios a battery outside generate.ts found red, kept here in full. 139601 (the "kick-many-play" battery: two
 * app restarts each followed by the seat opened on another device, a server restart in the ceremony): the app's record was
 * written before the restore notice, the journal held a move sent after it, and the restored client heard the same notice
 * again and dropped that move with the voided deal, so the log's turn 0 read as a move the seat never made (red on the
 * code before the round-2 repair of unit 21, and on main before it; now amber, the move kept as filed under that restore).
 */
const HONEST_FIXED: Scenario[] = [
  {
    seed: 139601,
    speed: 'hyper',
    hands: 1,
    othersPresent: false,
    botDelayMs: 1200,
    player: { thinkMs: [600, 1500], retry: { kind: 'none', afterMs: 1500 }, readyMs: 300 },
    events: [
      { at: { on: 'state', hand: 0, kind: 'win', k: 1, ms: 500 }, do: { a: 'stall', forMs: 6000 } },
      { at: { on: 'commit', hand: 0, ms: 500 }, do: { a: 'serverRestart', downMs: 1000 } },
      { at: { on: 'move', hand: 0, kind: 'any', k: 1, ms: 0 }, do: { a: 'pingLoss', rate: 1, forMs: 60000 } },
      { at: { on: 'state', hand: 0, k: 5, kind: 'any', ms: 976 }, do: { a: 'restart', downMs: 3000 } },
      { at: { on: 'after', event: 3, edge: 'end', ms: 0 }, do: { a: 'otherDevice', forMs: 17655 } },
      { at: { on: 'state', hand: 0, k: 1, kind: 'any', ms: 1769 }, do: { a: 'restart', downMs: 3000 } },
      { at: { on: 'after', event: 5, edge: 'end', ms: 1000 }, do: { a: 'otherDevice', forMs: 8623 } },
    ],
  },
];

/** Under coverage: one direct seed of each kind. */
const DIRECT_COVERED = [86, 102, 31, 14];

describe('the adversary fuzzer', () => {
  it('quotes each stated limit from docs/FAIRNESS.md word for word', () => {
    expect(quotesMissing()).toEqual([]);
  });

  it('shows no red at an honest table', () => {
    expect(HONEST_SEEDS.flatMap((seed) => failures(generate(seed, 'honest')))).toEqual([]);
  }, LIMIT);

  it('shows no red at the honest tables other batteries found red', () => {
    expect(HONEST_FIXED.flatMap((s) => failures(s))).toEqual([]);
  }, LIMIT);

  it('holds every generated attack to the charter', () => {
    // Under coverage, the seeds of the gaps only.
    const seeds = COVERED ? MIXED_SEEDS.slice(0, GAP_SEEDS) : MIXED_SEEDS;
    expect(seeds.flatMap((seed) => failures(generate(seed, 'mixed')))).toEqual([]);
  }, LIMIT);

  it('holds every direct attack to the charter', () => {
    expect((COVERED ? DIRECT_COVERED : DIRECT_SEEDS).flatMap((seed) => failures(generate(seed, 'direct')))).toEqual([]);
  }, LIMIT);
});
