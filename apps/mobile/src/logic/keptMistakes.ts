/**
 * Kept mistakes: the player's own discard-turn moves that a hand review graded a mistake or a blunder, kept on this
 * phone so they can be asked again later. Each entry holds the table as the player saw it (the engine's `seatViewsAt`:
 * their own tiles, the face-up sets and discards, and the wall's count only), the move they made and the review's
 * verdict at the time.
 *
 * The rules:
 *  - Only discard-turn moves (a discard, a win by self-draw, a kong) graded mistake or blunder are kept. Claims and
 *    inaccuracies are not.
 *  - One entry per move (match, hand and move number). Opening the same review again adds nothing and keeps the old
 *    entry, with its old date.
 *  - At most KEPT_MAX entries; room is made by dropping the oldest.
 *  - An entry more than KEPT_DAYS days old is dropped when the list is read.
 *  - An entry is retired (taken off the list) once it has been answered right on RIGHT_DAYS different local days. One
 *    answered right today is not due again today. A wrong answer changes nothing.
 *
 * Days are local calendar days (`YYYY-MM-DD`, logic/dates.ts). Every function takes "today" as an argument and never
 * reads a clock. Pure: src/storage.ts reads and writes the list under one key.
 */
import { gradeKeptView, isBonusTile, legalActions, PLACEHOLDER_TILE, rulesAsHashed, sanitizeRules, viewToState, type Action, type ReasonParams, type ReviewedMove, type TableView } from '@mjm/engine';
import { shiftDateKey } from './dates';

/** The version of an entry's shape. An entry of any other version is dropped when the list is read. */
export const KEPT_VERSION = 1;
/** How many entries are kept at most. */
export const KEPT_MAX = 50;
/** How many days an entry is kept. */
export const KEPT_DAYS = 180;
/** On how many different local days an entry must be answered right before it is retired. */
export const RIGHT_DAYS = 2;

export type KeptGrade = 'mistake' | 'blunder';

export interface KeptMistake {
  v: typeof KEPT_VERSION;
  /** `${matchId}:${hand}:${n}`: the match, the hand number and the move's number in the hand's log. */
  id: string;
  /** The local day the review of the hand was first opened. */
  keptOn: string;
  /** The table as the player saw it just before the move. */
  view: TableView;
  seat: number;
  /** The move the player made. */
  actual: Action;
  /** The review's verdict when the entry was kept. */
  firstGrade: KeptGrade;
  firstReasonKey: string;
  firstReasonParams: ReasonParams;
  /** The review's best move when the entry was kept, so a later screen can say when the coach's choice has changed. */
  firstBest: Action | null;
  /** The local days it was answered right, each once, in the order they were answered. */
  rightOn: string[];
}

/** Where a reviewed hand came from, as the caller knows it. */
export interface KeptSource {
  matchId: string;
  /** The hand's number in its match. */
  hand: number;
  seat: number;
  /**
   * Today's local day, when the review is opened (`todayKey()`). The hand's audit carries no time, so this is the day
   * the review was first opened: opening it again later keeps the old day, because the entry is already on the list.
   */
  keptOn: string;
}

