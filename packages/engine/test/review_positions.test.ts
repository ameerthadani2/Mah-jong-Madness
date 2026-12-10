/**
 * A kept position is the seat's own view of the table (`seatViewsAt`), and the review grades a move from that view
 * alone the same as from the full table: the same grade, reason key, reason params and best action, for every move
 * it grades an inaccuracy, a mistake or a blunder. The hands are played on pinned seeds by a Beginner bot in seat 0
 * against three Club bots: 40 at the default table, 10 at the Big Game preset and 10 at the Purist preset (過水 on).
 *
 * A kept view holds no other seat's concealed tiles and nothing of the wall but its count. The check walks every
 * value in each view's JSON: each one must sit at a path this test knows, and no tile the seat could not see may
 * appear in it.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  chooseAction,
  DEFAULT_RULES,
  gradeKeptView,
  legalActions,
  matchSnapshot,
  newGame,
  nextHand,
  PLACEHOLDER_TILE,
  reviewDecision,
  reviewHand,
  rulesFromPreset,
  seatViewsAt,
  viewToState,
  type Action,
  type BotSkill,
  type GameState,
  type ReviewedMove,
  type RuleSet,
  type TableView,
  type TileId,
} from '../src/index';
import { testLimit } from './helpers/timing';

const SEAT = 0;
const SKILLS: readonly BotSkill[] = ['beginner', 'club', 'club', 'club'];
const GRADED = new Set(['inaccuracy', 'mistake', 'blunder']);

/** One graded position: the full table, the seat's view of it, and the review's verdict from the full table. */
interface Position {
  label: string;
  full: GameState;
  view: TableView;
  move: ReviewedMove;
}

/** Plays `hands` hands of whole matches from `seed`, the dealer and scores carried from hand to hand. */
function playHands(seed: string, rules: RuleSet, hands: number): Position[] {
  const out: Position[] = [];
  let match = 0;
  let start = newGame(`${seed}-${match}`, rules);
  for (let hand = 0; hand < hands; hand++) {
    let s = start;
    const states = new Map<number, GameState>();
    for (let step = 0; step < 600 && s.phase !== 'ended'; step++) {
      for (let seat = 0; seat < 4; seat++) {
        const a = chooseAction(s, seat, { skill: SKILLS[seat], seed: `${seed}${seat}` });
        if (!a) continue;
        if (seat === SEAT) states.set(s.actionLog.length, s);
        s = applyAction(s, seat, a);
        break;
      }
    }
    expect(s.phase).toBe('ended');
    const snap = matchSnapshot(start);
    const review = reviewHand(snap, start.seed, rules, s.actionLog, SEAT);
    const graded = review.moves.filter((m) => GRADED.has(m.grade));
    const views = seatViewsAt(snap, start.seed, rules, s.actionLog, SEAT, graded.map((m) => m.n));
    expect(views.map((v) => v.n)).toEqual(graded.map((m) => m.n));
    for (const [i, m] of graded.entries()) {
      const at = s.actionLog.findIndex((e) => e.n === m.n);
      // The table the review graded, as the hand was played: the replay matches it.
      expect(verdict(reviewDecision(states.get(at)!, SEAT, m.actual))).toEqual(verdict(m));
      out.push({ label: `${start.seed} hand ${start.handNumber} move ${m.n}`, full: states.get(at)!, view: views[i].view, move: m });
    }
    if (s.matchOver) start = newGame(`${seed}-${++match}`, rules);
    else start = nextHand(s);
  }
  return out;
}

/** What a later screen compares: the grade, its reason and the coach's move. */
const verdict = (m: ReviewedMove | null) => m && { grade: m.grade, reasonKey: m.reasonKey, reasonParams: m.reasonParams, best: m.best };

/**
 * Every leaf of a view's JSON, as a path pattern (array indices as `[]`, a player's index kept so the test knows whose
 * it is) and its value.
 */
