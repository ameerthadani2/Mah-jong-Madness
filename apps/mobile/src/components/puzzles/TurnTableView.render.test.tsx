import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { Dimensions } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { applyAction, chooseAction, KIND_WIND, kindOf, newGame, rulesFromPreset, seatWindKind, viewFor, type Action, type GameState, type RuleSet, type TableView, type TileId } from '@mjm/engine';
import { TurnTableView, type TurnMark } from './TurnTableView';
import { tileName } from '../../logic/puzzle';
import { FakeProviders } from '../../test/providers';
import { setLocalePreference } from '../../i18n';
import { colors, space } from '../../theme';

const SEAT = 0;
const BIG = rulesFromPreset('big');

/**
 * Seat 0's view at its discard turn in a hand of four Club bots on a pinned seed, the dealer having kept the deal twice:
 * the first turn at which every seat has thrown at least `discards` tiles and some seat has set flowers aside.
 */
function viewAt(rules: RuleSet, discards = 1, seed = 'turn-table'): TableView {
  let s: GameState = { ...newGame(seed, rules), dealerStreak: 2 };
  for (let step = 0; step < 600 && s.phase !== 'ended'; step++) {
    if (s.phase === 'discard' && s.turn === SEAT && s.players.every((p) => p.discards.length >= discards) && s.players.some((p) => p.flowers.length > 0)) return viewFor(s, SEAT);
    for (let seat = 0; seat < 4; seat++) {
      const a = chooseAction(s, seat, { skill: 'club', seed: `b${seat}` });
      if (!a) continue;
      s = applyAction(s, seat, a);
      break;
    }
  }
  throw new Error('no such turn on the pinned seed');
}

/**
 * A view of seat 0's discard turn whose hand is `hand` (17 tile ids), with `drawn` the tile just drawn: the dealer's
 * first turn of a fresh deal, the hand swapped. The other seats' tiles stay hidden, so the swap shows nowhere else.
 */
function ownTurn(hand: TileId[], drawn: TileId): TableView {
  const s = newGame('turn-table-own');
  const players = s.players.map((p, i) => (i === SEAT ? { ...p, hand, melds: [], discards: [] } : { ...p, discards: [] }));
  return viewFor({ ...s, dealerSeat: SEAT, turn: SEAT, phase: 'discard', lastDrawn: drawn, players }, SEAT);
}

async function show(view: TableView, props: { onAction?: (a: Action) => void; disabled?: boolean; mark?: (a: Action) => TurnMark } = {}) {
  await render(
    <FakeProviders>
      <TurnTableView view={view} {...props} />
    </FakeProviders>,
  );
}

const names = (el: ReturnType<typeof screen.getByTestId>) => within(el).getAllByRole('image').map((x) => x.props.accessibilityLabel as string);
const tileNames = (tiles: readonly TileId[], locale = 'en') => tiles.map((x) => tileName(kindOf(x), locale));

afterEach(() => setLocalePreference('en'));

