/**
 * Heuristic bot. Good enough to be a sparring partner and to auto-play for a
 * disconnected or timed-out player. The same evaluation drives the coach.
 *
 * Bots only use what a player could see at the table: their own hand and
 * melds, every discard (in order), other seats' exposed melds, the wall count,
 * the dealer and the winds. Another seat's concealed kong stays face down, so
 * its tiles count as unseen. bots.test.ts checks that every skill decides the
 * same from its own seat view (`viewFor`) as from the full table.
 *
 * Club's defence (`readOpponents`, `waitChance`, `dealInRisk`): each opponent gets an
 * estimated chance of being ready from its exposed sets and discard row, and each
 * tile a chance of being one of its winning tiles from the visible copies, its own
 * discards, tiles it let pass, 筋 and a flush read. Club leans away from that
 * expected cost.
 *
 * Pro (`rankDiscardsEv`, `botEv.ts`) ranks its discards by expected points: the chance
 * of winning the hand from the distance and the claim-aware acceptance each discard
 * leaves, times what a win is worth (for a discard that leaves the hand ready, what
 * that wait's own winning tiles score), against each seat's chance of being ready and
 * waiting on the tile, times what that win would cost. It claims whenever a claim
 * brings the hand nearer to ready, one from ready included.
 *
 * 嚦咕嚦咕 (`RuleSet.liguTai`): at a table that plays it, every tier measures a hand with no melds on
 * both paths (`liguPath`) and follows seven pairs and a triplet when it is more than
 * `BOT_WEIGHTS.liguMargin` steps nearer than five sets and a pair (Beginner: `liguMarginBeginner`, 3), keeping the tiles of that path;
 * while it follows it, it calls a chow, pong or kong only when that leaves the hand strictly closer to
 * ready. Beginner keeps its noise and its habit of grabbing harmless claims.
 */
import { countsFromKinds, discardOptions, liguPath, shanten, TOTAL_SETS, type Counts } from './hand';
import { evaluateDiscards, tenpaiChance, waitChanceEv, waitContext, winValue, type EvOpponent, type EvOption, type ReadySeat } from './botEv';
import { type Action, type GameState, type PlayerState, drawsLeft, legalActions } from './game';
import type { Meld } from './meld';
import { createRng } from './rng';
import { playsLigu } from './rules';
import { prevailingWindKind, seatWindKind } from './scoring';
import { isHonorKind, KIND_DRAGON, KIND_WIND, kindOf, NUM_PLAY_KINDS, NUM_TILES, rankOfKind, type Kind, type TileId } from './tiles';

/** Kinds not visible to `seat`: 4 copies minus own hand, own melds, others' exposed melds, discards and the pending tile. */
export function unseenCounts(s: GameState, seat: number): Counts {
  const unseen = new Array<number>(NUM_PLAY_KINDS).fill(4);
  const see = (t: TileId) => {
    const k = kindOf(t);
    if (k < NUM_PLAY_KINDS) unseen[k]--;
  };
  for (let i = 0; i < 4; i++) {
    const p = s.players[i];
    if (i === seat) p.hand.forEach(see);
    // Another seat's concealed kong is face down: the player knows a kong is there, not what it is.
    for (const m of p.melds) if (i === seat || !m.concealed) m.tiles.forEach(see);
    p.discards.forEach(see);
  }
  // A discarded tile is already in its discarder's pool. Only an added-kong tile is newly revealed
  // (it is still in the kong-er's hand, which other seats cannot see).
  if (s.pending && s.pending.kind === 'addedKong' && seat !== s.pending.from) see(s.pending.tile);
  return unseen;
}

/**
 * Drawable tiles left counted from what `seat` sees, without the wall: the tiles it has not seen, less those
 * the other seats hold face down (16 less 3 per set, and the four of each concealed kong), plus the bonus
 * tiles nobody has banked, less the dead wall. At any table dealt by the rules this is `drawsLeft`
 * (bots.test.ts checks it at every decision of whole hands); it is how a table built without a wall (a
 * puzzle's table, rebuilt from what the puzzle shows) still has a count.
 */
export function drawsFromSight(s: GameState, seat: number): number {
  let hidden = unseenCounts(s, seat).reduce((a, b) => a + b, 0);
  let banked = 0;
  for (let i = 0; i < 4; i++) {
    const p = s.players[i];
    banked += p.flowers.length;
    if (i === seat) continue;
    hidden -= TOTAL_SETS * 3 + 1 - 3 * p.melds.length;
    for (const m of p.melds) if (m.concealed) hidden -= m.tiles.length;
  }
  return Math.max(0, hidden + (NUM_TILES - 4 * NUM_PLAY_KINDS - banked) - s.rules.deadWallSize);
}

