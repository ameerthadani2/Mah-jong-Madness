/**
 * Headless simulation.
 *
 *   tsx scripts/simulate.ts [matches]
 *       Four Club bots play N full matches; prints win rates, average 台 and draw frequency, and
 *       asserts tile conservation every step.
 *
 *   tsx scripts/simulate.ts --ladder <skill> <n> [--seed <prefix>] [--matches] [--vs <skill>]
 *       One bot of <skill> (rotating seats) against three <vs> bots (Club by default). Prints, for
 *       the test seat and for the others: win %, points per hand, deal-in %, average 台 per win and
 *       how many wins were flushes (混一色 / 清一色), plus illegal moves and the average decision
 *       time of the test skill.
 *       Each seed is also played with <vs> in the test seat (common random numbers), and the paired
 *       difference is printed with its standard error and a 95% interval.
 *       --seed     seed prefix (default `ladder`). Tune on one prefix and report on another, so the
 *                  reported numbers are out of sample.
 *       --matches  <n> counts full matches (16 dealer rotations, streaks and prevailing winds included)
 *                  instead of first hands of fresh matches; the paired difference is per match, also
 *                  shown per hand.
 *       --base     who sits in the test seat of the twin game (default <vs>): `--base pro-previous` with <vs>
 *                  club compares Pro with the previous Pro at the same Club tables.
 *       --rules    a rule preset (`RULE_PRESETS` id, e.g. `big` for 底300/台100); default rules otherwise.
 *       --dump     a file to write the paired differences to, one hand a line.
 *       Research only: <skill>, <vs> and <base> may also be `pro-previous`, Pro with one value for the whole hand
 *       even once it is ready (`BOT_WEIGHTS.proReadyValue` 0 for that seat's decisions): Pro as it was before each
 *       ready wait was valued on its own. It is no player-facing tier. The registered comparison
 *       (docs/ARCHITECTURE.md, holdout-r12) is `--ladder pro 8000 --seed holdout-r12-a --base pro-previous`.
 *
 *   tsx scripts/simulate.ts --ligu <n> [--seed <prefix>] [--tai <liguTai>]
 *       嚦咕嚦咕 at a table that plays it: for each tier, <n> paired hands (test seat `hand % 4`, three
 *       Club bots that know the hand around it) with the test seat knowing 嚦咕嚦咕 and then blind to it
 *       (`BOT_WEIGHTS.ligu` 0 for that seat only). Prints the paired difference in points a hand with its
 *       standard error, 嚦咕嚦咕 wins per 1,000 hands with and without the blind seat, and illegal moves.
 *       Default seed prefix `ligu`, default `liguTai` 4; `--tiers club,pro` plays only those tiers.
 *
 *   tsx scripts/simulate.ts --variants <n> [--seed <prefix>] [--straight <straightTai>] [--triple <tripleChowTai>]
 *       一條龍 and 三色同順 at a table that scores them: for each tier, <n> hands (test seat `hand % 4`, three Club
 *       bots), played with both options on and again on the same seeds with both off. Prints the hands whose moves
 *       differ (the bots do not aim for either pattern, so none should), the hands whose scores differ, the wins
 *       scored with each pattern, 台 per win both ways, and illegal moves. Default seed prefix `variants`, default
 *       `straightTai` 3 and `tripleChowTai` 2. Each takes 0 to 16 (`RULE_LIMITS`), so 0 measures the other pattern
 *       alone; at least one must be above 0. `--tiers club,pro` plays only those tiers.
 *
 *   tsx scripts/simulate.ts --gate
 *       The CI strength gate, on GATE_HANDS fixed seeds (prefix `gate`) with the per-hand reference
 *       stored in test/fixtures/bot-gate.json. Each seed is played three times with three Club bots
 *       around a rotating test seat: Pro in the seat, Club in the seat, and Pro without its deal-in
 *       terms in the seat. The same seeds give the same scores on every run, so the gate
 *       compares hand by hand and fails (exit 1) when
 *         - any hand scores differently from the reference in either series: the bots play
 *           differently, which is only allowed on purpose (measure on held-out seeds first, then
 *           record again with --record; GATE_CHANGE_ADVICE in test/helpers/gate.ts);
 *         - Pro minus Club, or Pro minus Pro-without-the-terms, is more than GATE_MAX_DROP (1 point
 *           a hand) below its reference;
 *         - Pro is behind Club at 95%;
 *         - the terms cost points at 95%, or change no hand at all.
 *       It also prints what the terms are worth in results. That they show no measurable gain is
 *       reported, not failed (rules and reasons: test/helpers/gate.ts).
 *       `--record` stores the current result as the new reference.
 *
 *   tsx scripts/simulate.ts --record-reference
 *       Records the Pro decision reference that test/bots.test.ts replays (test/fixtures/pro-reference.json).
 *
 *   tsx scripts/simulate.ts --record-pins
 *       Records the decisions test/ligu_bots.test.ts pins at tables that do not play 嚦咕嚦咕
 *       (test/fixtures/ligu-off-decisions.json, test/helpers/pin.ts), and refuses if a Beginner or Club
 *       move differs from the stored one: only Pro's moves and the coach's hints may be recorded again.
 *
 *   tsx scripts/simulate.ts --behaviour <n> [--seed <prefix>]
 *       How a skill plays, for the numbers the app's texts quote: <n> paired hands (default seed prefix
 *       `behaviour`), the test seat `hand % 4` with Pro and then with Club against three Club bots. For each:
 *       wins, deal-ins and points a hand; deal-ins by the hand's distance from ready before the discard
 *       (ready after it, one, two or more); and discards that step back from the nearest distance (a fold).
 *
 *   tsx scripts/simulate.ts --review <n> [--seed <prefix>]
 *       What the hand review says of Club bots' moves, for the counts docs/ARCHITECTURE.md quotes: <n> hands of
 *       four Club bots (default seed prefix `review`), every seat reviewed as a player would review it. Grades,
 *       the discard lines by key, and for each "less safe" line the gap in the coach's deal-in read.
 *
 *   tsx scripts/simulate.ts --stakes --seed <prefix> --matches <n> [--record]
 *       How often keeping the most winning tiles is wrong, by stakes: <n> whole matches of four Club bots at the default
 *       table (seeds `<prefix>-0` on), every seat's ready choice judged at 底100/台20, 底50/台10, 底300/台100 and
 *       底100/台100, in two views of which tiles are live (definition and loop: test/helpers/stakes.ts). Prints the
 *       counts for each stake and view, and progress (matches done, hands a second) to stderr. `--record` writes
 *       test/fixtures/stakes-figures.json once the run ends, to a temporary file first, so a run cut off leaves the
 *       fixture as it was. The series is `stakes-r1`.
 *
 *   tsx scripts/simulate.ts --stakes --flips --seed <prefix> --matches <n>
 *       The search for a practice hand whose right discard changes with the stakes and not with the wall count, over
 *       the same turns (test/helpers/stakes.ts, `runFlipSearch`): how many candidates it tested, how many passed each
 *       of its three tests at every wall count, and the nearest three.
 *
 *   --weights '<json>' (any mode) overrides BOT_WEIGHTS first, e.g. '{"proConcealedShanten":2}' to
 *   check that the gate catches the old Pro regression.
 *
 * From the repository root: `npm run sim -- --ladder pro 600 --seed report`.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyAction, BOT_WEIGHTS, chooseAction, currentShanten, DEFAULT_RULES, discardOptions, countsFromKinds, hashState, isLegal, kindOf, liguFor, liguMarginOf, matchSnapshot, newGame, nextHand, reviewHand, RULE_LIMITS, RULE_PRESETS, rulesFromPreset, tilesRemaining, TOTAL_SETS, unseenCounts, withRules, type Action, type BotSkill, type GameState, type RuleSet } from '../src/index';
import { againstReference, GATE_HANDS, GATE_MAX_DROP, gateFailures, PRO_TERMS_OFF, summarise, termsVerdict, type GateReference, type SeatStats } from '../test/helpers/gate';
import { pinnedDecisions } from '../test/helpers/pin';
import { recordHand, type ReferenceFile } from '../test/helpers/reference';
import { flipReport, runFlipSearch, runStakesSeries, stakesFixtureJson, stakesReport } from '../test/helpers/stakes';

function checkInvariants(s: GameState): void {
  const total = s.players.reduce((n, p) => n + p.hand.length + p.melds.reduce((m, x) => m + x.tiles.length, 0) + p.flowers.length + p.discards.length, 0) + tilesRemaining(s);
  if (total !== 144) throw new Error(`Tile conservation broken: ${total}`);
}

/** Decision-time and legality counters, per skill. */
interface Timing {
  decisions: number;
  ns: bigint;
  /** Slowest decision, and slowest after the first `WARM_UP` (compilation and the first collections). */
  maxNs: bigint;
  warmMaxNs: bigint;
  illegal: number;
}
const WARM_UP = 1000;
/** A seat's player: a tier, or (research only) `pro-previous`, Pro without the ready-wait values. */
type SeatSkill = BotSkill | 'pro-previous';
const timing = new Map<SeatSkill, Timing>();
/** `--ligu` only: the seat that plays blind to 嚦咕嚦咕 (`BOT_WEIGHTS.ligu` 0 for its decisions), or -1. */
let liguBlindSeat = -1;
function timed(s: GameState, seat: number, skill: SeatSkill): Action | null {
  const t0 = process.hrtime.bigint();
  const knows = BOT_WEIGHTS.ligu;
  const ready = BOT_WEIGHTS.proReadyValue;
  if (seat === liguBlindSeat) BOT_WEIGHTS.ligu = 0;
  if (skill === 'pro-previous') BOT_WEIGHTS.proReadyValue = 0;
  const a = chooseAction(s, seat, { seed: `bot${seat}`, skill: skill === 'pro-previous' ? 'pro' : skill });
  BOT_WEIGHTS.ligu = knows;
  BOT_WEIGHTS.proReadyValue = ready;
  const dt = process.hrtime.bigint() - t0;
  const t = timing.get(skill) ?? { decisions: 0, ns: 0n, maxNs: 0n, warmMaxNs: 0n, illegal: 0 };
  if (a) {
    t.decisions++;
    t.ns += dt;
    if (dt > t.maxNs) t.maxNs = dt;
    if (t.decisions > WARM_UP && dt > t.warmMaxNs) t.warmMaxNs = dt;
    if (!isLegal(s, seat, a)) t.illegal++;
  }
  timing.set(skill, t);
  return a;
}

