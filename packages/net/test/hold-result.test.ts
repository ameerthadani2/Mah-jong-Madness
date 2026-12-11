/**
 * A server that saves its tables holds a hand's result back until the hand-end snapshot is written
 * (`HostOptions.holdResult`; the signal server's persister releases it, apps/signal/src/persist.ts). A table it restores
 * after a crash is then never behind a result a player was shown: a phone that saw a hand end and is shown the same hand
 * again fails the table, honest or not.
 *
 * While the result is held, every frame the host sends waits behind it, in order (a move's refusal, a ping's answer, a
 * welcome), and the intermission has not begun: so each seat gets what a host that showed the result at once would
 * have sent, only later, and nothing overtakes the result it followed (an answer to a ping that came before the result
 * would say the result was held back on a link that stayed open).
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import type { HostMessage } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};

/** Two hands; the result of each is held until the test releases it. `frames` collects what reaches the phone after the hand ended. */
function held(code: string) {
  const releases: Array<() => void> = [];
  const frames: HostMessage[] = [];
  let ended = false;
  const w: Wire = wire({
    code,
    rules: withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 }),
    intermissionSeconds: 3,
    holdResult: (release) => void releases.push(release),
    map: (m) => {
      if (ended) frames.push(m);
      return m;
    },
  });
  for (let k = 0; k < 4_000 && w.host.phase !== 'hand_over'; k++) w.step();
  need(w.host.phase === 'hand_over' && releases.length === 1);
  ended = true;
  return { w, releases, frames };
}

describe('a hand’s result held back until the server has written the table', () => {
  it('nothing about the hand goes out, and no next hand is dealt, however long it waits; then the result goes out first, the intermission from then', () => {
    const { w, releases, frames } = scenario((i) => held(`HR${i}`));
    // Longer than the intermission: the table waits. The phone pings (its watch), and it is answered only later.
    for (let k = 0; k < 12; k++) w.step();
    expect(w.host.phase).toBe('hand_over');
    expect(w.c.state.lastResult).toBeNull();
    expect(frames).toEqual([]);
    // A move, and "next", made now: neither is acted on, the move's refusal waits behind the result.
    w.c.ready();
    expect(w.host.phase).toBe('hand_over');
    const at = w.clock.now;
    releases[0]();
    w.step();
    expect(w.c.state.lastResult).not.toBeNull();
    expect(frames[0]?.t).toBe('hand_over');
    const result = frames[0] as Extract<HostMessage, { t: 'hand_over' }>;
    // Every answer that waited is stamped no earlier than the result.
    for (const f of frames.slice(1)) if (f.t === 'pong') expect(f.now).toBeGreaterThanOrEqual(result.now!);
    // The intermission runs from the release.
    expect(result.deadline).toBeGreaterThanOrEqual(at + 3_000 - 1);
    // Nothing on the phone's audit of the hand says the table held anything back.
    const audit = w.c.state.audits.find((a) => a.audit.handNumber === 0);
    expect(audit?.status).toBe('ok');
  });

  it('a phone that joins again while the result is held gets its welcome, then the result, once released', () => {
    const { w, releases, frames } = scenario((i) => held(`HJ${i}`));
    w.dropNow(1_000);
    for (let k = 0; k < 6; k++) w.step();
    expect(frames.some((f) => f.t === 'welcome')).toBe(false);
    releases[0]();
    w.step();
    const kinds = frames.map((f) => f.t);
    expect(kinds.indexOf('welcome')).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf('hand_over')).toBeGreaterThan(kinds.indexOf('welcome'));
    expect(w.c.state.lastResult).not.toBeNull();
  });

  it('the match goes on once released, and every hand is green', () => {
    const { w, releases } = scenario((i) => held(`HM${i}`));
    releases[0]();
    for (let k = 0; k < 4_000 && w.host.phase !== 'hand_over'; k++) w.step();
    for (let k = 0; k < 4_000 && releases.length < 2; k++) w.step();
    expect(releases.length).toBe(2);
    releases[1]();
    for (let k = 0; k < 100 && w.host.phase !== 'match_over'; k++) w.step();
    expect(w.host.phase).toBe('match_over');
    expect(w.c.state.audits.map((a) => a.status)).toEqual(['ok', 'ok']);
  });
});
