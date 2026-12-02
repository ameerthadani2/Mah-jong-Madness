import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ClientState } from '@mjm/net';
import { OnlineScreen } from './OnlineScreen';
import * as sessions from '../game/session';
import { resetAgeGateForTests } from '../legal/useAgeGate';
import { FakeProviders } from '../test/providers';
import type { AppState } from '../app-state';
import type { AuthContextValue } from '../auth/AuthProvider';

// An adult who answered the age gate, read afresh by each test (the gate itself is rendered in
// components/AgeGate.render.test.tsx; the online guard in front of this screen below).
beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  resetAgeGateForTests();
});
afterEach(() => {
  jest.restoreAllMocks();
});

async function renderOnline(app: Partial<AppState> = {}, auth: Partial<AuthContextValue> = {}) {
  const calls = { go: jest.fn(), setSession: jest.fn() };
  const ensure = jest.fn(async () => true);
  await render(
    <FakeProviders app={{ ...calls, screen: { name: 'online' }, ...app }} auth={{ status: 'guest', ensure, ...auth }}>
      <OnlineScreen />
    </FakeProviders>,
  );
  await act(async () => undefined);
  return { ...calls, ensure };
}

describe('the Online screen', () => {
  it('connects once the age gate is passed, and opens Quick match and Clubs', async () => {
    const { ensure, go } = await renderOnline();
    expect(await screen.findByRole('button', { name: 'Create table' })).toBeOnTheScreen();
    expect(ensure).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('online-quickmatch-button'));
    expect(go).toHaveBeenLastCalledWith({ name: 'quickmatch' });
    await fireEvent.press(screen.getByRole('button', { name: 'Clubs' }));
    expect(go).toHaveBeenLastCalledWith({ name: 'clubs' });
  });

  it('shows why a table link could not be followed', async () => {
    await renderOnline({ screen: { name: 'online', notice: 'The club closed this table.' } });
    expect(await screen.findByTestId('online-error')).toHaveTextContent(/The club closed this table\./);
  });

  it('joins only with a code of four characters or more, and says why a refused join did not seat the player', async () => {
    const create = jest.spyOn(sessions, 'createOnlineSession').mockRejectedValue(Object.assign(new Error('No such room'), { code: 'room_unavailable' }));
    const { go, setSession } = await renderOnline();
    const join = await screen.findByRole('button', { name: 'Join table' });
    await fireEvent.changeText(screen.getByPlaceholderText('ABC123'), 'ab');
    expect(screen.getByRole('button', { name: 'Join table' })).toBeDisabled();
    await fireEvent.changeText(screen.getByPlaceholderText('ABC123'), 'ab12');
    expect(join).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Join table' }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ action: 'join', code: 'AB12' }));
    expect(await screen.findByTestId('online-error')).toHaveTextContent(/No open table with that code/);
    expect(setSession).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalledWith({ name: 'lobby' });
  });
});

/** A table that answered the join: seated, or with the table's refusal of the seat. */
function joined(state: Partial<ClientState>): sessions.Session {
  return { mode: 'online', roomCode: 'AB12', client: { state: { seat: null, lastError: null, lastErrorCode: null, ...state } }, onChange: () => () => undefined, close: jest.fn() } as unknown as sessions.Session;
}

async function join(code: string) {
  await fireEvent.changeText(await screen.findByPlaceholderText('ABC123'), code);
  await fireEvent.press(screen.getByRole('button', { name: 'Join table' }));
}

describe('a table joined from Online', () => {
  it('opens the lobby once the table has seated the player', async () => {
    const table = joined({ seat: 1 });
    jest.spyOn(sessions, 'createOnlineSession').mockResolvedValue(table);
    const { go, setSession } = await renderOnline();
    await join('ab12');
    expect(setSession.mock.calls[0]?.[0]).toBe(table);
    expect(go).toHaveBeenCalledWith({ name: 'lobby' });
  });

  it('opens no lobby at a table that refused the seat (full, or already playing), and says why', async () => {
    jest.spyOn(sessions, 'createOnlineSession').mockResolvedValue(joined({ lastError: 'Table is full.', lastErrorCode: 'full' }));
    const { go, setSession } = await renderOnline();
    await join('ab12');
    expect(await screen.findByTestId('online-error')).toHaveTextContent(/Table is full\./);
    expect(setSession).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalledWith({ name: 'lobby' });
  });
});

describe('the online guard in front of Online', () => {
  it('asks the age first when it was never answered, and nothing reaches the server', async () => {
    await AsyncStorage.removeItem('mjm.age');
    resetAgeGateForTests();
    const { ensure } = await renderOnline();
    expect(await screen.findByTestId('age-gate')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Create table' })).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });

  it('turns away a player the age gate blocked', async () => {
    await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: new Date().getFullYear() - 12, at: 0, synced: true }));
    resetAgeGateForTests();
    const { ensure } = await renderOnline();
    expect(await screen.findByTestId('age-blocked')).toBeOnTheScreen();
    expect(ensure).not.toHaveBeenCalled();
  });

  it('asks a signed-out account to sign in rather than make a guest', async () => {
    const { ensure } = await renderOnline({}, { status: 'signed_out' });
    expect(await screen.findByTestId('sign-in-prompt')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Create table' })).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });
});
