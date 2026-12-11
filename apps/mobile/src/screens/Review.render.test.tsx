import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_RULES, legalActions, reviewHand, viewToState } from '@mjm/engine';
import { ReviewScreen } from './ReviewScreen';
import { createLocalSession, type Session } from '../game/session';
import { FakeProviders, sessionClient } from '../test/providers';
import { DEFAULT_PROGRESS, storage, todayKey, type Progress } from '../storage';
import { keepable, keptId } from '../logic/keptMistakes';
import { canUse, consume, EMPTY_WALLET, type Wallet } from '../monetisation/wallet';
import type { AppState } from '../app-state';

/**
 * The review of a hand that was really played: an offline table with three bots on fake timers, the player taking the
 * first legal move each turn, from a fixed random sequence (as packages/net/test/support.ts seededDeals) so every run
 * reviews the same hand.
 */
let session: Session | null = null;
beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers({ now: Date.UTC(2026, 10, 17, 9) });
  let state = 20261118;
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
  session?.close();
  session = null;
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});
jest.setTimeout(60_000);

/** Play one hand to its end. */
async function playedHand(): Promise<Session> {
  const s = createLocalSession('Mei', 'panda', DEFAULT_RULES);
  session = s;
  s.host!.start();
  for (let i = 0; i < 3000 && !s.client.state.lastResult; i++) {
    const view = s.client.state.view;
    if (view && view.phase !== 'ended') {
      const a = legalActions(viewToState(view), s.client.state.seat ?? 0);
      const move = a.find((x) => x.type === 'pass') ?? a.find((x) => x.type === 'discard');
      if (move) s.client.act(move);
    }
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
  }
  expect(s.client.state.lastAudit).toBeTruthy();
  return s;
}

async function renderReview(app: Partial<AppState>, opts: { signedIn?: boolean } = {}) {
  const calls = { back: jest.fn(), go: jest.fn(), setWallet: jest.fn<(w: Wallet) => void>(), setProgress: jest.fn<(p: Progress | ((p: Progress) => Progress)) => void>() };
  const auth = opts.signedIn ? { status: 'guest' as const, client: sessionClient('u-1'), user: { id: 'u-1' } as never } : {};
  const shown = await render(
    <FakeProviders app={{ ...calls, screen: { name: 'review' }, ...app }} auth={auth}>
      <ReviewScreen />
    </FakeProviders>,
  );
  return { ...calls, unmount: shown.unmount };
}

/** The game server's review meter as this screen sees it (`POST /api/reviews`): its answer, none at all, or one never given. */
function serveReviews(answer: { status: number; body: unknown } | 'down' | 'pending') {
  const asked: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    if (!String(input).endsWith('/api/reviews')) return Promise.resolve(new Response('{}', { status: 404 }));
    asked.push(JSON.parse(String(init?.body ?? '{}')).hand);
    if (answer === 'down') return Promise.reject(new TypeError('Network request failed'));
    if (answer === 'pending') return new Promise<Response>(() => undefined);
    return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
  });
  return asked;
}
const progressAfter = (setProgress: jest.Mock<(p: Progress | ((p: Progress) => Progress)) => void>, from: Progress) =>
  setProgress.mock.calls.reduce<Progress>((p, [f]) => (typeof f === 'function' ? f(p) : f), from);

