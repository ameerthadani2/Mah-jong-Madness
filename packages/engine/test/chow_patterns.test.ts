/**
 * 一條龍 (a pure straight) and 三色同順 (the same chow in all three suits), the optional table rules
 * `straightTai` and `tripleChowTai`: off by default and in every preset, kept in range by `sanitizeRules`,
 * scored only from concealed chows, read from the decomposition that scores best, and played through the game.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  DEFAULT_RULES,
  describeRules,
  KIND_FLOWER,
  kindFromCode,
  kindsFromString,
  RULE_LIMITS,
  RULE_PRESETS,
  ruleExtras,
  ruleExtraText,
  rulesFromPreset,
  sanitizeRules,
  scoreWin,
  withRules,
  type Meld,
  type RuleSet,
  type WinContext,
} from '../src/index';
import { keysOf, setup } from './helpers/state';

const ON = withRules({ straightTai: 3, tripleChowTai: 2 });
/** A bonus tile that is not seat 1's own (竹 is the third seat's): it scores nothing and rules out 平胡. */
const OTHER_FLOWER = KIND_FLOWER + 2;

function ctx(concealed: string, win: string, over: Partial<WinContext> & { rules?: RuleSet } = {}): WinContext {
  return {
    rules: ON,
    seat: 1,
    dealerSeat: 0,
    dealerStreak: 0,
    prevailingWind: 0,
    concealed: kindsFromString(concealed),
    melds: [],
    flowers: [OTHER_FLOWER],
    winningTile: kindFromCode(win),
    selfDrawn: false,
    fromSeat: 0,
    ...over,
  };
}

/** An exposed chow (吃) starting at `code`, taken from the seat on the left. */
function chi(code: string): Meld {
  const k = kindFromCode(code);
  return { type: 'chow', tiles: [k * 4 + 3, (k + 1) * 4 + 3, (k + 2) * 4 + 3], concealed: false, from: 0 };
}

const taiOf = (c: WinContext) => scoreWin(c).items.reduce((n, i) => n + i.tai, 0);

describe('the two options', () => {
  it('are off in the defaults and in every preset, and absent from their descriptions', () => {
    expect([DEFAULT_RULES.straightTai, DEFAULT_RULES.tripleChowTai]).toEqual([0, 0]);
    for (const p of RULE_PRESETS) {
      const r = rulesFromPreset(p.id);
      expect([r.straightTai, r.tripleChowTai], p.id).toEqual([0, 0]);
      expect(describeRules(r), p.id).not.toMatch(/一條龍|三色同順/);
    }
  });

  it('are kept within 0 to 16 台 by sanitizeRules, like every number in a rule set', () => {
    expect(RULE_LIMITS.straightTai).toEqual([0, 16]);
    expect(RULE_LIMITS.tripleChowTai).toEqual([0, 16]);
    for (const key of ['straightTai', 'tripleChowTai'] as const) {
      expect(sanitizeRules({ [key]: 99 })[key]).toBe(16);
      expect(sanitizeRules({ [key]: -3 })[key]).toBe(0);
      expect(sanitizeRules({ [key]: '8' })[key]).toBe(0);
      expect(sanitizeRules({ [key]: 2.9 })[key]).toBe(2);
      expect(sanitizeRules({ [key]: Number.NaN })[key]).toBe(0);
    }
  });

  it('are listed with their 台 when a table scores them, after 嚦咕嚦咕', () => {
    const r = withRules({ liguTai: 8, straightTai: 3, tripleChowTai: 2 });
    expect(ruleExtras(r)).toEqual([
      { kind: 'liguTai', value: 8 },
      { kind: 'straightTai', value: 3 },
      { kind: 'tripleChowTai', value: 2 },
    ]);
    expect(describeRules(r)).toContain('嚦咕嚦咕 8 台 · 一條龍 3 台 · 三色同順 2 台');
    // Should a caller list one at 0, it reads as off, never as 0 台.
    expect(ruleExtraText({ kind: 'straightTai', value: 0 })).toBe('一條龍 off');
    expect(ruleExtraText({ kind: 'tripleChowTai', value: 0 })).toBe('三色同順 off');
  });
});

