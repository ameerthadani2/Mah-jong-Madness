/**
 * What each review line about two ready discards claims, checked clause by clause from the coach's raw numbers,
 * written separately from the conditions in `READY_LINES` (review.ts) so that a check does not merely repeat the
 * chooser; and the same for the coach's hint for a ready tile that keeps fewer winning tiles (`READY_HINTS` in
 * hints.ts). `test/review_lessons.test.ts` and `scripts/review-scan.ts` both run it on every line they see.
 */
import {
  likeliestReady,
  LOOKS_READY,
  REVIEW_DANGER_GAP,
  READY_EVEN,
  tradeKind,
  tradeParts,
  valuePuzzleCount,
  VALUE_TOLERANCE,
  waitWorth,
  type DiscardAdvice,
  type GameState,
} from '../../src/index';

/** The coach's chance of winning times what a win pays, for a ready discard. */
const product = (d: DiscardAdvice): number => d.winChance! * d.winValue!;

/** Live winning tiles weighted by how often each comes, times what a win on each pays. */
export const frequencyCount = (s: GameState, seat: number, d: DiscardAdvice): number =>
  waitWorth(s, seat, d).waits.reduce((a, w) => a + w.weight * w.points, 0);

/**
 * The clauses of the line `key` (without its `review.discard.` prefix) that are false for the player's `mine` against
 * the coach's `top`; for the coach's own tile (`mine` is `top`), against the most efficient `eff`. Empty when every
 * clause holds, and for a line that states no reason between two waits.
 */
