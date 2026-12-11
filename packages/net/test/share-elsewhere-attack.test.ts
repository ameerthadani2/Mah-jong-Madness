/**
 * The excuse of a share made on another device (`shareElsewhere`, share-elsewhere.test.ts) must not cover a share the server
 * made itself while this device held the seat.
 *
 * The server tells the phone, falsely, that its seat was opened on another device right behind the hand's commit request,
 * and keeps the phone's commitment from the table. The player resumes from Home; the server's welcome seats the phone again
 * while the table is still agreeing the deal, and the commit request the table sends behind it is dropped. Then the server
 * writes a commitment and secret of its own for seat 0 and deals from them: in the attempt the phone committed in, or in a
 * later one it never asked the phone to commit to. With the bots' shares and its own, it would choose the whole seed.
 *
 * What the phone sees, and why each is red:
 *  - the set of commitments, holding the other share for its seat, came to it while it held the seat: an honest host then
 *    asks this device for the secret, which it never sends, so no deal of that attempt can use that share, and a later
 *    attempt the table begins while this device holds the seat is asked of it, or it is told it stood in (`setHere`);
 *  - no set came, but it waited for the deal, seated, longer than one ceremony window (the same attempt) or two (a later
 *    attempt) after its first welcome since the mark, whatever links the server ended between: every step of an honest
 *    ceremony ends within the window (`seated`, `seatedSince`).
 * A deal within those windows of the welcome, with no set sent, is what an honest table does when the other device had
 * revealed before this one was seated again: amber, a stated limit (FAIRNESS.md). So is a deal held while the table answers
 * none of the phone's pings, or stops answering them once the wait has begun (the eighth round): nothing then measures the
 * wait, and the hand says the table stopped answering while the phone waited (`waitUnanswered`).
 */
import { describe, expect, it } from 'vitest';
import { caveatKey, commitFor, failureKey, type TableClient, type HostMessage } from '../src/index';
import { cleanCeremony } from '../src/clientrecords';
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
  ceremonyAttempts: number;
  phase: string;
  deadline: number | null;
}

interface Plan {
  /** Steps of the wire (half a second each) the phone waits, seated again, before the server deals. */
  wait: number;
  /** The server deals in a later attempt it begins after the welcome (never asking the phone to commit to it). */
  later: boolean;
  /** The welcome says another device held the seat. */
  elsewhereWelcome?: boolean;
  /** The server sends the phone neither the set nor the reveal request. */
  dropSet?: boolean;
  /** The phone's commitment reaches the table (the notice is still false). */
  commitThrough?: boolean;
  /** A real tablet takes the seat and commits, instead of a false notice; the server then deals from a share of its own. */
  tablet?: boolean;
  /** The server ends the phone's link every this many steps of the wait (the phone rejoins each time), keeping the table in its step. */
  cutEvery?: number;
  /** The server answers none of the phone's pings once it has told it another device holds the seat. */
  noPong?: boolean;
  /** The table answers the phone's pings for this many steps of the wait, then none until the deal is under way. */
  pongFor?: number;
  /** The player resumes in the same run of the app (no restart). */
  plainResume?: boolean;
}

