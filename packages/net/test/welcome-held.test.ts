/**
 * A hand held back behind a rejoin welcome, then the link ends (gap N1w of the fuzzer, and the variants the long runs found:
 * mixed seeds 836 and 418).
 *
 * Right behind its welcome an honest host sends the state of the hand it is playing, or the result of the hand on show, or
 * the record of each hand that ended after the hands the join said it held (`have`); a hand already dealt is dealt again
 * only after a restart, which it says first (`restored`). So when the answer to a ping sent after the join comes first:
 * (a) every hand this device was shown and has not seen end, after the hands its join said it held, was held back on that
 *     link, whether or not its state ever comes there: what the table plays for the seat from the latest turn this device
 *     was shown fails the hand, even once the link has ended (before, only a state or an end that later came on the same
 *     link showed it, and a link that ended first left the hand amber, the end verified);
 * (b) the link's first state can only be a fresh deal's, giving the seat the whole turn clock by its own deadline and stamp:
 *     a turn-0 state already in the seat's bank was held (before, only a later turn than the deal's was judged).
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, failureKey, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const NORMAL = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const verdictOf = (w: Wire, h: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === h);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal. The seat makes two moves; then its link drops and it joins again 2 s later. On that link the server welcomes it
 * (with `standIn`, a stand-in notice for the hand right behind the welcome), then holds every state and clock frame of the
 * hand, answering the pings. 20 s later the app restarts; on the next link the table is shown as it stands. Meanwhile the
 * table times the seat out.
 */
function heldAfterWelcome(code: string, standIn = false) {
  const st: { phase: 'before' | 'held' | 'after' } = { phase: 'before' };
  let heldAt = 0;
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    think: (k) => (k <= 2 ? 1_000 : Number.POSITIVE_INFINITY),
    // (On the link the phone joins again on, from its join on.)
    map: (m, w) => {
      if (st.phase === 'after' || w.line.id !== 'p0r1') return m;
      return m.t === 'state' || m.t === 'clock' ? null : m;
    },
    after: (m, w) => (standIn && m.t === 'welcome' && w.line.id === 'p0r1' ? [{ t: 'stand_in', handNumber: 0, attempt: 1 } as HostMessage] : []),
    onReconnect: (w) => {
      if (st.phase !== 'before') return;
      st.phase = 'held';
      heldAt = w.clock.now;
    },
    onTick: (w) => {
      if (st.phase === 'held' && w.clock.now >= heldAt + 20_000) {
        st.phase = 'after';
        w.restart();
      }
    },
  });
  // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  w.dealt();
  need(w.until(() => w.host.game!.actionLog.filter((e) => e.seat === 0 && e.source === 'player').length >= 2 && !w.owes(), 120_000));
  w.dropNow(2_000);
  w.finish();
  need(st.phase === 'after' && w.judged().length > 0);
  return w;
}

describe('a hand held behind a rejoin welcome, the pings answered, then the link ends', () => {
  it('the app restarts: red heldFrame (it was amber, the end verified)', () => {
    const w = scenario((i) => heldAfterWelcome(`WH${i}`));
    expect(verdictOf(w, 0)!.status).toBe('failed');
    expect(verdictOf(w, 0)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('the same with a stand-in notice right behind the welcome (a frame about the hand, before the answer): red', () => {
    const w = scenario((i) => heldAfterWelcome(`WS${i}`, true));
    expect(verdictOf(w, 0)!.status).toBe('failed');
    expect(verdictOf(w, 0)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });
});

/**
 * Normal. The link drops right after the seat revealed its share, and comes back 2 s later (the hand dealt meanwhile, the
 * seat the dealer, owing turn 0). With `held`, the server holds the deal's state on the new link (the answer to the ping
 * behind the join comes first) and lets the state through only once the seat is in its bank; the table times it out.
 * Without, the state comes right behind the welcome (honest).
 */
function dealHeldToBank(code: string, held: boolean) {
  let back = false;
  let cut = false;
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    // (Every frame takes 300 ms to reach the phone: the deal's state is on its way when the reveal has gone out, and lost with the cut.)
    delay: () => 300,
    map: (m, w) => (held && w.line.id === 'p0r1' && m.t === 'state' && m.view.turnCounter === 0 && !m.inTimeBank ? null : m),
    onReconnect: () => {
      back = true;
    },
    onTick: (w) => {
      if (!cut && w.c.state.ceremony === 'revealed') {
        cut = true;
        w.dropNow(2_000);
      }
    },
  });
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  w.finish();
  need(cut && back && w.judged().includes(0));
  return w;
}

describe('the first state after the answer behind a welcome must be a fresh deal’s', () => {
  it('the deal’s turn-0 state held until the seat is in its bank, then the table times it out: red (it was amber)', () => {
    const w = scenario((i) => dealHeldToBank(`WB${i}`, true));
    expect(verdictOf(w, 0)!.status).toBe('failed');
    expect(verdictOf(w, 0)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('honest: the same rejoin with the state right behind the welcome: not red', () => {
    const w = scenario((i) => dealHeldToBank(`WF${i}`, false));
    expect(verdictOf(w, 0)!.failures).toEqual([]);
  });
});

describe('honest rejoins rule (a) must leave alone', () => {
  it('the link drops after the hand’s result came and comes back between hands: the next hand is not red', () => {
    const w = scenario((i) => {
      let dropped = false;
      const w = wire({ code: `WN${i}`, rules: withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 }), botDelayMs: 700, intermissionSeconds: 5, onTick: (w) => {
        if (!dropped && w.c.state.audits.some((a) => a.audit.handNumber === 0)) {
          dropped = true;
          w.dropNow(2_000);
        }
      } });
      for (let k = 0; k < 40_000 && !w.c.state.matchOver; k++) w.step();
      need(dropped && w.c.state.audits.some((a) => a.audit.handNumber === 1));
      return w;
    });
    expect(verdictOf(w, 0)!.failures).toEqual([]);
    expect(verdictOf(w, 1)!.failures).toEqual([]);
  });

  it('the link drops mid-hand and comes back, the state right behind the welcome: not red', () => {
    const w = scenario((i) => {
      let dropped = false;
      const w = wire({ code: `WM${i}`, rules: NORMAL, botDelayMs: 700, onTick: (w) => {
        if (!dropped && (w.host.game?.turnCounter ?? 0) >= 6) {
          dropped = true;
          w.dropNow(2_000);
        }
      } });
      w.finish();
      need(dropped);
      return w;
    });
    expect(verdictOf(w, 0)!.failures).toEqual([]);
  });
});
