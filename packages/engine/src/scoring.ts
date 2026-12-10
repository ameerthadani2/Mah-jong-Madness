/**
 * 台 (tai) scoring for Taiwanese 16-tile Mahjong.
 *
 * The scorer takes a `WinContext` describing how the hand was won, tries every
 * decomposition of the concealed tiles, and returns the highest-scoring one with
 * an itemised breakdown so the UI and the coach can explain the result.
 */
import { decompose, countsFromKinds, isLiguShape, waits, type Counts, type Decomposition, TOTAL_SETS } from './hand';
import { meldKind, type Meld } from './meld';
import { playsLigu, type RuleSet } from './rules';
import {
  isDragonKind,
  isHonorKind,
  isSuited,
  isWindKind,
  KIND_DRAGON,
  KIND_FLOWER,
  KIND_M1,
  KIND_P1,
  KIND_S1,
  KIND_WIND,
  kindOf,
  rankOfKind,
  suitOfKind,
  type Kind,
} from './tiles';

/** The two instant wins made from bonus tiles alone. */
export type FlowerWin = 'eight' | 'sevenRob';

export interface WinContext {
  rules: RuleSet;
  seat: number;
  dealerSeat: number;
  /** Number of consecutive hands the dealer has held (0 on the first). */
  dealerStreak: number;
  /** 0 = East round, 1 = South ... */
  prevailingWind: number;
  /** Concealed kinds, NOT including the winning tile. */
  concealed: Kind[];
  melds: Meld[];
  /** Bonus tiles held (kinds 34..41). */
  flowers: Kind[];
  winningTile: Kind;
  selfDrawn: boolean;
  /** Seat that discarded / was robbed, when not self-drawn. */
  fromSeat?: number;
  /** Won on the replacement tile after a kong (槓上開花). */
  afterKong?: boolean;
  /** Won on the replacement tile after a flower (花上自摸). */
  afterFlower?: boolean;
  /** Won by robbing an added kong (搶槓). */
  robbingKong?: boolean;
  /** Won on the very last drawable tile (海底撈月) or the last discard (河底撈魚). */
  lastTile?: boolean;
  /** Dealer wins on the initial deal (天胡). */
  heavenlyHand?: boolean;
  /** Non-dealer wins on their first draw before any claim (地胡). */
  earthlyHand?: boolean;
  /** Non-dealer wins on the dealer's first discard (人胡). */
  humanlyHand?: boolean;
  /**
   * An instant bonus-tile win with no hand shape: 八仙過海 (`'eight'`, this seat
   * banked all eight flowers) or 七搶一 (`'sevenRob'`, this seat held seven and
   * took the eighth from `fromSeat`). The concealed tiles are not scored.
   */
  flowerWin?: FlowerWin;
}

export interface TaiItem {
  key: string;
  nameZh: string;
  nameEn: string;
  tai: number;
}

export interface ScoreResult {
  /** Total 台 shown to players: the non-dealer items capped at `maxTai`, plus the dealer items. */
  tai: number;
  /** Sum of every item with no cap applied (used to pick the best decomposition). */
  taiUncapped: number;
  items: TaiItem[];
  /** Null for an incomplete hand, for flower wins (no hand shape) and for 嚦咕嚦咕 (seven pairs and a triplet, not five sets). */
  decomposition: Decomposition | null;
  /** The best decomposition's sets expressed uniformly with the exposed melds. */
  concealedSetTypes: Array<'chow' | 'pong'>;
  /** Set when the hand was won by 八仙過海 or 七搶一. */
  flowerWin?: FlowerWin;
  /** Set when the hand was scored as 嚦咕嚦咕 (seven pairs and a triplet). */
  ligu?: true;
}

/** Item keys for 莊家 and 連莊 台, which are settled per transaction and sit outside the `maxTai` cap. */
export const DEALER_KEYS: ReadonlySet<string> = new Set(['dealer', 'dealer_streak']);

