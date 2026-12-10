/**
 * Every lesson sentence that says what "the coach" does is true of the coach as it plays: Pro's policy
 * (`coachAction`, `rankDiscards(…, 'pro')`) and Pro's own reads (`readTableForPro`). Each step that names the
 * coach, in either language, is listed in COVERED with the check below that holds it, so a new sentence about
 * the coach fails here until a check is added. What the lessons teach as the player's own judgement (folding,
 * value pairs, flushes) is checked as such in review_lessons.test.ts: the review marks it as the player's call.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  chooseAction,
  drawsLeft,
  claimRate,
  coachAction,
  countsFromKinds,
  currentShanten,
  effectiveAcceptance,
  hintFor,
  kindFromCode,
  kindInfo,
  kindOf,
  kindsFromString,
  legalActions,
  LESSONS,
  LOOKS_READY,
  newGame,
  NUM_PLAY_KINDS,
  rankDiscards,
  readOpponents,
  readTableForPro,
  reviewDecision,
  unseenCounts,
  valueKinds,
  type Action,
  type GameState,
} from '../src/index';
import { C6_SPEC } from './fixtures/stakes-positions';
import { rebuiltState } from './helpers/stakes';
import { discard, setup } from './helpers/state';
import { testLimit } from './helpers/timing';

/** Every lesson step (or summary) that names the coach, with the checks below that hold what it says. */
const COVERED: Record<string, string> = {
  'efficiency | summary': 'shows distance and improving tiles',
  'efficiency | Shanten': 'shows distance and improving tiles',
  'defence | Folding when behind': 'never gives up a step',
  'basics-seat | Your value honours': 'does not weigh 台 against speed before it is ready',
  'eff-acceptance | summary': 'shows distance and improving tiles',
  'eff-acceptance | What counts as 進張': 'shows distance and improving tiles',
  'eff-acceptance | Take away what you can see': 'counts everything visible',
  'eff-acceptance | Reading the coach': 'once ready, weighs what each wait is worth',
  'eff-acceptance | Hidden waits': 'gives every quiz answer, or the step says why not',
  'eff-pairs | Too many pairs': 'does not weigh 台 against speed before it is ready',
  'eff-early | Which honour first': 'does not weigh 台 against speed before it is ready',
  'eff-early | Throw them while they are cheap': 'rates tiles as the safety ladder says',
  'call-chi | Is it worth it?': 'calls only to get closer, then stays concealed',
  'call-pong | A 碰 that only swaps (quiz)': 'calls only to get closer, then stays concealed',
  'call-kong | Four tiles, two sets': 'kongs only when the shape stays as good',
  'call-kong | 加槓 can be robbed': 'kongs only when the shape stays as good',
  'call-kong | 明槓 when ready (quiz)': 'calls only to get closer, then stays concealed',
  'call-concealed | summary': 'calls only to get closer, then stays concealed',
  'call-concealed | The coach’s rule': 'calls only to get closer, then stays concealed',
  'call-concealed | Get ready, then sit tight (quiz)': 'calls only to get closer, then stays concealed',
  'call-concealed | Before you are ready': 'calls only to get closer, then stays concealed',
  'call-concealed | Once you are open': 'calls only to get closer, then stays concealed',
  'value-concealed | When the call is still right': 'calls only to get closer, then stays concealed',
  'value-flush | When to commit': 'does not steer towards a flush',
  'value-honours | Keep value pairs, throw the rest': 'does not weigh 台 against speed before it is ready',
  'value-waits | When the single wait is right': 'once ready, weighs what each wait is worth',
  'def-discards | Fresh information': 'rates tiles as the safety ladder says',
  'def-discards | What the coach assumes': 'rates tiles as the safety ladder says',
  'def-discards | Practice: a nearly dead honour (quiz)': 'rates tiles as the safety ladder says',
  'def-safe-tiles | A safety ladder': 'rates tiles as the safety ladder says',
  'def-fold | summary': 'never gives up a step',
  'def-fold | Who the coach counts as a threat': 'reads who is ready as the lesson says',
  'def-fold | How dangerous each tile is': 'rates tiles as the safety ladder says',
  'def-fold | When to fold, when to push': 'never gives up a step',
  'def-endgame | The last discard': 'names the safest tile on the last discard',
  'score-arithmetic | Worked example: one hand, two tables': 'weighs how much of the wall is left',
};

