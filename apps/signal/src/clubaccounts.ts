/**
 * What an account merge and an account deletion do to clubs, applied in place to clubs held in memory (clubs.ts names
 * the parts of the club registry). The memory repository, the Postgres one and the club registry all run these, so the
 * rows in the store and the clubs in memory always agree.
 */
import { DELETED_PLAYER_NAME } from './repos/types';
import { CLUB_LIMITS, type Club, type Identity } from './clubrecords';
import { addStandings, fileStandings, restoreStandings } from './clubstandings';

/**
 * Account merge: the rows `fromUserId` has in the club's finished seasons pass to `to`, under its
 * name. Where both accounts have a row in a season they are one person's, so the points are added
 * and the standings put back in order. Its seats in closed matches, and the closures it made, pass
 * to `to` as well. True when a row changed.
 */
function moveSeasonRows(club: Club, fromUserId: string, to: Identity): boolean {
  let moved = false;
  for (const closed of club.closedMatches ?? []) {
    for (const who of [closed.closedBy, ...closed.seats]) {
      if (who.userId !== fromUserId) continue;
      who.userId = to.userId;
      who.name = to.name;
      moved = true;
    }
  }
  for (const season of club.seasons ?? []) {
    const from = season.standings.find((r) => r.userId === fromUserId);
    if (!from) continue;
    moved = true;
    const kept = season.standings.find((r) => r.userId === to.userId);
    if (kept) {
      kept.points += from.points;
      season.standings = season.standings.filter((r) => r !== from).sort((a, b) => b.points - a.points);
    } else {
      from.userId = to.userId;
      from.name = to.name;
    }
  }
  return moved;
}

/**
 * Account deletion (and the purge that follows it): the account's rows in the club's finished
 * seasons keep their points and lose the name, and so do its seats in closed matches and the
 * closures it made. True when a row changed.
 */
export function anonymiseSeasonRows(club: Club, userId: string): boolean {
  let renamed = false;
  for (const closed of club.closedMatches ?? []) {
    for (const who of [closed.closedBy, ...closed.seats]) {
      if (who.userId !== userId || who.name === DELETED_PLAYER_NAME) continue;
      who.name = DELETED_PLAYER_NAME;
      renamed = true;
    }
  }
  for (const season of club.seasons ?? []) {
    for (const row of season.standings) {
      if (row.userId !== userId || row.name === DELETED_PLAYER_NAME) continue;
      row.name = DELETED_PLAYER_NAME;
      renamed = true;
    }
  }
  return renamed;
}

/**
 * Account merge, applied in place to clubs held in memory: `fromUserId`'s memberships and pending
 * requests pass to `to` (where both have a row the stronger one stays: member beats pending; on a
 * tie `to`'s row is kept), clubs `fromUserId` owns transfer, and its table listings are re-attributed.
 * The two accounts are one person, so every club passes to `to` even when that takes it past
 * `CLUB_LIMITS.ownedClubsPerUser`: the plan covers only the first three (see `ClubRegistry.covered`),
 * and the rest run as lapsed clubs until they are passed on. A lapse on file for `fromUserId` as an
 * owner follows it too. Standings on file for either account in a club (it had left) are added to
 * the member row `to` ends up with, or stay on file under `to`, and its rows in finished seasons
 * pass to `to` (`moveSeasonRows`). Returns the codes of the clubs
 * changed. The memory repository, the Postgres one and the registry all use this, so the rows in
 * the store and the clubs in memory always agree. `at` is the time of the merge.
 */
