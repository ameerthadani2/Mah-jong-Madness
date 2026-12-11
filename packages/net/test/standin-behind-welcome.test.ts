/**
 * The unasked stand-in rule (`askOwedOn`) and frames right behind the welcome. One hand; the commit request is dropped on
 * the live link and the table stands the seat in. With nothing behind the first welcome, the table answered a ping there
 * before any word of a hand, so a stand-in for an attempt never asked there fails the hand. A clock frame behind the
 * welcome (an honest host sends one only on a link it has sent a state) does not turn the rule off, and neither does a
 * stand-in notice there: it is the table's word that it stood the seat in for the attempt under way before this device was
 * seated there, and is not itself judged, but once the table has answered a ping on the link, an honest host asks this
 * device to commit to every attempt it begins (`beginHand` broadcasts the commit request before any stand-in notice). So a
 * later stand-in for an attempt never asked there fails the hand. (It was a stated limit, amber, before the fifth repair.)
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, failureKey, type HostMessage } from '../src/index';
import { scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const ONE = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const handN = (w: Wire, h: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === h);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};
const behind: Record<string, (now: number) => HostMessage[]> = {
  none: () => [],
  clock: (now) => [{ t: 'clock', hand: 0, tc: 0, now, deadline: now + 15_000, timeBank: 30_000, inTimeBank: false } as unknown as HostMessage],
  standin0: () => [{ t: 'stand_in', handNumber: 0 } as HostMessage],
};

describe('a hand frame behind the welcome, then the commit request dropped and a stand-in', () => {
  for (const k of Object.keys(behind))
    for (const think of [600, Number.POSITIVE_INFINITY])
      it(`${k} think=${think}`, () => {
        const w = scenario((i) => {
          let first = true;
          const w = wire({
            code: `MT${k}${think}${i}`,
            rules: ONE,
            botDelayMs: 600,
            think: () => think,
            map: (m) => (m.t === 'commit_request' ? null : m),
            after: (m, w) => (m.t === 'welcome' && first ? ((first = false), behind[k](w.clock.now)) : []),
          });
          w.finish();
          return w;
        });
        const r = handN(w, 0);
        expect(r!.status).toBe('failed');
      });
});
