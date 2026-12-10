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
  describeKind,
  efficientDiscard,
  fillTemplate,
  HINT_REASON_KEYS,
  lastDiscardPick,
  likeliestReady,
  LOOKS_READY,
  mostEfficient,
  percent,
  REVIEW_DANGER_GAP,
  shownTai,
  tradeKind,
  tradeParts,
  waitWorth,
  worthMore,
  worthParams,
  type Reason,
  type ReasonLocale,
  type ReasonParams,
  type ReasonTemplate,
} from './hints';
import { type RuleSet } from './rules';
import { VALUE_TOLERANCE, valueTileScore } from './valuecount';
import { isHonorKind, kindInfo, kindOf, KIND_WIND, SUIT_EN, SUIT_ZH, type Kind, type Suit, type TileId } from './tiles';

/**
 * How a move compares with the coach's. `choice` is the neutral verdict for a move a lesson teaches as the
 * player's own judgement (a fold, two or more from ready against a player who looks ready, to a tile clearly safer
 * than the coach's; before the hand is ready, keeping a value-honour pair or playing for a flush with eleven or more
 * of a suit; once it is ready, the wider wait against the one worth more or the other way round, when the value
 * puzzles' count calls the two close and the player's tile is not clearly less safe; a 碰 of a value honour that keeps the hand as close to ready): the coach plays
 * otherwise, and the line says what it would have done and why.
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
  // The coach's own ready tile, which keeps fewer winning tiles than `effName` because its wait is worth more
  // (`worthMore`): each wait with its tiles, copies left and 台, and what a win pays on average (`worthParams`). Its
  // ready lines are chosen by `READY_LINES` too.
  'review.discard.coachWorthMore': {
    en: 'Discarding %{actualEn} was the coach’s choice: %{effEn} leaves more winning tiles, but the wait after %{actualEn} is worth more. Waiting on %{waits}, a win pays about %{points} points on average, against about %{otherPoints} waiting on %{otherWaits}.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 聽的張數比較多，但打 %{actualName} 之後聽的牌比較大。聽 %{waitsZh}，胡了平均約 %{points} 分；聽 %{otherWaitsZh}，約 %{otherPoints} 分。',
  },
  // The same when the safety edge was needed too (`tradeKind` 'saferValue') and neither edge alone, with the speed part,
  // would have been enough, but the two together were (`READY_LINES` coachSaferWorthMore).
  'review.discard.coachSaferWorthMore': {
    en: 'Discarding %{actualEn} was the coach’s choice: %{effEn} leaves more winning tiles, but %{actualEn} is less likely to give another player a win, and the wait after it is worth more. Waiting on %{waits}, a win pays about %{points} points on average, against about %{otherPoints} waiting on %{otherWaits}. Neither edge alone would have made up for the extra tiles; together they did.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 聽的張數比較多，但打 %{actualName} 比較不會讓別人胡，之後聽的牌也比較大。聽 %{waitsZh}，胡了平均約 %{points} 分；聽 %{otherWaitsZh}，約 %{otherPoints} 分。光靠其中一項抵不過少聽的張數，兩項加起來才划算。',
  },
  // The same when one edge alone, with the speed part, would have been enough (`READY_LINES` coachSaferWorthMoreAlone).
  'review.discard.coachSaferWorthMoreAlone': {
    en: 'Discarding %{actualEn} was the coach’s choice: %{effEn} leaves more winning tiles, but %{actualEn} is less likely to give another player a win, and the wait after it is worth more. Waiting on %{waits}, a win pays about %{points} points on average, against about %{otherPoints} waiting on %{otherWaits}. Even one of these edges alone would have made up for the extra tiles.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 聽的張數比較多，但打 %{actualName} 比較不會讓別人胡，之後聽的牌也比較大。聽 %{waitsZh}，胡了平均約 %{points} 分；聽 %{otherWaitsZh}，約 %{otherPoints} 分。光靠其中一項，就已經抵得過少聽的張數。',
  },
  // The same, when even the two edges together, without the tie-breaks, fell short: the tie-breaks made up the rest.
  'review.discard.coachSaferWorthMoreTie': {
    en: 'Discarding %{actualEn} was the coach’s choice: %{effEn} leaves more winning tiles, but %{actualEn} is less likely to give another player a win, and the wait after it is worth more. Waiting on %{waits}, a win pays about %{points} points on average, against about %{otherPoints} waiting on %{otherWaits}. Neither edge alone, nor the two together, would have made up for the extra tiles; the coach’s order for close tiles, which also lets %{actualEn} go first, made up the rest.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 聽的張數比較多，但打 %{actualName} 比較不會讓別人胡，之後聽的牌也比較大。聽 %{waitsZh}，胡了平均約 %{points} 分；聽 %{otherWaitsZh}，約 %{otherPoints} 分。光靠其中一項，或兩項加起來，都還抵不過少聽的張數；兩張牌接近時教練本來也先打 %{actualName}，這一點補足了差距。',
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
  // Another tile than the coach's, as close to ready, within 5 percent of its improving tiles and about as safe; when
  // both leave the hand ready, also from 95 to 105 percent of its winning tiles, within READY_EVEN in expected points
  // and accepted by the value puzzles' count (`READY_LINES` asGood).
  'review.discard.asGood': {
    en: 'Discarding %{actualName} was as good as the coach’s %{bestName}: as close to ready, with about as many tiles that improve your hand, and about as safe.',
    'zh-TW': '打 %{actualName} 跟教練打 %{bestName} 一樣好：離聽牌一樣近，進張差不多，也差不多安全。',
  },
  // Both ready, the player's tile keeping more than 105 percent of the coach's winning tiles, and "as good" by the
  // coach's count (`READY_LINES` asGoodWider): the coach turned the wider wait down by a small margin.
  'review.discard.asGoodWider': {
    en: 'Discarding %{actualName} was as good as the coach’s %{bestName}: your hand stays ready with more winning tiles, and %{actualName} is about as safe. The coach puts its own tile first, but by its count the difference is small.',
    'zh-TW': '打 %{actualName} 跟教練打 %{bestName} 一樣好：一樣聽牌，聽的張數還比較多，也差不多安全。教練把自己那張排在前面，但照它的算法差別很小。',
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
    en: 'You kept the pair of %{bestName} for its 台, as the lessons suggest, and stayed as close to ready: that is your call. The coach would throw %{bestName}: until its hand is ready it plays for speed and safety and does not weigh 台 against speed.',
    'zh-TW': '你為了台數留著 %{bestName} 的對子，這是課程建議的做法，離聽牌也一樣近：要不要留由你判斷。教練會打 %{bestName}：聽牌之前，它只求快和安全，不拿台數跟速度比。',
  },
  'review.discard.flush': {
    en: 'You threw %{actualName} to keep %{suit} for a flush, as the lessons suggest with eleven or more tiles of one suit, and stayed as close to ready: that is your call. The coach would throw %{bestName}: until its hand is ready it plays for speed and safety and does not go for patterns.',
    'zh-TW': '你打 %{actualName}，留著%{suitZh}做一色，這是課程在同一門有十一張以上時建議的做法，離聽牌也一樣近：要不要做由你判斷。教練會打 %{bestName}：聽牌之前，它只求快和安全，不刻意做牌型。',
  },
  // Both ready, and the player kept the wider wait where the coach takes the wait worth more (`worthMore`), or the
  // wait worth more where the coach takes the wider one. Every line between two ready discards is chosen by its
  // condition in `READY_LINES`, which says when what it claims is true of the coach's numbers; the grade comes from the
  // case (`readyLine`). `waits` is the player's wait. English names tiles with their English names too
  // (`describeKind`), as the wait lists do.
  'review.discard.widerWait': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}, and it judged that worth more. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is close enough, so this is your call, as the 台 value lessons teach.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分，它認為那樣比較划算。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法差不了多少，所以由你判斷，「做台」課程也這樣教。',
  },
  'review.discard.widerWaitAsMuch': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}. It reckons your chance of winning, which grows more slowly than the number of tiles, so it gives up tiles for a bigger win sooner than the Keep the 台 puzzles do. By their count (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分。它算的是胡牌的機會，而機會不會跟張數成正比增加，所以它比「保住台數」題目更願意為了胡得大而少聽幾張。照題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
  },
  // The same wider wait, when the product favours the coach's wait but the wider wait's chance of winning is up by at
  // least as much as its tiles (`widerWaitAsMuchAhead`); or when the product comes out about even and a safety edge
  // under the one-point floor (`widerWaitAsMuchCloseSafer`) or the tie-breaks (`widerWaitAsMuchClose`) tipped it.
  'review.discard.widerWaitAsMuchAhead': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}. By its count (the chance of winning times what a win pays), its own wait still comes out ahead. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），還是它的聽法比較划算。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
  },
  'review.discard.widerWaitAsMuchCloseSafer': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}. By its count (the chance of winning times what a win pays), the two waits come out about even, and %{bestEn} is slightly less likely to give another player a win, which tipped it. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；打 %{bestName} 稍微比較不會讓別人胡，所以它選了這張。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
  },
  'review.discard.widerWaitAsMuchClose': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}. By its count (the chance of winning times what a win pays), the two waits come out about even, and between two tiles this close the coach lets %{bestEn} go first. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is worth at least as much, so this is your call, as the 台 value lessons teach.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；兩張牌這麼接近時，教練先打 %{bestName}。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷，「做台」課程也這樣教。',
  },
  // A ready tile that keeps about as many winning tiles as the coach's (at least 95 percent, no more) but a smaller
  // win, and that the value puzzles' count rejects (grade `good`), whatever part of the coach's lead is largest. The
  // Often form adds that the coach's winning tiles also come more often (its claim-aware win chance is higher).
  'review.discard.smallerWaitOften': {
    en: 'You kept a wait with about as many winning tiles as the coach’s, %{waits}, but a smaller win: about %{points} points on average against about %{otherPoints}. The coach would throw %{bestEn} and wait on %{otherWaits}, and its winning tiles also come more often, counting the tiles other players’ discards can bring. By the count of the Keep the 台 puzzles (tiles left times what a win pays), the coach’s wait is clearly worth more.',
    'zh-TW': '你留下的聽法是 %{waitsZh}，張數跟教練的差不多，但胡得比較小：平均約 %{points} 分，教練的約 %{otherPoints} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}；把別人打出的牌也算進去，它聽的牌也比較常來。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），教練的聽法明顯比較值錢。',
  },
  'review.discard.smallerWait': {
    en: 'You kept a wait with about as many winning tiles as the coach’s, %{waits}, but a smaller win: about %{points} points on average against about %{otherPoints}. The coach would throw %{bestEn} and wait on %{otherWaits}. By the count of the Keep the 台 puzzles (tiles left times what a win pays), the coach’s wait is clearly worth more.',
    'zh-TW': '你留下的聽法是 %{waitsZh}，張數跟教練的差不多，但胡得比較小：平均約 %{points} 分，教練的約 %{otherPoints} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），教練的聽法明顯比較值錢。',
  },
  'review.discard.widerWaitSmaller': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}. By the count of the Keep the 台 puzzles (tiles left times what a win pays), the coach’s wait is clearly worth more: the extra tiles do not make up for the smaller wins.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），教練的聽法明顯比較值錢：多聽的張數補不回胡得比較小。',
  },
  'review.discard.widerWaitLessSafe': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}, and %{bestEn} is also less likely to give another player a win (%{bestRisk}% against %{actualRisk}% for %{actualEn}, by the coach’s read). It judged the two together worth more than the extra tiles.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分；而且打 %{bestName} 比較不會讓別人胡（照教練的估計是 %{bestRisk}%，打 %{actualName} 是 %{actualRisk}%）。它認為這兩點加起來，比多聽的張數划算。',
  },
  'review.discard.widerWaitLessSafeTie': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}, and %{bestEn} is also less likely to give another player a win (%{bestRisk}% against %{actualRisk}% for %{actualEn}, by the coach’s read). By its count the two together did not quite make up for the extra tiles; its order for close tiles, which also lets %{bestEn} go first, made up the rest.',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分；而且打 %{bestName} 比較不會讓別人胡（照教練的估計是 %{bestRisk}%，打 %{actualName} 是 %{actualRisk}%）。照它的算法，這兩點加起來還抵不過多聽的張數；兩張牌接近時它本來也先打 %{bestName}，這一點補足了差距。',
  },
  'review.discard.widerWaitLessSafeValue': {
    en: 'You kept the wider wait, %{waits}: more winning tiles than the coach’s (%{more} more). The coach would throw %{bestEn} and wait on %{otherWaits}: fewer tiles, but a win pays about %{otherPoints} points on average against about %{points}, and it judged the bigger win alone worth more than the extra tiles. %{bestEn} is also less likely to give another player a win (%{bestRisk}% against %{actualRisk}% for %{actualEn}, by the coach’s read).',
    'zh-TW': '你留下比較寬的聽法，聽 %{waitsZh}，比教練的多 %{more} 張。教練會打 %{bestName}，聽 %{otherWaitsZh}：張數比較少，但胡了平均約 %{otherPoints} 分，你的約 %{points} 分；光是胡得比較大，它就認為比多聽的張數划算。而且打 %{bestName} 也比較不會讓別人胡（照教練的估計是 %{bestRisk}%，打 %{actualName} 是 %{actualRisk}%）。',
  },
  'review.discard.valueWait': {
    en: 'You kept the wait worth more, %{waits}: a win pays about %{points} points on average against about %{otherPoints}. The coach would throw %{bestEn} and wait on %{otherWaits}, %{more} more: counting how often each tile comes, it judged the wider wait worth more. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is close enough, so this is your call.',
    'zh-TW': '你留下比較大的聽法，聽 %{waitsZh}，胡了平均約 %{points} 分，教練的約 %{otherPoints} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，多 %{more} 張：把每張牌多常出現算進去，它認為比較寬的聽法划算。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法差不了多少，所以由你判斷。',
  },
  'review.discard.valueWaitAsMuch': {
    en: 'You kept the wait worth more, %{waits}: a win pays about %{points} points on average against about %{otherPoints}. The coach would throw %{bestEn} and wait on %{otherWaits}, %{more} more: counting how often each tile comes, it judged the wider wait worth more. By the count of the Keep the 台 puzzles (tiles left times what a win pays), your wait is worth at least as much, so this is your call.',
    'zh-TW': '你留下比較大的聽法，聽 %{waitsZh}，胡了平均約 %{points} 分，教練的約 %{otherPoints} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，多 %{more} 張：把每張牌多常出現算進去，它認為比較寬的聽法划算。照「保住台數」題目的算法（剩下的張數乘上胡了能拿的分數），你的聽法至少一樣值錢，所以由你判斷。',
  },
  // The fallbacks between two ready discards (`READY_LINES`), when no line above holds. They show both waits and what
  // each pays and claim only what the coach's numbers bear out: its winning tiles come more often and its chance of
  // winning times what a win pays is higher (`readyFaster`); that product alone is higher (`readyCountAhead`); the
  // product comes out about even (within READY_EVEN) and a safety edge under the one-point floor, the tie-breaks, or
  // both together tipped it (`readyCloseSafer`, `readyClose`, `readyCloseBoth`); and, last, that the coach's count puts
  // its tile first, which always holds (`readyAhead`).
  'review.discard.readyFaster': {
    en: 'You kept a ready hand waiting on %{waits}: a win pays about %{points} points on average. The coach would throw %{bestEn} and wait on %{otherWaits}, about %{otherPoints} a win. Counting the tiles other players’ discards can bring, its winning tiles come more often, and by its count (the chance of winning times what a win pays) its wait is worth more.',
    'zh-TW': '你聽 %{waitsZh}，胡了平均約 %{points} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，胡了約 %{otherPoints} 分。把別人打出的牌也算進去，它聽的牌比較常來；照它的算法（胡牌的機會乘上胡了能拿的分數），它的聽法比較划算。',
  },
  'review.discard.readyCountAhead': {
    en: 'You kept a ready hand waiting on %{waits}: a win pays about %{points} points on average. The coach would throw %{bestEn} and wait on %{otherWaits}, about %{otherPoints} a win. By its count (the chance of winning times what a win pays), its wait is worth more.',
    'zh-TW': '你聽 %{waitsZh}，胡了平均約 %{points} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，胡了約 %{otherPoints} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），它的聽法比較划算。',
  },
  'review.discard.readyCloseSafer': {
    en: 'You kept a ready hand waiting on %{waits}: a win pays about %{points} points on average. The coach would throw %{bestEn} and wait on %{otherWaits}, about %{otherPoints} a win. By its count (the chance of winning times what a win pays), the two waits come out about even, and %{bestEn} is slightly less likely to give another player a win, which tipped it.',
    'zh-TW': '你聽 %{waitsZh}，胡了平均約 %{points} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，胡了約 %{otherPoints} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；打 %{bestName} 稍微比較不會讓別人胡，所以它選了這張。',
  },
  'review.discard.readyClose': {
    en: 'You kept a ready hand waiting on %{waits}: a win pays about %{points} points on average. The coach would throw %{bestEn} and wait on %{otherWaits}, about %{otherPoints} a win. By its count (the chance of winning times what a win pays), the two waits come out about even, and between two tiles this close the coach lets %{bestEn} go first.',
    'zh-TW': '你聽 %{waitsZh}，胡了平均約 %{points} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，胡了約 %{otherPoints} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；兩張牌這麼接近時，教練先打 %{bestName}。',
  },
  'review.discard.readyCloseBoth': {
    en: 'You kept a ready hand waiting on %{waits}: a win pays about %{points} points on average. The coach would throw %{bestEn} and wait on %{otherWaits}, about %{otherPoints} a win. By its count (the chance of winning times what a win pays), the two waits come out about even; %{bestEn} is slightly less likely to give another player a win, and between two tiles this close the coach would let it go first anyway. The two together tipped it.',
    'zh-TW': '你聽 %{waitsZh}，胡了平均約 %{points} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，胡了約 %{otherPoints} 分。照它的算法（胡牌的機會乘上胡了能拿的分數），兩種聽法差不多；打 %{bestName} 稍微比較不會讓別人胡，兩張牌這麼接近時教練本來也會先打它，兩點加起來，所以它選了這張。',
  },
  'review.discard.readyAhead': {
    en: 'You kept a ready hand waiting on %{waits}: a win pays about %{points} points on average. The coach would throw %{bestEn} and wait on %{otherWaits}, about %{otherPoints} a win. Counting the chance of winning, what a win pays, the chance of dealing in, and which tile it lets go first when two are close, the coach’s count puts %{bestEn} first.',
    'zh-TW': '你聽 %{waitsZh}，胡了平均約 %{points} 分。教練會打 %{bestName}，聽 %{otherWaitsZh}，胡了約 %{otherPoints} 分。把胡牌的機會、胡了能拿的分數、放槍的機會，以及兩張牌接近時先打哪張，都算進去，教練算出來是打 %{bestName} 最好。',
  },
  // The coach's own ready tile, which keeps fewer winning tiles than `effName`, when none of its other lines holds.
  'review.discard.coachReadyAhead': {
    en: 'Discarding %{actualEn} was the coach’s choice: %{effEn} leaves more winning tiles. Waiting on %{waits}, a win pays about %{points} points on average, against about %{otherPoints} waiting on %{otherWaits}. Counting the chance of winning, what a win pays, the chance of dealing in, and which tile it lets go first when two are close, the coach’s count puts %{actualEn} first.',
    'zh-TW': '打 %{actualName} 跟教練的選擇一樣：打 %{effName} 聽的張數比較多。聽 %{waitsZh}，胡了平均約 %{points} 分；聽 %{otherWaitsZh}，約 %{otherPoints} 分。把胡牌的機會、胡了能拿的分數、放槍的機會，以及兩張牌接近時先打哪張，都算進去，教練算出來是打 %{actualName} 最好。',
  },
  'review.discard.lessAcceptance': {
    en: '%{actualName} leaves you as many tiles from ready but accepts %{acceptanceActual} tiles; %{bestName} accepts %{acceptanceBest}.',
    'zh-TW': '打 %{actualName} 離聽牌一樣近，但只有 %{acceptanceActual} 張進張；打 %{bestName} 有 %{acceptanceBest} 張。',
  },
  'review.discard.worseShanten': {
    en: '%{actualName} leaves you %{shantenActual} from ready; %{bestName} would leave you %{shantenBest}.',
    'zh-TW': '打 %{actualName} 之後差 %{shantenActual} 張聽牌；打 %{bestName} 則差 %{shantenBest} 張。',
  },
  // The same when the coach's tile leaves the hand ready (0 from ready): the line says so, not "would leave you 0".
  'review.discard.worseShantenReady': {
    en: '%{actualName} leaves you %{shantenActual} from ready; %{bestName} would have left you ready.',
    'zh-TW': '打 %{actualName} 之後差 %{shantenActual} 張聽牌；打 %{bestName} 就聽牌了。',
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
  // The same when the other call leaves the hand ready.
  'review.call.worseShantenReady': {
    en: 'Calling was right, but a different call would have left you ready instead of %{shantenActual} from ready.',
    'zh-TW': '吃碰是對的，但換一種吃碰法就聽牌了，而不是差 %{shantenActual} 張。',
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
    en: 'A %{claimName} of %{honour} that leaves you as close to ready, for its %{tai} 台, is a judgement the lessons leave to you. The coach would pass: it calls only to get closer to ready, never for 台 alone, and the %{claimName} brings the hand no closer.',
    'zh-TW': '%{claimZh}%{honour}，離聽牌一樣近，多 %{tai} 台：要不要%{claimZh}，課程讓你自己判斷。教練不會%{claimZh}：它只為了更接近聽牌才吃碰，不會只為了台數，這次%{claimZh}也沒有讓牌更接近聽牌。',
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
  // Value pairs and flushes are the player's call only before the hand is ready: once a discard leaves it ready, the
  // coach weighs what each wait is worth (`gradeMove` judges two ready waits on their own).
  if (distanceOf(top) === 0) return null;
  // Value, "Keep value pairs": the coach breaks a pair of an honour that scores for this seat; the player keeps it.
  const pair = s.players[seat].hand.filter((t) => kindOf(t) === top.kind).length === 2;
  if (isHonorKind(top.kind) && honourTai(s, seat, top.kind) > 0 && pair) return 'valuePair';
  // Value, "When to commit": eleven or more of a suit; the coach throws one of them, the player another tile.
  const suit = flushSuitInReach(s, seat);
  if (suit >= 0 && top.kind < KIND_WIND && Math.floor(top.kind / 9) === suit && !(mine.kind < KIND_WIND && Math.floor(mine.kind / 9) === suit)) return 'flush';
  return null;
}

/**
 * The Keep the 台 (value) puzzles' count of the wait `d` leaves `seat` with (`valueTileScore`, the puzzles' own
 * count): the sum over its live winning tiles of what a win on each pays at this table's 底 and 台值, a quarter of the
 * wins self-drawn. The 台 are the ones the table's scorer shows (`shownTai`): a dealer's win counts 莊家 and 連莊, any
 * other seat's does not, as in the puzzles. Not the coach's own count, which also weighs how often each tile comes
 * and pays the dealer's extra 台 whoever wins (`readyPayment`).
 */
