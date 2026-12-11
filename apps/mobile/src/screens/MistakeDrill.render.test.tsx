import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applyAction, chooseAction, gradeKeptView, kindOf, matchSnapshot, newGame, nextHand, reviewHand, seatViewsAt, viewFor, type Action, type GameState, type TableView, type TileId } from '@mjm/engine';
import { MistakeDrillScreen } from './MistakeDrillScreen';
import { LearnScreen } from './LearnScreen';
import { FakeProviders } from '../test/providers';
import { DEFAULT_PROGRESS, storage, todayKey, type Progress } from '../storage';
import { addFromReview, type KeptCandidate, type KeptMistake } from '../logic/keptMistakes';
import { shiftDateKey } from '../logic/dates';
import { tileName } from '../logic/puzzle';
import { setLocalePreference } from '../i18n';
import { colors } from '../theme';
import { timeBound } from '../../../../packages/engine/test/helpers/timing';

// Several tests render a screen two or three times over (once a language), and Learn is a long screen.
jest.setTimeout(60_000);

const SEAT = 0;
const KEY = 'mjm.keptMistakes';
const today = todayKey();

/** Keepable discard-turn moves from hands a Beginner in seat 0 played against Club bots, on pinned seeds. */
function played(hands: number): KeptCandidate[] {
  const out: KeptCandidate[] = [];
  let match = 0;
  let start = newGame(`drill-app-${match}`);
  for (let h = 0; h < hands; h++) {
    let s: GameState = start;
    for (let step = 0; step < 600 && s.phase !== 'ended'; step++) {
      for (let seat = 0; seat < 4; seat++) {
        const a = chooseAction(s, seat, { skill: seat === SEAT ? 'beginner' : 'club', seed: `d${seat}` });
        if (!a) continue;
        s = applyAction(s, seat, a);
        break;
      }
    }
    const snap = matchSnapshot(start);
    const moves = reviewHand(snap, start.seed, start.rules, s.actionLog, SEAT).moves.filter((m) => m.phase === 'discard' && (m.grade === 'mistake' || m.grade === 'blunder') && m.actual.type === 'discard');
    const views = new Map(seatViewsAt(snap, start.seed, start.rules, s.actionLog, SEAT, moves.map((m) => m.n)).map((p) => [p.n, p.view]));
    for (const move of moves) out.push({ move, view: views.get(move.n)! });
    if (out.some((c) => c.move.reasonKey.startsWith('review.discard.worseShanten'))) break;
    start = s.matchOver ? newGame(`drill-app-${++match}`) : nextHand(s);
  }
  return out;
}

/** A kept entry made the way the hand review keeps one, with its own id. */
function keep(c: KeptCandidate, id: string, rightOn: string[] = []): KeptMistake {
  const [k] = addFromReview([], { matchId: id, hand: 0, seat: SEAT, keptOn: today }, [c]);
  if (!k) throw new Error('not keepable');
  return { ...k, rightOn };
}

const worse = played(30).find((c) => c.move.reasonKey.startsWith('review.discard.worseShanten'))!;

/**
 * Seat 0's dealer turn of a fresh deal with a complete hand (1m to 5m three of each, a pair of 6m), the player having
 * thrown a tile instead of declaring the self-drawn win, as the review graded it then.
 */
function missedWin(): KeptCandidate {
  const set = (kind: number, n: number) => [0, 1, 2, 3].slice(0, n).map((i) => kind * 4 + i);
  const hand: TileId[] = [...set(0, 3), ...set(1, 3), ...set(2, 3), ...set(3, 3), ...set(4, 3), ...set(5, 2)];
  const s = newGame('drill-missed-win');
  const players = s.players.map((p, i) => (i === SEAT ? { ...p, hand, melds: [], discards: [] } : { ...p, discards: [] }));
  const view: TableView = viewFor({ ...s, dealerSeat: SEAT, turn: SEAT, phase: 'discard', lastDrawn: hand.at(-1), players }, SEAT);
  const actual: Action = { type: 'discard', tile: hand[0] };
  const move = gradeKeptView(view, actual)!;
  return { move: { ...move, n: 7 }, view };
}

