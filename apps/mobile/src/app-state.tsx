import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState as AppLifecycle, BackHandler, Platform } from 'react-native';
import { DEFAULT_PROFILE, DEFAULT_PROGRESS, DEFAULT_SETTINGS, storage, type ActiveSession, type Profile, type Progress, type Settings } from './storage';
import { clientSaves, saveScheduler, type SaveScheduler } from './game/persist';
import { setArchivedTableSource, setKeptMatchSource, setMoveJournalSource, setRedHandsSource, setSavedClientSource, setSavedTokenSource, type CloseOptions, type Session } from './game/session';
import { redFor, withRed, type KeptRed } from './logic/redHands';
import { archivedFor, archivedMatch, archiveOnSlotChange, type ArchivedTable } from './logic/tableArchive';
import { journalKeeper } from './game/journalKeeper';
import { slotWriter } from './game/slotWriter';
import { acceptedName } from './logic/profile';
import type { ShopFocus } from './logic/shopFocus';
import type { BoardKind } from './api/puzzles';
import { backToDealtTable, betweenHands, hardwareBackPlan } from './logic/back';
import { APP_BUILD, resolveSignalUrl } from './config';
import { EMPTY_WALLET, loadWallet, saveWallet, type Wallet } from './monetisation/store';
import { currentLocale, setLocalePreference } from './i18n';
import { track, trackAll } from './telemetry';
import { EMPTY_TABLE_WATCH, matchMode, matchStartEvent, progressEvents, screenEvents, tableEvents } from './telemetry/events';
import { requestPushAfterClub } from './push/hub';

export type Screen =
  | { name: 'home' }
  | { name: 'online'; /** Why a table link or notification could not be followed, shown once on arrival. */ notice?: string }
  | { name: 'quickmatch' }
  | { name: 'clubs' }
  | { name: 'club'; code: string; /** Why a link to one of the club's tables could not be followed. */ notice?: string }
  | { name: 'lobby' }
  | { name: 'table'; /** Set when the table took the player back from Review or Fair play because the next hand was dealt (src/logic/back.ts). */ returnedAt?: number }
  | { name: 'review' }
  | { name: 'fairness' }
  | { name: 'learn' }
  | { name: 'lesson'; id: string }
  | { name: 'drill'; kind: 'discard' | 'waits' }
  /** "Your mistakes": kept positions from the player's own hand reviews, asked again (screens/MistakeDrillScreen.tsx). */
  | { name: 'mistakes' }
  | { name: 'daily' }
  | { name: 'rush' }
  | { name: 'leaderboards'; /** The board shown first (today's daily puzzle when not given). */ board?: BoardKind }
  | { name: 'shop'; focus?: ShopFocus }
  | { name: 'settings' };

export interface AppState {
  screen: Screen;
  go(screen: Screen): void;
  back(): void;
  /**
   * The Android hardware Back key (src/logic/back.ts): pops a screen, or at a live table asks the screen on
   * top to answer it (`useHardwareBack`). Returns false when the system should handle the key.
   */
  hardwareBack(): boolean;
  /** Counts the Back presses handed to the screen on top; `useHardwareBack` follows it. */
  backAsked: number;
  /** Replace the whole stack (e.g. after leaving a table). */
  reset(screen: Screen): void;
  profile: Profile;
  setProfile(p: Profile): void;
  settings: Settings;
  setSettings(s: Settings): void;
  /** The game server for this launch (from the build, or a development override). */
  signalUrl: string;
  progress: Progress;
  setProgress(p: Progress | ((prev: Progress) => Progress)): void;
  session: Session | null;
  /** Replaces the table; the one before it is closed (`closing.keepSeat`: without giving its seat up, game/session.ts). */
  setSession(s: Session | null, closing?: CloseOptions): void;
  /** Persisted pointer to a table that can be resumed after a crash/relaunch. */
  activeSession: ActiveSession | null;
  setActiveSession(s: ActiveSession | null): void;
  wallet: Wallet;
  setWallet(w: Wallet): void;
  /**
   * The player just created or joined a club (call it after the server said yes, including a
   * join waiting for approval): counts the funnel step and, the first time, asks for
   * notification permission so they hear about tables and approvals.
   */
  clubJoined(kind: 'create' | 'join', status?: 'joined' | 'pending' | 'already'): void;
  loaded: boolean;
}

