# Device QA checklist

Run on a real iPhone (TestFlight, [`RUN_ON_IOS.md`](RUN_ON_IOS.md)) and a low-end Android phone (Play internal testing, [`RUN_ON_ANDROID.md`](RUN_ON_ANDROID.md)) before each beta goes wider. Tick what passes; report the rest with the build number (TestFlight shows it under the app; on Android, the Play Store page → About this app → Version), the phone, and the table code or Player id where it applies. Two phones (or a phone and a second test account) make the online sections quicker.

Before you start: the server is deployed and its last deploy run passed the smoke test ([`DEPLOY.md`](DEPLOY.md)); both builds point at it (the build workflows refuse anything else); your account's Player id is in `TESTER_USER_IDS` for the store section.

## 1. Install and first run
- [ ] Both builds install from TestFlight / the Play internal testing link; the name, icon and splash are right; the version and build number match the run summary.
- [ ] First run: the age gate appears once; a birth year that makes the player younger than 18 is turned away with the year they may return; terms and privacy open (hosted pages once `EXPO_PUBLIC_TERMS_URL` / `EXPO_PUBLIC_PRIVACY_URL` are set, otherwise the DRAFT texts).
- [ ] Right after the age gate the app asks once about usage statistics and crash reports. Answer no: Settings → Privacy shows both switches off, and nothing reaches the analytics or crash dashboards from this phone. Answer yes on the other phone: both are on and can be switched off again.
- [ ] Boot with airplane mode on: Home, lessons and a game against bots work; no error screen.
- [ ] Settings → Account shows a Player id once the phone has been online.

## 2. Both languages
- [ ] A phone set to Traditional Chinese starts in 中文 (Taiwan wording); others start in English; Settings → Language switches at once, without a restart.
- [ ] In 中文, walk Home, the table, the result and fairness sheets, Clubs, the Shop and Settings: no English left over, no text cut off or overlapping. The table chrome keeps its English gloss in English ("Pong 碰") and has none in 中文.
- [ ] Repeat the online and store steps below at least once in each language.

## 3. Playing against bots
- [ ] 20 hands on each phone without a crash or a frozen table; every result reads **Verified**.
- [ ] Portrait and landscape, and rotating mid-hand; on a tablet all four orientations. Your own pond is never covered; safe areas and the keyboard never hide controls.
- [ ] Coach panel, hand review, daily puzzle, Puzzle Rush, drills each opened once; progress survives a force-quit.
- [ ] The table stays smooth while bots play on the Android phone.

## 4. Large tiles and text
- [ ] Settings → Display → Tile size **Extra large**: in portrait the hand wraps into rows and every tile can be tapped; in landscape the hand stays one row across the whole width, with my name and melds above it, and is larger than at Normal; melds, ponds and the result sheet stay readable and nothing overlaps on the small phone.
- [ ] Text size Large: lessons and puzzles reflow without clipping.
- [ ] With the phone's own font size at its largest, Home, the table and Settings stay usable.
- [ ] Settings → Display → **Colour-blind marks** (off at first): its preview shows each flower's number in a ring (seasons) or a square (plants), R and G on the red and green dragons in English (none on 白) and nothing on them in 中文, and a tick and a cross on the ringed tiles. At a table the flowers in a pond and in melds carry the same marks and stay readable at every tile size, and a claimed 中 or 發 turned in a meld keeps its letter upright; the daily puzzle's answer is ticked and a wrong pick crossed, the pick itself included. With VoiceOver or TalkBack on, tiles still read by their name only. Turning it off removes every mark, and the choice survives a force-quit.

