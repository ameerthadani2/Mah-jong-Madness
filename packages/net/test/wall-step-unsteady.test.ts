/**
 * A phone with no monotonic clock (a runtime without `performance.now`: `clientClock` keeps time by the wall clock as it is,
 * marked `unsteady`) has its wall clock set forward 30 s while it waits for the next deal (a network time correction). The
 * table is honest; the player never moves, so the table plays the seat. A step of the wall clock cannot be told from time
 * passing, so such a client measures no long wait by it (`steadyHere`: the stall, the deal wait, the seated wait), and no
 * hand is red. With a monotonic clock the step is absorbed (`segment`), and nothing is red either. (Found by the second
 * honest check of the landing: the deal wait turned the next hand red.)
 */
import { afterEach, expect, it, vi } from 'vitest';
import { withRules } from '@mjm/engine';
import { clientClock, failureKey } from '../src/index';
import { seededDeals } from './support';
import { wire } from './wire';

seededDeals();

afterEach(() => vi.unstubAllGlobals());

it('a runtime with no monotonic clock gets the wall clock as it is, marked unsteady', () => {
  vi.stubGlobal('performance', undefined);
  const c = clientClock() as unknown as { unsteady?: boolean; segment?: number };
  expect(c.unsteady).toBe(true);
  expect(c.segment).toBeUndefined();
  vi.unstubAllGlobals();
  expect((clientClock() as unknown as { unsteady?: boolean }).unsteady).toBeUndefined();
  // (A test's own clock is taken as steady.)
  expect((clientClock({ now: () => 0 }) as unknown as { unsteady?: boolean }).unsteady).toBeUndefined();
});

for (const clock of ['bare', 'monotonic'] as const)
  it(`wall clock +30 s 8 s after the first result, ${clock} clock: no red`, () => {
    let r0: number | null = null;
    const w = wire({
      code: `WJ${clock}`,
      rules: withRules({ handsPerMatch: 2, turnSeconds: 10, timeBankSeconds: 20 }),
      botDelayMs: 500,
      intermissionSeconds: 12,
      think: () => Number.POSITIVE_INFINITY,
      ...(clock === 'monotonic' ? { asleep: () => false } : { bareWall: true }),
      devSkew: (now) => (r0 !== null && now >= r0 + 8_000 ? 30_000 : 0),
      onTick: (w) => {
        if (r0 === null && w.c.state.audits.length > 0) r0 = w.clock.now;
      },
    });
    for (let e = 0; e < 900_000 && !(w.c.state.matchOver && w.host.phase === 'match_over'); e += 500) w.step();
    expect(new Set(w.c.state.audits.map((a) => a.audit.handNumber)).has(1)).toBe(true);
    const red = w.c.state.audits.filter((a) => a.status === 'failed').map((a) => `h${a.audit.handNumber}:${a.failures.map((f) => failureKey(f) ?? f).join(',')}`);
    expect(red).toEqual([]);
  });
