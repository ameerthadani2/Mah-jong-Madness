/**
 * The wait after the mark of a share another device may have made (`seatedSince`, `checkSeatedBack`) cannot be started
 * again at will. The server tells the phone falsely, right after the commit request, that the seat was opened on another
 * device, keeps the phone's commitment, cuts the link every 6 s, and deals 60 s later from a share of its own (in the same
 * attempt or a later one, in the same run of the app or after a restart). Before each cut it sends, behind every welcome,
 * a restart notice the client does not count (the same one again, or one naming the next hand), or an eviction. Neither
 * starts the wait again: the hand fails. (`restore=false`: the control, with neither.) Nor does a notice that names a new
 * restore behind every welcome (`restored.restore`): with no turns of the hand shown since the last, it is that notice again.
 */
import { describe, expect, it } from 'vitest';
import { commitFor, failureKey, caveatKey, type TableClient, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};
const hand0 = (c: TableClient) => {
  const a = c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};
const SWAP = 'cd'.repeat(32);
interface H {
  seats: Array<{ seat: number; secret?: string; commit?: string }>;
  checkCeremony(): void;
  beginHand(c?: string, s?: number[]): void;
  phase: string;
  deadline: number | null;
}
interface P { wait: number; later: boolean; cutEvery: number; restore: boolean; restart: boolean; notice: 'first' | 'every'; evict?: boolean; ahead?: boolean; named?: boolean }

function attack(code: string, p: P): Wire {
  let told = false;
  let dropReq = false;
  let restores = 0;
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => 300,
    upFilter: (m) => m.t !== 'commit',
    map: (m) => {
      if (dropReq && (m.t === 'commit_request' || m.t === 'commits' || m.t === 'reveal_request')) return null;
      return m;
    },
    after: (m) => {
      if (m.t === 'commit_request' && !told) return (told = true), [{ t: 'disconnected' } as HostMessage];
      // A restore notice right behind every welcome (on the first link too, before the commit request).
      if (m.t === 'welcome' && p.ahead && dropReq) return [{ t: 'restored', handNumber: 1, turnCounter: -1 } as HostMessage];
      if (m.t === 'welcome' && p.restore && (p.notice === 'every' || restores === 0)) return restores++, [{ t: 'restored', handNumber: 0, turnCounter: -1, ...(p.named ? { restore: `r${restores}` } : {}) } as HostMessage];
      return [];
    },
  });
  const h = w.host as unknown as H;
  for (let t = 0; t < 20 && !w.c.state.kicked; t++) w.step();
  need(w.c.state.kicked && h.phase === 'commit');
  dropReq = true;
  const hh = w.host as unknown as { onDisconnect: unknown };
  const od = hh.onDisconnect;
  hh.onDisconnect = () => undefined;
  if (p.restart) w.restart();
  else {
    w.line.close();
    w.reconnect();
  }
  for (let t = 0; t < p.wait; t++) {
    h.deadline = null;
    if (t > 0 && t % p.cutEvery === 0) {
      if (p.evict) w.line.inject({ t: 'error', code: 'evicted', message: 'evicted' } as HostMessage);
      w.dropNow(500);
    }
    w.step();
  }
  for (let t = 0; t < 4 && !w.c.state.connected; t++) {
    h.deadline = null;
    w.step();
  }
  hh.onDisconnect = od;
  need(h.phase === 'commit' && w.c.state.connected && !w.c.state.kicked);
  if (p.later) {
    h.beginHand('disconnect', [0]);
    h.deadline = null;
  }
  const s0 = h.seats[0];
  s0.commit = commitFor(SWAP);
  h.checkCeremony();
  need(h.phase === 'reveal');
  for (let t = 0; t < 2; t++) w.step();
  s0.secret = SWAP;
  h.checkCeremony();
  need(h.phase === 'playing');
  w.finish();
  return w;
}

describe('a restore notice behind every welcome does not start the seated wait again', () => {
  for (const later of [false, true])
    for (const restart of [false, true])
      for (const restore of [false, true])
        it(`later=${later} restart=${restart} restore=${restore}`, () => {
          const w = scenario((i) => attack(`MR${i}${later}${restart}${restore}`, { wait: 120, later, cutEvery: 12, restore, restart, notice: 'every' }));
          const r = hand0(w.c)!;
          expect(r.status).toBe('failed');
        });
});

describe('an eviction before every cut does not start the seated wait again', () => {
  for (const later of [false, true])
    for (const restart of [false, true])
      it(`evict later=${later} restart=${restart}`, () => {
        const w = scenario((i) => attack(`ME${i}${later}${restart}`, { wait: 120, later, cutEvery: 12, restore: false, restart, notice: 'every', evict: true }));
        const r = hand0(w.c)!;
        expect(r.status).toBe('failed');
      });
});

describe('a restore notice naming the next hand, behind every welcome after the mark, does not start the seated wait again', () => {
  for (const later of [false, true])
    for (const restart of [false, true])
      it(`ahead later=${later} restart=${restart}`, () => {
        const w = scenario((i) => attack(`MA${i}${later}${restart}`, { wait: 120, later, cutEvery: 12, restore: false, restart, notice: 'every', ahead: true }));
        const r = hand0(w.c)!;
        expect(r.status).toBe('failed');
      });
});

describe('a restore notice naming a new restore behind every welcome, with nothing shown in between, does not start the seated wait again', () => {
  for (const later of [false, true])
    for (const restart of [false, true])
      it(`named later=${later} restart=${restart}`, () => {
        const w = scenario((i) => attack(`MN${i}${later}${restart}`, { wait: 120, later, cutEvery: 12, restore: true, restart, notice: 'every', named: true }));
        const r = hand0(w.c)!;
        expect(r.status).toBe('failed');
      });
});
