/**
 * The seat taken back while a later attempt, agreed with another device, is in its reveal step (the honest red of the
 * fifth round's honest check, 67 of 712 scenarios of its sweep; red on main too).
 *
 * Hand 0 has two humans: the phone and another player (H), who misses the reveal of attempt 1. The phone commits and
 * reveals in attempt 1 and holds its set. The player opens the seat on a tablet; H is blamed, and the table begins attempt
 * 2, which the tablet commits to. The tablet is slow to reveal, and the player takes the seat back on the phone (resumed
 * from Home) in attempt 2's reveal step. An honest host sends attempt 2's set behind the welcome, and asks for the reveal
 * (`TableHost.onJoin`). The phone still held attempt 1's set, and used to fail the hand ('Host changed the commitments
 * after publishing them'). Now it takes the set as a later attempt's (`laterSet`): the server said another device held
 * the seat after the held set came, and the new set holds neither this device's commitment for the seat nor the one in
 * the held set. It reveals nothing against it, and the table goes on to attempt 3.
 *
 * What the phone still holds the table to (each red on main too):
 *   - a new set that keeps the seat's commitment and changes another seat's (`keep`): it would let the server re-pick
 *     its shares after seeing this device's;
 *   - a different set with no seat-taken notice in between (`noNotice`);
 *   - a deal of attempt 2 from the tablet's share while the phone holds the seat again (`dealOther`): the set came to the
 *     phone while it held the seat, so the table could not deal from that share (`setHere`).
 *
 * And a phone that was stood in (round 7; red on main, amber on the sixth repair): see `standInLater` below, and the set
 * sent late with the deal right behind it (round 8; red on main, amber on the seventh repair): `standInLaterLate`.
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, commitFor, failureKey, LoopbackHub, TableClient, TableHost, type Commitment, type HostMessage, type Link } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const hand0 = (c: TableClient) => {
  const a = c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

interface HostInternals {
  ceremonyAttempts: number;
  seats: Array<{ seat: number; secret?: string; commit?: string }>;
  checkCeremony: () => void;
}

type How = 'honest' | 'twice' | 'keep' | 'noNotice' | 'dealOther';

function run(how: How) {
  let now = 2_000_000;
  const hub = new LoopbackHub();
  const timers: Array<{ at: number; fn: () => void }> = [];
  const host = new TableHost(hub.create('host'), { roomCode: `SL${how}`, rules: withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 }), now: () => now, matchId: `m-SL${how}`, botDelayMs: 0, schedule: (fn, ms) => void timers.push({ at: now + ms, fn }) });
  const hi = host as unknown as HostInternals;
  /** A link whose frames down can be rewritten (`map`) and whose frames up can be dropped. */
  const link = (id: string, drop?: (m: { t: string }) => boolean, map?: (m: HostMessage) => HostMessage | null) => {
    const t = hub.create(id);
    let cb: ((m: HostMessage) => void) | null = null;
    t.onMessage((from, m) => {
      if (from !== 'host' || !cb) return;
      const out = map ? map(m as HostMessage) : (m as HostMessage);
      if (out) cb(out);
    });
    const l: Link = {
      send: (m) => {
        if (!drop?.(m)) t.send('host', m);
      },
      onMessage: (f) => {
        cb = f as (m: HostMessage) => void;
        return () => void (cb = null);
      },
      close: () => t.close(),
    };
    return { link: l, inject: (m: HostMessage) => cb?.(m) };
  };
  const opts = { now: () => now, monotonic: () => now };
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
    }
  };
  const p = link('phone');
  let phone = new TableClient(p.link, 'Victim', 'auntie', { userId: 'u-victim' }, opts);
  phone.join();
  // H misses the reveal of attempt 1 only.
  const q = link('h1', (m) => m.t === 'reveal' && hi.ceremonyAttempts === 1);
  const other = new TableClient(q.link, 'Other', 'lady', { userId: 'u-other' }, opts);
  other.join();
  host.addBot();
  host.addBot();
  host.start();
  advance(2_000, () => phone.state.ceremony === 'revealed');
  expect(host.phase).toBe('reveal');
  expect(phone.state.ceremony).toBe('revealed');
  const set1 = (phone as unknown as { setFor(h: number): Commitment[] | null }).setFor(0)!;
  expect(set1).not.toBeNull();

  if (how === 'noNotice') {
    // No other device: the server sends another set, with another commitment for the seat, on the phone's live link.
    p.inject({ t: 'commits', handNumber: 0, commits: set1.map((c) => ({ seat: c.seat, hash: c.seat === 0 ? 'ab'.repeat(32) : c.hash })) } as HostMessage);
    advance(3_000_000, () => host.phase === 'hand_over' || host.phase === 'match_over');
    advance(2_000);
    return { phone };
  }

  // The player opens the seat on a tablet, which commits to what it is asked and is slow to reveal (never, here).
  const tl = link('tablet', (m) => m.t === 'reveal');
  const tablet = new TableClient(tl.link, 'Victim', 'auntie', { token: phone.state.token ?? undefined, userId: 'u-victim' }, opts);
  tablet.join();
  expect(phone.state.kicked).toBe(true);
  const saved = JSON.parse(JSON.stringify(phone.serialize()));
  // The reveal window runs out: H is blamed, and attempt 2 is begun with the tablet; it commits.
  advance(30_000, () => hi.ceremonyAttempts === 2 && host.phase === 'reveal');
  expect(hi.ceremonyAttempts).toBe(2);
  expect(host.phase).toBe('reveal');
  // The player takes the seat back on the phone in attempt 2's reveal step (resumed from Home).
  const p2 = link('phone2', undefined, (m) =>
    how === 'keep' && m.t === 'commits' ? ({ ...m, commits: m.commits.map((c) => ({ seat: c.seat, hash: c.seat === 0 ? set1.find((x) => x.seat === 0)!.hash : c.hash })) } as HostMessage) : m,
  );
  phone = TableClient.restore(saved, p2.link, 'Victim', 'auntie', { token: saved.state.token, userId: 'u-victim' }, opts);
  phone.join();
  if (how === 'dealOther') {
    // The server deals attempt 2 from the tablet's share while the phone holds the seat again.
    hi.seats[0].secret = (tablet as unknown as { secret: string }).secret;
    hi.seats[1].secret ??= (other as unknown as { secret: string }).secret;
    hi.checkCeremony();
    expect(host.phase).toBe('playing');
    expect(hi.ceremonyAttempts).toBe(2);
  }
  if (how === 'twice') {
    // The player opens the seat on the tablet again (a new session there), which commits to the next attempt; it is dealt.
    advance(1_000);
    const t2 = link('tablet2');
    const again = new TableClient(t2.link, 'Victim', 'auntie', { token: phone.state.token ?? undefined, userId: 'u-victim' }, opts);
    again.join();
    expect(phone.state.kicked).toBe(true);
    // The deal is agreed there; the player takes the seat back on the phone in the middle of the hand.
    advance(60_000, () => host.phase === 'playing');
    expect(host.phase).toBe('playing');
    expect(hi.ceremonyAttempts).toBeGreaterThan(2);
    advance(6_000);
    const back = JSON.parse(JSON.stringify(phone.serialize()));
    phone = TableClient.restore(back, link('phone3').link, 'Victim', 'auntie', { token: back.state.token, userId: 'u-victim' }, opts);
    phone.join();
  }
  advance(3_000_000, () => host.phase === 'hand_over' || host.phase === 'match_over');
  expect(host.phase === 'hand_over' || host.phase === 'match_over').toBe(true);
  advance(2_000);
  return { phone };
}

