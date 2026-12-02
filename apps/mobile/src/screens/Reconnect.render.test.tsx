import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_RULES } from '@mjm/engine';
import type { ClientState } from '@mjm/net';
import { TableScreen } from './TableScreen';
import { LobbyScreen } from './LobbyScreen';
import { createLocalSession, type Session } from '../game/session';
import type { ReconnectState } from '../logic/reconnect';
import { FakeProviders } from '../test/providers';

/**
 * The way out of a link that will not come back by itself, at the table and in the lobby (logic/reconnect.ts): on a
 * plain lost link "Reconnect" asks the session to try again first, and closes the table only when trying again cannot
 * help, keeping the saved table for Home's Resume; a table the server no longer has goes Home and is forgotten, without
 * asking. The session is a stand-in whose link the test sets. At the table it wraps an offline table against bots, so
 * there are hands to draw, dealt from a fixed random sequence on fake timers (as TablePlay.render.test.tsx).
 */
// The first test of the file pays for loading the table screen.
jest.setTimeout(60_000);

let local: Session | null = null;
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
  local?.close();
  local = null;
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/**
 * The link of an online session that has stopped: lost after its attempts ran out ('exhausted') or because the server
 * no longer has the table ('gone'). Its `reconnect` says whether trying again can help; when it can, the session starts
 * trying, and says so as a real session does.
 */
function stoppedLink(reason: 'exhausted' | 'gone', canTryAgain: boolean) {
  const listeners = new Set<(s: ReconnectState) => void>();
  const reconnect = jest.fn(() => {
    if (canTryAgain) for (const cb of listeners) cb({ status: 'reconnecting', attempt: 1, reason: null });
    return canTryAgain;
  });
  const link = {
    mode: 'online' as const,
    roomCode: 'ABCD',
    status: 'lost' as const,
    attempt: 10,
    lostReason: reason,
    onStatus: (cb: (s: ReconnectState) => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    retryNow: () => undefined,
    reconnect,
  };
  return { link, reconnect };
}

const appCalls = () => ({ setSession: jest.fn(), setActiveSession: jest.fn(), reset: jest.fn() });
type Calls = ReturnType<typeof appCalls>;

const keptTheTable = (calls: Calls) => {
  expect(calls.setSession).not.toHaveBeenCalled();
  expect(calls.setActiveSession).not.toHaveBeenCalled();
  expect(calls.reset).not.toHaveBeenCalled();
};
const closedTheTable = (calls: Calls) => {
  expect(calls.setSession.mock.calls[0][0]).toBeNull();
  expect(calls.reset).toHaveBeenCalledWith({ name: 'home' });
};

describe("the table's link banner", () => {
  async function renderTable(reason: 'exhausted' | 'gone', canTryAgain: boolean) {
    const table = createLocalSession('Mei', 'panda', { ...DEFAULT_RULES, turnSeconds: 15, timeBankSeconds: 0 });
    local = table;
    table.host!.start();
    const { link, reconnect } = stoppedLink(reason, canTryAgain);
    const calls = appCalls();
    await render(
      <FakeProviders app={{ session: { ...table, ...link }, ...calls, screen: { name: 'table' } }}>
        <TableScreen />
      </FakeProviders>,
    );
    return { calls, reconnect };
  }

  it('on a lost link, Reconnect tries again and keeps the table open', async () => {
    const { calls, reconnect } = await renderTable('exhausted', true);
    const banner = screen.getByTestId('link-lost');
    expect(banner).toHaveTextContent(/^Connection lost/);
    await fireEvent.press(within(banner).getByRole('button', { name: 'Reconnect' }));
    expect(reconnect).toHaveBeenCalledTimes(1);
    keptTheTable(calls);
    // The session is trying again, and the banner says so over the table.
    expect(screen.queryByTestId('link-lost')).toBeNull();
    expect(screen.getByText('Reconnecting…')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Retry now' })).toBeOnTheScreen();
  });

  it("when trying again cannot help, Reconnect closes the table and keeps the saved one for Home's Resume", async () => {
    const { calls, reconnect } = await renderTable('exhausted', false);
    await fireEvent.press(within(screen.getByTestId('link-lost')).getByRole('button', { name: 'Reconnect' }));
    expect(reconnect).toHaveBeenCalledTimes(1);
    closedTheTable(calls);
    expect(calls.setActiveSession).not.toHaveBeenCalled();
  });

  it('when the server no longer has the table, goes Home and forgets it, without trying again', async () => {
    const { calls, reconnect } = await renderTable('gone', true);
    const banner = screen.getByTestId('link-gone');
    expect(banner).toHaveTextContent(/^Table over/);
    await fireEvent.press(within(banner).getByRole('button', { name: 'Back to Home' }));
    expect(reconnect).not.toHaveBeenCalled();
    closedTheTable(calls);
    expect(calls.setActiveSession).toHaveBeenCalledWith(null);
  });
});

describe("the lobby's link notice", () => {
  const seat = (n: number, name: string) => ({ seat: n, name, isBot: false, peerId: `p${n}`, connected: true });

  async function renderLobby(reason: 'exhausted' | 'gone', canTryAgain: boolean) {
    const { link, reconnect } = stoppedLink(reason, canTryAgain);
    // Seated at an online table that has not started: no hand to draw, so the client is only its state.
    const client = { state: { seats: [seat(0, 'Mei'), seat(1, 'Lin')], seat: 0, view: null, lastError: null } as unknown as ClientState };
    const session = { ...link, client, host: null, transportKind: 'relay', quickMatch: false, onChange: () => () => undefined, close: () => undefined } as unknown as Session;
    const calls = appCalls();
    await render(
      <FakeProviders app={{ session, ...calls, screen: { name: 'lobby' } }}>
        <LobbyScreen />
      </FakeProviders>,
    );
    return { calls, reconnect };
  }
  /** The notice and the button beside it. */
  const notice = (id: string) => screen.getByTestId(id).parent!;

  it('on a lost link, Reconnect tries again and keeps the table open', async () => {
    const { calls, reconnect } = await renderLobby('exhausted', true);
    expect(screen.getByTestId('link-lost')).toHaveTextContent('Connection lost.');
    await fireEvent.press(within(notice('link-lost')).getByRole('button', { name: 'Reconnect' }));
    expect(reconnect).toHaveBeenCalledTimes(1);
    keptTheTable(calls);
    expect(screen.queryByTestId('link-lost')).toBeNull();
    expect(screen.getByText('Reconnecting… (attempt 1)')).toBeOnTheScreen();
  });

  it("when trying again cannot help, Reconnect closes the table and keeps the saved one for Home's Resume", async () => {
    const { calls, reconnect } = await renderLobby('exhausted', false);
    await fireEvent.press(within(notice('link-lost')).getByRole('button', { name: 'Reconnect' }));
    expect(reconnect).toHaveBeenCalledTimes(1);
    closedTheTable(calls);
    expect(calls.setActiveSession).not.toHaveBeenCalled();
  });

  it('when the server no longer has the table, goes back and forgets it, without trying again', async () => {
    const { calls, reconnect } = await renderLobby('gone', true);
    expect(screen.getByTestId('link-gone')).toHaveTextContent('This table is over or no longer exists.');
    await fireEvent.press(within(notice('link-gone')).getByRole('button', { name: 'Back' }));
    expect(reconnect).not.toHaveBeenCalled();
    closedTheTable(calls);
    expect(calls.setActiveSession).toHaveBeenCalledWith(null);
  });
});
