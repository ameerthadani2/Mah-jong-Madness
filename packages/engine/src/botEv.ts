/**
 * Pro's discard model: every discard is valued in one currency, expected points.
 *
 *   EV(discard) = (1 − p) × (P_win × V) − Σ_i p_i × C_i + tie-breaks × (points of one tile of acceptance)
 *
 * - P_win (`winChanceChain`): the chance of winning the hand from the distance and the acceptance the
 *   discard leaves, by a Markov chain over distance-to-ready levels and the go-rounds left in the wall,
 *   in which each opponent may win first. The acceptance counts claims: a pair held can be ponged from
 *   any seat and a two-tile chow shape chowed from the left (`effectiveAcceptance`).
 * - p_i (`tenpaiChance` × `waitChanceEv`): the chance that seat i is ready and waits on the tile, both
 *   read by logistic models from what the table shows (exposed sets, discard rows, the copies in sight).
 * - V (`winValue`): what a win is worth on average under the rule set; C_i what dealing into seat i costs.
 *   For a discard that leaves the hand ready (聽牌), V is that wait's own value instead (`readyWinValue`): each
 *   live winning tile is scored by the table's own scorer (`scoreWin`), won on a discard and self-drawn, paid as
 *   the table pays, and weighted by how often it comes. So the table's scoring is on Pro's decision path.
 *
 * Every function here is pure and reads only what the deciding seat can see; nothing is sampled. Every
 * operation on the way gives the same bits on every engine we ship on (`detmath.ts`: IEEE 754 arithmetic and
 * square root, no Math.exp, log or pow): the phone recomputes the bots' moves and must get the server's answer.
 *
 * The constants are the ones validated on held-out seeds (docs/ARCHITECTURE.md); they were fitted offline on
 * all-Club tables, with tools outside this repository, as each table's comment says. `scripts/calibrate-ev.ts`
 * refits them on fresh Club tables with its own methods and compares their quality on held-out hands with the
 * committed values: it checks them and can replace them (`--write`), but it does not reproduce them.
 */
import type { Counts, DiscardOption } from './hand';
import type { PlayerState } from './game';
import type { Meld } from './meld';
import type { RuleSet } from './rules';
import { detPow, detSigmoid as sigmoid } from './detmath';
import { cappedTai, DEALER_KEYS, liveWaitsBeforeWin, scoreWinBothWays, type TaiItem } from './scoring';
import { isHonorKind, KIND_WIND, kindOf, NUM_PLAY_KINDS, rankOfKind, type Kind } from './tiles';

const suitOf = (k: Kind): number => (k < KIND_WIND ? Math.floor(k / 9) : -1);
const isTerminalOrHonour = (k: Kind): boolean => k >= KIND_WIND || rankOfKind(k) === 1 || rankOfKind(k) === 9;
const isMiddle = (k: Kind): boolean => k < KIND_WIND && rankOfKind(k) >= 3 && rankOfKind(k) <= 7;

// ---------------------------------------------------------------------------
// Speed: claim-aware acceptance and the win chance
// ---------------------------------------------------------------------------

/**
 * How much likelier a copy of `kind` is to come within reach by a claim than by one's own draw: the
 * measured chance that one of the next three opponent discards is that copy, against one own draw, on Club
 * tables, rounded (`scripts/calibrate-ev.ts` measures it again and prints it).
 * Honours and terminals are thrown most, then 2 and 8, then 3 to 7.
 */
export function claimRate(kind: Kind): number {
  if (isTerminalOrHonour(kind)) return 3.4;
  const r = rankOfKind(kind);
  return r === 2 || r === 8 ? 1.96 : 1.57;
}

/**
 * Scale that keeps claim-aware acceptance one from ready and further on the scale the chain was fitted on
 * (chosen by hand at design time; no script fits it).
 */
const CLAIM_SCALE = 1.6;
/** A ready hand's wait counts a claim by discard as well as a draw, against this many on average (chosen by hand). */
const READY_SCALE = 2.6;