## 5. Screen readers
- [ ] iPhone with **VoiceOver**: every button on Home and the table has a spoken name; tiles are read by name in the current language (e.g. "三萬"); call-outs (碰, 槓, 胡) and banners are announced; you can discard a tile and claim a pong without sight. The compass is read as one item ("East round, you are South, the dealer is on your left. 17 tiles left in the wall"), and the wall chip as "17 tiles left in the wall"; the table speaks the wall only at 10, 5 and the last tile, and the compass only when the round or the dealer changes.
- [ ] Android with **TalkBack**: the same.
- [ ] With Reduce Motion on (iOS Accessibility → Motion; Android Remove animations), tiles and celebrations do not animate.

## 6. Accounts
- [ ] The first online action creates a guest silently.
- [ ] Sign in with Apple (iPhone) and Google (both phones) work once their ids are set; signing in keeps the guest's clubs, diamonds and progress.
- [ ] Sign out, then sign back in: everything is still there.
- [ ] Delete account (Settings): with a live subscription the app shows it with a "Manage subscription" link and asks for an explicit confirmation; after deletion the account is gone and a fresh guest starts; in a club the deleted account was in, the member list and any finished season show "Deleted player" with the points unchanged.

## 7. Quick match
- [ ] Home → **Quick match** (behind the online guard: the age gate and terms first): the queue screen shows how many players have been found ("1 player found (you)"), the seconds waited, "Bots fill empty seats after 20 seconds" (then a countdown, "Bots join in … s") and a Cancel button. It shows no position in a queue.
- [ ] Alone: after about 20 s the table starts with you and clearly labelled bots, at default rules and Normal speed.
- [ ] Two phones queueing together land at the same table in arrival order, each in its own seat.
- [ ] Cancel leaves the queue at once; queueing again works.
- [ ] Block the other test account from its seat's report sheet (Block): the two accounts are never matched again, and the blocked player's emotes are hidden.
- [ ] An account whose birth year makes it under 18 cannot queue.
- [ ] The finished match does not show up in any club's standings.

## 8. Clubs and owner tools
- [ ] Without The Four Winds Club (store live): **New club** (Clubs screen) opens The Four Winds Club paywall. With it (or before the store is live): create a club; the house rules editor shows every rule, grouped; a preset sets a baseline without silently wiping your edits.
- [ ] The second phone joins by code (or a request the owner accepts or rejects). Member-opened tables always use the house rules; the owner can open a **variant** table, labelled "Variant · not ranked".
- [ ] At a club table only the opener or an admin can add bots or start.
- [ ] Owner tools: **Close table** (the match ends and counts for nothing); **Remove** a player from a table (a bot takes the seat and they cannot return to it); remove a member (they leave its live tables too); **Ban** and **Unban** (a banned player cannot join or rejoin); **Make owner** (you become an admin); leave; delete the club after typing its name.
- [ ] Standings count only non-variant matches with at least the club's number of human members (default 3; the owner or an admin can set 2 to 4 under Rules, for matches that start afterwards).
- [ ] Share a club and a table link: on the other phone the link opens the app at that club or table (an `https://` link once `EXPO_PUBLIC_LINK_DOMAIN` is set).
- [ ] Lapsed plan (a sandbox subscription you let expire): a week later the club still works for members and you keep the admin tools, but the club can have only one open table and you cannot create another club.

## 9. Online tables: reconnect, restart and the fairness record
- [ ] Two phones at one table: clocks and time banks run; a bot plays when a clock runs out, with a note on your phone; both phones show **Verified**.
- [ ] Airplane mode for 30 s mid-hand: Reconnecting, then the same seat and the same hand; the hand ends **Verified** or, if the link dropped while the deal was being agreed, **Logged — the server could have picked this deal**, never failed.
- [ ] Force-quit the app mid-hand and relaunch: Resume returns to the same seat and hand. Open the fairness screen afterwards: the earlier hands keep their records and statuses (the app restart did not reset them), and the resumed hand verifies or shows Logged with its reason.
- [ ] Have the owner dispatch a deploy while a hand is in play: the table continues after the restart and its record is intact.
- [ ] The same account cannot take a second seat at one table from the other phone (a clear refusal, in both languages).