/** Play one hand to the end with the given skill per seat, checking invariants every step. */
function playHand(s: GameState, skills: readonly SeatSkill[]): GameState {
  let steps = 0;
  while (s.phase !== 'ended') {
    checkInvariants(s);
    let acted = false;
    for (let seat = 0; seat < 4; seat++) {
      const a = timed(s, seat, skills[seat]);
      if (a) {
        s = applyAction(s, seat, a);
        acted = true;
        break;
      }
    }
    if (!acted) throw new Error(`No actor in phase ${s.phase} hash=${hashState(s)}`);
    if (++steps > 2000) throw new Error('Hand did not terminate');
  }
  return s;
}

interface Tally {
  seatHands: number;
  wins: number;
  dealIns: number;
  points: number;
  tai: number;
  flushes: number;
}
const tally = (): Tally => ({ seatHands: 0, wins: 0, dealIns: 0, points: 0, tai: 0, flushes: 0 });

const pct = (n: number, d: number): string => `${((n / Math.max(1, d)) * 100).toFixed(1)}%`;
const perHand = (t: Tally): number => t.points / Math.max(1, t.seatHands);

/** Add one finished hand to the per-seat tallies (`pick(seat)` says which tally a seat feeds). */
function record(s: GameState, pick: (seat: number) => Tally): void {
  const r = s.result!;
  for (let seat = 0; seat < 4; seat++) {
    const t = pick(seat);
    t.seatHands++;
    t.points += r.scoreDelta[seat];
    for (const w of r.wins) {
      if (w.seat === seat) {
        t.wins++;
        t.tai += w.score.tai;
        if (w.score.items.some((i) => i.key === 'half_flush' || i.key === 'full_flush')) t.flushes++;
      }
      if (!w.selfDrawn && w.fromSeat === seat) t.dealIns++;
    }
  }
}

