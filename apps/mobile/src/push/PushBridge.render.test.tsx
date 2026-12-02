/**
 * A tapped notification about a table, as the push bridge follows it (src/push/PushBridge.tsx): it waits for the table to
 * seat the player before it opens the lobby, so a table that refuses the seat (full, or already playing) never opens a
 * lobby with no seat; a table it cannot reach or sit at lands on Online, or on the table's club, with the reason; and
 * nothing reaches the game server before the online guard lets the player in (src/legal/online.ts).
 *
 * The notifications themselves are a stand-in that hands the bridge a tap; the join is a spy on createOnlineSession,
 * answered with a stand-in table; the age answer is read from the in-memory storage, as on the device. One render a test.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render } from '@testing-library/react-native';
import type { ClientState } from '@mjm/net';
import { PushBridge } from './PushBridge';
import * as sessions from '../game/session';
import { resetAgeGateForTests } from '../legal/useAgeGate';
import { FakeProviders } from '../test/providers';
import type { AuthContextValue } from '../auth/AuthProvider';
import type { Session } from '../game/session';

/** The notification taps the bridge listens for (the device's own module is native: expo-notifications). */
const mockTaps: { open: ((data: unknown) => void) | null } = { open: null };
jest.mock('./platform', () => ({
  pushDevice: {
    supported: true,
    getPermission: async () => ({ status: 'denied', canAskAgain: false }),
    requestPermission: async () => 'denied',
    getToken: async () => null,
    configure: () => undefined,
    onOpen: (cb: (data: unknown) => void) => {
      mockTaps.open = cb;
      return () => {
        mockTaps.open = null;
      };
    },
    onTokenRotated: () => () => undefined,
  },
}));

/** A table that answered the join: seated, or with the table's refusal of the seat. */
function joined(state: Partial<ClientState>): Session {
  return { mode: 'online', roomCode: 'ROOM12', client: { state: { seat: null, lastError: null, lastErrorCode: null, ...state } }, onChange: () => () => undefined, close: jest.fn() } as unknown as Session;
}

const ADULT = JSON.stringify({ birthYear: 1990, at: 0, synced: true });

beforeEach(async () => {
  await AsyncStorage.clear();
  resetAgeGateForTests();
});
afterEach(() => {
  jest.restoreAllMocks();
});

/** The bridge, mounted as the app mounts it, with a notification about table ROOM12 (and its club, when `club`) tapped. */
async function tapped(data: Record<string, unknown>, auth: Partial<AuthContextValue> = { status: 'guest' }) {
  const calls = { go: jest.fn(), setSession: jest.fn() };
  await render(
    <FakeProviders app={calls} auth={auth}>
      <PushBridge />
    </FakeProviders>,
  );
  expect(mockTaps.open).not.toBeNull();
  await act(async () => mockTaps.open!(data));
  for (let i = 0; i < 5; i++) await act(async () => undefined);
  return calls;
}

describe('a tapped notification about a table', () => {
  beforeEach(async () => {
    await AsyncStorage.setItem('mjm.age', ADULT);
  });

  it('opens the lobby once the table has seated the player', async () => {
    const table = joined({ seat: 2 });
    const join = jest.spyOn(sessions, 'createOnlineSession').mockResolvedValue(table);
    const calls = await tapped({ type: 'table', room: 'ROOM12' });
    expect(join).toHaveBeenCalledWith(expect.objectContaining({ action: 'join', code: 'ROOM12' }));
    expect(calls.setSession.mock.calls[0]?.[0]).toBe(table);
    expect(calls.go).toHaveBeenCalledWith({ name: 'lobby' });
  });

  it('opens no lobby at a table that refused the seat, and lands on Online with the reason', async () => {
    jest.spyOn(sessions, 'createOnlineSession').mockResolvedValue(joined({ lastError: 'Table is full.', lastErrorCode: 'full' }));
    const calls = await tapped({ type: 'table', room: 'ROOM12' });
    expect(calls.setSession).not.toHaveBeenCalled();
    expect(calls.go).not.toHaveBeenCalledWith({ name: 'lobby' });
    expect(calls.go).toHaveBeenCalledWith({ name: 'online', notice: 'Table is full.' });
  });

  it('lands on Online with the reason when the table cannot be joined', async () => {
    jest.spyOn(sessions, 'createOnlineSession').mockRejectedValue(Object.assign(new Error('Room not found or full'), { code: 'room_unavailable' }));
    const calls = await tapped({ type: 'table', room: 'ROOM12' });
    expect(calls.setSession).not.toHaveBeenCalled();
    expect(calls.go).toHaveBeenCalledWith({ name: 'online', notice: 'No open table with that code. Check the code; the table may also be full or over.' });
  });

  it("lands on the table's club with the reason when the notification names one", async () => {
    jest.spyOn(sessions, 'createOnlineSession').mockRejectedValue(Object.assign(new Error('Room not found or full'), { code: 'room_unavailable' }));
    const calls = await tapped({ type: 'table', room: 'ROOM12', club: 'CLUB1' });
    expect(calls.go).toHaveBeenCalledWith({ name: 'club', code: 'CLUB1', notice: 'No open table with that code. Check the code; the table may also be full or over.' });
  });
});

describe('the online guard, for a tapped notification', () => {
  it('seats nobody before the age question is answered: a table waits on Online, where the question is', async () => {
    const join = jest.spyOn(sessions, 'createOnlineSession');
    const calls = await tapped({ type: 'table', room: 'ROOM12' });
    expect(join).not.toHaveBeenCalled();
    expect(calls.go).toHaveBeenCalledWith({ name: 'online' });
  });

  it('…and a club waits on Clubs', async () => {
    const calls = await tapped({ type: 'club', club: 'CLUB1' });
    expect(calls.go).toHaveBeenCalledWith({ name: 'clubs' });
    expect(calls.go).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'club' }));
  });

  it('sends a signed-out account to sign in on Online, and seats nobody', async () => {
    await AsyncStorage.setItem('mjm.age', ADULT);
    const join = jest.spyOn(sessions, 'createOnlineSession');
    const calls = await tapped({ type: 'table', room: 'ROOM12' }, { status: 'signed_out' });
    expect(join).not.toHaveBeenCalled();
    expect(calls.go).toHaveBeenCalledWith({ name: 'online' });
  });
});
