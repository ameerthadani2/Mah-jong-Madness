# Taiwanese 16-tile Mahjong — rules as implemented

## Flow

* 144 tiles; each player holds 16, the dealer draws a 17th to start. Winning hand = 5 sets + 1 pair.
* Bonus tiles (梅蘭竹菊春夏秋冬) are set aside on draw and replaced from the back of the wall.
* The last 16 tiles are never drawn (configurable). If nobody wins by then: 流局, dealer keeps the deal (configurable).
* A replacement, for a flower or for a kong, comes from the back of the wall but counts against the same 16: it is drawn only while a live tile is left. So:
  * a flower drawn as the last live tile is set aside and the hand ends at once as a 流局, with no replacement. The flower still counts: if it is a player's eighth it wins 八仙過海, and if another player holds the other seven they take it for 七搶一 (both below), and the hand ends as that win instead;
  * a flower drawn as a replacement when no live tile is left ends the hand the same way. A kong whose replacement is such a flower is made, and the hand is a 流局;
  * a replacement can be the last live tile: a win on it is 海底撈月 as well as 槓上開花 or 花上自摸;
  * a kong is not declared when no live tile is left to replace it, and the last discard (河底) can be won on but not called (below).
* On a discard: 胡 > 碰/槓 > 吃. Chi only by the next player (and only when 吃 is allowed: see Rule options). If two can win, the nearest in turn order wins (or all, if 一炮多響 is on). With 過水 on, a player who passes a discard they could have won on cannot win on a discard until their own next draw.
* Kongs: 暗槓 (4 in hand), 明槓 (3 in hand + discard), 加槓 (add to your pong). Each draws a replacement from the back. 加槓 can be robbed (搶槓).
* A 暗槓 or 加槓 is declared only on a turn in which you drew a tile: from the wall, from the deal (the dealer's first turn) or as a kong replacement. A turn that began with a 吃 or 碰 ends with a discard and offers no kong; the kong can be declared on a later turn, after a draw. A kong also needs a replacement tile left to draw.
* Dealer keeps the deal after winning or a drawn hand; otherwise the deal passes. After 4 passes the prevailing wind advances. A match defaults to 16 dealer rotations (一將, 4 winds).

## Payment

`points = 底 + 台 × 台值` (default 底100 / 台20).
* 自摸: each of the three others pays.
* 放槍: only the discarder pays; a 搶槓 win is paid by the robbed seat alone.
* Dealer 台 (1) and streak 台 (2 per 連莊) apply to any payment the dealer is part of. A table that sets either to 0 sees no 0-台 莊家 or 連莊 line on the result.
* `maxTai` (封頂) caps the hand's own 台; dealer and streak 台 are added after the cap, so a capped hand still pays the dealer bonus.

## 台 table

| 台 | Key | Name | Condition |
| --- | --- | --- | --- |
| 1 | `self_draw` | 自摸 | Win on own draw |
| 1 | `concealed` | 門清 | No exposed sets (concealed kongs allowed), won by discard |
| 3 | `concealed_self_draw` | 門清自摸 | Concealed and self-drawn (replaces the two above) |
| 1 | `single_wait` | 獨聽 | Exactly one live kind completes the hand (a kind is dead when your own concealed tiles and melds hold all four copies); not with 全求人/半求人 or a limit deal |
| 2 | `all_chows` | 平胡 | 5 chows, non-honour pair, no flowers, not self-drawn, and the winning tile completes a two-sided (兩面) chow: no 單騎/嵌張/邊張 |
| 4 | `all_pongs` | 碰碰胡 | 5 pongs/kongs; absorbed by 字一色 |
| 4 | `half_flush` | 混一色 | One suit + honors |
| 8 | `full_flush` | 清一色 | One suit only |
| 16 | `all_honors` | 字一色 | Honors only |
| 4 | `small_three_dragons` | 小三元 | 2 dragon pongs + dragon pair (dragon pongs still score) |
| 8 | `big_three_dragons` | 大三元 | 3 dragon pongs (individual dragon 台 not added) |
| 8 | `small_four_winds` | 小四喜 | 3 wind pongs + wind pair |
| 16 | `big_four_winds` | 大四喜 | 4 wind pongs (individual 門風 / 圈風 台 not added) |
| 2/5/8 | `three/four/five_concealed` | 三/四/五暗刻 | Concealed pongs, a 暗槓 included (a pong completed by the winning discard is not concealed) |
| 1 | `dragon_*` | 中 / 發 / 白 | Each dragon pong |
| 1 | `seat_wind` | 門風 | Pong of your seat wind |
| 1 | `round_wind` | 圈風 | Pong of the prevailing wind |
| 1 | `seat_flower` / `seat_season` | 正花 | Bonus tile matching your seat (東1 南2 西3 北4) |
| 2 | `four_flowers` / `four_seasons` | 花槓 | All four of a bonus set (it already holds the seat's own one: no separate 正花) |
| 8 | `eight_flowers` | 八仙過海 | Instant win the moment you bank all eight bonus tiles (at the deal or mid-hand); paid as 自摸. It and 七搶一 score 8 台 and the dealer items only (no hand, flower or situation items); `maxTai` caps the 8 |
| 8 | `seven_rob` | 七搶一 | Holding seven bonus tiles, you take the eighth when another seat banks it; only that seat pays |
| 2 | `full_begging` | 全求人 | Five exposed sets (a concealed kong does not count), won on a discard for the pair; absorbs 獨聽 |
| 1 | `half_begging` | 半求人 | Five exposed sets, self-drawn pair; absorbs 獨聽, stacks with 自摸 |
| 1 | `after_kong` | 槓上開花 | Win on a kong replacement tile (a flower drawn as the replacement still counts as 槓上開花) |
| 1 | `after_flower` | 花上自摸 | Win on a flower replacement tile |
| 1 | `rob_kong` | 搶槓 | Win on a tile added to a pong |
| 1 | `last_tile_draw` / `last_tile_discard` | 海底撈月 / 河底撈魚 | Last drawable tile / its discard (the 河底 discard can only be won on, not called) |
| 24 / 16 / 16 | `tianhu` / `dihu` / `renhu` | 天胡 / 地胡 / 人胡 | 天胡: the dealer wins on the deal itself (the 17 tiles dealt, before any call). 地胡: a non-dealer wins by self-draw on their first draw. 人胡: a non-dealer who has not yet drawn wins on the dealer's first discard. Any call made by anyone earlier in the hand voids 地胡 and 人胡: a 吃, a 碰 or a kong of any kind, a 暗槓 included (so a dealer who declares a 暗槓 before the first discard ends both, and a win on the replacement tile is 槓上開花, not 天胡). Values come from `heavenlyTai` / `earthlyTai` / `humanlyTai` (0 turns one off). A limit deal absorbs 門清/自摸/門清自摸, 獨聽, 平胡, 槓上開花/花上自摸 and 海底/河底; pattern hands, value pongs, flowers and dealer 台 still add |
| 1 | `dealer` | 莊家 | Dealer involved in the payment |
| 2×n | `dealer_streak` | 連n拉n | Dealer streak |
| 1 | `no_flowers` | 無花 | Optional, off by default |
| `liguTai` | `ligu` | 嚦咕嚦咕 | Optional, off by default: seven pairs and a triplet, fully concealed (see below) |
| `straightTai` | `pure_straight` | 一條龍 | Optional, off by default: 123, 456 and 789 of one suit as three chows in hand, none taken by 吃 (see below) |
| `tripleChowTai` | `triple_chow` | 三色同順 | Optional, off by default: the same chow in 萬, 筒 and 條, three chows in hand, none taken by 吃 (see below) |

## How the scorer is checked

`packages/engine/test/scoring_oracle.test.ts` checks the scorer and the settlement against an independent oracle, `packages/engine/test/helpers/oracle.ts`, written from this document and not from `scoring.ts`: it shares only the tile numbering, and finds sets, waits and items in its own way. From fixed seeds it generates

* 40,000 ordinary wins (self-drawn or on a discard) built to reach every item of the 台 table above at least 200 times, 嚦咕嚦咕 and 無花 included;
* 16,000 win situations, 1,600 each of 槓上開花, 花上自摸, 搶槓, 海底撈月, 河底撈魚, 天胡, 地胡, 人胡, 八仙過海 and 七搶一, mixed with ordinary items (a replacement-tile win can also be the last tile, and a limit deal can follow a flower replacement);
* random rule values on every win: 底 and 台值, 封頂 (half the wins), 莊家 and 連莊 台 (0 to 8), the limit-deal values (0 included), 無花 and 嚦咕嚦咕; any seat may be dealer, with a streak of 0 to 6;
* 20,000 wins at tables that score 一條龍 and 三色同順 (each at 1 to 16 台, or now and then 0), most of them built around one pattern, both, a near miss (one chow shifted, or moved to another suit) or the pattern stacked as three pongs (111 222 333 is also 123 three times). Each pattern is scored more than 1,500 times and both together more than 400 times; more than 3,000 of the wins have a chow of the pattern exposed by 吃, and the stacked hands score the chows several hundred times and the pongs several hundred times. 500 of these wins are also played through the game. The other runs leave both options at 0 and draw the same wins as before the options existed.

For each win the engine's items, its shown 台 and its payments (who pays, how many 台, how many points) must equal the oracle's; about 16,000 of the wins go over the cap (about 4,000 of them at tables that score 一條龍 and 三色同順), several hundred of them with 連莊 台 on top. A further 2,000 ordinary wins are played through the game (`finishWin`), and the payments and score changes it records must match too. Those cases hand the situation to the scorer; `test/win_detection.test.ts` checks how the game detects it. Each situation is played through the game from a constructed wall or deal, with no flag set by hand: 搶槓; 槓上開花 on the replacement of a 暗槓, a 明槓 and a 加槓, and when a flower is drawn as the replacement; 花上自摸; 海底撈月 and 河底撈魚, and that nobody may call the 河底 discard though they could call it earlier; 天胡, 地胡 and 人胡, and a 碰 or a 暗槓 that voids them; 八仙過海 and 七搶一, at the deal and mid-hand. The win the game records must equal the oracle's for the situation the test set up. Where this document left a reading open (大四喜 and the wind pongs, 花槓 and 正花, a 暗槓 as an 暗刻, what a flower win scores, who pays for 搶槓) the table now states it.

Not implemented: 七對子 and 十三么. 七對子 cannot be a 16-tile winning hand, and no Taiwanese table rule was found for a 16-tile 十三么 (see "七對子 and 十三么" below). Three hands and patterns some tables play are optional table rules, off by default: 嚦咕嚦咕 (seven pairs and a triplet, the 16-tile pairs hand), 一條龍 and 三色同順. With 嚦咕嚦咕 off, a hand must be five sets and a pair.

## 嚦咕嚦咕 (optional)

A table that sets `liguTai` above 0 plays 嚦咕嚦咕 as well as five sets and a pair.

- **The hand.** Seven pairs and one triplet: seventeen tiles with the winning tile, fully concealed. Any 吃, 碰 or kong, a 暗槓 included, makes it impossible. Four identical tiles never count as two pairs. Flowers are bonus tiles as always and take no part.
- **Winning.** The engine accepts it everywhere it accepts a normal hand, through one check (`isWinningHand` in `hand.ts`): self-draw, a discard (一炮多響 and 過水 as usual), robbing a kong, and 天胡 / 地胡 / 人胡 under their usual conditions. Robbing a kong cannot happen in practice: the hand always waits on a kind it already holds, and an added kong holds all four copies.
- **Scoring.** `liguTai` 台 for the hand (`ligu`), which includes 門清: no separate 門清 or 門清自摸, and a self-drawn 嚦咕嚦咕 adds the ordinary 自摸 1 台. It adds to 混一色 or 清一色; to the triplet's 台 when the triplet is a dragon (中 / 發 / 白) or a value wind (門風, 圈風); to 莊家 and 連莊; to flowers (and 無花 when the table scores it); to 海底撈月 / 河底撈魚 and 花上自摸. It is never won by 搶槓: a ready 嚦咕嚦咕 holds at least one copy of every tile it waits on, so a 加槓 of that tile (three in another player's 碰 and the fourth added) would need a fifth copy. It takes no wait 台 (邊張, 中洞, 單吊, 獨聽) and none of the shape items (平胡, 碰碰胡, the 暗刻 counts). It is a pattern hand, so 天胡 / 地胡 / 人胡 add to it and absorb what they absorb for any hand (the 自摸, 花上自摸 and 海底 / 河底). `maxTai` caps it like any hand, with the dealer 台 outside the cap.
- **Both readings.** A hand that is also five sets and a pair (for example 11 22 33 444 55 77 88 99 in one suit) is scored both ways and keeps the better total before the cap; on a tie it keeps the five-set reading.
- **Waits.** With the rule on, the tiles that would complete 嚦咕嚦咕 count as waits wherever the engine lists a hand's winning tiles: eight pairs wait on all eight kinds, six pairs with a triplet and a single wait on the single. The coach and the table then say "ready" for such a hand, and the extra waits count when deciding 獨聽 for a five-set win. With the rule off nothing about waits changes.
- **Bots and the coach.** With the rule on, every bot tier and the coach play for 嚦咕嚦咕 as well as five sets and a pair while the hand has no melds. They measure both distances to ready (`liguShanten` and `liguPath` in `hand.ts`) and follow 嚦咕嚦咕 when it is more than one step nearer (Beginner: more than three, since its loose play almost never finishes one): five sets and a pair can also be built from other players' discards, so at equal or nearly equal distance it is the faster hand. While they follow it they keep its tiles (a tile that pairs a single or makes the triplet counts as useful), and they call a 吃, 碰 or kong only when that leaves the hand strictly closer to ready. Beginner keeps its random mistakes and still sometimes grabs a claim that does not set it back. The coach's "tiles from ready" line and its discard reason name 嚦咕嚦咕 when that is the hand it counts towards. The bots take every legal win, as always. Measured figures are in `docs/ARCHITECTURE.md`. With the rule off nothing about the bots or the coach changes.

## 一條龍 and 三色同順 (optional)

Neither pattern is on the 台 chart this document follows, and by the search summaries below neither is on the common Taiwanese 16-tile charts. Tables that score them are reported to do so as a house rule, at values that differ. So each is a table option, off by default and in every preset: `straightTai` and `tripleChowTai` give its 台, and 0 means the pattern is not scored.

- **What the sources say, and how far it was checked.** Everything in this item comes from web-search summaries. The pages themselves (a 台數計算 page on uptogo.com.tw and Chinese Wikipedia among them) could not be opened from the machine this was written on, so none of them was read at the source. Check them before relying on a value. As summarised: house charts give 一條龍 2 台 on some and 3 台 on others. One summary credits a 台數計算 page about 明星3缺1, a Taiwanese online game, with 3 台 for 一條龍 and a rule that the nine tiles must not come from a 吃, 碰 or 槓; later searches found no page that confirms this. Chinese Wikipedia's article on 一條龍 is summarised as saying that Hong Kong and Taiwanese mahjong have no such pattern. 三色同順 is a Japanese pattern (2 han); mahjong wikis are summarised as listing it as absent from Taiwanese mahjong, and the few Taiwanese house charts found that list it give 2 台. No source found gives a different value for a fully concealed hand.
- **The hands.** 一條龍: 123, 456 and 789 of one suit, as three chows (`pure_straight`). 三色同順: the same chow in 萬, 筒 and 條, for example 345 of each (`triple_chow`).
- **Chows in hand only.** For both patterns, each of the three chows must be in the hand, not exposed by 吃. This is the engine's choice: it is the stricter reading, and the only explicit Taiwanese condition found (the unconfirmed 明星3缺1 summary, above) says the same. The chow the winning tile completes counts, self-drawn or on a discard: a win is not a 吃. The hand's other sets may be exposed. The value is the same whether or not the whole hand is concealed; 門清 already pays for that. Japanese rules count an exposed chow at one han less; that reading is not offered.
- **Values.** The range is 0 to 16 台. Suggested: 一條龍 2 or 3, 三色同順 2. 16 is the most any fixed pattern scores (字一色, 大四喜), and no source found puts a chow pattern near it.
- **Scoring.** Each adds its 台 to every other item: the flushes, 平胡, 門清 and 自摸, the 暗刻 counts, 獨聽, a limit deal (天胡 / 地胡 / 人胡), flowers and the dealer 台. Five sets hold each pattern at most once. A hand can hold both (123 456 789 of one suit with 123 of the other two) and then scores both. `maxTai` caps them like any item.
- **Several readings.** The scorer tries every way to split the hand into sets and keeps the best total before the cap, as for any hand. The readings can differ in more than the pattern. Take 111 222 333 456 789 of one suit, won on a discarded 4. Read as pongs, it has three concealed pongs (三暗刻, 2 台). Read as chows, it is 123 three times with 一條龍, and it also earns 平胡 (2 台) when the pair is not an honour and the hand holds no flower. With 東 as the pair, or with a flower, there is no 平胡: the hand scores as the chows when 一條龍 is worth more than 2 台 and as the pongs when it is worth less, and at 2 台 the total is the same either way. With 5 筒 as the pair and no flower, the chows earn 平胡 as well: they score more whenever the table scores 一條龍, and tie with the pongs when it does not. 123 456 777 999 88 of one suit has no reading with 789, so no 一條龍.
- **Not these.** A straight across suits (123 萬, 456 筒, 789 條) is not 一條龍. 234 萬, 234 筒 and 345 條 is not 三色同順, and neither is the same chow twice in two suits.
- **Bots and the coach.** They do not aim for either pattern; a hand that happens to hold one scores it. With both options on, every tier makes exactly the moves it makes with them off, and only the scores change (measured in `docs/ARCHITECTURE.md`).

## 七對子 and 十三么

Neither is played, and neither is an option.

- **七對子 (seven pairs)** is fourteen tiles. A 16-tile winning hand has seventeen, so seven pairs cannot be a winning hand here, and eight pairs leave a seventeenth tile over. The 16-tile pairs hand is 嚦咕嚦咕, seven pairs and a triplet, which a table can play (above).
- **十三么 (thirteen orphans)** is a 13-tile hand: one each of the thirteen terminals and honours, and one of them again. The 台 chart this document follows does not list it. Search summaries of Taiwanese charts and guides (not read at the source, as for 一條龍 above) say the 16-tile game has no such hand. They place the 16-tile form they describe (the thirteen, one of them again, and one more set) in 港式台灣牌, a Hong Kong game played with 16 tiles, at values from 80 番 to 100 台, on scales unlike the Taiwanese 台. No Taiwanese table rule found gives it a value, so the engine does not invent one.

## Rule options

Every table plays one `RuleSet` (`packages/engine/src/rules.ts`). The defaults below are `DEFAULT_RULES`; the ranges are `RULE_LIMITS`. Rules that arrive from outside (a club's saved rules, a create-table request) pass through `sanitizeRules`: unknown keys are dropped, numbers are truncated and clamped to the range, and anything else keeps the default. The house-rule editor in the app (Settings, and a club's rules) offers the options players argue about (底 and 台, the cap, the dead wall, the match length, speed, the on/off rules, the limit-deal values and the optional hands and patterns); the 台 of every other pattern in the table above is fixed in `scoring.ts`.

| Key | Default | Range | Meaning |
| --- | --- | --- | --- |
| `basePoints` | 100 | 0 to 5,000 | 底: points per payment before 台 |
| `taiPoints` | 20 | 0 to 2,000 | Points per 台 |
| `maxTai` | 0 | 0 to 64 | 封頂: cap on the hand's own 台; 0 means no cap (dealer and streak 台 are added after it) |
| `deadWallSize` | 16 | 0 to 32 | Tiles left undrawn at the end of the wall; the hand is a 流局 when only these remain |
| `dealerTai` | 1 | 0 to 8 | 莊家 台 on any payment the dealer is part of |
| `dealerStreakTai` | 2 | 0 to 8 | Extra 台 per consecutive dealer hand (連N拉N) |
| `drawKeepsDealer` | on | on / off | A 流局 keeps the dealer and adds to the streak |
| `allowChi` | on | on / off | 吃 from the player on your left; off means no chi at all |
| `multipleWinners` | off | on / off | 一炮多響: everyone who can win on a discard wins; off, the nearest in turn order does |
| `passRule` | off | on / off | 過水: after passing a discard you could have won on, no win on a discard until you draw again |
| `noFlowerTai` | off | on / off | Score 無花 as 1 台 |
| `handsPerMatch` | 16 | 1 to 64 | Dealer rotations in a match (16 is one 將: four winds of four dealers; 連莊 hands do not count) |
| `speed` | `normal` | `relaxed`, `normal`, `fast`, `turbo`, `hyper` | A named clock preset: 30 s + 60 s bank, 15 + 30, 10 + 20, 7 + 10, 4 + 0 |
| `turnSeconds` | 15 | 3 to 120 | Seconds for each action before the time bank starts |
| `timeBankSeconds` | 30 | 0 to 300 | Extra seconds a player may spend across a hand once the turn clock has run out |
| `startingPoints` | 0 | 0 to 1,000,000 | Points each player starts a match with (display and club standings only) |
| `heavenlyTai` | 24 | 0 to 64 | 台 for 天胡; 0 switches it off (the win is then scored on its own items) |
| `earthlyTai` | 16 | 0 to 64 | 台 for 地胡; 0 switches it off |
| `humanlyTai` | 16 | 0 to 64 | 台 for 人胡; 0 switches it off |
| `liguTai` | 0 | 0 to 64 | 台 for 嚦咕嚦咕 (seven pairs and a triplet); 0, the default, means the hand is not played. Every preset keeps it off |
| `straightTai` | 0 | 0 to 16 | 台 for 一條龍 (123, 456 and 789 of one suit, chows in hand); 0, the default, means it is not scored. Every preset keeps it off |
| `tripleChowTai` | 0 | 0 to 16 | 台 for 三色同順 (the same chow in all three suits, chows in hand); 0, the default, means it is not scored. Every preset keeps it off |
