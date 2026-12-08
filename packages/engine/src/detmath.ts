/**
 * Arithmetic that gives the same bits on every JavaScript engine, for the bots' decisions.
 *
 * The phone recomputes every bot move at the end of a hand and shows red if the server's bot moved
 * differently (packages/net, docs/FAIRNESS.md). The server runs on V8 and phones on Hermes, so a bot's
 * decision must not depend on which engine computes it. ECMAScript fixes + − × ÷ and the comparisons on
 * doubles as IEEE 754 does (rounded to nearest); abs, min, max, floor, ceil, round and trunc are exact by
 * their definition. IEEE 754 also requires a correctly rounded square root, and every engine we ship on
 * (V8, Hermes, JavaScriptCore) uses the hardware's: we rely on that, not on a promise in ECMAScript.
 * ECMAScript leaves Math.exp, log, pow, the ** operator and the trigonometric functions "implementation-
 * approximated": two engines may differ in the last bit, and a last bit can decide a near-tie.
 *
 * So every function here is built from the fixed operations only, each evaluated in one fixed order:
 * - `detExp` and `detLog` follow the classic fdlibm algorithms (Sun Microsystems, 1993: exact range
 *   reduction by a two-part ln 2, then a fixed polynomial). Their bit tests are replaced by comparisons
 *   and exact scalings by powers of two. Both are within one unit in the last place of the true value.
 * - `detPow` takes integer powers by repeated multiplication, half-integer powers as an integer power
 *   times Math.sqrt (x^2.5 = x·x·√x), and any other power as detExp(y · detLog(x)).
 *
 * test/detmath.test.ts checks their accuracy against Math.exp, Math.log and Math.pow and pins the exact
 * bits of a table of results, so an engine that computed them differently would fail it. test/
 * determinism.test.ts fails if a file the bots' decisions reach uses Math.exp, log, pow, a
 * trigonometric function, **, a clock or locale formatting. `npm run detcheck` checks the same bits on
 * any engine (Bun runs it as it is; a Hermes build needs a bundle, docs/QA.md).
 */

/** 2^k for integer k from −1075 to 1074, by exact doublings and halvings (2^1024 and up are Infinity, 2^−1075 is 0). */
const POW2_OFFSET = 1075;
const POW2 = new Float64Array(2 * POW2_OFFSET + 1);
POW2[POW2_OFFSET] = 1;
for (let k = 1; k <= POW2_OFFSET; k++) {
  POW2[POW2_OFFSET + k] = POW2[POW2_OFFSET + k - 1] * 2;
  POW2[POW2_OFFSET - k] = POW2[POW2_OFFSET - k + 1] * 0.5;
}

/** 2^k exactly, for an integer k from −1075 to 1075. */
export function pow2(k: number): number {
  return POW2[POW2_OFFSET + k];
}

// fdlibm's constants (the hexadecimal words in the comments are their exact bits).
const LN2_HI = 6.93147180369123816490e-1; // 3fe62e42 fee00000: k · LN2_HI is exact for |k| < 2^11
const LN2_LO = 1.90821492927058770002e-10; // 3dea39ef 35793c76
const INV_LN2 = 1.442695040888963387; // 3ff71547 652b82fe
const EXP_OVERFLOW = 709.782712893384; // 40862e42 fefa39ef: above it exp(x) is Infinity
const EXP_UNDERFLOW = -745.1332191019411; // c0874910 d52d3051: below it exp(x) is 0
const E = 2.718281828459045; // 4005bf0a 8b145769
const P1 = 1.66666666666666019037e-1; // 3fc55555 5555553e
const P2 = -2.77777777770155933842e-3; // bf66c16c 16bebd93
const P3 = 6.61375632143793436117e-5; // 3f11566a af25de2c
const P4 = -1.65339022054652515390e-6; // bebbbd41 c5d26bf1
const P5 = 4.13813679705723846039e-8; // 3e663769 72bea4d0
// fdlibm compares the high word of |x| with these; the comparisons below are the same tests on the value.
const EXP_BIG = 709.7822265625; // high word 40862e42: |x| at or above it may overflow or underflow
const HALF_LN2 = 0.3465735912322998; // high word 3fd62e43: |x| above 0.5 ln 2 needs reducing
const ONE_AND_HALF_LN2 = 1.0397205352783203; // high word 3ff0a2b2: below it, k is ±1
const EXP_TINY = 3.725290298461914e-9; // 2^−28: exp(x) is 1 + x

