/**
 * How often keeping the most winning tiles is wrong, by stakes (`npm run sim -- --stakes`, test/stakes.test.ts).
 *
 * The definition, fixed before any count was looked at:
 *  - A ready choice: a seat's discard turn where at least two discards each leave the hand ready (聽牌) with at least
 *    one live winning tile. Every seat's discard turn counts, with any exposed sets or kongs, except one where the
 *    hand is already complete: there the move is to win, not to choose a discard.
 *  - Live: copies of a winning tile the seat cannot see. Counted two ways, and both are recorded:
 *      table view: tiles not in the seat's own hand and sets, not in any discard pile and not in another seat's
 *      face-up sets (`unseenCounts`). This is the count a lesson quotes.
 *      own view: 4 less the copies in the seat's own hand and sets, as a value puzzle counts them.
 *  - A discard's score: the value puzzles' count (`scoreWaits`, unchanged): for each live winning tile, what a win on
 *    it pays at 底 + 台 × 台值, a quarter of the wins self-drawn (all three pay) and the rest on a discard
 *    (`valueTileScore`). Each stake rescores the same winning tiles with its own 底 and 台值.
 *  - Fastest: the discards tied for the most live tiles.
 *  - Within a tenth: a score at least `VALUE_TOLERANCE` of the best score.
 *  - Each choice has one outcome at each stake:
 *      fastest fine: every fastest discard is within a tenth;
 *      tie needs 台: the fastest discards are tied, and some are within a tenth and some are not;
 *      wrong: no fastest discard is within a tenth.
 *  - Ignored, as the value judge ignores them: flowers, the dealer streak, and how the win comes (the last tile, a
 *    kong's replacement). The 台 are the default table's; only 底 and 台值 change with the stake.
 *  - Small Game (底50/台10) is Taiwan Standard (底100/台20) halved, so every score is halved and its counts are always
 *    the same as Taiwan Standard's. It is counted, but it is not a separate result.
 *
 * The games are four Club bots at the default table, whole matches, the dealer and scores carried forward from hand
 * to hand: the same games `npm run sim` plays (`playStakesMatch`; test/stakes.test.ts pins that they are the same).
 */
import { applyAction, chooseAction, countsFromKinds, DEFAULT_RULES, drawsLeft, hashState, isSelfDrawWin, kindInfo, kindOf, kindsToString, newGame, nextHand, rankDiscards, reviewDecision, RULE_PRESETS, rulesFromPreset, scoreWaits, unseenCounts, TOTAL_SETS, VALUE_TOLERANCE, type GameState, type Kind, type MoveGrade } from '../../src/index';
import { setup, type SeatSpec } from './state';
import { shapeWaits } from '../../src/puzzletable';
import { valueTileScore } from '../../src/valuecount';

/** A stake: 底 (points a win) and 台值 (points a 台). */
export interface Stake {
  id: string;
  basePoints: number;
  taiPoints: number;
}

const preset = (id: string): Stake => {
  const r = rulesFromPreset(id);
  if (!RULE_PRESETS.some((p) => p.id === id)) throw new Error(`no rules preset ${id}`);
  return { id, basePoints: r.basePoints, taiPoints: r.taiPoints };
};

/** The three presets (Taiwan Standard 底100/台20, Small Game 底50/台10, Big Game 底300/台100) and a custom 底100/台100. */
export const STAKES: readonly Stake[] = [preset('taiwan-standard'), preset('small'), preset('big'), { id: 'custom-100-100', basePoints: 100, taiPoints: 100 }];

export const stakeLabel = (k: Pick<Stake, 'basePoints' | 'taiPoints'>): string => `底${k.basePoints}/台${k.taiPoints}`;

export type StakesView = 'table' | 'own';
export const VIEWS: readonly StakesView[] = ['table', 'own'];

export type StakesOutcome = 'fastestFine' | 'tieNeedsTai' | 'wrong';

