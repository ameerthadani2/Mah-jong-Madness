/**
 * The coach and the discard puzzles agree. The coach plays the Pro's policy, which ranks discards by expected
 * points and can throw a tile that keeps fewer improving tiles than the most efficient one: because it is at
 * least REVIEW_DANGER_GAP less likely to deal in (`hint.discard.safer`, which says an opponent may be close to
 * ready, or `hint.discard.saferQuiet` when no opponent's read reaches LOOKS_READY), because the tiles it then needs come more easily from
 * other players' discards (`hint.discard.claimable`), or, when those come out about even, by its tie-breaks
 * (`hint.discard.closeCall`). It names the largest part of its expected points in the tile's favour
 * (`tradeParts`). It may call its tile efficient (EFFICIENCY_REASON_KEYS) only when the puzzle's judge would
 * accept it; otherwise it says what it traded the tiles for, and against which tile.
 *
 * The eighth assessment found nine of the 365 dailies from 1 May 2027 and four of 200 hard puzzles where the
 * coach named a flush tile with an efficiency reason that the daily marked wrong. Pro no longer goes for a
 * flush or keeps a value-honour pair for its 台 (what a win is worth is an average in its expected points), so
 * the flush and value-pair lines are gone, and so is the fold line: Pro never gives up a step from ready.
 */
import { describe, expect, it } from "vitest";
import {
  applyAction,
  checkDiscardAnswer,
  closeCallSafer,
  drawsLeft,
  chooseAction,
  dailyPuzzle,
  discardAnalysis,
  discardPuzzle,
  EFFICIENCY_REASON_KEYS,
  formatEngineReason,
  hintFor,
  kindInfo,
  kindsFromString,
  kindsToString,
  likeliestReady,
  LOOKS_READY,
  newGame,
  REVIEW_DANGER_GAP,
  scoreWin,
  tradeParts,
  type DiscardPuzzle,
  type GameState,
  type Hint,
} from "../src/index";
import { setup } from "./helpers/state";
import { testLimit } from "./helpers/timing";

const TRADES = [
  "hint.discard.safer",
  "hint.discard.saferQuiet",
  "hint.discard.claimable",
  "hint.discard.closeCall",
  "hint.discard.closeCallSafer",
  "hint.discard.worthMore",
  "hint.discard.saferWorthMore",
];
/** The ready lines that compare the two waits (`READY_HINTS` in hints.ts): the Safer forms' endings and the fallback. */
const WORTH_LINES = [
  "hint.discard.worthMoreReady",
  "hint.discard.saferWorthMoreReady",
  "hint.discard.saferWorthMoreReadyAlone",
  "hint.discard.saferWorthMoreReadyTie",
  "hint.discard.saferWorthMoreReadyAhead",
  "hint.discard.fewerReadyAhead",
];
const isTrade = (key: string) =>
  WORTH_LINES.includes(key) ||
  TRADES.some((t) => key === t || key === `${t}Ready`);

/** The coach's hint for the puzzle's hand, as seat 0 at a table where nothing else is in sight. */
const coached = (hand: readonly number[]): Hint =>
  hintFor(setup({}, [kindsToString(hand), "", "", ""], 40), 0);

/** The table after `steps` moves of Club bots from a fixed seed, as test/helpers/pin.ts plays it. */
function playedTo(seed: string, steps: number): GameState {
  let s = newGame(seed);
  for (let step = 0; step < steps; step++) {
    for (let seat = 0; seat < 4; seat++) {
      const a = chooseAction(s, seat, { skill: "club", seed: `run${seat}` });
      if (a) {
        s = applyAction(s, seat, a);
        break;
      }
    }
  }
  return s;
}

const zh = (h: Hint) =>
  formatEngineReason(h.discardReasonKey!, h.discardReasonParams!, "zh-TW");