/** Drawable tiles left as the bots count them: `drawsLeft`, or `drawsFromSight` at a table without a wall. */
export function drawsSeen(s: GameState, seat: number): number {
  const d = drawsLeft(s);
  return Number.isFinite(d) ? d : drawsFromSight(s, seat);
}

export interface DiscardAdvice {
  tile: TileId;
  kind: Kind;
  shanten: number;
  acceptance: number;
  accepts: Kind[];
  /** Estimated chance of dealing in (放槍) with this kind, summed over opponents: 0 is safe. */
  danger: number;
  score: number;
  /** Present when 嚦咕嚦咕 is strictly nearer than five sets and a pair after this discard. */
  ligu?: true;
  /** At a table that plays 嚦咕嚦咕: the distance discards are compared by (`DiscardOption.rank`). */
  rank?: number;
  /**
   * What `score` holds besides speed, so the coach can say why a tile that keeps fewer improving tiles
   * ranks first: the points taken off for the expected cost of dealing in (Club's lean, 0 while nobody
   * looks close to ready; Pro: its chance of dealing in with the tile times what that would cost).
   */
  safety: number;
  /**
   * Pro: its chance of winning the hand after this discard, which counts the tiles kept by how often other
   * players' discards bring them, times what a win is worth (`winPoints`); and that if the tile does not
   * deal in (`speed`, `winPoints` × (1 − `danger`)).
   */
  winPoints?: number;
  speed?: number;
  /**
   * Pro: the two factors of `winPoints`: its chance of winning the hand after this discard, and what a win is worth
   * in points (for a discard that leaves the hand ready, that wait's own value, `readyWinValue`).
   */
  winChance?: number;
  winValue?: number;
}

/** Honours that score for `seat` this hand: seat wind, prevailing wind and the three dragons. */
export function valueKinds(s: GameState, seat: number): Set<Kind> {
  return new Set([seatWindKind(seat, s.dealerSeat), prevailingWindKind(s.prevailingWind), KIND_DRAGON, KIND_DRAGON + 1, KIND_DRAGON + 2]);
}

