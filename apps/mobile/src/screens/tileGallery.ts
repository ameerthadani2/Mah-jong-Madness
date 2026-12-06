/** The tile gallery's options (TileGallery.tsx, web only at #tiles): pure, so the hash it reads is unit-tested. */
import { KIND_DRAGON, KIND_FLOWER, KIND_M1, KIND_P1, KIND_S1, KIND_WIND, type Kind } from '@mjm/engine';

/**
 * The tile widths the app draws: the across seat's melds and flowers in short landscape at their smallest (12), the melds
 * and flowers of a crowded portrait felt (14), a small claim button's (16), ponds and melds (20), then the hand's sizes.
 */
export const GALLERY_SIZES = [12, 14, 16, 20, 28, 40, 50] as const;

/**
 * The rings a tile can wear (Tile `highlight`, and `selected`), and the player's own pick once judged (selected, so its
 * ring is gold, and right or wrong).
 */
export const GALLERY_RINGS = ['good', 'bad', 'wait', 'selected', 'picked-good', 'picked-bad'] as const;
export type GalleryRing = (typeof GALLERY_RINGS)[number];

/** How a gallery ring is drawn: the Tile's `highlight` and `selected`. */
export function ringProps(ring: GalleryRing): { highlight?: 'good' | 'bad' | 'wait'; selected: boolean } {
  if (ring === 'selected') return { selected: true };
  if (ring === 'picked-good' || ring === 'picked-bad') return { highlight: ring === 'picked-good' ? 'good' : 'bad', selected: true };
  return { highlight: ring, selected: false };
}

/** The tiles a meld draws turned a quarter (a claimed tile), shown at each size: the three dragons and a wind. */
export const TURNED_KINDS: readonly Kind[] = [KIND_DRAGON, KIND_DRAGON + 1, KIND_DRAGON + 2, KIND_WIND];

/** The tiles shown on every table look: one of each suit, the dragons and the eight flowers. */
export const LOOK_KINDS: readonly Kind[] = [KIND_M1, KIND_P1, KIND_S1, KIND_DRAGON, KIND_DRAGON + 1, KIND_DRAGON + 2, ...Array.from({ length: 8 }, (_, i) => KIND_FLOWER + i)];

export interface GalleryOptions {
  marks: boolean;
  theme: string;
}

/**
 * `#tiles&marks=1&theme=midnight` → the gallery's first state: the marks on only for `marks=1`, and a table look only
 * when it is one of `themes` (else the first of them).
 */
export function galleryOptions(hash: string, themes: readonly string[]): GalleryOptions {
  const params = new URLSearchParams(hash.replace(/^#?tiles&?/, ''));
  const theme = params.get('theme');
  return { marks: params.get('marks') === '1', theme: theme && themes.includes(theme) ? theme : themes[0] };
}