/** One winning tile of a ready discard, with the 台 of a win on it. */
export interface StakesWait {
  kind: Kind;
  live: number;
  taiDiscard: number;
  taiSelfDraw: number;
}

/** A discard that leaves the hand ready with at least one live winning tile, in one view. */
export interface StakesDiscard {
  kind: Kind;
  /** Live winning tiles in this view. */
  live: number;
  winning: StakesWait[];
  /** The score at each stake, in the order of the stakes asked for. */
  scores: number[];
}

/** A ready choice in one view: its discards, and the outcome at each stake. */
export interface StakesChoice {
  discards: StakesDiscard[];
  outcomes: StakesOutcome[];
}

/**
 * The ready choice `seat` has at its discard turn, in each view; null in a view with fewer than two ready discards
 * that keep a live winning tile. Null for both when it is not `seat`'s discard turn, or when its hand is already
 * complete (`isSelfDrawWin`).
 */
export function countReadyChoice(s: GameState, seat: number, stakes: readonly Stake[] = STAKES): Record<StakesView, StakesChoice | null> {
  const none = { table: null, own: null };
  if (s.phase !== 'discard' || s.turn !== seat || isSelfDrawWin(s, seat)) return none;
  const p = s.players[seat];
  const hand = p.hand.map(kindOf);
  const counts = countsFromKinds(hand);
  const own = countsFromKinds([...hand, ...p.melds.flatMap((m) => m.tiles.map(kindOf))]);
  // The discarded copy stays in sight (in the discard pile), so both views count the hand before the discard.
  const unseen = unseenCounts(s, seat);
  const setsNeeded = TOTAL_SETS - p.melds.length;
  // The judge scores as seat 0: turn the table so that this seat's wind and dealer 台 come out right.
  const dealerSeat = (s.dealerSeat - seat + 4) % 4;
  const found: Record<StakesView, StakesDiscard[]> = { table: [], own: [] };
  const c = counts.slice();
  for (let k = 0; k < counts.length; k++) {
    if (counts[k] === 0) continue;
    c[k]--;
    const shape = shapeWaits(c, setsNeeded);
    c[k]++;
    if (shape.length === 0) continue;
    // Own view counts at least as many copies of every tile as the table view, so its winning list holds every tile either view can win on.
    const ownLive = shape.map((w) => ({ kind: w, live: 4 - own[w] })).filter((w) => w.live > 0);
    if (ownLive.length === 0) continue;
    const rest = hand.slice();
    rest.splice(rest.indexOf(k), 1);
    const winning = scoreWaits(rest, ownLive, p.melds, dealerSeat, s.prevailingWind).winning ?? [];
    for (const view of VIEWS) {
      const waits = winning
        .map((w): StakesWait => ({ kind: w.kind, live: view === 'own' ? w.live : unseen[w.kind], taiDiscard: w.taiDiscard, taiSelfDraw: w.taiSelfDraw }))
        .filter((w) => w.live > 0);
      if (waits.length === 0) continue;
      const scores = stakes.map((stake) => waits.reduce((sum, w) => sum + w.live * valueTileScore(stake, w.taiDiscard, w.taiSelfDraw), 0));
      found[view].push({ kind: k, live: waits.reduce((n, w) => n + w.live, 0), winning: waits, scores });
    }
  }
  const choice = (discards: StakesDiscard[]): StakesChoice | null => {
    if (discards.length < 2) return null;
    const most = Math.max(...discards.map((d) => d.live));
    const fastest = discards.filter((d) => d.live === most);
    const outcomes = stakes.map((_, i): StakesOutcome => {
      const best = Math.max(...discards.map((d) => d.scores[i]));
      const within = fastest.filter((d) => d.scores[i] >= VALUE_TOLERANCE * best).length;
      return within === fastest.length ? 'fastestFine' : within === 0 ? 'wrong' : 'tieNeedsTai';
    });
    return { discards, outcomes };
  };
  return { table: choice(found.table), own: choice(found.own) };
}