function leaves(value: unknown, path: string, out: Array<{ path: string; value: unknown }>): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => leaves(v, path === 'players' ? `players[${i}]` : `${path}[]`, out));
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) leaves(v, path ? `${path}.${k}` : k, out);
  } else {
    out.push({ path: path.replace(/^players\[\d\]/, (p) => (p === `players[${SEAT}]` ? 'me' : 'other')), value });
  }
}

/** The paths whose numbers are tiles. Every other leaf must be on `OTHER_PATHS`. */
const TILE_PATHS = new Set([
  'me.hand[]',
  'me.melds[].tiles[]',
  'me.melds[].claimed',
  'me.flowers[]',
  'me.discards[]',
  'other.melds[].tiles[]',
  'other.melds[].claimed',
  'other.flowers[]',
  'other.discards[]',
  'lastDrawn',
  'lastDiscard.tile',
  'pending.tile',
  'pending.offers[].chi[][]',
  'pending.responses.0.tiles[]',
]);

/** Leaves that are not tiles: the rules, the match, counts, flags, seats and the claim window's own fields. */
const OTHER_PATHS = /^(rules\.\w+|rngVersion|handNumber|dealerRotations|dealerSeat|dealerStreak|prevailingWind|scores\[\]|turn|phase|drawSource|matchOver|turnCounter|anyClaimThisHand|dealerDiscards|lastTileDrawn|viewerSeat|tilesRemaining|drawsLeft|lastDiscard\.seat|(me|other)\.(melds\[\]\.(type|concealed|from)|passedWin|draws|handCount)|pending\.(from|kind|awaiting\[\]|offers\[\]\.(seat|hu|pong|kong)|responses\.0\.type))$/;

/** The tiles `seat` cannot see in `s`: other seats' concealed tiles and concealed kongs, and the undrawn wall. */
function hiddenFrom(s: GameState, seat: number): Set<TileId> {
  const hidden = new Set<TileId>(s.wall.slice(s.drawIndex, s.backIndex));
  s.players.forEach((p, i) => {
    if (i === seat) return;
    for (const t of p.hand) hidden.add(t);
    for (const m of p.melds) if (m.concealed) for (const t of m.tiles) hidden.add(t);
  });
  return hidden;
}

/** What a kept view shows that it should not: a hidden tile, or a field this test does not know. */
function leaksIn(json: string, full: GameState): string[] {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  const found = ['wall', 'seed', 'drawIndex', 'backIndex'].filter((key) => key in parsed).map((key) => `field ${key}`);
  const hidden = hiddenFrom(full, SEAT);
  const all: Array<{ path: string; value: unknown }> = [];
  leaves(parsed, '', all);
  for (const { path, value } of all) {
    if (TILE_PATHS.has(path)) {
      // Another seat's concealed kong shows four stand-ins.
      if (value === PLACEHOLDER_TILE && path === 'other.melds[].tiles[]') continue;
      if (typeof value !== 'number') found.push(`not a tile at ${path}`);
      else if (hidden.has(value)) found.push(`hidden tile ${value} at ${path}`);
    } else if (!OTHER_PATHS.test(path)) {
      found.push(`unknown field ${path}`);
    }
  }
  return found;
}

const legalOn = (s: GameState, seat: number): string[] =>
  legalActions(s, seat)
    .filter((a: Action) => a.type === 'discard' || a.type === 'hu' || a.type === 'kong')
    .map((a) => JSON.stringify(a))
    .sort();

let cache: { positions: Position[]; defaults: number } | undefined;
/** The graded positions of all 60 hands, played once. */
function playAll(): { positions: Position[]; defaults: number } {
  if (!cache) {
    const positions = playHands('kept-default', DEFAULT_RULES, 40);
    const defaults = positions.length;
    positions.push(...playHands('kept-big', rulesFromPreset('big'), 10));
    positions.push(...playHands('kept-purist', rulesFromPreset('purist'), 10));
    cache = { positions, defaults };
  }
  return cache;
}
const played = (): Position[] => playAll().positions;

