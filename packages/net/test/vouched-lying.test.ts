/**
 * A move lost on the server's side and played over by the table, then a seat-taken notice (mixed seed 3414 of the fuzzer).
 *
 * The phone sends a discard; the server drops it; on the same unbroken link, more than 30 s later, the phone is shown the
 * table's own move at that turn. No network is that slow (`MOVE_SLACK_MS`): the hand fails. But when the server then said
 * the seat was opened on another device, the ledger's latest start (`ledgerFrom`) moved past that turn, and the checks on
 * moves the table played over looked only from there: green. The ledger had vouched for that turn before the notice (the
 * stretch it saved, `PlayRecord.vouched`), so the checks now take the moves of every stretch it vouched for.
 */
import { describe, expect, it } from 'vitest';
import { kindOf, withRules, type Action } from '@mjm/engine';
import { caveatKey, failureKey, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const NORMAL = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal. The server drops the seat's move on its third discard turn; the table times the seat out when its clock runs
 * out (45 s). Once the phone was shown that move, with `notice` the server says the seat was opened on another device, and
 * the player resumes from Home 3 s later; the hand is played out.
 */
function droppedThenNotice(code: string, notice: boolean) {
  let discards = 0;
  let target = -1;
  let dropped: Action | null = null;
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    think: () => 1_000,
    upFilter: (m, w) => {
      if (dropped || m.t !== 'action' || target < 0 || w.c.state.view?.turnCounter !== target) return true;
      dropped = m.action;
      return false;
    },
    onTick: (w) => {
      if (target < 0 && w.discardTurn() && w.current() && ++discards === 3) target = w.host.game!.turnCounter;
    },
  });
  w.dealt();
  need(w.until(() => dropped !== null && (w.c.state.view?.turnCounter ?? -1) > target, 120_000));
  // The table's own move there is another tile than the one the seat discarded (else nothing was taken from it).
  const played = (w.host.game?.actionLog ?? []).find((e) => e.seat === 0 && e.n === target && e.source !== 'player');
  const tileOf = (a: unknown) => ((a as { type?: string }).type === 'discard' ? kindOf((a as { tile: number }).tile) : null);
  need(!!played && tileOf(dropped) !== null && tileOf(played.action) !== tileOf(dropped));
  if (notice) {
    w.line.inject({ t: 'disconnected' } as HostMessage);
    for (let t = 0; t < 6; t++) w.step();
    need(w.c.state.kicked);
    w.restart();
  }
  w.finish();
  return w;
}

describe('a move the table played over, then a seat-taken notice', () => {
  it('the table’s move shown on the same link 44 s after the move went out, then the notice and a resume: red (it was green)', () => {
    const w = scenario((i) => droppedThenNotice(`VL${i}`, true));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['moveIgnored']));
  });

  it('control: the same with no notice: red, as before', () => {
    const w = scenario((i) => droppedThenNotice(`VN${i}`, false));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['moveIgnored']));
  });
});
