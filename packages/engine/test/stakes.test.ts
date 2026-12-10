import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hashState, isSelfDrawWin, kindFromCode, kindInfo, kindOf, kindsFromString, kindsToString, LESSONS, VALUE_SELF_DRAW_SHARE, VALUE_TOLERANCE } from '../src/index';
import { C6_SPEC, c6 } from './fixtures/stakes-positions';
import { checkFlip, countMatch, countReadyChoice, figureText, flipCandidates, FLIP_DRAWS, figureTextZh, handCounts, matchSummary, playStakesMatch, STAKES, stakeLabel, VIEWS, type StakesChoice, type StakesFixture } from './helpers/stakes';
import { testLimit, timeBound } from './helpers/timing';

// How often keeping the most winning tiles is wrong, by stakes: the definition is in test/helpers/stakes.ts, the
// command is `npm run sim -- --stakes`, and the figures are in test/fixtures/stakes-figures.json.

const k = kindFromCode;
const at = (id: string) => STAKES.findIndex((x) => x.id === id);
const score = (c: StakesChoice, tile: string, stake: string) => c.discards.find((d) => d.kind === k(tile))!.scores[at(stake)];

describe('the stakes count on built positions', () => {
  it('uses the three presets and 底100/台100', () => {
    expect(STAKES.map(stakeLabel)).toEqual(['底100/台20', '底50/台10', '底300/台100', '底100/台100']);
  });

  it('C6 counts at each stake', () => {
    const { table, own } = countReadyChoice(c6(), 0);
    // Nothing is on the table but the hand, so both views count the same.
    expect(table).toEqual(own);
    const c = table!;
    expect(c.discards.map((d) => [d.kind, d.live])).toEqual([
      [k('3m'), 8],
      [k('4m'), 4],
    ]);
    // 底100/台20: 3m is the only right discard, and it is the fastest.
    expect(score(c, '3m', 'taiwan-standard')).toBe(1800);
    expect(score(c, '4m', 'taiwan-standard')).toBe(1500);
    expect(c.outcomes[at('taiwan-standard')]).toBe('fastestFine');
    // 底100/台100: 4m is worth more, and 3m is under 90% of it (82%), so keeping the most tiles is wrong.
    expect(score(c, '3m', 'custom-100-100')).toBe(4200);
    expect(score(c, '4m', 'custom-100-100')).toBe(5100);
    expect(4200 / 5100).toBeLessThan(VALUE_TOLERANCE);
    expect(c.outcomes[at('custom-100-100')]).toBe('wrong');
    // 底300/台100: 4m is within a tenth of 3m (95%), and 3m is the best and the fastest.
    expect(score(c, '3m', 'big')).toBe(6600);
    expect(score(c, '4m', 'big')).toBe(6300);
    expect(c.outcomes[at('big')]).toBe('fastestFine');
    expect(c.outcomes[at('small')]).toBe('fastestFine');
  });

  it('a tie on the most tiles that only some 台 can settle counts as "tie needs 台"', () => {
    const s = c6();
    // Two 2m and two 5m in another seat's discard pile. The seat's own view still counts 8 tiles for 3m; the table
    // view counts 4, the same as 4m (two 3m and two 5s).
    s.players[1].discards.push(k('2m') * 4, k('2m') * 4 + 1, k('5m') * 4, k('5m') * 4 + 1);
    const { table, own } = countReadyChoice(s, 0);
    expect(own!.discards.map((d) => d.live)).toEqual([8, 4]);
    expect(table!.discards.map((d) => d.live)).toEqual([4, 4]);
    // At 底100/台20 4m (1500) beats 3m (900, 60%): one of the tied fastest is right and the other is not.
    expect(score(table!, '3m', 'taiwan-standard')).toBe(900);
    expect(table!.outcomes[at('taiwan-standard')]).toBe('tieNeedsTai');
    expect(own!.outcomes[at('taiwan-standard')]).toBe('fastestFine');
  });

  it('seat rotation: seat 2 holding a pong of its own seat wind scores that wind, the same as at seat 0', () => {
    const north0 = countReadyChoice(c6(0, 1), 0).table!;
    const north2 = countReadyChoice(c6(2, 3), 2).table!;
    expect(north2).toEqual(north0);
    const wait = (c: StakesChoice) => c.discards.find((d) => d.kind === k('3m'))!.winning[0];
    // 2 台 on a discard: North (the seat's wind) and Red Dragon.
    expect(wait(north2).taiDiscard).toBe(2);
    // Seat 2 when seat 0 deals sits West: the North pong is worth nothing.
    expect(wait(countReadyChoice(c6(2, 0), 2).table!).taiDiscard).toBe(1);
    // Seat 2 as the dealer sits East: the North pong is worth nothing, and the dealer's 台 is counted.
    expect(wait(countReadyChoice(c6(2, 2), 2).table!).taiDiscard).toBe(2);
    // North as the round's wind as well: one 台 more.
    expect(wait(countReadyChoice(c6(2, 3, 3), 2).table!).taiDiscard).toBe(3);
  });

  it('counts only the seat whose discard turn it is', () => {
    const s = c6(2, 3);
    expect(countReadyChoice(s, 0)).toEqual({ table: null, own: null });
    s.phase = 'claim';
    expect(countReadyChoice(s, 2)).toEqual({ table: null, own: null });
  });

  it('figure wording', () => {
    expect(figureText(29, 20000)).toBe('29 times in 20,000 choices');
    expect(figureText(30, 20000)).toBe('about 1 time in 670');
    expect(figureText(0, 500)).toBe('never in 500 choices');
    expect(figureText(1, 1)).toBe('1 time in 1 choice');
    expect(figureText(43, 2000)).toBe('about 1 time in 47');
    // Under 10, N is a whole number, and never below 1.
    expect(figureText(304, 2766)).toBe('about 1 time in 9');
    expect(figureText(31, 30)).toBe('about 1 time in 1');
    expect(figureText(30, 285)).toBe('about 1 time in 10');
  });

  it('a hand already complete is not a ready choice: the move there is to win', () => {
    // C6 with one 3m swapped for a 2m: four pongs (two exposed, 4s and Red Dragon), the run 2m 3m 4m and a pair of 5s.
    const s = c6();
    const p = s.players[0];
    p.hand.splice(p.hand.findIndex((t) => kindOf(t) === k('3m')), 1, k('2m') * 4);
    expect(isSelfDrawWin(s, 0)).toBe(true);
    expect(countReadyChoice(s, 0)).toEqual({ table: null, own: null });
  });

  it(
    'loop matches simulate: the same seeds give the same final state as the matches of `npm run sim`',
    () => {
      // Recorded from scripts/simulate.ts's own Club matches (seeds sim-0 and sim-1) when the loop was written.
      const pinned = [
        { match: 0, hands: 26, hash: '4b08eaca' },
        { match: 1, hands: 18, hash: '7fddb1e8' },
      ];
      for (const p of pinned) {
        const r = playStakesMatch('sim', p.match);
        expect({ match: p.match, hands: r.hands, hash: hashState(r.s) }, 'Club play changed: re-record the stakes fixture and the lesson figures').toEqual(p);
      }
    },
    testLimit(20_000),
  );
});