/** The table after `steps` moves of Club bots from `seed`, one action a step (as test/helpers/pin.ts plays it). */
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

const code = (k: number) => kindInfo(k).code;
const distance = (o: { rank?: number; shanten: number }) => o.rank ?? o.shanten;

/** Seat 1's claim window on seat 0's discard of `tile` (seat 0 is seat 1's 上家, so a 吃 is open). */
function claimWindow(coached: string | { hand: string; melds: Array<{ type: 'pong' | 'chow' | 'kong'; tiles: string; from?: number }> }, thrower: string, tile: string): GameState {
  return discard(setup({}, [thrower, coached, '', ''], 30), 0, tile);
}

describe('every lesson sentence about the coach has a check', () => {
  it('lists each step that names the coach, in English and in Chinese', () => {
    const named: string[] = [];
    for (const l of LESSONS) {
      const see = (where: string, en: string, zh: string) => {
        const a = /coach/i.test(en);
        const b = /教練/.test(zh);
        // A step names the coach in both languages or in neither.
        expect(a, `${l.id} | ${where}`).toBe(b);
        if (a) named.push(`${l.id} | ${where}`);
      };
      see('summary', l.summary, l.summaryZh);
      for (const st of l.steps) {
        see(st.title, st.body ?? '', st.bodyZh ?? '');
        if (st.quiz) see(`${st.title} (quiz)`, st.quiz.prompt + st.quiz.explanation, st.quiz.promptZh + st.quiz.explanationZh);
      }
    }
    expect(named.sort()).toEqual(Object.keys(COVERED).sort());
  });

  it('no lesson says the coach folds, chases a flush, or keeps a pair for its 台', () => {
    for (const l of LESSONS) {
      for (const st of l.steps) {
        const en = st.body ?? '';
        expect(en, `${l.id} | ${st.title}`).not.toMatch(/coach (folds|leans towards throwing the other suits|prefers to keep a pair)/i);
        expect(en, `${l.id} | ${st.title}`).not.toMatch(/the coach picks the wait with the most unseen/i);
      }
    }
  });
});