describe('kept positions: the seat’s own view', () => {

  it(
    'the review grades every inaccuracy, mistake and blunder the same from the seat’s view as from the full table',
    () => {
      const { positions, defaults } = playAll();
      expect(rulesFromPreset('purist').passRule).toBe(true);
      const differ = positions.filter((p) => JSON.stringify(verdict(gradeKeptView(p.view, p.move.actual))) !== JSON.stringify(verdict(p.move)));
      const byPhase = { discard: positions.filter((p) => p.full.phase === 'discard').length, claim: positions.filter((p) => p.full.phase === 'claim').length };
      console.log(`kept positions: ${positions.length} compared (${defaults} at the default table; ${byPhase.discard} on a discard turn, ${byPhase.claim} on a claim), ${differ.length} graded differently`);
      expect(differ.map((p) => ({ at: p.label, full: verdict(p.move), view: verdict(gradeKeptView(p.view, p.move.actual)) }))).toEqual([]);
      expect(defaults).toBeGreaterThanOrEqual(70);
    },
    testLimit(600_000),
  );

  it('a kept view holds no other seat’s concealed tiles and nothing of the wall but its count', () => {
    let largest = 0;
    for (const p of played()) {
      const json = JSON.stringify(p.view);
      largest = Math.max(largest, json.length);
      expect(json.length).toBeLessThan(3000);
      expect(hiddenFrom(p.full, SEAT).size).toBeGreaterThan(0);
      expect(leaksIn(json, p.full)).toEqual([]);
    }
    console.log(`kept positions: the largest view is ${largest} characters`);
  });

  it('the check finds a hidden tile or an unknown field put into a view', () => {
    const p = played()[0];
    const other = (SEAT + 1) % 4;
    const withHand = { ...p.view, players: p.view.players.map((v, i) => (i === other ? { ...v, hand: p.full.players[other].hand } : v)) };
    expect(leaksIn(JSON.stringify(withHand), p.full).length).toBeGreaterThan(0);
    const withWall = { ...p.view, wall: p.full.wall.slice(p.full.drawIndex, p.full.backIndex) };
    expect(leaksIn(JSON.stringify(withWall), p.full).length).toBeGreaterThan(0);
    const nextTile = p.full.wall[p.full.drawIndex];
    expect(leaksIn(JSON.stringify({ ...p.view, lastDiscard: { tile: nextTile, seat: other } }), p.full)).toEqual([`hidden tile ${nextTile} at lastDiscard.tile`]);
  });

  it('on a discard turn, the rebuilt table allows every discard, win and kong the player had', () => {
    const turns = played().filter((p) => p.full.phase === 'discard');
    expect(turns.length).toBeGreaterThan(0);
    for (const p of turns) expect(legalOn(viewToState(p.view), SEAT)).toEqual(legalOn(p.full, SEAT));
  });

  it('a number that is not one of the seat’s moves gives no view', () => {
    const start = newGame('kept-none');
    let s = start;
    for (let step = 0; step < 600 && s.phase !== 'ended'; step++) {
      for (let seat = 0; seat < 4; seat++) {
        const a = chooseAction(s, seat, { skill: 'club', seed: `n${seat}` });
        if (!a) continue;
        s = applyAction(s, seat, a);
        break;
      }
    }
    const theirs = s.actionLog.find((e) => e.seat !== SEAT)!;
    const mine = s.actionLog.find((e) => e.seat === SEAT)!;
    const got = seatViewsAt(matchSnapshot(start), start.seed, start.rules, s.actionLog, SEAT, [theirs.n, mine.n, 99_999]);
    expect(got.map((v) => v.n)).toEqual([mine.n]);
    expect(got[0].view.viewerSeat).toBe(SEAT);
  });

  it('the module keeps to the engine’s rules: no clock, no chance and no locale formatting', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/reviewpositions.ts'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const name of ['Date', 'performance', 'Temporal', 'process', 'crypto', 'setTimeout', 'setInterval', 'Math.random', 'Intl', 'toLocale', 'localeCompare', 'toFixed']) {
      expect(code).not.toContain(name);
    }
    for (const file of ['bot.ts', 'botEv.ts', 'hints.ts', 'review.ts']) {
      expect(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), `../src/${file}`), 'utf8')).not.toMatch(/reviewpositions/);
    }
  });
});
