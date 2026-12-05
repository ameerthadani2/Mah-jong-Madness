/**
 * Membership of a club (`ClubMembers`, under `ClubRegistry`; clubs.ts names the parts): joining or asking to join, with
 * the join allowances per address, device and club (kept in the store under salted keys); approving, turning down and
 * expiring requests; leaving and removal, bans and roles; the room left in a club and for an account; and a member's name
 * and avatar kept up to date.
 */
import { createHash } from 'node:crypto';
import type { JoinHourRecord } from './repos/types';
import { CLUB_LIMITS, CLUB_ROLES, ClubError, DAY_MS, HOUR_MS, isClubRole, newMember, type Club, type ClubMember, type Identity } from './clubrecords';
import { fileStandings, restoreStandings } from './clubstandings';
import { ClubOwners } from './clubowners';

export abstract class ClubMembers extends ClubOwners {
  /** Drop stored join allowances that have refilled (the server runs this every hour). */
  async pruneAllowances(): Promise<void> {
    if (!this.allowances) return;
    await this.allowances.prune(this.now() - DAY_MS);
    await this.allowances.pruneHours(this.now() - HOUR_MS);
  }

  /** Resolves once every join allowance spent so far is in the store (the API answers a join after it). */
  allowancesSaved(): Promise<void> {
    return this.allowanceWrites;
  }

  /** The salted hash an address or device is kept under: the store never holds the address itself. */
  private allowanceKey(kind: 'address' | 'device', value: string): string {
    return createHash('sha256').update(`${this.allowanceSalt}:${kind}:${value}`).digest('hex').slice(0, 32);
  }

  private saveAllowance(kind: 'address' | 'device', clubCode: string, key: string): void {
    const store = this.allowances;
    const state = (kind === 'address' ? this.joinsByClubAddress : this.joinsByClubDevice).state(`${clubCode} ${key}`);
    if (!store || !state) return;
    this.allowanceWrites = this.allowanceWrites.then(() => store.save({ kind, clubCode, key, tokens: state.tokens, updatedAt: state.at })).catch((e: Error) => console.error('[signal] club join allowance not saved:', e.message));
  }

  private saveHour(kind: JoinHourRecord['kind'], key: string): void {
    const store = this.allowances;
    const state = this.hourly(kind).state(key);
    if (!store || !state) return;
    this.allowanceWrites = this.allowanceWrites.then(() => store.saveHour({ kind, key, tokens: state.tokens, updatedAt: state.at })).catch((e: Error) => console.error('[signal] club join allowance not saved:', e.message));
  }

  /**
   * Drop join requests made before `before` (default: older than `CLUB_LIMITS.pendingRequestMs`).
   * The server runs this every hour; a club also does it for itself whenever someone asks to join.
   * Returns how many went.
   */
  expirePending(before: number = this.now() - CLUB_LIMITS.pendingRequestMs): number {
    let dropped = 0;
    for (const club of this.clubs.values()) dropped += this.expirePendingIn(club, before);
    return dropped;
  }

  private expirePendingIn(club: Club, before: number): number {
    const kept = club.pending.filter((p) => (p.requestedAt ?? before) >= before);
    const dropped = club.pending.length - kept.length;
    if (dropped === 0) return 0;
    club.pending = kept;
    this.persist(club);
    return dropped;
  }

  /**
   * Write a user's current name and avatar over their rows in every club (members and pending
   * requests), so standings show what the user record says. Only clubs that change are written.
   */
  refreshMember(user: Identity): void {
    for (const club of this.clubs.values()) {
      let changed = false;
      for (const row of [...club.members, ...club.pending]) {
        if (row.userId !== user.userId) continue;
        if (row.name !== user.name || row.avatar !== user.avatar) {
          row.name = user.name;
          if (user.avatar === undefined) delete row.avatar;
          else row.avatar = user.avatar;
          changed = true;
        }
      }
      if (changed) this.persist(club);
    }
  }

  /** True when the user is a full member (pending requests do not count). */
  isMember(code: string, userId: string | undefined): boolean {
    if (!userId) return false;
    const club = this.clubs.get(code.toUpperCase());
    return !!club && club.members.some((m) => m.userId === userId);
  }

