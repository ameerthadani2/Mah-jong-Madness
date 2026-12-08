/**
 * Calibration of Pro's expected-points model (src/botEv.ts) on Club tables.
 *
 *   tsx scripts/calibrate-ev.ts [hands] [--seed <prefix>] [--write]
 *
 * Four Club bots play `hands` hands (default 300) on seeds `<prefix>-0`, `<prefix>-1`, ... (default prefix
 * `ev-chain-pro-cal`; prefixes starting with `holdout` are refused, they are kept for validating changes to
 * Pro). At every discard decision it records what the deciding seat could see and the table's true state,
 * and fits:
 *  - the ready read (`TENPAI_COEF`): a logistic regression (Newton's method, L2 penalty 1) of "this
 *    opponent is ready" on the features of `tenpaiFeatures`;
 *  - the wait read (`WAIT_COEF`): a logistic regression (L2 penalty 1) of "this kind is one of its winning
 *    tiles" on the 96 features of `waitFeatures`, over the opponents that are ready and every kind with a
 *    copy unseen or in the decider's hand;
 *  - the claim rates by kind type (`claimRate`): how often a ready seat's winning kind is thrown within the
 *    next three opponent discards, per unseen copy, against the chance of drawing it in one draw;
 *  - the chain (`EV_CHAIN`): the mean acceptance share of Club's chosen discards at each distance, then a
 *    grid search of (kappa, kappaWin, growth, oppWin) by the likelihood of "this seat went on to win the
 *    hand" at each of Club's discards (plain acceptance, the table's ready read for the opponents).
 *
 * Even hands fit and odd hands test; it prints held-out quality (log loss, AUC) for the committed constants
 * and the refitted ones, then refits on every hand. `--write` replaces the committed tables in src/botEv.ts
 * with the refit; any change to them is a change to how Pro plays, to be measured on held-out seeds first
 * (docs/ARCHITECTURE.md).
 *
 * This script REFITS; it does not reproduce the committed constants. They are the ones validated on held-out
 * seeds and were made at design time (5 December 2026) with scripts outside this repository (TypeScript to
 * collect the rows, NumPy to fit), on all-Club tables of the same Club as today's:
 *  - `TENPAI_COEF`: Newton's method with an L2 penalty of 1, as here, on the even-numbered hands of seeds
 *    `evds-0` to `evds-1599` (94,224 of 190,563 readings). The design-time script took its readings at slightly
 *    different moments from this one (on the same hands this one collects 188,166), so a refit here on
 *    `--seed evds` differs from the committed weights by up to 0.05 each;
 *  - `WAIT_COEF`: a stochastic optimiser (Adam in NumPy: single precision, 4 passes over the rows, step 0.005,
 *    batches of 4,096, L2 penalty 0.00001, batches shuffled by NumPy's PCG64 generator seeded 1, after a first
 *    fit on the first half of the rows) on 2,757,656 rows from seeds `evds2a-0` to `evds2a-2499` and `evds2b-0`
 *    to `evds2b-2499`. Run again with NumPy 2.5.3 on those rows it gives all 96 weights bit for bit; Newton's
 *    method converges to other weights, so the refit here is a check of quality, not a copy;
 *  - `EV_CHAIN`: kappa 2.5, kappaWin 2.5, growth 0.06 and oppWin 0.2 by a grid search of likelihood on a random
 *    30,000 of the 78,843 discards of seeds `evwin-0` to `evwin-1999` (a different grid from the one below;
 *    kappaWin and growth sat at its lower edge), with the mean of the table's ready read standing for all
 *    three opponents; `ratio` is the mean acceptance share at each distance of all those discards;
 *  - the claim rates (`claimRate`: 3.4, 1.96, 1.57) were measured as below on 600 Club hands and rounded;
 *    `CLAIM_SCALE`, `READY_SCALE` and `winValue` were set by hand.
 * So `--write` would replace validated numbers with new ones: measure them on held-out seeds before that.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  applyAction,
  chooseAction,
  countsFromKinds,
  discardOptions,
  drawsLeft,
  EV_CHAIN,
  isHonorKind,
  kindOf,
  newGame,
  NUM_PLAY_KINDS,
  rankOfKind,
  readOpponents,
  TENPAI_COEF,
  tenpaiFeatures,
  TOTAL_SETS,
  unseenCounts,
  valueKinds,
  WAIT_COEF,
  WAIT_FEATURES,
  waitContext,
  waitFeatures,
  waits,
  winChanceChain,
  type GameState,
  type ChainConstants,
  type Kind,
} from '../src/index';

const args = process.argv.slice(2);
const flag = (name: string): boolean => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, v] = args.splice(i, 2);
  return v;
};
const write = flag('--write');
const prefix = option('--seed') ?? 'ev-chain-pro-cal';
// Seeds starting with `holdout` are kept for the final validation of a change to Pro: never fit on them.
if (prefix.startsWith('holdout')) throw new Error('holdout seeds are reserved for validation');
const HANDS = Number(args[0] ?? 300);

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/** A growing table of float rows. */
class Rows {
  data: Float32Array;
  n = 0;
  constructor(readonly width: number) {
    this.data = new Float32Array(width * 4096);
  }
  slot(): Float32Array {
    if ((this.n + 1) * this.width > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    const v = this.data.subarray(this.n * this.width, (this.n + 1) * this.width);
    this.n++;
    return v;
  }
  row(i: number): Float32Array {
    return this.data.subarray(i * this.width, (i + 1) * this.width);
  }
}

const TF = TENPAI_COEF.length;
const tenpai = { x: new Rows(TF), y: [] as number[], hand: [] as number[] };
const wait = { x: new Rows(WAIT_FEATURES), y: [] as number[], hand: [] as number[], group: [] as number[] };
interface ChainRow {
  hand: number;
  seat: number;
  distance: number;
  acceptance: number;
  unseen: number;
  draws: number;
  oppTenpai: number[];
  won: number;
}
const chain: ChainRow[] = [];
type KindType = 'honour' | 'terminal' | '2-8' | '3-7';
const kindType = (k: Kind): KindType => (isHonorKind(k) ? 'honour' : rankOfKind(k) === 1 || rankOfKind(k) === 9 ? 'terminal' : rankOfKind(k) === 2 || rankOfKind(k) === 8 ? '2-8' : '3-7');
const rhoExpected: Record<string, number> = {};
const rhoHit: Record<string, number> = {};
const rhoDraw: Record<string, number> = {};

const started = Date.now();
let decisions = 0;
let groupId = 0;
for (let h = 0; h < HANDS; h++) {
  let s: GameState = newGame(`${prefix}-${h}`);
  const mine: ChainRow[] = [];
  // Ready seats watched for the claim rates: their winning kinds still to come, and opponent discards seen.
  let watch: Array<{ seat: number; kinds: Set<Kind>; seen: number }> = [];
  let steps = 0;
  while (s.phase !== 'ended') {
    let actor = -1;
    let action = null;
    for (let seat = 0; seat < 4 && actor < 0; seat++) {
      const a = chooseAction(s, seat, { seed: `bot${seat}`, skill: 'club' });
      if (a) {
        actor = seat;
        action = a;
      }
    }
    if (actor < 0 || !action) throw new Error('no actor');
    if (action.type === 'discard') {
      decisions++;
      const seat = actor;
      const p = s.players[seat];
      const unseen = unseenCounts(s, seat);
      const reads = readOpponents(s, seat);
      const draws = drawsLeft(s);
      const inHand = new Set(p.hand.map(kindOf));
      const trueWaits = s.players.map((q, i) => (i === seat ? new Set<Kind>() : new Set(waits(countsFromKinds(q.hand.map(kindOf)), TOTAL_SETS - q.melds.length))));
      for (let i = 0; i < 4; i++) {
        if (i === seat) continue;
        const q = s.players[i];
        if (q.melds.length >= 5) continue;
        const pub = { discards: q.discards.map(kindOf), melds: q.melds, flush: reads[i].flushSuit >= 0 };
        tenpai.x.slot().set(tenpaiFeatures(pub, draws));
        tenpai.y.push(trueWaits[i].size > 0 ? 1 : 0);
        tenpai.hand.push(h);
        if (trueWaits[i].size === 0) continue;
        const ctx = waitContext(pub, reads[i], valueKinds(s, i));
        groupId++;
        for (let k = 0; k < NUM_PLAY_KINDS; k++) {
          if (unseen[k] <= 0 && !inHand.has(k)) continue;
          waitFeatures(ctx, k, unseen, wait.x.slot());
          wait.y.push(trueWaits[i].has(k) ? 1 : 0);
          wait.hand.push(h);
          wait.group.push(groupId);
        }
      }
      const options = discardOptions(countsFromKinds(p.hand.map(kindOf)), TOTAL_SETS - p.melds.length, unseen);
      const o = options.find((x) => x.kind === kindOf(action.tile))!;
      mine.push({ hand: h, seat, distance: o.shanten, acceptance: o.acceptance, unseen: unseen.reduce((a, b) => a + b, 0), draws, oppTenpai: reads.filter((r) => r.seat !== seat).map((r) => r.tenpai), won: 0 });
      // Claim rates: a discard by `seat` counts against every other watched seat's next three opponent discards.
      const k = kindOf(action.tile);
      for (const w of watch) {
        if (w.seat === seat) continue;
        if (w.kinds.has(k)) {
          rhoHit[kindType(k)] = (rhoHit[kindType(k)] ?? 0) + 1;
          w.kinds.delete(k);
        }
        w.seen++;
      }
      watch = watch.filter((w) => w.seen < 3);
    }
    s = applyAction(s, actor, action);
    if (action.type === 'discard' && s.phase !== 'ended') {
      const p = s.players[actor];
      const ws = waits(countsFromKinds(p.hand.map(kindOf)), TOTAL_SETS - p.melds.length);
      if (ws.length > 0) {
        const unseen = unseenCounts(s, actor);
        const U = unseen.reduce((a, b) => a + b, 0);
        const kinds = new Set<Kind>();
        for (const k of ws) {
          if (unseen[k] <= 0) continue;
          kinds.add(k);
          rhoExpected[kindType(k)] = (rhoExpected[kindType(k)] ?? 0) + unseen[k];
          rhoDraw[kindType(k)] = (rhoDraw[kindType(k)] ?? 0) + unseen[k] / U;
        }
        watch.push({ seat: actor, kinds, seen: 0 });
      }
    }
    if (++steps > 3000) throw new Error('hand did not end');
  }
  for (const r of mine) r.won = s.result!.wins.some((w) => w.seat === r.seat) ? 1 : 0;
  chain.push(...mine);
}
console.log(`${HANDS} hands, seed prefix ${prefix}: ${decisions} discard decisions; ready-read rows ${tenpai.y.length}, wait-read rows ${wait.y.length}, chain rows ${chain.length} (${((Date.now() - started) / 1000).toFixed(0)} s)`);

// ---------------------------------------------------------------------------
// Fitting
// ---------------------------------------------------------------------------

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

function dot(w: ArrayLike<number>, x: ArrayLike<number>): number {
  let z = 0;
  for (let j = 0; j < x.length; j++) z += w[j] * x[j];
  return z;
}

/** Solve A x = b (A symmetric positive definite, row-major n×n) by Cholesky. */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = i === j ? Math.sqrt(Math.max(sum, 1e-12)) : sum / L[j * n + j];
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[i * n + k] * y[k];
    y[i] = sum / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= L[k * n + i] * x[k];
    x[i] = sum / L[i * n + i];
  }
  return x;
}