## 10. Leaving a table
- [ ] Leave table mid-hand: the confirmation sheet offers **Keep playing**, **Back to Home** and **Abandon table**. Keep playing returns to the hand; Back to Home keeps the Resume card on Home (online: a bot plays your seat meanwhile); Abandon gives up the seat for good (online) or ends the match (offline), and the Resume card goes.
- [ ] The Android back button at the table never abandons the seat: afterwards the Resume card is on Home and Resume returns to the same hand.

## 11. Store (sandbox, with a tester account)

Run the store check beside the phone: it walks the steps below one at a time (it says what to do, you do it on the phone and press Enter), then watches the server for up to two minutes for the change that step should make and prints PASS or FAIL with what it saw, and a summary at the end. `--user` is the game account signed in on the phone (Settings → Account → "Player id"; it must be on `TESTER_USER_IDS`); `--other-user` is a second account that is **not** on the list, for the last step (without it that step is skipped). The admin token is read from the environment and never printed.

```sh
ADMIN_TOKEN=<the server's ADMIN_TOKEN> npm run store-check -w @mjm/signal -- --url https://<server> --user <account id> --other-user <account id>
```

Its steps, in order: `pack` (smallest diamond pack), `subscribe` (Coach Gold monthly), `upgrade` (The Four Winds Club), `restore` (Restore purchases on the second phone: nothing may be credited twice or lost, watched for 20 seconds), `refund-plan` (refund the Coach Gold charge), `refund-pack` (refund the pack), `non-tester` (a pack bought as the other account is recorded as `ignored_sandbox` and grants nothing). `--only pack,subscribe` runs some of them; `--timeout`, `--poll` and `--settle` take seconds. A FAIL names what the server held at the end (`GET /api/admin/users/:id/wallet`, docs/API.md), which is the first thing to look at. What only the phone shows (prices, terms, what unlocks) is still yours to tick below.

- [ ] The Shop lists prices from your store region; subscription terms are shown before buying.
- [ ] Buy the smallest diamond pack: diamonds arrive within a minute; buy a cosmetic with them and equip it in Settings.
- [ ] Subscribe to Coach Gold monthly: Pro bots and unlimited Puzzle Rush unlock. Upgrade to The Four Winds Club: unlimited hand reviews and creating a club (**New club**) unlock.
- [ ] Fresh install (or the second phone) with the same store account and game account: **Restore purchases** brings the subscriptions back.
- [ ] Refund: iOS — App Store Connect sandbox or a StoreKit refund request; Android — Play Console → Order management → refund the test order. Within a few minutes the time the refunded charge paid for ends: refund the only charge and the plan ends (another plan you hold stays); refund an older charge after a renewal and the running period stays. A refunded pack takes its diamonds back (a negative balance blocks spending until it is topped up).
- [ ] A purchase on an account **not** in `TESTER_USER_IDS` grants nothing (sandbox purchases are recorded and ignored).

## 12. Audio
- [ ] Every call is audible, without overlap; the sound toggle works; the iPhone silent switch is respected.

