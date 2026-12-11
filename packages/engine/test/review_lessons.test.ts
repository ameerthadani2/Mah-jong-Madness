/**
 * The hand review agrees with the lessons. A move a lesson teaches as the player's own judgement is never
 * graded a mistake: a fold, two or more from ready, against a player who looks ready, to a tile clearly safer than
 * the coach's (defence, "When to fold, when to push"; a step back must be to one of the safest tiles), keeping a
 * value-honour pair (value, "Keep value pairs"), playing for a flush with eleven or more of a suit (value, "When
 * to commit") and a 碰 of a value honour that keeps the hand as close to ready (efficiency, "Which honour
 * first"). Each gets the neutral grade `choice` ("Your call"), with a line that says what the coach would have
 * done and why, in both languages. The same step back without the lesson's reasons is still a mistake, and its
 * line says which reason was missing. The last discard of the hand is judged on safety alone (defence, "The last
 * discard").
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  chooseAction,
  currentShanten,
  drawsLeft,
  efficientDiscard,
  ENGINE_REASON_KEYS,
  formatEngineReason,
  hintFor,
  kindInfo,
  kindOf,
  kindsFromString,
  legalActions,
  likeliestReady,
  LOOKS_READY,
  mostEfficient,
  shownTai,
  valuePuzzle,
  valuePuzzleCount,
  kindsToString,
  type PuzzleMeld,
  type ValuePuzzle,
  tradeKind,
  tradeParts,
  waitWorth,
  newGame,
  rankDiscards,
  READY_EVEN,
  READY_LINES,
  readyFacts,
  readyHintHolds,
  readyReasonHolds,
  READY_HINTS,
  REVIEW_DANGER_GAP,
  EFFICIENCY_REASON_KEYS,
  worthFacts,
  reviewDecision,
  type GameState,
  type ReviewedMove,
} from '../src/index';
import { frequencyCount, readyClaimFailures, readyHintClaimFailures } from './helpers/readyClaims';
import { setup } from './helpers/state';
import { testLimit } from './helpers/timing';

/** Hand `seed` after `steps` actions of four Club bots seeded `${bots}0` to `${bots}3` (`run` here; `c` in a verifier's scan). */
function playedTo(seed: string, steps: number, bots = 'run'): GameState {
  let s = newGame(seed);
  for (let step = 0; step < steps; step++) {
    for (let seat = 0; seat < 4; seat++) {
      const a = chooseAction(s, seat, { skill: 'club', seed: `${bots}${seat}` });
      if (a) {
        s = applyAction(s, seat, a);
        break;
      }
    }
  }
  return s;
}

const tileOf = (s: GameState, seat: number, code: string) => s.players[seat].hand.find((t) => kindInfo(kindOf(t)).code === code)!;
const throwing = (s: GameState, seat: number, code: string): ReviewedMove => reviewDecision(s, seat, { type: 'discard', tile: tileOf(s, seat, code) })!;
const zh = (m: ReviewedMove) => formatEngineReason(m.reasonKey, m.reasonParams, 'zh-TW');

