import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { Dimensions, Platform, Text } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { HandResult, TableView, WinRecord } from '@mjm/engine';
import { AUDIT_CAVEATS, type ClientState } from '@mjm/net';
import { MatchOverSheet, ResultSheet } from './ResultSheet';
import { setLocalePreference } from '../../i18n';
import { colors } from '../../theme';

const item = (key: string, nameZh: string, nameEn: string, tai: number) => ({ key, nameZh, nameEn, tai });
const SEATS = ['Mei', 'Ah Hua', 'Old Wang', 'Lin'].map((name, seat) => ({ seat, name }));

/** Mei (seat 0) self-draws all pongs with a half flush; the table's rules may cap a hand's 台. */
function win(score: { tai: number; taiUncapped: number; items: ReturnType<typeof item>[] }): WinRecord {
  return {
    seat: 0,
    winningTile: 4,
    selfDrawn: true,
    score: { ...score, decomposition: null, concealedSetTypes: [] },
    payments: [],
    hand: [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18, 20, 21],
    melds: [],
    flowers: [],
  } as WinRecord;
}

async function renderResult(result: HandResult) {
  const state = { seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: false } as unknown as ClientState;
  const view = { scores: [120, -40, -40, -40] } as unknown as TableView;
  await render(<ResultSheet result={result} view={view} state={state} mySeat={0} onNext={() => {}} onLeave={() => {}} onReview={() => {}} onFairness={() => {}} />);
}

const BIG = [item('all_pongs', '碰碰胡', 'All Pongs', 4), item('half_flush', '混一色', 'Half Flush', 4), item('self_drawn', '自摸', 'Self-drawn', 1), item('concealed', '門清', 'Concealed', 1), item('three_concealed', '三暗刻', 'Three Concealed Pongs', 2)];

describe('the result sheet’s audit pill', () => {
  const realOS = Platform.OS;
  const onPlatform = (os: typeof Platform.OS) => Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
  afterEach(() => {
    onPlatform(realOS);
  });
  const draw = { type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: true } as unknown as HandResult;

  it('takes a 44 px press on the web, where hitSlop does nothing: the 27 px pill padded 9 px above and below', async () => {
    onPlatform('web');
    await renderResult(draw);
    expect(screen.getByTestId('audit-status')).toHaveStyle({ paddingVertical: 9, marginVertical: -9, minHeight: 44 });
  });

  it('and the 20 px pill of the two-column sheet on a short landscape phone: by padding on the web, by hitSlop on a phone', async () => {
    const real = Dimensions.get('window');
    const dims = { width: 568, height: 320, scale: 2, fontScale: 1 };
    Dimensions.set({ window: dims, screen: dims });
    try {
      onPlatform('web');
      await renderResult(draw);
      expect(screen.getByTestId('audit-status')).toHaveStyle({ paddingVertical: 12, marginVertical: -12, minHeight: 44 });
      onPlatform('ios');
      await renderResult(draw);
      expect(20 + 2 * (screen.getByTestId('audit-status').props.hitSlop as number)).toBeGreaterThanOrEqual(44);
    } finally {
      Dimensions.set({ window: real, screen: real });
    }
  });
});

describe('the result sheet’s buttons on a 320 pt phone', () => {
  it('say "Review", which fits half the row, and still read "Review my hand" to a screen reader', async () => {
    const real = Dimensions.get('window');
    const dims = { width: 320, height: 568, scale: 2, fontScale: 1 };
    Dimensions.set({ window: dims, screen: dims });
    try {
      await renderResult({ type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: true } as unknown as HandResult);
      const review = screen.getByRole('button', { name: 'Review my hand' });
      expect(within(review).getAllByText('Review').length).toBeGreaterThan(0);
      expect(within(review).queryAllByText('Review my hand')).toHaveLength(0);
    } finally {
      Dimensions.set({ window: real, screen: real });
    }
  });
});

