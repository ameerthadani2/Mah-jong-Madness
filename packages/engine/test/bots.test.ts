import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyAction, BOT_WEIGHTS, chooseAction, hintFor, isLegal, kindOf, kindsFromString, newGame, rankDiscards, readOpponents, unseenCounts, viewFor, viewToState, waitsFor, type BotSkill, type GameState } from '../src/index';
import { coachAction, currentShanten } from '../src/bot';
import { differingHands, GATE_CHANGE_ADVICE, GATE_HANDS, GATE_MAX_DROP, gateFailures, standing, summarise, termsVerdict, type GateReference } from './helpers/gate';
import { replayReference, type ReferenceFile } from './helpers/reference';
import { discard, offers, setup, tileTotal } from './helpers/state';
import { testLimit } from './helpers/timing';

interface Tally {
  seatHands: number;
  wins: number;
  points: number;
}

/** Play one hand with a skill per seat, failing on any illegal bot action or broken tile count. */
function playHand(s: GameState, skills: readonly BotSkill[]): GameState {
  let guard = 0;
  while (s.phase !== 'ended') {
    expect(guard++).toBeLessThan(2000);
    let acted = false;
    for (let seat = 0; seat < 4; seat++) {
      const a = chooseAction(s, seat, { seed: `t${seat}`, skill: skills[seat] });
      if (!a) continue;
      if (!isLegal(s, seat, a)) throw new Error(`illegal ${skills[seat]} action ${JSON.stringify(a)} by seat ${seat} at step ${s.turnCounter}`);
      s = applyAction(s, seat, a);
      acted = true;
      break;
    }
    expect(acted).toBe(true);
  }
  return s;
}

/** One `skill` bot in a rotating seat against three Club bots, on fixed seeds (as `simulate.ts --ladder`). */
function ladder(skill: BotSkill, hands: number): { test: Tally; club: Tally } {
  const test: Tally = { seatHands: 0, wins: 0, points: 0 };
  const club: Tally = { seatHands: 0, wins: 0, points: 0 };
  for (let h = 0; h < hands; h++) {
    const testSeat = h % 4;
    const r = playHand(newGame(`ladder-${h}`), [0, 1, 2, 3].map((seat): BotSkill => (seat === testSeat ? skill : 'club'))).result!;
    for (let seat = 0; seat < 4; seat++) {
      const t = seat === testSeat ? test : club;
      t.seatHands++;
      t.points += r.scoreDelta[seat];
      if (r.wins.some((w) => w.seat === seat)) t.wins++;
    }
  }
  return { test, club };
}

/**
 * Paired (common random numbers) comparison, as `simulate.ts --ladder`: each seed is played twice,
 * once with `skill` in the rotating test seat and once with Club there, and the test seat's
 * score difference is taken hand by hand.
 */
function pairedLadder(skill: BotSkill, hands: number, prefix: string): { mean: number; se: number } {
  const diffs: number[] = [];
  for (let h = 0; h < hands; h++) {
    const testSeat = h % 4;
    const withSkill = playHand(newGame(`${prefix}-${h}`), [0, 1, 2, 3].map((seat): BotSkill => (seat === testSeat ? skill : 'club'))).result!;
    const baseline = playHand(newGame(`${prefix}-${h}`), ['club', 'club', 'club', 'club']).result!;
    diffs.push(withSkill.scoreDelta[testSeat] - baseline.scoreDelta[testSeat]);
  }
  const mean = diffs.reduce((a, b) => a + b, 0) / hands;
  const variance = diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / (hands - 1);
  return { mean, se: Math.sqrt(variance / hands) };
}

const winRate = (t: Tally) => t.wins / t.seatHands;

/**
 * Seat 0 (dealer, East; East round) to discard. Seat 1 has four exposed pongs, so it looks ready,
 * and has thrown `safe`.
 */
