import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { TileGallery } from './TileGallery';
import { GALLERY_RINGS, GALLERY_SIZES, LOOK_KINDS } from './tileGallery';
import { TABLE_THEMES } from '../themes';
import { displayScale } from '../display/DisplayScale';
import { setLocalePreference } from '../i18n';

jest.setTimeout(60_000);

afterEach(() => setLocalePreference('auto'));

// A ring's mark is hidden from screen readers (the tile's name is what they hear): queried with the hidden elements.
const HIDDEN = { includeHiddenElements: true };
const marks = () => screen.queryAllByTestId(/^mark-(plants|seasons|dragon)$/).length;

describe('the tile gallery (web only, #tiles)', () => {
  it('draws every tile at the sizes the app draws, claimed tiles turned, every ring, the key tiles on every table look and every tile back', async () => {
    await render(<TileGallery />);
    for (const w of GALLERY_SIZES) expect(within(screen.getByTestId(`gallery-size-${w}`)).getAllByTestId(/^tile-/)).toHaveLength(42);
    for (const w of GALLERY_SIZES) expect(within(screen.getByTestId(`turned-${w}`)).getAllByTestId(/^tile-/).map((n) => n.props.testID)).toEqual(['tile-C', 'tile-F', 'tile-B', 'tile-E']);
    for (const w of GALLERY_SIZES) for (const ring of GALLERY_RINGS) expect(screen.getByTestId(`ring-${w}-${ring}`)).toBeOnTheScreen();
    for (const th of TABLE_THEMES) expect(within(screen.getByTestId(`look-${th.id}`)).getAllByTestId(/^tile-/)).toHaveLength(LOOK_KINDS.length + 2);
    expect(screen.getByText('Every tile back')).toBeOnTheScreen();
    // The marks start off.
    expect(marks()).toBe(0);
  });

  it('turns the marks on and off with its switch, saving nothing', async () => {
    await render(<TileGallery />);
    await fireEvent.press(screen.getByRole('switch', { name: 'Colour-blind marks' }));
    // The eight flowers and the red and green dragons at each size and on each table look, and the two turned dragons
    // at each size.
    expect(marks()).toBe((10 + 2) * GALLERY_SIZES.length + 10 * TABLE_THEMES.length);
    // A tick on the tile ringed right and on the right pick at each size, and on each table look; a cross likewise.
    expect(screen.getAllByTestId('tick-mark', HIDDEN)).toHaveLength(2 * GALLERY_SIZES.length + TABLE_THEMES.length);
    expect(screen.getAllByTestId('cross-mark', HIDDEN)).toHaveLength(2 * GALLERY_SIZES.length + TABLE_THEMES.length);
    expect(within(screen.getByTestId('ring-20-picked-bad')).getByTestId('cross-mark', HIDDEN)).toBeOnTheScreen();
    expect(displayScale.get().colourMarks).toBe(false);
    await fireEvent.press(screen.getByRole('switch', { name: 'Colour-blind marks' }));
    expect(marks()).toBe(0);
  });

  it('takes the marks and a table look from its hash, and its chips change the look', async () => {
    await render(<TileGallery hash="#tiles&marks=1&theme=midnight" />);
    expect(screen.getByRole('switch', { name: 'Colour-blind marks' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Midnight Blue' })).toBeSelected();
    expect(marks()).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Jade Parlour' }));
    expect(screen.getByRole('button', { name: 'Jade Parlour' })).toBeSelected();
  });

  it('names its sections in Traditional Chinese, where the dragons take no letter', async () => {
    setLocalePreference('zh-TW');
    await render(<TileGallery hash="#tiles&marks=1" />);
    expect(screen.getByText('每一款牌桌外觀')).toBeOnTheScreen();
    expect(screen.queryAllByTestId('mark-dragon')).toHaveLength(0);
    expect(screen.getAllByTestId(/^mark-(plants|seasons)$/)).toHaveLength(8 * (GALLERY_SIZES.length + TABLE_THEMES.length));
  });
});
