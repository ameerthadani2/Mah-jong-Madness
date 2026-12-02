/**
 * The screens that never take the player onto the game server, so the online guard (src/legal/online.ts) has nothing to
 * stand in front of: the lobby, the table, Settings, the Shop and Review. Each is rendered while the guard says no (an
 * account that must sign in again, which the guarded screens answer with the sign-in prompt), shows its own content, and
 * opens no socket to the game server whatever is pressed on it: everything it shows, and what that brings up.
 *
 * The ways onto the server, and the guard in front of each, are rendered with their screens: Online
 * (screens/Online.render.test.tsx), Clubs and a club (screens/Clubs.render.test.tsx), Home's Resume
 * (screens/HomeOnline.render.test.tsx) and a tapped notification (push/PushBridge.render.test.tsx).
 */
// The mock store before anything else: the Shop then quotes prices and shows its buy buttons (src/test/mockStore.ts).
import '../test/mockStore';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Share } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DEFAULT_RULES, legalActions, viewToState } from '@mjm/engine';
import type { ClientState } from '@mjm/net';
import * as sessions from '../game/session';
import { resetAgeGateForTests } from './useAgeGate';
import { LobbyScreen } from '../screens/LobbyScreen';
import { TableScreen } from '../screens/TableScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { ShopScreen } from '../screens/ShopScreen';
import { ReviewScreen } from '../screens/ReviewScreen';
import { DisplayScaleProvider, displayScale } from '../display/DisplayScale';
import { FakeProviders } from '../test/providers';
import type { AppState } from '../app-state';

// Screens with a table in play run its bots on timers.
jest.setTimeout(60_000);

/** The guard's no: an account the server now asks to sign in again (src/legal/online.ts `sign_in`). */
const SIGNED_OUT = { status: 'signed_out' } as const;

/** Every socket opened while a test runs: an online table, a quick match and the signalling all start with one. */
const sockets: string[] = [];
const realSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
class NoServer {
  readyState = 0;
  onopen = null;
  onclose = null;
  onerror = null;
  onmessage = null;
  constructor(url: string) {
    sockets.push(url);
  }
  send() {}
  close() {}
}

let joins: jest.SpiedFunction<typeof sessions.createOnlineSession>;
let queues: jest.SpiedFunction<typeof sessions.startQuickMatch>;
const tables: sessions.Session[] = [];

beforeEach(async () => {
  // An adult who answered the age gate: the guard's no here is the sign-in alone.
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  resetAgeGateForTests();
  sockets.length = 0;
  (globalThis as { WebSocket?: unknown }).WebSocket = NoServer;
  joins = jest.spyOn(sessions, 'createOnlineSession').mockRejectedValue(new Error('no game server in this test'));
  queues = jest.spyOn(sessions, 'startQuickMatch').mockReturnValue({ session: new Promise<never>(() => undefined), cancel: () => undefined });
  // Nothing here reaches any server: a request fails as it would offline.
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
  jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction', activityType: undefined });
});
afterEach(async () => {
  for (const t of tables.splice(0)) t.close();
  (globalThis as { WebSocket?: unknown }).WebSocket = realSocket;
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  await displayScale.set({ tileScale: 1, textScale: 1 });
});

/** A button's name, as a screen reader says it. */
function nameOf(el: { props: Record<string, unknown>; children: ReadonlyArray<unknown> }): string {
  const label = el.props.accessibilityLabel ?? el.props['aria-label'];
  if (typeof label === 'string') return label;
  const text = (n: unknown): string => (typeof n === 'string' ? n : n && typeof n === 'object' && 'children' in n ? (n as { children: unknown[] }).children.map(text).join('') : '');
  return el.children.map(text).join('');
}

/** What a player can press: buttons, links, tabs and switches. */
const ROLES: ReadonlySet<unknown> = new Set(['button', 'link', 'tab', 'switch']);
const roleOf = (n: { props: Record<string, unknown> }) => n.props.accessibilityRole ?? n.props.role;
const pressable = () => screen.container.queryAll((n) => ROLES.has(roleOf(n)));

/**
 * Presses everything the screen shows, each once by its name, and then what that brought up (a sheet, another tab), until
 * nothing new shows. Each round presses what is on the screen together, before it draws again; a tab goes alone, as the
 * last of its round, so each tab's own buttons are pressed in the next.
 */
