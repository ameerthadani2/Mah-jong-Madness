/**
 * The records of online tables that leave the saved-table slot, as the real app provider keeps them (src/app-state.tsx,
 * logic/tableArchive.ts, game/slotWriter.ts): a table given up, one another table takes the slot from, and one whose match
 * ended unverified go to the archive on the device, written before the slot lets the record go; a saved table gone stale
 * before the app opened goes there too before it is deleted; and the table clients find what it keeps, by room and by match.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from '@testing-library/react-native';
import * as sessions from './game/session';
import { SAVE_DELAY_MS } from './game/persist';
import { storage } from './storage';
import { ARCHIVE, move, onDevice, onlineTable, registered, renderApp, SERVER, settle, SLOT, wait } from './test/appHarness';

type Entry = { roomCode: string; matchId: string; token: string; client: { seen?: number } };
type ArchivedTableSource = Parameters<typeof sessions.setArchivedTableSource>[0] & object;
type KeptMatchSource = Parameters<typeof sessions.setKeptMatchSource>[0] & object;
type MoveJournalSource = Parameters<typeof sessions.setMoveJournalSource>[0] & object;

/** The archive on the device, as room, match, token and how many changes each record had seen. */
const archived = (list: Entry[] | null) => list?.map((e) => [e.roomCode, e.matchId, e.token, e.client.seen ?? null]) ?? null;

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** A table opened through the provider, its first record saved. */
async function opened(app: Awaited<ReturnType<typeof renderApp>>, room: string, state: Record<string, unknown> = {}) {
  const t = onlineTable(room, state);
  await act(async () => app().setSession(t.session));
  await wait(SAVE_DELAY_MS);
  return t;
}

/** The exit sheet's "Abandon table": the table is closed, then given up (src/screens/TableScreen.tsx `exit`). */
async function giveUp(app: Awaited<ReturnType<typeof renderApp>>) {
  await act(async () => {
    app().setSession(null);
    app().setActiveSession(null);
  });
}

describe('a table that leaves the saved-table slot', () => {
  // A table the player gives up goes to the archive with its latest record: src/AppSaves.render.test.tsx ("a table the
  // saved slot gave up is not written back into it when its screen goes; the archive holds its latest record").

  it('goes to the archive when a new table takes the slot', async () => {
    const app = await renderApp();
    const first = await opened(app, 'R1');
    await act(async () => first.change());
    await wait(SAVE_DELAY_MS);
    await act(async () => app().setSession(null, { keepSeat: true }));
    await opened(app, 'R2');
    expect(app().activeSession).toMatchObject({ roomCode: 'R2' });
    await settle();
    expect(await onDevice(SLOT)).toMatchObject({ roomCode: 'R2' });
    expect(archived(await onDevice(ARCHIVE))).toEqual([['R1', 'm-R1', 'tok-R1', 1]]);
  });

  it('goes to the archive when its match ends before the phone verified the end', async () => {
    const app = await renderApp();
    const t = await opened(app, 'R3');
    await act(async () => t.change({ matchOver: true }));
    await wait(SAVE_DELAY_MS);
    expect(app().activeSession).toBeNull();
    await settle();
    expect(await onDevice(SLOT)).toBeNull();
    expect(archived(await onDevice(ARCHIVE))).toEqual([['R3', 'm-R3', 'tok-R3', 1]]);
  });

  it('leaves nothing behind once the phone verified the end of its match', async () => {
    const app = await renderApp();
    const t = await opened(app, 'R4');
    await act(async () => t.change({ matchOver: true, matchEndVerified: true }));
    await wait(SAVE_DELAY_MS);
    expect(app().activeSession).toBeNull();
    await settle();
    expect(await onDevice(SLOT)).toBeNull();
    expect(await onDevice(ARCHIVE)).toBeNull();
  });

  it('stays in the slot on the device while the archive cannot be written, and is archived before the next table takes the slot', async () => {
    const app = await renderApp();
    await opened(app, 'R5');
    await settle();
    const full = jest.spyOn(storage, 'saveArchive').mockResolvedValue(false);
    await giveUp(app);
    await settle();
    // Home no longer offers it, but a cold start still finds its record where it was.
    expect(app().activeSession).toBeNull();
    expect(await onDevice(SLOT)).toMatchObject({ roomCode: 'R5' });
    expect(await onDevice(ARCHIVE)).toBeNull();
    // Room again: the next table's first save writes the archive first, then the slot.
    full.mockRestore();
    await opened(app, 'R6');
    await settle();
    expect(archived(await onDevice(ARCHIVE))).toEqual([['R5', 'm-R5', 'tok-R5', 0]]);
    expect(await onDevice(SLOT)).toMatchObject({ roomCode: 'R6' });
  });
});

