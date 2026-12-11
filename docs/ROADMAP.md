# Roadmap

The programme that takes the app from the audited 3.7/10 (`docs/ASSESSMENT.md`) to an 8-band product. Each phase lists what the owner must supply in `docs/OWNER_TODO.md`; engineering never blocks on it.

## Phase 1 — honest build (done)
- Engine rule fidelity: begging hands, 獨聽, 平胡, configurable 天/地/人胡 with absorption, 河底 claims, kong-replacement flowers, instant 八仙過海 / 七搶一, maxTai before dealer 台.
- Fairness: per-seat views leak nothing hidden; five-share ceremony with structured restarts and an attempt cap; clients verify the ceremony they took part in (`ok` / `partial` / `failed`); secure randomness fails closed.
- Server: typed config, token-bucket limits on sockets, HTTP and joins, unbiased codes, every rule set and club field validated; online tables are server-hosted only.
- Bots: three tiers with distinct policies (Beginner plays loosely and never defends; Club is efficient with basic defence; Pro ranks every discard by expected points, speed against the chance of dealing in, and once ready values each wait by what its winning tiles score; it was ahead of Club at 95% over 48,000 paired hands before that last change (6.7 points a hand, 95% interval 4.9 to 8.5), the change was level with it on its registered run, and this Pro's own registered runs against Club gave 6.0, 95% interval 3.5 to 8.5); coach and review share one policy; lessons corrected. How the tiers compare is measured by the strength gate in CI, hand by hand on fixed seeds: `docs/ARCHITECTURE.md` ("Bot tiers and the strength gate") has the current figures and says what they do and do not show.
- App: pure-logic module with tests, server-only online flow, coach only at bot tables, honest diamond packs, env-driven app identity, ESLint and CI gates.

## Phase 2 — i18n scaffold (done; zh-TW still needs a native review)
- Locale resolution (en default, zh-TW for zh-Hant devices), `t()` everywhere, first-pass zh-TW marked for native review.

## Phase 3 — accounts and durable backend (done; the deployment itself is the owner's, `docs/DEPLOY.md`)
- In-house guest accounts upgraded to Sign in with Apple / Google; opaque sessions; Postgres with plain SQL migrations; tables persisted across restarts; client auto-reconnect; club membership enforced on join; Fly.io deployment.

## Phase 4 — store and legal (built; the legal texts are drafts pending counsel, and the store products are the owner's to create)
- Server-side wallet and entitlements fed by store webhooks; honest launch catalogue (Diamonds, table looks, Coach Gold / The Four Winds Club); terms, privacy, age gate, account deletion, seasonal standings, report flow.

## Phase 5 — audio and feel (done; recorded voice calls are still to be supplied)
- Tile sounds and voiced calls, win celebration, tile motion, landscape and portrait layout fixes, accessibility labels and 44 pt targets, `TableScreen` split into parts.
- Colour-blind marks (Settings → Display, after an audit of the tile faces under simulated colour blindness: `docs/DESIGN.md`), and the two open layout cases: the across seat's button is a 44 px press on the web before it discards, and three chow options fit the 568x320 dock and the 320x568 portrait strip.

## Phase 6 — observability and push (done; each service switches on with its key)
- Crash reporting, product analytics, push notifications for club tables and waiting seats, minimum-build gate, health metrics.

## Phase 7 — device QA and listings (listings written in both languages; device QA, profiling, the zh-TW review and the beta are open)
- Real iPhone and low-end Android runs, profiling, zh-TW review, store listings and screenshots in both languages, TestFlight external beta.

## Phase 8 — content and validation (content done; validation open)
- Done: 36 lessons in six tracks, defence, claim and value puzzle themes beside best discard and read the wait, a puzzle rating, and leaderboards for the daily puzzle, Puzzle Rush and the rating, with results the server verifies. "Your mistakes" in Learn (December 2026): the player's own discard-turn mistakes and blunders from the hand reviews they open, kept on the phone and asked again, judged each time by the current coach (docs/ARCHITECTURE.md).
- Open: the golden scoring table checked against a reference app, beta clubs and interviews.

## Built outside the original phases
- Quick match: instant seating with strangers, bots in the empty seats, adults only.
- Safety: report and block from the table, a name blocklist, moderators' tools (dismiss, warn, mute, ban; a ban covers the account's devices), no free chat.
- Club owner tools: seasons, join requests, bans, closing a table, removing a player, passing a club on; club ownership tied to The Four Winds Club.
- Deployment: Fly and Neon runbook, deploy workflow with a smoke test, TestFlight and Play build workflows.

