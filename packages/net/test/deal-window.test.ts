/**
 * A deal held back from the phone while it waits for it (the N1 family's hold from the deal: the long-run seed 107439,
 * mixed seed 107001).
 *
 * The phone committed and revealed; the table dealt and played the hand while the server held its states back on the
 * link, answering the phone's pings, until the link ended. Nothing told the phone the deal had happened: a table may take
 * a while to agree a deal (another player slow to reveal), so the table's moves were judged as made while it was away
 * (amber). But each step of the ceremony lasts at most the protocol's window (`CEREMONY_WINDOW_MS`, 10 s): then the table
 * deals, sends the next step, or starts again, and tells every seat. So an answer to a ping the phone sent more than that
 * (and `STALL_SLACK_MS`) after it last heard about the ceremony, or was welcomed, with nothing about the deal in between,
 * says the table had moved on and held it back: every move it then plays for the seat in that hand fails it.
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { CEREMONY_WINDOW_MS, failureKey, LoopbackHub, STALL_SLACK_MS, TableClient, TableHost, type HostMessage, type Link } from '../src/index';
import { Missed, scenario, seededDeals, testLimit } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const NORMAL = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))] } : null;
};

/**
 * Normal, one hand. The server holds back every state and clock frame of hand 0 on the phone's first link, answering its
 * pings; `endMs` after the phone revealed its share it says the seat was opened on another device (it then sends that
 * link nothing more about the table), and the player resumes the table from Home 3 s later. The table times the seat out.
 */
function dealHeld(code: string, endMs: number, failed = false) {
  let revealedAt: number | null = null;
  let told = false;
  let sent = false;
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    hold: (m, w) => w.line.id === 'p0' && (m.t === 'state' || m.t === 'clock'),
    onTick: (w) => {
      if (revealedAt === null && w.c.state.ceremony === 'revealed') revealedAt = w.clock.now;
      // (`failed`: 1 s after the reveal the server says the deal could not be agreed, though no attempt ran out.)
      if (failed && revealedAt !== null && !sent && w.clock.now >= revealedAt + 1_000) {
        sent = true;
        w.line.inject({ t: 'error', code: 'ceremony_failed', message: 'The deal could not be agreed.' } as HostMessage);
      }
      if (revealedAt !== null && !told && w.clock.now >= revealedAt + endMs) {
        told = true;
        w.line.inject({ t: 'disconnected' } as HostMessage);
      }
    },
  });
  // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  w.dealt();
  for (let k = 0; k < 400 && !told; k++) w.step();
  need(told && w.c.state.kicked);
  for (let k = 0; k < 6; k++) w.step();
  w.restart();
  w.finish();
  need(w.judged().length > 0);
  return w;
}

