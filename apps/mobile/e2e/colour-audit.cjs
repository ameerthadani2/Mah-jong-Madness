/**
 * Colour-vision audit of the tile faces: serves a web export, opens the tile gallery (#tiles, screens/TileGallery.tsx)
 * at one CSS pixel to the device pixel, and runs every tile through the standard colour-vision-deficiency simulations
 * (Machado, Oliveira and Fernandes 2009 at full severity, for protanopia, deuteranopia and tritanopia, and greyscale by
 * luminance), then measures how far apart every two tiles of one size still are.
 *
 *   CI=1 npx expo export --platform web --output-dir dist-e2e   (from apps/mobile)
 *   node e2e/colour-audit.cjs dist-e2e [out-dir] [marks]          (marks: 0, the default, or 1 for the marks on)
 *
 * Two tiles are told apart by colour alone at a size when, in a simulation, they are closer than the closest two tiles
 * of one suit are in full colour (the floor: two tiles the eye tells apart by shape alone), while in full colour they
 * are at least a quarter further apart than the floor. Writes report.json and report.txt (the pairs found, per size and
 * simulation, and the colours with a meaning of their own, the rings and claim buttons among them, as each simulation
 * sees them), each simulation of the page as gallery-<sim>.png, and side-by-side sheets of the 20 px tiles, the rings
 * and the table looks. Exits non-zero when, with the marks on, two tiles of any size are still told apart by colour
 * alone, or when the page throws.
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

/** The Lab pixels of a box of a PNG. */
function labCrop(png, box) {
  const px = [];
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * png.width + x) * 4;
      px.push(lab([png.data[i], png.data[i + 1], png.data[i + 2]]));
    }
  return px;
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

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/#tiles${marks ? '&marks=1' : ''}`);
  await page.waitForSelector('[data-testid="cell-50-f8"]', { timeout: 30000 });
  // The gallery scrolls inside its own box: a window as tall as all of it shows every tile in one screenshot.
  const tall = await page.$eval('[data-testid="tile-gallery"]', (e) => e.scrollHeight);
  await page.setViewportSize({ width: 1100, height: tall + 20 });
  await page.waitForTimeout(1500);
  const boxes = await page.$$eval('[data-testid^="cell-"] [data-testid^="tile-"], [data-testid^="ring-"]', (els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      const id = e.dataset.testid.startsWith('ring-') ? e.dataset.testid : e.parentElement.dataset.testid;
      return { id, x: Math.round(r.x + scrollX), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height) };
    }),
  );
  const shot = PNG.sync.read(await page.screenshot({ fullPage: true }));
  const sims = Object.fromEntries(SIMS.map((s) => [s, s === 'normal' ? shot : simulatePng(shot, s)]));
  for (const s of SIMS) fs.writeFileSync(path.join(out, `gallery-${s}.png`), PNG.sync.write(sims[s]));
  // The ponds' and melds' size, the rings and the table looks, each simulation side by side, magnified three times.
  const section = async (sel) =>
    page.$$eval(sel, (els) => {
      const rs = els.map((e) => e.getBoundingClientRect());
      const x = Math.min(...rs.map((r) => r.left)) - 6;
      const y = Math.min(...rs.map((r) => r.top)) - 6;
      return { x: Math.max(0, Math.round(x + scrollX)), y: Math.max(0, Math.round(y + scrollY)), w: Math.round(Math.max(...rs.map((r) => r.right)) - x + 6), h: Math.round(Math.max(...rs.map((r) => r.bottom)) - y + 6) };
    });
  for (const [label, sel] of [['tiles-20', '[data-testid^="cell-20-"]'], ['rings', '[data-testid^="ring-"]'], ['looks', '[data-testid^="look-"]']]) {
    const box = await section(sel);
    const zoom = label === 'looks' ? 1 : 3;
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

  const sizes = [16, 20, 28, 40, 50];
  const report = { marks, sizes: {}, colours: {}, errors };
  const lines = [`Colour-vision audit of the tile faces, marks ${marks ? 'on' : 'off'} (${new Date().toISOString().slice(0, 10)})`, ''];
  for (const w of sizes) {
    const cell = Object.fromEntries(boxes.filter((b) => b.id.startsWith(`cell-${w}-`)).map((b) => [b.id.slice(`cell-${w}-`.length), b]));
    const crops = Object.fromEntries(SIMS.map((s) => [s, Object.fromEntries(CODES.map((c) => [c, labCrop(sims[s], { ...cell[c], w: cell.f1.w, h: cell.f1.h })]))]));
    const pairs = [];
    for (let i = 0; i < CODES.length; i++)
      for (let j = i + 1; j < CODES.length; j++) {
        const [a, b] = [CODES[i], CODES[j]];
        const d = Object.fromEntries(SIMS.map((s) => [s, meanDelta(crops[s][a], crops[s][b])]));
        pairs.push({ a, b, d });
      }
    // The closest two tiles of one suit in full colour: the eye tells them apart by shape, so that is the floor.
    const floor = Math.min(...pairs.filter((p) => suitOf(p.a) && suitOf(p.a) === suitOf(p.b)).map((p) => p.d.normal));
    const flagged = {};
    for (const s of SIMS.slice(1)) {
      flagged[s] = pairs
        .filter((p) => p.d[s] < floor && p.d.normal >= 1.25 * floor)
        .sort((x, y) => x.d[s] - y.d[s])
        .map((p) => ({ pair: `${name(p.a)} / ${name(p.b)}`, normal: +p.d.normal.toFixed(1), sim: +p.d[s].toFixed(1) }));
    }
    report.sizes[w] = { floor: +floor.toFixed(1), flagged };
    lines.push(`${w} px tiles: shape floor ${floor.toFixed(1)} (mean ΔE of the closest two tiles of one suit in full colour)`);
    for (const s of SIMS.slice(1)) {
      const f = flagged[s];
      lines.push(`  ${s}: ${f.length ? f.map((p) => `${p.pair} (${p.normal} → ${p.sim})`).join('; ') : 'none'}`);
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
  const left = marks ? Object.values(report.sizes).flatMap((s) => Object.values(s.flagged).flat()) : [];
  if (errors.length) console.error('page errors:', errors);
  process.exit(errors.length || left.length ? 1 : 0);
})().catch((e) => {
  console.error('AUDIT FAIL', e.message);
  process.exit(1);
});