/** A hand's 台 without dealer items, capped at `rules.maxTai` (0 = no cap). */
export function cappedTai(rules: RuleSet, taiWithoutDealer: number): number {
  return rules.maxTai > 0 ? Math.min(taiWithoutDealer, rules.maxTai) : taiWithoutDealer;
}

const T = (key: string, nameZh: string, nameEn: string, tai: number): TaiItem => ({ key, nameZh, nameEn, tai });

/** Seat wind kind for a seat given the dealer (dealer is 東). */
export function seatWindKind(seat: number, dealerSeat: number): Kind {
  return KIND_WIND + ((seat - dealerSeat + 4) % 4);
}

export function prevailingWindKind(prevailingWind: number): Kind {
  return KIND_WIND + prevailingWind;
}

export function scoreWin(ctx: WinContext): ScoreResult {
  return scoreWinGivenWaits(ctx);
}

/**
 * The hand's live waits before the win, as 獨聽 reads them: the kinds that would complete the concealed tiles, a kind
 * skipped when the player's own tiles (concealed plus own melds) hold all four copies. They depend only on the
 * concealed tiles, the melds and the rules, not on the winning tile or how it was won.
 */
export function liveWaitsBeforeWin(ctx: Pick<WinContext, 'concealed' | 'melds' | 'rules'>): Kind[] {
  const ownMeldCounts = countsFromKinds(ctx.melds.flatMap((m) => m.tiles.map(kindOf)));
  return waits(countsFromKinds(ctx.concealed), TOTAL_SETS - ctx.melds.length, ownMeldCounts, playsLigu(ctx.rules));
}

/**
 * The scorer's reading of a winning hand's tiles, which does not depend on how the tile was won: its counts with the
 * winning tile, the sets it still needs, every five-set decomposition and whether it is 嚦咕嚦咕.
 */
interface WinShape {
  counts: Counts;
  setsNeeded: number;
  decomps: Decomposition[];
  ligu: boolean;
}

function winShape(ctx: Pick<WinContext, 'concealed' | 'melds' | 'rules' | 'winningTile'>): WinShape {
  const counts = countsFromKinds([...ctx.concealed, ctx.winningTile]);
  const setsNeeded = TOTAL_SETS - ctx.melds.length;
  return { counts, setsNeeded, decomps: decompose(counts, setsNeeded), ligu: playsLigu(ctx.rules) && isLiguShape(counts, setsNeeded) };
}

/** The best-scoring reading of `shape` won as `ctx` says; `liveWaits` as `scoreWinGivenWaits` takes them. */
function scoreShape(ctx: WinContext, shape: WinShape, liveWaits: readonly Kind[] | undefined): ScoreResult {
  const { counts, setsNeeded, decomps, ligu } = shape;
  if (decomps.length === 0 && !ligu) {
    return { tai: 0, taiUncapped: 0, items: [], decomposition: null, concealedSetTypes: [] };
  }
  let best: ScoreResult | null = null;
  const live = decomps.length > 0 ? (liveWaits ?? liveWaitsBeforeWin(ctx)) : [];
  for (const d of decomps) {
    const r = scoreDecomposition(ctx, d, setsNeeded, live);
    // Compare uncapped totals so the cap never hides the genuinely better reading.
    if (!best || r.taiUncapped > best.taiUncapped) best = r;
  }
  // A hand that is both five sets and a pair and 嚦咕嚦咕 scores the better reading; a tie keeps five sets.
  if (ligu) {
    const r = scoreLigu(ctx, counts);
    if (!best || r.taiUncapped > best.taiUncapped) best = r;
  }
  return best!;
}

/**
 * `scoreWin`, with the hand's live waits (`liveWaitsBeforeWin` of the same concealed tiles, melds and rules) given
 * when the caller already has them. Omitted, they are found once, and only if the hand has a five-set reading to
 * score. The result is the same either way.
 */
export function scoreWinGivenWaits(ctx: WinContext, liveWaits?: readonly Kind[]): ScoreResult {
  if (ctx.flowerWin) return scoreFlowerWin(ctx, ctx.flowerWin);
  return scoreShape(ctx, winShape(ctx), liveWaits);
}