describe("the coach and the discard puzzles", () => {
  const dailies = Array.from({ length: 365 }, (_, i) =>
    dailyPuzzle(new Date(Date.UTC(2027, 4, 1 + i, 12))),
  );
  const hard = Array.from({ length: 200 }, (_, i) =>
    discardPuzzle(`a8c-h-${i}`, 3),
  );

  it(
    "call a tile efficient only when the puzzle accepts it, and otherwise name the trade against an accepted tile, over a year of dailies and 200 hard puzzles",
    () => {
      let traded = 0;
      const check = (p: DiscardPuzzle) => {
        const h = coached(p.hand);
        const k = h.bestDiscard!.kind;
        const key = h.discardReasonKey!;
        if (
          EFFICIENCY_REASON_KEYS.includes(
            key as (typeof EFFICIENCY_REASON_KEYS)[number],
          )
        ) {
          expect(
            checkDiscardAnswer(p, k),
            `${p.seed}: ${key} for ${kindInfo(k).code}`,
          ).toBe(true);
          return;
        }
        traded++;
        expect(isTrade(key), `${p.seed}: ${key}`).toBe(true);
        const params = h.discardReasonParams!;
        const other = kindsFromString(String(params.other))[0];
        const acceptance = (kind: number) =>
          p.options.find((o) => o.kind === kind)!.acceptance;
        // The tile it names instead is right by the puzzle, and keeps exactly the tiles the line says. A ready tile
        // whose wait is worth more may keep nearly as many tiles, so the puzzle may accept it too.
        expect(checkDiscardAnswer(p, other), p.seed).toBe(true);
        if (!WORTH_LINES.includes(key)) expect(checkDiscardAnswer(p, k), p.seed).toBe(false);
        expect(params.more, p.seed).toBe(acceptance(other) - acceptance(k));
      };
      for (const p of [...dailies, ...hard]) check(p);
      // The set holds trades (the tiles kept count by how often other players' discards bring them), so the check is not empty.
      expect(traded).toBeGreaterThan(0);
    },
    testLimit(60_000),
  );

  it("throws the puzzle's answer where the old coach went for a flush (the challenger's example, the daily of 6 May 2027 as it was)", () => {
    // The previous Pro threw 9p for 條子 (a flush term); Pro now ranks by expected points with what a win is worth
    // on average, and takes the most efficient tile.
    const p = discardAnalysis(
      kindsFromString("66p 789p 123s 3s 56s 99s CC FF"),
    );
    expect(p.answers.map((k) => kindInfo(k).code)).toEqual(["3s"]);
    const h = coached(p.hand);
    expect(kindInfo(h.bestDiscard!.kind).code).toBe("3s");
    expect(h.discardReasonKey).toBe("hint.discard.efficiency");
    // English names the improving tiles in English, as the wait lists do; zh-TW keeps the Chinese names.
    expect(h.discardReason).toMatch(/^Discard 三條 \(3 Bamboo\)\. \d+ kinds \([A-Za-z0-9 ,…]+\) then improve your hand/);
    expect(h.discardReason).not.toMatch(/kinds \([^)]*[一二三四五六七八九]/);
    expect(zh(h)).toMatch(/^打 三條。之後有 \d+ 種牌（[一二三四五六七八九萬筒條東南西北中發白 …]+）能改善手牌/);
  });

  it("keeps an honour pair because any player's discard can pong it, and says so", () => {
    // The previous Pro kept 中中 for its 台 (hint.discard.keepValue). Pro now keeps it because a pair can be
    // ponged from any seat and honours are thrown most: counted that way, 2s leaves the faster hand.
    const h = coached(kindsFromString("333m 45m 56p 222s 344s 56s CC"));
    expect(h.discardReasonKey).toBe("hint.discard.claimable");
    expect(h.discardReason).toBe(
      "Discard 二條 (2 Bamboo): the tiles you then need are easier to get from other players’ discards. Throwing 中 (Red Dragon) instead would keep more tiles that improve your hand (2 more).",
    );
    expect(zh(h)).toBe(
      "打 二條：之後要的牌比較容易從別人打出的牌拿到。打 中 會多 2 張進張。",
    );
    const other = h.discards.find((d) => kindInfo(d.kind).code === "C")!;
    expect(tradeParts(h.bestDiscard!, other).speed).toBeGreaterThan(0);
  });

  it("says the tile is the safer one, names a threat only when the coach's read sees one, and counts winning tiles when both leave the hand ready", () => {
    const threat = playedTo("ligu-pin-1", 49);
    expect(likeliestReady(threat, 3)).toBeGreaterThanOrEqual(LOOKS_READY);
    const t = hintFor(threat, 3);
    expect(t.discardReasonKey).toBe("hint.discard.safer");
    expect(t.discardReason).toBe(
      "Discard 七筒 (7 Dot): an opponent may be close to ready, and it is the safer tile. Throwing 五萬 (5 Character) instead would keep more tiles that improve your hand (4 more).",
    );
    expect(zh(t)).toBe(
      "打 七筒：有對手可能快聽牌了，這張比較安全。打 五萬 會多 4 張進張。",
    );
    // Nobody reaches the level: the line says what the tile does without naming a threat.
    const s = playedTo("ligu-pin-2", 39);
    expect(likeliestReady(s, 1)).toBeLessThan(LOOKS_READY);
    const h = hintFor(s, 1);
    expect(h.discardReasonKey).toBe("hint.discard.saferQuiet");
    expect(h.discardReason).toBe(
      "Discard 一筒 (1 Dot): it is less likely to give another player a win. Throwing 五條 (5 Bamboo) instead would keep more tiles that improve your hand (3 more).",
    );
    expect(zh(h)).toBe("打 一筒：這張比較不會讓別人胡。打 五條 會多 3 張進張。");
    const best = h.discards.find((d) => kindInfo(d.kind).code === "5s")!;
    expect(best.danger - h.bestDiscard!.danger).toBeGreaterThanOrEqual(REVIEW_DANGER_GAP);
    const ready = hintFor(playedTo("adopt-hint-29", 57), 0);
    expect(ready.discardReasonKey).toBe("hint.discard.saferReady");
    expect(ready.discardReason).toBe(
      "Discard 八萬 (8 Character): an opponent may be close to ready, and it is the safer tile. Throwing 四萬 (4 Character) instead would leave you more winning tiles (1 more).",
    );
    expect(zh(ready)).toBe(
      "打 八萬：有對手可能快聽牌了，這張比較安全。打 四萬 會多聽 1 張。",
    );
  });

  it("once ready, says when it keeps fewer winning tiles because the wait is worth more, naming each wait with its 台 and what a win pays", () => {
    // Seat 0 sits West (seat 2 deals) in the East round. Throwing 7s waits on 8s or 東 for 碰碰胡 and concealed pongs;
    // throwing 8s waits on 6s or 9s, more tiles but smaller wins.
    const s = { ...setup({}, ["666m 777m 111p 7777s 88s EE", "", "", ""], 40), dealerSeat: 2 };
    const h = hintFor(s, 0);
    expect(kindInfo(h.bestDiscard!.kind).code).toBe("7s");
    expect(h.discardReasonKey).toBe("hint.discard.worthMoreReady");
    expect(h.discardReason).toBe(
      "Discard 七條 (7 Bamboo): you keep fewer winning tiles, but a win is worth more. Waiting on 8 Bamboo ×2 (10 台 on a discard, 15 台 self-drawn), East Wind ×2 (11 台 on a discard, 16 台 self-drawn), a win pays about 496 points on average; throwing 八條 (8 Bamboo) would wait on 6 Bamboo ×4 (6 台 on a discard, 8 台 self-drawn), 9 Bamboo ×4 (6 台 on a discard, 8 台 self-drawn): 4 more, but about 343 a win. Once you are ready, the coach weighs what each win pays as well as how many tiles are left. (Each tile shows the 台 the table scores for a win on it, on another player’s discard and self-drawn; the points average the two, paid as the table pays.)",
    );
    expect(zh(h)).toBe(
      "打 七條：聽的張數比較少，但胡了比較大。聽 八條×2（10 台，自摸 15 台）、東×2（11 台，自摸 16 台），胡了平均約 496 分；打 八條 會聽 六條×4（6 台，自摸 8 台）、九條×4（6 台，自摸 8 台），多 4 張，但平均約 343 分。聽牌之後，教練除了算還剩幾張，也算胡了能拿多少。（每張牌列出胡別人打出的台數和自摸的台數；分數是兩種胡法照牌桌付法算出的平均。）",
    );
    // The 台 it names are the scorer's, for a win on a discard (dealer items aside: seat 0 does not deal).
    const tai = (hand: string, win: string) =>
      scoreWin({ rules: s.rules, seat: 0, dealerSeat: 2, dealerStreak: 0, prevailingWind: 0, concealed: kindsFromString(hand), melds: [], flowers: [], winningTile: kindsFromString(win)[0], selfDrawn: false, fromSeat: 1 }).tai;
    expect([tai("666m 777m 111p 777s 88s EE", "8s"), tai("666m 777m 111p 777s 88s EE", "E")]).toEqual([10, 11]);
    expect([tai("666m 777m 111p 7777s 8s EE", "6s"), tai("666m 777m 111p 7777s 8s EE", "9s")]).toEqual([6, 6]);
    // Value, not speed or safety, is the largest part of its lead.
    const other = h.discards.find((d) => kindInfo(d.kind).code === "8s")!;
    const parts = tradeParts(h.bestDiscard!, other);
    expect(parts.value).toBeGreaterThan(Math.max(parts.speed, parts.safety, parts.tieBreak));
    expect(parts.speed).toBeLessThan(0);
  });

  it("says when the tiles it needs come more easily from discards, and when it was a close call, in both languages", () => {
    const claim = hintFor(playedTo("adopt-hint-166", 66), 2);
    expect(claim.discardReasonKey).toBe("hint.discard.claimableReady");
    expect(claim.discardReason).toBe(
      "Discard 四筒 (4 Dot): the tiles you then need are easier to get from other players’ discards. Throwing 九筒 (9 Dot) instead would leave you more winning tiles (1 more).",
    );
    expect(zh(claim)).toBe(
      "打 四筒：之後要的牌比較容易從別人打出的牌拿到。打 九筒 會多聽 1 張。",
    );
    // A close call that a safety edge under the one-point floor decided: the line says the tile is slightly safer.
    const safer = hintFor(playedTo("ligu-pin-17", 20), 0);
    expect(safer.discardReasonKey).toBe("hint.discard.closeCallSafer");
    expect(safer.discardReason).toBe(
      "Discard 一條 (1 Bamboo): counting the tiles other players’ discards can bring, your chances are about the same either way, and this one is slightly less likely to give another player a win. Throwing 八條 (8 Bamboo) instead would keep more tiles that improve your hand (3 more).",
    );
    expect(zh(safer)).toBe(
      "打 一條：把別人打出、可以吃碰的牌也算進去，兩種打法的機會差不多，而這張稍微比較不會讓別人胡。打 八條 會多 3 張進張。",
    );
    // When the tie-breaks decide, the line says so. On played tables this is rare (an exact tie the lower kind
    // breaks); the template is checked as written.
    expect(formatEngineReason("hint.discard.closeCall", { tileName: "五萬 (5 Character)", otherName: "六萬 (6 Character)", more: 9 })).toBe(
      "Discard 五萬 (5 Character): counting the tiles other players’ discards can bring, your chances are about the same either way, and between two tiles this close the coach lets this one go first. Throwing 六萬 (6 Character) instead would keep more tiles that improve your hand (9 more).",
    );
    // The hand's last discard, with no tile left to draw: the coach names the safest tile.
    const h = hintFor(playedTo("ligu-pin-37", 79), 2);
    expect(h.discardReasonKey).toBe("hint.discard.lastDiscard");
    expect(h.discardReason).toBe(
      "Discard 五萬 (5 Character): this is the last discard of the hand, so nothing can win for you now and being ready is worth nothing. It is the tile least likely to give another player a win (0.0% by the coach’s read).",
    );
    expect(zh(h)).toBe("打 五萬：這是這局最後一張打出的牌，你已經不可能胡，聽牌也沒有用了。這張最不會讓別人胡（照教練的估計是 0.0%）。");
  });

  it("never gives up a step, names the largest part of its lead (between two ready waits, what was needed), and never counts a trade it did not make", () => {
    const distance = (d: Hint["discards"][number]) => d.rank ?? d.shanten;
    const KEY = {
      speed: "hint.discard.claimable",
      value: "hint.discard.worthMore",
      safety: "hint.discard.safer",
      tieBreak: "hint.discard.closeCall",
    } as const;
    // "Safer" and "may be close to ready" are both thresholds the review shares: the safety part counts only
    // with a deal-in gap of REVIEW_DANGER_GAP, and the threat only at LOOKS_READY.
    // A close call that a safety edge too small to name decided says so ("slightly less likely"): the Safer form.
    // The Safer forms of a wait worth more differ only in how they end (`READY_HINTS`).
    const base = (key: string) =>
      key.replace(/^(hint\.discard\.saferWorthMoreReady)(Alone|Tie|Ahead)$/, "$1").replace(/Ready$/, "").replace(/Quiet$/, "").replace(/^hint\.discard\.closeCallSafer$/, "hint.discard.closeCall");
    let decisions = 0;
    let lasts = 0;
    const trades: Record<string, number> = {};
    for (const seed of [
      "fold-pin-13",
      "fold-pin-28",
      "fold-pin-49",
      "fold-pin-72",
      "fold-pin-96",
      "fold-pin-114",
      "ligu-pin-4",
      "ligu-pin-37",
      "adopt-hint-22",
    ]) {
      let g = newGame(seed);
      for (let step = 0; step < 400 && g.phase !== "ended"; step++) {
        if (g.phase === "discard") {
          const x = hintFor(g, g.turn);
          const d = x.bestDiscard!;
          const best = Math.min(...x.discards.map(distance));
          const key = x.discardReasonKey!;
          if (drawsLeft(g) === 0) {
            // The last discard of the hand: the coach names the safest tile, whatever it does to the hand.
            if (key !== undefined && key.startsWith("hint.discard.lastDiscard")) {
              expect(d.danger).toBe(Math.min(...x.discards.map((o) => o.danger)));
              lasts++;
            }
          } else expect(distance(d), `${seed} step ${step}`).toBe(best);
          if (isTrade(key)) {
            const e = x.discards.find(
              (o) => kindInfo(o.kind).code === x.discardReasonParams!.other,
            )!;
            const parts = tradeParts(d, e);
            // The parts add up to the lead in expected points, and the line names the largest in the tile's favour.
            expect(
              parts.speed + parts.value + parts.safety + parts.tieBreak,
              `${seed} step ${step}`,
            ).toBeCloseTo(d.score - e.score, 6);
            const allowed = (
              Object.entries(parts) as Array<[keyof typeof KEY, number]>
            ).filter(
              ([part]) =>
                part !== "safety" || e.danger - d.danger >= REVIEW_DANGER_GAP,
            );
            const [largest, value] = allowed.reduce((a, b) =>
              b[1] > a[1] ? b : a,
            );
            // Between two ready discards whose waits differ in worth, a part is named when it was needed: without
            // it the coach's tile would not lead. Without the wait's value means both waits valued the same, at
            // either wait's value.
            const gap = d.score - e.score;
            const safetyNeeded = e.danger - d.danger >= REVIEW_DANGER_GAP && parts.safety > 0 && gap - parts.safety <= 0;
            const valueNeeded = parts.value > 0 && gap - Math.max(parts.value, e.winChance! * (d.winValue! - e.winValue!) * (1 - e.danger)) <= 0;
            const expected =
              parts.value > 0 && valueNeeded
                ? safetyNeeded
                  ? "hint.discard.saferWorthMore"
                  : KEY.value
                : parts.value > 0 && safetyNeeded
                  ? KEY.safety
                  : value > 0
                    ? KEY[largest]
                    : KEY.tieBreak;
            // The fallback names no part: it is shown when the line for the part would not be true (the pays shown are
            // the same, or the chances of winning are not about the same).
            if (key === "hint.discard.fewerReadyAhead")
              expect([KEY.value, "hint.discard.saferWorthMore", KEY.tieBreak], `${seed} step ${step}`).toContain(expected);
            else
              expect(
                base(key),
                `${seed} step ${step}: ${x.discardReason}`,
              ).toBe(expected);
            if (key.startsWith("hint.discard.safer")) {
              expect(d.safety, `${seed} step ${step}`).toBeLessThan(e.safety);
              expect(
                e.danger - d.danger,
                `${seed} step ${step}`,
              ).toBeGreaterThanOrEqual(REVIEW_DANGER_GAP);
              // The threat is named exactly when the coach's read reaches the level (the line that also names
              // the wait's worth says only that the tile is less likely to deal in).
              if (!key.startsWith("hint.discard.saferWorthMore")) expect(
                key.replace(/Ready$/, "").endsWith("Quiet"),
                `${seed} step ${step}`,
              ).toBe(likeliestReady(g, g.turn) < LOOKS_READY);
            }
            // The Safer close call exactly when safety, under the floor, is the largest part in the tile's favour.
            if (base(key) === KEY.tieBreak)
              expect(key.replace(/Ready$/, "") === "hint.discard.closeCallSafer", `${seed} step ${step}`).toBe(closeCallSafer(d, e));
            if (key.startsWith("hint.discard.closeCallSafer")) {
              expect(d.danger, `${seed} step ${step}`).toBeLessThan(e.danger);
              expect(parts.safety, `${seed} step ${step}`).toBeGreaterThanOrEqual(Math.max(parts.speed, parts.value, parts.tieBreak));
            }
            trades[key.replace(/Ready$/, "").replace(/Quiet$/, "")] = (trades[key.replace(/Ready$/, "").replace(/Quiet$/, "")] ?? 0) + 1;
          }
          const more = x.discardReasonParams?.more;
          if (typeof more === "number")
            expect(more, `${seed} step ${step}`).toBeGreaterThan(0);
          decisions++;
        }
        let acted = false;
        for (let seat = 0; seat < 4 && !acted; seat++) {
          const a = chooseAction(g, seat, {
            skill: "club",
            seed: `run${seat}`,
          });
          if (a) {
            g = applyAction(g, seat, a);
            acted = true;
          }
        }
        if (!acted) break;
      }
    }
    expect(decisions).toBeGreaterThan(250);
    expect(trades["hint.discard.safer"]).toBeGreaterThan(0);
    expect(trades["hint.discard.claimable"]).toBeGreaterThan(0);
    // A close call the tie-breaks alone decide is rare on played tables (none in these hands); the safety-decided
    // form is not.
    expect(trades["hint.discard.closeCallSafer"]).toBeGreaterThan(0);
    expect(lasts).toBeGreaterThan(0);
  });

  it("names a chow's tiles in English in the English claim label and in the line that prefers another claim", () => {
    // Step 43 of ccrv-0, four Club bots (seeds run0 to run3): seat 2 may chow the 五萬 two ways.
    let s: GameState = newGame("ccrv-0");
    for (let step = 0; step < 43; step++) {
      for (let p = 0; p < 4; p++) {
        const a = chooseAction(s, p, { skill: "club", seed: `run${p}` });
        if (a) {
          s = applyAction(s, p, a);
          break;
        }
      }
    }
    const c = hintFor(s, 2).claims.find((x) => x.reasonKey === "hint.claim.coachPrefers")!;
    expect(formatEngineReason(c.labelKey, c.labelParams, "en")).toBe("Chi (吃) 六萬七萬 (6 Character, 7 Character) + 五萬 (5 Character)");
    expect(formatEngineReason(c.labelKey, c.labelParams, "zh-TW")).toBe("吃 六萬七萬 + 五萬");
    expect(formatEngineReason(c.reasonKey, c.reasonParams, "en")).toBe(
      "The coach prefers the chow of 四萬六萬 (4 Character, 6 Character) with 五萬 (5 Character), which leaves the hand in the same shape.",
    );
    expect(formatEngineReason(c.reasonKey, c.reasonParams, "zh-TW")).toBe("教練會選吃 四萬六萬 + 五萬，牌型一樣好。");
  });
});
