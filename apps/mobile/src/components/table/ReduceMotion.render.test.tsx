/**
 * Reduce motion at the table (iOS Reduce Motion, Android Remove animations). The setting is the system's, read when the
 * table first needs it and followed when the player changes it (src/display/reducedMotion.ts); with it on, every animated
 * table piece shows its end state at once and starts no animation: a discard sits in its pond, the winner's tiles are face
 * up, a number shows its value, a call-out and a seat's reaction show for their time and go, a seat on its turn keeps a
 * steady halo, and a win celebration is one still frame. React Native's AccessibilityInfo is jest's stand-in here: these
 * tests answer for the system.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View } from 'react-native';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import type { TileId, WinRecord } from '@mjm/engine';
import { Flip, RollUpText, SlideIn } from './Motion';
import { CallBanner, WinReveal } from './CallBanner';
import { calloutMs, reactionHoldMs } from './feel';
import { SeatMotion } from '../SeatMotion';
import { WinCelebration } from '../Celebrations';
import { Text } from '../Text';
import { useReducedMotion } from '../../display/reducedMotion';
import { colors } from '../../theme';

/** What the system answers when the app asks whether reduce motion is on, and the listener the app gave it for changes. */
let systemSays = false;
let onChange: ((reduced: boolean) => void) | null = null;
/** React Native's animations, watched: none may start while reduce motion is on. */
let animations: Record<'timing' | 'spring' | 'loop', unknown>;

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 2, 9) });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(async () => systemSays);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, handler: (reduced: boolean) => void) => {
    if (event === 'reduceMotionChanged') onChange = handler;
    return { remove: () => undefined };
  }) as never);
  animations = { timing: jest.spyOn(Animated, 'timing'), spring: jest.spyOn(Animated, 'spring'), loop: jest.spyOn(Animated, 'loop') };
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  onChange = null;
});

/** The rest of the table: on screen first, so the app has asked the system and has its answer when a piece mounts. */
function Table() {
  useReducedMotion();
  return null;
}
async function systemReduceMotion(on: boolean) {
  systemSays = on;
  await render(<Table />);
  await act(async () => undefined);
}

const style = (el: { props: { style?: unknown } } | null) => (StyleSheet.flatten(el?.props.style as never) ?? {}) as { opacity?: number; transform?: Array<Record<string, number>> };
/** The nearest element at or above `el` drawn with an opacity: the animated layer that holds it. */
function layer(el: ReturnType<typeof screen.getByText>) {
  for (let n: typeof el | null = el; n; n = n.parent) if (style(n).opacity !== undefined) return style(n);
  throw new Error('no animated layer');
}
const noAnimation = () => {
  expect(animations.timing).not.toHaveBeenCalled();
  expect(animations.spring).not.toHaveBeenCalled();
  expect(animations.loop).not.toHaveBeenCalled();
};

const WIN = { seat: 1, winningTile: 8, selfDrawn: false, fromSeat: 2, hand: [0, 4, 8, 12, 16] as TileId[], melds: [], flowers: [] } as unknown as WinRecord;
/** A seat on its turn, its gold halo, and the face inside. */
const seat = (reaction?: { kind: 'pong' | 'win' | 'dealin'; key: number }) => (
  <View testID="seat">
    <SeatMotion size={40} seat={1} active reaction={reaction && { ...reaction, at: Date.now() }}>
      <Text>face</Text>
    </SeatMotion>
  </View>
);
const halo = () => style(screen.getByTestId('seat').queryAll((n) => n.type === 'View' && style(n as never).opacity !== undefined && StyleSheet.flatten(n.props.style)?.backgroundColor === colors.gold)[0] as never);