function threatened(hand: string, safe: string): GameState {
  const s = setup({}, [hand, { hand: '2s 3s 4s E', melds: [{ type: 'pong', tiles: 'WWW' }, { type: 'pong', tiles: 'CCC' }, { type: 'pong', tiles: 'FFF' }, { type: 'pong', tiles: '999s' }] }, '', ''], 30);
  // Copy 3 of the kind is never handed out by `setup` for these hands.
  s.players[1].discards = kindsFromString(safe).map((k) => k * 4 + 3);
  return s;
}

const pick = (s: GameState, skill: BotSkill) => {
  const a = chooseAction(s, 0, { skill, seed: 'x' });
  if (a?.type !== 'discard') throw new Error('expected a discard');
  return rankDiscards(s, 0, skill).find((r) => r.kind === kindOf(a.tile))!;
};

describe('bot decisions', () => {
  it('reads only what the table shows: another seat’s concealed kong stays unseen', () => {
    const s = setup({}, ['123m 456m 789m 123p 55p 7s E N', { hand: '1s 2s 3s 4s', melds: [{ type: 'kong', tiles: '9999p', concealed: true }, { type: 'pong', tiles: 'SSS' }] }, '', ''], 30);
    const unseen = unseenCounts(s, 0);
    expect(unseen[kindsFromString('9p')[0]]).toBe(4);
    expect(unseen[kindsFromString('S')[0]]).toBe(1);
    // The kong's owner does know their own tiles.
    expect(unseenCounts(s, 1)[kindsFromString('9p')[0]]).toBe(0);
  });

  it('throws a lone non-value honour before a lone value honour (Club and Pro)', () => {
    // Dealer in the East round: 東 is both seat and round wind, 北 scores nothing.
    const s = setup({}, ['123m 456m 789m 123p 55p 7s E N', '', '', ''], 30);
    const [east, north] = kindsFromString('E N');
    for (const skill of ['club', 'pro'] as const) {
      const ranked = rankDiscards(s, 0, skill);
      const score = (k: number) => ranked.find((r) => r.kind === k)!.score;
      expect(score(north)).toBeGreaterThan(score(east));
    }
  });

  it('reads each opponent’s chance of being ready from exposed sets and the length of the discard row', () => {
    const s = threatened('24677m 3568p 24578s 2m 5p 3s', '6p');
    const four = readOpponents(s, 0)[1].tenpai;
    expect(four).toBeGreaterThan(0.85);
    expect(readOpponents(s, 0).filter((r) => r.seat !== 1).every((r) => r.tenpai === 0)).toBe(true);
    s.players[1].melds.pop();
    const three = readOpponents(s, 0)[1].tenpai;
    expect(three).toBeLessThan(four);
    expect(three).toBeGreaterThan(0.3);
    // No exposed set at all, but a long discard row: a concealed hand is probably ready by now.
    s.players[1].melds = [];
    s.players[1].discards = Array.from({ length: 15 }, (_, i) => (9 + i) * 4 + 3);
    expect(readOpponents(s, 0)[1].tenpai).toBeGreaterThan(0.5);
    s.players[1].discards = s.players[1].discards.slice(0, 3);
    expect(readOpponents(s, 0)[1].tenpai).toBeLessThan(0.05);
  });

  it('Pro folds against a concealed (門清) hand that has thrown fifteen tiles late in the hand', () => {
    // From the bots assessment probe (concealed_threat): the old model only saw exposed sets, so Pro
    // threw 3p into a concealed single wait. Seat 1 has thrown 4s, which Pro holds.
    const s = setup({}, ['24677m 3568p 24578s 2m 5p 3s', '111m 999m 111s 999s EEE 3p', '', ''], 10);
    s.players[1].discards = kindsFromString('S W N C F B 1p 9p 2p 4p 7p 6s 3m 5m 4s').map((k) => k * 4 + 3);
    expect(waitsFor(s, 1)).toEqual(kindsFromString('3p'));
    const pro = pick(s, 'pro');
    expect(pro.kind).toBe(kindsFromString('4s')[0]);
    expect(pro.danger).toBeLessThan(0.01);
  });

  it('Pro folds against a ready-looking opponent when far from ready; Club pushes; with no threat Pro plays for speed', () => {
    // Three from ready: the only tile seat 1 has thrown (4s) costs a step of shanten.
    const s = threatened('24677m 3568p 24578s 2m 5p 3s', '4s');
    const best = Math.min(...rankDiscards(s, 0, 'club').map((r) => r.shanten));
    const pro = pick(s, 'pro');
    expect(pro.kind).toBe(kindsFromString('4s')[0]);
    // Their own discard (熟張): not a guarantee without furiten, but the safest tile by far.
    expect(pro.danger).toBeLessThan(0.01);
    expect(Math.min(...rankDiscards(s, 0, 'pro').map((r) => r.danger))).toBe(pro.danger);
    expect(pro.shanten).toBe(best + 1);
    const club = pick(s, 'club');
    expect(club.shanten).toBe(best);
    expect(club.danger).toBeGreaterThan(0);
    expect(pick(s, 'beginner').danger).toBe(0); // Beginners never measure danger.
    // Same hand, nobody threatening: Pro takes the efficient discard.
    s.players[1].melds = [];
    expect(pick(s, 'pro').shanten).toBe(best);
  });

  it('a ready concealed hand passes on a claimed kong rather than lose 門清 (Club, Pro and the coach)', () => {
    // From the bots review probe (kongclaim): seat 2 is ready and concealed with 555p; seat 0 throws 5p.
    const s = discard(setup({}, ['5p 456s 789s 123p 78p NN SS W', '', '123m 456m 789m 555p 23s EE', ''], 30), 0, '5p');
    expect(offers(s)[2]).toMatchObject({ pong: true, kong: true, hu: false });
    expect(currentShanten(s, 2)).toBe(0);
    for (const skill of ['club', 'pro'] as const) expect(chooseAction(s, 2, { skill, seed: 'k' })).toEqual({ type: 'pass' });
    expect(coachAction(s, 2)).toEqual({ type: 'pass' });
    // Once the hand is open there is no 門清 to keep, and the kong is taken.
    const open = discard(setup({}, ['5p 456s 789s 123p 78p NN SS W', '', { hand: '123m 456m 555p 23s EE', melds: [{ type: 'pong', tiles: '999m' }] }, ''], 30), 0, '5p');
    expect(currentShanten(open, 2)).toBe(0);
    for (const skill of ['club', 'pro'] as const) expect(chooseAction(open, 2, { skill, seed: 'k' })?.type).toBe('kong');
  });

  it('a fully dead honour carries no deal-in risk', () => {
    // Seat 0 holds the last 北: the other three are in seat 2's discards.
    const s = threatened('24677m 3568p 24578s 2m 5p N', '6p');
    const north = kindsFromString('N')[0];
    s.players[2].discards = [north * 4 + 1, north * 4 + 2, north * 4 + 3];
    expect(unseenCounts(s, 0)[north]).toBe(0);
    for (const skill of ['club', 'pro'] as const) expect(rankDiscards(s, 0, skill).find((r) => r.kind === north)!.danger).toBe(0);
    // With one copy still unseen it is nearly, not completely, safe.
    s.players[2].discards.pop();
    expect(rankDiscards(s, 0, 'pro').find((r) => r.kind === north)!.danger).toBeGreaterThan(0);
  });

  it('Pro and the coach always throw the top-ranked tile, so the hint and the coach agree', () => {
    // From the bots review probe (diff): ties used to be broken by the RNG on about 8% of turns.
    let turns = 0;
    for (let g = 0; turns < 100; g++) {
      let s = newGame(`det-${g}`);
      for (let step = 0; step < 3000 && s.phase !== 'ended' && turns < 100; step++) {
        if (s.phase === 'discard') {
          const seat = s.turn;
          const coach = coachAction(s, seat)!;
          if (coach.type === 'discard') {
            turns++;
            const top = rankDiscards(s, seat, 'pro')[0];
            expect(coach.tile).toBe(top.tile);
            expect(kindOf(coach.tile)).toBe(hintFor(s, seat).bestDiscard!.kind);
            expect(chooseAction(s, seat, { skill: 'pro', seed: 'another' })).toEqual(coach);
          }
        }
        for (let seat = 0; seat < 4; seat++) {
          const a = chooseAction(s, seat, { seed: `p${seat}`, skill: 'pro' });
          if (a) {
            s = applyAction(s, seat, a);
            break;
          }
        }
      }
    }
    expect(turns).toBe(100);
  });

  it('Pro keeps a ready hand against a ready-looking opponent rather than break it for their discard', () => {
    // Ready after throwing 5s or 6s; 1m is seat 1's own discard but breaks a set.
    const s = threatened('123m 456m 789m 123p 456p 5s 6s', '1m');
    const pro = pick(s, 'pro');
    expect(pro.shanten).toBe(0);
    expect(pro.kind).not.toBe(kindsFromString('1m')[0]);
  });

  it('Pro steers towards a flush (混一色) once it is in reach; Club throws the lone honour first', () => {
    // Thirteen 筒 and two honours: only 5m and 9s stand between this hand and 混一色.
    const s = setup({}, ['123p 456p 789p 11p 24p 5m 9s N W', '', '', ''], 30);
    const offSuit = kindsFromString('5m 9s');
    const pro = rankDiscards(s, 0, 'pro');
    expect(offSuit).toContain(pro[0].kind);
    expect(pro[0].shanten).toBe(Math.min(...pro.map((r) => r.shanten)));
    expect(kindsFromString('N W')).toContain(rankDiscards(s, 0, 'club')[0].kind);
  });

  it('every skill decides the same from its own seat view as from the full table: no hidden information is read', () => {
    let decisions = 0;
    for (let g = 0; g < 6; g++) {
      let s = newGame(`view-${g}`);
      for (let step = 0; step < 3000 && s.phase !== 'ended'; step++) {
        let acted = false;
        for (let seat = 0; seat < 4 && !acted; seat++) {
          const skill = (['beginner', 'club', 'pro'] as const)[(seat + g) % 3];
          const a = chooseAction(s, seat, { seed: `v${seat}`, skill });
          if (!a) continue;
          // The view hides other hands, the wall, other seats' draws, claim options and concealed kongs.
          expect(chooseAction(viewToState(viewFor(s, seat)), seat, { seed: `v${seat}`, skill })).toEqual(a);
          decisions++;
          s = applyAction(s, seat, a);
          acted = true;
        }
      }
    }
    expect(decisions).toBeGreaterThan(300);
  }, testLimit(60_000));

  it('Club, as East-round dealer, keeps a lone 東 and throws a lone 北 whatever its random band picks', () => {
    // From the bots assessment probe (coach_dealer / defense2): Club threw 東 first in 8 of 60 deals.
    const s = setup({}, ['123m 456m 789m 123p 55p 7s E N', '', '', ''], 30);
    const [east, north] = kindsFromString('E N');
    for (let i = 0; i < 40; i++) {
      const a = chooseAction(s, 0, { skill: 'club', seed: `band-${i}` });
      expect(a?.type).toBe('discard');
      expect(kindOf((a as { tile: number }).tile)).not.toBe(east);
    }
    const pro = rankDiscards(s, 0, 'pro');
    expect(pro.find((r) => r.kind === north)!.score).toBeGreaterThan(pro.find((r) => r.kind === east)!.score + 5);
  });
});

