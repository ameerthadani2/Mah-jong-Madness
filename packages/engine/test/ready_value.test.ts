/**
 * What a ready hand's win is worth to Pro (`readyWinValue`, botEv.ts): each live winning tile scored by the table's
 * own scorer, won on a discard and self-drawn, paid as the table pays, weighted by how often it comes. These tests
 * tie it to the scorer and the payments, and check the edge cases: a table with no wall, no draws left, a wait with
 * every winning tile gone, the 台 cap, the dealer and a dealer streak, flowers, a concealed hand, a 嚦咕嚦咕 table
 * and the big preset. Every value is finite and every move legal.
 */
import { describe, expect, it } from 'vitest';
import {
  BOT_WEIGHTS,
  chooseAction,
  computePayments,
  countsFromKinds,
  DEFAULT_RULES,
  drawsLeft,
  isLegal,
  kindFromCode,
  kindOf,
  preventedPoints,
  rankDiscards,
  readyPayment,
  readySeat,
  readyWaits,
  readyWinValue,
  rulesFromPreset,
  scoreWin,
  scoreWinBothWays,
  scoreWinGivenWaits,
  liveWaitsBeforeWin,
  shownTai,
  waitWorth,
  hintFor,
  kindsFromString,
  unseenCounts,
  winValue,
  withRules,
  type DiscardAdvice,
  type GameState,
  type RuleSet,
} from '../src/index';
import { PRO_READY_OFF } from './helpers/gate';
import { discard, setup, type SeatSpec } from './helpers/state';
import { timeBound } from './helpers/timing';

/** The rest of the table: three seats of plain tiles that hold no copy the tests read. */
const OTHERS = ['147m 258m 369p 147s 2s 3s', '258p 147p 369s 258s 6m 9m', '159m 159p 159s 26m 26p 2s'];

function table(seat0: string | SeatSpec, rules: Partial<RuleSet> = {}, draws = 40, others: string[] = OTHERS): GameState {
  return setup(rules, [seat0, ...others], draws);
}

/** The ranking entry of discarding `code` from seat 0. */
function option(s: GameState, code: string): DiscardAdvice {
  const k = kindFromCode(code);
  const o = rankDiscards(s, 0, 'pro').find((x) => x.kind === k);
  if (!o) throw new Error(`no option ${code}`);
  return o;
}

/** Seat 0's concealed tiles after throwing `code`, as counts. */
function countsAfter(s: GameState, code: string): number[] {
  const kinds = s.players[0].hand.map(kindOf);
  kinds.splice(kinds.indexOf(kindFromCode(code)), 1);
  return countsFromKinds(kinds);
}

function withWeights<T>(w: Partial<typeof BOT_WEIGHTS>, f: () => T): T {
  const saved = { ...BOT_WEIGHTS };
  Object.assign(BOT_WEIGHTS, w);
  try {
    return f();
  } finally {
    Object.assign(BOT_WEIGHTS, saved);
  }
}

/** Every number of Pro's ranking finite, and Pro's own move legal. */
function sane(s: GameState): void {
  for (const o of rankDiscards(s, 0, 'pro')) for (const x of [o.score, o.danger, o.safety, o.winPoints!, o.speed!, o.winChance!, o.winValue!]) expect(Number.isFinite(x)).toBe(true);
  const a = chooseAction(s, 0, { skill: 'pro' });
  expect(a).not.toBeNull();
  expect(isLegal(s, 0, a!)).toBe(true);
}

// Seat 0 deals (東). Throwing N leaves 單騎 on E; throwing E leaves 單騎 on N.
const SINGLE = '123m 456m 789p 234s 567s E N';