/** Whether `kind` completes a chow with two tiles of `counts`. */
function chowable(counts: Counts, kind: Kind): boolean {
  if (kind >= KIND_WIND) return false;
  const r = kind % 9;
  const has = (k: number): boolean => k >= 0 && k < KIND_WIND && suitOf(k) === suitOf(kind) && counts[k] > 0;
  return (r >= 2 && has(kind - 2) && has(kind - 1)) || (r >= 1 && r <= 7 && has(kind - 1) && has(kind + 1)) || (r <= 6 && has(kind + 1) && has(kind + 2));
}

/**
 * Acceptance that counts how each improving tile can arrive. `counts` is the hand after the discard.
 * Ready (`ready`): each winning copy counts (1 + claimRate) / 2.6, a win by discard being open from any
 * seat. Further: a kind held as a pair counts 1 + claimRate (pong from any seat), a kind that completes a
 * chow shape 1 + claimRate / 3 (chow from the left only, at a table that allows chows), any other 1 (draw
 * only); the sum is divided by 1.6 to stay on the chain's scale.
 */
export function effectiveAcceptance(counts: Counts, ready: boolean, accepts: readonly Kind[], unseen: Counts, allowChi = true): number {
  let eff = 0;
  for (const k of accepts) {
    const rho = claimRate(k);
    const w = ready ? (1 + rho) / READY_SCALE : counts[k] >= 2 ? 1 + rho : allowChi && chowable(counts, k) ? 1 + rho / 3 : 1;
    eff += w * unseen[k];
  }
  return ready ? eff : eff / CLAIM_SCALE;
}

/**
 * The win-chance chain's constants: `kappa` turns a level's acceptance share into a step chance per go-round
 * (1 − (1 − A/U)^kappa), `kappaWin` the wait's share into a win chance, `growth` how fast an opponent's
 * chance of being ready grows per go-round and `oppWin` how often a ready opponent wins in one. `ratio[l]`
 * is the mean acceptance share at level l, used for the levels below the hand's own. The four were chosen by
 * likelihood in a grid search (kappa 1.2 to 3, kappaWin 2.5 to 5.5, growth 0.06 to 0.22, oppWin 0.1 to 0.27;
 * kappaWin and growth came out at the grid's lower edge) on 30,000 of 78,843 discards of Club tables, with
 * plain acceptance and the mean of the table's ready read for all three opponents; `ratio` is the mean share
 * over all 78,843. Here each opponent keeps its own read, and the acceptance is the claim-aware one.
 */
export const EV_CHAIN: ChainConstants = {
  kappa: 2.5,
  kappaWin: 2.5,
  growth: 0.06,
  oppWin: 0.2,
  ratio: [0.06226371967668912, 0.14607394390138426, 0.2328493663321985, 0.34538021928337764, 0.49327084380259334, 0.6784775868478368],
  levels: 7,
  maxRounds: 14,
};

export interface ChainConstants {
  readonly kappa: number;
  readonly kappaWin: number;
  readonly growth: number;
  readonly oppWin: number;
  readonly ratio: readonly number[];
  readonly levels: number;
  readonly maxRounds: number;
}

/**
 * Chance of winning the hand from `distance` (0: ready) with `acceptance` improving (or winning) copies
 * out of `unseenTotal`, with `draws` drawable tiles left and the opponents' current chances of being
 * ready (`oppTenpai`). A chain over levels 0–6 and go-rounds (ceil(draws / 4), at most 14): each round
 * the hand wins from level 0 or steps one level down, while it is still alive (no opponent has won).
 */
export function winChanceChain(distance: number, acceptance: number, unseenTotal: number, draws: number, oppTenpai: readonly number[], c: ChainConstants = EV_CHAIN): number {
  const L = c.levels;
  const s0 = Math.min(L - 1, Math.max(0, distance));
  const U = Math.max(1, unseenTotal);
  const rate = (l: number): number => Math.min(0.99, l === s0 ? acceptance / U : c.ratio[Math.min(l, c.ratio.length - 1)]);
  const dist = new Array<number>(L).fill(0);
  dist[s0] = 1;
  // Powers by `detPow` (x^2.5 = x·x·√x): the same bits on every JavaScript engine (detmath.ts).
  const win1 = 1 - detPow(1 - rate(0), c.kappaWin);
  const step = new Array<number>(L);
  for (let l = 0; l < L; l++) step[l] = 1 - detPow(1 - rate(l), c.kappa);
  const rounds = Math.min(c.maxRounds, Math.ceil(draws / 4));
  let alive = 1;
  let win = 0;
  // (1 − growth)^j, one factor more each round.
  let fading = 1;
  for (let j = 1; j <= rounds; j++) {
    fading *= 1 - c.growth;
    win += alive * dist[0] * win1;
    dist[0] *= 1 - win1;
    for (let l = 1; l < L; l++) {
      const move = dist[l] * step[l];
      dist[l] -= move;
      dist[l - 1] += move;
    }
    let survive = 1;
    for (const t0 of oppTenpai) {
      const t = 1 - (1 - Math.min(0.99, t0)) * fading;
      survive *= 1 - t * c.oppWin;
    }
    alive *= survive;
  }
  return win;
}