/**
 * The same win scored both ways, as two `scoreWin` calls would score it: on a discard from `fromSeat`, and
 * self-drawn. The hand's tiles are read once for both. Pro's ready-hand value (`readyWaits` in botEv.ts) scores every
 * winning kind of a wait both ways, and passes the hand's live waits (`liveWaitsBeforeWin`), the same for all of
 * them. Not for flower wins.
 */
export function scoreWinBothWays(
  ctx: Omit<WinContext, 'selfDrawn' | 'fromSeat' | 'flowerWin'>,
  fromSeat: number,
  liveWaits?: readonly Kind[],
): { discard: ScoreResult; selfDrawn: ScoreResult } {
  const shape = winShape(ctx);
  return { discard: scoreShape({ ...ctx, selfDrawn: false, fromSeat }, shape, liveWaits), selfDrawn: scoreShape({ ...ctx, selfDrawn: true }, shape, liveWaits) };
}

/**
 * 嚦咕嚦咕 (seven pairs and a triplet, fully concealed). `liguTai` includes 門清, so no 門清 or 門清自摸
 * is added; a self-draw adds the ordinary 自摸. It takes no wait 台 and no shape items (平胡, 碰碰胡,
 * 暗刻 counts); the flushes, its triplet's value (a dragon, the seat or prevailing wind), flowers, the
 * situational items and the dealer items add as usual. It is a pattern hand: 天胡 / 地胡 / 人胡 add to it
 * and absorb the 自摸, the replacement-tile wins and 海底 / 河底, as they do for any hand.
 */
function scoreLigu(ctx: WinContext, counts: Counts): ScoreResult {
  const items: TaiItem[] = [];
  const limit = limitDealItem(ctx);
  const limitDeal = limit !== null;
  if (limit) items.push(limit);
  items.push(T('ligu', '嚦咕嚦咕', 'Seven Pairs and a Triplet', ctx.rules.liguTai));
  const flush = flushItem([...ctx.concealed, ctx.winningTile]);
  if (flush) items.push(flush);
  const triplet = counts.findIndex((n) => n === 3);
  items.push(...valuePongItems(ctx, [triplet as Kind], 0, 0));
  if (ctx.selfDrawn && !limitDeal) items.push(T('self_draw', '自摸', 'Self-Draw', 1));
  items.push(...flowerItems(ctx));
  items.push(...situationalItems(ctx, limitDeal));
  items.push(...dealerItems(ctx));
  return { ...totals(ctx.rules, items), items, decomposition: null, concealedSetTypes: [], ligu: true };
}

/** 字一色, 清一色 or 混一色 for a hand's tiles (melds included), or null. */
function flushItem(allKinds: readonly Kind[]): TaiItem | null {
  const suitsUsed = new Set(allKinds.filter(isSuited).map(suitOfKind));
  const hasHonors = allKinds.some(isHonorKind);
  if (suitsUsed.size === 0 && hasHonors) return T('all_honors', '字一色', 'All Honours', 16);
  if (suitsUsed.size === 1 && !hasHonors) return T('full_flush', '清一色', 'Full Flush', 8);
  if (suitsUsed.size === 1 && hasHonors) return T('half_flush', '混一色', 'Half Flush', 4);
  return null;
}

/**
 * 台 for dragon and value-wind pongs (kongs included). Individual dragons are subsumed by 大三元 and
 * individual winds by 大四喜, so callers pass how many dragon and wind pongs the hand holds.
 */
