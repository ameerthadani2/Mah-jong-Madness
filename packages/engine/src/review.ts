/**
 * Post-hand review ("Game Review"). Replays a hand's action log and grades
 * each decision the reviewed seat made against the coach's recommendation,
 * producing an accuracy score and a list of mistakes with explanations.
 *
 * Like the coach, every sentence also comes as a key into ENGINE_REASON_KEYS
 * plus params, so the app can translate it; the English text is the English
 * template filled with those params.
 */
import { coachAction, COACH_SKILL, currentShanten, honourTai, rankDiscards, shantenAfterClaim, type DiscardAdvice } from './bot';
import { applyAction, dealFromSnapshot, legalActions, sameAction, type Action, type GameState, type LoggedAction, type MatchSnapshot } from './game';
import {
  claimNames,
  closeCallSafer,
  efficientDiscard,
  fillTemplate,
  HINT_REASON_KEYS,
  lastDiscardPick,
  likeliestReady,
  LOOKS_READY,
  mostEfficient,
  percent,
  REVIEW_DANGER_GAP,
  tradeKind,
  type Reason,
  type ReasonLocale,
  type ReasonParams,
  type ReasonTemplate,
} from './hints';
import { type RuleSet } from './rules';
import { isHonorKind, kindInfo, kindOf, KIND_WIND, SUIT_EN, SUIT_ZH, type Kind, type Suit, type TileId } from './tiles';

/**
 * How a move compares with the coach's. `choice` is the neutral verdict for a move a lesson teaches as the
 * player's own judgement (a fold, two or more from ready against a player who looks ready, to a tile clearly safer
 * than the coach's; keeping a value-honour pair; playing for a flush with eleven or more of a suit; a 碰 of a value
 * honour that keeps the hand as close to ready): the coach plays otherwise, and the line says what it would have
 * done and why.
 */
export type MoveGrade = 'best' | 'good' | 'choice' | 'inaccuracy' | 'mistake' | 'blunder';

export interface ReviewedMove {
  n: number;
  phase: GameState['phase'];
  actual: Action;
  best: Action | null;
  grade: MoveGrade;
  /** Shanten before the decision (3n+2 hand for discards). */
  shantenBefore: number;
  /** Shanten after the actual move vs after the best move (discards only). */
  shantenActual?: number;
  shantenBest?: number;
  acceptanceActual?: number;
  acceptanceBest?: number;
  explanation: string;
  /** Machine-readable form of `explanation`. */
  reasonKey: string;
  reasonParams: ReasonParams;
  /** Hand (concealed tiles) at the moment of the decision, for display. */
  hand: TileId[];
  highlightActual?: Kind;
  highlightBest?: Kind;
}

export interface HandReview {
  seat: number;
  accuracy: number;
  moves: ReviewedMove[];
  counts: Record<MoveGrade, number>;
  summary: string;
  /** Machine-readable form of `summary`. */
  summaryKey: string;
  summaryParams: ReasonParams;
}

/**
 * Review templates. Discard params name tiles by `actual`/`best` (codes) and
 * `actualName`/`bestName` (Chinese tile names, used in both languages).
 * zh-TW templates: first pass, needs native review.
 */