/** Play a full match, feeding every hand into the tallies; returns the final state and the hand count. */
function playMatch(seed: string, skills: readonly SeatSkill[], pick: ((seat: number) => Tally) | null, rules: RuleSet = DEFAULT_RULES): { s: GameState; hands: number } {
  let s = newGame(seed, rules);
  let hands = 0;
  // `nextHand` returns a state with `matchOver` set (and no deal) once the last rotation is done.
  while (!s.matchOver) {
    s = playHand(s, skills);
    hands++;
    if (pick) record(s, pick);
    s = nextHand(s);
  }
  return { s, hands };
}

interface LadderOptions {
  skill: SeatSkill;
  vs: SeatSkill;
  /** Who sits in the test seat of the twin game (default `vs`). */
  base: SeatSkill;
  n: number;
  prefix: string;
  matches: boolean;
  rules: RuleSet;
  /** File to write the paired differences to, one hand a line. */
  dump?: string;
}

function runLadder(o: LadderOptions): void {
  const test = tally();
  const others = tally();
  // Paired: the test seat's score with `skill` there minus its score on the same seed with `base` there.
  const paired: number[] = [];
  let hands = 0;
  let draws = 0;
  const started = Date.now();
  for (let i = 0; i < o.n; i++) {
    const testSeat = i % 4;
    const skills = [0, 1, 2, 3].map((seat): SeatSkill => (seat === testSeat ? o.skill : o.vs));
    const twin = [0, 1, 2, 3].map((seat): SeatSkill => (seat === testSeat ? o.base : o.vs));
    const pick = (seat: number) => (seat === testSeat ? test : others);
    const seed = `${o.prefix}-${i}`;
    if (o.matches) {
      const a = playMatch(seed, skills, pick, o.rules);
      hands += a.hands;
      const b = o.skill === o.base ? a : playMatch(seed, twin, null, o.rules);
      paired.push(a.s.scores[testSeat] - b.s.scores[testSeat]);
    } else {
      const a = playHand(newGame(seed, o.rules), skills);
      hands++;
      if (a.result!.type !== 'win') draws++;
      record(a, pick);
      const b = o.skill === o.base ? a : playHand(newGame(seed, o.rules), twin);
      paired.push(a.result!.scoreDelta[testSeat] - b.result!.scoreDelta[testSeat]);
    }
  }
  if (o.dump) writeFileSync(o.dump, paired.join('\n') + '\n');
  const ms = Date.now() - started;
  const line = (label: string, t: Tally) =>
    `${label.padEnd(9)} win ${pct(t.wins, t.seatHands).padStart(6)}  pts/hand ${perHand(t).toFixed(2).padStart(8)}  deal-in ${pct(t.dealIns, t.seatHands).padStart(6)}  台/win ${(t.tai / Math.max(1, t.wins)).toFixed(2)}  flushes ${t.flushes}`;
  const unit = o.matches ? 'matches' : 'hands';
  console.log(`ladder ${o.skill} vs 3 ${o.vs} (twin seat ${o.base}, 底${o.rules.basePoints}/台${o.rules.taiPoints}): ${unit}=${o.n} seed=${o.prefix}${o.matches ? ` hands=${hands}` : ` draws=${draws} (${pct(draws, hands)})`}`);
  console.log(line(o.skill, test));
  console.log(line(o.vs, others));
  console.log(`${o.skill} minus ${o.vs} (unpaired): ${(perHand(test) - perHand(others)).toFixed(2)} pts/hand; ${(ms / hands).toFixed(1)} ms per hand played`);
  for (const [skill, t] of timing)
    console.log(
      `${skill.padEnd(9)} decisions ${t.decisions}  avg ${(Number(t.ns) / Math.max(1, t.decisions) / 1e6).toFixed(3)} ms  max ${(Number(t.maxNs) / 1e6).toFixed(1)} ms (${(Number(t.warmMaxNs) / 1e6).toFixed(1)} ms after the first ${WARM_UP})  illegal ${t.illegal}`,
    );
  const p = summarise(paired);
  const scale = o.matches ? hands / o.n : 1;
  const per = (x: number) => (o.matches ? `${x.toFixed(1)} pts/match (${(x / scale).toFixed(2)} pts/hand)` : `${x.toFixed(2)} pts/hand`);
  console.log(`${o.skill} minus ${o.base} (paired, same seeds and seat): ${per(p.mean)}, se ${p.se.toFixed(2)}, 95% interval [${p.low.toFixed(2)}, ${p.high.toFixed(2)}]`);
  if (o.skill !== o.base) console.log(p.low > 0 ? `${o.skill} is ahead of ${o.base} at 95%` : p.high < 0 ? `${o.skill} is behind ${o.base} at 95%` : `no clear difference from ${o.base} at 95%`);
}

