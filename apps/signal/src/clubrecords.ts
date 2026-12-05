/**
 * What a club is (clubs.ts names the parts of the club registry): the records the registry keeps and the store holds
 * (`Club`, with its members, tables, settings, bans, seasons and the files the server keeps for itself), the caps
 * (`CLUB_LIMITS`), the error every refusal is (`ClubError`), and the checks on what arrives: settings and text from the
 * API, and a club read from storage.
 */
import { BOT_SKILLS, sanitizeRules, type BotSkill, type RuleSet } from '@mjm/engine';
import { cleanField } from './limits';

export interface Identity {
  userId: string;
  name: string;
  avatar?: string;
}

export const CLUB_ROLES = ['owner', 'admin', 'member'] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

export function isClubRole(v: unknown): v is ClubRole {
  return typeof v === 'string' && (CLUB_ROLES as readonly string[]).includes(v);
}

export interface ClubMember extends Identity {
  role: ClubRole;
  joinedAt: number;
  /** Lifetime points across club tables. */
  points: number;
  /** Points this season; `startSeason` archives and resets them. Absent in rows written before seasons existed (read as `points`). */
  seasonPoints?: number;
  matchesPlayed: number;
  matchesWon: number;
  handsWon: number;
}

export interface ClubTablePlayer {
  seat: number;
  name: string;
  userId?: string;
  isBot: boolean;
  connected: boolean;
}

export interface ClubTable {
  code: string;
  label: string;
  rules: RuleSet;
  createdBy: string;
  createdAt: number;
  status: 'open' | 'playing' | 'finished';
  players: ClubTablePlayer[];
  handNumber: number;
  scores: number[];
  /**
   * Opened by an owner or admin with rules other than the club's house rules. A variant table never
   * counts toward the standings. Absent in listings written before variants existed (read as false).
   */
  variant?: boolean;
  /**
   * The club members seated when the match started (written once, when play begins). The match
   * counts toward the standings by these, and each is charged their seat's result, whatever
   * happens to their membership or their seat before the end. Absent while the table is open, and
   * in listings written before it existed.
   */
  startedWith?: Array<{ seat: number; userId: string }>;
  /**
   * The club's `membersToCount` setting when the match started (written with `startedWith`), so a
   * change to the setting applies only to matches that start after it. Absent in listings written
   * before it existed: such a match needs two members, the rule it started under.
   */
  membersToCount?: number;
}

/**
 * Standings kept on file for an account that is no longer a member (it left, or was removed or
 * banned). Hidden from the standings and from every view; added back if the account rejoins, so
 * leaving and rejoining never wipes a score.
 */
export interface FormerMember {
  userId: string;
  leftAt: number;
  /** The season `seasonPoints` were scored in; they return only while that season is still running. */
  season: number;
  points: number;
  seasonPoints: number;
  matchesPlayed: number;
  matchesWon: number;
  handsWon: number;
}

export interface ClubSettings {
  membersCanOpenTables: boolean;
  joinRequiresApproval: boolean;
  /**
   * Strength of the bots at every table of this club (the opener's choice is not used). Always set
   * by `sanitizeSettings`; optional only so settings written before it existed still type-check.
   */
  botSkill?: BotSkill;
  /**
   * How many different club members a match must start with to count toward the standings (2 to
   * 4, default 3), so two accounts cannot trade points at a table filled with bots. Applied to
   * matches that start after a change (`ClubTable.membersToCount`). Always set by
   * `sanitizeSettings`; optional only so settings written before it existed still type-check.
   */
  membersToCount?: number;
}

/** Fewest and most members a club may require for a match to count (`ClubSettings.membersToCount`). */
export const MEMBERS_TO_COUNT_RANGE = { min: 2, max: 4 } as const;
export const DEFAULT_MEMBERS_TO_COUNT = 3;

export const DEFAULT_CLUB_SETTINGS: ClubSettings = { membersCanOpenTables: true, joinRequiresApproval: false, botSkill: 'club', membersToCount: DEFAULT_MEMBERS_TO_COUNT };

/** An account banned from a club: it cannot rejoin, ask to join, or join the club's tables. */
export interface ClubBan extends Identity {
  bannedAt: number;
  /** The owner or admin who banned them. */
  by: string;
}

/** A request to join a club that waits for the owner or an admin. */
export interface PendingRequest extends Identity {
  /** When it was made; it expires `CLUB_LIMITS.pendingRequestMs` later. Absent in rows written before requests expired (read as the time they were loaded). */
  requestedAt?: number;
}