describe('the records the app keeps, as the table clients find them', () => {
  it('a join to the room of a table that left the slot is handed the record kept of it, with its token', async () => {
    const register = jest.spyOn(sessions, 'setArchivedTableSource');
    const app = await renderApp();
    const t = await opened(app, 'R7');
    await act(async () => t.change());
    await giveUp(app);
    const source = registered<ArchivedTableSource>(register);
    expect(source(SERVER, 'R7')).toMatchObject({ token: 'tok-R7', client: { seen: 1, state: { matchId: 'm-R7' } } });
    // Nothing for another room, or for the same room at another game server.
    expect(source(SERVER, 'R8')).toBeUndefined();
    expect(source('wss://other.example/ws', 'R7')).toBeUndefined();
  });

  it('a welcome into a match the client holds no record of finds the saved table’s record, else the archive’s, with the journal and the red hands', async () => {
    const register = jest.spyOn(sessions, 'setKeptMatchSource');
    const journal = jest.spyOn(sessions, 'setMoveJournalSource');
    const app = await renderApp();
    const t = await opened(app, 'R9');
    // A move the table client filed after the record was saved, and a hand it found red.
    await act(async () => void (await registered<MoveJournalSource>(journal).writeAhead(SERVER)(move('m-R9', 1))));
    await act(async () => t.turnRed(0));
    const source = registered<KeptMatchSource>(register);
    const red = [expect.objectContaining({ matchId: 'm-R9', hand: 0 })];
    // The saved table's record, welcomed at its own room or at another (`moved`: the match changed rooms).
    expect(source(SERVER, 'm-R9', 'R9')).toMatchObject({ client: { state: { matchId: 'm-R9' } }, moved: false, journal: [{ matchId: 'm-R9', seq: 1 }], red });
    expect(source(SERVER, 'm-R9', 'X1')).toMatchObject({ moved: true });
    // Given up, the record is the archive's.
    await giveUp(app);
    expect(app().activeSession).toBeNull();
    expect(source(SERVER, 'm-R9', 'X1')).toMatchObject({ client: { state: { matchId: 'm-R9' } }, moved: true, journal: [{ matchId: 'm-R9', seq: 1 }], red });
    // A match it keeps no record of still gets the red hands.
    expect(source(SERVER, 'm-other', 'R9')).toEqual({ red });
  });
});

describe('a saved table gone stale before the app was opened', () => {
  /** An online table saved 13 hours ago (Home offers one for 12), its match under way. */
  const stale = () => ({ kind: 'online', signalUrl: SERVER, roomCode: 'OLD1', token: 'tok-OLD1', name: 'Mei', avatar: 'panda', client: { version: 2, sentSeq: 0, state: { matchId: 'm-OLD1', token: 'tok-OLD1', matchOver: false } }, savedAt: Date.now() - 13 * 3600_000 });

  it('is kept in the archive before it is deleted', async () => {
    await AsyncStorage.setItem(SLOT, JSON.stringify(stale()));
    const app = await renderApp();
    expect(app().activeSession).toBeNull();
    await settle();
    expect(await onDevice(SLOT)).toBeNull();
    expect(archived(await onDevice(ARCHIVE))).toEqual([['OLD1', 'm-OLD1', 'tok-OLD1', null]]);
  });

  it('stays in the slot on the device when the archive cannot be written, and is archived before another table takes the slot', async () => {
    await AsyncStorage.setItem(SLOT, JSON.stringify(stale()));
    const full = jest.spyOn(storage, 'saveArchive').mockResolvedValue(false);
    const app = await renderApp();
    await settle();
    expect(app().activeSession).toBeNull();
    expect(await onDevice(SLOT)).toMatchObject({ roomCode: 'OLD1' });
    full.mockRestore();
    await opened(app, 'R10');
    await settle();
    expect(archived(await onDevice(ARCHIVE))).toEqual([['OLD1', 'm-OLD1', 'tok-OLD1', null]]);
    expect(await onDevice(SLOT)).toMatchObject({ roomCode: 'R10' });
  });
});