/** A graded move of the review and the seat's view just before it. */
export interface KeptCandidate {
  move: ReviewedMove;
  view: TableView;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const KEPT_ACTIONS = new Set(['discard', 'hu', 'kong']);

export const keptId = (matchId: string, hand: number, n: number): string => `${matchId}:${hand}:${n}`;

/** Whether a reviewed move is one to keep: the player's own discard-turn move, graded a mistake or a blunder. */
export function keepable(move: Pick<ReviewedMove, 'phase' | 'grade' | 'actual'>): boolean {
  return move.phase === 'discard' && (move.grade === 'mistake' || move.grade === 'blunder') && KEPT_ACTIONS.has(move.actual.type);
}

/** `list` within `max` entries: the oldest (by the day kept, then by place in the list) are dropped. */
export function capped(list: readonly KeptMistake[], max: number = KEPT_MAX): readonly KeptMistake[] {
  if (list.length <= max) return list;
  const order = list.map((k, i) => ({ k, i })).sort((a, b) => (a.k.keptOn < b.k.keptOn ? -1 : a.k.keptOn > b.k.keptOn ? 1 : a.i - b.i));
  const dropped = new Set(order.slice(0, list.length - max).map((o) => o.i));
  return list.filter((_, i) => !dropped.has(i));
}

/**
 * The list with the keepable moves of one reviewed hand added: those not on it yet, newest last, within KEPT_MAX.
 * A move is added only when its view is sound, the move (and the review's best move) is legal there (the check
 * `validKept` makes on reading) and the review can grade it from the view, so a move joined to the wrong view is not
 * saved and lost later. A best move of another kind than a kept move is kept as null. The same list comes back when nothing new stays on
 * it (so nothing needs writing).
 */
export function addFromReview(list: readonly KeptMistake[], source: KeptSource, candidates: readonly KeptCandidate[]): readonly KeptMistake[] {
  const ids = new Set(list.map((k) => k.id));
  const fresh: KeptMistake[] = [];
  for (const { move, view } of candidates) {
    const best = move.best !== null && keptAction(move.best) ? move.best : null;
    if (!keepable(move) || !validView(view, source.seat, move.actual, best) || !gradable(view, move.actual)) continue;
    const id = keptId(source.matchId, source.hand, move.n);
    if (ids.has(id)) continue;
    ids.add(id);
    fresh.push({
      v: KEPT_VERSION,
      id,
      keptOn: source.keptOn,
      view,
      seat: source.seat,
      actual: move.actual,
      firstGrade: move.grade as KeptGrade,
      firstReasonKey: move.reasonKey,
      firstReasonParams: move.reasonParams,
      firstBest: best,
      rightOn: [],
    });
  }
  if (fresh.length === 0) return list;
  const next = capped([...list, ...fresh]);
  // Every fresh entry was older than the whole full list, and was dropped at once.
  return next.length === list.length && next.every((k, i) => k === list[i]) ? list : next;
}

/** Whether an entry has been answered right on enough different days to be retired. */
export function retired(k: Pick<KeptMistake, 'rightOn'>): boolean {
  return new Set(k.rightOn).size >= RIGHT_DAYS;
}

/** The entries to ask today: not retired, and not already answered right today. In list order. */
export function due(list: readonly KeptMistake[], today: string): KeptMistake[] {
  return list.filter((k) => !retired(k) && !k.rightOn.includes(today));
}

/**
 * The list after the entry `id` was answered on `today`. A right answer records the day (once a day); an entry right on
 * RIGHT_DAYS different days is retired: taken off the list, and `retired` is true. A wrong answer, or an id not on the
 * list, changes nothing and gives back the same list.
 */
export function recordAnswer(list: readonly KeptMistake[], id: string, right: boolean, today: string): { list: readonly KeptMistake[]; retired: boolean } {
  const k = list.find((e) => e.id === id);
  if (!k || !right || k.rightOn.includes(today)) return { list, retired: false };
  const next: KeptMistake = { ...k, rightOn: [...k.rightOn, today] };
  if (retired(next)) return { list: list.filter((e) => e.id !== id), retired: true };
  return { list: list.map((e) => (e.id === id ? next : e)), retired: false };
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isTile = (x: unknown): boolean => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 144;
const isSeat = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 4;
const isCount = (x: unknown, max: number): boolean => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;
/** A real calendar day in `YYYY-MM-DD` form (not 2026-13-45). */
const isDay = (x: unknown): x is string => typeof x === 'string' && DATE_KEY.test(x) && shiftDateKey(x, 0) === x;
const MELD_SIZE: Record<string, number> = { chow: 3, pong: 3, kong: 4 };
/** Keys of the full table that a seat's view never holds: with them, the rebuilt table would not be the seat's view. */
const HIDDEN_KEYS = ['wall', 'drawIndex', 'backIndex', 'seed'];
/** Every key a discard-turn view may hold (`viewFor`). Any other key drops the entry. */
const VIEW_KEYS = new Set([
  'rules', 'rngVersion', 'handNumber', 'dealerRotations', 'dealerSeat', 'dealerStreak', 'prevailingWind', 'scores', 'players', 'turn', 'phase',
  'lastDrawn', 'drawSource', 'lastDiscard', 'pending', 'result', 'matchOver', 'actionLog', 'turnCounter', 'anyClaimThisHand', 'dealerDiscards',
  'lastTileDrawn', 'viewerSeat', 'tilesRemaining', 'drawsLeft',
]);
const PLAYER_KEYS = new Set(['hand', 'handCount', 'melds', 'flowers', 'discards', 'passedWin', 'draws']);
const MELD_KEYS = new Set(['type', 'tiles', 'concealed', 'from', 'claimed']);
const DRAW_SOURCES = new Set(['wall', 'kong', 'flower', 'claim', 'deal']);
const onlyKeys = (x: Record<string, unknown>, keys: ReadonlySet<string>): boolean => Object.keys(x).every((key) => keys.has(key));
/** A tile of play (not one of the eight flowers, and not the stand-in for a hidden tile). */
const isPlayTile = (x: unknown): x is number => isTile(x) && !isBonusTile(x as number);
const isFlower = (x: unknown): x is number => isTile(x) && isBonusTile(x as number);

function validAction(x: unknown): x is Action {
  if (!isObject(x)) return false;
  if (x.type === 'hu') return true;
  return (x.type === 'discard' || x.type === 'kong') && isTile(x.tile);
}

function validParams(x: unknown): x is ReasonParams {
  return isObject(x) && Object.values(x).every((v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)));
}

/** True when `a` and `b` hold the same keys with the same values (rule values are numbers, booleans and strings). */
function sameRules(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && Object.is(a[key], b[key]));
}

