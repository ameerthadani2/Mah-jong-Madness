/**
 * The seat opened on another device while the deal is being agreed (the honest red of fuzzer seed 5247).
 *
 * The phone commits in an attempt; before its commitment reaches the table, the player opens the seat on a tablet. An
 * honest host tells the phone its seat was taken, refuses its commitment (`not_seated`), asks the tablet to commit, and
 * deals from the tablet's share. The phone cannot tell whether its commitment arrived before the takeover. It used to fail
 * the hand ('Host altered my commitment', 'Host altered my secret'), red on an honest table; now the hand is amber
 * (`shareElsewhere`). What it can still hold the table to: a share it revealed in the dealt attempt, or a set of
 * commitments for that attempt that holds its own, must be the one the deal used.
 */
import { describe, expect, it } from 'vitest';
import { chooseAction, legalActions, withRules } from '@mjm/engine';
import { caveatKey, commitFor, failureKey, LoopbackHub, TableClient, TableHost, transportLink, type HostMessage, type Link } from '../src/index';
import { cleanCeremony } from '../src/clientrecords';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};

/** The verdict on hand 0. */
const hand0 = (c: TableClient) => {
  const a = c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/** The tablet plays the seat for `steps` steps of the wire. */
function tabletPlays(w: Wire, tablet: TableClient, steps: number): number {
  let played = 0;
  let acted = -1;
  for (let t = 0; t < steps && w.host.phase !== 'hand_over' && w.host.phase !== 'match_over'; t++) {
    const s = tablet.localState();
    if (!tablet.state.kicked && s && s.turnCounter !== acted && legalActions(s, 0).length > 0) {
      acted = s.turnCounter;
      tablet.act(chooseAction(s, 0, { seed: 'tablet' }) ?? legalActions(s, 0)[0]);
      played++;
    }
    w.step();
  }
  return played;
}

/**
 * Hand 0: the phone's messages take a second to reach the table. Its commitment is on the way when the player opens the
 * seat on a tablet, which commits and reveals there: the deal uses the tablet's share. Then (`how`):
 *   resume : the notice reaches the phone; the tablet plays the seat for a while, and the player resumes the table from
 *            Home on the phone;
 *   lost   : the phone's link breaks at once, with the notice (and the phone's commitment) still in it; the tablet plays the
 *            seat, the phone joins again 10 s later on its token, and the welcome says another device held the seat (it
 *            stops as if the notice had come); the player resumes from Home.
 */
function takenAtCommit(code: string, how: 'resume' | 'lost') {
  const w = wire({ code, botDelayMs: 600, up: () => 1_000 });
  w.step();
  need(w.c.state.ceremony === 'committed' && w.host.phase === 'commit');
  const tablet = new TableClient(transportLink(w.hub.create('tablet'), 'host'), 'Tablet', undefined, { token: w.c.state.token ?? undefined });
  tablet.join();
  if (how === 'lost') w.dropNow(10_000);
  // The tablet's share is the one dealt from.
  need(w.host.phase === 'playing');
  const played = tabletPlays(w, tablet, 16);
  need(played > 0 && w.host.phase === 'playing');
  for (let t = 0; t < 8 && !w.c.state.kicked; t++) w.step();
  need(w.c.state.kicked);
  w.restart();
  w.finish();
  return w;
}

describe('a seat opened on another device while the deal is agreed', () => {
  it('the phone committed, the tablet took the seat before the commitment reached the table and the deal used its share; resumed from Home: amber (shareElsewhere), not red', () => {
    const w = scenario((i) => takenAtCommit(`SE${i}`, 'resume'));
    expect(hand0(w.c)).toMatchObject({ status: 'partial', failures: [] });
    expect(hand0(w.c)!.caveats).toContain('shareElsewhere');
  });

  it('the same with the notice lost and the rejoin’s welcome saying another device held the seat: amber, not red', () => {
    const w = scenario((i) => takenAtCommit(`SL${i}`, 'lost'));
    expect(hand0(w.c)).toMatchObject({ status: 'partial', failures: [] });
    expect(hand0(w.c)!.caveats).toContain('shareElsewhere');
  });

  it('two humans: the tablet takes the seat right after the commit request, and the phone takes it back before the other human commits; the set it is then sent holds the tablet’s commitment: it keeps the set, reveals nothing, and the table stands it in (amber, not red)', () => {
    let now = 2_000_000;
    const hub = new LoopbackHub();
    const timers: Array<{ at: number; fn: () => void }> = [];
    const host = new TableHost(hub.create('host'), { roomCode: 'SIB', rules: withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 }), now: () => now, matchId: 'm-SIB', botDelayMs: 0, schedule: (fn, ms) => void timers.push({ at: now + ms, fn }) });
    /** A link whose messages to the table can be held back, then let go in order. */
    const slowLink = (id: string) => {
      const t = hub.create(id);
      const queue: unknown[] = [];
      let hold = false;
      const sent: string[] = [];
      const link: Link = {
        send: (m) => {
          sent.push(m.t);
          if (hold) queue.push(m);
          else t.send('host', m);
        },
        onMessage: (cb) => t.onMessage((from, m) => void (from === 'host' && cb(m as HostMessage))),
        close: () => t.close(),
      };
      return { link, sent, holdUp: () => void (hold = true), flush: () => {
        hold = false;
        for (const m of queue.splice(0)) t.send('host', m);
      } };
    };
    const opts = { now: () => now, monotonic: () => now };
    const p = slowLink('phone');
    let phone = new TableClient(p.link, 'Victim', 'auntie', { userId: 'u-victim' }, opts);
    phone.join();
    const q = slowLink('h1');
    const other = new TableClient(q.link, 'Other', 'lady', { userId: 'u-other' }, opts);
    other.join();
    host.addBot();
    host.addBot();
    p.holdUp();
    q.holdUp();
    host.start();
    // The tablet takes the seat while the phone's commitment is on its way; it commits there.
    const tl = slowLink('tablet');
    const tab = new TableClient(tl.link, 'Victim', 'auntie', { token: phone.state.token ?? undefined, userId: 'u-victim' }, opts);
    tab.join();
    p.flush();
    expect(phone.state.kicked).toBe(true);
    // The player takes the seat back on the phone (resumed from Home) before the other human commits.
    const saved = JSON.parse(JSON.stringify(phone.serialize()));
    const p2 = slowLink('phone2');
    phone = TableClient.restore(saved, p2.link, 'Victim', 'auntie', { token: saved.state.token, userId: 'u-victim' }, opts);
    phone.join();
    q.flush();
    // The set it was sent holds the tablet's commitment for the seat: no flag, and no secret sent.
    expect((phone as unknown as { tamper: Map<number, string[]> }).tamper.get(0) ?? []).toEqual([]);
    expect(p2.sent).not.toContain('reveal');
    for (let i = 0; i < 20_000 && host.phase !== 'hand_over' && host.phase !== 'match_over'; i++) {
      now += 500;
      for (const t of timers.splice(0).filter((x) => {
        if (x.at <= now) return true;
        timers.push(x);
        return false;
      }))
        t.fn();
      host.tick();
    }
    // The table restarted the deal, blaming the seat, and stood it in.
    expect((host as unknown as { ceremonyAttempts: number }).ceremonyAttempts).toBe(2);
    expect(hand0(phone)).toMatchObject({ status: 'partial', failures: [] });
    expect(hand0(phone)!.caveats).toContain('standIn');
  });
});