describe('一條龍 (pure straight)', () => {
  // 123m 456m 789m 234p 555s EE, won on 9m (78m waits on 6m or 9m).
  const STRAIGHT = ctx('123m 456m 78m 234p 555s EE', '9m');

  it('scores straightTai for 123, 456 and 789 of one suit, and nothing with the option at 0', () => {
    expect(keysOf(scoreWin(STRAIGHT))).toEqual(['concealed', 'pure_straight']);
    expect(scoreWin(STRAIGHT).items.find((i) => i.key === 'pure_straight')).toEqual({ key: 'pure_straight', nameZh: '一條龍', nameEn: 'Pure Straight', tai: 3 });
    expect(taiOf(STRAIGHT)).toBe(1 + 3);
    expect(keysOf(scoreWin({ ...STRAIGHT, rules: withRules({ tripleChowTai: 2 }) }))).toEqual(['concealed']);
    expect(keysOf(scoreWin({ ...STRAIGHT, rules: DEFAULT_RULES }))).toEqual(['concealed']);
    // The value is the table's.
    expect(taiOf({ ...STRAIGHT, rules: withRules({ straightTai: 16 }) })).toBe(1 + 16);
  });

  it('counts when self-drawn, and when the winning tile completes any of its chows', () => {
    expect(keysOf(scoreWin({ ...STRAIGHT, selfDrawn: true, fromSeat: undefined }))).toEqual(['concealed_self_draw', 'pure_straight']);
    // Won on 1m (23m waits on 1m or 4m) and on 5m (46m waits on 5m alone).
    expect(keysOf(scoreWin(ctx('23m 456m 789m 234p 555s EE', '1m')))).toEqual(['concealed', 'pure_straight']);
    expect(keysOf(scoreWin(ctx('123m 46m 789m 234p 555s EE', '5m')))).toEqual(['concealed', 'pure_straight', 'single_wait']);
  });

  it('does not count a straight split across suits', () => {
    expect(keysOf(scoreWin(ctx('123m 456p 78s 234p 555s EE', '9s')))).toEqual(['concealed']);
  });

  it('does not count when one of its chows is exposed (吃), though the other sets may be', () => {
    // 456m was taken by 吃: the same tiles as STRAIGHT, no 一條龍.
    expect(keysOf(scoreWin(ctx('123m 78m 234p 555s EE', '9m', { melds: [chi('4m')] })))).toEqual([]);
    // 234p exposed instead: the straight is all in hand and counts.
    expect(keysOf(scoreWin(ctx('123m 456m 78m 555s EE', '9m', { melds: [chi('2p')] })))).toEqual(['pure_straight']);
  });

  it('does not count when 7, 8 and 9 are there but only as pongs and the pair', () => {
    // 123m 456m 777m 999m 88m 345p: no reading has 789m.
    expect(keysOf(scoreWin(ctx('123m 456m 777m 999m 88m 45p', '3p')))).toEqual(['concealed']);
  });

  it('is read from whichever decomposition scores best when only one of them holds it', () => {
    // 111m 222m 333m 456m 789m EE won on 4m: three concealed pongs (三暗刻 2) or 123m three times and the straight.
    const both = ctx('111m 222m 333m 56m 789m EE', '4m');
    const high = scoreWin({ ...both, rules: withRules({ straightTai: 3 }) });
    expect(keysOf(high)).toEqual(['concealed', 'half_flush', 'pure_straight']);
    expect(high.concealedSetTypes).toEqual(['chow', 'chow', 'chow', 'chow', 'chow']);
    expect(high.tai).toBe(1 + 4 + 3);
    // Worth 1 台, the straight loses to 三暗刻 and the pong reading is kept.
    const low = scoreWin({ ...both, rules: withRules({ straightTai: 1 }) });
    expect(keysOf(low)).toEqual(['concealed', 'half_flush', 'three_concealed']);
    expect(low.tai).toBe(1 + 4 + 2);
    expect(keysOf(scoreWin({ ...both, rules: DEFAULT_RULES }))).toEqual(['concealed', 'half_flush', 'three_concealed']);
    // Worth 2 台, the straight scores what 三暗刻 does.
    expect(scoreWin({ ...both, rules: withRules({ straightTai: 2 }) }).tai).toBe(1 + 4 + 2);
    // With a pair that is not an honour and no flower, the chow reading also earns 平胡 (2 台), so it wins at 1 台.
    const plain = { ...both, concealed: kindsFromString('111m 222m 333m 56m 789m 55p'), flowers: [] };
    const one = scoreWin({ ...plain, rules: withRules({ straightTai: 1 }) });
    expect(keysOf(one)).toEqual(['all_chows', 'concealed', 'pure_straight']);
    expect(one.tai).toBe(2 + 1 + 1);
    expect(scoreWin({ ...plain, rules: withRules({ straightTai: 2 }) }).tai).toBe(2 + 1 + 2);
    // Not scored, the two readings tie at 3 台, and the pong reading is kept.
    const none = scoreWin({ ...plain, rules: DEFAULT_RULES });
    expect(keysOf(none)).toEqual(['concealed', 'three_concealed']);
    expect(none.tai).toBe(1 + 2);
  });

  it('adds to a flush, to a limit deal and to the dealer items, and falls under the cap', () => {
    // 123m 456m 789m 234m 678m 55m: 清一色 and the straight.
    expect(keysOf(scoreWin(ctx('123m 456m 789m 234m 678m 5m', '5m')))).toContain('pure_straight');
    expect(keysOf(scoreWin(ctx('123m 456m 789m 234m 678m 5m', '5m')))).toContain('full_flush');
    // 天胡 for the dealer: the limit deal absorbs 門清自摸 but not the pattern.
    const heavenly = scoreWin(ctx('123m 456m 78m 234p 555s EE', '9m', { seat: 0, selfDrawn: true, fromSeat: undefined, heavenlyHand: true }));
    expect(keysOf(heavenly)).toEqual(['dealer', 'pure_straight', 'tianhu']);
    // 封頂 2: the hand's 1 + 3 台 shows as 2.
    expect(scoreWin({ ...STRAIGHT, rules: withRules({ straightTai: 3, maxTai: 2 }) }).tai).toBe(2);
  });
});

