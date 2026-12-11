/**
 * Coaching layer ("Learn" mode). Turns engine analysis into human-readable
 * advice: what you are waiting on, how far from ready you are, which discard is
 * best and why, and what a claim would cost or gain in 台.
 *
 * Every sentence also has a machine-readable form: a stable `…Key` naming a
 * template in ENGINE_REASON_KEYS (see review.ts) and the `…Params` that fill
 * it, so the app can show the advice in the player's language. Each English
 * text field is exactly the English template filled with those params.
 */
import { coachAction, COACH_SKILL, currentShanten, followsLigu, rankDiscards, readySeat, readTableForPro, shantenAfterClaim, unseenCounts, valueKinds, type DiscardAdvice } from './bot';
import { readyWaits, type ReadyWait } from './botEv';
import { countsFromKinds, TOTAL_SETS, waits } from './hand';
import { type Action, type GameState, drawsLeft, legalActions, buildWinContext, sameAction, waitsFor } from './game';
import { playsLigu } from './rules';
import { cappedTai, scoreWin, type ScoreResult } from './scoring';
import { kindInfo, kindOf, type Kind, type TileId } from './tiles';

/** Values for a reason template's %{name} placeholders: tile codes, tile names and numbers. */
export type ReasonParams = Record<string, string | number>;

/** An English and a first-pass Traditional Chinese template, in i18n-js %{param} syntax. */
export interface ReasonTemplate {
  en: string;
  'zh-TW': string;
}

export type ReasonLocale = keyof ReasonTemplate;

/** A key into ENGINE_REASON_KEYS plus the params its template needs. */
export interface Reason {
  key: string;
  params: ReasonParams;
}

/** Fills %{name} placeholders; a missing param is left as written so a gap is visible rather than blank. */
export function fillTemplate(template: string, params: ReasonParams): string {
  return template.replace(/%\{(\w+)\}/g, (whole: string, name: string) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole));
}

/** The placeholder names a template uses, each once, in order of first appearance. */
export function templateParams(template: string): string[] {
  return [...new Set([...template.matchAll(/%\{(\w+)\}/g)].map((m) => m[1]))];
}

const LOSES_CONCEALED_EN = ' You would lose 門清 (1 台, or 門清自摸 3 台).';
const LOSES_CONCEALED_ZH = '%{claimZh}了就沒有門清（1 台，門清自摸則是 3 台）。';

/** A claim reason and its "you would lose 門清" form, as two keys (i18n-js templates have no conditionals). */
function withConcealedVariant<K extends string>(key: K, en: string, zh: string): Record<K | `${K}Concealed`, ReasonTemplate> {
  return {
    [key]: { en, 'zh-TW': zh },
    [`${key}Concealed`]: { en: en + LOSES_CONCEALED_EN, 'zh-TW': zh + LOSES_CONCEALED_ZH },
  } as Record<K | `${K}Concealed`, ReasonTemplate>;
}

const MORE_TILES_EN = ' Throwing %{otherName} instead would keep more tiles that improve your hand (%{more} more).';
const MORE_TILES_ZH = '打 %{otherZh} 會多 %{more} 張進張。';
/** How a line that lists waits with their 台 reads them (`waitWorth`). */
const WAIT_NOTE_EN = ' (Each tile shows the 台 the table scores for a win on it, on another player’s discard and self-drawn; the points average the two, paid as the table pays.)';
const WAIT_NOTE_ZH = '（每張牌列出胡別人打出的台數和自摸的台數；分數是兩種胡法照牌桌付法算出的平均。）';
const MORE_WAITS_EN = ' Throwing %{otherName} instead would leave you more winning tiles (%{more} more).';
const MORE_WAITS_ZH = '打 %{otherZh} 會多聽 %{more} 張。';
/** The start of the coach's line for a ready tile that is clearly safer and whose wait pays more (`tradeKind` 'saferValue'). */
const SAFER_WORTH_EN =
  'Discard %{tileName}: you keep fewer winning tiles, but it is less likely to give another player a win, and a win is worth more. Waiting on %{waits}, a win pays about %{points} points on average; throwing %{otherName} would wait on %{otherWaits}: %{more} more, but about %{otherPoints} a win. ';
const SAFER_WORTH_ZH = '打 %{tileZh}：聽的張數比較少，但這張比較不會讓別人胡，胡了也比較大。聽 %{waitsZh}，胡了平均約 %{points} 分；打 %{otherZh} 會聽 %{otherWaitsZh}，多 %{more} 張，但平均約 %{otherPoints} 分。';
/** What holds of every coach's tile: its whole count puts it first. */
const COUNT_FIRST_EN = 'Counting the chance of winning, what a win pays, the chance of dealing in, and which tile it lets go first when two are close, the coach’s count puts this tile first.';
const COUNT_FIRST_ZH = '把胡牌的機會、胡了能拿的分數、放槍的機會，以及兩張牌接近時先打哪張，都算進去，教練算出來是打這張最好。';

/** A trade reason ending with the improving tiles given up, and its `Ready` form ending with the winning tiles given up. */
function withReadyVariant<K extends string>(key: K, en: string, zh: string): Record<K | `${K}Ready`, ReasonTemplate> {
  return {
    [key]: { en: en + MORE_TILES_EN, 'zh-TW': zh + MORE_TILES_ZH },
    [`${key}Ready`]: { en: en + MORE_WAITS_EN, 'zh-TW': zh + MORE_WAITS_ZH },
  } as Record<K | `${K}Ready`, ReasonTemplate>;
}

/**
 * Coach templates. Tile params come in three forms: `tile` (code such as "5m"),
 * `tileName` (Chinese and English name, used by the English text) and `tileZh`
 * (Chinese name only). zh-TW templates: first pass, needs native review.
 */