describe('a ready hand’s win, as Pro values it', () => {
  it('is paid exactly as the table pays: one payer or three, the dealer’s 台 per payer, the cap', () => {
    for (const rules of [DEFAULT_RULES, rulesFromPreset('big'), withRules({ maxTai: 8 }), withRules({ dealerTai: 2, dealerStreakTai: 1 })]) {
      for (const dealerStreak of [0, 1, 3]) {
        for (const seat of [0, 2]) {
          const c = { rules, seat, dealerSeat: 0, dealerStreak, prevailingWind: 0, melds: [], flowers: [] };
          for (let tai = 0; tai <= 12; tai++) {
            const paid = (self: boolean, from?: number) => computePayments(rules, seat, 0, dealerStreak, tai, self, from).reduce((a, p) => a + p.points, 0);
            expect(readyPayment(c, tai, true)).toBeCloseTo(paid(true), 9);
            // On a discard: each other seat throws it a third of the time.
            const others = [0, 1, 2, 3].filter((x) => x !== seat);
            expect(readyPayment(c, tai, false)).toBeCloseTo(others.reduce((a, f) => a + paid(false, f), 0) / 3, 9);
          }
        }
      }
    }
  });

  it('scores each live winning tile with the table’s scorer, won on a discard and self-drawn, and weighs it by how often it comes', () => {
    const s = table(SINGLE);
    const c = readySeat(s, 0);
    const unseen = unseenCounts(s, 0);
    const waits = readyWaits(c, countsAfter(s, 'N'), [kindFromCode('E')], unseen);
    expect(waits.map((w) => w.kind)).toEqual([kindFromCode('E')]);
    const w = waits[0];
    const concealed = countsAfter(s, 'N').flatMap((n, k) => new Array<number>(n).fill(k));
    const ctx = { rules: s.rules, seat: 0, dealerSeat: 0, dealerStreak: 0, prevailingWind: 0, concealed, melds: [], flowers: [], winningTile: kindFromCode('E') };
    const noDealer = (items: { key: string; tai: number }[]) => items.filter((i) => i.key !== 'dealer' && i.key !== 'dealer_streak').reduce((a, i) => a + i.tai, 0);
    expect(w.taiDiscard).toBe(noDealer(scoreWin({ ...ctx, selfDrawn: false, fromSeat: 1 }).items));
    expect(w.taiSelf).toBe(noDealer(scoreWin({ ...ctx, selfDrawn: true }).items));
    // Concealed: 門清 1 and 獨聽 1 on a discard; 門清自摸 3 and 獨聽 1 self-drawn.
    expect([w.taiDiscard, w.taiSelf]).toEqual([2, 4]);
    // An honour is thrown often (claimRate 3.4): most of its wins come on a discard.
    expect(w.selfShare).toBeCloseTo(1 / (1 + 1.6 * 3.4), 12);
    expect(w.live).toBe(unseen[kindFromCode('E')]);
    const value = readyWinValue(c, countsAfter(s, 'N'), [kindFromCode('E')], unseen);
    expect(value).toBeCloseTo(w.points + preventedPoints(s.rules), 9);
    // Pro's ranking uses it for the ready discard, and its win chance times it is the win term.
    const o = option(s, 'N');
    expect(o.shanten).toBe(0);
    expect(o.winValue).toBe(value);
    expect(o.winPoints).toBe(o.winChance! * o.winValue!);
  });

  it('with the part off (the previous Pro, research only), every discard has one value for the hand', () => {
    const s = table(SINGLE);
    const off = withWeights(PRO_READY_OFF, () => option(s, 'N'));
    expect(off.winValue).toBe(winValue(s.rules, true));
    expect(option(s, 'N').winValue).not.toBe(off.winValue);
  });

  it('an open hand gains 1 台 by self-draw (自摸), a concealed one 2 more (門清自摸 3 against 門清 1)', () => {
    const open = table({ hand: '456m 789p 234s 567s E N', melds: [{ type: 'chow', tiles: '123m' }] });
    const [w] = readyWaits(readySeat(open, 0), countsAfter(open, 'N'), [kindFromCode('E')], unseenCounts(open, 0));
    expect([w.taiDiscard, w.taiSelf]).toEqual([1, 2]);
    // The concealed hand's wait is worth more: same tile, more 台.
    const closed = table(SINGLE);
    expect(option(closed, 'N').winValue!).toBeGreaterThan(option(open, 'N').winValue!);
  });

  it('counts the flowers: a seat flower adds 1 台 to every win', () => {
    const plain = table(SINGLE);
    const flower = table({ hand: SINGLE, flowers: 'f1' });
    const of = (s: GameState) => readyWaits(readySeat(s, 0), countsAfter(s, 'N'), [kindFromCode('E')], unseenCounts(s, 0))[0];
    expect(of(flower).taiDiscard).toBe(of(plain).taiDiscard + 1);
    expect(of(flower).taiSelf).toBe(of(plain).taiSelf + 1);
    sane(flower);
  });

  it('the dealer and a dealer streak: the extra 台 are paid per payer, so a streak raises the dealer’s value', () => {
    const s0 = table(SINGLE);
    const s3 = { ...table(SINGLE), dealerStreak: 3 };
    expect(option(s3, 'N').winValue!).toBeGreaterThan(option(s0, 'N').winValue!);
    // A non-dealer's wait gains from a streak too, but less: the dealer pays the extra only when it pays at all.
    const nd = (streak: number) => {
      const s = { ...table(SINGLE), dealerSeat: 1, dealerStreak: streak };
      return option(s, 'N').winValue!;
    };
    expect(nd(3) - nd(0)).toBeLessThan(option(s3, 'N').winValue! - option(s0, 'N').winValue!);
    expect(nd(3)).toBeGreaterThan(nd(0));
    sane(s3);
  });

  it('the 台 cap (maxTai) caps every wait’s payment as the table does', () => {
    // A concealed 清一色: well over 8 台 on any wait.
    const hand = '111m 234m 456m 678m 999m 2m E';
    const others = ['123p 456p 789p 123s 456s 7s', '123p 456p 789p 123s 456s 7s', '123p 456p 789p 123s 456s 7s'];
    const free = table(hand, {}, 40, others);
    const capped = table(hand, { maxTai: 8 }, 40, others);
    const waitsOf = (s: GameState) => readyWaits(readySeat(s, 0), countsAfter(s, 'E'), option(s, 'E').accepts, unseenCounts(s, 0));
    const ws = waitsOf(capped);
    expect(ws.length).toBeGreaterThan(0);
    for (const w of ws) {
      expect(w.taiDiscard).toBeGreaterThan(8);
      // 100 + 8 × 20 from the one payer, plus the dealer's 1 台 (20 points).
      expect(readyPayment(readySeat(capped, 0), w.taiDiscard, false)).toBe(100 + 8 * 20 + 20);
    }
    expect(option(capped, 'E').winValue!).toBeLessThan(option(free, 'E').winValue!);
    sane(capped);
  });

  it('a ready hand whose every winning tile is gone is worth 0, and its win chance is 0 too', () => {
    // The other three 東 are in the other seats' discard rows.
    const s = table(SINGLE);
    const E = kindFromCode('E');
    let copy = 0;
    for (const p of s.players.slice(1)) {
      const id = E * 4 + 1 + copy++;
      p.hand = p.hand.filter((t) => t !== id);
      p.discards.push(id);
    }
    // Ids E*4+1..3 were free (seat 0 holds E*4): check the rows hold them and seat 0 sees none left.
    expect(unseenCounts(s, 0)[E]).toBe(0);
    expect(readyWinValue(readySeat(s, 0), countsAfter(s, 'N'), [E], unseenCounts(s, 0))).toBe(0);
    const o = option(s, 'N');
    expect(o.winPoints).toBe(0);
    sane(s);
  });

  it('a table with no wall (a puzzle rebuilt from what it shows) and a table with no draws left', () => {
    const full = table(SINGLE);
    const bare = { ...full, wall: undefined, drawIndex: undefined, backIndex: undefined, players: full.players.map((p, i) => (i === 0 ? p : { ...p, hand: [] })) } as unknown as GameState;
    expect(drawsLeft(bare)).toBeNaN();
    sane(bare);
    expect(option(bare, 'N').winValue).toBe(option(full, 'N').winValue);
    const last = table(SINGLE, {}, 0);
    expect(drawsLeft(last)).toBe(0);
    sane(last);
    // Nothing left to draw: the win chance is 0, whatever the wait is worth.
    expect(option(last, 'N').winPoints).toBe(0);
    expect(Number.isFinite(option(last, 'N').winValue!)).toBe(true);
  });

  it('a 嚦咕嚦咕 table: a hand ready for five sets and a pair is valued by its waits; one ready for seven pairs and a triplet keeps one value', () => {
    const plain = table(SINGLE, { liguTai: 4 });
    expect(option(plain, 'N').winValue).toBe(option(table(SINGLE), 'N').winValue);
    sane(plain);
    // Ready for 嚦咕嚦咕 on 9m. Its distance is compared with the margin added (`liguPath`: rank 0 + 1), so the ranking
    // does not treat it as ready and values it, as the frozen candidate did, with one value for the hand.
    const s = table('11m 22m 33p 44p 55s 66s EEE 9m N', { liguTai: 4 });
    const o = option(s, 'N');
    expect(o.ligu).toBe(true);
    expect(o.rank).toBe(BOT_WEIGHTS.liguMargin);
    expect(o.winValue).toBe(winValue(s.rules, true));
    // Its wait, scored, would carry the 嚦咕嚦咕 台.
    const ws = readyWaits(readySeat(s, 0), countsAfter(s, 'N'), [kindFromCode('9m')], unseenCounts(s, 0));
    expect(ws.map((w) => w.taiDiscard >= 4)).toEqual([true]);
    sane(s);
  });

  it('the big preset scales the value with the stakes', () => {
    const small = table(SINGLE);
    const big = table(SINGLE, { basePoints: 300, taiPoints: 100 });
    expect(option(big, 'N').winValue!).toBeGreaterThan(3 * option(small, 'N').winValue!);
    sane(big);
  });

  it('scores each wait both ways from one reading of the tiles, with the same results as two scoreWin calls', () => {
    // One suit, many readings: each winning kind is scored won on a discard and self-drawn, with and without the
    // hand's live waits given, at the dealer's seat and another, with a streak, a cap and a 嚦咕嚦咕 table.
    const hands = ['1112223456789999m', '2334556666778899m', '111m 234m 456m 678m 999m 2m', '11m 22m 33p 44p 55s 66s EEE 9m'];
    for (const rules of [DEFAULT_RULES, withRules({ maxTai: 8, dealerStreakTai: 2 }), withRules({ liguTai: 4 })]) {
      for (const hand of hands) {
        const concealed = kindsFromString(hand);
        const live = liveWaitsBeforeWin({ rules, concealed, melds: [] });
        for (const seat of [0, 1]) {
          for (let k = 0; k < 34; k++) {
            const ctx = { rules, seat, dealerSeat: 0, dealerStreak: 2, prevailingWind: 0, concealed, melds: [], flowers: [], winningTile: k };
            const both = scoreWinBothWays(ctx, (seat + 1) % 4, live);
            expect(both.discard).toEqual(scoreWin({ ...ctx, selfDrawn: false, fromSeat: (seat + 1) % 4 }));
            expect(both.selfDrawn).toEqual(scoreWin({ ...ctx, selfDrawn: true }));
            expect(scoreWinGivenWaits({ ...ctx, selfDrawn: true }, live)).toEqual(both.selfDrawn);
          }
        }
      }
    }
  });

  it('a wait line shows the 台 the table scores: the dealer’s 台 and streak included, and capped as the table caps', () => {
    // Seat 0 deals with a streak of 2 at a table that pays 2 台 a streak hand: every win of seat 0 carries 1 + 4.
    const rules = withRules({ maxTai: 8, dealerStreakTai: 2 });
    const hand = '111m 234m 456m 678m 999m 2m E';
    const others = ['123p 456p 789p 123s 456s 7s', '123p 456p 789p 123s 456s 7s', '123p 456p 789p 123s 456s 7s'];
    for (const dealerSeat of [0, 1]) {
      const s = { ...setup(rules, [hand, ...others], 40), dealerSeat, dealerStreak: 2 };
      const o = option(s, 'E');
      const w = waitWorth(s, 0, o);
      expect(w.waits.length).toBeGreaterThan(0);
      const concealed = kindsFromString('111m 234m 456m 678m 999m 2m');
      for (const x of w.waits) {
        const ctx = { rules, seat: 0, dealerSeat, dealerStreak: 2, prevailingWind: s.prevailingWind, concealed, melds: [], flowers: [], winningTile: x.kind };
        const onDiscard = scoreWin({ ...ctx, selfDrawn: false, fromSeat: 1 }).tai;
        const selfDrawn = scoreWin({ ...ctx, selfDrawn: true }).tai;
        expect([shownTai(s, 0, x.taiDiscard), shownTai(s, 0, x.taiSelf)]).toEqual([onDiscard, selfDrawn]);
        // The cap applies to the hand's own 台; the dealer's sit outside it, as the table counts them.
        expect(onDiscard).toBe(dealerSeat === 0 ? 8 + 1 + 4 : 8);
        expect(w.listZh).toContain(`（${onDiscard} 台，自摸 ${selfDrawn} 台）`);
        expect(w.list).toContain(`(${onDiscard} 台 on a discard, ${selfDrawn} 台 self-drawn)`);
      }
    }
  });

  it('stays quick on the slowest ready hands: one suit with many ready discards, and a claim window of three tied chows', () => {
    // Bounds catch an order-of-magnitude slowdown (helpers/timing.ts). What these took on a desktop, with the JIT
    // and without it, is in docs/ARCHITECTURE.md (the speed paragraph after the holdout-r12 result).
    const time = (f: () => unknown): number => {
      for (let i = 0; i < 3; i++) f();
      let best = Infinity;
      for (let r = 0; r < 5; r++) {
        const t0 = performance.now();
        f();
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const flush = table('1112223456789999m 5m', {}, 40, ['147p 258p 369s 147s 2s 3s', '258s EEE SSS 6p 9p', 'WWW NNN 159s 26p CC']);
    expect(rankDiscards(flush, 0, 'pro').filter((o) => o.shanten === 0).length).toBeGreaterThanOrEqual(6);
    expect(time(() => rankDiscards(flush, 0, 'pro'))).toBeLessThan(timeBound(25));
    expect(time(() => hintFor(flush, 0))).toBeLessThan(timeBound(25));
    const window = discard(setup({}, ['147p 258p 369s 147s 2s 3s 4m', '2334556666778899m', '258s EEE SSS 6p 9p', 'WWW NNN 159s 26p CC'], 40), 0, '4m');
    expect(window.pending).toBeDefined();
    expect(time(() => chooseAction(window, 1, { seed: 'x', skill: 'pro' }))).toBeLessThan(timeBound(40));
    expect(time(() => hintFor(window, 1))).toBeLessThan(timeBound(40));
  });
});
