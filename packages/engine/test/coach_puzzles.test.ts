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
];
const isTrade = (key: string) =>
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
        // The tile it names instead is right by the puzzle, and keeps exactly the tiles the line says.
        expect(checkDiscardAnswer(p, other), p.seed).toBe(true);
        expect(checkDiscardAnswer(p, k), p.seed).toBe(false);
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
    const ready = hintFor(playedTo("ligu-pin-10", 48), 1);
    expect(ready.discardReasonKey).toBe("hint.discard.saferReady");
    expect(ready.discardReason).toBe(
      "Discard 五條 (5 Bamboo): an opponent may be close to ready, and it is the safer tile. Throwing 三萬 (3 Character) instead would leave you more winning tiles (1 more).",
    );
    expect(zh(ready)).toBe(
      "打 五條：有對手可能快聽牌了，這張比較安全。打 三萬 會多聽 1 張。",
    );
  });

  it("says when the tiles it needs come more easily from discards, and when it was a close call, in both languages", () => {
    const claim = hintFor(playedTo("ligu-pin-4", 50), 1);
    expect(claim.discardReasonKey).toBe("hint.discard.claimableReady");
    expect(claim.discardReason).toBe(
      "Discard 五筒 (5 Dot): the tiles you then need are easier to get from other players’ discards. Throwing 七筒 (7 Dot) instead would leave you more winning tiles (1 more).",
    );
    expect(zh(claim)).toBe(
      "打 五筒：之後要的牌比較容易從別人打出的牌拿到。打 七筒 會多聽 1 張。",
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

  it("never gives up a step, names the largest part of its lead, and never counts a trade it did not make", () => {
    const distance = (d: Hint["discards"][number]) => d.rank ?? d.shanten;
    const KEY = {
      speed: "hint.discard.claimable",
      safety: "hint.discard.safer",
      tieBreak: "hint.discard.closeCall",
    } as const;
    // "Safer" and "may be close to ready" are both thresholds the review shares: the safety part counts only
    // with a deal-in gap of REVIEW_DANGER_GAP, and the threat only at LOOKS_READY.
    // A close call that a safety edge too small to name decided says so ("slightly less likely"): the Safer form.
    const base = (key: string) =>
      key.replace(/Ready$/, "").replace(/Quiet$/, "").replace(/^hint\.discard\.closeCallSafer$/, "hint.discard.closeCall");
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
              parts.speed + parts.safety + parts.tieBreak,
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
            expect(
              base(key),
              `${seed} step ${step}: ${x.discardReason}`,
            ).toBe(value > 0 ? KEY[largest] : KEY.tieBreak);
            if (key.startsWith("hint.discard.safer")) {
              expect(d.safety, `${seed} step ${step}`).toBeLessThan(e.safety);
              expect(
                e.danger - d.danger,
                `${seed} step ${step}`,
              ).toBeGreaterThanOrEqual(REVIEW_DANGER_GAP);
              // The threat is named exactly when the coach's read reaches the level.
              expect(
                key.replace(/Ready$/, "").endsWith("Quiet"),
                `${seed} step ${step}`,
              ).toBe(likeliestReady(g, g.turn) < LOOKS_READY);
            }
            // The Safer close call exactly when safety, under the floor, is the largest part in the tile's favour.
            if (base(key) === KEY.tieBreak)
              expect(key.replace(/Ready$/, "") === "hint.discard.closeCallSafer", `${seed} step ${step}`).toBe(closeCallSafer(d, e));
            if (key.startsWith("hint.discard.closeCallSafer")) {
              expect(d.danger, `${seed} step ${step}`).toBeLessThan(e.danger);
              expect(parts.safety, `${seed} step ${step}`).toBeGreaterThanOrEqual(Math.max(parts.speed, parts.tieBreak));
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
});
