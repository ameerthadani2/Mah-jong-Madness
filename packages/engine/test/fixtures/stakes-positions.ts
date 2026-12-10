/**
 * Built positions for the stakes count (test/helpers/stakes.ts), shared by the tests that need them.
 *
 * C6: a hand of pongs where the stake decides. Exposed pongs of 8 Bamboo and North (the seat's own wind), in hand
 * 3m 3m 4m 4s 4s 4s 5s 5s and three Red Dragons. Throw 3m: a two-sided wait on 2m or 5m, 8 tiles, 2 台 on a discard
 * and 3 self-drawn. Throw 4m: a pair-and-pair wait (對碰) on 3m or 5s, 4 tiles, 6 and 9 台 (碰碰胡). Not the dealer,
 * East round.
 */
import type { GameState } from '../../src/index';
import { setup, type SeatSpec } from '../helpers/state';

export const C6_SPEC: SeatSpec = {
  hand: '334m 44455s CCC',
  melds: [
    { type: 'pong', tiles: '888s' },
    { type: 'pong', tiles: 'NNN' },
  ],
};

/**
 * The C6 hand at `seat`, to discard, with `dealerSeat` and the prevailing wind set after `setup()`, which takes
 * neither. By default the seat is North: the dealer sits one seat to its left.
 */
export function c6(seat = 0, dealerSeat = (seat + 1) % 4, prevailingWind = 0): GameState {
  const seats: Array<string | SeatSpec> = ['', '', '', ''];
  seats[seat] = C6_SPEC;
  const s = setup({}, seats, 40);
  s.turn = seat;
  s.dealerSeat = dealerSeat;
  s.prevailingWind = prevailingWind;
  return s;
}