async function pressEverything(): Promise<string[]> {
  const pressed = new Set<string>();
  for (let round = 0; round < 20; round++) {
    const fresh = pressable().filter((b) => !pressed.has(nameOf(b)));
    const tab = fresh.find((b) => roleOf(b) === 'tab');
    const now = [...fresh.filter((b) => roleOf(b) !== 'tab'), ...(tab ? [tab] : [])];
    if (now.length === 0) return [...pressed];
    await act(async () => {
      for (const b of now) {
        pressed.add(nameOf(b));
        await fireEvent.press(b);
      }
    });
  }
  throw new Error(`still more to press after ${pressed.size}`);
}

/** Nothing on the screen took the player onto the game server. */
function wentNowhereOnline() {
  expect(joins).not.toHaveBeenCalled();
  expect(queues).not.toHaveBeenCalled();
  expect(sockets).toEqual([]);
}

/** The guard did not stand in front of the screen: it shows its own content. */
function notGated() {
  expect(screen.queryByTestId('sign-in-prompt')).toBeNull();
  expect(screen.queryByTestId('age-gate')).toBeNull();
}

async function show(ui: React.ReactElement, app: Partial<AppState>) {
  await render(
    <DisplayScaleProvider>
      <FakeProviders app={app} auth={SIGNED_OUT}>
        {ui}
      </FakeProviders>
    </DisplayScaleProvider>,
  );
}

/** A table on this device, its deal from a fixed random sequence (as in TablePlay.render.test.tsx), its bots on fake timers. */
function localTable(): sessions.Session {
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
  const s = sessions.createLocalSession('Mei', 'panda', DEFAULT_RULES);
  tables.push(s);
  s.host!.start();
  return s;
}

describe('the screens that never go online open no socket, whatever is pressed', () => {
  it('the lobby of a seated online table', async () => {
    const seat = (n: number, name: string) => ({ seat: n, name, isBot: false, peerId: `p${n}`, connected: true });
    const client = { state: { seat: 0, seats: [seat(0, 'Mei'), seat(1, 'Lin')], view: null, lastError: null } as unknown as ClientState, requestBot: jest.fn(), requestStart: jest.fn() };
    const table = { client, roomCode: 'ABCD', mode: 'online', transportKind: 'relay', status: 'connected', attempt: 0, lostReason: null, onChange: () => () => undefined, onStatus: () => () => undefined, retryNow: () => undefined, reconnect: () => false, close: () => undefined } as unknown as sessions.Session;
    await show(<LobbyScreen />, { session: table, screen: { name: 'lobby' } });
    expect(screen.getByText('ABCD')).toBeOnTheScreen();
    notGated();
    expect(await pressEverything()).toEqual(expect.arrayContaining(['Add bot', 'Start match']));
    wentNowhereOnline();
  });

  it('the table, in play', async () => {
    // An online table (its table client is this device's own, as in screens/TableLeave.render.test.tsx).
    const table = localTable();
    await show(<TableScreen />, { session: { ...table, mode: 'online' }, screen: { name: 'table' } });
    await screen.findByRole('button', { name: 'Leave table' });
    notGated();
    expect(await pressEverything()).toEqual(expect.arrayContaining(['Leave table', 'Abandon table', 'Send emote: Thumbs up']));
    wentNowhereOnline();
  });

  it('Settings', async () => {
    await show(<SettingsScreen />, { screen: { name: 'settings' } });
    expect(await screen.findByTestId('display-settings')).toBeOnTheScreen();
    notGated();
    expect(await pressEverything()).toEqual(expect.arrayContaining(['Test sound', 'Sign out', 'English']));
    wentNowhereOnline();
  });

  it('the Shop', async () => {
    await show(<ShopScreen />, { screen: { name: 'shop' } });
    expect(await screen.findByRole('button', { name: '$0.99' })).toBeOnTheScreen();
    notGated();
    expect(await pressEverything()).toEqual(expect.arrayContaining(['$0.99', 'Restore purchases', 'Looks', 'Plans']));
    wentNowhereOnline();
  });

  it('Review, of a hand played to its end', async () => {
    const table = localTable();
    for (let i = 0; i < 3000 && !table.client.state.lastResult; i++) {
      const view = table.client.state.view;
      if (view && view.phase !== 'ended') {
        const a = legalActions(viewToState(view), table.client.state.seat ?? 0);
        const move = a.find((x) => x.type === 'pass') ?? a.find((x) => x.type === 'discard');
        if (move) table.client.act(move);
      }
      await act(async () => void jest.advanceTimersByTime(700));
    }
    await show(<ReviewScreen />, { session: table, screen: { name: 'review' } });
    expect(await screen.findByText('Hand review')).toBeOnTheScreen();
    notGated();
    expect(await pressEverything()).toContain('Back');
    wentNowhereOnline();
  });
});