describe('the coach as the lessons describe it', () => {
  it('never gives up a step: its tile always keeps the nearest distance, and it sometimes trades improving tiles for safety', () => {
    let decisions = 0;
    let saferTrades = 0;
    for (let h = 0; h < 10; h++) {
      let s = newGame(`lessons-coach-${h}`);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        if (s.phase === 'discard') {
          const ranked = rankDiscards(s, s.turn, 'pro');
          const nearest = Math.min(...ranked.map(distance));
          expect(distance(ranked[0]), `lessons-coach-${h} step ${step}`).toBe(nearest);
          const top = Math.max(...ranked.filter((o) => distance(o) === nearest).map((o) => o.acceptance));
          if (ranked[0].acceptance < top && ranked.some((o) => distance(o) === nearest && o.acceptance === top && o.danger > ranked[0].danger)) saferTrades++;
          decisions++;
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
    expect(decisions).toBeGreaterThan(300);
    expect(saferTrades).toBeGreaterThan(0);
  }, testLimit(60_000));

  it('shows the distance to ready and the improving tiles, counting everything the player can see', () => {
    const s = setup({}, ['123m 456m 789p 23s 55p 7s 9s E N', '', '', ''], 30);
    // Two 4s and one 1s in sight: the count leaves them out.
    s.players[2].discards = [kindFromCode('4s') * 4 + 2, kindFromCode('4s') * 4 + 3, kindFromCode('1s') * 4 + 3];
    const h = hintFor(s, 0);
    expect(h.shanten).toBe(currentShanten(s, 0));
    const d = h.bestDiscard!;
    const unseen = unseenCounts(s, 0);
    expect(d.acceptance).toBe(d.accepts.reduce((n, k) => n + unseen[k], 0));
    expect(unseen[kindFromCode('4s')]).toBe(2);
    if (h.discardReasonKey === 'hint.discard.efficiency') expect(h.discardReasonParams!.copies).toBe(d.acceptance);
  });

  it('counts tiles by how they can arrive: a pair from any discard, a chow shape from the left, and honours and terminals thrown most', () => {
    const unseen = new Array<number>(NUM_PLAY_KINDS).fill(4);
    const k5 = kindFromCode('5p');
    const pair = countsFromKinds(kindsFromString('55p'));
    const shape = countsFromKinds(kindsFromString('46p'));
    const alone = countsFromKinds(kindsFromString('1m'));
    expect(effectiveAcceptance(pair, false, [k5], unseen)).toBeGreaterThan(effectiveAcceptance(shape, false, [k5], unseen));
    expect(effectiveAcceptance(shape, false, [k5], unseen)).toBeGreaterThan(effectiveAcceptance(alone, false, [k5], unseen));
    expect(claimRate(kindFromCode('W'))).toBeGreaterThan(claimRate(kindFromCode('2p')));
    expect(claimRate(kindFromCode('9s'))).toBeGreaterThan(claimRate(kindFromCode('5s')));
    // A single wait on an honour with three copies left beats a wait on a middle tile with four or five.
    const withCopies = (k: number, n: number) => new Array<number>(NUM_PLAY_KINDS).fill(4).map((c, i) => (i === k ? n : c));
    const w = kindFromCode('W');
    const single = effectiveAcceptance(countsFromKinds([]), true, [w], withCopies(w, 3));
    expect(single).toBeGreaterThan(effectiveAcceptance(countsFromKinds([]), true, [k5], withCopies(k5, 4)));
    expect(single).toBeGreaterThan(effectiveAcceptance(countsFromKinds([]), true, [k5, kindFromCode('6p')], withCopies(k5, 1).map((c, i) => (i === kindFromCode('6p') ? 4 : c))));
  });

  it('once ready, weighs what each wait is worth: it keeps fewer winning tiles when each win pays more, its hint names both waits with their 台, and the review leaves either choice to the player', () => {
    // Seat 0 sits West (seat 2 deals): 7s leaves 8s or 東 for 碰碰胡 and concealed pongs, 8s leaves 6s or 9s.
    const s = { ...setup({}, ['666m 777m 111p 7777s 88s EE', '', '', ''], 40), dealerSeat: 2 };
    const ranked = rankDiscards(s, 0, 'pro');
    const kept = ranked[0];
    const wider = ranked.find((o) => code(o.kind) === '8s')!;
    expect(code(kept.kind)).toBe('7s');
    expect([kept.shanten, wider.shanten]).toEqual([0, 0]);
    expect(kept.acceptance).toBeLessThan(wider.acceptance);
    expect(kept.winValue!).toBeGreaterThan(wider.winValue!);
    const h = hintFor(s, 0);
    expect(h.discardReasonKey).toBe('hint.discard.worthMoreReady');
    expect(h.discardReason).toMatch(/8 Bamboo ×2 \(10 台 on a discard, 15 台 self-drawn\), East Wind ×2 \(11 台 on a discard, 16 台 self-drawn\).*6 Bamboo ×4 \(6 台 on a discard, 8 台 self-drawn\), 9 Bamboo ×4 \(6 台 on a discard, 8 台 self-drawn\)/);
    expect(reviewDecision(s, 0, { type: 'discard', tile: s.players[0].hand.find((t) => code(kindOf(t)) === '8s')! })!.grade).toBe('choice');
    // Honours and terminals are thrown most, so it also counts a wait by how often its tiles come.
    expect(claimRate(kindFromCode('E'))).toBeGreaterThan(claimRate(kindFromCode('6s')));
  });

  it('weighs how much of the wall is left: on the stakes lesson\'s worked example (C6) at 底100/台20 it throws 4m, the bigger wait, with 60 draws left and 3m, the wider one, with 30', () => {
    // C6 as the step states it: seat 0 sits North (the dealer is seat 1), East round.
    const c6 = { spec: C6_SPEC, dealerSeat: 1, prevailingWind: 0 };
    const top = (draws: number) => {
      const s = rebuiltState(c6, { basePoints: 100, taiPoints: 20 }, draws);
      expect(drawsLeft(s)).toBe(draws);
      return code(rankDiscards(s, 0, 'pro')[0].kind);
    };
    // The step's own sentence, in both languages: each tile it names is the coach's top discard at its draws count.
    const st = LESSONS.find((l) => l.id === 'score-arithmetic')!.steps.find((x) => x.title === 'Worked example: one hand, two tables')!;
    const en = /the coach throws (\w+) with (\d+) draws left, and (\w+) with (\d+)/.exec(st.body);
    const zh = /還能摸 (\d+) 張時教練打 (\w+)，剩 (\d+) 張時打 (\w+)/.exec(st.bodyZh);
    expect(en, st.body).not.toBeNull();
    expect(zh, st.bodyZh).not.toBeNull();
    const pairsEn = [
      [Number(en![2]), en![1]],
      [Number(en![4]), en![3]],
    ];
    const pairsZh = [
      [Number(zh![1]), zh![2]],
      [Number(zh![3]), zh![4]],
    ];
    expect(pairsZh).toEqual(pairsEn);
    // The step contrasts two tiles: the bigger wait early, the wider one late.
    expect(pairsEn.map((p) => p[1])).toEqual(['4m', '3m']);
    for (const [draws, tile] of pairsEn) expect(top(draws as number), `${draws} draws left`).toBe(tile);
    // Where the coach changes its mind on this hand: 4m from 41 draws left, 3m at 40 or fewer.
    expect(top(41)).toBe('4m');
    expect(top(40)).toBe('3m');
  });

  it('does not weigh 台 against speed before it is ready: a value-honour pair and a guest-wind pair rank alike on speed and win chance, and 台 enters only the tie-breaks of an honour discard', () => {
    // Seat 0 is East in the East round: 中 scores for it, 北 does not.
    const withValue = setup({}, ['123m 456m 789p 23s 57s CC 9p 1s', '', '', ''], 30);
    const withGuest = setup({}, ['123m 456m 789p 23s 57s NN 9p 1s', '', '', ''], 30);
    const a = rankDiscards(withValue, 0, 'pro');
    const b = rankDiscards(withGuest, 0, 'pro');
    const honour = new Set([kindFromCode('C'), kindFromCode('N')]);
    for (const o of a) {
      if (honour.has(o.kind)) continue;
      const p = b.find((x) => x.kind === o.kind)!;
      expect(p.score, code(o.kind)).toBe(o.score);
      expect(p.winPoints, code(o.kind)).toBe(o.winPoints);
    }
    // Throwing from either pair: the same win chance, and a score that differs only by the 台 tie-break.
    const fromValue = a.find((o) => code(o.kind) === 'C')!;
    const fromGuest = b.find((o) => code(o.kind) === 'N')!;
    expect(fromValue.winPoints).toBe(fromGuest.winPoints);
    expect(fromValue.score).toBeLessThan(fromGuest.score);
    // Two lone honours, everything else even: the guest wind goes first.
    const lone = rankDiscards(setup({}, ['123m 456m 789p 234s 55s 9m W C', '', '', ''], 30), 0, 'pro').map((o) => code(o.kind));
    expect(lone.indexOf('W')).toBeLessThan(lone.indexOf('C'));
    // And it does break a value-honour pair when another choice is faster (a Club table, seat 0 at move 40).
    const s = playedTo('lesson-pin-19', 40);
    const top = rankDiscards(s, 0, 'pro')[0];
    expect(valueKinds(s, 0).has(top.kind)).toBe(true);
    expect(s.players[0].hand.filter((t) => kindOf(t) === top.kind)).toHaveLength(2);
  });

  it('does not steer towards a flush: with twelve 萬 it throws a 萬 where another suit keeps the hand as close', () => {
    const s = setup({}, ['1m 3m 3m 4m 4m 4m 5m 6m 7m 7m 9m 9m 2p 6p 9p 1s 4s', '', '', ''], 30);
    const ranked = rankDiscards(s, 0, 'pro');
    expect(kindInfo(ranked[0].kind).suit).toBe('m');
    const offSuit = ranked.find((o) => code(o.kind) === '2p')!;
    expect(distance(offSuit)).toBe(distance(ranked[0]));
    // The review leaves that flush throw to the player.
    expect(reviewDecision(s, 0, { type: 'discard', tile: s.players[0].hand.find((t) => code(kindOf(t)) === '2p')! })!.grade).toBe('choice');
  });

  it('calls only to get closer to ready, even from one away to ready, then stays concealed; open and ready, it still takes a 明槓', () => {
    const act = (s: GameState): Action['type'] => {
      expect(s.phase).toBe('claim');
      return coachAction(s, 1)!.type;
    };
    // Before you are ready: a 吃 of 3s makes this hand ready, so the coach calls; a tile that does not help, it passes.
    const before = '123m 456p 789s 55p 45s 67m N';
    expect(act(claimWindow(before, '3s 1m 2m 4m 5m 9m 1p 2p 3p 8p 9p 1s 7s 8s E S W', '3s'))).toBe('chi');
    // A 吃 of 4p with the 5p and 6p of a finished set brings it no closer: pass.
    expect(act(claimWindow(before, '4p 1m 2m 4m 5m 9m 1p 2p 3p 8p 3s 1s 7s 8s E S W', '4p'))).toBe('pass');
    // A 碰 that leaves the hand no closer: pass.
    expect(act(claimWindow('123m 456p 789s 55p 457s 67m', '5p 1m 2m 4m 5m 9m 1p 2p 3p 8p 9p 1s 7s 8s E S W', '5p'))).toBe('pass');
    // Concealed and ready (4566m waits on 3m or 6m): no 吃 of 1m, no 碰, no 明槓.
    const ready = '123m 456p 789s 234s 4566m';
    expect(act(claimWindow(ready, '1m 2m 5m 9m 1p 2p 3p 8p 9p 1s 7s 8s E S W N C', '1m'))).toBe('pass');
    expect(act(claimWindow('555p 123m 456m 789s 234s F', '5p 1m 2m 7m 9m 1p 2p 3p 8p 9p 1s 7s 8s E S W N', '5p'))).toBe('pass');
    // Open and ready: a 碰 or 吃 cannot help, but a 明槓 that keeps it ready is taken.
    const open = { hand: '123m 456p 777s 45m 99p', melds: [{ type: 'pong' as const, tiles: 'SSS', from: 0 }] };
    const window = claimWindow(open, '7s 1m 2m 9m 1p 2p 3p 8p 9p 1s 8s E W N C F B', '7s');
    expect(act(window)).toBe('kong');
    expect(act(claimWindow(open, '6p 1m 2m 9m 1p 2p 3p 8p 9p 1s 8s E W N C F B', '6p'))).toBe('pass');
  });

  it('kongs only when the shape stays as good', () => {
    // 2222m 34m reads as 222m + 234m: a 暗槓 would break a set, so the coach discards instead.
    const two = setup({}, ['2222m 34m 567p 789s 345s 9m 5p', '', '', ''], 30);
    expect(coachAction(two, 0)!.type).toBe('discard');
    // Four 6p that play no other part: it kongs.
    const four = setup({}, ['6666p 123m 456m 789s 23s 9m N', '', '', ''], 30);
    expect(coachAction(four, 0)!.type).toBe('kong');
  });

  it('reads who is ready as the lesson says, and names a threat from one chance in four', () => {
    expect(LOOKS_READY).toBe(0.25);
    const buckets: Record<string, number[]> = {};
    for (let h = 0; h < 80; h++) {
      let s = newGame(`lessons-read-${h}`);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        if (s.phase === 'discard') {
          const t = readTableForPro(s, s.turn);
          let j = 0;
          for (let o = 0; o < 4; o++) {
            if (o === s.turn) continue;
            const p = s.players[o];
            const n = p.discards.length;
            (buckets[`${p.melds.length} ${n <= 5 ? 'early' : n >= 12 ? 'late' : 'mid'}`] ??= []).push(t.opponents[j++].tenpai);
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
    const mean = (key: string) => {
      const v = buckets[key] ?? [];
      expect(v.length, key).toBeGreaterThan(10);
      return v.reduce((a, b) => a + b, 0) / v.length;
    };
    const four = [...(buckets['4 early'] ?? []), ...(buckets['4 mid'] ?? []), ...(buckets['4 late'] ?? [])];
    expect(four.length).toBeGreaterThan(10);
    expect(four.reduce((a, b) => a + b, 0) / four.length).toBeGreaterThan(0.9);
    expect(mean('3 early')).toBeGreaterThan(0.2);
    expect(mean('3 early')).toBeLessThan(0.5);
    expect(mean('3 late')).toBeGreaterThan(0.7);
    expect(mean('0 early')).toBeLessThan(0.05);
    expect(mean('0 late')).toBeGreaterThan(0.25);
    expect(mean('0 late')).toBeLessThan(0.6);
  }, testLimit(90_000));

  it('rates tiles as the safety ladder says, by its own read against players who are ready', () => {
    const sums: Record<string, [number, number]> = {};
    const add = (k: string, v: number) => {
      const a = (sums[k] ??= [0, 0]);
      a[0] += v;
      a[1]++;
    };
    let dead = 0;
    for (let h = 0; h < 50; h++) {
      let s = newGame(`ladder-${h}`);
      for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
        if (s.phase === 'discard' && step % 2 === 0) {
          const seat = s.turn;
          const t = readTableForPro(s, seat);
          const reads = readOpponents(s, seat);
          let j = 0;
          for (let o = 0; o < 4; o++) {
            if (o === seat) continue;
            const op = t.opponents[j++];
            if (currentShanten(s, o) > 0) continue;
            const r = reads[o];
            for (let k = 0; k < NUM_PLAY_KINDS; k++) {
              const w = op.wait(k);
              if (t.unseen[k] === 0) {
                // A kind with every copy in sight cannot win for anyone: the coach rates it safe.
                expect(w).toBe(0);
                dead++;
                continue;
              }
              const honour = k >= 27;
              const rank = (k % 9) + 1;
              const cat = r.ownDiscards[k] ? 'own' : r.passed[k] ? 'passed' : honour ? (t.unseen[k] === 1 ? 'lastHonour' : 'otherHonour') : rank === 1 || rank === 9 ? 'terminal' : 'middle';
              add(cat, w);
              if (cat !== 'middle' || rank < 3 || rank > 7) continue;
              // 3 to 7: a tile three away from one they threw (筋) is safer, and more unseen copies are riskier.
              const suji = (rank > 3 && r.ownDiscards[k - 3]) || (rank < 7 && r.ownDiscards[k + 3]);
              add(suji ? 'suji' : 'noSuji', w);
              if (t.unseen[k] >= 3) add('manyUnseen', w);
              if (t.unseen[k] === 1) add('oneUnseen', w);
              // The clue the lesson leaves to the player: all exposed suited sets in one suit, discards avoiding it.
              const sets = s.players[o].melds.filter((m) => !m.concealed && kindOf(m.tiles[0]) < 27).map((m) => Math.floor(kindOf(m.tiles[0]) / 9));
              const suit = sets.length >= 2 && sets.every((x) => x === sets[0]) ? sets[0] : -1;
              if (suit >= 0 && !s.players[o].discards.some((d) => kindOf(d) < 27 && Math.floor(kindOf(d) / 9) === suit)) add(Math.floor(k / 9) === suit ? 'flushSuit' : 'flushOther', w);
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
    const avg = (k: string) => {
      expect(sums[k]?.[1] ?? 0, k).toBeGreaterThan(50);
      return sums[k][0] / sums[k][1];
    };
    expect(dead).toBeGreaterThan(0);
    // Their own discards: nearly safe, and safer than a tile they let pass, which is a little less safe.
    expect(avg('own')).toBeLessThan(0.005);
    expect(avg('own')).toBeLessThan(avg('passed'));
    expect(avg('own')).toBeLessThan(avg('lastHonour'));
    // Then the last honour and a tile let pass, both below other honours; then terminals; then 2 to 8.
    expect(avg('passed')).toBeLessThan(avg('otherHonour'));
    expect(avg('lastHonour')).toBeLessThan(avg('otherHonour'));
    expect(avg('otherHonour')).toBeLessThan(avg('terminal'));
    expect(avg('terminal')).toBeLessThan(avg('middle'));
    // 筋 and the number of copies still unseen, among 3 to 7.
    expect(avg('suji')).toBeLessThan(avg('noSuji'));
    expect(avg('oneUnseen')).toBeLessThan(avg('manyUnseen'));
    // The one-suit clue is not in the read, as the lesson says: it rates that suit no more dangerous than the rest.
    // (Its true rate is higher: on 500 Club hands, a December 2026 one-off run measured 7.6% for that suit against
    // 5.9% for the others, where the read gave 4.8% and 6.4%.)
    const flushSuit = sums['flushSuit'];
    const flushOther = sums['flushOther'];
    expect(flushSuit?.[1] ?? 0).toBeGreaterThan(20);
    expect(flushOther?.[1] ?? 0).toBeGreaterThan(20);
    expect(flushSuit[0] / flushSuit[1]).toBeLessThanOrEqual(flushOther[0] / flushOther[1]);
  }, testLimit(90_000));

  it('names the safest tile on the last discard of the hand, as the end-of-wall lesson teaches', () => {
    // Seat 0 has drawn the last tile and is ready; seat 1 shows four sets and is ready. Pro keeps its hand
    // (2s), but the coach and the review judge this discard on safety alone: 1m, which breaks the hand.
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
    const ranked = rankDiscards(s, 0, 'pro');
    expect(code(ranked[0].kind)).toBe('2s');
    const h = hintFor(s, 0);
    expect(code(h.bestDiscard!.kind)).toBe('1m');
    expect(h.bestDiscard!.danger).toBe(Math.min(...ranked.map((o) => o.danger)));
    expect(h.discardReasonKey).toBe('hint.discard.lastDiscard');
    // Elsewhere in a hand the coach throws Pro's tile.
    expect(code(hintFor(setup({}, [...['123m 456m 789p 234s 55s 67s 9m'], '', '', ''], 30), 0).bestDiscard!.kind)).toBe('9m');
  });

  it('gives every quiz answer with much of the wall left, or the step says why not', () => {
    // Every quiz that asks for a discard from 17 tiles, with 40 draws left and nothing else in sight. Where the
    // coach throws another tile, the step must say so (`EXPLAINED`), and the answer must be the coach's late in the hand.
    // None today: since the coach values each ready wait by what its wins pay, it throws every quiz answer (it kept the
    // 9s 單騎 of "Hidden waits" before, counting a terminal's copies for more).
    const EXPLAINED: Record<string, string> = {};
    let checked = 0;
    for (const l of LESSONS) {
      for (const st of l.steps) {
        const q = st.quiz;
        if (!q || kindsFromString(q.hand).length !== 17) continue;
        const where = `${l.id} | ${st.title}`;
        const s = setup({}, [q.hand, '', '', ''], 40);
        // No quiz hand is already a winning hand (the review would call any discard a missed win).
        expect(legalActions(s, 0).some((a) => a.type === 'hu'), where).toBe(false);
        const answer = q.answer;
        const tile = s.players[0].hand.find((t) => code(kindOf(t)) === answer)!;
        expect(['best', 'good', 'choice'], where).toContain(reviewDecision(s, 0, { type: 'discard', tile })!.grade);
        const top = code(rankDiscards(s, 0, 'pro')[0].kind);
        if (EXPLAINED[where]) {
          expect(top, where).toBe(EXPLAINED[where]);
          expect(st.body, where).toMatch(/coach/);
          expect(code(rankDiscards(setup({}, [q.hand, '', '', ''], 10), 0, 'pro')[0].kind), where).toBe(answer);
        } else expect(top, where).toBe(answer);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
  }, testLimit(60_000));
});