/** The host's internals the controls reach into: a server that deals from a share of its own making for seat 0. */
interface HostInternals {
  seats: Array<{ seat: number; secret?: string; commit?: string }>;
  checkCeremony: () => void;
}
const internals = (w: Wire) => w.host as unknown as HostInternals;
const SWAP = 'ab'.repeat(32);

describe('a share another device may have made: what the phone still holds the table to', () => {
  /**
   * The server says the seat was opened on another device (its own making) while the deal is agreed, then deals from a share
   * it made for seat 0 (`when`):
   *   revealed : after the phone revealed in the attempt (its secret on its way to the table);
   *   set      : after the phone was sent the set of commitments, with its own in it (the reveal request kept from it).
   * The player resumes from Home. Red: an honest host deals from a share it has the secret of, or that it published.
   */
  function swappedAfter(code: string, when: 'revealed' | 'set') {
    let told = false;
    const w = wire({
      code,
      botDelayMs: 600,
      up: () => 1_000,
      map: (m) => (when === 'set' && m.t === 'reveal_request' ? null : m),
      onTick: (w) => {
        if (told || w.host.phase !== 'reveal') return;
        const holdsSet = (w.c as unknown as { commitSets: Array<{ hand: number }> }).commitSets.some((x) => x.hand === 0);
        if (when === 'revealed' ? w.c.state.ceremony !== 'revealed' : !holdsSet) return;
        told = true;
        w.line.inject({ t: 'disconnected' } as HostMessage);
        const s0 = internals(w).seats[0];
        s0.secret = SWAP;
        s0.commit = commitFor(SWAP);
        internals(w).checkCeremony();
      },
    });
    for (let t = 0; t < 120 && !told; t++) w.step();
    need(told && w.c.state.kicked && w.host.phase === 'playing');
    for (let t = 0; t < 4; t++) w.step();
    w.restart();
    w.finish();
    return w;
  }

  it('the notice after the phone revealed in the dealt attempt: red (myCommitAltered)', () => {
    const w = scenario((i) => swappedAfter(`SR${i}`, 'revealed'));
    expect(hand0(w.c)!.status).toBe('failed');
    expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
  });

  it('the notice after the phone was sent the set with its own commitment, before it revealed: red (myCommitAltered)', () => {
    const w = scenario((i) => swappedAfter(`SS${i}`, "set"));
    expect(hand0(w.c)!.status).toBe('failed');
    expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitAltered']));
  });

  it('the phone takes the seat back and commits again to the same attempt: the mark is gone, so a set with another commitment for its seat fails the hand', () => {
    const w = scenario((i) => {
      let back = false;
      const w = wire({ code: `SA${i}`, botDelayMs: 600, up: () => 1_000, upFilter: (m) => !(back && m.t === 'commit') });
      w.step();
      need(w.c.state.ceremony === 'committed' && w.host.phase === 'commit');
      // The tablet takes the seat while the phone's commitment is on its way, and its own commitment never leaves it.
      w.hub.create('tablet').send('host', { t: 'join', name: 'Tablet', token: w.c.state.token, device: 'tablet-device' });
      for (let k = 0; k < 4 && !w.c.state.kicked; k++) w.step();
      need(w.c.state.kicked && !internals(w).seats[0].commit);
      // Taken back on the phone from Home: the table asks it to commit to the same attempt again, and it does, afresh. The
      // server keeps that commitment from the table and deals from a share of its own making for the seat.
      back = true;
      w.restart();
      for (let k = 0; k < 8 && !(w.c.state.ceremony === 'committed' && w.c.state.connected); k++) w.step();
      need(w.c.state.ceremony === 'committed' && w.host.phase === 'commit' && !internals(w).seats[0].commit);
      const s0 = internals(w).seats[0];
      s0.secret = SWAP;
      s0.commit = commitFor(SWAP);
      internals(w).checkCeremony();
      w.finish();
      return w;
    });
    expect(hand0(w.c)!.status).toBe('failed');
    expect(hand0(w.c)!.failures).toEqual(expect.arrayContaining(['myCommitDiffers']));
  });
});

describe('the mark of a share another device may have made, in the saved record', () => {
  it('survives the record; anything but true is dropped; an older record without it loads as before', () => {
    const base = { hand: 0, fromStart: true, linkLost: false, dealt: false };
    const rec = cleanCeremony({ ...base, attempts: [{ n: 1, committed: true, revealed: false, stoodIn: false, elsewhere: true }, { n: 2, committed: true, revealed: false, stoodIn: false, elsewhere: 'yes' }, { n: 3, committed: true, revealed: false, stoodIn: false }] });
    expect(rec.attempts[0].elsewhere).toBe(true);
    expect('elsewhere' in rec.attempts[1]).toBe(false);
    expect(rec.attempts[2]).toEqual({ n: 3, committed: true, revealed: false, stoodIn: false });
  });

  it('a client restored from its record still holds the mark, and judges the hand by it', () => {
    const w = scenario((i) => takenAtCommit(`SK${i}`, 'resume'));
    const recs = (w.c.serialize() as unknown as { ceremonies?: unknown; records?: Array<{ hand: number; attempts: Array<{ elsewhere?: boolean }> }> }).records;
    expect(recs?.find((r) => r.hand === 0)?.attempts[0].elsewhere).toBe(true);
  });
});