/**
 * What winning is worth to the winner on average, in points: 222 under the default rules (136 by
 * discard, 482 self-drawn, at 2.4 台 on average) plus about 30 for the opponents' self-draws a win
 * prevents; a quarter more for the dealer. It scales with the base and the points per 台. Set by hand at
 * design time from those averages of Club tables (250 at the default rules); no script fits it.
 */
export function winValue(rules: Pick<RuleSet, 'basePoints' | 'taiPoints'>, dealer: boolean): number {
  const v = (250 / 148) * (rules.basePoints + 2.4 * rules.taiPoints);
  return dealer ? v * 1.25 : v;
}

// ---------------------------------------------------------------------------
// What a ready hand's win is worth
// ---------------------------------------------------------------------------

/**
 * A ready wait's share of self-drawn wins, per winning kind, is 1 / (1 + READY_SELF_DRAW × claimRate(kind)): the
 * more often other players throw a kind, the more of its wins come on a discard. Fitted at design time on the
 * ready Pro discards whose wait later won, over 3,000 hands of Pro against three Club bots (seed prefix
 * `p2a-fit`), as the factor that matches the self-draw share of each claimRate class, weighted by wins, rounded.
 * The research script that fitted it is not in this repository (commit ba507b3, `scripts/fit-value.ts`).
 */
export const READY_SELF_DRAW = 1.6;

/**
 * What a win also prevents (the opponents' self-draws it ends), as a share of a typical payment
 * (basePoints + 2.4 台): `winValue` counts 250 for a win at the default rules, 222 of them the winner's own
 * points and about 28 prevented, and 28 / 148 rounds to 0.19. Chosen by hand from those figures; no script fits it.
 */
export const WIN_PREVENTS = 0.19;

/** What the ready-hand value reads of the deciding seat, besides its concealed tiles. */
export interface ReadySeat {
  rules: RuleSet;
  seat: number;
  dealerSeat: number;
  /** Consecutive hands the dealer has held (0 on the first). */
  dealerStreak: number;
  prevailingWind: number;
  melds: Meld[];
  /** Bonus tiles banked, as kinds. */
  flowers: Kind[];
}

/** 台 of a scored win without the dealer items, which the table pays per payer (`computePayments`). */
function taiWithoutDealer(items: readonly TaiItem[]): number {
  let t = 0;
  for (const i of items) if (!DEALER_KEYS.has(i.key)) t += i.tai;
  return t;
}

/**
 * Points the seat collects for a win of `tai` (dealer items excluded, capped at `maxTai` as the table caps them):
 * self-drawn from three payers, or on a discard from one. The dealer's extra 台 are paid by each payer when the
 * winner is the dealer, and by the dealer alone otherwise, so a non-dealer's win on a discard counts them a third
 * of the time (the dealer is one of the three seats that may throw the tile).
 */
export function readyPayment(c: ReadySeat, tai: number, selfDrawn: boolean): number {
  const r = c.rules;
  const base = r.basePoints + r.taiPoints * cappedTai(r, tai);
  const extra = r.taiPoints * (r.dealerTai + r.dealerStreakTai * c.dealerStreak);
  if (c.seat === c.dealerSeat) return selfDrawn ? 3 * (base + extra) : base + extra;
  return selfDrawn ? 3 * base + extra : base + extra / 3;
}