const Ctx = createContext<AppState | null>(null);
/** For render tests only (src/test/providers.tsx): a screen under test reads a fake app state from here. */
export const AppStateContext = Ctx;

/**
 * Whether the app still keeps a record of match `matchId` at game server `signalUrl`: the saved-table slot's, one in the
 * archive, or the table open on this device (`open`, whose first record may not be written yet).
 */
function heldMatch(slot: ActiveSession | null, archive: readonly ArchivedTable[], open: { signalUrl: string; matchId: string | null } | null): (signalUrl: string, matchId: string) => boolean {
  return (url, m) =>
    (slot?.kind === 'online' && slot.signalUrl === url && slot.client?.state?.matchId === m) ||
    archive.some((e) => e.signalUrl === url && e.matchId === m) ||
    (open !== null && open.signalUrl === url && open.matchId === m);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<Screen[]>([{ name: 'home' }]);
  const [profile, setProfileState] = useState<Profile>(DEFAULT_PROFILE);
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS);
  const [progress, setProgressState] = useState<Progress>(DEFAULT_PROGRESS);
  const [session, setSessionState] = useState<Session | null>(null);
  const [activeSession, setActiveSessionState] = useState<ActiveSession | null>(null);
  const [wallet, setWalletState] = useState<Wallet>(EMPTY_WALLET);
  const [loaded, setLoaded] = useState(false);
  const signalUrl = resolveSignalUrl(settings.devSignalUrl);
  // The journal of moves (logic/moveJournal.ts, game/journalKeeper.ts): written before each move goes out.
  const journal = useRef(journalKeeper({ write: storage.writeJournal })).current;
  // The saved table and the archive are written in order, the slot only once the archive holds what it gives up (game/slotWriter.ts).
  const slots = useRef(slotWriter(storage, journal)).current;

  useEffect(() => {
    // The archive is read before the saved table: a saved table gone stale is kept in it, not thrown away. One whose
    // archive could not be written stays in the slot on the device until it can be (game/slotWriter.ts).
    const savedTable = storage.loadArchive().then(async (archived) => {
      let kept = archived;
      const stale = { stored: null as ActiveSession | null };
      const as = await storage.loadActiveSession(async (s) => {
        kept = [...archiveOnSlotChange(kept, s, null, () => undefined, Date.now())];
        const ok = await storage.saveArchive(kept);
        if (!ok) stale.stored = s;
        return ok;
      });
      return [as, kept, stale.stored] as const;
    });
    void Promise.all([storage.loadProfile(), storage.loadSettings(), storage.loadProgress(), savedTable, loadWallet(), storage.loadRedHands(), storage.loadJournal()]).then(([p, s, pr, [as, kept, staleStored], w, red, journalRead]) => {
      archiveRef.current = kept;
      redRef.current = red;
      activeRef.current = as;
      slots.begin({ stored: as ?? staleStored, archive: kept, archiveBehind: staleStored !== null });
      // The journal's lists of matches whose record the app no longer keeps go with them.
      journal.load(journalRead);
      journal.keep(heldMatch(as, kept, null));
      setProfileState(p);
      // Apply the saved language before the first loaded render so the UI never flips.
      setLocalePreference(s.locale);
      setSettingsState(s);
      setProgressState(pr);
      setActiveSessionState(as);
      setWalletState(w);
      setLoaded(true);
    });
  }, [journal, slots]);

  // Funnel: one app_open per launch, once the saved language is known.
  useEffect(() => {
    if (loaded) track('app_open', { platform: Platform.OS, build: APP_BUILD, locale: currentLocale() });
  }, [loaded]);

  // Funnel: lessons finished and puzzles answered, from each progress change after the saved progress loaded.
  const lastProgress = useRef<Progress | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const prev = lastProgress.current;
    lastProgress.current = progress;
    if (prev && prev !== progress) trackAll(progressEvents(prev, progress));
  }, [loaded, progress]);

  // Funnel: match_start for each new table, then hand_over and audit_failed as it plays.
  const botSkill = useRef(settings.botSkill);
  botSkill.current = settings.botSkill;
  useEffect(() => {
    if (!session) return;
    trackAll([matchStartEvent(session, botSkill.current)]);
    const mode = matchMode(session);
    // A resumed table already shows its last result: start from it without reporting it again.
    let watch = tableEvents(EMPTY_TABLE_WATCH, session.client.state, mode).watch;
    return session.onChange((st) => {
      const r = tableEvents(watch, st, mode);
      watch = r.watch;
      trackAll(r.events);
    });
  }, [session]);

  // Android hardware back pops the screen stack instead of leaving the app, except at a live table, where the
  // table (or its lobby) answers it: popping would leave the match running unseen (src/logic/back.ts).
  // (The web has no such key and logs an error for the listener.)
  const [backAsked, setBackAsked] = useState(0);
  const backRef = useRef({ stack, session });
  backRef.current = { stack, session };
  const hardwareBack = useRef((): boolean => {
    const plan = hardwareBackPlan(backRef.current.stack, backRef.current.session !== null);
    if (plan === 'ask') setBackAsked((n) => n + 1);
    else if (plan === 'pop') setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
    return plan !== 'system';
  }).current;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', hardwareBack);
    return () => sub.remove();
  }, [hardwareBack]);

  // The next hand dealt while Review or Fair play is open over the table: back to the table, where the player's
  // clock is running (src/logic/back.ts). The table says why for a few seconds.
  useEffect(() => {
    if (!session) return;
    let waiting = betweenHands(session.client.state);
    return session.onChange((st) => {
      if (waiting && !betweenHands(st)) setStack((stk) => backToDealtTable(stk, Date.now()) as Screen[]);
      waiting = betweenHands(st);
    });
  }, [session]);

  // A cold resume (Home's Resume card) restores the saved table client's record when it is for the same table and seat.
  const activeRef = useRef<ActiveSession | null>(null);
  activeRef.current = activeSession;
  // The records of online tables that left the saved-table slot, kept for a day (logic/tableArchive.ts).
  const archiveRef = useRef<ArchivedTable[]>([]);
  // The hands found red at online tables, kept apart from the records (logic/redHands.ts).
  const redRef = useRef<readonly KeptRed[]>([]);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  // The open table's save schedule (the effect below), so that a slot that gives the table up drops a save still waiting for it.
  const openSave = useRef<{ session: Session; scheduler: SaveScheduler } | null>(null);
  /**
   * Put `next` in the saved-table slot (null empties it). The online table whose record leaves the slot (it is gone, given
   * up, or another table takes the slot) is kept in the archive while its match is not over, with the record its client
   * holds now when that table is the one open on this device: a join to its room takes the record up again. A table
   * whose record comes back to the slot leaves the archive. Memory changes at once; the device is written in order, the
   * archive before the slot, and once a record is in the slot the moves it holds leave the journal (game/slotWriter.ts).
   */
  const putActive = useRef((next: ActiveSession | null) => {
    const prev = activeRef.current;
    const live = () => {
      const open = sessionRef.current;
      return prev?.kind === 'online' && open?.mode === 'online' && open.roomCode === prev.roomCode && open.serverUrl === prev.signalUrl ? open.client.serialize() : undefined;
    };
    const kept = archiveOnSlotChange(archiveRef.current, prev, next, live, Date.now());
    // The slot is given up for anything but the open table (that table is gone, given up, or over): a save still waiting
    // for it is dropped, not written back into the slot when the table screen goes (the archive took the record its
    // client holds now, when the slot held it).
    const o = openSave.current;
    const ofOpen = (r: ActiveSession | null) => !!r && !!o && (r.kind === 'local' ? o.session.mode === 'local' : o.session.mode === 'online' && o.session.roomCode === r.roomCode && (o.session.serverUrl ?? r.signalUrl) === r.signalUrl);
    if (o && !ofOpen(next)) o.scheduler.cancel();
    const changed = kept !== archiveRef.current;
    if (changed) archiveRef.current = [...kept];
    activeRef.current = next;
    setActiveSessionState(next);
    // The journal keeps the moves of a match only as long as a record of it is kept (or its table is open).
    const open = sessionRef.current;
    const playing = open?.mode === 'online' && !open.client.state.matchOver ? { signalUrl: open.serverUrl ?? '', matchId: open.client.state.matchId } : null;
    journal.keep(heldMatch(next, archiveRef.current, playing));
    void slots.put(next, changed ? kept : undefined);
  }).current;
  useEffect(() => {
    setSavedClientSource((url, room, token) => {
      const rec = activeRef.current;
      return rec?.kind === 'online' && rec.signalUrl === url && rec.roomCode === room && rec.token === token ? rec.client : undefined;
    });
    // Every join to the saved table brings its token (a notification, a club's table, Join by code), not Resume alone.
    setSavedTokenSource((url, room) => {
      const rec = activeRef.current;
      return rec?.kind === 'online' && rec.signalUrl === url && rec.roomCode === room && rec.token ? rec.token : undefined;
    });
    // Every record taken up brings back the red hands of its match that a save it missed would have held.
    setRedHandsSource((url) => redFor(redRef.current, url));
    // A welcome into a match the client holds no record of: the record this device keeps of that match, wherever its
    // table ran (the saved table's, else the archive's), and the red hands of the match either way.
    setKeptMatchSource((url, matchId, room) => {
      const red = redFor(redRef.current, url);
      const slot = activeRef.current;
      const fromSlot = slot?.kind === 'online' && slot.signalUrl === url && slot.client?.state?.matchId === matchId ? { roomCode: slot.roomCode, client: slot.client } : undefined;
      const e = fromSlot ?? archivedMatch(archiveRef.current, url, matchId, Date.now());
      if (!e) return { red };
      return { client: e.client, journal: journal.journalFor(url, matchId), moved: e.roomCode !== room, red };
    });
    // A join to a room whose table left the slot takes up the record kept of it (the table client keeps it only for its match).
    setArchivedTableSource((url, room) => {
      const e = archivedFor(archiveRef.current, url, room, Date.now());
      return e ? { token: e.token, client: e.client } : undefined;
    });
    // Every move an online table client files is written to the journal before it goes out, and a client restored from a
    // record is given what the journal holds for its match. A move whose write failed (and the journal could not be taken
    // off the device either) does not go out, and leaves the journal again.
    setMoveJournalSource(journal);
    return () => {
      setSavedClientSource(null);
      setSavedTokenSource(null);
      setArchivedTableSource(null);
      setRedHandsSource(null);
      setMoveJournalSource(null);
      setKeptMatchSource(null);
    };
  }, [journal]);

  // Keep the resumable-session record in sync with whatever table we are at. A name the server refused
  // is not carried into it (the resume falls back to "Player").
  const shown = acceptedName(profile);
  useEffect(() => {
    if (!session) return;
    const save = () => {
      const st = session.client.state;
      if (st.matchOver) {
        putActive(null);
        return;
      }
      // Saved whatever the client holds for a token: an honest table always gives one, and a table that leaves it out
      // must not stop the record being kept (a resume would then find an older one). Kept under the room the session
      // joined, never one a welcome names (`savedClientFor`).
      const token = st.token ?? '';
      const record: ActiveSession =
        session.mode === 'local'
          ? { kind: 'local', host: session.host!.serialize(), token, name: shown, avatar: profile.avatar, savedAt: Date.now() }
          : {
              kind: 'online',
              signalUrl: session.serverUrl ?? signalUrl,
              roomCode: session.roomCode,
              token,
              name: shown,
              avatar: profile.avatar,
              clubCode: session.clubCode,
              quickMatch: session.quickMatch || undefined,
              client: session.client.serialize(),
              savedAt: Date.now(),
            };
      putActive(record);
    };
    // Saved a moment after a change, or at once while the client is agreeing a deal or when the seat has just been opened on another device (src/game/persist.ts).
    const scheduler = saveScheduler(save);
    // The session forwards its client's state (one client per table, kept across reconnects).
    // A local table's record holds its host, not the client's record: nothing there is worth an early write.
    const unsubClient = session.onChange(session.mode === 'local' ? () => scheduler.changed() : clientSaves(scheduler, session.client.state));
    // A hand that turns red is written down at once, apart from the record: a small write that a record too large to be
    // written, or a write that failed, does not take with it (logic/redHands.ts).
    const keepRed = () => {
      if (session.mode !== 'online') return;
      const next = withRed(redRef.current, session.serverUrl ?? signalUrl, session.roomCode, session.client.redHands());
      if (next === redRef.current) return;
      redRef.current = next;
      void storage.saveRedHands(next);
    };
    const unsubRed = session.onChange(keepRed);
    keepRed();
    const unsubHost = session.host?.onChange(() => scheduler.changed());
    // A save still waiting is written when the app goes to the background (it may be stopped there), and when the table
    // screen goes (below): Home's Resume restores what was saved last, so what reached the phone in the moment before is
    // kept (src/game/persist.ts).
    const lifecycle = AppLifecycle.addEventListener('change', (st) => {
      if (st !== 'active') scheduler.flush();
    });
    openSave.current = { session, scheduler };
    scheduler.changed();
    return () => {
      unsubClient();
      unsubRed();
      unsubHost?.();
      lifecycle.remove();
      if (openSave.current?.scheduler === scheduler) openSave.current = null;
      scheduler.flush();
    };
  }, [session, shown, profile.avatar, signalUrl, putActive]);

  const value = useMemo<AppState>(
    () => ({
      screen: stack[stack.length - 1],
      go: (screen) => {
        trackAll(screenEvents(screen, stack[stack.length - 1]));
        setStack((st) => [...st, screen]);
      },
      back: () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st)),
      hardwareBack,
      backAsked,
      reset: (screen) => {
        trackAll(screenEvents(screen, stack[stack.length - 1]));
        setStack([screen]);
      },
      profile,
      setProfile: (p) => {
        setProfileState(p);
        void storage.saveProfile(p);
      },
      settings,
      setSettings: (s) => {
        if (s.locale !== settings.locale) setLocalePreference(s.locale);
        setSettingsState(s);
        void storage.saveSettings(s);
      },
      signalUrl,
      progress,
      setProgress: (p) => {
        setProgressState((prev) => {
          const next = typeof p === 'function' ? p(prev) : p;
          void storage.saveProgress(next);
          return next;
        });
      },
      session,
      setSession: (s, closing) => {
        setSessionState((prev) => {
          if (prev && prev !== s) prev.close(closing);
          return s;
        });
      },
      activeSession,
      setActiveSession: (s) => putActive(s),
      wallet,
      setWallet: (w) => {
        setWalletState(w);
        void saveWallet(w);
      },
      clubJoined: (kind, status = 'joined') => {
        if (kind === 'create') track('club_create', {});
        else track('club_join', { status });
        void requestPushAfterClub();
      },
      loaded,
    }),
    [stack, profile, settings, signalUrl, progress, session, activeSession, wallet, loaded, hardwareBack, backAsked, putActive],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Answer the hardware Back key on a screen the provider does not pop by itself (a live table and its lobby):
 * `onBack` runs once for each press made while this screen is mounted.
 */
export function useHardwareBack(onBack: () => void): void {
  const { backAsked } = useApp();
  const seen = useRef(backAsked);
  const handler = useRef(onBack);
  handler.current = onBack;
  useEffect(() => {
    if (backAsked === seen.current) return;
    seen.current = backAsked;
    handler.current();
  }, [backAsked]);
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}