/**
 * A set as the seat sees it: tiles of play, or (only for another seat's concealed kong) four stand-ins for tiles it
 * cannot see. `from` is a seat and `claimed` one of the set's own tiles, when present.
 */
function validMeld(m: unknown, own: boolean): boolean {
  if (!isObject(m) || !onlyKeys(m, MELD_KEYS) || typeof m.type !== 'string' || !Object.prototype.hasOwnProperty.call(MELD_SIZE, m.type)) return false;
  if (!Array.isArray(m.tiles) || m.tiles.length !== MELD_SIZE[m.type] || typeof m.concealed !== 'boolean') return false;
  if (m.from !== undefined && !isSeat(m.from)) return false;
  const hidden = !own && m.concealed && m.type === 'kong' && m.tiles.every((t) => t === PLACEHOLDER_TILE);
  if (hidden) return m.claimed === undefined;
  if (!m.tiles.every(isPlayTile)) return false;
  return m.claimed === undefined || (m.tiles as unknown[]).includes(m.claimed);
}

function validPlayer(p: unknown, own: boolean): boolean {
  if (!isObject(p) || !onlyKeys(p, PLAYER_KEYS) || !isCount(p.handCount, 17) || !Array.isArray(p.melds) || !p.melds.every((m) => validMeld(m, own))) return false;
  if (!Array.isArray(p.discards) || !p.discards.every(isPlayTile) || !Array.isArray(p.flowers) || !p.flowers.every(isFlower)) return false;
  if (typeof p.passedWin !== 'boolean' || !isCount(p.draws, 144)) return false;
  if (!own) return p.hand === undefined;
  return Array.isArray(p.hand) && p.hand.every(isPlayTile) && p.hand.length === p.handCount;
}

/**
 * True when no tile id sits in two places: one set of every id across the own hand, every set (but the stand-ins of
 * another seat's concealed kong), every discard pile and every flower row. The last drawn tile must be in the own hand.
 */
function tilesOnce(players: Array<Record<string, unknown>>, seat: number, lastDrawn: unknown): boolean {
  const seen = new Set<number>();
  let count = 0;
  const add = (tiles: unknown): void => {
    for (const t of tiles as number[]) {
      if (t === PLACEHOLDER_TILE) continue;
      seen.add(t);
      count++;
    }
  };
  for (const p of players) {
    if (p.hand !== undefined) add(p.hand);
    for (const m of p.melds as Array<{ concealed: boolean; tiles: number[] }>) add(m.tiles);
    add(p.discards);
    add(p.flowers);
  }
  if (seen.size !== count) return false;
  return lastDrawn === undefined || (players[seat].hand as number[]).includes(lastDrawn as number);
}

/**
 * The fields a view copies from the table, other than the players and the rules: each of its type, and the ones that
 * a discard turn never has (a claim window, a result, a log) absent or empty.
 */
function validTableFields(view: Record<string, unknown>): boolean {
  if (!onlyKeys(view, VIEW_KEYS)) return false;
  if (typeof view.rngVersion !== 'string' || !isCount(view.handNumber, 100000) || !isCount(view.dealerRotations, 100000)) return false;
  if (!isCount(view.turnCounter, 100000) || !isCount(view.dealerDiscards, 144)) return false;
  if (typeof view.matchOver !== 'boolean' || typeof view.anyClaimThisHand !== 'boolean' || typeof view.lastTileDrawn !== 'boolean') return false;
  if (view.drawSource !== undefined && !(typeof view.drawSource === 'string' && DRAW_SOURCES.has(view.drawSource))) return false;
  const last = view.lastDiscard;
  if (last !== undefined && !(isObject(last) && onlyKeys(last, new Set(['tile', 'seat'])) && isPlayTile(last.tile) && isSeat(last.seat))) return false;
  if (view.pending !== undefined || view.result !== undefined) return false;
  return view.actionLog === undefined || (Array.isArray(view.actionLog) && view.actionLog.length === 0);
}