describe('a later attempt’s set sent behind the welcome, after the seat was taken back', () => {
  it('honest: the phone revealed in attempt 1, the tablet took the seat and committed to attempt 2, the phone took it back in attempt 2’s reveal step: not red', () => {
    const { phone } = run('honest');
    expect(hand0(phone)).toMatchObject({ failures: [] });
    expect(hand0(phone)!.status).toBe('partial');
    expect(hand0(phone)!.caveats).toContain('restarted');
  });

  it('honest: then the tablet takes the seat again and a later attempt is dealt there; the phone takes it back mid-hand: amber, not red', () => {
    const { phone } = run('twice');
    expect(hand0(phone)).toMatchObject({ status: 'partial', failures: [] });
    expect(hand0(phone)!.caveats).toContain('restarted');
  });

  it('control: the new set keeps the seat’s commitment and changes another seat’s: red (commitsChanged)', () => {
    const { phone } = run('keep');
    expect(hand0(phone)!.status).toBe('failed');
    expect(hand0(phone)!.failures).toEqual(expect.arrayContaining(['commitsChanged']));
  });

  it('control: another set with no seat-taken notice before it: red (commitsChanged)', () => {
    const { phone } = run('noNotice');
    expect(hand0(phone)!.status).toBe('failed');
    expect(hand0(phone)!.failures).toEqual(expect.arrayContaining(['commitsChanged']));
  });

  it('control: attempt 2 dealt from the tablet’s share while the phone holds the seat again: red (myCommitAltered)', () => {
    const { phone } = run('dealOther');
    expect(hand0(phone)!.status).toBe('failed');
    expect(hand0(phone)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
  });
});

/**
 * The sixth round's malicious check: a phone that was stood in for attempt 1 holds no share of its own, so `setHere` never
 * marks a later attempt's set it is sent, and the new set's record carried no mark of its own, so the seated wait stopped
 * being measured. The phone's commitment never reaches the table, which stands the seat in for attempt 1; the server sends
 * a false seat-taken notice and the app restarts and resumes. The server then begins attempt 2 without asking the phone
 * (the commit request is dropped), writes seat 0's share itself, sends attempt 2's set on the live link, holds the table in
 * the reveal step for 60 s while the phone holds the seat (`cut`: the link cut every 6 s), and deals from its own share.
 * The set is kept as a later attempt's (`CommitSetRecord.later`), the seated wait goes on being measured against it, and
 * a deal from it a ceremony window or more after the phone was seated again fails the hand (`laterSetHeldBack`). Control
 * (`dropS2`): the set and the reveal request dropped; the seated wait on the held set catches it, as before.
 */
interface WireHost {
  seats: Array<{ seat: number; secret?: string; commit?: string; supplied?: boolean }>;
  checkCeremony(): void;
  beginHand(c?: string, s?: number[]): void;
  phase: string;
  deadline: number | null;
}
const need = (c: boolean) => {
  if (!c) throw new Missed();
};
const SWAP = 'cd'.repeat(32);

function standInLater(code: string, dropS2: boolean, cut: boolean): Wire {
  let dropReq = false;
  let dropSet = false;
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => 300,
    upFilter: (m) => m.t !== 'commit',
    map: (m) => {
      if (dropReq && m.t === 'commit_request') return null;
      if (dropSet && (m.t === 'commits' || m.t === 'reveal_request')) return null;
      return m;
    },
  });
  const h = w.host as unknown as WireHost;
  // The server stalls the table: it moves the ceremony on only where this test says (`cc`).
  const cc = h.checkCeremony.bind(h);
  h.checkCeremony = () => undefined;
  // Until the table stood the seat in; then it publishes attempt 1's set (with seat 1's reveal still to come).
  for (let t = 0; t < 60 && !w.c.state.standIn; t++) w.step();
  if (h.phase === 'commit') {
    const s1 = h.seats[1].secret;
    delete h.seats[1].secret;
    cc();
    h.seats[1].secret = s1;
  }
  w.step();
  need(w.c.state.standIn && h.phase === 'reveal');
  for (let t = 0; t < 2; t++) {
    h.deadline = null;
    w.step();
  }
  need((w.c as unknown as { setFor(h: number): unknown }).setFor(0) !== null);
  // A false seat-taken notice; the app restarts and resumes.
  const hh = w.host as unknown as { onDisconnect: unknown };
  const od = hh.onDisconnect;
  w.line.inject({ t: 'disconnected' } as HostMessage);
  w.step();
  need(w.c.state.kicked);
  hh.onDisconnect = () => undefined;
  w.restart();
  for (let t = 0; t < 4; t++) {
    h.deadline = null;
    w.step();
  }
  need(w.c.state.connected && !w.c.state.kicked);
  // Attempt 2, never asked of the phone; the server writes seat 0's share itself.
  dropReq = true;
  h.beginHand('host_restarted', []);
  h.deadline = null;
  const s0 = h.seats[0];
  s0.commit = commitFor(SWAP);
  delete s0.secret;
  s0.supplied = false;
  dropSet = dropS2;
  cc();
  need(h.phase === 'reveal');
  for (let t = 0; t < 120; t++) {
    h.deadline = null;
    if (cut && t > 0 && t % 12 === 0) w.dropNow(500);
    w.step();
  }
  for (let t = 0; t < 4 && !w.c.state.connected; t++) {
    h.deadline = null;
    w.step();
  }
  hh.onDisconnect = od;
  s0.secret = SWAP;
  cc();
  need(h.phase === 'playing');
  w.finish();
  return w;
}