  /** True when the user is the club's owner or one of its admins. */
  isAdmin(code: string, userId: string | undefined): boolean {
    if (!userId) return false;
    const club = this.clubs.get(code.toUpperCase());
    const m = club?.members.find((x) => x.userId === userId);
    return !!m && (m.role === 'owner' || m.role === 'admin');
  }

  protected requireClubRoom(userId: string): void {
    if (this.clubsForUser(userId).length >= CLUB_LIMITS.clubsPerUser) {
      throw new ClubError('limit', `You can belong to at most ${CLUB_LIMITS.clubsPerUser} clubs; leave one first`);
    }
  }

  private requireMemberRoom(club: Club): void {
    if (club.members.length >= CLUB_LIMITS.membersPerClub) throw new ClubError('limit', `This club is full (${CLUB_LIMITS.membersPerClub} members)`);
  }

  /** True when the account is on this club's ban list. */
  isBanned(code: string, userId: string | undefined): boolean {
    if (!userId) return false;
    return (this.clubs.get(code.toUpperCase())?.bans ?? []).some((b) => b.userId === userId);
  }

  /**
   * Join a club, or ask to (a club that approves its members). `from` is the client address of a
   * request over the API: a new member or request is then charged to that address and to the
   * club (`joinsPerHourPerIp`, `joinsPerHourPerClub`), so throwaway accounts cannot fill a club or
   * its request queue in one go. With `accountCreatedAt`, an account younger than
   * `CLUB_LIMITS.newAccountMs` is charged to the club's allowance for new accounts and cannot take
   * the last `placesKeptForEstablished` places of the club or of its queue. Whatever the account's
   * age, one address and one device (`device`, the install the app reported) add only
   * `joinsPerDayPerClubAddress` and `joinsPerDayPerClubDevice` accounts a day to one club. Asking
   * again while already in, or already waiting, costs nothing.
   */
  joinClub(code: string, user: Identity, from?: { ip: string; accountCreatedAt?: number; device?: string | null }): { club: Club; status: 'joined' | 'pending' | 'already' } {
    const club = this.get(code);
    if (this.member(club, user.userId)) return { club, status: 'already' };
    if (this.isBanned(club.code, user.userId)) throw new ClubError('forbidden', 'You cannot join this club');
    this.expirePendingIn(club, this.now() - CLUB_LIMITS.pendingRequestMs);
    if (club.pending.some((p) => p.userId === user.userId)) return { club, status: 'pending' };
    this.requireClubRoom(user.userId);
    const isNew = typeof from?.accountCreatedAt === 'number' && this.now() - from.accountCreatedAt < CLUB_LIMITS.newAccountMs;
    const room = CLUB_LIMITS.membersPerClub - (isNew ? CLUB_LIMITS.placesKeptForEstablished : 0);
    if (club.settings.joinRequiresApproval) {
      if (club.pending.length >= room) throw new ClubError('limit', 'This club has too many pending requests; try again later');
      this.chargeJoin(club, from, isNew);
      club.pending.push({ userId: user.userId, name: user.name, ...(user.avatar === undefined ? {} : { avatar: user.avatar }), requestedAt: this.now() });
      this.persist(club);
      return { club, status: 'pending' };
    }
    this.requireMemberRoom(club);
    if (club.members.length >= room) throw new ClubError('limit', 'This club has no room for new accounts right now; try again later');
    this.chargeJoin(club, from, isNew);
    this.admit(club, user);
    this.persist(club);
    return { club, status: 'joined' };
  }

