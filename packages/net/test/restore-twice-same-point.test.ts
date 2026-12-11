/**
 * An honest table restored twice to the same point (found by the round-2 honest check of the landing of unit 21; red there
 * and on main alike): the server restarts in the pause after hand 0 (restored at hand 0's result, as written),
 * and again 1 s after hand 1 is dealt, before its write of the deal has landed (a persister writes at most every 2 s, after
 * a 500 ms debounce, and a store takes a moment): it restores the table it last wrote, from before hand 1's deal (`at`:
 * hand 0's result, or hand 1's commit step), and deals hand 1 afresh. Both notices name hand 1 before its deal. The phone
 * had been shown hand 1's first turns. Each restore names itself (`restored.restore`), so the second notice is told apart from
 * the first sent again on a rejoin: the phone drops what it was shown again, and the hand is amber (a second restart in it),
 * not red ('Host showed two different states for turn …', as when it dropped them only once per hand). `live`: the control,
 * restored as it was.
 *
 * The same with the second restart in hand 1's ceremony, before the deal, once the phone has committed to attempt 1 (or
 * revealed): restored from hand 0's result, the table asks for attempt 1 again (found by the round-3 honest check: red
 * 'Host ran attempt 1 of this hand's deal twice' there and on main alike). The new name tells the second notice apart
 * from the first: the phone drops the attempt it was asked to commit to, and the hand is amber.
 */
import { expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { failureKey, type SerializedHost } from '../src/index';
import { seededDeals } from './support';
import { wire } from './wire';

seededDeals();

for (const [at, when] of [
  ['result', 'dealt'],
  ['commit', 'dealt'],
  ['live', 'dealt'],
  ['result', 'committed'],
  ['result', 'revealed'],
] as const)
  it(`second restore from ${at}${when === 'dealt' ? '' : `, once the phone ${when} in hand 1`}: no red`, () => {
    let atResult: SerializedHost | null = null;
    let atCommit: SerializedHost | null = null;
    let r0: number | null = null;
    let dealtAt: number | null = null;
    let restarts = 0;
    const w = wire({
      code: `TR${at}${when}`,
      rules: withRules({ handsPerMatch: 2, turnSeconds: 10, timeBankSeconds: 20 }),
      botDelayMs: 500,
      intermissionSeconds: 12,
      // (In the ceremony variants the phone's messages take 1.5 s to reach the table, so it holds a step open a while.)
      ...(when === 'dealt' ? {} : { up: () => 1_500 }),
      onTick: (w) => {
        const h = w.host as unknown as { phase: string; snapshot: { handNumber: number }; serialize(): SerializedHost };
        if (h.phase === 'hand_over' && h.snapshot.handNumber === 0) atResult = JSON.parse(JSON.stringify(h.serialize()));
        if (h.phase === 'commit' && h.snapshot.handNumber === 1) atCommit = JSON.parse(JSON.stringify(h.serialize()));
        if (r0 === null && w.c.state.audits.length > 0) r0 = w.clock.now;
        if (restarts === 0 && r0 !== null && w.clock.now >= r0 + 3_000) {
          restarts = 1;
          w.restartHost(1_000);
        }
        const rec = (w.c as unknown as { records: Array<{ hand: number; attempts: Array<{ committed: boolean; revealed: boolean }> }> }).records.find((r) => r.hand === 1);
        const inCeremony = (h.phase === 'commit' || h.phase === 'reveal') && h.snapshot.handNumber === 1;
        const reached = when === 'committed' ? inCeremony && !!rec?.attempts.some((a) => a.committed) : when === 'revealed' ? inCeremony && !!rec?.attempts.some((a) => a.revealed) : h.phase === 'playing' && h.snapshot.handNumber === 1;
        if (restarts === 1 && dealtAt === null && reached) dealtAt = w.clock.now - (when === 'dealt' ? 0 : 1_000);
        if (restarts === 1 && dealtAt !== null && w.clock.now >= dealtAt + 1_000) {
          restarts = 2;
          const snap = at === 'result' ? atResult : at === 'commit' ? atCommit : null;
          if (snap) (w.host as unknown as { serialize(): unknown }).serialize = () => snap;
          w.restartHost(1_000);
        }
      },
    });
    for (let e = 0; e < 900_000 && !(w.c.state.matchOver && w.host.phase === 'match_over'); e += 500) w.step();
    expect(restarts).toBe(2);
    const red = w.c.state.audits.filter((a) => a.status === 'failed').map((a) => `h${a.audit.handNumber}:${[...new Set(a.failures.map((f) => failureKey(f) ?? f))].join(',')}`);
    expect(red).toEqual([]);
    expect(w.c.state.audits.some((a) => a.audit.handNumber === 1)).toBe(true);
  });
