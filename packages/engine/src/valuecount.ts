/**
 * The count the Keep the 台 (value) puzzles judge a ready wait by, in one place, so the puzzles (puzzlevalue.ts) and
 * the hand review (review.ts) count the same way. A wait's count is the sum over its live winning tiles of what a win
 * on each pays: 底 + 台 × 台值, a quarter of the wins self-drawn (all three other players pay) and the rest on a
 * discard (one player pays). The 台 are the ones the table's scorer shows for the win (`scoreWin`), so a dealer's
 * win counts 莊家 and 連莊, and any other seat's does not. Not on a bot's decision path.
 */
import type { RuleSet } from './rules';

/**
 * Share of wins that are self-drawn when judging a wait: measured at 24% on Club-bot tables
 * (`npm run sim`), rounded to a quarter. A self-drawn win is paid by all three other seats.
 */
export const VALUE_SELF_DRAW_SHARE = 0.25;
/** Discards whose expected score is at least this share of the best one's all count as right. */
export const VALUE_TOLERANCE = 0.9;

/**
 * What one live copy of a winning tile adds to a wait's count: a win on it on a discard (`taiDiscard`) and self-drawn
 * (`taiSelf`), each in the 台 the table shows, mixed by `VALUE_SELF_DRAW_SHARE`.
 */
export function valueTileScore(rules: Pick<RuleSet, 'basePoints' | 'taiPoints'>, taiDiscard: number, taiSelf: number): number {
  return (1 - VALUE_SELF_DRAW_SHARE) * (rules.basePoints + rules.taiPoints * taiDiscard) + VALUE_SELF_DRAW_SHARE * 3 * (rules.basePoints + rules.taiPoints * taiSelf);
}