/**
 * Play match `matchIndex` of a series (seed `${seedPrefix}-${matchIndex}`) with four Club bots at the default table,
 * the dealer and scores carried forward, as `npm run sim` plays its matches (scripts/simulate.ts). Calls
 * `onDiscardTurn` at every seat's discard turn, before the seat acts, with the hand's number in the match (from 0).
 * Returns the final state (the match over) and the number of hands played.
 */
export function playStakesMatch(seedPrefix: string, matchIndex: number, onDiscardTurn?: (s: GameState, seat: number, hand: number) => void): { s: GameState; hands: number } {
  let s = newGame(`${seedPrefix}-${matchIndex}`, DEFAULT_RULES);
  let hands = 0;
  while (!s.matchOver) {
    let steps = 0;
    while (s.phase !== 'ended') {
      if (s.phase === 'discard') onDiscardTurn?.(s, s.turn, hands);
      let acted = false;
      for (let seat = 0; seat < 4; seat++) {
        // The bots' seeds as simulate.ts gives them.
        const a = chooseAction(s, seat, { seed: `bot${seat}`, skill: 'club' });
        if (a) {
          s = applyAction(s, seat, a);
          acted = true;
          break;
        }
      }
      if (!acted) throw new Error(`playStakesMatch: no seat acts in phase ${s.phase}`);
      if (++steps > 2000) throw new Error('playStakesMatch: the hand did not end');
    }
    hands++;
    s = nextHand(s);
  }
  return { s, hands };
}

/** Counts of ready choices and their outcomes at each stake, in one view. */
export interface StakesTally {
  choices: number;
  /** One entry for each stake, in the order of `STAKES`. */
  byStake: Record<StakesOutcome, number>[];
}

export const emptyTally = (stakes: readonly Stake[] = STAKES): StakesTally => ({ choices: 0, byStake: stakes.map(() => ({ fastestFine: 0, tieNeedsTai: 0, wrong: 0 })) });

export function addChoice(t: StakesTally, c: StakesChoice | null): void {
  if (!c) return;
  t.choices++;
  c.outcomes.forEach((o, i) => t.byStake[i][o]++);
}

export function addTally(t: StakesTally, x: StakesTally): void {
  t.choices += x.choices;
  x.byStake.forEach((b, i) => {
    t.byStake[i].fastestFine += b.fastestFine;
    t.byStake[i].tieNeedsTai += b.tieNeedsTai;
    t.byStake[i].wrong += b.wrong;
  });
}

/** One hand's counts in the fixture's short form: per view, [choices, then fastest fine, tie needs 台, wrong for each stake]. */
export type HandCounts = Record<StakesView, number[]>;

export const handCounts = (t: Record<StakesView, StakesTally>): HandCounts => ({
  table: [t.table.choices, ...t.table.byStake.flatMap((b) => [b.fastestFine, b.tieNeedsTai, b.wrong])],
  own: [t.own.choices, ...t.own.byStake.flatMap((b) => [b.fastestFine, b.tieNeedsTai, b.wrong])],
});

/** Every hand of one match, counted in both views. */
export function countMatch(seedPrefix: string, matchIndex: number, stakes: readonly Stake[] = STAKES): { hands: Record<StakesView, StakesTally>[]; s: GameState } {
  const hands: Record<StakesView, StakesTally>[] = [];
  const grow = (n: number) => {
    while (hands.length < n) hands.push({ table: emptyTally(stakes), own: emptyTally(stakes) });
  };
  const played = playStakesMatch(seedPrefix, matchIndex, (state, seat, hand) => {
    grow(hand + 1);
    const c = countReadyChoice(state, seat, stakes);
    addChoice(hands[hand].table, c.table);
    addChoice(hands[hand].own, c.own);
  });
  grow(played.hands);
  return { hands, s: played.s };
}

/**
 * How a count is worded: "about 1 time in N" only when it rests on 30 or more events, N to two significant figures
 * and a whole number (at least 1); otherwise the raw count, and "never" at 0.
 */
