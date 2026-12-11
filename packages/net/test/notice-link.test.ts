/**
 * Frames about the table on a link after the server said, on that link, that the seat was opened on another device (mixed
 * seed 5285 of the fuzzer: the states it had held there, let go after the notice).
 *
 * Once a host has seated another device it sends the old link nothing more about the table: answers to pings, and
 * `not_seated` for what the old link sends, an error that refuses no move. The phone took nothing from such a link and
 * judged nothing by it, so a server that held the states there, said the seat was taken, and then let them go gave away
 * the hold for nothing: the table's moves were amber. Now such a frame fails the hand on show, as on a link the table took
 * the seat away on (`evicted`). Not after a welcome that says another device held the seat: that welcome seats the link.
 */
import { describe, expect, it } from 'vitest';
import { withRules, type GameState } from '@mjm/engine';
import { failureKey, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const NORMAL = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const host = (w: Wire) => w.host as unknown as { stateMsg(seat: number): HostMessage; game: GameState | null; stamp(): number };
const NOTICE_FAILURE = 'Host sent table frames on a connection where this device held no seat';

/**
 * Normal. Once the seat has made two moves, the server says on the link that the seat was opened on another device, then
 * sends there `after` (frames of its own making, or nothing). The player resumes the table from Home 3 s later, and the hand
 * is played out.
 */
function afterNotice(code: string, after: (w: Wire) => HostMessage[]) {
  const w = wire({ code, rules: NORMAL, botDelayMs: 700, think: () => 1_000 });
  w.dealt();
  need(w.until(() => (w.host.game?.actionLog ?? []).filter((e) => e.seat === 0 && e.source === 'player').length >= 2 && !w.owes(), 120_000));
  w.line.inject({ t: 'disconnected' } as HostMessage);
  need(w.c.state.kicked);
  for (const m of after(w)) w.line.inject(m);
  const flaggedLive = w.c.state.auditFailures.includes(NOTICE_FAILURE) || (w.c as unknown as { tamper: Map<number, string[]> }).tamper.get(0)?.includes(NOTICE_FAILURE) === true;
  for (let t = 0; t < 6; t++) w.step();
  w.restart();
  w.finish();
  return { w, flaggedLive };
}

const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: a.failures } : null;
};

describe('frames about the table on the link a seat-taken notice came on', () => {
  it('a state of the hand on show: the hand fails at once, and the record restored on resume keeps it red', () => {
    const r = scenario((i) => afterNotice(`NS${i}`, (w) => [host(w).stateMsg(0)]));
    expect(r.flaggedLive).toBe(true);
    expect(hand0(r.w)!.status).toBe('failed');
    expect(hand0(r.w)!.failures.map(failureKey)).toEqual(expect.arrayContaining(['unseatedFrame']));
  });

  it('a clock frame naming the turn: red', () => {
    const r = scenario((i) => afterNotice(`NC${i}`, (w) => [{ t: 'clock', now: host(w).stamp(), hand: 0, tc: host(w).game!.turnCounter } as HostMessage]));
    expect(hand0(r.w)!.status).toBe('failed');
    expect(hand0(r.w)!.failures.map(failureKey)).toEqual(expect.arrayContaining(['unseatedFrame']));
  });

  it('control: an answer to a ping and a not_seated error after the notice: nothing failed', () => {
    const r = scenario((i) =>
      afterNotice(`NP${i}`, (w) => [
        { t: 'pong', at: w.clock.now, now: host(w).stamp() } as HostMessage,
        { t: 'error', code: 'not_seated', message: 'Join the table first.' } as HostMessage,
      ]),
    );
    expect(r.flaggedLive).toBe(false);
    expect(hand0(r.w)!.failures).toEqual([]);
  });

  it('control: a welcome on a rejoin that says another device held the seat, then the table’s states on that link: not red', () => {
    const w = scenario((i) => {
      let dropped = false;
      let tagged = false;
      const w = wire({
        code: `NE${i}`,
        rules: NORMAL,
        botDelayMs: 700,
        think: () => 1_000,
        map: (m) => {
          if (dropped && !tagged && m.t === 'welcome') {
            tagged = true;
            return { ...m, elsewhere: true };
          }
          return m;
        },
      });
      w.dealt();
      need(w.until(() => (w.host.game?.actionLog ?? []).filter((e) => e.seat === 0 && e.source === 'player').length >= 2 && !w.owes(), 120_000));
      dropped = true;
      w.dropNow(1_000);
      for (let t = 0; t < 8; t++) w.step();
      need(tagged && w.c.state.kicked);
      w.restart();
      w.finish();
      return w;
    });
    expect(hand0(w)!.failures).toEqual([]);
  });
});