async function seed(list: KeptMistake[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
}

async function open(progress: Progress = DEFAULT_PROGRESS) {
  const setProgress = jest.fn();
  await render(
    <FakeProviders app={{ setProgress, progress, screen: { name: 'mistakes' } }}>
      <MistakeDrillScreen />
    </FakeProviders>,
  );
  // The list is read: the table, or the empty state.
  await waitFor(() => expect(screen.queryByTestId('turn-table') ?? screen.queryByTestId('mistake-none') ?? screen.queryByTestId('mistake-coach-changed')).toBeOnTheScreen(), LOAD);
  return { setProgress };
}

/** The hand tile named after `kind` (the tile just drawn is named so). */
function handTile(tile: TileId, locale = 'en') {
  const name = tileName(kindOf(tile), locale);
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return within(screen.getByTestId('turn-hand')).getAllByRole('button', { name: new RegExp(`^${esc}(, just drawn|，剛摸到的)?$`) })[0];
}

/** Switch the app's language while an earlier render is still mounted. */
const zh = () => act(async () => setLocalePreference('zh-TW'));
const en = () => act(async () => setLocalePreference('en'));
const LOAD = { timeout: 5000 };

const stored = async () => storage.loadKeptMistakes(today);

beforeEach(async () => {
  await AsyncStorage.clear();
});
afterEach(() => {
  setLocalePreference('en');
});

describe('your mistakes: the drill', () => {
  it('a hand that made the coach play worse: the coach’s tile is right, the old tile is still a mistake, with the review’s reason', async () => {
    expect(worse).toBeDefined();
    const k = keep(worse, 'm-worse');
    const best = worse.move.best as Extract<Action, { type: 'discard' }>;
    const actual = worse.move.actual as Extract<Action, { type: 'discard' }>;

    // The original tile, in English: graded a mistake, the engine's reason in English tile names.
    await seed([k]);
    await open();
    expect(screen.getByText('Your own turn, from a hand you played. What do you do?')).toBeOnTheScreen();
    // The position's number sits beside the question, not in the header (where it cut the title short at 320 pt).
    expect(screen.getByTestId('mistake-position')).toHaveTextContent('1 of 1');
    await fireEvent.press(handTile(actual.tile));
    const answer = screen.getByTestId('mistake-answer');
    expect(within(answer).getByText('Not this time.')).toBeOnTheScreen();
    expect(within(answer).getByText(/^(Mistake \?|Blunder \?\?)$/)).toBeOnTheScreen();
    const reason = within(answer).getByTestId('mistake-reason');
    expect(reason).toHaveTextContent(new RegExp(`^${tileName(kindOf(actual.tile), 'en')} leaves you \\d+ from ready; ${tileName(kindOf(best.tile), 'en')} would leave you \\d+\\.$`));
    expect(within(answer).getByText(`The coach’s move: Discard ${tileName(kindOf(best.tile), 'en')}.`)).toBeOnTheScreen();
    expect(within(answer).getByText(`What you played in that hand: Discard ${tileName(kindOf(actual.tile), 'en')}.`)).toBeOnTheScreen();
    expect(within(answer).getByText('It stays on your list.')).toBeOnTheScreen();
    expect((await stored()).map((e) => e.rightOn)).toEqual([[]]);

    // The same in Chinese.
    await zh();
    await seed([k]);
    await open();
    await fireEvent.press(handTile(actual.tile, 'zh-TW'));
    const zhAnswer = screen.getByTestId('mistake-answer');
    expect(within(zhAnswer).getByText('這次還不對。')).toBeOnTheScreen();
    expect(within(zhAnswer).getByText(/^(失誤 \?|大失誤 \?\?)$/)).toBeOnTheScreen();
    expect(within(zhAnswer).getByTestId('mistake-reason')).toHaveTextContent(new RegExp(`^打 ${tileName(kindOf(actual.tile), 'zh-TW')} 之後差 \\d+ 張聽牌；打 ${tileName(kindOf(best.tile), 'zh-TW')} 則差 \\d+ 張。$`));
    expect(within(zhAnswer).getByText(`你當時的打法：打 ${tileName(kindOf(actual.tile), 'zh-TW')}。`)).toBeOnTheScreen();

    // The coach's tile, in both languages: right, recorded for today, the tile marked.
    await en();
    await seed([k]);
    await open();
    await fireEvent.press(handTile(best.tile));
    expect(within(screen.getByTestId('mistake-answer')).getByText('Right.')).toBeOnTheScreen();
    expect(screen.getByText('Best')).toBeOnTheScreen();
    expect(screen.getByText('Counted for today. Get it right on one more day and it leaves your list.')).toBeOnTheScreen();
    await waitFor(async () => expect((await stored()).map((e) => e.rightOn)).toEqual([[today]]));
    await zh();
    await seed([k]);
    await open();
    await fireEvent.press(handTile(best.tile, 'zh-TW'));
    expect(within(screen.getByTestId('mistake-answer')).getByText('答對了。')).toBeOnTheScreen();
    expect(screen.getByText('最佳')).toBeOnTheScreen();
  });

  it('a self-drawn win thrown away: pressing 自摸 is right', async () => {
    const c = missedWin();
    expect(c.move.grade).toBe('blunder');
    expect(c.move.reasonKey).toBe('review.discard.missedWin');
    await seed([keep(c, 'm-win')]);
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Self-drawn win (zimo)' }));
    const answer = screen.getByTestId('mistake-answer');
    expect(within(answer).getByText('Right.')).toBeOnTheScreen();
    expect(within(answer).getByText("The coach’s move: Win.")).toBeOnTheScreen();
    expect(screen.getByTestId('turn-option-hu')).toHaveStyle({ borderColor: colors.cta });
  });

  it('a move the coach now accepts: it says so plainly and takes the entry off the list', async () => {
    // Kept as a mistake, but the move kept is the one the coach plays now.
    const k = { ...keep(worse, 'm-changed'), actual: worse.move.best! };
    expect(['best', 'good', 'choice']).toContain(gradeKeptView(k.view, k.actual)!.grade);
    await seed([k, keep(worse, 'm-next')]);
    await open();
    expect(screen.getByText('The coach has been updated since this hand, and it now accepts your move. This one is removed from your list.')).toBeOnTheScreen();
    expect(screen.queryByTestId('turn-table')).toBeNull();
    await waitFor(async () => expect((await stored()).map((e) => e.id)).toEqual(['m-next:0:' + worse.move.n]));
    // Next moves on to the following position.
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('turn-table')).toBeOnTheScreen();
    expect(screen.getByText('2 of 2')).toBeOnTheScreen();

    await zh();
    await seed([k]);
    await open();
    expect(screen.getByText('教練在這手牌之後更新過，現在接受你當時的打法。這一題已經從清單移除。')).toBeOnTheScreen();
  });

  it('a coach whose choice has changed since the hand names both moves above the answer', async () => {
    const best = worse.move.best as Extract<Action, { type: 'discard' }>;
    const actual = worse.move.actual as Extract<Action, { type: 'discard' }>;
    const other = worse.view.players[SEAT].hand!.find((x) => kindOf(x) !== kindOf(best.tile) && kindOf(x) !== kindOf(actual.tile))!;
    const k: KeptMistake = { ...keep(worse, 'm-then'), firstBest: { type: 'discard', tile: other } };
    await seed([k]);
    await open();
    await fireEvent.press(handTile(actual.tile));
    const now = screen.getByTestId('mistake-coach-now');
    expect(now).toHaveTextContent(`The coach’s move here has changed since you played this hand. Now: Discard ${tileName(kindOf(best.tile), 'en')}. Then: Discard ${tileName(kindOf(other), 'en')}.`);
    // Above the verdict.
    const answer = screen.getByTestId('mistake-answer');
    expect(within(answer).getAllByText(/./)[0]).toHaveTextContent(/^The coach’s move here has changed/);

    await zh();
    await seed([k]);
    await open();
    await fireEvent.press(handTile(actual.tile, 'zh-TW'));
    expect(screen.getByTestId('mistake-coach-now')).toHaveTextContent(`你打這手牌之後，教練在這裡的打法改了。現在：打 ${tileName(kindOf(best.tile), 'zh-TW')}。當時：打 ${tileName(kindOf(other), 'zh-TW')}。`);

    // The same choice as then says nothing.
    await en();
    await seed([keep(worse, 'm-same')]);
    await open();
    await fireEvent.press(handTile(actual.tile));
    expect(screen.queryByTestId('mistake-coach-now')).toBeNull();
  });

  it('a stored entry whose coach\'s move then is damaged is not asked, and the screen stays up', async () => {
    const k = keep(worse, 'm-bad');
    await seed([
      { ...k, firstBest: { type: 'discard' } as unknown as Action },
      { ...k, id: 'm-bad2:0:1', firstBest: { type: 'zz' } as unknown as Action },
    ]);
    await open();
    expect(screen.getByTestId('mistake-none')).toHaveTextContent('Nothing to practise yet.', { exact: false });
    expect(screen.queryByTestId('turn-table')).toBeNull();
  });

  it('answers never touch the puzzle rating', async () => {
    const best = worse.move.best as Extract<Action, { type: 'discard' }>;
    await seed([keep(worse, 'm-a'), keep(worse, 'm-b')]);
    const { setProgress } = await open();
    await fireEvent.press(handTile(best.tile));
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    await fireEvent.press(handTile((worse.move.actual as Extract<Action, { type: 'discard' }>).tile));
    expect(setProgress).not.toHaveBeenCalled();
  });

  it('a position answered right today is not asked again today', async () => {
    await seed([keep(worse, 'm-today', [today])]);
    await open();
    expect(screen.queryByTestId('turn-table')).toBeNull();
    expect(screen.getByText('Nothing more to practise today. A position you answered right today comes back on another day.')).toBeOnTheScreen();
  });

  it('right on two different days: the entry leaves the list', async () => {
    const best = worse.move.best as Extract<Action, { type: 'discard' }>;
    await seed([keep(worse, 'm-two', [shiftDateKey(today, -1)])]);
    await open();
    await fireEvent.press(handTile(best.tile));
    expect(screen.getByText('Right on two different days: this one is removed from your list.')).toBeOnTheScreen();
    await waitFor(async () => expect(await stored()).toEqual([]));
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/^Nothing to practise yet\./)).toBeOnTheScreen();
  });

  it('a failed save leaves the screen usable', async () => {
    const best = worse.move.best as Extract<Action, { type: 'discard' }>;
    await seed([keep(worse, 'm-f1'), keep(worse, 'm-f2')]);
    // The mock store's setItem is itself a mock: it is swapped for one that refuses the kept list, then put back.
    const setItem = AsyncStorage.setItem;
    const write = jest.fn((key: string, value: string) => (key === KEY ? Promise.reject(new Error('disk full')) : setItem(key, value)));
    AsyncStorage.setItem = write;
    try {
      await open();
      await fireEvent.press(handTile(best.tile));
      await waitFor(() => expect(write).toHaveBeenCalledWith(KEY, expect.any(String)));
      expect(within(screen.getByTestId('mistake-answer')).getByText('Right.')).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByText('2 of 2')).toBeOnTheScreen();
      await fireEvent.press(handTile(best.tile));
      expect(within(screen.getByTestId('mistake-answer')).getByText('Right.')).toBeOnTheScreen();
    } finally {
      AsyncStorage.setItem = setItem;
    }
    // The phone's list is as it was.
    expect((await stored()).map((e) => e.rightOn)).toEqual([[], []]);
  });

  it('nothing kept: an empty state that promises nothing, and the footnote', async () => {
    await open();
    expect(screen.getByText('Nothing to practise yet. When you open a hand review, any move it grades a mistake or a blunder on your own turn is kept here.')).toBeOnTheScreen();
    expect(screen.getByText('These positions are kept on this phone only, up to 50, and are not saved to your account. Each answer is checked by the current coach. Answers here do not change your puzzle rating.')).toBeOnTheScreen();
    await zh();
    await open();
    expect(screen.getByText('目前沒有要練的。打開覆盤時，你自己出牌被評為失誤或大失誤的打法，會存到這裡。')).toBeOnTheScreen();
    expect(screen.getByText('這些題目只存在這支手機上，最多 50 題，不會存到你的帳號。每次作答都由目前的教練判斷。這裡的答題不會影響你的謎題積分。')).toBeOnTheScreen();
  });

  it('grades one answer well inside 50 ms', () => {
    const best = worse.move.best!;
    gradeKeptView(worse.view, best);
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      gradeKeptView(worse.view, i % 2 ? best : worse.move.actual);
      times.push(performance.now() - t0);
    }
    const worst = Math.max(...times);
    if (process.env.REPORT_TIMES) console.log(`one answer graded in ${times.map((x) => x.toFixed(1)).join(', ')} ms`);
    expect(worst).toBeLessThan(timeBound(50));
  });
});

