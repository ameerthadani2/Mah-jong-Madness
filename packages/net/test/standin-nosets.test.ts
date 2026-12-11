/**
 * A stated limit (the seventh round's malicious check; the same on main): a phone the table stood in for attempt 1, to which
 * no set of commitments of the hand ever came (the server drops every `commits` and `reveal_request` frame to it), measures
 * no seated wait after a seat-taken notice. The seated wait (`checkSeatedBack`) runs only against an attempt this device
 * committed to when the notice came (`AttemptRecord.elsewhere`; `markElsewhere` skips a stood-in attempt) or a set it held
 * then (`CommitSetRecord.away`), and the audit consults the excuse of a share made elsewhere only for a seat it was not told
 * it stood in. So after a false notice and a resume, a deal of attempt 2, begun on the live link without asking the phone
 * and dealt from a share the server wrote for seat 0, 60 s later (the link cut every 6 s, or not), is amber
 * (`standIn`), as on main. FAIRNESS.md states it. Not closed in the eighth round, which was told to add no new red rule;
 * failing it would need a rule that every attempt begun while a stood-in phone holds the seat is asked of it or told it.
 *
 * Control (`noSets`, no notice): red, as on main (the phone holds the seat on a link whose table answered a ping, so an
 * attempt it was not asked about is the server's own: `attemptsNotSeen`).
 */
import { describe, expect, it } from 'vitest';
import { caveatKey, commitFor, failureKey, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};
const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};
const SWAP = 'cd'.repeat(32);
interface H {
  seats: Array<{ seat: number; secret?: string; commit?: string; supplied?: boolean }>;
  checkCeremony(): void;
  beginHand(c?: string, s?: number[]): void;
  ceremonyAttempts: number;
  phase: string;
  deadline: number | null;
}
type Mode = 'noSets' | 'noSetsNotice';

function run(code: string, mode: Mode, cut: boolean, waitSteps = 120): Wire {
  let frozen = true;
  let dropReq = false;
  const w = wire({
    code,
    botDelayMs: 600,
    up: () => 300,
    upFilter: (m) => m.t !== 'commit',
    map: (m) => {
      if (dropReq && m.t === 'commit_request') return null;
      if (m.t === 'commits' || m.t === 'reveal_request') return null;
      return m;
    },
  });
  const h = w.host as unknown as H;
  const cc = h.checkCeremony.bind(h);
  h.checkCeremony = () => {
    if (!frozen) cc();
  };
  // Until the table stood the seat in; then the server stalls the table (no set reaches the phone).
  for (let t = 0; t < 60 && !w.c.state.standIn; t++) w.step();
  frozen = true;
  if (h.phase === 'commit') {
    const s1 = h.seats[1].secret;
    delete h.seats[1].secret;
    cc();
    h.seats[1].secret = s1;
  }
  w.step();
  need(w.c.state.standIn && h.phase === 'reveal');
  frozen = true;
  for (let t = 0; t < 2; t++) {
    h.deadline = null;
    w.step();
  }
  need(!(w.c as unknown as { setFor(h: number): unknown }).setFor(0));
  const hh = w.host as unknown as { onDisconnect: unknown };
  const od = hh.onDisconnect;
  if (mode === 'noSetsNotice') {
    w.line.inject({ t: 'disconnected' } as HostMessage);
    w.step();
    need(w.c.state.kicked);
    hh.onDisconnect = () => undefined;
    w.restart();
  }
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
  cc();
  need(h.phase === 'reveal');
  for (let t = 0; t < waitSteps; t++) {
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

describe('a stood-in phone sent no set at all, attempt 2 dealt from the server’s own share 60 s after a false seat-taken notice', () => {
  for (const cut of [false, true])
    it(`the stated limit${cut ? ' (the link cut every 6 s)' : ''}: amber (standIn), as on main`, () => {
      const w = scenario((i) => run(`R7NSnoSetsNotice${cut}${i}`, 'noSetsNotice', cut));
      expect(hand0(w)).toMatchObject({ status: 'partial', failures: [] });
      expect(hand0(w)!.caveats).toContain('standIn');
    });
  it('control: the same with no seat-taken notice: red (attemptsNotSeen)', () => {
    const w = scenario((i) => run(`R7NSnoSetsfalse${i}`, 'noSets', false));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['attemptsNotSeen']));
  });
});
