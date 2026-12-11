/**
 * A phone with no record of the table, seated at a hand's end, told the table stood in for the seat (mixed seed 6534 of
 * the fuzzer, and its long-run look-alike 101087).
 *
 * The phone that held the seat lost its link at the hand's commit request; the table dealt with a share it made for the
 * seat and played on. A new phone (no record, the table's token) joins while the hand's result is on show: an honest host
 * welcomes it, says another device held the seat (the device differs), says it stood in (`stand_in`), and sends the result.
 * That phone was shown nothing of the hand: it did not watch the moves the log credits to the seat. The stand-in notice
 * made the hand count as one it took part in, so those moves were not held to anything and the end of the match was shown
 * verified. Now a stand-in hand whose ledger this device did not hold from the deal counts like a hand joined part-way:
 * the end is not shown as verified, and the moves credited to the player there are noted as another device's (amber).
 */
import { describe, expect, it } from 'vitest';
import { chooseAction, legalActions, withRules, type Action } from '@mjm/engine';
import { caveatKey, failureKey, TableClient, transportLink } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();

const need = (cond: boolean) => {
  if (!cond) throw new Missed();
};
const RULES = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const host = (w: Wire) => w.host as unknown as { apply(seat: number, a: Action, source: string): void; seats: Array<{ token?: string }> };
const verdict = (c: TableClient) => {
  const a = c.state.audits.find((x) => x.audit.handNumber === 0);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};

/**
 * Normal, one hand. The phone's link drops with its commitment on the way: the table deals with a share it makes. With
 * `forge`, the server writes the seat's first three moves in the player's name (its own choice); without, the table times
 * the seat out when its clock runs out. At the hand's end a new phone joins with the table's token (`fresh`), or the phone
 * that held the seat comes back (control).
 */
function lateStandIn(code: string, forge: boolean, fresh: boolean) {
  let forged = 0;
  let cut = false;
  const w = wire({
    code,
    rules: RULES,
    botDelayMs: 700,
    think: () => 1_000,
    intermissionSeconds: 5,
    watch: false,
    up: () => 200,
    onTick: (w) => {
      const g = w.host.game;
      if (!cut || !forge || forged >= 3 || !g || w.host.phase !== 'playing' || legalActions(g, 0).length === 0) return;
      const a = chooseAction(g, 0, { seed: 'server-own-choice' });
      if (!a) return;
      host(w).apply(0, a, 'player');
      forged++;
    },
  });
  // The table plays on while nobody human is connected (as the server's does once a hand is dealt).
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  w.step();
  need(w.c.state.ceremony === 'committed' && w.host.phase === 'commit');
  cut = true;
  w.dropNow(1e9);
  for (let k = 0; k < 20_000 && w.host.phase !== 'hand_over'; k++) w.step();
  need(w.host.phase === 'hand_over' && (!forge || forged === 3));
  let c = w.c;
  if (fresh) {
    c = new TableClient(transportLink(w.hub.create('fresh-device'), 'host'), 'Victim', undefined, { token: host(w).seats[0].token });
    c.join();
  } else {
    w.pendingReconnectAt = w.clock.now;
  }
  for (let k = 0; k < 200 && w.host.phase !== 'match_over'; k++) w.step();
  for (let k = 0; k < 10; k++) w.step();
  if (!fresh) c = w.c;
  need(c.state.matchOver && verdict(c) !== null);
  return { c, verified: c.state.matchEndVerified };
}

describe('a stand-in hand first shown at its end', () => {
  it('a new phone, moves written in the player’s name: amber with the other device named, the end not verified (it was verified)', () => {
    const r = scenario((i) => lateStandIn(`SLP${i}`, true, true));
    expect(verdict(r.c)).toMatchObject({ status: 'partial', failures: [] });
    expect(verdict(r.c)!.caveats).toEqual(expect.arrayContaining(['standIn', 'otherDevice']));
    expect(r.verified).toBe(false);
  });

  it('a new phone, only the table’s own moves for the seat: the end not verified, since it did not watch them', () => {
    const r = scenario((i) => lateStandIn(`SLA${i}`, false, true));
    expect(verdict(r.c)!.failures).toEqual([]);
    expect(r.verified).toBe(false);
  });

  it('control: the phone that held the seat from the deal comes back at the end, nothing written for the seat: not red', () => {
    const r = scenario((i) => lateStandIn(`SLC${i}`, false, false));
    expect(verdict(r.c)!.failures).toEqual([]);
  });

  it('control: the same phone, moves written in the player’s name: red (its ledger holds the hand from the deal)', () => {
    const r = scenario((i) => lateStandIn(`SLF${i}`, true, false));
    expect(verdict(r.c)!.status).toBe('failed');
    expect(verdict(r.c)!.failures).toEqual(expect.arrayContaining(['moveInvented']));
  });
});