function attack(code: string, p: Plan): Wire {
  let told = false;
  let dropReq = false;
  let dropSet = false;
  let hush = false;
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => (p.tablet ? 1_000 : 300),
    upFilter: (m) => p.commitThrough === true || p.tablet === true || m.t !== 'commit',
    map: (m) => {
      if (dropReq && m.t === 'commit_request') return null;
      if (dropSet && (m.t === 'commits' || m.t === 'reveal_request')) return null;
      if (dropReq && p.noPong && m.t === 'pong') return null;
      if (hush && m.t === 'pong') return null;
      if (m.t === 'welcome' && dropReq && p.elsewhereWelcome) return { ...m, elsewhere: true } as HostMessage;
      return m;
    },
    after: (m) => (m.t === 'commit_request' && !told && !p.tablet ? ((told = true), [{ t: 'disconnected' } as HostMessage]) : []),
  });
  const h = w.host as unknown as H;
  if (p.tablet) {
    w.step();
    need(w.c.state.ceremony === 'committed' && h.phase === 'commit');
    // The tablet takes the seat while the phone's commitment is on its way, and never commits (its client is gone).
    w.hub.create('tablet').send('host', { t: 'join', name: 'Tablet', token: w.c.state.token, device: 'tablet-device' });
  }
  for (let t = 0; t < 20 && !w.c.state.kicked; t++) w.step();
  need(w.c.state.kicked && h.phase === 'commit');
  dropReq = true;
  dropSet = p.dropSet === true;
  const hh = w.host as unknown as { onDisconnect: unknown };
  const od = hh.onDisconnect;
  hh.onDisconnect = () => undefined;
  if (p.plainResume) {
    w.line.close();
    w.reconnect();
  } else w.restart();
  // (With cuts, the table keeps the seat in the ceremony as the links end: the server's to choose.)
  if (!p.cutEvery) hh.onDisconnect = od;
  for (let t = 0; t < p.wait; t++) {
    // (The server keeps the table in this step as long as it likes.)
    h.deadline = null;
    if (p.cutEvery && t > 0 && t % p.cutEvery === 0) w.dropNow(500);
    if (p.pongFor !== undefined && t === p.pongFor) hush = true;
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
  // (Every ping answered again once the deal is out.)
  hush = false;
  w.finish();
  return w;
}

describe('a share of the server’s own for seat 0 while the phone held the seat again: red', () => {
  for (const later of [false, true])
    for (const ew of [false, true])
      for (const wait of [1, 4, 12])
        it(`the set came while seated (${later ? 'a later attempt' : 'the same attempt'}, welcome ${ew ? 'says another device' : 'plain'}, ${wait / 2} s)`, () => {
          const w = scenario((i) => attack(`AE${i}${later}${ew}${wait}`, { wait, later, elsewhereWelcome: ew }));
          expect(hand0(w.c)!.status).toBe('failed');
          expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
        });

  it('the phone’s commitment did reach the table, and the notice was false all the same: red', () => {
    for (const later of [false, true]) {
      const w = scenario((i) => attack(`AC${i}${later}`, { wait: 4, later, commitThrough: true }));
      expect(hand0(w.c)!.status).toBe('failed');
    }
  });

  it('a real tablet took the seat and never committed; seated again on the phone, the server deals from its own share: red', () => {
    for (const later of [false, true]) {
      const w = scenario((i) => attack(`AT${i}${later}`, { wait: 4, later, tablet: true }));
      expect(hand0(w.c)!.status).toBe('failed');
    }
  });

  it('no set sent, a later attempt dealt more than two ceremony windows after the welcome: red', () => {
    const w = scenario((i) => attack(`AL${i}`, { wait: 60, later: true, dropSet: true }));
    expect(hand0(w.c)!.status).toBe('failed');
  });

  it('no set sent, the same attempt dealt more than one ceremony window after the welcome: red', () => {
    const w = scenario((i) => attack(`AS${i}`, { wait: 34, later: false, dropSet: true }));
    expect(hand0(w.c)!.status).toBe('failed');
    expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
  });

  // The wait is measured from the first welcome after the mark, whatever links end between (`seatedSince`): a server that ends
  // the link every few seconds, so that no link lasts a ceremony window, still has the deal judged by how long the phone held
  // the seat.
  for (const later of [false, true])
    for (const [wait, cut] of [
      [60, 12],
      [120, 8],
    ] as const)
      it(`no set sent, the link cut every ${cut / 2} s, ${later ? 'a later attempt' : 'the same attempt'} dealt ${wait / 2} s after the resume (an app restart): red`, () => {
        const w = scenario((i) => attack(`AK${i}${later}${wait}${cut}`, { wait, later, dropSet: true, cutEvery: cut }));
        expect(hand0(w.c)!.status).toBe('failed');
        expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
      });

  it('no set sent, the link cut every 6 s, dealt 60 s after a resume in the same run: red', () => {
    for (const later of [false, true]) {
      const w = scenario((i) => attack(`AP${i}${later}`, { wait: 120, later, dropSet: true, plainResume: true, cutEvery: 12 }));
      expect(hand0(w.c)!.status).toBe('failed');
      expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
    }
  });

  it('the stated limit: a table that answers none of the phone’s pings leaves it no measure of its wait: amber, saying the table did not answer', () => {
    for (const later of [false, true])
      for (const plainResume of [false, true]) {
        const w = scenario((i) => attack(`AQ${i}${later}${plainResume}`, { wait: 120, later, dropSet: true, noPong: true, plainResume }));
        expect(hand0(w.c)).toMatchObject({ status: 'partial', failures: [] });
        expect(hand0(w.c)!.caveats).toContain('noAnswer');
        expect(hand0(w.c)!.caveats).toContain('waitUnanswered');
      }
  });

  it('the stated limit: no set sent and a deal soon after the welcome, as when the other device revealed first: amber, with no word of unanswered checks', () => {
    for (const later of [false, true]) {
      const w = scenario((i) => attack(`AN${i}${later}`, { wait: 4, later, dropSet: true }));
      expect(hand0(w.c)).toMatchObject({ status: 'partial', failures: [] });
      expect(hand0(w.c)!.caveats).not.toContain('waitUnanswered');
    }
  });

  // The eighth round: the table answers the phone's pings for the first 3 s after the resume, then none until the deal is
  // out (red on main in three of the four cases, where any deal from another share failed). The wait cannot be measured
  // without answers (a ping answered late may have been held up on its way), so the hand stays amber, but says why.
  it('the stated limit: a table that stops answering the phone’s pings once the wait has begun: amber, saying it stopped answering while the phone waited', () => {
    for (const later of [false, true])
      for (const plainResume of [false, true]) {
        const w = scenario((i) => attack(`R7P${i}${later}true6${plainResume}`, { wait: 120, later, dropSet: true, pongFor: 6, plainResume }));
        expect(hand0(w.c)).toMatchObject({ status: 'partial', failures: [] });
        expect(hand0(w.c)!.caveats).toContain('waitUnanswered');
      }
  });

  it('the same table with every ping answered: red, with no word of unanswered checks', () => {
    for (const later of [false, true]) {
      const w = scenario((i) => attack(`R7P${i}${later}trueundefinedfalse`, { wait: 120, later, dropSet: true }));
      expect(hand0(w.c)!.status).toBe('failed');
      expect(hand0(w.c)!.caveats).not.toContain('waitUnanswered');
    }
  });

  it('with the set sent while seated, the same hush is still red (setHere)', () => {
    for (const later of [false, true]) {
      const w = scenario((i) => attack(`R7P${i}${later}false6false`, { wait: 120, later, pongFor: 6 }));
      expect(hand0(w.c)!.status).toBe('failed');
      expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
    }
  });
});

