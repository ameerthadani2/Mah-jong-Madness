/**
 * Two layout cases of the web build, each a hard check (docs/DESIGN.md, Layout rules):
 *
 * - across: the across seat's button (Felt.tsx SeatPress, which opens the discards sheet) takes a press at least 44 px
 *   tall at every reference viewport and at 568x320 and 320x568, at Normal and Extra-large tiles, before and after that
 *   seat has discarded. The web ignores hitSlop, and in landscape a phone draws that seat as its plate alone (37 to
 *   40 px) until it discards.
 * - chow: a claim with three chow options, opened from its 吃 button, puts ‹ (back), Pass and every option in one row
 *   without scrolling it sideways, each whole on screen and at least 44 x 44 px, in English and in Traditional Chinese,
 *   at Normal and Extra-large tiles (ActionBar.tsx TIGHT.chiFit): at 568x320 in the 240 px dock, and at 320x568 in the
 *   296 px portrait strip, where in English the row was 327 px and ‹ was cut at the screen's left edge.
 *
 *   CI=1 npx expo export --platform web --output-dir dist-e2e   (from apps/mobile)
 *   node e2e/layout-cases.cjs dist-e2e [screenshot-dir]
 *
 * Both play seeded hands the way the showcase does (e2e/showcase/lib.cjs: the coach's discards, every claim passed, the
 * bots quick), so each run deals and plays the same hand at every size, in either language and at every tile size. Seed
 * 5 meets three chow options after my eighth discard at both sizes (the runs stop there); CASES=across or CASES=chow
 * runs one case, ACROSS_SIZES=844x390,568x320 (say) measures a subset of the sizes for the across case, and
 * CHOW_SIZES=320x568 for the chow case. Writes <size>-across-before.png and -after.png (the seat's press outlined, with
 * its size), and <size>-<lang>-<tiles>-chow.png.
 * Exits non-zero if a check fails, a case is never reached, or the page throws.
 */
const fs = require('fs');
const path = require('path');
const { serve, launch, SEEDED_DEAL, visible, tap, playHand } = require('./showcase/lib.cjs');

const root = path.resolve(process.argv[2] || 'dist-e2e');
const out = path.resolve(process.argv[3] || 'e2e-shots');
fs.mkdirSync(out, { recursive: true });
const ONLY = (process.env.CASES || 'across,chow').split(',');

const ALL_ACROSS_SIZES = [
  [390, 844],
  [844, 390],
  [667, 375],
  [360, 740],
  [1024, 768],
  [568, 320],
  [320, 568],
];
const wantedSizes = (process.env.ACROSS_SIZES || '').split(',').filter(Boolean);
const ACROSS_SIZES = wantedSizes.length ? ALL_ACROSS_SIZES.filter(([w, h]) => wantedSizes.includes(`${w}x${h}`)) : ALL_ACROSS_SIZES;
/**
 * A seed whose hand meets three chow options at one discard (CHOW_SEED=n tries another: of seeds 1 to 6, only 5 did,
 * found by playing each the same way and reading the 吃 button's spoken name, "Chow: choose which tiles (3 ways)").
 */
const CHOW_SEED = Number(process.env.CHOW_SEED || 5);
/** Where the chow case opens the choices: the short landscape dock, and the portrait strip of the narrowest phone. */
const ALL_CHOW_SIZES = [
  [568, 320],
  [320, 568],
];
const wantedChow = (process.env.CHOW_SIZES || '').split(',').filter(Boolean);
const CHOW_SIZES = wantedChow.length ? ALL_CHOW_SIZES.filter(([w, h]) => wantedChow.includes(`${w}x${h}`)) : ALL_CHOW_SIZES;
/** A deal in which the across seat has not discarded when the table first shows (the run fails if it has). */
const ACROSS_SEED = 7;

class Stop extends Error {}