## 13. Bots on a phone's engine
No machine in development or CI runs Hermes, the engine phones use, so these are checked on the devices. The phone recomputes every bot move at the end of a hand ([`FAIRNESS.md`](FAIRNESS.md)), so a bot that decided differently on Hermes would turn an honest table red.
- [ ] **Determinism pins on Hermes.** Bundle the check with Bun from the repository root, `bun build packages/engine/scripts/detcheck.ts --target browser --format iife --outfile detcheck.js`, and run the bundle in a Hermes VM built at the React Native version the app ships (`hermes detcheck.js`; the app's own `hermesc` only compiles, it cannot run code). It must end with `detcheck: ok`: the 55 pinned results of `detmath.ts` and the hash of every number and choice Pro produces on 16 fixed hands match Node's. Any `DIFF` line names what differs. The same script runs under Node (`npm run detcheck -w @mjm/engine`) and Bun (`bun packages/engine/scripts/detcheck.ts`); on 8 December 2026 both printed `detcheck: ok`.
- [ ] **Pro's slowest claim window.** Offline, play 20 hands against three Pro bots with the coach on, on the low-end Android phone. When a discard gives a Pro bot, or you with the coach, two or three claims that bring the hand equally close (for example two ways to chow), the next move must not stall visibly. On a desktop with the JIT turned off such a window took 16 ms on average and 124 ms at worst (a three-way tie); note the worst you see. Since Pro values each ready wait with the scorer, the single states found where this costs the most are a hand of one suit with six discards that leave it ready, and a window of three ways to chow from a one-suit hand (`1112223456789999m` drawing `5m`, and `2334556666778899m` offered `4m`; `test/ready_value.test.ts` times both): with the JIT off they took 3.4 to 5.3 ms and 8.0 to 17 ms on a desktop, against 2.5 to 2.8 ms and 4.8 to 6.1 ms before: about 1.4 to 3.1 times as long, comparing timings from the same round, the most on a busy machine (docs/ARCHITECTURE.md). The same one-suit hand at a table that plays 嚦咕嚦咕 is slower in absolute time though it changed less: about 9 to 12 ms with the JIT off, against 7 to 10 ms before (about 2 to 2.7 ms with the JIT, against 1.4 ms). Watch for a stall when a Pro bot holds a one-suit hand near the end.
- [ ] **Pro's ready waits on the phone.** The scorer now decides Pro's moves: once a discard leaves its hand ready, Pro scores every winning tile with `scoreWin`. The Hermes run of the determinism pins above covers this (the 16-hand hash includes what each ready wait is worth), so run it on a build that carries this change. Do not play to find a line about a wait's value: no build can load a chosen position, and one seat sees such a line only about once in 200 hands (in a scan of 1,500 hands of four Club bots, 29 coach lines about a wait's value over 6,000 seat-hands: 8 on value alone, 21 with safety too). Their words are pinned by tests on known positions instead: step 61 of hand `ccrv-5`, seat 0, in `test/review_lessons.test.ts`, gives a line with "you keep fewer winning tiles" that lists each wait's tiles with their 台, and the app's render test shows that line in the coach's sheet in both languages (`apps/mobile/src/components/table/Coach.render.test.tsx`). If one appears anyway during other testing, check that the 台 it names for each tile match the scoring rules and that the line reads the same in zh-TW, and note the hand's seed from the fair-play screen.
- [ ] **The end-of-hand audit at a Pro table.** At an online table whose bots play at Pro strength (a club owner's table set to Pro), the result sheet must read **Verified** without a visible pause after the hand ends. On a desktop with the JIT turned off the audit took about 190 ms a hand (36 ms with the JIT); since Pro values each ready wait with the scorer (December 2026), recomputing a hand's bot moves took 212 ms against 206 with the JIT off and 30 ms against 31 with it. Note how long the sheet takes on the low-end Android phone.
- [ ] **Grading in "Your mistakes".** Open a hand review that grades one of your own discards a mistake (a Beginner habit: throw a tile that leaves the hand further from ready), then open Learn → Your mistakes on the low-end Android phone. Answer the position: the verdict must appear without a visible pause. Grading one answer took 2.6 ms on average (14 ms at most) in Node and, with V8's JIT turned off, 20 ms on average and 105 ms at most, over 150 kept positions (docs/ARCHITECTURE.md); the slowest were mid-hand (about 30 to 50 tiles left to draw), so answer at least one position from the middle of a hand, and note how long each takes on the phone. **Opening Learn with a full list:** with 50 positions kept (play and review Beginner-style hands until 50 positions are kept: the Learn card shows 50 due on the day they are kept; or load a saved list), open Learn and go back several times: the screen must open without a pause (reading 50 entries took 5 to 10 ms in Node with the JIT off). Then check the card on Learn shows the right number due, that a position answered right does not come back the same day, and that the list survives a force-quit.
