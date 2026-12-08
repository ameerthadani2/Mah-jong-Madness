/**
 * The store listings (docs/store/listing/*.md) against the stores' limits and our own rules:
 * the title and subtitle fit, keywords fit, no third-party trademarks, the fairness line says
 * only what the app does, and every subscription and what it unlocks is disclosed (2.3.2).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { BOT_SKILLS } from '@mjm/engine';
import { SUBSCRIPTIONS } from './catalog';

const dir = join(__dirname, '..', '..', '..', '..', 'docs', 'store', 'listing');
const read = (lang: string) => readFileSync(join(dir, `${lang}.md`), 'utf8');

/** The text under a `## <heading>` (up to the next heading). */
function section(doc: string, heading: string): string {
  const start = doc.indexOf(`## ${heading}`);
  if (start < 0) return '';
  const body = doc.slice(doc.indexOf('\n', start) + 1);
  const end = body.indexOf('\n## ');
  return (end < 0 ? body : body.slice(0, end)).trim();
}

describe('store listings', () => {
  for (const [lang, h] of [
    ['en', { name: 'Name', subtitle: 'Subtitle (App Store)', short: 'Short description (Play)', promo: 'Promotional text', keywords: 'Keywords (App Store)', description: 'Description' }],
    ['zh-TW', { name: '名稱', subtitle: '副標題（App Store）', short: '簡短說明（Play）', promo: '宣傳文字', keywords: '關鍵字', description: '說明' }],
  ] as const) {
    it(`${lang}: fits the store limits`, () => {
      const doc = read(lang);
      const len = (s: string) => [...s].length;
      expect(len(section(doc, h.name))).toBeGreaterThan(0);
      expect(len(section(doc, h.name))).toBeLessThanOrEqual(30);
      expect(len(section(doc, h.subtitle))).toBeLessThanOrEqual(30);
      expect(len(section(doc, h.short))).toBeLessThanOrEqual(80);
      expect(len(section(doc, h.promo))).toBeLessThanOrEqual(170);
      const keywords = section(doc, h.keywords);
      expect(len(keywords)).toBeLessThanOrEqual(100);
      expect(keywords).not.toMatch(/, /);
      expect(len(section(doc, h.description))).toBeLessThanOrEqual(4000);
    });

    it(`${lang}: no third-party trademarks, and a fairness line that claims only what the app does`, () => {
      // The copy itself, from the first heading on (the preamble above it states the rules).
      const raw = read(lang);
      const doc = raw.slice(raw.indexOf('\n## ')).toLowerCase();
      expect(doc).not.toMatch(/chess\.com|pokerbros|明星三缺一|神來也/);
      expect(doc).not.toMatch(/cannot be rigged|can't be rigged|not even the server|nobody.*can fix|無法作弊|包括伺服器|沒有人.*動手腳/);
    });
  }

  it('discloses each subscription and what it unlocks, and the auto-renewal terms', () => {
    const en = section(read('en'), 'Description');
    expect(en).toContain('Coach Gold');
    expect(en).toContain('The Four Winds Club');
    expect(en).toMatch(/Pro bots and unlimited Puzzle Rush/);
    expect(en).toMatch(/unlimited hand reviews, and creating and running your own clubs/);
    expect(en).toMatch(/renew automatically/);
    const zh = section(read('zh-TW'), '說明');
    expect(zh).toContain('黃金教練');
    expect(zh).toContain('四風俱樂部');
    expect(zh).toMatch(/自動續訂/);
    for (const p of SUBSCRIPTIONS) expect(read('en'), p.id).toContain(`\`${p.storeId}\``);
  });

  it('names the puzzle leaderboards in the description and in What’s new, within the release-notes limit', () => {
    expect(section(read('en'), 'Description')).toMatch(/leaderboards/);
    expect(section(read('zh-TW'), '說明')).toContain('排行榜');
    const notes = { en: section(read('en'), 'What\'s new (first release)'), zh: section(read('zh-TW'), '新功能（首次發布）') };
    expect(notes.en).toMatch(/leaderboards/);
    expect(notes.zh).toContain('排行榜');
    // Google Play's release notes are the shorter field (500 characters).
    for (const n of Object.values(notes)) expect([...n].length).toBeLessThanOrEqual(500);
  });

  it('says of the Pro bots only what was measured: every paired run over Club together and the deal-in figures, never a superlative', () => {
    // Pro's edge over Club is every fresh paired run on the final decisions, pooled by hands (docs/ARCHITECTURE.md):
    // holdout-r9-a/b/c, holdout-r10-a/b and behaviour-r1, 8,000 hands each, +6.68 points a hand, standard error 0.91,
    // 95% interval +4.90 to +8.45. The deal-in figures come from `npm run sim -- --behaviour 8000 --seed behaviour-r1`
    // (two or more tiles from ready: 1.48% of hands against Club's 2.69%).
    const en = section(read('en'), 'Description');
    expect(en).toMatch(/a pro that weighs every discard in points, speed against the risk of dealing in/);
    expect(en).toMatch(/Over six test runs of 8,000 paired hands each, 48,000 in all, the pro scored 6\.7 points a hand more than the club player \(95% interval 4\.9 to 8\.5\)/);
    expect(en).not.toMatch(/folds far more|strongest|expert|best|beats/i);
    const zh = section(read('zh-TW'), '說明');
    expect(zh).toMatch(/在六次各 8,000 局、共 48,000 局的配對測試中，高手每局平均比牌友多得 6\.7 分（95% 信賴區間：4\.9 到 8\.5 分）/);
    expect(zh).not.toMatch(/更常棄胡防守|最強|更強/);
    // The bot descriptions in Settings and the lobby, in both languages, and the engine's own, give the same figures.
    const locales = join(__dirname, '..', 'i18n', 'locales');
    const figures = {
      en: ['1.5% of hands against Club’s 2.7% (8,000 paired hands)', 'six test runs of 8,000 paired hands each, 48,000 in all', '6.7 points a hand more than Club (95% interval 4.9 to 8.5)'],
      'zh-TW': ['放槍率約 1.5%，牌友則是 2.7%（8,000 局配對測試）', '六次各 8,000 局、共 48,000 局的配對測試', '每局平均比牌友多得 6.7 分（95% 信賴區間：4.9 到 8.5 分）'],
    };
    for (const lang of ['en', 'zh-TW'] as const) {
      const common = JSON.parse(readFileSync(join(locales, lang, 'common.json'), 'utf8')) as { bots: { pro: string } };
      const settings = JSON.parse(readFileSync(join(locales, lang, 'settings.json'), 'utf8')) as { botAbout: { pro: string } };
      for (const text of [common.bots.pro, settings.botAbout.pro]) {
        for (const f of figures[lang]) expect(text, lang).toContain(f);
        // The old claims: a fold Pro no longer makes, and the unconfirmed 35,000-hand figure.
        expect(text, lang).not.toMatch(/folds far|35,000|24,000|scored 8\.5|多得 8\.5|棄胡防守|四次測量|牌局/);
      }
    }
    for (const f of figures.en) expect(BOT_SKILLS.pro.description).toContain(f);
  });

  it('the title is Mahjong Mania: Taiwan 16 and the Chinese name is 麻將狂熱', () => {
    expect(section(read('en'), 'Name')).toBe('Mahjong Mania: Taiwan 16');
    expect(section(read('zh-TW'), '名稱')).toContain('麻將狂熱');
  });
});
