/**
 * An honest table restarted twice in one hand, the second time restored at that hand's result, which the phone was never
 * shown (the hand-end write landed and the server stopped before the result reached the phone, `holdResult`, or the
 * phone's link dropped a moment before the hand ended). Its notice names the next hand before its deal, and the result of
 * the hand on show follows right behind it (`TableHost.onJoin`): the hand is amber (restarted twice), never red. A server
 * that says so and then sends anything about a hand other than that result first fails the hand.
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, failureKey, type HostMessage } from '../src/index';
import { seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const TWO = withRules({ handsPerMatch: 2, turnSeconds: 10, timeBankSeconds: 20 });
const hands = (w: Wire) => {
  const out: Record<number, { status: string; failures: Array<string | null>; caveats: Array<string | null> }> = {};
  for (const a of w.c.state.audits) out[a.audit.handNumber] = { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) };
  return out;
};

function run(code: string, how: 'once' | 'twice', hand: number, back: number, lie?: (m: HostMessage) => HostMessage[]): { w: Wire; fired: boolean } {
  let first = how === 'once';
  let fired = false;
  let lied = false;
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 600,
    intermissionSeconds: 8,
    think: () => 1_000,
    after: (m) => {
      // (A server that names the result and then sends the next hand's word first: the lie, behind the second notice.)
      if (lie && fired && !lied && m.t === 'restored') return (lied = true), lie(m);
      return [];
    },
    map: (m) => (lie && fired && lied && m.t === 'hand_over' && m.audit.handNumber === hand ? null : m),
    onTick: (w) => {
      if (fired) return;
      const g = w.host.game;
      // (twice) The server restarts early in the hand (from its latest snapshot); the phone joins again 3.5 s later.
      if (!first && w.host.phase === 'playing' && g && g.handNumber === hand && g.turnCounter >= 2) {
        first = true;
        w.restartHost(3_500);
        return;
      }
      // The hand ends; before its result reaches the phone, the server stops and restarts from the hand-end snapshot.
      if (first && w.pendingReconnectAt === null && w.host.phase === 'hand_over' && w.host.match().handNumber === hand) {
        fired = true;
        w.restartHost(back);
      }
    },
  });
  for (let n = 0; n < 40_000 && !(w.c.state.matchOver && w.host.phase === 'match_over'); n++) w.step();
  for (let k = 0; k < 60; k++) w.step();
  return { w, fired };
}

describe('a table restored at a result the phone never saw', () => {
  for (const how of ['once', 'twice'] as const)
    for (const hand of [0, 1])
      for (const back of [1_000, 3_500])
        it(`${how}, hand ${hand}, back ${back} ms: never red`, () => {
          const { w, fired } = run(`RR${how}${hand}${back}`, how, hand, back);
          expect(fired).toBe(true);
          const r = hands(w);
          expect(Object.values(r).filter((x) => x.status === 'failed')).toEqual([]);
          expect(w.c.state.matchOver).toBe(true);
          // (Restarted twice in the hand on show: amber for that, as any second restart in a hand.)
          if (how === 'twice' && hand === 0) expect(r[0]).toEqual({ status: 'partial', failures: [], caveats: ['restartedAgain'] });
        }, 120_000);

  it('a server that names the next hand and then sends its deal before the result fails the hand on show', () => {
    const { w, fired } = run('RRlie', 'twice', 0, 1_000, () => [{ t: 'commit_request', handNumber: 1, attempt: 1 } as HostMessage]);
    expect(fired).toBe(true);
    expect(hands(w)[0]?.status ?? (w.c.state.auditStatus as string)).toBe('failed');
  }, 120_000);
});