describe('a deal held back from a phone that waits for it, its pings answered, then the link ends', () => {
  it(`held 40 s after the phone revealed (longer than the ${CEREMONY_WINDOW_MS / 1000} s window and the slack): red heldFrame (it was amber)`, () => {
    const w = scenario((i) => dealHeld(`DW${i}`, 40_000));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('the same with a false `ceremony_failed` 1 s after the reveal: the wait goes on from the end of the retry pause, red heldFrame (it was amber)', () => {
    const w = scenario((i) => dealHeld(`DF${i}`, 40_000, true));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('the stated limit: the link ends 8 s after the reveal, within the window: amber (a deal still being agreed looks the same)', () => {
    expect(8_000).toBeLessThan(CEREMONY_WINDOW_MS + STALL_SLACK_MS);
    const w = scenario((i) => dealHeld(`DL${i}`, 8_000));
    expect(hand0(w)!.status).toBe('partial');
    expect(hand0(w)!.failures).toEqual([]);
  });
});

/**
 * Two humans and two bots on one clock, pinging the table once a second. The other human commits but never reveals: the
 * table starts the deal again after its window, stands that seat in, and deals. `ceremony` collects, per seat link, when
 * each ceremony frame (and the deal's first state) reached it.
 */
function slowCeremony() {
  let now = 2_000_000;
  const hub = new LoopbackHub();
  const timers: Array<{ at: number; fn: () => void }> = [];
  const host = new TableHost(hub.create('host'), { roomCode: 'SLOW', rules: NORMAL, now: () => now, matchId: 'm-SLOW', botDelayMs: 0, schedule: (fn, ms) => void timers.push({ at: now + ms, fn }) });
  const seen: number[] = [];
  const link = (id: string, onFrame?: (m: HostMessage) => void, drop?: (m: { t: string }) => boolean): Link => {
    const t = hub.create(id);
    return {
      send: (m) => {
        if (!drop?.(m)) t.send('host', m);
      },
      onMessage: (cb) =>
        t.onMessage((from, m) => {
          if (from !== 'host') return;
          onFrame?.(m as HostMessage);
          cb(m as HostMessage);
        }),
      close: () => t.close(),
    };
  };
  const opts = { now: () => now, monotonic: () => now };
  const ceremonyFrame = (m: HostMessage) => m.t === 'commit_request' || m.t === 'commits' || m.t === 'reveal_request' || m.t === 'stand_in' || (m.t === 'state' && m.view.turnCounter === 0);
  const phone = new TableClient(link('phone', (m) => void (ceremonyFrame(m) && seen.push(now))), 'Victim', 'auntie', { userId: 'u-victim' }, opts);
  phone.join();
  // The other human never reveals.
  const other = new TableClient(link('h1', undefined, (m) => m.t === 'reveal'), 'Other', 'lady', { userId: 'u-other' }, opts);
  other.join();
  host.addBot();
  host.addBot();
  host.start();
  for (let i = 0; i < 400 && host.phase !== 'playing'; i++) {
    now += 500;
    for (const t of timers.splice(0).filter((x) => (x.at <= now ? true : (timers.push(x), false)))) t.fn();
    host.tick();
    if (now % 1_000 === 0) {
      phone.checkLink();
      other.checkLink();
    }
  }
  // A few more seconds of play, the pings still answered.
  for (let i = 0; i < 20; i++) {
    now += 500;
    host.tick();
    if (now % 1_000 === 0) phone.checkLink();
  }
  return { host, phone, seen };
}

describe('an honest table slow to agree a deal', () => {
  it('another human commits and never reveals: the table starts again after its window, and every step reaches the phone within the window and a tick of the last', () => {
    const r = slowCeremony();
    expect(r.host.phase).toBe('playing');
    expect((r.host as unknown as { ceremonyAttempts: number }).ceremonyAttempts).toBe(2);
    expect(r.seen.length).toBeGreaterThan(3);
    for (let i = 1; i < r.seen.length; i++) expect(r.seen[i] - r.seen[i - 1]).toBeLessThanOrEqual(CEREMONY_WINDOW_MS + 500);
    // Nothing held is noted on the phone.
    expect((r.phone as unknown as { plays: Array<{ hand: number; held?: number }> }).plays.find((p) => p.hand === 0)?.held).toBeUndefined();
  });
});

/**
 * An honest table that gives up on hand 0's deal (`failCeremony`, as when its attempts run out) once the phone has heard
 * the commit request (`at: 'commit'`) or revealed (`'reveal'`): it says so (`ceremony_failed`), waits its retry pause and
 * asks again on its next tick. The phone's link takes `lag` ms each way; it pings the table once a second all the while.
 */
function honestFailure(code: string, at: 'commit' | 'reveal', lag: number) {
  let failed = false;
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    delay: () => lag,
    up: () => lag,
    onTick: (w) => {
      const h = w.host as unknown as { phase: string; failCeremony(message: string): void };
      if (failed) return;
      if ((at === 'commit' && (h.phase === 'commit' || h.phase === 'reveal') && w.c.state.ceremony === 'committed') || (at === 'reveal' && h.phase === 'reveal' && w.c.state.ceremony === 'revealed')) {
        failed = true;
        h.failCeremony('The deal could not be agreed.');
      }
    },
  });
  for (let k = 0; k < 400 && !failed; k++) w.step();
  need(failed);
  w.finish();
  return w;
}

describe('an honest table that gives up on a deal and tries again after its pause', () => {
  for (const at of ['commit', 'reveal'] as const)
    for (const lag of [800, 2_000])
      it(`given up after the ${at}, links of ${lag} ms: the deal comes, and the phone notes nothing held`, () => {
        const w = scenario((i) => honestFailure(`HF${at}${lag}${i}`, at, lag));
        expect(hand0(w)).not.toBeNull();
        expect(w.host.phase).not.toBe('lobby');
        // (The audit fails the hand all the same: the table ran attempt 1 again, which an honest one never needs to, as
        // its attempts never run out honestly, `MAX_CEREMONY_ATTEMPTS`. Only the wait is under test here.)
        expect(hand0(w)!.failures.includes('heldFrame')).toBe(false);
        expect((w.c as unknown as { plays: Array<{ hand: number; held?: number }> }).plays.find((p) => p.hand === 0)?.held).toBeUndefined();
      }, testLimit(30_000));
});

const TWO = withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 });
const handN = (w: Wire, h: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === h);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))] } : null;
};

/**
 * Two hands. The server keeps the table it wrote at hand 0's result (its storage lags: the next write, of hand 1's deal,
 * never lands) and restarts once the phone has revealed its share for hand 1. The restored table is between hands again
 * and waits out its whole intermission (`intermission` s, which the protocol does not fix) before it deals hand 1 anew;
 * the phone, seated again, answers pings all the while. The player never moves: the table plays the seat. With `fake`, the server instead sends hand 0's result again
 * behind no restart notice, holds every state of hand 1 back on the link until 90 s after the reveal, then says the seat
 * was opened on another device; the player resumes from Home.
 */