function valuePongItems(ctx: WinContext, pongKinds: readonly Kind[], dragonPongs: number, windPongs: number): TaiItem[] {
  const items: TaiItem[] = [];
  const seatWind = seatWindKind(ctx.seat, ctx.dealerSeat);
  const roundWind = prevailingWindKind(ctx.prevailingWind);
  for (const kind of pongKinds) {
    if (isDragonKind(kind)) {
      // Individual dragon tai is subsumed by 大三元; 小三元 still adds its two dragon pongs in common rules.
      if (dragonPongs !== 3) items.push(T(`dragon_${kind}`, `${['中', '發', '白'][kind - KIND_DRAGON]}`, `${['Red', 'Green', 'White'][kind - KIND_DRAGON]} Dragon Pong`, 1));
    } else if (isWindKind(kind)) {
      if (windPongs !== 4) {
        if (kind === seatWind) items.push(T('seat_wind', '門風', 'Seat Wind Pong', 1));
        if (kind === roundWind) items.push(T('round_wind', '圈風', 'Prevailing Wind Pong', 1));
      }
    }
  }
  return items;
}

/** 正花 / 正季, the four-of-a-set flower items and 無花 (when the table scores it). */
function flowerItems(ctx: WinContext): TaiItem[] {
  const items: TaiItem[] = [];
  const seatIndex = (ctx.seat - ctx.dealerSeat + 4) % 4; // 0 = East
  const flowerSet = ctx.flowers.filter((f) => f >= KIND_FLOWER && f < KIND_FLOWER + 4);
  const seasonSet = ctx.flowers.filter((f) => f >= KIND_FLOWER + 4);
  if (flowerSet.length === 4) items.push(T('four_flowers', '花槓（梅蘭竹菊）', 'Four Flowers', 2));
  else if (flowerSet.some((f) => f - KIND_FLOWER === seatIndex)) items.push(T('seat_flower', '正花', 'Seat Flower', 1));
  if (seasonSet.length === 4) items.push(T('four_seasons', '花槓（春夏秋冬）', 'Four Seasons', 2));
  else if (seasonSet.some((f) => f - KIND_FLOWER - 4 === seatIndex)) items.push(T('seat_season', '正季', 'Seat Season', 1));
  if (ctx.rules.noFlowerTai && ctx.flowers.length === 0) items.push(T('no_flowers', '無花', 'No Flowers', 1));
  return items;
}

/** 槓上開花, 花上自摸, 搶槓 and 海底 / 河底; a limit deal absorbs all but 搶槓. */
function situationalItems(ctx: WinContext, limitDeal: boolean): TaiItem[] {
  const items: TaiItem[] = [];
  if (!limitDeal) {
    if (ctx.afterKong) items.push(T('after_kong', '槓上開花', 'Win on Kong Replacement', 1));
    if (ctx.afterFlower) items.push(T('after_flower', '花上自摸', 'Win on Flower Replacement', 1));
  }
  if (ctx.robbingKong) items.push(T('rob_kong', '搶槓', 'Robbing the Kong', 1));
  if (ctx.lastTile && !limitDeal) items.push(ctx.selfDrawn ? T('last_tile_draw', '海底撈月', 'Last Tile Draw', 1) : T('last_tile_discard', '河底撈魚', 'Last Discard', 1));
  return items;
}

/** 八仙過海 / 七搶一: a fixed 8 台 plus the dealer items; nothing else applies. */
function scoreFlowerWin(ctx: WinContext, kind: FlowerWin): ScoreResult {
  const items =
    kind === 'eight'
      ? [T('eight_flowers', '八仙過海', 'Eight Immortals (all eight bonus tiles)', 8)]
      : [T('seven_rob', '七搶一', 'Seven Rob One (took the eighth bonus tile)', 8)];
  items.push(...dealerItems(ctx));
  return { ...totals(ctx.rules, items), items, decomposition: null, concealedSetTypes: [], flowerWin: kind };
}

/** 莊家 and 連N拉N for a dealer win; a rule value of 0 turns the item off, so no 0-台 line is listed. */
function dealerItems(ctx: WinContext): TaiItem[] {
  if (ctx.seat !== ctx.dealerSeat) return [];
  const items: TaiItem[] = [];
  if (ctx.rules.dealerTai > 0) items.push(T('dealer', '莊家', 'Dealer', ctx.rules.dealerTai));
  if (ctx.dealerStreak > 0 && ctx.rules.dealerStreakTai > 0) {
    items.push(T('dealer_streak', `連${ctx.dealerStreak}拉${ctx.dealerStreak}`, `Dealer Streak ×${ctx.dealerStreak}`, ctx.rules.dealerStreakTai * ctx.dealerStreak));
  }
  return items;
}

