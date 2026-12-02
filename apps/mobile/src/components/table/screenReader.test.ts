import { describe, expect, it } from 'vitest';
import { announcesOn } from './announcePolicy';
import { reactionShouldPlay, REACTION_FRESH_MS } from './feel';
import { tileLabel } from './tileLabel';

describe('screen readers at the table', () => {
  it('names every tile in the UI language', () => {
    // 0 = 一萬 (1 Character), 27 = 東 (East wind)
    expect(tileLabel(0, 'zh-TW')).toBe('一萬');
    expect(tileLabel(0, 'en')).not.toBe(tileLabel(0, 'zh-TW'));
    expect(tileLabel(27, 'en')).toMatch(/east/i);
  });

  // Display tiles (ponds, melds, the win reveal) named as images and hand tiles named in the UI language are rendered
  // in src/components/SharedA11y.render.test.tsx.

  it('announces call-outs and connection banners on iOS, where live regions are ignored', () => {
    expect(announcesOn('ios')).toBe(true);
    expect(announcesOn('android')).toBe(false);
    expect(announcesOn('web')).toBe(false);
    // A call-out banner announced on iOS and left to its live region on Android: src/components/table/CallBanner.render.test.tsx.
    // The connection banner likewise: src/screens/TableLinkBannerA11y.render.test.tsx.
    // That an announcement reaches iOS's screen reader is rendered in src/components/SharedA11y.render.test.tsx.
  });

  // Every animated table piece under the system's reduce motion setting: src/components/table/ReduceMotion.render.test.tsx.
});

describe('seat reactions', () => {
  it('play once, when fresh', () => {
    expect(reactionShouldPlay({ key: 1, at: 1000 }, false, 1000)).toBe(true);
    expect(reactionShouldPlay({ key: 1, at: 1000 }, true, 1000)).toBe(false);
  });

  it('are not replayed by a portrait mounted after a rotation or resize', () => {
    expect(reactionShouldPlay({ key: 1, at: 1000 }, false, 1000 + REACTION_FRESH_MS + 1)).toBe(false);
  });
});
