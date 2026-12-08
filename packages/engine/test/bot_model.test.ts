import { describe, expect, it } from 'vitest';
import {
  applyAction,
  BOT_WEIGHTS,
  chooseAction,
  currentShanten,
  legalActions,
  shantenAfterClaim,
  claimRate,
  countsFromKinds,
  effectiveAcceptance,
  kindFromCode,
  kindOf,
  kindsFromString,
  newGame,
  NUM_PLAY_KINDS,
  rankDiscards,
  tenpaiChance,
  unseenCounts,
  waitChanceEv,
  waitContext,
  winChanceChain,
  winValue,
  withRules,
  type Counts,
  type GameState,
} from '../src/index';
import { setup } from './helpers/state';

const k = kindFromCode;
const all = (n: number): Counts => new Array<number>(NUM_PLAY_KINDS).fill(n);
const none = (): boolean[] => new Array<boolean>(NUM_PLAY_KINDS).fill(false);

/** Run `body` with some BOT_WEIGHTS overridden, restoring them after. */
function withWeights(over: Partial<typeof BOT_WEIGHTS>, body: () => void): void {
  const saved = { ...BOT_WEIGHTS };
  try {
    Object.assign(BOT_WEIGHTS, over);
    body();
  } finally {
    Object.assign(BOT_WEIGHTS, saved);
  }
}

describe('the win-chance chain (Pro)', () => {
  it('rises with acceptance and with the wall left, and falls one step further from ready', () => {
    const quiet = [0, 0, 0];
    expect(winChanceChain(1, 20, 80, 40, quiet)).toBeGreaterThan(winChanceChain(1, 10, 80, 40, quiet));
    expect(winChanceChain(1, 10, 80, 56, quiet)).toBeGreaterThan(winChanceChain(1, 10, 80, 20, quiet));
    expect(winChanceChain(2, 10, 80, 40, quiet)).toBeLessThan(winChanceChain(1, 10, 80, 40, quiet));
    // No draws left: no win.
    expect(winChanceChain(0, 8, 80, 0, quiet)).toBe(0);
    for (const p of [winChanceChain(0, 8, 80, 60, quiet), winChanceChain(6, 40, 80, 60, quiet)]) {
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(1);
    }
  });

  it('falls when the opponents are likelier to be ready (they may win first)', () => {
    expect(winChanceChain(1, 12, 80, 40, [0.6, 0.3, 0.3])).toBeLessThan(winChanceChain(1, 12, 80, 40, [0, 0, 0]));
  });
});

describe('claim-aware acceptance (Pro)', () => {
  it('counts a pair held (pong from any seat) above a chow shape (chow from the left) above a draw-only tile', () => {
    const unseen = all(2);
    // 5m 5m: a pong of 5m; 7p 8p: a chow on 6p or 9p; 1s: drawn only (a pair with a second 1s).
    const hand = countsFromKinds(kindsFromString('55m 78p 1s'));
    const pong = effectiveAcceptance(hand, false, [k('5m')], unseen);
    const chow = effectiveAcceptance(hand, false, [k('6p')], unseen);
    const draw = effectiveAcceptance(hand, false, [k('1s')], unseen);
    expect(pong).toBeGreaterThan(chow);
    expect(chow).toBeGreaterThan(draw);
    expect(draw).toBeCloseTo(2 / 1.6, 10);
    expect(pong).toBeCloseTo((2 * (1 + claimRate(k('5m')))) / 1.6, 10);
  });

  it('a ready hand weighs each winning copy by how often it is thrown: honours and terminals most', () => {
    expect(claimRate(k('E'))).toBeGreaterThan(claimRate(k('2m')));
    expect(claimRate(k('1p'))).toBe(claimRate(k('E')));
    expect(claimRate(k('2m'))).toBeGreaterThan(claimRate(k('5s')));
    const unseen = all(3);
    const hand = countsFromKinds(kindsFromString('123m 4p'));
    expect(effectiveAcceptance(hand, true, [k('4p')], unseen)).toBeCloseTo((3 * (1 + claimRate(k('4p')))) / 2.6, 10);
  });
});