describe('the review grades what the lessons teach as the player’s call', () => {
  it('a fold against a player who looks ready: your call, with the coach’s tile and its read of both', () => {
    const s = playedTo('lesson-pin-2', 40);
    expect(likeliestReady(s, 1)).toBeGreaterThanOrEqual(LOOKS_READY);
    const ranked = rankDiscards(s, 1, 'pro');
    const fold = ranked.find((o) => kindInfo(o.kind).code === '5s')!;
    expect(fold.shanten).toBeGreaterThan(ranked[0].shanten);
    expect(ranked[0].danger - fold.danger).toBeGreaterThanOrEqual(REVIEW_DANGER_GAP);
    const m = throwing(s, 1, '5s');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.discard.fold');
    expect(m.explanation).toBe(
      'A fold, as the defence lessons teach: against a player who looks ready, 五條 is less likely to deal in (0.0% against 1.0% by the coach’s read), though it leaves you 3 from ready. The coach would throw 一萬 and stay 2 from ready: it never gives up a step towards ready.',
    );
    expect(zh(m)).toBe('這是防守課教的棄胡：面對看起來已經聽牌的對手，打 五條 比較不會放槍（照教練的估計是 0.0%，打 一萬 是 1.0%），只是會差 3 張才聽牌。教練會打 一萬，維持差 2 張聽牌：它從不為了安全退後一步。');
  });

  it('the same step back with nobody looking ready is still a mistake', () => {
    const s = setup({}, ['123m 456m 789p 23s 57s CC 9p 1s', '', '', ''], 30);
    expect(likeliestReady(s, 0)).toBeLessThan(LOOKS_READY);
    const m = throwing(s, 0, '2s');
    expect(m.grade).toBe('mistake');
    expect(m.reasonKey).toBe('review.discard.worseShantenReady');
  });

  it('says the coach’s tile would have left the hand ready, not "0 from ready"', () => {
    // Four sets, a pair and 5s 7s: throwing the lone North waits on 6s; throwing 5s leaves the hand one from ready.
    const s = setup({}, ['123m 456m 789p 234s 57s CC N', '', '', ''], 30);
    const m = throwing(s, 0, '5s');
    expect([m.shantenActual, m.shantenBest]).toEqual([1, 0]);
    expect(m.reasonKey).toBe('review.discard.worseShantenReady');
    expect(m.explanation).toBe('五條 leaves you 1 from ready; 北 would have left you ready.');
    expect(zh(m)).toBe('打 五條 之後差 1 張聽牌；打 北 就聽牌了。');
    // When the coach's tile leaves the hand one from ready, the plain line still gives both counts.
    const t = setup({}, ['123m 456m 789p 23s 57s C 9p 1s E', '', '', ''], 30);
    const n = throwing(t, 0, '2s');
    expect([n.shantenActual, n.shantenBest, n.reasonKey]).toEqual([2, 1, 'review.discard.worseShanten']);
    expect(n.explanation).toMatch(/^二條 leaves you 2 from ready; .+ would leave you 1\.$/);
  });

  it('keeping a value-honour pair the coach would break: your call', () => {
    const s = playedTo('lesson-pin-19', 40);
    const m = throwing(s, 0, '6s');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.discard.valuePair');
    expect(m.explanation).toBe('You kept the pair of 發 for its 台, as the lessons suggest, and stayed as close to ready: that is your call. The coach would throw 發: until its hand is ready it plays for speed and safety and does not weigh 台 against speed.');
    expect(zh(m)).toBe('你為了台數留著 發 的對子，這是課程建議的做法，離聽牌也一樣近：要不要留由你判斷。教練會打 發：聽牌之前，它只求快和安全，不拿台數跟速度比。');
  });

  it('throwing another suit with twelve 萬: your call, where the coach throws a 萬', () => {
    const s = setup({}, ['1m 3m 3m 4m 4m 4m 5m 6m 7m 7m 9m 9m 2p 6p 9p 1s 4s', '', '', ''], 30);
    const m = throwing(s, 0, '2p');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.discard.flush');
    expect(m.explanation).toBe(
      'You threw 二筒 to keep Characters for a flush, as the lessons suggest with eleven or more tiles of one suit, and stayed as close to ready: that is your call. The coach would throw 一萬: until its hand is ready it plays for speed and safety and does not go for patterns.',
    );
    expect(zh(m)).toBe('你打 二筒，留著萬子做一色，這是課程在同一門有十一張以上時建議的做法，離聽牌也一樣近：要不要做由你判斷。教練會打 一萬：聽牌之前，它只求快和安全，不刻意做牌型。');
    // With ten of the suit the lesson does not apply, and the same kind of throw is graded on speed alone.
    const ten = setup({}, ['1m 3m 3m 4m 4m 4m 5m 6m 7m 9m 2p 6p 9p 1s 4s 7s 8s', '', '', ''], 30);
    const t = rankDiscards(ten, 0, 'pro');
    const offSuit = ['2p', '6p', '9p', '1s', '4s'].map((c) => throwing(ten, 0, c)).filter((x) => x.highlightActual !== t[0].kind);
    for (const x of offSuit) expect(x.reasonKey).not.toBe('review.discard.flush');
  });

  it('two ready waits: the wider one where the coach keeps the one worth more is your call, and the coach’s own pick says what its wait is worth', () => {
    // Seat 0 sits West (seat 2 deals). 7s leaves 8s or 東 (碰碰胡 and concealed pongs); 8s leaves 6s or 9s.
    const s = { ...setup({}, ['666m 777m 111p 7777s 88s EE', '', '', ''], 40), dealerSeat: 2 };
    const own = throwing(s, 0, '7s');
    expect([own.grade, own.reasonKey]).toEqual(['best', 'review.discard.coachWorthMore']);
    expect(own.explanation).toBe(
      'Discarding 七條 (7 Bamboo) was the coach’s choice: 八條 (8 Bamboo) leaves more winning tiles, but the wait after 七條 (7 Bamboo) is worth more. Waiting on 8 Bamboo ×2 (10 台 on a discard, 15 台 self-drawn), East Wind ×2 (11 台 on a discard, 16 台 self-drawn), a win pays about 496 points on average, against about 343 waiting on 6 Bamboo ×4 (6 台 on a discard, 8 台 self-drawn), 9 Bamboo ×4 (6 台 on a discard, 8 台 self-drawn).',
    );
    expect(zh(own)).toBe('打 七條 跟教練的選擇一樣：打 八條 聽的張數比較多，但打 七條 之後聽的牌比較大。聽 八條×2（10 台，自摸 15 台）、東×2（11 台，自摸 16 台），胡了平均約 496 分；聽 六條×4（6 台，自摸 8 台）、九條×4（6 台，自摸 8 台），約 343 分。');
    // By the puzzles' count the wider wait is worth more (8 × 360 against 2 × 525 + 2 × 555 points): the line says so.
    expect(valuePuzzleCount(s, 0, rankDiscards(s, 0, 'pro').find((o) => kindInfo(o.kind).code === '8s')!)).toBe(2880);
    expect(valuePuzzleCount(s, 0, rankDiscards(s, 0, 'pro')[0])).toBe(2160);
    const wide = throwing(s, 0, '8s');
    expect([wide.grade, wide.reasonKey]).toEqual(['choice', 'review.discard.widerWaitAsMuch']);
    // What decided, by the coach's own numbers: twice the tiles (8 against 4) give a win chance only about 1.4 times
    // as high (0.726 against 0.515), and a win on 7s pays more. Weighing how often each tile comes does not decide it:
    // that count favours the wider wait here.
    const [t7, t8] = ['7s', '8s'].map((c) => rankDiscards(s, 0, 'pro').find((o) => kindInfo(o.kind).code === c)!);
    expect([t7.acceptance, t8.acceptance]).toEqual([4, 8]);
    expect(t8.winChance! / t7.winChance!).toBeLessThan(1.5);
    expect(t7.winValue!).toBeGreaterThan(t8.winValue!);
    // The chance of winning times what a win pays favours the coach's 7s: the line's reason decided, not a close call.
    expect(t7.winChance! * t7.winValue!).toBeGreaterThan(t8.winChance! * t8.winValue!);
    expect(frequencyCount(s, 0, t8)).toBeGreaterThan(frequencyCount(s, 0, t7));
    expect(wide.explanation).toBe(
      'You kept the wider wait, 6 Bamboo ×4 (6 台 on a discard, 8 台 self-drawn), 9 Bamboo ×4 (6 台 on a discard, 8 台 self-drawn): more winning tiles than the coach’s (4 more). The coach would throw 七條 (7 Bamboo) and wait on 8 Bamboo ×2 (10 台 on a discard, 15 台 self-drawn), East Wind ×2 (11 台 on a discard, 16 台 self-drawn): fewer tiles, but a win pays about 496 points on average against about 343. It reckons your chance of winning, which grows more slowly than the number of tiles, so it gives up tiles for a bigger win sooner than the Keep the 台 puzzles do. By their count (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    );
    expect(zh(wide)).toBe(
      '你留下比較寬的聽法，聽 六條×4（6 台，自摸 8 台）、九條×4（6 台，自摸 8 台），比教練的多 4 張。教練會打 七條，聽 八條×2（10 台，自摸 15 台）、東×2（11 台，自摸 16 台）：張數比較少，但胡了平均約 496 分，你的約 343 分。它算的是胡牌的機會，而機會不會跟張數成正比增加，所以它比「保住台數」題目更願意為了胡得大而少聽幾張。照題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
    );
  });

  it('two ready waits: the one worth more where the coach keeps the wider one is your call when the value puzzles’ count would accept it', () => {
    const s = playedTo('adopt-find-310', 33);
    const m = throwing(s, 3, '8m');
    expect([m.grade, m.reasonKey]).toEqual(['choice', 'review.discard.valueWait']);
    expect(m.explanation).toBe(
      'You kept the wait worth more, 6 Character ×4 (2 台 on a discard, 3 台 self-drawn): a win pays about 247 points on average against about 204. The coach would throw 二萬 (2 Character) and wait on 6 Character ×4 (1 台 on a discard, 2 台 self-drawn), 9 Character ×1 (1 台 on a discard, 2 台 self-drawn), 1 more: counting how often each tile comes, it judged the wider wait worth more. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is close enough, so this is your call.',
    );
    expect(zh(m)).toBe(
      '你留下比較大的聽法，聽 六萬×4（2 台，自摸 3 台），胡了平均約 247 分，教練的約 204 分。教練會打 二萬，聽 六萬×4（1 台，自摸 2 台）、九萬×1（1 台，自摸 2 台），多 1 張：把每張牌多常出現算進去，它認為比較寬的聽法划算。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法差不了多少，所以由你判斷。',
    );
  });

  it('a 碰 of a value honour that keeps the hand as close to ready: your call, where the coach passes', () => {
    const s = playedTo('lesson-pin-4', 22);
    expect(s.phase).toBe('claim');
    const pong = legalActions(s, 3).find((a) => a.type === 'pong')!;
    const m = reviewDecision(s, 3, pong)!;
    expect(m.best?.type).toBe('pass');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.call.valuePong');
    expect(m.explanation).toBe('A pong of 發 that leaves you as close to ready, for its 1 台, is a judgement the lessons leave to you. The coach would pass: it calls only to get closer to ready, never for 台 alone, and the pong brings the hand no closer.');
    expect(zh(m)).toBe('碰發，離聽牌一樣近，多 1 台：要不要碰，課程讓你自己判斷。教練不會碰：它只為了更接近聽牌才吃碰，不會只為了台數，這次碰也沒有讓牌更接近聽牌。');
  });

  it('over whole hands, a lesson move is never graded a mistake, and the coach’s own tile is never called the most efficient when it is not', () => {
    const seen: Record<string, number> = {};
    for (let h = 0; h < 6; h++) {
      let s = newGame(`lesson-pin-${h}`);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        for (let seat = 0; seat < 4; seat++) {
          if (s.phase !== 'discard' || s.turn !== seat) continue;
          for (const kind of new Set(s.players[seat].hand.map(kindOf))) {
            const m = reviewDecision(s, seat, { type: 'discard', tile: s.players[seat].hand.find((t) => kindOf(t) === kind)! });
            if (!m) continue;
            seen[m.reasonKey] = (seen[m.reasonKey] ?? 0) + 1;
            if (['review.discard.fold', 'review.discard.foldSafer', 'review.discard.valuePair', 'review.discard.flush'].includes(m.reasonKey)) expect(m.grade).toBe('choice');
            if (m.grade === 'choice') expect(m.reasonKey).toMatch(/^review\.discard\.(fold|foldSafer|valuePair|flush)$/);
            // A fold that steps back is to one of the safest tiles in hand.
            if (m.reasonKey === 'review.discard.fold') {
              const ranked = rankDiscards(s, seat, 'pro');
              expect(ranked.find((o) => o.kind === kind)!.danger - Math.min(...ranked.map((o) => o.danger))).toBeLessThan(REVIEW_DANGER_GAP);
            }
            // "An efficient one" only for a tile the discard puzzles' judge would accept.
            if (m.reasonKey === 'review.discard.best') {
              const ranked = rankDiscards(s, seat, 'pro');
              expect(efficientDiscard(ranked.find((o) => o.kind === kind)!, ranked)).toBe(true);
            }
          }
        }
        let acted = false;
        for (let seat = 0; seat < 4 && !acted; seat++) {
          const a = chooseAction(s, seat, { skill: 'club', seed: `run${seat}` });
          if (a) {
            s = applyAction(s, seat, a);
            acted = true;
          }
        }
      }
    }
    expect(seen['review.discard.fold']).toBeGreaterThan(0);
    // The coach's own tile, where it traded improving tiles, is named for what it traded them for.
    expect((seen['review.discard.coachSafer'] ?? 0) + (seen['review.discard.coachClaimable'] ?? 0) + (seen['review.discard.coachClose'] ?? 0)).toBeGreaterThan(0);
  }, testLimit(60_000));

  it('a fold to a tile that is not among the safest, or that gains no safety, is a mistake that says why', () => {
    // From a one-off scan of Club tables: two or more from ready, an opponent who looks ready.
    let notSafest = 0;
    let noGain = 0;
    for (let h = 0; h < 40 && (notSafest === 0 || noGain === 0); h++) {
      let s = newGame(`fold-why-${h}`);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        if (s.phase === 'discard' && drawsLeft(s) > 0) {
          const seat = s.turn;
          const ranked = rankDiscards(s, seat, 'pro');
          const top = ranked[0];
          const dist = (o: (typeof ranked)[number]) => o.rank ?? o.shanten;
          if (dist(top) >= 2 && likeliestReady(s, seat) >= LOOKS_READY) {
            const safest = Math.min(...ranked.map((o) => o.danger));
            for (const o of ranked) {
              if (dist(o) <= dist(top)) continue;
              const m = reviewDecision(s, seat, { type: 'discard', tile: o.tile })!;
              if (top.danger - o.danger >= REVIEW_DANGER_GAP && o.danger - safest >= REVIEW_DANGER_GAP) {
                expect(m.reasonKey).toBe('review.discard.foldNotSafest');
                expect(m.explanation).toContain(String(m.reasonParams.safestName));
                notSafest++;
              } else if (Math.abs(top.danger - o.danger) < REVIEW_DANGER_GAP) {
                expect(m.reasonKey).toBe('review.discard.foldNoGain');
                noGain++;
              }
              if (m.reasonKey !== 'review.discard.fold') expect(m.grade === 'mistake' || m.grade === 'blunder').toBe(true);
            }
          }
        }
        let acted = false;
        for (let seat = 0; seat < 4 && !acted; seat++) {
          const a = chooseAction(s, seat, { skill: 'club', seed: `run${seat}` });
          if (a) {
            s = applyAction(s, seat, a);
            acted = true;
          }
        }
      }
    }
    expect(notSafest).toBeGreaterThan(0);
    expect(noGain).toBeGreaterThan(0);
  }, testLimit(60_000));

  it('a player who folds as the lessons teach is never graded a mistake for it', () => {
    // "When to fold, when to push" and "How to fold well": two or more from ready against a player who looks ready,
    // throw the safest tile, unless the coach's tile is about as safe (within the one-point floor), then the coach's.
    // Every such decision of 120 Club hands is reviewed as that player would have played it.
    const grades: Record<string, number> = {};
    let folds = 0;
    for (let h = 0; h < 120; h++) {
      let s = newGame(`fold-policy-${h}`);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        if (s.phase === 'discard' && drawsLeft(s) > 0) {
          const seat = s.turn;
          const ranked = rankDiscards(s, seat, 'pro');
          const top = ranked[0];
          if ((top.rank ?? top.shanten) >= 2 && likeliestReady(s, seat) >= LOOKS_READY) {
            const safest = ranked.reduce((a, b) => (b.danger < a.danger ? b : a));
            const pick = top.danger - safest.danger < REVIEW_DANGER_GAP ? top : safest;
            const m = reviewDecision(s, seat, { type: 'discard', tile: pick.tile })!;
            grades[m.grade] = (grades[m.grade] ?? 0) + 1;
            if (pick !== top) folds++;
            expect(m.grade, `fold-policy-${h} step ${step}: ${m.explanation}`).not.toMatch(/mistake|blunder|inaccuracy/);
          }
        }
        let acted = false;
        for (let seat = 0; seat < 4 && !acted; seat++) {
          const a = chooseAction(s, seat, { skill: 'club', seed: `run${seat}` });
          if (a) {
            s = applyAction(s, seat, a);
            acted = true;
          }
        }
      }
    }
    expect(folds).toBeGreaterThan(30);
    expect(grades.choice).toBeGreaterThan(30);
  }, testLimit(120_000));

  it('the last discard of the hand: judged on safety alone, so breaking a ready hand for the safest tile is best', () => {
    // Seat 0 has drawn the last tile and is ready; seat 1 shows four sets. Pro would keep its hand and throw 2s.
    const s = setup(
      {},
      [
        '123m 456m 789p 234s 55s 67s 9m',
        { hand: '1p 2p 3p 4p', melds: [{ type: 'pong', tiles: 'CCC' }, { type: 'pong', tiles: 'EEE' }, { type: 'chow', tiles: '456m' }, { type: 'chow', tiles: '567m' }] },
        '',
        '',
      ],
      0,
    );
    const ids = (str: string) => kindsFromString(str).map((k) => k * 4 + 3);
    s.players[1].discards = ids('1s 9s N S 2s 8s 3s 7s 1s 9s');
    s.players[2].discards = ids('N S W 1m');
    s.players[3].discards = ids('N S W 1m');
    expect(drawsLeft(s)).toBe(0);
    const safe = throwing(s, 0, '1m');
    expect(safe.grade).toBe('best');
    expect(safe.reasonKey).toBe('review.discard.lastDiscard');
    expect(safe.explanation).toBe('The last discard of the hand: nothing can win for you now, so only safety counts, and 一萬 was as safe as any tile you held (0.4% by the coach’s read).');
    expect(zh(safe)).toBe('這是這局最後一張打出的牌：你已經不可能胡，只要看安全，而 一萬 跟你手上最安全的牌一樣安全（照教練的估計是 0.4%）。');
    const ready = throwing(s, 0, '2s');
    expect(ready.grade).toBe('inaccuracy');
    expect(ready.reasonKey).toBe('review.discard.lastDiscardRisky');
    expect(ready.explanation).toBe('The last discard of the hand: nothing can win for you now, so only safety counts, and 一萬 was less likely to deal in than 二條 (0.4% against 3.7% by the coach’s read).');
    expect(ready.best).toEqual({ type: 'discard', tile: tileOf(s, 0, '1m') });
  });

  it('away from ready, says "about as many" improving tiles up to 105 percent of the coach’s and "more" above it', () => {
    // Step 4 of ccrv-3, seat 3: 3p keeps 28 improving tiles against the coach's 1m 27 (104 percent).
    const s = playedTo('ccrv-3', 4);
    const ranked = rankDiscards(s, 3, 'pro');
    expect([kindInfo(ranked[0].kind).code, ranked[0].acceptance, ranked.find((o) => kindInfo(o.kind).code === '3p')!.acceptance]).toEqual(['1m', 27, 28]);
    const near = throwing(s, 3, '3p');
    expect([near.grade, near.reasonKey]).toEqual(['best', 'review.discard.asGood']);
    expect(near.explanation).toBe('Discarding 三筒 was as good as the coach’s 一萬: as close to ready, with about as many tiles that improve your hand, and about as safe.');
    expect(zh(near)).toBe('打 三筒 跟教練打 一萬 一樣好：離聽牌一樣近，進張差不多，也差不多安全。');
    // Step 19 of ccrv-3, seat 1: 1m keeps 57 against the coach's 5m 52 (110 percent). Still best, but "more".
    const t = playedTo('ccrv-3', 19);
    const rt = rankDiscards(t, 1, 'pro');
    expect([kindInfo(rt[0].kind).code, rt[0].acceptance, rt.find((o) => kindInfo(o.kind).code === '1m')!.acceptance]).toEqual(['5m', 52, 57]);
    const more = throwing(t, 1, '1m');
    expect([more.grade, more.reasonKey]).toEqual(['best', 'review.discard.asGoodMore']);
    expect(more.explanation).toBe('Discarding 一萬 was as good as the coach’s 五萬: as close to ready, with more tiles that improve your hand, and about as safe.');
    expect(zh(more)).toBe('打 一萬 跟教練打 五萬 一樣好：離聽牌一樣近，進張還比較多，也差不多安全。');
  });

  it('away from ready, says "about as safe" only within a point and "less likely to give another player a win" for a clearly safer tile', () => {
    // Step 50 of vA-490, bots ka, seat 2: 9s keeps 5 improving tiles like the coach's 4s, at 0.9% against 6.8% by the
    // coach's read. It used to be called "about as safe" (a reviewer's scan of 16,000 hands found 671 such lines).
    const s = playedTo('vA-490', 50, 'ka');
    const ranked = rankDiscards(s, 2, 'pro');
    const nine = ranked.find((o) => kindInfo(o.kind).code === '9s')!;
    expect([kindInfo(ranked[0].kind).code, ranked[0].acceptance, nine.acceptance]).toEqual(['4s', 5, 5]);
    expect(ranked[0].danger - nine.danger).toBeGreaterThanOrEqual(REVIEW_DANGER_GAP);
    const safer = throwing(s, 2, '9s');
    expect([safer.grade, safer.reasonKey]).toEqual(['best', 'review.discard.asGoodSafer']);
    expect(safer.explanation).toBe('Discarding 九條 was as good as the coach’s 四條: as close to ready, with about as many tiles that improve your hand, and less likely to give another player a win.');
    expect(zh(safer)).toBe('打 九條 跟教練打 四條 一樣好：離聽牌一樣近，進張差不多，而且比較不會讓別人胡。');
    // Step 36 of vA-309, seat 0: 9s keeps 10 against the coach's 5m 9, at 1.2% against 3.5%.
    const t = playedTo('vA-309', 36, 'ka');
    const more = throwing(t, 0, '9s');
    expect([more.grade, more.reasonKey]).toEqual(['best', 'review.discard.asGoodMoreSafer']);
    expect(more.explanation).toBe('Discarding 九條 was as good as the coach’s 五萬: as close to ready, with more tiles that improve your hand, and less likely to give another player a win.');
    expect(zh(more)).toBe('打 九條 跟教練打 五萬 一樣好：離聽牌一樣近，進張還比較多，而且比較不會讓別人胡。');
    // Between two ready waits the same: step 54 of p9a-64, seat 1, 8p keeps 4 winning tiles like the coach's W, at 0%
    // against 1.2%.
    const r = playedTo('p9a-64', 54);
    const ready = throwing(r, 1, '8p');
    expect([ready.grade, ready.reasonKey, ready.shantenActual, ready.shantenBest]).toEqual(['best', 'review.discard.asGoodSafer', 0, 0]);
    expect(ready.explanation).toBe('Discarding 八筒 was as good as the coach’s 西: as close to ready, with about as many tiles that improve your hand, and less likely to give another player a win.');
  });

  it('has no line that cannot be produced: the old "pushed" verdict is gone', () => {
    expect(ENGINE_REASON_KEYS['review.discard.pushed']).toBeUndefined();
    expect(ENGINE_REASON_KEYS['review.grade.choice'].en).toBe('Your call');
    expect(ENGINE_REASON_KEYS['review.grade.choice']['zh-TW']).toBe('由你判斷');
  });
});