describe('三色同順 (the same chow in three suits)', () => {
  // 234m 234p 234s 789p 555s EE, won on 4s (23s waits on 1s or 4s).
  const TRIPLE = ctx('234m 234p 23s 789p 555s EE', '4s');

  it('scores tripleChowTai for the same chow in 萬, 筒 and 條, and nothing with the option at 0', () => {
    expect(keysOf(scoreWin(TRIPLE))).toEqual(['concealed', 'triple_chow']);
    expect(scoreWin(TRIPLE).items.find((i) => i.key === 'triple_chow')).toEqual({ key: 'triple_chow', nameZh: '三色同順', nameEn: 'Mixed Triple Chow', tai: 2 });
    expect(keysOf(scoreWin({ ...TRIPLE, rules: withRules({ straightTai: 3 }) }))).toEqual(['concealed']);
    expect(keysOf(scoreWin({ ...TRIPLE, rules: DEFAULT_RULES }))).toEqual(['concealed']);
    // At either end of the suits: 123 and 789.
    expect(keysOf(scoreWin(ctx('123m 123p 12s 789p 555s EE', '3s')))).toEqual(['concealed', 'single_wait', 'triple_chow']);
    expect(keysOf(scoreWin(ctx('789m 789p 89s 123p 555s EE', '7s')))).toEqual(['concealed', 'single_wait', 'triple_chow']);
  });

  it('does not count when one suit’s chow is shifted', () => {
    // 234m 234p 345s.
    expect(keysOf(scoreWin(ctx('234m 234p 34s 789p 555s EE', '5s')))).toEqual(['concealed']);
  });

  it('does not count when one of its chows is exposed (吃)', () => {
    expect(keysOf(scoreWin(ctx('234m 234p 789p 555s E', 'E', { melds: [chi('2s')] })))).toEqual(['single_wait']);
  });

  it('does not count two suits twice over', () => {
    // 234m 234m 234p 234p 555s EE: the chow in two suits only.
    expect(keysOf(scoreWin(ctx('234m 234m 234p 23p 555s EE', '4p')))).not.toContain('triple_chow');
  });

  it('scores beside 一條龍 when one hand holds both', () => {
    // 123m 456m 789m 123p 123s 99p, won on 3s (12s waits on 3s alone).
    const both = scoreWin(ctx('123m 456m 789m 123p 12s 99p', '3s'));
    expect(keysOf(both)).toEqual(['concealed', 'pure_straight', 'single_wait', 'triple_chow']);
    expect(both.tai).toBe(1 + 3 + 1 + 2);
  });
});

describe('played through the game', () => {
  // Seat 0 (the dealer) holds 123m 456m 234p 555s EE 78m and draws 9m (78m waits on 6m or 9m), then declares the win.
  const HAND = '123m 456m 234p 555s EE 789m';

  for (const [label, rules, scored] of [
    ['scores the straight at a table that plays it', { straightTai: 3 }, true],
    ['scores nothing extra at a table that does not', {}, false],
  ] as const) {
    it(label, () => {
      const s = applyAction(setup(rules, [HAND, '', '', ''], 20), 0, { type: 'hu' });
      expect(s.result?.type).toBe('win');
      const win = s.result!.type === 'win' ? s.result!.wins[0] : null;
      expect(keysOf(win!.score)).toEqual(scored ? ['concealed_self_draw', 'dealer', 'pure_straight'] : ['concealed_self_draw', 'dealer']);
      // 門清自摸 3 + the straight; each of the three others pays 底 + 台 × 台值 with the dealer's 台 on top.
      const handTai = 3 + (scored ? 3 : 0);
      const dealerTai = withRules(rules).dealerTai;
      expect(win!.payments.map((p) => p.tai)).toEqual([1, 2, 3].map(() => handTai + dealerTai));
    });
  }
});
