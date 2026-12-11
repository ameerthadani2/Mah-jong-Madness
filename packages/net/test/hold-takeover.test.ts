/**
 * An honest server holds a hand's result back while the hand-end snapshot is written (`HostOptions.holdResult`). The phone
 * is on a slow uplink, so a move it made on what it showed reaches the table after the hand ended there: the table refuses
 * it (`not_playing`), and the refusal waits behind the held result. The player then opens the seat on a tablet before the
 * write lands (the phone's link is told `disconnected`, which waits too), and later comes back to the phone.
 *
 * A host with no hold sent the result to the phone's link first, then the refusal and the notice. The held host must send
 * the same, in the same order, once released: the result goes to the link it was due to even though the seat has moved
 * since. Before this was so, the phone was shown its legal move refused in a hand it never saw end (red), where a host
 * with no hold left the hand amber (the multi-human honest harness, seed 5011).
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { TableClient, transportLink, type ClientMessage, type HostMessage } from '../src/index';
import { Missed, scenario, seededDeals, testLimit } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};

const UP = 2_000;

function run(code: string, i: number, hold: boolean) {
  const releases: Array<() => void> = [];
  /** Frames that reached the phone's first link after the hand ended there, in order. */
  const frames: HostMessage[] = [];
  const acts: Array<{ at: number; m: ClientMessage }> = [];
  let ended = false;
  let firstLink = true;
  const w: Wire = wire({
    code,
    rules: withRules({ handsPerMatch: 2, turnSeconds: 4, timeBankSeconds: 0 }),
    intermissionSeconds: 8,
    up: () => UP,
    think: () => 200 + (i % 4) * 700,
    botDelayMs: 300 + (i % 3) * 900,
    ...(hold ? { holdResult: (release: () => void) => void releases.push(release) } : {}),
    upFilter: (m, ww) => {
      if (m.t === 'action') acts.push({ at: ww.clock.now, m });
      return true;
    },
    map: (m) => {
      if (ended && firstLink) frames.push(m);
      return m;
    },
  });
  for (let k = 0; k < 4_000 && w.host.phase !== 'hand_over'; k++) w.step(100);
  need(w.host.phase === 'hand_over' && w.host.game?.handNumber === 0);
  ended = true;
  const endAt = w.clock.now;
  // A move of the phone's is still on its way up: it reaches the table after the hand ended there.
  need(acts.some((a) => a.at > endAt - UP));
  for (let k = 0; k < 25; k++) w.step(100);
  // The player opens the seat on a tablet while the result is still held.
  const tablet = new TableClient(transportLink(w.hub.create('tablet'), 'host'), 'Tablet', undefined, { token: w.c.state.token ?? undefined });
  tablet.join();
  for (let k = 0; k < 5; k++) w.step(100);
  if (hold) {
    need(releases.length === 1);
    releases.shift()!();
  }
  for (let k = 0; k < 40; k++) w.step(100);
  // The refusal of the move came on the phone's link.
  need(frames.some((f) => f.t === 'error' && f.code === 'not_playing'));
  // Back on the phone.
  firstLink = false;
  w.restart();
  for (let k = 0; k < 8_000 && w.host.phase !== 'match_over'; k++) {
    w.step(100);
    while (releases.length) releases.shift()!();
  }
  for (let k = 0; k < 100; k++) w.step(100);
  return { frames, audits: w.c.state.audits, end: w.c.state.matchEndVerified };
}

describe('a held result, a late move refused behind it, and the seat opened on a tablet before it is released', () => {
  it('the phone’s old link gets the result before the refusal and the notice, as from a host with no hold; no hand is red', () => {
    const { frames, audits } = scenario((i) => run(`HT${i}`, i, true), 60);
    const kinds = frames.map((f) => f.t);
    const result = kinds.indexOf('hand_over');
    expect(result).toBeGreaterThanOrEqual(0);
    expect(result).toBeLessThan(frames.findIndex((f) => f.t === 'error' && f.code === 'not_playing'));
    expect(result).toBeLessThan(kinds.indexOf('disconnected'));
    expect(audits.map((a) => a.audit.handNumber)).toContain(1);
    expect(audits.filter((a) => a.status === 'failed').map((a) => a.failures)).toEqual([]);
  }, testLimit(60_000));

  it('control: the same with no hold', () => {
    const { audits } = scenario((i) => run(`HN${i}`, i, false), 60);
    expect(audits.filter((a) => a.status === 'failed').map((a) => a.failures)).toEqual([]);
  }, testLimit(60_000));
});