/** 台 a pong of `kind` is worth to `seat`: 1 per dragon, seat wind and prevailing wind (東 for the East-round dealer is 2). */
export function honourTai(s: GameState, seat: number, kind: Kind): number {
  if (!isHonorKind(kind)) return 0;
  if (kind >= KIND_DRAGON) return 1;
  return (kind === seatWindKind(seat, s.dealerSeat) ? 1 : 0) + (kind === prevailingWindKind(s.prevailingWind) ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Reading the opponents (only what the table shows)
// ---------------------------------------------------------------------------

/**
 * Chance that a seat is ready (聽牌), by exposed sets (rows, concealed kongs included) and the
 * number of tiles in its discard row (columns, the last one covers 14 and more). Measured on
 * Club-bot tables (`calib-*` seeds, 600 hands, about 90,000 readings) and smoothed so it never
 * falls as the row grows. Five sets exposed leave a single tile, which is always a wait.
 */
const TENPAI_TABLE: readonly (readonly number[])[] = [
  [0, 0, 0.003, 0.02, 0.045, 0.07, 0.12, 0.18, 0.25, 0.32, 0.38, 0.48, 0.56, 0.6, 0.62],
  [0, 0, 0.007, 0.024, 0.04, 0.062, 0.11, 0.15, 0.22, 0.26, 0.3, 0.4, 0.55, 0.65, 0.72],
  [0.05, 0.08, 0.08, 0.12, 0.16, 0.2, 0.31, 0.38, 0.42, 0.5, 0.53, 0.55, 0.63, 0.67, 0.7],
  [0.4, 0.4, 0.4, 0.41, 0.42, 0.44, 0.46, 0.52, 0.6, 0.62, 0.7, 0.75, 0.8, 0.8, 0.8],
  [0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.92, 0.92, 0.93, 0.95, 0.95, 0.95, 0.95],
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
];

/**
 * Chance that a suited kind is one of a ready hand's winning tiles, by rank (1–9), before the
 * table read below. Measured as the table above (a ready hand averages 1.55 winning kinds).
 */
const WAIT_BY_RANK = [0, 0.054, 0.071, 0.097, 0.096, 0.096, 0.096, 0.097, 0.071, 0.054];
/** Multiplier by how many copies of the kind are still unseen (0–3) for a suited kind. */
const WAIT_UNSEEN_SUITED = [0.35, 0.45, 0.75, 1.3];
/** An honour only completes a pair or a pong: chance by unseen copies (0–3). A dead honour cannot win. */
const WAIT_HONOUR = [0, 0.004, 0.018, 0.025];
/** The kind is in the seat's own discard row (熟張): measured 0.002 against 0.076 otherwise. */
const OWN_DISCARD_FACTOR = 0.03;
/** Another seat threw the kind after this seat's last discard and it did not win: measured 0.005 against 0.066. */
const PASSED_FACTOR = 0.07;
/** A tile three away was thrown by the seat (筋): a 1 or 9 behind a 4 or 6, and so on, measured per rank. */
const SUJI_FACTOR = [1, 0.2, 0.6, 0.85, 0.75, 0.75, 0.75, 0.85, 0.6, 0.2];
/** Both sides of a 4, 5 or 6 thrown (4 behind 1 and 7). */
const SUJI_BOTH_FACTOR = 0.5;

export interface OpponentRead {
  seat: number;
  /** Estimated chance this seat is ready (聽牌): 0 for the reader's own seat. */
  tenpai: number;
  /** Estimated 台 of this seat's win against the reader (dealer items included when they apply). */
  valueTai: number;
  /** The suit (0 萬, 1 筒, 2 條) its exposed sets and discards point to as a flush, or -1. */
  flushSuit: number;
  /** Kinds this seat has thrown itself. */
  ownDiscards: boolean[];
  /** Kinds other seats threw after this seat's last discard: it would have won on them if it could. */
  passed: boolean[];
}

const suitOf = (k: Kind): number => (k < KIND_WIND ? Math.floor(k / 9) : -1);

/**
 * The suit a seat looks to be collecting for a flush (混一色 / 清一色), or -1. Every exposed suited
 * set is in that suit and its discards almost avoid it; with no exposed set, a long row with none
 * of that suit at all.
 */
function readFlush(p: PlayerState): number {
  // Another seat's concealed kong is face down, so only exposed sets are read.
  const meldSuits = new Set(p.melds.filter((m) => !m.concealed).map((m) => suitOf(kindOf(m.tiles[0]))).filter((x) => x >= 0));
  const bySuit = [0, 0, 0];
  for (const t of p.discards) if (suitOf(kindOf(t)) >= 0) bySuit[suitOf(kindOf(t))]++;
  const n = p.discards.length;
  if (meldSuits.size === 1 && p.melds.length >= 2) {
    const s = [...meldSuits][0];
    return n >= 4 && bySuit[s] <= Math.floor(n * 0.15) ? s : -1;
  }
  if (meldSuits.size === 0 && n >= 10) {
    const empty = [0, 1, 2].filter((s) => bySuit[s] === 0);
    return empty.length === 1 ? empty[0] : -1;
  }
  return -1;
}

/** What the reader at `seat` can tell about each other seat. Uses public information only. */
export function readOpponents(s: GameState, seat: number): OpponentRead[] {
  const rules = s.rules;
  const dealerExtra = rules.dealerTai + rules.dealerStreakTai * s.dealerStreak;
  return s.players.map((p, i) => {
    const ownDiscards = new Array<boolean>(NUM_PLAY_KINDS).fill(false);
    const passed = new Array<boolean>(NUM_PLAY_KINDS).fill(false);
    if (i === seat) return { seat: i, tenpai: 0, valueTai: 0, flushSuit: -1, ownDiscards, passed };
    for (const t of p.discards) ownDiscards[kindOf(t)] = true;
    // Seats after `i` and before the reader in turn order have each thrown once since `i` last did.
    for (let j = (i + 1) % 4; j !== seat; j = (j + 1) % 4) {
      const d = s.players[j].discards;
      if (d.length > 0) passed[kindOf(d[d.length - 1])] = true;
    }
    const melds = Math.min(5, p.melds.length);
    const row = TENPAI_TABLE[melds];
    const tenpai = row[Math.min(row.length - 1, p.discards.length)];
    const flushSuit = readFlush(p);
    // A typical win is about 1.5 台 before patterns; exposed value pongs and a flush add to it.
    let valueTai = 1.5 + (flushSuit >= 0 ? 3 : 0);
    for (const m of p.melds) {
      if (m.type === 'chow' || m.concealed) continue;
      valueTai += honourTai(s, i, kindOf(m.tiles[0]));
    }
    if (i === s.dealerSeat || seat === s.dealerSeat) valueTai += dealerExtra;
    return { seat: i, tenpai, valueTai, flushSuit, ownDiscards, passed };
  });
}

/** Chance that `kind` is one of `r`'s winning tiles if that seat is ready (Club's read). */
export function waitChance(r: OpponentRead, kind: Kind, unseen: Counts): number {
  const left = Math.max(0, Math.min(3, unseen[kind]));
  let w: number;
  if (isHonorKind(kind)) {
    w = WAIT_HONOUR[left];
    if (r.flushSuit >= 0) w *= 1.5;
  } else {
    const rank = rankOfKind(kind);
    w = WAIT_BY_RANK[rank] * WAIT_UNSEEN_SUITED[left];
    const below = rank > 3 && r.ownDiscards[kind - 3];
    const above = rank < 7 && r.ownDiscards[kind + 3];
    if (below && above) w *= SUJI_BOTH_FACTOR;
    else if (below || above) w *= SUJI_FACTOR[rank];
    if (r.flushSuit >= 0) w *= suitOf(kind) === r.flushSuit ? 2.5 : 0.25;
  }
  if (r.ownDiscards[kind]) w *= OWN_DISCARD_FACTOR;
  if (r.passed[kind]) w *= PASSED_FACTOR;
  return Math.min(1, w);
}

/** Estimated chance that throwing `kind` deals in, summed over the other seats. */
export function dealInRisk(kind: Kind, reads: readonly OpponentRead[], unseen: Counts): number {
  let total = 0;
  for (const r of reads) if (r.tenpai > 0) total += r.tenpai * waitChance(r, kind, unseen);
  return total;
}

/** Expected points lost by throwing `kind`: each seat's deal-in chance times what its win would cost. */
function dealInCost(s: GameState, kind: Kind, reads: readonly OpponentRead[], unseen: Counts): number {
  let total = 0;
  for (const r of reads) if (r.tenpai > 0) total += r.tenpai * waitChance(r, kind, unseen) * (s.rules.basePoints + s.rules.taiPoints * r.valueTai);
  return total;
}

// ---------------------------------------------------------------------------
// Own hand: speed and value
// ---------------------------------------------------------------------------

/**
 * Tuning knobs of the Pro and Club evaluation. Tuned on seed prefix `tune` and reported on other
 * prefixes (see `scripts/simulate.ts`); exported so the tuning runs can vary them.
 */
export const BOT_WEIGHTS = {
  /** Club: score points per point of expected deal-in cost (a light lean only)... */
  clubDefence: 3,
  /** ...against seats it reads as likely ready (as the old Club defence: exposed sets and a long row). */
  clubDefenceTenpai: 0.5,
  /**
   * Pro: weight of the deal-in terms of its expected-points ranking (`rankDiscardsEv`). Each seat's
   * chance of winning on the tile, at what that win would cost, is counted at this share; the danger the
   * hint and the review report is the read itself. 0 ranks by speed and Club's tie-breaks only (the gate's
   * "without the terms" series); 1 counts the read as it stands. Half weight looked better one deviation
   * at a time on one set of tuning seeds and not on another, and over 8,000 paired hands of whole play
   * (together with the value honours kept counted in what a win is worth) it was not ahead of 1
   * (docs/ARCHITECTURE.md), so the read counts in full.
   */
  proDanger: 1,
  /**
   * Pro stays concealed (門清) rather than claim from this shanten or closer (Club: 1). At 0 Pro
   * only refuses claims once ready; the old value 2 made the paid Pro lose to the free Club.
   */
  proConcealedShanten: 0,
  /**
   * Every tier: 1 weighs 嚦咕嚦咕 (seven pairs and a triplet) beside five sets and a pair at a table that
   * plays it (`liguFor`); 0 leaves the bots blind to it, as they were before, for the paired comparison
   * (`npm run sim -- --ligu`). It changes nothing at a table that does not play the hand.
   */
  ligu: 1,
  /**
   * 嚦咕嚦咕 is followed only when it is more than this many steps nearer than five sets and a pair
   * (`liguPath`): five sets and a pair can also be built from other players' discards, so at equal
   * distance it is the faster hand. At 0 (follow whichever is nearer) Club lost 2.71 points a hand to
   * the same Club blind to 嚦咕嚦咕 over 4,000 paired hands (behind at 95%); 1 was chosen on seed
   * prefix `u11tune` and reported on `u11report` (docs/ARCHITECTURE.md).
   */
  liguMargin: 1,
  /**
   * Beginner's margin: it follows 嚦咕嚦咕 only when that is more than three steps nearer. Its loose discards
   * and its grabbed claims almost never finish seven pairs and a triplet, so following it costs points: at a
   * margin of 1, 1.69 a hand against the same Beginner blind to the hand on the eighth assessment's 2,000
   * hands, and at 2, 0.25 a hand on 4,000 held-out hands (`u21rep-ligu`), both behind at 95%. 3 is reported
   * on `u21rep2-ligu` (docs/ARCHITECTURE.md).
   */
  liguMarginBeginner: 3,
  /**
   * Pro: 1 values each discard that leaves the hand ready by its own wait (`readyWinValue`: every live winning tile
   * scored by the table's scorer, won on a discard and self-drawn, weighted by how often it comes); 0 uses one
   * value for the whole hand (`winValue`), as Pro did before. Research only: 0 is the previous Pro, kept to measure
   * this part against it (`PRO_READY_OFF` in test/helpers/gate.ts, the `pro-previous` seat of scripts/simulate.ts).
   * Registered and run on `holdout-r12` (docs/ARCHITECTURE.md): level with the previous Pro, and the coach then
   * agrees with the value puzzles.
   */
  proReadyValue: 1,
};

/** How many steps nearer 嚦咕嚦咕 must be for `skill` to follow it (Club and Pro, and the coach: `liguMargin`). */
export function liguMarginOf(skill?: BotSkill): number {
  return skill === 'beginner' ? BOT_WEIGHTS.liguMarginBeginner : BOT_WEIGHTS.liguMargin;
}

/** Whether `seat` weighs 嚦咕嚦咕: the table plays it, the bots are not blind to it and the hand has no melds. */
export function liguFor(s: GameState, seat: number): boolean {
  return playsLigu(s.rules) && BOT_WEIGHTS.ligu > 0 && s.players[seat].melds.length === 0;
}

/** True when `seat` weighs 嚦咕嚦咕 and it is nearer than five sets and a pair, by more than `skill`'s margin, for the hand as it stands. */
export function followsLigu(s: GameState, seat: number, skill?: BotSkill): boolean {
  return liguFor(s, seat) && liguPath(countsFromKinds(s.players[seat].hand.map(kindOf)), TOTAL_SETS, liguMarginOf(skill)).ligu;
}

/** Rank every discard for the player whose turn it is. Highest score first. */
export function rankDiscards(s: GameState, seat: number, skill: BotSkill = 'club'): DiscardAdvice[] {
  if (skill === 'pro') return rankDiscardsEv(s, seat);
  const p = s.players[seat];
  const setsNeeded = TOTAL_SETS - p.melds.length;
  const counts = countsFromKinds(p.hand.map(kindOf));
  const unseen = unseenCounts(s, seat);
  const options = discardOptions(counts, setsNeeded, unseen, liguFor(s, seat) ? liguMarginOf(skill) : undefined);
  const defend = skill !== 'beginner';
  const reads = defend ? readOpponents(s, seat) : [];
  const threatened = reads.some((r) => r.tenpai > 0);
  // Club leans away from danger a little; a Beginner does not.
  const lean = threatened && skill === 'club' ? BOT_WEIGHTS.clubDefence : 0;
  const leanOn = reads.filter((r) => r.tenpai > 0 && r.tenpai >= BOT_WEIGHTS.clubDefenceTenpai);
  const out: DiscardAdvice[] = [];
  for (const o of options) {
    const tile = p.hand.find((t) => kindOf(t) === o.kind)!;
    let score = -(o.rank ?? o.shanten) * 1000 + o.acceptance * 10;
    score += tieBreak(s, seat, o.kind, unseen, skill);
    const risk = defend ? dealInRisk(o.kind, reads, unseen) : 0;
    // The lean is also kept apart (`safety`); `score` adds it exactly as before.
    let safety = 0;
    if (lean > 0) {
      const cost = lean * dealInCost(s, o.kind, leanOn, unseen);
      score -= cost;
      safety += cost;
    }
    const advice: DiscardAdvice = { tile, kind: o.kind, shanten: o.shanten, acceptance: o.acceptance, accepts: o.accepts, danger: risk, score, safety };
    if (o.ligu) advice.ligu = true;
    if (o.rank !== undefined) advice.rank = o.rank;
    out.push(advice);
  }
  return out.sort((a, b) => b.score - a.score || a.kind - b.kind);
}

/**
 * Club's tie-breaks between tiles of equal speed, in score points (10 are one tile of acceptance): throw
 * isolated honours and terminals first, but keep honours that score (the more 台 a pong of it is worth,
 * the longer it stays; 東 as the East-round dealer is worth 2), and tiles with fewer unseen copies go
 * before the rest.
 */
function tieBreak(s: GameState, seat: number, kind: Kind, unseen: Counts, skill: BotSkill): number {
  let score = 0;
  if (isHonorKind(kind)) score += skill !== 'beginner' ? 3 - 3 * honourTai(s, seat, kind) : 3;
  else if (rankOfKind(kind) === 1 || rankOfKind(kind) === 9) score += 2;
  score += (4 - unseen[kind]) * 1;
  return score;
}

/**
 * What Pro reads of the table at `seat`'s discard, besides its own hand: the tiles it has not seen, the
 * draws left and each opponent's read (its chances of being ready and of waiting on each kind, and what a
 * deal-in to it costs). The tables after each claim on offer differ only in the seat's own hand and sets,
 * so the claim tie-break reads the table once for all of them (`chooseAction`).
 */
export interface ProTableRead {
  unseen: Counts;
  draws: number;
  opponents: EvOpponent[];
}

export function readTableForPro(s: GameState, seat: number): ProTableRead {
  const unseen = unseenCounts(s, seat);
  const reads = readOpponents(s, seat);
  const draws = drawsSeen(s, seat);
  const opponents: EvOpponent[] = [];
  for (const r of reads) {
    if (r.seat === seat) continue;
    const q = s.players[r.seat];
    const pub = { discards: q.discards.map(kindOf), melds: q.melds, flush: r.flushSuit >= 0 };
    const ctx = waitContext(pub, r, valueKinds(s, r.seat));
    const cache = new Map<Kind, number>();
    const wait = (k: Kind): number => {
      let w = cache.get(k);
      if (w === undefined) {
        w = waitChanceEv(ctx, k, unseen);
        cache.set(k, w);
      }
      return w;
    };
    opponents.push({ tenpai: tenpaiChance(pub, draws), tableTenpai: r.tenpai, wait, cost: s.rules.basePoints + s.rules.taiPoints * r.valueTai });
  }
  return { unseen, draws, opponents };
}

/** What Pro reads of `seat` to value a ready hand's waits (`readyWinValue`): the rules, the seats, its sets and flowers. */
export function readySeat(s: GameState, seat: number): ReadySeat {
  const p = s.players[seat];
  return { rules: s.rules, seat, dealerSeat: s.dealerSeat, dealerStreak: s.dealerStreak, prevailingWind: s.prevailingWind, melds: p.melds, flowers: p.flowers.map(kindOf) };
}

/**
 * Pro's ranking (`botEv.ts`): the nearest distance to ready first (it never steps back from it), then the
 * most expected points, then the lowest kind, so the top pick is deterministic and the coach's discard is
 * the hint's. A discard that leaves the hand ready is valued by its own wait (`readyWinValue`), any other by one value
 * for the hand (`winValue`). `score` is −distance × 10,000 plus the expected points; `danger` the chance of dealing in
 * with the tile; `safety` the points that chance costs; `acceptance` stays the plain count of improving
 * copies, as the coach's texts state it. `table` is what Pro reads of the rest of the table.
 */
export function rankDiscardsEv(s: GameState, seat: number, table: ProTableRead = readTableForPro(s, seat)): DiscardAdvice[] {
  const p = s.players[seat];
  const setsNeeded = TOTAL_SETS - p.melds.length;
  const counts = countsFromKinds(p.hand.map(kindOf));
  const { unseen, draws, opponents } = table;
  const options = discardOptions(counts, setsNeeded, unseen, liguFor(s, seat) ? liguMarginOf('pro') : undefined);
  const dealer = seat === s.dealerSeat;
  const values = evaluateDiscards({
    counts,
    options,
    unseen,
    draws,
    value: winValue(s.rules, dealer),
    ready: BOT_WEIGHTS.proReadyValue > 0 ? readySeat(s, seat) : undefined,
    opponents,
    tieBreak: (k) => tieBreak(s, seat, k, unseen, 'pro') / 10,
    danger: BOT_WEIGHTS.proDanger,
    allowChi: s.rules.allowChi,
  });
  const ev = new Map(values.map((v) => [v.kind, v]));
  const out: DiscardAdvice[] = options.map((o, i) => {
    const v = values[i];
    const advice: DiscardAdvice = {
      tile: p.hand.find((t) => kindOf(t) === o.kind)!,
      kind: o.kind,
      shanten: o.shanten,
      acceptance: o.acceptance,
      accepts: o.accepts,
      danger: v.dealIn,
      score: -v.distance * 1e4 + v.ev,
      safety: v.dealInPoints,
      winPoints: v.winChance * v.value,
      speed: v.speed,
      winChance: v.winChance,
      winValue: v.value,
    };
    if (o.ligu) advice.ligu = true;
    if (o.rank !== undefined) advice.rank = o.rank;
    return advice;
  });
  const of = (a: DiscardAdvice): EvOption => ev.get(a.kind)!;
  // Expected points are compared to a millionth of a point, so that rounding noise never decides a tie.
  const key = (a: DiscardAdvice): number => Math.round(of(a).ev * 1e6);
  out.sort((a, b) => of(a).distance - of(b).distance || key(b) - key(a) || a.kind - b.kind);
  return out;
}

/** Shanten of `seat`'s hand as it stands; at a 嚦咕嚦咕 table, on the path `skill` follows (`liguPath`). */
export function currentShanten(s: GameState, seat: number, skill?: BotSkill): number {
  const p = s.players[seat];
  const counts = countsFromKinds(p.hand.map(kindOf));
  return liguFor(s, seat) ? liguPath(counts, TOTAL_SETS - p.melds.length, liguMarginOf(skill)).shanten : shanten(counts, TOTAL_SETS - p.melds.length);
}

/** Shanten of the hand after taking a claim and then making its best discard (a pass: as it stands, for `skill`). */
export function shantenAfterClaim(s: GameState, seat: number, action: Action, skill?: BotSkill): number {
  const p = s.players[seat];
  const pending = s.pending!;
  const k = kindOf(pending.tile);
  let hand = p.hand.map(kindOf);
  let melds = p.melds.length;
  if (action.type === 'pong') {
    let removed = 0;
    hand = hand.filter((x) => (x === k && removed < 2 ? (removed++, false) : true));
    melds++;
  } else if (action.type === 'kong') {
    hand = hand.filter((x) => x !== k);
    melds++;
    // Kong draws a replacement: approximate by treating hand as 3n+1 and returning shanten directly.
    return shanten(countsFromKinds(hand), TOTAL_SETS - melds);
  } else if (action.type === 'chi') {
    const [a, b] = action.tiles.map(kindOf);
    hand = removeOne(removeOne(hand, a), b);
    melds++;
  } else return currentShanten(s, seat, skill);
  // hand now has 3n+1 tiles for the new meld count: shanten() accepts that size.
  return shanten(countsFromKinds(hand), TOTAL_SETS - melds);
}

function removeOne(arr: Kind[], k: Kind): Kind[] {
  const i = arr.indexOf(k);
  if (i < 0) return arr;
  const out = arr.slice();
  out.splice(i, 1);
  return out;
}

export type BotSkill = 'beginner' | 'club' | 'pro';

/** The skill the coach (hints) and the post-hand review both use, so their advice agrees. */
export const COACH_SKILL: BotSkill = 'pro';

export interface BotOptions {
  /** Claim pongs/chis only when they reduce shanten (default true). */
  greedyClaims?: boolean;
  /** Keep the hand concealed when already close to winning (default true). */
  valueConcealed?: boolean;
  /** Seed for tie-breaking randomness so bots do not play identically. */
  seed?: string;
  /**
   * Playing strength. `beginner` adds noise and ignores defence, `club` is the
   * plain heuristic, `pro` weighs defence and hand value more heavily.
   */
  skill?: BotSkill;
}

/**
 * The three tiers as the app names them. `rating` only orders the tiers (it is not a measured
 * strength and is shown nowhere): the measured gap between Pro and Club is in `docs/ARCHITECTURE.md`
 * and is checked by the gate (`npm run sim -- --gate`).
 */
export const BOT_SKILLS: Record<BotSkill, { label: string; labelZh: string; description: string; rating: number }> = {
  beginner: { label: 'Beginner', labelZh: '新手', description: 'Makes efficiency mistakes and never folds. Good for learning the flow.', rating: 800 },
  club: { label: 'Club player', labelZh: '牌友', description: 'Solid tile efficiency, claims when it helps, and leans away from a player who looks ready.', rating: 1400 },
  pro: {
    label: 'Pro',
    labelZh: '高手',
    description:
      "Weighs every discard in points: how fast it makes the hand, counting the tiles it can claim from other players’ discards, against the chance of dealing into a player who looks ready. Once a discard leaves it ready, it also weighs what a win on each wait would pay, not only how many tiles are left. It never breaks up its hand to fold; two or more tiles from ready, it dealt in on 1.5% of hands against Club’s 2.7% (8,000 paired hands). Over six test runs of 8,000 paired hands each, 48,000 in all, it scored 6.7 points a hand more than Club (95% interval 4.9 to 8.5). Those figures were measured before it compared waits, a change that played level with the version measured. It plays by the policy the coach’s advice comes from.",
    rating: 1900,
  },
};

/** Decide an action for `seat`, or null if it is not their move. */
export function chooseAction(s: GameState, seat: number, opts: BotOptions = {}): Action | null {
  const actions = legalActions(s, seat);
  if (actions.length === 0) return null;
  const rng = createRng(`${opts.seed ?? 'bot'}:${s.handNumber}:${s.turnCounter}:${seat}`);

  if (actions.some((a) => a.type === 'hu')) return { type: 'hu' };

  if (s.phase === 'discard') {
    const before = currentShanten(s, seat, opts.skill ?? 'club');
    // A kong is a meld: it ends a 嚦咕嚦咕, so while that is the nearer path it must bring the hand closer.
    const ligu = followsLigu(s, seat, opts.skill ?? 'club');
    // Concealed/added kong when it does not hurt the shape.
    for (const a of actions) {
      if (a.type !== 'kong') continue;
      const p = s.players[seat];
      const k = kindOf(a.tile);
      const rest = p.hand.map(kindOf).filter((x) => x !== k);
      const inHand = p.hand.filter((t) => kindOf(t) === k).length;
      const after = inHand === 4 ? shanten(countsFromKinds(rest), TOTAL_SETS - p.melds.length - 1) : shanten(countsFromKinds(removeOne(p.hand.map(kindOf), k)), TOTAL_SETS - p.melds.length);
      // `before` is measured on a 3n+2 hand; the post-kong shape is 3n+1 for one fewer set.
      if (ligu ? after < before : after <= before) return a;
    }
    const skill = opts.skill ?? 'club';
    const ranked = rankDiscards(s, seat, skill);
    // Beginners pick among a wider band (acceptance mistakes rather than shanten ones). Pros always
    // take the top-ranked tile, with no random tie-break, so the coach's discard is the hint's best discard.
    const band = skill === 'beginner' ? 150 : skill === 'club' ? 5 : 0;
    if (band === 0) return { type: 'discard', tile: ranked[0].tile };
    let top = ranked.filter((r) => r.score >= ranked[0].score - band);
    // Club keeps its scoring honours whatever the random band holds: a value honour is thrown only
    // when every candidate is one (so the dealer does not throw 東 while holding a lone 北).
    if (skill === 'club') {
      const plain = top.filter((r) => honourTai(s, seat, r.kind) === 0);
      if (plain.length > 0) top = plain;
    }
    if (skill === 'beginner' && rng.next() < 0.25 && ranked.length > 1) top = ranked.slice(0, Math.min(ranked.length, 4));
    return { type: 'discard', tile: top[rng.int(top.length)].tile };
  }

  // Claim phase
  const skill = opts.skill ?? 'club';
  const greedy = opts.greedyClaims ?? true;
  const before = currentShanten(s, seat, skill);
  const p = s.players[seat];
  const concealed = p.melds.every((m) => m.concealed);
  // Any call ends a 嚦咕嚦咕: while it is the nearer path, call only to get strictly closer to ready.
  const ligu = followsLigu(s, seat, skill);
  // Stay concealed (門清) instead of calling when already this close: Club at one from ready, Pro only
  // once ready (`BOT_WEIGHTS.proConcealedShanten`), except for a kong that brings it no nearer, which
  // it passes at one from ready as Club does. Pro at 2 lost to Club; the CI gates (the recorded
  // decision replay in bots.test.ts and `npm run sim -- --gate`) fail if it goes back.
  const stayConcealed = (opts.valueConcealed ?? skill !== 'beginner') && concealed;
  const concealedFrom = (a: Action): number => (skill === 'pro' && a.type !== 'kong' ? BOT_WEIGHTS.proConcealedShanten : 1);
  // Beginners often grab a pong/chi, as long as it does not set them back.
  if (skill === 'beginner') {
    const harmless = (a: Action) => before - shantenAfterClaim(s, seat, a) >= 0;
    const grab = actions.find((a) => (a.type === 'pong' || a.type === 'kong') && harmless(a)) ?? actions.find((a) => a.type === 'chi' && harmless(a));
    if (grab && rng.next() < 0.4) return grab;
  }
  let best: { action: Action; gain: number } | null = null;
  const tied: Action[] = [];
  for (const a of actions) {
    if (a.type === 'pass' || a.type === 'hu') continue;
    const after = shantenAfterClaim(s, seat, a);
    if (ligu && after >= before) continue;
    let gain = before - after;
    if (a.type === 'kong') gain += 0.5; // extra tai and a replacement draw
    // Kongs included: a claimed kong (明槓) exposes the hand just as a pong does and loses 門清.
    if (stayConcealed && before <= concealedFrom(a)) gain -= 1;
    if (!greedy || gain > 0) {
      if (!best || gain > best.gain) {
        best = { action: a, gain };
        tied.length = 0;
      }
      if (gain === best.gain) tied.push(a);
    }
  }
  // Pro: when pongs or chows bring the hand equally near, take the one whose best discard after it is
  // worth the most expected points (the first on a tie).
  if (skill === 'pro' && tied.length > 1 && tied.every((a) => a.type === 'pong' || a.type === 'chi')) {
    let top = -Infinity;
    // Every claim takes the same tile from the same seat: the rest of the table reads the same after each.
    let table: ProTableRead | undefined;
    for (const a of tied) {
      const after = afterClaim(s, seat, a);
      table ??= readTableForPro(after, seat);
      const score = rankDiscardsEv(after, seat, table)[0].score;
      if (score > top + 1e-6) {
        top = score;
        best = { action: a, gain: best!.gain };
      }
    }
  }
  return best ? best.action : { type: 'pass' };
}

/** The table as `seat` would have it after taking the pending discard with a pong or chow, about to discard. */
function afterClaim(s: GameState, seat: number, a: Action): GameState {
  const pending = s.pending!;
  const p = s.players[seat];
  let use: TileId[];
  if (a.type === 'chi') use = [...a.tiles];
  else use = p.hand.filter((t) => kindOf(t) === kindOf(pending.tile)).slice(0, 2);
  const meld: Meld = { type: a.type === 'chi' ? 'chow' : 'pong', tiles: [...use, pending.tile], concealed: false, from: pending.from, claimed: pending.tile };
  const players = s.players.map((q, i) => {
    if (i === seat) return { ...q, hand: q.hand.filter((t) => !use.includes(t)), melds: [...q.melds, meld] };
    if (i === pending.from) return { ...q, discards: q.discards.slice(0, -1) };
    return q;
  });
  return { ...s, players, pending: undefined, phase: 'discard', turn: seat };
}

/** The coach's pick for `seat`: the move hints recommend and the review grades against. */
export function coachAction(s: GameState, seat: number): Action | null {
  return chooseAction(s, seat, { skill: COACH_SKILL, seed: 'coach' });
}
