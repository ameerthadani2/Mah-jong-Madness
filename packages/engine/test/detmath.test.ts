/**
 * The bots' own exp, log and pow (src/detmath.ts): close to the engine's Math functions, and exactly the
 * pinned bits on any JavaScript engine that runs this suite. The phone recomputes every bot move at the end
 * of a hand, so a bot must decide the same on the server's engine and the phone's (docs/FAIRNESS.md).
 */
import { describe, expect, it } from 'vitest';
import { detExp, detLog, detPow, detSigmoid, intPow, pow2 } from '../src/detmath';
import { DETMATH_PINS, detmathResults } from './helpers/detpins';

const view = new DataView(new ArrayBuffer(8));
/** Distance in units in the last place between two finite doubles of the same sign. */
function ulps(a: number, b: number): number {
  if (a === b) return 0;
  view.setFloat64(0, a);
  const x = view.getBigInt64(0);
  view.setFloat64(0, b);
  const y = view.getBigInt64(0);
  return Number(x > y ? x - y : y - x);
}
/** A fixed sequence of numbers in [0, 1), the same on every engine. */
function sequence(n: number, seed = 1): number[] {
  const out: number[] = [];
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    out.push(s / 4294967296);
  }
  return out;
}

describe('deterministic exp, log and pow', () => {
  it('exp is within one unit in the last place of Math.exp from −745 to 709 (the bots use −40 to 40)', () => {
    let worst = 0;
    for (const u of sequence(200_000)) worst = Math.max(worst, ulps(detExp((u - 0.5) * 80), Math.exp((u - 0.5) * 80)));
    for (const u of sequence(50_000, 7)) worst = Math.max(worst, ulps(detExp(-745 + u * 1454), Math.exp(-745 + u * 1454)));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('log is within one unit in the last place of Math.log, from the smallest double to the largest', () => {
    let worst = 0;
    for (const u of sequence(100_000)) worst = Math.max(worst, ulps(detLog(u + 1e-12), Math.log(u + 1e-12)));
    for (const u of sequence(50_000, 3)) {
      const x = pow2(Math.floor((u - 0.5) * 2000)) * (1 + u);
      worst = Math.max(worst, ulps(detLog(x), Math.log(x)));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('pow: half-integer powers within two units in the last place of Math.pow, others within 1e-14', () => {
    let worst = 0;
    let general = 0;
    for (const u of sequence(100_000)) {
      worst = Math.max(worst, ulps(detPow(u, 2.5), Math.pow(u, 2.5)), ulps(detPow(u, 0.5), Math.pow(u, 0.5)), ulps(detPow(u, 1), u));
      // The chain's other exponents (scripts/calibrate-ev.ts searches 1.5 to 4.5) on its range of bases.
      const x = 0.01 + 0.99 * u;
      for (const y of [1.6, 3.5]) general = Math.max(general, Math.abs(detPow(x, y) / Math.pow(x, y) - 1));
    }
    expect(worst).toBeLessThanOrEqual(2);
    expect(general).toBeLessThan(1e-14);
    for (const j of [1, 2, 7, 14]) expect(ulps(intPow(0.94, j), Math.pow(0.94, j))).toBeLessThanOrEqual(j);
  });

  it('handles the edges as Math does', () => {
    expect(detExp(0)).toBe(1);
    expect(detExp(-Infinity)).toBe(0);
    expect(detExp(Infinity)).toBe(Infinity);
    expect(detExp(710)).toBe(Infinity);
    expect(detExp(-746)).toBe(0);
    expect(detExp(NaN)).toBeNaN();
    expect(detLog(1)).toBe(0);
    expect(detLog(0)).toBe(-Infinity);
    expect(detLog(-1)).toBeNaN();
    expect(detLog(Infinity)).toBe(Infinity);
    expect(detPow(0, 2.5)).toBe(0);
    expect(detPow(5, 0)).toBe(1);
    expect(detSigmoid(0)).toBe(0.5);
    expect(pow2(-1074)).toBe(5e-324);
    expect(pow2(1023) * 2).toBe(Infinity);
  });

  // Exact results, recorded on Node (V8): test/helpers/detpins.ts, which scripts/detcheck.ts also checks on other engines.
  it('gives exactly the pinned bits', () => {
    expect(detmathResults()).toEqual(DETMATH_PINS.map(([name, args, b]) => [name, [...args], b]));
    expect(DETMATH_PINS.length).toBe(55);
  });
});