export function figureText(events: number, choices: number): string {
  const of = `${choices.toLocaleString('en-US')} ${choices === 1 ? 'choice' : 'choices'}`;
  if (events === 0) return `never in ${of}`;
  if (events < 30) return `${events} ${events === 1 ? 'time' : 'times'} in ${of}`;
  const n = choices / events;
  return `about 1 time in ${(n < 10 ? Math.max(1, Math.round(n)) : Number(n.toPrecision(2))).toLocaleString('en-US')}`;
}

/** `figureText` in Traditional Chinese, with the same numbers and the same rule for when a rate is given. */
export function figureTextZh(events: number, choices: number): string {
  const of = `${choices.toLocaleString('en-US')} 次`;
  if (events === 0) return `${of}裡一次也沒有`;
  if (events < 30) return `${of}裡有 ${events} 次`;
  const n = choices / events;
  return `大約每 ${(n < 10 ? Math.max(1, Math.round(n)) : Number(n.toPrecision(2))).toLocaleString('en-US')} 次有 1 次`;
}

/** What `npm run sim -- --stakes --record` writes to test/fixtures/stakes-figures.json. */
export interface StakesFixture {
  note: string;
  /** The seed prefix: match `m` is played on seed `${series}-${m}`. */
  series: string;
  matches: number;
  hands: number;
  stakes: Stake[];
  totals: Record<StakesView, StakesTally>;
  /** By stake id: the first match holding a wrong turn at that stake in either view, or null. */
  firstWrong: Record<string, number | null>;
  /** The matches test/stakes.test.ts replays hand by hand, and why each was chosen. */
  replay: { match: number; why: string }[];
  /** Every hand's counts (`HandCounts`) and the final state's hash, for the first three matches and every match in `firstWrong`. */
  recorded: { match: number; hash: string; hands: HandCounts[] }[];
  /**
   * One line for each match, in order: its hand count, then its counts in the table view and in the own view, in the
   * short form of `HandCounts`. The totals and the hand count are their sums (test/stakes.test.ts checks it).
   */
  summaries: number[][];
}

/** A match's summary line: its hand count, then the sums of its hands' table-view and own-view counts. */
export function matchSummary(hands: readonly HandCounts[]): number[] {
  const sum = (view: StakesView) => hands.reduce((acc, h) => acc.map((x, i) => x + h[view][i]), hands[0]?.[view].map(() => 0) ?? []);
  return [hands.length, ...sum('table'), ...sum('own')];
}

/** How many of the first matches are recorded hand by hand. */
const RECORDED_FIRST = 3;
/** A wrong turn at 底100/台20 is replayed when it comes this early; otherwise the first wrong turn at any stake is. */
const REPLAY_DEFAULT_WITHIN = 10;

/**
 * Play matches 0 to `matches - 1` of the series and count every ready choice. Matches play one after another, and
 * the first `n` matches of a longer run are the same hands as a run of `n`. `onMatch` hears after each match.
 */
