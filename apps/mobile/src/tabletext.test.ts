/**
 * The table's quick phrases and emotes are ids shared with the server (@mjm/net tabletext.ts).
 * The shop's emote packs, the emote art, the picker's lists and both locales must agree with
 * that list, or a player would be offered something the table drops, or sent something this app
 * cannot show. The art, the picker and what the table screen does with the ids are checked by
 * rendering them (components/Emotes.render.test.tsx, screens/ChatAndEmotes.render.test.tsx).
 */
import { describe, expect, it } from 'vitest';
import { EMOTE_PACK_IDS, emotePackOf, FREE_EMOTE_IDS, isTableEmoteId, QUICK_CHAT_IDS } from '@mjm/net';
import en from './i18n/locales/en/table.json';
import zhTW from './i18n/locales/zh-TW/table.json';
import { EMOTE_PACKS, PACK_EMOTE_IDS, packOfEmote } from './monetisation/cosmetics';

describe('table text ids', () => {
  it("the shop's emote packs are the packs the table knows, emote for emote", () => {
    expect(EMOTE_PACKS).toEqual(EMOTE_PACK_IDS);
    expect(Object.keys(EMOTE_PACKS)).toEqual(Object.keys(EMOTE_PACK_IDS));
    expect(PACK_EMOTE_IDS).toHaveLength(Object.values(EMOTE_PACK_IDS).flat().length);
    for (const id of PACK_EMOTE_IDS) {
      expect(isTableEmoteId(id)).toBe(true);
      // The pack the shop sells an emote in is the pack the server checks the sender owns.
      expect(packOfEmote(id)).toBe(emotePackOf(id));
    }
  });

  // Every free emote the table relays is drawn as a picture, never as its id: components/Emotes.render.test.tsx.
  // The picker offers the shared lists, a phrase goes out as its id, and only known ids are shown: screens/ChatAndEmotes.render.test.tsx.

  it('every quick phrase has its text in both languages, and the locales list no other phrase', () => {
    for (const [name, tree] of [
      ['en', en],
      ['zh-TW', zhTW],
    ] as const) {
      const phrases = (tree as { quickChat: Record<string, string> }).quickChat;
      expect(Object.keys(phrases).sort(), name).toEqual([...QUICK_CHAT_IDS].sort());
      for (const id of QUICK_CHAT_IDS) expect(phrases[id].trim().length, `${name} ${id}`).toBeGreaterThan(0);
    }
  });

  it('an English reader can read every quick phrase: none is left in Chinese', () => {
    const phrases = (en as { quickChat: Record<string, string> }).quickChat;
    for (const id of QUICK_CHAT_IDS) expect(phrases[id], id).not.toMatch(/[\u3400-\u9fff]/);
    // No two phrases say the same thing in either language.
    for (const tree of [en, zhTW]) {
      const texts = Object.values((tree as { quickChat: Record<string, string> }).quickChat);
      expect(new Set(texts).size).toBe(texts.length);
    }
    expect((zhTW as { quickChat: Record<string, string> }).quickChat.faster).not.toBe('快點啦');
  });

  it('every emote the picker can show has a spoken name in both languages, which is not its id', () => {
    const ids = [...FREE_EMOTE_IDS, ...Object.values(EMOTE_PACK_IDS).flat()];
    for (const [name, tree] of [
      ['en', en],
      ['zh-TW', zhTW],
    ] as const) {
      const names = (tree as unknown as { emoteName: Record<string, unknown> }).emoteName;
      const at = (id: string) => id.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), names);
      for (const id of ids) {
        expect(typeof at(id), `${name} ${id}`).toBe('string');
        expect(String(at(id)).trim().length, `${name} ${id}`).toBeGreaterThan(0);
        expect(String(at(id)), `${name} ${id}`).not.toBe(id);
      }
    }
    // The picker's buttons are named by it: screens/ChatAndEmotes.render.test.tsx.
  });
});