export const HINT_REASON_KEYS = {
  'hint.status.handOver': { en: 'Hand over', 'zh-TW': '本局結束' },
  'hint.status.canWinSelfDraw': { en: 'You can win now (%{how}) for %{tai} 台.', 'zh-TW': '現在就能胡（%{how}），共 %{tai} 台。' },
  'hint.status.canWinDiscard': { en: 'You can win on this discard for %{tai} 台.', 'zh-TW': '這張可以胡，共 %{tai} 台。' },
  'hint.status.readyAfterDiscard': { en: 'Ready (聽牌) after this discard.', 'zh-TW': '打完這張就聽牌。' },
  'hint.status.oneAway': { en: 'One tile from ready.', 'zh-TW': '差一張就聽牌了。' },
  'hint.status.twoAway': { en: 'Two tiles from ready.', 'zh-TW': '還差兩張才聽牌。' },
  'hint.status.manyAway': { en: '%{shanten} tiles from ready — build sets, keep pairs.', 'zh-TW': '還差 %{shanten} 張才聽牌：先湊成順子或刻子，對子留著。' },
  // At a table that plays 嚦咕嚦咕, while seven pairs and a triplet is nearer than five sets and a pair.
  'hint.status.oneAwayLigu': { en: 'One tile from ready for 嚦咕嚦咕 (seven pairs and a triplet).', 'zh-TW': '差一張就聽嚦咕嚦咕（七對加一刻）了。' },
  'hint.status.twoAwayLigu': { en: 'Two tiles from ready for 嚦咕嚦咕 (seven pairs and a triplet).', 'zh-TW': '還差兩張才聽嚦咕嚦咕（七對加一刻）。' },
  'hint.status.manyAwayLigu': {
    en: '%{shanten} tiles from ready for 嚦咕嚦咕 (seven pairs and a triplet) — keep your pairs.',
    'zh-TW': '還差 %{shanten} 張才聽嚦咕嚦咕（七對加一刻）：對子留著。',
  },
  'hint.status.readyCount': { en: 'Ready — waiting on %{kinds} kind(s).', 'zh-TW': '聽牌：聽 %{kinds} 種牌。' },
  'hint.status.readyWaits': { en: 'Ready (聽牌) — waiting on %{waits}', 'zh-TW': '聽牌：聽 %{waitsZh}' },

  'hint.discard.ready': { en: 'Discard %{tileName} to be ready, waiting on %{waits}.', 'zh-TW': '打 %{tileZh} 就聽牌，聽 %{waitsZh}。' },
  'hint.discard.readyNoWaits': { en: 'Discard %{tileName} to be ready, waiting on nothing visible.', 'zh-TW': '打 %{tileZh} 就聽牌，但看不到還能聽的牌。' },
  'hint.discard.isolated': { en: 'Discard %{tileName}; it does not fit any set you are building.', 'zh-TW': '打 %{tileZh}：它跟你正在湊的牌都搭不上。' },
  'hint.discard.efficiency': {
    en: 'Discard %{tileName}. %{kinds} kinds (%{accepts}) then improve your hand — %{copies} copies still unseen.',
    'zh-TW': '打 %{tileZh}。之後有 %{kinds} 種牌（%{acceptsZh}）能改善手牌，還有 %{copies} 張沒出現。',
  },

  // The coach's tile keeps fewer improving tiles than the most efficient one, `otherName`, which keeps `more` more:
  // it says what it traded them for (`tradeReason`), the largest part of Pro's expected points in its favour
  // (`tradeParts`). The Ready forms count winning tiles, for a discard that leaves the hand ready.
  // Named only when the coach's tile is at least REVIEW_DANGER_GAP less likely to deal in, as the review's 'less
  // safe'. The first form when some opponent's ready read reaches LOOKS_READY, the Quiet form otherwise.
  ...withReadyVariant(
    'hint.discard.safer',
    'Discard %{tileName}: an opponent may be close to ready, and it is the safer tile.',
    '打 %{tileZh}：有對手可能快聽牌了，這張比較安全。',
  ),
  ...withReadyVariant('hint.discard.saferQuiet', 'Discard %{tileName}: it is less likely to give another player a win.', '打 %{tileZh}：這張比較不會讓別人胡。'),
  // The coach counts each tile it keeps by how often other players' discards bring it: a pair can be ponged
  // from anyone, a chow shape chowed from the left, and honours and terminals are thrown most.
  ...withReadyVariant(
    'hint.discard.claimable',
    'Discard %{tileName}: the tiles you then need are easier to get from other players’ discards.',
    '打 %{tileZh}：之後要的牌比較容易從別人打出的牌拿到。',
  ),
  // Claim-aware speed comes out about even, and no safety edge reaches REVIEW_DANGER_GAP: the tie-breaks
  // (Club's: isolated honours and terminals first, honours that score kept, tiles with fewer copies left first;
  // then the lower kind) or a safety edge too small to name decide. The Safer forms are for the second case,
  // when safety is the largest part in the coach's favour (`closeCallSafer`).
  // Not withReadyVariant: a ready hand wins on a discard rather than claiming it, so the Ready form says so in Chinese.
  'hint.discard.closeCall': {
    en: 'Discard %{tileName}: counting the tiles other players’ discards can bring, your chances are about the same either way, and between two tiles this close the coach lets this one go first.' + MORE_TILES_EN,
    'zh-TW': '打 %{tileZh}：把別人打出、可以吃碰的牌也算進去，兩種打法的機會差不多；兩張牌這麼接近時，教練先打這張。' + MORE_TILES_ZH,
  },
  'hint.discard.closeCallReady': {
    en: 'Discard %{tileName}: counting the tiles other players’ discards can bring, your chances are about the same either way, and between two tiles this close the coach lets this one go first.' + MORE_WAITS_EN,
    'zh-TW': '打 %{tileZh}：把別人打出、可以讓你胡的牌也算進去，兩種聽法的機會差不多；兩張牌這麼接近時，教練先打這張。' + MORE_WAITS_ZH,
  },

  // Both discards leave the hand ready, and the coach's wait keeps fewer winning tiles but pays more: what a win on
  // each wait is worth decided (`tradeKind` 'value'). `waits` lists each live winning tile with its copies left and
  // the 台 the table would score for a win on it, on another player's discard and self-drawn (`waitWorth`); `points`
  // is what a win collects on average, both ways counted and paid as the table pays (`readyWaits`). The same for the
  // other tile's wait. The Safer forms when the safety edge was needed too (`tradeKind` 'saferValue'): each names both
  // edges and ends on how much they did, alone or together, as the review's lines for the coach's own tile say it
  // (`COACH_WORTH_LINES`, which both use): neither alone but the two together; even one alone, at either wait's value;
  // neither alone nor together, the tie-breaks making up the rest; and, when none of those holds at both waits'
  // values, the Ahead form, which says only that the coach's whole count puts this tile first. "A win is worth more"
  // only when the rounded pays shown say so too; otherwise `hint.discard.fewerReadyAhead`, which names neither edge.
  'hint.discard.worthMoreReady': {
    en: 'Discard %{tileName}: you keep fewer winning tiles, but a win is worth more. Waiting on %{waits}, a win pays about %{points} points on average; throwing %{otherName} would wait on %{otherWaits}: %{more} more, but about %{otherPoints} a win. Once you are ready, the coach weighs what each win pays as well as how many tiles are left.' + WAIT_NOTE_EN,
    'zh-TW': '打 %{tileZh}：聽的張數比較少，但胡了比較大。聽 %{waitsZh}，胡了平均約 %{points} 分；打 %{otherZh} 會聽 %{otherWaitsZh}，多 %{more} 張，但平均約 %{otherPoints} 分。聽牌之後，教練除了算還剩幾張，也算胡了能拿多少。' + WAIT_NOTE_ZH,
  },
  'hint.discard.saferWorthMoreReady': {
    en: SAFER_WORTH_EN + 'Neither the safer tile nor the bigger win alone would make up for the extra tiles; together they do.' + WAIT_NOTE_EN,
    'zh-TW': SAFER_WORTH_ZH + '光是比較安全，或光是胡得比較大，都抵不過少聽的張數；兩者加起來才划算。' + WAIT_NOTE_ZH,
  },
  'hint.discard.saferWorthMoreReadyAlone': {
    en: SAFER_WORTH_EN + 'Even one of the two alone, the safer tile or the bigger win, would make up for the extra tiles.' + WAIT_NOTE_EN,
    'zh-TW': SAFER_WORTH_ZH + '光靠其中一項（比較安全，或胡得比較大），就已經抵得過少聽的張數。' + WAIT_NOTE_ZH,
  },
  'hint.discard.saferWorthMoreReadyTie': {
    en: SAFER_WORTH_EN + 'Neither the safer tile nor the bigger win alone, nor the two together, would make up for the extra tiles; the coach’s order for close tiles, which also lets this tile go first, makes up the rest.' + WAIT_NOTE_EN,
    'zh-TW': SAFER_WORTH_ZH + '光是比較安全，或光是胡得比較大，甚至兩者加起來，都還抵不過少聽的張數；兩張牌接近時教練本來也先打這張，這一點補足了差距。' + WAIT_NOTE_ZH,
  },
  'hint.discard.saferWorthMoreReadyAhead': { en: SAFER_WORTH_EN + COUNT_FIRST_EN + WAIT_NOTE_EN, 'zh-TW': SAFER_WORTH_ZH + COUNT_FIRST_ZH + WAIT_NOTE_ZH },
  'hint.discard.fewerReadyAhead': {
    en: 'Discard %{tileName}: you keep fewer winning tiles. Waiting on %{waits}, a win pays about %{points} points on average; throwing %{otherName} would wait on %{otherWaits}: %{more} more, at about %{otherPoints} a win. ' + COUNT_FIRST_EN + WAIT_NOTE_EN,
    'zh-TW': '打 %{tileZh}：聽的張數比較少。聽 %{waitsZh}，胡了平均約 %{points} 分；打 %{otherZh} 會聽 %{otherWaitsZh}，多 %{more} 張，平均約 %{otherPoints} 分。' + COUNT_FIRST_ZH + WAIT_NOTE_ZH,
  },
  'hint.discard.closeCallSafer': {
    en: 'Discard %{tileName}: counting the tiles other players’ discards can bring, your chances are about the same either way, and this one is slightly less likely to give another player a win.' + MORE_TILES_EN,
    'zh-TW': '打 %{tileZh}：把別人打出、可以吃碰的牌也算進去，兩種打法的機會差不多，而這張稍微比較不會讓別人胡。' + MORE_TILES_ZH,
  },
  'hint.discard.closeCallSaferReady': {
    en: 'Discard %{tileName}: counting the tiles other players’ discards can bring, your chances are about the same either way, and this one is slightly less likely to give another player a win.' + MORE_WAITS_EN,
    'zh-TW': '打 %{tileZh}：把別人打出、可以讓你胡的牌也算進去，兩種聽法的機會差不多，而這張稍微比較不會讓別人胡。' + MORE_WAITS_ZH,
  },
  // The last discard of the hand (no drawable tile left): nothing can win for this seat any more, so the coach
  // names the tile least likely to deal in, whatever it does to the hand (`lastDiscardPick`).
  'hint.discard.lastDiscard': {
    en: 'Discard %{tileName}: this is the last discard of the hand, so nothing can win for you now and being ready is worth nothing. It is the tile least likely to give another player a win (%{risk}% by the coach’s read).',
    'zh-TW': '打 %{tileZh}：這是這局最後一張打出的牌，你已經不可能胡，聽牌也沒有用了。這張最不會讓別人胡（照教練的估計是 %{risk}%）。',
  },

  'hint.discard.efficiencyLigu': {
    en: 'Discard %{tileName}: 嚦咕嚦咕 (seven pairs and a triplet) is your nearest hand. %{kinds} kinds (%{accepts}) then bring it closer — %{copies} copies still unseen.',
    'zh-TW': '打 %{tileZh}：嚦咕嚦咕（七對加一刻）是你最接近的牌型。之後有 %{kinds} 種牌（%{acceptsZh}）能讓它更接近聽牌，還有 %{copies} 張沒出現。',
  },
  'hint.label.kongSelf': { en: 'Kong %{tileName}', 'zh-TW': '槓 %{tileZh}' },
  'hint.label.hu': { en: 'Win (胡) on %{tileName}', 'zh-TW': '胡 %{tileZh}' },
  'hint.label.pong': { en: 'Pong (碰) %{tileName}', 'zh-TW': '碰 %{tileZh}' },
  'hint.label.kong': { en: 'Kong (槓) %{tileName}', 'zh-TW': '槓 %{tileZh}' },
  // English names the two tiles from the hand in both scripts (handTilesEn: "七條八條 (7 Bamboo, 8 Bamboo)"), as tileName does.
  'hint.label.chi': { en: 'Chi (吃) %{handTilesEn} + %{tileName}', 'zh-TW': '吃 %{handTiles} + %{tileZh}' },
  'hint.label.other': { en: '%{action}', 'zh-TW': '%{action}' },

  'hint.claim.kongSelf': {
    en: 'A kong draws a replacement tile and can add 槓上開花 (1 台) if you win on it. Skip it if the four tiles are part of two sets.',
    'zh-TW': '開槓可以補一張牌，補到胡牌還能加槓上開花（1 台）。如果這四張分在兩組裡，就別槓。',
  },
  'hint.claim.hu': { en: 'Take the win. Compare with your waits only if you are chasing a much bigger hand.', 'zh-TW': '胡下去吧。只有在做更大的牌時，才需要跟你聽的牌比較。' },
  'hint.claim.kongGood': { en: 'Kong: adds a replacement draw and keeps all four tiles together.', 'zh-TW': '槓：多補一張牌，四張也留在一起。' },
  'hint.claim.kongBad': { en: 'The kong would break up sets you are using elsewhere.', 'zh-TW': '槓了會拆掉你別處要用的順子或刻子。' },
  'hint.claim.kongBreaksConcealed': { en: 'An exposed kong would cost you 門清 on a hand that is already ready.', 'zh-TW': '已經聽牌了，明槓會失去門清。' },
  'hint.claim.takeWin': { en: 'Take the win instead.', 'zh-TW': '直接胡牌就好。' },
  // The claim the coach prefers: in English with English names too (labelEn: "the pong of 五筒 (5 Dot)"), in Chinese as its label (label: "碰 五筒").
  'hint.claim.coachPrefers': { en: 'The coach prefers %{labelEn}, which leaves the hand in the same shape.', 'zh-TW': '教練會選%{label}，牌型一樣好。' },
  ...withConcealedVariant('hint.claim.recommendedReady', 'This %{claimName} makes you ready.', '%{claimZh}這張就能聽牌。'),
  ...withConcealedVariant('hint.claim.recommendedCloser', 'This %{claimName} brings you closer to ready.', '%{claimZh}這張能讓你更接近聽牌。'),
  ...withConcealedVariant('hint.claim.improvesReady', 'This %{claimName} would make you ready, but your concealed hand is worth more here.', '%{claimZh}這張雖然能聽牌，但這裡保持門清更有價值。'),
  ...withConcealedVariant(
    'hint.claim.improvesCloser',
    'This %{claimName} would bring you closer to ready, but your concealed hand is worth more here.',
    '%{claimZh}這張雖然能更接近聽牌，但這裡保持門清更有價值。',
  ),
  ...withConcealedVariant('hint.claim.alreadyReady', 'You are already ready; a %{claimName} would not help.', '你已經聽牌了，%{claimZh}也沒有幫助。'),
  ...withConcealedVariant('hint.claim.noGain', 'This %{claimName} does not bring you closer to ready.', '%{claimZh}這張也不會更接近聽牌。'),
} satisfies Record<string, ReasonTemplate>;

