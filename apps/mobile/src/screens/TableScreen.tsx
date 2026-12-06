/**
 * The table. This screen owns the state (session, selection, reactions, call-outs, the result hold) and
 * composes the pieces in components/table: TableHud, Felt, HandRail, ActionBar, CoachPanel, CallBanner
 * and ResultSheet. Layout rules live in components/table/layout.ts; sounds in src/audio.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '../components/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hintFor, kindOf, legalActions, viewToState, WINDS, type Action, type GameState, type Hint, type TileId } from '@mjm/engine';
import { useApp, useHardwareBack } from '../app-state';
import { useConnection, useSession, useTableEvents } from '../game/useTable';
import { nextFadeDelay } from '../logic/fade';
import { BOT_NAME_SLOT, botNamer, withBotLabels } from '../logic/seatName';
import { justReturned, RETURNED_NOTICE_MS } from '../logic/back';
import { colors, fonts, nameFont } from '../theme';
import { Tile } from '../components/Tile';
import { Compass, meldSizes } from '../components/TableParts';
import { withShownSets } from '../logic/shownView';
import type { Relation } from '../components/table/hudSpeech';
import type { SeatReaction, SeatReactionKind } from '../components/SeatMotion';
import { Button, P } from '../components/Ui';
import { Icon } from '../components/Icons';
import { Emote } from '../components/Emotes';
import { ActionBar } from '../components/table/ActionBar';
import { CallBanner, WinReveal, type Callout } from '../components/table/CallBanner';
import { Felt, type PlateProps } from '../components/table/Felt';
import { HandRail } from '../components/table/HandRail';
import { CoachBar, CoachSheet } from '../components/table/CoachPanel';
import { DiscardsSheet } from '../components/table/DiscardsSheet';
import { ACTION_STRIP_H, ACTION_STRIP_PAD, COACH_OVER_RAIL, COMPACT_NARROW_DOCK, coachBarLines, pinnedCoachFace, portraitCoachStatus, slopFor, tableLayout } from '../components/table/layout';
import { fitHand } from '../display/tableFit';
import { useDisplayScale } from '../display/DisplayScale';
import { SCALE_STEPS, TILE_SCALES } from '../display/scale';
import { RESULT_HOLD_MS } from '../components/table/feel';
import { MatchOverSheet, ResultSheet } from '../components/table/ResultSheet';
import { TableHud } from '../components/table/TableHud';
import { LeaveSheet } from '../components/table/LeaveSheet';
import { ClockAnnouncer, ClockTicker } from '../components/table/ClockParts';
import { announce, useAnnounce } from '../components/table/announce';
import type { TurnClock } from '../components/table/turnClock';
import { exitPlan, type ExitChoice } from '../components/table/exit';
import { celebrationFor } from '../components/table/celebrate';
import { tableError } from '../components/table/tableErrors';
import { forgetsTable, linkCopy, linkNotice } from '../logic/reconnect';
import { autoClaimed, autoDiscarded, callHaptic, plateScore, resultHaptic, type Haptic } from '../components/table/feedback';
import { useTapHint } from '../components/table/useTapHint';
import { tileLabel } from '../components/table/tileLabel';
import { WinCelebration } from '../components/Celebrations';
import { useSfx, type TableEvent } from '../audio';

import * as Haptics from 'expo-haptics';
import { emoteName, EMOTES, isQuickChatId, isTableEmoteId, QUICK_CHATS, quickChatText, TableThemeContext, themeById } from '../themes';
import { emoteChoices } from '../monetisation/equipped';
import { useOwnedEquipped } from '../monetisation/useEquipped';
import { useT } from '../i18n';
import { ReportPlayerSheet } from '../components/ReportPlayerSheet';
import { hideBlocked, useBlockedIds } from '../api/blocks';
import { httpBase } from '../api/http';
import { useAuth } from '../auth/AuthProvider';
import { pollRatingChange } from '../logic/tableRating';
import type { ReportTarget } from '../legal/reports';
import { SupportLink } from '../components/SupportLink';

/** How long an emote bubble and a chat line stay on screen. */
const EMOTE_MS = 3500;
const CHAT_MS = 6000;

/** Hands whose result has already been celebrated (survives the table screen remounting). */
const celebratedHands = new Set<string>();

/** Claims, wins and a deal-in buzz (expo-haptics; a no-op where the device has none). */
function buzz(h: Haptic | null): void {
  if (!h) return;
  const p =
    h === 'claim' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
    : h === 'win' ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  void p.catch(() => undefined);
}

/** How long a resumed table says that its damaged saved rules were replaced by the defaults. */
const RULES_RESET_NOTICE_MS = 8000;
/** How long the "discarded for you" notice stays up after a turn timeout. */
const AUTO_DISCARD_NOTICE_MS = 3500;
/** How long the table says it made the hand's tiles smaller to fit the screen. */
const SMALLER_NOTICE_MS = 5000;

/** Keys for call-outs and seat reactions, unique across table screens so a remounted portrait never mistakes a new event for one it played. */
let eventKey = 0;

const REACTION: Record<'chi' | 'pong' | 'kong', SeatReactionKind> = { chi: 'chow', pong: 'pong', kong: 'kong' };

