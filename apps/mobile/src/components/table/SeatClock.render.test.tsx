/**
 * The seat plates follow the turn clock (each ring counts its seat's clock down on its own: TableParts' SeatPlate), and
 * none of them is ever a live region: one would be read out at every tick, over the tile names the player listens to.
 * The clock's two notices have a polite region of their own (ClockParts' ClockAnnouncer, rendered in
 * src/screens/TablePlay.render.test.tsx). Each form of plate the table draws is run through every state of its clock.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import type { PlayerView } from '@mjm/engine';
import type { SeatInfo } from '@mjm/net';
import { SeatBadge } from '../TableParts';
import type { SeatReaction } from '../SeatMotion';
import type { TurnClock } from './turnClock';

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 2, 9) });
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

const player = { melds: [], flowers: [], discards: [], handCount: 16 } as unknown as PlayerView;
const me: SeatInfo = { seat: 0, name: 'Mei', peerId: 'p0', isBot: false, connected: true };
const bot: SeatInfo = { seat: 1, name: 'Ah Hua (Bot)', peerId: null, isBot: true, connected: true };
const away: SeatInfo = { seat: 3, name: 'Wei', peerId: 'p3', isBot: false, connected: false };

/** The forms of plate the table draws: across the felt (a row), a side seat in landscape and in portrait, my own. */
const FORMS = [
  { name: 'across', props: { maxNameWidth: 120 } },
  { name: 'side, landscape', props: { side: true, maxNameWidth: 90 } },
  { name: 'side, portrait', props: { side: true, vertical: true, maxNameWidth: 80 } },
  { name: 'mine, under the hand', props: { vertical: true, maxNameWidth: 70 } },
] as const;

function plate(form: (typeof FORMS)[number], info: SeatInfo, clock: TurnClock | null, extra: { reaction?: SeatReaction; emote?: string } = {}) {
  return (
    <SeatBadge seat={info.seat} info={info} player={player} dealerSeat={0} isTurn={clock !== null} score={-40} viewerSeat={0} size={40} clock={clock} {...form.props} {...extra} />
  );
}

/** Every element a screen reader would read out as a live region, as "type (region)". */
const liveRegions = () =>
  screen.container
    .queryAll((n) => (n.props.accessibilityLiveRegion ?? 'none') !== 'none' || (n.props['aria-live'] ?? 'off') !== 'off')
    .map((n) => `${n.type} (${n.props.accessibilityLiveRegion ?? n.props['aria-live']})`);
/** The plate's timer ring: how much of it is drawn, and its colour (red when the clock is urgent); null when it has none. */
function ring(): { length: number; colour: unknown } | null {
  const arcs = screen.container.queryAll((n) => n.type === 'RNSVGCircle' && Array.isArray(n.props.strokeDasharray));
  return arcs.length ? { length: Number(arcs[0].props.strokeDasharray[0]), colour: JSON.stringify(arcs[0].props.stroke) } : null;
}

/** Runs the clock on to each of `at` (seconds from now) and checks the plate there; returns its ring at each. */
async function checkAt(at: number[]) {
  const start = Date.now();
  const rings: Array<ReturnType<typeof ring>> = [];
  for (const s of at) {
    await act(async () => {
      jest.advanceTimersByTime(start + s * 1000 - Date.now());
    });
    expect(liveRegions()).toEqual([]);
    rings.push(ring());
  }
  return rings;
}
const lengths = (rings: Array<ReturnType<typeof ring>>) => rings.map((r) => r?.length);

describe('the seat plates on the turn clock', () => {
  it.each(FORMS.map((f) => [f.name, f] as const))('%s: never a live region, from the clock’s first second to its last, nor in the time bank', async (_name, form) => {
    // Another seat on its turn clock: 15 s, the last five red, then out.
    await render(plate(form, bot, { deadline: Date.now() + 15_000, total: 15, bank: false }));
    // 15, 14, 9, 5, 4, 1 and 0 seconds left, and a second past the end.
    const turn = await checkAt([0, 1, 6, 10, 11, 14, 15, 16]);
    // The ring did follow the clock down to nothing, and went red for its last five seconds.
    for (let i = 1; i <= 6; i++) expect(turn[i]!.length).toBeLessThan(turn[i - 1]!.length);
    expect(lengths(turn.slice(-2))).toEqual([0, 0]);
    expect(turn[3]!.colour).not.toBe(turn[2]!.colour);
    // Then its time bank, red throughout: 30, 29, 5, 1 and 0 seconds left.
    await screen.rerender(plate(form, bot, { deadline: Date.now() + 30_000, total: 30, bank: true }));
    const bank = await checkAt([0, 1, 25, 29, 30, 31]);
    expect(bank[0]!.colour).toBe(turn[3]!.colour);
    expect(lengths(bank.slice(-2))).toEqual([0, 0]);
  });

  it.each(FORMS.map((f) => [f.name, f] as const))('%s: never a live region on my own clock, through my turn and on into my bank', async (_name, form) => {
    // My own move, on the table client's own clock: the turn ends 15 s from now and the bank 30 s after it.
    const start = Date.now();
    const own = { ownClock: () => ({ turnEnd: start + 15_000, bankEnd: start + 45_000 }), clockNow: () => Date.now() };
    await render(plate(form, me, { deadline: start + 15_000, total: 15, bank: false, own }));
    const rings = await checkAt([0, 5, 10, 14, 15, 16, 30, 44, 45, 46]);
    expect(rings[0]!.length).toBeGreaterThan(0);
    // Into the bank at 15 s, the ring full again.
    expect(rings[4]!.length).toBeGreaterThan(rings[3]!.length);
    expect(lengths(rings.slice(-2))).toEqual([0, 0]);
  });

  it('is no live region off the clock either: waiting, offline, the dealer, just won, or with an emote up', async () => {
    let key = 0;
    for (const form of FORMS) {
      await render(plate(form, bot, null));
      expect(liveRegions()).toEqual([]);
      expect(ring()).toBeNull();
      await screen.rerender(plate(form, away, null));
      expect(liveRegions()).toEqual([]);
      await screen.rerender(plate(form, { ...bot, seat: 0 }, null, { reaction: { kind: 'win', key: ++key, at: Date.now() }, emote: 'thumbs' }));
      expect(liveRegions()).toEqual([]);
      await act(async () => {
        jest.advanceTimersByTime(4000);
      });
      expect(liveRegions()).toEqual([]);
      await screen.unmount();
    }
  });
});
