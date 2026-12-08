/**
 * How often the coach's own tile falls outside a puzzle's accepted answers, bounded so it cannot grow unnoticed.
 *
 * The coach plays Pro's policy: speed (counting the tiles other players' discards can bring) and safety, and it
 * does not weigh 台. The puzzles judge by their own rules: the discard puzzles by plain efficiency, the value
 * puzzles by what each wait is worth in 台, the defence puzzles by the read the Club bots use. So the coach
 * differs from them sometimes, by design, most of all on value puzzles; the app says so on every value puzzle
 * (puzzles.value.intro) and the flush and value-pair lessons say it too. Measured on 8 December 2026 over the
 * 2027 dailies and 900 puzzles of each type (pz-0 to pz-299, difficulties 1 to 3): dailies 9 of 365 (2.5%),
 * discard 39 of 900 (4.3%), value 186 of 900 (20.7%), defence 158 of 900 (17.6%). The previous coach, with its
 * flush and 台 terms: 3, 13, 123 and 209. This test runs a smaller sample (on it: 3 of 120, 13 of 300, 62 of
 * 300, 57 of 300) and fails above those rates with a little slack (docs/ARCHITECTURE.md).
 *
 * These are rates of a mid-hand coach. The discard and value puzzles show no wall, so their tables here are built
 * with 40 draws left (as coach_puzzles.test.ts builds them), and the coach's choice depends on that: late in the
 * hand it parts from plain efficiency much more often. A one-off run on 8 December 2026 over
 * the same 300 discard puzzles: 13 outside at 40 draws and at 80, 78 at 10. Value puzzles: 20.7% at 40 and 80
 * draws, 22.7% at 10 (300 each). The late-wall sample below has its own bound, so a drift late in the hand is
 * noticed too. The defence puzzles show every discard row, and their tables count the draws left from them.
 */
import { describe, expect, it } from 'vitest';
import {
  checkDefenceAnswer,
  checkDiscardAnswer,
  checkValueAnswer,
  dailyPuzzle,
  DEFAULT_RULES,
  defencePuzzle,
  discardPuzzle,
  kindsToString,
  rankDiscards,
  valuePuzzle,
  type DefencePuzzle,
  type DiscardPuzzle,
  type GameState,
  type Kind,
  type Meld,
  type PuzzleDifficulty,
  type PuzzleMeld,
  type ValuePuzzle,
} from '../src/index';
import { setup } from './helpers/state';
import { testLimit } from './helpers/timing';

/** The highest share of puzzles of each type whose accepted answers may leave out the coach's tile. */
const BOUND = { daily: 0.035, discard: 0.055, discardLate: 0.3, value: 0.24, defence: 0.21 };

const coachTile = (s: GameState): Kind => rankDiscards(s, 0, 'pro')[0].kind;

/** A discard puzzle shows the hand alone (as coach_puzzles.test.ts coaches it), here with 40 draws left. */
const handOnly = (p: DiscardPuzzle): GameState => setup({}, [kindsToString(p.hand), '', '', ''], 40);

/** The same table with 10 draws left, late in the hand. */
const handOnlyLate = (p: DiscardPuzzle): GameState => setup({}, [kindsToString(p.hand), '', '', ''], 10);

/** A value puzzle shows the hand, its sets, the dealer and the round wind. */
function valueTable(p: ValuePuzzle): GameState {
  const melds = p.melds.map((m: PuzzleMeld) => ({ type: m.type, tiles: kindsToString(m.kinds), concealed: m.concealed }));
  const s = setup({}, [{ hand: kindsToString(p.hand), melds }, '', '', ''], 40);
  return { ...s, dealerSeat: p.dealerSeat, prevailingWind: p.prevailingWind };
}

/** A defence puzzle shows every seat's sets and discards and your hand (review_puzzles.test.ts, tableFromView). */
function defenceTable(p: DefencePuzzle): GameState {
  const ids = (kinds: Kind[]) => kinds.map((k) => k * 4);
  const meld = (m: PuzzleMeld): Meld => ({ type: m.type, tiles: ids(m.kinds), concealed: m.concealed, from: m.from });
  const players = [0, 1, 2, 3].map((seat) => {
    const v = p.opponents.find((o) => o.seat === seat);
    return { hand: seat === 0 ? ids(p.hand) : [], melds: v ? v.melds.map(meld) : [], flowers: [], discards: ids(seat === 0 ? p.ownDiscards : v!.discards), passedWin: false, draws: 0 };
  });
  return { players, rules: DEFAULT_RULES, dealerSeat: 0, dealerStreak: 0, prevailingWind: 0, turn: 0, phase: 'discard' } as unknown as GameState;
}

function generate<T>(gen: (seed: string, d: PuzzleDifficulty) => T, seeds: number): T[] {
  const out: T[] = [];
  for (const d of [1, 2, 3] as const) for (let i = 0; i < seeds; i++) out.push(gen(`pz-${i}`, d));
  return out;
}

function outside<T>(puzzles: readonly T[], table: (p: T) => GameState, accepted: (p: T, k: Kind) => boolean): number {
  return puzzles.filter((p) => !accepted(p, coachTile(table(p)))).length;
}

describe("the coach's tile and the puzzles' accepted answers", () => {
  it('dailies: the coach is outside the accepted answers of at most 3.5%', () => {
    const dailies = Array.from({ length: 120 }, (_, i) => dailyPuzzle(new Date(Date.UTC(2027, 0, 1 + i, 12))));
    const n = outside(dailies, handOnly, checkDiscardAnswer);
    expect(n / dailies.length).toBeLessThanOrEqual(BOUND.daily);
  }, testLimit(60_000));

  it('discard puzzles: at most 5.5%', () => {
    const list = generate(discardPuzzle, 100);
    expect(outside(list, handOnly, checkDiscardAnswer) / list.length).toBeLessThanOrEqual(BOUND.discard);
  }, testLimit(60_000));

  it('discard puzzles late in the hand (10 draws left): at most 30%, because late in the hand the coach parts more often from plain efficiency', () => {
    const list = generate(discardPuzzle, 100);
    expect(outside(list, handOnlyLate, checkDiscardAnswer) / list.length).toBeLessThanOrEqual(BOUND.discardLate);
  }, testLimit(60_000));

  it('value puzzles: at most 24%, because the coach does not weigh 台', () => {
    const list = generate(valuePuzzle, 100);
    expect(outside(list, valueTable, checkValueAnswer) / list.length).toBeLessThanOrEqual(BOUND.value);
  }, testLimit(60_000));

  it('defence puzzles: at most 21%, because the coach weighs its own read and speed', () => {
    const list = generate(defencePuzzle, 100);
    expect(outside(list, defenceTable, checkDefenceAnswer) / list.length).toBeLessThanOrEqual(BOUND.defence);
  }, testLimit(60_000));
});
