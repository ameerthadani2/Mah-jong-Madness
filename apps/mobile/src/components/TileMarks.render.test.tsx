/**
 * Colour-blind marks on the tiles (Settings → Display; components/tileMarks.ts says which tile takes which): off until the
 * player turns them on; then each flower carries its number in its set's shape, the red and green dragons a letter in
 * English, and a tile judged right or wrong a tick or a cross. The marks are drawn, never read out: a screen reader hears
 * the tile's name as before. On a claimed tile, turned a quarter in its meld, they stay upright.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { kindFromCode, KIND_DRAGON, KIND_FLOWER } from '@mjm/engine';
import { Tile } from './Tile';
import { DisplayScaleOverride } from '../display/DisplayScale';
import { markSize, MIN_MARK } from './tileMarks';
import { GALLERY_SIZES } from '../screens/tileGallery';
import { TABLE_THEMES, TableThemeContext } from '../themes';
import { setLocalePreference } from '../i18n';

afterEach(() => setLocalePreference('auto'));

type Node = { type: string; props: Record<string, unknown>; children: Array<Node | string> };
const ON = { colourMarks: true };
// A ring's mark is hidden from screen readers (the tile's name is what they hear): queried with the hidden elements.
const HIDDEN = { includeHiddenElements: true };

/** The text drawn inside an SVG node (the content of its RNSVGTSpan children). */
const svgText = (n: Node): string => (typeof n.props.content === 'string' ? n.props.content : '') + n.children.map((c) => (typeof c === 'string' ? c : svgText(c))).join('');
/** Every node of a type under a node. */
const allOf = (n: Node, type: string): Node[] => [...(n.type === type ? [n] : []), ...n.children.flatMap((c) => (typeof c === 'string' ? [] : allOf(c, type)))];
/** Where an SVG transform matrix [a b c d e f] takes a point. */
const apply = ([a, b, c, d, e, f]: number[], [x, y]: [number, number]): [number, number] => [a * x + c * y + e, b * x + d * y + f];
/** The first four entries of a transform matrix, rounded: [0, -1, 1, 0] for a quarter turn back (-90°). */
const turn = (m: unknown) => (m as number[]).slice(0, 4).map((v) => Math.round(v) || 0);
/** The shapes of a mark: its badge (a ring, or a square) and its text. */
function badge(mark: Node) {
  const [shape] = mark.children as Node[];
  return { shape: shape.type, fill: JSON.stringify(shape.props.fill), stroke: JSON.stringify(shape.props.stroke), size: shape.type === 'RNSVGCircle' ? 2 * Number(shape.props.r) : Number(shape.props.width) + 1, text: svgText(mark) };
}