export function readyClaimFailures(s: GameState, seat: number, key: string, mine: DiscardAdvice, top: DiscardAdvice, eff: DiscardAdvice): string[] {
  const bad: string[] = [];
  const need = (ok: boolean, clause: string): void => {
    if (!ok) bad.push(clause);
  };
  const pz = (d: DiscardAdvice) => valuePuzzleCount(s, seat, d);
  const pays = (d: DiscardAdvice) => waitWorth(s, seat, d).points;
  /** "By its count the two waits come out about even" and the coach's is not already ahead on it. */
  const closeEven = (a: DiscardAdvice, b: DiscardAdvice): void => {
    need(Math.abs(product(a) - product(b)) <= READY_EVEN * Math.max(product(a), product(b)), 'the products are within a twentieth');
    need(product(a) <= product(b), 'the product does not already favour the coach');
  };
  switch (key) {
    case 'coachWorthMore':
    case 'coachSaferWorthMore':
    case 'coachSaferWorthMoreAlone':
    case 'coachSaferWorthMoreTie': {
      // "X leaves more winning tiles, but the wait after yours is worth more", with the pays shown.
      need(eff.acceptance > top.acceptance, 'the efficient tile leaves more winning tiles');
      need(top.winValue! > eff.winValue!, 'a win pays more on the coach’s wait');
      need(pays(top) > pays(eff), 'the pays shown favour the coach’s wait');
      need(tradeKind(top, eff) === (key === 'coachWorthMore' ? 'value' : 'saferValue'), 'tradeKind');
      if (key === 'coachWorthMore') return bad;
      const parts = tradeParts(top, eff);
      // "Less likely to give another player a win".
      need(eff.danger - top.danger >= REVIEW_DANGER_GAP, 'clearly safer');
      const valueAlone = parts.speed + parts.value;
      const safetyAlone = parts.speed + parts.safety;
      const together = parts.speed + parts.value + parts.safety;
      if (key === 'coachSaferWorthMore') {
        // "Neither edge alone would have made up for the extra tiles; together they did."
        need(valueAlone <= 0, 'the bigger win alone falls short');
        need(product(top) <= product(eff), 'the products do not favour the coach (the bigger win alone, at any valuation)');
        need(safetyAlone <= 0, 'safety alone falls short');
        need(together > 0, 'together they make up for the tiles');
      } else if (key === 'coachSaferWorthMoreAlone') {
        // "Even one of these edges alone would have made up for the extra tiles."
        need(parts.value > 0 && parts.safety > 0, 'both edges are positive');
        // At either wait's value of a win: the lost speed costs more at the coach's own, larger one.
        const speedAtCoachs = (top.winChance! - eff.winChance!) * top.winValue! * (1 - eff.danger);
        need(valueAlone > 0 || Math.min(safetyAlone, speedAtCoachs + parts.safety) > 0, 'one edge alone makes up for the tiles, at either wait’s value');
      } else {
        // "Neither edge alone, nor the two together ...; the coach's order for close tiles made up the rest."
        need(parts.value > 0 && parts.safety > 0, 'both edges are positive');
        need(together <= 0, 'the two together fall short');
        need(parts.tieBreak > 0 && top.score > eff.score, 'the tie-breaks make up the rest');
      }
      return bad;
    }
    case 'valueWait':
    case 'valueWaitAsMuch':
      // "A win pays more on yours; counting how often each tile comes, the coach judged the wider wait worth more."
      need(top.acceptance > mine.acceptance, 'the coach’s wait is wider');
      need(mine.winValue! > top.winValue! && pays(mine) > pays(top), 'a win pays more on the player’s wait');
      need(frequencyCount(s, seat, top) > frequencyCount(s, seat, mine), 'the frequency count favours the coach');
      need(product(top) > product(mine), 'the product favours the coach');
      need(pz(mine) >= VALUE_TOLERANCE * pz(top), 'the puzzles accept the wait');
      if (key === 'valueWait') need(pz(mine) < pz(top), 'the puzzles put it under the coach’s');
      else need(pz(mine) >= pz(top), 'the puzzles put it at least level');
      return bad;
    case 'smallerWait':
    case 'smallerWaitOften':
      // "About as many winning tiles as the coach's, but a smaller win; by the puzzles' count the coach's wait is
      // clearly worth more" (Often: "and its winning tiles also come more often").
      need(mine.acceptance <= top.acceptance && mine.acceptance >= 0.95 * top.acceptance, 'about as many tiles, no more');
      need(top.winValue! > mine.winValue! && pays(top) > pays(mine), 'a smaller win');
      need(pz(mine) < VALUE_TOLERANCE * pz(top), 'the puzzles reject the wait');
      if (key === 'smallerWaitOften') need(top.winChance! > mine.winChance!, 'the coach’s tiles come more often');
      return bad;
    case 'asGood':
    case 'asGoodSafer':
    case 'asGoodWider':
    case 'asGoodWiderSafer':
      // "As good as the coach's": the coach's lead within a twentieth of its expected points, accepted by the puzzles,
      // "about as safe" (within the gap either way) or, the Safer forms, "less likely to give another player a win";
      // asGood "about as many tiles" (95 to 105 percent), asGoodWider "more winning tiles".
      need(top.score - mine.score <= READY_EVEN * product(top), 'the coach’s lead is within a twentieth');
      need(pz(mine) >= VALUE_TOLERANCE * pz(top), 'the puzzles accept the wait');
      if (key.endsWith('Safer')) need(top.danger - mine.danger >= REVIEW_DANGER_GAP, 'less likely to give another player a win');
      else need(Math.abs(mine.danger - top.danger) < REVIEW_DANGER_GAP, 'about as safe');
      if (key.startsWith('asGoodWider')) need(mine.acceptance > 1.05 * top.acceptance, 'more winning tiles');
      else need(mine.acceptance >= 0.95 * top.acceptance && mine.acceptance <= 1.05 * top.acceptance, 'about as many tiles');
      return bad;
    case 'readyFaster':
    case 'readyCountAhead':
      if (key === 'readyFaster') need(top.winChance! > mine.winChance!, 'the coach’s tiles come more often');
      need(product(top) > product(mine), 'the product favours the coach');
      return bad;
    case 'readyCloseSafer':
    case 'readyClose':
    case 'readyCloseBoth': {
      // "By its count the two waits come out about even", and what tipped it.
      closeEven(top, mine);
      const parts = tradeParts(top, mine);
      if (key !== 'readyClose') {
        need(top.danger < mine.danger && mine.danger - top.danger < REVIEW_DANGER_GAP && parts.safety > 0, 'slightly safer');
      }
      if (key === 'readyCloseSafer') need(parts.speed + parts.value + parts.safety > 0 && parts.safety >= parts.tieBreak, 'the safety edge tipped it');
      if (key !== 'readyCloseSafer') need(parts.tieBreak > 0, 'the tie-breaks are positive');
      if (key === 'readyClose') need(parts.speed + parts.value + parts.tieBreak > 0 && parts.tieBreak >= parts.safety, 'the tie-breaks tipped it');
      // "The two together tipped it": neither alone keeps the coach's tile ahead, and it is ahead.
      if (key === 'readyCloseBoth') {
        need(parts.speed + parts.value + parts.safety <= 0 && parts.speed + parts.value + parts.tieBreak <= 0, 'neither the safety edge nor the tie-breaks alone tipped it');
        need(top.score > mine.score, 'together they tipped it');
      }
      return bad;
    }
    case 'readyAhead':
    case 'coachReadyAhead':
      // "The coach's count puts its tile first."
      need(top.score >= (key === 'readyAhead' ? mine : eff).score, 'the coach’s count puts its tile first');
      return bad;
    case 'lessSafe':
    case 'lessSafeQuiet':
      need(mine.danger - top.danger >= REVIEW_DANGER_GAP, 'clearly less safe');
      return bad;
    case 'lessAcceptance':
      need(mine.acceptance < top.acceptance, 'fewer tiles');
      return bad;
    default: {
      if (!key.startsWith('widerWait')) return bad;
      // The wider wait: "fewer tiles, but a win pays about X against about Y".
      need(mine.acceptance > top.acceptance, 'the player’s wait is wider');
      need(top.winValue! > mine.winValue! && pays(top) > pays(mine), 'a win pays more on the coach’s wait');
      if (key === 'widerWait') {
        need(pz(mine) >= VALUE_TOLERANCE * pz(top) && pz(mine) < pz(top), 'the puzzles put it from nine tenths to under the coach’s');
        // "It judged that worth more."
        need(product(top) > product(mine), 'the product favours the coach');
      }
      if (key.startsWith('widerWaitAsMuch')) {
        // "By their count your wait is worth at least as much."
        need(pz(mine) >= pz(top), 'the puzzles put it at least level');
        need(tradeKind(top, mine) === 'value', 'tradeKind');
      }
      // "It reckons your chance of winning, which grows more slowly than the number of tiles, so it gives up tiles for a
      // bigger win": the win chance of the wider wait is up by less than its tiles are, and the product favours the coach.
      if (key === 'widerWaitAsMuch') {
        need(mine.winChance! / top.winChance! < mine.acceptance / top.acceptance, 'the chance grows more slowly than the tiles');
        need(product(top) > product(mine), 'the product favours the coach');
      }
      // "By its count its own wait still comes out ahead" (the win chance kept pace with the tiles).
      if (key === 'widerWaitAsMuchAhead') need(product(top) > product(mine), 'the product favours the coach');
      // "By its count the two waits come out about even", and what tipped it.
      if (key === 'widerWaitAsMuchClose' || key === 'widerWaitAsMuchCloseSafer') {
        closeEven(top, mine);
        const parts = tradeParts(top, mine);
        if (key === 'widerWaitAsMuchCloseSafer') need(top.danger < mine.danger && parts.safety > 0 && parts.safety >= parts.tieBreak, 'the safety edge tipped it');
        else need(parts.tieBreak > 0 && parts.tieBreak >= parts.safety, 'the tie-breaks tipped it');
      }
      if (key === 'widerWaitSmaller') need(pz(mine) < VALUE_TOLERANCE * pz(top), 'the puzzles reject the wait');
      if (key.startsWith('widerWaitLessSafe')) {
        need(mine.danger - top.danger >= REVIEW_DANGER_GAP, 'clearly less safe');
        need(tradeKind(top, mine) === (key === 'widerWaitLessSafeValue' ? 'value' : 'saferValue'), 'tradeKind');
        const parts = tradeParts(top, mine);
        // "The two together" did, or did not quite, without the tie-breaks; "the bigger win alone".
        if (key === 'widerWaitLessSafe') need(parts.speed + parts.value + parts.safety > 0, 'together they did');
        if (key === 'widerWaitLessSafeTie') need(parts.speed + parts.value + parts.safety <= 0 && parts.tieBreak > 0, 'together with the tie-breaks');
        if (key === 'widerWaitLessSafeValue') need(product(top) > product(mine), 'the bigger win alone');
      }
      return bad;
    }
  }
}

