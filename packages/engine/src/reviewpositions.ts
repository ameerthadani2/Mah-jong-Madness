/**
 * The table as one seat saw it at chosen moves of a hand, so a review's verdict can be kept and asked again later.
 *
 * A kept position is the seat's own view (`viewFor`): its own tiles, every face-up set and discard, and only the
 * count of the wall. It holds no other seat's concealed tiles and nothing of the wall's order. The review grades a
 * move from that view alone the same as from the full table (test/review_positions.test.ts checks it on played
 * hands), so `gradeKeptView` can ask the question again without the seed.
 *
 * Nothing the bots, the coach or the review use imports this file.
 */
import { applyAction, dealFromSnapshot, type Action, type LoggedAction, type MatchSnapshot } from './game';
import { reviewDecision, type ReviewedMove } from './review';
import { type RuleSet } from './rules';
import { viewFor, viewToState, type TableView } from './view';

/** One kept position: the log number of the move and the seat's view just before it. */
export interface SeatPosition {
  n: number;
  view: TableView;
}

/**
 * Replays a hand as `reviewHand` does and returns `seat`'s view just before each of its moves whose log number is in
 * `ns`, in log order. A number that is not one of `seat`'s moves, or comes after the hand ended, gives nothing.
 */
export function seatViewsAt(snapshot: MatchSnapshot, seed: string, rules: RuleSet, log: readonly LoggedAction[], seat: number, ns: readonly number[]): SeatPosition[] {
  const wanted = new Set(ns);
  const out: SeatPosition[] = [];
  let s = dealFromSnapshot(snapshot, seed, rules);
  for (const entry of log) {
    if (out.length === wanted.size) break;
    if (entry.seat === seat && s.phase !== 'ended' && wanted.has(entry.n)) out.push({ n: entry.n, view: viewFor(s, seat) });
    s = applyAction(s, entry.seat, entry.action);
  }
  return out;
}

/** How the review grades `actual` from a kept view alone (null when the move was forced). */
export function gradeKeptView(view: TableView, actual: Action): ReviewedMove | null {
  return reviewDecision(viewToState(view), view.viewerSeat, actual);
}
