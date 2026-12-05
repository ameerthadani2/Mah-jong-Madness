/**
 * An opponent's seat is one button that opens the table's discards (components/table/Felt.tsx SeatBox). On the web, which
 * ignores hitSlop, a seat drawn under 44 px tall is padded to a 44 px press, the padding taken back by an equal negative
 * margin so the seat keeps its place: in landscape a phone draws the across seat as its plate alone, 40 px tall, until it
 * has discarded (e2e/layout-cases.cjs measures it in the web build). Jest has no layout engine, so the seat reports its
 * height as a browser's onLayout would.
 */
// The web before anything else.
import '../test/onWeb';
import { describe, expect, it, jest } from '@jest/globals';
import { Platform, StyleSheet } from 'react-native';
import { fireEvent, screen } from '@testing-library/react-native';
import { MIN_TOUCH } from '../components/table/layout';
import { botTable } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261205);

const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 240, height } } });
const seat = () => screen.getByTestId('seat-press-2');
const box = () => StyleSheet.flatten(seat().props.style) as { paddingVertical?: number; marginVertical?: number };

describe("the across seat's button on the web", () => {
  it.each([
    [844, 390],
    [667, 375],
    [568, 320],
  ])('at %ix%i takes a 44 px press before it has discarded, and keeps its place', async (width, height) => {
    t.start();
    await t.render({ width, height });
    expect(t.client().state.view!.players[(t.mySeat() + 2) % 4].discards).toHaveLength(0);
    // Its plate alone, as the web build draws it there: 40 px.
    await fireEvent(seat(), 'layout', layout(40));
    expect(box()).toMatchObject({ paddingVertical: 2, marginVertical: -2 });
    expect(40 + 2 * box().paddingVertical!).toBeGreaterThanOrEqual(MIN_TOUCH);
    // Its box grows by the padding and measures again: the padding holds.
    await fireEvent(seat(), 'layout', layout(44));
    expect(box()).toMatchObject({ paddingVertical: 2, marginVertical: -2 });
    // A plate of 37 px takes more.
    await fireEvent(seat(), 'layout', layout(37 + 4));
    expect(box()).toMatchObject({ paddingVertical: 4, marginVertical: -4 });
    // Once it has discarded it is its plate and its pond, taller than 44 px: no padding.
    await fireEvent(seat(), 'layout', layout(72 + 8));
    expect(box().paddingVertical ?? 0).toBe(0);
    await fireEvent(seat(), 'layout', layout(72));
    expect(box().paddingVertical ?? 0).toBe(0);
  });

  it('is not padded on a phone, where hitSlop makes the press', async () => {
    (Platform as { OS: typeof Platform.OS }).OS = 'ios';
    try {
      t.start();
      await t.render({ width: 844, height: 390 });
      await fireEvent(seat(), 'layout', layout(40));
      expect(box().paddingVertical ?? 0).toBe(0);
      expect(seat().props.hitSlop).toBeGreaterThanOrEqual(4);
    } finally {
      (Platform as { OS: typeof Platform.OS }).OS = 'web';
    }
  });
});