/** What a win prevents, in points (`WIN_PREVENTS` of a typical payment under the table's rules). */
export function preventedPoints(rules: Pick<RuleSet, 'basePoints' | 'taiPoints'>): number {
  return WIN_PREVENTS * (rules.basePoints + 2.4 * rules.taiPoints);
}

/** One winning kind of a ready hand, as `readyWinValue` counts it. */
export interface ReadyWait {
  kind: Kind;
  /** Copies the seat cannot see. */
  live: number;
  /** 台 of a win on it, without the dealer items: on a discard, and self-drawn. */
  taiDiscard: number;
  taiSelf: number;
  /** Share of its wins that are self-drawn (`READY_SELF_DRAW`). */
  selfShare: number;
  /** How often it comes: live copies × (1 + claimRate), a draw against the other players' discards. */
  weight: number;
  /** Points a win on it collects on average, self-draws at `selfShare` (prevented points not included). */
  points: number;
}

/**
 * Every live winning kind of a ready hand (`counts`: 3n+1 concealed tiles; `winning`: the kinds that complete it),
 * each scored by `scoreWin` won on a discard and self-drawn. A kind with no copy unseen is left out.
 */
export function readyWaits(c: ReadySeat, counts: Counts, winning: readonly Kind[], unseen: Counts): ReadyWait[] {
  const concealed: Kind[] = [];
  for (let k = 0; k < NUM_PLAY_KINDS; k++) for (let n = 0; n < counts[k]; n++) concealed.push(k);
  const out: ReadyWait[] = [];
  // The hand's live waits, which 獨聽 reads, are the same for every winning kind and both ways of winning: found once.
  let live: Kind[] | undefined;
  for (const k of winning) {
    if (unseen[k] <= 0) continue;
    live ??= liveWaitsBeforeWin({ rules: c.rules, concealed, melds: c.melds });
    const ctx = { rules: c.rules, seat: c.seat, dealerSeat: c.dealerSeat, dealerStreak: c.dealerStreak, prevailingWind: c.prevailingWind, concealed, melds: c.melds, flowers: c.flowers, winningTile: k };
    const scored = scoreWinBothWays(ctx, (c.seat + 1) % 4, live);
    const taiDiscard = taiWithoutDealer(scored.discard.items);
    const taiSelf = taiWithoutDealer(scored.selfDrawn.items);
    const rho = claimRate(k);
    const selfShare = 1 / (1 + READY_SELF_DRAW * rho);
    const points = (1 - selfShare) * readyPayment(c, taiDiscard, false) + selfShare * readyPayment(c, taiSelf, true);
    out.push({ kind: k, live: unseen[k], taiDiscard, taiSelf, selfShare, weight: unseen[k] * (1 + rho), points });
  }
  return out;
}

/**
 * What a win is worth for a ready hand, in points: the average over its live winning kinds of what a win on each
 * collects (`readyWaits`), weighted by how often each comes, plus what a win prevents. 0 when no winning tile is
 * left (the hand cannot win, and its win chance is 0 too).
 */
export function readyWinValue(c: ReadySeat, counts: Counts, winning: readonly Kind[], unseen: Counts): number {
  let sum = 0;
  let weight = 0;
  for (const w of readyWaits(c, counts, winning, unseen)) {
    sum += w.weight * w.points;
    weight += w.weight;
  }
  return weight > 0 ? sum / weight + preventedPoints(c.rules) : 0;
}

// ---------------------------------------------------------------------------
// Danger: is a seat ready, and on what
// ---------------------------------------------------------------------------

/**
 * Weights of the ready read (`tenpaiChance`), in the order of its features: a logistic regression by Newton's
 * method with an L2 penalty of 1 (the method `scripts/calibrate-ev.ts` uses) on the even-numbered hands of
 * 1,600 Club hands: 94,224 readings of whether an opponent was ready.
 */
export const TENPAI_COEF: readonly number[] = [
  -0.16892195002525007, -0.006391952049746976, -0.6459936819585681, 0.3839778132000338, -0.12887494907922917, 0.1984650905439552, 0.02989572931989939, 0.37680096301736066,
  -1.650550764565754, -0.10141695740175023, 0.15614170635862282, -0.07407288924980537, -0.02204741289714877, 0.3548512086960918, 0.3238248972819009, 0.6157387701967519,
  -0.9618255378003155, 0.8527738983687374, 0.16805425174813157, -1.9687865738021615, 0.03318248019600041, -0.8400942277740463, -0.17410557134461602, 0.443783179801476,
  -0.0329972540965243, -0.04912141784734238, 0.12047714659803457, 0.7405004060984749, 0.2621899099108972, 0.023167868958285057,
];