export function valuePuzzleCount(s: GameState, seat: number, d: DiscardAdvice): number {
  let sum = 0;
  for (const w of waitWorth(s, seat, d).waits) sum += w.live * valueTileScore(s.rules, shownTai(s, seat, w.taiDiscard), shownTai(s, seat, w.taiSelf));
  return sum;
}

/**
 * Two ready waits "come out about even" by the coach's count (the chance of winning times what a win pays) when the
 * two products differ by at most this share of the larger; and the review calls another ready tile "as good as" the
 * coach's only when the coach's lead in expected points is at most this share of what its own wait is expected to win
 * (`READY_LINES` asGood). One twentieth.
 */
export const READY_EVEN = 0.05;

/**
 * The coach's numbers for two discards at the same distance that leave the hand ready, from which the review's lines
 * about them are chosen (`READY_LINES`): `top` is the coach's tile, `other` the player's, or, for a line about the
 * coach's own tile, the most efficient one (`mostEfficient`).
 */
export interface ReadyFacts {
  top: DiscardAdvice;
  other: DiscardAdvice;
  /** What a win on each wait pays on average, rounded, as the line shows it (`waitWorth`). */
  paysTop: number;
  paysOther: number;
  /** The Keep the 台 puzzles' count of each wait (`valuePuzzleCount`). */
  puzzleTop: number;
  puzzleOther: number;
  /** Each wait's live winning tiles weighted by how often each comes (`ReadyWait.weight`), times what a win on each pays. */
  freqTop: number;
  freqOther: number;
  /** `tradeParts(top, other)`, `tradeKind(top, other)`, and the coach's lead in expected points (`top.score - other.score`). */
  parts: ReturnType<typeof tradeParts>;
  kind: ReturnType<typeof tradeKind>;
  lead: number;
  /** The other tile is at least REVIEW_DANGER_GAP likelier to deal in; the coach's read puts some opponent at LOOKS_READY. */
  riskier: boolean;
  looked: boolean;
}

