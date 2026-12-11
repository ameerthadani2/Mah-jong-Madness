/**
 * The wait for the next deal after a result (`waitNextDeal`) and what a server can do to keep it from running out. From
 * hand 0's result on, the server drops every frame about hand 1 on the phone's link and answers its pings; the table
 * stands the seat in and plays it; after 120 s comes a seat-taken notice and an app restart.
 *  - none: nothing else. The wait runs out: the hand fails.
 *  - resend: the same result sent again on the live link every 8 s, stating 12 s from then (no welcome, no restore). An
 *    honest host sends a result again only right behind a welcome: the copy moves no wait, and the hand fails.
 *  - stamp: the result's stamp set back an hour, its deadline as it is (12 s on): the wait runs from the latest stamp the
 *    link brought (an honest host's stamps never go back), not from the result's own, and the hand fails. (Found by the
 *    round-2 attack on the landing of unit 21: the wait ran an hour longer than the sheet's countdown.)
 *  - stampfwd: stamp and deadline both moved an hour on: the pause is still 12 s, and the hand fails.
 *  - failed: right behind the result a `ceremony_failed` error, though no ceremony had begun. An honest table that gives up
 *    on a deal asks again once its retry pause is over: the error moves the wait to the end of that pause at most, and
 *    the hand fails. (Found by the round-3 attack on the landing of unit 21: the error ended the wait.)
 * Stated limits (docs/FAIRNESS.md), expected to stay amber:
 *  - long: the result states an intermission of an hour (the result sheet counts it down);
 *  - cut: the link cut every 8 s, the result sent again behind each welcome (12 s);
 *  - nodeadline: the result states no intermission (older hosts leave it out; the wait does not start);
 *  - cutstamp: one cut 3 s after the result, and behind the new welcome the result sent again stamped an hour back, its
 *    deadline 12 s on (what the sheet counts down): the first stamp on a new link is taken as it is (round-3 attack);
 *  - result: the result itself held back too, with everything about hand 1: the phone never learns hand 0 ended, so no
 *    wait for the next deal starts (round-3 attack).
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { failureKey, caveatKey, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};
const TWO = withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 });
const handN = (w: Wire, n: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === n);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};
type Mode = 'none' | 'long' | 'resend' | 'cut' | 'nodeadline' | 'stamp' | 'stampfwd' | 'failed' | 'cutstamp' | 'result';

function hold(code: string, holdMs: number, mode: Mode) {
  let resultAt: number | null = null;
  let result: HostMessage | null = null;
  let told = false;
  let done = false;
  let lastPoke = 0;
  let cut = false;
  /** (`result`: the host ended hand 0.) */
  let hostEnded = false;
  const about1 = (m: HostMessage) => (mode === 'result' && m.t === 'hand_over') || m.t === 'clock' || m.t === 'commit_request' || m.t === 'commits' || m.t === 'reveal_request' || m.t === 'stand_in' || (m.t === 'state' && m.view.handNumber === 1);
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    intermissionSeconds: 12,
    map: (m, w) => {
      if ((resultAt !== null || (mode === 'result' && m.t === 'hand_over')) && !told && about1(m)) return null;
      if (mode === 'stamp' && m.t === 'hand_over') return { ...m, now: (m as { now: number }).now - 3_600_000 } as HostMessage;
      if (mode === 'stampfwd' && m.t === 'hand_over') return { ...m, deadline: (m as { deadline: number }).deadline + 3_600_000, now: (m as { now: number }).now + 3_600_000 } as HostMessage;
      if (mode === 'long' && m.t === 'hand_over') return { ...m, deadline: w.clock.now + 3_600_000 } as HostMessage;
      if (mode === 'nodeadline' && m.t === 'hand_over') {
        const { deadline: _d, ...rest } = m as HostMessage & { deadline?: number };
        return rest as HostMessage;
      }
      return m;
    },
    after: (m, w) => {
      if (mode === 'failed' && m.t === 'hand_over' && !told) return [{ t: 'error', code: 'ceremony_failed', message: 'The deal could not be agreed.' } as HostMessage];
      if (m.t !== 'welcome' || !result || told) return [];
      if (mode === 'cut') return [{ ...(result as object), now: w.clock.now, deadline: w.clock.now + 12_000 } as HostMessage];
      if (mode === 'cutstamp' && cut) return [{ ...(result as object), now: w.clock.now - 3_600_000, deadline: w.clock.now + 12_000 } as HostMessage];
      return [];
    },
    onTick: (w) => {
      if (mode === 'result' && !hostEnded && w.host.phase === 'hand_over') {
        hostEnded = true;
        resultAt = w.clock.now;
      }
      if (mode === 'cutstamp' && resultAt !== null && !cut && w.clock.now - resultAt >= 3_000) {
        cut = true;
        w.dropNow(500);
      }
      if (resultAt === null && w.c.state.lastResult !== null) {
        resultAt = w.clock.now;
        lastPoke = w.clock.now;
        result = { t: 'hand_over', result: w.c.state.lastResult, audit: w.c.state.lastAudit!, view: w.c.state.view! } as HostMessage;
      }
      if (resultAt !== null && !told && w.clock.now - lastPoke >= 8_000) {
        lastPoke = w.clock.now;
        if (mode === 'resend') w.line.inject({ ...(result as object), now: w.clock.now, deadline: w.clock.now + 12_000 } as HostMessage);
        if (mode === 'cut') w.dropNow(500);
      }
    },
  });
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 2_000 && resultAt === null; k++) w.step();
  need(resultAt !== null);
  for (let k = 0; k < 400 && w.clock.now < resultAt! + holdMs; k++) w.step();
  need(w.host.phase === 'playing');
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

describe('the wait for the next deal kept from expiring', () => {
  for (const mode of ['none', 'resend', 'stamp', 'stampfwd', 'failed', 'long', 'cut', 'nodeadline', 'cutstamp', 'result'] as Mode[]) {
    const limit = mode === 'long' || mode === 'cut' || mode === 'nodeadline' || mode === 'cutstamp' || mode === 'result';
    (limit ? it.fails : it)(`${mode}, held 120 s${limit ? ' (a stated limit)' : ''}`, () => {
      const w = scenario((i) => hold(`MN${mode}${i}`, 120_000, mode));
      expect(handN(w, 1)!.status).toBe('failed');
    });
  }
});