/** What the ready read needs of a seat: its public row and sets, and whether its exposed sets point to a flush. */
export interface SeatPublic {
  discards: readonly Kind[];
  melds: PlayerState['melds'];
  flush: boolean;
}

/**
 * Chance that a seat is ready (聽牌), by a logistic over 30 public features: exposed sets (one-hot, and
 * each count crossed with the length of the discard row), the row's length, the wall left, the shape
 * of its last three discards, a flush read, chows against pongs, the share of middle tiles in the row
 * and of honours and terminals among its first six. Five exposed sets leave a single tile: always ready.
 */
export function tenpaiChance(p: SeatPublic, draws: number): number {
  if (p.melds.length >= 5) return 1;
  const x = tenpaiFeatures(p, draws);
  let z = 0;
  for (let j = 0; j < x.length; j++) z += x[j] * TENPAI_COEF[j];
  return sigmoid(z);
}

/** The ready read's features, in the order of `TENPAI_COEF`. */
export function tenpaiFeatures(p: SeatPublic, draws: number): number[] {
  const d = p.discards;
  const n = d.length;
  const m = Math.min(5, p.melds.length);
  const last3 = d.slice(-3);
  const lateMid = last3.filter(isMiddle).length;
  const lateHT = last3.filter(isTerminalOrHonour).length;
  const chows = p.melds.filter((x) => x.type === 'chow').length;
  const pongs = p.melds.length - chows;
  const midFrac = n ? d.filter(isMiddle).length / n : 0;
  const first6 = d.slice(0, 6);
  const htFirst = first6.length ? first6.filter(isTerminalOrHonour).length / first6.length : 0;
  const x: number[] = [1];
  for (let k = 0; k < 6; k++) x.push(k === m ? 1 : 0);
  x.push(n, (n * n) / 100, draws, lateMid, lateHT, p.flush ? 1 : 0, chows, pongs, midFrac, htFirst, (draws * m) / 50);
  for (let k = 0; k < 6; k++) {
    const on = k === m ? 1 : 0;
    x.push(on * n, (on * n * n) / 100);
  }
  return x;
}

/**
 * Weights of the wait read (`waitChanceEv`), in the order of `waitFeatures`: a logistic regression fitted by a
 * stochastic optimiser (Adam: single precision, 4 passes, step 0.005, batches of 4,096, L2 penalty 0.00001,
 * the batches shuffled by NumPy's generator seeded 1, after a first fit on half the data) on 2.76 million
 * (opponent, kind) rows from 5,000 Club hands, the opponents that were ready. Rerunning that fit on the same
 * rows gives these 96 numbers bit for bit; `scripts/calibrate-ev.ts` refits with Newton's method instead, so
 * its numbers differ.
 */
