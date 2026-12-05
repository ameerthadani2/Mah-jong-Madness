/**
 * What the in-memory repositories (memory.ts and the memory*.ts modules beside it) share: the one record that holds
 * all their state, a fresh empty one, and the copy every read and write makes.
 */
import { randomBytes } from 'node:crypto';
import type { Club } from '../clubs';
import type {
  BlockRecord,
  DailyAttemptRecord,
  DeviceRecord,
  EntitlementRecord,
  IdentityRecord,
  JoinAllowanceRecord,
  JoinHourRecord,
  LedgerEntry,
  MatchResultRecord,
  ModerationStatus,
  PurchaseRecord,
  PuzzleFlagRecord,
  PuzzleRatingRecord,
  PuzzleResultRecord,
  QuickMatchPairRecord,
  ReportRecord,
  RushAnswerRecord,
  RushRunRecord,
  SessionRecord,
  StoreEventRecord,
  TableRatingRecord,
  TableSnapshotRecord,
  UserRecord,
  WalletRecord,
} from './types';

export const copy = <T>(v: T): T => structuredClone(v);

/** Everything the memory repositories hold. Cloneable as one value (`structuredClone`). */
export interface MemoryState {
  users: Map<string, UserRecord>;
  identities: Map<string, IdentityRecord>;
  sessions: Map<string, SessionRecord>;
  devices: Map<string, DeviceRecord>;
  storeEvents: Map<string, StoreEventRecord>;
  reports: ReportRecord[];
  reportSeq: number;
  wallets: Map<string, WalletRecord>;
  ledger: LedgerEntry[];
  ledgerSeq: number;
  purchases: PurchaseRecord[];
  purchaseSeq: number;
  entitlements: Map<string, EntitlementRecord>;
  clubs: Map<string, Club>;
  snapshots: Map<string, TableSnapshotRecord>;
  matches: MatchResultRecord[];
  matchSeq: number;
  puzzles: PuzzleResultRecord[];
  puzzleSeq: number;
  /** puzzle_ratings, by user id. */
  ratings: Map<string, PuzzleRatingRecord>;
  /** table_ratings, by user id. */
  tableRatings: Map<string, TableRatingRecord>;
  /** quick_match_pairs, by "a b", least recently seen first. */
  quickMatchPairs: Map<string, QuickMatchPairRecord>;
  /** quick_match_pairs' shared_day, shared_today and kept_apart columns, by "a b". */
  quickMatchShared: Map<string, { day: number; today: number; apart: boolean }>;
  /** club_join_allowances, by "kind club key", and the salt (counter_salt). */
  joinAllowances: Map<string, JoinAllowanceRecord>;
  /** club_join_hours, by "kind key". */
  joinHours: Map<string, JoinHourRecord>;
  counterSalt: string;
  /** Automation flags by user id (puzzle_flags). */
  puzzleFlags: Map<string, PuzzleFlagRecord>;
  /** puzzle_rush_runs, by run id. */
  rushRuns: Map<string, RushRunRecord>;
  /** puzzle_rush_answers, by run id (in order). */
  rushAnswers: Map<string, RushAnswerRecord[]>;
  /** puzzle_daily_attempts, by attempt id. */
  dailyAttempts: Map<string, DailyAttemptRecord>;
  /** hand_reviews: when each account opened a review of each hand, by "user hand". */
  handReviews: Map<string, { userId: string; handKey: string; at: number }>;
  /** Users who hid themselves from leaderboards (users.leaderboard_visible = false). */
  boardHidden: Set<string>;
  /** Each user's analytics choice (users.analytics_consent in Postgres). */
  consent: Map<string, boolean>;
  /** user_blocks, in insertion order. */
  blocks: BlockRecord[];
  /** users.banned_at, ban_reason and muted_until, for accounts that have any of them. */
  moderation: Map<string, ModerationStatus>;
  /** banned_devices: the device ids each banned account covers. */
  bannedDevices: Array<{ deviceId: string; userId: string }>;
}

export const emptyState = (): MemoryState => ({
  users: new Map(),
  identities: new Map(),
  sessions: new Map(),
  devices: new Map(),
  storeEvents: new Map(),
  reports: [],
  reportSeq: 0,
  wallets: new Map(),
  ledger: [],
  ledgerSeq: 0,
  purchases: [],
  purchaseSeq: 0,
  entitlements: new Map(),
  clubs: new Map(),
  snapshots: new Map(),
  matches: [],
  matchSeq: 0,
  puzzles: [],
  puzzleSeq: 0,
  ratings: new Map(),
  tableRatings: new Map(),
  quickMatchPairs: new Map(),
  quickMatchShared: new Map(),
  joinAllowances: new Map(),
  joinHours: new Map(),
  counterSalt: randomBytes(16).toString('hex'),
  puzzleFlags: new Map(),
  rushRuns: new Map(),
  rushAnswers: new Map(),
  dailyAttempts: new Map(),
  handReviews: new Map(),
  boardHidden: new Set(),
  consent: new Map(),
  blocks: [],
  moderation: new Map(),
  bannedDevices: [],
});