const wireHand0 = (w: Wire) => hand0(w.c);

describe('a later attempt’s set sent to a phone that was stood in', () => {
  for (const cut of [false, true])
    it(`attack: attempt 2 never asked of the phone, its set sent on the live link, dealt from the server’s own share 60 s later${cut ? ' (the link cut every 6 s)' : ''}: red (myCommitAltered)`, () => {
      const w = scenario((i) => standInLater(`SLL${cut}${i}`, false, cut));
      const set = (w.c as unknown as { setRecord(h: number): { later?: true; seated?: number } | null }).setRecord(0);
      expect(set).toMatchObject({ later: true });
      // (The mark survives the app's storage: the record as saved, read back by a restored client.)
      const saved = JSON.parse(JSON.stringify(w.c.serialize()));
      const quiet: Link = { send: () => undefined, onMessage: () => () => undefined, close: () => undefined };
      const back = TableClient.restore(saved, quiet, 'Back');
      expect((back as unknown as { setRecord(h: number): unknown }).setRecord(0)).toMatchObject({ later: true });
      expect(wireHand0(w)!.status).toBe('failed');
      expect(wireHand0(w)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
    });

  it('control: the same with the set and the reveal request dropped: red (commitChangedAfter)', () => {
    const w = scenario((i) => standInLater(`SLD${i}`, true, false));
    expect(wireHand0(w)!.status).toBe('failed');
    expect(wireHand0(w)!.failures).toEqual(expect.arrayContaining(['commitChangedAfter']));
  });
});

/**
 * The seventh round's malicious check: the same stood-in phone, but the server holds the table in attempt 1's reveal step
 * for 30 s while the phone is seated again (its held set's seated mark reaches 2), and only then begins attempt 2 without
 * asking the phone, writes seat 0's share itself, and sends the later set with the deal right behind it (`late`), before
 * any ping is answered. The new set's record used to start with no seated mark, so the deal was amber (red on main). Its
 * wait runs from the same welcome as the held set's (`seatedSince`), so the new record keeps the mark the held one had
 * reached. `lateCtl`: a few steps (an answered ping) between the set and the deal. `lateDrop`: the table answers the
 * phone's pings only for the first 4 s of the hold, so nothing measures the wait: amber, saying so (`waitUnanswered`).
 */
type Late = 'late' | 'lateCtl' | 'lateDrop';
function standInLaterLate(code: string, mode: Late, cut: boolean): Wire {
  let dropReq = false;
  let dropPong = false;
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => 300,
    upFilter: (m) => m.t !== 'commit',
    map: (m) => {
      if (dropReq && m.t === 'commit_request') return null;
      if (dropPong && m.t === 'pong') return null;
      return m;
    },
  });
  const h = w.host as unknown as WireHost;
  const cc = h.checkCeremony.bind(h);
  h.checkCeremony = () => undefined;
  for (let t = 0; t < 60 && !w.c.state.standIn; t++) w.step();
  if (h.phase === 'commit') {
    const s1 = h.seats[1].secret;
    delete h.seats[1].secret;
    cc();
    h.seats[1].secret = s1;
  }
  w.step();
  need(w.c.state.standIn && h.phase === 'reveal');
  for (let t = 0; t < 2; t++) {
    h.deadline = null;
    w.step();
  }
  need((w.c as unknown as { setFor(h: number): unknown }).setFor(0) !== null);
  const hh = w.host as unknown as { onDisconnect: unknown };
  const od = hh.onDisconnect;
  w.line.inject({ t: 'disconnected' } as HostMessage);
  w.step();
  need(w.c.state.kicked);
  hh.onDisconnect = () => undefined;
  w.restart();
  for (let t = 0; t < 4; t++) {
    h.deadline = null;
    w.step();
  }
  need(w.c.state.connected && !w.c.state.kicked);
  // The table held in attempt 1's reveal step for 30 s, the phone seated with the old (away) set.
  for (let t = 0; t < 60; t++) {
    h.deadline = null;
    if (mode === 'lateDrop' && t === 8) dropPong = true;
    if (cut && t > 0 && t % 12 === 0) w.dropNow(500);
    w.step();
  }
  for (let t = 0; t < 4 && !w.c.state.connected; t++) {
    h.deadline = null;
    w.step();
  }
  need(w.c.state.connected && !w.c.state.kicked);
  if (mode !== 'lateDrop') need((w.c as unknown as { setRecord(h: number): { seated?: number } | null }).setRecord(0)?.seated === 2);
  // Attempt 2, never asked of the phone; the server writes seat 0's share itself.
  dropReq = true;
  h.beginHand('host_restarted', []);
  h.deadline = null;
  const s0 = h.seats[0];
  s0.commit = commitFor(SWAP);
  delete s0.secret;
  s0.supplied = false;
  cc();
  need(h.phase === 'reveal');
  if (mode === 'lateCtl')
    for (let t = 0; t < 6; t++) {
      h.deadline = null;
      w.step();
    }
  hh.onDisconnect = od;
  s0.secret = SWAP;
  cc();
  need(h.phase === 'playing');
  dropPong = false;
  w.finish();
  return w;
}