describe('the result sheet after a win', () => {
  it('names the winner and lists each 台 with its count', async () => {
    await renderResult({ type: 'win', wins: [win({ tai: 12, taiUncapped: 12, items: BIG })], scoreDelta: [120, -40, -40, -40], dealerContinues: false });
    expect(screen.getByText('Mei wins (胡牌)')).toBeOnTheScreen();
    expect(screen.getByText('Self-drawn (自摸)')).toBeOnTheScreen();
    expect(screen.getByText(/碰碰胡/)).toHaveTextContent('碰碰胡 All Pongs');
    expect(screen.getByText(/三暗刻/)).toHaveTextContent('三暗刻 Three Concealed Pongs');
    expect(screen.getAllByText('4 tai')).toHaveLength(2);
    expect(screen.getByLabelText('12 tai')).toBeOnTheScreen();
    // Under the cap: no cap note.
    expect(screen.queryByText(/Capped/)).toBeNull();
  });

  it("says why the total is lower than the items when the rules' cap applied", async () => {
    await renderResult({ type: 'win', wins: [win({ tai: 8, taiUncapped: 12, items: BIG })], scoreDelta: [80, -40, -40, 0], dealerContinues: false });
    const note = "Capped (封頂): this hand counts 12 台, and this table's rules cap a hand at 8.";
    expect(screen.getByText(note)).toBeOnTheScreen();
    // A screen reader hears the cap with the total.
    expect(screen.getByLabelText(`8 tai. ${note}`)).toBeOnTheScreen();
  });

  it("keeps the dealer's 台 outside the cap, and says so", async () => {
    const items = [...BIG, item('dealer', '莊家', 'Dealer', 1), item('dealer_streak', '連莊', 'Dealer streak', 2)];
    await renderResult({ type: 'win', wins: [win({ tai: 11, taiUncapped: 15, items })], scoreDelta: [110, -40, -40, -30], dealerContinues: true });
    expect(screen.getByText(/The dealer's 3 台 are added on top: 11 台\./)).toBeOnTheScreen();
  });
});

describe('the result sheet in Chinese', () => {
  afterEach(() => setLocalePreference('auto'));

  it('reads each 台 by its Chinese name alone', async () => {
    setLocalePreference('zh-TW');
    await renderResult({ type: 'win', wins: [win({ tai: 12, taiUncapped: 12, items: BIG })], scoreDelta: [120, -40, -40, -40], dealerContinues: false });
    expect(screen.getByText('碰碰胡')).toHaveTextContent('碰碰胡', { exact: true });
    expect(screen.queryByText(/All Pongs/)).toBeNull();
  });
});

describe('the result sheet after a draw', () => {
  it('says the wall ran out and whether the dealer keeps the deal', async () => {
    await renderResult({ type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: true });
    expect(screen.getByText('流局')).toBeOnTheScreen();
    expect(screen.getByText('Draw')).toBeOnTheScreen();
    expect(screen.getByText('Wall exhausted. Dealer keeps the deal (連莊).')).toBeOnTheScreen();
    expect(screen.queryByText(/wins \(胡牌\)/)).toBeNull();
  });

  it('says when the deal passes on', async () => {
    await renderResult({ type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: false });
    expect(screen.getByText('Wall exhausted. Dealer passes.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Next hand' })).toBeOnTheScreen();
  });
});

describe('the online result sheet', () => {
  it('counts down to the next hand the host deals, and says so in general without a deadline', async () => {
    const result: HandResult = { type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: true };
    const view = { scores: [0, 0, 0, 0] } as unknown as TableView;
    const base = { seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: false };
    const state = { ...base, intermissionDeadline: Date.now() + 9_500 } as unknown as ClientState;
    const { unmount } = await render(<ResultSheet result={result} view={view} state={state} mySeat={0} autoNext onNext={() => {}} onLeave={() => {}} onReview={() => {}} onFairness={() => {}} />);
    expect(screen.getByTestId('result-auto-next')).toHaveTextContent('Next hand in 10 s');
    expect(screen.getByTestId('next-hand-notice')).toHaveTextContent('The next hand starts in 10 seconds.');
    // The visible line ticks every second, so it is not a live region; the hidden notice, said once a hand, is.
    expect(screen.getByTestId('result-auto-next').props.accessibilityLiveRegion).toBeUndefined();
    expect(screen.getByTestId('next-hand-notice').props.accessibilityLiveRegion).toBe('polite');
    await unmount();
    await render(<ResultSheet result={result} view={view} state={{ ...base, intermissionDeadline: null } as unknown as ClientState} mySeat={0} autoNext onNext={() => {}} onLeave={() => {}} onReview={() => {}} onFairness={() => {}} />);
    expect(screen.getByTestId('result-auto-next')).toHaveTextContent('Online, the next hand starts by itself in a few seconds.');
  });
});

describe('the match-over card after a quick match', () => {
  const over = { seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: true, finalScores: [300, -100, -100, -100] } as unknown as ClientState;

  it('scrolls its standings and the way home inside a card no taller than the screen allows', async () => {
    await render(<MatchOverSheet state={over} onLeave={() => {}} />);
    const scrollOf = (el: { type: unknown; parent: unknown; props: Record<string, unknown> } | null) => {
      for (let n = el; n; n = n.parent as typeof n) if (n.type === 'RCTScrollView') return n;
      return null;
    };
    const standings = scrollOf(screen.getByText('Mei') as never);
    expect(standings).not.toBeNull();
    // The way home is in the same scroll view, so a short screen scrolls to it rather than cutting it off.
    expect(scrollOf(screen.getByRole('button', { name: 'Back to home' }) as never)).toBe(standings);
    // The card is capped at a height (matchOverLayout), so a short screen scrolls it rather than cutting it.
    const card = screen.getByTestId('match-over');
    const style = [card.props.style].flat(Infinity).reduce((a: Record<string, unknown>, s) => ({ ...a, ...(s as object) }), {});
    expect(typeof style.maxHeight).toBe('number');
  });

  it('says the rating is being updated, then shows the new rating and its change', async () => {
    const { rerender } = await render(<MatchOverSheet state={over} onLeave={() => {}} rating="pending" />);
    expect(screen.getByTestId('match-rating')).toHaveTextContent('Updating your quick-match rating…');
    await rerender(<MatchOverSheet state={over} onLeave={() => {}} rating={{ rating: 1532, change: 12 }} />);
    expect(screen.getByTestId('match-rating')).toHaveTextContent('Quick-match rating 1532 (+12)');
    await rerender(<MatchOverSheet state={over} onLeave={() => {}} rating={{ rating: 1488, change: -12 }} />);
    expect(screen.getByTestId('match-rating')).toHaveTextContent('Quick-match rating 1488 (-12)');
  });

  it('says beside the final scores why they are not shown as verified: a hand of the match failed its check (red), or the phone could not follow the match (amber); nothing when they are verified', async () => {
    const { rerender } = await render(<MatchOverSheet state={{ ...over, matchEndVerified: true, matchFailed: false }} onLeave={() => {}} />);
    expect(screen.queryByTestId('match-end-unverified')).toBeNull();
    await rerender(<MatchOverSheet state={{ ...over, matchEndVerified: false, matchFailed: true }} onLeave={() => {}} />);
    expect(screen.getByTestId('match-end-unverified')).toHaveTextContent(/^The match is over, but its final scores are not shown as verified: a hand of this match failed its check/);
    expect(screen.getByTestId('match-end-unverified')).toHaveStyle({ color: colors.dangerText });
    await rerender(<MatchOverSheet state={{ ...over, matchEndVerified: false, matchFailed: false }} onLeave={() => {}} />);
    expect(screen.getByTestId('match-end-unverified')).toHaveTextContent(/^The match is over, but your phone could not check the final scores/);
    expect(screen.getByTestId('match-end-unverified')).toHaveStyle({ color: colors.goldDim });
    // The last hand could not check the scores it started from (this phone missed earlier hands): nor can the end be.
    await rerender(<MatchOverSheet state={{ ...over, matchEndVerified: true, matchFailed: false, auditCaveats: [AUDIT_CAVEATS.gap] }} onLeave={() => {}} />);
    expect(screen.getByTestId('match-end-unverified')).toHaveTextContent(/^The match is over, but your phone could not check the final scores/);
  });

  it('says why in Chinese too', async () => {
    setLocalePreference('zh-TW');
    try {
      await render(<MatchOverSheet state={{ ...over, matchEndVerified: false, matchFailed: true }} onLeave={() => {}} />);
      expect(screen.getByTestId('match-end-unverified')).toHaveTextContent(/^比賽已經結束，但最終分數不算核對過：這場比賽有一局沒有通過檢查/);
    } finally {
      setLocalePreference('auto');
    }
  });

  it('shows no rating line at any other table', async () => {
    await render(<MatchOverSheet state={over} onLeave={() => {}} />);
    expect(screen.queryByTestId('match-rating')).toBeNull();
  });

  it('shows the change in Chinese too', async () => {
    setLocalePreference('zh-TW');
    try {
      await render(<MatchOverSheet state={over} onLeave={() => {}} rating={{ rating: 1532, change: 0 }} />);
      expect(screen.getByTestId('match-rating')).toHaveTextContent('快速配對積分 1532（±0）');
    } finally {
      setLocalePreference('auto');
    }
  });
});

describe('the result sheet of the last hand of a match', () => {
  // The same note as the match-over card's, beside the hand's scores, in either layout of the sheet.
  const DRAW: HandResult = { type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: true };
  const ended = (o: Partial<ClientState>) => ({ seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: true, matchEndVerified: true, matchFailed: false, ...o }) as unknown as ClientState;
  const sheet = (state: ClientState) => <ResultSheet result={DRAW} view={{ scores: [0, 0, 0, 0] } as unknown as TableView} state={state} mySeat={0} onNext={() => {}} onLeave={() => {}} onReview={() => {}} onFairness={() => {}} />;
  const FAILED = /^The match is over, but its final scores are not shown as verified: a hand of this match failed its check/;
  const UNCHECKED = /^The match is over, but your phone could not check the final scores/;

  for (const [layout, dims] of [
    ['in one column on a phone', null],
    ['in two columns on a short landscape phone', { width: 568, height: 320, scale: 2, fontScale: 1 }],
  ] as const) {
    it(`says beside the final scores why they are not shown as verified, ${layout}: red when a hand failed its check, amber when the phone could not follow the match`, async () => {
      const real = Dimensions.get('window');
      if (dims) Dimensions.set({ window: dims, screen: dims });
      try {
        const { rerender } = await render(sheet(ended({ matchEndVerified: false, matchFailed: true })));
        if (dims) expect(screen.getByTestId('result-sheet')).toHaveStyle({ flexDirection: 'row' });
        else expect(screen.getByTestId('result-sheet')).not.toHaveStyle({ flexDirection: 'row' });
        expect(screen.getByTestId('result-end-unverified')).toHaveTextContent(FAILED);
        expect(screen.getByTestId('result-end-unverified')).toHaveStyle({ color: colors.dangerText });
        await rerender(sheet(ended({ matchEndVerified: false })));
        expect(screen.getByTestId('result-end-unverified')).toHaveTextContent(UNCHECKED);
        expect(screen.getByTestId('result-end-unverified')).toHaveStyle({ color: colors.goldDim });
        // The last hand could not check the scores it started from (this phone missed earlier hands): nor can the end be.
        await rerender(sheet(ended({ auditCaveats: [AUDIT_CAVEATS.gap] })));
        expect(screen.getByTestId('result-end-unverified')).toHaveTextContent(UNCHECKED);
        // Verified, or no final scores yet: nothing to say.
        await rerender(sheet(ended({})));
        expect(screen.queryByTestId('result-end-unverified')).toBeNull();
        await rerender(sheet(ended({ matchOver: false, matchEndVerified: false })));
        expect(screen.queryByTestId('result-end-unverified')).toBeNull();
      } finally {
        await act(async () => Dimensions.set({ window: real, screen: real }));
      }
    });
  }
});

describe('the end-of-hand sheets are modal dialogs', () => {
  const realOS = Platform.OS;
  const setOS = (os: typeof Platform.OS) => {
    (Platform as { OS: typeof Platform.OS }).OS = os;
  };
  afterEach(() => setOS(realOS));
  /** The props of the rendered Modal (the host element react-native's Modal draws), searched from the root. */
  function modalProps(): Record<string, unknown> {
    type Node = { type?: unknown; props?: Record<string, unknown>; children?: unknown[] };
    const find = (n: Node): Node | null => {
      if (n && typeof n === 'object' && n.type === 'Modal') return n;
      for (const c of n?.children ?? []) {
        const hit = typeof c === 'object' && c ? find(c as Node) : null;
        if (hit) return hit;
      }
      return null;
    };
    const modal = find(screen.root as unknown as Node);
    if (!modal?.props) throw new Error('no Modal rendered');
    return modal.props;
  }
  const DRAW: HandResult = { type: 'draw', wins: [], scoreDelta: [0, 0, 0, 0], dealerContinues: true };

  it('the result sheet: on the web the Modal is the dialog, named by the ribbon, and Back asks to leave', async () => {
    setOS('web');
    const onLeave = jest.fn();
    const state = { seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: false } as unknown as ClientState;
    await render(<ResultSheet result={DRAW} view={{ scores: [0, 0, 0, 0] } as unknown as TableView} state={state} mySeat={0} onNext={() => {}} onLeave={onLeave} onReview={() => {}} onFairness={() => {}} />);
    expect(modalProps()['aria-label']).toBe('流局 Draw');
    // The scrim behind it is no control, and Android's Back key asks before leaving (as the table's own Back does).
    (modalProps().onRequestClose as () => void)();
    expect(onLeave).toHaveBeenCalled();
  });

  it('on a phone the sheet itself is the modal dialog, named the same', async () => {
    setOS('ios');
    await renderResult(DRAW);
    const sheet = screen.getByTestId('result-sheet');
    expect(sheet.props.role).toBe('dialog');
    expect(sheet.props['aria-modal']).toBe(true);
    expect(sheet.props['aria-label']).toBe('流局 Draw');
    expect(sheet.props.accessibilityViewIsModal).toBe(true);
    expect(modalProps()['aria-label']).toBeUndefined();
  });

  it('draws the table’s link banner inside its modal, in front, with its button in reach', async () => {
    const onRetry = jest.fn();
    const state = { seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: false } as unknown as ClientState;
    const banner = (
      <Text testID="link-banner" onPress={onRetry}>
        Reconnecting
      </Text>
    );
    await render(<ResultSheet result={DRAW} view={{ scores: [0, 0, 0, 0] } as unknown as TableView} state={state} mySeat={0} onNext={() => {}} onLeave={() => {}} onReview={() => {}} onFairness={() => {}} notice={banner} />);
    await fireEvent.press(screen.getByTestId('link-banner'));
    expect(onRetry).toHaveBeenCalled();
  });

  it('the match-over card: on the web the Modal is the dialog, named Match over', async () => {
    setOS('web');
    const over = { seats: SEATS, auditStatus: 'ok', auditFailures: [], auditCaveats: [], matchOver: true, finalScores: [10, -5, -5, 0] } as unknown as ClientState;
    await render(<MatchOverSheet state={over} onLeave={() => {}} />);
    expect(modalProps()['aria-label']).toBe('Match over');
    expect(within(screen.getByTestId('match-over')).getByRole('button', { name: 'Back to home' })).toBeOnTheScreen();
  });
});

describe('the result sheet’s ribbon', () => {
  afterEach(() => {
    setLocalePreference('auto');
  });

  // The showcase review of 20 November: at phone width "☆ 你胡了! You won the hand!" wrapped and left the closing ☆ alone
  // on a second line. The stars and the title are one row that does not wrap; the English line is outside it.
  it('keeps both stars beside the title, and the subtitle apart from them', async () => {
    await renderResult({ type: 'win', wins: [win({ tai: 10, taiUncapped: 10, items: BIG })], scoreDelta: [120, -40, -40, -40] } as unknown as HandResult);
    const title = screen.getByTestId('result-ribbon-title');
    expect(within(title).getAllByText('你胡了！').length).toBeGreaterThan(0);
    expect(within(title).queryByText('You won the hand!')).toBeNull();
    expect(title).toHaveStyle({ flexDirection: 'row' });
    expect(title).not.toHaveStyle({ flexWrap: 'wrap' });
    // Two stars, both inside the unbreakable row (the icons are the only drawings in it).
    const stars = (node: { type: unknown; children: unknown[] }): number =>
      (node.type === 'RNSVGSvgView' || node.type === 'svg' ? 1 : 0) + node.children.reduce<number>((n, c) => n + (typeof c === 'object' && c ? stars(c as never) : 0), 0);
    expect(stars(title as never)).toBe(2);
    expect(stars(screen.getByTestId('result-ribbon') as never)).toBe(2);
    expect(within(screen.getByTestId('result-ribbon')).getAllByText('You won the hand!').length).toBeGreaterThan(0);
  });

  it('in Chinese, where the ribbon has no subtitle, says 你胡了！ with full-width punctuation', async () => {
    setLocalePreference('zh-TW');
    await renderResult({ type: 'win', wins: [win({ tai: 10, taiUncapped: 10, items: BIG })], scoreDelta: [120, -40, -40, -40] } as unknown as HandResult);
    expect(within(screen.getByTestId('result-ribbon-title')).getAllByText('你胡了！').length).toBeGreaterThan(0);
  });
});