describe('the search for a practice hand', () => {
  it('C6 is a candidate between 底100/台100 and 底100/台20, and fails (a) and (b): the coach changes its answer with the wall, and the review calls 3m good at 底100/台100', () => {
    const r = { spec: C6_SPEC, dealerSeat: 1, prevailingWind: 0 };
    const found = flipCandidates(r, 'C6');
    expect(found.map((c) => [c.stakes.map(stakeLabel), c.answers.map((x) => kindInfo(x).code)])).toEqual([
      [
        ['底100/台100', '底100/台20'],
        ['4m', '3m'],
      ],
    ]);
    const check = checkFlip(found[0]);
    expect([check.a, check.b, check.c]).toEqual([false, false, true]);
    // At 底100/台20 the coach throws 4m with 41 or more draws left (50 and 60 here), 3m with 40 or fewer.
    expect(check.at[1].map((x) => kindInfo(x.pro).code)).toEqual(['3m', '3m', '3m', '3m', '3m', '4m', '4m']);
    expect(FLIP_DRAWS).toEqual([8, 15, 20, 30, 40, 50, 60]);
    // At 底100/台100 the review grades 3m good at every count, not inaccuracy or worse.
    for (const x of check.at[0]) expect(x.grades).toBe('4m best, 3m good');
  }, testLimit(20_000));
});

