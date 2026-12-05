import { describe, expect, it } from 'vitest';
import { BOT_SKILLS, DEFAULT_RULES, describeRules, RULE_LIMITS, RULE_PRESETS, rulesFromPreset, SPEED_PRESETS, type BotSkill, type GameSpeed } from '@mjm/engine';
import { botDescription, botLabel, choosePreset, matchLength, matchingPreset, presetDescription, presetName, RULE_GROUPS, ruleExtraLabel, rulesStakes, rulesSummary, sameRules, setRule, speedLabel } from './rules-text';
import { translator } from './translator.fixture';

const en = translator('en');
const zh = translator('zh-TW');

describe('translator fixture', () => {
  it('is strict about missing keys', () => {
    expect(() => en('settings.noSuchKey')).toThrow();
  });
});

describe('rulesSummary', () => {
  it('matches the engine’s English description for every preset', () => {
    for (const p of RULE_PRESETS) {
      const r = rulesFromPreset(p.id);
      expect(rulesSummary(r, en, 'en'), p.id).toBe(describeRules(r));
    }
    const odd = { ...DEFAULT_RULES, allowChi: false, maxTai: 12, passRule: true };
    expect(rulesSummary(odd, en, 'en')).toBe(describeRules(odd));
  });

  it('words a limit hand set to 0 as switched off, never as 0台', () => {
    const off = { ...DEFAULT_RULES, heavenlyTai: 0, earthlyTai: 0, humanlyTai: 0 };
    const english = rulesSummary(off, en, 'en');
    expect(english).toBe(describeRules(off));
    expect(english).toContain('天胡 off · 地胡 off · 人胡 off');
    expect(english).not.toMatch(/胡 ?0 ?台/);
    const chinese = rulesSummary(off, zh, 'zh-TW');
    expect(chinese).toContain('不計天胡 · 不計地胡 · 不計人胡');
    expect(chinese).not.toMatch(/胡 ?0 ?台|off/);
    // A value above 0 still reads as a number of 台 in both languages.
    expect(rulesSummary({ ...DEFAULT_RULES, heavenlyTai: 16 }, zh, 'zh-TW')).toContain('天胡 16 台');
  });

  it('reads Chinese in zh-TW and keeps the stakes first', () => {
    const s = rulesSummary(DEFAULT_RULES, zh, 'zh-TW');
    expect(s.startsWith(rulesStakes(DEFAULT_RULES))).toBe(true);
    expect(s).toContain(SPEED_PRESETS[DEFAULT_RULES.speed].labelZh);
    expect(s).not.toMatch(/rotations|bank/);
  });

  // The showcase review of 20 November: 底100 / 台20 · 16 局 · 一般. Players count a match in 圈 (一將 is 四圈), and 局 also
  // counts the hands a dealer keeps; a number keeps its unit on one line (it wrapped as 15 / 秒).
  it('counts a match in 圈 in zh-TW, never in 局, and keeps each number with its unit', () => {
    const s = rulesSummary(DEFAULT_RULES, zh, 'zh-TW');
    expect(s).toBe('底100 / 台20 · 四圈 · 一般（每手 15\u00a0秒 + 備用 30\u00a0秒）');
    expect(s).not.toMatch(/\d+ 局/);
    const length = (n: number) => matchLength(n, zh);
    expect([4, 8, 12, 16, 32, 64].map(length)).toEqual(['一圈', '兩圈', '三圈', '四圈', '八圈', '十六圈']);
    expect(length(6)).toBe('輪莊 6\u00a0次');
    expect(length(1)).toBe('輪莊 1\u00a0次');
    // English counts rotations, as describeRules does.
    expect([4, 6, 16].map((n) => matchLength(n, en))).toEqual(['4 rotations', '6 rotations', '16 rotations']);
    for (const id of ['taiwan-standard', 'turbo', 'beginner']) expect(presetDescription(RULE_PRESETS.find((p) => p.id === id)!, zh, 'zh-TW'), id).not.toMatch(/\d+ 局/);
  });

  it('says Custom, not the speed\'s name, when the clock was changed by hand', () => {
    const fast = setRule(DEFAULT_RULES, 'speed', 'fast');
    expect(rulesSummary(fast, en, 'en')).toContain(`${SPEED_PRESETS.fast.label} (${SPEED_PRESETS.fast.turnSeconds}s`);
    const changed = setRule(fast, 'turnSeconds', 99);
    expect(rulesSummary(changed, en, 'en')).toContain('Custom (99s');
    expect(rulesSummary(changed, en, 'en')).not.toContain(SPEED_PRESETS.fast.label);
    expect(rulesSummary(changed, zh, 'zh-TW')).toContain('自訂（每手 99\u00a0秒');
  });
});

