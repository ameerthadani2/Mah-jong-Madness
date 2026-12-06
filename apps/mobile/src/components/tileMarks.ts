/**
 * Colour-blind marks (Settings → Display, off until the player turns them on): a shape or a letter on a tile wherever
 * its colour alone says something. Pure, so which tile gets which mark, and how large, is unit-tested; Tile.tsx draws
 * them. docs/DESIGN.md ("Colour-blind marks") has the audit behind the choice (e2e/colour-audit.cjs):
 *
 * - The eight flowers: in full colour each blossom has its own hue, and that hue is what tells them apart at the sizes
 *   of ponds and melds, where the corner number and the character under the blossom are a few pixels tall. In greyscale
 *   all eight read as one, and with deuteranopia Spring and Summer do. The mark is the flower's number in a badge
 *   whose shape names the set: a filled ring for the seasons (春夏秋冬), an open square for the plants (梅蘭竹菊).
 * - The red and green dragons, in English only: their faces differ in shape (中 and 發), but their English names are the
 *   two colours colour-blind players confuse, so the mark letters them R and G. The White Dragon takes none: white is
 *   not a colour they confuse, its face (a frame) is like no other, and a W would read as the West wind's index. In
 *   Chinese the character is the name, and none takes a letter.
 * - A ring that says right or wrong (Tile `highlight` good and bad: puzzles, lessons, the hand review, the coach's
 *   discard): green and red read as one with deuteranopia and in greyscale, so right takes a tick and wrong a cross,
 *   on the player's own pick as well (a selected tile, whose ring is gold).
 *
 * The suits need no mark of their own: dots, sticks and characters keep apart by shape at every size (and the suit
 * mark Tile.tsx draws on tiles 26 px wide and up names the suit as well).
 */
import { kindInfo, type Kind } from '@mjm/engine';

export type FlowerSet = 'plants' | 'seasons';

export type TileMark = { type: 'flower'; set: FlowerSet; n: number } | { type: 'dragon'; letter: string };

/** Ring marks: a tick on a right tile, a cross on a wrong one. */
export type RingMark = 'tick' | 'cross';

/** The dragons' letters in English, from their English names, in the engine's order (中 發 白): none for the White Dragon. */
export const DRAGON_LETTERS = ['R', 'G', null] as const;

/** The mark a tile's face carries with the marks on, in the reader's language; null where its face needs none. */
export function tileMark(kind: Kind, locale: string): TileMark | null {
  const info = kindInfo(kind);
  if (info.suit === 'f') return { type: 'flower', set: info.rank <= 4 ? 'plants' : 'seasons', n: ((info.rank - 1) % 4) + 1 };
  const letter = info.suit === 'd' && locale !== 'zh-TW' ? DRAGON_LETTERS[info.rank - 1] : null;
  return letter ? { type: 'dragon', letter } : null;
}

/** The mark a ring carries with the marks on (Tile `highlight`): only right and wrong need one. */
export function ringMark(highlight: 'good' | 'bad' | 'wait' | undefined): RingMark | null {
  return highlight === 'good' ? 'tick' : highlight === 'bad' ? 'cross' : null;
}

/** The smallest a mark is drawn on a tile 16 px wide or more, in pixels: a bold digit or letter 8 px tall on its badge. */
export const MIN_MARK = 10;

/**
 * A mark's size (its badge's width and height) on a tile `w` px wide: never under MIN_MARK from 16 px up, so it can be
 * read on the 20 px tiles of ponds and melds and the 16 px tiles of a small claim button, and about two fifths of the
 * tile on the hand's larger tiles, where the face's own details are larger too. Never over five eighths of the tile's
 * width (10 px on a 16 px tile), so on the smallest tiles (the 14 px melds and flowers of a crowded portrait felt, the
 * 12 px ones of the across seat in short landscape) it is 8 and 7 px: it covers under half of the face, as on a 16 px
 * tile, and the face still shows beside and under it.
 */
export function markSize(w: number): number {
  return Math.min(Math.floor((5 * w) / 8), Math.max(MIN_MARK, Math.round(w * 0.42)));
}

/** The digit or letter on a tile's mark. */
export function markText(mark: TileMark): string {
  return mark.type === 'flower' ? String(mark.n) : mark.letter;
}
