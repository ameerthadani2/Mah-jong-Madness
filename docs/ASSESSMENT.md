# Mahjong Mania — objective assessment, ninth pass (date: 2026-12-05)

This re-scores the product on the same ten dimensions, weights and rubric as the eight earlier passes (the last: 2026-11-19, 6.8/10), after units 20a to 20h, 21a and 21b and the follow-up work of 2 to 5 December. Code assessed: commit `dbf088b`, 863 commits, about 136,100 lines of TypeScript, 3,681 passing tests (engine 430, net 794 with 12 expected failures, server 962 on Postgres, app logic 952, app render 477, repository 66), CI green.

**Method, and its limits.** One assessor, not the panel of the earlier passes:
- **No challengers or skeptics.** The eighth pass's findings, and the fixes each unit reported against them, were taken as the starting point; every dimension a unit touched was then re-checked with fresh evidence, listed below. The scores are mine alone, so they are less certain than a panel's.
- **A conflict.** The same session did much of the engineering work it scores here (the render tests, the lint rules, the coverage floors), so engineering quality was scored strictly. An independent panel should re-score it.
- **Fresh evidence.** The engine's scorer against its independent oracle on two new seeds (40,000 ordinary wins, 16,000 win situations, 2,000 wins played through the game): all agree. Pro against Club on two fresh 4,000-hand prefixes (`ninth-dec5-a`, `ninth-dec5-b`). A fuzzer soak of 1,200 new scenarios (seeds 105001 to 105600, honest and mixed). `npm audit` on the day. The production bundle booted on Postgres and played a hand with the smoke test. The showcase screenshots of 27 November.
- **What was not checked.** Nothing ran on a phone; the app was looked at through its screenshots and render tests, not driven; no new attacks on the audit were written; the server's multiplayer probes were not re-run by hand.

## Scorecard (ninth pass)

| Dimension (weight) | 19 Nov | **5 Dec** | Why, in one line | Top gap |
|---|---|---|---|---|
| Rules fidelity and engine (12%) | 7.9 | **8.1** | Tests now play games through to the voided 地胡 and 人胡 cases; on new seeds the independent oracle agrees on all 58,000 wins. Three mutants still survive, two of them argued unreachable; 七對子, 十三么 and kong timing are still not options. | Recorded hands from a shipped Taiwanese product (owner); the variants as options |
| Fairness, anti-rigging (10%) | 7.1 | **7.9** | Unit 20's eight rounds closed the three major holds and every later gap their malicious rechecks found. On 1,200 fresh fuzz scenarios no honest hand was red and one attack (N1w, already open) stayed amber with the end verified. What is left is stated in FAIRNESS.md or run as an expected failure in CI. | The N1 family (amber where red is due); the honest red when a seat is opened on another device right after a commit request |
| Online multiplayer, clubs (14%) | 7.2 | **7.4** | Strangers behind one carrier address are rated again (only the linked pair is not), same-address pairs are apart for one UTC day, and a restore refuses a relabelled bot seat or a made-up hand record. Still nothing deployed or played across real networks. | Deploy and play on phones (owner) |
| Visual design, UX, feel (14%) | 7.2 | **7.5** | The opponents' discards fit small portrait at Extra-large tiles (a "+N" chip and a whole-pond sheet), the result sheet is a modal, the Chinese wording and its heavy face are in, and 477 render tests reach 90% of the screens' lines. 11 of 16 sounds are placeholders, two small layout cases are open, nothing has run on a phone. | Commissioned audio and a device run (owner) |
| Learning, single-player (8%) | 6.7 | **7.2** | Discard puzzles place their answer among the tiles rules of thumb throw, so none of 101 rules gets more than 41% of hard puzzles; the coach and the puzzles agree; paced Rush and daily scripts wait for an admin. Hard value puzzles still fall to "chase the pattern when it is worth about twice the 台" (299 of 300). | New value-puzzle builds; calibration on real players (owner) |
| Monetisation, compliance, legal (10%) | 6.8 | **7.1** | A TRANSFER before its purchase now moves it, store extensions are honoured within a stated bound, a refunded diamond pack takes back what it bought, and the free hand review is counted on the server. No purchase has gone through a real store; the legal texts are drafts. | Store products and a sandbox run; counsel (owner) |
| Production, backend, platform (12%) | 6.5 | **6.6** | The production bundle boots on Postgres, migrates and passes the smoke test. Advisories published after 19 November had put a denial of service in the game server's WebSocket library (ws 8.22.1); it was patched on 5 December. Nothing is deployed, android-play has never run, the iOS runs of 1 November failed. | First deploy and builds (owner) |
| Engineering quality (8%) | 7.3 | **7.9** | No app test reads source code (25 of 94 did); rules over all source are lint rules on the syntax tree; 173 mutations behind the new render tests, all caught; `client.ts` and `puzzles.ts` split and shown unchanged against the code before. Four server files are still over 1,200 lines and CI takes 17 to 20 minutes. | Split `clubs.ts`, `rooms.ts`, `repos/memory.ts` and `host.ts`; an independent re-score |
| Bot strength (6%) | 4.8 | **4.8** | Pro's strength code is unchanged: on two fresh prefixes Pro scored +1.71 (se 3.05) and +1.37 (se 3.10) points a hand over Club, so it is still not shown stronger, and it is still part of Coach Gold. | A Pro that beats Club at 95% on held-out seeds |
| Market position (6%) | 4.5 | **4.5** | Unchanged: 47 of 47 owner items are open, nothing has shipped, Simplified-Chinese devices get English. | Trademark, licence, deployment, builds (owner) |

**Overall weighted score: 7.1 / 10** (6.8 on 19 November). By the three questions the owner asked: function (rules, fairness, multiplayer, production) 7.5, features (UX, learning, bots, monetisation) 6.9, engineering 7.9, with the market at 4.5.

## Since this pass, not rescored

- **Fairness: no honest table red in the harnesses that found them, and the open gaps closed or stated (unit 21; landed 11 December).** The phone's audit no longer shows an honest table red when a seat is opened on another device right after a commit request (seed 5247): that deal is amber with its reason. Closed, each with a test: N3, N2, direct 57, mixed 3414 and 6534, N1's long holds, N1w on a phone that holds its record, and 5285. New red rules a cheating server cannot dodge without an honest table tripping them: a deal held past a 10 s ceremony window, a next deal held past the pause the result states, a stand-in for an attempt the phone was never asked to commit to on a live link, and a deal from a set the phone was sent while it held the seat. The server shows a hand's result only once the hand-end snapshot is written (at most 5 s later), and `/health` counts results it had to release unwritten.
  - **How it was checked.** Eight rounds, each with an independent cheating-server check and an honest-table check; every repair measured on the same honest scenarios before and after. Each round found something in both directions until the last.
  - **Against main, on the same scenarios.** Honest fuzz soak (2,000 matches, 5,144 hands): 2 red hands to 0, amber 737 to 739, match end verified 1,768 to 1,767. Multi-human harness (500 matches): 23 red to 0, end verified 405 to 418. A widened multi-human run: 15 red to 0. A sweep of 712 seat take-backs during a later deal attempt: 67 red to 0. The older honest reds in `docs/ROADMAP.md`: kick-many-play 5 red to 0; a slow-store battery 41 red to 0. The emulated-store harness keeps 4 red hands, all the stated restart-after-unwritten-result limit.
  - **What a cheating server can still get, all stated in `docs/FAIRNESS.md`.** A deal held within one ceremony window after a false seat-taken notice is amber, not red. A table that stops answering the phone's timing checks once a wait has begun is amber with its own reason (`waitUnanswered`), never red, because a lost answer on a bad link looks the same. A stood-in phone that was never sent a set measures no seated wait. The fuzzer's open seeds run in CI as expected failures (`packages/net/test/adversary/ci.ts`), all the same on main: among them N1wf (a phone with no record of the match), S1, and a forged table move that leaves the hand amber with the match end still shown verified (124733, 125449, 148544).

- **A date-dependent test (5 December).** From noon UTC on 5 December, CI failed: a wallet test judged a coaching plan against the real clock, and the plan in its fixture ended that day. The check that decides whether a purchase shows as new (`showsPurchase` in `apps/mobile/src/monetisation/wallet.ts`) now takes the time it judges at, and the test passes the wallet's own server time (`1e2e2ef`). Every suite was then run with the clock moved 40 and 400 days ahead: no other test depends on the date.
- **The four oversized server files are split (engineering, item 5 below).** `repos/memory.ts`, `rooms.ts`, `clubs.ts` and `host.ts` are now 24 files by concern (`e7b9162` to `baee452`). The split was checked to change nothing: the same statements and 13,454 identifiers, the same exports, the server suite on memory and Postgres, and fuzzer seeds 106001 to 106300 alike before and after. No source file is over 1,200 lines now; the largest is `packages/net/src/clientrecords.ts` (1,059).
- **New hard value puzzles, tried and not adopted (learning, item 3).** A rebuild drew each hard puzzle from a table of hand types and winning-tile shares chosen so that no threshold on one number decides it. On 600 held-out puzzles the best such threshold fell from 100% to 69% right. But an independent attack still found one-factor rules that answer about 90%: a list of which 台 values mean "chase", fitted on other seeds, because each hand type gives its own cluster of values. The rebuild also made 78% of hard value puzzles the same hand (小四喜 on a single wait). It was not merged. The finding stands: as long as hard value puzzles come from a few built hand types, recognising the type gives the answer away.
- **Three more hard value-puzzle designs, tried and not adopted (learning, item 3; 8 December).** Positions mined from bot play, hands drawn freely against a balancing table, and puzzles that state their table's stakes were each built as a prototype and then attacked on seeds the builder had not seen. None met the bar set beforehand (each one-sided rule right on at most 62%). Held out, lookups on one side's numbers were right on 86 to 91% of the mined puzzles, 78 to 79% of the free ones and 72 to 75% of the stated-stakes ones, and all grow with more puzzles to fit on. The reason is in the game: at 底100/台20 the discard that keeps the most winning tiles was wrong in 23 of 43,281 ready decisions mined from play, so hands where the bigger win is right have to be built, and built hands give themselves away. Nothing was merged. `docs/ARCHITECTURE.md` has the measurements. What the mined play shows (patterns start to pay only as 台值 grows beside 底) belongs in a lesson, which is not written yet.
- **A stakes lesson with figures a command reproduces, and drills from the player's own mistakes (learning, item 3; 10 December).** This is what the four puzzle trials left to do, plus one thing they suggested.
  - **The lesson.** The scoring lesson now says how often "keep the most winning tiles" is wrong at each stake. The count is over 3,000 matches of four Club bots (68,506 hands, 125,498 turns with two or more ready discards, counting the tiles the seat cannot see): wrong about 1 time in 2,300 at 底100/台20, 1 in 930 at 底300/台100 and 1 in 45 at 底100/台100, and a tie on tiles that only the 台 settle about 1 time in 13. `npm run sim -- --stakes` reproduces it, the figures are a committed fixture, and a test ties every number in the lesson, in both languages, to that fixture. A worked example takes one hand through two tables and says what the count leaves out (how much of the wall is left).
  - **No practice quiz, on purpose.** A search over 1,200 matches found 116 hands whose best discard changes with the stakes; none kept one answer that the coach and the review both hold at every point of the wall, so none was shipped as a quiz. `docs/ARCHITECTURE.md` gives the counts and the reason.
  - **Your mistakes.** When a hand review opens, the player's own discards that it graded a mistake or a blunder are kept on the phone with what the seat could see: at most 50, for 180 days. A card on Learn asks them again on a full view of the table. The coach as it is now judges the answer, so a position whose answer a later coach changes is judged by the later coach, and a position retires after right answers on two different days. It is free, not synced and sent nowhere; the privacy text says so.
  - **Checks.** Two independent reviews, one fix round and a re-check on a clean copy. The reviews found two majors, both fixed: a damaged kept entry could crash the drill or state a false earlier move, and every read of the list graded all 50 entries again (reading 50 entries now takes 5 to 10 ms with the JIT off, against 0.5 to 1 s). Landing it also fixed a review line the drills show often, which read "would leave you 0" where the coach's tile leaves the hand ready.
  - **Still open.** Grading one answer took 20 ms on average and 105 ms at worst with the JIT off; on a phone it is a device check (`docs/QA.md` section 13). The new screen has no screenshot at 320×568. The privacy paragraph and the new zh-TW lines need the owner's and a native reader's sign-off. Only discard turns graded a mistake or a blunder are kept: claims and inaccuracies are not.
- **一條龍 and 三色同順 as table options (rules, item 6 below).** Both are off by default and in every preset; a club or room can score them from 0 to 16 台, chows in hand only (`4ad7daf`, `7f20dfb`). An independent brute-force checker agreed with the scorer on about 50,000 hands, and with both options off the scorer's results are byte-identical to before. A table that leaves them off hashes and shows exactly what an older build does, so an older phone at such a table still matches. A table that turns one on fails on an older phone, as it should. `docs/FAIRNESS.md` says how a later rule must be added. 七對子 and 十三么 stay out, with the reasons in `docs/RULES.md`. The sources for the house-chart values could not be opened from here, so `docs/RULES.md` reports them as search summaries.
- **Colour-blind marks and the two open layout cases (accessibility).** An audit drew every tile at every size the table uses, on all 15 looks, under simulated protanopia, deuteranopia, tritanopia and greyscale. Only the eight flowers depend on colour alone (in greyscale almost every pair). A new setting, Settings → Display → Colour-blind marks, adds marks that the audit confirms tell every flagged pair apart at every size: numbered rings and squares on the flowers, R and G on the red and green dragons in English, and a tick or cross on right and wrong rings. The across seat's button is now a 44 px press on the web, and three chow options fit both the 568×320 dock and the 320×568 portrait strip (`076eb93`, `ac00f64`).
- **A Pro that beats Club at 95% (bot strength, item 1 below).** Pro now ranks every discard by expected points: speed, counting the tiles it can claim from other players' discards, against the chance of dealing in (`0a030f4`). The test was set up before it was run: 24,000 paired hands on seeds nobody had used gave +8.49 points a hand over Club (se 1.27, 95% 6.00 to 10.98). Two more runs on the finished code gave +5.89 over 16,000 hands (se 1.56). The app and the store quote the lower pooled figure over all six runs, 48,000 hands: +6.7 (95% 4.9 to 8.5). Club and Beginner play exactly as before. Two things came with it. First, the phone recomputes every bot move when it audits a hand, so Pro uses its own exp, log and powers and gives the same bits on V8 and JavaScriptCore; Hermes on a real phone is a device check (`docs/QA.md`). Second, the coach, the hand review and the lessons were rewritten to describe this Pro, and a test checks every lesson sentence about the coach against the coach. The review has a new neutral grade, "Your call", for moves the lessons teach as the player's judgement. Still open: away from ready, Pro does not weigh 台 when it weighs speed (once ready it now does: the next note); and a later change to any bot's decisions needs a version in the table's welcome so an older phone shows amber, not red (`docs/DEPLOY.md`, `docs/ROADMAP.md`).
- **Pro values each ready wait by what its winning tiles score (bot strength and learning; 10 December).** Once a discard leaves Pro ready, it scores every live winning tile of that wait with the table's own scorer and weighs what a win would pay, not only how many tiles are left. No strength gain is claimed, and none was found: on its registered run it played level with the Pro before it (−0.38 points a hand over 32,000 paired hands, se 0.24, 95% −0.84 to +0.09), and its own registered runs put it +6.00 ahead of Club (se 1.29, 24,000 hands). What it buys is agreement between the coach and what the app teaches. The coach's tile now falls outside the accepted answers of 32 of 900 value puzzles, against 186 before, and the value puzzles no longer have to say that the coach does not weigh 台. The app and the store listing say what changed and that the 6.7-point figure was measured before it.
  - **The hand review.** A choice between two ready waits has its own lines. Each is shown only when a condition written from the coach's own numbers holds (`READY_LINES` in `review.ts`); the tests check every line shown a second time, clause by clause, with checks written apart from that table; and `npm run review-scan -w @mjm/engine` runs both over any number of hands. On the final code, 30,000 hands of four Club bots and 12,000 fresh ones found no false line. Six independent checks came before that, and each found reasons that were false in rare positions; all are pinned as tests.
  - **Costs.** The scorer now decides Pro's moves, so a change to scoring is a bot change and goes out with a matching app build (`docs/DEPLOY.md`). Recomputing a Pro table's hand at the audit took 212 ms against 206 with the JIT off.
  - **Still open.** Away from ready Pro still does not weigh 台, so its tile is outside the answers of 158 of 900 defence puzzles, as before. The coach's hint for a ready tile that is both safer and worth more names both edges but no longer says how much each counted; the review says it. The review's "as good as the coach's" line away from ready says "about as many" improving tiles for a tile that keeps more. Pro's timing on Hermes is a device check (`docs/QA.md` section 13).