## Later
- "Your mistakes", a possible second version: claim positions (93 of the 195 mistakes a Beginner bot made in the design run were on a claim, and they need a claim layout of the table) and inaccuracies (their safety reasons are hard to teach from one position). Neither is kept today.
- Bot policy versions, so a change to the bots needs no forced update. Today any change to a bot tier's decisions must ship the server and a minimum app build together ([`DEPLOY.md`](DEPLOY.md), Server first, then the app), because the phone recomputes the bots' moves with the engine it carries and marks a different move red. The proper fix: the server names its bot-policy version in the welcome (and in the hand's record), the engine keeps the previous policy beside the current one for at least one release, and the phone recomputes with the version the table names. A phone that does not know that version shows the bots' moves as amber ("this table's bots follow a rule this app does not have yet"), not red, and still checks everything else. The determinism hash pin (`packages/engine/test/helpers/detpins.ts`) then belongs to that version, so a policy change that does not bump it fails CI.
- Optional rule variants: 一炮多響 payment splits, and 一條龍 and 三色同順 counted with an exposed chow (they are table options now, chows in hand only; docs/RULES.md). 七對子 cannot be a 16-tile hand, and no Taiwanese table rule was found for a 16-tile 十三么; neither is planned. Pinyin/Bopomofo tile labels; spectator seats; a public engine and verifier release.
- Fairness, two older red hands the honest batteries still find (both occur on the code before unit 20 too; neither comes from the timing rules):
  - **A move from one hand played in the next** (`moveInvented`, Hyper with the phone asleep). The phone wakes, a timer owed from the previous hand sends a Pass on the stale view before the queued frames are read, and the host plays it in the next hand's claim window. Fix: a `hand` field on `action`, echoed on its refusal; the host refuses a move for another hand, and the phone files the refusal under that hand.
  - **The deal ceremony fails after an app restart with kicks** (`myCommitAltered`, `mySecretAltered`, kick-many-play). The seat is opened on another device seconds after the app resumes. A rebuild of the battery (400 seeds, December 2026) found 4 such reds on main, all amber since unit 21 (`shareElsewhere`), and one of another cause, seed 139601 (`moveInvented`: an app restarted from a record written just before a server's restore notice heard the notice again and dropped a move its journal held from after it), fixed in the second repair of unit 21 (a restore names itself, and a move is filed under the restore it answered). The rebuilt asleep battery found no red on main or since, so the first item is not reproduced, and not known to be gone. Neither battery is in the repository yet: both should become a seeded honest generator mode of the adversary fuzzer, so these items can be measured again.
  - An honest soak at tables of Pro bots in December 2026 (seeds 731001 to 733000) found two more reds of this kind, seeds 731217 and 732580 (`myCommitAltered`, `mySecretAltered`: the seat opened on another device right after a commit request, the case of seed 5247). Closed in December 2026 with 5247: the deal may use the other device's share, so the hand is amber with that reason (`shareElsewhere`, docs/FAIRNESS.md).
- Fairness, one at a time and each with its own honest battery, now that a join is followed by a ping answer within a second: retire `RTT_ALLOW_MS`, `LATENCY_SLACK_MS`, `restartClock` and most `appClock` ambers; base the link watch's crawl defences on whether a recent ping was answered; shrink `CLOCK_SKEW_MS` toward 1 s.
