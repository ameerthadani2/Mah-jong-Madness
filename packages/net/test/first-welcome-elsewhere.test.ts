/**
 * An honest table, a phone whose first welcome never came: the match starts, and before the welcome reaches the phone
 * the account opens the seat on another device, which commits to the deal's first attempt. The player then resumes on
 * the phone from Home (the app restored from a record that holds no match), and the app sits in the background while the
 * other device's share is revealed by nobody: the table starts the deal again and stands the seat in. The phone's first
 * word of the hand is attempt 2's commit request. It knows nothing of the table before its first welcome, as a phone with
 * no record: no failure that the table never asked it to commit to attempt 1 (the hand is amber, stood in).
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { failureKey, LoopbackHub, TableClient, TableHost, transportLink, type Link } from '../src/index';
import { seededDeals } from './support';

seededDeals();
const RULES = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });

describe("a phone whose first welcome was lost while another device took the seat", () => {
  it('is not failed for attempts it was never asked to commit to', () => {
    let now = 9_000_000;
    const timers: Array<{ at: number; fn: () => void }> = [];
    const hub = new LoopbackHub();
    const host = new TableHost(hub.create('host'), { roomCode: 'FWE', rules: RULES, matchId: 'm-FWE', now: () => now, botDelayMs: 400, verifiedUserIds: true, schedule: (fn, ms) => void timers.push({ at: now + ms, fn }), intermissionSeconds: 3 });
    let n = 0;
    // A link whose frames wait until `open.flush` (the app in the background), or never reach the app (`lost`).
    const open = (mode: 'live' | 'held' | 'lost') => {
      const base = transportLink(hub.create(`p${n++}`), 'host');
      const queue: unknown[] = [];
      let cb: ((m: unknown) => void) | null = null;
      base.onMessage((m) => {
        if (mode === 'lost') return;
        if (mode === 'held') queue.push(m);
        else cb?.(m);
      });
      const link: Link = { ...base, onMessage: (f) => ((cb = f as (m: unknown) => void), () => void (cb = null)) };
      return { link, live: () => void (mode = 'live'), flush: () => queue.splice(0).forEach((m) => cb?.(m)) };
    };
    const opts = { now: () => now, monotonic: () => now };
    const step = (ms = 100) => {
      for (let t = 0; t < ms; t += 100) {
        now += 100;
        for (const x of timers.filter((y) => y.at <= now)) {
          timers.splice(timers.indexOf(x), 1);
          x.fn();
        }
        host.tick();
      }
    };
    // The phone joins; its welcome, and everything after it on this link, never reach it.
    const a1 = open('lost');
    const A1 = new TableClient(a1.link, 'Victim', undefined, { userId: 'user-A' }, opts);
    A1.join(0);
    const h = open('held');
    const H = new TableClient(h.link, 'Other', undefined, { userId: 'user-H' }, opts);
    H.join(1);
    host.addBot();
    host.addBot();
    host.start();
    step(300);
    expect(host.phase).toBe('commit');
    // The account opens the seat on device B, which commits to attempt 1.
    const B = new TableClient(open('live').link, 'Victim', undefined, { userId: 'user-A' }, opts);
    B.join();
    step(300);
    // The player resumes on the phone from Home: the app restored from its record, which holds no match.
    const saved = JSON.parse(JSON.stringify(A1.serialize()));
    expect(saved.state.matchId ?? null).toBe(null);
    const a2 = open('held');
    const A2 = TableClient.restore(saved, a2.link, 'Victim', undefined, { userId: 'user-A' }, opts);
    A2.join();
    step(300);
    // (The other human commits late: the reveal begins only now, with the seat on the phone.)
    h.flush();
    h.live();
    // The app sits in the background: the table, owed a reveal for the other device's share, starts the deal again,
    // asks the phone (which does not answer yet), and stands the seat in.
    for (let k = 0; k < 400 && host.phase !== 'playing'; k++) step();
    expect(host.phase).toBe('playing');
    a2.flush();
    const tamper = [...((A2 as unknown as { tamper: Map<number, string[]> }).tamper.get(0) ?? [])];
    expect(tamper.map(failureKey)).not.toContain('skippedFirstAttempts');
    expect(tamper).toEqual([]);
    // (Stood in for attempt 2, the first it heard of.)
    expect(A2.serialize().records.find((r) => r.hand === 0)?.attempts.map((a) => [a.n, a.stoodIn])).toEqual([[2, true]]);
  });
});