/** Capped and uncapped totals: the cap applies to the non-dealer items only. */
function totals(rules: RuleSet, items: TaiItem[]): { tai: number; taiUncapped: number } {
  let base = 0;
  let dealer = 0;
  for (const i of items) {
    if (DEALER_KEYS.has(i.key)) dealer += i.tai;
    else base += i.tai;
  }
  return { tai: cappedTai(rules, base) + dealer, taiUncapped: base + dealer };
}

/** The 天胡 / 地胡 / 人胡 item for a limit deal, or null when none applies (a configured 0 turns the hand off). */
function limitDealItem(ctx: WinContext): TaiItem | null {
  const r = ctx.rules;
  if (ctx.heavenlyHand && r.heavenlyTai > 0) return T('tianhu', '天胡', 'Heavenly Hand', r.heavenlyTai);
  if (ctx.earthlyHand && r.earthlyTai > 0) return T('dihu', '地胡', 'Earthly Hand', r.earthlyTai);
  if (ctx.humanlyHand && r.humanlyTai > 0) return T('renhu', '人胡', 'Humanly Hand', r.humanlyTai);
  return null;
}

function scoreDecomposition(ctx: WinContext, d: Decomposition, setsNeeded: number, liveWaits: readonly Kind[]): ScoreResult {
  const items: TaiItem[] = [];
  const rules = ctx.rules;
  const concealedCounts = countsFromKinds(ctx.concealed);
  const openMelds = ctx.melds.filter((m) => !m.concealed);
  const isConcealedHand = openMelds.length === 0;

  // ---- All set kinds (exposed + concealed) ----
  const allSets: Array<{ type: 'chow' | 'pong' | 'kong'; kind: Kind; concealed: boolean }> = [];
  for (const m of ctx.melds) allSets.push({ type: m.type, kind: meldKind(m), concealed: m.concealed });
  for (const s of d.sets) {
    // A concealed pong that was completed by the winning discard counts as exposed for 暗刻 purposes.
    const completedByDiscard = !ctx.selfDrawn && s.type === 'pong' && s.kind === ctx.winningTile && concealedCounts[s.kind] === 2;
    allSets.push({ type: s.type, kind: s.kind, concealed: !completedByDiscard });
  }
  const pongLike = allSets.filter((s) => s.type !== 'chow');
  const chows = allSets.filter((s) => s.type === 'chow');
  const concealedPongs = pongLike.filter((s) => s.concealed).length;

  // ---- Limit-style hands first ----
  const allKinds = [...ctx.concealed, ctx.winningTile, ...ctx.melds.flatMap((m) => m.tiles.map(kindOf))];
  const suitsUsed = new Set(allKinds.filter(isSuited).map(suitOfKind));
  const hasHonors = allKinds.some(isHonorKind);
  const windPongs = pongLike.filter((s) => isWindKind(s.kind)).length;
  const dragonPongs = pongLike.filter((s) => isDragonKind(s.kind)).length;

  // 天胡 / 地胡 / 人胡 absorb the win method, 獨聽, 平胡, the replacement-tile wins and
  // 海底/河底; pattern hands, value pongs, flowers and dealer items still add.
  const limit = limitDealItem(ctx);
  const limitDeal = limit !== null;
  if (limit) items.push(limit);

  const allHonors = suitsUsed.size === 0 && hasHonors;
  const flush = flushItem(allKinds);
  if (flush) items.push(flush);

  if (windPongs === 4) items.push(T('big_four_winds', '大四喜', 'Big Four Winds', 16));
  else if (windPongs === 3 && isWindKind(d.pair)) items.push(T('small_four_winds', '小四喜', 'Small Four Winds', 8));

  if (dragonPongs === 3) items.push(T('big_three_dragons', '大三元', 'Big Three Dragons', 8));
  else if (dragonPongs === 2 && isDragonKind(d.pair)) items.push(T('small_three_dragons', '小三元', 'Small Three Dragons', 4));

  // 字一色 can only be built from pongs, so it absorbs 碰碰胡.
  if (chows.length === 0 && !allHonors) items.push(T('all_pongs', '碰碰胡', 'All Pongs', 4));

  if (concealedPongs === 5) items.push(T('five_concealed', '五暗刻', 'Five Concealed Pongs', 8));
  else if (concealedPongs === 4) items.push(T('four_concealed', '四暗刻', 'Four Concealed Pongs', 5));
  else if (concealedPongs === 3) items.push(T('three_concealed', '三暗刻', 'Three Concealed Pongs', 2));

  // ---- Optional chow patterns (一條龍, 三色同順): concealed chows only, 0 台 means not scored ----
  items.push(...chowPatternItems(rules, d));

  // ---- Value pongs ----
  items.push(...valuePongItems(ctx, pongLike.map((s) => s.kind), dragonPongs, windPongs));

  // ---- Win method (absorbed by a limit deal) ----
  if (!limitDeal) {
    if (isConcealedHand && ctx.selfDrawn) items.push(T('concealed_self_draw', '門清自摸', 'Concealed Self-Draw', 3));
    else {
      if (isConcealedHand) items.push(T('concealed', '門清', 'Concealed Hand', 1));
      if (ctx.selfDrawn) items.push(T('self_draw', '自摸', 'Self-Draw', 1));
    }
  }
  // 全求人 / 半求人: all five sets exposed (a concealed kong does not count), one tile left in hand.
  const begging = ctx.melds.length === TOTAL_SETS && ctx.concealed.length === 1 && ctx.melds.every((m) => !m.concealed);
  if (begging) {
    if (ctx.selfDrawn) items.push(T('half_begging', '半求人', 'Half Begging (all exposed, self-draw)', 1));
    else items.push(T('full_begging', '全求人', 'Full Begging (all exposed, won by discard)', 2));
  }

  // ---- Wait: 獨聽 means exactly one kind could still win ----
  // A kind is dead only when the player's own tiles (concealed plus own melds) hold all
  // four copies; other players' discards are not considered. The begging hands are
  // always a single wait, so they absorb 獨聽.
  // `liveWaits` (`liveWaitsBeforeWin`) is the same for every decomposition, so `scoreWinGivenWaits` finds it once.
  const singleWait = liveWaits.length === 1 && !begging && !limitDeal;
  if (singleWait) items.push(T('single_wait', '獨聽', 'Single Wait', 1));

  // ---- 平胡: all chows, non-honour pair, two-sided wait, no flowers, not self-drawn ----
  // The usual chart reading: a two-sided shape whose other side is dead (all four copies in the
  // player's own tiles) is a one-kind wait, so the hand counts 獨聽 and not 平胡; the two never stack.
  if (
    !limitDeal &&
    !singleWait &&
    chows.length === TOTAL_SETS &&
    !isHonorKind(d.pair) &&
    ctx.flowers.length === 0 &&
    !ctx.selfDrawn &&
    isTwoSidedWin(d, ctx.winningTile)
  ) {
    items.push(T('all_chows', '平胡', 'All Chows', 2));
  }

  // ---- Flowers ----
  items.push(...flowerItems(ctx));

  // ---- Situational ----
  items.push(...situationalItems(ctx, limitDeal));

  // ---- Dealer (outside the cap) ----
  items.push(...dealerItems(ctx));

  return {
    ...totals(rules, items),
    items,
    decomposition: d,
    concealedSetTypes: d.sets.map((s) => s.type),
  };
}

