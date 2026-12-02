import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_RULES } from '@mjm/engine';
import { EMOTE_PACK_IDS, FREE_EMOTE_IDS, QUICK_CHAT_IDS, type ClientState } from '@mjm/net';
import { TableScreen } from './TableScreen';
import { Emote } from '../components/Emotes';
import type { AppState } from '../app-state';
import { createLocalSession, type Session } from '../game/session';
import { FakeProviders } from '../test/providers';
import { setLocalePreference } from '../i18n';
import { en, zhTW } from '../i18n/locales';
import { setEquipped } from '../monetisation/useEquipped';
import { EMPTY_WALLET, type Wallet } from '../monetisation/wallet';

/**
 * What players say to each other at the table, through the rendered screen: the picker offers the emotes and quick
 * phrases the table relays (@mjm/net tabletext.ts), each emote named in words, and sends the id, never the words; what
 * arrives is drawn from its id, in the reader's language, and a line or an emote whose id this app does not know is not
 * shown at all. An offline table against bots, dealt from a fixed random sequence on fake timers (as
 * TablePlay.render.test.tsx); what the other seats say is handed to the screen as the table's state.
 */
// The first test of the file pays for loading the table screen.
jest.setTimeout(60_000);

let session: Session | null = null;
beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 10, 17, 9) });
  let state = 20261117;
  jest.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((buf: Uint8Array) => {
    for (let i = 0; i < buf.length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      buf[i] = (state >>> 0) & 0xff;
    }
    return buf;
  }) as never);
});
afterEach(() => {
  session?.close();
  session = null;
  setLocalePreference('auto');
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/**
 * An offline table in play, seen from seat 0. `arrive` hands the screen the table's state with the test's own chat
 * lines or emotes in it, as the table client would after the other seats sent them.
 */
async function renderTable(app: Partial<AppState> = {}) {
  const table = createLocalSession('Mei', 'panda', { ...DEFAULT_RULES, turnSeconds: 15, timeBankSeconds: 0 });
  session = table;
  table.host!.start();
  const listeners = new Set<(s: ClientState) => void>();
  const watched: Session = {
    ...table,
    onChange: (cb) => {
      listeners.add(cb);
      const off = table.onChange(cb);
      return () => {
        listeners.delete(cb);
        off();
      };
    },
  };
  await render(
    <FakeProviders app={{ session: watched, screen: { name: 'table' }, ...app }}>
      <TableScreen />
    </FakeProviders>,
  );
  const arrive = (said: Partial<Pick<ClientState, 'chat' | 'emotes'>>) =>
    act(async () => {
      for (const cb of listeners) cb({ ...table.client.state, ...said });
    });
  return { client: table.client, arrive };
}

const openPicker = (name = 'Emotes and quick chat') => fireEvent.press(screen.getByRole('button', { name }));

/** An emote's name in words, as a locale has it (`table.emoteName`, nested by pack). */
const spoken = (tree: typeof en, id: string) => id.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], tree.table.emoteName) as string;

/** The picker's buttons in order, as a screen reader names them: its emotes, then its phrases. */
function pickerButtons(): string[] {
  const emotes = screen.getAllByRole('button', { name: /^Send emote: / });
  // The picker is the nearest box round the emote grid that holds more buttons than the emotes.
  let panel = emotes[0].parent;
  while (panel && within(panel).getAllByRole('button').length <= emotes.length) panel = panel.parent;
  return within(panel!).getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
}

type Node = { type: unknown; props: Record<string, unknown>; children: Array<Node | string> };
const drawings = (n: Node): Node[] => [...(n.type === 'RNSVGSvgView' ? [n] : []), ...n.children.flatMap((c) => (typeof c === 'string' ? [] : drawings(c)))];
/** What a drawing is made of: each shape with its geometry and colours, in order (the size it is drawn at left out). */
const picture = (svg: Node): string => {
  const shape = (n: Node | string): unknown => (typeof n === 'string' ? n : { type: n.type, props: Object.fromEntries(Object.entries(n.props).filter(([k, v]) => k !== 'children' && k !== 'style' && typeof v !== 'function')), children: n.children.map(shape) });
  return JSON.stringify(svg.children.map(shape));
};
/** The pictures drawn at an opponent's seat (1 on my right, 2 across, 3 on my left). */
const picturesAt = (seat: number) => drawings(screen.getByTestId(`plate-seat-${seat}`) as unknown as Node).map(picture);