export function TableScreen() {
  const app = useApp();
  const equipped = useOwnedEquipped();
  const { t, locale } = useT();
  const session = app.session;
  // Bot seats carry the app's own label in the reader's language (src/logic/seatName.ts).
  const tableState = useSession(session);
  const botLabel = t('common.botName', { name: BOT_NAME_SLOT });
  // (Drawn with any set that is not one left out: the client's intake refuses such a view, logic/shownView.ts.)
  const state = useMemo(() => (tableState ? withShownSets(withBotLabels(tableState, botNamer(botLabel))) : null), [tableState, botLabel]);
  const conn = useConnection(session);
  const sfx = useSfx();
  const { tileScale, osScale } = useDisplayScale();
  const { width: winW, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const width = winW - insets.left - insets.right;
  const [selected, setSelected] = useState<TileId | null>(null);
  // The coach is a practice aid: offline bot tables only, never at an online table with other people.
  const coachAllowed = session?.mode === 'local';
  // Online only: a long press on an opponent's portrait opens the report sheet (bots and the local table have no one to report).
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  // Players this account blocked: their chat lines and emotes are not shown (src/api/blocks.ts).
  const auth = useAuth();
  const blocked = useBlockedIds(session?.mode === 'online' && auth.user ? { base: httpBase(app.signalUrl), auth: auth.client } : null, session?.mode === 'online' ? (auth.user?.id ?? null) : null);
  // After a quick match: the quick-match rating and its change on the match-over card, once the server has applied the match.
  const quickOver = session?.mode === 'online' && session.quickMatch === true && state?.matchOver === true && !!auth.user;
  const [ratingChange, setRatingChange] = useState<{ rating: number; change: number } | 'pending' | null>(null);
  const ratingRoom = session?.roomCode;
  useEffect(() => {
    if (!quickOver || !ratingRoom) return;
    let cancelled = false;
    setRatingChange('pending');
    void pollRatingChange(() => auth.client.getTableRating(), ratingRoom, { cancelled: () => cancelled }).then((r) => {
      if (!cancelled) setRatingChange(r);
    });
    return () => {
      cancelled = true;
    };
  }, [quickOver, ratingRoom, auth.client]);
  const [coachWanted, setCoachOpen] = useState(app.settings.coach);
  const coachOpen = coachAllowed && coachWanted;
  // The coach's sheet (everything it says), opened from its bar or panel.
  const [coachSheet, setCoachSheet] = useState(false);
  // The table's discards (every seat's whole pond), opened from an opponent's seat on the felt with that seat first.
  const [discardsFor, setDiscardsFor] = useState<1 | 2 | 3 | null>(null);
  const [emotePicker, setEmotePicker] = useState(false);
  // Portrait: how many steps the hand has been made smaller this deal, for a felt that was too short (see below), and the
  // notice that says so.
  const [squeeze, setSqueeze] = useState({ key: '', steps: 0 });
  const [smallerNotice, setSmallerNotice] = useState<number | null>(null);
  const toldSmallerAtDeal = useRef(false);
  useEffect(() => {
    if (smallerNotice === null) return;
    const id = setTimeout(() => setSmallerNotice((k) => (k === smallerNotice ? null : k)), SMALLER_NOTICE_MS);
    return () => clearTimeout(id);
  }, [smallerNotice]);
  // Landscape at Normal tiles: where my plate column starts over the felt's corner (HandRail), so the left seat ends above it.
  const [plateTop, setPlateTop] = useState<number | null>(null);
  // Portrait: the action strip's width inside its padding (measured).
  const [stripW, setStripW] = useState(0);
  // The red exit icon asks first (components/table/exit.ts): only "Abandon table" forgets the table.
  const [leaveAsk, setLeaveAsk] = useState(false);
  // Android's Back key asks the same question (src/logic/back.ts); once the match is over there is nothing to keep.
  useHardwareBack(() => (state?.matchOver ? leave() : setLeaveAsk(true)));
  const theme = themeById(app.settings.tableTheme);
  // Re-render once when the next emote bubble or chat line is due to fade, rather than on a fixed tick.
  const [fadeTick, forceTick] = useState(0);
  useEffect(() => {
    const delay = nextFadeDelay(Date.now(), [
      { at: (state?.emotes ?? []).map((e) => e.at), ttl: EMOTE_MS },
      { at: (state?.chat ?? []).map((c) => c.at), ttl: CHAT_MS },
    ]);
    if (delay === null) return;
    const id = setTimeout(() => forceTick((n) => n + 1), delay + 20);
    return () => clearTimeout(id);
  }, [state?.emotes, state?.chat, fadeTick]);
  // The turn clock is handed down once per turn; only the leaf components that show it count it down.
  const deadline = state?.deadline ?? null;

  const view = state?.view ?? null;
  const mySeat = state?.seat ?? 0;
  const local: GameState | null = useMemo(() => (view ? safeState(view) : null), [view]);
  const actions: Action[] = useMemo(() => (local ? safeActions(local, mySeat) : []), [local, mySeat]);
  // While the coach is on it always has something to say, "Hand over" included, so it never leaves the screen while
  // its button shows it on.
  const hint: Hint | null = useMemo(() => (coachOpen && local ? safeHint(local, mySeat) : null), [coachOpen, local, mySeat]);
  // The sheet closes with the coach, and when the hand ends (the result comes next).
  const handOver = local?.phase === 'ended';
  useEffect(() => {
    if (!hint || handOver) setCoachSheet(false);
  }, [hint, handOver]);
  // The discards sheet closes when the hand ends too.
  useEffect(() => {
    if (handOver) setDiscardsFor(null);
  }, [handOver]);

  // Progress bookkeeping once per finished hand (keyed in persisted progress so remounts never double count).
  useEffect(() => {
    if (!state?.lastResult || !state.lastAudit) return;
    const key = `${state.lastAudit.matchId}:${state.lastAudit.handNumber}`;
    const won = state.lastResult.type === 'win' && state.lastResult.wins.some((w) => w.seat === mySeat);
    app.setProgress((p) => (p.lastCountedHand === key ? p : { ...p, lastCountedHand: key, handsPlayed: p.handsPlayed + 1, handsWon: p.handsWon + (won ? 1 : 0) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.lastResult]);

  // Buzz when it becomes our move.
  const myMove = actions.length > 0;
  useEffect(() => {
    if (myMove) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    if (!myMove) setSelected(null);
  }, [myMove]);

  // Table events: sounds, the centre call-out and the seat reactions (call-outs for claims, a celebration
  // for winners, a shake for the discarder).
  const [reactions, setReactions] = useState<Record<number, SeatReaction>>({});
  const fire = (seat: number, kind: SeatReactionKind) => setReactions((r) => ({ ...r, [seat]: { kind, key: ++eventKey, at: Date.now() } }));
  const [callout, setCallout] = useState<Callout | null>(null);
  useTableEvents(state, (events: TableEvent[]) => {
    sfx.playEvents(events);
    buzz(callHaptic(events, mySeat));
    for (const e of events) if (e.type === 'call' && e.call !== 'hu' && e.call !== 'selfdraw') fire(e.seat, REACTION[e.call]);
    const last = [...events].reverse().find((e) => e.type === 'call');
    if (last && last.type === 'call') setCallout({ call: last.call, seat: last.seat, key: ++eventKey });
  });

  // Hold the result sheet back so the call-out and the winner's face-up hand are seen first — once per hand,
  // so coming back from the review or fair-play screen shows the results straight away.
  const resultKey = state?.lastResult && state.lastAudit ? `${state.lastAudit.matchId}:${state.lastAudit.handNumber}` : null;
  const [showResult, setShowResult] = useState(() => resultKey !== null && celebratedHands.has(resultKey));
  useEffect(() => {
    const res = state?.lastResult;
    if (!res) {
      setShowResult(false);
      return;
    }
    if (resultKey && celebratedHands.has(resultKey)) {
      setShowResult(true);
      return;
    }
    if (resultKey) celebratedHands.add(resultKey);
    buzz(resultHaptic(res, mySeat));
    if (res.type === 'win') {
      for (const w of res.wins) {
        fire(w.seat, w.selfDrawn ? 'selfdraw' : 'win');
        if (!w.selfDrawn && w.fromSeat !== undefined) fire(w.fromSeat, 'dealin');
      }
    }
    const timer = setTimeout(() => setShowResult(true), res.type === 'win' ? RESULT_HOLD_MS.win : RESULT_HOLD_MS.draw);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.lastResult]);

  // A turn timeout that discarded for the player gets a short notice (and a buzz), never a silent tile leaving the hand.
  // (testID "auto-discard-notice" is kept for both kinds: the e2e and probes look for it.)
  const sentDiscard = useRef(false);
  const pond = useRef<{ hand: number; count: number } | null>(null);
  const [autoNotice, setAutoNotice] = useState<{ tile: number; key: number } | { call: 'chi' | 'pong' | 'kong'; key: number } | null>(null);
  const myPond = view ? view.players[mySeat]?.discards : undefined;
  useEffect(() => {
    if (!view || !myPond) return;
    const next = { hand: view.handNumber, count: myPond.length };
    if (autoDiscarded(pond.current, next, sentDiscard.current)) {
      setAutoNotice({ tile: myPond[myPond.length - 1], key: ++eventKey });
      buzz('dealin');
    }
    if (!pond.current || next.count !== pond.current.count || next.hand !== pond.current.hand) sentDiscard.current = false;
    pond.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myPond?.length, view?.handNumber]);
  useEffect(() => {
    if (!autoNotice) return;
    const id = setTimeout(() => setAutoNotice((n) => (n && n.key === autoNotice.key ? null : n)), AUTO_DISCARD_NOTICE_MS);
    return () => clearTimeout(id);
  }, [autoNotice]);
  // The same for a meld the table made for the player: a Kong on a turn of their own that ran out. (An offer on
  // another seat's discard that runs out is passed, or taken when it is a win: the table opens no hand.)
  const sentClaim = useRef(false);
  const meldCount = useRef<{ hand: number; count: number } | null>(null);
  const myMelds = view ? view.players[mySeat]?.melds : undefined;
  useEffect(() => {
    if (!view || !myMelds) return;
    const next = { hand: view.handNumber, count: myMelds.length };
    const last = myMelds[myMelds.length - 1];
    if (autoClaimed(meldCount.current, next, sentClaim.current)) {
      const made = last.type;
      setAutoNotice({ call: made === 'chow' ? 'chi' : made, key: ++eventKey });
      buzz('dealin');
    }
    if (!meldCount.current || next.count !== meldCount.current.count || next.hand !== meldCount.current.hand) sentClaim.current = false;
    meldCount.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myMelds?.length, view?.handNumber]);
  const autoNoticeText = !autoNotice
    ? null
    : 'tile' in autoNotice
      ? t('table.autoDiscard', { tile: tileLabel(kindOf(autoNotice.tile as TileId), locale) })
      : t('table.autoClaim', { call: [t(`table.claimGloss.${autoNotice.call}`), t(`table.callout.${autoNotice.call}`)].filter(Boolean).join(' ') });
  useAnnounce(autoNoticeText, autoNotice?.key);
  // A resumed table whose saved rules were damaged plays on the defaults: it says so once, for a while.
  const [rulesReset, setRulesReset] = useState(!!session?.rulesReset);
  useEffect(() => {
    if (!rulesReset) return;
    const id = setTimeout(() => setRulesReset(false), RULES_RESET_NOTICE_MS);
    return () => clearTimeout(id);
  }, [rulesReset]);
  const rulesResetText = rulesReset ? t('table.rulesReset') : null;
  useAnnounce(rulesResetText, rulesReset ? 1 : 0);
  const tapHint = useTapHint();

  // Brought back from Review or Fair play because the next hand was dealt (src/logic/back.ts): say so, briefly.
  const [returned, setReturned] = useState(() => justReturned(app.screen, Date.now()));
  useEffect(() => {
    if (!returned) return;
    const id = setTimeout(() => setReturned(false), RETURNED_NOTICE_MS);
    return () => clearTimeout(id);
  }, [returned]);
  const returnedText = returned ? t('table.nextHandStarted') : null;
  useAnnounce(returnedText);

  // VoiceOver ignores the banners' live regions: announce them on iOS.
  // What the link banner says (src/logic/reconnect.ts): rejoining, or why this device has stopped for good.
  const notice = !state || state.matchOver ? null : linkNotice(conn, state);
  const ended = notice && notice !== 'reconnecting' ? { notice, copy: linkCopy(notice, 'table') } : null;
  const linkBanner = notice === 'reconnecting' ? t('table.connection.reconnectingTitle') : ended ? `${t(ended.copy.title)}. ${t(ended.copy.text)}` : null;
  useAnnounce(linkBanner);

  if (!session || !state) {
    return (
      <View style={styles.center}>
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>{t('table.noTable')}</Text>
          <Button title={t('table.home')} onPress={() => app.go({ name: 'home' })} />
        </View>
      </View>
    );
  }
  if (!view) {
    return (
      <View style={styles.center}>
        <View style={styles.notice}>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <Tile kind={31} size="md" />
            <Tile faceDown size="md" />
            <Tile kind={9} size="md" />
          </View>
          <Text style={styles.noticeTitle}>{t('table.shuffling')}</Text>
          <P dim style={{ textAlign: 'center' }}>
            {t(state.ceremony === 'idle' ? 'table.ceremony.idle' : state.ceremony === 'committed' ? 'table.ceremony.committed' : 'table.ceremony.revealed')}
          </P>
          <Button kind="ghost" title={t('table.leave')} onPress={() => setLeaveAsk(true)} />
        </View>
        <LeaveSheet visible={leaveAsk} online={session.mode === 'online'} quickMatch={session.quickMatch} onChoose={exit} />
      </View>
    );
  }

  const act = (a: Action) => {
    if (a.type === 'chi' || a.type === 'pong' || a.type === 'kong') sentClaim.current = true;
    if (a.type !== 'discard') sfx.sfx('tap');
    else {
      sentDiscard.current = true;
      tapHint.discarded();
    }
    session.client.act(a);
    setSelected(null);
  };
  function exit(choice: ExitChoice) {
    setLeaveAsk(false);
    const plan = exitPlan(choice, { quickMatch: session?.quickMatch });
    if (plan.closeSession) app.setSession(null, { keepSeat: plan.keepSeat });
    // A table the server no longer has (or will not let this account back to) is not offered on Home whichever way out is
    // taken: its record leaves the saved-table slot (kept a while, src/app-state.tsx).
    if (plan.forgetTable || (notice !== null && forgetsTable(notice))) app.setActiveSession(null);
    if (plan.goHome) app.reset({ name: 'home' });
  }
  // The match-over sheet's button: the table is done with. Every other way out (the exit icon, the result
  // sheet's "Leave table", the ceremony's Leave, Android's Back key) opens the exit sheet first.
  function leave() {
    exit('abandon');
  }

  const me = view.players[mySeat];
  const isDiscardPhase = view.phase === 'discard' && view.turn === mySeat;
  const canDiscard = isDiscardPhase && actions.some((a) => a.type === 'discard');
  const onTile = (tile: TileId) => {
    if (!canDiscard) return;
    if (selected === tile) act({ type: 'discard', tile });
    else {
      sfx.sfx('tap');
      setSelected(tile);
    }
  };

  // ---- Layout -------------------------------------------------------
  const L = tableLayout(width, height);
  // Settings → Display → Tiles grows the hand and my melds; portrait wraps into more rows, landscape moves my plate
  // and melds above the hand so it spans the whole width (tableFit.ts). In portrait, when that leaves the felt too
  // short for even the least of the seats (Felt's onShort, display/portraitFit.ts: Extra-large tiles, melds and a claim
  // strip on a small phone), and in short landscape when the centre column cannot hold a row of the across seat's pond
  // above the buttons (display/tableFit.ts fitCompactCentre), the hand and my melds step down a size at a time, for the
  // rest of the hand: never in the middle of a turn back up, so the tiles do not jump; the next deal starts from the
  // chosen size again.
  const squeezeKey = `${width}x${height}:${tileScale}:${view.handNumber}`;
  const squeezeSteps = squeeze.key === squeezeKey ? squeeze.steps : 0;
  const handScale = Math.max(1, tileScale - SQUEEZE_STEP * squeezeSteps);
  // (My sets as the felt lays them out: one that is not a set counts no tiles, components/TableParts.tsx `meldSizes`.)
  const mySets = meldSizes(me.melds).filter((n) => n > 0);
  const setTiles = mySets.reduce((n, k) => n + k, 0);
  const hand = fitHand(width, height, L, (me.hand ?? []).length, setTiles, mySets.length, handScale);
  const onFeltShort = () => {
    if (!(L.portrait || L.compact) || handScale <= 1) return;
    // A step that draws the hand no smaller gives the felt nothing (a 568x320 phone draws Extra-large and Large both 29 px
    // wide, a row of their own above the rail), and the felt, its height unchanged, would not ask again: take the next too.
    const handAt = (steps: number) => fitHand(width, height, L, (me.hand ?? []).length, setTiles, mySets.length, Math.max(1, tileScale - SQUEEZE_STEP * steps));
    let steps = squeezeSteps + 1;
    for (let next = handAt(steps); tileScale - SQUEEZE_STEP * steps > 1 && next.tile === hand.tile && next.wide === hand.wide && next.rows === hand.rows; next = handAt(steps)) steps++;
    setSqueeze({ key: squeezeKey, steps });
    // The table says so: every time in the middle of a hand, and the first time it happens at a deal (the felt of a small
    // phone, whose hand starts smaller every deal: portraitDealFits).
    const dealt = view.players.some((p) => p.discards.length > 0);
    if (dealt || !toldSmallerAtDeal.current) {
      toldSmallerAtDeal.current = true;
      setSmallerNotice(++eventKey);
      announce(smallerSays(Math.max(1, tileScale - SQUEEZE_STEP * steps)));
    }
  };
  // "Tiles made smaller to fit this screen: Large" (the size the hand is drawn at now).
  const smallerSays = (scale: number) => t('table.tilesSmaller', { size: t(`settings.display.${SCALE_STEPS[Math.max(0, TILE_SCALES.findIndex((s) => Math.abs(s - scale) < 0.01))]}`) });
  const smallerText = smallerNotice !== null && handScale < tileScale ? smallerSays(handScale) : null;

  const seatAt = (r: number) => (mySeat + r) % 4;
  const seatInfo = (seat: number) => state.seats.find((s) => s.seat === seat);
  const seatName = (seat: number) => seatInfo(seat)?.name ?? t('table.seat', { n: seat + 1 });
  const now = Date.now();
  const latestEmote = (seat: number) => {
    // Only an emote this app draws is shown; an id it does not know is never printed as text.
    const e = hideBlocked(state.emotes, state.seats, blocked).reverse().find((x) => x.seat === seat && now - x.at < EMOTE_MS && isTableEmoteId(x.emote));
    return e?.emote;
  };
  const rules = state.rules;
  const turnSeat = view.phase === 'discard' ? view.turn : null;
  const timerSeat = myMove ? mySeat : turnSeat;
  // My own move is counted by the table client's own clock (the turn, then the bank); another seat's by its deadline.
  const clock: TurnClock = { deadline, total: rules ? (state.inTimeBank ? rules.timeBankSeconds || 1 : rules.turnSeconds || 1) : 1, bank: state.inTimeBank, ...(myMove ? { own: session.client } : {}) };
  const plateProps = (seat: number): PlateProps => ({
    seat,
    info: seatInfo(seat),
    player: view.players[seat],
    dealerSeat: view.dealerSeat,
    isTurn: timerSeat === seat || turnSeat === seat,
    // During the hold the plates keep the score from before the hand; the result sheet rolls the change up.
    score: plateScore(view.scores[seat], state.lastResult?.scoreDelta[seat], !!state.lastResult && !showResult),
    viewerSeat: mySeat,
    clock: timerSeat === seat && rules ? clock : null,
    emote: latestEmote(seat),
    onLongPress:
      session.mode === 'online' && seat !== mySeat && seatInfo(seat)?.userId && !seatInfo(seat)?.isBot
        ? () => setReporting({ userId: seatInfo(seat)!.userId!, name: seatInfo(seat)!.name, roomCode: session.roomCode })
        : undefined,
    onLongPressHint: t('table.a11y.reportHint'),
    reaction: reactions[seat],
    // The player's own seat wears the avatar frame they equipped.
    frame: seat === mySeat ? equipped.frame : null,
  });

  // A chat line carries a quick-phrase id, read here in this player's language; anything else is not shown.
  const recentChat = hideBlocked(state.chat, state.seats, blocked)
    .filter((c) => now - c.at < CHAT_MS)
    .flatMap((c) => (isQuickChatId(c.text) ? [{ name: c.name, line: quickChatText(c.text) }] : []))
    .slice(-3);
  const relWind = (r: number) => WINDS[(seatAt(r) - view.dealerSeat + 4) % 4];
  const activeRel = turnSeat === null ? null : (turnSeat - mySeat + 4) % 4;
  const compass = <Compass prevailing={WINDS[view.prevailingWind]} drawsLeft={view.drawsLeft} seatWinds={[relWind(0), relWind(1), relWind(2), relWind(3)]} active={activeRel} size={L.compassSize} round={view.prevailingWind} myWind={(mySeat - view.dealerSeat + 4) % 4} dealerRel={((view.dealerSeat - mySeat + 4) % 4) as Relation} />;
  const statusLine = view.pending
    ? t('table.status.discarded', { name: seatInfo(view.pending.from)?.name ?? '', tile: tileLabel(kindOf(view.pending.tile), locale) }) + (view.pending.kind === 'addedKong' ? t('table.status.addedKong') : '')
    : view.phase === 'discard' && view.turn !== mySeat
      ? t('table.status.turn', { name: seatInfo(view.turn)?.name ?? '' })
      : null;

  // During the hold after a win: the call-out and the winner's hand face up in the middle of the felt.
  const holding = !!state.lastResult && !showResult;
  const revealWin = holding && state.lastResult?.type === 'win' ? state.lastResult.wins[0] : null;
  // The player's own win: the celebration they equipped plays over the table during the hold (a still frame under reduce motion).
  const celebration = celebrationFor(state.lastResult, mySeat, equipped.celebration, holding);
  const overlay =
    callout || revealWin ? (
      <>
        {callout && <CallBanner small={L.compact || (L.portrait && width < 420)} callout={callout} name={seatName(callout.seat)} onDone={() => setCallout((c) => (c && c.key === callout.key ? null : c))} />}
        {revealWin && <WinReveal win={revealWin} tileSize={L.tablet ? 34 : L.compact ? 22 : 26} />}
      </>
    ) : null;

  // The link banner: the session rejoining on its own, or a link that will not come back by itself.
  const bannerView =
    notice === 'reconnecting' ? (
      // The session is rejoining on its own (1, 2, 4 … 60 s); the player may skip the wait.
      <View style={styles.banner} accessibilityLiveRegion="polite">
        <Icon name="hourglass" size={28} />
        <View style={{ flex: 1 }}>
          <Text style={styles.bannerTitle}>{t('table.connection.reconnectingTitle')}</Text>
          <Text style={styles.bannerText}>{t('table.connection.reconnectingText', { n: conn.attempt })}</Text>
        </View>
        <Button small title={t('table.connection.retryNow')} onPress={() => session.retryNow()} />
      </View>
    ) : ended ? (
      // The session will not come back by itself: ten failed attempts, a refused session (4401), the server
      // saying the table is gone (then the saved record goes too), the seat opened on another device (this
      // one must not take it back unasked), a watcher who made way for a player, or the account banned
      // while at the table (the record goes too: no seat is given back to it). Each says which.
      <View style={styles.banner} accessibilityLiveRegion="assertive" testID={`link-${ended.notice}`}>
        <Icon name="warning" size={28} />
        <View style={{ flex: 1 }}>
          <Text style={styles.bannerTitle}>{t(ended.copy.title)}</Text>
          <Text style={styles.bannerText}>{t(ended.copy.text)}</Text>
          {ended.notice === 'banned' ? <SupportLink reason="mistake" style={{ marginTop: 4 }} /> : null}
        </View>
        <Button
          small
          title={t(ended.copy.leave)}
          onPress={() => {
            // "Reconnect" on a lost link does what it says when trying again can help; otherwise the table is
            // closed here and Home's Resume card is the way back.
            if (ended.notice === 'lost' && session.reconnect()) return;
            if (forgetsTable(ended.notice)) app.setActiveSession(null);
            app.setSession(null);
            app.reset({ name: 'home' });
          }}
        />
      </View>
    ) : null;
  // The end-of-hand result sheet is up (a modal dialog over the table: components/table/ResultSheet.tsx).
  const resultUp = !!state.lastResult && showResult && !state.matchOver;

  const actionBar = <ActionBar actions={actions} act={act} selected={selected} hint={hint} view={view} big={L.tablet} align={L.actions === 'center' ? 'center' : 'flex-end'} tapHint={tapHint.show} wrap={!L.compact} compact={(L.actions === 'strip' || L.compact) && !L.tablet} smallFrom={L.compact && L.centerW < COMPACT_NARROW_DOCK ? 2 : 3} />;

  return (
    <TableThemeContext.Provider value={theme}>
      <View style={styles.root}>
        <TableHud
          view={view}
          roomCode={session.roomCode}
          quickMatch={session.quickMatch === true}
          portrait={L.portrait}
          twoRows={L.portrait && !L.tablet}
          oneRow={L.statusInHud}
          clock={clock}
          myMove={myMove}
          timeBank={state.timeBank}
          status={L.statusInHud ? statusLine : null}
          emotesOpen={emotePicker}
          onEmotes={() => setEmotePicker((v) => !v)}
          coachAllowed={coachAllowed}
          coachOpen={coachOpen}
          onCoach={() => setCoachOpen((v) => !v)}
          onLeave={() => setLeaveAsk(true)}
        />
        <ClockTicker clock={clock} myMove={myMove} onTick={() => sfx.sfx('tick')} />
        <ClockAnnouncer clock={clock} myMove={myMove} />

        <ReportPlayerSheet visible={reporting !== null} target={reporting} onClose={() => setReporting(null)} />
        <Felt
          view={view}
          mySeat={mySeat}
          layout={L}
          plateProps={plateProps}
          compass={compass}
          status={L.statusInHud ? null : statusLine}
          hint={hint}
          coachOpen={coachOpen}
          onCoachMore={() => setCoachSheet(true)}
          actions={L.actions === 'center' ? actionBar : null}
          dock={actions.some((a) => a.type !== 'discard') || (actions.length > 0 && selected !== null) ? 'buttons' : actions.length > 0 && tapHint.show ? 'hint' : 'none'}
          overlay={overlay}
          onShort={onFeltShort}
          leftSeatEnd={L.portrait ? null : plateTop}
          onSeatPress={setDiscardsFor}
        />
        {/* Portrait: the coach's bar under the felt, over its wooden rail, so it takes nothing from the seats or my pond. */}
        {L.coach === 'pinned' && hint && (
          <View style={styles.portraitCoach} testID="coach-slot">
            <CoachBar hint={hint} lines={coachBarLines('pinned', false, portraitCoachStatus(height))} face={pinnedCoachFace(portraitCoachStatus(height), osScale)} onOpen={() => setCoachSheet(true)} />
          </View>
        )}
        {L.actions === 'strip' && (
          // Its width inside its padding, which the 吃 choices are drawn to fit (ActionBar `maxWidth`).
          <View style={styles.actionStrip} testID="action-strip" onLayout={(e) => setStripW(Math.floor(e.nativeEvent.layout.width) - 2 * ACTION_STRIP_PAD)}>
            {stripW > 0 ? React.cloneElement(actionBar, { maxWidth: stripW }) : actionBar}
          </View>
        )}

        <HandRail
          me={me}
          layout={L}
          plate={plateProps(mySeat)}
          handTile={hand.tile}
          plateW={hand.plateW}
          meldTile={hand.meldTile}
          wide={hand.wide && !L.portrait}
          scroll={hand.scroll}
          selected={selected}
          canDiscard={canDiscard}
          drawn={isDiscardPhase && view.lastDrawn != null ? view.lastDrawn : null}
          best={hint?.bestDiscard?.tile}
          onTile={onTile}
          coach={L.coach === 'rail' && hint ? <CoachBar hint={hint} lines={coachBarLines('rail', hand.wide)} onOpen={() => setCoachSheet(true)} /> : undefined}
          onPlateTop={setPlateTop}
        />
        <CoachSheet visible={coachSheet} hint={hint} onClose={() => setCoachSheet(false)} />
        <DiscardsSheet visible={discardsFor !== null && !handOver} first={discardsFor} view={view} mySeat={mySeat} seatName={seatName} onClose={() => setDiscardsFor(null)} />

        {emotePicker && (
          <View style={styles.emotePanel}>
            <View style={styles.emoteGrid}>
              {emoteChoices(EMOTES, equipped).map((e) => (
                <Pressable
                  key={e}
                  hitSlop={slopFor(48)}
                  accessibilityRole="button"
                  accessibilityLabel={t('table.a11y.emote', { name: emoteName(e, t) })}
                  onPress={() => {
                    session.client.emote(e);
                    setEmotePicker(false);
                  }}
                  style={({ pressed }) => [styles.emoteBtn, pressed && { transform: [{ scale: 0.92 }] }]}
                >
                  <Emote id={e} size={34} />
                </Pressable>
              ))}
            </View>
            <View style={styles.quickWrap}>
              {QUICK_CHATS.map((id) => {
                const q = quickChatText(id);
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={q}
                    hitSlop={8}
                    onPress={() => {
                      session.client.chat(id);
                      setEmotePicker(false);
                    }}
                    style={({ pressed }) => [styles.quickChat, pressed && { transform: [{ translateY: 1 }] }]}
                  >
                    <Text style={[styles.quickText, nameFont(q, fonts.uiBold)]}>{q}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        {recentChat.length > 0 && (
          <View style={styles.chatLog} pointerEvents="none" accessibilityLiveRegion="polite">
            {recentChat.map((c, i) => (
              <View key={i} style={styles.chatBubble}>
                <Text style={[styles.chatName, nameFont(c.name)]}>{c.name}</Text>
                <Text style={[styles.chatText, nameFont(c.line, fonts.bodyBold)]}>{c.line}</Text>
              </View>
            ))}
          </View>
        )}

        {celebration && <WinCelebration id={celebration} width={winW} height={height} />}
        {returnedText && !autoNoticeText && (
          <View style={styles.autoNotice} accessibilityLiveRegion="polite" testID="next-hand-notice" pointerEvents="none">
            <Icon name="play" size={22} />
            <Text style={[styles.toastText, nameFont(returnedText, fonts.bodyBold)]}>{returnedText}</Text>
          </View>
        )}
        {rulesResetText && !autoNoticeText && (
          <View style={styles.autoNotice} accessibilityLiveRegion="polite" testID="rules-reset-notice" pointerEvents="none">
            <Icon name="warning" size={22} />
            <Text style={[styles.toastText, nameFont(rulesResetText, fonts.bodyBold)]}>{rulesResetText}</Text>
          </View>
        )}
        {smallerText && !autoNoticeText && (
          <View style={styles.autoNotice} accessibilityLiveRegion="polite" testID="tiles-smaller-notice" pointerEvents="none">
            <Icon name="magnifier" size={22} />
            <Text style={[styles.toastText, nameFont(smallerText, fonts.bodyBold)]}>{smallerText}</Text>
          </View>
        )}
        {autoNoticeText && (
          <View style={styles.autoNotice} accessibilityLiveRegion="polite" testID="auto-discard-notice" pointerEvents="none">
            <Icon name="clock" size={22} />
            <Text style={[styles.toastText, nameFont(autoNoticeText, fonts.bodyBold)]}>{autoNoticeText}</Text>
          </View>
        )}
        {/* Not under the match-over card: its buttons would stay reachable there, and "Leave table" asks first while a match is on. */}
        {resultUp && state.lastResult && <ResultSheet result={state.lastResult} view={view} state={state} mySeat={mySeat} autoNext={session.mode === 'online'} onNext={() => session.client.ready()} onLeave={() => setLeaveAsk(true)} onReview={() => app.go({ name: 'review' })} onFairness={() => app.go({ name: 'fairness' })} notice={bannerView} />}
        {state.matchOver && <MatchOverSheet state={state} onLeave={leave} rating={quickOver ? ratingChange : null} />}
        {/* After the end-of-hand sheets, and mounted only while asked: on the web each Modal's layer is added to the page when
            it mounts, so a sheet mounted later is drawn over one mounted earlier. Keyed by the result sheet, so a result
            sheet that comes up while it is open does not cover it. */}
        {leaveAsk && <LeaveSheet key={resultUp ? 'over-result' : 'table'} visible online={session.mode === 'online'} quickMatch={session.quickMatch} onChoose={exit} />}
        {/* Over the result sheet, which is a modal, the link banner is drawn inside the sheet's modal (in front, in reach). */}
        {!resultUp && bannerView}
        {!bannerView &&
          state.lastError && (
            <View style={styles.toast} accessibilityLiveRegion="polite">
              <Text style={[styles.toastText, nameFont(tableError({ code: state.lastErrorCode ?? undefined, message: state.lastError }, t), fonts.bodyBold)]}>{tableError({ code: state.lastErrorCode ?? undefined, message: state.lastError }, t)}</Text>
            </View>
          )}
      </View>
    </TableThemeContext.Provider>
  );
}

function safeHint(s: GameState, seat: number): Hint | null {
  try {
    return hintFor(s, seat);
  } catch {
    return null;
  }
}

/**
 * The game the view shows, and the moves it offers this seat: none (no moves to offer) when the engine cannot read the
 * view. The table client's intake refuses a view whose sets, tiles or hand are not what the engine keeps (packages/net
 * `isPlayerView`); one that gets through leaves the table standing rather than stop.
 */
function safeState(view: Parameters<typeof viewToState>[0]): GameState | null {
  try {
    return viewToState(view);
  } catch {
    return null;
  }
}

function safeActions(s: GameState, seat: number): Action[] {
  try {
    return legalActions(s, seat);
  } catch {
    return [];
  }
}

/** One step down of the hand's tile scale when the portrait felt is too short (Extra-large 1.5 → 1.25 → Normal). */
const SQUEEZE_STEP = 0.25;

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Grows with its buttons (several 吃 options and 胡 wrap into more rows) so none runs under the hand rail.
  actionStrip: { minHeight: ACTION_STRIP_H, justifyContent: 'center', paddingHorizontal: ACTION_STRIP_PAD, paddingVertical: 4 },
  // Drawn over the felt's wooden rail (the felt keeps 18 px of frame under its last row), so it costs the felt about half its height.
  portraitCoach: { marginTop: -COACH_OVER_RAIL, marginHorizontal: 14, zIndex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  notice: { backgroundColor: colors.cream, borderWidth: 3, borderColor: colors.ink, borderRadius: 24, padding: 20, alignItems: 'center', gap: 10, borderBottomWidth: 8 },
  noticeTitle: { fontFamily: fonts.display, fontSize: 26, color: colors.ink },
  toast: { position: 'absolute', bottom: 12, alignSelf: 'center', backgroundColor: colors.cream, borderWidth: 2.5, borderColor: colors.ink, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 14, zIndex: 30 },
  toastText: { color: colors.ink, fontSize: 13 },
  autoNotice: { position: 'absolute', top: 48, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '90%', backgroundColor: '#FFF1C4', borderWidth: 2.5, borderColor: colors.ink, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 14, zIndex: 35 },
  banner: { position: 'absolute', top: 48, left: '15%', right: '15%', zIndex: 50, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFE3E1', borderWidth: 3, borderColor: colors.ink, borderRadius: 18, padding: 10 },
  bannerTitle: { fontFamily: fonts.display, color: colors.ink, fontSize: 17 },
  bannerText: { fontFamily: fonts.body, color: colors.ink, fontSize: 12 },
  emotePanel: { position: 'absolute', top: 48, right: 10, zIndex: 20, maxWidth: 360, backgroundColor: colors.cream, padding: 10, borderRadius: 20, borderWidth: 3, borderColor: colors.ink, borderBottomWidth: 7, gap: 10 },
  emoteGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emoteBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  quickWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickChat: { backgroundColor: colors.info, borderWidth: 2, borderColor: colors.ink, borderBottomWidth: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  quickText: { color: '#FFFFFF', fontSize: 13 },
  chatLog: { position: 'absolute', top: 48, left: '25%', right: '25%', zIndex: 10, alignItems: 'center', gap: 4 },
  chatBubble: { flexDirection: 'row', gap: 6, backgroundColor: colors.cream, borderWidth: 2.5, borderColor: colors.ink, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 },
  chatName: { color: colors.infoShelf, fontSize: 12 },
  chatText: { color: colors.ink, fontSize: 12 },
});