  /**
   * Spend one join from the address and from the club (its allowance for new accounts when `isNew`);
   * 429 `rate_limited` when either has run out.
   */
  private chargeJoin(club: Club, from: { ip: string; device?: string | null } | undefined, isNew: boolean): void {
    if (!from) return;
    // The per-club address and device allowances are checked before anything is spent, so a refusal costs nothing.
    const addressKey = this.allowanceKey('address', from.ip);
    const deviceKey = from.device ? this.allowanceKey('device', from.device) : null;
    const byAddress = `${club.code} ${addressKey}`;
    const byDevice = deviceKey ? `${club.code} ${deviceKey}` : null;
    if (!this.joinsByClubAddress.has(byAddress)) throw new ClubError('rate_limited', 'Too many accounts have joined this club from this connection today; try again tomorrow');
    if (byDevice && !this.joinsByClubDevice.has(byDevice)) throw new ClubError('rate_limited', 'Too many accounts have joined this club from this device today; try again tomorrow');
    if (!this.joinsByIp.take(addressKey)) throw new ClubError('rate_limited', 'Too many clubs joined from this connection; try again in an hour');
    this.saveHour('address', addressKey);
    const clubKind = isNew ? 'club_new' : 'club';
    if (!this.hourly(clubKind).take(club.code)) throw new ClubError('rate_limited', 'This club is getting a lot of join requests; try again later');
    this.saveHour(clubKind, club.code);
    this.joinsByClubAddress.take(byAddress);
    this.saveAllowance('address', club.code, addressKey);
    if (byDevice && deviceKey) {
      this.joinsByClubDevice.take(byDevice);
      this.saveAllowance('device', club.code, deviceKey);
    }
  }

  /** Make an account a member. Standings it left on file here come back with it (decision 5). */
  private admit(club: Club, user: Identity): ClubMember {
    const m = newMember({ userId: user.userId, name: user.name, ...(user.avatar === undefined ? {} : { avatar: user.avatar }) }, 'member', this.now());
    restoreStandings(club, m);
    club.members.push(m);
    return m;
  }

  approve(code: string, actorId: string, userId: string): Club {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner', 'admin']);
    const idx = club.pending.findIndex((p) => p.userId === userId);
    if (idx < 0) throw new ClubError('not_found', 'No pending request for that user');
    this.requireMemberRoom(club);
    const [user] = club.pending.splice(idx, 1);
    this.admit(club, user);
    this.persist(club);
    this.emit({ type: 'member_approved', club, userId, by: actorId });
    return club;
  }

  /**
   * A member leaves, or the owner or an admin removes one. Their standings go on file (hidden) and
   * come back if they rejoin, so leaving never wipes a score; a match they are seated in still
   * counts, and they are still charged their result (decision 5).
   */
  removeMember(code: string, actorId: string, userId: string): Club {
    const club = this.get(code);
    if (userId === club.ownerId) throw new ClubError('forbidden', 'The owner cannot leave; transfer ownership first');
    if (actorId !== userId) this.assertOutranks(club, actorId, userId);
    const leaving = this.member(club, userId);
    if (leaving) fileStandings(club, leaving, this.now());
    club.members = club.members.filter((m) => m.userId !== userId);
    club.pending = club.pending.filter((p) => p.userId !== userId);
    this.persist(club);
    return club;
  }

  /** Owner or admin: turn down a pending join request. */
  reject(code: string, actorId: string, userId: string): Club {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner', 'admin']);
    const before = club.pending.length;
    club.pending = club.pending.filter((p) => p.userId !== userId);
    if (club.pending.length === before) throw new ClubError('not_found', 'No pending request for that user');
    this.persist(club);
    return club;
  }

  /**
   * Owner or admin: turn down every pending join request at once, or only the ones named in
   * `userIds` (the app sends the requests it was showing, so one that arrives while the owner is
   * deciding is not swept away unseen). Clearing a queue also gives the club its hourly join
   * allowance back, so the people the owner does want can ask at once after a flood. Returns the
   * club and how many requests went.
   */
  rejectAll(code: string, actorId: string, userIds?: unknown): { club: Club; rejected: number } {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner', 'admin']);
    if (userIds !== undefined && userIds !== null && (!Array.isArray(userIds) || userIds.length > CLUB_LIMITS.membersPerClub || userIds.some((id) => typeof id !== 'string'))) {
      throw new ClubError('invalid', 'userIds must be a list of account ids');
    }
    const only = Array.isArray(userIds) ? new Set(userIds as string[]) : null;
    const kept = only ? club.pending.filter((p) => !only.has(p.userId)) : [];
    const rejected = club.pending.length - kept.length;
    if (rejected > 0) {
      club.pending = kept;
      this.refillClubHours(club.code);
      this.persist(club);
    }
    return { club, rejected };
  }

