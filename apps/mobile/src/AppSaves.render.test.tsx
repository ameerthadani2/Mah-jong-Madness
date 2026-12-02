/**
 * The saved table's record as the real app provider writes it (src/app-state.tsx, game/persist.ts): a save still waiting
 * when the table screen goes, or when the app goes to the background, is written then, not dropped, so Home's Resume
 * restores what reached the phone in the moment before; a table the saved slot gave up is not written back into it; and
 * a table whose welcome left the token out still gets its record, under the room the session joined.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from '@testing-library/react-native';
import { AppState as AppLifecycle } from 'react-native';
import { SAVE_DELAY_MS } from './game/persist';
import { ARCHIVE, onDevice, onlineTable, renderApp, seenIn, settle, SLOT, wait } from './test/appHarness';

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('the saved table is written before the table screen goes', () => {
  it('a save still waiting when the table screen goes is written, so Resume restores the latest record', async () => {
    const app = await renderApp();
    const t = onlineTable('R1');
    await act(async () => app().setSession(t.session));
    await wait(SAVE_DELAY_MS);
    expect(seenIn(app().activeSession)).toBe(0);
    // Evidence reaches the phone, and the player steps away to Home 0.1 s later (the seat kept).
    await act(async () => t.change());
    await wait(100);
    await act(async () => app().setSession(null, { keepSeat: true }));
    expect(seenIn(app().activeSession)).toBe(1);
    await settle();
    expect(seenIn(await onDevice(SLOT))).toBe(1);
  });

  it('…and when the app goes to the background', async () => {
    const app = await renderApp();
    const t = onlineTable('R2');
    const listen = AppLifecycle.addEventListener as unknown as jest.Mock;
    listen.mockClear();
    await act(async () => app().setSession(t.session));
    await wait(SAVE_DELAY_MS);
    await act(async () => t.change());
    const handler = listen.mock.calls.find((c) => c[0] === 'change')?.[1] as ((s: string) => void) | undefined;
    expect(handler).toBeDefined();
    await act(async () => handler!('background'));
    expect(seenIn(app().activeSession)).toBe(1);
  });

  it('a table the saved slot gave up is not written back into it when its screen goes; the archive holds its latest record', async () => {
    const app = await renderApp();
    const t = onlineTable('R3');
    await act(async () => app().setSession(t.session));
    await wait(SAVE_DELAY_MS);
    await act(async () => t.change());
    // The exit sheet: the table is closed, then given up (src/screens/TableScreen.tsx `exit`).
    await act(async () => {
      app().setSession(null);
      app().setActiveSession(null);
    });
    await wait(5 * SAVE_DELAY_MS);
    expect(app().activeSession).toBeNull();
    await settle();
    expect(await onDevice(SLOT)).toBeNull();
    const archive = await onDevice<Array<{ roomCode: string; client: { seen: number } }>>(ARCHIVE);
    expect(archive?.map((e) => [e.roomCode, e.client.seen])).toEqual([['R3', 1]]);
  });

  it('a new table left from its lobby before its first save, while the slot held another: neither stays in the slot', async () => {
    const app = await renderApp();
    const old = onlineTable('R4');
    await act(async () => app().setSession(old.session));
    await wait(SAVE_DELAY_MS);
    await act(async () => app().setSession(null, { keepSeat: true }));
    expect(seenIn(app().activeSession)).toBe(0);
    // Another table is opened, and left from its lobby (src/screens/LobbyScreen.tsx `leave`) 0.1 s later.
    const next = onlineTable('R5');
    await act(async () => app().setSession(next.session));
    await wait(100);
    await act(async () => {
      app().setSession(null);
      app().setActiveSession(null);
    });
    await wait(5 * SAVE_DELAY_MS);
    expect(app().activeSession).toBeNull();
  });
});

describe('the record of the table', () => {
  it('is kept when the welcome left the token out, under the room the session joined, not one the welcome names', async () => {
    const app = await renderApp();
    // An older record of another table holds the slot: a resume must not find it in place of this table's.
    const older = onlineTable('R6');
    await act(async () => app().setSession(older.session));
    await wait(SAVE_DELAY_MS);
    await act(async () => app().setSession(null, { keepSeat: true }));
    const t = onlineTable('R7', { token: undefined, roomCode: 'WELCOME9' });
    await act(async () => app().setSession(t.session));
    await wait(SAVE_DELAY_MS);
    expect(app().activeSession).toMatchObject({ kind: 'online', signalUrl: 'wss://game.example/ws', roomCode: 'R7', token: '' });
    await settle();
    expect(await onDevice(SLOT)).toMatchObject({ kind: 'online', roomCode: 'R7', token: '' });
  });
});
