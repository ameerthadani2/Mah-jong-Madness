/**
 * The sign-in provider tells the game server the player's choice about usage statistics as soon as it knows the
 * account, so the server's own events follow that choice from the start. (The switch in Settings sends later changes:
 * src/screens/Settings.render.test.tsx.) The provider is the app's own; its client's calls to the server are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React, { useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render } from '@testing-library/react-native';
import { AuthProvider, useAuth } from './AuthProvider';
import { AuthClient, type AuthSnapshot } from './client';
import type { Me, ServerConfig } from './types';
import { FakeProviders } from '../test/providers';
import { consent } from '../telemetry';
import { storeServer } from '../monetisation/server';

/** A guest this phone already has a session for, as the server describes it. */
const GUEST: AuthSnapshot = { status: 'guest', userId: 'u-1', displayName: 'Mei', kind: 'guest', hasSession: true, banned: false };
const ME = { user: { id: 'u-1', displayName: 'Mei', kind: 'guest' }, identities: [] } as unknown as Me;

let send: jest.Mock<typeof storeServer.sendAnalyticsConsent>;
beforeEach(async () => {
  await AsyncStorage.clear();
  await consent.load();
  consent.dispatch({ type: 'reset' });
  jest.spyOn(AuthClient.prototype, 'load').mockResolvedValue(null);
  jest.spyOn(AuthClient.prototype, 'snapshot').mockReturnValue(GUEST);
  jest.spyOn(AuthClient.prototype, 'getConfig').mockResolvedValue({ authProviders: [] } as unknown as ServerConfig);
  jest.spyOn(AuthClient.prototype, 'getMe').mockResolvedValue(ME);
  send = jest.spyOn(storeServer, 'sendAnalyticsConsent').mockResolvedValue(undefined as never) as typeof send;
});
afterEach(() => {
  jest.restoreAllMocks();
});

/** A screen that reads the account from the server, as Settings → Account does when it opens. */
function ReadsAccount() {
  const { refresh } = useAuth();
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return null;
}

async function readAccount() {
  await render(
    <FakeProviders>
      <AuthProvider>
        <ReadsAccount />
      </AuthProvider>
    </FakeProviders>,
  );
  await act(async () => undefined);
}

describe('the sign-in provider', () => {
  it('tells the server a yes to usage statistics once the account is known', async () => {
    consent.dispatch({ type: 'answer', agree: true });
    await readAccount();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ base: 'http://127.0.0.1:1', auth: expect.any(AuthClient) }, true);
  });

  it('tells it a no just the same', async () => {
    consent.dispatch({ type: 'answer', agree: false });
    await readAccount();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ auth: expect.any(AuthClient) }), false);
  });
});
