/**
 * Colour-blind marks (Settings → Display, off until the player turns them on): a shape or a letter on a tile wherever
 * its colour alone says something. Pure, so which tile gets which mark, and how large, is unit-tested; Tile.tsx draws
 * them. docs/DESIGN.md ("Colour-blind marks") has the audit behind the choice (e2e/colour-audit.cjs):
 *
 * - The eight flowers: in full colour each blossom has its own hue, and that hue is what tells them apart at the sizes
 *   of ponds and melds, where the corner number and the character under the blossom are a few pixels tall. In greyscale
 *   all eight read as one, and with deuteranopia Spring and Summer do. The mark is the flower's number in a badge
 *   whose shape names the set: a filled ring for the seasons (春夏秋冬), an open square for the plants (梅蘭竹菊).
 * - The dragons, in English only: their faces differ in shape (中, 發 and a frame), but their English names are colours
 *   (Red, Green, White), so the mark letters them R, G and W. In Chinese the character is the name, and they need none.
 * - A ring that says right or wrong (Tile `highlight` good and bad: puzzles, lessons, the hand review, the coach's
 *   discard): green and red read as one with deuteranopia and in greyscale, so right takes a tick and wrong a cross.
 *
 * The suits need no mark of their own: dots, sticks and characters keep apart by shape at every size (and the suit
 * mark Tile.tsx draws on tiles 26 px wide and up names the suit as well).
 */
import { kindInfo, type Kind } from '@mjm/engine';

export type FlowerSet = 'plants' | 'seasons';

export type TileMark = { type: 'flower'; set: FlowerSet; n: number } | { type: 'dragon'; letter: string };

/** Ring marks: a tick on a right tile, a cross on a wrong one. */
export type RingMark = 'tick' | 'cross';

/** The dragons' letters in English, from their English names (Red, Green, White), in the engine's order (中 發 白). */
export const DRAGON_LETTERS = ['R', 'G', 'W'] as const;

/** The mark a tile's face carries with the marks on, in the reader's language; null where its face needs none. */
export function tileMark(kind: Kind, locale: string): TileMark | null {
  const info = kindInfo(kind);
  if (info.suit === 'f') return { type: 'flower', set: info.rank <= 4 ? 'plants' : 'seasons', n: ((info.rank - 1) % 4) + 1 };
  if (info.suit === 'd' && locale !== 'zh-TW') return { type: 'dragon', letter: DRAGON_LETTERS[info.rank - 1] };
  return null;
}

/** The mark a ring carries with the marks on (Tile `highlight`): only right and wrong need one. */
export function ringMark(highlight: 'good' | 'bad' | 'wait' | undefined): RingMark | null {
  return highlight === 'good' ? 'tick' : highlight === 'bad' ? 'cross' : null;
}

/** The smallest a mark is drawn, in pixels: a bold digit or letter 8 px tall on its badge. */
export const MIN_MARK = 10;

/**
 * A mark's size (its badge's width and height) on a tile `w` px wide: never under MIN_MARK, so it can be read on the
 * 20 px tiles of ponds and melds and the 16 px tiles of a small claim button, and about two fifths of the tile on the hand's
 * larger tiles, where the face's own details are larger too.
 */
export function markSize(w: number): number {
  return Math.max(MIN_MARK, Math.round(w * 0.42));
}

/** The digit or letter on a tile's mark. */
export function markText(mark: TileMark): string {
  return mark.type === 'flower' ? String(mark.n) : mark.letter;
}
