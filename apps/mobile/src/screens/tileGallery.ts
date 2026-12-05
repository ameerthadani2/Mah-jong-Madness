/** The tile gallery's options (TileGallery.tsx, web only at #tiles): pure, so the hash it reads is unit-tested. */
import { KIND_DRAGON, KIND_FLOWER, KIND_M1, KIND_P1, KIND_S1, type Kind } from '@mjm/engine';

/** The tile widths the app draws: a small claim button's, ponds and melds, then the hand's sizes. */
export const GALLERY_SIZES = [16, 20, 28, 40, 50] as const;

/** The rings a tile can wear (Tile `highlight`, and `selected`). */
export const GALLERY_RINGS = ['good', 'bad', 'wait', 'selected'] as const;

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
