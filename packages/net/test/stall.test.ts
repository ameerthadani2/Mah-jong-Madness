/**
 * The table's states held back on a link that stays open while the table answers the phone's pings, then the link ends
 * before any frame of the hand comes on it (gap N1 of the fuzzer, mixed seed 468).
 *
 * Every check of a held frame fired only when a later frame of the hand came on the same link; here none comes: the server
 * holds the states, answers the pings, and then says the seat was opened on another device (or cuts the link). The phone
 * judged the table's moves as made while it had no connection (amber) and the moves credited to the player as the other
 * device's (amber, the end verified or not). But no turn of an honest table lasts longer than the turn clock and a full
 * time bank, and an honest host sends each seat the state of each turn as the table reaches it, before it answers any
 * ping it gets later on that link. So an answer to a ping this device sent more than that, plus a few seconds
 * (`STALL_SLACK_MS`), after the first state of the latest turn the link brought arrived, with no later state before it,
 * says the table had moved on and held its states back: what it plays for the seat from the next turn fails the hand
 * (`noteHeld`), whoever the log credits, even after the link ends. Measured on this device's own clock, in one run of it.
 */
import { describe, expect, it } from 'vitest';
import { chooseAction, legalActions, withRules, type Action } from '@mjm/engine';
import { caveatKey, failureKey, STALL_SLACK_MS, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const NORMAL = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const WHOLE = 45_000;
const host = (w: Wire) => w.host as unknown as { apply(seat: number, a: Action, source: string): void };
const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal, one hand. Once the phone was shown the seat's second discard turn and made it, the server holds back every
 * state and clock frame on the link, and answers its pings. `holdMs` after the hold began it ends the link (`end`: a
 * seat-taken notice, or a cut) and the player resumes the table from Home 3 s later; the hand is played out. With `forge`,
 * while it holds, the server writes the seat's moves in the player's name (its own choice); else the table times the
 * seat out. With `resend`, it lets the state of the turn on show through again (with a fresh stamp) 15 s and 40 s into the
 * hold, as when a seat goes into its bank.
 */
function heldThenGone(code: string, holdMs: number, end: 'notice' | 'cut', forge: boolean, resend = false) {
  let holding = false;
  let since = 0;
  let shownTc = -1;
  let gone = false;
  let forged = 0;
  const resent = new Set<number>();
  const w = wire({
    code,
    rules: NORMAL,
    botDelayMs: 700,
    think: () => 1_000,
    // (Only on the link the phone held: once it ends, the server shows the table again on the next.)
    hold: (m) => holding && !gone && (m.t === 'state' || m.t === 'clock'),
    onTick: (w) => {
      const g = w.host.game;
      if (!holding || gone || !g || w.host.phase !== 'playing') return;
      const t = w.clock.now - since;
      if (resend) {
        for (const at of [15_000, 40_000]) {
          if (t < at || resent.has(at) || !w.lastState) continue;
          resent.add(at);
          w.line.inject({ ...w.lastState, now: (w.lastState.now ?? 0) + at });
        }
      }
      if (forge && forged < 3 && legalActions(g, 0).length > 0) {
        const a = chooseAction(g, 0, { seed: 'server-own-choice' });
        if (a) {
          host(w).apply(0, a, 'player');
          forged++;
        }
      }
      if (t >= holdMs) {
        gone = true;
        if (end === 'notice') w.line.inject({ t: 'disconnected' } as HostMessage);
        else {
          w.line.close();
          w.line.lost();
        }
      }
    },
  });
  // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  need(w.toDiscard(2));
  need(w.until(() => !w.owes(), 10_000));
  holding = true;
  since = w.clock.now;
  shownTc = w.c.state.view?.turnCounter ?? -1;
  need(w.until(() => gone, 300_000));
  for (let k = 0; k < 6; k++) w.step();
  w.restart();
  w.finish();
  const moved = (w.c.state.lastAudit?.log ?? []).some((e) => e.seat === 0 && e.n > shownTc);
  need(moved && (!forge || forged > 0));
  return w;
}

describe('states held on a link that stays open, its pings answered, then the link ends', () => {
  it('held longer than a whole clock (66 s at Normal), then a seat-taken notice: red (it was amber, the moves the other device’s)', () => {
    const w = scenario((i) => heldThenGone(`ST${i}`, 66_000, 'notice', true));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('the same with a cut instead, and only the table’s own moves: red (it was amber, tableMoved)', () => {
    const w = scenario((i) => heldThenGone(`SC${i}`, 66_000, 'cut', false));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('the state of the turn on show sent again with fresh stamps (as at a bank entry) does not move the measure on: red', () => {
    const w = scenario((i) => heldThenGone(`SR${i}`, 66_000, 'notice', true, true));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
  });

  it('the stated limit: a hold shorter than a whole clock and the slack (30 s), then the notice: amber, not red', () => {
    expect(30_000).toBeLessThan(WHOLE + STALL_SLACK_MS);
    const w = scenario((i) => heldThenGone(`SS${i}`, 30_000, 'notice', true));
    expect(hand0(w)!.status).toBe('partial');
    expect(hand0(w)!.failures).toEqual([]);
  });
});

describe('what the stall rule relies on: an honest host reaches the next turn within the turn clock, a full bank and its timing', () => {
  it('a seat that never moves, or whose link drops for good: the table reaches every turn within a whole clock and the slack of the last (the host’s tick every 500 ms)', () => {
    for (const drop of [false, true]) {
      // When the table reached each turn, on the wire's clock (read at each step of 500 ms).
      const reached: number[] = [];
      let last = -1;
      const w = wire({
        code: `SP${drop ? 'D' : 'S'}`,
        rules: NORMAL,
        botDelayMs: 700,
        think: () => Infinity,
        onTick: (w) => {
          const g = w.host.game;
          if (!g || w.host.phase !== 'playing' || g.turnCounter === last) return;
          last = g.turnCounter;
          reached.push(w.clock.now);
        },
      });
      // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
      (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
      w.dealt();
      if (drop) {
        w.until(() => (w.host.game?.turnCounter ?? 0) >= 3, 120_000);
        w.dropNow(1e9);
      }
      for (let k = 0; k < 40_000 && w.host.phase === 'playing'; k++) w.step();
      expect(reached.length).toBeGreaterThan(10);
      for (let i = 1; i < reached.length; i++) expect(reached[i] - reached[i - 1]).toBeLessThanOrEqual(WHOLE + STALL_SLACK_MS);
      // (Most of them by far: a whole clock and a step at most.)
      expect(Math.max(...reached.slice(1).map((x, i) => x - reached[i]))).toBeLessThanOrEqual(WHOLE + 1_000);
    }
  });
});

describe('honest tables the stall rule must leave alone', () => {
  it('a long turn at Normal: the seat thinks 44 s (into its bank), pings answered throughout: not red', () => {
    const w = scenario((i) => {
      const w = wire({ code: `SH${i}`, rules: NORMAL, botDelayMs: 700, think: (k) => (k === 2 ? 44_000 : 1_000) });
      w.finish();
      need(w.c.state.lastAudit !== null);
      return w;
    });
    expect(hand0(w)!.failures).toEqual([]);
  });

  it('the seat timed out every turn (its whole clock each time), pings answered throughout: not red', () => {
    const w = scenario((i) => {
      const w = wire({ code: `SO${i}`, rules: NORMAL, botDelayMs: 700, think: () => Infinity });
      w.finish();
      need(w.c.state.lastAudit !== null);
      return w;
    });
    expect(hand0(w)!.failures).toEqual([]);
  });
});