/**
 * The clauses of an "as good as the coach's" line away from ready (`key` without its `review.discard.` prefix) that are
 * false for the player's `mine` against the coach's `top`: "as close to ready", "about as many" improving tiles (95 to
 * 105 percent of the coach's) or "more" (over 105 percent), and "about as safe" (the two chances of dealing in within
 * REVIEW_DANGER_GAP either way) or, the Safer forms, "less likely to give another player a win". Empty for other keys.
 */
export function awayClaimFailures(key: string, mine: DiscardAdvice, top: DiscardAdvice): string[] {
  if (!key.startsWith('asGood')) return [];
  const bad: string[] = [];
  const need = (ok: boolean, clause: string): void => {
    if (!ok) bad.push(clause);
  };
  need((mine.rank ?? mine.shanten) === (top.rank ?? top.shanten), 'as close to ready');
  if (key.startsWith('asGoodMore')) need(mine.acceptance > 1.05 * top.acceptance, 'more tiles that improve your hand');
  else need(mine.acceptance >= 0.95 * top.acceptance && mine.acceptance <= 1.05 * top.acceptance, 'about as many tiles');
  if (key.endsWith('Safer')) need(top.danger - mine.danger >= REVIEW_DANGER_GAP, 'less likely to give another player a win');
  else need(Math.abs(mine.danger - top.danger) < REVIEW_DANGER_GAP, 'about as safe');
  return bad;
}

