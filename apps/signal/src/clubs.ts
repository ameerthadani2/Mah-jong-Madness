/**
 * Club registry: PokerBros-style private clubs, each with a code, an owner,
 * members, house rules, open tables and standings.
 *
 * The registry keeps every club in memory (reads and membership checks are synchronous) and
 * writes each changed club behind it through the injected store, one club at a time and in order
 * (`repos.clubs` in the server: memory or Postgres). `load()` reads every club at boot; `flush()`
 * waits for the writes still in flight.
 *
 * A member's identity is the account id from their session; their name and avatar come from the
 * user record and are refreshed whenever their membership changes (and when they edit their profile).
 *
 * Every value that arrives from the API is typed `unknown` here and checked
 * before it is stored, so a malformed request becomes a `ClubError` (HTTP 4xx), not a crash.
 *
 * The registry is split by concern. `ClubRegistry` is this file: creating, changing and deleting a club, the lookups the
 * API makes, what a member and anyone else may see, and an account merge, deletion or purge applied to the clubs in
 * memory; with `clubGate`, the room registry's view of the clubs. It is built on four layers of the same object, one file
 * each: `clubcore.ts` (every club in memory and the writes to the store), `clubowners.ts` (the owner's plan),
 * `clubmembers.ts` (joining, requests, removal, bans and roles) and `clubtables.ts` (tables and standings). What a club
 * is, its caps and the checks on what arrives are in `clubrecords.ts`, the rules of the standings in `clubstandings.ts`,
 * and what an account merge and deletion do to clubs in `clubaccounts.ts`. This file exports what it exported before.
 */
import { sanitizeRules } from '@mjm/engine';
import { uniqueCode } from './codes';
import type { ClubGate } from './rooms';
import { CLUB_LIMITS, ClubError, newMember, sanitizeSettings, textField, type Club, type ClubPublicView, type Identity } from './clubrecords';
import { anonymiseSeasonRows, anonymiseUserIn, moveMembershipsIn } from './clubaccounts';
import { ClubTables } from './clubtables';

export {
  CLUB_LIMITS,
  CLUB_ROLES,
  ClubError,
  DEFAULT_CLUB_SETTINGS,
  DEFAULT_MEMBERS_TO_COUNT,
  MEMBERS_TO_COUNT_RANGE,
  isClubRole,
  sanitizeSettings,
  type ClosedMatch,
  type Club,
  type ClubBan,
  type ClubEvent,
  type ClubMember,
  type ClubPublicView,
  type ClubRole,
  type ClubSettings,
  type ClubStore,
  type ClubTable,
  type ClubTablePlayer,
  type FormerMember,
  type Identity,
  type OwnerLapse,
  type PendingRequest,
  type SeasonRecord,
} from './clubrecords';
export { countsForStandings, startingMembers } from './clubstandings';
export { anonymiseSeasonRows, anonymiseUserIn, moveMembershipsIn } from './clubaccounts';

export class ClubRegistry extends ClubTables {
  /**
   * Account merge: move `fromUserId`'s memberships, requests, ownerships and tables to `to` in the
   * registry's own clubs (the same rules as the repositories' `moveMemberships`) and write them.
   * The repositories rewrite their rows in the merge transaction too; applying the change here as
   * well means a write queued by a table event while that transaction ran (which carries the
   * registry's copy) can never put the old rows back, and nothing that happened in memory
   * meanwhile is lost to a reload. Returns the clubs changed.
   */
  moveMemberships(fromUserId: string, to: Identity): string[] {
    const changed = moveMembershipsIn(this.clubs.values(), fromUserId, to, this.now());
    for (const code of changed) {
      this.persistCode(code);
      // Clubs the merged account now owns: its plan decides their table cap (and covers only three).
      if (this.clubs.get(code)?.ownerId === to.userId) void this.refreshOwnerPlan(code);
    }
    return changed;
  }

  /** Account deletion: the in-memory counterpart of the repositories' `anonymiseUser` (see `moveMemberships`). Returns the clubs changed. */
  anonymiseMember(userId: string): string[] {
    const owned = this.ownedBy(userId).map((c) => c.code);
    const changed = anonymiseUserIn(this.clubs, userId);
    for (const code of changed) this.persistCode(code);
    // A club that passed to a successor: the lapse on record follows the rules of a transfer.
    for (const code of owned) {
      const club = this.clubs.get(code);
      if (!club || club.ownerId === userId) continue;
      this.ownerPassed(club, userId);
      void this.refreshOwnerPlan(code);
    }
    return changed;
  }

  /**
   * The hard delete of accounts (30 days after they were deleted) has removed these users, and in
   * Postgres their club rows with them. Drop their member rows and join requests from the clubs in
   * memory too, with any standings on file for them, so the next write of a club matches the store. Bans they made, and bans of them,
   * stay (a ban row names an account, it does not need one), and so do their rows in finished
   * seasons: the points, under "Deleted player". A club one of them still owned (the
   * store refuses to purge an owner, so this is a registry that had fallen behind) passes on as at
   * deletion, or is removed when nobody else is in it. Returns the clubs changed.
   */
  dropPurged(userIds: Iterable<string>): string[] {
    const gone = new Set(userIds);
    if (gone.size === 0) return [];
    const changed = new Set<string>();
    for (const id of gone) {
      if (this.ownedBy(id).length) for (const code of this.anonymiseMember(id)) changed.add(code);
    }
    for (const club of this.clubs.values()) {
      // The name went from the finished seasons at deletion; make sure of it now that the account is gone for good.
      for (const id of gone) if (anonymiseSeasonRows(club, id)) changed.add(club.code);
      const members = club.members.filter((m) => !gone.has(m.userId));
      const pending = club.pending.filter((p) => !gone.has(p.userId));
      const lapses = (club.ownerLapses ?? []).filter((l) => !gone.has(l.userId));
      const former = (club.former ?? []).filter((f) => !gone.has(f.userId));
      if (members.length === club.members.length && pending.length === club.pending.length && lapses.length === (club.ownerLapses ?? []).length && former.length === (club.former ?? []).length) continue;
      club.members = members;
      club.pending = pending;
      club.ownerLapses = lapses;
      club.former = former;
      changed.add(club.code);
    }
    for (const code of changed) this.persistCode(code);
    return [...changed];
  }

