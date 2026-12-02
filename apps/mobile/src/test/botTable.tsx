/**
 * An offline table with three bots, for render tests of the table screen, set up as TablePlay.render.test.tsx sets one up:
 * fake timers (the bots move every 650 ms and the turn clock runs on Date.now, which jest's fake timers move too) and a
 * fixed random sequence, as packages/net/test/support.ts (seededDeals) gives the net tests, so every run deals the same
 * hands. A test file calls `botTable` once at its top: before each test it sets the clock and restarts the sequence, and
 * after it closes the tables it started and puts the timers, the mocks and the window size back.
 */
import { afterEach, beforeEach, jest } from '@jest/globals';
import React from 'react';
import { Dimensions } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_RULES, legalActions, viewToState, type Action, type RuleSet } from '@mjm/engine';
import { TableScreen } from '../screens/TableScreen';
import { createLocalSession, type Session } from '../game/session';
import type { AppState } from '../app-state';
import { FakeProviders } from './providers';

/** A 15 s turn and no time bank: a turn's clock is simple to follow. */
export const TEST_RULES: RuleSet = { ...DEFAULT_RULES, turnSeconds: 15, timeBankSeconds: 0 };

/** It is my turn to discard. */
export const myDiscardTurn = (a: Action[]) => a.some((x) => x.type === 'discard');

export function botTable(seed: number) {
  const realWindow = Dimensions.get('window');
  const started: Session[] = [];
  let state = seed;
  let current: Session | null = null;

  beforeEach(() => {
    jest.useFakeTimers({ now: Date.UTC(2026, 11, 2, 9) });
    state = seed;
    // xorshift32, a byte at a time.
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
    for (const s of started.splice(0)) s.close();
    current = null;
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
    Dimensions.set({ window: realWindow, screen: realWindow });
  });

  const client = () => {
    if (!current) throw new Error('botTable: no table started');
    return current.client;
  };
  const mySeat = () => client().state.seat ?? 0;
  /** What the rules let me do now, from the view I hold (what the screen offers). */
  const myActions = (): Action[] => {
    const view = client().state.view;
    return view && view.phase !== 'ended' ? legalActions(viewToState(view), mySeat()) : [];
  };
  const wait = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  };

  return {
    /** Starts the random sequence again from `next`: a different deal (and match) from the file's own. */
    reseed(next: number) {
      state = next;
    },
    /** A new offline table, with the deal under way. */
    start(rules: RuleSet = TEST_RULES): Session {
      const s = createLocalSession('Mei', 'panda', rules);
      s.host!.start();
      started.push(s);
      current = s;
      return s;
    },
    get session(): Session {
      if (!current) throw new Error('botTable: no table started');
      return current;
    },
    /**
     * The table screen on `session` (the one started last when not given), in a window of `width` x `height` (a
     * portrait phone by default), once the hand is dealt.
     */
    async render(opts: { session?: Session; app?: Partial<AppState>; width?: number; height?: number } = {}) {
      const session = opts.session ?? current;
      if (!session) throw new Error('botTable: no table started');
      const dims = { width: opts.width ?? 390, height: opts.height ?? 844, scale: 2, fontScale: 1 };
      Dimensions.set({ window: dims, screen: dims });
      const calls = { setSession: jest.fn(), reset: jest.fn(), setActiveSession: jest.fn() };
      await render(
        <FakeProviders app={{ session, ...calls, screen: { name: 'table' }, ...opts.app }}>
          <TableScreen />
        </FakeProviders>,
      );
      for (let i = 0; i < 40 && !session.client.state.view; i++) await wait(250);
      return calls;
    },
    client,
    mySeat,
    myActions,
    wait,
    /**
     * Lets the table play until `want` holds. On each of my turns that is not the one wanted, discards the first tile of
     * my hand (or passes a claim) through the screen, as a quick player would, so my clock never runs out.
     */
    async playUntil(want: (a: Action[]) => boolean, limit = 400): Promise<Action[]> {
      for (let i = 0; i < limit; i++) {
        const a = myActions();
        if (want(a)) return a;
        if (a.some((x) => x.type === 'pass')) await fireEvent.press(screen.getByTestId('claim-pass'));
        else if (myDiscardTurn(a)) {
          const tile = within(screen.getByTestId('hand-discard')).getAllByRole('button')[0];
          await fireEvent.press(tile);
          await fireEvent.press(tile);
        }
        await wait(700);
      }
      throw new Error('the table never reached the wanted moment');
    },
  };
}