export type HintReasonKey = keyof typeof HINT_REASON_KEYS;

function reason(key: HintReasonKey, params: ReasonParams = {}): Reason {
  return { key, params };
}

function englishOf(r: Reason): string {
  return fillTemplate(HINT_REASON_KEYS[r.key as HintReasonKey].en, r.params);
}

function chineseOf(r: Reason): string {
  return fillTemplate(HINT_REASON_KEYS[r.key as HintReasonKey]['zh-TW'], r.params);
}

export interface WaitInfo {
  kind: Kind;
  /** Copies not visible to the player. */
  remaining: number;
}

export interface ClaimAdvice {
  action: Action;
  label: string;
  /** Machine-readable form of `label`. */
  labelKey: string;
  labelParams: ReasonParams;
  recommended: boolean;
  reason: string;
  /** Machine-readable form of `reason`. */
  reasonKey: string;
  reasonParams: ReasonParams;
}

export interface Hint {
  seat: number;
  phase: GameState['phase'];
  shanten: number;
  /** Plain-language status, e.g. "Ready (聽牌) — waiting on 3 kinds". */
  status: string;
  /** Machine-readable form of `status`. */
  statusKey: string;
  statusParams: ReasonParams;
  waits: WaitInfo[];
  discards: DiscardAdvice[];
  bestDiscard?: DiscardAdvice;
  discardReason?: string;
  /** Machine-readable form of `discardReason`, present whenever it is. */
  discardReasonKey?: string;
  discardReasonParams?: ReasonParams;
  claims: ClaimAdvice[];
  /** If the player can win right now, the projected score. */
  winPreview?: ScoreResult;
  /** Useful honor tiles for this seat this round. */
  valueTiles: Kind[];
}