describe('a later attempt’s set sent late to a phone that was stood in, the deal right behind it', () => {
  for (const cut of [false, true]) {
    it(`attack: held 30 s seated, then the set and the deal in one step${cut ? ' (the link cut every 6 s)' : ''}: red (myCommitAltered)`, () => {
      const w = scenario((i) => standInLaterLate(`R7LLlate${cut}${i}`, 'late', cut));
      expect((w.c as unknown as { setRecord(h: number): { later?: true; seated?: number } | null }).setRecord(0)).toMatchObject({ later: true, seated: 2 });
      expect(wireHand0(w)!.status).toBe('failed');
      expect(wireHand0(w)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
    });
    it(`control: an answered ping between the set and the deal${cut ? ' (the link cut every 6 s)' : ''}: red (myCommitAltered)`, () => {
      const w = scenario((i) => standInLaterLate(`R7LLlateCtl${cut}${i}`, 'lateCtl', cut));
      expect(wireHand0(w)!.status).toBe('failed');
      expect(wireHand0(w)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
    });
    it(`the stated limit: the table stops answering the phone’s pings 4 s into the hold${cut ? ' (the link cut every 6 s)' : ''}: amber, saying it stopped answering while the phone waited`, () => {
      const w = scenario((i) => standInLaterLate(`R7LLlateDrop${cut}${i}`, 'lateDrop', cut));
      expect(wireHand0(w)).toMatchObject({ status: 'partial', failures: [] });
      expect(wireHand0(w)!.caveats).toContain('waitUnanswered');
    });
  }
});