export const WAIT_COEF: readonly number[] = [
  -3.2456488609313965, -1.356957197189331, -0.6162002682685852, -0.7247653603553772, -0.44951170682907104, -0.07241550087928772, -2.444575548171997, -2.3850879669189453,
  -1.2760318517684937, 0.3841457962989807, 1.50077486038208, -0.03891582041978836, -0.0375848151743412, -0.7355121970176697, -0.6603724360466003, 0.14125917851924896,
  -0.12586788833141327, 0.01633455418050289, 0.22542507946491241, -0.01641273684799671, 0.029690532013773918, -0.021997200325131416, 0.21626517176628113, 0.012501135468482971,
  -0.11839184165000916, -0.6229340434074402, -0.22072146832942963, -0.0970761701464653, -0.06312599033117294, 0.2898082137107849, -0.09060188382863998, 0.019923768937587738,
  -0.0609966404736042, -0.04749197140336037, -0.23608563840389252, -0.051167406141757965, 0.03923751041293144, -0.3088586628437042, -0.1042880117893219, -0.11311447620391846,
  0.07347116619348526, 0.017594872042536736, 0.18464303016662598, -0.009254162199795246, 0.05802883207798004, 0.007200718857347965, -0.2991165518760681, -0.24309083819389343,
  0.10925250500440598, -0.10743051767349243, 0.24092434346675873, -0.051151566207408905, -0.1044451966881752, 0.07248148322105408, -0.4036744236946106, -0.20109397172927856,
  0.1056366041302681, -0.05623840168118477, 0.44529852271080017, -0.21096396446228027, -0.12586788833141327, -0.0009308467851951718, -0.3287299573421478, -0.15704560279846191,
  0.10600554943084717, -0.08801225572824478, 0.4538505971431732, -0.17796337604522705, -0.11839184165000916, -0.06791611760854721, -0.15777957439422607, -0.22123543918132782,
  0.09597429633140564, -0.06973939388990402, 0.25576522946357727, -0.08883112668991089, -0.0778428241610527, -0.2906283736228943, -0.15108060836791992, -0.25645172595977783,
  0.02066451497375965, -0.15014351904392242, 0.10445879399776459, 0.005716972053050995, 0.055984821170568466, 0.31735822558403015, -0.02852458320558071, -0.028509246185421944,
  -0.11365120857954025, -0.08157508820295334, -0.25662970542907715, -0.07210241258144379, 0.03499353304505348, -0.6313676238059998, 0, 0,
];
export const WAIT_FEATURES = WAIT_COEF.length;

/** What the wait read needs of one opponent, computed once per decision. */
export interface WaitContext {
  discards: readonly Kind[];
  lastIdx: Map<Kind, number>;
  firstIdx: Map<Kind, number>;
  /** Kinds this seat threw itself, and kinds others threw since its last discard (it did not win on them). */
  ownDiscards: readonly boolean[];
  passed: readonly boolean[];
  /** Suit its sets and discards point to as a flush, or -1. */
  flushSuit: number;
  /** Honours that score for this seat (its wind, the prevailing wind, the dragons). */
  valueHonours: ReadonlySet<Kind>;
  /** Exposed sets: number, every tile's kind, and the kinds in its chows. */
  sets: number;
  meldKinds: Kind[];
  chowKinds: Kind[];
  suitCount: number[];
  honCount: number;
}

export function waitContext(p: SeatPublic, read: { ownDiscards: readonly boolean[]; passed: readonly boolean[]; flushSuit: number }, valueHonours: ReadonlySet<Kind>): WaitContext {
  const d = p.discards;
  const lastIdx = new Map<Kind, number>();
  const firstIdx = new Map<Kind, number>();
  d.forEach((k, j) => {
    lastIdx.set(k, j);
    if (!firstIdx.has(k)) firstIdx.set(k, j);
  });
  // Another seat's concealed kong is face down: only exposed sets are read.
  const open = p.melds.filter((x) => !x.concealed);
  const meldKinds = open.flatMap((x) => x.tiles.map(kindOf));
  const chowKinds = open.filter((x) => x.type === 'chow').flatMap((x) => x.tiles.map(kindOf));
  const suitCount = [0, 0, 0];
  let honCount = 0;
  for (const k of d) {
    if (k < KIND_WIND) suitCount[suitOf(k)]++;
    else honCount++;
  }
  return { discards: d, lastIdx, firstIdx, ownDiscards: read.ownDiscards, passed: read.passed, flushSuit: read.flushSuit, valueHonours, sets: p.melds.length, meldKinds, chowKinds, suitCount, honCount };
}

/**
 * The wait read's 96 features for `kind` against one opponent: copies of the kind unseen; its own
 * discard and passed tiles; its exposed sets and row length; the flush read; for a suited kind its rank,
 * the share of its suit in the row, sets in that suit and chows next to it, and for each tile one to four
 * away whether the seat threw it (early, in the first half, among the last three or six), how many of
 * it are unseen and whether none are.
 */
