import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { EMOTE_PACK_IDS, FREE_EMOTE_IDS } from '@mjm/net';
import { Emote } from './Emotes';

/**
 * The emote art (Emotes.tsx, EmotePacks.tsx): every emote the table relays (@mjm/net tabletext.ts), free or from a pack,
 * is drawn as a picture of its own, so nothing a player is sent is shown as its id. An id the art does not know is
 * printed as it came, which is why the table shows only the ids it knows (screens/ChatAndEmotes.render.test.tsx).
 */

type Node = { type: unknown; props: Record<string, unknown>; children: Array<Node | string> };

const drawings = (n: Node): Node[] => [...(n.type === 'RNSVGSvgView' ? [n] : []), ...n.children.flatMap((c) => (typeof c === 'string' ? [] : drawings(c)))];
const shapes = (n: Node): Node[] => n.children.flatMap((c) => (typeof c === 'string' ? [] : [...(c.type === 'RNSVGGroup' || c.type === 'RNSVGDefs' ? [] : [c]), ...shapes(c)]));
/** What a drawing is made of: each shape with its geometry and colours, in order (the size it is drawn at left out). */
const picture = (svg: Node): string => {
  const shape = (n: Node | string): unknown => (typeof n === 'string' ? n : { type: n.type, props: Object.fromEntries(Object.entries(n.props).filter(([k, v]) => k !== 'children' && k !== 'style' && typeof v !== 'function')), children: n.children.map(shape) });
  return JSON.stringify(svg.children.map(shape));
};

describe('the emote art', () => {
  it('draws every free emote the table relays, and every pack emote, as a picture of its own, never as its id', async () => {
    const seen = new Map<string, string>();
    for (const id of [...FREE_EMOTE_IDS, ...Object.values(EMOTE_PACK_IDS).flat()]) {
      const { unmount } = await render(<Emote id={id} size={32} />);
      expect(screen.queryByText(id)).toBeNull();
      const svg = drawings(screen.root as unknown as Node);
      expect(svg).toHaveLength(1);
      expect(shapes(svg[0]).length).toBeGreaterThan(0);
      const drawn = picture(svg[0]);
      // Not the picture of an emote before it.
      expect([...seen].find(([, p]) => p === drawn)?.[0]).toBeUndefined();
      seen.set(id, drawn);
      await unmount();
    }
  });

  it('prints an id it does not know as it came, with no picture', async () => {
    await render(<Emote id="newer.emote" size={32} />);
    expect(screen.getByText('newer.emote')).toBeOnTheScreen();
    expect(drawings(screen.root as unknown as Node)).toHaveLength(0);
  });
});