/** The facts `READY_LINES` reads, for the coach's `top` and the `other` ready discard. */
export function readyFacts(s: GameState, seat: number, top: DiscardAdvice, other: DiscardAdvice): ReadyFacts {
  const freq = (d: DiscardAdvice): number => waitWorth(s, seat, d).waits.reduce((a, w) => a + w.weight * w.points, 0);
  return {
    top,
    other,
    paysTop: waitWorth(s, seat, top).points,
    paysOther: waitWorth(s, seat, other).points,
    puzzleTop: valuePuzzleCount(s, seat, top),
    puzzleOther: valuePuzzleCount(s, seat, other),
    freqTop: freq(top),
    freqOther: freq(other),
    parts: tradeParts(top, other),
    kind: tradeKind(top, other),
    lead: top.score - other.score,
    riskier: other.danger - top.danger >= REVIEW_DANGER_GAP,
    looked: likeliestReady(s, seat) >= LOOKS_READY,
  };
}

/** The coach's chance of winning times what a win pays, for a ready discard. */
const product = (d: DiscardAdvice): number => (d.winChance ?? 0) * (d.winValue ?? 0);
const bothReady = (f: ReadyFacts): boolean => distanceOf(f.top) === 0 && distanceOf(f.other) === 0;
/** A win on `a`'s wait pays more than on `b`'s, as the coach counts it and as the line shows it. */
const paysMore = (f: ReadyFacts, coachsMore: boolean): boolean =>
  coachsMore
    ? (f.top.winValue ?? 0) > (f.other.winValue ?? 0) && f.paysTop > f.paysOther
    : (f.other.winValue ?? 0) > (f.top.winValue ?? 0) && f.paysOther > f.paysTop;