describe('colour-blind marks on the tiles', () => {
  it('are off until the player turns them on: a flower keeps its corner number, a ring no tick', async () => {
    await render(
      <>
        <Tile kind={KIND_FLOWER} size={20} />
        <Tile kind={KIND_DRAGON} size={20} />
        <Tile kind={4} size={20} highlight="good" />
        <Tile kind={5} size={20} highlight="bad" />
      </>,
    );
    expect(screen.queryByTestId(/^mark-/)).toBeNull();
    expect(screen.queryByTestId('tick-mark', HIDDEN)).toBeNull();
    expect(screen.queryByTestId('cross-mark', HIDDEN)).toBeNull();
    // 梅 (Plum), the first plant: its corner number, then its character.
    expect(svgText(screen.getByTestId('tile-f1') as unknown as Node)).toBe('1梅');
  });

  it('number each flower in its set’s shape: the plants in an open square, the seasons in a filled ring', async () => {
    await render(
      <DisplayScaleOverride value={ON}>
        {Array.from({ length: 8 }, (_, i) => (
          <Tile key={i} kind={KIND_FLOWER + i} size={20} />
        ))}
      </DisplayScaleOverride>,
    );
    const plants = screen.getAllByTestId('mark-plants').map((n) => badge(n as unknown as Node));
    const seasons = screen.getAllByTestId('mark-seasons').map((n) => badge(n as unknown as Node));
    expect(plants.map((b) => [b.shape, b.text])).toEqual([1, 2, 3, 4].map((n) => ['RNSVGRect', String(n)]));
    expect(seasons.map((b) => [b.shape, b.text])).toEqual([1, 2, 3, 4].map((n) => ['RNSVGCircle', String(n)]));
    // The badge takes the place of the corner number: the face says its number once.
    expect(svgText(screen.getByTestId('tile-f1') as unknown as Node)).toBe('梅1');
    // Ink on ivory for the plants, an ink disc for the seasons: dark and light the other way round, whatever the hue.
    expect(plants[0].fill).toBe(seasons[0].stroke);
    expect(seasons[0].fill).toBe(plants[0].stroke);
    expect(plants[0].fill).not.toBe(seasons[0].fill);
  });

  it('letter the red and green dragons R and G in English, leave the White Dragon as it is, and all three in Chinese', async () => {
    const dragons = (
      <DisplayScaleOverride value={ON}>
        {[0, 1, 2].map((i) => (
          <Tile key={i} kind={KIND_DRAGON + i} size={20} />
        ))}
      </DisplayScaleOverride>
    );
    const { rerender } = await render(dragons);
    expect(screen.getAllByTestId('mark-dragon').map((n) => badge(n as unknown as Node).text)).toEqual(['R', 'G']);
    // White is not a colour colour-blind players confuse, and a W would read as the West wind: no letter on 白.
    expect(within(screen.getByTestId('tile-B')).queryByTestId(/^mark-/)).toBeNull();
    setLocalePreference('zh-TW');
    await rerender(dragons);
    expect(screen.queryAllByTestId('mark-dragon')).toHaveLength(0);
  });

  it('leave the suits, the winds and every face-down tile unmarked', async () => {
    await render(
      <DisplayScaleOverride value={ON}>
        {['1m', '5p', '9s', 'E', 'N'].map((c) => (
          <Tile key={c} kind={kindFromCode(c)} size={20} />
        ))}
        <Tile kind={KIND_FLOWER} size={20} faceDown />
      </DisplayScaleOverride>,
    );
    expect(screen.queryByTestId(/^mark-/)).toBeNull();
  });

  it('tick a tile judged right and cross one judged wrong; the newest discard and a plain selected tile take none', async () => {
    await render(
      <DisplayScaleOverride value={ON}>
        <Tile kind={4} size={20} highlight="good" />
        <Tile kind={5} size={20} highlight="bad" />
        <Tile kind={6} size={20} highlight="wait" />
        <Tile kind={7} size={20} selected />
      </DisplayScaleOverride>,
    );
    expect(screen.getAllByTestId('tick-mark', HIDDEN)).toHaveLength(1);
    expect(screen.getAllByTestId('cross-mark', HIDDEN)).toHaveLength(1);
    expect(within(screen.getByTestId('tile-5m')).getByTestId('tick-mark', HIDDEN)).toBeOnTheScreen();
    expect(within(screen.getByTestId('tile-6m')).getByTestId('cross-mark', HIDDEN)).toBeOnTheScreen();
  });

  it('mark the player’s own pick once it is judged, though its ring is the selected gold (puzzles, the Learn quiz)', async () => {
    // A puzzle's pick after the reveal: selected, and right or wrong (PuzzleView, LearnScreen).
    await render(
      <DisplayScaleOverride value={ON}>
        <Tile kind={4} size="md" highlight="good" selected />
        <Tile kind={5} size="md" highlight="bad" selected />
      </DisplayScaleOverride>,
    );
    expect(within(screen.getByTestId('tile-5m')).getByTestId('tick-mark', HIDDEN)).toBeOnTheScreen();
    expect(within(screen.getByTestId('tile-6m')).getByTestId('cross-mark', HIDDEN)).toBeOnTheScreen();
  });

  it('stay upright on a claimed tile, turned a quarter in its meld', async () => {
    await render(
      <DisplayScaleOverride value={ON}>
        <Tile kind={KIND_DRAGON} size={20} rotated highlight="good" />
        <Tile kind={KIND_DRAGON + 1} size={20} />
        <Tile kind={KIND_FLOWER + 4} size={14} rotated />
      </DisplayScaleOverride>,
    );
    const [turned, flat] = screen.getAllByTestId('mark-dragon') as unknown as Node[];
    // The tile is drawn turned 90° clockwise; the mark is turned back 90° about its own centre (a rotation of -90°).
    expect(turn(turned.props.matrix)).toEqual([0, -1, 1, 0]);
    const [square] = turned.children as Node[];
    const centre: [number, number] = [Number(square.props.x) + Number(square.props.width) / 2, Number(square.props.y) + Number(square.props.height) / 2];
    apply(turned.props.matrix as number[], centre).forEach((v, i) => expect(v).toBeCloseTo(centre[i], 5));
    // A tile drawn upright draws its mark as it is.
    expect(flat.props.matrix).toBeUndefined();
    expect(turn((screen.getByTestId('mark-seasons') as unknown as Node).props.matrix)).toEqual([0, -1, 1, 0]);
    // The tick on a turned tile is turned back too.
    const [tick] = allOf(screen.getByTestId('tick-mark', HIDDEN) as unknown as Node, 'RNSVGPath');
    expect(turn(tick.props.matrix)).toEqual([0, -1, 1, 0]);
  });

  it('are at least 10 px from 16 px up, smaller on the smallest tiles, and drawn the same on every table look', async () => {
    for (const w of GALLERY_SIZES) {
      const looks = TABLE_THEMES.map((th) => (
        <TableThemeContext.Provider key={th.id} value={th}>
          <Tile kind={KIND_FLOWER} size={w} />
          <Tile kind={KIND_FLOWER + 4} size={w} />
          <Tile kind={4} size={w} highlight="good" />
        </TableThemeContext.Provider>
      ));
      await render(<DisplayScaleOverride value={ON}>{looks}</DisplayScaleOverride>);
      const marks = [...screen.getAllByTestId('mark-plants'), ...screen.getAllByTestId('mark-seasons')].map((n) => badge(n as unknown as Node));
      expect(marks).toHaveLength(2 * TABLE_THEMES.length);
      for (const m of marks) expect(m.size).toBeCloseTo(markSize(w), 5);
      if (w >= 16) expect(markSize(w)).toBeGreaterThanOrEqual(MIN_MARK);
      // On the 12 and 14 px tiles of the smallest melds it is capped, so the face shows beside and under it.
      else expect(markSize(w)).toBeLessThanOrEqual((5 * w) / 8);
      // Opaque, in the app's own ink and ivory: nothing of a look's face or back shows through, so it reads alike on all.
      expect(new Set(marks.map((m) => `${m.fill} ${m.stroke}`)).size).toBe(2);
      expect(screen.getAllByTestId('tick-mark', HIDDEN)).toHaveLength(TABLE_THEMES.length);
      for (const t of screen.getAllByTestId('tick-mark', HIDDEN)) expect(t.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: markSize(w), height: markSize(w) })]));
    }
  });

  it('change nothing a screen reader hears: every tile keeps its name, in either language', async () => {
    const tiles = (
      <>
        <Tile kind={KIND_FLOWER} size={20} />
        <Tile kind={KIND_DRAGON} size={20} />
        <Tile kind={4} size={20} highlight="good" />
        <Tile kind={5} size={28} highlight="bad" onPress={() => {}} />
      </>
    );
    const names = () => [...screen.getAllByRole('image').map((n) => n.props.accessibilityLabel), screen.getByRole('button').props.accessibilityLabel];
    const { rerender } = await render(tiles);
    const off = names();
    expect(off).toEqual(['Plum', 'Red Dragon', '5 Character', '6 Character']);
    await rerender(<DisplayScaleOverride value={ON}>{tiles}</DisplayScaleOverride>);
    expect(names()).toEqual(off);
    setLocalePreference('zh-TW');
    await rerender(<DisplayScaleOverride value={ON}>{tiles}</DisplayScaleOverride>);
    expect(names()).toEqual(['梅', '中', '五萬', '六萬']);
    // The marks themselves are hidden from screen readers with the rest of the tile's drawing: on the web too, which
    // reads aria-hidden only.
    for (const m of [...screen.getAllByTestId('tick-mark', HIDDEN), ...screen.getAllByTestId('cross-mark', HIDDEN)]) expect(m.props).toMatchObject({ 'aria-hidden': true, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
  });
});
