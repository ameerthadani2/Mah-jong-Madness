/**
 * Colour-vision audit of the tile faces: serves a web export, opens the tile gallery (#tiles, screens/TileGallery.tsx)
 * at one CSS pixel to the device pixel, on every table look in turn (#tiles&theme=<id>), and runs every tile through the
 * standard colour-vision-deficiency simulations (Machado, Oliveira and Fernandes 2009 at full severity, for protanopia,
 * deuteranopia and tritanopia, and greyscale by luminance), then measures how far apart every two tiles of one size
 * still are, at every size the gallery draws (12 to 50 px).
 *
 *   CI=1 npx expo export --platform web --output-dir dist-e2e   (from apps/mobile)
 *   node e2e/colour-audit.cjs dist-e2e [out-dir] [marks]          (marks: 0, the default, or 1 to judge the marks too)
 *
 * THEMES=classic,jade (say) audits a subset of the looks.
 *
 * Two tiles are told apart by colour alone at a size, with the marks off, when in a simulation they are closer than the
 * closest two tiles of one suit are in full colour (the floor: two tiles the eye tells apart by shape alone; each the
 * mean ΔE over the tile), while in full colour they are at least a quarter further apart than the floor. With `marks`
 * 1 the gallery is drawn again with the marks on, and each such pair must be told apart by its marks there: both tiles
 * carry one, and in that simulation they differ inside the mark's box at least as much, pixel for pixel, as the closest
 * two tiles of one suit differ over the whole tile (the floor again). Each look and size is judged on its own.
 *
 * Writes report.json and report.txt (per look and size: the floor, the pairs colour alone tells apart and, with marks
 * 1, how far apart their marks are; and the colours with a meaning of their own, the rings and claim buttons among
 * them, as each simulation sees them). For the first look it also writes each simulation of the page as
 * gallery-<sim>.png, and side-by-side sheets of the 20 and 12 px tiles, the turned tiles, the rings and the table looks
 * (with the marks on, for marks 1). Exits non-zero when, with marks 1, two tiles of any size on any look are told apart
 * by colour alone and not by their marks, or when the page throws.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { chromium } = require('playwright');

const root = path.resolve(process.argv[2] || 'dist-e2e');
const out = path.resolve(process.argv[3] || 'colour-audit');
const marks = process.argv[4] === '1';
fs.mkdirSync(out, { recursive: true });

const types = { '.html': 'text/html', '.js': 'application/javascript', '.ttf': 'font/ttf', '.json': 'application/json', '.png': 'image/png', '.wav': 'audio/wav' };
const server = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(root, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

/** Machado et al. 2009, severity 1, applied to linear RGB. */
const MACHADO = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
const SIMS = ['normal', 'protanopia', 'deuteranopia', 'tritanopia', 'greyscale'];

const toLin = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v) => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
};
/** One sRGB colour as a simulation sees it (sRGB out). */
function simulate([r, g, b], sim) {
  if (sim === 'normal') return [r, g, b];
  const lin = [toLin(r), toLin(g), toLin(b)];
  if (sim === 'greyscale') {
    const y = toSrgb(0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]);
    return [y, y, y];
  }
  const m = MACHADO[sim];
  return m.map((row) => toSrgb(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]));
}
/** CIE Lab (D65) of an sRGB colour. */
function lab([r, g, b]) {
  const [R, G, B] = [toLin(r), toLin(g), toLin(b)];
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** A whole PNG through one simulation. */
function simulatePng(png, sim) {
  const outPng = new PNG({ width: png.width, height: png.height });
  const cache = new Map();
  for (let i = 0; i < png.data.length; i += 4) {
    const key = (png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2];
    let s = cache.get(key);
    if (!s) cache.set(key, (s = simulate([png.data[i], png.data[i + 1], png.data[i + 2]], sim)));
    outPng.data[i] = s[0];
    outPng.data[i + 1] = s[1];
    outPng.data[i + 2] = s[2];
    outPng.data[i + 3] = 255;
  }
  return outPng;
}

const meanDelta = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += deltaE(a[i], b[i]);
  return s / a.length;
};