export function describeKind(k: Kind): string {
  const i = kindInfo(k);
  return `${i.nameZh} (${i.nameEn})`;
}

/** The three forms of a tile a template may use: code, bilingual name and Chinese name. */
function tileParams(k: Kind | null): ReasonParams {
  if (k === null) return { tile: '', tileName: '', tileZh: '' };
  const i = kindInfo(k);
  return { tile: i.code, tileName: describeKind(k), tileZh: i.nameZh };
}

function setStatus(h: Hint, r: Reason): void {
  h.status = englishOf(r);
  h.statusKey = r.key;
  h.statusParams = r.params;
}

function claimAdvice(action: Action, label: Reason, recommended: boolean, why: Reason): ClaimAdvice {
  return {
    action,
    label: englishOf(label),
    labelKey: label.key,
    labelParams: label.params,
    recommended,
    reason: englishOf(why),
    reasonKey: why.key,
    reasonParams: why.params,
  };
}

export function hintFor(s: GameState, seat: number): Hint {
  const actions = legalActions(s, seat);
  const valueTiles = [...valueKinds(s, seat)];
  const base: Hint = {
    seat,
    phase: s.phase,
    shanten: 0,
    status: '',
    statusKey: '',
    statusParams: {},
    waits: [],
    discards: [],
    claims: [],
    valueTiles,
  };
  if (s.phase === 'ended') {
    setStatus(base, reason('hint.status.handOver'));
    return base;
  }
  const unseen = unseenCounts(s, seat);

  const canHu = actions.some((a) => a.type === 'hu');
  if (canHu) {
    const tile = s.phase === 'discard' ? s.lastDrawn! : s.pending!.tile;
    const selfDrawn = s.phase === 'discard';
    base.winPreview = scoreWin(buildWinContext(s, { seat, tile, selfDrawn, fromSeat: selfDrawn ? undefined : s.pending!.from, robbingKong: s.pending?.kind === 'addedKong' }));
  }

  if (s.phase === 'discard' && s.turn === seat) {
    const sh = currentShanten(s, seat);
    base.shanten = sh;
    base.discards = rankDiscards(s, seat, COACH_SKILL);
    const ligu = playsLigu(s.rules);
    const last = canHu ? null : lastDiscardPick(s, base.discards);
    base.bestDiscard = last ?? base.discards[0];
    if (canHu) {
      setStatus(base, reason('hint.status.canWinSelfDraw', { how: selfDrawLabel(s), tai: base.winPreview!.tai }));
    } else if (base.bestDiscard) {
      const d = base.bestDiscard;
      // At a 嚦咕嚦咕 table the discard can leave the hand ready for seven pairs and a triplet too.
      const afterWaits = d.shanten === 0 || ligu ? waitsAfterDiscard(s, seat, d.tile, unseen) : [];
      base.waits = afterWaits;
      const why = last ? reason('hint.discard.lastDiscard', { ...tileParams(d.kind), risk: percent(d.danger) }) : explainDiscard(s, seat, d, afterWaits, base.discards);
      base.discardReason = englishOf(why);
      base.discardReasonKey = why.key;
      base.discardReasonParams = why.params;
      setStatus(base, statusText(afterWaits.length > 0 ? 0 : d.shanten, d.ligu === true));
    }
    const kongs = actions.filter((a) => a.type === 'kong');
    const pick = kongs.length > 0 ? coachAction(s, seat) : null;
    for (const k of kongs) {
      const recommended = pick !== null && sameAction(k, pick, s, seat);
      base.claims.push(claimAdvice(k, reason('hint.label.kongSelf', tileParams(kindOf((k as { tile: TileId }).tile))), recommended, reason('hint.claim.kongSelf')));
    }
    return base;
  }

  if (s.phase === 'claim') {
    base.waits = waitsFor(s, seat).map((k) => ({ kind: k, remaining: unseen[k] }));
    const sh = readyShanten(currentShanten(s, seat), base.waits);
    base.shanten = sh;
    setStatus(base, sh === 0 ? reason('hint.status.readyCount', { kinds: base.waits.length }) : statusText(sh, followsLigu(s, seat)));
    const botPick = coachAction(s, seat);
    for (const a of actions) {
      if (a.type === 'pass') continue;
      const recommended = botPick !== null && sameAction(a, botPick, s, seat);
      base.claims.push(claimAdvice(a, claimLabel(a, s), recommended, claimReason(a, s, seat, sh, recommended, botPick)));
    }
    if (canHu) setStatus(base, reason('hint.status.canWinDiscard', { tai: base.winPreview!.tai }));
    return base;
  }

  base.waits = waitsFor(s, seat).map((k) => ({ kind: k, remaining: unseen[k] }));
  base.shanten = readyShanten(currentShanten(s, seat), base.waits);
  setStatus(
    base,
    base.shanten === 0
      ? reason('hint.status.readyWaits', { waits: base.waits.map((w) => kindInfo(w.kind).nameEn).join(', '), waitsZh: base.waits.map((w) => kindInfo(w.kind).nameZh).join('、'), tiles: codes(base.waits.map((w) => w.kind)) })
      : statusText(base.shanten, followsLigu(s, seat)),
  );
  return base;
}

function codes(kinds: readonly Kind[]): string {
  return kinds.map((k) => kindInfo(k).code).join(' ');
}

function selfDrawLabel(s: GameState): string {
  return s.drawSource === 'kong' ? '槓上開花' : s.drawSource === 'flower' ? '花上自摸' : '自摸';
}

/** "N tiles from ready"; `ligu` names 嚦咕嚦咕 as the hand it counts towards (the nearer path at a table that plays it). */
function statusText(sh: number, ligu = false): Reason {
  if (sh <= 0) return reason('hint.status.readyAfterDiscard');
  const tail = ligu ? 'Ligu' : '';
  if (sh === 1) return reason(`hint.status.oneAway${tail}`);
  if (sh === 2) return reason(`hint.status.twoAway${tail}`);
  return reason(`hint.status.manyAway${tail}`, { shanten: sh });
}