describe('Pro regression gate (recorded decisions)', () => {
  // Hands played by one Pro seat against three Club seats, recorded with `npm run sim -- --record-reference`.
  // Replaying their logs rebuilds every state with the rules engine alone; today's Pro must still make
  // the recorded decision almost everywhere. The 2,000 fixed-seed hands compared hand by hand with a
  // stored reference (`npm run sim -- --gate`, rules tested below) are the strength gate; this replay
  // is the fast one every test run makes.
  const ref = JSON.parse(readFileSync(new URL('./fixtures/pro-reference.json', import.meta.url), 'utf8')) as ReferenceFile;

  it('today’s Pro makes the recorded decision at 97% of the recorded points and keeps 95% of its recorded claims', () => {
    const r = replayReference(ref.hands);
    expect(r.decisions).toBeGreaterThan(1000);
    expect(r.claims).toBeGreaterThan(40);
    expect(r.agree / r.decisions).toBeGreaterThanOrEqual(0.97);
    expect(r.claimsKept / r.claims).toBeGreaterThanOrEqual(0.95);
  }, testLimit(60_000));

  it('fails when the Pro claim threshold is set back to the old value (the regression that made Pro lose to Club)', () => {
    const old = BOT_WEIGHTS.proConcealedShanten;
    try {
      BOT_WEIGHTS.proConcealedShanten = 2;
      const r = replayReference(ref.hands);
      expect(r.claimsKept / r.claims).toBeLessThan(0.95);
    } finally {
      BOT_WEIGHTS.proConcealedShanten = old;
    }
  }, testLimit(60_000));
});