describe('rule and bot labels', () => {
  it('use the engine’s English and Chinese names', () => {
    for (const p of RULE_PRESETS) {
      expect(presetName(p, 'en')).toBe(p.name);
      expect(presetName(p, 'zh-TW')).toBe(p.nameZh);
      expect(presetDescription(p, en, 'en')).toBe(p.description);
      expect(presetDescription(p, zh, 'zh-TW')).toMatch(/[一-鿿]/);
    }
    for (const sp of Object.keys(SPEED_PRESETS) as GameSpeed[]) {
      expect(speedLabel(sp, 'en')).toBe(SPEED_PRESETS[sp].label);
      expect(speedLabel(sp, 'zh-TW')).toBe(SPEED_PRESETS[sp].labelZh);
    }
    for (const k of Object.keys(BOT_SKILLS) as BotSkill[]) {
      expect(botLabel(k, 'en')).toBe(BOT_SKILLS[k].label);
      expect(botLabel(k, 'zh-TW')).toBe(BOT_SKILLS[k].labelZh);
      expect(botDescription(k, en, 'en')).toBe(BOT_SKILLS[k].description);
      expect(botDescription(k, zh, 'zh-TW')).toMatch(/[一-鿿]/);
    }
    expect(botLabel('club', 'en', true)).toBe('Club');
  });

  it('keeps the English preset copy in the locale file in step with the engine', () => {
    for (const p of RULE_PRESETS) expect(en(`settings.presets.${p.id}`)).toBe(p.description);
    for (const k of Object.keys(BOT_SKILLS) as BotSkill[]) expect(en(`common.bots.${k}`)).toBe(BOT_SKILLS[k].description);
  });
});

describe('the rule editor model', () => {
  it('covers every rule field exactly once, numbers within the engine limits, with labels in both languages', () => {
    const keys = RULE_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
    expect([...keys].sort()).toEqual((Object.keys(DEFAULT_RULES) as string[]).sort());
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(22);
    for (const g of RULE_GROUPS) {
      expect(en(`clubs.ruleEditor.groups.${g.id}`)).toBeTruthy();
      expect(zh(`clubs.ruleEditor.groups.${g.id}`)).toBeTruthy();
      for (const f of g.fields) {
        expect(en(`clubs.ruleEditor.fields.${f.key}`)).toBeTruthy();
        expect(zh(`clubs.ruleEditor.fields.${f.key}`)).toMatch(/[一-鿿]/);
        if (f.kind === 'number') expect(RULE_LIMITS[f.key]).toBeDefined();
      }
    }
  });

  it('keeps each change within the limits and sets the clocks with the speed', () => {
    expect(setRule(DEFAULT_RULES, 'basePoints', 99_999).basePoints).toBe(RULE_LIMITS.basePoints[1]);
    expect(setRule(DEFAULT_RULES, 'deadWallSize', -4).deadWallSize).toBe(RULE_LIMITS.deadWallSize[0]);
    expect(setRule(DEFAULT_RULES, 'drawKeepsDealer', false).drawKeepsDealer).toBe(false);
    const turbo = setRule(DEFAULT_RULES, 'speed', 'turbo');
    expect([turbo.speed, turbo.turnSeconds, turbo.timeBankSeconds]).toEqual(['turbo', SPEED_PRESETS.turbo.turnSeconds, SPEED_PRESETS.turbo.timeBankSeconds]);
  });

  it('applies a preset as the baseline, keeps edits made after it, and asks before a preset overwrites edits', () => {
    const big = choosePreset(DEFAULT_RULES, DEFAULT_RULES, 'big');
    expect(big.action).toBe('apply');
    const baseline = (big as { rules: typeof DEFAULT_RULES }).rules;
    expect(matchingPreset(baseline)).toBe('big');
    // An edit after the preset stays; the rules no longer match the preset.
    const edited = setRule(baseline, 'dealerTai', 3);
    expect(edited.basePoints).toBe(baseline.basePoints);
    expect(matchingPreset(edited)).toBeNull();
    expect(sameRules(edited, baseline)).toBe(false);
    // Another preset over those edits asks first; confirming applies it.
    expect(choosePreset(edited, baseline, 'small')).toEqual({ action: 'confirm' });
    expect(choosePreset(edited, baseline, 'small', true)).toEqual({ action: 'apply', rules: rulesFromPreset('small') });
  });
});

