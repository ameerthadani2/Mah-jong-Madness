/**
 * The seat opened on another device while the deal is agreed, and a later attempt agreed there (the honest red of the
 * multi-human harness, seed 5685, red on main too).
 *
 * Hand 0 has two humans: the phone and another player (H), who is slow to reveal. The phone is sent the set of
 * commitments of an attempt. Then the player opens the seat on a tablet, H misses the reveal, and the table restarts the
 * deal: the tablet, which holds the seat, commits to the next attempt, and that attempt is dealt. The player takes the seat
 * back on the phone in the middle of the hand. The phone holds the set of the earlier attempt and was told of no later one:
 * an honest table asks the device that holds the seat. It used to compare that set with the dealt attempt's and fail the
 * hand ('Commitment for seat N changed after the fact'); now the hand is amber (`shareElsewhere`, `restarted`).
 *
 * What the phone still holds the table to: the set of the attempt that was dealt, a deal from its own share of an earlier
 * attempt, and a later attempt begun while it held the seat again for two ceremony windows.
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, commitFor, failureKey, LoopbackHub, TableClient, TableHost, type HostMessage, type Link } from '../src/index';
import { cleanSetMarks } from '../src/clientrecords';
import { seededDeals } from './support';

seededDeals();

/** The verdict on hand 0. */
const hand0 = (c: TableClient) => {
  const a = c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

interface HostInternals {
  ceremonyAttempts: number;
  seats: Array<{ seat: number; secret?: string; commit?: string }>;
  checkCeremony: () => void;
}

/**
 * The table: the phone (seat 0), H (seat 1) and two bots, on one fake clock. Each link's messages to the table can be held
 * back. H never reveals in attempt 1. `how`:
 *   revealed : the phone revealed in attempt 1 when the tablet takes the seat;
 *   stoodIn  : the phone's commitment was held up past the commit window of attempt 1: the table stood the seat in, and the
 *              phone holds that attempt's set (as in seed 5685, where the phone was stood in after a server restart);
 *   ownShare : as `stoodIn`, but the server deals attempt 2 from the phone's own attempt-1 share (its own making: an honest
 *              host makes every attempt's shares afresh), keeping the tablet's commitment from the table.
 */
function run(how: 'revealed' | 'stoodIn' | 'ownShare') {
  let now = 2_000_000;
  const hub = new LoopbackHub();
  const timers: Array<{ at: number; fn: () => void }> = [];
  const host = new TableHost(hub.create('host'), { roomCode: `SO${how}`, rules: withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 }), now: () => now, matchId: `m-SO${how}`, botDelayMs: 0, schedule: (fn, ms) => void timers.push({ at: now + ms, fn }) });
  const hi = host as unknown as HostInternals;
  const slowLink = (id: string, drop?: (m: { t: string }) => boolean) => {
    const t = hub.create(id);
    const queue: unknown[] = [];
    let hold = false;
    const link: Link = {
      send: (m) => {
        if (drop?.(m)) return;
        if (hold) queue.push(m);
        else t.send('host', m);
      },
      onMessage: (cb) => t.onMessage((from, m) => void (from === 'host' && cb(m as HostMessage))),
      close: () => t.close(),
    };
    return {
      link,
      holdUp: () => void (hold = true),
      flush: () => {
        hold = false;
        for (const m of queue.splice(0)) t.send('host', m);
      },
    };
  };
  const opts = { now: () => now, monotonic: () => now };
  let each = () => {};
  const advance = (ms: number, until?: () => boolean) => {
    for (let i = 0; i < ms / 250 && !until?.(); i++) {
      now += 250;
      for (const x of timers.splice(0).filter((x) => {
        if (x.at <= now) return true;
        timers.push(x);
        return false;
      }))
        x.fn();
      host.tick();
      each();
    }
  };
  const p = slowLink('phone');
  let phone = new TableClient(p.link, 'Victim', 'auntie', { userId: 'u-victim' }, opts);
  phone.join();
  // H's reveal of attempt 1 never leaves its device.
  const q = slowLink('h1', (m) => m.t === 'reveal');
  const other = new TableClient(q.link, 'Other', 'lady', { userId: 'u-other' }, opts);
  other.join();
  host.addBot();
  host.addBot();
  const late = how !== 'revealed';
  if (late) p.holdUp();
  host.start();
  if (late) {
    // The phone's commitment is held up past the commit window: the table stands the seat in, publishes the set, and asks
    // for the reveals. (The commitment that comes late is refused.)
    advance(11_000, () => host.phase === 'reveal');
    p.flush();
  }
  expect(host.phase).toBe('reveal');
  expect((phone as unknown as { setFor(h: number): unknown }).setFor(0)).not.toBeNull();
  if (!late) expect(phone.state.ceremony).toBe('revealed');
  // The player opens the seat on a tablet, which commits and reveals to whatever it is asked.
  const tl = slowLink('tablet', (m) => how === 'ownShare' && m.t === 'commit');
  const tablet = new TableClient(tl.link, 'Victim', 'auntie', { token: phone.state.token ?? undefined, userId: 'u-victim' }, opts);
  tablet.join();
  expect(phone.state.kicked).toBe(true);
  const saved = JSON.parse(JSON.stringify(phone.serialize()));
  if (how === 'ownShare') {
    const mine = (phone as unknown as { secret: string }).secret;
    let done = false;
    each = () => {
      if (done || hi.ceremonyAttempts !== 2 || host.phase !== 'commit') return;
      done = true;
      hi.seats[0].secret = mine;
      hi.seats[0].commit = commitFor(mine);
      hi.checkCeremony();
    };
  }
  // The reveal window runs out: H is blamed, and attempt 2 is agreed with the tablet.
  advance(30_000, () => hi.ceremonyAttempts === 2 && host.phase === 'playing');
  expect(hi.ceremonyAttempts).toBe(2);
  expect(host.phase).toBe('playing');
  // The tablet plays for a while; then the player takes the seat back on the phone (resumed from Home).
  advance(6_000);
  const p2 = slowLink('phone2');
  phone = TableClient.restore(saved, p2.link, 'Victim', 'auntie', { token: saved.state.token, userId: 'u-victim' }, opts);
  phone.join();
  advance(600_000, () => host.phase === 'hand_over' || host.phase === 'match_over');
  expect(host.phase === 'hand_over' || host.phase === 'match_over').toBe(true);
  advance(2_000);
  return { phone, host };
}

