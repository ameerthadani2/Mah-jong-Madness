import { describe, expect, it } from 'vitest';
import { KIND_DRAGON, KIND_FLOWER, KIND_WIND, kindInfo } from '@mjm/engine';
import { DRAGON_LETTERS, markSize, markText, MIN_MARK, ringMark, tileMark } from './tileMarks';
import { GALLERY_SIZES } from '../screens/tileGallery';

describe('colour-blind marks on the tile faces', () => {
  it('numbers each flower in the shape of its set: the plants 梅蘭竹菊 1 to 4 in a square, the seasons 春夏秋冬 1 to 4 in a ring', () => {
    const flowers = Array.from({ length: 8 }, (_, i) => KIND_FLOWER + i);
    expect(flowers.map((k) => [kindInfo(k).nameZh, tileMark(k, 'en')])).toEqual([
      ['梅', { type: 'flower', set: 'plants', n: 1 }],
      ['蘭', { type: 'flower', set: 'plants', n: 2 }],
      ['竹', { type: 'flower', set: 'plants', n: 3 }],
      ['菊', { type: 'flower', set: 'plants', n: 4 }],
      ['春', { type: 'flower', set: 'seasons', n: 1 }],
      ['夏', { type: 'flower', set: 'seasons', n: 2 }],
      ['秋', { type: 'flower', set: 'seasons', n: 3 }],
      ['冬', { type: 'flower', set: 'seasons', n: 4 }],
    ]);
    // The same in Chinese: the number and the set, not a word.
    for (const k of flowers) expect(tileMark(k, 'zh-TW')).toEqual(tileMark(k, 'en'));
    // Two flowers of one number (a seat's two flowers) differ in the shape; two of one set differ in the number.
    const text = flowers.map((k) => `${(tileMark(k, 'en') as { set: string }).set}:${markText(tileMark(k, 'en')!)}`);
    expect(new Set(text).size).toBe(8);
  });

  it('letters the dragons R, G and W from their English names, and leaves them unmarked in Chinese, where the character is the name', () => {
    const dragons = [0, 1, 2].map((i) => KIND_DRAGON + i);
    expect(dragons.map((k) => kindInfo(k).nameEn)).toEqual(['Red Dragon', 'Green Dragon', 'White Dragon']);
    expect(dragons.map((k) => markText(tileMark(k, 'en')!))).toEqual([...DRAGON_LETTERS]);
    expect(dragons.map((k) => kindInfo(k).nameEn[0])).toEqual([...DRAGON_LETTERS]);
    for (const k of dragons) expect(tileMark(k, 'zh-TW')).toBeNull();
  });

  it('marks no suited tile and no wind: their faces keep apart by shape (the colour audit, e2e/colour-audit.cjs)', () => {
    for (let k = 0; k < KIND_DRAGON; k++) {
      expect(tileMark(k, 'en')).toBeNull();
      expect(tileMark(k, 'zh-TW')).toBeNull();
    }
    expect(kindInfo(KIND_WIND).nameEn).toBe('East Wind');
  });

  it('ticks a tile ringed right and crosses one ringed wrong; the newest discard and the winning tile need none', () => {
    expect(ringMark('good')).toBe('tick');
    expect(ringMark('bad')).toBe('cross');
    expect(ringMark('wait')).toBeNull();
    expect(ringMark(undefined)).toBeNull();
  });

  it('draws a mark at least 10 px on every tile the app draws, and larger on the hand’s larger tiles', () => {
    expect(GALLERY_SIZES.map(markSize)).toEqual([10, 10, 12, 17, 21]);
    for (const w of GALLERY_SIZES) {
      expect(markSize(w)).toBeGreaterThanOrEqual(MIN_MARK);
      // Never wider than two thirds of the tile, so the art still shows beside it.
      expect(markSize(w)).toBeLessThanOrEqual(Math.ceil((2 * w) / 3));
    }
    // The hand at Extra large (a 50 px tile grown by 1.5).
    expect(markSize(75)).toBe(32);
  });
});
