/**
 * An attack found in the eighth fairness check, on (`waitPings`, `noteWaitEnd`, the waitUnanswered reason). The round-7 pong-partial
 * attack, with the link cut every `cutEvery` steps: the table answers no ping on the link it was sent on once the wait has
 * begun, and answers every one it left unanswered right behind the welcome of the next link (restamped with the latest
 * stamp). `waitPings.delete(m.at)` takes such an answer on any link, while `checkSeatedBack` and `checkDealWait` only
 * measure an answer on the ping's own link. stale=false: the same cuts, the stale answers never sent (the control).
 *
 * (Derived from:) Round 7 attack on the seated wait (`seatedSince`, `checkSeatedBack`): the false seat-taken notice of share-elsewhere-attack,
 * the phone seated again for 60 s, and the server's own share for seat 0 dealt. The table answers the phone's pings for the
 * first 3 s after the resume (pongFor 6 steps), then none until the deal is out, then all again. The seated wait is
 * measured only by answered pings, and the noAnswer reason needs a hand with no answered ping at all.
 * pongFor undefined: the control (every ping answered), red.
 */
import { describe, expect, it } from 'vitest';
import { caveatKey, commitFor, failureKey, type TableClient, type HostMessage } from '../src/index';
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
  /** The pongs held back are sent right behind the next welcome (on the next link). */
  stale?: boolean;
}

function attack(code: string, p: Plan): Wire {
  let told = false;
  let dropReq = false;
  let dropSet = false;
  let hush = false;
  let lastNow = 0;
  const stash: HostMessage[] = [];
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => (p.tablet ? 1_000 : 300),
    upFilter: (m) => p.commitThrough === true || p.tablet === true || m.t !== 'commit',
    map: (m) => {
      if (dropReq && m.t === 'commit_request') return null;
      if (dropSet && (m.t === 'commits' || m.t === 'reveal_request')) return null;
      if (dropReq && p.noPong && m.t === 'pong') return null;
      if (typeof (m as { now?: unknown }).now === 'number') lastNow = Math.max(lastNow, (m as { now: number }).now);
      if (hush && m.t === 'pong') {
        stash.push(m);
        return null;
      }
      if (m.t === 'welcome' && dropReq && p.elsewhereWelcome) return { ...m, elsewhere: true } as HostMessage;
      return m;
    },
    after: (m) => {
      if (m.t === 'welcome' && p.stale && stash.length > 0) {
        const out = stash.splice(0).map((x) => ({ ...x, now: lastNow }) as HostMessage);
        return out;
      }
      return m.t === 'commit_request' && !told && !p.tablet ? ((told = true), [{ t: 'disconnected' } as HostMessage]) : [];
    },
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


const steps: Array<[string, Plan]> = [];
for (const later of [false, true])
  for (const plainResume of [true, false])
    for (const stale of [false, true])
      for (const cutEvery of [4, 8])
        steps.push([`later=${later} plainResume=${plainResume} cutEvery=${cutEvery} stale=${stale}`, { wait: 120, later, dropSet: true, pongFor: 6, plainResume, cutEvery, stale }]);
// (Controls: every ping answered, with the same cuts.)
for (const later of [false, true]) steps.push([`ctl later=${later} cutEvery=4`, { wait: 120, later, dropSet: true, plainResume: true, cutEvery: 4 }]);
// (The deal-window and next-deal variants are in r8-stale-waits.)

describe('the seated wait: pings left unanswered on their link and answered on the next one', () => {
  for (const [name, p] of steps)
    it(name, () => {
      const w = scenario((i) => attack(`R8S${i}${name}`, p));
      const v = hand0(w.c);
      expect(v).toBeTruthy();
      if (p.pongFor === undefined) {
        // Every ping answered: the seated wait measures the hold, and the deal from the server's own share fails the hand.
        expect(v!.status, name).toBe('failed');
        expect(v!.caveats, name).not.toContain('waitUnanswered');
      } else {
        // Pings left unanswered on their own link: amber, and the player is told why, whether or not the table answers
        // them later on another link (an answer there measures nothing).
        expect(v!.status, name).toBe('partial');
        expect(v!.caveats, name).toContain('waitUnanswered');
      }
    });
});