describe('a set of an earlier attempt, held while another device agreed a later one', () => {
  it('the phone was stood in for attempt 1 and holds its set; the tablet took the seat, attempt 2 was agreed there and dealt; the phone took the seat back mid-hand: amber (shareElsewhere, restarted), not red', () => {
    const { phone } = run('stoodIn');
    expect(hand0(phone)).toMatchObject({ status: 'partial', failures: [] });
    expect(hand0(phone)!.caveats).toEqual(expect.arrayContaining(['shareElsewhere', 'restarted', 'standIn']));
  });

  it('the phone revealed in attempt 1, then the same: amber, not red', () => {
    const { phone } = run('revealed');
    expect(hand0(phone)).toMatchObject({ status: 'partial', failures: [] });
    expect(hand0(phone)!.caveats).toContain('restarted');
  });

  it('control: the server deals attempt 2 from the phone’s own attempt-1 share: the set is still held to the deal (red)', () => {
    const { phone } = run('ownShare');
    expect(hand0(phone)!.status).toBe('failed');
    expect(hand0(phone)!.failures).toEqual(expect.arrayContaining(['commitChangedAfter']));
  });

  it('control: the set of the dealt attempt is still held to the deal; a set not marked away, or marked with a two-window wait, too', () => {
    const c = phoneFor(run('stoodIn').phone);
    const audit = c.state.audits.find((x) => x.audit.handNumber === 0)!.audit;
    const set = c.setRecord(0)!;
    expect(set).toMatchObject({ attempt: 1, away: true });
    const ok = (x: object) => c.setOfOtherAttempt(0, audit, true, x);
    expect(ok({})).toBe(true);
    expect(ok({ attempt: 2 })).toBe(false);
    expect(ok({ away: undefined })).toBe(false);
    expect(ok({ seated: 2 })).toBe(false);
    expect(ok({ seated: 1 })).toBe(true);
    expect(ok({ attempt: undefined })).toBe(false);
  });
});

/** The client's own judgment of a held set, with its marks changed (`patch`), for the controls. */
function phoneFor(phone: TableClient) {
  const c = phone as unknown as { state: TableClient['state']; setRecord(h: number): Record<string, unknown> | null; setOfOtherAttempt(h: number, a: unknown, ok: boolean): boolean };
  return {
    state: c.state,
    setRecord: (h: number) => c.setRecord(h),
    setOfOtherAttempt(h: number, audit: unknown, ok: boolean, patch: object) {
      const set = c.setRecord(h)!;
      const keep = { ...set };
      Object.assign(set, patch);
      for (const [k, v] of Object.entries(patch)) if (v === undefined) delete set[k];
      try {
        return c.setOfOtherAttempt(h, audit, ok);
      } finally {
        for (const k of Object.keys(set)) delete set[k];
        Object.assign(set, keep);
      }
    },
  };
}

describe('the marks of a held set, in the saved record', () => {
  it('only a positive whole attempt, true, and 1 or 2 are read back; an older set without them loads as before', () => {
    expect(cleanSetMarks({ hand: 0, commits: [], attempt: 2, away: true, seated: 1 })).toEqual({ attempt: 2, away: true, seated: 1 });
    expect(cleanSetMarks({ hand: 0, commits: [], attempt: 3, later: true, seated: 2 })).toEqual({ attempt: 3, later: true, seated: 2 });
    expect(cleanSetMarks({ hand: 0, commits: [], attempt: 0, away: 'yes', later: 1, seated: 3 })).toEqual({});
    expect(cleanSetMarks({ hand: 0, commits: [] })).toEqual({});
  });
});