function restoredAtResult(code: string, intermission: number, fake = false) {
  let atResult: unknown = null;
  let result: HostMessage | null = null;
  let revealedAt: number | null = null;
  let done = false;
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 700,
    // (The phone's messages take a second to reach the table: its share is on the way when the server restarts.)
    up: () => 1_000,
    // (The player never moves: the table plays the seat on its clock, and each of those moves is judged.)
    think: () => Number.POSITIVE_INFINITY,
    intermissionSeconds: intermission,
    hold: (m, w) => fake && w.line.id === 'p0' && revealedAt !== null && (m.t === 'state' || m.t === 'clock'),
    onTick: (w) => {
      const h = w.host as unknown as { phase: string; snapshot: { handNumber: number }; serialize(): unknown };
      if (atResult === null && h.phase === 'hand_over') atResult = JSON.parse(JSON.stringify(h.serialize()));
      if (result === null && w.c.state.lastResult !== null) result = { t: 'hand_over', result: w.c.state.lastResult, audit: w.c.state.lastAudit!, view: w.c.state.view! } as HostMessage;
      const rec = (w.c as unknown as { records: Array<{ hand: number; attempts: Array<{ revealed: boolean }> }> }).records.find((r) => r.hand === 1);
      if (revealedAt === null && h.phase === 'reveal' && rec?.attempts.some((a) => a.revealed)) revealedAt = w.clock.now;
    },
  });
  for (let k = 0; k < 2_000 && revealedAt === null; k++) w.step();
  need(revealedAt !== null && atResult !== null && result !== null);
  if (!fake) {
    (w.host as unknown as { serialize(): unknown }).serialize = () => atResult;
    w.restartHost(3_000);
  } else {
    w.line.inject(result!);
    (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
    for (let k = 0; k < 400 && w.clock.now < revealedAt! + 90_000; k++) w.step();
    const held = (w.c as unknown as { plays: Array<{ hand: number; held?: number }> }).plays.find((p) => p.hand === 1)?.held;
    need(held === 0);
    w.line.inject({ t: 'disconnected' } as HostMessage);
    for (let k = 0; k < 6; k++) w.step();
    w.restart();
  }
  for (let k = 0; k < 4_000 && !done; k++) {
    w.step();
    done = w.c.state.matchOver || w.host.phase === 'match_over';
  }
  w.finish();
  return w;
}

describe('a table restored at an earlier hand’s result waits out its intermission: the deal wait runs from the end of the intermission its result states', () => {
  for (const s of [16, 30, 60])
    it(`intermission ${s} s: hand 1 is amber, not red`, () => {
      const w = scenario((i) => restoredAtResult(`RI${s}${i}`, s));
      expect(handN(w, 1)).not.toBeNull();
      expect(handN(w, 1)!.status).not.toBe('failed');
      expect((w.c as unknown as { plays: Array<{ hand: number; held?: number }> }).plays.find((p) => p.hand === 1)?.held).toBeUndefined();
    });

  it('the result sent again with no restart notice does not end the wait: the deal held back 90 s is still red', () => {
    const w = scenario((i) => restoredAtResult(`RF${i}`, 16, true));
    expect(handN(w, 1)!.status).toBe('failed');
    expect(handN(w, 1)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });
});

/**
 * Two hands. The phone reveals for hand 1; the server holds every state and clock frame of hand 1 on the phone's link, and
 * 3 s later ends the link. Behind the welcome of the next it sends a restart notice that names hand 1 before its deal (a
 * notice is valid in a link's opening), and hand 0's result again, as a table restored at that result would: then the wait
 * for the deal runs from the end of the intermission that result states. But the table never restarted: it deals hand 1
 * from the phone's share with no new ceremony frame and times the seat out, its pings answered, until `holdMs` after the
 * reveal it says the seat was opened on another device; the player resumes from Home. `deadline` is the intermission the
 * resent result states (none: as the first copy came), and `withResult` false sends the notice alone.
 */
function fakeRestore(code: string, holdMs: number, deadline: number | null, withResult = true) {
  let result: HostMessage | null = null;
  let revealedAt: number | null = null;
  let armed = false;
  let told = false;
  let done = false;
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 700,
    up: () => 1_000,
    think: () => Number.POSITIVE_INFINITY,
    intermissionSeconds: 12,
    hold: (m) => revealedAt !== null && !told && (m.t === 'state' || m.t === 'clock'),
    after: (m, w) => {
      if (m.t !== 'welcome' || !armed || told) return [];
      const again = { ...(result as object), now: w.clock.now, deadline: deadline === null ? null : w.clock.now + deadline } as HostMessage;
      return [{ t: 'restored', handNumber: 1, turnCounter: -1 } as HostMessage, ...(withResult ? [again] : [])];
    },
    onTick: (w) => {
      if (result === null && w.c.state.lastResult !== null) result = { t: 'hand_over', result: w.c.state.lastResult, audit: w.c.state.lastAudit!, view: w.c.state.view! } as HostMessage;
      const rec = (w.c as unknown as { records: Array<{ hand: number; attempts: Array<{ revealed: boolean }> }> }).records.find((r) => r.hand === 1);
      if (revealedAt === null && rec?.attempts.some((a) => a.revealed)) revealedAt = w.clock.now;
    },
  });
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 2_000 && revealedAt === null; k++) w.step();
  need(revealedAt !== null && result !== null);
  need(!(w.c as unknown as { records: Array<{ hand: number; dealt: boolean }> }).records.find((r) => r.hand === 1)?.dealt);
  for (let k = 0; k < 6; k++) w.step();
  armed = true;
  w.dropNow(500);
  for (let k = 0; k < 400 && w.clock.now < revealedAt! + holdMs; k++) w.step();
  told = true;
  w.line.inject({ t: 'disconnected' } as HostMessage);
  for (let k = 0; k < 6; k++) w.step();
  w.restart();
  for (let k = 0; k < 4_000 && !done; k++) {
    w.step();
    done = w.c.state.matchOver || w.host.phase === 'match_over';
  }
  w.finish();
  return w;
}

