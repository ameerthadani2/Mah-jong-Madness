/**
 * The real app provider (src/app-state.tsx) for render tests, mounted as the app mounts it: it reads what the device holds
 * from the in-memory storage of jest.setup.js and writes back there, so a test looks at what the provider keeps, in memory
 * and on the device. The online tables it is handed are stand-ins (`onlineTable`) whose client a test moves on as the
 * game server would.
 */
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render } from '@testing-library/react-native';
import { jest } from '@jest/globals';
import type { JournalEntry, RedHand } from '@mjm/net';
import { AppProvider, useApp, type AppState } from '../app-state';
import type { Session } from '../game/session';

/** The game server the stand-in tables are at. */
export const SERVER = 'wss://game.example/ws';

/** Where the app keeps things on the device (src/storage.ts). */
export const SLOT = 'mjm.activeSession';
export const ARCHIVE = 'mjm.tableArchive';
export const RED = 'mjm.redHands';
export const JOURNAL = 'mjm.moveJournal';

export interface FakeTable {
  session: Session;
  /** The client's state as the provider reads it. */
  state: Record<string, unknown>;
  /** Something reaches the phone: the client's state takes `patch`, its record counts one change more (`seen`). */
  change(patch?: Record<string, unknown>): void;
  /** The client finds hand `hand` of its match red, as the table client's verdicts arrive (it tells its listeners). */
  turnRed(hand: number): void;
  /** The place of the last move the client filed, as its record says (`SerializedClient.sentSeq`). */
  sentSeq: number;
}

/**
 * An online table at room `room` of SERVER, its match `m-<room>` under way, its client holding the token `tok-<room>`;
 * `state` replaces parts of the client's state (`token: undefined`: a welcome that left the token out).
 */
export function onlineTable(room: string, state: Record<string, unknown> = {}): FakeTable {
  const listeners = new Set<(s: unknown) => void>();
  let seen = 0;
  const red: RedHand[] = [];
  const st: Record<string, unknown> = { roomCode: room, matchId: `m-${room}`, matchOver: false, matchEndVerified: false, ceremony: 'idle', kicked: false, heldElsewhere: false, token: `tok-${room}`, seat: 0, view: null, lastResult: null, audits: [], ...state };
  const table: FakeTable = {
    session: null as unknown as Session,
    state: st,
    sentSeq: 0,
    change(patch = {}) {
      Object.assign(st, patch);
      seen++;
      for (const l of listeners) l(st);
    },
    turnRed(hand) {
      red.push({ matchId: st.matchId as string, hand, failures: ['The deal did not match its commitments.'] });
      for (const l of listeners) l(st);
    },
  };
  const client = { state: st, serialize: () => ({ version: 2, sentSeq: table.sentSeq, seen, state: { ...st } }), redHands: () => red.slice() };
  table.session = {
    mode: 'online',
    roomCode: room,
    serverUrl: SERVER,
    client,
    host: null,
    transportKind: 'relay',
    status: 'connected',
    attempt: 0,
    lostReason: null,
    onChange: (cb: (s: unknown) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onStatus: () => () => undefined,
    retryNow: () => undefined,
    reconnect: () => false,
    close: jest.fn(),
  } as unknown as Session;
  return table;
}

/** A move as a table client hands it to the journal before it goes out: the journal keeps it by its match and its place. */
export function move(matchId: string, seq: number): JournalEntry {
  return { matchId, seq } as unknown as JournalEntry;
}

/** The record the provider keeps of a table, as a stand-in's client wrote it: how many changes it had seen. */
export function seenIn(record: unknown): number | null {
  const client = (record as { client?: { seen?: unknown } } | null)?.client;
  return typeof client?.seen === 'number' ? client.seen : null;
}

/** The real provider, once it has read what the device holds, with the app state it hands out (`app()`: the latest). */
export async function renderApp(): Promise<() => AppState> {
  let latest: AppState | null = null;
  function Probe() {
    latest = useApp();
    return null;
  }
  await render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
  for (let i = 0; i < 20 && !latest!.loaded; i++) await act(async () => undefined);
  if (!latest!.loaded) throw new Error('the app provider never loaded');
  return () => latest!;
}

/** Let the provider's writes to the device finish (they run one after another, each a few promises long). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await act(async () => undefined);
}

/** Time passes on the fake clock. */
export async function wait(ms: number): Promise<void> {
  await act(async () => void jest.advanceTimersByTime(ms));
}

/** What the device holds under `key`, read back (null: nothing). */
export async function onDevice<T = unknown>(key: string): Promise<T | null> {
  const raw = await AsyncStorage.getItem(key);
  return raw === null ? null : (JSON.parse(raw) as T);
}

/**
 * The last source the provider handed the table clients through `setter`, one of game/session.ts's `set…Source`
 * functions that a test spied on (jest.spyOn calls through, so the real module is given it too).
 */
export function registered<T>(setter: { mock: { calls: ReadonlyArray<ReadonlyArray<unknown>> } }): T {
  const given = setter.mock.calls.map((c) => c[0]).filter((s) => s !== null && s !== undefined);
  if (given.length === 0) throw new Error('the provider registered no source');
  return given[given.length - 1] as T;
}