export function runStakesSeries(series: string, matches: number, onMatch?: (done: number, hands: number) => void): StakesFixture {
  const totals = { table: emptyTally(), own: emptyTally() };
  const firstWrong: Record<string, number | null> = Object.fromEntries(STAKES.map((k) => [k.id, null]));
  const recorded: StakesFixture['recorded'] = [];
  const summaries: number[][] = [];
  let hands = 0;
  for (let m = 0; m < matches; m++) {
    const r = countMatch(series, m);
    hands += r.hands.length;
    let keep = m < RECORDED_FIRST;
    for (const h of r.hands) {
      addTally(totals.table, h.table);
      addTally(totals.own, h.own);
    }
    STAKES.forEach((k, i) => {
      if (firstWrong[k.id] !== null) return;
      if (r.hands.some((h) => h.table.byStake[i].wrong + h.own.byStake[i].wrong > 0)) {
        firstWrong[k.id] = m;
        keep = true;
      }
    });
    const counts = r.hands.map(handCounts);
    summaries.push(matchSummary(counts));
    if (keep) recorded.push({ match: m, hash: hashState(r.s), hands: counts });
    onMatch?.(m + 1, hands);
  }
  const replay: StakesFixture['replay'] = [{ match: 0, why: 'the first match' }];
  const standard = firstWrong[STAKES[0].id];
  // The earliest wrong turn at any stake, the first stake in `STAKES` order on a tie.
  const earliest = STAKES.filter((k) => firstWrong[k.id] !== null).sort((a, b) => firstWrong[a.id]! - firstWrong[b.id]!)[0];
  const pick = standard !== null && standard < REPLAY_DEFAULT_WITHIN ? STAKES[0] : earliest;
  if (pick) {
    const why = `the first match with a wrong turn at ${stakeLabel(pick)}`;
    if (firstWrong[pick.id] === 0) replay[0].why += `, also ${why}`;
    else replay.push({ match: firstWrong[pick.id]!, why });
  }
  return {
    note: 'Written by `npm run sim -- --stakes --seed <series> --matches <n> --record`. The definition is in test/helpers/stakes.ts. Do not edit by hand.',
    series,
    matches,
    hands,
    stakes: STAKES.slice(),
    totals,
    firstWrong,
    replay,
    recorded,
    summaries,
  };
}

/** The lower and upper bounds of the 底100/台100 table-view rate of wrong turns that the plan expects (1 in 80 to 1 in 30). */
export const EXPECTED_CUSTOM_RATE: readonly [number, number] = [1 / 80, 1 / 30];

/** The lines `npm run sim -- --stakes` prints for a series. */
export function stakesReport(f: StakesFixture): string[] {
  const lines = [`stakes: ${f.matches} matches (${f.hands} hands) of four Club bots at the default table, series ${f.series}`];
  for (const view of VIEWS) {
    const t = f.totals[view];
    lines.push(`${view === 'table' ? 'table view (tiles the seat cannot see)' : "own view (4 less the copies in the seat's own hand and sets)"}: ${t.choices} ready choices`);
    f.stakes.forEach((k, i) => {
      const b = t.byStake[i];
      lines.push(
        `  ${stakeLabel(k).padEnd(11)} fastest fine ${b.fastestFine}, tie needs 台 ${b.tieNeedsTai} (${figureText(b.tieNeedsTai, t.choices)}), wrong ${b.wrong} (${figureText(b.wrong, t.choices)})`,
      );
    });
  }
  const i = f.stakes.findIndex((k) => k.basePoints === 100 && k.taiPoints === 100);
  const t = f.totals.table;
  const rate = t.byStake[i].wrong / Math.max(1, t.choices);
  const [lo, hi] = EXPECTED_CUSTOM_RATE;
  lines.push(
    `check: wrong at 底100/台100, table view, ${t.byStake[i].wrong} in ${t.choices}: ${rate >= lo && rate <= hi ? 'within the expected range' : 'OUTSIDE the expected range: stop and look'} (1 in 80 to 1 in 30)`,
  );
  lines.push(`first match with a wrong turn: ${f.stakes.map((k) => `${stakeLabel(k)} ${f.firstWrong[k.id] ?? 'none'}`).join(', ')}`);
  return lines;
}

/** The fixture as written to disk: numbers in short arrays on one line. */
export function stakesFixtureJson(f: StakesFixture): string {
  return `${JSON.stringify(f, null, 1).replace(/\[\s*([\d,\s]+?)\s*\]/g, (_, inner: string) => `[${inner.split(/\s*,\s*/).join(', ')}]`)}\n`;
}

