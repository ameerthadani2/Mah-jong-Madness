/**
 * The first hand of a match, dealt with a stand-in share because the phone's link dropped right after its commit request
 * (gap N3 of the fuzzer, mixed seed 970).
 *
 * The phone holds no frame of the hand from before the table's first move for its seat, and it never revealed, so the old
 * fixed point of a deal (the time its share went out) is missing; the hand before (there is none) gives no point either.
 * Before, such a move was not judged at all: a server that cut the link at the commit request could time the seat out at
 * once and the hand was amber. Now the commit request is a point too: an honest host deals a hand only after every commit
 * request it sends for it, and sends one on a link only after the phone joined it, so the table's first move for the seat
 * comes a whole clock (the turn clock and the full bank) after that join, on the phone's own clock
 * (`AttemptRecord.askedAt`).
 */
import { describe, expect, it } from 'vitest';
import { legalActions, withRules, type Action, type GameState } from '@mjm/engine';
import { caveatKey, failureKey } from '../src/index';
import { cleanCeremony } from '../src/clientrecords';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const RULES = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const host = (w: Wire) => w.host as unknown as { apply(seat: number, a: Action, source: string): void; timeoutAction(g: GameState, seat: number): Action };
const hand0 = (w: Wire) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal, one hand. The phone commits to hand 0 (the match's first), and its link drops right after: the table makes its
 * share and deals. With `early`, 300 ms into the hand the server plays the timeout rule's move for the seat (its clock is
 * 45 s); without, the table plays for the seat only when its clock runs out. The phone joins again `downMs` later, or (with
 * `restart`) the app restarts then and the restored client joins.
 */
function cutAtCommit(code: string, early: boolean, downMs: number, restart = false) {
  let dealtAt: number | null = null;
  let moved = false;
  let cut = false;
  const w = wire({
    code,
    rules: RULES,
    botDelayMs: 700,
    think: () => 1_000,
    fireClose: true,
    // (The commitment is on its way when the link drops: lost with it.)
    up: () => 200,
    onTick: (w) => {
      const g = w.host.game;
      if (!cut || !g || w.host.phase !== 'playing' || g.handNumber !== 0) return;
      if (dealtAt === null) dealtAt = w.clock.now;
      if (early && !moved && w.clock.now >= dealtAt + 300 && legalActions(g, 0).length > 0) {
        moved = true;
        host(w).apply(0, host(w).timeoutAction(g, 0), 'auto');
      }
    },
  });
  // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  w.step();
  need(w.c.state.ceremony === 'committed' && w.host.phase === 'commit');
  cut = true;
  if (restart) {
    w.line.close();
    w.line.lost();
    for (let t = 0; t < downMs / 500; t++) w.step();
    w.restart();
  } else w.dropNow(downMs);
  w.finish();
  need(!early || moved);
  need((w.c.state.lastAudit?.log ?? []).some((e) => e.seat === 0 && e.source !== 'player'));
  return w;
}

describe('the first hand dealt with a stand-in share after a cut at its commit request', () => {
  it('the table times the seat out 0.3 s into the hand, the phone back a second later: red (it was not judged, amber)', () => {
    const w = scenario((i) => cutAtCommit(`AA${i}`, true, 1_000));
    expect(hand0(w)!.status).toBe('failed');
    expect(hand0(w)!.failures).toEqual(expect.arrayContaining(['playedWhileDown']));
  });

  it('honest: the link down longer than the seat’s whole clock, the table timing it out when it runs out: amber (tableMoved), never red', () => {
    const w = scenario((i) => cutAtCommit(`AH${i}`, false, 50_000));
    expect(hand0(w)!.status).toBe('partial');
    expect(hand0(w)!.failures).toEqual([]);
    expect(hand0(w)!.caveats).toContain('tableMoved');
  });

  it('an app restart in between: the early move is not judged from a point of the run before (amber, not red)', () => {
    const w = scenario((i) => cutAtCommit(`AR${i}`, true, 1_000, true));
    expect(hand0(w)!.status).toBe('partial');
    expect(hand0(w)!.failures).toEqual([]);
  });
});

describe('the time a commit request came, in the saved record', () => {
  it('round-trips; a run and segment that do not match are dropped; an older record without it loads as before', () => {
    const base = { hand: 0, fromStart: true, linkLost: false, dealt: false };
    const rec = cleanCeremony({
      ...base,
      attempts: [
        { n: 1, committed: true, revealed: false, stoodIn: false, askedAt: 5, askedEpoch: 0, askedRun: 'r', askedSeg: 0 },
        { n: 2, committed: true, revealed: false, stoodIn: false, askedAt: 5, askedEpoch: 0, askedRun: 'r', askedSeg: -1 },
        { n: 3, committed: true, revealed: false, stoodIn: false },
      ],
    });
    expect(rec.attempts[0]).toMatchObject({ askedAt: 5, askedEpoch: 0, askedRun: 'r', askedSeg: 0 });
    expect(rec.attempts[1].askedRun).toBeUndefined();
    expect(rec.attempts[1].askedSeg).toBeUndefined();
    expect(rec.attempts[2]).toEqual({ n: 3, committed: true, revealed: false, stoodIn: false });
  });
});
