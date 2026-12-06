import { describe, expect, it } from 'vitest';
import { kindInfo } from '@mjm/engine';
import { galleryOptions, GALLERY_RINGS, GALLERY_SIZES, LOOK_KINDS, ringProps, TURNED_KINDS } from './tileGallery';
import { MIN_MELD } from '../display/portraitFit';
import { MIN_COMPACT_MELD } from '../display/tableFit';

const THEMES = ['classic', 'deep', 'midnight'];

describe('the tile gallery (web only, #tiles)', () => {
  it('starts with the marks off on the first table look, unless its hash says otherwise', () => {
    expect(galleryOptions('#tiles', THEMES)).toEqual({ marks: false, theme: 'classic' });
    expect(galleryOptions('#tiles&marks=1', THEMES)).toEqual({ marks: true, theme: 'classic' });
    expect(galleryOptions('#tiles&marks=1&theme=midnight', THEMES)).toEqual({ marks: true, theme: 'midnight' });
    expect(galleryOptions('tiles&theme=deep', THEMES)).toEqual({ marks: false, theme: 'deep' });
    // Anything else keeps the default.
    expect(galleryOptions('#tiles&marks=yes&theme=nowhere', THEMES)).toEqual({ marks: false, theme: 'classic' });
  });

  it('shows the sizes the app draws, every ring, and on each table look the suits, the dragons and the eight flowers', () => {
    // The smallest melds and flowers (12 px in short landscape, 14 px in a crowded portrait) up to the hand's 50 px.
    expect([...GALLERY_SIZES]).toEqual([12, 14, 16, 20, 28, 40, 50]);
    expect(GALLERY_SIZES[0]).toBe(MIN_COMPACT_MELD);
    expect(GALLERY_SIZES[1]).toBe(MIN_MELD);
    expect([...GALLERY_RINGS]).toEqual(['good', 'bad', 'wait', 'selected', 'picked-good', 'picked-bad']);
    expect(LOOK_KINDS.map((k) => kindInfo(k).code)).toEqual(['1m', '1p', '1s', 'C', 'F', 'B', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);
    // The tiles a meld turns: the dragons, and a wind beside them.
    expect(TURNED_KINDS.map((k) => kindInfo(k).code)).toEqual(['C', 'F', 'B', 'E']);
  });

  it('draws a judged pick selected, its gold ring over the verdict', () => {
    expect(GALLERY_RINGS.map(ringProps)).toEqual([
      { highlight: 'good', selected: false },
      { highlight: 'bad', selected: false },
      { highlight: 'wait', selected: false },
      { selected: true },
      { highlight: 'good', selected: true },
      { highlight: 'bad', selected: true },
    ]);
  });
});