describe('the hand review', () => {
  it('grades each of my decisions, keeps the hand as reviewed and spends the free review', async () => {
    const s = await playedHand();
    const calls = await renderReview({ session: s });
    expect(screen.getByText('Hand review')).toBeOnTheScreen();
    expect(screen.getByText(/^accuracy over \d+ decisions$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Best \d+$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Blunder \?\? \d+$/)).toBeOnTheScreen();
    expect(calls.setWallet).toHaveBeenCalledTimes(1);
    const audit = s.client.state.lastAudit!;
    const after = progressAfter(calls.setProgress, DEFAULT_PROGRESS);
    expect(after.reviewedHands).toEqual([`${audit.matchId}:${audit.handNumber}`]);
    expect(after.reviewAccuracies).toHaveLength(1);
  });

  it('opens a hand already reviewed again for free, even once the day’s review is used', async () => {
    const s = await playedHand();
    const audit = s.client.state.lastAudit!;
    const used = consume(EMPTY_WALLET, 'reviews');
    expect(canUse(used, 'reviews').ok).toBe(false);
    const calls = await renderReview({ session: s, wallet: used, progress: { ...DEFAULT_PROGRESS, reviewedHands: [`${audit.matchId}:${audit.handNumber}`] } });
    expect(screen.getByText(/^accuracy over \d+ decisions$/)).toBeOnTheScreen();
    expect(calls.setWallet).not.toHaveBeenCalled();
  });

  it('once the day’s review is used, offers The Four Winds Club for a new hand', async () => {
    const s = await playedHand();
    const calls = await renderReview({ session: s, wallet: consume(EMPTY_WALLET, 'reviews') });
    expect(screen.getByText('Daily review used')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'See plans' }));
    expect(calls.go).toHaveBeenCalledWith({ name: 'shop', focus: 'fourwinds' });
    expect(calls.setWallet).not.toHaveBeenCalled();
  });

  it('signed in, asks the server before opening a new hand, and follows its count on this phone', async () => {
    const s = await playedHand();
    const audit = s.client.state.lastAudit!;
    const asked = serveReviews({ status: 200, body: { counted: true, unlimited: false, used: 1, limit: 1, resetsAt: '2026-11-18T00:00:00.000Z' } });
    const calls = await renderReview({ session: s }, { signedIn: true });
    expect(await screen.findByText(/^accuracy over \d+ decisions$/)).toBeOnTheScreen();
    expect(asked).toEqual([`${audit.matchId}:${audit.handNumber}`]);
    // The phone's own count follows the server's: today's free review is gone here too.
    const followed = calls.setWallet.mock.calls.at(-1)![0];
    expect(canUse(followed, 'reviews').ok).toBe(false);
  });

  it('signed in, a phone whose storage was cleared still finds the day’s review used: the server’s count decides', async () => {
    const s = await playedHand();
    serveReviews({ status: 403, body: { error: 'review_daily_limit', message: 'used', used: 1, limit: 1, resetsAt: '2026-11-18T00:00:00.000Z' } });
    // A fresh wallet: nothing counted on this phone.
    const calls = await renderReview({ session: s, wallet: EMPTY_WALLET }, { signedIn: true });
    expect(await screen.findByText('Daily review used')).toBeOnTheScreen();
    expect(screen.getByText(/counted by your account on every phone you sign in to/)).toBeOnTheScreen();
    // 09:00 UTC on 17 November: the next free review comes at the next midnight UTC, in this phone's time.
    expect(screen.getByText(/^Your next free review comes (today|tomorrow) at \d\d:\d\d, your time\.$/)).toBeOnTheScreen();
    expect(screen.queryByText(/^accuracy over/)).toBeNull();
    expect(canUse(calls.setWallet.mock.calls.at(-1)![0], 'reviews').ok).toBe(false);
  });

  it('signed in but the server cannot be reached: this phone counts the free review, as offline', async () => {
    const s = await playedHand();
    serveReviews('down');
    const calls = await renderReview({ session: s }, { signedIn: true });
    expect(await screen.findByText(/^accuracy over \d+ decisions$/, {}, { timeout: 15_000 })).toBeOnTheScreen();
    expect(canUse(calls.setWallet.mock.calls.at(-1)![0], 'reviews').ok).toBe(false);
  });

  it('says there is nothing to review before a hand is finished, and spends nothing', async () => {
    const calls = await renderReview({ session: null });
    expect(screen.getByText('Nothing to review yet. Finish a hand first.')).toBeOnTheScreen();
    expect(calls.setProgress).not.toHaveBeenCalled();
  });
});