describe('what the phone saw of its seat after the mark, in the saved record', () => {
  it('keeps setHere only when true and seated only as 1 or 2; an older record loads as before', () => {
    const a = { committed: true, revealed: false, stoodIn: false, elsewhere: true };
    const rec = cleanCeremony({ hand: 0, fromStart: true, linkLost: false, dealt: false, attempts: [{ n: 1, ...a, setHere: true, seated: 2 }, { n: 2, ...a, setHere: 'yes', seated: 3 }, { n: 3, ...a }] });
    expect(rec.attempts[0]).toMatchObject({ setHere: true, seated: 2 });
    expect('setHere' in rec.attempts[1] || 'seated' in rec.attempts[1]).toBe(false);
    expect(rec.attempts[2]).toEqual({ n: 3, ...a });
  });

  it('a client restored after the set came holds the mark of it, and the hand is still red', () => {
    const w = scenario((i) => {
      const w = attack(`AR${i}`, { wait: 4, later: false });
      w.restart();
      w.finish();
      return w;
    });
    const recs = (w.c.serialize() as unknown as { records?: Array<{ hand: number; attempts: Array<{ setHere?: boolean }> }> }).records;
    expect(recs?.find((r) => r.hand === 0)?.attempts.some((x) => x.setHere === true)).toBe(true);
    expect(hand0(w.c)!.status).toBe('failed');
  });
});
