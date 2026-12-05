/**
 * The rules of club standings (clubs.ts names the parts of the club registry): the standings put on file for a member who
 * goes and given back when they return, and which club members a match started with and whether it counts at all.
 */
import { CLUB_LIMITS, DEFAULT_MEMBERS_TO_COUNT, MEMBERS_TO_COUNT_RANGE, type Club, type ClubMember, type ClubTable, type FormerMember } from './clubrecords';

export type Standing = Pick<ClubMember, 'points' | 'matchesPlayed' | 'matchesWon' | 'handsWon'> & { seasonPoints?: number };

/** Add a row of standings on file to another row (a member's, or another one on file). Season points count only for the season `into` is in. */
export function addStandings(into: Standing, from: FormerMember, season: number): void {
  into.points += from.points;
  into.seasonPoints = (into.seasonPoints ?? 0) + (from.season === season ? from.seasonPoints : 0);
  into.matchesPlayed += from.matchesPlayed;
  into.matchesWon += from.matchesWon;
  into.handsWon += from.handsWon;
}

/**
 * A member is going (leaving, removed, banned): put their standings on file. Nothing is filed for
 * a member with no results who is not at one of the club's tables either, so accounts that only
 * join and leave cost nothing.
 */
export function fileStandings(club: Club, m: ClubMember, at: number): void {
  const seated = club.tables.some((t) => t.status !== 'finished' && ((t.startedWith ?? []).some((s) => s.userId === m.userId) || (t.players ?? []).some((p) => !p.isBot && p.userId === m.userId)));
  if (!seated && m.points === 0 && (m.seasonPoints ?? 0) === 0 && m.matchesPlayed === 0 && m.matchesWon === 0 && m.handsWon === 0) return;
  const season = club.season ?? 1;
  const row: FormerMember = { userId: m.userId, leftAt: at, season, points: m.points, seasonPoints: m.seasonPoints ?? m.points, matchesPlayed: m.matchesPlayed, matchesWon: m.matchesWon, handsWon: m.handsWon };
  const former = (club.former ??= []);
  const old = former.find((f) => f.userId === m.userId);
  if (old) {
    addStandings(row, old, season);
    former.splice(former.indexOf(old), 1);
  }
  former.push(row);
  if (former.length > CLUB_LIMITS.formerMembersPerClub) {
    former.sort((a, b) => a.leftAt - b.leftAt);
    former.splice(0, former.length - CLUB_LIMITS.formerMembersPerClub);
  }
}

/** An account is (back) in the club: whatever standings it has on file return to its member row. */
export function restoreStandings(club: Club, m: ClubMember): void {
  const former = club.former ?? [];
  const row = former.find((f) => f.userId === m.userId);
  if (!row) return;
  addStandings(m, row, club.season ?? 1);
  club.former = former.filter((f) => f !== row);
}

/** The row of standings on file for an account that has left, made if there is none yet. */
export function onFile(club: Club, userId: string, at: number): FormerMember {
  const former = (club.former ??= []);
  let row = former.find((f) => f.userId === userId);
  if (!row) {
    row = { userId, leftAt: at, season: club.season ?? 1, points: 0, seasonPoints: 0, matchesPlayed: 0, matchesWon: 0, handsWon: 0 };
    former.push(row);
  }
  return row;
}

/**
 * The club members a match at this table started with, by seat (decision 5): the list written
 * when play began. A table with no such list (its match began before the list existed, or no
 * start was ever reported) falls back to the humans seated now who are members, or who left the
 * club after the table was opened.
 */
export function startingMembers(club: Club, table: ClubTable, seats: ReadonlyArray<{ seat?: number; userId?: string; isBot: boolean }>): Array<{ seat: number; userId: string }> {
  if (table.startedWith) return table.startedWith;
  const wasMember = (id: string) => club.members.some((m) => m.userId === id) || (club.former ?? []).some((f) => f.userId === id && f.leftAt >= table.createdAt);
  return seats.flatMap((s, i) => (!s.isBot && s.userId && wasMember(s.userId) ? [{ seat: s.seat ?? i, userId: s.userId }] : []));
}

/**
 * Whether a finished match at a club table moves the standings: not at a variant table (other
 * rules than the house's), only when at least as many different club members as the club required
 * when the match started (`ClubTable.membersToCount`; the club's current setting for a table whose
 * start was never noted, two for a match noted before the setting existed) were seated when it
 * started (`startingMembers`), and never when one account held two seats (the table host refuses
 * that; this guard stays in case it ever slips). A member alone against bots, or a member with a
 * second account outside the club, scores nothing, so standings cannot be farmed against bots.
 * What happens after the start does not change the answer: a member who leaves the club, or is
 * taken off the table, before the end cannot void the others' result.
 */
export function countsForStandings(club: Club, table: ClubTable, seats: ReadonlyArray<{ seat?: number; userId?: string; isBot: boolean }>): boolean {
  if (table.variant) return false;
  const humans = seats.filter((s) => !s.isBot && s.userId).map((s) => s.userId!);
  if (new Set(humans).size !== humans.length) return false;
  const members = startingMembers(club, table, seats).map((s) => s.userId);
  const needed = table.membersToCount ?? (table.startedWith ? MEMBERS_TO_COUNT_RANGE.min : (club.settings.membersToCount ?? DEFAULT_MEMBERS_TO_COUNT));
  return members.length >= needed && new Set(members).size === members.length;
}