describe('the recorded stakes figures', () => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/stakes-figures.json', import.meta.url), 'utf8')) as StakesFixture;
  const CHANGED = 'Club play or the count changed: re-record the stakes fixture and the lesson figures';
  /** A summary line's counts (without the hand count) in the short form of `HandCounts`. */
  const handCountsOf = (line: number[]) => ({ table: line.slice(0, line.length / 2), own: line.slice(line.length / 2) });

  it('hold the stakes and views the count uses, and add up', () => {
    expect(f.stakes).toEqual(STAKES);
    for (const view of VIEWS) {
      const t = f.totals[view];
      for (const b of t.byStake) expect(b.fastestFine + b.tieNeedsTai + b.wrong).toBe(t.choices);
    }
    // The hand count and the totals are the sums of the matches' summary lines.
    expect(f.summaries).toHaveLength(f.matches);
    const sums = f.summaries.reduce((acc, line) => acc.map((x, i) => x + line[i]));
    const [hands, ...rest] = sums;
    expect(hands).toBe(f.hands);
    expect(handCountsOf(rest)).toEqual(handCounts(f.totals));
    // A recorded match's summary is the sum of its hands.
    for (const r of f.recorded) expect(matchSummary(r.hands), `match ${r.match}`).toEqual(f.summaries[r.match]);
    // The first three matches are recorded hand by hand, and so is every match the test replays.
    for (const m of [0, 1, 2, ...f.replay.map((r) => r.match)]) expect(f.recorded.some((r) => r.match === m), `match ${m}`).toBe(true);
  });

  const picked = f.replay.map((r) => `match ${r.match}, ${r.why}`).join('; ');
  it(
    `replayed matches match the fixture (${picked})`,
    () => {
      const started = Date.now();
      let wrong = 0;
      for (const { match } of f.replay) {
        const want = f.recorded.find((r) => r.match === match)!;
        const got = countMatch(f.series, match);
        expect(hashState(got.s), `${CHANGED} (match ${match})`).toBe(want.hash);
        const hands = got.hands.map(handCounts);
        expect(hands.length, `${CHANGED} (match ${match})`).toBe(want.hands.length);
        hands.forEach((h, i) => expect(h, `${CHANGED} (match ${match}, hand ${i})`).toEqual(want.hands[i]));
        expect(matchSummary(hands), `${CHANGED} (match ${match})`).toEqual(f.summaries[match]);
        for (const h of got.hands) for (const view of VIEWS) wrong += h[view].byStake.reduce((n, b) => n + b.wrong, 0);
      }
      // At least one wrong turn, at some stake, is replayed.
      expect(wrong).toBeGreaterThan(0);
      expect(Date.now() - started).toBeLessThan(timeBound(10_000));
    },
    testLimit(30_000),
  );
});

