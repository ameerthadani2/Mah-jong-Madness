/**
 * How often the coach's own tile falls outside a puzzle's accepted answers, bounded so it cannot grow unnoticed.
 *
 * The coach plays Pro's policy: speed (counting the tiles other players' discards can bring) and safety, and, once a
 * discard leaves the hand ready, what each wait is worth (every winning tile scored as the table scores it). The
 * puzzles judge by their own rules: the discard puzzles by plain efficiency, the value puzzles by a wait's live tiles
 * times what a win pays (a quarter self-drawn, any discard within a tenth of the best), the defence puzzles by the
 * read the Club bots use. Measured on 8 December 2026 over the 2027 dailies and 900 puzzles of each type (pz-0 to
 * pz-299, difficulties 1 to 3): dailies 9 of 365 (2.5%), discard 37 of 900 (4.1%), value 32 of 900 (3.6%), defence
 * 158 of 900 (17.6%). The previous Pro, which gave every ready wait one value: 9, 39, 186 and 158. Every value puzzle
 * the coach still differs on is a medium or hard one, and its tile scores 75 to 90% of the answer by the puzzle's
 * count. In 29 of the 32 the coach's own count of tiles times what they pay agrees with the puzzle, and its chance of
 * winning decides: that grows more slowly than the tiles left, so the coach gives up tiles for a bigger win sooner
 * than the puzzle's count does. In the other 3, how often each tile is thrown (and so comes, and is self-drawn)
 * decided. The app says so on every value puzzle
 * (puzzles.value.intro). This test runs a smaller sample (on
 * it: 3 of 120, 12 of 300, 15 of 300, 57 of 300) and fails above those rates with a little slack
 * (docs/ARCHITECTURE.md).
 *
 * These are rates of a mid-hand coach. The discard and value puzzles show no wall, so their tables here are built
 * with 40 draws left (as coach_puzzles.test.ts builds them), and the coach's choice depends on that: late in the
 * hand it parts from plain efficiency much more often. At 10 draws left: 233 of the 900 discard puzzles (77 of the
 * 300 here). The late-wall sample below has its own bound, so a drift late in the hand is noticed too. The defence
 * puzzles show every discard row, and their tables count the draws left from them.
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
const BOUND = { daily: 0.035, discard: 0.05, discardLate: 0.28, value: 0.07, defence: 0.21 };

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

  it('discard puzzles: at most 5%', () => {
    const list = generate(discardPuzzle, 100);
    expect(outside(list, handOnly, checkDiscardAnswer) / list.length).toBeLessThanOrEqual(BOUND.discard);
  }, testLimit(60_000));

  it('discard puzzles late in the hand (10 draws left): at most 28%, because late in the hand the coach parts more often from plain efficiency', () => {
    const list = generate(discardPuzzle, 100);
    expect(outside(list, handOnlyLate, checkDiscardAnswer) / list.length).toBeLessThanOrEqual(BOUND.discardLate);
  }, testLimit(60_000));

  it('value puzzles: at most 7%, where the coach keeps a smaller wait for a bigger win sooner than the puzzle’s count', () => {
    const list = generate(valuePuzzle, 100);
    expect(outside(list, valueTable, checkValueAnswer) / list.length).toBeLessThanOrEqual(BOUND.value);
  }, testLimit(60_000));

  it('defence puzzles: at most 21%, because the coach weighs its own read and speed', () => {
    const list = generate(defencePuzzle, 100);
    expect(outside(list, defenceTable, checkDefenceAnswer) / list.length).toBeLessThanOrEqual(BOUND.defence);
  }, testLimit(60_000));
});