describe('bot strength gate (the per-hand reference of `npm run sim -- --gate`)', () => {
  // The gate plays fixed seeds, so a run differs from its reference only where the bots changed:
  // it compares hand by hand and allows a drop of GATE_MAX_DROP points a hand (helpers/gate.ts).
  //
  // What the stored reference shows today, on its 2,000 hands (three Club bots around the test seat):
  //   1. Pro minus Club: +1.04 pts/hand, se 4.36. No clear difference at 95%.
  //   2. Pro minus Pro without its deal-in and 台 terms: -2.23 pts/hand, se 3.47. No measurable gain
  //      from the terms. They change the seat's score in 798 of the 2,000 hands. With them Pro deals
  //      in on 17.5% of hands against 19.8% without (Club: 19.2%), but it also wins less often
  //      (25.7% against 26.5%) and the points do not come out ahead. On 3,000 other seeds the
  //      deal-in counts went the other way (545 with the terms, 520 without), so a lower deal-in
  //      rate is not established either.
  // So the terms do change what Pro throws (the constructed states above pin the fold), but they do
  // not yet show up as points in play. Nothing here says Pro folds better than that. The last test
  // below holds this reading to the stored numbers: when a tuned Pro changes it, change that test,
  // this comment, the gate paragraph in docs/ARCHITECTURE.md and the bot descriptions together.
  const ref = JSON.parse(readFileSync(new URL('./fixtures/bot-gate.json', import.meta.url), 'utf8')) as GateReference;
  const same = { proVsClub: ref.proVsClub.perHand, termsVsBare: ref.termsVsBare.perHand };
  /** The series with `points` taken off each of its first `hands` hands. */
  const lowered = (xs: readonly number[], hands: number, points: number): number[] => xs.map((x, i) => (i < hands ? x - points : x));

  /** The failures other than the one for hands that play differently. */
  const strength = (f: string[]) => f.filter((x) => !x.includes('play differently from the stored reference'));

  it('passes a run that plays every hand as the reference does', () => {
    expect(gateFailures(same, ref)).toEqual([]);
    expect(differingHands(same, ref)).toEqual([]);
    // 20 hands 80 points lower: 0.8 points a hand over 2,000 hands, inside the strength allowance,
    // so the only failure is that those 20 hands differ.
    for (const run of [{ ...same, proVsClub: lowered(same.proVsClub, 20, 80) }, { ...same, termsVsBare: lowered(same.termsVsBare, 20, 80) }]) {
      const failures = gateFailures(run, ref);
      expect(strength(failures)).toEqual([]);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatch(/^20 of 2000 hands play differently from the stored reference \(first: gate-0, gate-1, gate-2, gate-3, gate-4\)/);
    }
  });

  it('fails a run in which any hand plays differently, even with the means unchanged, and says how to change the bots on purpose', () => {
    // The fifth assessment's mutant (Pro's and Club's defence off) changed 968 of 2,000 hands and
    // moved both means by under a point. Two hands that trade 50 points leave the mean exactly where it was.
    const traded = same.proVsClub.map((x, i) => (i === 7 ? x + 50 : i === 1500 ? x - 50 : x));
    expect(summarise(traded).mean).toBeCloseTo(summarise(same.proVsClub).mean, 9);
    expect(differingHands({ ...same, proVsClub: traded }, ref)).toEqual([7, 1500]);
    const failures = gateFailures({ ...same, proVsClub: traded }, ref);
    expect(failures).toEqual([`2 of 2000 hands play differently from the stored reference (first: gate-7, gate-1500), so the bots no longer play as recorded. ${GATE_CHANGE_ADVICE}`]);
    // The advice names both steps: held-out seeds first, then a new reference.
    expect(GATE_CHANGE_ADVICE).toMatch(/held-out seeds/);
    expect(GATE_CHANGE_ADVICE).toMatch(/npm run sim -- --gate --record/);
    // A hand counts once even when both series differ on it.
    expect(differingHands({ proVsClub: traded, termsVsBare: same.termsVsBare.map((x, i) => (i === 7 ? x + 1 : x)) }, ref)).toEqual([7, 1500]);
  });

  it('fails on a drop of more than a point a hand, which a floor of two standard errors lets through', () => {
    // 30 hands 80 points lower: 1.2 points a hand.
    const run = { ...same, proVsClub: lowered(same.proVsClub, 30, 80) };
    const mean = summarise(run.proVsClub).mean;
    expect(mean).toBeCloseTo(summarise(same.proVsClub).mean - 1.2, 6);
    expect(mean).toBeLessThan(ref.proVsClub.mean - GATE_MAX_DROP);
    // The old rule (pass at the reference minus two standard errors) would have passed this run,
    // and one seven points a hand lower.
    expect(mean).toBeGreaterThan(ref.proVsClub.mean - 2 * ref.proVsClub.se);
    expect(ref.proVsClub.mean - 7).toBeGreaterThan(ref.proVsClub.mean - 2 * ref.proVsClub.se);
    const failures = strength(gateFailures(run, ref));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/Pro against Club is 1\.20 pts\/hand below the stored reference/);
    // The same floor guards the second series.
    const second = strength(gateFailures({ ...same, termsVsBare: lowered(same.termsVsBare, 30, 80) }, ref));
    expect(second).toHaveLength(1);
    expect(second[0]).toMatch(/without its deal-in and 台 terms is 1\.20 pts\/hand below/);
  });

  it('fails a Pro that is behind Club at 95%, even when the reference was recorded from it', () => {
    const losing = same.proVsClub.map((x) => x - 12);
    expect(standing(losing)).toBe('behind');
    const recordedFromIt = { ...ref, proVsClub: { ...ref.proVsClub, perHand: losing } };
    expect(gateFailures({ ...same, proVsClub: losing }, recordedFromIt)).toEqual(['Pro is behind Club at 95%']);
  });

  it('fails a Pro whose deal-in and 台 terms change no hand, or cost points at 95%', () => {
    // Every term switched off: Pro and Pro without the terms score the same on every hand.
    const inert = same.termsVsBare.map(() => 0);
    const recordedInert = { ...ref, termsVsBare: { ...ref.termsVsBare, perHand: inert } };
    expect(termsVerdict(inert)).toBe('the terms change no hand');
    expect(gateFailures({ ...same, termsVsBare: inert }, recordedInert)).toEqual(['Pro’s deal-in and 台 terms change no hand: they are switched off or have no effect']);
    const costly = same.termsVsBare.map((x) => x - 12);
    expect(standing(costly)).toBe('behind');
    const recordedCostly = { ...ref, termsVsBare: { ...ref.termsVsBare, perHand: costly } };
    expect(gateFailures({ ...same, termsVsBare: costly }, recordedCostly)).toEqual(['Pro’s deal-in and 台 terms cost points at 95%']);
  });

  it('refuses a reference recorded for another number of hands', () => {
    expect(() => gateFailures({ ...same, proVsClub: same.proVsClub.slice(1) }, ref)).toThrow(/record it again/);
  });

  it('the stored reference is consistent, and reads today as: Pro level with Club, no measurable gain from the terms', () => {
    expect(ref.hands).toBe(GATE_HANDS);
    for (const series of [ref.proVsClub, ref.termsVsBare]) {
      expect(series.perHand).toHaveLength(GATE_HANDS);
      const s = summarise(series.perHand);
      expect(s.mean).toBeCloseTo(series.mean, 3);
      expect(s.se).toBeCloseTo(series.se, 3);
    }
    expect(ref.handsChangedByTerms).toBe(ref.termsVsBare.perHand.filter((x) => x !== 0).length);
    expect(ref.handsChangedByTerms).toBeGreaterThan(0);
    // The reading the comment above and the docs give. See that comment before changing it.
    expect(standing(ref.proVsClub.perHand)).toBe('level');
    expect(standing(ref.termsVsBare.perHand)).toBe('level');
    expect(termsVerdict(ref.termsVsBare.perHand)).toBe('no measurable gain from the terms (the 95% interval includes zero)');
  });
});