  private newCode(): string {
    return uniqueCode((c) => this.clubs.has(c), 6, this.hex);
  }

  createClub(owner: Identity, name: unknown, rules: unknown = {}, settings: unknown = {}): Club {
    const trimmed = textField(name, 'Club name', CLUB_LIMITS.nameLength);
    if (!trimmed) throw new ClubError('invalid', 'Club name is required');
    if (!owner.userId || !owner.name) throw new ClubError('invalid', 'Owner identity is required');
    if (this.ownedBy(owner.userId).length >= CLUB_LIMITS.ownedClubsPerUser) {
      throw new ClubError('limit', `You can own at most ${CLUB_LIMITS.ownedClubsPerUser} clubs`);
    }
    this.requireClubRoom(owner.userId);
    const club: Club = {
      code: this.newCode(),
      name: trimmed,
      description: '',
      ownerId: owner.userId,
      createdAt: this.now(),
      rules: sanitizeRules(rules),
      settings: sanitizeSettings(settings),
      members: [newMember(owner, 'owner', this.now())],
      pending: [],
      tables: [],
      season: 1,
      seasonStartedAt: this.now(),
      seasons: [],
      bans: [],
      ownerLapsedAt: null,
      ownerLapses: [],
      former: [],
    };
    this.clubs.set(club.code, club);
    this.persist(club);
    return club;
  }

  /**
   * Owner only: delete the club. `confirm` must repeat the club's name or code (the app asks the
   * owner to type it). Returns the codes of its tables that are still live, for the caller to close.
   */
  deleteClub(code: string, actorId: string, confirm: unknown): string[] {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner']);
    const typed = typeof confirm === 'string' ? confirm.trim().toLowerCase() : '';
    if (!typed || (typed !== club.name.trim().toLowerCase() && typed !== club.code.toLowerCase())) {
      throw new ClubError('invalid', "Type the club's name to confirm");
    }
    const live = club.tables.filter((t) => t.status !== 'finished').map((t) => t.code);
    this.clubs.delete(club.code);
    this.persistCode(club.code);
    return live;
  }

  update(code: string, actorId: string, patch: { name?: unknown; description?: unknown; rules?: unknown; settings?: unknown }): Club {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner', 'admin']);
    // Validate everything before changing anything, so a bad field leaves the club untouched.
    const name = patch.name === undefined ? undefined : textField(patch.name, 'Club name', CLUB_LIMITS.nameLength);
    const description = patch.description === undefined ? undefined : textField(patch.description, 'Description', CLUB_LIMITS.descriptionLength, true);
    if (name) club.name = name;
    if (description !== undefined) club.description = description;
    if (patch.rules !== undefined) club.rules = sanitizeRules(patch.rules, club.rules);
    if (patch.settings !== undefined) club.settings = sanitizeSettings(patch.settings, club.settings);
    this.persist(club);
    return club;
  }

  club(code: string): Club {
    return this.get(code);
  }

  all(): Club[] {
    return [...this.clubs.values()];
  }

  /**
   * What a member sees: the whole club, except that only the owner and admins see the ban list,
   * and nobody is sent the server's own records (the owner-lapse file, standings kept for members who left).
   */
  static memberView(club: Club, userId: string): Club {
    const { ownerLapses: _lapses, former: _former, ...shown } = club;
    const m = club.members.find((x) => x.userId === userId);
    if (m && (m.role === 'owner' || m.role === 'admin')) return shown;
    const { bans: _bans, ...rest } = shown;
    return rest;
  }

  /** What anyone may see of a club: no member list, standings or tables. */
  static publicView(club: Club): ClubPublicView {
    return { code: club.code, name: club.name, description: club.description, memberCount: club.members.length, joinRequiresApproval: club.settings.joinRequiresApproval };
  }
}

/** The room registry's view of the clubs: who may open and join club tables over the socket. */
export function clubGate(clubs: ClubRegistry): ClubGate {
  return {
    openTable(clubCode, userId, rules) {
      if (!userId) return { error: 'Join the club first' };
      try {
        clubs.assertCanOpenTable(clubCode, userId);
        const setup = clubs.tableSetup(clubCode, userId, rules);
        return { rules: setup.rules, botSkill: setup.botSkill };
      } catch (e) {
        if (e instanceof ClubError) return { error: e.message };
        throw e;
      }
    },
    tableOpened(clubCode, roomCode, userId, rules) {
      clubs.addTable(clubCode, userId, { code: roomCode, rules });
    },
    mayJoin: (clubCode, userId) => clubs.isMember(clubCode, userId),
    isAdmin: (clubCode, userId) => clubs.isAdmin(clubCode, userId),
  };
}