describe('嚦咕嚦咕 in the rule editor and summaries', () => {
  it('is a number field in the 天胡 group, labelled in both languages', () => {
    const special = RULE_GROUPS.find((g) => g.id === 'special')!;
    expect(special.fields.map((f) => f.key)).toEqual(['heavenlyTai', 'earthlyTai', 'humanlyTai', 'liguTai']);
    expect(special.fields.find((f) => f.key === 'liguTai')).toEqual({ key: 'liguTai', kind: 'number', step: 1 });
    expect(en('clubs.ruleEditor.fields.liguTai')).toContain('嚦咕嚦咕');
    expect(zh('clubs.ruleEditor.fields.liguTai')).toContain('嚦咕嚦咕');
    expect(setRule(DEFAULT_RULES, 'liguTai', 99).liguTai).toBe(RULE_LIMITS.liguTai[1]);
  });

  it('is off in the defaults and every preset, and absent from their summaries', () => {
    expect(DEFAULT_RULES.liguTai).toBe(0);
    for (const p of RULE_PRESETS) {
      const r = rulesFromPreset(p.id);
      expect(r.liguTai, p.id).toBe(0);
      expect(rulesSummary(r, en, 'en')).not.toContain('嚦咕');
      expect(rulesSummary(r, zh, 'zh-TW')).not.toContain('嚦咕');
    }
  });

  it('reads as a number of 台 in both languages when a table plays it', () => {
    const on = { ...DEFAULT_RULES, liguTai: 8 };
    expect(rulesSummary(on, en, 'en')).toBe(describeRules(on));
    expect(rulesSummary(on, en, 'en')).toContain('嚦咕嚦咕 8 台');
    expect(rulesSummary(on, zh, 'zh-TW')).toContain('嚦咕嚦咕 8 台');
    // Should a caller list it at 0, it reads as off, never 0台.
    expect(ruleExtraLabel({ kind: 'liguTai', value: 0 }, en)).toBe('嚦咕嚦咕 off');
    expect(ruleExtraLabel({ kind: 'liguTai', value: 0 }, zh)).toBe('不計嚦咕嚦咕');
  });
});

describe('一條龍 and 三色同順 in the rule editor and summaries', () => {
  it('are number fields in a group of their own, labelled in both languages, within the engine limits', () => {
    const patterns = RULE_GROUPS.find((g) => g.id === 'patterns')!;
    expect(patterns.fields).toEqual([
      { key: 'straightTai', kind: 'number', step: 1 },
      { key: 'tripleChowTai', kind: 'number', step: 1 },
    ]);
    expect(en('clubs.ruleEditor.groups.patterns')).toBe('一條龍 · 三色同順');
    expect(zh('clubs.ruleEditor.groups.patterns')).toBe('一條龍、三色同順');
    expect(en('clubs.ruleEditor.fields.straightTai')).toContain('一條龍');
    expect(zh('clubs.ruleEditor.fields.straightTai')).toContain('一條龍');
    expect(en('clubs.ruleEditor.fields.tripleChowTai')).toContain('三色同順');
    expect(zh('clubs.ruleEditor.fields.tripleChowTai')).toContain('三色同順');
    expect(setRule(DEFAULT_RULES, 'straightTai', 99).straightTai).toBe(RULE_LIMITS.straightTai[1]);
    expect(setRule(DEFAULT_RULES, 'tripleChowTai', -1).tripleChowTai).toBe(RULE_LIMITS.tripleChowTai[0]);
  });

  it('are off in the defaults and every preset, and absent from their summaries', () => {
    for (const p of RULE_PRESETS) {
      const r = rulesFromPreset(p.id);
      expect([r.straightTai, r.tripleChowTai], p.id).toEqual([0, 0]);
      for (const s of [rulesSummary(r, en, 'en'), rulesSummary(r, zh, 'zh-TW')]) expect(s).not.toMatch(/一條龍|三色同順/);
    }
  });

  it('read as a number of 台 in both languages when a table scores them, and as off at 0', () => {
    const on = { ...DEFAULT_RULES, straightTai: 3, tripleChowTai: 2 };
    expect(rulesSummary(on, en, 'en')).toBe(describeRules(on));
    expect(rulesSummary(on, en, 'en')).toContain('一條龍 3 台 · 三色同順 2 台');
    expect(rulesSummary(on, zh, 'zh-TW')).toContain('一條龍 3 台 · 三色同順 2 台');
    expect(ruleExtraLabel({ kind: 'straightTai', value: 0 }, en)).toBe('一條龍 off');
    expect(ruleExtraLabel({ kind: 'straightTai', value: 0 }, zh)).toBe('不計一條龍');
    expect(ruleExtraLabel({ kind: 'tripleChowTai', value: 0 }, en)).toBe('三色同順 off');
    expect(ruleExtraLabel({ kind: 'tripleChowTai', value: 0 }, zh)).toBe('不計三色同順');
  });
});

describe('rulesSummary lists every non-default rule', () => {
  const house = { ...DEFAULT_RULES, dealerTai: 2, dealerStreakTai: 3, drawKeepsDealer: false, deadWallSize: 8, heavenlyTai: 16, earthlyTai: 8, humanlyTai: 8, startingPoints: 1000 };

  it('in English, exactly as the engine describes it', () => {
    const s = rulesSummary(house, en, 'en');
    expect(s).toBe(describeRules(house));
    for (const part of ['dealer 2 台', '連莊 +3 台 a hand', '流局不連莊', 'dead wall 8', '天胡 16 台', '地胡 8 台', '人胡 8 台', 'start 1000']) expect(s).toContain(part);
  });

  it('in Traditional Chinese', () => {
    const s = rulesSummary(house, zh, 'zh-TW');
    for (const part of ['莊家 2 台', '連莊每次加 3 台', '流局不連莊', '留 8 張', '天胡 16 台', '地胡 8 台', '人胡 8 台', '起始 1000 分']) expect(s).toContain(part);
    expect(s).not.toMatch(/dealer|dead wall|start/);
  });
});