export function moveMembershipsIn(clubs: Iterable<Club>, fromUserId: string, to: Identity, at: number = Date.now()): string[] {
  const changed: string[] = [];
  const rename = (x: Identity) => {
    x.userId = to.userId;
    x.name = to.name;
    if (to.avatar === undefined) delete x.avatar;
    else x.avatar = to.avatar;
  };
  for (const club of clubs) {
    const fromMember = club.members.find((m) => m.userId === fromUserId);
    const fromPending = club.pending.find((p) => p.userId === fromUserId);
    const ownsIt = club.ownerId === fromUserId;
    const bans = club.bans ?? [];
    const fromBan = bans.find((b) => b.userId === fromUserId);
    const fromLapse = (club.ownerLapses ?? []).find((l) => l.userId === fromUserId);
    const fromFormer = (club.former ?? []).find((f) => f.userId === fromUserId);
    const inSeasons = moveSeasonRows(club, fromUserId, to);
    if (!fromMember && !fromPending && !ownsIt && !fromBan && !fromLapse && !fromFormer && !inSeasons) continue;
    changed.push(club.code);
    if (fromLapse) {
      const toLapse = club.ownerLapses!.find((l) => l.userId === to.userId);
      if (toLapse) {
        toLapse.lapsedAt = Math.min(toLapse.lapsedAt, fromLapse.lapsedAt);
        if (fromLapse.until === null) toLapse.until = null;
        club.ownerLapses = club.ownerLapses!.filter((l) => l !== fromLapse);
      } else fromLapse.userId = to.userId;
    }
    const toMember = club.members.find((m) => m.userId === to.userId);
    if (fromMember) {
      if (toMember) club.members = club.members.filter((m) => m !== fromMember);
      else {
        rename(fromMember);
        club.pending = club.pending.filter((p) => p.userId !== to.userId);
      }
    }
    if (fromPending) {
      const toHasRow = club.members.some((m) => m.userId === to.userId) || club.pending.some((p) => p !== fromPending && p.userId === to.userId);
      if (toHasRow) club.pending = club.pending.filter((p) => p !== fromPending);
      else rename(fromPending);
    }
    if (ownsIt) {
      club.ownerId = to.userId;
      const owner = club.members.find((m) => m.userId === to.userId);
      if (owner) owner.role = 'owner';
    }
    for (const t of club.tables) {
      if (t.createdBy === fromUserId) t.createdBy = to.userId;
      for (const s of t.startedWith ?? []) if (s.userId === fromUserId) s.userId = to.userId;
    }
    // Standings on file: one person, one row. They join the member row, or stay on file under `to`.
    const nowMember = club.members.find((m) => m.userId === to.userId);
    const toFormer = (club.former ?? []).find((f) => f.userId === to.userId);
    if (nowMember) {
      restoreStandings(club, nowMember);
      if (fromFormer) {
        addStandings(nowMember, fromFormer, club.season ?? 1);
        club.former = (club.former ?? []).filter((f) => f !== fromFormer);
      }
    } else if (fromFormer) {
      if (toFormer) {
        const season = Math.max(toFormer.season, fromFormer.season);
        if (toFormer.season !== season) toFormer.seasonPoints = 0;
        toFormer.season = season;
        addStandings(toFormer, fromFormer, season);
        toFormer.leftAt = Math.max(toFormer.leftAt, fromFormer.leftAt);
        club.former = (club.former ?? []).filter((f) => f !== fromFormer);
      } else fromFormer.userId = to.userId;
    }
    // A ban follows the account it was moved into, and beats any membership there (the owner's excepted).
    if (fromBan) {
      if (bans.some((b) => b.userId === to.userId)) club.bans = bans.filter((b) => b !== fromBan);
      else {
        fromBan.userId = to.userId;
        fromBan.name = to.name;
      }
    }
    if ((club.bans ?? []).some((b) => b.userId === to.userId)) {
      for (const m of club.members) if (m.userId === to.userId && m.role !== 'owner') fileStandings(club, m, at);
      club.members = club.members.filter((m) => m.userId !== to.userId || m.role === 'owner');
      club.pending = club.pending.filter((p) => p.userId !== to.userId);
    }
  }
  return changed;
}

/**
 * Account deletion, applied in place: the user's member rows become "Deleted player" with no
 * avatar, so do their rows in the finished seasons (whether or not they are still a member),
 * pending requests are dropped, and a club they owned passes to its senior admin (the
 * earliest-joined one), else its earliest member, skipping accounts that already own
 * `CLUB_LIMITS.ownedClubsPerUser` clubs and members who have deleted their own account. When
 * everyone left is at the cap the senior one takes it all the same (a club needs an owner), and it
 * runs as a lapsed club until they pass it on (`ClubRegistry.covered`). A club with nobody else
 * left in it is removed from `clubs`. Returns the codes of the clubs changed, the removed ones
 * included. Shared by the memory repository, the Postgres one and the registry, like
 * `moveMembershipsIn`. `ownedCount` says how many clubs an account owns when `clubs` is not every
 * club there is (Postgres loads only the ones this user is in).
 */
export function anonymiseUserIn(clubs: Map<string, Club>, userId: string, ownedCount?: (userId: string) => number): string[] {
  const changed: string[] = [];
  const handedOver = new Map<string, number>();
  const owned = (id: string) => (ownedCount ? ownedCount(id) + (handedOver.get(id) ?? 0) : [...clubs.values()].filter((c) => c.ownerId === id).length);
  for (const club of [...clubs.values()]) {
    let touched = false;
    for (const m of club.members) {
      if (m.userId !== userId) continue;
      m.name = DELETED_PLAYER_NAME;
      delete m.avatar;
      touched = true;
    }
    const before = club.pending.length;
    club.pending = club.pending.filter((p) => p.userId !== userId);
    for (const b of club.bans ?? []) {
      if (b.userId !== userId) continue;
      b.name = DELETED_PLAYER_NAME;
      touched = true;
    }
    if (anonymiseSeasonRows(club, userId)) touched = true;
    if (club.ownerId === userId) {
      touched = true;
      const candidates = club.members
        .filter((m) => m.userId !== userId && m.name !== DELETED_PLAYER_NAME)
        .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin') || a.joinedAt - b.joinedAt || a.userId.localeCompare(b.userId));
      const successor = candidates.find((m) => owned(m.userId) < CLUB_LIMITS.ownedClubsPerUser) ?? candidates[0];
      if (!successor) {
        clubs.delete(club.code);
        changed.push(club.code);
        continue;
      }
      club.ownerId = successor.userId;
      successor.role = 'owner';
      handedOver.set(successor.userId, (handedOver.get(successor.userId) ?? 0) + 1);
      for (const m of club.members) if (m.userId === userId) m.role = 'member';
    }
    if (touched || club.pending.length !== before) changed.push(club.code);
  }
  return changed;
}