describe('two ready waits where the wait’s value and safety both count', () => {
  const hintZh = (h: ReturnType<typeof hintFor>) => formatEngineReason(h.discardReasonKey!, h.discardReasonParams!, 'zh-TW');

  it('names both when neither alone decided: the coach’s hint, its own tile in the review, and the wider wait the player kept', () => {
    // Four Club bots (seeds run0 to run3), step 61 of ccrv-5: seat 0 deals and is ready either way.
    const s = playedTo('ccrv-5', 61);
    const h = hintFor(s, 0);
    expect(h.discardReasonKey).toBe('hint.discard.saferWorthMoreReady');
    expect(h.discardReason).toBe(
      'Discard 一條 (1 Bamboo): you keep fewer winning tiles, but it is less likely to give another player a win, and a win is worth more. Waiting on 3 Bamboo ×3 (3 台 on a discard, 4 台 self-drawn), a win pays about 268 points on average; throwing 二條 (2 Bamboo) would wait on 1 Bamboo ×2 (2 台 on a discard, 3 台 self-drawn), 5 Bamboo ×2 (2 台 on a discard, 3 台 self-drawn): 1 more, but about 209 a win. Neither the safer tile nor the bigger win alone would make up for the extra tiles; together they do. (Each tile shows the 台 the table scores for a win on it, on another player’s discard and self-drawn; the points average the two, paid as the table pays.)',
    );
    expect(hintZh(h)).toBe(
      '打 一條：聽的張數比較少，但這張比較不會讓別人胡，胡了也比較大。聽 三條×3（3 台，自摸 4 台），胡了平均約 268 分；打 二條 會聽 一條×2（2 台，自摸 3 台）、五條×2（2 台，自摸 3 台），多 1 張，但平均約 209 分。光是比較安全，或光是胡得比較大，都抵不過少聽的張數；兩者加起來才划算。（每張牌列出胡別人打出的台數和自摸的台數；分數是兩種胡法照牌桌付法算出的平均。）',
    );
    // Neither part alone keeps the coach's tile ahead.
    const ranked = rankDiscards(s, 0, 'pro');
    const [d, e] = [ranked[0], mostEfficient(ranked)];
    const parts = tradeParts(d, e);
    expect(d.score - e.score - parts.value).toBeLessThanOrEqual(0);
    expect(d.score - e.score - parts.safety).toBeLessThanOrEqual(0);
    // And together they do, without the tie-breaks: the hint and the review say the same.
    expect(parts.speed + parts.value + parts.safety).toBeGreaterThan(0);
    const own = throwing(s, 0, '1s');
    expect([own.grade, own.reasonKey]).toEqual(['best', 'review.discard.coachSaferWorthMore']);
    const wide = throwing(s, 0, '2s');
    expect([wide.grade, wide.reasonKey]).toEqual(['good', 'review.discard.widerWaitLessSafe']);
    expect(wide.explanation).toBe(
      'You kept the wider wait, 1 Bamboo ×2 (2 台 on a discard, 3 台 self-drawn), 5 Bamboo ×2 (2 台 on a discard, 3 台 self-drawn): more winning tiles than the coach’s (1 more). The coach would throw 一條 (1 Bamboo) and wait on 3 Bamboo ×3 (3 台 on a discard, 4 台 self-drawn): fewer tiles, but a win pays about 268 points on average against about 209, and 一條 (1 Bamboo) is also less likely to give another player a win (7.4% against 14.2% for 二條 (2 Bamboo), by the coach’s read). It judged the two together worth more than the extra tiles.',
    );
    expect(zh(wide)).toBe(
      '你留下比較寬的聽法，聽 一條×2（2 台，自摸 3 台）、五條×2（2 台，自摸 3 台），比教練的多 1 張。教練會打 一條，聽 三條×3（3 台，自摸 4 台）：張數比較少，但胡了平均約 268 分，你的約 209 分；而且打 一條 比較不會讓別人胡（照教練的估計是 7.4%，打 二條 是 14.2%）。它認為這兩點加起來，比多聽的張數划算。',
    );
  });

  it('does not say the bigger win alone decided when the coach’s own count favours the wider wait', () => {
    // Step 31 of ccrv-395, seat 3. The coach's hint names the value alone (`tradeKind` 'value': without it the coach's
    // 2m would not lead), but the chance of winning times what a win pays favours the player's wider 8m (94.4 against
    // 91.3): safety and the tie-breaks carry the rest. The review used to say "it judged the bigger win alone worth more
    // than the extra tiles"; it now gives the line that is true, that 2m was clearly less likely to give a win.
    const s = playedTo('ccrv-395', 31);
    expect(hintFor(s, 3).discardReasonKey).toBe('hint.discard.worthMoreReady');
    const ranked = rankDiscards(s, 3, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === '8m')!];
    expect(tradeKind(top, mine)).toBe('value');
    expect(mine.winChance! * mine.winValue!).toBeGreaterThan(top.winChance! * top.winValue!);
    const wide = throwing(s, 3, '8m');
    expect([wide.grade, wide.reasonKey]).toEqual(['good', 'review.discard.lessSafeQuiet']);
    expect(wide.explanation).toBe('八萬 leaves you as many tiles from ready, but 二萬 was less likely to give another player a win.');
  });

  it('calls the wider wait close enough only when the puzzles’ count puts it from nine tenths to just under the coach’s', () => {
    // Step 49 of ccrv-171, seat 1 (not the dealer): the wider wait after 5p counts 0.93 of the coach's.
    const s = playedTo('ccrv-171', 49);
    const ranked = rankDiscards(s, 1, 'pro');
    const mine = ranked.find((o) => kindInfo(o.kind).code === '5p')!;
    const ratio = valuePuzzleCount(s, 1, mine) / valuePuzzleCount(s, 1, ranked[0]);
    expect(ratio).toBeGreaterThanOrEqual(0.9);
    expect(ratio).toBeLessThan(1);
    const wide = throwing(s, 1, '5p');
    expect([wide.grade, wide.reasonKey]).toEqual(['choice', 'review.discard.widerWait']);
    expect(wide.explanation).toContain('your wait is close enough, so this is your call');
  });

  it('names safety alone when the coach’s tile leads with both waits valued the same, at either wait’s value', () => {
    // Step 74 of ccrv-42, seat 3. The previous Pro, with one value for both waits, threw 5s by a fifth of a point;
    // valued at either wait's own worth, the safer 5m still leads, so the line names safety.
    const s = playedTo('ccrv-42', 74);
    const h = hintFor(s, 3);
    expect(h.discardReasonKey).toBe('hint.discard.saferReady');
    const ranked = rankDiscards(s, 3, 'pro');
    const [d, e] = [ranked[0], mostEfficient(ranked)];
    expect([kindInfo(d.kind).code, kindInfo(e.kind).code]).toEqual(['5m', '5s']);
    const parts = tradeParts(d, e);
    const raised = e.winChance! * (d.winValue! - e.winValue!) * (1 - e.danger);
    expect(d.score - e.score - Math.max(parts.value, raised)).toBeGreaterThan(0);
    expect(tradeKind(d, e)).toBe('safer');
    expect(throwing(s, 3, '5s').reasonKey).toBe('review.discard.lessSafe');
  });

  it('shows the dealer the 台 the table scores, its own 莊家 台 included', () => {
    // Step 40 of ccrv-463: seat 0 deals. 一條 scores 1 台 on a discard there, 二條 2.
    const s = playedTo('ccrv-463', 40);
    expect(s.dealerSeat).toBe(0);
    const ranked = rankDiscards(s, 0, 'pro');
    const shown = (code: string) => waitWorth(s, 0, ranked.find((o) => kindInfo(o.kind).code === code)!).waits.map((w) => [kindInfo(w.kind).code, shownTai(s, 0, w.taiDiscard)]);
    expect(shown('3s')).toEqual([
      ['2p', 1],
      ['1s', 1],
    ]);
    expect(shown('1s')).toEqual([['2s', 2]]);
    expect(hintFor(s, 0).discardReason).toContain('2 Bamboo ×3 (2 台 on a discard, 3 台 self-drawn)');
  });

  it('does not give the win-chance reason for the coach’s smaller wait when its own count calls the two waits about even', () => {
    // Step 39 of av3d-10202, seat 3 (four Club bots, as `playedTo`). 1m keeps 7 tiles, the coach's 9s 6, but the win
    // chance is up by more than the tiles (0.563 against 0.478), and the chance of winning times what a win pays is
    // 139.2 against 138.4 for the player's wait. A safety edge under the one-point floor tipped it.
    const s = playedTo('av3d-10202', 39);
    const ranked = rankDiscards(s, 3, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === '1m')!];
    expect([kindInfo(top.kind).code, top.acceptance, mine.acceptance]).toEqual(['9s', 6, 7]);
    expect(mine.winChance! / top.winChance!).toBeGreaterThan(mine.acceptance / top.acceptance);
    expect(mine.winChance! * mine.winValue!).toBeGreaterThan(top.winChance! * top.winValue!);
    const m = throwing(s, 3, '1m');
    expect([m.grade, m.reasonKey]).toEqual(['choice', 'review.discard.widerWaitAsMuchCloseSafer']);
    expect(m.explanation).toBe(
      'You kept the wider wait, 2 Character ×3 (1 台 on a discard, 3 台 self-drawn), 5 Character ×1 (1 台 on a discard, 3 台 self-drawn), 8 Character ×3 (1 台 on a discard, 3 台 self-drawn): more winning tiles than the coach’s (1 more). The coach would throw 九條 (9 Bamboo) and wait on 3 Character ×3 (3 台 on a discard, 3 台 self-drawn), 6 Character ×3 (3 台 on a discard, 3 台 self-drawn): fewer tiles, but a win pays about 262 points on average against about 219. By its count (the chance of winning times what a win pays), the two waits come out about even, and 九條 (9 Bamboo) is slightly less likely to give another player a win, which tipped it. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    );
    expect(zh(m)).toBe(
      '你留下比較寬的聽法，聽 二萬×3（1 台，自摸 3 台）、五萬×1（1 台，自摸 3 台）、八萬×3（1 台，自摸 3 台），比教練的多 1 張。教練會打 九條，聽 三萬×3（3 台，自摸 3 台）、六萬×3（3 台，自摸 3 台）：張數比較少，但胡了平均約 262 分，你的約 219 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；打 九條 稍微比較不會讓別人胡，所以它選了這張。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
    );
  });

  it('names the tie-breaks when they tipped two waits its count calls about even', () => {
    // Step 12 of av3d-8821, seat 1: 8m keeps 4 tiles, the coach's 2s 3. The win chance is up by less than the tiles,
    // but the chance of winning times what a win pays is 92.8 against 89.7 for the player's wait; the tie-breaks
    // (3.4 points) are the larger part of the coach's lead.
    const s = playedTo('av3d-8821', 12);
    const ranked = rankDiscards(s, 1, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === '8m')!];
    expect(kindInfo(top.kind).code).toBe('2s');
    expect(mine.winChance! / top.winChance!).toBeLessThan(mine.acceptance / top.acceptance);
    expect(mine.winChance! * mine.winValue!).toBeGreaterThan(top.winChance! * top.winValue!);
    const m = throwing(s, 1, '8m');
    expect([m.grade, m.reasonKey]).toEqual(['choice', 'review.discard.widerWaitAsMuchClose']);
    expect(m.explanation).toBe(
      'You kept the wider wait, 2 Bamboo ×1 (0 台 on a discard, 1 台 self-drawn), 5 Bamboo ×3 (0 台 on a discard, 1 台 self-drawn): more winning tiles than the coach’s (1 more). The coach would throw 二條 (2 Bamboo) and wait on 8 Character ×3 (1 台 on a discard, 2 台 self-drawn): fewer tiles, but a win pays about 202 points on average against about 181. By its count (the chance of winning times what a win pays), the two waits come out about even, and between two tiles this close the coach lets 二條 (2 Bamboo) go first. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    );
    expect(zh(m)).toBe(
      '你留下比較寬的聽法，聽 二條×1（0 台，自摸 1 台）、五條×3（0 台，自摸 1 台），比教練的多 1 張。教練會打 二條，聽 八萬×3（1 台，自摸 2 台）：張數比較少，但胡了平均約 202 分，你的約 181 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；兩張牌這麼接近時，教練先打 二條。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
    );
  });

  it('does not call a wait with as many tiles but a smaller win as good as the coach’s when the puzzles’ count rejects it', () => {
    // Step 29 of av3c-3510, seat 3: 5m and the coach's 4m each keep 3 winning tiles, but a win after 4m pays about 567
    // points against 327, and the puzzles' count (1,575 against 900) rejects 5m too. This was "as good as the coach's".
    const s = playedTo('av3c-3510', 29);
    const ranked = rankDiscards(s, 3, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === '5m')!];
    expect([kindInfo(top.kind).code, top.acceptance, mine.acceptance]).toEqual(['4m', 3, 3]);
    expect([valuePuzzleCount(s, 3, mine), valuePuzzleCount(s, 3, top)]).toEqual([900, 1575]);
    const m = throwing(s, 3, '5m');
    expect([m.grade, m.reasonKey]).toEqual(['good', 'review.discard.smallerWait']);
    expect(m.explanation).toBe(
      'You kept a wait with about as many winning tiles as the coach’s, 4 Character ×3 (4 台 on a discard, 6 台 self-drawn), but a smaller win: about 327 points on average against about 567. The coach would throw 四萬 (4 Character) and wait on 3 Character ×1 (10 台 on a discard, 15 台 self-drawn), 4 Bamboo ×2 (10 台 on a discard, 15 台 self-drawn). By the count of the Keep the 台 puzzles (tiles left times what a win pays), the coach’s wait is clearly worth more.',
    );
    expect(zh(m)).toBe(
      '你留下的聽法是 四萬×3（4 台，自摸 6 台），張數跟教練的差不多，但胡得比較小：平均約 327 分，教練的約 567 分。教練會打 四萬，聽 三萬×1（10 台，自摸 15 台）、四條×2（10 台，自摸 15 台）。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），教練的聽法明顯比較值錢。',
    );
  });

  it('does not give the frequency reason for the wait worth more when the coach’s count favours the player’s wait', () => {
    // Step 43 of v4r-7839, seat 1 (a verifier's scan). The player's 5s keeps 2 Bamboo ×4, 202 points a win; the coach's
    // 1s keeps 4 and 7 Bamboo, 5 tiles, 184. Counting tiles by how often each comes, times what a win pays, the player's
    // wait leads (2,397 against 2,371), and so does the chance of winning times what a win pays (88.7 against 86.6):
    // the tie-breaks tipped it. The line was valueWait ("it judged the wider wait worth more").
    const s = playedTo('v4r-7839', 43);
    const ranked = rankDiscards(s, 1, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === '5s')!];
    expect([kindInfo(top.kind).code, top.acceptance, mine.acceptance]).toEqual(['1s', 5, 4]);
    expect(frequencyCount(s, 1, mine)).toBeGreaterThan(frequencyCount(s, 1, top));
    expect(mine.winChance! * mine.winValue!).toBeGreaterThan(top.winChance! * top.winValue!);
    const m = throwing(s, 1, '5s');
    expect([m.grade, m.reasonKey]).toEqual(['choice', 'review.discard.readyClose']);
    expect(m.explanation).toBe(
      'You kept a ready hand waiting on 2 Bamboo ×4 (1 台 on a discard, 2 台 self-drawn): a win pays about 202 points on average. The coach would throw 一條 (1 Bamboo) and wait on 4 Bamboo ×2 (0 台 on a discard, 1 台 self-drawn), 7 Bamboo ×3 (0 台 on a discard, 1 台 self-drawn), about 184 a win. By its count (the chance of winning times what a win pays), the two waits come out about even, and between two tiles this close the coach lets 一條 (1 Bamboo) go first.',
    );
    expect(zh(m)).toBe(
      '你聽 二條×4（1 台，自摸 2 台），胡了平均約 202 分。教練會打 一條，聽 四條×2（0 台，自摸 1 台）、七條×3（0 台，自摸 1 台），胡了約 184 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；兩張牌這麼接近時，教練先打 一條。',
    );
    // v4q-2264 step 25 seat 3, the other case: a safety edge under the floor and the tie-breaks, together.
    const t = playedTo('v4q-2264', 25);
    expect(throwing(t, 3, '5p').reasonKey).toBe('review.discard.readyCloseBoth');
  });

  it('does not call an equally wide wait that pays less as good as the coach’s when the coach’s tiles come more often', () => {
    // Step 59 of v4r-4520, seat 2: 8s and the coach's 2m each keep 3 tiles, a win pays about 247 against 306, the
    // puzzles' count is 675 against 1,035, and the coach leads by 62 points, most of it speed (tradeKind 'claimable').
    // The line was "as good as the coach's".
    const s = playedTo('v4r-4520', 59);
    const ranked = rankDiscards(s, 2, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === '8s')!];
    expect([kindInfo(top.kind).code, top.acceptance, mine.acceptance]).toEqual(['2m', 3, 3]);
    expect(tradeKind(top, mine)).toBe('claimable');
    expect(top.score - mine.score).toBeGreaterThan(60);
    const m = throwing(s, 2, '8s');
    expect([m.grade, m.reasonKey]).toEqual(['good', 'review.discard.smallerWaitOften']);
    expect(m.explanation).toBe(
      'You kept a wait with about as many winning tiles as the coach’s, 3 Character ×3 (2 台 on a discard, 3 台 self-drawn), but a smaller win: about 247 points on average against about 306. The coach would throw 二萬 (2 Character) and wait on 1 Character ×3 (6 台 on a discard, 7 台 self-drawn), and its winning tiles also come more often, counting the tiles other players’ discards can bring. By the count of the Keep the 台 puzzles (tiles left times what a win pays), the coach’s wait is clearly worth more.',
    );
    expect(zh(m)).toBe(
      '你留下的聽法是 三萬×3（2 台，自摸 3 台），張數跟教練的差不多，但胡得比較小：平均約 247 分，教練的約 306 分。教練會打 二萬，聽 一萬×3（6 台，自摸 7 台）；把別人打出的牌也算進去，它聽的牌也比較常來。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），教練的聽法明顯比較值錢。',
    );
    // v4q-746 step 35 seat 1: 4m the same (216 against 228 a win); 1p keeps a wait that pays more (262) but the coach's
    // tiles come more often and it leads by 12.7 points, over a twentieth of its expected 130.5: not "as good" either.
    const t = playedTo('v4q-746', 35);
    expect(throwing(t, 1, '4m').reasonKey).toBe('review.discard.smallerWaitOften');
    const p = throwing(t, 1, '1p');
    expect([p.grade, p.reasonKey]).toEqual(['good', 'review.discard.readyFaster']);
  });

  it('calls another ready tile as good as the coach’s only when the coach’s lead is within a twentieth and the puzzles accept it', () => {
    const f = (lead: number, puzzleOther: number) =>
      READY_LINES.asGood({
        top: { kind: 0, tile: 0, shanten: 0, acceptance: 4, accepts: [], danger: 0.01, score: lead, safety: 0, winChance: 0.4, winValue: 250 },
        other: { kind: 1, tile: 4, shanten: 0, acceptance: 4, accepts: [], danger: 0.01, score: 0, safety: 0, winChance: 0.4, winValue: 250 },
        paysTop: 200,
        paysOther: 200,
        puzzleTop: 1000,
        puzzleOther,
        freqTop: 1,
        freqOther: 1,
        parts: { speed: 0, value: 0, safety: 0, tieBreak: lead },
        kind: 'closeCall',
        lead,
        riskier: false,
        looked: false,
      } as Parameters<typeof READY_LINES.asGood>[0]);
    // The coach's expected points from winning: 0.4 × 250 = 100; a twentieth is 5.
    expect(READY_EVEN).toBe(0.05);
    expect(f(5, 1000)).toBe(true);
    expect(f(5.01, 1000)).toBe(false);
    expect(f(1, 900)).toBe(true);
    expect(f(1, 899)).toBe(false);
  });

  it('says neither edge alone made up for the extra tiles only when neither did', () => {
    // Step 72 of v5k-2534, seat 0 (a verifier's scan, bots seeded c0 to c3). The coach's 4p keeps 2 Dot ×4 against the
    // efficient 1p's six tiles; the lost speed is 23.0 points, the bigger win 7.8 and the safety edge 26.7. Safety alone
    // makes up for the tiles (speed + safety = 3.7), so "Neither edge alone would have made up for the extra tiles" was
    // false.
    const s = playedTo('v5k-2534', 72, 'c');
    const ranked = rankDiscards(s, 0, 'pro');
    const [top, eff] = [ranked[0], mostEfficient(ranked)];
    expect([kindInfo(top.kind).code, kindInfo(eff.kind).code]).toEqual(['4p', '1p']);
    const parts = tradeParts(top, eff);
    expect(tradeKind(top, eff)).toBe('saferValue');
    expect(parts.speed + parts.safety).toBeGreaterThan(0);
    const own = throwing(s, 0, '4p');
    expect([own.grade, own.reasonKey]).toEqual(['best', 'review.discard.coachSaferWorthMoreAlone']);
    expect(own.explanation).toBe(
      'Discarding 四筒 (4 Dot) was the coach’s choice: 一筒 (1 Dot) leaves more winning tiles, but 四筒 (4 Dot) is less likely to give another player a win, and the wait after it is worth more. Waiting on 2 Dot ×4 (3 台 on a discard, 4 台 self-drawn), a win pays about 252 points on average, against about 227 waiting on 2 Dot ×4 (2 台 on a discard, 3 台 self-drawn), 5 Dot ×2 (2 台 on a discard, 3 台 self-drawn). Even one of these edges alone would have made up for the extra tiles.',
    );
    expect(zh(own)).toBe(
      '打 四筒 跟教練的選擇一樣：打 一筒 聽的張數比較多，但打 四筒 比較不會讓別人胡，之後聽的牌也比較大。聽 二筒×4（3 台，自摸 4 台），胡了平均約 252 分；聽 二筒×4（2 台，自摸 3 台）、五筒×2（2 台，自摸 3 台），約 227 分。光靠其中一項，就已經抵得過少聽的張數。',
    );
    // Step 44 of v5k-12587, seat 2: the bigger win alone makes up for the tiles (speed + value = 0.65; the chance of
    // winning times what a win pays is higher on the coach's 7s, whatever the waits are valued at).
    const t = playedTo('v5k-12587', 44, 'c');
    const rt = rankDiscards(t, 2, 'pro');
    const pt = tradeParts(rt[0], mostEfficient(rt));
    expect(pt.speed + pt.value).toBeGreaterThan(0);
    expect(rt[0].winChance! * rt[0].winValue!).toBeGreaterThan(mostEfficient(rt).winChance! * mostEfficient(rt).winValue!);
    expect(throwing(t, 2, '7s').reasonKey).toBe('review.discard.coachSaferWorthMoreAlone');
  });

  it('does not say one edge alone made up for the extra tiles when that holds at one wait’s value only', () => {
    // Step 45 of w6a-2949, seat 0 (a verifier's scan, bots seeded k0 to k3). The coach's 9s is clearly safer and its wait
    // pays more. The bigger win alone falls short, and the safety edge makes up for the lost speed only with that speed
    // counted at the efficient tile's smaller win; counted at the coach's own, larger win it falls short. So neither
    // "neither edge alone" nor "even one edge alone" is true however the waits are valued, and the line says neither.
    const s = playedTo('w6a-2949', 45, 'k');
    const ranked = rankDiscards(s, 0, 'pro');
    const [top, eff] = [ranked[0], mostEfficient(ranked)];
    expect(kindInfo(top.kind).code).toBe('9s');
    const parts = tradeParts(top, eff);
    expect(tradeKind(top, eff)).toBe('saferValue');
    expect(parts.speed + parts.value).toBeLessThanOrEqual(0);
    expect(parts.speed + parts.safety).toBeGreaterThan(0);
    expect((top.winChance! - eff.winChance!) * top.winValue! * (1 - eff.danger) + parts.safety).toBeLessThanOrEqual(0);
    expect(parts.speed + parts.value + parts.safety).toBeGreaterThan(0);
    const own = throwing(s, 0, '9s');
    expect([own.grade, own.reasonKey]).toEqual(['best', 'review.discard.coachReadyAhead']);
    expect(own.explanation).toContain('the coach’s count puts 九條 (9 Bamboo) first.');
    expect(own.explanation).not.toContain('alone');
  });

  it('ends the coach’s hint for a safer tile worth more on what the two edges did, as the review does', () => {
    const hintAt = (seed: string, steps: number, bots: string, seat: number) => {
      const s = playedTo(seed, steps, bots);
      const ranked = rankDiscards(s, seat, 'pro');
      const [top, eff] = [ranked[0], mostEfficient(ranked)];
      const h = hintFor(s, seat);
      const line = h.discardReasonKey!.replace('hint.discard.', '');
      // The line's condition (`READY_HINTS`) and, apart from it, each clause (helpers/readyClaims.ts).
      expect(readyHintHolds(line, worthFacts(s, seat, top, eff))).toBe(true);
      expect(readyHintClaimFailures(s, seat, line, top, eff)).toEqual([]);
      return { h, own: throwing(s, seat, kindInfo(top.kind).code), parts: tradeParts(top, eff), speedAtCoachs: (top.winChance! - eff.winChance!) * top.winValue! * (1 - eff.danger) };
    };
    const tail = (h: ReturnType<typeof hintFor>) => h.discardReason!.slice(h.discardReason!.indexOf(' a win. ') + 8);
    const tailZh = (h: ReturnType<typeof hintFor>) => {
      const t = formatEngineReason(h.discardReasonKey!, h.discardReasonParams!, 'zh-TW');
      return t.slice(t.lastIndexOf('分。') + 2);
    };
    const NOTE = ' (Each tile shows the 台 the table scores for a win on it, on another player’s discard and self-drawn; the points average the two, paid as the table pays.)';
    const NOTE_ZH = '（每張牌列出胡別人打出的台數和自摸的台數；分數是兩種胡法照牌桌付法算出的平均。）';

    // Step 61 of ccrv-5, seat 0 (bots run): neither alone, together they do.
    const a = hintAt('ccrv-5', 61, 'run', 0);
    expect([a.h.discardReasonKey, a.own.reasonKey]).toEqual(['hint.discard.saferWorthMoreReady', 'review.discard.coachSaferWorthMore']);

    // Step 72 of v5k-2534, seat 0 (bots c): safety alone makes up for the tiles, at either wait's value.
    const b = hintAt('v5k-2534', 72, 'c', 0);
    expect([b.h.discardReasonKey, b.own.reasonKey]).toEqual(['hint.discard.saferWorthMoreReadyAlone', 'review.discard.coachSaferWorthMoreAlone']);
    expect(Math.min(b.parts.speed, b.speedAtCoachs) + b.parts.safety).toBeGreaterThan(0);
    expect(tail(b.h)).toBe('Even one of the two alone, the safer tile or the bigger win, would make up for the extra tiles.' + NOTE);
    expect(tailZh(b.h)).toBe('光靠其中一項（比較安全，或胡得比較大），就已經抵得過少聽的張數。' + NOTE_ZH);

    // Step 48 of w6a-10, seat 3 (bots k): the two together fall short, and the tie-breaks make up the rest.
    const c = hintAt('w6a-10', 48, 'k', 3);
    expect([c.h.discardReasonKey, c.own.reasonKey]).toEqual(['hint.discard.saferWorthMoreReadyTie', 'review.discard.coachSaferWorthMoreTie']);
    expect(c.parts.speed + c.parts.value + c.parts.safety).toBeLessThanOrEqual(0);
    expect(c.parts.tieBreak).toBeGreaterThan(0);
    expect(tail(c.h)).toBe(
      'Neither the safer tile nor the bigger win alone, nor the two together, would make up for the extra tiles; the coach’s order for close tiles, which also lets this tile go first, makes up the rest.' + NOTE,
    );
    expect(tailZh(c.h)).toBe('光是比較安全，或光是胡得比較大，甚至兩者加起來，都還抵不過少聽的張數；兩張牌接近時教練本來也先打這張，這一點補足了差距。' + NOTE_ZH);

    // Step 45 of w6a-2949, seat 0 (bots k): one edge is enough at one wait's value only, so the hint ends on what
    // always holds, as the review's coachReadyAhead does.
    const d = hintAt('w6a-2949', 45, 'k', 0);
    expect([d.h.discardReasonKey, d.own.reasonKey]).toEqual(['hint.discard.saferWorthMoreReadyAhead', 'review.discard.coachReadyAhead']);
    expect(d.parts.speed + d.parts.safety).toBeGreaterThan(0);
    expect(d.speedAtCoachs + d.parts.safety).toBeLessThanOrEqual(0);
    expect(tail(d.h)).toBe('Counting the chance of winning, what a win pays, the chance of dealing in, and which tile it lets go first when two are close, the coach’s count puts this tile first.' + NOTE);
    expect(tailZh(d.h)).toBe('把胡牌的機會、胡了能拿的分數、放槍的機會，以及兩張牌接近時先打哪張，都算進去，教練算出來是打這張最好。' + NOTE_ZH);
    expect(d.h.discardReason).not.toContain('alone');
  });

  it('does not say the coach’s wait is worth more when the pays it shows are the same', () => {
    // Step 41 of v5k-4948, seat 2: the coach's 7s wait is worth 202.4 a win against 202.0 for the efficient 8s, both
    // shown as about 174 points.
    const s = playedTo('v5k-4948', 41, 'c');
    const ranked = rankDiscards(s, 2, 'pro');
    const [top, eff] = [ranked[0], mostEfficient(ranked)];
    expect([kindInfo(top.kind).code, kindInfo(eff.kind).code]).toEqual(['7s', '8s']);
    expect(waitWorth(s, 2, top).points).toBe(waitWorth(s, 2, eff).points);
    expect(throwing(s, 2, '7s').reasonKey).toBe('review.discard.coachReadyAhead');
    // The coach's hint used to say "a win is worth more" here too; it now says neither edge.
    const h = hintFor(s, 2);
    expect(h.discardReasonKey).toBe('hint.discard.fewerReadyAhead');
    expect(h.discardReason).toBe(
      'Discard 七條 (7 Bamboo): you keep fewer winning tiles. Waiting on 8 Bamboo ×2 (0 台 on a discard, 1 台 self-drawn), East Wind ×2 (1 台 on a discard, 2 台 self-drawn), a win pays about 174 points on average; throwing 八條 (8 Bamboo) would wait on 6 Bamboo ×4 (0 台 on a discard, 1 台 self-drawn), 9 Bamboo ×1 (0 台 on a discard, 1 台 self-drawn): 1 more, at about 174 a win. Counting the chance of winning, what a win pays, the chance of dealing in, and which tile it lets go first when two are close, the coach’s count puts this tile first. (Each tile shows the 台 the table scores for a win on it, on another player’s discard and self-drawn; the points average the two, paid as the table pays.)',
    );
    expect(formatEngineReason(h.discardReasonKey!, h.discardReasonParams!, 'zh-TW')).toBe(
      '打 七條：聽的張數比較少。聽 八條×2（0 台，自摸 1 台）、東×2（1 台，自摸 2 台），胡了平均約 174 分；打 八條 會聽 六條×4（0 台，自摸 1 台）、九條×1（0 台，自摸 1 台），多 1 張，平均約 174 分。把胡牌的機會、胡了能拿的分數、放槍的機會，以及兩張牌接近時先打哪張，都算進去，教練算出來是打這張最好。（每張牌列出胡別人打出的台數和自摸的台數；分數是兩種胡法照牌桌付法算出的平均。）',
    );
  });

  it('calls a wider ready wait that is as good as the coach’s by its count “more winning tiles”, not “about as many”', () => {
    // Step 19 of v5k-172, seat 2: the player's White Dragon keeps 4 winning tiles against the coach's 3.
    const s = playedTo('v5k-172', 19, 'c');
    const ranked = rankDiscards(s, 2, 'pro');
    const [top, mine] = [ranked[0], ranked.find((o) => kindInfo(o.kind).code === 'B')!];
    expect([kindInfo(top.kind).code, top.acceptance, mine.acceptance]).toEqual(['7m', 3, 4]);
    const m = throwing(s, 2, 'B');
    expect([m.grade, m.reasonKey]).toEqual(['best', 'review.discard.asGoodWider']);
    expect(m.explanation).toBe(
      'Discarding 白 was as good as the coach’s 七萬: your hand stays ready with more winning tiles, and 白 is about as safe. The coach puts its own tile first, but by its count the difference is small.',
    );
    expect(zh(m)).toBe('打 白 跟教練打 七萬 一樣好：一樣聽牌，聽的張數還比較多，也差不多安全。教練把自己那張排在前面，但照它的算法差別很小。');
    // The English app names both tiles in English, as for asGood (apps/mobile reviewText.ts).
  });

  it('does not say the chances are about the same between two ready waits when they differ by more than a twentieth', () => {
    // Step 41 of rfx-2579, seat 0: the two waits are worth almost the same and the tie-breaks are the largest part of
    // the coach's lead (`tradeKind` 'closeCall'), but its 1p wins 45.7 percent of the time against 42.5 for 中 (Red
    // Dragon), more than a twentieth apart. The hint said "your chances are about the same either way"; it now says
    // what the review's coachReadyAhead says.
    const s = playedTo('rfx-2579', 41);
    const ranked = rankDiscards(s, 0, 'pro');
    const [top, eff] = [ranked[0], mostEfficient(ranked)];
    expect(tradeKind(top, eff)).toBe('closeCall');
    expect(top.winChance! - eff.winChance!).toBeGreaterThan(READY_EVEN * top.winChance!);
    const h = hintFor(s, 0);
    expect(h.discardReasonKey).toBe('hint.discard.fewerReadyAhead');
    expect(h.discardReason).toBe(
      'Discard 一筒 (1 Dot): you keep fewer winning tiles. Waiting on Red Dragon ×3 (2 台 on a discard, 3 台 self-drawn), a win pays about 193 points on average; throwing 中 (Red Dragon) would wait on 2 Dot ×4 (1 台 on a discard, 2 台 self-drawn): 1 more, at about 193 a win. Counting the chance of winning, what a win pays, the chance of dealing in, and which tile it lets go first when two are close, the coach’s count puts this tile first. (Each tile shows the 台 the table scores for a win on it, on another player’s discard and self-drawn; the points average the two, paid as the table pays.)',
    );
    expect(throwing(s, 0, '1p').reasonKey).toBe('review.discard.coachReadyAhead');
  });
});