describe('your mistakes on Learn', () => {
  async function learn(progress: Progress = DEFAULT_PROGRESS) {
    const go = jest.fn();
    await render(
      <FakeProviders app={{ go, progress, screen: { name: 'learn' } }}>
        <LearnScreen />
      </FakeProviders>,
    );
    return { go };
  }

  it('is hidden until a review has been opened on this phone and nothing is kept', async () => {
    await learn();
    await waitFor(() => expect(screen.getByTestId('learn-welcome')).toBeOnTheScreen());
    // Let the list's read settle before looking for the card.
    await waitFor(async () => expect(await stored()).toEqual([]));
    expect(screen.queryByText('Your mistakes')).toBeNull();
  });

  it('once a review was opened, shows how many are due and opens the drill', async () => {
    const { go } = await learn({ ...DEFAULT_PROGRESS, reviewedHands: ['m:1'] });
    expect(await screen.findByText('Nothing due today', {}, LOAD)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Practise: Your mistakes' }));
    expect(go).toHaveBeenCalledWith({ name: 'mistakes' });
  });

  it('with entries kept, counts those due today in both languages', async () => {
    await seed([keep(worse, 'm-1'), keep(worse, 'm-2'), keep(worse, 'm-3', [today])]);
    await learn();
    expect(await screen.findByText('2 to practise today', {}, LOAD)).toBeOnTheScreen();
    await zh();
    await learn();
    expect(await screen.findByText('今天有 2 題要練', {}, LOAD)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '練習：你的失誤' })).toBeOnTheScreen();
  });
});