describe('a false restart notice and the previous result sent again do not end the wait for a deal the table makes with no new ceremony', () => {
  for (const holdMs of [40_000, 90_000])
    for (const deadline of [null, 12_000])
      it(`held ${holdMs / 1000} s after the reveal, the result ${deadline === null ? 'stating no intermission' : 'stating a 12 s intermission'}: red heldFrame`, () => {
        const w = scenario((i) => fakeRestore(`FX${holdMs}${deadline}${i}`, holdMs, deadline));
        expect(handN(w, 1)!.status).toBe('failed');
        expect(handN(w, 1)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
      });

  it('the notice alone, held 90 s: red heldFrame', () => {
    const w = scenario((i) => fakeRestore(`FY${i}`, 90_000, null, false));
    expect(handN(w, 1)!.status).toBe('failed');
  });
});

/**
 * Two hands, an intermission of 12 s. From hand 0's result on, the server drops every frame about hand 1 on the phone's
 * link (its commit request, the set, the reveal request, the stand-in notice, its states and clock frames) and answers the
 * phone's pings; the table stands the seat in and plays it. After `holdMs` it says the seat was opened on another device
 * and the player resumes from Home, or it ends the link and the phone rejoins.
 */
function intermissionHold(code: string, holdMs: number, end: 'notice' | 'cut') {
  let resultAt: number | null = null;
  let told = false;
  let done = false;
  const about1 = (m: HostMessage) => m.t === 'clock' || m.t === 'commit_request' || m.t === 'commits' || m.t === 'reveal_request' || m.t === 'stand_in' || (m.t === 'state' && m.view.handNumber === 1);
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    intermissionSeconds: 12,
    map: (m) => (resultAt !== null && !told && about1(m) ? null : m),
    onTick: (w) => {
      if (resultAt === null && w.c.state.lastResult !== null) resultAt = w.clock.now;
    },
  });
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 2_000 && resultAt === null; k++) w.step();
  need(resultAt !== null);
  for (let k = 0; k < 400 && w.clock.now < resultAt! + holdMs; k++) w.step();
  need(w.host.phase === 'playing');
  told = true;
  if (end === 'notice') {
    w.line.inject({ t: 'disconnected' } as HostMessage);
    for (let k = 0; k < 6; k++) w.step();
    w.restart();
  } else w.dropNow(1_000);
  for (let k = 0; k < 4_000 && !done; k++) {
    w.step();
    done = w.c.state.matchOver || w.host.phase === 'match_over';
  }
  w.finish();
  return w;
}

describe('every frame about the next hand held back from a phone on the result sheet, its pings answered', () => {
  for (const end of ['notice', 'cut'] as const)
    for (const holdMs of [60_000, 120_000])
      it(`held ${holdMs / 1000} s past the result, then ${end === 'notice' ? 'a seat-taken notice and a resume' : 'a cut and a rejoin'}: red heldFrame`, () => {
        const w = scenario((i) => intermissionHold(`IH${end}${holdMs}${i}`, holdMs, end));
        expect(handN(w, 1)!.status).toBe('failed');
        expect(handN(w, 1)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
      });
});