describe('the review counts a wait as the Keep the 台 puzzles do', () => {
  /** A value puzzle's table: the hand, its sets, the dealer and the round wind (as puzzle_coach_agreement.test.ts). */
  function valueTable(p: ValuePuzzle): GameState {
    const melds = p.melds.map((m: PuzzleMeld) => ({ type: m.type, tiles: kindsToString(m.kinds), concealed: m.concealed }));
    const s = setup({}, [{ hand: kindsToString(p.hand), melds }, '', '', ''], 40);
    return { ...s, dealerSeat: p.dealerSeat, prevailingWind: p.prevailingWind };
  }

  it('gives every ready discard of a value puzzle the puzzle’s own expected score, for the dealer and for any other seat', () => {
    const seen = { dealer: 0, other: 0 };
    for (const d of [1, 2, 3] as const) {
      for (let i = 0; i < 20; i++) {
        const p = valuePuzzle(`pz-${i}`, d);
        const s = valueTable(p);
        const ranked = rankDiscards(s, 0, 'pro');
        for (const o of p.options) {
          if (!o.ready || !o.acceptance) continue;
          expect(valuePuzzleCount(s, 0, ranked.find((r) => r.kind === o.kind)!), `${p.seed} ${o.kind}`).toBe(o.expectedScore);
          seen[p.dealerSeat === 0 ? 'dealer' : 'other']++;
        }
      }
    }
    expect(seen.dealer).toBeGreaterThan(10);
    expect(seen.other).toBeGreaterThan(10);
  }, testLimit(30_000));
});