## The path to 10

Engineering alone can take the product to about 8. Five dimensions are capped by what only the owner can do: a 10 needs real players on real phones, real purchases and a published app.

Engineering, in order:
1. **A Pro that beats Club at 95% on held-out seeds**, by a model that plays its discards out or reads danger far better (bot strength, and what Coach Gold sells). Done since, above.
2. **Fairness:** the N1 family red where it is due, and no honest red when a seat is opened on another device right after a commit request. Done since, above (unit 21).
3. **Learning:** value puzzles no short rule answers. Tried four ways and not reached (above): with ordinary hands a lookup on one side's numbers stays right on 70% or more. What is left is to teach what the trials found: a lesson, with figures a script reproduces, on when patterns pay at each stake. Done since, above: the stakes lesson with its recorded figures, and drills from the player's own mistakes.
4. **Rules:** 七對子, 十三么 and the other common variants as table options (一條龍 and 三色同順 done since, above; 七對子 and 十三么 left out with reasons).
5. **Engineering:** the four oversized server files split (done since, above); a faster CI (done since: the coverage suites run as parallel jobs, under 9 minutes from 20).
6. **UX:** the two open layout cases and colour-blind tile marks (both done since, above), and Simplified Chinese if the owner wants it (the app shows English on Simplified-Chinese devices by the owner's choice so far).

Owner, in the order of `docs/OWNER_TODO.md`: the web preview (GitHub Pages), the game server (Fly and Neon), Expo, Apple and Google builds, a run on real phones, store products and a sandbox purchase, counsel and trademark, commissioned audio and a Taiwanese voice, a native zh-TW review, and a beta with real clubs.

# Eighth pass (2026-11-19), kept for its detail

This re-scores the product on the same ten dimensions, weights and rubric as the seven earlier passes: 2026-11-04 (3.7/10), 2026-11-06 (5.4/10), 2026-11-13 (6.2/10), 2026-11-16 (6.5/10), and the fifth, sixth and seventh passes on 2026-11-17 (6.6, 6.7 and 6.7/10). Code assessed: commit `08570e9`, 657 commits, about 108,300 lines of TypeScript, 2,976 passing tests (engine 416, net 448, server 920 on Postgres, app 876, render 259, root project 57). Every gate was green locally, after one flaky screenshot check was fixed, and on GitHub CI (run 117).

**Method.** The same as the seventh pass:
- **Assessors.** Four group assessors, comparable like for like with passes 3 to 7.
- **Challengers.** Four blind challengers on their own ports, databases and scratch folders. They had read the seventh pass's scores, so their agreement is anchored.
- **Skeptics.** Two for each new serious defect (one reproduces it, one reads the code), and one for each serious seventh-pass defect called fixed.
- **Judges, none needed.** The largest gap between the two sides was 0.2 (fairness and engineering).
- **Final scores.** Each dimension's final score is the mean of the two.
- **Size.** 24 agents, about 3.1 million tokens, 85 minutes.
- **My own checks.** I re-ran the re-stamped hold probe on `08570e9` myself (item 1 below), looked at the small-portrait screenshots, and read the code each serious finding cites.

## Scorecard (eighth pass)

| Dimension (weight) | 4 Nov | 6 Nov | 13 Nov | 16 Nov | 17 Nov am | 17 Nov pm | 17 Nov eve | **19 Nov**: assessor / challenger → final | Why, in one line | Top gap |
|---|---|---|---|---|---|---|---|---|---|---|
| Rules fidelity and engine (12%) | 5.8 | 6.9 | 7.5 | 7.7 | 7.7 | 7.7 | 7.8 | 7.9 / 7.9 → **7.9** | Win situations are now tested through the real game: 27 detection tests and 7 wall-end tests drive game.ts into each one. On fresh seeds the independent scorer agreed on 40,000 of 40,000 hands, 1,500 self-play hands passed and 30,000 嚦咕嚦咕 hands matched. Everything still follows the team's own reading of RULES.md, 七對子, 十三么 and kong timing are not options, and three mutations of how game.ts detects 地胡 and 人胡 survive every rules test. | Recorded hands from a shipped Taiwanese product (owner); negative tests for 地胡 and 人胡; the variants as options |
| Fairness, anti-rigging (10%) | 3.0 | 4.7 | 6.2 | 6.6 | 7.0 | 7.1 | 7.0 | 7.2 / 7.0 → **7.1** | The seventh pass's crawled holds now end amber or red, and every earlier attack still fails. But three holes remain: a server that answers pings, holds the turn state 20 to 40 s and releases it re-stamped still leaves most hands green; backdated first frames followed by a delay let the table play 17 of 17 of a victim's moves green, with turns up to 74.5 s late; and at Turbo and Hyper a 15 s delay from the start lets the table play every turn green. | A protocol change so the phone times each state's lateness itself (states that echo its latest ping); close the re-stamped hold |
| Online multiplayer, clubs (14%) | 3.5 | 5.3 | 6.3 | 6.7 | 6.9 | 7.0 | 7.1 | 7.2 / 7.2 → **7.2** | Over real sockets on Postgres a restart restored a live table in 57 ms, with both players back in 73 ms and both audits ok. A linked pair plus a stranger moves nobody's rating, the hourly join allowance survives a crash, and a tampered snapshot is set aside as damaged. Nothing is deployed, two accounts on two networks are still rated against strangers, and an honest stranger behind a shared carrier address loses a rated table. | Deploy and play on phones (owner); a stronger signal for linked accounts |
| Visual design, UX, feel (14%) | 5.0 | 6.0 | 6.6 | 6.9 | 7.0 | 7.1 | 7.1 | 7.2 / 7.2 → **7.2** | The coach no longer vanishes: a whole line of advice showed on every own decision across 15 small and Extra-large set-ups, and the sheets are named, inert dialogs that keep the keyboard. In small portrait at Extra-large tiles, though, the opponents' discards shrink into a scroll window 44 to 138 px tall (four skeptics confirmed it). The result sheet is not a modal, every sound is a placeholder, and nothing has run on a phone. | Commissioned audio and a device run (owner); the opponents' discards in view in small portrait at Extra-large tiles |
| Learning, single-player (8%) | 3.5 | 5.3 | 5.9 | 6.1 | 6.3 | 6.4 | 6.5 | 6.7 / 6.6 → **6.7** | Explanations are now true of the answer the player chose (0 failures in about 2,900 checks), value and defence puzzles match exact recounts, and "fewest neighbours" fell to about 45% of dailies and 36% of hard puzzles. Simple rules still answer easy dailies and medium drills far above chance: a sets-first read gets 119 of 156 easy days. A rule that avoids the obvious tile answers 52% of hard puzzles, and a paced Rush script still ranks unflagged. | Rush and daily checks calibrated on real players (owner); easy and medium puzzles no simple read answers |
| Monetisation, compliance, legal (10%) | 2.5 | 5.2 | 6.3 | 6.4 | 6.5 | 6.6 | 6.7 | 6.8 / 6.8 → **6.8** | The seventh pass's three store defects are fixed on memory and Postgres: an out-of-range price is credited with no price, refunds and renewals after a TRANSFER chain reach the holder, and store-check passed 7 of 7. No purchase has gone through a real store and the legal texts carry placeholders. A TRANSFER that arrives before its purchase leaves the plan behind, and the 400-day rule refuses store-granted extensions of yearly plans. | Store products and a sandbox run with npm run store-check; counsel (owner) |
| Production, backend, platform (12%) | 2.3 | 5.0 | 6.0 | 6.1 | 6.2 | 6.3 | 6.4 | 6.5 / 6.5 → **6.5** | The production bundle held every server check on Postgres. All 21 migrations run at boot and SIGTERM on a hung database exits 1. A second process takes over the lock 0.4 s after the leader dies, with the table restored, and damaged snapshots are kept for an admin. Nothing is deployed, android-play has never run, and the only ios-testflight runs (1 Nov) failed. | First deploy and builds (owner) |
| Engineering quality (8%) | 5.0 | 6.3 | 6.9 | 7.0 | 7.2 | 7.3 | 7.4 | 7.4 / 7.2 → **7.3** | npm audit now matches the docs (0 high), the fuzzers gave no crash and no server error, and all 6 of the assessor's mutations in new code were caught. Three of the challenger's six mutations in the new TRANSFER and restore code survive the server suite. client.ts (2,563 lines) and puzzles.ts (2,433) each grew by about a quarter, 25 of 94 app test files still read .tsx source, and the new workspace guard misses most ways out. | Tests for the new TRANSFER and restore branches; split client.ts and puzzles.ts |
| Bot strength (6%) | 3.5 | 4.5 | 4.7 | 4.8 | 4.8 | 4.8 | 4.8 | 4.8 / 4.8 → **4.8** | 0 illegal moves in about 1.2 million decisions, and when far from ready Pro deals in less often than Club (2.1 to 2.2% against 3.3 to 3.4%). On fresh seeds Pro is again not shown stronger than Club (+5.36 a hand, se 3.35; −0.27, se 3.53). Its strength code has not changed since the fifth pass, and it is still part of Coach Gold. | A Pro that beats Club at 95% on held-out seeds |
| Market position (6%) | 2.3 | 3.4 | 4.2 | 4.3 | 4.4 | 4.4 | 4.5 | 4.5 / 4.5 → **4.5** | Close to listing-ready on the product side: one name, a zh-TW page titled 麻將狂熱, listings within every store field limit, and a first discard in 5 taps. Nothing has shipped: 47 of 47 owner items are open, there is no licence, trademark or recorded voice, and Simplified-Chinese devices get English. | Trademark, licence, deployment, builds (owner) |

**Overall weighted score: 6.8 / 10.**
- **Final (mean per dimension): 6.81** (the seventh pass: 6.72).
- **Assessors alone: 6.83**, comparable with the earlier passes (6.75, 6.67, 6.60, 6.45, 6.2, 5.4 and 3.7).
- **Challengers alone: 6.79** (6.69).
- **The fairness score.** Both sides scored fairness before the skeptics re-ran the re-stamped hold. The hold still works (item 1 below), so 7.1 is probably generous.

## What this pass found (eighth pass)

Serious defects that survived the skeptics:
1. **A re-stamped hold still leaves most hands green** (fairness, major).
   - **The attack.** The server answers the phone's pings with fresh stamps, or rewrites its clock frames to the last turn shown. It holds the victim's turn state for 20 to 40 s, then releases it with its stamp set to the release time and its deadline unchanged. The phone is shown 5 s of a 45 s turn (25 s after a 20 s hold), and the table times the seat out.
   - **The evidence.** Both regression skeptics reproduced it with the seventh pass's own probe, and so did I on `08570e9` (4 runs each): the variant with rewritten clock frames was green 4 of 4, the one with only pongs answered 2 of 4, and a 20 s hold 4 of 4. The same probe's claim-window variant hides every claim chance of a hand and stays green 8 of 8 (`c2.mts`).
   - **Why it is not caught.** The rule meant to catch it says a state that shows a new turn must give the whole clock by its own stamp and deadline (`armedLate` in `packages/net/src/clientmoves.ts`). It does not fire for these turns; finding out why is the first job of the fix.
   - **A correction.** The seventh pass called this attack a probe mistake. That was wrong for this probe: it starts holding right after the victim's previous move, before the turn reaches the phone.
   - **After unit 20 (2026-11-19).** The probes set the hold after the in-process host had already sent the victim its turn: with no bot delay, the victim's own move runs the three bots and delivers its next turn before the probe holds anything. In every green run the phone had the turn with its whole clock; every run whose hold caught the turn was red (traced on `19199c3` and on the unit's build, `c1np` and `v1` with a mark for the turn already shown, and `c2` for claim windows). What the probe held was the state that starts the time bank, and the app showed 0 s until it came. The app now counts the bank itself: 20 s into such a turn it shows the bank with about 25 s left. Corrected probes, which hold the turn as it is sent, are red on every real hold, and a 12 s stall of everything is now amber.
   - **One end for the screen and the audit.** The first build of that clock counted to the latest end any state of the move gave, while the audit held the table to the last state's end alone. The unit's own verification found what that allows: a server sends the turn, then at once a copy with a deadline 60 s later and a copy with the true one. The screen showed the later end, the player waited, and the table played the turn at the true end in a green hand (49 to 81 of the victim's turns per probe of 4 matches, at Normal, Turbo and Hyper). Now the screen and the audit count to one end (`streakEnd`), so a later end the screen showed binds the table, and those runs are red. A restart the server announces while the player owes a move, followed by a table move for it, is amber. The same verification found a second gap in that clock: after the app was resumed or the phone slept, with no ping answered since, the clock was placed by the arrival of the next turn's state, so a server that held that state 12 s made the screen show 12 s too much, and took the turn green while it showed 12.1 s. The clock is now never placed later than the quickest frame since then allows, and the player moves in time.
   - **The unit's second round of checks.** A malicious server found two more ways to stay green, and the honest batteries found a new cost and an unstated one. What changed:
     - **A move lost with time on the screen.** The server said in the state that starts a turn that the bank was spent, or sent a later end and kept to it. It then dropped the move the player made by the screen and let the table time the seat out. The rule for a move lost on its way still measured that move against the turn's first state, so moves sent with 3 to 25 s on the screen were taken in green hands (5 to 16 hands per probe of 6 matches). It now measures against the end the screen showed, and those hands are amber.
     - **No answers after a restart.** After a restart it announced, or after the app was resumed, the server answered no more pings and held later turns. The earlier answers kept the hand out of the "did not answer" amber, so those turns fell back to the old 17 s bound: green at Normal with turns 10 to 12 s late, and at Hyper with the table playing turns held 3 s. A turn that reaches the phone more than half its turn clock after the first unanswered ping of its scope (the server's clock era, the run of the app, the run of the phone's clock) is now taken as late. No such probe has a green run left. The cost is a few honest hands after a sleep on a connection that died with it, or with 90 % of pings lost (Hyper asleep-net: 9 more amber hands of 113).
     - **Slow links lost the table.** The app's ping a second had stopped the host's clock frames, so a link whose delay rose 8 or 9 s each way at once went quiet for 11 s. The signalling heartbeat dropped it, and the table was lost (lat8-both-step at Relaxed: 8 drops in 200 matches, against 1 on `19199c3`). Answers to pings no longer put clock frames off: 1 drop again, and fewer than on `19199c3` at 10 and 11 s steps (lat11 at Relaxed: 67 drops in 200 matches, against 166).
     - **A fast phone clock.** A phone clock running 2,000 ppm fast, ten times the real-world worst, turns most later hands of a long match amber. FAIRNESS.md now says so.
     - **The honest batteries afterwards** (998 conditions and speeds, 20 matches each, about 128,800 hands): no red hand that `19199c3` does not also have, and amber within 0.2 points of `4549a19` at every speed.
     - **Still open after the recheck (2026-11-20).** A malicious-server recheck of that repair found three more ways to stay green. All three were already there before it (`4549a19`):
       - a rejoin the server never welcomes stops the phone's pings, so later hands fall back to the old 17 s bound (Hyper, turns held 3 s that the table then plays: 25 of 25 hands green);
       - a move made after a forced app resume is not counted by the rule for moves lost on their way (a dropped move with 3 to 25 s on the screen: green);
       - turns held before a forced resume lose their measure, because a run's answers to pings are not saved (Normal, turns 10 s late: 18 of 18 runs green).
     - **Closed by unit 20c (2026-11-20).**
       - The phone pings and watches any link on which it holds a seat, whether or not the server welcomed it there. Hyper, turns held 3 s: no green hand left.
       - A move is timed in the run of the app that sent it, from the first state of the turn that run saw. With a forced resume at any point of a turn, no green hand loses a move (35 to 52 per probe before).
       - The record now saves each run's answers to pings, its first pings and its pauses, each with a check figure. Turns shown late before a forced resume stay late after it: no green held run left (18 of 18 before).
       - Once the server says the seat was opened on another device, the phone takes nothing more from that link and sends no move on it. Before, a server that kept feeding that link had every later hand green.
       - Two costs, both stated in FAIRNESS.md: turns stalled 9 to 14 s before an app restart or resume now stay amber, and so does the time until the player resumes after a true "opened on another device" notice (about 10 more amber hands of 120 in those honest rows). The honest battery (about 128,800 hands) has no new red hand and no extra lost table.
     - **Still open after unit 20c's checks (2026-11-20).** A recheck of the repair and a sweep of every boundary the audit crosses found nine more gaps. None comes from unit 20c, and most were already there before unit 20 (`19199c3`). Most turn on frames that name a hand the phone is not playing:
       - restart notices for made-up hands start a new clock era each time, so turns held past the limit stay green at every speed;
       - twelve malformed commitment frames for made-up hands push the hand's flags out of the phone's memory, so a score rewrite between hands is green;
       - three clock frames for other hands push the hand's record out, so a table move made early is green;
       - one such frame makes a refusal of a legal win go unrecorded, so that hand stays green;
       - four restart notices for other hands erase the record of a restart that took back turns (green instead of amber);
       - a welcome without a rejoin token stops the app saving its record, so a forced resume restores an old one and held turns are green again;
       - after a forced resume, the rule for moves lost on their way uses only the new run's round trips, so a move lost with 5 s on the screen stays green;
       - two minors: a new match reuses the last match's clock tie, and a move the server drops just before it cuts the link is lost in a green hand.

       I reproduced six of them with their controls. One more surfaced in the score-rewrite probe: a match whose hand failed red for a score rewrite still shows its final scores as verified. Unit 20d closes these.
     - **Closed by unit 20d (2026-11-20).** All nine, and the verified final scores:
       - a restart notice is taken only as a returning link's first word, a notice for an earlier hand is red, and at most one clock era begins per hand on show;
       - commitments and stand-in notices are taken only for the hand being dealt, and a malformed set counts against the hand on show;
       - a clock frame must name the turn the link was last shown, and every per-hand record (flags, plays, rewinds) gives up ended hands first and never the hand on show;
       - a refusal, an app restart and a seat-taken notice are held against the hand on show;
       - a new match starts a new clock era with no tie carried over;
       - a welcome without a token keeps the client's own, and the app saves its record whatever the token;
       - a move lost on its way is bounded by the hand's best round trip from any run of the app, and a move lost with its link counts as in flight;
       - a match with a failed hand never shows its final scores as verified.

       Each item's own probe went from 3 to 29 green runs per job to none, on four salts. Every control matched. The honest battery (128,842 hands) has no new red hand, no extra lost table and no drop loop. Its cost is 99 hands, about 0.08%, that go from green to amber with the caveat that a move was lost with its connection; FAIRNESS.md states it.
     - **Still open after unit 20d's checks (2026-11-20).** A malicious recheck found one more defect, and a sweep of every field of every frame found ten. All of them predate unit 20. I reproduced three, each with its control, on a salt the sweep did not use:
       - **The server can re-pick its own share after the phone reveals** (blocker; 4 of 4 green). The phone keeps one commitment set. A well-formed set for a later hand, sent on a fresh link, replaces the set it revealed against. The server's share is then chosen after it has seen the phone's: in the sweep's probe, the victim's honour tiles went from 3.4 to 7.2 a hand on average.
       - **The view the phone was shown is never compared with the replay** (blocker; 12 of 12 green). The server can hide a win from the view while sending the true hash.
       - **The log's turn numbers are never compared with the replay** (blocker). A move made for the seat and logged at turn -1 or null escapes every check of the seat's moves.
       - **Lax intake** (two blockers, two majors). A refusal that names no turn excuses the move without judging it. A state without a turn number is shown, but a move made on it goes unrecorded. A deadline sent as text is shown but filed as none. A state without a hash is never measured for lateness.
       - **The saved record keeps fewer flags than the phone's memory** (blocker). After a forced resume, a score rewrite between hands is green.
       - **Honest false red** (major; 4 of 4 red). An account that takes its seat back without the saved token is red "dealt out of turn" at the next hand.
       - **A cap on vouched stretches** (minor). Nine seat-taken notices in one hand push out a vouched stretch.

       Unit 20e closes these.
     - **Closed by unit 20e (2026-11-21).** All eleven:
       - the phone keeps each hand's commitment set under that hand, so a set for a later hand cannot replace the one it revealed against, and a frame about the hand on show that arrives after a later hand's deal frame fails that hand;
       - every view the phone was shown, and the view behind the result sheet, is compared with its own replay of the hand, not only the hash; so are the turn numbers in the server's log;
       - strict intake: one contract for all 17 frame types. A malformed frame is not shown, acted on or filed, and fails the hand on show. A refusal must name its turn, and a "not seated" answer on the connection the table seated the phone on is red;
       - the saved record keeps every flag, ended hand and vouched stretch the phone holds in memory;
       - the app passes its saved token on every join it holds a record for. A phone with neither a token nor a record that is dealt a later hand first is amber (starting scores unchecked), not red: a stated limit.

       Each item's own probe went from 25 to 48 green runs on four salts to none. 3,083 outputs of every earlier attack set are the same or redder, except the intended takeback change, and 3,662 malformed frames all failed the hand. The honest battery (1,018 rows) has no new red hand, no extra lost table and no drop loop; it differs only in rows that damage the saved record on purpose, which stay amber at worst. The view checks cost the phone about 15 ms a hand.
     - **Still open after unit 20e's checks (2026-11-21).** A malicious recheck found five more defects and a sweep of what the phone shows, records and checks found six; one is in both lists, so ten in all. None comes from unit 20e's changes. I reproduced six, each with its control, on a salt neither check used:
       - **The server can play a whole hand for the player** (blocker; 4 of 4 green, and the same on the code before unit 20e). After the phone reveals its share, the server sends no state of the hand but answers every ping, plays every move the seat owes (as the player's own, or as timeout moves) and then sends the result. The phone shows the shuffle until the result; the hand is green and the match end verified.
       - **A dropped legal move answered with anything but an honest refusal** (major; 3 of 3 green). Unit 20e made a refusal that names no turn, and "not seated" on a seated connection, red. Another code ("busy"), a refusal naming the wrong turn, an answer after an eviction notice or on a connection never welcomed, or no answer at all, followed by a different move the player then makes, stays green: a declared win is lost.
       - **A doctored view hidden by the record's cap** (major; 3 of 5 hands with a hidden win amber instead of red). A doctored copy of a turn between two true copies is the first copy the 600-state cap drops, so its digest never reaches the audit.
       - **An app restart, or a Resume from Home, drops the ledger of the hand under way** (major; 4 of 4 green). A move made in the player's name earlier in that hand is no longer checked against the moves the phone sent.
       - **A new match at the same table can start at any hand, from any scores** (major; 2 of 2 green, end shown verified).
       - **"Table gone" makes the app forget its record** (major; 2 of 2 amber instead of red, end shown verified). The server answers a reconnect with "room unavailable", then seats the account again; the audits the phone held are lost.
       - Four minors: withholding the record of the hand the phone was on leaves that hand with no verdict at all; the board behind a verified match end is the server's, unchecked; after a hand that fails its replay, the next hand's starting scores are unchecked and carry no caveat; and a server that pads the record past the storage limit makes saves fail, so a red hand comes back amber after a cold start.

       Unit 20f closes these.
     - **Closed by unit 20f (2026-11-21).** All ten:
       - a hand the phone was asked to commit to is held to its ledger and clock from the deal, so a hand whose states are withheld while pings are answered, and whose moves the server plays, is red; answers to pings now keep the order of the table's stamps on every link;
       - any answer to a move other than playing it or a refusal naming its turn counts as no answer, so a dropped move followed by another of the player's moves is red; frames on a connection before its welcome or after an eviction notice fail the hand;
       - a second copy of a turn with a different view fails at once, and the record's cap gives up repeated copies first;
       - an app restart keeps the vouched stretch of the hand under way;
       - a new match at the same table must start at hand 0 from a new match's scores;
       - a hand whose record the server withholds gets a verdict, and the hand after a record that does not replay is marked unchecked at its start;
       - after "table gone" the app keeps the record for a day and takes it up if the account is seated there again, and a hand joined part-way leaves the match end unverified;
       - the board behind the match end is the last verified one; what a server can make the app save is bounded (the largest honest record measured was 177,186 characters, against a cap of 512,000), and red hands are kept apart so that they survive a failed save.

       Each item's own probe went to no green runs. 4,376 outputs of every earlier attack set are the same or redder, and the honest battery has no new red hand, no extra lost table and no drop loop.
     - **Still open after unit 20f's checks (2026-11-21).** A malicious recheck found seven defects and a sweep of withholding and of the record's lifecycle found three. Two share a root, so nine in all, and two of them come from unit 20f's own changes. I reproduced all nine, each with its control, on a salt no check used:
       - **After an app restart or a Resume from Home, the server can hold back the table and play the rest of the hand in the player's name** (blocker; green in 4 of 4 hands after a restart and 4 of 4 after a seat-taken notice, about eight forged moves a hand). The restored app vouches for the hand only up to its latest saved state and again from the next state it is shown, and the server decides when that is.
       - **A seat-taken notice lets the server write a move as the player's own** (major; 4 of 4 green).
       - **A hand dealt with a stand-in share after the link was cut at its commit request, then kept silent** (major; amber in 4 of 4, with the match end verified).
       - **A share revealed again on a new connection** (major): the silent hand is amber in 4 of 4 instead of red.
       - **Dropped moves, two more ways** (major): two late refusals naming the win's turn (2 of 3 green), or another seat's answer played first so that the player's next move falls on the next turn (2 of 2 green).
       - **An eviction notice, then a welcome on the same connection** (major, from unit 20f: since then the app holds the player's move back after the notice; 4 of 4 green).
       - **The record kept of a table that left Home can be made to miss** (major): another room code running the same match, a day's wait, three other tables or a stale saved table, and a forged hand comes back amber instead of red.
       - **An honest table goes red after an app update** (minor, from unit 20f; 4 of 4): a record saved by the earlier build holds whole audits, which the new build compares with trimmed ones.

       Unit 20g closes these.
     - **Closed by unit 20g (2026-11-25).** All nine, at three roots:
       - **Moves written down before they are sent.** The app writes each move to a journal, kept by match, before it goes out, and a restored app takes the journal back. A move the server writes in the player's name after a restart or a Resume is red. So is a later turn held back since the phone sat down again, whoever the table then credits the move to.
       - **Another device.** A seat-taken notice, or a welcome saying another device held the seat, opens a stretch. In it, a move this phone did not send is amber and the match end is not verified, never green. The table also counts the seat's handovers between devices in every welcome.
       - **The deal.** A stand-in deal after a cut at the commit request is held to the moves the phone sent from the deal. Every connection the phone's share went out on counts as up before the deal.
       - **Answers in order.** Once the log plays a later move from a connection, every earlier legal move from that connection must already have been played or refused, on any turn. Refusals that arrive out of order excuse nothing. After an eviction notice the phone takes nothing more from that connection and the hand fails.
       - **Records kept by match.** The record of a table that left Home is kept by match for 30 days, up to 32 records, and red verdicts are kept for a year. A record saved by an earlier build is read the way this build files audits.

       Each item's own probe went to no green runs on six salts at Normal and Turbo. 6,148 outputs of every earlier attack set are the same or redder. The honest battery (1,018 rows) has no new red hand, no extra lost table and no drop loop. Its cost: 604 hands where a second device really played the seat go from green to amber, a cost FAIRNESS.md states.

       Unit 20g also adds a permanent adversary fuzzer (`packages/net/test/adversary`). It runs the real table and the real phone client on a simulated clock against a programmable malicious server, with a model of the app around the client and an oracle that knows what really happened. A 20 s sample runs in CI and lists every known open gap by seed; `npm run fuzz:fair -w @mjm/net` runs long soaks. On the same 6,000 mixed seeds, fuzz failures fell from 398 on `d6745d5` to 27.
     - **Still open after unit 20g's checks (2026-11-25).** A malicious recheck found five defects. A soak of 21,400 fuzz scenarios found nine more in the phone's checks and five in the fuzzer itself. I reproduced the recheck's five and five of the soak's, each with its control, on a salt no check used. Four come from unit 20g's own changes:
       - **The journal keeps 12 matches but the archive keeps 32** (major). With 12 other unfinished tables in between, moves written in the player's name while away are green with the match end verified (4 of 4). On `d6745d5` they were amber.
       - **An honest table goes red when the phone's storage refuses the archive write** but takes the small ones (minor; 4 of 4). The journal has already dropped moves that no stored record holds.
       - **An honest table goes red when a journal write takes 30 s or more** (minor; 4 of 8 at Normal with 45 s writes). The move is timed from when it was filed, not from when it went out.
       - **An honest table on a connection that slows toward it goes red when the player sends a second, different move** (major). One fuzz seed is red where `d6745d5` was amber. In a sweep at Turbo and Hyper, 4 of 192 honest slow-link tables were red, against 2 on `d6745d5`. The phone pins a late move on the wrong sent copy.

       Older, the same on `d6745d5`:
       - **A dropped win or claim laundered through an earlier pass** (major; 8 of 8 wins and 5 of 5 claims green). The server drops one of the player's passes. Later it drops a win, writes a pass in the player's name and cuts the connection. The phone matches the forged pass to the old one.
       - **A turn held behind a rejoin welcome at a hand's first turn** (major; green, match end verified). The rule against turns held after a welcome starts at the second turn. Not answering the join's ping also gets round the rule (minor).
       - **A stand-in at the first hand of a match** (major): amber with the match end verified, where hand 1 is red.
       - **Three more majors, each amber with the match end verified:** holds are judged only while their connection lives; a table move off the rule followed by a Resume; and a phone with no record that joins a stood-in hand.
       - **Minors:**
         - evidence that reaches the phone in the 0.4 s before it leaves the table screen is lost;
         - three honest reds, in rare cases:
           - server restarts that push the deal past the attempt cap;
           - two restarts in one hand;
           - another device opening the seat right after a commit request;
         - a view whose melds are not objects gets in, and the table screen throws;
         - a match record is lost after "table gone" in two event combinations.

       Unit 20h closes the four from unit 20g, the laundered pass (it shares a root with the slow-link red), the first-turn and first-hand gaps, the restart reds, the save window and the meld check. The rest go to a later fairness round; the fuzzer's CI sample lists each by seed.
     - **Closed by unit 20h (2026-11-26).** All four from unit 20g, and the older gaps it took on:
       - **The laundered pass and the slow-link red**: one rule for which sent copy a played move is. The first unanswered copy of exactly that move on the link the seat held then, in order; never one the table had already taken up. The checker attacked 1,023 hands in every variant: none green. On a fresh salt, 0 of 33 attacked hands were green, against 23 of 33 on `d5e6158`.
       - **The journal keeps a list for every match the archive keeps**, and a missing list vouches for nothing (red 4 of 4; green with the end verified before).
       - **The archive is written before the saved table gives a record up**, so a failed archive write no longer turns an honest hand red (0 of 4; 4 of 4 before).
       - **A move is timed from when it went out**, not from when the journal took it (45 s writes: no red hand; 4 before).
       - **A turn held behind a rejoin welcome** is caught at the hand's first turn and when the join's ping goes unanswered (red 3 of 4; green 4 of 4 before). A hold of under 17 s after the welcome stays a stated limit.
       - **The first hand of a match** is held to the stand-in ledger (nine cases, amber with the end verified before, now red).
       - **One or two honest server restarts** are amber, never red (81 honest reds before at two restarts).
       - **Each meld, tile and hand size is checked on arrival**, so a malformed view can no longer crash the table screen.
       - **The waiting save is written** when the table screen goes or the app goes to the background.
       - **A match's record is kept** after "table gone".
       - **The fuzzer** now models the app's writes, holds after a welcome and direct chains, and its oracle is narrower.

       The checker's honest sweeps (slow and lossy links, rejoins, first-hand stand-ins, restarts) showed no new red. Its 38-row honest battery sample showed, against `d5e6158`, no new red, lost table or drop; 12 hands went from green to amber. Across 19,400 soak scenarios, against `d5e6158`, no honest scenario was redder and no hand a cheat touched was greener.
     - **What its checks found, and what I did with it (2026-11-26).** Four defects, none from unit 20h's own changes:
       - **Fixed: a slow journal turned an honest hand red** (major; 76 of 225 sweep runs). A move written to the journal after its hand had ended went out, and the honest table played it in the next hand. Such a move is now not sent. Its own sweeps now show no red in 225 slow-journal runs (76 before) or 660 app-write runs (33 before).
       - **Now amber: a pass the server kept back and played at a later claim window, before the player acts** (major, older; green in 125 of 125 attacked hands). The server keeps a second tap, or a pass it dropped, answers no pings after it, and writes it in at a later window where the player could have claimed or won. Such a pass is now amber. In the checker's own probe, 0 of 396 attacked hands are green, against 165 of 371 on unit 20h's code. The rule is narrow on purpose. Applying it to every move made at an earlier decision added 49 honest ambers in 514 sweep hands; applying it only to a pass where the seat could claim or win added none.
       - **Stated as limits (minor; never red, amber on return)**: a record taken back from the archive is lost if the saved-table write then fails, and two accounts at the same match on one device keep one record.
     - **What is left (this was the last fairness round).** Each item below is a stated limit in `docs/FAIRNESS.md`, or an open seed the fuzzer's CI sample runs as an expected failure:
       - holds under 17 s after a rejoin welcome with the pings withheld;
       - a table move dropped with its connection and played over by the table (amber);
       - the N1 family of holds (amber where red is due);
       - the seat opened on another device right after a commit request (honest red, seed 5247);
       - a move forged while the same move waits for a very slow journal write (green, seed 57);
       - the archive's million-character bound.
2. **Backdated first frames, then a delay: up to 74.5 s late and still green** (fairness, major). `docs/FAIRNESS.md` states this residual, but as "25 to 30 seconds". The challenger had the table play 17 of 17 of a victim's moves in a green hand, with the Fair play count at 0.
   - Closed by unit 20: each turn is measured against the table's answers to a ping a second; the bound is half the turn clock (2 s at Hyper). With the app's ping going out right behind its join, as it does, the probe's backdated frame is the answer to that ping, and every hand is amber with every turn counted. If the server backdates the deal itself instead and delays everything after it, pings included, the count still counts every turn (it measures turns against the answers to pings alone), and the hand is amber whenever the table plays over a move the player made with time on the screen's clock. What stays out of sight is a server whose whole clock runs behind from the first frame, or one that sends a single answer to a ping at once with its stamp moved back and everything after it late: to the phone that is a fast connection to a clock that is behind (a stated limit in FAIRNESS.md). The screen's clock counts that same clock, so such a server gains only the moves made in the last 1.5 s.
3. **At Turbo and Hyper, a 15 s delay from the start lets the table play every turn while the hand stays green** (fairness, major; both skeptics confirmed it). This is inside the stated 17 s bound, and FAIRNESS.md gives its cost per speed. At a 4 s turn, though, it means the player never moves.
   - Closed by unit 20: each turn is measured against the table's answers to a ping a second; the bound is half the turn clock (2 s at Hyper).
4. **In small portrait at Extra-large tiles, the opponents' discards shrink into a short scroll window** (UX, major; four skeptics confirmed it).
   - **The sizes.** The window is 101 px tall at 375x667, and 44 to 57 px at 320x568 in zh-TW. None of its 18 to 32 tiles is fully visible, and the side seats' name tags are cut.
   - **The cause.** Unit 18 pinned the coach above my pond, and the pinned coach, my pond and the 60 px action strip take their height first (`Felt.tsx` 303-340, `layout.ts` 108). The only safeguard shrinks the hand just enough to keep one coach line.
   - **After unit 20 (2026-11-20).**
     - **The felt.** The portrait felt now fits its box with nothing scrolling. Older discards sit behind a "+N" chip. A tap on any opponent's seat opens a sheet with every seat's whole pond in play order: a named dialog, with the page behind it inert. At 360x640 with Extra-large tiles the felt shows 65% of the opponents' discards (57% before), and every hidden one is a tap away.
     - **Tile size.** On a 320 pt phone the hand starts at the size the felt can keep, and the app says so. Before, it shrank silently from the second turn.
     - **The checkers' other findings, fixed:**
       - the Win button stays whole in the 568x320 dock;
       - Pass shows beside the 吃 choices;
       - the across seat's melds stay on screen;
       - status lines wrap instead of cutting off the tile;
       - Home's links no longer take taps meant for the buttons above them;
       - the audit pill on the web is 44 px.
     - **Still open:**
       - on the web, the across seat's button is 37 to 40 px tall until that seat has discarded;
       - at 568x320, a claim with three chow options scrolls sideways in the 240 px dock (rare).

       None of this has been checked on a device.

Seventh-pass defects the skeptics confirmed fixed, or partly fixed:
- **Fixed:** the crawled hold of 44 s (two skeptics).
- **Fixed:** the coach vanishing in small landscape (two skeptics). 28 of 28 own turns showed advice on the seventh pass's own probe, and 28 of 28 more on five other sizes.
- **Partly fixed:** the held-frame proof and a welcome without `clockMs`. Every bad `clockMs` is now ignored, but the re-stamped hold (item 1) remains.
- **Partly fixed:** "fewest neighbours". It is now right on 43 to 48% of dailies and 33 to 37% of hard puzzles (it was 62% and 56%). Easy-day dailies (54%) and medium drills (71 to 73%) were not touched.

New minor findings, each reported by one side (the next unit reproduces each before fixing it):
- **Rules.** Three mutations of how game.ts detects 地胡 and 人胡 survive every rules test: there are no tests that a later draw, a chi, or a win on a non-dealer's discard voids them. An independent self-play checker catches the first.
- **Bots.** Following 嚦咕嚦咕 is worth nothing measurable, and it costs Beginner points.
- **Learning:**
  - the coach and the daily disagree on 9 of 365 days;
  - hard and daily puzzles are filtered so the obvious tile is wrong, so "avoid the obvious tile" answers 52% of hard puzzles;
  - a daily-only script that waits 6 s ranks unflagged.
- **Fairness.** Lateness is judged only while the app runs its link watch: in a harness without the watch, a 40 s hold released with its original stamps stays green.
- **Multiplayer:**
  - strangers behind one carrier IPv4 address make the whole table unrated, the honest third player included;
  - same-address pairs are kept apart for good, not for the rest of the day.
- **Production.** The restore check accepts a bot seat relabelled as human, and a hand record that never happened.
- **Engineering:**
  - three mutations in the new TRANSFER and restore code survive the server suite;
  - the workspace guard misses paths built from `process.cwd()`, template literals or absolute strings.
- **Monetisation:**
  - a TRANSFER delivered before its purchase event leaves the plan on the old account;
  - the 400-day rule refuses store-granted extensions of yearly plans, and Restore cannot repair it.
- **UX:**
  - at 568x320 with Extra-large tiles, the Discard and claim buttons cover the across seat's pond;
  - in portrait the pinned coach overlaps my pond by 5 px, and in landscape a raised selected tile runs into the coach bar;
  - the end-of-hand result sheet is not a modal: it has no dialog role, the table behind it is not inert, and Tab walks through the hand before reaching Next hand;
  - when the coach recommends passing on a claim, the bar never says Pass;
  - on the web, many Home and Settings controls are under 44 px.

  Unit 20 fixed these five UX findings (see item 4).

  **Fixed since this pass by unit 21a (2026-11-27), not rescored.** The rules, bots and learning findings above, and the app findings of the showcase screenshot review:
  - **Rules.** New tests play games through to the voided 地胡 and 人胡 cases (a later draw, a chi, a win on a non-dealer's discard). Each of the three surviving mutations now fails its own test. Three other mutants still survive; the engineer argues that two of them cannot occur in real play.
  - **Bots.** Beginner follows 嚦咕嚦咕 only when it is more than three steps nearer. On 4,000 paired hands no tier is behind (Beginner +0.04 a hand, se 0.05). The bot gate is unchanged.
  - **The coach and the puzzles agree.** The coach names what it trades the improving tiles for. It never gives an efficiency reason for a tile the puzzle rejects: 0 of 19,603 real decisions did.
  - **Discard puzzles.** The answer is placed at a depth the seed draws among the tiles that rules of thumb throw. In the checker's battery of 101 rules, none is over a bar (the strongest gets 41% of hard puzzles). The "spare tile" rule it found first is right on 27% of hard puzzles and 15 to 28% of dailies on my fresh seeds (about 50% before the repair).
  - **Hard value puzzles still fall to a short rule.** The rule the item named now gets 51 to 56% (was 94 to 98%). But "chase the pattern when it is worth about twice the 台" now gets 299 of 300 on each of my two fresh sets (84 to 87% before). The repair showed that the current hand builds cannot keep both rules down at once. Closing this needs new builds, so it is open.
  - **The app's Chinese and its look.** The review's wording is in: 覆盤, 四圈, 順子或刻子, 會員 and 會長, 去上課, 打哪張？, and full-width ！. None of the replaced words is left in the app, the engine or the zh-TW listing. Display text in Chinese uses a heavy system face. Scoring terms, tile names and numbers stay whole across line breaks. Both win-ribbon stars sit on the title's line. The claim-button glosses are readable: at least 5:1 on every button, where some were as low as 1.3:1. `docs/screenshots` holds 44 re-rendered images, the Google Play 9:16 frames included.
  - **Still open from this list:** the daily-only script that waits 6 s, the fairness harness note, and the multiplayer, production, engineering and monetisation minors (unit 21b). A native Taiwanese reader should give the new Chinese lines a final read (owner).

  **Fixed since this pass by unit 21b (2026-11-27 to 2026-12-02), not rescored.** The rest of the list:
  - **Learning.** The daily-only script that waits 6 s, and a paced Rush script that stops at 34 or 35, now wait for an admin. A Rush run that solves more than 27 is held: none of the runs of the server tests' simulated honest players does (100,000 runs each; the best solves 27).
  - **Fairness.** `docs/FAIRNESS.md` says that lateness is judged by the app's link watch, which the app always runs while it holds a seat.
  - **Multiplayer.** Only the linked pair at a quick-match table is left unrated; the third player is rated. A same-address pair is kept apart for the rest of that UTC day only, and its row is then trimmed.
  - **Production.** A restore is refused when a bot seat is called a player's, or when it holds a hand record that never happened.
  - **Engineering:**
    - each of the three surviving TRANSFER and restore mutations now fails a test;
    - the workspace guard sees paths built from `process.cwd()`, templates, `+` and absolute strings;
    - `client.ts` and `puzzles.ts` are split by concern, each of their files under 1,200 lines. Checked against the code before the splits: the same exports, 5,245 puzzles byte for byte, the same verdict on 4,000 fuzzer scenarios, the bot gate unchanged;
    - no app test reads the app's source code (25 of 94 did). The wiring checks are render tests, each shown to fail on a mutation of what it covers (173 mutations, all caught). The rules over all source (accessibility, the app's Text, tile names, translation keys, and which screens may open a game-server session) are lint rules, which also read 13 key uses the old scans skipped.
  - **Monetisation.** A TRANSFER delivered before its purchase event now sends the purchase to the new account. A store's own extension of a plan is honoured up to one period plus 400 days ahead, and a Restore applies an extension the webhook missed.
  - **Also fixed:** a refunded diamond pack whose diamonds were spent takes back looks, newest first; the free hand review is counted on the server, so clearing the app's storage no longer gives a second one.
  - **Found while checking:** a fuzzer soak of seeds 100001 to 102000 in both modes failed ten scenarios, each a case of a gap already listed as open (`packages/net/test/adversary/ci.ts`), so nothing new: five of N1w; one each like the open seeds 468 (N1), 6534 (R1), 5285 and 6014 (seeds 101319, 101087, 100134 and 100246; the last two have no class name yet); and one honest table shown red like seed 5247 (seed 101746: the seat opened on another device 1 ms after the commit request). `host.ts` is 1,236 lines, which the splits did not touch. At the table, the result sheet's own note on an unverified match end is never reached: once the match is over the match-over card, which says the same, takes the sheet's place.
  - **Still open:** the hard value puzzles' short rule (unit 21a), and the owner items below.

Owner-blocked, as before:
- deployment;
- native builds (android-play has never run, and the ios-testflight runs of 1 Nov failed);
- store products and a sandbox purchase;
- counsel, trademark and licence;
- commissioned audio and the Taiwanese voice;
- recorded hands from a shipped Taiwanese app;
- a native zh-TW review;
- devices and players.


---

# Seventh pass (2026-11-17, evening), kept for its detail

This re-scores the product on the same ten dimensions, weights and rubric as the assessments of 2026-11-04 (3.7/10), 2026-11-06 (5.4/10), 2026-11-13 (6.2/10), 2026-11-16 (6.5/10) and the fifth and sixth passes earlier today (6.6/10 and 6.7/10). Code assessed: commit `c6e11f1`, 572 commits, about 99,600 lines of TypeScript, 2,670 passing tests (engine 373, net 288, server 928 on Postgres, app 856, render 225), every gate green locally and on GitHub CI (run 108).

**Method.** Stronger than the third to sixth passes:
- **Assessors.** The same four group assessors as passes 3 to 6, so their scores compare like for like with those passes.
- **Challengers.** Beside each assessor, a blind challenger scored the same dimensions on its own ports, databases and scratch folders, aiming at the claims most likely to move a score. Neither saw the other's report. Both read the same evidence and the earlier passes, the sixth pass's scores included, so they were not blind to those.
- **Skeptics.** Each new serious defect either side reported went to two skeptics, each told to refute it: one tried to reproduce it, the other read the code.
- **Judges and regression checks, none needed.** A dimension where the two scores differed by half a point or more would have gone to a judge; the largest gap was 0.2 (UX). A sixth-pass serious defect called fixed would have gone to a regression skeptic, but none was judged more than partly fixed.
- **Final scores.** Each dimension's final score is the mean of the two.
- **Size.** 20 agents, about 2.5 million tokens, 73 minutes.
- **My own checks.** I re-ran the probes of every serious defect that survived and of the one the skeptics split on, and read the code of each. I also re-ran the dependency audit (see "What this pass found").

## Scorecard (seventh pass)

| Dimension (weight) | 4 Nov | 6 Nov | 13 Nov | 16 Nov | 17 Nov am | 17 Nov pm | **17 Nov eve**: assessor / challenger → final | Why, in one line | Top gap |
|---|---|---|---|---|---|---|---|---|---|
| Rules fidelity and engine (12%) | 5.8 | 6.9 | 7.5 | 7.7 | 7.7 | 7.7 | 7.8 / 7.8 → **7.8** | The scoring oracle imports nothing from the engine and failed every mutant tried (the team's 6, the challenger's 3). On fresh seeds an independent scorer agreed on 40,000 of 40,000 hands for each side, 1,500 self-play hands passed and 30,000 嚦咕嚦咕 hands matched; three hands scored by hand matched both the engine and the oracle. All of it follows the team's own reading of RULES.md: nothing is checked against a shipped Taiwanese product, and 七對子, 十三么 and the kong-timing choice are not options. | Recorded hands from a shipped Taiwanese product (owner); the variants as options |
| Fairness, anti-rigging (10%) | 3.0 | 4.7 | 6.2 | 6.6 | 7.0 | 7.1 | 7.0 / 6.9 → **7.0** | The sixth pass's attack is closed: a welcome without `clockMs` now fails a 40 s hold 8 of 8, a silent link is dropped and `clockMs=10000` is ignored. Every earlier attack still fails, and 6,000 hostile frames threw nothing. But a server that keeps the link alive with clock frames and pongs whose stamps crawl forward 1 ms at a time can hold a turn frame for 44 s of a 45 s turn with the hand green (6 of 6; I reproduced it). FAIRNESS.md's "the server cannot lengthen these 13 seconds" is therefore false. | Tie the server's stamps to the time the phone sees pass: a frame stamped far behind it must not count as hearing from the table |
| Online multiplayer, clubs (14%) | 3.5 | 5.3 | 6.3 | 6.7 | 6.9 | 7.0 | 7.1 / 7.1 → **7.1** | Over real sockets on Postgres, a restart restored a live table in 37 to 42 ms with both players back in 49 to 57 ms and both audits ok. A restart with the cap lowered restored every live table. A pair behind one IPv4 address is kept apart after three shared tables, across a restart, and linked seats no longer move each other's rating. A linked second account can still feed the first against a stranger (+8 to +20 a match), the hourly join buckets live in memory, and nothing is deployed. | Deploy and play on phones (owner); leave a table with a linked pair unrated against its strangers |
| Visual design, UX, feel (14%) | 5.0 | 6.0 | 6.6 | 6.9 | 7.0 | 7.1 | 7.2 / 7.0 → **7.1** | The coach's advice now stays in view at Extra-large text, the Shop preview is one labelled modal with a focus trap, and wrong puzzle answers are explained in both languages. With Large or Extra-large tiles at 667x375, though, the coach bubble vanishes on most of the player's own turns while its button still shows it as on (both skeptics confirmed it, and so does the code). 11 of 16 sound cues are placeholders, the Taiwanese voice has no files, and nothing has run on a phone. | Commissioned audio and a device run (owner); a coach that never vanishes |
| Learning, single-player (8%) | 3.5 | 5.3 | 5.9 | 6.1 | 6.3 | 6.4 | 6.5 / 6.5 → **6.5** | The isolated-tile rule now answers 114 of 365 dailies (the lone honour answered 303). 965 explanations each name a true decision, and 0 of 900 value and 0 of 900 defence puzzles disagree with exact recounts. A slightly broader rule, "throw the tile with the fewest neighbours", still answers 227 of 365 dailies and 169 of 300 hard puzzles (random guessing gets about 65 and 42). A Rush script that slows on hard puzzles and stops at the 35 ceiling ranks unflagged with about twice an honest score. | Puzzles no simple rule answers well beyond chance; Rush checks calibrated on real players (owner) |
| Monetisation, compliance, legal (10%) | 2.5 | 5.2 | 6.3 | 6.4 | 6.5 | 6.6 | 6.7 / 6.6 → **6.7** | The store-check script passed 7 of 7 for both sides. On memory and Postgres, concurrent deliveries credit once, concurrent spends never overspend, a purchase racing its refund nets to zero, and the webhook refuses every bad secret. No purchase has gone through a real store, and the legal texts carry [Company name] placeholders. | Store products and a sandbox run with `npm run store-check`; counsel (owner) |
| Production, backend, platform (12%) | 2.3 | 5.0 | 6.0 | 6.1 | 6.2 | 6.3 | 6.4 / 6.4 → **6.4** | All three server defects of the sixth pass are fixed on the production bundle. SIGTERM on a hung database exits 1, every live snapshot is restored whatever the cap (198 of 200; 200 of 200), and CI boots the image on Postgres and plays a hand; 200 tables held p95 0.42 to 0.46 ms. Nothing is deployed: android-play has never run, and the only runs of ios-testflight (1 Nov) failed. | First deploy and builds (owner) |
| Engineering quality (8%) | 5.0 | 6.3 | 6.9 | 7.0 | 7.2 | 7.3 | 7.4 / 7.4 → **7.4** | All 13 source mutations the two sides made were caught. The frame fuzzer escaped 0 of 6,000 frames (1 before), the API fuzzer gave 0 server errors on memory and Postgres, and `pg.ts` is split into modules of at most 436 lines. `puzzles.ts` grew to 1,951 lines and `client.ts` to 2,029, 25 of 92 app test files still read `.tsx` source, and npm audit now reports 20 high advisories where the docs say none. | Split `puzzles.ts` and `client.ts`; replace the last source-text tests; patch the advisory |
| Bot strength (6%) | 3.5 | 4.5 | 4.7 | 4.8 | 4.8 | 4.8 | 4.8 / 4.8 → **4.8** | 0 illegal moves in about 695,000 decisions. Far from ready, Pro deals in 2.0 to 2.1% against Club's 3.9 to 4.4%, as its description says. On fresh seeds Pro is not shown stronger than Club (+4.28 a hand, se 6.01, over 1,000 hands; +0.45, se 3.13, over 4,000). Once it is itself ready it deals in as often as Club, and its strength code has not changed since the fifth pass. | A Pro that beats Club at 95% on held-out seeds |
| Market position (6%) | 2.3 | 3.4 | 4.2 | 4.3 | 4.4 | 4.4 | 4.5 / 4.4 → **4.5** | Close to listing-ready on the product side: one name throughout, both listings fit every field, and a first discard takes 5 taps in Chinese. 麻將狂熱 is now set under the icon for zh-Hant phones (checked by Expo's own resolver, but never built). Nothing has shipped: 47 of 47 owner items are open, there is no recorded voice, and a Simplified-Chinese phone gets English. | Trademark, licence, deployment, builds (owner) |

**Overall weighted score: 6.7 / 10.**
- **Final (mean per dimension): 6.72**, unweighted mean 6.5.
- **Assessors alone: 6.75**, comparable with the earlier passes (was 6.67, 6.60, 6.45, 6.2, 5.4 and 3.7).
- **Challengers alone: 6.69.**
- **Agreement.** The challengers came within 0.1 of the assessors overall and within 0.2 on every dimension. They had read the sixth pass's scores, though, so their agreement is not an unanchored second reading. Like for like with the first two passes, the score is probably between 6.5 and 6.7.

## What this pass found (seventh pass)

Serious defects that survived the skeptics, each re-checked by me:
1. **A server that forges crawling stamps can hold a turn frame for 44 s of a 45 s turn and leave the hand green** (fairness, major; both skeptics confirmed it).
   - **The attack.** While it holds the victim's turn state, the server sends pongs and clock frames whose stamps move on 1 ms at a time, with the clock frames' turn number rewritten to the last turn the phone was shown.
   - **Why the watch misses it.** Each such frame moves the link's clock on, so the phone counts it as hearing from the table (`noteOrder` in `packages/net/src/client.ts`) and the silent-link watch never fires. On release the held frame keeps its true stamp. That stamp is within the 1 s order slack of the crawled ones, so the frame is not seen as held, and the table then times the seat out on schedule. Nothing compares how far the stamps moved with the time the phone saw pass.
   - **My check.** I re-ran the assessor's probes: a 40 s and a 44 s hold each stayed green 2 of 2, and the same hold with honest stamps failed `heldFrame` 2 of 2.
   - **Docs.** The sentence in `docs/FAIRNESS.md` that the server cannot lengthen the 13 s limit is false until this is fixed.
   - **Correction, later the same evening: the defect is real and wider than reported.** The assessor's probe mostly measured something else. In most of its runs the bots moved inside the victim's own move, before the probe armed its hold. So the phone had already been shown its turn, and the frame actually held was the one that moves the turn into the time bank. A probe that arms the hold before the victim's move (written by unit 17's first designer, re-run by me) shows the defect on this code:
     - a turn held 25, 40 or 44 s with crawled stamps stays green;
     - so does a server that simply delays every stamped frame by 10, 20 or 30 s from the start of the match (stamps honest, order kept), which costs the player that much of every turn;
     - so does a delay ramped up to 40 s after the deal.

     The root cause: the phone takes a frame's stamp as the start of the seat's clock however late the frame arrives, and a delay present from the first frame of the match never looks late.
2. **With Large or Extra-large tiles in small landscape, the coach bubble vanishes on most of the player's own turns while the coach button still shows it as on** (UX, major; both skeptics confirmed it; it also happens at Normal tiles on some turns).
   - **Why it happens.** When the ponds take the centre column, `coachBudget` returns no line (`apps/mobile/src/components/table/layout.ts`) and `CoachPanel` renders nothing (`CoachPanel.tsx`), while the HUD's cap button stays selected (`TableHud.tsx`).
   - **Why no gate caught it.** A unit test asserts the hiding as intended, and the screens check looks only at bubbles that are shown.

Rated major by its finder, minor by all four skeptics:

3. **"Throw the tile with the fewest neighbours" answers 227 of 365 dailies and 169 of 300 hard discard puzzles**; random guessing gets about 65 and 42.
   - **Cause.** The generator redraws only hands that the narrower isolated-tile rule answers. I re-ran the count and got the same figures.
   - **Why minor.** The rule is a rough tile-efficiency count, which is the skill the puzzles teach, and every answer is still judged exactly. The claim that these puzzles need comparing shapes is overstated, though.

Refuted: the challenger's two other fairness attacks.
- **Re-stamping the held frames on release**, with pongs answered or stale clock frames. Once the hold really starts before the turn, this is caught as an early table move. The challenger's probe started its hold after the turn state had already arrived. I re-ran the skeptic's corrected probe, and every case failed with `playedEarly`.
- **Hiding every claim chance for a hand** was the same probe mistake: the victim had been shown each chance.

Major but not new (the sixth pass's, partly fixed): a Rush script that slows on hard puzzles and stops at the 35 ceiling ranks unflagged with about twice an honest score (35 against 17). The challenger's variant ranked in 200 of 200 runs. The thresholds were set without real players, and the limit is stated in `docs/API.md`.

New minor findings, each reported by one side (the next unit reproduces each before fixing it):
- **Dependency advisories.** `npm audit --omit=dev` now reports 20 high advisories and 9 moderate (I ran it). The high ones are one new picomatch ReDoS advisory (GHSA-fc5q-39xc-vjpf), reached through Metro, Jest's workers, the Expo CLI and React Native's codegen, all of it build tooling. `docs/ARCHITECTURE.md` still says 12 moderate and none high.
- **Rating feeding.** A linked second account can still feed the first against a stranger at a shared table. The pair does not move each other, but each moves against the stranger (+8 to +20 a match, at most three such tables a day per pair).
- **Scoring oracle.** It checks how win situations score, not how the game detects them: the flags are handed in. Self-play produced only one 搶槓 and two 槓上開花 in 1,500 hands.
- **Flower as the last tile.** A flower drawn as the last live tile ends the hand with no replacement, and RULES.md does not say so.
- **Pro's description.** It says Pro scores a little more than Club overall. Neither fresh run supports that at 95%, though the team's own 35,000 hands do.
- **Puzzle explanations.** Each is built from one accepted answer, so it can contradict a different accepted answer the player chose. About half of the break-a-pair and isolated-tile puzzles accept such a second answer.
- **English puzzle texts** say "1 Characters" and leave 搭子 untranslated.
- **Shop preview on the web.** Focus lands on the hidden scrim on every third Tab, and the buttons behind the dialog stay exposed to screen readers that ignore `aria-modal`.
- **Coach at Extra-large tiles.** At 667x375 the advice box is 15 px tall for 45 px of advice, so the advice is cut mid-list with no sign that it scrolls.
- **Restore.** It accepts a snapshot whose game or rules are garbage as a live table.
- **Store edge cases.** A purchase price of 10^10 or more makes the webhook throw on Postgres (`numeric(14,4)`). A subscription refund or renewal that names the old account after a `TRANSFER` reaches that account, not the one the plan moved to.
- **CI.** The docker job writes the container log on failure but never uploads it. One Web preview run failed on a transient `npm ci` with no retry.
- **Server tests.** Three server test files read files outside `apps/signal`, so the server suite cannot run on its own workspace.
- **Web title.** The page title stays "Mahjong Mania" in zh-TW.
- **Quick match.** A requeue after leaving a quick-match table waits about 9 s; the challenger's probe was refused as still seated.

Checked and not a defect: a same-address pair, once kept apart, stays apart for good. That is what `docs/API.md` says it does; the challenger read it as lasting only for the day.

Bots: Pro was +4.28 a hand over Club on the assessor's 1,000 fresh paired hands (se 6.01) and +0.45 on the challenger's 4,000 (se 3.13). The team's 35,000 hands gave +3.3 (se 1.0). Pro is not shown stronger on fresh seeds.

Owner-blocked, as before:
- deployment;
- native builds (android-play has never run, and the ios-testflight runs of 1 Nov failed);
- store products and a sandbox purchase;
- counsel, trademark and licence;
- commissioned audio and the Taiwanese voice;
- recorded hands from a shipped Taiwanese app;
- a native zh-TW review;
- devices and players.

## Fixed since this pass (2026-11-18), not rescored

Fairness item 1, the stamp hold, is fixed by units 17 and 17b (commits `20b6bd1` to `f7a90d6`). An independent code review of unit 17 found three ways around its first version; unit 17b closed them and two verifiers then attacked and re-measured the result.
- **What changed.**
  - The server's tables run on a steady clock.
  - The phone measures every frame against the least delay it has seen between the server's stamps and its own clock. It keeps one such figure per run of the server's clock, of the app and of the phone's clock, and allows at most half a second for drift.
  - The silent-link watch measures against the least delay of the last 20 s. A turn shown more than 17 s late on a connection the watch was measuring fails the hand; anywhere else it is amber.
  - The phone's own moves and its share of the deal act as fixed points, each counted for no more than the round trip it measured. A turn state without its stamp fails the hand.
- **The attacks, re-run by me on `f7a90d6`.** Every hand with a turn more than about 22 s late is now amber or red under each of these:
  - the assessor's crawl at 25, 40 and 44 s;
  - a delay present from the first frame (10 to 30 s), or ramped up to 40 s;
  - a backdated deal stamp;
  - an unasked pong or clock frame on a new connection;
  - a share request replayed after the deal.
- **What it costs honest players.** Over about 35,000 hands in about 80 honest network, clock and app conditions there was no new red and no drop loop, and fewer tables were lost than before, because a reconnect now waits 10, 20, 40, then 60 s for a slow server. Stalls of 9 to 14 s turn some extra hands amber, as `docs/FAIRNESS.md` states.
- **Still open, all stated in `docs/FAIRNESS.md`.**
  - A server can show every turn up to 17 s late and stay green, or about 22 s when it delays everything from the start under honest stamps. At Turbo and Hyper that is more than the whole clock. The Fair play screen now counts such turns over the match.
  - A server that also sends its first frames at once, with stamps moved back by the delay, makes the delay look like a difference between the two clocks. In tests every turn 25 to 30 s late stayed green and the count read 0. Closing this needs a protocol change, for example states that echo the phone's latest ping, so the phone can measure each state's lateness against a round trip it timed itself. (Unit 20 closed this and the 17 s bound above without a wire change: the table's answers to a ping a second are the fixed points, and a turn more than half its clock late is amber; see the eighth pass, items 2 and 3.)
  - A state restored after an app restart is never failed red for being late, because damage in the phone's storage cannot be told from a hold. A hold followed by an app restart is therefore amber.
  - Two issues predate unit 17 and are unchanged by it. A phone clock running 2,000 ppm slow over a two-hour match fails about 4 hands in 10 red (`playedEarly`); 200 ppm, the real-world worst, stays green. At Hyper with 8 s added each way, one hand failed `moveIgnored`.

---

# Sixth pass (2026-11-17, afternoon), kept for its detail

This re-scores the product on the same ten dimensions, weights and rubric as the assessments of 2026-11-04 (3.7/10), 2026-11-06 (5.4/10), 2026-11-13 (6.2/10), 2026-11-16 (6.5/10) and the fifth pass this morning (6.6/10). Code assessed: commit `aa1c215`, 535 commits, about 96,600 lines of TypeScript, 2,585 passing tests (engine 350, net 276, server 902 on Postgres, app 857, render 200), every gate green locally and on GitHub CI.

**Method.** As in the third to fifth passes: four independent assessors, one per group of dimensions, who started from the evidence on disk (the full gate log, units 12 to 14's records, the fifth pass's probes) and ran their own checks (an independent scorer on 40,000 fresh hands, 1,500 self-play hands, fresh bot ladders, attacks on the clock frames and the question-only puzzles, real servers over real sockets on memory and Postgres, 200 live tables on the production bundle, source mutations in the new code, API and frame fuzzers, Playwright on the exported app). No blind challengers, so these are assessor scores, probably about 0.2 high compared like for like with the first two passes. I checked every new engineering finding in the code myself (listed under "What this pass found"). The earlier passes follow below.

## Scorecard (sixth pass)

| Dimension (weight) | 4 Nov | 6 Nov | 13 Nov | 16 Nov | 17 Nov am | **17 Nov pm** | Why, in one line | Top gap |
|---|---|---|---|---|---|---|---|---|
| Rules fidelity and engine (12%) | 5.8 | 6.9 | 7.5 | 7.7 | 7.7 | **7.7** | On fresh seeds an independent scorer agreed on 40,000 of 40,000 hands, 1,500 self-play hands passed every claim-window check, 30,000 random 嚦咕嚦咕 hands matched, the dealer-streak and cap cases settle correctly, and a damaged saved table resumes on its intact rules. Nothing is checked against 明星三缺一, and 七對子, 十三么 and the kong-timing choice are not options. | Recorded hands from a shipped Taiwanese product (owner); the variants as options |
| Fairness, anti-rigging (10%) | 3.0 | 4.7 | 6.2 | 6.6 | 7.0 | **7.1** | A missing bot strength is red on 20 of 20 hands, a held frame announced by clock frames is red on 8 of 8, every replayed attack still fails, and claims passed while the link was down are named. The held-frame proof and the silent-link watch depend on the server announcing its clock frames: without `clockMs`, 40 s of a 45 s turn can be held back and the hand stays green. | Make the clock frames compulsory, as the bot strength now is |
| Online multiplayer, clubs (14%) | 3.5 | 5.3 | 6.3 | 6.7 | 6.9 | **7.0** | Over real sockets a Postgres restart restored a live table in 42 ms with both players back in 54 ms and both audits ok; rated matching, persisted pair counts and the club members rule are in, with tests. Nothing is deployed, the hourly join buckets are in memory, and the rating can be farmed with a second account behind one home address. | Deploy and play on phones (owner); keep one address from moving its own rating |
| Visual design, UX, feel (14%) | 5.0 | 6.0 | 6.6 | 6.9 | 7.0 | **7.1** | The Shop's try-on preview works for every kind of look as a proper modal (focus in, Escape closes, focus back to the card). 11 of 16 sound cues are placeholders, the Taiwanese voice has no files, nothing has run on a phone, and at Extra-large text in small landscape the coach's advice is hidden. | Commissioned audio and a device run (owner) |
| Learning, single-player (8%) | 3.5 | 5.3 | 5.9 | 6.1 | 6.3 | **6.4** | Ranked Rush and the daily are served as questions, each answer stamped by the server; the fifth pass's paced script is flagged while an honest pace ranks; 0 of 900 value and 0 of 900 defence puzzles disagree with exact recounts. "Throw an isolated honour if you have one" answers 303 of the next 365 daily puzzles, and a script with jitter and two deliberate mistakes passes every per-answer check. | Daily and discard puzzles a one-line rule cannot solve |
| Monetisation, compliance, legal (10%) | 2.5 | 5.2 | 6.3 | 6.4 | 6.5 | **6.6** | The store-check script passed 7 of 7 steps against the assessor's own server; four new refund and delivery orders held on memory and Postgres; the Rush meter counts the same UTC day in app and server. No purchase has gone through a real store, and the legal texts carry [Company name] placeholders. | Store products and a sandbox run with `npm run store-check`; counsel (owner) |
| Production, backend, platform (12%) | 2.3 | 5.0 | 6.0 | 6.1 | 6.2 | **6.3** | The production bundle on Postgres held 200 live tables for 45 s at p95 0.47 ms and 171 MB, refused every unsafe boot, restored live tables after a SIGKILL and answered 503 within 2 s on a hung database; a skipped deploy marks the commit. Nothing is deployed, and the Android and iOS release workflows have never run a real job. | First deploy and builds (owner) |
| Engineering quality (8%) | 5.0 | 6.3 | 6.9 | 7.0 | 7.2 | **7.3** | All 6 source mutations the assessor made in the new code were caught, API and frame fuzzers gave 0 server errors in 21,600 requests, and 2,585 tests pass with .tsx coverage at 78% under floors. 29 of 92 app test files still read source text, the net client is still 2,012 lines, and CI went red once more on a timing flake. | Replace the remaining source-text tests |
| Bot strength (6%) | 3.5 | 4.5 | 4.7 | 4.8 | 4.8 | **4.8** | 0 illegal moves in about 680,000 decisions, and the bot gate now fails any change that alters a reference hand. Pro is still not shown stronger than Club: the assessor's fresh 3,000 paired hands gave +4.75 a hand (se 3.42), and its in-play deal-in is 17.2% against 17.9%. | A Pro that beats Club at 95% on held-out seeds |
| Market position (6%) | 2.3 | 3.4 | 4.2 | 4.3 | 4.4 | **4.4** | Close to listing-ready on the product side: one name throughout, both listings fit every field, a first discard in 5 taps in Chinese, a try-on preview in the Shop. Nothing has shipped: 47 of 47 owner items are open, there is no recorded voice, and the phone's home screen would say "Mahjong Mania" under the icon on a zh-TW phone. | Trademark, licence, deployment, builds (owner) |

**Overall weighted score: 6.7 / 10** (6.67; was 6.6, 6.5, 6.2, 5.4 and 3.7). Unweighted mean: 6.5. Like for like with the first two passes, about 6.5.

## What this pass found (sixth pass)

New engineering defects, each confirmed in the code or by my own count:
1. **"Throw an isolated honour if you have one" answers 83% of daily puzzles.** I counted the next 365: 303 hands hold an isolated honour, and in every one of them throwing it is an accepted answer (`packages/engine/src/puzzles.ts`, the discard generator: answers within 10% of the best acceptance count as right, and an isolated honour always is). The daily teaches little.
2. **The clock frames are optional for the server.** A welcome without `clockMs` turns the silent-link watch off (`packages/net/src/client.ts`, `checkLink` returns "ok" when `clockMs` is null), so a held turn frame goes unseen; and the client accepts any `clockMs` up to 10 s (`clientclock.ts`, `MAX_CLOCK_FRAME_MS`), which stretches the documented 13 s limit to about 27 s.
3. **A paced script with jitter and two deliberate mistakes passes every per-answer check** and outscores an honest player about 3 to 1 in Rush (56 solved against 17). The thresholds were set without real players; the limit is stated in docs/API.md.
4. **The table rating can be farmed by a second account behind the same home IPv4 address**, which quick match may now seat at the same table when the queue is quiet (`apps/signal/src/tableRating.ts`, `matchmaking.ts`).
5. **The client throws on a frame whose body is the text "undefined"** (the assessor's frame fuzzer; `JSON.parse` in the link layer), where it should drop the frame.
6. **Live snapshots beyond the hosted-table cap are marked finished at boot** (`apps/signal/src/rooms.ts`), ending live matches for good if the cap is ever lowered; and **SIGTERM while the database hangs exits 0** after "snapshot not saved", so the platform sees a clean stop although moves were lost.

Smaller ones: the coach's advice hidden at Extra-large text in small landscape; the Shop preview exposes an unlabelled outer dialog and a second close button on the web; the phone's home-screen name is not localised; Pro's description quotes one sample's deal-in figures; the CI image is never booted against Postgres; `wallet.test.ts` does not cover the negative-balance spend guard; a purchase event with a negative price is recorded as given; the independent scorer does not yet cover win-situation items; 29 of 92 app test files still read source text.

Bots: Pro was +4.75 a hand over Club on the assessor's fresh 3,000 paired hands (se 3.42), pooled with the earlier fresh runs about +1 (se about 1.8): still not shown to be stronger.

Owner-blocked, as before: deployment, native builds (the Android and iOS release workflows have not run a real job), store products and a sandbox purchase, counsel, trademark and licence, commissioned audio and the Taiwanese voice, recorded hands from a shipped Taiwanese app, a native zh-TW review, devices and players.

---

# Fifth pass (2026-11-17, morning), kept for its detail

This re-scores the product on the same ten dimensions, weights and rubric as the assessments of 2026-11-04 (3.7/10), 2026-11-06 (5.4/10), 2026-11-13 (6.2/10) and 2026-11-16 (6.5/10). Code assessed: commit `75bbc7e`, 498 commits, about 91,000 lines of TypeScript, 2,424 passing tests (engine 342, net 258, server 848 on Postgres, app 837, render 139), every gate green locally and on GitHub CI.

**Method.** As in the third and fourth passes: four independent assessors, one per group of dimensions, who started from the evidence on disk (the full gate log, every fix unit's records, the fourth pass's probes) and ran their own checks (an independent scorer on 40,000 fresh hands, 1,500 self-play hands, fresh bot ladders, the fourth pass's attacks re-run and new ones, real servers over real sockets on memory and Postgres, the production bundle, source mutations, Playwright on the exported app). No blind challengers, so these are assessor scores; compared like for like with the first two passes they are probably about 0.2 high. I checked every new engineering finding in the code myself (listed under "What this pass found"). The fourth pass follows below, then the third pass for its detail.

## Scorecard (fifth pass)

| Dimension (weight) | 4 Nov | 6 Nov | 13 Nov | 16 Nov | **17 Nov** | Why, in one line | Top gap |
|---|---|---|---|---|---|---|---|
| Rules fidelity and engine (12%) | 5.8 | 6.9 | 7.5 | 7.7 | **7.7** | On fresh seeds an independent scorer agreed on 40,000 of 40,000 hands, 1,500 self-play hands passed every claim-window check and 30,000 random 嚦咕嚦咕 hands matched an independent checker. Nothing is checked against 明星三缺一; 七對子, 十三么 and the kong-timing choice are not options. | Recorded hands from a shipped Taiwanese product (owner); the variants as options |
| Fairness, anti-rigging (10%) | 3.0 | 4.7 | 6.2 | 6.6 | **7.0** | The fourth pass's top gap is closed: forced claims for an idle seat are red (18 of 20; the other 2 played the rule's own moves), bots that dodged the victim's win are red (6 of 6), the rest of a match played inside a drop is red with no verified match end (10 of 10), and a wall-clock step either way leaves an early move red. A server that leaves its bot strength out of the welcome frame turns all of that amber, and one that calls its bots human seats is not checked. | Make a missing bot strength red; say plainly that the server decides which seats are human |
| Online multiplayer, clubs (14%) | 3.5 | 5.3 | 6.3 | 6.7 | **6.9** | Over real sockets a Postgres restart restores a table in 65 ms with both audits ok, a second process is refused in 2.5 s, a dropped player keeps the turn, quick match keeps one address or device apart and seats four strangers in 1 ms, a closed club match leaves a record. Nothing is deployed, and matching is by arrival order with no rating. | Deploy and play on phones (owner); rated matchmaking |
| Visual design, UX, feel (14%) | 5.0 | 6.0 | 6.6 | 6.9 | **7.0** | All five UX defects of the fourth pass are fixed and measured: Extra-large tiles grow the landscape hand (45x63 at 844x390, 34x48 at 667x375), screen readers hear the wall and compass as sentences, exit and resume bring back the same 17 tiles. 11 of 16 sound cues are placeholders, the Taiwanese voice has no files, nothing has run on a phone. | Commissioned audio and a device run (owner) |
| Learning, single-player (8%) | 3.5 | 5.3 | 5.9 | 6.1 | **6.3** | The server enforces the free Rush (4 parallel starts: one 201, three 403), Rush no longer moves the rating, a naive script is recorded but not ranked, 0 of 900 value and 0 of 900 defence puzzles disagree with exact recounts. A script that waits (6 s on the daily, 89 Rush answers in 180 s with one deliberate mistake) still ranks first on both boards, unflagged. | Per-answer timing on the server; plausibility checks calibrated on real players |
| Monetisation, compliance, legal (10%) | 2.5 | 5.2 | 6.3 | 6.4 | **6.5** | The server's Rush meter holds under 8 concurrent starts on Postgres; every earlier store probe and four new refund and redelivery orders hold; the store-check script has its own negative tests. No purchase has gone through a real store, and the legal texts still carry [Company name] placeholders. | Store products and a sandbox run with `npm run store-check`; counsel (owner) |
| Production, backend, platform (12%) | 2.3 | 5.0 | 6.0 | 6.1 | **6.2** | GitHub CI is green on the last seven pushes; the production bundle on Postgres refuses every unsafe boot, survives a hung database and restores live tables after a SIGKILL mid-hand. Nothing is deployed, no build exists, and the release workflows have never run a real job. | First deploy and builds (owner); a skipped deploy that does not report success |
| Engineering quality (8%) | 5.0 | 6.3 | 6.9 | 7.0 | **7.2** | All 6 source mutations the assessor made were caught (4 on the server, 2 in render tests); 139 render tests measure the .tsx screens at 70% of lines with floors in CI. 29 of 91 app test files still read .tsx source text, and a flaky test turned CI red once after the fourth pass. | Replace the remaining source-text tests; render tests for the last screens |
| Bot strength (6%) | 3.5 | 4.5 | 4.7 | 4.8 | **4.8** | 0 illegal moves in about 474,000 decisions; at a 嚦咕嚦咕 table every tier now plays for it. Pro is not shown to be stronger than Club: the assessor's fresh 3,000 paired hands gave -3.6 a hand (se 3.6), and the bot gate passes a Pro with its defence switched off. | A clearly stronger Pro, on held-out hands an assessor can reproduce |
| Market position (6%) | 2.3 | 3.4 | 4.2 | 4.3 | **4.4** | The product side is close to listing-ready: one name throughout, 麻將狂熱 on a zh-TW Home, both listings fit every field and name the leaderboards, a first discard in 5 taps in Chinese. Nothing has shipped: 47 of 47 owner checklist items are open, and quick match on the exported web app cannot reach a server. | Trademark, licence, deployment, builds (owner) |

**Overall weighted score: 6.6 / 10** (6.60; was 6.5, 6.2, 5.4 and 3.7). Unweighted mean: 6.4. Like for like with the first two passes, about 6.4.

## What this pass found (fifth pass)

New engineering defects, each confirmed in the code:
1. **A paced script still tops the puzzle boards.** Rush answers reach the server in one batch at the end of the run (`apps/signal/src/puzzles.ts`, the finish route), so the server sees only the total time; the automation flag needs an average under 2 s an answer or a perfect run, and a script that answers every 2.02 s with one deliberate mistake slips under both.
2. **A server that leaves the bot strength out of its welcome frame gets amber instead of red** for every bot and timeout cheat (`packages/net/src/client.ts`, the `skillUnknown` caveat). It was meant for older hosts, but none was ever deployed.
3. **The bot gate passes a bot with its defence switched off.** 968 of 2,000 reference hands change, but the gate checks only the strength margin, which stays inside its tolerance (`packages/engine/scripts/simulate.ts`, `runGate`).
4. **The app counts the free Puzzle Rush by the phone's local day, the server by the UTC day** (`apps/mobile/src/monetisation/wallet.ts`, `localDayKey`), so in Taiwan the app offers a run from midnight that the server refuses until 08:00.
5. **Quick match never seats two accounts behind one IPv4 address together** (`apps/signal/src/matchmaking.ts`, `clash`), so strangers behind one mobile carrier's shared address can never meet at a table.
6. **Club standings count a match between two members and two bots** (`apps/signal/src/clubs.ts`), so two accounts can trade points.
7. **A deploy run that skipped because the Fly token is missing reports success** (`.github/workflows/deploy-signal.yml`).
8. **The consent question judges "under 18" by a different rule from the age gate** (`apps/mobile/src/legal/useAgeGate.ts`: current year minus birth year, where the gate uses the youngest age the birth year allows).

Smaller ones: CI's screenshot upload still uses an action that runs on Node 20; side-seat name tags take three lines in small landscape; the locked Pro chip is announced as disabled although it opens the Shop; a damaged saved rules object falls back to the defaults without a word; 8 of 37 discard quizzes are answered by the only isolated honour; the claim, defence and value puzzle views have no render tests; 12 moderate advisories remain in production dependencies; a refunded diamond pack leaves the looks it bought (the balance goes negative and blocks spending); the free hand-review allowance is counted only on the device (reviews are computed offline).

Pro: the team's figure is +3.3 a hand over Club on 35,000 paired hands (se 1.0); the assessors' own runs on fresh seeds gave +1.2 (5,000 hands, fourth pass) and -3.6 (3,000 hands, this pass), about -0.5 (se 2.1) pooled. Pro is described in the app as only a little stronger, which is the honest reading.

Owner-blocked, as before: deployment, native builds, store products and a sandbox purchase (now with `npm run store-check`), counsel, trademark and licence, commissioned audio and the Taiwanese voice, recorded hands from a shipped Taiwanese app, a native zh-TW review (including the new wording for 向聽), devices and players.

---

# Fourth pass (2026-11-16), kept for its detail

This re-scores the product on the same ten dimensions, weights and rubric as the assessments of 2026-11-04 (3.7/10), 2026-11-06 (5.4/10) and 2026-11-13 (6.2/10). Code assessed: commit `c9137a8`, 439 commits, about 84,800 lines of TypeScript, 2,214 passing tests (engine 314, net 224, server 812 on Postgres, app 829 logic and 35 render). The earlier documents are in git history (`docs/ASSESSMENT.md` at `4cc4f30`, `a0c4e7a` and `a698bc5`).

**Method.** As in the third pass: four independent assessors, one per group of dimensions, who started from the evidence on disk (the full gate log, every fix unit's before-and-after records, the earlier probes) and ran 59 checks of their own (independent scorers, self-play, new attacks on the audit, real servers over real sockets, the production bundle on Postgres, source mutations, Playwright on the exported app). No blind challengers, so these are assessor scores; compared like for like with the first two passes they are probably about 0.2 high. I checked the new engineering findings in the code myself (listed under "What this pass found"). Sections 4 onwards below are the third pass, kept for its detail; the scorecard here supersedes its scores.

## Scorecard (fourth pass)

| Dimension (weight) | 4 Nov | 6 Nov | 13 Nov | **16 Nov** | Why, in one line | Top gap |
|---|---|---|---|---|---|---|
| Rules fidelity and engine (12%) | 5.8 | 6.9 | 7.5 | **7.7** | An independent scorer agreed on 40,000 fresh hands, 1,500 self-play hands passed every claim-window check, and the optional 嚦咕嚦咕 matched an independent checker on 30,000 hands. Nothing is checked against 明星三缺一; 七對子, 十三么 and the kong-timing choice are not options. | Recorded hands from a shipped Taiwanese product (owner) |
| Fairness, anti-rigging (10%) | 3.0 | 4.7 | 6.2 | **6.6** | The third pass's top gap is closed: 0 of 60 hands with a turn played behind a drop stayed green (was 60 of 60). The phone checks when the table played for a timed-out seat, not what it played: a server can force a Pong or a discard into an opponent's win and stay green. | Check the table's move as well as its timing |
| Online multiplayer, clubs (14%) | 3.5 | 5.3 | 6.3 | **6.7** | A dropped player keeps the turn on real sockets; a second process is refused in 2.7 s; a restart restores the table in 37 ms; the join flood and leaderboards are in. Nothing is deployed, and a script tops the daily board in 0 s. | Deploy and play on phones (owner); boards that resist scripts |
| Visual design, UX, feel (14%) | 5.0 | 6.0 | 6.6 | **6.9** | Both Home defects are fixed and confirmed live; header icons are 44 points; the page language follows the UI. 11 of 16 sound cues are placeholders, the Taiwanese voice has no files, nothing has run on a phone. | Commissioned audio and a device run (owner) |
| Learning, single-player (8%) | 3.5 | 5.3 | 5.9 | **6.1** | 0 of 600 value and 0 of 900 defence puzzles disagree with exact recounts; server ratings and boards exist. A scripted client using the shipped engine tops every board, and the server lets a free account start unlimited Rush runs. | Boards that resist automation; the free Rush meter on the server |
| Monetisation, compliance, legal (10%) | 2.5 | 5.2 | 6.3 | **6.4** | Every earlier store probe holds; production keeps the store off with one secret; expiries beyond 400 days are refused. No purchase has gone through a real store, and the legal texts are drafts. | Store setup and a sandbox purchase; counsel (owner) |
| Production, backend, platform (12%) | 2.3 | 5.0 | 6.0 | **6.1** | The production bundle refuses a weak pepper, a pooled lock address and a half-configured store; the automatic deploy now really fires. GitHub CI was red on the last four pushes (fixed since, see below), and nothing is deployed. | First deploy and builds (owner); keep CI green |
| Engineering quality (8%) | 5.0 | 6.3 | 6.9 | **7.0** | 4 of 4 source mutations were caught; coverage is measured with floors; 9 render-test files. App coverage leaves out the .tsx screens, 32 of 87 app test files still read source text, and a timing test kept CI red unnoticed. | CI that stays green; coverage of the screens |
| Bot strength (6%) | 3.5 | 4.5 | 4.7 | **4.8** | Disciplined, pre-registered measurement; 0 illegal moves in about 633,000 decisions. Pro's edge over Club is small (+3.3 a hand over 35,000 hands; the assessor's own 5,000 gave +1.2, se 2.7). | A clearly stronger Pro |
| Market position (6%) | 2.3 | 3.4 | 4.2 | **4.3** | The name is consistent, both listings fit every field, the first discard takes 5 taps in Chinese, leaderboards give a reason to return. Nothing has shipped: 47 of 47 owner checklist items are open. | Trademark, licence, deployment, builds (owner) |

**Overall weighted score: 6.5 / 10** (6.45; was 6.2, 5.4 and 3.7). Unweighted mean: 6.3. Like for like with the first two passes, about 6.3.

## What this pass found (fourth pass)

New engineering defects, each confirmed in the code:
1. **GitHub CI was red on the last four pushes.** The coverage step added on 16 November runs the tests several times slower, and three tests asserted wall-clock times written for a plain local run (value puzzles under 10 ms on average measured 15.9 ms on the runner). The local gate runs passed, and nobody looked at GitHub. **Fixed in `87b621a`**: time bounds in tests are multiplied under coverage and on CI. From now on every push is checked on GitHub, not only locally.
2. **The audit checks when the table played for a timed-out seat, not what it played** (`packages/net/src/client.ts`: only "passed up its win" is checked). The server's own rule is deterministic: a win is taken, any other claim is passed, and a turn is played by the bot policy from a fixed seed. The phone can recompute it, and today it does not.
3. **A scripted client tops every puzzle leaderboard.** Puzzles are generated from the date or the Rush seed by the engine the app ships, so a script can compute every answer: the daily puzzle in 0 s, Rush 40 of 40, a rating gain of 646 in one run. The only check is one answer a second.
4. **The free once-a-day Puzzle Rush allowance is enforced only by the app.** The server starts unlimited rated runs for a free account, although unlimited Rush is part of what Coach Gold sells.

Smaller ones: a club owner can close a table mid-match and the match leaves no record; the pooled-address check is a hostname heuristic that misses some poolers; the join-flood rule is keyed on account age, so pre-aged accounts bypass it; an emptied rules object in a saved table passes validation and shows NaN; screen readers hear the wall count and compass as bare text; every Rush answer is rated, so one run moves a rating by hundreds; app coverage leaves out the .tsx screens.

Owner-blocked, as before: deployment, native builds, store products and a sandbox purchase, counsel, trademark and licence, commissioned audio, recorded hands from a shipped Taiwanese app, a native zh-TW review, devices and players.

---

# Third pass (2026-11-13), kept for its detail

## 1. Scorecard

| Dimension (weight) | 4 Nov | 6 Nov | **13 Nov** | Why, in one line | Top gap |
|---|---|---|---|---|---|
| Rules fidelity and engine (12%) | 5.8 | 6.9 | **7.5** | Every open engine item is closed: an independent scorer agreed on 40,000 fresh hands with 0 mismatches, a kong is never offered after a chi or pong (37 of 37 refused), a dealer's concealed kong voids 地胡 and 人胡, club house rules are enforced. Nothing is checked against 明星三缺一, and 嚦咕嚦咕 and 七對子 are absent rather than optional. | A golden table of recorded hands from a shipped Taiwanese product (the owner supplies the recordings) |
| Fairness, anti-rigging (10%) | 3.0 | 4.7 | **6.2** | Every attack from the second and third reviews now ends red or amber (120 of 120 re-dealt hands failed, 58 of 58 rewritten wins failed; fake match end, skipped hands, forged clock and refused moves all failed) and honest runs stay green. A modified server can still play a player's turns behind a sub-second socket drop with a green "Verified" (40 of 40 hands), and can play out the rest of a match during a 2-second drop. | A move the table makes for a seat across a link drop must not stay green; a dropped player needs a grace period |
| Online multiplayer, clubs (14%) | 3.5 | 5.3 | **6.3** | On real sockets: a second process on the same database is refused in 2.8 s, a restart mid-hand restores the table at the same turn, one account opened 1 table in 10 tries, owner tools, quick match and seat recovery work. Nothing is deployed or has run on a phone, and a dropped player's turn is played by a bot 12 ms after the socket closes. | Deploy it and play it on phones; before that, a grace period for a dropped player |
| Visual design, UX, feel (14%) | 5.0 | 6.0 | **6.6** | The layout, exit and accessibility defects are fixed and measured: the exit icon asks first, the player's pond was never hidden in 78 samples at four sizes, all 48 tiles have spoken names in the reader's language. All 11 sound files are synthesised placeholders, nothing has run on a phone, and Home has two new defects. | Commissioned audio and a device run (owner); then the two Home defects |
| Learning, single-player (8%) | 3.5 | 5.3 | **5.9** | The two wrongly judged puzzle themes are fixed (value: the rival answer is better in 0 of 300, was 88 of 100; defence: 0 of 300 disagree with an exact count), all 63 quizzes validate, the coach's play is graded best in 339 of 339 moves. One-line rules still answer 91% of value and 96% of defence puzzles, and there are no server ratings or leaderboards. | Server-side ratings and leaderboards; puzzles a one-line rule cannot answer |
| Monetisation, compliance, legal (10%) | 2.5 | 5.2 | **6.3** | The four ways to take money and grant nothing are closed in code and probes: refunds, replays, out-of-order events, an upgrade followed by a refund and a late expiry all end in the right state, and a deleted account keeps only what the privacy text says. No purchase has gone through a real store, and the legal texts are drafts with placeholders. | Owner: store setup and one sandbox purchase, restore and refund per platform; counsel sign-off |
| Production, backend, platform (12%) | 2.3 | 5.0 | **6.0** | On the production bundle over Postgres: the boot refuses to start without its database or pepper, a hung database gives `/health` 503 in 2.0 s and a SIGTERM exit in 5.0 s (was no answer in 15 s and 40 s), a live table survives SIGTERM and SIGKILL. Nothing is deployed, no native binary exists, and the release workflows have never run a real job. | Owner: first deploy, first builds, device QA. Engineering: make the automatic deploy able to fire |
| Engineering quality (8%) | 5.0 | 6.3 | **6.9** | Both data-loss defects and the throttle reset are gone when re-run, 5 of 6 source mutations were caught by the named test file, CI is green with 1,988 tests. There are no UI render tests for about 22,000 lines of app source, 35 of 81 app test files read source text, and nothing measures coverage. | Component render tests and a coverage figure in CI |
| Bot strength (6%) | 3.5 | 4.5 | **4.7** | The gate is now a real regression gate (a Pro with defence off fails it), measurement is disciplined, and there were 0 illegal moves in 148,000 decisions at about 0.65 ms each. Strength did not improve: Pro is +1.9 points a hand over Club on 19,000 hands (standard error 1.4) and deals in as often. | A Pro that is clearly ahead of Club: a better model, not other weights |
| Market position (6%) | 2.3 | 3.4 | **4.2** | The product can be named and found: Mahjong Mania / 麻將狂熱 in the wordmark, share text and both listings (every store field within its limit), quick match with strangers, a first discard in 5 taps in Traditional Chinese. Shipped reality has not moved: no deployment, no build, no users, no licence, no trademark check. | Owner: trademark and licence, deployment, first builds, beta clubs |

**Overall weighted score: 6.2 / 10** (6.23 from the unrounded scores; was 5.4, and 3.7 before that). Unweighted mean: 6.1. With the discount a blind challenger applied in the earlier passes, the like-for-like figure is about **6.0**.

**Commercial readiness: 3.0 / 10** (was 2.5; my estimate, not an assessor's). The name is settled in the product, the deployment path was reviewed and repaired, and the money paths hold in probes. Nothing has run: no store account, no deployment, no native build, no device, draft legal texts.

**Foundation quality: 7.0 / 10** (was 6.5; my estimate). Engine, protocol, server and test suite are near production grade; the remaining engineering gaps are specific and listed in section 8.

## 2. The honest headline

Between the second pass and this one the programme ran a ninth phase (server hardening, fairness on the reconnect path, a store and cosmetics pass with the rebrand, new bots and puzzles, club owner tools, a UX and accessibility pass, quick match and moderation, deployment tooling) and a third adversarial review in three rounds. That review produced 128 findings; all were fixed with regression tests and none was refuted. Every dimension went up. The largest moves are fairness (+1.5), monetisation (+1.1), production (+1.0) and multiplayer (+1.0).

It is still not a product anyone can use. Nothing is deployed, no iOS or Android binary has been built, no purchase has gone through a store, every sound is a synthesised placeholder, and the legal texts are drafts. Almost all of that waits for the owner's accounts and decisions (`docs/OWNER_TODO.md`), not for engineering.

This pass also found new defects. The most important one is a single cause with two effects: **a player whose connection drops gets no grace**. The table plays the seat's move as soon as the socket closes (12 ms in the assessor's run; `packages/net/src/host.ts:1047`). On a mobile network a one-second blip costs the turn. And because the phone's audit accepts a table move made across a link change (`packages/net/src/client.ts:1776`), a modified server can drop a socket for under a second, play the worst discard, and the hand still shows a green "Verified". The other new defects are smaller: two ways to lose a match or lock the app from Home, and an automatic deploy that cannot fire because the repository has no `main` branch.

The paid tier's headline feature is still weak: the Pro bot is not measurably stronger than the free Club bot.

## 3. What is genuinely good (verified on `05db9c7`)

- **Rules engine.** An independent scorer agreed with the engine on 40,000 random hands from a new seed (0 mismatches); 1,500 self-play hands passed every claim-window check; in 400 hands a kong was held on 37 turns that began with a chi or pong, and was offered 0 times and refused 37 of 37; a dealer's 暗槓 turns a 16-台 地胡 into a 4-台 win (`packages/engine/src/game.ts:448-450, 582-585`). Club house rules reach the hosted table (`apps/signal/src/clubs.ts:1340-1346`).
- **Fairness against the known attacks.** Drop-and-re-deal: 120 of 120 re-dealt hands failed the audit. Rewritten wins: 58 of 58 failed. A fake match end, skipped hands, a forged clock and refused legal moves all end red. Honest play stays green, including a restart on Postgres. All 78 re-run probes show the fixed behaviour.
- **Durable online tables.** A second server process on the same Postgres database is refused in 2.8 s. An orderly restart mid-hand restores the table at the same turn with both players back and green audits. One account opened 1 table in 10 tries over fresh sockets (it was 500 in 10.7 s). Owner close, ban and role checks, quick match, seat recovery by account and the "already seated" refusal work on real sockets.
- **A server that fails safely.** The production bundle refuses to boot without `DATABASE_URL` or `AUTH_PEPPER`. A hung database gives `/health` 503 in 2.0 s and a SIGTERM exit in 5.0 s. A live table survives SIGTERM (exit in 1,044 ms) and SIGKILL. The smoke test plays a hand against the built bundle on memory and on Postgres and now fails on a server that stores nothing.
- **Money paths.** The server decides every grant. Refunds, replays, out-of-order events, an upgrade followed by a refund of the old plan, and a late expiry all ended in the right state in the assessor's own run. A deleted account keeps only the purchase rows the privacy text says are kept.
- **Engineering.** 1,988 tests; typecheck and lint clean (lint now covers the build scripts too); `npm audit` shows 0 critical and 0 high advisories; 5 of 6 deliberate source mutations were caught by the named test file.
- **The app.** The exit icon opens a three-choice question and the table survives a reload; the player's own pond was never covered in 78 own-turn samples at four viewports; all 48 tiles carry spoken names in the reader's language; Home fits every reference size in English and Traditional Chinese.
- **Learning.** 36 lessons with 63 quizzes that all validate; value and defence puzzles agree with an exact count on 300 fresh puzzles each; the coach's own play is graded best in 339 of 339 moves.
- **Honest measurement of the bots.** The gate fails a Pro with its defence off, and the documents state the measured gap (1.9 points a hand, standard error 1.4) instead of a claim.

## 4. What would stop it making money (ordered by severity)

1. **Nothing is shipped (owner).** No deployment, no build, no store products, no sandbox purchase, draft legal texts, no trademark check, no licence. Every box in `docs/OWNER_TODO.md` is unticked.
2. **A dropped player loses the turn at once, and a server can use that unseen.** This breaks the two things the product sells against incumbents: fair play and playable club tables on phones (`packages/net/src/host.ts:1047`, `packages/net/src/client.ts:1776`).
3. **The paid tier's bots are not stronger.** Coach Gold advertises Pro bots; Pro is level with Club within noise, and its deal-in and 台 terms add nothing (`packages/engine/src/bot.ts:257`).
4. **No real sound.** All 11 shipped files are placeholders and the Taiwanese voice has no files (`apps/mobile/assets/audio/manifest.json:20`), beside fully voiced incumbents.
5. **Two ways to lose a match or the app from Home.** The resume card's "Discard" abandons a saved table in one tap (`apps/mobile/src/screens/HomeScreen.tsx:361`); a malformed saved-table record locks the player on the error screen for good (`apps/mobile/src/storage.ts:123-133`).
6. **Thin retention features.** No server ratings or leaderboards; three puzzle themes exist only inside the once-a-day Rush.
7. **The release path has never run.** The automatic deploy listens for CI on `main`, which does not exist (`.github/workflows/deploy-signal.yml:32`); the iOS and Android workflows have never started a real job.

## 5. Defects found in this pass (59: 2 blockers, 19 major, 38 minor)

**Fairness**
- Major: the table can play any or all of a seat's turns behind a sub-second socket drop and the hand stays green with no caveat (`packages/net/src/client.ts:1776`: a table move is never judged early when the frames around it are on different links). Measured: 40 of 40 hands green; the victim won 0 of 60 hands against 12 of 60 honestly.
- Major: after one drop the server can state a time bank of 0 and take a later turn 200 ms after it began, link up, and stay green in 58 of 58 hands (`client.ts:1786`, the 30 s allowance before the first fixed point). A second theft on the same connection is caught.
- Major: the rest of a match can be played during a 2-second drop; the phone marks the missed hands amber and shows the end as verified (`client.ts:1495`). Nothing compares the number of missed hands with the time away.
- Minor: the server sees every wall and runs the bots (by design, `docs/FAIRNESS.md:58`); quick match seats two accounts from one address at one table with no collusion signal (`apps/signal/src/matchmaking.ts:9`); audits are unsigned and seats' views are not compared.

**Online multiplayer, clubs**
- Major: a dropped player gets no grace (`packages/net/src/host.ts:1047`: any seat that is not connected is played like a bot).
- Major: nothing is deployed and no build has run on a phone (owner).
- Minor: no ratings, leaderboards or skill matching; the host lock only warns on a pooled connection string (`apps/signal/src/main.ts:76`); standings count a match between two accounts and two bots (`apps/signal/src/clubs.ts:1549`); a join flood can still lock real players out of an open club until the owner clears it.

**Rules**
- Major: no rule set has been checked against a shipped Taiwanese product (`docs/OWNER_TODO.md:131`).
- Minor: the speed label is kept when the clock under it changes, so a table can read "Fast (99s + 30s bank)" (`packages/engine/src/rules.ts:87`); 嚦咕嚦咕, 七對子, 十三么 and the kong-timing choice are fixed in code, not table options.

**Bots**
- Major: the paid tier is not measurably stronger than the free one (assessor's 1,000 fresh hands: +7.6 points a hand, 95% interval -4.1 to +19.3); the deal-in and 台 terms add nothing, and the 台 terms alone cost 3.4 points a hand (95% interval -6.6 to -0.2); Pro deals in as often as Club (18.0% against 17.6%).
- Minor: flushes stay rare (2 in 255 wins); the gate protects a snapshot, not a strength claim.

**Learning**
- Major: no server-side ratings or leaderboards; the puzzle rating lives on the device (`apps/mobile/src/logic/rating.ts:39`).
- Minor: "keep the most winning tiles" answers 91% of value puzzles and a fixed safety order 96% of defence puzzles; defence, claim and value themes appear only in the metered Rush; 16 of 37 discard quizzes are answered by a lone honour; lesson minutes are declared at 211 for about 56 minutes of reading.

**Production**
- Major: the automatic deploy can never fire, because it listens for CI on `main` and the repository's only branch is the working branch (`.github/workflows/deploy-signal.yml:32`; `web-preview.yml:7` has the same filter). A first deploy by manual dispatch works as documented.
- Major: the release workflows have never run; their first execution will be the owner's first release.
- Minor: the Expo action and EAS CLI are unpinned in the two workflows that hold store keys; `AUTH_PEPPER` strength is not checked (`apps/signal/src/config.ts:150`); a refused database at boot gives no message for 20 s (`apps/signal/src/db.ts:203`).

**Engineering**
- Major: no component render tests; 35 of 81 app test files assert on source text.
- Minor: no coverage measurement; the debt guard in `spend()` has no test of its own (`apps/signal/src/wallet.ts:297`); several very large modules (`packages/net/src/client.ts`); `noUncheckedIndexedAccess` is off; 12 moderate advisories in the app's non-dev tree.

**Monetisation**
- Blocker (owner): no purchase has run through a real store and the store SDK has never run on a device.
- Major (owner): Terms and Privacy Policy are drafts with five `[Company name]` placeholders (`apps/mobile/src/legal/documents.ts:25`).
- Minor: a refunded diamond pack keeps the looks it bought (the player owes diamonds); the store can be switched on with the webhook secret alone; a webhook expiry date has no upper bound (`apps/signal/src/revenuecat.ts:50`).

**UX**
- Major: Home's resume card abandons the saved table in one tap, and its label "Discard" is the game's own verb (`HomeScreen.tsx:361`).
- Major: a malformed saved-table record crashes Home, and the error card's only button leads back to Home (`storage.ts:123-133`, `HomeScreen.tsx:352`).
- Major: every sound is a placeholder and the Taiwanese voice has no files.
- Minor: Extra-large tiles do not enlarge the landscape hand at 844x390 either; bot seat names are cut in Traditional Chinese at the table; hand tiles and three HUD icons are under 44 pt; English Shop descriptions are cut mid-sentence; the web export declares `lang="en"` while showing Chinese; no countdown to the next hand online.

**Market**
- Blocker (owner): nothing is deployed and no build is public: 0 installs, 0 users, no demand evidence.
- Major (owner): no licence on a public repository and no trademark check; no recorded voice beside voiced incumbents.
- Minor: every zh-TW namespace is still marked for native review, and the coach uses the riichi term 向聽; the wordmark stays English on a Traditional Chinese device; a stale screenshot and the repository name carry the old name; the zh-TW review notes say 快速配桌 where the app says 快速配對; a Simplified-Chinese device gets English (the owner's rule).

## 6. Status of the second assessment's defects

The assessors gave a status to 111 defects from the second pass.

| Dimension | Fixed | Partial | Open | Not checked |
|---|---|---|---|---|
| Rules | 4 | 2 | 1 | 0 |
| Fairness | 5 | 3 | 0 | 2 |
| Multiplayer | 8 | 1 | 1 | 1 |
| UX | 13 | 2 | 2 | 1 |
| Learning | 3 | 2 | 4 | 3 |
| Monetisation | 10 | 4 | 0 | 2 |
| Production | 6 | 2 | 0 | 3 |
| Engineering | 5 | 0 | 2 | 1 |
| Bots | 2 | 2 | 1 | 1 |
| Market | 4 | 2 | 5 | 1 |
| **Total** | **60** | **20** | **16** | **15** |

Still open: nothing checked against 明星三缺一; nothing deployed or run on a phone; placeholder audio; the 台 term that does not raise Pro's hand value; free hand reviews capped at one a day (now disclosed); the lone-honour quizzes, the Rush-only themes and the inflated lesson minutes; no coverage measurement and no render tests; no licence, no public build, no users, zh-TW text awaiting native review, and English on Simplified-Chinese devices (the owner's rule).

## 7. Commercial view

The market sizing of the first assessment stands; no new market research was done. What changed commercially is on the product side: the name can be submitted once the trademark check clears, play with strangers exists, the club-owner plan (The Four Winds Club) is built and gated on the server, and the money paths survive adversarial probes. What has not changed is everything that needs the owner: the accounts, the deployment, the builds, the store products, counsel, the trademark check, the licence, real audio and real players. Until a build exists that a Taiwanese player can install, there is no demand evidence of any kind.

## 8. The path to 8/10 (revised)

Engineering work, each item sized to fit one working session unless stated:

1. **A dropped player keeps their clock.** A disconnected seat is not a bot: the table moves for it only when its time runs out (then a pass on any claim that is not a win). The phone marks any table move made across a link change amber, or red when its own clock says the seat still had time, and bounds the hands it accepts as missed by the time it was away. Moves fairness and multiplayer (24% of the weight).
2. **The small confirmed defects.** A question before Home's "Discard" (and a clearer label); validation of the saved-table record with a way out of the error screen; deploy and preview triggers that follow the default branch; the speed label; the minor items in section 5 that take minutes.
3. **A better Pro model** (two to three sessions): a danger read that eliminates waits from every discard and call, look-ahead at one step from ready, measured against the gate on held-out hands.
4. **Server-side puzzle ratings and leaderboards** (two sessions), and free access to one puzzle theme a day.
5. **Component render tests and a coverage figure in CI** (one to two sessions).
6. **Optional rule variants** (嚦咕嚦咕, 七對子) as table options with scoring and tests.

Owner work, in the order of `docs/OWNER_TODO.md`: trademark check and licence; Fly and Neon accounts and the first deploy; Apple, Google and Expo accounts and the first builds; device QA on two phones; store products and one sandbox purchase, restore and refund per platform; counsel's review of the legal texts; recorded hands from 明星三缺一 for the golden scoring table; commissioned sound and voice; a native zh-TW review; beta clubs.

My estimate, not an assessor's: items 1 and 2 would put the overall score near 6.5. Reaching 7.5 to 8 needs the owner's items, because five dimensions are capped by the fact that nothing has run outside this repository.

## 9. Method

- **Assessors.** Four independent agents, one per group of dimensions: engine side (rules, bots, learning), table and server (fairness, multiplayer), backend and business (production, engineering, monetisation), app and market (UX, market). Each had the same rubric text as the earlier passes, the second pass's score and defects for its dimensions, the team's claims marked as claims to test, and read-only access to the repository. They made 196 tool calls and used about 745,000 tokens in 29 minutes.
- **Evidence they started from.** The full gate run on the assessed code (typecheck, lint, locale check, every suite, the server suite on Postgres, the simulator and the bot gate, the smoke test on the production bundle on memory and on Postgres, both end-to-end runs); 78 attack and regression probes re-run on the assessed code; the 128 findings of the third review with their final states; the fixers' reports; the bot measurement record.
- **Checks of their own.** Among them: the independent scorer on 40,000 hands from a new seed; a 1,000-hand ladder for Pro; three new attacks on the audit, written against the host and client in process; real servers driven over real sockets (restart mid-hand, a second process, quick match, club tools); the production bundle booted against Postgres with a hung database and signals; store probes on the wallet service; six source mutations; Playwright runs against the exported app at four viewports in both languages.
- **No blind challengers.** The earlier passes averaged each assessor with a challenger who tried to refute the report. Here the integrator checked the new findings that move a score in the code instead: the bot move for a disconnected seat (`host.ts:1047`), the link-change rule in the audit (`client.ts:1776`), Home's one-tap "Discard" (`HomeScreen.tsx:361`), the unchecked saved-table record (`storage.ts:123-133`) and the `main`-only deploy trigger (`deploy-signal.yml:32`, with one remote branch). All five are as reported. No score was changed.
- **What was not checked.** Each assessor stopped inside its budget and listed what it left out. The larger items: the second pass's own multiplayer probes were not re-run by the assessor (the integrator's re-pointed copies were); quick match with four humans and the moderation tools were taken from probe results; several club owner tools were not exercised; the fairness screens in the app were not opened; the rule editor and the capped result sheet were confirmed in code, not driven; nothing in this pass ran on a phone.
- **Artifacts.** Assessor reports and their probes are kept outside the repository with the session's working files; the scores, defects and numbers above are taken from them unchanged.
