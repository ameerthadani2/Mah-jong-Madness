/**
 * The review's grade for a ready tile that keeps the wait worth more and nearly as many winning tiles as the coach's.
 * Within 5 percent of the coach's tiles, as close to ready and not clearly less safe, it is "as good as" the coach's
 * (grade best) when the coach's lead in expected points is also within a twentieth of what its own wait is expected to
 * win (`READY_EVEN`) and the value puzzles accept the wait; otherwise, it is the player's call (`valueWait`).
 *
 * Two ready waits within 5 percent need the coach's to keep 20 live tiles or more (19 against 20). No hand in 6,000 of
 * four Club bots has two such waits, nor any hand of an exhaustive search (one suit with up to two exposed honour pongs,
 * or one suit with one of 19 small groups of other tiles and up to one), so this test builds the case from a real `valueWait` position (step 33 of adopt-find-310, seat 3, pinned in
 * review_lessons.test.ts): the coach's ranking is the engine's own, with only the two tiles' counts of winning tiles
 * changed. Everything else the review reads (the waits, what they pay, safety and the puzzles' count) is the position's.
 */
import { describe, expect, it, vi } from 'vitest';
import * as bot from '../src/bot';
import { applyAction, chooseAction, kindInfo, kindOf, newGame, reviewDecision, type GameState } from '../src/index';

/** The counts of winning tiles the coach's ranking reports, by tile code; null leaves the ranking as it is. */
let counts: Record<string, number> | null = null;
/** When set, the coach's lead over the player's 8m, in expected points (the 8m's score is set below the 2m's by it). */
let lead: number | null = null;

vi.mock('../src/bot', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/bot')>();
  return {
    ...real,
    rankDiscards: (...args: Parameters<typeof real.rankDiscards>) =>
      real.rankDiscards(...args).map((o, _i, all) => {
        let out = counts && kindInfo(o.kind).code in counts ? { ...o, acceptance: counts[kindInfo(o.kind).code] } : o;
        if (lead !== null && kindInfo(o.kind).code === '8m') out = { ...out, score: all[0].score - lead };
        return out;
      }),
  };
});

function playedTo(seed: string, steps: number): GameState {
  let s = newGame(seed);
  for (let step = 0; step < steps; step++) {
    for (let seat = 0; seat < 4; seat++) {
      const a = chooseAction(s, seat, { skill: 'club', seed: `run${seat}` });
      if (a) {
        s = applyAction(s, seat, a);
        break;
      }
    }
  }
  return s;
}

describe('a ready tile that keeps the wait worth more and nearly as many tiles', () => {
  const s = playedTo('adopt-find-310', 33);
  const throwing = (code: string) => reviewDecision(s, 3, { type: 'discard', tile: s.players[3].hand.find((t) => kindInfo(kindOf(t)).code === code)! })!;

  it('is the player’s call at the position as it is: 4 winning tiles against the coach’s 5', () => {
    counts = null;
    expect(bot.rankDiscards(s, 3, 'pro')[0].kind).toBe(kindOf(s.players[3].hand.find((t) => kindInfo(kindOf(t)).code === '2m')!));
    const m = throwing('8m');
    expect([m.grade, m.reasonKey]).toEqual(['choice', 'review.discard.valueWait']);
  });

  it('is as good as the coach’s at 19 against 20 only when the coach’s lead is within a twentieth, and the player’s call otherwise', () => {
    // The coach's lead at the position is 7.9 points, over a twentieth of the 118.6 its own wait is expected to win.
    counts = { '8m': 19, '2m': 20 };
    lead = null;
    expect([throwing('8m').grade, throwing('8m').reasonKey]).toEqual(['choice', 'review.discard.valueWait']);
    lead = 1;
    const near = throwing('8m');
    expect([near.grade, near.reasonKey]).toEqual(['best', 'review.discard.asGood']);
    expect(near.explanation).toBe('Discarding 八萬 was as good as the coach’s 二萬: as close to ready, with about as many tiles that improve your hand, and about as safe.');
    counts = { '8m': 18, '2m': 20 };
    const off = throwing('8m');
    expect([off.grade, off.reasonKey]).toEqual(['choice', 'review.discard.valueWait']);
    counts = null;
    lead = null;
  });
});
