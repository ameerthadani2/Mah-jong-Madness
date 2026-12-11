/**
 * A hand whose deal an app restarted since holds no record of (gap N2 of the fuzzer).
 *
 * The phone is welcomed back after a short drop at the end of hand 0; from then on the server holds back every frame about
 * hand 1 (its commit request too), deals it with a share of its own making, and writes moves for the seat. The app
 * restarts, and the restored client is first shown hand 1 at its end. It cannot say whether the app was asked to commit
 * just before it stopped (a save waits 0.4 s), so the hand is amber, not red, for the share (`appRestart`). But it watched
 * none of the moves the log credits to its seat before the first state it was shown: like the moves of a missed hand they
 * keep the end of the match from being shown verified (before, the end was shown verified). And where the app's journal
 * vouches for the restored record and the server named no other device, every move this device sent is on record: a move
 * the log credits to the player that it does not hold was never made here, and an honest table takes a move as the
 * player's own only from a device that holds the seat (another one would have been named): red.
 */
import { describe, expect, it } from 'vitest';
import { chooseAction, legalActions, withRules, type Action, type GameState } from '@mjm/engine';
import { caveatKey, failureKey, type HostMessage, type SerializedClient } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const RULES = withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 });
const host = (w: Wire) => w.host as unknown as { apply(seat: number, a: Action, source: string): void; timeoutAction(g: GameState, seat: number): Action };
const verdictOf = (w: Wire, h: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === h);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal, two hands. Hand 0 is played; from hand 1's commit request on, the server holds back every frame about hand 1
 * but its end, on every link (its commit request, the stand-in notice, states, clock frames; the answers to pings too). The
 * table deals hand 1 with a share it makes for the seat once its commit window closed, and `forge`:
 *   player : the server writes the seat's first three moves as the player's own, its own choice of move;
 *   auto   : it plays them as the table's own (the timeout rule), at once;
 *   none   : nothing: the table times the seat out when its clock runs out.
 * The app restarts 20 s into hand 1 (`journal`: with its journal of moves; `elsewhere`: the welcome of the restored client
 * says another device held the seat).
 */
function heldThenRestart(code: string, forge: 'player' | 'auto' | 'none', journal: boolean, elsewhere = false) {
  let hold = false;
  let dealtAt: number | null = null;
  let forged = 0;
  let restarted = false;
  const w = wire({
    code,
    rules: RULES,
    botDelayMs: 700,
    think: () => 1_000,
    intermissionSeconds: 5,
    journal,
    watch: false,
    map: (m) => {
      if (elsewhere && restarted && m.t === 'welcome') return { ...m, elsewhere: true } as HostMessage;
      if (m.t === 'commit_request' && m.handNumber === 1) hold = true;
      if (!hold) return m;
      return m.t === 'welcome' || m.t === 'lobby' || m.t === 'hand_over' || m.t === 'match_over' ? m : null;
    },
    onTick: (w) => {
      const g = w.host.game;
      if (!hold || !g || w.host.phase !== 'playing' || g.handNumber !== 1) return;
      if (dealtAt === null) dealtAt = w.clock.now;
      if (forge !== 'none' && forged < 3 && legalActions(g, 0).length > 0) {
        const a = forge === 'player' ? chooseAction(g, 0, { seed: 'server-own-choice' }) : host(w).timeoutAction(g, 0);
        if (!a) return;
        host(w).apply(0, a, forge === 'player' ? 'player' : 'auto');
        forged++;
      }
      if (!restarted && w.clock.now >= dealtAt + 20_000) {
        restarted = true;
        w.restart();
      }
    },
  });
  // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 40_000 && !w.c.state.matchOver; k++) w.step();
  need(restarted && w.c.state.matchOver && (forge === 'none' || forged === 3));
  return { w, verified: w.c.state.matchEndVerified };
}

describe('a hand dealt while every frame of it was held back, judged by an app restarted since', () => {
  it('moves written in the player’s name, the app with its journal and no other device named: red (a move this seat never made; it was amber, the end verified)', () => {
    const r = scenario((i) => heldThenRestart(`FP${i}`, 'player', true));
    expect(verdictOf(r.w, 1)!.status).toBe('failed');
    expect(verdictOf(r.w, 1)!.failures).toEqual(expect.arrayContaining(['moveInvented']));
    expect(r.verified).toBe(false);
  });

  it('the same without the app’s journal: amber (the app cannot say what it sent before it stopped), the end not verified', () => {
    const r = scenario((i) => heldThenRestart(`FN${i}`, 'player', false));
    expect(verdictOf(r.w, 1)).toMatchObject({ status: 'partial', failures: [] });
    expect(r.verified).toBe(false);
  });

  it('the same with the journal, the welcome saying another device held the seat: amber, the end not verified', () => {
    const r = scenario((i) => heldThenRestart(`FE${i}`, 'player', true, true));
    expect(verdictOf(r.w, 1)).toMatchObject({ status: 'partial', failures: [] });
    expect(r.verified).toBe(false);
  });

  it('the table’s own moves for the seat before it was shown the hand: not red; the end not verified, since this device did not watch them', () => {
    for (const forge of ['auto', 'none'] as const) {
      const r = scenario((i) => heldThenRestart(`FT${forge}${i}`, forge, true));
      expect(verdictOf(r.w, 1)!.failures).toEqual([]);
      expect(verdictOf(r.w, 1)!.status).toBe('partial');
      expect(r.verified).toBe(false);
    }
  });

  it('honest: the app restored from a record written before hand 1’s commit request, with the journal of the moves it made in hand 1 since: those moves are its own, not red', () => {
    const w = scenario((i) => {
      const kept: { older: SerializedClient | null } = { older: null };
      const w = wire({ code: `FJ${i}`, rules: RULES, botDelayMs: 700, think: () => 1_000, intermissionSeconds: 5, journal: true, map: (m) => {
        if (m.t === 'commit_request' && m.handNumber === 1 && kept.older === null) kept.older = JSON.parse(JSON.stringify(w.c.serialize())) as SerializedClient;
        return m;
      } });
      for (let k = 0; k < 40_000 && !(w.host.game?.handNumber === 1 && w.journal.some((e) => e.hand === 1)); k++) w.step();
      need(kept.older !== null && w.journal.some((e) => e.hand === 1) && w.host.phase === 'playing');
      w.restart(undefined, kept.older ?? undefined);
      for (let k = 0; k < 40_000 && !w.c.state.matchOver; k++) w.step();
      // (The restored record holds nothing of hand 1's deal: the restart came before it, as far as this client knows.)
      need(w.c.state.audits.some((a) => a.audit.handNumber === 1) && (w.c as unknown as { lapseHand: number | null }).lapseHand === 1);
      return w;
    });
    expect(verdictOf(w, 1)!.failures).toEqual([]);
  });
});