describe('the table at a kept turn', () => {
  const view = viewAt(BIG, 2);

  it('shows the stakes, the round, the dealer and the streak, the wall, and every seat’s flowers, sets and discards in order', async () => {
    expect(view.dealerStreak).toBe(2);
    await show(view);
    expect(screen.getByTestId('turn-rules')).toHaveTextContent('Table: 底300 / 台100');
    expect(screen.getByText(`Round: ${tileName(KIND_WIND + view.prevailingWind, 'en')}`)).toBeOnTheScreen();
    expect(screen.getByText('Dealer kept the deal 2 times (連莊)')).toBeOnTheScreen();
    expect(screen.getByText(`${view.drawsLeft} tiles left in the wall`)).toBeOnTheScreen();
    for (const rel of [0, 1, 2, 3]) {
      const seat = (SEAT + rel) % 4;
      const p = view.players[seat];
      const block = screen.getByTestId(`turn-seat-${rel}`);
      // The seat's wind, and the dealer marked once.
      expect(within(block).getByText(`Seat: ${tileName(seatWindKind(seat, view.dealerSeat), 'en')}`)).toBeOnTheScreen();
      expect(within(block).queryAllByText('Dealer 莊家')).toHaveLength(seat === view.dealerSeat ? 1 : 0);
      // Discards in the order they were played.
      expect(names(within(block).getByTestId(`turn-discards-${rel}`))).toEqual(tileNames(p.discards));
      // Flowers and sets, as tiles on view.
      if (p.flowers.length > 0 || p.melds.length > 0) {
        const sets = names(within(block).getByTestId(`turn-sets-${rel}`));
        for (const f of tileNames(p.flowers)) expect(sets).toContain(f);
        expect(sets).toHaveLength(p.flowers.length + p.melds.reduce((n, m) => n + m.tiles.length, 0));
      }
    }
    expect(view.players.some((p) => p.flowers.length > 0)).toBe(true);
    expect(screen.getByText('Seat: ' + tileName(seatWindKind(SEAT, view.dealerSeat), 'en'))).toBeOnTheScreen();
    expect(within(screen.getByTestId('turn-seat-1')).getByText('下家 (right)')).toBeOnTheScreen();
    expect(within(screen.getByTestId('turn-seat-2')).getByText('對家 (opposite)')).toBeOnTheScreen();
    expect(within(screen.getByTestId('turn-seat-3')).getByText('上家 (left)')).toBeOnTheScreen();
  });

  it('names a rule apart from the defaults that can change a grade: the 台 cap and 過水', async () => {
    await show(viewAt({ ...BIG, maxTai: 8 }));
    expect(screen.getByTestId('turn-rules')).toHaveTextContent('Table: 底300 / 台100 · 封頂 8 台');
    await show(viewAt({ ...BIG, passRule: true }));
    expect(screen.getByTestId('turn-rules')).toHaveTextContent('Table: 底300 / 台100 · 過水');
    // The default table names only its stakes; the score a match starts from changes no grade and is left out.
    await show(viewAt({ ...rulesFromPreset('taiwan-standard'), startingPoints: 5000 }));
    expect(screen.getByTestId('turn-rules')).toHaveTextContent(/^Table: 底100 \/ 台20$/);
  });

  it('a tap on a hand tile throws it; the tile just drawn sits apart and says so; nothing answers once disabled', async () => {
    const onAction = jest.fn<(a: Action) => void>();
    await show(view, { onAction });
    const hand = view.players[SEAT].hand!;
    const buttons = within(screen.getByTestId('turn-hand')).getAllByRole('button');
    expect(buttons).toHaveLength(hand.length);
    if (view.lastDrawn !== undefined) {
      const drawnName = tileName(kindOf(view.lastDrawn), 'en');
      expect(buttons.at(-1)).toHaveAccessibleName(`${drawnName}, just drawn`);
    }
    await fireEvent.press(buttons[0]);
    expect(onAction).toHaveBeenCalledTimes(1);
    const thrown = onAction.mock.calls[0][0];
    expect(thrown.type).toBe('discard');
    expect(hand).toContain((thrown as { tile: TileId }).tile);
    expect(screen.queryByTestId('turn-hu')).toBeNull();

    onAction.mockClear();
    await show(view, { onAction, disabled: true });
    // Once disabled the hand tiles are no longer buttons: a screen reader reads them as tiles, with their names.
    expect(within(screen.getByTestId('turn-hand')).queryAllByRole('button')).toHaveLength(0);
    const tiles = within(screen.getByTestId('turn-hand')).getAllByRole('image');
    expect(tiles).toHaveLength(hand.length);
    await fireEvent.press(tiles[0]);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('puts the player\'s hand first, above the rules and the other seats, so it sits under the question on a small phone', async () => {
    await show(view);
    const order = ['turn-hand', 'turn-rules', 'turn-seat-1', 'turn-seat-0'];
    const ids: string[] = [];
    const walk = (n: { props?: { testID?: string }; children?: unknown[] } | string) => {
      if (typeof n === 'string') return;
      if (n.props?.testID && order.includes(n.props.testID) && !ids.includes(n.props.testID)) ids.push(n.props.testID);
      for (const c of n.children ?? []) walk(c as never);
    };
    walk(screen.getByTestId('turn-table') as never);
    expect(ids).toEqual(order);
  });

  it('offers the self-drawn win when the hand is complete, and a kong for four of a kind', async () => {
    // 1m 1m 1m, 2m 2m 2m, 3m 3m 3m, 4m 4m 4m, 5m 5m 5m, 6m 6m: complete. Then the same with a fourth 1m in place of a 6m.
    const set = (kind: number, n: number) => [0, 1, 2, 3].slice(0, n).map((i) => kind * 4 + i);
    const complete = [...set(0, 3), ...set(1, 3), ...set(2, 3), ...set(3, 3), ...set(4, 3), ...set(5, 2)];
    const onAction = jest.fn<(a: Action) => void>();
    await show(ownTurn(complete, complete.at(-1)!), { onAction, mark: (a) => (a.type === 'hu' ? 'bad' : undefined) });
    expect(screen.getByTestId('turn-option-hu')).toHaveStyle({ borderColor: colors.danger });
    await fireEvent.press(screen.getByRole('button', { name: 'Self-drawn win (zimo)' }));
    expect(onAction).toHaveBeenCalledWith({ type: 'hu' });

    const four = [...set(0, 4), ...set(1, 3), ...set(2, 3), ...set(3, 3), ...set(4, 3), 6 * 4];
    await show(ownTurn(four, 3), { onAction, mark: (a) => (a.type === 'kong' ? 'good' : undefined) });
    expect(screen.queryByTestId('turn-hu')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Kong 槓 1 Character' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'kong', tile: expect.any(Number) });
    const kong = (onAction.mock.calls.at(-1)![0] as { tile: TileId }).tile;
    expect(kindOf(kong)).toBe(0);
    expect(screen.getByTestId(`turn-option-kong-${kong}`)).toHaveStyle({ borderColor: colors.cta });
  });

  it('asks how to mark each move once answered, and marks the hand tiles and buttons it is told to', async () => {
    const hand = view.players[SEAT].hand!;
    const mark = jest.fn<(a: Action) => TurnMark>((a) => (a.type === 'discard' && a.tile === hand[0] ? 'good' : a.type === 'discard' && a.tile === hand[1] ? 'bad' : undefined));
    await show(view, { mark, disabled: true });
    for (const x of hand) expect(mark).toHaveBeenCalledWith({ type: 'discard', tile: x });
    expect(within(screen.getByTestId('turn-hand')).getAllByRole('image')).toHaveLength(hand.length);
  });

  it('reads in Chinese', async () => {
    setLocalePreference('zh-TW');
    await show(view);
    expect(screen.getByTestId('turn-rules')).toHaveTextContent('牌桌：底300 / 台100');
    expect(screen.getByText('莊家連2')).toBeOnTheScreen();
    expect(screen.getByText(`牌牆剩 ${view.drawsLeft} 張`)).toBeOnTheScreen();
    expect(within(screen.getByTestId('turn-seat-0')).getByText('你')).toBeOnTheScreen();
    expect(screen.getByText(`圈風 ${tileName(KIND_WIND + view.prevailingWind, 'zh-TW')}`)).toBeOnTheScreen();
    expect(names(screen.getByTestId('turn-discards-1'))).toEqual(tileNames(view.players[(SEAT + 1) % 4].discards, 'zh-TW'));
  });

  it('on a 320 pt phone, a long discard row wraps inside the width: nothing runs off the side', async () => {
    const real = Dimensions.get('window');
    const dims = { width: 320, height: 568, scale: 2, fontScale: 1 };
    Dimensions.set({ window: dims, screen: dims });
    try {
      // A pond of 20 on the right: longer than a 320 pt row holds (a hand rarely runs this long, so it is made).
      const shownIds = new Set(view.players.flatMap((p) => [...(p.hand ?? []), ...p.discards, ...p.flowers, ...p.melds.flatMap((m) => m.tiles)]));
      const unseen = [...Array(136).keys()].filter((x) => !shownIds.has(x)).slice(0, 20);
      const late: TableView = { ...view, players: view.players.map((p, i) => (i === (SEAT + 1) % 4 ? { ...p, discards: unseen } : p)) };
      await show(late);
      const boxW = 320 - 2 * space.lg;
      expect(late.players[(SEAT + 1) % 4].discards).toHaveLength(20);
      for (const rel of [0, 1, 2, 3]) {
        const pool = screen.getByTestId(`turn-discards-${rel}`);
        const shown = names(pool);
        expect(shown).toEqual(tileNames(late.players[(SEAT + rel) % 4].discards));
        // Each row of the pool: its tiles and the 2 pt gaps between them fit the box.
        const rows = pool.children as Array<{ props: object }>;
        if (shown.length >= 20) expect(rows.length).toBeGreaterThan(1);
        for (const row of rows) {
          const tiles = within(row as never).getAllByRole('image');
          const width = tiles.reduce((w, x) => w + (x.props.style as Array<{ width?: number }>).flat().reduce((v, st) => st?.width ?? v, 0), 0) + 2 * (tiles.length - 1);
          expect(width).toBeGreaterThan(tiles.length * 10);
          expect(width).toBeLessThanOrEqual(boxW);
        }
      }
    } finally {
      await act(async () => {
        Dimensions.set({ window: real, screen: real });
      });
    }
  });
});