const accepts = (f: ReadyFacts): boolean => f.puzzleOther >= VALUE_TOLERANCE * f.puzzleTop;
const productAhead = (f: ReadyFacts): boolean => product(f.top) > product(f.other);
/** The two products come out about even: they differ by at most READY_EVEN of the larger. */
const even = (f: ReadyFacts): boolean => Math.abs(product(f.top) - product(f.other)) <= READY_EVEN * Math.max(product(f.top), product(f.other));
/** About even and not already in the coach's favour, so that something else "tipped it": the close-call lines. */
const closeEven = (f: ReadyFacts): boolean => even(f) && !productAhead(f);
/** The coach's winning tiles come more often: its claim-aware chance of winning is higher. */
const oftener = (f: ReadyFacts): boolean => (f.top.winChance ?? 0) > (f.other.winChance ?? 0);
/** A safety edge under the one-point floor: the coach's tile is slightly less likely to deal in, and its part is positive. */
const slightlySafer = (f: ReadyFacts): boolean => f.top.danger < f.other.danger && !f.riskier && f.parts.safety > 0;
/** That edge tipped it: it is at least the tie-breaks, and with the products it alone keeps the coach's tile ahead. */
const tipSafer = (f: ReadyFacts): boolean => slightlySafer(f) && f.parts.safety >= f.parts.tieBreak && f.parts.speed + f.parts.value + f.parts.safety > 0;
/** The tie-breaks tipped it: they are positive, at least the safety part, and with the products alone keep it ahead. */
const tipTie = (f: ReadyFacts): boolean => f.parts.tieBreak > 0 && f.parts.tieBreak >= f.parts.safety && f.parts.speed + f.parts.value + f.parts.tieBreak > 0;
/** The player kept the wider wait where a win on the coach's pays more. */
const widerKept = (f: ReadyFacts): boolean => bothReady(f) && f.other.acceptance > f.top.acceptance && paysMore(f, true);
/** The player kept the wait that pays more where the coach's keeps more winning tiles. */
const valueKept = (f: ReadyFacts): boolean => bothReady(f) && f.top.acceptance > f.other.acceptance && paysMore(f, false);
/** About as many winning tiles as the coach's (at least 95 percent, no more), but a smaller win. */
const smallerKept = (f: ReadyFacts): boolean =>
  bothReady(f) && f.other.acceptance <= f.top.acceptance && f.other.acceptance >= 0.95 * f.top.acceptance && paysMore(f, true);