/** L2-penalised logistic regression by Newton's method over the rows `include` selects. */
function fitLogistic(rows: Rows, y: readonly number[], include: (i: number) => boolean, l2: number, iterations = 25): number[] {
  const d = rows.width;
  const w = new Float64Array(d);
  for (let it = 0; it < iterations; it++) {
    const H = new Float64Array(d * d);
    const g = new Float64Array(d);
    for (let i = 0; i < rows.n; i++) {
      if (!include(i)) continue;
      const x = rows.row(i);
      const p = sigmoid(dot(w, x));
      const r = p - y[i];
      const v = p * (1 - p);
      for (let a = 0; a < d; a++) {
        const xa = x[a];
        if (xa === 0) continue;
        g[a] += r * xa;
        const va = v * xa;
        for (let b = 0; b <= a; b++) H[a * d + b] += va * x[b];
      }
    }
    for (let a = 0; a < d; a++) {
      g[a] += l2 * w[a];
      H[a * d + a] += l2;
      for (let b = 0; b < a; b++) H[b * d + a] = H[a * d + b];
    }
    const step = solve(H, g, d);
    let biggest = 0;
    for (let a = 0; a < d; a++) {
      w[a] -= step[a];
      biggest = Math.max(biggest, Math.abs(step[a]));
    }
    if (biggest < 1e-7) break;
  }
  return Array.from(w);
}

