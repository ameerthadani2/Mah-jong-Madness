/**
 * Where the claim and discard buttons go at the rendered table (an offline table with three bots, src/test/botTable.tsx),
 * so they never cover my pond: on a short landscape phone a row of their own under it, as tall as the buttons; on a tablet
 * floating just above my pond, as high as it is tall; in portrait a strip under the felt that grows with its buttons and
 * gives them its width.
 * (The heights are layout.ts's: layout.test.ts checks them.) Jest has no layout engine, so the felt's measurements are
 * reported to it as a device's onLayout would.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { ACTION_STRIP_H, ACTION_STRIP_PAD, COMPACT_DOCK_H, MIN_TOUCH, TAP_HINT_DOCK_H } from '../components/table/layout';
import { botTable, myDiscardTurn } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261117);

const style = (el: ReturnType<typeof screen.getByTestId>) => StyleSheet.flatten(el.props.style) as Record<string, unknown>;
/** I tap the first tile of my hand: it is selected, and the Discard button comes up. */
const selectATile = () => fireEvent.press(within(screen.getByTestId('hand-discard')).getAllByRole('button')[0]);
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });

describe('the claim and discard buttons', () => {
  it('on a short landscape phone, have a row of their own under my pond, as tall as the buttons, and none while there is nothing to press', async () => {
    t.start();
    await t.render({ width: 667, height: 375 });
    await t.playUntil(myDiscardTurn);
    // My turn, nothing selected yet: the tap hint's slim row.
    expect(style(screen.getByTestId('action-dock')).minHeight).toBe(TAP_HINT_DOCK_H);
    await selectATile();
    const dock = screen.getByTestId('action-dock');
    expect(within(dock).getByTestId('claim-discard')).toBeOnTheScreen();
    expect(style(dock).minHeight).toBe(COMPACT_DOCK_H);
    // A row in the centre column, after the row that holds my pond: not drawn over it.
    expect(style(dock).position).toBeUndefined();
    expect(within(dock).queryByTestId('my-pond')).toBeNull();
    const column = screen.getByTestId('centre-col').children as Array<{ props: { testID?: string } }>;
    expect(column.map((c) => c.props.testID).filter((id) => id === 'felt-centre' || id === 'action-dock')).toEqual(['felt-centre', 'action-dock']);
    expect(within(screen.getByTestId('felt-centre')).getByTestId('my-pond')).toBeOnTheScreen();
    // Discarded: another seat's turn, and the row is gone.
    await fireEvent.press(within(screen.getByTestId('hand-discard')).getAllByRole('button')[0]);
    await t.wait(10);
    expect(t.myActions()).toEqual([]);
    expect(screen.queryByTestId('action-dock')).toBeNull();
  });

  it('on a tablet, float 4 pt above my pond, however tall my pond has grown', async () => {
    t.start();
    await t.render({ width: 1024, height: 768 });
    await t.playUntil(myDiscardTurn);
    await selectATile();
    const myPond = screen.getByTestId('my-pond');
    await fireEvent(myPond, 'layout', layout(36));
    expect(style(screen.getByTestId('action-dock'))).toMatchObject({ position: 'absolute', bottom: 40 });
    expect(within(screen.getByTestId('action-dock')).getByTestId('claim-discard')).toBeOnTheScreen();
    // A second row of discards.
    await fireEvent(screen.getByTestId('my-pond'), 'layout', layout(74));
    expect(style(screen.getByTestId('action-dock')).bottom).toBe(78);
  });

  it('in portrait, sit in a strip under the felt at least 60 pt tall with no height of its own, so it grows with its buttons', async () => {
    t.start();
    await t.render({ width: 390, height: 844 });
    await t.playUntil(myDiscardTurn);
    await selectATile();
    const strip = screen.getByTestId('action-strip');
    expect(within(strip).getByTestId('claim-discard')).toBeOnTheScreen();
    expect(style(strip).minHeight).toBe(ACTION_STRIP_H);
    expect(style(strip).height).toBeUndefined();
    expect(style(strip).maxHeight).toBeUndefined();
    expect(within(screen.getByTestId('felt-portrait')).queryByTestId('action-strip')).toBeNull();
  });

  it('in portrait, give the buttons the strip’s width inside its padding, which the 吃 choices are drawn to fit', async () => {
    // A deal that offers me a chow two ways early on (found by playing seeds 1 to 9 the same way).
    t.reseed(1);
    t.start();
    await t.render({ width: 320, height: 568 });
    const chows = await t.playUntil((a) => a.filter((x) => x.type === 'chi').length >= 2);
    expect(chows.filter((x) => x.type === 'chi').length).toBeGreaterThanOrEqual(2);
    const strip = screen.getByTestId('action-strip');
    expect(style(strip).paddingHorizontal).toBe(ACTION_STRIP_PAD);
    await fireEvent(strip, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: ACTION_STRIP_H } } });
    await fireEvent.press(within(strip).getByTestId('claim-chi-open'));
    // Wider than the strip's 296 px as drawn (in English, Pass first gives up its gloss): drawn to fit, ‹ a 44 pt press.
    const back = () => StyleSheet.flatten((screen.getByTestId('claim-chi-back').children[0] as unknown as { props: { style: unknown } }).props.style as never) as { minWidth?: number };
    expect(back().minWidth).toBe(52);
    await fireEvent(screen.getByTestId('chi-choices'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 330, height: 50 } } });
    await fireEvent(screen.getByTestId('chi-choices'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 50 } } });
    expect(back().minWidth).toBe(MIN_TOUCH);
  });
});