/** The coach's own tile keeps fewer winning tiles than the most efficient (`other`). */
const coachFewer = (f: ReadyFacts): boolean => bothReady(f) && f.other.acceptance > f.top.acceptance;
/** The coach's own tile, with fewer winning tiles, is clearly safer and its wait pays more, both needed (`tradeKind`). */
const coachSaferValue = (f: ReadyFacts): boolean =>
  coachFewer(f) && f.kind === 'saferValue' && paysMore(f, true) && f.other.danger - f.top.danger >= REVIEW_DANGER_GAP;
/**
 * The speed part of the coach's lead over the other tile at whichever wait's value makes it cost more: `tradeParts`
 * counts it at the other tile's value of a win, and here it is also counted at the coach's own.
 */
const speedAtEither = (f: ReadyFacts): number => {
  const atCoachs = ((f.top.winChance ?? 0) - (f.other.winChance ?? 0)) * (f.top.winValue ?? 0) * (1 - f.other.danger);
  return Math.min(f.parts.speed, atCoachs);
};
/** About as many winning tiles as the coach's: from 95 to 105 percent. */
const aboutAsMany = (f: ReadyFacts): boolean => f.other.acceptance >= 0.95 * f.top.acceptance && f.other.acceptance <= 1.05 * f.top.acceptance;
/** The other tile is as good as the coach's by the coach's count: not clearly less safe, the coach's lead within READY_EVEN of its expected win, and accepted by the puzzles. */
const asGoodByCount = (f: ReadyFacts): boolean => bothReady(f) && !f.riskier && f.lead <= READY_EVEN * product(f.top) && accepts(f);