describe('the stakes lesson', () => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/stakes-figures.json', import.meta.url), 'utf8')) as StakesFixture;
  const lesson = LESSONS.find((l) => l.id === 'score-arithmetic')!;
  const step = (title: string) => lesson.steps.find((st) => st.title === title)!;
  /** Every run of digits (with its thousands commas), the stakes (底100/台20 and the like) left out. */
  const numbers = (text: string) => text.replace(/底\d+\/台\d+/g, '').match(/\d[\d,]*\d|\d/g) ?? [];

  /** The step's figures, in order: the hands, the choices, then the 台 tie and the wrong turns, in the table view. */
  function figures(word: (events: number, choices: number) => string): { text: string; events: number }[] {
    const t = f.totals.table;
    const by = (id: string) => t.byStake[at(id)];
    return [
      { text: f.hands.toLocaleString('en-US'), events: Infinity },
      { text: t.choices.toLocaleString('en-US'), events: Infinity },
      ...[by('taiwan-standard').tieNeedsTai, by('taiwan-standard').wrong, by('big').wrong, by('custom-100-100').wrong].map((events) => ({ text: word(events, t.choices), events })),
    ];
  }

  function checkFigures(body: string, word: (events: number, choices: number) => string, rate: RegExp): void {
    const want = figures(word);
    // Each figure appears, in order.
    let from = 0;
    for (const w of want) {
      const i = body.indexOf(w.text, from);
      expect(i, `"${w.text}" after position ${from} in: ${body}`).toBeGreaterThanOrEqual(0);
      from = i + w.text.length;
    }
    // And no other number: every figure in the step is one of these.
    expect(numbers(body)).toEqual(want.flatMap((w) => numbers(w.text)));
    // A rate only where it rests on 30 or more events.
    expect(body.match(rate)?.length ?? 0).toBe(want.filter((w) => w.events !== Infinity && w.events >= 30).length);
  }

  it('lesson figures match the fixture, in English and in Chinese', () => {
    const st = step('Is the widest wait always right?');
    checkFigures(st.body, figureText, /about 1 time in/g);
    checkFigures(st.bodyZh, figureTextZh, /大約每/g);
    // The stakes named are the ones counted.
    for (const body of [st.body, st.bodyZh]) expect(body.match(/底\d+\/台\d+/g)).toEqual(['底100/台20', '底300/台100', '底100/台100'].map((x) => x));
  });

  it('the checker catches a changed figure or a rate on too few events', () => {
    const st = step('Is the widest wait always right?');
    expect(() => checkFigures(st.body.replace('1 time in 13', '1 time in 14'), figureText, /about 1 time in/g)).toThrow();
    expect(() => checkFigures(st.bodyZh.replace('68,506', '68,507'), figureTextZh, /大約每/g)).toThrow();
    expect(() => checkFigures(`${st.body} about 1 time in 2`, figureText, /about 1 time in/g)).toThrow();
  });

  it('the Chinese wording has the same rule and numbers as the English', () => {
    expect(figureTextZh(29, 20000)).toBe('20,000 次裡有 29 次');
    expect(figureTextZh(30, 20000)).toBe('大約每 670 次有 1 次');
    expect(figureTextZh(0, 500)).toBe('500 次裡一次也沒有');
    for (const [e, c] of [
      [54, 125498],
      [9600, 125498],
      [304, 2766],
    ])
      expect(numbers(figureTextZh(e, c)).filter((x) => x !== '1')).toEqual(numbers(figureText(e, c)).filter((x) => x !== '1'));
  });

  it('worked example: every number is the value judge on C6 at 底100/台20 and 底100/台100', () => {
    const st = step('Worked example: one hand, two tables');
    expect(kindsFromString(st.hand!)).toEqual(kindsFromString(C6_SPEC.hand));
    const c = countReadyChoice(c6(), 0).table!;
    const d = (tile: string) => c.discards.find((x) => x.kind === k(tile))!;
    const waits = (tile: string) => d(tile).winning.map((w) => kindInfo(w.kind).code);
    const tai = (tile: string) => {
      const w = d(tile).winning;
      // Every winning tile of a discard scores the same here, so the step gives one figure.
      expect(new Set(w.map((x) => `${x.taiDiscard}/${x.taiSelfDraw}`)).size).toBe(1);
      return w[0];
    };
    const n = (x: number) => x.toLocaleString('en-US');
    expect(c.discards.map((x) => kindInfo(x.kind).code)).toEqual(['3m', '4m']);
    expect(VALUE_SELF_DRAW_SHARE).toBe(0.25);
    const [a, b] = [waits('3m'), waits('4m')];
    const s3 = (id: string) => n(score(c, '3m', id));
    const s4 = (id: string) => n(score(c, '4m', id));
    expect(st.body).toContain(`Throw 3m and you wait on ${a[0]} or ${a[1]}: ${d('3m').live} tiles, ${tai('3m').taiDiscard} 台 on a discard (北 and 中), ${tai('3m').taiSelfDraw} self-drawn.`);
    expect(st.body).toContain(`Throw 4m and you wait on ${b[0]} or ${b[1]}: ${d('4m').live} tiles, but 碰碰胡 makes it ${tai('4m').taiDiscard} 台 on a discard, ${tai('4m').taiSelfDraw} self-drawn.`);
    expect(st.body).toContain(`a quarter of the wins self-drawn`);
    expect(st.body).toContain(`At 底100/台20 that gives ${s3('taiwan-standard')} for 3m and ${s4('taiwan-standard')} for 4m: by this count, throw 3m.`);
    expect(st.body).toContain(`At 底100/台100 it gives ${s3('custom-100-100')} and ${s4('custom-100-100')}: by this count, throw 4m.`);
    expect(st.bodyZh).toContain(`打 3m 就聽 ${a[0]} 或 ${a[1]}：${d('3m').live} 張，胡別人打的牌是 ${tai('3m').taiDiscard} 台（北和中），自摸 ${tai('3m').taiSelfDraw} 台。`);
    expect(st.bodyZh).toContain(`打 4m 就聽 ${b[0]} 或 ${b[1]}：只有 ${d('4m').live} 張，但有碰碰胡，胡別人打的牌是 ${tai('4m').taiDiscard} 台，自摸 ${tai('4m').taiSelfDraw} 台。`);
    expect(st.bodyZh).toContain('四次胡牌算一次自摸');
    expect(st.bodyZh).toContain(`打底100/台20，3m 算出 ${s3('taiwan-standard')}，4m 算出 ${s4('taiwan-standard')}：按這個算法，打 3m。`);
    expect(st.bodyZh).toContain(`打底100/台100，算出 ${s3('custom-100-100')} 和 ${s4('custom-100-100')}：按這個算法，打 4m。`);
    // The answer the step gives at each table is the only discard within a tenth of the best there.
    for (const [id, tile] of [
      ['taiwan-standard', '3m'],
      ['custom-100-100', '4m'],
    ] as const) {
      const best = Math.max(...c.discards.map((x) => x.scores[at(id)]));
      expect(c.discards.filter((x) => x.scores[at(id)] >= VALUE_TOLERANCE * best).map((x) => kindInfo(x.kind).code)).toEqual([tile]);
    }
    // Nonnumeric facts the step states: not the dealer, sitting North in the East round, pongs of 888s and 北 showing.
    const s = c6();
    expect(s.prevailingWind).toBe(0);
    expect(st.body).toContain('you sit North in the East round');
    expect(st.bodyZh).toContain('東風圈坐北');
    expect(s.dealerSeat).not.toBe(0);
    expect((0 - s.dealerSeat + 4) % 4).toBe(3);
    expect(s.players[0].melds.map((m) => kindsToString(m.tiles.map(kindOf)))).toEqual(['8s 8s 8s', 'N N N']);
  });
});