export function waitFeatures(o: WaitContext, kind: Kind, unseen: Counts, out: Float32Array): void {
  out.fill(0);
  let j = 0;
  const put = (v: number): void => {
    out[j++] = v;
  };
  const n = o.discards.length;
  const hon = isHonorKind(kind);
  const u = Math.max(0, Math.min(3, unseen[kind]));
  put(1);
  put(hon ? 1 : 0);
  for (let x = 0; x < 4; x++) put(x === u ? 1 : 0);
  put(o.ownDiscards[kind] ? 1 : 0);
  put(o.passed[kind] ? 1 : 0);
  const li = o.lastIdx.get(kind);
  put(li !== undefined && li >= n - 3 ? 1 : 0);
  put(Math.min(5, o.sets) / 5);
  put(n / 20);
  put(o.flushSuit >= 0 ? 1 : 0);
  const su = suitOf(kind);
  put(o.flushSuit >= 0 && su === o.flushSuit ? 1 : 0);
  put(n ? o.honCount / n : 0);
  put(o.meldKinds.includes(kind) ? 1 : 0);
  if (hon) {
    put(o.valueHonours.has(kind) ? 1 : 0);
    return;
  }
  put(0);
  const rk = rankOfKind(kind);
  for (let x = 1; x <= 9; x++) put(x === rk ? 1 : 0);
  put(n ? o.suitCount[su] / n : 0);
  put(o.meldKinds.filter((x) => suitOf(x) === su).length / 6);
  put(o.chowKinds.some((x) => Math.abs(x - kind) <= 2 && suitOf(x) === su) ? 1 : 0);
  put(o.chowKinds.some((x) => Math.abs(x - kind) <= 1 && suitOf(x) === su) ? 1 : 0);
  for (const dd of [-4, -3, -2, -1, 1, 2, 3, 4]) {
    const rr = rk + dd;
    if (rr < 1 || rr > 9) {
      for (let x = 0; x < 7; x++) put(0);
      put(1);
      continue;
    }
    const kk = kind + dd;
    const l = o.lastIdx.get(kk);
    const f = o.firstIdx.get(kk);
    put(l !== undefined ? 1 : 0);
    put(f !== undefined && f < 4 ? 1 : 0);
    put(f !== undefined && f < n / 2 ? 1 : 0);
    put(l !== undefined && l >= n - 3 ? 1 : 0);
    put(l !== undefined && l >= n - 6 ? 1 : 0);
    put(Math.max(0, Math.min(4, unseen[kk])) / 4);
    put(unseen[kk] <= 0 ? 1 : 0);
    put(0);
  }
  const f0 = o.firstIdx.get(kind);
  put(f0 !== undefined && f0 < 4 ? 1 : 0);
}

const featureBuffer = new Float32Array(WAIT_FEATURES);

/** Chance that `kind` is one of an opponent's winning tiles if it is ready. A kind with no copy unseen cannot be. */
export function waitChanceEv(o: WaitContext, kind: Kind, unseen: Counts): number {
  if (unseen[kind] <= 0) return 0;
  waitFeatures(o, kind, unseen, featureBuffer);
  let z = 0;
  for (let i = 0; i < WAIT_FEATURES; i++) z += featureBuffer[i] * WAIT_COEF[i];
  return sigmoid(z);
}

// ---------------------------------------------------------------------------
// The ranking
// ---------------------------------------------------------------------------

/** One opponent as the EV ranking sees it. */
export interface EvOpponent {
  /** Chance it is ready (`tenpaiChance`). */
  tenpai: number;
  /** The table read's chance it is ready (`readOpponents`), which the chain was fitted with. */
  tableTenpai: number;
  /** Chance a kind is one of its winning tiles if it is ready. */
  wait: (kind: Kind) => number;
  /** Points a deal-in to it costs. */
  cost: number;
}

export interface EvInput {
  /** The hand before the discard (3n+2 tiles). */
  counts: Counts;
  options: readonly DiscardOption[];
  unseen: Counts;
  draws: number;
  /** What a win is worth (`winValue`): for every discard, or only for those that leave the hand not ready. */
  value: number;
  /**
   * The deciding seat, to value each discard that leaves the hand ready by its own wait (`readyWinValue`). Absent:
   * every discard uses `value` (the previous Pro, kept for measurement: `BOT_WEIGHTS.proReadyValue` 0).
   */
  ready?: ReadySeat;
  opponents: readonly EvOpponent[];
  /** Club's tie-breaks for throwing a kind, in tiles of acceptance (an isolated honour 0.3, a terminal 0.2, ...). */
  tieBreak: (kind: Kind) => number;
  /** Weight of the deal-in terms in the ranking (`BOT_WEIGHTS.proDanger`; 0 leaves speed and tie-breaks only). */
  danger: number;
  /** The table allows chows (`RuleSet.allowChi`). */
  allowChi: boolean;
}

