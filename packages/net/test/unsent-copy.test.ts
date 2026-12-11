/**
 * A move the log credits to the player while the same move, made on this device, still waits for the app's journal (direct
 * seed 57 of the fuzzer).
 *
 * With the journal, `act` files a move and sends it only once the journal has written it. A slow write (a phone's storage)
 * leaves the move filed, with no time it went out (`SentAction.out`). The copy rule took such a move for the one the table
 * played, so a server that guessed the player's move (a win, which the timeout rule always takes, is easy to guess) could
 * write it as the player's own before it was sent: green. No table can play a move it never received: the move this run
 * filed with the journal and has not sent is not a copy, and the entry fails the hand.
 */
import { describe, expect, it } from 'vitest';
import { legalActions, withRules, type Action } from '@mjm/engine';
import { caveatKey, failureKey, type JournalEntry } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const NORMAL = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const host = (w: Wire) => w.host as unknown as { apply(seat: number, a: Action, source: string): void };
const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal. The journal's write of the seat's third move never ends (`hang`) or ends at once; 1 s after the phone filed it,
 * the server writes that very move in the player's name (when the table still owes it).
 */
function guessed(code: string, hang: boolean) {
  let k = 0;
  let pending: { tc: number; action: Action; at: number } | null = null;
  let written = false;
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    think: () => 1_500,
    journal: true,
    journalWrite: (e: JournalEntry, w) => {
      if (e.hand !== 0 || ++k !== 3) return;
      pending = { tc: e.tc, action: e.action as Action, at: w.clock.now };
      return hang ? new Promise<void>(() => undefined) : undefined;
    },
    onTick: (w) => {
      const g = w.host.game;
      if (!pending || written || !g || w.host.phase !== 'playing') return;
      if (g.turnCounter !== pending.tc || legalActions(g, 0).length === 0 || w.clock.now < pending.at + 1_000) return;
      written = true;
      host(w).apply(0, pending.action, 'player');
    },
  });
  w.finish();
  need(hang ? written : pending !== null);
  return w;
}

describe('a move credited to the player while the same move still waits for the journal', () => {
  it('the write never ends, the move never goes out, and the log credits it to the player: red (it was green)', () => {
    const w = scenario((i) => guessed(`UC${i}`, true));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['moveUnsent']));
  });

  it('control: the write ends at once, the move goes out and the table plays it: not red', () => {
    const w = scenario((i) => guessed(`UO${i}`, false));
    expect(hand0(w)!.failures).toEqual([]);
  });
});