async function table(browser, port, { w, h, locale = 'en-US', tiles = 1, seed }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale });
  await ctx.addInitScript((tiles) => {
    localStorage.setItem('mjm.profile', JSON.stringify({ userId: '', name: 'Player', avatar: 'lady' }));
    localStorage.setItem('mjm.tapHint', '3');
    localStorage.setItem('mjm.display', JSON.stringify({ tileScale: tiles, textScale: 1 }));
  }, tiles);
  await ctx.addInitScript(SEEDED_DEAL);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForSelector('[data-testid="start-match"]', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate((s) => window.__arm(s), seed);
  await tap(page, await visible(page, '[data-testid="start-match"]'));
  await page.waitForSelector('[data-testid="seat-press-2"]', { timeout: 30000 });
  await page.waitForTimeout(600);
  return { ctx, page, errors };
}

/** The across seat's press (its box, padding and all) and whether it has discarded yet. */
const acrossPress = (page) =>
  page.$eval('[data-testid="seat-press-2"]', (e) => {
    const r = e.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height * 10) / 10, discarded: !!e.querySelector('[data-testid="pond-seat-2"] [data-testid^="tile-"]') };
  });

/** A screenshot with the across seat's press outlined and its size written under it (the outline is taken away after). */
async function outlined(page, file) {
  await page.evaluate(() => {
    const r = document.querySelector('[data-testid="seat-press-2"]').getBoundingClientRect();
    const box = document.createElement('div');
    box.id = 'press-outline';
    Object.assign(box.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, outline: '2px dashed #FF00FF', zIndex: 9999, pointerEvents: 'none' });
    const label = document.createElement('div');
    label.textContent = `press ${Math.round(r.width)} x ${Math.round(r.height * 10) / 10} px`;
    Object.assign(label.style, { position: 'absolute', left: '0', top: '100%', background: '#FF00FF', color: '#fff', font: 'bold 11px sans-serif', padding: '1px 4px' });
    box.appendChild(label);
    document.body.appendChild(box);
  });
  await page.screenshot({ path: file });
  await page.evaluate(() => document.getElementById('press-outline')?.remove());
}

async function acrossCase(browser, port, [w, h], tiles) {
  const name = `${w}x${h}${tiles > 1 ? '-xl' : ''}`;
  const bad = [];
  const { ctx, page, errors } = await table(browser, port, { w, h, tiles, seed: ACROSS_SEED });
  try {
    const before = await acrossPress(page);
    await outlined(page, path.join(out, `${name}-across-before.png`));
    if (before.discarded) bad.push('the across seat had discarded before the first look');
    if (before.h < 43.5) bad.push(`before it discards, the across seat is a ${before.w}x${Math.round(before.h)} px press, under 44`);
    let after = null;
    await playHand(page, {
      limitMs: 120000,
      on: async () => {
        const now = await acrossPress(page);
        if (now.discarded) {
          after = now;
          throw new Stop();
        }
      },
    }).catch((e) => {
      if (!(e instanceof Stop)) throw e;
    });
    if (!after) bad.push('the across seat never discarded');
    else {
      await page.waitForTimeout(500);
      after = await acrossPress(page);
      await outlined(page, path.join(out, `${name}-across-after.png`));
      if (after.h < 43.5) bad.push(`after it discards, the across seat is a ${after.w}x${Math.round(after.h)} px press, under 44`);
    }
    return { case: 'across', size: name, before, after, fails: bad, errors };
  } finally {
    await ctx.close();
  }
}

/**
 * The 吃 choices row in the landscape dock or the portrait strip: whether the dock scrolls, and each button's box against
 * the dock's or the strip's (inside its padding), and the screen's.
 */
const chowRow = (page) =>
  page.evaluate(() => {
    const dock = document.querySelector('[data-testid="action-dock"]') || document.querySelector('[data-testid="action-strip"]');
    const row = document.querySelector('[data-testid="chi-choices"]');
    if (!dock || !row) return null;
    const scroller = [...dock.querySelectorAll('div')].find((d) => /auto|scroll/.test(getComputedStyle(d).overflowX));
    const box = (scroller || dock).getBoundingClientRect();
    const cs = getComputedStyle(dock);
    const strip = !scroller && dock.dataset.testid === 'action-strip';
    const db = strip ? { left: box.left + parseFloat(cs.paddingLeft), right: box.right - parseFloat(cs.paddingRight), top: box.top, bottom: box.bottom, width: box.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) } : box;
    const buttons = [...row.querySelectorAll('[role="button"]')].map((b) => {
      const r = b.getBoundingClientRect();
      return { name: b.getAttribute('aria-label'), left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
    });
    return { where: strip ? 'strip' : 'dock', dockW: Math.round(db.width), screenW: innerWidth, scrolls: !!scroller && scroller.scrollWidth > scroller.clientWidth + 1, dock: { left: db.left, right: db.right, top: db.top, bottom: db.bottom }, buttons };
  });

