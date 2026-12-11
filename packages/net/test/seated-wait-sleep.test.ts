/**
 * The seated wait (`seatedSince`, `checkSeatedBack`) across a sleep of the phone (found by the round-2 attack on the landing
 * of unit 21: after one sleep the wait never ran out again in that run, amber where main showed red). The server says falsely, right after the
 * commit request, that the seat was opened on another device, keeps the phone's commitment, and holds the deal 60 s while
 * the phone is back at the seat on a live link (pings answered). Once in that time the phone sleeps `sleepMs` (its
 * monotonic clock stands still: a new run of its clock, `seg`), and its link is dropped and joined again on waking. Then
 * the server deals from a share of its own for the seat. `sleepMs=0`: the control (no sleep). Each run fails the hand: a
 * welcome in a later run of the device's clock, or the first ping answered in it on a link the sleep did not end
 * (`drop` false), starts the wait again from then.
 */
import { describe, expect, it } from 'vitest';
import { commitFor, failureKey, caveatKey, type TableClient, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};
export const hand0 = (c: TableClient) => {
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

export function sleepAttack(code: string, sleepMs: number, later: boolean, restart: boolean, drop: boolean): Wire {
  let told = false;
  let dropReq = false;
  let sleepFrom = Number.POSITIVE_INFINITY;
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => 300,
    asleep: (now) => now >= sleepFrom && now < sleepFrom + sleepMs,
    upFilter: (m) => m.t !== 'commit',
    map: (m) => {
      if (dropReq && (m.t === 'commit_request' || m.t === 'commits' || m.t === 'reveal_request')) return null;
      return m;
    },
    after: (m) => {
      if (m.t === 'commit_request' && !told) return (told = true), [{ t: 'disconnected' } as HostMessage];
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
  if (restart) w.restart();
  else {
    w.line.close();
    w.reconnect();
  }
  for (let t = 0; t < 120; t++) {
    h.deadline = null;
    // Seated again for 4 s, then the phone sleeps; on waking its link is gone and it joins again.
    if (t === 8 && sleepMs > 0) sleepFrom = w.clock.now;
    if (sleepMs > 0 && drop && t === 8 + Math.ceil(sleepMs / 500) + 1) w.dropNow(500);
    w.step();
  }
  for (let t = 0; t < 4 && !w.c.state.connected; t++) {
    h.deadline = null;
    w.step();
  }
  hh.onDisconnect = od;
  need(h.phase === 'commit' && w.c.state.connected && !w.c.state.kicked);
  if (later) {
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

describe('the seated wait across a sleep of the phone', () => {
  for (const [sleepMs, drop] of [[0, false], [3_000, true], [3_000, false]] as const)
    for (const later of [false, true])
      for (const restart of [false, true])
        it(`sleep=${sleepMs} drop=${drop} later=${later} restart=${restart}`, () => {
          const w = scenario((i) => sleepAttack(`MS${i}${sleepMs}${drop}${later}${restart}`, sleepMs, later, restart, drop));
          const r = hand0(w.c)!;
          expect(r.status).toBe('failed');
        });
});