/*
 * The search for a practice hand (`npm run sim -- --stakes --flips`): one hand whose right discard changes with the
 * stakes and does not change with how much of the wall is left.
 *
 * Every own-view ready choice that is wrong at one of 底100/台20, 底300/台100 and 底100/台100 in the series' turns is
 * rebuilt alone at seat 0 (`setup()`: the seat's hand and sets, its seat wind and the round's wind, no flowers, no
 * dealer streak, nothing else on the table, so the table view is the seat's own view). A rebuilt hand is a candidate
 * for a pair of those stakes when, judged on the rebuilt table, exactly one discard is within a tenth of the best at
 * each stake, the two are different tiles, and at one stake keeping the most tiles is wrong while at the other the
 * single fastest discard is the answer. A candidate passes when, at both stakes and at every count of draws left in
 * `FLIP_DRAWS`:
 *   (a) Pro's top discard (`rankDiscards` 'pro', the coach) is the stake's answer;
 *   (b) the review grades the answer best, good or choice, and every other ready discard inaccuracy or worse;
 *   (c) the judge's ratio (the other answer's score to this answer's) is under `VALUE_TOLERANCE`.
 * (c) does not depend on the wall, and holds by how a candidate is chosen; it is checked all the same.
 */
export const FLIP_DRAWS: readonly number[] = [8, 15, 20, 30, 40, 50, 60];
/** The stakes a practice hand is looked for between: 底100/台20, 底300/台100 and 底100/台100. */
export const FLIP_STAKES: readonly Stake[] = STAKES.filter((k) => k.id !== 'small');

/** A seat's hand and table, rebuilt to stand alone at seat 0. */
export interface RebuiltSeat {
  spec: SeatSpec;
  /** The dealer, counted from the seat (0 when the seat deals). */
  dealerSeat: number;
  prevailingWind: number;
}

export function rebuildSeat(s: GameState, seat: number): RebuiltSeat {
  const p = s.players[seat];
  return {
    spec: {
      hand: kindsToString(p.hand.map(kindOf)),
      melds: p.melds.map((m) => ({ type: m.type, tiles: kindsToString(m.tiles.map(kindOf)), concealed: m.concealed })),
    },
    dealerSeat: (s.dealerSeat - seat + 4) % 4,
    prevailingWind: s.prevailingWind,
  };
}

/** The rebuilt seat to discard at `stake` with `drawsLeft` draws left. */
export function rebuiltState(r: RebuiltSeat, stake: Pick<Stake, 'basePoints' | 'taiPoints'>, drawsLeft: number): GameState {
  const s = setup({ basePoints: stake.basePoints, taiPoints: stake.taiPoints }, [r.spec, '', '', ''], drawsLeft);
  // setup() makes seat 0 the dealer in the East round: set the seat's own table after it.
  s.dealerSeat = r.dealerSeat;
  s.prevailingWind = r.prevailingWind;
  return s;
}

export interface FlipCandidate {
  rebuilt: RebuiltSeat;
  /** The two stakes, the one where keeping the most tiles is wrong first. */
  stakes: [Stake, Stake];
  /** The single discard within a tenth at each stake. */
  answers: [Kind, Kind];
  /** Each discard's live tiles and score at the two stakes. */
  discards: { kind: Kind; live: number; scores: [number, number] }[];
  /** Where it was found. */
  source: string;
}

export interface FlipCheck {
  /** By stake (in the candidate's order), then by `FLIP_DRAWS`: Pro's top discard, and whether (a), (b) and (c) hold. */
  at: { pro: Kind; a: boolean; b: boolean; c: boolean; grades: string }[][];
  a: boolean;
  b: boolean;
  c: boolean;
}

const single = (c: StakesChoice, i: number): Kind | null => {
  const best = Math.max(...c.discards.map((d) => d.scores[i]));
  const within = c.discards.filter((d) => d.scores[i] >= VALUE_TOLERANCE * best);
  return within.length === 1 ? within[0].kind : null;
};

/** The candidates a rebuilt seat makes, one for each pair of `FLIP_STAKES` that it flips between. */
export function flipCandidates(r: RebuiltSeat, source: string): FlipCandidate[] {
  const choice = countReadyChoice(rebuiltState(r, FLIP_STAKES[0], 40), 0, FLIP_STAKES).table;
  if (!choice) return [];
  const out: FlipCandidate[] = [];
  FLIP_STAKES.forEach((wrongAt, i) => {
    if (choice.outcomes[i] !== 'wrong') return;
    FLIP_STAKES.forEach((fineAt, j) => {
      if (choice.outcomes[j] !== 'fastestFine') return;
      const x = single(choice, i);
      const y = single(choice, j);
      if (x === null || y === null || x === y) return;
      out.push({ rebuilt: r, stakes: [wrongAt, fineAt], answers: [x, y], discards: choice.discards.map((d) => ({ kind: d.kind, live: d.live, scores: [d.scores[i], d.scores[j]] })), source });
    });
  });
  return out;
}