export interface Club {
  code: string;
  name: string;
  description: string;
  ownerId: string;
  createdAt: number;
  rules: RuleSet;
  settings: ClubSettings;
  members: ClubMember[];
  pending: PendingRequest[];
  tables: ClubTable[];
  /** The current season number (from 1). Absent in clubs stored before seasons existed (read as 1). */
  season?: number;
  seasonStartedAt?: number;
  /** Finished seasons, oldest first (at most `CLUB_LIMITS.seasonsKept`). */
  seasons?: SeasonRecord[];
  /** Banned accounts (absent in clubs stored before bans existed). Shown to the owner and admins only. */
  bans?: ClubBan[];
  /**
   * When the server first saw that the owner no longer holds The Four Winds Club, while the store
   * is live; null or absent while their plan is active. After `CLUB_LIMITS.ownerGraceMs` the club
   * may have only `CLUB_LIMITS.lapsedOpenTables` open table until the owner renews or passes it on.
   */
  ownerLapsedAt?: number | null;
  /**
   * Accounts that owned this club while without the plan, and when each one's lapse began. A lapse
   * belongs to the account, so handing the club to a subscriber and taking it back does not start
   * a new grace. Never sent to clients.
   */
  ownerLapses?: OwnerLapse[];
  /** Standings on file for accounts that left the club (decision 5). Never sent to clients. */
  former?: FormerMember[];
  /**
   * Matches an owner or admin closed before they finished, oldest first (at most
   * `CLUB_LIMITS.closedMatchesKept`). Shown to members; they never count toward the standings.
   * Absent in clubs that have closed none.
   */
  closedMatches?: ClosedMatch[];
}

/** A match closed mid-play: where it stood when it was closed, and who closed it. */
export interface ClosedMatch {
  /** The table's room code and label. */
  table: string;
  label: string;
  closedAt: number;
  closedBy: { userId: string; name: string };
  /** The hand the match had reached (0 = the first). */
  handNumber: number;
  /** Each seat's points at closure, with who sat there. */
  seats: Array<{ seat: number; name: string; userId?: string; isBot: boolean; points: number }>;
}

/** One account's lapse as an owner of a club. */
export interface OwnerLapse {
  userId: string;
  /** When the server first saw this account own a club without the plan. */
  lapsedAt: number;
  /** When the club passed on from this account; null while it is still the owner. */
  until: number | null;
}

/** A finished season: its final standings by season points. Points only; they have no monetary value. */
export interface SeasonRecord {
  season: number;
  startedAt: number;
  endedAt: number;
  standings: Array<{ userId: string; name: string; points: number }>;
}

/** Something a club did that other parts of the server react to (push notifications). */
export type ClubEvent =
  | { type: 'table_opened'; club: Club; table: ClubTable; by: string }
  | { type: 'member_approved'; club: Club; userId: string; by: string };

/** Per-club persistence (the shape of `ClubsRepo`). */
export interface ClubStore {
  save(club: Club): Promise<void>;
  delete(code: string): Promise<boolean>;
  get(code: string): Promise<Club | null>;
  loadAll(): Promise<Club[]>;
}

/** What a non-member may see of a club. */
export interface ClubPublicView {
  code: string;
  name: string;
  description: string;
  memberCount: number;
  joinRequiresApproval: boolean;
}

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

export class ClubError extends Error {
  constructor(
    public readonly code: 'not_found' | 'forbidden' | 'exists' | 'invalid' | 'pending' | 'limit' | 'unavailable' | 'rate_limited',
    message: string,
  ) {
    super(message);
    this.name = 'ClubError';
  }
}

/** Caps that keep one account or club from growing the store without limit. */
export const CLUB_LIMITS = {
  /** Clubs one user can belong to or have pending requests for, including clubs they own. */
  clubsPerUser: 10,
  /** Members per club. Pending requests have the same cap. */
  membersPerClub: 200,
  /** A join request nobody answered is dropped after this long, so old ones cannot fill the queue for good. */
  pendingRequestMs: 30 * DAY_MS,
  /**
   * New members and join requests one address may add per hour over the API, across all clubs
   * (accounts are free to make, addresses less so).
   */
  joinsPerHourPerIp: 10,
  /**
   * New members and join requests one club takes per hour over the API. Accounts younger than
   * `newAccountMs` share one such allowance and older accounts another, so a flood of fresh
   * accounts cannot use up the hour for the club's established players.
   */
  joinsPerHourPerClub: 60,
  /**
   * New members and join requests one address (an IPv4 address or an IPv6 /64) may add to one club
   * per day, and one device (the install the app reports, shared by every account made on it). These
   * hold whatever the accounts' age, so accounts made long in advance cannot fill a club from one
   * connection or one phone; a household or a table of four still joins together.
   */
  joinsPerDayPerClubAddress: 4,
  joinsPerDayPerClubDevice: 2,
  /** An account younger than this is "new" to the join limits above and below. */
  newAccountMs: 7 * DAY_MS,
  /**
   * Member places, and places in the request queue, that new accounts cannot take: they may fill a
   * club, or its queue, only up to `membersPerClub` less this many. The rest stays open to
   * established accounts, so a flood of fresh ones cannot lock them out until the owner clears it.
   */
  placesKeptForEstablished: 50,
  /** Tables per club that have not finished. */
  openTablesPerClub: 5,
  /** Clubs one account may own (decision 5: a Four Winds Club subscriber may run up to 3). */
  ownedClubsPerUser: 3,
  /** How long a club keeps its full table cap after the owner's plan lapses. */
  ownerGraceMs: 7 * DAY_MS,
  /** Open tables a club may have once the owner's plan has lapsed past the grace. */
  lapsedOpenTables: 1,
  /**
   * How long a lapse stays attached to the club after it passed on from the lapsed owner: an
   * account that takes the club over without a plan within this time continues that lapse (no new
   * grace). The lapsed account's own record does not expire.
   */
  lapseMemoryMs: 30 * DAY_MS,
  /** Owner lapses kept on file per club. */
  ownerLapsesPerClub: 20,
  /** Banned accounts kept per club. */
  bansPerClub: 500,
  /** Departed members whose standings are kept on file per club (the longest gone are dropped first). */
  formerMembersPerClub: 1000,
  nameLength: 40,
  descriptionLength: 280,
  labelLength: 40,
  /** Finished tables stay in a club's listing for this long. */
  finishedTableMs: DAY_MS,
  /** Finished seasons kept in a club's history. */
  seasonsKept: 24,
  /** Matches closed mid-play kept in a club's history. */
  closedMatchesKept: 20,
} as const;