describe('the emote and quick-phrase picker', () => {
  it('offers the free emotes and the quick phrases the table relays, in their order, and nothing else', async () => {
    await renderTable();
    await openPicker();
    expect(pickerButtons()).toEqual([...FREE_EMOTE_IDS.map((id) => `Send emote: ${spoken(en, id)}`), ...QUICK_CHAT_IDS.map((id) => en.table.quickChat[id])]);
  });

  it("names each emote's button by the emote's name in words, never by its id, for every pack the player has on too", async () => {
    const wallet: Wallet = { ...EMPTY_WALLET, cosmetics: Object.keys(EMOTE_PACK_IDS) };
    try {
      await renderTable({ wallet });
      await openPicker();
      for (const [pack, ids] of Object.entries(EMOTE_PACK_IDS)) {
        await act(async () => setEquipped('emotes', pack, wallet));
        const names = screen.getAllByRole('button', { name: /^Send emote: / }).map((b) => b.props.accessibilityLabel);
        expect(names).toEqual([...FREE_EMOTE_IDS, ...ids].map((id) => `Send emote: ${spoken(en, id)}`));
      }
    } finally {
      await act(async () => setEquipped('emotes', null, wallet));
    }
  });
});

describe('a quick phrase', () => {
  it("is sent as its id, never as the words on its button, and comes back as the phrase in the reader's language", async () => {
    setLocalePreference('zh-TW');
    const { client } = await renderTable();
    const chat = jest.spyOn(client, 'chat');
    await openPicker('表情與快速聊天');
    await fireEvent.press(screen.getByRole('button', { name: zhTW.table.quickChat.goodHand }));
    expect(chat.mock.calls).toEqual([['goodHand']]);
    // The table relays it back: my name with the phrase, drawn from its id.
    const line = screen.getByText(zhTW.table.quickChat.goodHand);
    expect(within(line.parent!).getByText('Mei')).toBeOnTheScreen();
    expect(screen.queryByText('goodHand')).toBeNull();
    // Every phrase goes out by its id.
    chat.mockClear();
    for (const id of QUICK_CHAT_IDS) {
      await openPicker('表情與快速聊天');
      await fireEvent.press(screen.getByRole('button', { name: zhTW.table.quickChat[id] }));
    }
    expect(chat.mock.calls).toEqual(QUICK_CHAT_IDS.map((id) => [id]));
  });

  it('from another seat is shown in words, and a line that is not a quick phrase is not shown at all', async () => {
    const { arrive } = await renderTable();
    await arrive({
      chat: [
        { seat: 1, name: 'Lin', text: 'goodHand', at: Date.now() },
        { seat: 2, name: 'Stranger', text: 'Free diamonds at my site', at: Date.now() },
      ],
    });
    const line = screen.getByText('Nice hand!');
    expect(within(line.parent!).getByText('Lin')).toBeOnTheScreen();
    expect(screen.queryByText('goodHand')).toBeNull();
    // Neither its words nor its sender.
    expect(screen.queryByText(/Free diamonds/)).toBeNull();
    expect(screen.queryByText('Stranger')).toBeNull();
  });
});

describe('an emote from another seat', () => {
  it('is drawn beside the seat that sent it when this app knows its id, free or from a pack; any other is not shown, nor printed', async () => {
    // The pictures of the two emotes, drawn on their own first.
    const expected: Record<string, string> = {};
    for (const id of ['thumbs', 'th.dumpling']) {
      const { unmount } = await render(<Emote id={id} size={32} />);
      expected[id] = picture(drawings(screen.root as unknown as Node)[0]);
      await unmount();
    }
    const { arrive } = await renderTable();
    const left = picturesAt(3);
    expect(picturesAt(1)).not.toContain(expected.thumbs);
    expect(picturesAt(2)).not.toContain(expected['th.dumpling']);
    await arrive({
      emotes: [
        { seat: 1, emote: 'thumbs', at: Date.now() },
        { seat: 2, emote: 'th.dumpling', at: Date.now() },
        { seat: 3, emote: 'free text', at: Date.now() },
      ],
    });
    expect(picturesAt(1)).toContain(expected.thumbs);
    expect(picturesAt(2)).toContain(expected['th.dumpling']);
    expect(picturesAt(3)).toEqual(left);
    expect(screen.queryByText('free text')).toBeNull();
  });
});
