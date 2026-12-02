/**
 * Home's Resume card for a saved online table (src/screens/HomeScreen.tsx): it goes through the online guard, so an
 * install with no age answer, or an account that must sign in again, is sent to Online, where the gate is, and nothing
 * reaches the game server; and it opens the lobby only once the table has seated the player, so a table that refuses the
 * seat (full, or already playing) opens no lobby and the card says why. The join is a spy on createOnlineSession,
 * answered with a stand-in table; the guard is the real one, reading the age answer from the in-memory storage.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ClientState } from '@mjm/net';
import { HomeScreen } from './HomeScreen';
import * as sessions from '../game/session';
import { resetAgeGateForTests } from '../legal/useAgeGate';
import { DEFAULT_PROFILE, type ActiveSession } from '../storage';
import { FakeProviders } from '../test/providers';
import type { AuthContextValue } from '../auth/AuthProvider';

const SAVED: ActiveSession = { kind: 'online', signalUrl: 'wss://game.example/ws', roomCode: 'ABC123', token: 't', name: 'Mei', avatar: 'panda', savedAt: 0 };

/** A table that answered the join: seated, or with the table's refusal of the seat. */
function joined(state: Partial<ClientState>): sessions.Session {
  return { mode: 'online', roomCode: 'ABC123', client: { state: { seat: null, lastError: null, lastErrorCode: null, matchOver: false, ...state } }, onChange: () => () => undefined, close: jest.fn() } as unknown as sessions.Session;
}

beforeEach(async () => {
  // A returning adult player (src/legal/useAgeGate.ts reads the answer from storage).
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  resetAgeGateForTests();
});
afterEach(() => {
  jest.restoreAllMocks();
});

/** Home with the saved table, its Resume pressed. */
async function resume(auth: Partial<AuthContextValue> = { status: 'guest' }) {
  const calls = { go: jest.fn(), setSession: jest.fn(), setActiveSession: jest.fn() };
  await render(
    <FakeProviders app={{ activeSession: SAVED, profile: { ...DEFAULT_PROFILE, name: 'Mei' }, ...calls }} auth={auth}>
      <HomeScreen />
    </FakeProviders>,
  );
  await fireEvent.press(await screen.findByRole('button', { name: 'Resume' }));
  await act(async () => undefined);
  return calls;
}

describe("Home's Resume card for an online table", () => {
  it('joins the saved table with its token, and opens the lobby once the table has seated the player', async () => {
    const table = joined({ seat: 0 });
    const join = jest.spyOn(sessions, 'createOnlineSession').mockResolvedValue(table);
    const calls = await resume();
    expect(join).toHaveBeenCalledWith(expect.objectContaining({ signalUrl: 'wss://game.example/ws', action: 'join', code: 'ABC123', token: 't' }));
    expect(calls.setSession.mock.calls[0]?.[0]).toBe(table);
    expect(calls.go).toHaveBeenCalledWith({ name: 'lobby' });
  });

  it('opens no lobby at a table that refused the seat, and the card stays with the reason on it', async () => {
    jest.spyOn(sessions, 'createOnlineSession').mockResolvedValue(joined({ lastError: 'Table is full.', lastErrorCode: 'full' }));
    const calls = await resume();
    expect(calls.setSession).not.toHaveBeenCalled();
    expect(calls.go).not.toHaveBeenCalledWith({ name: 'lobby' });
    expect(screen.getByText('Table is full.')).toBeOnTheScreen();
    expect(screen.getByText('Table in progress')).toBeOnTheScreen();
  });
});

describe('the online guard, for the Resume card', () => {
  it('sends an install with no age answer to Online, where the question is, and reaches nothing', async () => {
    await AsyncStorage.removeItem('mjm.age');
    resetAgeGateForTests();
    const join = jest.spyOn(sessions, 'createOnlineSession');
    const calls = await resume();
    expect(join).not.toHaveBeenCalled();
    expect(calls.go).toHaveBeenCalledWith({ name: 'online' });
  });

  it('sends an account that must sign in again to Online, and reaches nothing', async () => {
    const join = jest.spyOn(sessions, 'createOnlineSession');
    const calls = await resume({ status: 'signed_out' });
    expect(join).not.toHaveBeenCalled();
    expect(calls.go).toHaveBeenCalledWith({ name: 'online' });
  });
});