/** The review line for the coach's own tile that says the same of the two edges as each coach's hint. */
const SAME_AS_REVIEW: Record<string, string> = {
  worthMoreReady: 'coachWorthMore',
  saferWorthMoreReady: 'coachSaferWorthMore',
  saferWorthMoreReadyAlone: 'coachSaferWorthMoreAlone',
  saferWorthMoreReadyTie: 'coachSaferWorthMoreTie',
};

/**
 * The clauses of the coach's hint `key` (without its `hint.discard.` prefix) for its ready tile `top` against the most
 * efficient ready discard `eff` that are false; empty when every clause holds. Unknown keys fail.
 */
export function readyHintClaimFailures(s: GameState, seat: number, key: string, top: DiscardAdvice, eff: DiscardAdvice): string[] {
  const bad: string[] = [];
  const need = (ok: boolean, clause: string): void => {
    if (!ok) bad.push(clause);
  };
  // "You keep fewer winning tiles"; "throwing X would wait on ...: N more" (or "would leave you more winning tiles").
  need(top.shanten === 0 && eff.shanten === 0, 'both discards leave the hand ready');
  need(eff.acceptance > top.acceptance, 'the efficient tile keeps more winning tiles');
  const clearlySafer = eff.danger - top.danger >= REVIEW_DANGER_GAP;
  const chancesEven = Math.abs(top.winChance! - eff.winChance!) <= READY_EVEN * Math.max(top.winChance!, eff.winChance!);
  const review = SAME_AS_REVIEW[key];
  if (review) return [...bad, ...readyClaimFailures(s, seat, review, top, top, eff)];
  switch (key) {
    case 'saferWorthMoreReadyAhead':
      // "It is less likely to give another player a win, and a win is worth more"; "the coach's count puts this tile first".
      need(clearlySafer, 'clearly safer');
      need(top.winValue! > eff.winValue! && waitWorth(s, seat, top).points > waitWorth(s, seat, eff).points, 'a win pays more, as shown');
      need(top.score >= eff.score, 'the coach’s count puts its tile first');
      return bad;
    case 'fewerReadyAhead':
      need(top.score >= eff.score, 'the coach’s count puts its tile first');
      return bad;
    case 'saferReady':
    case 'saferQuietReady':
      // "It is the safer tile" / "less likely to give another player a win"; "an opponent may be close to ready".
      need(clearlySafer, 'clearly safer');
      need((likeliestReady(s, seat) >= LOOKS_READY) === (key === 'saferReady'), 'an opponent may be close to ready, or nobody is');
      return bad;
    case 'claimableReady':
      // "The tiles you then need are easier to get from other players' discards": a higher claim-aware win chance.
      need(top.winChance! > eff.winChance!, 'its winning tiles come more often');
      return bad;
    case 'closeCallReady':
    case 'closeCallSaferReady':
      // "Your chances are about the same either way", and "slightly less likely" or "the coach lets this one go first".
      need(chancesEven, 'the chances of winning are within a twentieth');
      if (key === 'closeCallSaferReady') need(top.danger < eff.danger && !clearlySafer, 'slightly safer');
      need(top.score >= eff.score, 'the coach lets its tile go first');
      return bad;
    default:
      return [...bad, 'no clauses for this line'];
  }
}