/**
 * Every review line about two discards that leave the hand ready, with the condition under which what it says is true
 * of the coach's own numbers (`ReadyFacts`). The review shows a line only when its condition holds: it tries the lines
 * its case allows in order, from the most specific claim to the least, and ends with fallbacks that always hold where
 * they are reached (`readyLine`). `test/review_lessons.test.ts` and `scripts/review-scan.ts` check every line shown.
 */
export const READY_LINES = {
  // The coach's own tile (`other` is the most efficient): what it traded winning tiles for, as `tradeKind` names it.
  best: (f: ReadyFacts) => bothReady(f) && f.top.acceptance >= 0.9 * f.other.acceptance,
  // "The wait after it is worth more": a win pays more by the coach's count and by the rounded points the line shows.
  coachWorthMore: (f: ReadyFacts) => coachFewer(f) && f.kind === 'value' && paysMore(f, true),
  // "Neither edge alone would have made up for the extra tiles; together they did": both needed (`tradeKind`), each
  // edge alone with the speed part falls short (speed + value, which is the difference of the two products and so the
  // same however the waits are valued, and speed + safety), and the two with the speed part, without the tie-breaks,
  // keep it ahead.
  coachSaferWorthMore: (f: ReadyFacts) =>
    coachSaferValue(f) &&
    f.parts.speed + f.parts.value <= 0 &&
    f.parts.speed + f.parts.safety <= 0 &&
    f.parts.speed + f.parts.value + f.parts.safety > 0,
  // "One of these edges alone would have made up for the extra tiles", however the waits are valued: speed + value is
  // positive (the difference of the two products, the same at either wait's value), or safety makes up for the lost
  // speed with that speed counted at either wait's value (`speedAtEither`, the costlier of the two). Where one edge is
  // enough at one value only, no line about the edges alone is shown: the choice falls through to coachReadyAhead.
  coachSaferWorthMoreAlone: (f: ReadyFacts) =>
    coachSaferValue(f) && f.parts.value > 0 && f.parts.safety > 0 && (f.parts.speed + f.parts.value > 0 || speedAtEither(f) + f.parts.safety > 0),
  // "Neither edge alone, nor the two together ...; the coach's order for close tiles made up the rest."
  coachSaferWorthMoreTie: (f: ReadyFacts) =>
    coachSaferValue(f) &&
    f.parts.value > 0 &&
    f.parts.safety > 0 &&
    f.parts.tieBreak > 0 &&
    f.parts.speed + f.parts.value + f.parts.safety <= 0 &&
    f.lead > 0,
  coachSafer: (f: ReadyFacts) => coachFewer(f) && f.kind === 'safer' && f.other.danger - f.top.danger >= REVIEW_DANGER_GAP,
  coachClaimable: (f: ReadyFacts) => coachFewer(f) && f.kind === 'claimable' && oftener(f),
  // "Your chances were about the same either way": the two chances of winning within READY_EVEN of the larger.
  coachCloseSafer: (f: ReadyFacts) =>
    coachFewer(f) &&
    f.kind === 'closeCall' &&
    closeCallSafer(f.top, f.other) &&
    f.top.danger < f.other.danger &&
    Math.abs((f.top.winChance ?? 0) - (f.other.winChance ?? 0)) <= READY_EVEN * Math.max(f.top.winChance ?? 0, f.other.winChance ?? 0),
  coachClose: (f: ReadyFacts) =>
    coachFewer(f) &&
    f.kind === 'closeCall' &&
    !closeCallSafer(f.top, f.other) &&
    Math.abs((f.top.winChance ?? 0) - (f.other.winChance ?? 0)) <= READY_EVEN * Math.max(f.top.winChance ?? 0, f.other.winChance ?? 0),
  coachReadyAhead: (f: ReadyFacts) => coachFewer(f) && f.lead >= 0,

  // The player's tile. "As good as the coach's": about as many winning tiles, not clearly less safe, the coach's lead in
  // expected points at most READY_EVEN of what its own wait is expected to win, and the value puzzles accept the wait.
  asGood: (f: ReadyFacts) => asGoodByCount(f) && aboutAsMany(f),
  // The same with more winning tiles than the coach's (over 105 percent), which the coach turned down by a small margin.
  asGoodWider: (f: ReadyFacts) => asGoodByCount(f) && f.other.acceptance > 1.05 * f.top.acceptance,
  // The wider wait, left to the player: the puzzles' count puts it from nine tenths to just under the coach's, and the
  // coach "judged that worth more": its product is higher.
  widerWait: (f: ReadyFacts) => widerKept(f) && !f.riskier && accepts(f) && f.puzzleOther < f.puzzleTop && productAhead(f),
  // At least as big by the puzzles' count. The reason form: the product favours the coach's wait and the wider wait's
  // chance of winning is up by less than its tiles are ("which grows more slowly than the number of tiles").
  widerWaitAsMuch: (f: ReadyFacts) =>
    widerKept(f) && !f.riskier && f.puzzleOther >= f.puzzleTop && productAhead(f) && (f.other.winChance ?? 0) * f.top.acceptance < (f.top.winChance ?? 0) * f.other.acceptance,
  widerWaitAsMuchAhead: (f: ReadyFacts) => widerKept(f) && !f.riskier && f.puzzleOther >= f.puzzleTop && productAhead(f),
  widerWaitAsMuchCloseSafer: (f: ReadyFacts) => widerKept(f) && !f.riskier && f.puzzleOther >= f.puzzleTop && closeEven(f) && tipSafer(f),
  widerWaitAsMuchClose: (f: ReadyFacts) => widerKept(f) && !f.riskier && f.puzzleOther >= f.puzzleTop && closeEven(f) && tipTie(f),
  // Clearly smaller by the puzzles' count (below nine tenths of the coach's).
  widerWaitSmaller: (f: ReadyFacts) => widerKept(f) && !f.riskier && !accepts(f),
  // Also clearly less safe: "it judged the two together worth more than the extra tiles" (both needed, and the speed,
  // value and safety parts together are positive), or "the bigger win alone" (value needed, and the product is higher).
  widerWaitLessSafe: (f: ReadyFacts) => widerKept(f) && f.riskier && f.kind === 'saferValue' && f.parts.safety > 0 && f.parts.speed + f.parts.value + f.parts.safety > 0,
  widerWaitLessSafeTie: (f: ReadyFacts) => widerKept(f) && f.riskier && f.kind === 'saferValue' && f.parts.safety > 0 && f.parts.tieBreak > 0 && f.parts.speed + f.parts.value + f.parts.safety <= 0 && f.lead > 0,
  widerWaitLessSafeValue: (f: ReadyFacts) => widerKept(f) && f.riskier && f.kind === 'value' && productAhead(f),
  // The wait worth more, left to the player: "counting how often each tile comes, it judged the wider wait worth more":
  // the count of tiles weighted by how often each comes, times what a win pays, and the product both favour the coach's.
  valueWait: (f: ReadyFacts) => valueKept(f) && !f.riskier && accepts(f) && f.puzzleOther < f.puzzleTop && f.freqTop > f.freqOther && productAhead(f),
  valueWaitAsMuch: (f: ReadyFacts) => valueKept(f) && !f.riskier && f.puzzleOther >= f.puzzleTop && f.freqTop > f.freqOther && productAhead(f),
  // About as many winning tiles but a smaller win, which the puzzles' count rejects; Often when the coach's tiles also
  // come more often.
  smallerWaitOften: (f: ReadyFacts) => smallerKept(f) && !f.riskier && !accepts(f) && oftener(f),
  smallerWait: (f: ReadyFacts) => smallerKept(f) && !f.riskier && !accepts(f),
  // The fallbacks.
  readyFaster: (f: ReadyFacts) => bothReady(f) && oftener(f) && productAhead(f),
  readyCountAhead: (f: ReadyFacts) => bothReady(f) && productAhead(f),
  readyCloseSafer: (f: ReadyFacts) => bothReady(f) && closeEven(f) && tipSafer(f),
  readyClose: (f: ReadyFacts) => bothReady(f) && closeEven(f) && tipTie(f),
  // "The two together tipped it": the slight safety edge and the tie-breaks each fall short alone, and the coach leads.
  readyCloseBoth: (f: ReadyFacts) =>
    bothReady(f) &&
    closeEven(f) &&
    slightlySafer(f) &&
    f.parts.tieBreak > 0 &&
    f.parts.speed + f.parts.value + f.parts.safety <= 0 &&
    f.parts.speed + f.parts.value + f.parts.tieBreak <= 0 &&
    f.lead > 0,
  readyAhead: (f: ReadyFacts) => bothReady(f) && f.lead >= 0,
  // Lines that state a fact, not a reason: the coach's tile is clearly safer, or keeps more winning tiles.
  lessSafe: (f: ReadyFacts) => bothReady(f) && f.riskier && f.looked,
  lessSafeQuiet: (f: ReadyFacts) => bothReady(f) && f.riskier && !f.looked,
  lessAcceptance: (f: ReadyFacts) => bothReady(f) && f.other.acceptance < f.top.acceptance,
} satisfies Record<string, (f: ReadyFacts) => boolean>;