/** Mean log loss and AUC of predictions `p` against labels over the rows `include` selects. */
function quality(p: (i: number) => number, y: readonly number[], n: number, include: (i: number) => boolean): { logLoss: number; auc: number } {
  const scored: Array<[number, number]> = [];
  let loss = 0;
  for (let i = 0; i < n; i++) {
    if (!include(i)) continue;
    const q = Math.min(1 - 1e-6, Math.max(1e-6, p(i)));
    loss -= y[i] ? Math.log(q) : Math.log(1 - q);
    scored.push([q, y[i]]);
  }
  return { logLoss: loss / Math.max(1, scored.length), auc: auc(scored) };
}

function auc(rows: Array<[number, number]>): number {
  const sorted = rows.slice().sort((a, b) => a[0] - b[0]);
  let sumPos = 0;
  let nPos = 0;
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j < sorted.length && sorted[j][0] === sorted[i][0]) j++;
    const rank = (i + j + 1) / 2;
    for (let k = i; k < j; k++) if (sorted[k][1]) {
      sumPos += rank;
      nPos++;
    }
    i = j;
  }
  const nNeg = sorted.length - nPos;
  return nPos && nNeg ? (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg) : 0.5;
}

/** Within-group AUC: how often a winning kind is read as likelier than a non-winning kind of the same opponent and decision. */
function withinAuc(p: (i: number) => number, y: readonly number[], group: readonly number[], include: (i: number) => boolean): number {
  let conc = 0;
  let total = 0;
  let start = 0;
  while (start < group.length) {
    let end = start;
    while (end < group.length && group[end] === group[start]) end++;
    if (include(start)) {
      const pos: number[] = [];
      const neg: number[] = [];
      for (let i = start; i < end; i++) (y[i] ? pos : neg).push(p(i));
      for (const a of pos) for (const b of neg) conc += a > b ? 1 : a === b ? 0.5 : 0;
      total += pos.length * neg.length;
    }
    start = end;
  }
  return total ? conc / total : 0.5;
}