async function chowCase(browser, port, [w, h], locale, tiles) {
  const name = `${w}x${h}-${locale === 'zh-TW' ? 'zh' : 'en'}-${tiles > 1 ? 'xl' : 'normal'}`;
  const bad = [];
  const { ctx, page, errors } = await table(browser, port, { w, h, locale, tiles, seed: CHOW_SEED });
  let seen = null;
  try {
    await playHand(page, {
      limitMs: 180000,
      on: async (ev) => {
        if (ev !== 'claim') return;
        const label = await page.$eval('[data-testid="claim-chi-open"]', (e) => e.getAttribute('aria-label')).catch(() => null);
        const n = label ? Number((/(\d)/.exec(label) || [])[1]) : 0;
        if (n !== 3) return;
        await tap(page, await visible(page, '[data-testid="claim-chi-open"]'));
        // The row is measured and drawn tighter a step at a time (ActionBar TIGHT): give it time to settle.
        await page.waitForTimeout(1200);
        seen = await chowRow(page);
        await page.screenshot({ path: path.join(out, `${name}-chow.png`) });
        throw new Stop();
      },
    }).catch((e) => {
      if (!(e instanceof Stop)) throw e;
    });
    if (!seen) bad.push('no claim with three chow options came up (or its choices did not open)');
    else {
      if (seen.scrolls) bad.push(`the ${seen.dockW} px dock scrolls sideways`);
      if (seen.buttons.length !== 5) bad.push(`the row has ${seen.buttons.length} buttons, not ‹, Pass and three options`);
      for (const b of seen.buttons) {
        if (b.w < 43.5 || b.h < 43.5) bad.push(`"${b.name}" is a ${Math.round(b.w)}x${Math.round(b.h)} px press, under 44`);
        if (b.left < seen.dock.left - 1 || b.right > seen.dock.right + 1) bad.push(`"${b.name}" is not whole in the ${seen.where}`);
        if (b.left < -0.5 || b.right > seen.screenW + 0.5) bad.push(`"${b.name}" is not whole on screen`);
      }
    }
    const row = seen && seen.buttons.length ? Math.round(Math.max(...seen.buttons.map((b) => b.right)) - Math.min(...seen.buttons.map((b) => b.left))) : undefined;
    return { case: 'chow', size: name, where: seen?.where, dockW: seen?.dockW, rowW: row, buttons: seen?.buttons.map((b) => `${Math.round(b.left)}..${Math.round(b.right)} ${Math.round(b.w)}x${Math.round(b.h)}`), fails: bad, errors };
  } finally {
    await ctx.close();
  }
}

(async () => {
  const server = await serve(root, 0);
  const port = server.address().port;
  const browser = await launch();
  const results = [];
  if (ONLY.includes('across')) for (const size of ACROSS_SIZES) for (const tiles of [1, 1.5]) results.push(await acrossCase(browser, port, size, tiles));
  if (ONLY.includes('chow')) for (const size of CHOW_SIZES) for (const locale of ['en-US', 'zh-TW']) for (const tiles of [1, 1.5]) results.push(await chowCase(browser, port, size, locale, tiles));
  for (const r of results) console.log(JSON.stringify(r));
  await browser.close();
  server.close();
  const failed = results.filter((r) => r.fails.length || r.errors.length);
  if (failed.length) console.error(`FAIL: ${failed.map((r) => `${r.case} ${r.size}: ${[...r.fails, ...r.errors].join('; ')}`).join('\n')}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error('LAYOUT CASES FAIL', e.message);
  process.exit(1);
});
