/**
 * Rules added after the state hash took its form, and builds of different ages (`LATER_RULES_OFF`, docs/FAIRNESS.md,
 * "Rules added in a later build"). A build drops a rule it does not know from every rule set. If the state hash, a
 * seat's view or the view's digest covered such a rule at its off value, every hash would change, and an honest
 * table on one build would fail every hand on a phone of another. These tests hold a table that does not play the
 * later rules to the hashes and views the builds before them wrote, and check that every rule added since is
 * registered as a later rule.
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  chooseAction,
  DEFAULT_RULES,
  hashState,
  hashString,
  LATER_RULES_OFF,
  legalActions,
  newGame,
  RULE_PRESETS,
  rulesAsHashed,
  rulesFromPreset,
  sanitizeRules,
  stableStringify,
  viewFor,
  viewToState,
  withRules,
  type RuleSet,
} from '../src/index';

/**
 * The keys of a rule set when the state hash took its form (the build before 一條龍 and 三色同順). Each is hashed at
 * every value, 嚦咕嚦咕 (`liguTai`) at 0 included, since every build since has known it.
 */
const FIRST_KEYS = [
  'basePoints', 'taiPoints', 'maxTai', 'deadWallSize', 'dealerTai', 'dealerStreakTai', 'drawKeepsDealer', 'allowChi',
  'multipleWinners', 'passRule', 'noFlowerTai', 'handsPerMatch', 'speed', 'turnSeconds', 'timeBankSeconds',
  'startingPoints', 'heavenlyTai', 'earthlyTai', 'humanlyTai', 'liguTai',
];

const LATER = Object.keys(LATER_RULES_OFF) as Array<keyof typeof LATER_RULES_OFF>;

/** A rule set as a build from before the later rules holds it: it drops them, as `sanitizeRules` drops a key it does not know. */
function older(r: RuleSet): RuleSet {
  const out: Record<string, unknown> = { ...r };
  for (const key of LATER) delete out[key];
  return out as unknown as RuleSet;
}

/** A short fingerprint of a seat's view, as it travels. */
const viewPrint = (s: ReturnType<typeof newGame>, seat: number): string => hashString(stableStringify(viewFor(s, seat))).toString(16);

describe('rules added after the state hash took its form', () => {
  it('are each a first rule or a later rule, and a later rule is off at its default and in every preset', () => {
    expect(LATER).toEqual(['straightTai', 'tripleChowTai']);
    // A rule added to RuleSet must join LATER_RULES_OFF, or every hash of a table that does not play it changes.
    for (const key of Object.keys(DEFAULT_RULES)) expect(FIRST_KEYS.includes(key) || LATER.includes(key as never), key).toBe(true);
    // A first rule taken away would change every hash as well.
    for (const key of FIRST_KEYS) expect(DEFAULT_RULES, key).toHaveProperty(key);
    for (const key of LATER) {
      expect(FIRST_KEYS, key).not.toContain(key);
      expect(DEFAULT_RULES[key], key).toBe(LATER_RULES_OFF[key]);
      // A rule set from a build that did not know the rule reads it at its off value.
      expect(sanitizeRules(older(DEFAULT_RULES))[key], key).toBe(LATER_RULES_OFF[key]);
      for (const p of RULE_PRESETS) expect(rulesFromPreset(p.id)[key], `${p.id} ${key}`).toBe(LATER_RULES_OFF[key]);
    }
  });

  it('leave a table that does not play them with the hash and views the builds before them gave it', () => {
    // Computed by the build before 一條龍 and 三色同順 (its hashState, and its viewFor for seats 0 and 2) on the same deals.
    const pins: Array<[string, Partial<RuleSet>, string, string, string]> = [
      ['later-rules-pin', {}, '6b1fd122', '4bd19508', 'c0b010a6'],
      ['later-rules-pin', { liguTai: 8 }, 'ccf397aa', 'c4c981e0', '39a9907e'],
      ['pin-2', { allowChi: false }, '34fa4418', '2b8d3fef', 'b426cba0'],
    ];
    for (const [seed, rules, hash, view0, view2] of pins) {
      const s = newGame(seed, withRules(rules));
      expect(s.rules).toMatchObject(LATER_RULES_OFF);
      expect([hashState(s), viewPrint(s, 0), viewPrint(s, 2)], `${seed} ${JSON.stringify(rules)}`).toEqual([hash, view0, view2]);
    }
  });

  it('leave the state hash as a build from before them wrote it while they are off, and change it when on', () => {
    // Every state of a hand played out by the bots hashes the same with the later rules at their off value and without them.
    let s = newGame('later-rules', DEFAULT_RULES);
    let turns = 0;
    for (; turns < 400 && s.phase !== 'ended'; turns++) {
      expect(hashState({ ...s, rules: older(s.rules) })).toBe(hashState(s));
      const seat = [0, 1, 2, 3].find((x) => legalActions(s, x).length > 0)!;
      s = applyAction(s, seat, chooseAction(s, seat, { seed: 'later' })!);
    }
    expect(s.phase).toBe('ended');
    expect(turns).toBeGreaterThan(20);
    expect(hashState({ ...s, rules: older(s.rules) })).toBe(hashState(s));
    // On, each is in the hash: a build that cannot score it does not replay the hand.
    for (const key of LATER) {
      expect(hashState({ ...s, rules: { ...s.rules, [key]: 2 } }), key).not.toBe(hashState(s));
      expect(hashState({ ...s, rules: { ...older(s.rules), [key]: 2 } }), key).not.toBe(hashState(s));
    }
    // A first rule is hashed at its default as well: leaving 嚦咕嚦咕 out changes the hash.
    const { liguTai: _ligu, ...noLigu } = s.rules;
    expect(hashState({ ...s, rules: noLigu as RuleSet })).not.toBe(hashState(s));
    // Only the later rules at their off value are left out, and nothing but a rule set is touched.
    expect(rulesAsHashed({ ...DEFAULT_RULES, straightTai: 3 })).toEqual({ ...older(DEFAULT_RULES), straightTai: 3 });
    expect(rulesAsHashed({ straightTai: '0', tripleChowTai: 0 })).toEqual({ straightTai: '0' });
    for (const x of [null, undefined, 7, 'rules', [0]]) expect(rulesAsHashed(x)).toEqual(x);
  });

  it('are left out of a seat view while off, as a build from before them sent it, and put back by viewToState', () => {
    const s = newGame('later-views', DEFAULT_RULES);
    for (let seat = 0; seat < 4; seat++) {
      const v = viewFor(s, seat);
      expect(v.rules).toEqual(older(DEFAULT_RULES));
      expect(viewToState(v).rules).toEqual(DEFAULT_RULES);
    }
    // On, a later rule travels in the view like any rule.
    const on = viewFor(newGame('later-views', withRules({ straightTai: 3 })), 0);
    expect(on.rules).toMatchObject({ straightTai: 3 });
    expect(on.rules).not.toHaveProperty('tripleChowTai');
    expect(viewToState(on).rules).toEqual(withRules({ straightTai: 3 }));
  });
});
