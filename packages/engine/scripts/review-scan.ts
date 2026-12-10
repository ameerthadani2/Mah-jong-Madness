/**
 * Checks every review line about two ready discards against the coach's own numbers (`READY_LINES` in review.ts).
 *
 *   npm run review-scan -w @mjm/engine -- <prefix> <from> <to> [club|beginner|random] [bots]
 *
 * Plays hands `<prefix>-<from>` to `<prefix>-<to - 1>` and, at every position where the seat to discard is ready and
 * the coach's tile keeps it ready, reviews every discard that keeps it ready (`reviewDecision`). For each line shown
 * between two ready discards it asserts that the line's condition holds (`readyReasonHolds`): for the player's tile
 * against the coach's, and for the coach's own tile against the most efficient one. `club` (the default): four Club
 * bots, every seat reviewed. `beginner`: seat 0 is a Beginner bot and the only seat reviewed. `random`: seat 0 plays
 * as Club but makes a random legal move one time in four, and is the only seat reviewed. Prints the count of each
 * line, then a summary; exits 1 when any line's condition fails. It also checks each clause of what the line says,
 * apart from the table, with `test/helpers/readyClaims.ts`. `test/review_lessons.test.ts` runs the same check on
 * a smaller pinned sample.
 */
import {
  applyAction,
  chooseAction,
  COACH_SKILL,
  currentShanten,
  kindInfo,
  legalActions,
  mostEfficient,
  newGame,
  rankDiscards,
  readyFacts,
  readyReasonHolds,
  READY_LINES,
  reviewDecision,
  type Action,
  type GameState,
} from '../src/index';
import { readyClaimFailures } from '../test/helpers/readyClaims';

const [prefix, fromArg, toArg, modeArg, botsArg] = process.argv.slice(2);
/** The Club bots are seeded `${bots}0` to `${bots}3`: `run` by default, as the tests play. */
const bots = botsArg ?? 'run';
const mode = (modeArg ?? 'club') as 'club' | 'beginner' | 'random';
if (!prefix || !fromArg || !toArg || !['club', 'beginner', 'random'].includes(mode)) {
  console.error('usage: tsx scripts/review-scan.ts <prefix> <from> <to> [club|beginner|random] [bots]');
  process.exit(2);
}

/** A small seeded generator for the random seat (a script, not on the bots' path). */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return () => {
    h ^= h << 13;
    h >>>= 0;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    return h / 4294967296;
  };
}

function act(s: GameState, seat: number, rand: () => number): Action | null {
  if (seat === 0 && mode === 'beginner') return chooseAction(s, seat, { skill: 'beginner', seed: `${bots}${seat}` });
  const a = chooseAction(s, seat, { skill: 'club', seed: `${bots}${seat}` });
  if (a && seat === 0 && mode === 'random' && rand() < 0.25) {
    const legal = legalActions(s, seat);
    return legal[Math.floor(rand() * legal.length)];
  }
  return a;
}

const counts: Record<string, number> = {};
const grades: Record<string, number> = {};
/** Where each line was first seen, to find a position to pin. */
const firsts: string[] = [];
let positions = 0;
let reviewed = 0;
let failures = 0;
const started = Date.now();
for (let i = Number(fromArg); i < Number(toArg); i++) {
  const hand = `${prefix}-${i}`;
  const rand = rng(hand);
  let s = newGame(hand);
  for (let step = 0; step < 400 && s.phase !== 'ended'; step++) {
    const seat = s.turn;
    if (s.phase === 'discard' && (mode === 'club' || seat === 0) && currentShanten(s, seat) <= 0) {
      const ranked = rankDiscards(s, seat, COACH_SKILL);
      const top = ranked[0];
      if (top && (top.rank ?? top.shanten) === 0) {
        positions++;
        const eff = mostEfficient(ranked);
        for (const mine of ranked) {
          if ((mine.rank ?? mine.shanten) !== 0) continue;
          const m = reviewDecision(s, seat, { type: 'discard', tile: mine.tile });
          if (!m || m.phase !== 'discard') continue;
          const line = m.reasonKey.replace('review.discard.', '');
          // A missed win and the hand's last discard are judged on their own, not between two waits.
          if (line === 'missedWin' || line === 'lastDiscard' || line === 'lastDiscardRisky') continue;
          // The coach's own tile is judged against the most efficient; another tile against the coach's.
          const own = mine.kind === top.kind;
          reviewed++;
          const tag = `${own ? 'own:' : ''}${line}`;
          counts[tag] = (counts[tag] ?? 0) + 1;
          if (counts[tag] === 1) firsts.push(`${tag} ${hand} step ${step} seat ${seat} ${kindInfo(mine.kind).code}`);
          grades[`${tag} ${m.grade}`] = (grades[`${tag} ${m.grade}`] ?? 0) + 1;
          const f = own ? readyFacts(s, seat, top, eff) : readyFacts(s, seat, top, mine);
          const known = Object.prototype.hasOwnProperty.call(READY_LINES, line);
          // The line's condition in the table, and, written apart from it, each clause of what the sentence says.
          const clauses = readyClaimFailures(s, seat, line, mine, top, eff);
          if (!known || !readyReasonHolds(line, f) || clauses.length > 0) {
            failures++;
            if (failures <= 50) {
              const why = !known ? ' (no condition)' : !readyReasonHolds(line, f) ? ' (condition)' : ` (${clauses.join('; ')})`;
              console.log(
                `FAIL ${hand} step ${step} seat ${seat} ${kindInfo(mine.kind).code} (coach ${kindInfo(top.kind).code}): ${line}${why} ${JSON.stringify({ parts: f.parts, kind: f.kind, lead: f.lead, accT: f.top.acceptance, accO: f.other.acceptance, payT: f.paysTop, payO: f.paysOther, pzT: f.puzzleTop, pzO: f.puzzleOther })}`,
              );
            }
          }
        }
      }
    }
    let acted = false;
    for (let p = 0; p < 4 && !acted; p++) {
      const a = act(s, p, rand);
      if (a) {
        s = applyAction(s, p, a);
        acted = true;
      }
    }
    if (!acted) break;
  }
}
for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(34)} ${v}`);
for (const [k, v] of Object.entries(grades).sort()) console.log(`  grade ${k.padEnd(40)} ${v}`);
for (const f of firsts) console.log(`  first ${f}`);
console.log(
  `review-scan ${prefix} ${fromArg}..${Number(toArg) - 1} ${mode} (bots ${bots}): ${positions} ready positions, ${reviewed} ready discards reviewed, ${failures} failures (${((Date.now() - started) / 1000).toFixed(0)} s)`,
);
console.log(`COUNTS ${JSON.stringify(counts)}`);
process.exit(failures > 0 ? 1 : 0);