const train = (hands: readonly number[]) => (i: number) => hands[i] % 2 === 0;
const test = (hands: readonly number[]) => (i: number) => hands[i] % 2 === 1;
const fmt = (x: { logLoss: number; auc: number }) => `log loss ${x.logLoss.toFixed(4)}, AUC ${x.auc.toFixed(4)}`;

// Ready read.
{
  const wHalf = fitLogistic(tenpai.x, tenpai.y, train(tenpai.hand), 1);
  const committed = quality((i) => sigmoid(dot(TENPAI_COEF, tenpai.x.row(i))), tenpai.y, tenpai.x.n, test(tenpai.hand));
  const refit = quality((i) => sigmoid(dot(wHalf, tenpai.x.row(i))), tenpai.y, tenpai.x.n, test(tenpai.hand));
  console.log(`ready read, odd hands: committed ${fmt(committed)}; refit on even hands ${fmt(refit)}`);
}
const tenpaiAll = fitLogistic(tenpai.x, tenpai.y, () => true, 1);

// Wait read.
{
  const wHalf = fitLogistic(wait.x, wait.y, train(wait.hand), 1);
  const t = test(wait.hand);
  const committed = quality((i) => sigmoid(dot(WAIT_COEF, wait.x.row(i))), wait.y, wait.x.n, t);
  const refit = quality((i) => sigmoid(dot(wHalf, wait.x.row(i))), wait.y, wait.x.n, t);
  const wc = withinAuc((i) => dot(WAIT_COEF, wait.x.row(i)), wait.y, wait.group, t);
  const wr = withinAuc((i) => dot(wHalf, wait.x.row(i)), wait.y, wait.group, t);
  console.log(`wait read, odd hands: committed ${fmt(committed)}, within-decision AUC ${wc.toFixed(4)}; refit on even hands ${fmt(refit)}, within-decision AUC ${wr.toFixed(4)}`);
}
const waitAll = fitLogistic(wait.x, wait.y, () => true, 1);

// Claim rates.
const rates: Record<string, number> = {};
for (const t of ['honour', 'terminal', '2-8', '3-7']) {
  const thrown = (rhoHit[t] ?? 0) / Math.max(1, rhoExpected[t] ?? 0);
  const drawn = (rhoDraw[t] ?? 0) / Math.max(1, rhoExpected[t] ?? 0);
  rates[t] = drawn > 0 ? thrown / drawn : 0;
  console.log(`claim rate ${t.padEnd(8)}: thrown within three opponent discards ${thrown.toFixed(4)} per unseen copy, drawn ${drawn.toFixed(4)} per draw: ${rates[t].toFixed(2)}`);
}

