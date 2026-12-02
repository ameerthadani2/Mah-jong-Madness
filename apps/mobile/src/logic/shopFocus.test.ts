import { describe, expect, it } from 'vitest';
import { en, zhTW } from '../i18n/locales';
import { SUBSCRIPTIONS, productText } from '../monetisation/catalog';
import { plansInOrder, shopTabFor } from './shopFocus';
import { translator } from './translator.fixture';

describe('arriving at the Shop for a plan', () => {
  it('opens on the Plans tab, and on Diamonds when nothing sent the player', () => {
    expect(shopTabFor('gold')).toBe('coach');
    expect(shopTabFor('fourwinds')).toBe('coach');
    expect(shopTabFor(undefined)).toBe('diamonds');
  });

  it('puts the plan the player was told about first', () => {
    expect(plansInOrder(SUBSCRIPTIONS, 'fourwinds').map((p) => p.id)).toEqual(['fourwinds.month', 'fourwinds.year', 'coach.gold.month', 'coach.gold.year']);
    expect(plansInOrder(SUBSCRIPTIONS, 'gold').map((p) => p.id)).toEqual(SUBSCRIPTIONS.map((p) => p.id));
    expect(plansInOrder(SUBSCRIPTIONS, undefined)).toEqual(SUBSCRIPTIONS);
  });

  // Puzzle Rush's "See Coach plans" opening the Shop on Coach Gold is rendered in src/screens/Puzzles.render.test.tsx.
  // The used hand review's "See plans" opening the Shop on The Four Winds Club is rendered in src/screens/Review.render.test.tsx.
  // The plan cards above their explanation, scrolled into view, are rendered in src/screens/Shop.render.test.tsx.

  it('the Rush limit names the plan as the Shop does, in both languages', () => {
    const t = translator('en');
    expect(t('shop.rushUsed', { plan: t('shop.tiers.gold') })).toBe('Free accounts get one Puzzle Rush a day. Coach Gold makes it unlimited.');
    const z = translator('zh-TW');
    expect(z('shop.rushUsed', { plan: z('shop.tiers.gold') })).toContain(zhTW.shop.tiers.gold);
    expect(zhTW.shop.products.coach_gold_month.title).toBe(zhTW.shop.tiers.gold);
    // Puzzle Rush saying it, in both languages, once the free run is used is rendered in src/screens/Puzzles.render.test.tsx.
  });
});

describe('a yearly plan', () => {
  it('is described as billed once a year and renewing until cancelled, never as a single payment', () => {
    for (const p of SUBSCRIPTIONS.filter((s) => s.period === 'year')) {
      expect(p.description, p.id).toMatch(/billed once a year\. Renews every year until cancelled\./);
      expect(productText(p, translator('en')).description, p.id).toBe(p.description);
      const zh = productText(p, translator('zh-TW')).description;
      expect(zh, p.id).toMatch(/每年扣款一次，取消前每年自動續訂/);
      expect(zh, p.id).not.toMatch(/一次付清/);
    }
    expect(JSON.stringify(en.shop)).not.toMatch(/billed once\./);
  });

  // A plan card showing its terms whole, with no line limit, is rendered in src/screens/Shop.render.test.tsx.
});