function waitsAfterDiscard(s: GameState, seat: number, tile: TileId, unseen: number[]): WaitInfo[] {
  const p = s.players[seat];
  const rest = p.hand.filter((t) => t !== tile).map(kindOf);
  return waits(countsFromKinds(rest), TOTAL_SETS - p.melds.length, undefined, playsLigu(s.rules)).map((k) => ({ kind: k, remaining: unseen[k] }));
}

/**
 * A hand with waits is ready. `currentShanten` already counts 嚦咕嚦咕 for a hand with no melds at a
 * table that plays it; this keeps any hand with waits at 0 whatever the distance says.
 */
function readyShanten(sh: number, handWaits: readonly WaitInfo[]): number {
  return handWaits.length > 0 && sh > 0 ? 0 : sh;
}

/**
 * The reasons that call the coach's discard the efficient one. It gives them only for a tile the discard
 * puzzles would accept (`efficientDiscard`); for any other tile it names what the coach traded for.
 */
export const EFFICIENCY_REASON_KEYS: readonly HintReasonKey[] = ['hint.discard.ready', 'hint.discard.readyNoWaits', 'hint.discard.isolated', 'hint.discard.efficiency', 'hint.discard.efficiencyLigu'];

const distance = (o: DiscardAdvice): number => o.rank ?? o.shanten;

/**
 * The discard puzzles' judge (`analysedPuzzle` in puzzlediscard.ts) on the coach's own counts: the fewest steps
 * from ready, and within 10 percent of the most improving tiles at that distance.
 */
export function efficientDiscard(d: DiscardAdvice, all: readonly DiscardAdvice[]): boolean {
  const best = Math.min(...all.map(distance));
  if (distance(d) !== best) return false;
  const top = Math.max(...all.filter((o) => distance(o) === best).map((o) => o.acceptance));
  return d.acceptance >= top * 0.9;
}

/**
 * Pro's expected points for discard `d` less those for `e` (both at the same distance), in four parts that
 * add up to the gap: `speed`, its claim-aware win chance (the tiles kept, counted by how often other players'
 * discards bring them) at `e`'s value of a win and safety; `value`, what a win is worth (it differs only between
 * two discards that leave the hand ready, each valued by its own wait) at `d`'s win chance and `e`'s safety;
 * `safety`, its chance of dealing in and what that would cost; and `tieBreak`, Club's tie-breaks (isolated
 * honours and terminals first, honours that score kept, tiles with fewer copies left first), all in points.
 */
export function tradeParts(d: DiscardAdvice, e: DiscardAdvice): { speed: number; value: number; safety: number; tieBreak: number } {
  const win = (o: DiscardAdvice): number => o.winPoints ?? 0;
  let speed = (win(d) - win(e)) * (1 - e.danger);
  let value = 0;
  if (d.winChance !== undefined && d.winValue !== undefined && e.winChance !== undefined && e.winValue !== undefined) {
    speed = (d.winChance - e.winChance) * e.winValue * (1 - e.danger);
    value = d.winChance * (d.winValue - e.winValue) * (1 - e.danger);
  }
  const safety = (e.danger - d.danger) * win(d) + (e.safety - d.safety);
  return { speed, value, safety, tieBreak: d.score - e.score - speed - value - safety };
}

/**
 * The coach calls one tile safer than another, and the review calls one less safe, only when the chance of
 * dealing in differs by at least this much: one percentage point. Pro's deal-in read gives almost every tile
 * some chance, so two tiles nearly always differ a little; a gap of one point, on a deal-in that costs about
 * 150 points at the default rules, is about 1.5 points a discard, which matters next to Pro's measured lead of
 * several points a whole hand. Without the floor, a one-off run in December 2026 called a third of the discards
 * of Club bots less safe, over a median gap of 0.3 percentage points; with it, `npm run sim -- --review 200` gives
 * 728 "less safe" lines, over a median gap of 2.4 (December 2026; docs/ARCHITECTURE.md has the current counts).
 */
export const REVIEW_DANGER_GAP = 0.01;

/**
 * An opponent "may be close to ready" (the coach) or "looked ready" (the review) only when the coach's read puts
 * its chance of being ready at this level or more: one in four. Below it, the lines say what the tile does
 * without naming a threat.
 */
export const LOOKS_READY = 0.25;