function runMatches(matches: number): void {
  let hands = 0;
  let wins = 0;
  let draws = 0;
  let taiSum = 0;
  let selfDraws = 0;
  const seatWins = [0, 0, 0, 0];
  const started = Date.now();
  for (let m = 0; m < matches; m++) {
    let s = newGame(`sim-${m}`);
    while (!s.matchOver) {
      s = playHand(s, ['club', 'club', 'club', 'club']);
      hands++;
      if (s.result!.type === 'win') {
        wins++;
        for (const w of s.result!.wins) {
          taiSum += w.score.tai;
          seatWins[w.seat]++;
          if (w.selfDrawn) selfDraws++;
        }
      } else draws++;
      s = nextHand(s);
    }
  }
  const ms = Date.now() - started;
  const club = timing.get('club');
  console.log(`matches=${matches} hands=${hands} wins=${wins} draws=${draws} (${pct(draws, hands)})`);
  console.log(`avg tai=${(taiSum / Math.max(1, wins)).toFixed(2)} self-draw=${pct(selfDraws, wins)} seatWins=${seatWins.join('/')}`);
  console.log(`${(ms / hands).toFixed(1)} ms per hand; illegal moves ${club?.illegal ?? 0}`);
}

/**
 * Bots that know 嚦咕嚦咕 against the same bots blind to it, at a table that plays the hand (see the
 * usage note at the top). Wins by 嚦咕嚦咕 are counted over every seat of the table.
 */
function runLigu(n: number, prefix: string, liguTai: number, tiers: readonly BotSkill[]): void {
  const rules = withRules({ liguTai });
  const started = Date.now();
  const liguWins = (s: GameState): number => s.result!.wins.filter((w) => w.score.ligu).length;
  console.log(`ligu: ${n} paired hands per tier, seed prefix ${prefix}, liguTai ${liguTai}`);
  for (const skill of tiers) {
    const diffs: number[] = [];
    let aware = 0;
    let blind = 0;
    let awareSeat = 0;
    let blindSeat = 0;
    for (let h = 0; h < n; h++) {
      const testSeat = h % 4;
      const skills = [0, 1, 2, 3].map((x): BotSkill => (x === testSeat ? skill : 'club'));
      const a = playHand(newGame(`${prefix}-${h}`, rules), skills);
      liguBlindSeat = testSeat;
      const b = playHand(newGame(`${prefix}-${h}`, rules), skills);
      liguBlindSeat = -1;
      diffs.push(a.result!.scoreDelta[testSeat] - b.result!.scoreDelta[testSeat]);
      aware += liguWins(a);
      blind += liguWins(b);
      awareSeat += a.result!.wins.filter((w) => w.score.ligu && w.seat === testSeat).length;
      blindSeat += b.result!.wins.filter((w) => w.score.ligu && w.seat === testSeat).length;
    }
    const d = summarise(diffs);
    const per1000 = (x: number): string => ((x * 1000) / n).toFixed(1);
    console.log(
      `${skill.padEnd(8)} knows minus blind: ${d.mean.toFixed(2)} pts/hand, se ${d.se.toFixed(2)}, 95% interval [${d.low.toFixed(2)}, ${d.high.toFixed(2)}]: ${d.low > 0 ? 'ahead at 95%' : d.high < 0 ? 'behind at 95%' : 'no clear difference at 95%'}; hands that differ ${diffs.filter((x) => x !== 0).length}`,
    );
    console.log(`         嚦咕嚦咕 wins per 1,000 hands: every seat knows ${per1000(aware)} (test seat ${per1000(awareSeat)}), test seat blind ${per1000(blind)} (test seat ${per1000(blindSeat)})`);
  }
  const illegal = [...timing.values()].reduce((x, t) => x + t.illegal, 0);
  console.log(`illegal moves ${illegal}; ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

/**
 * 一條龍 and 三色同順 on, against the same seeds with both off (see the usage note at the top). Wins with a pattern
 * are counted over every seat of the table.
 */
function runVariants(n: number, prefix: string, straightTai: number, tripleChowTai: number, tiers: readonly BotSkill[]): void {
  const on = withRules({ straightTai, tripleChowTai });
  const off = withRules({});
  const started = Date.now();
  const has = (s: GameState, key: string): number => s.result!.wins.filter((w) => w.score.items.some((i) => i.key === key)).length;
  // The values played, as the table's rules hold them.
  console.log(`variants: ${n} hands per tier, seed prefix ${prefix}, straightTai ${on.straightTai}, tripleChowTai ${on.tripleChowTai}`);
  for (const skill of tiers) {
    let movesDiffer = 0;
    let scoresDiffer = 0;
    let wins = 0;
    let straights = 0;
    let triples = 0;
    let taiOn = 0;
    let taiOff = 0;
    for (let h = 0; h < n; h++) {
      const testSeat = h % 4;
      const skills = [0, 1, 2, 3].map((x): BotSkill => (x === testSeat ? skill : 'club'));
      const a = playHand(newGame(`${prefix}-${h}`, on), skills);
      const b = playHand(newGame(`${prefix}-${h}`, off), skills);
      if (JSON.stringify(a.actionLog) !== JSON.stringify(b.actionLog)) movesDiffer++;
      if (a.result!.scoreDelta.some((d, i) => d !== b.result!.scoreDelta[i])) scoresDiffer++;
      wins += a.result!.wins.length;
      straights += has(a, 'pure_straight');
      triples += has(a, 'triple_chow');
      taiOn += a.result!.wins.reduce((x, w) => x + w.score.tai, 0);
      taiOff += b.result!.wins.reduce((x, w) => x + w.score.tai, 0);
    }
    const perWin = (t: number): string => (t / Math.max(1, wins)).toFixed(2);
    console.log(
      `${skill.padEnd(8)} hands whose moves differ ${movesDiffer} of ${n}; scores differ ${scoresDiffer}; wins ${wins}, 一條龍 ${straights}, 三色同順 ${triples}; 台 per win ${perWin(taiOn)} on, ${perWin(taiOff)} off`,
    );
  }
  const illegal = [...timing.values()].reduce((x, t) => x + t.illegal, 0);
  const decisions = [...timing.values()].reduce((x, t) => x + t.decisions, 0);
  console.log(`illegal moves ${illegal} in ${decisions} decisions; ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

const SKILLS: readonly BotSkill[] = ['beginner', 'club', 'pro'];
function skillArg(v: string | undefined): BotSkill {
  if (!SKILLS.includes(v as BotSkill)) throw new Error(`Unknown skill "${String(v)}" (beginner | club | pro)`);
  return v as BotSkill;
}
/** A ladder seat: a tier, or `pro-previous` (research only). */
function seatArg(v: string | undefined): SeatSkill {
  return v === 'pro-previous' ? v : skillArg(v);
}
function countArg(v: string | undefined, fallback: number): number {
  const n = Number(v ?? fallback);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`Invalid count "${String(v)}"`);
  return n;
}

/** A rule's value from the command line: a whole number within the rule's range (`RULE_LIMITS`), 0 included. */
function ruleArg(key: keyof typeof RULE_LIMITS, v: string | undefined, fallback: number): number {
  const [lo, hi] = RULE_LIMITS[key];
  const n = Number(v ?? fallback);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`Invalid ${key} "${String(v)}" (${lo} to ${hi})`);
  return n;
}

