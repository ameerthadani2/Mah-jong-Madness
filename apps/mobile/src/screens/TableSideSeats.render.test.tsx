/**
 * A side seat in landscape at the rendered table (an offline table with three bots, src/test/botTable.tsx, whose next view
 * gives the seat on my right more sets and discards than its column holds). The felt draws the seat as
 * display/tableFit.ts `fitSideColumn` answers for the column and plate it measures (tableFit.test.ts checks the answers):
 * the row of face-down tiles gives way, the sets and the pond shrink, and the pond keeps its newest rows behind a "+N"
 * chip, so every discard is on the felt or counted; a column that must still scroll is kept at its newest discards.
 * Jest has no layout engine, so the column and the plate report their heights as a device's onLayout would.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { Meld, TableView, TileId } from '@mjm/engine';
import { tableLayout } from '../components/table/layout';
import { fitSideColumn } from '../display/tableFit';
import { botTable, myDiscardTurn } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261117);

/**
 * The seat on my right shows these sets (of 3 or 4 tiles), flowers and discards in the table's next view. (Put straight into
 * the table client's state, past its intake, as TableMelds.render.test.tsx does.)
 */
async function rightSeat(sets: number[], flowers: number, discards: number) {
  const view = t.client().state.view!;
  const seat = (t.mySeat() + 1) % 4;
  // Sets of the first kinds, discards from the next ones on, flowers from the flower tiles: no tile twice.
  const melds: Meld[] = sets.map((n, k) => ({ type: n === 4 ? 'kong' : 'pong', tiles: [0, 1, 2, 3].slice(0, n).map((i) => (k * 4 + i) as TileId), concealed: false, from: (seat + 3) % 4 }));
  const pond = Array.from({ length: discards }, (_, i) => (36 + i) as TileId);
  const bonus = Array.from({ length: flowers }, (_, i) => (136 + i) as TileId);
  const players = view.players.map((p, i) => (i === seat ? { ...p, melds, flowers: bonus, discards: pond, handCount: 16 - 3 * sets.length } : p));
  await act(async () => (t.client() as unknown as { update(p: { view: TableView }): void }).update({ view: { ...view, players, lastDiscard: undefined } }));
}

/** The column of the seat on my right and its plate report their heights. */
async function measure(column: number, plate: number) {
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 128, height } } });
  await fireEvent(screen.getByTestId('seat-press-1'), 'layout', layout(column));
  // The plate's own box holds the plate (its portrait and name tag), and measures itself.
  const box = within(screen.getByTestId('seat-press-1')).getByTestId('seat-tag-side').parent!.parent!;
  expect(box.props.onLayout).toBeInstanceOf(Function);
  await fireEvent(box, 'layout', layout(plate));
}

const width = (el: ReturnType<typeof screen.getByTestId>) => StyleSheet.flatten(el.props.style).width as number;
/** The seat's row of face-down tiles (drawn between its plate and its sets), if it shows one. */
const faceDownRow = () => (screen.getByTestId('seat-press-1').children as Array<{ type?: string }>).filter((c) => c.type === 'RNSVGSvgView');

describe('a crowded side seat in landscape (667x375)', () => {
  it('is drawn as the fit says for its column: no face-down row, smaller sets and pond, and the pond’s newest rows after a "+N" chip', async () => {
    t.start();
    await t.render({ width: 667, height: 375 });
    await t.playUntil(myDiscardTurn);
    // Late in a hand on a short column: two Pongs and a Kong, a flower, fifteen discards.
    await rightSeat([3, 3, 4], 1, 15);
    // Before the column has measured itself, the seat is drawn at the usual sizes, its face-down row and all.
    expect(faceDownRow()).toHaveLength(1);
    expect(within(screen.getByTestId('pond-seat-1')).getAllByTestId(/^tile-/)).toHaveLength(15);
    // What the fit answers for a 150 px column under a 45 px plate, with the felt's sizes at Normal tiles: a 128 px column,
    // a 17 px row of face-down tiles, 20 px sets and pond (as tableFit.test.ts's 667x375 seat).
    const L = tableLayout(667, 375);
    const fit = fitSideColumn({ width: L.sideWidth, column: 150, plate: 45, hand: 17, melds: [3, 3, 4], flowers: 1, discards: 15, meld: 20, pool: 20 });
    expect(fit).toMatchObject({ scroll: false, showHand: false, keep: 2 });
    await measure(150, 45);
    expect(faceDownRow()).toHaveLength(0);
    expect(screen.getByTestId('side-seat-1').type).toBe('View');
    // The pond: its newest rows at the fit's size and count a row, after a chip that counts the rest.
    const pond = screen.getByTestId('pond-seat-1');
    const tiles = within(pond).getAllByTestId(/^tile-/);
    expect(tiles.map(width)).toEqual(tiles.map(() => fit.pool));
    const rows = (pond.children as Array<{ children: unknown[] }>).map((row) => within(row as never).queryAllByTestId(/^tile-/).length);
    expect(rows).toEqual([fit.perRow - 1, fit.perRow]);
    expect(within(pond).getByTestId('pond-earlier')).toHaveTextContent(`+${15 - tiles.length}`);
    expect(tiles.at(-1)!.props.testID).toBe('tile-4p');
    // The sets and the flower, every tile at the fit's size.
    const sets = within(screen.getByTestId('side-seat-1')).getAllByTestId(/^tile-/).filter((x) => !tiles.includes(x));
    expect(sets).toHaveLength(3 + 3 + 4 + 1);
    expect(sets.map(width)).toEqual(sets.map(() => fit.meld));
  });

  it('scrolls only when not one row of the pond fits under its sets, and is kept at its newest discards as they come', async () => {
    t.start();
    await t.render({ width: 667, height: 375 });
    await t.playUntil(myDiscardTurn);
    // Five Kongs and eight flowers on a column of 120 px.
    await rightSeat([4, 4, 4, 4, 4], 8, 24);
    const fit = fitSideColumn({ width: tableLayout(667, 375).sideWidth, column: 120, plate: 45, hand: 17, melds: [4, 4, 4, 4, 4], flowers: 8, discards: 24, meld: 20, pool: 20 });
    expect(fit.scroll).toBe(true);
    await measure(120, 45);
    const column = screen.getByTestId('side-seat-1');
    expect(column.type).toBe('RCTScrollView');
    expect(within(column).getAllByTestId(/^tile-/)).toHaveLength(5 * 4 + 8 + 24);
    const toEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
    await fireEvent(column, 'contentSizeChange', 128, 400);
    expect(toEnd).toHaveBeenCalledWith({ animated: false });
  });
});