  /** Give a club its hourly join allowances back, in the store too, so a restart does not take them away again. */
  private refillClubHours(code: string): void {
    const store = this.allowances;
    const at = this.now();
    for (const kind of ['club', 'club_new'] as const) {
      this.hourly(kind).forget(code);
      if (!store) continue;
      this.allowanceWrites = this.allowanceWrites.then(() => store.saveHour({ kind, key: code, tokens: CLUB_LIMITS.joinsPerHourPerClub, updatedAt: at })).catch((e: Error) => console.error('[signal] club join allowance not saved:', e.message));
    }
  }

  /**
   * Check that `actorId` may act against `userId` in this club (remove, ban, take off a table):
   * the owner may act against anyone but themselves; an admin only against plain members and
   * accounts outside the club. Returns the club.
   */
  protected assertOutranks(club: Club, actorId: string, userId: string): ClubMember {
    const actor = this.requireRole(club, actorId, ['owner', 'admin']);
    if (userId === actorId) throw new ClubError('forbidden', 'You cannot do that to yourself');
    if (userId === club.ownerId) throw new ClubError('forbidden', 'The owner cannot be removed; transfer ownership first');
    const target = this.member(club, userId);
    if (actor.role === 'admin' && target?.role === 'admin') throw new ClubError('forbidden', 'Only the owner can remove an admin');
    return actor;
  }

  /**
   * Owner or admin: ban an account. Its membership or pending request goes, and it can no longer
   * join, ask to join, or join the club's tables until it is unbanned. The caller takes it off the
   * club's live tables. `who` names an account that is not in the club (from its user record).
   */
  ban(code: string, actorId: string, userId: unknown, who?: Identity): Club {
    const club = this.get(code);
    if (typeof userId !== 'string' || !/^[\w-]{6,64}$/.test(userId)) throw new ClubError('invalid', 'userId must be an account id');
    const actor = this.assertOutranks(club, actorId, userId);
    const bans = (club.bans ??= []);
    if (!bans.some((b) => b.userId === userId)) {
      if (bans.length >= CLUB_LIMITS.bansPerClub) throw new ClubError('limit', `This club already has ${CLUB_LIMITS.bansPerClub} banned accounts; unban one first`);
      const row = this.member(club, userId) ?? club.pending.find((p) => p.userId === userId) ?? who;
      if (!row) throw new ClubError('not_found', 'Member not found');
      bans.push({ userId, name: row.name, bannedAt: this.now(), by: actor.userId });
    }
    const banned = this.member(club, userId);
    if (banned) fileStandings(club, banned, this.now());
    club.members = club.members.filter((m) => m.userId !== userId);
    club.pending = club.pending.filter((p) => p.userId !== userId);
    this.persist(club);
    return club;
  }

  /** Owner or admin: lift a ban. The account may then ask to join again like anyone else. */
  unban(code: string, actorId: string, userId: string): Club {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner', 'admin']);
    const bans = club.bans ?? [];
    if (!bans.some((b) => b.userId === userId)) throw new ClubError('not_found', 'That account is not banned');
    club.bans = bans.filter((b) => b.userId !== userId);
    this.persist(club);
    return club;
  }

  setRole(code: string, actorId: string, userId: string, role: unknown): Club {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner']);
    if (!isClubRole(role)) throw new ClubError('invalid', `Role must be one of ${CLUB_ROLES.join(', ')}`);
    // Without this check an owner could demote themselves and leave the club with no owner.
    if (userId === actorId) throw new ClubError('forbidden', 'The owner cannot change their own role; transfer ownership instead');
    const m = this.member(club, userId);
    if (!m) throw new ClubError('not_found', 'Member not found');
    if (role === 'owner') {
      // Decision 5: one account runs at most three clubs, however it comes by them.
      if (this.ownedBy(userId).length >= CLUB_LIMITS.ownedClubsPerUser) {
        throw new ClubError('limit', `That member already owns ${CLUB_LIMITS.ownedClubsPerUser} clubs, the most one account may own`);
      }
      const prev = this.member(club, club.ownerId);
      if (prev) prev.role = 'admin';
      club.ownerId = userId;
      this.ownerPassed(club, actorId);
    }
    m.role = role;
    this.persist(club);
    return club;
  }

  clubsForUser(userId: string): Club[] {
    return [...this.clubs.values()].filter((c) => c.members.some((m) => m.userId === userId) || c.pending.some((p) => p.userId === userId));
  }
}