const ACCEPTED: readonly MoveGrade[] = ['best', 'good', 'choice'];
const REJECTED: readonly MoveGrade[] = ['inaccuracy', 'mistake', 'blunder'];

/** Tests (a), (b) and (c) at both of the candidate's stakes and at every count in `FLIP_DRAWS`. */
export function checkFlip(c: FlipCandidate): FlipCheck {
  const at = c.stakes.map((stake, i) =>
    FLIP_DRAWS.map((draws) => {
      const s = rebuiltState(c.rebuilt, stake, draws);
      const answer = c.answers[i];
      const pro = rankDiscards(s, 0, 'pro')[0].kind;
      const grade = (k: Kind) => reviewDecision(s, 0, { type: 'discard', tile: s.players[0].hand.find((t) => kindOf(t) === k)! })?.grade;
      const mine = grade(answer);
      const others = c.discards.filter((d) => d.kind !== answer).map((d) => ({ kind: d.kind, grade: grade(d.kind) }));
      const score = (k: Kind) => c.discards.find((d) => d.kind === k)!.scores[i];
      return {
        pro,
        a: pro === answer,
        b: mine !== undefined && ACCEPTED.includes(mine) && others.every((o) => o.grade !== undefined && REJECTED.includes(o.grade)),
        c: score(c.answers[1 - i]) < VALUE_TOLERANCE * score(answer),
        grades: [`${kindInfo(answer).code} ${mine}`, ...others.map((o) => `${kindInfo(o.kind).code} ${o.grade}`)].join(', '),
      };
    }),
  );
  const all = (key: 'a' | 'b' | 'c') => at.every((row) => row.every((x) => x[key]));
  return { at, a: all('a'), b: all('b'), c: all('c') };
}

/** How many of a check's tests hold, over both stakes and every count: the nearest misses are reported first. */
export const flipChecksHeld = (f: FlipCheck): number => f.at.reduce((n, row) => n + row.reduce((m, x) => m + Number(x.a) + Number(x.b) + Number(x.c), 0), 0);

export interface FlipSearch {
  matches: number;
  hands: number;
  /** Own-view ready choices wrong at one of `FLIP_STAKES` in play: the seats rebuilt. */
  rebuilt: number;
  candidates: { candidate: FlipCandidate; check: FlipCheck }[];
}

/** Rebuild every own-view ready choice wrong at one of `FLIP_STAKES` in matches 0 to `matches - 1`, and check each candidate. */
export function runFlipSearch(series: string, matches: number, onMatch?: (done: number, found: number) => void): FlipSearch {
  const seen = new Set<string>();
  const out: FlipSearch = { matches, hands: 0, rebuilt: 0, candidates: [] };
  const flipIdx = FLIP_STAKES.map((k) => STAKES.indexOf(k));
  for (let m = 0; m < matches; m++) {
    const played = playStakesMatch(series, m, (s, seat, hand) => {
      const own = countReadyChoice(s, seat).own;
      if (!own || !flipIdx.some((i) => own.outcomes[i] === 'wrong')) return;
      const r = rebuildSeat(s, seat);
      const key = JSON.stringify(r);
      if (seen.has(key)) return;
      seen.add(key);
      out.rebuilt++;
      for (const candidate of flipCandidates(r, `${series}-${m}, hand ${hand}, seat ${seat}, ${drawsLeft(s)} draws left`)) out.candidates.push({ candidate, check: checkFlip(candidate) });
    });
    out.hands += played.hands;
    onMatch?.(m + 1, out.candidates.length);
  }
  return out;
}

