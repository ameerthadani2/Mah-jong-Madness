import { describe, expect, it } from 'vitest';
import { applyAction, chooseAction, engineReasonTranslations, kindFromCode, kindOf, matchSnapshot, newGame, reviewHand, type Action, type ReviewedMove } from '@mjm/engine';
import { I18n } from 'i18n-js';
import { en as enLocale, zhTW } from '../i18n/locales';
import { reviewAction, reviewReasonParams, tileNames } from './reviewText';

/** The app's translator with the engine's reason templates under 'engine.', as src/i18n builds it. */
function appT(locale: 'en' | 'zh-TW') {
  const i18n = new I18n({ en: { ...enLocale, engine: engineReasonTranslations('en') }, 'zh-TW': { ...zhTW, engine: engineReasonTranslations('zh-TW') } });
  i18n.enableFallback = false;
  i18n.missingBehavior = 'error';
  i18n.locale = locale;
  return (key: string, params?: Record<string, unknown>) => i18n.t(key, params);
}

const HAN = /[\u4E00-\u9FFF]/;
const tileOf = (code: string) => (kindFromCode(code) * 4) as Parameters<typeof kindOf>[0];

describe('hand review text', () => {
  // The params the engine sends with a discard reason (packages/engine/src/review.ts): codes, and Chinese names.
  const params = { actual: '2s', best: 'S', actualName: '二條', bestName: '南', shantenActual: 6, shantenBest: 5, acceptanceActual: 10, acceptanceBest: 20 };

  it('names the tiles of a reason in English for a player reading English', () => {
    const t = appT('en');
    const text = t('engine.review.discard.worseShanten', reviewReasonParams('review.discard.worseShanten', params, 'en', t));
    expect(text).toBe('2 Bamboo leaves you 6 from ready; South Wind would leave you 5.');
    expect(text).not.toMatch(HAN);
  });

  it('keeps the Chinese names in Traditional Chinese', () => {
    const t = appT('zh-TW');
    const text = t('engine.review.discard.worseShanten', reviewReasonParams('review.discard.worseShanten', params, 'zh-TW', t));
    expect(text).toContain('二條');
    expect(text).toContain('南');
  });

  it('names what the coach would do instead of a kong', () => {
    const en = appT('en');
    expect(reviewReasonParams('review.turn.kongNotBest', { best: '5m' }, 'en', en).best).toBe('Discard 5 Character');
    expect(reviewReasonParams('review.turn.kongNotBest', { best: 'hu' }, 'en', en).best).toBe('Win');
    const zh = appT('zh-TW');
    expect(reviewReasonParams('review.turn.kongNotBest', { best: '5m' }, 'zh-TW', zh).best).toContain('五萬');
  });

  it('names the efficient tile beside the coach\'s own, and the honour of a value pong, in English', () => {
    const t = appT('en');
    const trade = { actual: '1p', best: '1p', eff: '5s', actualName: '一筒', bestName: '一筒', effName: '五條' };
    const text = t('engine.review.discard.coachSafer', reviewReasonParams('review.discard.coachSafer', trade, 'en', t));
    expect(text).toBe('Discarding 1 Dot was the coach’s choice: 5 Bamboo keeps more tiles that improve your hand, but 1 Dot is less likely to give another player a win.');
    const pong = { tile: 'C', honour: '中', tai: 1, claimName: 'pong', claimZh: '碰', shantenBefore: 2, shantenAfter: 2 };
    const line = t('engine.review.call.valuePong', reviewReasonParams('review.call.valuePong', pong, 'en', t));
    expect(line).toContain('A pong of Red Dragon that leaves you as close to ready, for its 1 台');
    expect(line.replaceAll('台', '')).not.toMatch(HAN);
    const zh = appT('zh-TW');
    expect(zh('engine.review.call.valuePong', reviewReasonParams('review.call.valuePong', pong, 'zh-TW', zh))).toContain('碰中');
  });

  it('names the safest tile of a fold that was not to it in English', () => {
    // The params of review.discard.foldNotSafest as the engine sends them: codes, and Chinese names.
    const fold = { actual: '8s', best: '3m', safest: '9s', actualName: '八條', bestName: '三萬', safestName: '九條', safestRisk: '0.0', actualRisk: '1.4', shantenActual: 3, shantenBest: 2 };
    const t = appT('en');
    const text = t('engine.review.discard.foldNotSafest', reviewReasonParams('review.discard.foldNotSafest', fold, 'en', t));
    expect(text).toBe(
      '8 Bamboo gives up a step towards ready to play safe, but 9 Bamboo was safer still (0.0% against 1.4% by the coach’s read): a fold works down from the safest tile. 8 Bamboo leaves you 3 from ready; 3 Character would leave you 2.',
    );
    expect(text).not.toMatch(HAN);
    const zh = appT('zh-TW');
    expect(zh('engine.review.discard.foldNotSafest', reviewReasonParams('review.discard.foldNotSafest', fold, 'zh-TW', zh))).toContain('但 九條 更安全');
  });

  it('names both tiles of a wider ready wait as good as the coach’s in English', () => {
    // The params of review.discard.asGoodWider as the engine sends them (step 19 of v5k-172, seat 2).
    const wider = { actual: 'B', best: '7m', actualName: '白', bestName: '七萬' };
    const t = appT('en');
    const text = t('engine.review.discard.asGoodWider', reviewReasonParams('review.discard.asGoodWider', wider, 'en', t));
    expect(text).toBe(
      'Discarding White Dragon was as good as the coach’s 7 Character: your hand stays ready with more winning tiles, and White Dragon is about as safe. The coach puts its own tile first, but by its count the difference is small.',
    );
    expect(text).not.toMatch(HAN);
  });

  it('labels the neutral verdict in both languages', () => {
    expect(appT('en')('review.grade.choice')).toBe('Your call');
    expect(appT('zh-TW')('review.grade.choice')).toBe('由你判斷');
  });

  it('leaves params without tiles alone', () => {
    const t = appT('en');
    expect(reviewReasonParams('review.call.worseShanten', { shantenBest: 1, shantenActual: 2 }, 'en', t)).toEqual({ shantenBest: 1, shantenActual: 2 });
  });

  it('describes each move with tile names in the reader\'s language', () => {
    const en = appT('en');
    const say = (a: ReviewedMove['actual'] | null, locale: 'en' | 'zh-TW', t = en) => {
      const m = reviewAction(a, locale);
      return t(m.key, m.params);
    };
    const discard = { type: 'discard', tile: tileOf('S') } as Action;
    expect(say(discard, 'en')).toBe('Discard South Wind');
    expect(say(discard, 'zh-TW', appT('zh-TW'))).toContain('南');
    const chi = { type: 'chi', tiles: [tileOf('4p'), tileOf('6p')] } as Action;
    expect(say(chi, 'en')).toBe('Chow 4 Dot, 6 Dot');
    expect(say(chi, 'en')).not.toMatch(HAN);
    expect(say(null, 'en')).toBe('—');
    expect(tileNames([kindFromCode('4p'), kindFromCode('6p')], 'zh-TW')).toBe('四筒、六筒');
  });

  it('a whole reviewed hand reads without a Chinese tile name in English', () => {
    // Bots play three hands to the end; seat 0's review must name every tile in English, in reasons and in moves.
    const t = appT('en');
    let lines = 0;
    for (const seed of ['review-text-1', 'review-text-2', 'review-text-3']) {
      const start = newGame(seed);
      let s = start;
      let guard = 0;
      while (s.phase !== 'ended' && guard++ < 3000) {
        for (let seat = 0; seat < 4; seat++) {
          const a = chooseAction(s, seat, { seed: `r${seat}` });
          if (a) {
            s = applyAction(s, seat, a);
            break;
          }
        }
      }
      for (const move of reviewHand(matchSnapshot(start), start.seed, start.rules, s.actionLog, 0).moves) {
        const line = t(`engine.${move.reasonKey}`, reviewReasonParams(move.reasonKey, move.reasonParams, 'en', t));
        // 門清 is a rule term the English copy keeps; tile names are not.
        expect(line.replace(/門清/g, ''), `${move.reasonKey}: ${line}`).not.toMatch(HAN);
        for (const a of [move.actual, move.best]) {
          const m = reviewAction(a, 'en');
          expect(t(m.key, m.params)).not.toMatch(HAN);
        }
        lines++;
      }
    }
    expect(lines).toBeGreaterThan(20);
  });
});
