/**
 * A stand-in the server makes by keeping the commit request from a phone that holds the seat on a live link.
 *
 * An honest host sends a seat it has a link to the commit request of each attempt it begins, and only then any stand-in
 * notice (`TableHost.beginHand`, `supplyShare`); it stands a seat in without asking it only for an attempt that began while
 * the seat had no link, and says so right behind the welcome of its next one. So on a link where the phone was shown the
 * last result, was asked to commit, or had the table answer a ping before any frame about a hand (`askOwedOn`), a stand-in
 * notice for an attempt not asked there is the server's own making: it chose the seat's share, and with the bots' the whole
 * seed. The hand fails ('Host never asked this seat to commit'), where it was amber with the false reason of a lost link.
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, failureKey, LoopbackHub, TableClient, TableHost, type HostMessage, type Link } from '../src/index';
import { scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const ONE = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const TWO = withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 });
const handN = (w: Wire, h: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === h);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

describe('the commit request dropped on a live link, then a stand-in', () => {
  for (const think of [600, Number.POSITIVE_INFINITY])
    it(`the match's first hand, the player ${Number.isFinite(think) ? 'moving' : 'never moving'}: red`, () => {
      const w = scenario((i) => {
        const w = wire({ code: `SU${think}${i}`, rules: ONE, botDelayMs: 600, think: () => think, map: (m) => (m.t === 'commit_request' ? null : m) });
        w.finish();
        return w;
      });
      expect(handN(w, 0)!.status).toBe('failed');
      expect(handN(w, 0)!.failures).toEqual(expect.arrayContaining(['neverAskedToCommit']));
    });

  it('the next hand, after a result shown on the same link: red', () => {
    const w = scenario((i) => {
      let ended = false;
      const w = wire({
        code: `SN${i}`,
        rules: TWO,
        botDelayMs: 600,
        intermissionSeconds: 4,
        map: (m) => (ended && m.t === 'commit_request' ? null : m),
        onTick: (w) => {
          if (w.c.state.lastResult !== null) ended = true;
        },
      });
      for (let k = 0; k < 4_000 && !(w.c.state.matchOver || w.host.phase === 'match_over'); k++) w.step();
      w.finish();
      return w;
    });
    expect(handN(w, 0)!.status).not.toBe('failed');
    expect(handN(w, 1)!.status).toBe('failed');
    expect(handN(w, 1)!.failures).toEqual(expect.arrayContaining(['neverAskedToCommit']));
  });
});

/**
 * Two humans: the phone (seat 0) and H (seat 1), whose commitment is slow. The phone commits in attempt 1 and its link ends
 * while the table waits for H's; the reveal phase begins while it is away. It joins again: behind the welcome come the set
 * and the reveal request again, as an honest host sends them to a returning seat, so the link's first frames about the hand
 * come before the table answers a ping there. The phone's reveal never reaches the table, which starts attempt 2 on the live
 * link, long after pings were answered there. With `dropAsk`, the server keeps that attempt's commit request from the phone
 * and lets the stand-in through.
 */
function rejoinThenRestart(code: string, dropAsk: boolean) {
  let now = 2_000_000;
  const hub = new LoopbackHub();
  const timers: Array<{ at: number; fn: () => void }> = [];
  const host = new TableHost(hub.create('host'), { roomCode: code, rules: ONE, now: () => now, matchId: `m-${code}`, botDelayMs: 0, schedule: (fn, ms) => void timers.push({ at: now + ms, fn }) });
  const opts = { now: () => now, monotonic: () => now };
  let n = 0;
  /** Frames on their way to the phone: each arrives on the next step of the clock, in order. */
  const inFlight: Array<() => void> = [];
  /** A link of the phone's: its reveals never leave the device; the server drops what `down` refuses. */
  const phoneLink = (down: (m: HostMessage) => boolean): Link => {
    const t = hub.create(`phone${n++}`);
    return {
      send: (m) => void (m.t !== 'reveal' && t.send('host', m)),
      onMessage: (cb) => t.onMessage((from, m) => void (from === 'host' && down(m as HostMessage) && inFlight.push(() => cb(m as HostMessage)))),
      close: () => t.close(),
    };
  };
  let link = phoneLink(() => true);
  const phone = new TableClient(link, 'Victim', 'auntie', { userId: 'u-victim' }, opts);
  phone.join();
  const ht = hub.create('h1');
  const held: unknown[] = [];
  let holdH = true;
  const other = new TableClient({ send: (m) => void (holdH && m.t === 'commit' ? held.push(m) : ht.send('host', m)), onMessage: (cb) => ht.onMessage((from, m) => void (from === 'host' && cb(m as HostMessage))), close: () => ht.close() }, 'Other', 'lady', { userId: 'u-other' }, opts);
  other.join();
  host.addBot();
  host.addBot();
  const advance = (ms: number, until?: () => boolean) => {
    for (let i = 0; i < ms / 250 && !until?.(); i++) {
      now += 250;
      for (const x of timers.splice(0).filter((x) => (x.at <= now ? true : (timers.push(x), false)))) x.fn();
      host.tick();
      for (const f of inFlight.splice(0)) f();
      if (now % 1_000 === 0) phone.checkLink();
    }
  };
  host.start();
  advance(250);
  expect(phone.state.ceremony).toBe('committed');
  expect(host.phase).toBe('commit');
  // The phone's link ends; H's commitment then reaches the table, which asks for the reveals.
  link.close();
  holdH = false;
  for (const m of held.splice(0)) ht.send('host', m);
  expect(host.phase).toBe('reveal');
  advance(1_000);
  // The phone joins again; the server keeps attempt 2's commit request from it (`dropAsk`).
  link = phoneLink((m) => !(dropAsk && m.t === 'commit_request' && (m as { attempt?: number }).attempt === 2));
  advance(250);
  phone.rebind(link);
  phone.join();
  advance(30_000, () => (host as unknown as { ceremonyAttempts: number }).ceremonyAttempts === 2 && host.phase === 'playing');
  expect((host as unknown as { ceremonyAttempts: number }).ceremonyAttempts).toBe(2);
  advance(900_000, () => host.phase === 'match_over');
  advance(2_000);
  return phone;
}

const hand0 = (c: TableClient) => {
  const a = c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

describe('a stand-in after a rejoin in the reveal phase', () => {
  it('the commit request of attempt 2 dropped on the live link, the stand-in let through: red (it was amber: the set sent again behind the welcome kept the rule off)', () => {
    const phone = rejoinThenRestart('SJ', true);
    expect(hand0(phone)!.status).toBe('failed');
    expect(hand0(phone)!.failures).toEqual(expect.arrayContaining(['neverAskedToCommit']));
  });

  it('the honest table: it asks attempt 2 of the phone, then stands it in: amber, not red', () => {
    const phone = rejoinThenRestart('SK', false);
    expect(hand0(phone)!.status).toBe('partial');
    expect(hand0(phone)!.failures).toEqual([]);
  });
});

describe('an honest table that stands the phone in', () => {
  it('the phone never reveals: the table starts again, asks it to commit, and stands it in: amber, not red', () => {
    const w = scenario((i) => {
      const w = wire({ code: `SH${i}`, rules: ONE, botDelayMs: 600, upFilter: (m) => m.t !== 'reveal' });
      w.finish();
      return w;
    });
    expect(handN(w, 0)!.status).toBe('partial');
    expect(handN(w, 0)!.caveats).toContain('standIn');
  });
});