/** The lines `npm run sim -- --stakes --flips` prints. */
export function flipReport(f: FlipSearch, top = 3): string[] {
  const n = f.candidates.length;
  const count = (p: (x: FlipCheck) => boolean) => f.candidates.filter((x) => p(x.check)).length;
  const lines = [
    `flips: ${f.matches} matches (${f.hands} hands), ${f.rebuilt} seats rebuilt, ${n} candidates`,
    `  at both stakes and all of ${FLIP_DRAWS.length} wall counts (${FLIP_DRAWS.join(', ')} draws left): (a) Pro throws the answer ${count((x) => x.a)}, (b) the review accepts it and rejects the rest ${count((x) => x.b)}, (c) the judge's ratio is outside the band ${count((x) => x.c)}`,
    `  (a) and (b) ${count((x) => x.a && x.b)}; all three ${count((x) => x.a && x.b && x.c)}`,
  ];
  // Each test at each side alone: the stake where keeping the most tiles is wrong, and the one where it is right.
  const side = (i: number, key: 'a' | 'b' | 'c') => f.candidates.filter((x) => x.check.at[i].every((y) => y[key])).length;
  for (const [i, name] of ['where keeping the most tiles is wrong', 'where it is right'].entries()) {
    lines.push(`  at the stake ${name}, at all wall counts: (a) ${side(i, 'a')}, (b) ${side(i, 'b')}, (c) ${side(i, 'c')}`);
  }
  // What the review calls the fastest discard where it is wrong, at every wall count of every candidate.
  const grades = new Map<string, number>();
  for (const { candidate: c, check } of f.candidates) {
    for (const x of check.at[0]) {
      const g = x.grades.split(', ').find((e) => e.startsWith(`${kindInfo(c.answers[1]).code} `))!.split(' ')[1];
      grades.set(g, (grades.get(g) ?? 0) + 1);
    }
  }
  lines.push(`  the review's grade for the fastest discard where it is wrong (every candidate and wall count): ${[...grades].map(([g, n]) => `${g} ${n}`).join(', ')}`);
  const pairs = new Map<string, number>();
  for (const { candidate: c } of f.candidates) pairs.set(`${stakeLabel(c.stakes[0])} against ${stakeLabel(c.stakes[1])}`, (pairs.get(`${stakeLabel(c.stakes[0])} against ${stakeLabel(c.stakes[1])}`) ?? 0) + 1);
  lines.push(`  candidates by stakes (wrong against right): ${[...pairs].map(([p, n]) => `${p} ${n}`).join(', ')}`);
  const sorted = f.candidates.slice().sort((x, y) => flipChecksHeld(y.check) - flipChecksHeld(x.check));
  for (const { candidate: c, check } of sorted.slice(0, top)) {
    const melds = (c.rebuilt.spec.melds ?? []).map((m) => `${m.concealed ? 'concealed ' : ''}${m.tiles}`).join(' + ');
    lines.push(`  ${c.source}: ${c.rebuilt.spec.hand}${melds ? ` | sets ${melds}` : ''}; dealer ${c.rebuilt.dealerSeat} from the seat, round wind ${c.rebuilt.prevailingWind}`);
    lines.push(`    ${c.discards.map((d) => `${kindInfo(d.kind).code}: ${d.live} tiles, ${d.scores[0]} at ${stakeLabel(c.stakes[0])}, ${d.scores[1]} at ${stakeLabel(c.stakes[1])}`).join('; ')}`);
    c.stakes.forEach((k, i) => {
      lines.push(
        `    ${stakeLabel(k)} answer ${kindInfo(c.answers[i]).code}: ${check.at[i].map((x, d) => `${FLIP_DRAWS[d]} ${x.a ? 'a' : '-'}${x.b ? 'b' : '-'}${x.c ? 'c' : '-'} (Pro ${kindInfo(x.pro).code}; ${x.grades})`).join(' | ')}`,
      );
    });
  }
  return lines;
}