describe('the danger read (Pro)', () => {
  const seat = { discards: kindsFromString('E S 1m 9p 2s'), melds: [], flush: false };
  const read = { ownDiscards: none(), passed: none(), flushSuit: -1 };

  it('reads a seat with five exposed sets as ready, and a longer row as likelier ready', () => {
    const five = { ...seat, melds: Array.from({ length: 5 }, () => ({ type: 'pong' as const, tiles: [0, 1, 2], concealed: false })) };
    expect(tenpaiChance(five, 30)).toBe(1);
    const long = { ...seat, discards: kindsFromString('E S W N C 1m 9p 2s 8s 1p 9m 3m 7p') };
    expect(tenpaiChance(long, 20)).toBeGreaterThan(tenpaiChance(seat, 50));
  });

  it('gives a kind with no copy unseen no chance of being a wait', () => {
    const unseen = all(3);
    unseen[k('4m')] = 0;
    const ctx = waitContext(seat, read, new Set());
    expect(waitChanceEv(ctx, k('4m'), unseen)).toBe(0);
    expect(waitChanceEv(ctx, k('5m'), unseen)).toBeGreaterThan(0);
  });

  it('reads a seat’s own discard (熟張) as far less likely a wait than the same kind not thrown', () => {
    const unseen = all(3);
    const thrown = { ...read, ownDiscards: none() };
    thrown.ownDiscards[k('5m')] = true;
    const withOwn = waitContext({ ...seat, discards: [...seat.discards, k('5m')] }, thrown, new Set());
    const without = waitContext({ ...seat, discards: [...seat.discards, k('5s')] }, read, new Set());
    expect(waitChanceEv(withOwn, k('5m'), unseen)).toBeLessThan(waitChanceEv(without, k('5m'), unseen) / 3);
  });
});

describe('what a win is worth (Pro)', () => {
  it('is 250 points under the default rules, a quarter more for the dealer, and scales with the base and 台', () => {
    const rules = withRules({});
    expect(winValue(rules, false)).toBeCloseTo(250, 6);
    expect(winValue(rules, true)).toBeCloseTo(312.5, 6);
    expect(winValue(withRules({ basePoints: 200, taiPoints: 40 }), false)).toBeCloseTo(500, 6);
  });
});

/**
 * Seat 0 (dealer, East; East round) to discard. Seat 1 has four exposed pongs, so it looks ready,
 * and has thrown `safe`.
 */
function threatened(hand: string, safe: string): GameState {
  const s = setup({}, [hand, { hand: '2s 3s 4s E', melds: [{ type: 'pong', tiles: 'WWW' }, { type: 'pong', tiles: 'CCC' }, { type: 'pong', tiles: 'FFF' }, { type: 'pong', tiles: '999s' }] }, '', ''], 30);
  s.players[1].discards = kindsFromString(safe).map((kind) => kind * 4 + 3);
  return s;
}