describe('with the system’s reduce motion on, every animated table piece shows its end state at once', () => {
  it('a discard is in its pond at once, not sliding in from its owner’s side (SlideIn)', async () => {
    await systemReduceMotion(true);
    await render(
      <SlideIn from={{ x: 0, y: 30 }}>
        <Text>5萬</Text>
      </SlideIn>,
    );
    expect(layer(screen.getByText('5萬'))).toEqual({ opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }] });
    noAnimation();
  });

  it('the winner’s tiles are face up at once, not turning over one by one (Flip, WinReveal)', async () => {
    await systemReduceMotion(true);
    await render(<Flip delay={300} back={<Text>back</Text>} face={<Text>face</Text>} />);
    expect(screen.getByText('face')).toBeOnTheScreen();
    expect(screen.queryByText('back')).toBeNull();
    await render(<WinReveal win={WIN} tileSize={26} />);
    expect(screen.getAllByTestId(/^tile-/).map((t) => t.props.testID)).not.toContain('tile-back');
    expect(screen.getAllByTestId(/^tile-/)).toHaveLength(5);
    noAnimation();
  });

  it('a number on the result sheet shows its value at once, not rolling up to it (RollUpText)', async () => {
    await systemReduceMotion(true);
    await render(<RollUpText value={40} />);
    expect(screen.getByText('40')).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(screen.getByText('40')).toBeOnTheScreen();
  });

  it('a call-out shows at its full size at once, stays its time and goes (CallBanner)', async () => {
    await systemReduceMotion(true);
    const done = jest.fn();
    await render(<CallBanner callout={{ call: 'pong', seat: 1, key: 1 }} name="Ah Hua" onDone={done} />);
    expect(style(screen.getByTestId('call-banner'))).toMatchObject({ opacity: 1, transform: [{ scale: 1 }] });
    noAnimation();
    await act(async () => {
      jest.advanceTimersByTime(calloutMs('pong') - 50);
    });
    expect(done).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('a seat on its turn keeps a steady halo and does not breathe; its call-out bubble shows at once, without a bounce, sparks or a shake, and goes after its time (SeatMotion)', async () => {
    await systemReduceMotion(true);
    await render(seat());
    // Steady, part-way bright: not the pulse's faint first frame.
    const steady = halo();
    expect(steady.opacity).toBeGreaterThan(0.3);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await screen.rerender(seat());
    expect(halo()).toEqual(steady);
    for (const [kind, key, word] of [['pong', 1, '碰！'], ['win', 2, '胡了！'], ['dealin', 3, '放槍…']] as const) {
      await screen.rerender(seat({ kind, key }));
      expect(layer(screen.getByText(word))).toMatchObject({ opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] });
      await act(async () => {
        jest.advanceTimersByTime(reactionHoldMs(kind) + 300);
      });
      await screen.rerender(seat({ kind, key }));
      expect(layer(screen.getByText(word)).opacity).toBe(0);
    }
    noAnimation();
  });

  it('a win celebration draws its still frame, with nothing moving across the table (WinCelebration)', async () => {
    await systemReduceMotion(true);
    for (const id of ['win.fireworks', 'win.lanterns', 'win.dragon', 'win.petals'] as const) {
      await render(<WinCelebration id={id} width={390} height={844} />);
      const overlay = screen.getByTestId('win-celebration', { includeHiddenElements: true });
      expect(style(overlay.children[0] as never)).toEqual({ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 });
    }
    noAnimation();
  });
});

describe('with it off, the same pieces move', () => {
  it('each starts at its first frame and starts its animation (what the checks above tell apart)', async () => {
    await systemReduceMotion(false);
    await render(
      <SlideIn from={{ x: 0, y: 30 }}>
        <Text>5萬</Text>
      </SlideIn>,
    );
    expect(layer(screen.getByText('5萬'))).toEqual({ opacity: 0, transform: [{ translateX: 0 }, { translateY: 30 }] });
    await render(<Flip delay={300} back={<Text>back</Text>} face={<Text>face</Text>} />);
    expect(screen.getByText('back')).toBeOnTheScreen();
    await render(<RollUpText value={40} />);
    expect(screen.getByText('0')).toBeOnTheScreen();
    await render(<CallBanner callout={{ call: 'pong', seat: 1, key: 1 }} name="Ah Hua" onDone={() => undefined} />);
    expect(style(screen.getByTestId('call-banner')).opacity).toBe(0);
    await render(seat({ kind: 'pong', key: 4 }));
    expect(halo().opacity).toBeLessThan(0.3);
    expect(layer(screen.getByText('碰！')).opacity).toBe(0);
    await render(<WinCelebration id="win.dragon" width={390} height={844} />);
    expect(style(screen.getByTestId('win-celebration', { includeHiddenElements: true }).children[0] as never).transform).toBeDefined();
    expect(animations.timing).toHaveBeenCalled();
    expect(animations.spring).toHaveBeenCalled();
    expect(animations.loop).toHaveBeenCalled();
  });
});

describe('the setting', () => {
  it('is read from the system when the table first needs it', async () => {
    // Off, then nothing on screen: the app has stopped listening and will ask again.
    await systemReduceMotion(false);
    await cleanup();
    systemSays = true;
    await render(<RollUpText value={40} />);
    await act(async () => undefined);
    // The system's answer came after the number mounted: it stops rolling and shows its value.
    expect(screen.getByText('40')).toBeOnTheScreen();
    await render(<Flip delay={300} back={<Text>back</Text>} face={<Text>face</Text>} />);
    expect(screen.getByText('face')).toBeOnTheScreen();
  });

  it('follows the system when the player turns it on or off during a game', async () => {
    await systemReduceMotion(false);
    await render(seat());
    expect(halo().opacity).toBeLessThan(0.3);
    expect(onChange).not.toBeNull();
    // Turned on: the seat on its turn steadies, and what mounts next shows its end state.
    await act(async () => onChange!(true));
    await screen.rerender(seat());
    expect(halo().opacity).toBeGreaterThan(0.3);
    await render(<Flip delay={300} back={<Text>back</Text>} face={<Text>face</Text>} />);
    expect(screen.getByText('face')).toBeOnTheScreen();
    // Turned off again: motion is back.
    await act(async () => onChange!(false));
    await render(<RollUpText value={40} />);
    expect(screen.getByText('0')).toBeOnTheScreen();
  });
});