export type ReadyLine = keyof typeof READY_LINES;

/** Whether the review line `key` (with or without its `review.discard.` prefix) is true of `f`; false for any other key. */
export function readyReasonHolds(key: string, f: ReadyFacts): boolean {
  const line = key.replace(/^review\.discard\./, '') as ReadyLine;
  return Object.prototype.hasOwnProperty.call(READY_LINES, line) && READY_LINES[line](f);
}

/** The fallbacks, in order; `readyAhead` always holds between two ready discards, the coach's first. */
const FALLBACKS: readonly ReadyLine[] = ['readyFaster', 'readyCountAhead', 'readyCloseSafer', 'readyClose', 'readyCloseBoth', 'readyAhead'];

/** The first of `lines` that holds of `f` (the last, a fallback, always does where it is reached). */
function firstHolding(lines: readonly ReadyLine[], f: ReadyFacts): ReadyLine {
  return lines.find((l) => READY_LINES[l](f)) ?? lines[lines.length - 1];
}

/**
 * The grade and line for the player's ready discard `f.other` against the coach's ready `f.top`, another tile. The
 * case sets the grade, as before the lines were checked: a wider wait where the coach's tile won on the wait's value
 * (`worthMore`) is good when the player's tile is clearly less safe or the puzzles' count rejects it, and the player's
 * call otherwise; a clearly less safe tile is good (inaccuracy below seven tenths of the coach's winning tiles); the wait
 * worth more, which the puzzles' count accepts, is the player's call, or best when it is also "as good as" the coach's;
 * about as many tiles but a smaller win the puzzles' count rejects is good; another tile with at least 95 percent of
 * the coach's winning tiles is best when it is "as good as" the coach's and good otherwise; any other is good, or an
 * inaccuracy below seven tenths. The line is the first in the case's list whose condition holds (`READY_LINES`).
 */