const fixture = (name: string): string => fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));

/** One series of the gate file on a line of its own, so a re-recorded reference stays a readable diff. */
function gateJson(ref: GateReference): string {
  const series = (x: GateReference['proVsClub']): string => `{ "mean": ${x.mean}, "se": ${x.se}, "perHand": ${JSON.stringify(x.perHand)} }`;
  return [
    '{',
    `  "note": ${JSON.stringify(ref.note)},`,
    `  "prefix": ${JSON.stringify(ref.prefix)},`,
    `  "hands": ${ref.hands},`,
    `  "proVsClub": ${series(ref.proVsClub)},`,
    `  "termsVsBare": ${series(ref.termsVsBare)},`,
    `  "handsChangedByTerms": ${ref.handsChangedByTerms},`,
    `  "seat": ${JSON.stringify(ref.seat)}`,
    '}',
    '',
  ].join('\n');
}

function runGate(record: boolean): void {
  const started = Date.now();
  // The weights under test (the shipped ones, or a --weights override) and the same with the terms off.
  const tested = { ...BOT_WEIGHTS };
  const bare = { ...tested, ...PRO_TERMS_OFF };
  const proVsClub: number[] = [];
  const termsVsBare: number[] = [];
  const stats = (): SeatStats => ({ wins: 0, dealIns: 0, tai: 0 });
  const seat = { pro: stats(), bare: stats(), club: stats() };
  const note = (t: SeatStats, s: GameState, testSeat: number): number => {
    for (const w of s.result!.wins) {
      if (w.seat === testSeat) {
        t.wins++;
        t.tai += w.score.tai;
      }
      if (!w.selfDrawn && w.fromSeat === testSeat) t.dealIns++;
    }
    return s.result!.scoreDelta[testSeat];
  };
  for (let h = 0; h < GATE_HANDS; h++) {
    const testSeat = h % 4;
    const withPro = [0, 1, 2, 3].map((x): BotSkill => (x === testSeat ? 'pro' : 'club'));
    const pro = note(seat.pro, playHand(newGame(`gate-${h}`), withPro), testSeat);
    const club = note(seat.club, playHand(newGame(`gate-${h}`), ['club', 'club', 'club', 'club']), testSeat);
    Object.assign(BOT_WEIGHTS, bare);
    const proBare = note(seat.bare, playHand(newGame(`gate-${h}`), withPro), testSeat);
    Object.assign(BOT_WEIGHTS, tested);
    proVsClub.push(pro - club);
    termsVsBare.push(pro - proBare);
  }
  const c = summarise(proVsClub);
  const t = summarise(termsVsBare);
  const handsChangedByTerms = termsVsBare.filter((x) => x !== 0).length;
  const interval = (x: { low: number; high: number }): string => `95% interval [${x.low.toFixed(2)}, ${x.high.toFixed(2)}]`;
  const seatLine = (label: string, x: SeatStats): string => `  ${label.padEnd(22)} win ${pct(x.wins, GATE_HANDS).padStart(6)}  deal-in ${pct(x.dealIns, GATE_HANDS).padStart(6)}  台/win ${(x.tai / Math.max(1, x.wins)).toFixed(2)}`;
  console.log(`gate: ${GATE_HANDS} paired hands, seed prefix gate (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  console.log(`1. pro minus club: ${c.mean.toFixed(2)} pts/hand, se ${c.se.toFixed(2)}, ${interval(c)}: ${c.low > 0 ? 'pro is ahead of club at 95%' : c.high < 0 ? 'pro is behind club at 95%' : 'no clear difference from club at 95%'}`);
  console.log(`2. pro minus pro without its deal-in terms: ${t.mean.toFixed(2)} pts/hand, se ${t.se.toFixed(2)}, ${interval(t)}: ${termsVerdict(termsVsBare)}`);
  console.log(`   the terms change the test seat's score in ${handsChangedByTerms} of ${GATE_HANDS} hands`);
  console.log(seatLine('pro', seat.pro));
  console.log(seatLine('pro without the terms', seat.bare));
  console.log(seatLine('club', seat.club));
  if (record) {
    const round = (x: number): number => Number(x.toFixed(3));
    const ref: GateReference = {
      note: 'Per-hand paired scores of the bot strength gate (rules: test/helpers/gate.ts). Any hand that differs fails the gate. Regenerate only after an intentional change to Pro or Club, measured first on held-out seeds: npm run sim -- --gate --record',
      prefix: 'gate',
      hands: GATE_HANDS,
      proVsClub: { mean: round(c.mean), se: round(c.se), perHand: proVsClub },
      termsVsBare: { mean: round(t.mean), se: round(t.se), perHand: termsVsBare },
      handsChangedByTerms,
      seat,
    };
    writeFileSync(fixture('bot-gate.json'), gateJson(ref));
    console.log('reference recorded');
    return;
  }
  const ref = JSON.parse(readFileSync(fixture('bot-gate.json'), 'utf8')) as GateReference;
  const refLine = (label: string, now: readonly number[], then: GateReference['proVsClub']): void => {
    const d = againstReference(now, then.perHand);
    console.log(`reference ${label}: ${then.mean.toFixed(2)}; this run ${d.change >= 0 ? '+' : ''}${d.change.toFixed(2)} pts/hand, ${d.differing} of ${GATE_HANDS} hands differ (fails below -${GATE_MAX_DROP.toFixed(2)})`);
    if (d.change > GATE_MAX_DROP) console.log(`  more than ${GATE_MAX_DROP.toFixed(2)} above the reference: record it (--gate --record) so that the gain is protected`);
  };
  refLine('1', proVsClub, ref.proVsClub);
  refLine('2', termsVsBare, ref.termsVsBare);
  const failures = gateFailures({ proVsClub, termsVsBare }, ref);
  if (failures.length > 0) {
    for (const f of failures) console.log(`GATE FAILED: ${f}`);
    process.exitCode = 1;
  } else console.log('gate passed');
}

function recordReference(): void {
  const hands = Array.from({ length: 120 }, (_, i) => recordHand(`ref-${i}`, i % 4));
  const file: ReferenceFile = {
    note: 'Pro decisions replayed by test/bots.test.ts. Regenerate after an intentional change to Pro: npm run sim -- --record-reference',
    hands,
  };
  writeFileSync(fixture('pro-reference.json'), `${JSON.stringify(file)}\n`);
  console.log(`recorded ${hands.length} hands, ${hands.reduce((n, h) => n + h.points.length, 0)} decisions`);
}

function recordPins(): void {
  const file = fixture('ligu-off-decisions.json');
  const old = (JSON.parse(readFileSync(file, 'utf8')) as { decisions: string[] }).decisions;
  const now = pinnedDecisions();
  // Each line is "<hand>.<step> <seat>:<Beginner>|<Club>|<Pro>|<coach's hint>..." per seat with a move.
  const tiers = (line: string, tier: number): string[] => line.split(' ').slice(1).map((part) => `${part.slice(0, 2)}${part.slice(2).split('|')[tier]}`);
  let proChanged = 0;
  let hintChanged = 0;
  for (let i = 0; i < now.length; i++) {
    for (const tier of [0, 1]) {
      if (old[i] === undefined || tiers(old[i], tier).join() !== tiers(now[i], tier).join()) throw new Error(`state ${i}: a ${tier === 0 ? 'Beginner' : 'Club'} move differs from the stored one; not recorded`);
    }
    if (tiers(old[i], 2).join() !== tiers(now[i], 2).join()) proChanged++;
    if (old[i] !== now[i]) hintChanged++;
  }
  const note =
    'Bot and coach decisions at tables that do not play 嚦咕嚦咕 (test/helpers/pin.ts). Every Beginner and Club move is as first recorded, before the bots knew the hand. Pro moves and the coach\'s hints were recorded again on 6 December 2026, when Pro began to rank its discards by expected points (npm run sim -- --record-pins, which refuses a changed Beginner or Club move).';
  writeFileSync(file, `${JSON.stringify({ note, decisions: now }, null, 1)}\n`);
  console.log(`recorded ${now.length} states: ${hintChanged} lines changed, ${proChanged} with a different Pro move; every Beginner and Club move as stored`);
}

interface Behaviour {
  hands: number;
  wins: number;
  dealIns: number;
  points: number;
  claims: number;
  /** Discards and deal-ins by the distance from ready before the discard: ready (0), one, two or more. */
  discards: [number, number, number];
  dealInsAt: [number, number, number];
  /** Hands in which the seat dealt in while two or more from ready. */
  farDealInHands: number;
  /** Discards that left the hand further from ready than its best discard would have. */
  stepsBack: number;
}

/** Play one hand, tallying the test seat's discards, claims and deal-ins (`--behaviour`). */
function behaviourHand(seed: string, skills: readonly BotSkill[], seat: number, t: Behaviour): number {
  let s = newGame(seed);
  let farDealIn = false;
  for (let steps = 0; s.phase !== 'ended'; steps++) {
    if (steps > 2000) throw new Error('Hand did not terminate');
    let acted = false;
    for (let x = 0; x < 4 && !acted; x++) {
      const a = chooseAction(s, x, { seed: `bot${x}`, skill: skills[x] });
      if (!a) continue;
      acted = true;
      if (x === seat && (a.type === 'pong' || a.type === 'chi' || (a.type === 'kong' && s.phase === 'claim'))) t.claims++;
      let at = -1;
      if (x === seat && a.type === 'discard') {
        const distance = currentShanten(s, x, skills[x]);
        at = Math.min(2, Math.max(0, distance));
        t.discards[at]++;
        const p = s.players[x];
        const options = discardOptions(countsFromKinds(p.hand.map(kindOf)), TOTAL_SETS - p.melds.length, unseenCounts(s, x), liguFor(s, x) ? liguMarginOf(skills[x]) : undefined);
        const rank = (o: (typeof options)[number]) => o.rank ?? o.shanten;
        const chosen = options.find((o) => o.kind === kindOf(a.tile))!;
        if (rank(chosen) > Math.min(...options.map(rank))) t.stepsBack++;
      }
      s = applyAction(s, x, a);
      if (at >= 0) {
        // The discard dealt in if the hand ends on it as a win by discard from the test seat; else watch the
        // claim window it opened, which ends before the next discard.
        let w = s;
        while (w.phase === 'claim') {
          let moved = false;
          for (let y = 0; y < 4 && !moved; y++) {
            const b = chooseAction(w, y, { seed: `bot${y}`, skill: skills[y] });
            if (b) {
              w = applyAction(w, y, b);
              moved = true;
            }
          }
          if (!moved) break;
        }
        if (w.phase === 'ended' && w.result!.wins.some((v) => !v.selfDrawn && v.fromSeat === seat)) {
          t.dealInsAt[at]++;
          if (at === 2) farDealIn = true;
        }
        s = w;
      }
    }
    if (!acted) throw new Error(`No actor in phase ${s.phase}`);
  }
  const r = s.result!;
  t.hands++;
  if (r.wins.some((w) => w.seat === seat)) t.wins++;
  if (r.wins.some((w) => !w.selfDrawn && w.fromSeat === seat)) t.dealIns++;
  if (farDealIn) t.farDealInHands++;
  t.points += r.scoreDelta[seat];
  return r.scoreDelta[seat];
}

function runBehaviour(n: number, prefix: string): void {
  const started = Date.now();
  const blank = (): Behaviour => ({ hands: 0, wins: 0, dealIns: 0, points: 0, claims: 0, discards: [0, 0, 0], dealInsAt: [0, 0, 0], farDealInHands: 0, stepsBack: 0 });
  const pro = blank();
  const club = blank();
  const paired: number[] = [];
  for (let i = 0; i < n; i++) {
    const seat = i % 4;
    const withPro = [0, 1, 2, 3].map((x): BotSkill => (x === seat ? 'pro' : 'club'));
    const a = behaviourHand(`${prefix}-${i}`, withPro, seat, pro);
    const b = behaviourHand(`${prefix}-${i}`, ['club', 'club', 'club', 'club'], seat, club);
    paired.push(a - b);
  }
  const share = (x: number, d: number) => `${((100 * x) / Math.max(1, d)).toFixed(2)}%`;
  console.log(`behaviour: ${n} paired hands, seed prefix ${prefix}, the test seat with Pro and then with Club against three Club bots`);
  for (const [label, t] of [
    ['pro', pro],
    ['club', club],
  ] as const) {
    console.log(
      `${label.padEnd(5)} win ${share(t.wins, t.hands)}  deal-in ${share(t.dealIns, t.hands)} of hands  pts/hand ${(t.points / t.hands).toFixed(2)}  claims/hand ${(t.claims / t.hands).toFixed(2)}  discards that step back ${t.stepsBack}`,
    );
    const names = ['ready after the discard', 'one from ready', 'two or more from ready'];
    for (let k = 0; k < 3; k++) console.log(`      ${names[k].padEnd(22)} discards ${t.discards[k]}, deal-ins ${t.dealInsAt[k]} (${share(t.dealInsAt[k], t.discards[k])} of those discards)`);
    console.log(`      dealt in while two or more from ready in ${share(t.farDealInHands, t.hands)} of hands`);
  }
  const d = summarise(paired);
  console.log(`pro minus club ${d.mean.toFixed(2)} pts/hand (se ${d.se.toFixed(2)}, 95% ${d.low.toFixed(2)} to ${d.high.toFixed(2)}); ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

/** Count ready choices by stakes over `matches` whole Club matches (`--stakes`); the counting is in test/helpers/stakes.ts. */
function runStakes(series: string, matches: number, record: boolean): void {
  const started = Date.now();
  let shown = 0;
  const f = runStakesSeries(series, matches, (done, hands) => {
    const now = Date.now();
    if (done < matches && now - shown < 10_000) return;
    shown = now;
    process.stderr.write(`stakes: ${done} of ${matches} matches, ${hands} hands, ${((1000 * hands) / Math.max(1, now - started)).toFixed(1)} hands a second\n`);
  });
  for (const line of stakesReport(f)) console.log(line);
  console.log(`${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (record) {
    const file = fixture('stakes-figures.json');
    writeFileSync(`${file}.tmp`, stakesFixtureJson(f));
    renameSync(`${file}.tmp`, file);
    console.log(`recorded ${file}`);
  }
}

/** Look for a practice hand over `matches` whole Club matches (`--stakes --flips`); the search is in test/helpers/stakes.ts. */
function runFlips(series: string, matches: number): void {
  const started = Date.now();
  let shown = 0;
  const f = runFlipSearch(series, matches, (done, found) => {
    const now = Date.now();
    if (done < matches && now - shown < 10_000) return;
    shown = now;
    process.stderr.write(`flips: ${done} of ${matches} matches, ${found} candidates\n`);
  });
  for (const line of flipReport(f)) console.log(line);
  console.log(`${((Date.now() - started) / 1000).toFixed(0)} s`);
}

/** Review every seat of `n` all-Club hands and tally what the review says (`--review`). */
function runReview(n: number, prefix: string): void {
  const started = Date.now();
  const grades: Record<string, number> = {};
  const keys: Record<string, number> = {};
  const gaps: number[] = [];
  let decisions = 0;
  for (let i = 0; i < n; i++) {
    const start = newGame(`${prefix}-${i}`);
    let s = start;
    for (let step = 0; step < 3000 && s.phase !== 'ended'; step++) {
      let acted = false;
      for (let seat = 0; seat < 4 && !acted; seat++) {
        const a = chooseAction(s, seat, { seed: `rv${seat}`, skill: 'club' });
        if (!a) continue;
        s = applyAction(s, seat, a);
        acted = true;
      }
    }
    for (let seat = 0; seat < 4; seat++) {
      for (const m of reviewHand(matchSnapshot(start), start.seed, start.rules, s.actionLog, seat).moves) {
        decisions++;
        grades[m.grade] = (grades[m.grade] ?? 0) + 1;
        if (m.phase !== 'discard') continue;
        keys[m.reasonKey] = (keys[m.reasonKey] ?? 0) + 1;
        // The coach's read of both tiles, in percent with one decimal (review.ts).
        if (m.reasonKey.startsWith('review.discard.lessSafe')) gaps.push(Number(m.reasonParams.actualRisk) - Number(m.reasonParams.bestRisk));
      }
    }
  }
  gaps.sort((a, b) => a - b);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
  console.log(`review: ${n} hands of four Club bots, seed prefix ${prefix}, every seat reviewed: ${decisions} decisions (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  console.log(`grades: ${Object.entries(grades).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const [k, v] of Object.entries(keys).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(32)} ${v}`);
  console.log(`"less safe" lines: ${gaps.length}, median gap in the coach's deal-in read ${median.toFixed(1)} percentage points`);
}

const args = process.argv.slice(2);
const flag = (name: string): boolean => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, v] = args.splice(i, 2);
  if (v === undefined) throw new Error(`${name} needs a value`);
  return v;
};
const weights = option('--weights');
if (weights) {
  const parsed = JSON.parse(weights) as Record<string, unknown>;
  // A key nothing reads (such as the removed proFold or proLean) would run the shipped bots under another name.
  const unknown = Object.keys(parsed).filter((k) => !(k in BOT_WEIGHTS));
  if (unknown.length > 0) throw new Error(`--weights: no such weight: ${unknown.join(', ')} (known: ${Object.keys(BOT_WEIGHTS).join(', ')})`);
  Object.assign(BOT_WEIGHTS, parsed as Partial<typeof BOT_WEIGHTS>);
}
if (flag('--gate')) runGate(flag('--record'));
else if (flag('--record-reference')) recordReference();
else if (flag('--record-pins')) recordPins();
else if (flag('--behaviour')) {
  const prefix = option('--seed') ?? 'behaviour';
  if (prefix.startsWith('holdout')) throw new Error('holdout seeds are reserved for pre-registered measurements');
  runBehaviour(countArg(args[0], 2000), prefix);
}
else if (flag('--stakes')) {
  const series = option('--seed') ?? 'stakes-r1';
  if (series.startsWith('holdout')) throw new Error('holdout seeds are reserved for pre-registered measurements');
  if (flag('--flips')) runFlips(series, countArg(option('--matches'), 60));
  else runStakes(series, countArg(option('--matches'), 60), flag('--record'));
}
else if (flag('--review')) runReview(countArg(args[0], 200), option('--seed') ?? 'review');
else if (flag('--ligu')) {
  const prefix = option('--seed') ?? 'ligu';
  const tai = countArg(option('--tai'), 4);
  const tiers = (option('--tiers') ?? SKILLS.join(',')).split(',').map(skillArg);
  runLigu(countArg(args[0], 1000), prefix, tai, tiers);
}
else if (flag('--variants')) {
  const prefix = option('--seed') ?? 'variants';
  const straight = ruleArg('straightTai', option('--straight'), 3);
  const triple = ruleArg('tripleChowTai', option('--triple'), 2);
  if (straight === 0 && triple === 0) throw new Error('--variants needs --straight or --triple above 0');
  const tiers = (option('--tiers') ?? SKILLS.join(',')).split(',').map(skillArg);
  runVariants(countArg(args[0], 400), prefix, straight, triple, tiers);
}
else if (flag('--ladder')) {
  const matches = flag('--matches');
  const prefix = option('--seed') ?? 'ladder';
  const vs = seatArg(option('--vs') ?? 'club');
  const skill = seatArg(args[0]);
  const base = seatArg(option('--base') ?? vs);
  const preset = option('--rules');
  if (preset !== undefined && !RULE_PRESETS.some((r) => r.id === preset)) throw new Error(`Unknown rules preset "${preset}" (${RULE_PRESETS.map((r) => r.id).join(', ')})`);
  const rules = preset ? rulesFromPreset(preset) : DEFAULT_RULES;
  runLadder({ skill, vs, base, n: countArg(args[1], 500), prefix, matches, rules, dump: option('--dump') });
} else {
  runMatches(countArg(args[0], 20));
}