const CODES = [...'123456789'].map((r) => `${r}m`).concat([...'123456789'].map((r) => `${r}p`), [...'123456789'].map((r) => `${r}s`), ['E', 'S', 'W', 'N', 'C', 'F', 'B'], [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `f${i}`));
const NAMES = { C: 'Red Dragon 中', F: 'Green Dragon 發', B: 'White Dragon 白', f1: 'Plum 梅', f2: 'Orchid 蘭', f3: 'Bamboo 竹', f4: 'Chrysanthemum 菊', f5: 'Spring 春', f6: 'Summer 夏', f7: 'Autumn 秋', f8: 'Winter 冬' };
const name = (c) => NAMES[c] || c;
const suitOf = (c) => (/^\d[mps]$/.test(c) ? c[1] : null);

/** One look of the gallery: its screenshot and the box of every tile, ring and mark. */
async function capture(page, port, theme, on) {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto(`http://localhost:${port}/#tiles${on ? '&marks=1' : ''}&theme=${theme}`);
  await page.reload();
  await page.waitForSelector('[data-testid="cell-50-f8"]', { timeout: 30000 });
  // The gallery scrolls inside its own box: a window as tall as all of it shows every tile in one screenshot.
  const tall = await page.$eval('[data-testid="tile-gallery"]', (e) => e.scrollHeight);
  await page.setViewportSize({ width: 1100, height: tall + 20 });
  await page.waitForTimeout(1200);
  const boxes = await page.$$eval('[data-testid^="cell-"] [data-testid^="tile-"]', (els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      const mark = e.querySelector('[data-testid^="mark-"]');
      const m = mark && mark.getBoundingClientRect();
      return {
        id: e.parentElement.dataset.testid,
        x: Math.round(r.x + scrollX),
        y: Math.round(r.y + scrollY),
        w: Math.round(r.width),
        h: Math.round(r.height),
        // The mark's box, from the tile's top left.
        mark: m && { x: Math.floor(m.left - r.left), y: Math.floor(m.top - r.top), r: Math.ceil(m.right - r.left), b: Math.ceil(m.bottom - r.top) },
      };
    }),
  );
  const sizes = await page.$$eval('[data-testid^="gallery-size-"]', (els) => els.map((e) => Number(e.dataset.testid.slice('gallery-size-'.length))));
  const shot = PNG.sync.read(await page.screenshot({ fullPage: true }));
  return { boxes, sizes, shot };
}

/** Lab pixels of a box of a PNG as a simulation sees it (each colour simulated once). */
function simCrop(png, box, sim, cache) {
  const px = [];
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * png.width + x) * 4;
      const key = (png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2];
      let v = cache.get(key);
      if (!v) cache.set(key, (v = lab(simulate([png.data[i], png.data[i + 1], png.data[i + 2]], sim))));
      px.push(v);
    }
  return px;
}

/** A sub-box of a crop `cw` wide: its pixels. */
function sub(px, cw, box) {
  const out = [];
  for (let y = box.y; y < box.b; y++) for (let x = box.x; x < box.r; x++) out.push(px[y * cw + x]);
  return out;
}