describe('the hand review keeps my mistakes', () => {
  /** The ids of the hand's moves the review keeps: the player's own discard-turn mistakes and blunders. */
  function keepableIds(s: Session): string[] {
    const audit = s.client.state.lastAudit!;
    const review = reviewHand(s.client.handSnapshot()!, audit.seed, s.client.state.rules!, audit.log, s.client.state.seat ?? 0);
    return review.moves.filter(keepable).map((m) => keptId(audit.matchId, audit.handNumber, m.n));
  }
  /** The kept list once every write the screen started has finished. */
  async function keptAfterWrites() {
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    return storage.loadKeptMistakes(todayKey());
  }

  it('a reviewed hand with a mistake keeps it, dated today, with its move number', async () => {
    const s = await playedHand();
    const ids = keepableIds(s);
    expect(ids.length).toBeGreaterThan(0);
    await renderReview({ session: s });
    expect(screen.getByText(/^accuracy over \d+ decisions$/)).toBeOnTheScreen();
    await waitFor(async () => expect((await storage.loadKeptMistakes(todayKey())).map((k) => k.id)).toEqual(ids));
    const kept = await storage.loadKeptMistakes(todayKey());
    expect(kept.every((k) => k.keptOn === todayKey() && k.seat === (s.client.state.seat ?? 0) && k.view.viewerSeat === k.seat)).toBe(true);
  });

  it('opening the same review twice keeps each move once', async () => {
    const s = await playedHand();
    const ids = keepableIds(s);
    const audit = s.client.state.lastAudit!;
    const first = await renderReview({ session: s });
    await waitFor(async () => expect(await storage.loadKeptMistakes(todayKey())).toHaveLength(ids.length));
    await first.unmount();
    await renderReview({ session: s, progress: { ...DEFAULT_PROGRESS, reviewedHands: [`${audit.matchId}:${audit.handNumber}`] } });
    expect(screen.getByText(/^accuracy over \d+ decisions$/)).toBeOnTheScreen();
    expect((await keptAfterWrites()).map((k) => k.id)).toEqual(ids);
  });

  it('a hand whose review has not opened keeps nothing: signed in, while the server has not yet allowed it', async () => {
    const s = await playedHand();
    expect(keepableIds(s).length).toBeGreaterThan(0);
    serveReviews('pending');
    await renderReview({ session: s }, { signedIn: true });
    expect(screen.getByTestId('review-checking')).toBeOnTheScreen();
    expect(screen.queryByText(/^accuracy over/)).toBeNull();
    expect(await keptAfterWrites()).toEqual([]);
  });

  it('a hand the server refuses (the day’s review used on another phone) keeps nothing', async () => {
    const s = await playedHand();
    expect(keepableIds(s).length).toBeGreaterThan(0);
    // The server's answer, not the phone's count, refuses it: a fresh wallet, nothing counted on this phone.
    const asked = serveReviews({ status: 403, body: { error: 'review_daily_limit', message: 'used', used: 1, limit: 1, resetsAt: '2026-11-18T00:00:00.000Z' } });
    await renderReview({ session: s, wallet: EMPTY_WALLET }, { signedIn: true });
    expect(await screen.findByText('Daily review used')).toBeOnTheScreen();
    expect(asked).toHaveLength(1);
    expect(screen.queryByText(/^accuracy over/)).toBeNull();
    expect(await keptAfterWrites()).toEqual([]);
  });

  it('once the day’s review is used, a new hand keeps nothing', async () => {
    const s = await playedHand();
    expect(keepableIds(s).length).toBeGreaterThan(0);
    await renderReview({ session: s, wallet: consume(EMPTY_WALLET, 'reviews') });
    expect(screen.getByText('Daily review used')).toBeOnTheScreen();
    expect(await keptAfterWrites()).toEqual([]);
  });

  it('a failed write leaves the review as it is', async () => {
    const s = await playedHand();
    const setItem = AsyncStorage.setItem;
    const write = jest.spyOn(AsyncStorage, 'setItem').mockImplementation((key, value) => (key === 'mjm.keptMistakes' ? Promise.reject(new Error('disk full')) : setItem(key, value)));
    await renderReview({ session: s });
    expect(screen.getByText(/^accuracy over \d+ decisions$/)).toBeOnTheScreen();
    await waitFor(() => expect(write).toHaveBeenCalledWith('mjm.keptMistakes', expect.any(String)));
    expect(await keptAfterWrites()).toEqual([]);
    expect(screen.getByText('Hand review')).toBeOnTheScreen();
  });
});
