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
  drawsLeft,
  efficientDiscard,
  ENGINE_REASON_KEYS,
  formatEngineReason,
  kindInfo,
  kindOf,
  kindsFromString,
  legalActions,
  likeliestReady,
  LOOKS_READY,
  newGame,
  rankDiscards,
  REVIEW_DANGER_GAP,
  reviewDecision,
  type GameState,
  type ReviewedMove,
} from '../src/index';
import { setup } from './helpers/state';
import { testLimit } from './helpers/timing';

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
    expect(m.reasonKey).toBe('review.discard.worseShanten');
  });

  it('keeping a value-honour pair the coach would break: your call', () => {
    const s = playedTo('lesson-pin-19', 40);
    const m = throwing(s, 0, '6s');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.discard.valuePair');
    expect(m.explanation).toBe('You kept the pair of 發 for its 台, as the lessons suggest, and stayed as close to ready: that is your call. The coach would throw 發: it plays for speed and safety and does not weigh 台 against speed.');
    expect(zh(m)).toBe('你為了台數留著 發 的對子，這是課程建議的做法，離聽牌也一樣近：要不要留由你判斷。教練會打 發：它只求快和安全，不拿台數跟速度比。');
  });

  it('throwing another suit with twelve 萬: your call, where the coach throws a 萬', () => {
    const s = setup({}, ['1m 3m 3m 4m 4m 4m 5m 6m 7m 7m 9m 9m 2p 6p 9p 1s 4s', '', '', ''], 30);
    const m = throwing(s, 0, '2p');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.discard.flush');
    expect(m.explanation).toBe(
      'You threw 二筒 to keep Characters for a flush, as the lessons suggest with eleven or more tiles of one suit, and stayed as close to ready: that is your call. The coach would throw 一萬: it plays for speed and safety and does not weigh 台 against speed.',
    );
    expect(zh(m)).toBe('你打 二筒，留著萬子做一色，這是課程在同一門有十一張以上時建議的做法，離聽牌也一樣近：要不要做由你判斷。教練會打 一萬：它只求快和安全，不拿台數跟速度比。');
    // With ten of the suit the lesson does not apply, and the same kind of throw is graded on speed alone.
    const ten = setup({}, ['1m 3m 3m 4m 4m 4m 5m 6m 7m 9m 2p 6p 9p 1s 4s 7s 8s', '', '', ''], 30);
    const t = rankDiscards(ten, 0, 'pro');
    const offSuit = ['2p', '6p', '9p', '1s', '4s'].map((c) => throwing(ten, 0, c)).filter((x) => x.highlightActual !== t[0].kind);
    for (const x of offSuit) expect(x.reasonKey).not.toBe('review.discard.flush');
  });

  it('a 碰 of a value honour that keeps the hand as close to ready: your call, where the coach passes', () => {
    const s = playedTo('lesson-pin-4', 22);
    expect(s.phase).toBe('claim');
    const pong = legalActions(s, 3).find((a) => a.type === 'pong')!;
    const m = reviewDecision(s, 3, pong)!;
    expect(m.best?.type).toBe('pass');
    expect(m.grade).toBe('choice');
    expect(m.reasonKey).toBe('review.call.valuePong');
    expect(m.explanation).toBe('A pong of 發 that leaves you as close to ready, for its 1 台, is a judgement the lessons leave to you. The coach would pass: it plays for speed and safety and does not weigh 台 against speed, and the pong brings the hand no closer.');
    expect(zh(m)).toBe('碰發，離聽牌一樣近，多 1 台：要不要碰，課程讓你自己判斷。教練不會碰：它只求快和安全，不拿台數跟速度比，這次碰也沒有讓牌更接近聽牌。');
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

  it('has no line that cannot be produced: the old "pushed" verdict is gone', () => {
    expect(ENGINE_REASON_KEYS['review.discard.pushed']).toBeUndefined();
    expect(ENGINE_REASON_KEYS['review.grade.choice'].en).toBe('Your call');
    expect(ENGINE_REASON_KEYS['review.grade.choice']['zh-TW']).toBe('由你判斷');
  });
});