export const REVIEW_REASON_KEYS = {
  'review.summary.none': { en: 'No decisions to review.', 'zh-TW': '沒有可以覆盤的決策。' },
  'review.summary.counts': {
    en: '%{accuracy}% accuracy over %{moves} decisions — %{blunders} blunders, %{mistakes} mistakes, %{inaccuracies} inaccuracies.',
    'zh-TW': '%{moves} 個決策，準確率 %{accuracy}%：大失誤 %{blunders} 次、失誤 %{mistakes} 次、欠佳 %{inaccuracies} 次。',
  },

  'review.grade.best': { en: 'Best', 'zh-TW': '最佳' },
  'review.grade.good': { en: 'Good', 'zh-TW': '不錯' },
  'review.grade.choice': { en: 'Your call', 'zh-TW': '由你判斷' },
  'review.grade.inaccuracy': { en: 'Inaccuracy ?!', 'zh-TW': '欠佳 ?!' },
  'review.grade.mistake': { en: 'Mistake ?', 'zh-TW': '失誤 ?' },
  'review.grade.blunder': { en: 'Blunder ??', 'zh-TW': '大失誤 ??' },

  'review.discard.missedWin': { en: 'You had a winning hand and discarded instead of declaring 胡.', 'zh-TW': '你已經可以胡了，卻沒有喊胡，而是打出一張牌。' },
  // The coach's own tile, when it is also an efficient one (as the discard puzzles judge it).
  'review.discard.best': {
    en: 'Discarding %{actualName} was the coach’s choice, and an efficient one: as close to ready as any discard, with about as many tiles that improve your hand.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣，也是有效率的打法：離聽牌最近，進張也差不多最多。',
  },
  // The coach's own tile when it traded improving tiles for something (`tradeKind`); `effName` is the efficient tile.
  'review.discard.coachSafer': {
    en: 'Discarding %{actualName} was the coach’s choice: %{effName} keeps more tiles that improve your hand, but %{actualName} is less likely to give another player a win.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 進張比較多，但打 %{actualName} 比較不會讓別人胡。',
  },
  'review.discard.coachClaimable': {
    en: 'Discarding %{actualName} was the coach’s choice: %{effName} keeps more tiles that improve your hand, but after %{actualName} the tiles you need are easier to get from other players’ discards.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 進張比較多，但打 %{actualName} 之後要的牌比較容易從別人打出的牌拿到。',
  },
  'review.discard.coachClose': {
    en: 'Discarding %{actualName} was the coach’s choice, in a close call with %{effName}: counting the tiles other players’ discards can bring, your chances were about the same either way.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣，跟打 %{effName} 差不多：把別人打出的牌也算進去，兩種打法的機會差不多。',
  },
  // A close call that a safety edge below REVIEW_DANGER_GAP decided (`closeCallSafer`).
  'review.discard.coachCloseSafer': {
    en: 'Discarding %{actualName} was the coach’s choice, in a close call with %{effName}: counting the tiles other players’ discards can bring, your chances were about the same either way, and %{actualName} was slightly less likely to deal in.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣，跟打 %{effName} 差不多：把別人打出的牌也算進去，兩種打法的機會差不多，而 %{actualName} 稍微比較不會放槍。',
  },
  // Another tile than the coach's, as close to ready, within 5 percent of its improving tiles and about as safe.
  'review.discard.asGood': {
    en: 'Discarding %{actualName} was as good as the coach’s %{bestName}: as close to ready, with about as many tiles that improve your hand, and about as safe.',
    'zh-TW': '打 %{actualName} 跟教練打 %{bestName} 一樣好：離聽牌一樣近，進張差不多，也差不多安全。',
  },
  // At least REVIEW_DANGER_GAP likelier to deal in: the first form when the coach's read of some opponent reached
  // LOOKS_READY, the Quiet form otherwise.
  'review.discard.lessSafe': {
    en: '%{actualName} leaves you as many tiles from ready, but %{bestName} was safer against an opponent who looked ready.',
    'zh-TW': '打 %{actualName} 離聽牌一樣近，但面對看起來已經聽牌的對手，打 %{bestName} 比較安全。',
  },
  'review.discard.lessSafeQuiet': {
    en: '%{actualName} leaves you as many tiles from ready, but %{bestName} was less likely to give another player a win.',
    'zh-TW': '打 %{actualName} 離聽牌一樣近，但打 %{bestName} 比較不會讓別人胡。',
  },
  // The neutral verdicts (grade `choice`) for what the lessons teach as the player's own judgement. Risks are the
  // coach's read of the chance each tile deals in, in percent.
  'review.discard.fold': {
    en: 'A fold, as the defence lessons teach: against a player who looks ready, %{actualName} is less likely to deal in (%{actualRisk}% against %{bestRisk}% by the coach’s read), though it leaves you %{shantenActual} from ready. The coach would throw %{bestName} and stay %{shantenBest} from ready: it never gives up a step towards ready.',
    'zh-TW': '這是防守課教的棄胡：面對看起來已經聽牌的對手，打 %{actualName} 比較不會放槍（照教練的估計是 %{actualRisk}%，打 %{bestName} 是 %{bestRisk}%），只是會差 %{shantenActual} 張才聽牌。教練會打 %{bestName}，維持差 %{shantenBest} 張聽牌：它從不為了安全退後一步。',
  },
  // A safer tile at the same distance, two or more from ready against a player who looks ready: the lesson's fold
  // that did not even cost a step.
  'review.discard.foldSafer': {
    en: 'You threw %{actualName}, safer against a player who looks ready (%{actualRisk}% against %{bestRisk}% by the coach’s read), and stayed as close to ready. Two or more tiles from ready, playing safe is your call, as the defence lessons teach. The coach would throw %{bestName}: it judged the better chance of winning worth the risk.',
    'zh-TW': '你打 %{actualName}，面對看起來已經聽牌的對手比較安全（照教練的估計是 %{actualRisk}%，打 %{bestName} 是 %{bestRisk}%），離聽牌也一樣近。差兩張以上才聽牌時，要不要打安全牌由你判斷，防守課也這樣教。教練會打 %{bestName}：它認為多一點胡牌機會值得這個風險。',
  },
  // The last discard of the hand (`lastDiscardPick`): judged on safety alone, against the safest tile in hand.
  'review.discard.lastDiscard': {
    en: 'The last discard of the hand: nothing can win for you now, so only safety counts, and %{actualName} was as safe as any tile you held (%{actualRisk}% by the coach’s read).',
    'zh-TW': '這是這局最後一張打出的牌：你已經不可能胡，只要看安全，而 %{actualName} 跟你手上最安全的牌一樣安全（照教練的估計是 %{actualRisk}%）。',
  },
  'review.discard.lastDiscardRisky': {
    en: 'The last discard of the hand: nothing can win for you now, so only safety counts, and %{bestName} was less likely to deal in than %{actualName} (%{bestRisk}% against %{actualRisk}% by the coach’s read).',
    'zh-TW': '這是這局最後一張打出的牌：你已經不可能胡，只要看安全，而打 %{bestName} 比較不會放槍（照教練的估計是 %{bestRisk}%，打 %{actualName} 是 %{actualRisk}%）。',
  },
  'review.discard.valuePair': {
    en: 'You kept the pair of %{bestName} for its 台, as the lessons suggest, and stayed as close to ready: that is your call. The coach would throw %{bestName}: it plays for speed and safety and does not weigh 台 against speed.',
    'zh-TW': '你為了台數留著 %{bestName} 的對子，這是課程建議的做法，離聽牌也一樣近：要不要留由你判斷。教練會打 %{bestName}：它只求快和安全，不拿台數跟速度比。',
  },
  'review.discard.flush': {
    en: 'You threw %{actualName} to keep %{suit} for a flush, as the lessons suggest with eleven or more tiles of one suit, and stayed as close to ready: that is your call. The coach would throw %{bestName}: it plays for speed and safety and does not weigh 台 against speed.',
    'zh-TW': '你打 %{actualName}，留著%{suitZh}做一色，這是課程在同一門有十一張以上時建議的做法，離聽牌也一樣近：要不要做由你判斷。教練會打 %{bestName}：它只求快和安全，不拿台數跟速度比。',
  },
  'review.discard.lessAcceptance': {
    en: '%{actualName} leaves you as many tiles from ready but accepts %{acceptanceActual} tiles; %{bestName} accepts %{acceptanceBest}.',
    'zh-TW': '打 %{actualName} 離聽牌一樣近，但只有 %{acceptanceActual} 張進張；打 %{bestName} 有 %{acceptanceBest} 張。',
  },
  'review.discard.worseShanten': {
    en: '%{actualName} leaves you %{shantenActual} from ready; %{bestName} would leave you %{shantenBest}.',
    'zh-TW': '打 %{actualName} 之後差 %{shantenActual} 張聽牌；打 %{bestName} 則差 %{shantenBest} 張。',
  },
  // A step back, two or more from ready against a player who looks ready, that the lessons do not call a fold: the
  // coach's tile was about as safe (within REVIEW_DANGER_GAP), or another tile was clearly safer still.
  'review.discard.foldNoGain': {
    en: '%{actualName} leaves you %{shantenActual} from ready, and %{bestName} was about as safe (%{bestRisk}% against %{actualRisk}% by the coach’s read) while keeping you %{shantenBest} from ready: a fold gains nothing when the tile it keeps is as safe.',
    'zh-TW': '打 %{actualName} 之後差 %{shantenActual} 張聽牌；打 %{bestName} 差不多一樣安全（照教練的估計是 %{bestRisk}%，打 %{actualName} 是 %{actualRisk}%），還能維持差 %{shantenBest} 張聽牌：要留的牌一樣安全時，棄胡沒有好處。',
  },
  'review.discard.foldNotSafest': {
    en: '%{actualName} gives up a step towards ready to play safe, but %{safestName} was safer still (%{safestRisk}% against %{actualRisk}% by the coach’s read): a fold works down from the safest tile. %{actualName} leaves you %{shantenActual} from ready; %{bestName} would leave you %{shantenBest}.',
    'zh-TW': '打 %{actualName} 是為了安全退後一步，但 %{safestName} 更安全（照教練的估計是 %{safestRisk}%，打 %{actualName} 是 %{actualRisk}%）：棄胡要從最安全的牌打起。打 %{actualName} 之後差 %{shantenActual} 張聽牌；打 %{bestName} 則差 %{shantenBest} 張。',
  },

  'review.call.missedWin': { en: 'You could have won on this discard.', 'zh-TW': '這張牌你可以胡。' },
  'review.call.tookWin': { en: 'You took the win on the discard.', 'zh-TW': '你胡了這張打出來的牌。' },
  'review.call.passBest': { en: 'Passing kept your hand flexible.', 'zh-TW': '不吃不碰，讓手牌保有彈性。' },
  'review.call.sameCall': { en: 'Calling here moved you closer to ready.', 'zh-TW': '在這裡吃碰，讓你更接近聽牌。' },
  'review.call.otherCallSame': {
    en: 'Calling was right; the coach preferred a different call that leaves the same shape.',
    'zh-TW': '吃碰是對的；教練偏好另一種吃碰法，留下的牌型一樣。',
  },
  'review.call.worseShanten': {
    en: 'Calling was right, but a different call would have left you %{shantenBest} from ready instead of %{shantenActual}.',
    'zh-TW': '吃碰是對的，但換一種吃碰法會差 %{shantenBest} 張聽牌，而不是差 %{shantenActual} 張。',
  },
  'review.call.shouldCall': { en: 'A %{claimName} would have brought you closer to ready.', 'zh-TW': '%{claimZh}這張本來能讓你更接近聽牌。' },
  'review.call.closerConcealed': {
    en: 'The %{claimName} moved you closer to ready, but gave up 門清 when staying concealed was worth more.',
    'zh-TW': '這次%{claimZh}牌讓你更接近聽牌，但保持門清更有價值，卻被你放棄了。',
  },
  'review.call.closerExposed': { en: 'The %{claimName} moved you closer to ready, but exposed your hand for little gain.', 'zh-TW': '這次%{claimZh}牌讓你更接近聽牌，但亮牌的收穫不大。' },
  'review.call.noGain': { en: 'This %{claimName} did not bring you closer to ready.', 'zh-TW': '這次%{claimZh}牌沒有讓你更接近聽牌。' },
  'review.call.noGainConcealed': { en: 'This %{claimName} did not bring you closer to ready and gave up 門清.', 'zh-TW': '這次%{claimZh}牌沒有讓你更接近聽牌，還放棄了門清。' },
  // The neutral verdict for a 碰 (or 槓) of a value honour that leaves the hand as close to ready: a lesson teaches it.
  'review.call.valuePong': {
    en: 'A %{claimName} of %{honour} that leaves you as close to ready, for its %{tai} 台, is a judgement the lessons leave to you. The coach would pass: it plays for speed and safety and does not weigh 台 against speed, and the %{claimName} brings the hand no closer.',
    'zh-TW': '%{claimZh}%{honour}，離聽牌一樣近，多 %{tai} 台：要不要%{claimZh}，課程讓你自己判斷。教練不會%{claimZh}：它只求快和安全，不拿台數跟速度比，這次%{claimZh}也沒有讓牌更接近聽牌。',
  },

  'review.turn.win': { en: 'You took the win.', 'zh-TW': '你胡牌了。' },
  'review.turn.kong': { en: 'Kong for a replacement draw.', 'zh-TW': '開槓補牌。' },
  'review.turn.kongOverWin': { en: 'You declared a kong instead of taking the win.', 'zh-TW': '可以胡牌卻選擇開槓。' },
  'review.turn.kongNotBest': { en: 'The coach would not kong here (%{best} instead): it changes the shape or costs 門清.', 'zh-TW': '教練這裡不會開槓（建議 %{best}）：會改變牌型或失去門清。' },
} satisfies Record<string, ReasonTemplate>;