/**
 * Keep only the known settings, and only when they are real booleans, a known bot skill or a whole
 * number of members from 2 to 4; anything else keeps `base`'s value.
 */
export function sanitizeSettings(input: unknown, base: ClubSettings = DEFAULT_CLUB_SETTINGS): ClubSettings {
  const out: ClubSettings = {
    membersCanOpenTables: base.membersCanOpenTables,
    joinRequiresApproval: base.joinRequiresApproval,
    botSkill: isSkill(base.botSkill) ? base.botSkill : 'club',
    membersToCount: isMembersToCount(base.membersToCount) ? base.membersToCount : DEFAULT_MEMBERS_TO_COUNT,
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  const src = input as Record<string, unknown>;
  if (typeof src.membersCanOpenTables === 'boolean') out.membersCanOpenTables = src.membersCanOpenTables;
  if (typeof src.joinRequiresApproval === 'boolean') out.joinRequiresApproval = src.joinRequiresApproval;
  if (isSkill(src.botSkill)) out.botSkill = src.botSkill;
  if (isMembersToCount(src.membersToCount)) out.membersToCount = src.membersToCount;
  return out;
}

const isMembersToCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= MEMBERS_TO_COUNT_RANGE.min && (v as number) <= MEMBERS_TO_COUNT_RANGE.max;

const isSkill = (v: unknown): v is BotSkill => typeof v === 'string' && Object.prototype.hasOwnProperty.call(BOT_SKILLS, v);

/**
 * A string field from the API, cleaned (`cleanField`: no control or invisible characters, so a NUL
 * can never stop the club being saved) and capped to `max` characters. A value that is not a string
 * is a client error, not a crash. The result may be empty; each caller decides what that means.
 */
export function textField(v: unknown, field: string, max: number, multiline = false): string {
  if (typeof v !== 'string') throw new ClubError('invalid', `${field} must be text`);
  return cleanField(v, max, { multiline });
}

/** Clean up a club read from storage: older rows may hold unchecked rules or the retired `neutralHost` setting. */
export function normalise(c: Club): Club {
  c.rules = sanitizeRules(c.rules);
  c.settings = sanitizeSettings(c.settings);
  c.members = Array.isArray(c.members) ? c.members : [];
  c.pending = Array.isArray(c.pending) ? c.pending : [];
  c.tables = Array.isArray(c.tables) ? c.tables : [];
  c.description = typeof c.description === 'string' ? c.description : '';
  c.season = Number.isInteger(c.season) && (c.season as number) >= 1 ? c.season : 1;
  c.seasonStartedAt = typeof c.seasonStartedAt === 'number' ? c.seasonStartedAt : c.createdAt;
  c.seasons = Array.isArray(c.seasons) ? c.seasons : [];
  c.bans = Array.isArray(c.bans) ? c.bans : [];
  c.ownerLapsedAt = typeof c.ownerLapsedAt === 'number' ? c.ownerLapsedAt : null;
  c.ownerLapses = Array.isArray(c.ownerLapses) ? c.ownerLapses.filter((l) => l && typeof l.userId === 'string' && typeof l.lapsedAt === 'number') : [];
  c.former = Array.isArray(c.former) ? c.former.filter((f) => f && typeof f.userId === 'string') : [];
  if (c.closedMatches !== undefined) {
    const closed = Array.isArray(c.closedMatches) ? c.closedMatches.filter((m) => m && typeof m.table === 'string' && m.closedBy && Array.isArray(m.seats)) : [];
    if (closed.length) c.closedMatches = closed;
    else delete c.closedMatches;
  }
  for (const t of c.tables) t.variant = t.variant === true;
  for (const m of c.members) if (typeof m.seasonPoints !== 'number') m.seasonPoints = m.points;
  return c;
}

export const newMember = (user: Identity, role: ClubRole, at: number): ClubMember => ({ ...user, role, joinedAt: at, points: 0, seasonPoints: 0, matchesPlayed: 0, matchesWon: 0, handsWon: 0 });