/** The side-by-side sheets of one look: each simulation under the other, magnified. */
function sheets(shot, sims, sections) {
  for (const [label, box, zoom] of sections) {
    const sheet = new PNG({ width: box.w * zoom, height: (box.h + 4) * SIMS.length * zoom });
    SIMS.forEach((s, k) => {
      const src = sims[s];
      for (let y = 0; y < box.h; y++)
        for (let x = 0; x < box.w; x++) {
          const i = ((box.y + y) * src.width + box.x + x) * 4;
          for (let dy = 0; dy < zoom; dy++)
            for (let dx = 0; dx < zoom; dx++) {
              const o = (((k * (box.h + 4) + y) * zoom + dy) * sheet.width + x * zoom + dx) * 4;
              sheet.data[o] = src.data[i];
              sheet.data[o + 1] = src.data[i + 1];
              sheet.data[o + 2] = src.data[i + 2];
              sheet.data[o + 3] = 255;
            }
        }
    });
    fs.writeFileSync(path.join(out, `${label}-${SIMS.join('-')}.png`), PNG.sync.write(sheet));
  }
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/#tiles`);
  await page.waitForSelector('[data-testid="cell-50-f8"]', { timeout: 30000 });
  const allThemes = await page.$$eval('[data-testid^="look-"]', (els) => els.map((e) => e.dataset.testid.slice('look-'.length)));
  const wanted = (process.env.THEMES || '').split(',').filter(Boolean);
  const themes = wanted.length ? allThemes.filter((t) => wanted.includes(t)) : allThemes;

  const report = { marks, looks: {}, colours: {}, errors };
  const lines = [`Colour-vision audit of the tile faces, ${marks ? 'with the marks judged' : 'marks off'}, ${themes.length} table looks (${new Date().toISOString().slice(0, 10)})`, ''];
  const left = [];
  for (const [n, theme] of themes.entries()) {
    const off = await capture(page, port, theme, false);
    const on = marks ? await capture(page, port, theme, true) : null;
    if (n === 0) {
      // The pictures, for the first look (with the marks on, for marks 1): each simulation of the page, and the sheets.
      const shot = (on || off).shot;
      const sims = Object.fromEntries(SIMS.map((s) => [s, s === 'normal' ? shot : simulatePng(shot, s)]));
      for (const s of SIMS) fs.writeFileSync(path.join(out, `gallery-${s}.png`), PNG.sync.write(sims[s]));
      const sections = [];
      for (const [label, sel, zoom] of [['tiles-20', '[data-testid^="cell-20-"]', 3], ['tiles-12', '[data-testid^="cell-12-"]', 4], ['turned', '[data-testid^="turned-"]', 2], ['rings', '[data-testid^="ring-"]', 2], ['looks', '[data-testid^="look-"]', 1]]) {
        const box = await page.$$eval(sel, (els) => {
          const rs = els.map((e) => e.getBoundingClientRect());
          const x = Math.min(...rs.map((r) => r.left)) - 6;
          const y = Math.min(...rs.map((r) => r.top)) - 6;
          return { x: Math.max(0, Math.round(x + scrollX)), y: Math.max(0, Math.round(y + scrollY)), w: Math.round(Math.max(...rs.map((r) => r.right)) - x + 6), h: Math.round(Math.max(...rs.map((r) => r.bottom)) - y + 6) };
        });
        sections.push([label, box, zoom]);
      }
      sheets(shot, sims, sections);
    }
    const caches = Object.fromEntries(SIMS.map((s) => [s, new Map()]));
    report.looks[theme] = {};
    lines.push(`== ${theme}`);
    for (const w of off.sizes) {
      const cellsOf = (c) => Object.fromEntries(c.boxes.filter((b) => b.id.startsWith(`cell-${w}-`)).map((b) => [b.id.slice(`cell-${w}-`.length), b]));
      const cell = cellsOf(off);
      const { w: cw, h: ch } = cell.f1;
      const cropsOf = (shot, cells) => Object.fromEntries(SIMS.map((s) => [s, Object.fromEntries(CODES.map((c) => [c, simCrop(shot, { ...cells[c], w: cw, h: ch }, s, caches[s])]))]));
      const crops = cropsOf(off.shot, cell);
      const pairs = [];
      for (let i = 0; i < CODES.length; i++)
        for (let j = i + 1; j < CODES.length; j++) {
          const [a, b] = [CODES[i], CODES[j]];
          pairs.push({ a, b, d: Object.fromEntries(SIMS.map((s) => [s, meanDelta(crops[s][a], crops[s][b])])) });
        }
      // The closest two tiles of one suit in full colour: the eye tells them apart by shape, so that is the floor.
      const floorPair = pairs.filter((p) => suitOf(p.a) && suitOf(p.a) === suitOf(p.b)).sort((x, y) => x.d.normal - y.d.normal)[0];
      const floor = floorPair.d.normal;
      const flagged = {};
      for (const s of SIMS.slice(1))
        flagged[s] = pairs
          .filter((p) => p.d[s] < floor && p.d.normal >= 1.25 * floor)
          .sort((x, y) => x.d[s] - y.d[s])
          .map((p) => ({ a: p.a, b: p.b, pair: `${name(p.a)} / ${name(p.b)}`, normal: +p.d.normal.toFixed(1), sim: +p.d[s].toFixed(1) }));
      const all = Object.values(flagged).flat();
      const head = `${w} px: floor ${floor.toFixed(2)} (${name(floorPair.a)} / ${name(floorPair.b)})`;
      const kinds = [...new Set(all.flatMap((p) => [name(p.a), name(p.b)]))];
      lines.push(`  ${head}; told apart by colour alone: ${all.length ? `${all.length} pairs, of ${kinds.join(', ')}` : 'none'}`);
      for (const s of SIMS.slice(1)) if (flagged[s].length) lines.push(`    ${s}: ${flagged[s].map((p) => `${p.pair} (${p.normal} → ${p.sim})`).join('; ')}`);
      const entry = { floor: +floor.toFixed(2), floorPair: `${name(floorPair.a)} / ${name(floorPair.b)}`, flagged };
      if (on) {
        // The same pairs with the marks on, judged inside the mark's box.
        const cellOn = cellsOf(on);
        const cropsOn = cropsOf(on.shot, cellOn);
        let least = null;
        for (const s of SIMS.slice(1))
          for (const p of flagged[s]) {
            const [ma, mb] = [cellOn[p.a].mark, cellOn[p.b].mark];
            if (!ma || !mb) {
              p.byMarks = false;
              p.why = `${ma ? name(p.b) : name(p.a)} carries no mark`;
            } else {
              const box = { x: Math.max(0, Math.min(ma.x, mb.x)), y: Math.max(0, Math.min(ma.y, mb.y)), r: Math.min(cw, Math.max(ma.r, mb.r)), b: Math.min(ch, Math.max(ma.b, mb.b)) };
              p.mark = +meanDelta(sub(cropsOn[s][p.a], cw, box), sub(cropsOn[s][p.b], cw, box)).toFixed(2);
              p.byMarks = p.mark >= floor;
              if (!least || p.mark < least.mark) least = { ...p, sim: s, box: `${box.r - box.x}x${box.b - box.y}` };
            }
            if (!p.byMarks) left.push(`${theme} ${w} px, ${s}: ${p.pair} (${p.why || `marks ${p.mark} against a floor of ${floor.toFixed(2)}`})`);
          }
        entry.leastMarks = least && { pair: least.pair, sim: least.sim, marks: least.mark, times: +(least.mark / floor).toFixed(2) };
        const told = all.filter((p) => p.byMarks).length;
        lines.push(`    marks on: ${told} of ${all.length} told apart by their marks${least ? `; the closest, ${least.pair} in ${least.sim}, ${least.mark} in its ${least.box} px box, ${(least.mark / floor).toFixed(2)} × the floor` : ''}`);
        for (const p of all.filter((x) => !x.byMarks)) lines.push(`    NOT TOLD APART: ${p.pair} (${p.why || `marks ${p.mark}`})`);
      }
      report.looks[theme][w] = entry;
    }
    lines.push('');
  }
  // Colours that carry a meaning by themselves at the table: the rings, the claim buttons, the seat clock.
  const COLOURS = {
    'ring: right (good) / wrong (bad)': ['#35D04A', '#FF5A5F'],
    'ring: right (good) / newest or winning (wait)': ['#35D04A', '#FFC53D'],
    'ring: wrong (bad) / newest or winning (wait)': ['#FF5A5F', '#FFC53D'],
    "claim button: the coach's pick (primary) / another claim (secondary)": ['#52C41A', '#2F8CFF'],
    'seat clock ring: running (gold) / nearly out (danger)': ['#FFC53D', '#FF5A5F'],
    'score change: up (okText) / down (dangerText)': ['#2E8A0A', '#D32F35'],
  };
  lines.push('Colours with a meaning of their own (ΔE between the two, per simulation; under about 20 they read as one at a glance):');
  for (const [what, [x, y]] of Object.entries(COLOURS)) {
    const d = Object.fromEntries(SIMS.map((s) => [s, +deltaE(lab(simulate(hex(x), s)), lab(simulate(hex(y), s))).toFixed(1)]));
    report.colours[what] = d;
    lines.push(`  ${what}: ${SIMS.map((s) => `${s} ${d[s]}`).join(', ')}`);
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(out, 'report.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  await browser.close();
  server.close();
  if (errors.length) console.error('page errors:', errors);
  if (left.length) console.error(`told apart by colour alone and not by their marks:\n${left.join('\n')}`);
  process.exit(errors.length || left.length ? 1 : 0);
})().catch((e) => {
  console.error('AUDIT FAIL', e.message);
  process.exit(1);
});