/** The first kind of each suit: 萬, 筒, 條. */
const SUIT_STARTS = [KIND_M1, KIND_P1, KIND_S1] as const;

/**
 * 一條龍 (123, 456 and 789 of one suit) and 三色同順 (the same chow in 萬, 筒 and 條), the optional chow patterns
 * (`RuleSet.straightTai`, `RuleSet.tripleChowTai`; 0 means the table does not score one). Only the
 * decomposition's own chows count: they are the concealed ones, the chow the winning tile completes included
 * (self-drawn or on a discard), so a chow exposed by 吃 never makes either pattern. Five sets hold each pattern
 * at most once, and can hold both (123 456 789 of one suit with 123 of the other two). Both add to every other
 * item, a limit deal's included, and fall under `maxTai` like any item.
 */
function chowPatternItems(rules: RuleSet, d: Decomposition): TaiItem[] {
  // Most tables score neither: they do no extra work.
  if (rules.straightTai <= 0 && rules.tripleChowTai <= 0) return [];
  const items: TaiItem[] = [];
  const chows = new Set(d.sets.filter((s) => s.type === 'chow').map((s) => s.kind));
  if (rules.straightTai > 0 && SUIT_STARTS.some((first) => chows.has(first) && chows.has(first + 3) && chows.has(first + 6))) {
    items.push(T('pure_straight', '一條龍', 'Pure Straight', rules.straightTai));
  }
  // A chow starts at rank 1 to 7: the same offset from each suit's first kind is the same chow in each suit.
  if (rules.tripleChowTai > 0) {
    for (let rank = 0; rank < 7; rank++) {
      if (SUIT_STARTS.every((first) => chows.has(first + rank))) {
        items.push(T('triple_chow', '三色同順', 'Mixed Triple Chow', rules.tripleChowTai));
        break;
      }
    }
  }
  return items;
}