// The chain.
const ratio: number[] = [];
for (let l = 0; l < 6; l++) {
  const at = chain.filter((r) => r.distance === l);
  ratio.push(at.length > 50 ? at.reduce((a, r) => a + r.acceptance / r.unseen, 0) / at.length : (ratio[l - 1] ?? 0.1) * 1.4);
}
console.log(`mean acceptance share by distance: ${ratio.map((x) => x.toFixed(4)).join(' ')} (committed ${EV_CHAIN.ratio.map((x) => x.toFixed(4)).join(' ')})`);
function chainLogLik(rows: readonly ChainRow[], c: { kappa: number; kappaWin: number; growth: number; oppWin: number; ratio: readonly number[] }): number {
  const constants: ChainConstants = { ...EV_CHAIN, ...c };
  let ll = 0;
  for (const r of rows) {
    const p = Math.min(1 - 1e-4, Math.max(1e-4, winChanceChain(r.distance, r.acceptance, r.unseen, r.draws, r.oppTenpai, constants)));
    ll += r.won ? Math.log(p) : Math.log(1 - p);
  }
  return ll / Math.max(1, rows.length);
}
const chainTrain = chain.filter((r) => r.hand % 2 === 0);
const chainTest = chain.filter((r) => r.hand % 2 === 1);
let best = { ll: -Infinity, kappa: 0, kappaWin: 0, growth: 0, oppWin: 0 };
for (const kappa of [1.6, 2, 2.5, 3, 3.5])
  for (const kappaWin of [1.5, 2, 2.5, 3.5, 4.5])
    for (const growth of [0.03, 0.06, 0.1, 0.15])
      for (const oppWin of [0.1, 0.15, 0.2, 0.27]) {
        const ll = chainLogLik(chainTrain, { kappa, kappaWin, growth, oppWin, ratio });
        if (ll > best.ll) best = { ll, kappa, kappaWin, growth, oppWin };
      }
const committedChain = chainLogLik(chainTest, EV_CHAIN);
const refitChain = chainLogLik(chainTest, { ...best, ratio });
console.log(`chain: best on even hands kappa ${best.kappa}, kappaWin ${best.kappaWin}, growth ${best.growth}, oppWin ${best.oppWin}; odd-hand log likelihood committed ${committedChain.toFixed(4)}, refit ${refitChain.toFixed(4)}`);

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const literal = (xs: readonly number[]): string => {
  const lines: string[] = [];
  for (let i = 0; i < xs.length; i += 8) lines.push(`  ${xs.slice(i, i + 8).map((x) => String(x)).join(', ')},`);
  return `[\n${lines.join('\n')}\n]`;
};
console.log(`\nTENPAI_COEF (all hands) = ${literal(tenpaiAll)};`);
console.log(`WAIT_COEF (all hands) = ${literal(waitAll)};`);
console.log(`claim rates: honour ${rates.honour.toFixed(2)}, terminal ${rates.terminal.toFixed(2)}, 2-8 ${rates['2-8'].toFixed(2)}, 3-7 ${rates['3-7'].toFixed(2)}`);

if (write) {
  const file = fileURLToPath(new URL('../src/botEv.ts', import.meta.url));
  let src = readFileSync(file, 'utf8');
  const swap = (name: string, xs: readonly number[]) => {
    const re = new RegExp(`(export const ${name}: readonly number\\[\\] = )\\[[^\\]]*\\];`);
    if (!re.test(src)) throw new Error(`${name} not found in src/botEv.ts`);
    src = src.replace(re, `$1${literal(xs)};`);
  };
  swap('TENPAI_COEF', tenpaiAll);
  swap('WAIT_COEF', waitAll);
  const chainRe = /(export const EV_CHAIN: ChainConstants = \{\n)([\s\S]*?)(  levels: )/;
  if (!chainRe.test(src)) throw new Error('EV_CHAIN not found in src/botEv.ts');
  src = src.replace(chainRe, `$1  kappa: ${best.kappa},\n  kappaWin: ${best.kappaWin},\n  growth: ${best.growth},\n  oppWin: ${best.oppWin},\n  ratio: [${ratio.join(', ')}],\n$3`);
  writeFileSync(file, src);
  console.log('written to src/botEv.ts (the claim rates are printed only: claimRate keeps its rounded values)');
}