/** A chance as a percentage with one decimal, for a coach or review line ("0.4", "12.0"). */
export function percent(x: number): string {
  const tenths = Math.round(x * 1000);
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/**
 * On the last discard of the hand (no drawable tile left, `drawsLeft` 0), the tile least likely to deal in, the
 * first in the coach's order on a tie; null on any other discard. That discard cannot help its thrower any more,
 * since nobody may call it and nobody draws after it, so the coach and the review judge it on safety alone, as
 * the end-of-wall lesson teaches ("The last discard"). Pro's own ranking still keeps the nearest distance there;
 * the coach departs from it on this one discard only. A table built without a wall (a puzzle's) has no
 * `drawsLeft` (NaN), so this never applies to it.
 */
export function lastDiscardPick(s: GameState, all: readonly DiscardAdvice[]): DiscardAdvice | null {
  if (drawsLeft(s) !== 0 || all.length === 0) return null;
  return all.reduce((a, b) => (b.danger < a.danger ? b : a));
}

/** The coach's read of the likeliest opponent to be ready, from what `seat` sees (Pro's `tenpaiChance`). */
export function likeliestReady(s: GameState, seat: number): number {
  return Math.max(0, ...readTableForPro(s, seat).opponents.map((o) => o.tenpai));
}

/** What the coach traded improving tiles for, as `tradeReason` names it. */
export type TradeKind = 'claimable' | 'value' | 'saferValue' | 'safer' | 'closeCall';

/**
 * What the coach traded for when it threw `d` rather than `e`, the most efficient tile: the largest part of
 * `tradeParts` in its favour, where safety counts only when `d` is at least REVIEW_DANGER_GAP less likely to
 * deal in. When none is (an exact tie the lower kind broke, or a safety edge too small to name), the
 * tie-breaks' line, whose "about the same" then holds.
 *
 * Two ready discards where `d`'s wait is worth more (`tradeParts` value above 0) are judged by what decided the
 * choice, not only by the largest part. A part is needed when, without it, `d` would no longer lead `e`. What a win is
 * worth is needed when `d` would not lead with both waits valued the same, at either wait's value: `d`'s at `e`'s
 * (the value part), or `e`'s raised to `d`'s (`e`'s win chance times the difference, which is the larger when `e` wins
 * more often). When it is needed, the line names it: 'value', or 'saferValue' when the safety edge (one that can be
 * named) is needed too, so neither alone would have been enough. When only safety is needed, 'safer'. When neither
 * is needed (either alone would have been enough), the largest part, as for any other trade.
 */
export function tradeKind(d: DiscardAdvice, e: DiscardAdvice): TradeKind {
  const parts = tradeParts(d, e);
  const safetyNamed = e.danger - d.danger >= REVIEW_DANGER_GAP;
  if (parts.value > 0) {
    const gap = d.score - e.score;
    const raised = (e.winChance ?? 0) * ((d.winValue ?? 0) - (e.winValue ?? 0)) * (1 - e.danger);
    const valueNeeded = gap - Math.max(parts.value, raised) <= 0;
    const safetyNeeded = safetyNamed && parts.safety > 0 && gap - parts.safety <= 0;
    if (valueNeeded) return safetyNeeded ? 'saferValue' : 'value';
    if (safetyNeeded) return 'safer';
  }
  const named: Array<[TradeKind, number]> = [
    ['claimable', parts.speed],
    ['value', parts.value],
  ];
  if (safetyNamed) named.push(['safer', parts.safety]);
  named.push(['closeCall', parts.tieBreak]);
  const [largest, value] = named.reduce((a, b) => (b[1] > a[1] ? b : a));
  return value > 0 ? largest : 'closeCall';
}

/**
 * A close call (`tradeKind` 'closeCall') that a safety edge too small to name decided: `d` is less likely to deal
 * in than `e`, and safety is the largest part of `tradeParts` in its favour. The coach then adds that its tile is
 * "slightly less likely" to deal in, rather than leaving the tie-breaks to take the credit.
 */
export function closeCallSafer(d: DiscardAdvice, e: DiscardAdvice): boolean {
  if (tradeKind(d, e) !== 'closeCall' || !(d.danger < e.danger)) return false;
  const parts = tradeParts(d, e);
  return parts.safety > 0 && parts.safety >= parts.speed && parts.safety >= parts.value && parts.safety >= parts.tieBreak;
}

/** A ready discard's wait as a line names it: each live winning tile, its copies left and its 台, and the average points. */
export interface WaitWorth {
  waits: ReadyWait[];
  /**
   * Each wait with its copies left and the 台 the table would score for a win on it (`shownTai`), on another player's
   * discard and self-drawn: "3 Character ×3 (2 台 on a discard, 4 台 self-drawn), 6 Character ×2 (3 台 on a discard, 5 台 self-drawn)" and
   * "三萬×3（2 台，自摸 4 台）、六萬×2（3 台，自摸 5 台）".
   */
  list: string;
  listZh: string;
  /** What a win collects on average, self-draws included, rounded to the point. */
  points: number;
}

/** The wait discard `d` leaves `seat` with (a discard that leaves the hand ready), as `readyWaits` scores it. */
export function waitWorth(s: GameState, seat: number, d: DiscardAdvice): WaitWorth {
  const kinds = s.players[seat].hand.map(kindOf);
  kinds.splice(kinds.indexOf(d.kind), 1);
  const waits = readyWaits(readySeat(s, seat), countsFromKinds(kinds), d.accepts, unseenCounts(s, seat));
  let sum = 0;
  let weight = 0;
  for (const w of waits) {
    sum += w.weight * w.points;
    weight += w.weight;
  }
  const tai = (t: number): number => shownTai(s, seat, t);
  return {
    waits,
    list: waits.map((w) => `${kindInfo(w.kind).nameEn} ×${w.live} (${tai(w.taiDiscard)} 台 on a discard, ${tai(w.taiSelf)} 台 self-drawn)`).join(', '),
    listZh: waits.map((w) => `${kindInfo(w.kind).nameZh}×${w.live}（${tai(w.taiDiscard)} 台，自摸 ${tai(w.taiSelf)} 台）`).join('、'),
    points: weight > 0 ? Math.round(sum / weight) : 0,
  };
}

/**
 * The 台 the table would score for `seat`'s win from `taiWithoutDealer` (a `ReadyWait`'s, the dealer items left out):
 * capped at `maxTai`, plus 莊家 and 連莊 when the seat is the dealer, as `scoreWin` totals them. What the line shows;
 * the points come from the payments themselves (`readyPayment`).
 */
export function shownTai(s: GameState, seat: number, taiWithoutDealer: number): number {
  const r = s.rules;
  return cappedTai(r, taiWithoutDealer) + (seat === s.dealerSeat ? r.dealerTai + r.dealerStreakTai * s.dealerStreak : 0);
}

/** The params of a line that compares two ready discards' waits (`hint.discard.worthMoreReady` and the review's). */
export function worthParams(s: GameState, seat: number, d: DiscardAdvice, e: DiscardAdvice): ReasonParams {
  const a = waitWorth(s, seat, d);
  const b = waitWorth(s, seat, e);
  return { waits: a.list, waitsZh: a.listZh, points: a.points, otherWaits: b.list, otherWaitsZh: b.listZh, otherPoints: b.points, tiles: codes(a.waits.map((w) => w.kind)), otherTiles: codes(b.waits.map((w) => w.kind)) };
}

/**
 * The coach's numbers for its ready tile `top` against another discard `other` that also leaves the hand ready, from
 * which both the coach's line and the review's lines about the two are chosen (`READY_HINTS` here, `READY_LINES` in
 * review.ts, whose `ReadyFacts` add the counts only the review quotes).
 */
export interface WorthFacts {
  top: DiscardAdvice;
  other: DiscardAdvice;
  /** What a win on each wait pays on average, rounded, as the line shows it (`waitWorth`). */
  paysTop: number;
  paysOther: number;
  /** `tradeParts(top, other)`, `tradeKind(top, other)`, and the coach's lead in expected points (`top.score - other.score`). */
  parts: ReturnType<typeof tradeParts>;
  kind: TradeKind;
  lead: number;
  /** The coach's read puts some opponent at LOOKS_READY. */
  looked: boolean;
}

/** The facts the coach's and the review's lines read, for the coach's `top` and the `other` ready discard. */
export function worthFacts(s: GameState, seat: number, top: DiscardAdvice, other: DiscardAdvice): WorthFacts {
  return {
    top,
    other,
    paysTop: waitWorth(s, seat, top).points,
    paysOther: waitWorth(s, seat, other).points,
    parts: tradeParts(top, other),
    kind: tradeKind(top, other),
    lead: top.score - other.score,
    looked: likeliestReady(s, seat) >= LOOKS_READY,
  };
}

/** Both discards leave the hand ready. */
export const bothReady = (f: WorthFacts): boolean => distance(f.top) === 0 && distance(f.other) === 0;
/** A win pays more on the coach's wait (`coachsMore`) or on the other, as the coach counts it and as the line shows it (strictly higher rounded pays). */
export const paysMore = (f: WorthFacts, coachsMore: boolean): boolean =>
  coachsMore
    ? (f.top.winValue ?? 0) > (f.other.winValue ?? 0) && f.paysTop > f.paysOther
    : (f.other.winValue ?? 0) > (f.top.winValue ?? 0) && f.paysOther > f.paysTop;
/** The coach's tile keeps fewer winning tiles than the other. */
export const coachFewer = (f: WorthFacts): boolean => bothReady(f) && f.other.acceptance > f.top.acceptance;
/** The coach's tile, with fewer winning tiles, is clearly safer and its wait pays more, both needed (`tradeKind`). */
export const coachSaferValue = (f: WorthFacts): boolean =>
  coachFewer(f) && f.kind === 'saferValue' && paysMore(f, true) && f.other.danger - f.top.danger >= REVIEW_DANGER_GAP;
/**
 * The speed part of the coach's lead over the other tile at whichever wait's value makes it cost more: `tradeParts`
 * counts it at the other tile's value of a win, and here it is also counted at the coach's own.
 */
export const speedAtEither = (f: WorthFacts): number => {
  const atCoachs = ((f.top.winChance ?? 0) - (f.other.winChance ?? 0)) * (f.top.winValue ?? 0) * (1 - f.other.danger);
  return Math.min(f.parts.speed, atCoachs);
};
/**
 * Two ready waits "come out about even" by the coach's count (the chance of winning times what a win pays) when the
 * two products differ by at most this share of the larger; and the review calls another ready tile "as good as" the
 * coach's only when the coach's lead in expected points is at most this share of what its own wait is expected to win
 * (`READY_LINES` asGood in review.ts). One twentieth.
 */
export const READY_EVEN = 0.05;

/** The two chances of winning are within READY_EVEN of the larger: "your chances are about the same". */
export const chancesEven = (f: WorthFacts): boolean =>
  Math.abs((f.top.winChance ?? 0) - (f.other.winChance ?? 0)) <= READY_EVEN * Math.max(f.top.winChance ?? 0, f.other.winChance ?? 0);

/**
 * What the coach's line and the review's line for the coach's own ready tile say about a wait worth more, with the
 * condition under which it is true of the coach's numbers; `READY_LINES` in review.ts and `READY_HINTS` below both
 * use these, so the hint and the review give the same reason.
 */
export const COACH_WORTH_LINES = {
  // "A win is worth more": a win pays more by the coach's count and by the rounded points the line shows.
  coachWorthMore: (f: WorthFacts) => coachFewer(f) && f.kind === 'value' && paysMore(f, true),
  // "Neither edge alone would make up for the extra tiles; together they do": both needed (`tradeKind`), each edge
  // alone with the speed part falls short (speed + value, which is the difference of the two products and so the same
  // however the waits are valued, and speed + safety), and the two with the speed part, without the tie-breaks, keep
  // it ahead.
  coachSaferWorthMore: (f: WorthFacts) =>
    coachSaferValue(f) && f.parts.speed + f.parts.value <= 0 && f.parts.speed + f.parts.safety <= 0 && f.parts.speed + f.parts.value + f.parts.safety > 0,
  // "Even one of these edges alone would make up for the extra tiles", however the waits are valued: speed + value is
  // positive (the difference of the two products, the same at either wait's value), or safety makes up for the lost
  // speed with that speed counted at either wait's value (`speedAtEither`, the costlier of the two). Where one edge is
  // enough at one value only, no line about the edges alone is shown.
  coachSaferWorthMoreAlone: (f: WorthFacts) =>
    coachSaferValue(f) && f.parts.value > 0 && f.parts.safety > 0 && (f.parts.speed + f.parts.value > 0 || speedAtEither(f) + f.parts.safety > 0),
  // "Neither edge alone, nor the two together ...; the coach's order for close tiles makes up the rest."
  coachSaferWorthMoreTie: (f: WorthFacts) =>
    coachSaferValue(f) && f.parts.value > 0 && f.parts.safety > 0 && f.parts.tieBreak > 0 && f.parts.speed + f.parts.value + f.parts.safety <= 0 && f.lead > 0,
} satisfies Record<string, (f: WorthFacts) => boolean>;

/**
 * Every coach line for a ready tile that keeps fewer winning tiles than the most efficient ready discard (`other`),
 * keyed without its `hint.discard.` prefix, with the condition under which what it says is true of the coach's
 * numbers. `tradeReason` shows the first in its kind's list whose condition holds (`readyHintKey`); the last of each
 * list, `fewerReadyAhead`, always holds there. `scripts/review-scan.ts` and `test/review_lessons.test.ts` check it.
 */
export const READY_HINTS = {
  worthMoreReady: COACH_WORTH_LINES.coachWorthMore,
  saferWorthMoreReady: COACH_WORTH_LINES.coachSaferWorthMore,
  saferWorthMoreReadyAlone: COACH_WORTH_LINES.coachSaferWorthMoreAlone,
  saferWorthMoreReadyTie: COACH_WORTH_LINES.coachSaferWorthMoreTie,
  // "It is less likely to give another player a win, and a win is worth more", and the coach's count puts it first.
  saferWorthMoreReadyAhead: (f: WorthFacts) => coachSaferValue(f) && f.lead >= 0,
  // "An opponent may be close to ready, and it is the safer tile", or the Quiet form.
  saferReady: (f: WorthFacts) => coachFewer(f) && f.kind === 'safer' && f.other.danger - f.top.danger >= REVIEW_DANGER_GAP && f.looked,
  saferQuietReady: (f: WorthFacts) => coachFewer(f) && f.kind === 'safer' && f.other.danger - f.top.danger >= REVIEW_DANGER_GAP && !f.looked,
  // "The tiles you then need are easier to get from other players' discards": its claim-aware chance of winning is higher.
  claimableReady: (f: WorthFacts) => coachFewer(f) && f.kind === 'claimable' && (f.top.winChance ?? 0) > (f.other.winChance ?? 0),
  // "Your chances are about the same either way", and a slight safety edge (`closeCallSafer`) or the tie-breaks.
  closeCallSaferReady: (f: WorthFacts) => coachFewer(f) && f.kind === 'closeCall' && closeCallSafer(f.top, f.other) && chancesEven(f),
  closeCallReady: (f: WorthFacts) => coachFewer(f) && f.kind === 'closeCall' && !closeCallSafer(f.top, f.other) && chancesEven(f),
  // "You keep fewer winning tiles", the waits and their pays, and the coach's count puts this tile first.
  fewerReadyAhead: (f: WorthFacts) => coachFewer(f) && f.lead >= 0,
} satisfies Record<string, (f: WorthFacts) => boolean>;

export type ReadyHint = keyof typeof READY_HINTS;

/** Whether the coach's line `key` (with or without its `hint.discard.` prefix) is true of `f`; false for any other key. */
export function readyHintHolds(key: string, f: WorthFacts): boolean {
  const line = key.replace(/^hint\.discard\./, '') as ReadyHint;
  return Object.prototype.hasOwnProperty.call(READY_HINTS, line) && READY_HINTS[line](f);
}

/** The coach's line for its ready tile against the most efficient ready discard: the first of its kind's list that holds. */
export function readyHintKey(f: WorthFacts): ReadyHint {
  const lists: Record<TradeKind, readonly ReadyHint[]> = {
    value: ['worthMoreReady'],
    saferValue: ['saferWorthMoreReady', 'saferWorthMoreReadyAlone', 'saferWorthMoreReadyTie', 'saferWorthMoreReadyAhead'],
    safer: ['saferReady', 'saferQuietReady'],
    claimable: ['claimableReady'],
    closeCall: ['closeCallSaferReady', 'closeCallReady'],
  };
  return lists[f.kind].find((l) => READY_HINTS[l](f)) ?? 'fewerReadyAhead';
}

/** The ready lines that name both waits and what each pays (`worthParams`). */
const WORTH_HINTS: ReadonlySet<ReadyHint> = new Set(['worthMoreReady', 'saferWorthMoreReady', 'saferWorthMoreReadyAlone', 'saferWorthMoreReadyTie', 'saferWorthMoreReadyAhead', 'fewerReadyAhead']);

/** Why the coach threw `d` rather than `e` (`tradeKind`); `threat` is `likeliestReady` at the decision. */
function tradeReason(s: GameState, seat: number, d: DiscardAdvice, e: DiscardAdvice, threat: number): Reason {
  const params: ReasonParams = { ...tileParams(d.kind), otherName: describeKind(e.kind), otherZh: kindInfo(e.kind).nameZh, other: kindInfo(e.kind).code, more: e.acceptance - d.acceptance };
  // Both discards leave the hand ready: the line is the first of its kind's whose condition holds (`READY_HINTS`).
  if (distance(d) === 0 && distance(e) === 0) {
    const line = readyHintKey(worthFacts(s, seat, d, e));
    return reason(`hint.discard.${line}` as HintReasonKey, WORTH_HINTS.has(line) ? { ...params, ...worthParams(s, seat, d, e) } : params);
  }
  const kind = tradeKind(d, e);
  const key: HintReasonKey =
    kind === 'safer'
      ? threat >= LOOKS_READY
        ? 'hint.discard.safer'
        : 'hint.discard.saferQuiet'
      : kind === 'claimable'
        ? 'hint.discard.claimable'
        : closeCallSafer(d, e)
          ? 'hint.discard.closeCallSafer'
          : 'hint.discard.closeCall';
  // Both discards leave the hand ready (the fewest steps is 0): the tiles given up are winning tiles.
  return reason(d.shanten === 0 ? (`${key}Ready` as HintReasonKey) : key, params);
}

/** The most efficient discard at the nearest distance: the most improving tiles, the first on a tie. */
export function mostEfficient(all: readonly DiscardAdvice[]): DiscardAdvice {
  const best = Math.min(...all.map(distance));
  return all.filter((o) => distance(o) === best).reduce((a, b) => (b.acceptance > a.acceptance ? b : a));
}

/**
 * Whether the ready discard `d` keeps fewer winning tiles than the ready discard `e` and leads it because `d`'s wait is
 * worth more (`tradeKind` 'value' or 'saferValue'). The coach's line then says so even when `d` keeps nearly as many
 * tiles (within the 10 percent `efficientDiscard` allows).
 */
export function worthMore(d: DiscardAdvice, e: DiscardAdvice): boolean {
  if (d.shanten !== 0 || e.shanten !== 0 || !(e.acceptance > d.acceptance)) return false;
  const kind = tradeKind(d, e);
  return kind === 'value' || kind === 'saferValue';
}

function explainDiscard(s: GameState, seat: number, d: DiscardAdvice, afterWaits: WaitInfo[], all: readonly DiscardAdvice[]): Reason {
  const tile = tileParams(d.kind);
  // Pro never steps back from the nearest distance, so the coach's tile is always at it.
  const eff = mostEfficient(all);
  if (!efficientDiscard(d, all) || worthMore(d, eff)) return tradeReason(s, seat, d, eff, likeliestReady(s, seat));
  if (d.shanten === 0) {
    if (afterWaits.length === 0) return reason('hint.discard.readyNoWaits', tile);
    // Each winning tile with its live count; Chinese lists them with 、, English with commas and English names.
    const en = afterWaits.map((x) => `${kindInfo(x.kind).nameEn} ×${x.remaining}`);
    const zh = afterWaits.map((x) => `${kindInfo(x.kind).nameZh}×${x.remaining}`);
    return reason('hint.discard.ready', { ...tile, waits: en.join(', '), waitsZh: zh.join('、'), tiles: codes(afterWaits.map((x) => x.kind)) });
  }
  if (d.accepts.length === 0) return reason('hint.discard.isolated', tile);
  // The first six improving kinds: English names for English, as the wait lists give them, Chinese names for zh-TW.
  const more = d.accepts.length > 6 ? '…' : '';
  const shown = d.accepts.slice(0, 6).map(kindInfo);
  return reason(d.ligu ? 'hint.discard.efficiencyLigu' : 'hint.discard.efficiency', {
    ...tile,
    kinds: d.accepts.length,
    accepts: `${shown.map((i) => i.nameEn).join(', ')}${more}`,
    acceptsZh: `${shown.map((i) => i.nameZh).join(' ')}${more}`,
    tiles: codes(d.accepts),
    copies: d.acceptance,
  });
}

/** A chow's two tiles from the hand, in Chinese ("七條八條") and in both scripts for English ("七條八條 (7 Bamboo, 8 Bamboo)"). */
const handTilesZh = (own: readonly Kind[]): string => own.map((k) => kindInfo(k).nameZh).join('');
const handTilesEn = (own: readonly Kind[]): string => `${handTilesZh(own)} (${own.map((k) => kindInfo(k).nameEn).join(', ')})`;

/** A claim named in English with English tile names, for a line that names it in a sentence ("the chow of …", "the pong of …"). */
function claimEnglish(a: Action, s: GameState): string {
  const k = s.pending ? kindOf(s.pending.tile) : null;
  const tileName = k === null ? '' : describeKind(k);
  if (a.type === 'chi') return `the chow of ${handTilesEn(a.tiles.map((t) => kindOf(t)))} with ${tileName}`;
  if (a.type === 'pong' || a.type === 'kong') return `the ${claimNames(a.type).claimName} of ${tileName}`;
  return a.type;
}

function claimLabel(a: Action, s: GameState): Reason {
  const tile = tileParams(s.pending ? kindOf(s.pending.tile) : null);
  switch (a.type) {
    case 'hu':
      return reason('hint.label.hu', tile);
    case 'pong':
      return reason('hint.label.pong', tile);
    case 'kong':
      return reason('hint.label.kong', tile);
    case 'chi': {
      const own = a.tiles.map((t) => kindOf(t));
      return reason('hint.label.chi', { ...tile, handTiles: handTilesZh(own), handTilesEn: handTilesEn(own), handCodes: codes(own) });
    }
    default:
      return reason('hint.label.other', { action: a.type });
  }
}

/** A claim's name in a reason: the English word and the Chinese verb, so a line names the claim on offer (吃 or 碰), never 吃碰. */
export function claimNames(type: Action['type']): { claimName: string; claimZh: string } {
  if (type === 'chi') return { claimName: 'chow', claimZh: '吃' };
  if (type === 'kong') return { claimName: 'kong', claimZh: '槓' };
  return { claimName: 'pong', claimZh: '碰' };
}

function claimReason(a: Action, s: GameState, seat: number, sh: number, recommended: boolean, coachPick: Action | null): Reason {
  const p = s.players[seat];
  const concealed = p.melds.every((m) => m.concealed);
  if (a.type === 'hu') return reason('hint.claim.hu');
  // The coach's own choice explains a rejected claim better than a generic line.
  if (!recommended && coachPick?.type === 'hu') return reason('hint.claim.takeWin');
  if (a.type === 'kong') {
    if (recommended) return reason('hint.claim.kongGood');
    if (concealed && sh === 0) return reason('hint.claim.kongBreaksConcealed');
    return reason('hint.claim.kongBad');
  }
  const after = shantenAfterClaim(s, seat, a);
  const improves = after < sh;
  const readyAfter = after === 0;
  const params: ReasonParams = { shanten: sh, shantenAfter: after, ...claimNames(a.type) };
  if (!recommended && coachPick && coachPick.type !== 'pass' && improves) {
    const other = claimLabel(coachPick, s);
    // Chinese names the claim by its label (碰 五筒 …); English in a sentence with English tile names too.
    return reason('hint.claim.coachPrefers', { ...params, label: chineseOf(other), labelEn: claimEnglish(coachPick, s) });
  }
  // Each reason has a twin that adds the 門清 warning when the hand is still concealed.
  const pick = (k: 'recommendedReady' | 'recommendedCloser' | 'improvesReady' | 'improvesCloser' | 'alreadyReady' | 'noGain'): Reason =>
    reason(`hint.claim.${k}${concealed ? 'Concealed' : ''}`, params);
  if (recommended) return pick(readyAfter ? 'recommendedReady' : 'recommendedCloser');
  if (improves) return pick(readyAfter ? 'improvesReady' : 'improvesCloser');
  if (sh === 0) return pick('alreadyReady');
  return pick('noGain');
}