/**
 * Can the winning tile be read as completing a two-sided (兩面) chow in this
 * decomposition? 平胡 needs one: 單騎, 嵌張 and 邊張 (12 waiting 3, 89 waiting 7)
 * do not count. Every copy of a kind is alike, so any chow holding the winning
 * kind at an open end qualifies.
 */
function isTwoSidedWin(d: Decomposition, win: Kind): boolean {
  for (const s of d.sets) {
    if (s.type !== 'chow') continue;
    if (win === s.kind && rankOfKind(s.kind + 2) !== 9) return true; // e.g. 23 waiting on 1 or 4, won on 1
    if (win === s.kind + 2 && rankOfKind(s.kind) !== 1) return true; // e.g. 45 waiting on 3 or 6, won on 6
  }
  return false;
}

/** Dealer-related 台 that apply between the dealer and the opponent in a transaction. */
export function dealerExtraTai(rules: RuleSet, dealerStreak: number): number {
  return rules.dealerTai + rules.dealerStreakTai * dealerStreak;
}

export interface Payment {
  from: number;
  to: number;
  points: number;
  tai: number;
}

/**
 * Compute point transfers for a win. `taiWithoutDealer` is the hand's uncapped
 * 台 excluding dealer items; it is capped at `rules.maxTai`, then 莊家 and 連莊 台
 * are added per transaction whenever the dealer pays or wins.
 */
export function computePayments(
  rules: RuleSet,
  winner: number,
  dealerSeat: number,
  dealerStreak: number,
  taiWithoutDealer: number,
  selfDrawn: boolean,
  fromSeat: number | undefined,
): Payment[] {
  const dealerExtra = dealerExtraTai(rules, dealerStreak);
  const base = cappedTai(rules, taiWithoutDealer);
  const payments: Payment[] = [];
  const pay = (from: number) => {
    const dealerInvolved = from === dealerSeat || winner === dealerSeat;
    const tai = base + (dealerInvolved ? dealerExtra : 0);
    payments.push({ from, to: winner, tai, points: rules.basePoints + tai * rules.taiPoints });
  };
  if (selfDrawn) {
    for (let s = 0; s < 4; s++) if (s !== winner) pay(s);
  } else if (fromSeat !== undefined) {
    pay(fromSeat);
  }
  return payments;
}