/**
 * A view the engine can rebuild a discard turn of `seat` from, at which `actual` (and `best`, when given) is a legal
 * move: every part of it checked, the rules among them (they must be a rule set the engine would make itself). Every
 * key is one a seat's view holds, every field is of its type, and no tile id sits in two places. The review is not
 * asked to grade here: this runs on every read of the list (Learn's count among them), and grading all of it would
 * cost a slow phone a second or more. The review's grading is checked once, when an entry is kept (`addFromReview`),
 * and the drill grades each position again when it is shown, treating one the coach no longer grades as accepted.
 */
function validView(view: unknown, seat: number, actual: Action, best: Action | null = null): view is TableView {
  if (!isObject(view) || view.viewerSeat !== seat || view.phase !== 'discard' || view.turn !== seat || !isObject(view.rules)) return false;
  if (HIDDEN_KEYS.some((key) => key in view) || !validTableFields(view)) return false;
  if (!sameRules(view.rules, rulesAsHashed(sanitizeRules(view.rules)) as Record<string, unknown>)) return false;
  const players = view.players;
  if (!Array.isArray(players) || players.length !== 4 || !players.every((p: unknown, i) => validPlayer(p, i === seat))) return false;
  if (!tilesOnce(players as Array<Record<string, unknown>>, seat, view.lastDrawn)) return false;
  if (!Array.isArray(view.scores) || view.scores.length !== 4 || !view.scores.every((x) => typeof x === 'number' && Number.isFinite(x))) return false;
  if (!isCount(view.prevailingWind, 3) || !isSeat(view.dealerSeat) || !isCount(view.dealerStreak, 1000)) return false;
  if (!isCount(view.tilesRemaining, 144) || !isCount(view.drawsLeft, 144) || (view.lastDrawn !== undefined && !isTile(view.lastDrawn))) return false;
  try {
    const legal = new Set(legalActions(viewToState(view as unknown as TableView), seat).map((a) => JSON.stringify(a)));
    return legal.has(JSON.stringify(actual)) && (best === null || legal.has(JSON.stringify(best)));
  } catch {
    return false;
  }
}

/** Whether the review can grade `actual` from the view, as the drill will ask it to. */
function gradable(view: TableView, actual: Action): boolean {
  try {
    return gradeKeptView(view, actual) !== null;
  } catch {
    return false;
  }
}

/** A move a kept entry may hold: a discard, a kong or a self-drawn win, of its own shape. */
const keptAction = (x: unknown): x is Action => validAction(x) && KEPT_ACTIONS.has(x.type);

function validEntry(x: unknown, oldest: string, latest: string): x is KeptMistake {
  if (!isObject(x) || x.v !== KEPT_VERSION) return false;
  if (typeof x.id !== 'string' || !/^.+:\d+:\d+$/.test(x.id)) return false;
  if (!isDay(x.keptOn) || x.keptOn < oldest || x.keptOn > latest) return false;
  if (!isSeat(x.seat) || !keptAction(x.actual)) return false;
  if (x.firstGrade !== 'mistake' && x.firstGrade !== 'blunder') return false;
  if (typeof x.firstReasonKey !== 'string' || !validParams(x.firstReasonParams)) return false;
  // The coach's move then is named to the player when it differs from today's, so it must be a move that turn allowed.
  if (x.firstBest !== null && !keptAction(x.firstBest)) return false;
  if (!Array.isArray(x.rightOn) || !x.rightOn.every((d) => isDay(d) && d <= latest)) return false;
  return validView(x.view, x.seat, x.actual, x.firstBest);
}

/**
 * The list read back from storage: well-formed entries of this version only, none more than KEPT_DAYS days before
 * `today` and none dated after tomorrow (a day is allowed for a move across time zones), none retired, each id once
 * (the first), within KEPT_MAX. Every entry's view is checked in full, and its moves must be legal there; the review is
 * not asked to grade them (see `validView`).
 */
export function validKept(raw: unknown, today: string): KeptMistake[] {
  if (!Array.isArray(raw)) return [];
  const oldest = shiftDateKey(today, -KEPT_DAYS);
  const latest = shiftDateKey(today, 1);
  const ids = new Set<string>();
  const out: KeptMistake[] = [];
  for (const x of raw) {
    if (!validEntry(x, oldest, latest) || retired(x) || ids.has(x.id)) continue;
    ids.add(x.id);
    out.push(x);
  }
  return capped(out).slice();
}