export type ReviewReasonKey = keyof typeof REVIEW_REASON_KEYS;

/**
 * Every key the engine puts in a `…Key` field, with its English and zh-TW
 * templates (i18n-js %{param} syntax). The app registers these as translations
 * (see `engineReasonTranslations`) and renders `t(key, params)`.
 */
export const ENGINE_REASON_KEYS: Readonly<Record<string, ReasonTemplate>> = { ...HINT_REASON_KEYS, ...REVIEW_REASON_KEYS };

/** The translation key for each grade's label. */
export const MOVE_GRADE_KEYS: Record<MoveGrade, ReviewReasonKey> = {
  best: 'review.grade.best',
  good: 'review.grade.good',
  choice: 'review.grade.choice',
  inaccuracy: 'review.grade.inaccuracy',
  mistake: 'review.grade.mistake',
  blunder: 'review.grade.blunder',
};

/** Renders an engine key in a locale; an unknown key comes back as itself. */
export function formatEngineReason(key: string, params: ReasonParams, locale: ReasonLocale = 'en'): string {
  const tpl = ENGINE_REASON_KEYS[key];
  return tpl ? fillTemplate(tpl[locale], params) : key;
}

/**
 * The templates for one locale as the nested object i18n-js expects, e.g.
 * `{ hint: { discard: { ready: '…' } } }`. Register it under its own namespace
 * (`i18n.store({ en: { engine: engineReasonTranslations('en') } })`) and look keys
 * up as `t('engine.' + key, params)` so they cannot collide with the app's own.
 */
