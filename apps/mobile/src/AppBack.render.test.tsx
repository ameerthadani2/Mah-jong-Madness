/**
 * The way back, as the real app provider and the table screen take it (src/app-state.tsx, src/logic/back.ts): the
 * provider answers Android's hardware Back key, and adds no listener where there is no such key (the web logs an error
 * for one); the next hand dealt while Review is open over the table takes the player back to the table; and the table
 * says why for a few seconds.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BackHandler, Platform } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { DEFAULT_RULES } from '@mjm/engine';
import { TableScreen } from './screens/TableScreen';
import { createLocalSession, type Session } from './game/session';
import { RETURNED_NOTICE_MS } from './logic/back';
import { FakeProviders } from './test/providers';
import { onlineTable, renderApp, wait } from './test/appHarness';

/** Platform.OS for one test (jest-expo runs as iOS); put back after each test. */
const realOS = Platform.OS;
function setOS(os: typeof Platform.OS) {
  (Platform as { OS: typeof Platform.OS }).OS = os;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
});
afterEach(() => {
  setOS(realOS);
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("Android's Back key", () => {
  /** The listeners added for the hardware Back key while the provider was rendered. */
  const backListeners = () => {
    const add = jest.spyOn(BackHandler, 'addEventListener');
    return () => add.mock.calls.filter((c) => c[0] === 'hardwareBackPress').map((c) => c[1] as () => boolean);
  };

  it('pops a screen on Android, and is left to the system on the first screen', async () => {
    setOS('android');
    const listeners = backListeners();
    const app = await renderApp();
    expect(listeners()).toHaveLength(1);
    const press = listeners()[0];
    await act(async () => app().go({ name: 'learn' }));
    let handled = false;
    await act(async () => void (handled = press()));
    expect(handled).toBe(true);
    expect(app().screen).toEqual({ name: 'home' });
    await act(async () => void (handled = press()));
    expect(handled).toBe(false);
  });

  it.each(['web', 'ios'] as const)('is not listened for on %s, which has no such key', async (os) => {
    setOS(os);
    const listeners = backListeners();
    await renderApp();
    expect(listeners()).toEqual([]);
  });
});

describe('the next hand dealt while Review is open over the table', () => {
  it('takes the player back to the table, marked with the moment; Back from there goes where it went before', async () => {
    const app = await renderApp();
    // A hand is over and its result is up: Review is opened over the table.
    const t = onlineTable('R1', { lastResult: { type: 'draw' } });
    await act(async () => app().setSession(t.session));
    await act(async () => app().go({ name: 'table' }));
    await act(async () => app().go({ name: 'review' }));
    // Anything else that reaches the phone between hands leaves Review open.
    await act(async () => t.change());
    expect(app().screen).toEqual({ name: 'review' });
    // The next hand is dealt.
    await act(async () => t.change({ lastResult: null }));
    expect(app().screen).toEqual({ name: 'table', returnedAt: Date.now() });
    await act(async () => app().back());
    expect(app().screen).toEqual({ name: 'home' });
  });
});

describe('the table the player was brought back to', () => {
  const NOTICE = 'The next hand has started.';
  let session: Session | null = null;
  afterEach(() => {
    session?.close();
    session = null;
  });

  async function renderTable(screenAt: { name: 'table'; returnedAt?: number }) {
    session = createLocalSession('Mei', 'panda', DEFAULT_RULES);
    session.host!.start();
    await render(
      <FakeProviders app={{ session, screen: screenAt }}>
        <TableScreen />
      </FakeProviders>,
    );
    await screen.findByRole('button', { name: 'Leave table' });
  }

  it('says the next hand has started, for a few seconds', async () => {
    await renderTable({ name: 'table', returnedAt: Date.now() });
    expect(screen.getByText(NOTICE)).toBeOnTheScreen();
    await wait(RETURNED_NOTICE_MS);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('says nothing on a visit of its own', async () => {
    await renderTable({ name: 'table' });
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('says nothing once those seconds have passed (a later visit to the same screen)', async () => {
    await renderTable({ name: 'table', returnedAt: Date.now() - RETURNED_NOTICE_MS });
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