describe('the expected-points ranking (Pro)', () => {
  it('between two tiles that keep the same distance and acceptance, throws the safer one', () => {
    // 1m and 1p are both isolated terminals with two copies unseen; seat 1 has thrown 1p, seat 2 (not last) 1m.
    const s = threatened('567m 789m 567p 789p 55s 1m 1p E', '1p');
    s.players[2].discards = [k('1m') * 4 + 2, k('N') * 4 + 3];
    const ranked = rankDiscards(s, 0, 'pro');
    const one = (code: string) => ranked.find((r) => r.kind === k(code))!;
    expect([one('1m').shanten, one('1m').acceptance]).toEqual([one('1p').shanten, one('1p').acceptance]);
    expect(one('1p').danger).toBeLessThan(one('1m').danger);
    expect(one('1p').safety).toBeLessThan(one('1m').safety);
    expect(one('1p').score).toBeGreaterThan(one('1m').score);
    expect(ranked.indexOf(one('1p'))).toBeLessThan(ranked.indexOf(one('1m')));
  });

  it('never steps back from the nearest distance, even against a ready-looking opponent', () => {
    const s = threatened('24677m 3568p 24578s 2m 5p 3s', '4s');
    const ranked = rankDiscards(s, 0, 'pro');
    expect(ranked[0].shanten).toBe(Math.min(...ranked.map((r) => r.shanten)));
    // Ranked by distance first.
    for (let i = 1; i < ranked.length; i++) expect(ranked[i].shanten).toBeGreaterThanOrEqual(ranked[i - 1].shanten);
  });

  it('without its deal-in terms (`proDanger` 0) ranks by speed alone, still reporting the danger it reads', () => {
    const s = threatened('567m 789m 567p 789p 55s 1m 1p E', '1p');
    s.players[2].discards = [k('1m') * 4 + 2, k('N') * 4 + 3];
    withWeights({ proDanger: 0 }, () => {
      const ranked = rankDiscards(s, 0, 'pro');
      const one = (code: string) => ranked.find((r) => r.kind === k(code))!;
      // Equal speed and tie-breaks: the lower kind first, though 1m is the more dangerous.
      expect(one('1m').score).toBe(one('1p').score);
      expect(ranked.indexOf(one('1m'))).toBeLessThan(ranked.indexOf(one('1p')));
      expect(one('1m').danger).toBeGreaterThan(one('1p').danger);
    });
  });

  it('is deterministic: the same state ranks the same way and the seed never changes the discard', () => {
    let s = newGame('ev-det');
    let checked = 0;
    for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
      for (let seat = 0; seat < 4; seat++) {
        const a = chooseAction(s, seat, { seed: `d${seat}`, skill: 'pro' });
        if (!a) continue;
        if (a.type === 'discard') {
          expect(rankDiscards(s, seat, 'pro')).toEqual(rankDiscards(s, seat, 'pro'));
          expect(chooseAction(s, seat, { seed: 'other', skill: 'pro' })).toEqual(a);
          expect(kindOf(a.tile)).toBe(rankDiscards(s, seat, 'pro')[0].kind);
          checked++;
        }
        s = applyAction(s, seat, a);
        break;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('claims as near to ready as the best claim on offer, and never claims to stand still or step back', () => {
    let claims = 0;
    for (let g = 0; g < 8; g++) {
      let s = newGame(`ev-claims-${g}`);
      for (let step = 0; step < 3000 && s.phase !== 'ended'; step++) {
        for (let seat = 0; seat < 4; seat++) {
          const a = chooseAction(s, seat, { seed: `c${seat}`, skill: 'pro' });
          if (!a) continue;
          if (s.phase === 'claim' && (a.type === 'pong' || a.type === 'chi')) {
            claims++;
            const before = currentShanten(s, seat, 'pro');
            const nearest = Math.min(...legalActions(s, seat).filter((x) => x.type === 'pong' || x.type === 'chi').map((x) => shantenAfterClaim(s, seat, x)));
            expect(shantenAfterClaim(s, seat, a)).toBe(nearest);
            expect(shantenAfterClaim(s, seat, a)).toBeLessThan(before);
          }
          s = applyAction(s, seat, a);
          break;
        }
      }
    }
    expect(claims).toBeGreaterThan(5);
  });

  it('keeps the plain count of improving copies for the coach, whatever acceptance the chain used', () => {
    const s = setup({}, ['123m 456m 789m 123p 55p 7s E N', '', '', ''], 30);
    const club = rankDiscards(s, 0, 'club');
    for (const r of rankDiscards(s, 0, 'pro')) {
      const c = club.find((x) => x.kind === r.kind)!;
      expect([r.shanten, r.acceptance, r.accepts]).toEqual([c.shanten, c.acceptance, c.accepts]);
    }
    expect(unseenCounts(s, 0)[k('E')]).toBe(3);
  });
});