function readyLine(f: ReadyFacts): { grade: MoveGrade; line: ReadyLine } {
  const accRatio = f.top.acceptance > 0 ? f.other.acceptance / f.top.acceptance : 1;
  const lessGrade: MoveGrade = accRatio >= 0.7 ? 'good' : 'inaccuracy';
  const unsafe: ReadyLine = f.looked ? 'lessSafe' : 'lessSafeQuiet';
  if (worthMore(f.top, f.other)) {
    if (f.riskier) return { grade: 'good', line: firstHolding(['widerWaitLessSafe', 'widerWaitLessSafeTie', 'widerWaitLessSafeValue', unsafe], f) };
    if (!accepts(f)) return { grade: 'good', line: firstHolding(['widerWaitSmaller', ...FALLBACKS], f) };
    if (f.puzzleOther < f.puzzleTop) return { grade: 'choice', line: firstHolding(['widerWait', ...FALLBACKS], f) };
    return { grade: 'choice', line: firstHolding(['widerWaitAsMuch', 'widerWaitAsMuchAhead', 'widerWaitAsMuchCloseSafer', 'widerWaitAsMuchClose', ...FALLBACKS], f) };
  }
  if (f.riskier) return { grade: lessGrade, line: unsafe };
  const nearly = accRatio >= 0.95;
  if (valueKept(f) && accepts(f)) {
    if (nearly && READY_LINES.asGood(f)) return { grade: 'best', line: 'asGood' };
    return { grade: 'choice', line: firstHolding([f.puzzleOther >= f.puzzleTop ? 'valueWaitAsMuch' : 'valueWait', ...FALLBACKS], f) };
  }
  if (smallerKept(f) && !accepts(f)) return { grade: 'good', line: firstHolding(['smallerWaitOften', 'smallerWait'], f) };
  if (nearly) {
    if (READY_LINES.asGood(f)) return { grade: 'best', line: 'asGood' };
    if (READY_LINES.asGoodWider(f)) return { grade: 'best', line: 'asGoodWider' };
    return { grade: 'good', line: firstHolding(FALLBACKS, f) };
  }
  return { grade: lessGrade, line: 'lessAcceptance' };
}

/** The line for the coach's own ready tile `f.top` against the most efficient `f.other`, when it is not the efficient one. */
function coachReadyLine(f: ReadyFacts): ReadyLine {
  return firstHolding(['coachWorthMore', 'coachSaferWorthMore', 'coachSaferWorthMoreAlone', 'coachSaferWorthMoreTie', 'coachSafer', 'coachClaimable', 'coachCloseSafer', 'coachClose', 'coachReadyAhead'], f);
}

/** The lines that name both waits and what each pays (`worthParams`). */
const WAIT_LINES: ReadonlySet<string> = new Set(
  (Object.keys(READY_LINES) as ReadyLine[]).filter((l) => !['best', 'asGood', 'asGoodWider', 'lessSafe', 'lessSafeQuiet', 'lessAcceptance', 'coachSafer', 'coachClaimable', 'coachCloseSafer', 'coachClose'].includes(l)),
);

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
    // Two other discards that both leave the hand ready: the grade and line come from `readyLine`, which shows a line
    // only when what it says is true of the coach's numbers (`READY_LINES`).
    const ready = mine.kind !== top.kind && distanceOf(mine) === 0 && distanceOf(top) === 0 ? readyLine(readyFacts(s, seat, top, mine)) : null;
    let grade: MoveGrade;
    if (mine.kind === top.kind) grade = 'best';
    else if (ready) grade = ready.grade;
    // As close to ready, within 5 percent of the coach's improving tiles and not clearly less safe: as good as the coach's.
    else if (dDist === 0 && accRatio >= 0.95 && !riskier) grade = 'best';
    else if (lesson) grade = 'choice';
    else if (dDist === 0 && accRatio >= 0.7) grade = 'good';
    else if (dDist === 0) grade = 'inaccuracy';
    else if (dDist === 1) grade = 'mistake';
    else grade = 'blunder';
    const eff = mostEfficient(ranked);
    // The coach's own ready tile, when it is not the efficient one: what it traded winning tiles for (`READY_LINES`).
    const coachOwn = mine.kind === top.kind && !(efficientDiscard(mine, ranked) && !worthMore(mine, eff));
    const coachLine = coachOwn && distanceOf(mine) === 0 ? coachReadyLine(readyFacts(s, seat, mine, eff)) : null;
    const safest = safestOf(ranked);
    const suit = flushSuitInReach(s, seat);
    const suitCode = (['m', 'p', 's'] as Suit[])[Math.max(0, suit)];
    const params: ReasonParams = {
      actual: kindInfo(mine.kind).code,
      best: kindInfo(top.kind).code,
      actualName: kindInfo(mine.kind).nameZh,
      bestName: kindInfo(top.kind).nameZh,
      actualEn: describeKind(mine.kind),
      bestEn: describeKind(top.kind),
      ...(ready && WAIT_LINES.has(ready.line) ? { ...worthParams(s, seat, mine, top), more: Math.abs(mine.acceptance - top.acceptance) } : {}),
      ...(coachLine && WAIT_LINES.has(coachLine) ? worthParams(s, seat, mine, eff) : {}),
      eff: kindInfo(eff.kind).code,
      effName: kindInfo(eff.kind).nameZh,
      effEn: describeKind(eff.kind),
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
    if (ready) key = `review.discard.${ready.line}`;
    else if (grade === 'best' && mine.kind !== top.kind) key = 'review.discard.asGood';
    else if (grade === 'best' && !coachOwn) key = 'review.discard.best';
    else if (coachLine) key = `review.discard.${coachLine}`;
    else if (grade === 'best') {
      // The coach's own tile, which traded improving tiles: say for what, as its hint did.
      const kind = tradeKind(mine, eff);
      key =
        kind === 'safer'
          ? 'review.discard.coachSafer'
          : kind === 'claimable'
            ? 'review.discard.coachClaimable'
            : kind === 'value'
              ? 'review.discard.coachWorthMore'
              : kind === 'saferValue'
                ? 'review.discard.coachSaferWorthMore'
                : closeCallSafer(mine, eff)
                ? 'review.discard.coachCloseSafer'
                : 'review.discard.coachClose';
    } else if (lesson) key = `review.discard.${lesson}`;
    else if (dDist === 0 && riskier) key = looked ? 'review.discard.lessSafe' : 'review.discard.lessSafeQuiet';
    else if (dDist === 0) key = 'review.discard.lessAcceptance';
    else if (foldMiss && Math.abs(top.danger - mine.danger) < REVIEW_DANGER_GAP) key = 'review.discard.foldNoGain';
    else if (foldMiss && top.danger - mine.danger >= REVIEW_DANGER_GAP) key = 'review.discard.foldNotSafest';
    else key = top.shanten === 0 ? 'review.discard.worseShantenReady' : 'review.discard.worseShanten';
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
      return move('inaccuracy', bestAfter === 0 ? 'review.call.worseShantenReady' : 'review.call.worseShanten', best, { shantenActual: mineAfter, shantenBest: bestAfter });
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