describe('bot strength ladder (fixed seeds)', () => {
  it('Club wins clearly more often than Beginner', () => {
    const { test: beginner, club } = ladder('beginner', 80);
    expect(winRate(club)).toBeGreaterThan(winRate(beginner) + 0.1);
    expect(beginner.wins).toBeGreaterThan(0);
  }, testLimit(120_000));

  it('four Beginners still finish most hands with a win', () => {
    const hands = 60;
    let draws = 0;
    for (let h = 0; h < hands; h++) if (playHand(newGame(`beg4-${h}`), ['beginner', 'beginner', 'beginner', 'beginner']).result!.type !== 'win') draws++;
    expect(draws / hands).toBeLessThan(0.5);
  }, testLimit(120_000));

  it('Beginner is clearly behind Club in a paired comparison on the same seeds', () => {
    // Pro against Club is gated by the recorded-decision replay above and by `npm run sim -- --gate`
    // (2,000 fixed-seed hands against a per-hand reference): a few hundred hands swing by tens of
    // points a hand and cannot rank them. Even the 2,000 do not put Pro clearly ahead of Club today.
    const { mean, se } = pairedLadder('beginner', 120, 'paired');
    expect(se).toBeGreaterThan(0);
    expect(mean + 1.96 * se).toBeLessThan(0);
  }, testLimit(120_000));

  it('no skill ever makes an illegal move or loses a tile', () => {
    const lineups: BotSkill[][] = [
      ['beginner', 'club', 'pro', 'club'],
      ['pro', 'beginner', 'club', 'pro'],
      ['club', 'pro', 'beginner', 'beginner'],
      ['pro', 'pro', 'pro', 'beginner'],
    ];
    let wins = 0;
    for (let h = 0; h < 200; h++) {
      let s = newGame(`legal-${h}`);
      expect(tileTotal(s)).toBe(144);
      s = playHand(s, lineups[h % 4]);
      expect(tileTotal(s)).toBe(144);
      if (s.result!.type === 'win') wins++;
    }
    expect(wins).toBeGreaterThan(100);
  }, testLimit(120_000));
});