describe('every review line between two ready waits gives a reason the coach’s own numbers bear out', () => {
  /**
   * Every line the review can show between two discards that leave the hand ready is chosen by its condition in
   * `READY_LINES` (review.ts). This test reviews every ready discard at every ready position of the hands below and
   * checks, for every line shown, that it has a condition, that the condition holds, and, apart from the table, each
   * clause of what the sentence says (`readyClaimFailures`, helpers/readyClaims.ts). It takes about 20 seconds.
   * `scripts/review-scan.ts` runs both checks over any number of hands; a December 2026 run over 30,000 hands of four
   * Club bots (prefixes r6a, r6b and r6c, 0 to 9,999 each), 6,000 with the bots seeded c0 to c3 (r6v), 3,000 with a
   * Beginner bot in seat 0 and 3,000 with a bot that makes a random legal move one time in four in seat 0 found no line
   * whose condition or clauses failed (docs/ARCHITECTURE.md gives the counts).
   *
   * The hands: four Club bots (seeds run0 to run3, as `playedTo`), `ccrv-0` to `ccrv-299`, and the later hands of
   * `ccrv-300` to `ccrv-5999` where an earlier scan of all 6,000 found one of the rarer lines. At the same positions it
   * checks the coach's hint for its ready tile where it traded winning tiles: a line of `READY_HINTS` (hints.ts), whose
   * condition holds, and each of its clauses apart from the table (`readyHintClaimFailures`).
   */
  const LATER = [
    340, 391, 395, 408, 542, 590, 596, 667, 756, 918, 932, 951, 1443, 1609, 1716, 1815, 1851, 2061, 2179, 2365, 2612, 2681, 3588, 3595, 3657, 3813, 4036, 4243, 4481, 4487,
    4645, 4695, 4828, 4985, 5187, 5247, 5296, 5336, 5338, 5466, 5498, 5612, 5707, 5791, 5803, 5813, 5850, 5870,
  ];
  /**
   * Hands of verifiers' scans (the same four Club bots) where a line once gave a false reason: the close forms of
   * widerWaitAsMuch (av3d), the frequency reason of valueWait (v4r-7839, v4q-2264), and "as good as the coach's" for an
   * equally wide wait that pays less (v4r-4520, v4q-746).
   */
  const OTHER = ['av3d-8821', 'av3d-10202', 'v4r-7839', 'v4q-2264', 'v4r-4520', 'v4q-746'];
  /**
   * Hands of a later verifier's scan, with its bots seeded `c0` to `c3`: one edge alone made up for the extra tiles where
   * coachSaferWorthMore said neither did (v5k-12587, v5k-2534); the same pays shown for a wait "worth more" (v5k-4948);
   * a wider wait called "about as many" tiles (v5k-172).
   */
  const OTHER_C = ['v5k-12587', 'v5k-2534', 'v5k-4948', 'v5k-172'];
  /** Bots seeded `k0` to `k3`: one edge enough at one wait's value only (w6a-2949), the tie-breaks making up the rest (w6a-10). */
  const OTHER_K = ['w6a-10', 'w6a-2949'];
  const HANDS: Array<[string, string]> = [
    ...Array.from({ length: 300 }, (_, i): [string, string] => [`ccrv-${i}`, 'run']),
    ...LATER.map((h): [string, string] => [`ccrv-${h}`, 'run']),
    ...OTHER.map((h): [string, string] => [h, 'run']),
    ...OTHER_C.map((h): [string, string] => [h, 'c']),
    ...OTHER_K.map((h): [string, string] => [h, 'k']),
  ];
  it('in every case found, for each line that states why', () => {
    const seen: Record<string, number> = {};
    for (const [h, bots] of HANDS) {
      let s = newGame(h);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        const seat = s.turn;
        if (s.phase === 'discard' && currentShanten(s, seat) <= 0) {
          const ranked = rankDiscards(s, seat, 'pro');
          const top = ranked[0];
          if (top && top.shanten === 0) {
            // The coach's hint, when it says what its ready tile traded winning tiles for: a line of READY_HINTS whose
            // condition holds, and each of its clauses, checked apart from the table.
            const eff = mostEfficient(ranked);
            const hint = hintFor(s, seat);
            const hintKey = hint.discardReasonKey;
            if (hintKey && hintKey !== 'hint.discard.lastDiscard' && !(EFFICIENCY_REASON_KEYS as readonly string[]).includes(hintKey)) {
              const line = hintKey.replace('hint.discard.', '');
              const at = `${h} step ${step} seat ${seat} hint`;
              seen[`hint:${line}`] = (seen[`hint:${line}`] ?? 0) + 1;
              expect(Object.keys(READY_HINTS), at).toContain(line);
              expect(hint.bestDiscard?.kind, at).toBe(top.kind);
              expect(readyHintHolds(line, worthFacts(s, seat, top, eff)), at).toBe(true);
              expect(readyHintClaimFailures(s, seat, line, top, eff), at).toEqual([]);
            }
            for (const mine of ranked) {
              if (mine.shanten !== 0) continue;
              const m = reviewDecision(s, seat, { type: 'discard', tile: mine.tile });
              if (!m || ['missedWin', 'lastDiscard', 'lastDiscardRisky', 'best'].some((k) => m.reasonKey === `review.discard.${k}`)) continue;
              const key = m.reasonKey.replace('review.discard.', '');
              seen[key] = (seen[key] ?? 0) + 1;
              const at = `${h} step ${step} seat ${seat} ${kindInfo(mine.kind).code}`;
              // Every line between two ready discards has a condition in READY_LINES, and it holds.
              expect(Object.keys(READY_LINES), at).toContain(key);
              expect(readyReasonHolds(key, mine.kind === top.kind ? readyFacts(s, seat, top, eff) : readyFacts(s, seat, top, mine)), at).toBe(true);
              // What the sentence claims, checked clause by clause apart from the table (helpers/readyClaims.ts).
              expect(readyClaimFailures(s, seat, key, mine, top, eff), at).toEqual([]);
            }
          }
        }
        for (let p = 0; p < 4; p++) {
          const a = chooseAction(s, p, { skill: 'club', seed: `${bots}${p}` });
          if (a) {
            s = applyAction(s, p, a);
            break;
          }
        }
      }
    }
    expect(seen).toEqual({
      asGood: 80,
      asGoodSafer: 3,
      asGoodWider: 1,
      lessAcceptance: 321,
      lessSafe: 581,
      lessSafeQuiet: 71,
      coachWorthMore: 28,
      coachSaferWorthMore: 4,
      coachSaferWorthMoreAlone: 2,
      coachSaferWorthMoreTie: 2,
      coachSafer: 10,
      coachClaimable: 4,
      coachReadyAhead: 2,
      widerWait: 9,
      widerWaitAsMuch: 10,
      widerWaitAsMuchClose: 2,
      widerWaitAsMuchCloseSafer: 1,
      widerWaitSmaller: 4,
      widerWaitLessSafe: 7,
      widerWaitLessSafeTie: 2,
      widerWaitLessSafeValue: 10,
      valueWait: 24,
      smallerWait: 21,
      smallerWaitOften: 17,
      readyFaster: 18,
      readyClose: 15,
      readyCloseSafer: 2,
      readyCloseBoth: 1,
      // The coach's hint for its ready tile, where it traded winning tiles.
      'hint:worthMoreReady': 28,
      'hint:saferWorthMoreReady': 4,
      'hint:saferWorthMoreReadyAlone': 2,
      'hint:saferWorthMoreReadyTie': 2,
      'hint:saferWorthMoreReadyAhead': 1,
      'hint:saferReady': 10,
      'hint:claimableReady': 4,
      'hint:fewerReadyAhead': 1,
    });
  }, testLimit(120_000));
});