/** e^x, as fdlibm's exp computes it (within one unit in the last place). */
export function detExp(x: number): number {
  if (x !== x) return x;
  const negative = x < 0;
  const ax = negative ? -x : x;
  if (ax >= EXP_BIG) {
    if (ax === Infinity) return negative ? 0 : Infinity;
    if (x > EXP_OVERFLOW) return Infinity;
    if (x < EXP_UNDERFLOW) return 0;
  }
  let hi = 0;
  let lo = 0;
  let k = 0;
  let r = x;
  if (ax >= HALF_LN2) {
    if (ax < ONE_AND_HALF_LN2) {
      if (x === 1) return E;
      hi = negative ? x + LN2_HI : x - LN2_HI;
      lo = negative ? -LN2_LO : LN2_LO;
      k = negative ? -1 : 1;
    } else {
      k = Math.trunc(INV_LN2 * x + (negative ? -0.5 : 0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    r = hi - lo;
  } else if (ax < EXP_TINY) {
    return 1 + x;
  }
  const t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((r * c) / (c - 2) - r);
  const y = 1 - (lo - (r * c) / (2 - c) - hi);
  if (k >= -1021) return k === 1024 ? y * 2 * pow2(1023) : y * pow2(k);
  return y * pow2(k + 1000) * pow2(-1000);
}

const LG1 = 6.666666666666735130e-1; // 3fe55555 55555593
const LG2 = 3.999999999940941908e-1; // 3fd99999 9997fa04
const LG3 = 2.857142874366239149e-1; // 3fd24924 94229359
const LG4 = 2.222219843214978396e-1; // 3fcc71c5 1d8e78af
const LG5 = 1.818357216161805012e-1; // 3fc74664 96cb03de
const LG6 = 1.531383769920937332e-1; // 3fc39a09 d078c69f
const LG7 = 1.479819860511658591e-1; // 3fc2f112 df3e5244
const TWO_20 = 1048576;

/** The natural logarithm, as fdlibm's log computes it (within one unit in the last place). */
export function detLog(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return x;
  // x = m · 2^k with m in [1, 2), by exact scalings.
  let m = x;
  let k = 0;
  while (m >= 4294967296) {
    m *= 2.3283064365386963e-10; // 2^−32
    k += 32;
  }
  while (m >= 2) {
    m *= 0.5;
    k++;
  }
  while (m < 2.3283064365386963e-10) {
    m *= 4294967296;
    k -= 32;
  }
  while (m < 1) {
    m *= 2;
    k--;
  }
  // The top 20 bits of the fraction, which fdlibm reads from the high word.
  const hx = Math.floor((m - 1) * TWO_20);
  // From 1.41421 on (fraction bits 6a09c), take m / 2 and one more power of two.
  if (hx >= 0x6a09c) {
    m *= 0.5;
    k++;
  }
  const f = m - 1;
  if (((2 + hx) & 0xfffff) < 3) {
    // |f| < 2^−20
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + k * LN2_LO;
    const R = f * f * (0.5 - 0.33333333333333333 * f);
    return k === 0 ? f - R : k * LN2_HI - (R - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  if (hx >= 0x6147a && hx <= 0x6b851) {
    const hfsq = 0.5 * f * f;
    return k === 0 ? f - (hfsq - s * (hfsq + R)) : k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
  }
  return k === 0 ? f - s * (f - R) : k * LN2_HI - (s * (f - R) - k * LN2_LO - f);
}

/** x^n for an integer n, by multiplying in order (x · x · … · x), and 1 / x^−n for a negative n. */
export function intPow(x: number, n: number): number {
  const m = n < 0 ? -n : n;
  let r = 1;
  for (let i = 0; i < m; i++) r *= x;
  return n < 0 ? 1 / r : r;
}

/**
 * x^y for x ≥ 0: an integer y by repeated multiplication (`intPow`), a half-integer y as x^⌊y⌋ · √x
 * (x^2.5 = x · x · √x), any other y as detExp(y · detLog(x)).
 */
export function detPow(x: number, y: number): number {
  if (Number.isInteger(y)) return intPow(x, y);
  if (Number.isInteger(2 * y)) {
    const n = Math.floor(y);
    const root = Math.sqrt(x);
    return n >= 0 ? intPow(x, n) * root : root / intPow(x, -n);
  }
  if (x === 0) return y > 0 ? 0 : Infinity;
  return detExp(y * detLog(x));
}

/** The logistic function 1 / (1 + e^−z). */
export function detSigmoid(z: number): number {
  return 1 / (1 + detExp(-z));
}
