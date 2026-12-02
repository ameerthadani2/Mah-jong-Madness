/**
 * What the real app provider keeps apart from the records of the tables (src/app-state.tsx): the hands a table client
 * found red, written to the device the moment one turns red and given back to every record taken up (logic/redHands.ts);
 * and the journal of moves, handed to the table clients, trimmed of the moves a record holds once that record is written,
 * and kept for a match only while the app keeps a record of it (logic/moveJournal.ts, game/journalKeeper.ts).
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from '@testing-library/react-native';
import * as sessions from './game/session';
import { SAVE_DELAY_MS } from './game/persist';
import { JOURNAL, move, onDevice, onlineTable, RED, registered, renderApp, SERVER, settle, SLOT, wait } from './test/appHarness';

type RedHandsSource = Parameters<typeof sessions.setRedHandsSource>[0] & object;
type MoveJournalSource = Parameters<typeof sessions.setMoveJournalSource>[0] & object;
type Journal = Array<{ signalUrl: string; matchId: string; entries: unknown[] }>;

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** A table opened through the provider (its first record not saved yet). */
async function open(app: Awaited<ReturnType<typeof renderApp>>, room: string) {
  const t = onlineTable(room);
  await act(async () => app().setSession(t.session));
  return t;
}

describe('the hands found red', () => {
  it('are written to the device the moment a hand turns red, before the record is saved', async () => {
    const app = await renderApp();
    const t = await open(app, 'R1');
    await act(async () => t.turnRed(0));
    await settle();
    expect(await onDevice(RED)).toEqual([expect.objectContaining({ signalUrl: SERVER, roomCode: 'R1', matchId: 'm-R1', hand: 0 })]);
    // The record's own save is still waiting.
    expect(await onDevice(SLOT)).toBeNull();
  });

  it('are given back to every record a table client takes up: those read at launch and those found since', async () => {
    await AsyncStorage.setItem(RED, JSON.stringify([{ signalUrl: SERVER, roomCode: 'OLD1', matchId: 'm-OLD1', hand: 2, failures: ['A tile was dealt twice.'], at: Date.now() }]));
    const register = jest.spyOn(sessions, 'setRedHandsSource');
    const app = await renderApp();
    const t = await open(app, 'R2');
    await act(async () => t.turnRed(1));
    const source = registered<RedHandsSource>(register);
    expect(source(SERVER, 'R2')).toEqual([
      { matchId: 'm-OLD1', hand: 2, failures: ['A tile was dealt twice.'] },
      { matchId: 'm-R2', hand: 1, failures: ['The deal did not match its commitments.'] },
    ]);
    // None of another game server's.
    expect(source('wss://other.example/ws', 'R2')).toEqual([]);
  });
});

describe('the journal of moves', () => {
  /** The entries the device's journal holds for each match. */
  const lists = (j: Journal | null) => Object.fromEntries((j ?? []).map((m) => [m.matchId, m.entries]));
  const file = async (journal: MoveJournalSource, matchId: string, seq: number) => {
    await act(async () => void (await journal.writeAhead(SERVER)(move(matchId, seq))));
  };

  it('is handed to the table clients: a move a client files is on the device before it goes out', async () => {
    const register = jest.spyOn(sessions, 'setMoveJournalSource');
    await renderApp();
    await file(registered<MoveJournalSource>(register), 'm-R1', 1);
    expect(await onDevice(JOURNAL)).toEqual([{ signalUrl: SERVER, matchId: 'm-R1', entries: [{ matchId: 'm-R1', seq: 1 }] }]);
  });

  it('drops the moves a record holds once that record is written to the slot', async () => {
    const register = jest.spyOn(sessions, 'setMoveJournalSource');
    const app = await renderApp();
    const t = await open(app, 'R2');
    const journal = registered<MoveJournalSource>(register);
    for (const seq of [1, 2, 3]) await file(journal, 'm-R2', seq);
    // The record saved next holds the first two moves.
    t.sentSeq = 2;
    await wait(SAVE_DELAY_MS);
    await settle();
    expect(await onDevice(SLOT)).toMatchObject({ roomCode: 'R2', client: { sentSeq: 2 } });
    expect(lists(await onDevice(JOURNAL))).toEqual({ 'm-R2': [{ matchId: 'm-R2', seq: 3 }] });
  });

  it('keeps the moves of a match only while the app keeps a record of it: the archive’s, not a match verified over', async () => {
    const register = jest.spyOn(sessions, 'setMoveJournalSource');
    const app = await renderApp();
    const journal = registered<MoveJournalSource>(register);
    // A table given up mid-match: its record goes to the archive, and its moves stay with it.
    await open(app, 'R3');
    await wait(SAVE_DELAY_MS);
    await file(journal, 'm-R3', 1);
    await act(async () => {
      app().setSession(null);
      app().setActiveSession(null);
    });
    // The next table plays to the end of its match, and the phone verifies it: no record of it is kept.
    const t = await open(app, 'R4');
    await wait(SAVE_DELAY_MS);
    await file(journal, 'm-R4', 1);
    await act(async () => t.change({ matchOver: true, matchEndVerified: true }));
    await wait(SAVE_DELAY_MS);
    await settle();
    expect(lists(await onDevice(JOURNAL))).toEqual({ 'm-R3': [{ matchId: 'm-R3', seq: 1 }] });
  });
});