export function engineReasonTranslations(locale: ReasonLocale): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, tpl] of Object.entries(ENGINE_REASON_KEYS)) {
    const parts = key.split('.');
    let node = out;
    for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
    node[parts[parts.length - 1]] = tpl[locale];
  }
  return out;
}

function reason(key: ReviewReasonKey, params: ReasonParams = {}): Reason {
  return { key, params };
}

/** The text and key fields of a move, from its reason. */
function explained(r: Reason): Pick<ReviewedMove, 'explanation' | 'reasonKey' | 'reasonParams'> {
  return { explanation: fillTemplate(REVIEW_REASON_KEYS[r.key as ReviewReasonKey].en, r.params), reasonKey: r.key, reasonParams: r.params };
}

// A move the lessons teach as the player's call counts as a good one: not the coach's, and not a fault.
const GRADE_WEIGHT: Record<MoveGrade, number> = { best: 1, good: 0.9, choice: 0.9, inaccuracy: 0.6, mistake: 0.3, blunder: 0 };

export function reviewHand(snapshot: MatchSnapshot, seed: string, rules: RuleSet, log: LoggedAction[], seat: number): HandReview {
  let s = dealFromSnapshot(snapshot, seed, rules);
  const moves: ReviewedMove[] = [];
  for (const entry of log) {
    if (entry.seat === seat && s.phase !== 'ended') {
      const graded = gradeMove(s, seat, entry.action, entry.n);
      if (graded) moves.push(graded);
    }
    s = applyAction(s, entry.seat, entry.action);
  }
  const counts: Record<MoveGrade, number> = { best: 0, good: 0, choice: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  for (const m of moves) counts[m.grade]++;
  const accuracy = moves.length ? Math.round((moves.reduce((a, m) => a + GRADE_WEIGHT[m.grade], 0) / moves.length) * 100) : 100;
  const sum =
    moves.length === 0
      ? reason('review.summary.none')
      : reason('review.summary.counts', { accuracy, moves: moves.length, blunders: counts.blunder, mistakes: counts.mistake, inaccuracies: counts.inaccuracy });
  const summary = fillTemplate(REVIEW_REASON_KEYS[sum.key as ReviewReasonKey].en, sum.params);
  return { seat, accuracy, moves, counts, summary, summaryKey: sum.key, summaryParams: sum.params };
}

/** The distance a discard leaves, as the coach compares them (at a 嚦咕嚦咕 table, `rank`). */
const distanceOf = (o: DiscardAdvice): number => o.rank ?? o.shanten;

/**
 * The suit (0 萬, 1 筒, 2 條) `seat` holds eleven or more tiles of, counting three for each of its sets in that
 * suit, while no set of another suit rules a flush out; or -1. The value lesson's "When to commit".
 */
export function flushSuitInReach(s: GameState, seat: number): number {
  const p = s.players[seat];
  const tiles = [0, 0, 0];
  for (const t of p.hand) {
    const k = kindOf(t);
    if (k < KIND_WIND) tiles[Math.floor(k / 9)]++;
  }
  const setSuits = new Set<number>();
  for (const m of p.melds) {
    const k = kindOf(m.tiles[0]);
    if (k < KIND_WIND) {
      setSuits.add(Math.floor(k / 9));
      tiles[Math.floor(k / 9)] += 3;
    }
  }
  for (let suit = 0; suit < 3; suit++) if (tiles[suit] >= 11 && [...setSuits].every((x) => x === suit)) return suit;
  return -1;
}

/**
 * Which lesson, if any, teaches the player's discard `mine` where the coach throws `top` (`gradeMove`) as the
 * player's call; `ranked` is every discard as the coach rates it.
 */
function lessonDiscard(s: GameState, seat: number, mine: DiscardAdvice, top: DiscardAdvice, ranked: readonly DiscardAdvice[]): 'fold' | 'foldSafer' | 'valuePair' | 'flush' | null {
  const dDist = distanceOf(mine) - distanceOf(top);
  const riskier = mine.danger - top.danger >= REVIEW_DANGER_GAP;
  // Defence, "When to fold, when to push": two or more tiles from ready, a player who looks ready, and a tile
  // clearly safer than the coach's. A step back must also be to one of the safest tiles in hand ("How to fold
  // well": work down the safety ladder).
  const foldable = distanceOf(top) >= 2 && top.danger - mine.danger >= REVIEW_DANGER_GAP && likeliestReady(s, seat) >= LOOKS_READY;
  if (dDist > 0) return foldable && mine.danger - safestDanger(ranked) < REVIEW_DANGER_GAP ? 'fold' : null;
  if (dDist !== 0 || riskier) return null;
  if (foldable) return 'foldSafer';
  // Value, "Keep value pairs": the coach breaks a pair of an honour that scores for this seat; the player keeps it.
  const pair = s.players[seat].hand.filter((t) => kindOf(t) === top.kind).length === 2;
  if (isHonorKind(top.kind) && honourTai(s, seat, top.kind) > 0 && pair) return 'valuePair';
  // Value, "When to commit": eleven or more of a suit; the coach throws one of them, the player another tile.
  const suit = flushSuitInReach(s, seat);
  if (suit >= 0 && top.kind < KIND_WIND && Math.floor(top.kind / 9) === suit && !(mine.kind < KIND_WIND && Math.floor(mine.kind / 9) === suit)) return 'flush';
  return null;
}

/** The lowest chance of dealing in among `ranked`. */
const safestDanger = (ranked: readonly DiscardAdvice[]): number => Math.min(...ranked.map((o) => o.danger));

/** The safest discard in `ranked`, the first in the coach's order on a tie. */
const safestOf = (ranked: readonly DiscardAdvice[]): DiscardAdvice => ranked.reduce((a, b) => (b.danger < a.danger ? b : a));

/** How the review grades `seat` making `actual` in `s` (one decision of `reviewHand`; null when it was forced). */
export function reviewDecision(s: GameState, seat: number, actual: Action): ReviewedMove | null {
  return gradeMove(s, seat, actual, 0);
}

function gradeMove(s: GameState, seat: number, actual: Action, n: number): ReviewedMove | null {
  const legal = legalActions(s, seat);
  if (legal.length <= 1) return null; // forced
  const hand = s.players[seat].hand.slice();
  const best = coachAction(s, seat);
  const shantenBefore = safeShanten(s, seat);

  if (s.phase === 'discard' && actual.type === 'discard') {
    if (best && best.type === 'hu') {
      const k = kindOf(actual.tile);
      return { n, phase: s.phase, actual, best, grade: 'blunder', shantenBefore, ...explained(reason('review.discard.missedWin', { actual: kindInfo(k).code })), hand, highlightActual: k };
    }
    const ranked = rankDiscards(s, seat, COACH_SKILL);
    const mine = ranked.find((r) => r.kind === kindOf(actual.tile));
    if (!ranked[0] || !mine) return null;
    // The last discard of the hand is judged on safety alone, against the safest tile, as the coach's hint is.
    const last = lastDiscardPick(s, ranked);
    if (last) {
      const risky = mine.danger - last.danger >= REVIEW_DANGER_GAP;
      const params: ReasonParams = {
        actual: kindInfo(mine.kind).code,
        best: kindInfo(last.kind).code,
        actualName: kindInfo(mine.kind).nameZh,
        bestName: kindInfo(last.kind).nameZh,
        actualRisk: percent(mine.danger),
        bestRisk: percent(last.danger),
      };
      return {
        n,
        phase: s.phase,
        actual,
        best: { type: 'discard', tile: last.tile },
        grade: risky ? 'inaccuracy' : 'best',
        shantenBefore,
        shantenActual: mine.shanten,
        shantenBest: last.shanten,
        acceptanceActual: mine.acceptance,
        acceptanceBest: last.acceptance,
        ...explained(reason(risky ? 'review.discard.lastDiscardRisky' : 'review.discard.lastDiscard', params)),
        hand,
        highlightActual: mine.kind,
        highlightBest: last.kind,
      };
    }
    const top = ranked[0];
    // Never below 0: the coach never gives up a step towards ready.
    const dDist = distanceOf(mine) - distanceOf(top);
    const accRatio = top.acceptance > 0 ? mine.acceptance / top.acceptance : 1;
    // The player's tile is likelier to deal in than the coach's by a gap that matters.
    const riskier = mine.danger - top.danger >= REVIEW_DANGER_GAP;
    const lesson = mine.kind === top.kind ? null : lessonDiscard(s, seat, mine, top, ranked);
    let grade: MoveGrade;
    if (mine.kind === top.kind || (dDist === 0 && accRatio >= 0.95 && !riskier)) grade = 'best';
    else if (lesson) grade = 'choice';
    else if (dDist === 0 && accRatio >= 0.7) grade = 'good';
    else if (dDist === 0) grade = 'inaccuracy';
    else if (dDist === 1) grade = 'mistake';
    else grade = 'blunder';
    const eff = mostEfficient(ranked);
    const safest = safestOf(ranked);
    const suit = flushSuitInReach(s, seat);
    const suitCode = (['m', 'p', 's'] as Suit[])[Math.max(0, suit)];
    const params: ReasonParams = {
      actual: kindInfo(mine.kind).code,
      best: kindInfo(top.kind).code,
      actualName: kindInfo(mine.kind).nameZh,
      bestName: kindInfo(top.kind).nameZh,
      eff: kindInfo(eff.kind).code,
      effName: kindInfo(eff.kind).nameZh,
      shantenActual: mine.shanten,
      shantenBest: top.shanten,
      acceptanceActual: mine.acceptance,
      acceptanceBest: top.acceptance,
      actualRisk: percent(mine.danger),
      bestRisk: percent(top.danger),
      suit: SUIT_EN[suitCode],
      suitZh: `${SUIT_ZH[suitCode]}子`,
      safest: kindInfo(safest.kind).code,
      safestName: kindInfo(safest.kind).nameZh,
      safestRisk: percent(safest.danger),
    };
    const looked = likeliestReady(s, seat) >= LOOKS_READY;
    // A step back where the lesson's fold applies in all but safety: say why it is not one.
    const foldMiss = !lesson && dDist > 0 && distanceOf(top) >= 2 && looked;
    let key: ReviewReasonKey;
    if (grade === 'best' && mine.kind !== top.kind) key = 'review.discard.asGood';
    else if (grade === 'best' && efficientDiscard(mine, ranked)) key = 'review.discard.best';
    else if (grade === 'best') {
      // The coach's own tile, which traded improving tiles: say for what, as its hint did.
      const kind = tradeKind(mine, eff);
      key =
        kind === 'safer'
          ? 'review.discard.coachSafer'
          : kind === 'claimable'
            ? 'review.discard.coachClaimable'
            : closeCallSafer(mine, eff)
              ? 'review.discard.coachCloseSafer'
              : 'review.discard.coachClose';
    } else if (lesson) key = `review.discard.${lesson}`;
    else if (dDist === 0 && riskier) key = looked ? 'review.discard.lessSafe' : 'review.discard.lessSafeQuiet';
    else if (dDist === 0) key = 'review.discard.lessAcceptance';
    else if (foldMiss && Math.abs(top.danger - mine.danger) < REVIEW_DANGER_GAP) key = 'review.discard.foldNoGain';
    else if (foldMiss && top.danger - mine.danger >= REVIEW_DANGER_GAP) key = 'review.discard.foldNotSafest';
    else key = 'review.discard.worseShanten';
    return {
      n,
      phase: s.phase,
      actual,
      best: { type: 'discard', tile: top.tile },
      grade,
      shantenBefore,
      shantenActual: mine.shanten,
      shantenBest: top.shanten,
      acceptanceActual: mine.acceptance,
      acceptanceBest: top.acceptance,
      ...explained(reason(key, params)),
      hand,
      highlightActual: mine.kind,
      highlightBest: top.kind,
    };
  }

  if (s.phase === 'claim') {
    const bestIsPass = !best || best.type === 'pass';
    const actualIsPass = actual.type === 'pass';
    const tile = s.pending ? kindInfo(kindOf(s.pending.tile)).code : '';
    const move = (grade: MoveGrade, key: ReviewReasonKey, moveBest: Action | null, params: ReasonParams = {}): ReviewedMove => ({
      n,
      phase: s.phase,
      actual,
      best: moveBest,
      grade,
      shantenBefore,
      ...explained(reason(key, { tile, ...params })),
      hand,
    });
    if (legal.some((a) => a.type === 'hu') && actual.type !== 'hu') return move('blunder', 'review.call.missedWin', { type: 'hu' });
    if (actual.type === 'hu') return move('best', 'review.call.tookWin', best);
    if (actualIsPass && bestIsPass) return move('best', 'review.call.passBest', best);
    if (!actualIsPass && !bestIsPass) {
      // Both called: the same call is best; a different call is judged by where it leaves the hand.
      if (sameAction(best!, actual, s, seat)) return move('best', 'review.call.sameCall', best);
      const mineAfter = shantenAfterClaim(s, seat, actual);
      const bestAfter = shantenAfterClaim(s, seat, best!);
      if (mineAfter <= bestAfter) return move('good', 'review.call.otherCallSame', best, { shantenActual: mineAfter, shantenBest: bestAfter });
      return move('inaccuracy', 'review.call.worseShanten', best, { shantenActual: mineAfter, shantenBest: bestAfter });
    }
    const concealed = s.players[seat].melds.every((m) => m.concealed);
    if (actualIsPass) return move('inaccuracy', 'review.call.shouldCall', best, claimNames(best!.type));
    // The player called where the coach would pass. Did the call at least improve the hand?
    const after = shantenAfterClaim(s, seat, actual);
    const named = { shantenBefore, shantenAfter: after, ...claimNames(actual.type) };
    // A 碰 (or 槓) of an honour that scores, leaving the hand as close to ready: the lessons leave it to the player,
    // except on a concealed ready hand, where they teach passing to keep 門清.
    const k = kindOf(s.pending!.tile);
    const tai = honourTai(s, seat, k);
    if ((actual.type === 'pong' || actual.type === 'kong') && tai > 0 && after === shantenBefore && !(concealed && shantenBefore === 0)) {
      return move('choice', 'review.call.valuePong', best, { ...named, honour: kindInfo(k).nameZh, tai });
    }
    if (after < shantenBefore) return move('inaccuracy', concealed ? 'review.call.closerConcealed' : 'review.call.closerExposed', best, named);
    return move('mistake', concealed ? 'review.call.noGainConcealed' : 'review.call.noGain', best, named);
  }

  if (actual.type === 'hu') {
    return { n, phase: s.phase, actual, best, grade: 'best', shantenBefore, ...explained(reason('review.turn.win')), hand };
  }
  if (actual.type === 'kong') {
    // A kong is only 'best' when the coach would also declare it; declaring one over a win is a blunder,
    // and one the coach would not make (it damages the shape or costs 門清) is an inaccuracy.
    if (best && best.type === 'hu') return { n, phase: s.phase, actual, best, grade: 'blunder', shantenBefore, ...explained(reason('review.turn.kongOverWin')), hand };
    if (best && !sameAction(best, actual, s, seat)) {
      const bestCode = best.type === 'discard' ? kindInfo(kindOf(best.tile)).code : best.type;
      return { n, phase: s.phase, actual, best, grade: 'inaccuracy', shantenBefore, ...explained(reason('review.turn.kongNotBest', { best: bestCode })), hand };
    }
    return { n, phase: s.phase, actual, best, grade: 'best', shantenBefore, ...explained(reason('review.turn.kong')), hand };
  }
  return null;
}

function safeShanten(s: GameState, seat: number): number {
  try {
    return currentShanten(s, seat);
  } catch {
    return 0;
  }
}