export interface EvOption {
  kind: Kind;
  /** Distance compared (the 嚦咕嚦咕 rank at a table that plays it). */
  distance: number;
  /** Claim-aware acceptance the chain was given. */
  effective: number;
  winChance: number;
  /** What a win is worth: the wait's own value for a discard that leaves the hand ready, `EvInput.value` otherwise. */
  value: number;
  /** Expected points of winning: the win chance times what a win is worth, if the tile does not deal in. */
  speed: number;
  /** Chance of dealing in with this tile now, and the expected points it costs. */
  dealIn: number;
  dealInPoints: number;
  ev: number;
}

/**
 * Chance that throwing `kind` deals in (one minus the chance that no opponent is ready on it, each seat's
 * chance scaled by `scale`), and the points that costs: one seat takes the tile, so the cost is weighted by
 * each seat's chance of being the one.
 */
function dealInRead(opponents: readonly EvOpponent[], kind: Kind, scale: number): { safe: number; p: number; points: number } {
  let safe = 1;
  let sum = 0;
  let weighted = 0;
  for (const opp of opponents) {
    const q = opp.tenpai * opp.wait(kind) * scale;
    safe *= 1 - q;
    sum += q;
    weighted += q * opp.cost;
  }
  const p = 1 - safe;
  return { safe, p, points: sum > 0 ? (p * weighted) / sum : 0 };
}

/** Value every discard option in expected points (see the top of the file). */
export function evaluateDiscards(t: EvInput): EvOption[] {
  const U = t.unseen.reduce((a, b) => a + b, 0);
  const oppTenpai = t.opponents.map((o) => o.tableTenpai);
  const counts = t.counts;
  const eff: number[] = [];
  const value: number[] = [];
  for (const o of t.options) {
    const distance = o.rank ?? o.shanten;
    counts[o.kind]--;
    // 嚦咕嚦咕 takes no claims: its acceptance is drawn only.
    eff.push(o.ligu ? o.acceptance : effectiveAcceptance(counts, distance === 0, o.accepts, t.unseen, t.allowChi));
    value.push(distance === 0 && t.ready ? readyWinValue(t.ready, counts, o.accepts, t.unseen) : t.value);
    counts[o.kind]++;
  }
  const pw = (distance: number, acceptance: number): number => winChanceChain(distance, acceptance, U, t.draws, oppTenpai);
  // Points of one more tile of acceptance at the best option, the unit of the tie-breaks.
  const best = Math.min(...t.options.map((o) => o.rank ?? o.shanten));
  let bestAcc = -1;
  t.options.forEach((o, i) => {
    if ((o.rank ?? o.shanten) === best && eff[i] > bestAcc) bestAcc = eff[i];
  });
  const tileValue = Math.max(0.02, t.value * (pw(best, bestAcc + 1) - pw(best, bestAcc)));
  return t.options.map((o, i) => {
    const distance = o.rank ?? o.shanten;
    const winChance = pw(distance, eff[i]);
    // Expected points of winning, if the tile does not deal in.
    const win = winChance * value[i];
    // The deal-in read as it stands (reported), and weighted by `danger` (ranked).
    const read = dealInRead(t.opponents, o.kind, 1);
    const ranked = t.danger === 1 ? read : dealInRead(t.opponents, o.kind, t.danger);
    // Without `ready` (the previous Pro, kept for measurement) the products keep the previous order, safe × winChance
    // first, so its numbers match the previous Pro's to the last bit, not only its decisions.
    const speed = t.ready ? read.safe * win : read.safe * winChance * t.value;
    const ev = (t.ready ? ranked.safe * win : ranked.safe * winChance * t.value) - ranked.points + t.tieBreak(o.kind) * tileValue;
    return { kind: o.kind, distance, effective: eff[i], winChance, value: value[i], speed, dealIn: read.p, dealInPoints: read.points, ev };
  });
}
