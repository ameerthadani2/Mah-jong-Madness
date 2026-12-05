/**
 * A club's tables and standings (`ClubTables`, under `ClubRegistry`; clubs.ts names the parts): who may open a table and
 * with which rules and bots, the listing kept in step with each hosted table (and reconciled after a boot), closing a
 * table and taking a player off one, a finished match added to the standings, and the seasons.
 */
import { sanitizeRules, type BotSkill, type RuleSet } from '@mjm/engine';
import type { HostEvent } from '@mjm/net';
import { cleanField } from './limits';
import { CLUB_LIMITS, ClubError, DEFAULT_CLUB_SETTINGS, DEFAULT_MEMBERS_TO_COUNT, textField, type ClosedMatch, type Club, type ClubMember, type ClubTable, type SeasonRecord } from './clubrecords';
import { countsForStandings, onFile, startingMembers, type Standing } from './clubstandings';
import { ClubMembers } from './clubmembers';

/** True when two rule sets are the same in every field. */
function sameRules(a: RuleSet, b: RuleSet): boolean {
  return (Object.keys(a) as Array<keyof RuleSet>).every((k) => a[k] === b[k]);
}

export abstract class ClubTables extends ClubMembers {
  /**
   * Reconcile club table listings with the tables actually running after a boot: a table whose
   * room was restored stays listed (its players shown as disconnected until they return); one
   * that was not finished but has no room is a ghost and is removed, so it no longer uses up the
   * club's open-table cap. Finished tables older than `finishedTableMs` are dropped as well.
   */
  reconcileTables(isLive: (roomCode: string) => boolean): void {
    const cutoff = this.now() - CLUB_LIMITS.finishedTableMs;
    for (const club of this.clubs.values()) {
      const before = JSON.stringify(club.tables);
      club.tables = club.tables
        .filter((t) => (t.status === 'finished' ? t.createdAt >= cutoff : isLive(t.code)))
        .map((t) => (t.status === 'finished' ? t : { ...t, players: (t.players ?? []).map((p) => ({ ...p, connected: false })) }));
      if (JSON.stringify(club.tables) !== before) this.persist(club);
    }
  }

  /**
   * Drop finished table listings created before `before` (the server runs this every hour). It
   * also starts a check of every owner's plan while the store is live (see `checkOwnerPlans`).
   */
  pruneFinishedTables(before: number): void {
    void this.checkOwnerPlans();
    for (const club of this.clubs.values()) {
      const kept = club.tables.filter((t) => t.status !== 'finished' || t.createdAt >= before);
      if (kept.length === club.tables.length) continue;
      club.tables = kept;
      this.persist(club);
    }
  }

  /**
   * Owner or admin: check that `actorId` may take `userId` off one of this club's tables, and that
   * the table is the club's. The room registry does the rest.
   */
  assertCanEvict(code: string, actorId: string, tableCode: string, userId: unknown): string {
    const club = this.get(code);
    if (typeof userId !== 'string' || !userId) throw new ClubError('invalid', 'userId must be an account id');
    if (!club.tables.some((t) => t.code === tableCode.toUpperCase() && t.status !== 'finished')) throw new ClubError('not_found', 'Table not found');
    this.assertOutranks(club, actorId, userId);
    return userId;
  }

  /**
   * Owner or admin: close one of the club's tables. The listing goes at once and the match counts
   * for nothing; the caller ends the room (`RoomRegistry.closeTable`). A match closed while it was
   * being played leaves a record in the club (`closedMatches`): the hand it had reached, each seat's
   * points at that moment and who closed it, so a closure is never silent.
   */
  closeTable(code: string, actorId: string, tableCode: string): Club {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner', 'admin']);
    const wanted = tableCode.toUpperCase();
    const table = club.tables.find((t) => t.code === wanted);
    if (!table) throw new ClubError('not_found', 'Table not found');
    if (table.status === 'playing') {
      const by = this.member(club, actorId);
      const record: ClosedMatch = {
        table: table.code,
        label: table.label,
        closedAt: this.now(),
        closedBy: { userId: actorId, name: by?.name ?? '' },
        handNumber: table.handNumber,
        seats: table.players.map((p) => ({ seat: p.seat, name: p.name, ...(p.userId ? { userId: p.userId } : {}), isBot: p.isBot, points: table.scores[p.seat] ?? 0 })),
      };
      club.closedMatches = [...(club.closedMatches ?? []), record].slice(-CLUB_LIMITS.closedMatchesKept);
    }
    // removeTable writes the club, the record with it.
    this.removeTable(club.code, wanted);
    return club;
  }

  clubForTable(tableCode: string): Club | undefined {
    for (const c of this.clubs.values()) if (c.tables.some((t) => t.code === tableCode)) return c;
    return undefined;
  }

  /**
   * Check that `actorId` may open a table in this club right now. The API calls this before
   * creating the room, so a refusal never leaves an orphaned hosted table behind.
   */
  assertCanOpenTable(code: string, actorId: string): ClubMember {
    const club = this.get(code);
    const m = this.member(club, actorId);
    if (!m) throw new ClubError('forbidden', 'Join the club first');
    if (!club.settings.membersCanOpenTables && m.role === 'member') throw new ClubError('forbidden', 'Only admins can open tables in this club');
    const open = club.tables.filter((t) => t.status !== 'finished').length;
    if (this.ownerRestricted(club) && open >= CLUB_LIMITS.lapsedOpenTables) {
      throw new ClubError('limit', `This club can have only ${CLUB_LIMITS.lapsedOpenTables} open table until its owner renews The Four Winds Club`);
    }
    if (open >= CLUB_LIMITS.openTablesPerClub) {
      throw new ClubError('limit', `This club already has ${CLUB_LIMITS.openTablesPerClub} open tables; finish one first`);
    }
    return m;
  }

  /**
   * The rules and bot strength a new table opened by `actorId` plays with (house rules, decision 1):
   * a member's table always uses the club's rules, whatever they asked for. An owner or admin may
   * ask for other rules; such a table is a variant and never counts toward the standings. The bots
   * are always the club's.
   */
  tableSetup(code: string, actorId: string, requested: unknown): { rules: RuleSet; variant: boolean; botSkill: BotSkill } {
    const club = this.get(code);
    const m = this.member(club, actorId);
    const botSkill = club.settings.botSkill ?? DEFAULT_CLUB_SETTINGS.botSkill!;
    if (!m || m.role === 'member' || requested === undefined || requested === null) return { rules: { ...club.rules }, variant: false, botSkill };
    const rules = sanitizeRules(requested, club.rules);
    return { rules, variant: !sameRules(rules, club.rules), botSkill };
  }

  /** Register a table (room) opened for this club. The caller creates the room with `tableSetup`'s rules. */
  addTable(code: string, actorId: string, table: { code: string; label?: unknown; rules?: unknown }): ClubTable {
    const club = this.get(code);
    const m = this.assertCanOpenTable(code, actorId);
    const label = table.label === undefined ? '' : textField(table.label, 'Table label', CLUB_LIMITS.labelLength);
    const { rules, variant } = this.tableSetup(code, actorId, table.rules);
    const t: ClubTable = {
      code: table.code,
      label: label || cleanField(`${m.name}'s table`, CLUB_LIMITS.labelLength),
      rules,
      variant,
      createdBy: actorId,
      createdAt: this.now(),
      status: 'open',
      players: [],
      handNumber: 0,
      scores: [0, 0, 0, 0],
    };
    club.tables.push(t);
    this.persist(club);
    this.emit({ type: 'table_opened', club, table: t, by: actorId });
    return t;
  }

  /**
   * Mirror a hosted table's status. Host events fire on every move, so a patch that
   * changes nothing is not written to the store.
   */
  updateTable(code: string, tableCode: string, patch: Partial<Pick<ClubTable, 'status' | 'players' | 'handNumber' | 'scores'>>): ClubTable | undefined {
    const club = this.clubs.get(code.toUpperCase());
    const t = club?.tables.find((x) => x.code === tableCode);
    if (!t) return undefined;
    // A finished table stays finished. Events after match_over (a player dropping or leaving)
    // must not turn it back into 'playing', where it would count against the open-table cap again.
    if (t.status === 'finished' && patch.status !== 'finished') return t;
    const keys = Object.keys(patch) as Array<keyof typeof patch>;
    const changed = keys.some((k) => JSON.stringify(t[k]) !== JSON.stringify(patch[k]));
    if (!changed) return t;
    Object.assign(t, patch);
    this.persist(club!);
    return t;
  }

  /**
   * Keep a club's table listing in step with its hosted table, and add a finished match to the
   * standings. Events from rooms that belong to no club are ignored.
   */
  applyRoomEvent(roomCode: string, event: HostEvent): void {
    const club = this.clubForTable(roomCode);
    if (!club) return;
    const players = event.seats.map((s) => ({ seat: s.seat, name: s.name, userId: s.userId, isBot: s.isBot, connected: s.connected }));
    const table = club.tables.find((t) => t.code === roomCode);
    if (event.type === 'match_over' && event.handNumber >= 0) {
      // A match is counted once, however many times its end is reported, and only when it is a real club game.
      if (table && table.status !== 'finished' && countsForStandings(club, table, event.seats)) {
        // Each seat's result goes to the member who held it when the match started, even if they
        // have left the club or the table since (a bot finished for them).
        const roster = startingMembers(club, table, event.seats);
        this.recordMatch(
          club.code,
          event.seats.map((s) => ({ userId: roster.find((r) => r.seat === s.seat)?.userId, points: event.scores[s.seat] ?? 0, handsWon: event.handsWon[s.seat] ?? 0 })),
          { departed: true },
        );
      }
      this.updateTable(club.code, roomCode, { status: 'finished', players, scores: event.scores });
    } else if (event.type === 'match_over') {
      // The room closed: it expired, or every player left for good.
      this.removeTable(club.code, roomCode);
    } else {
      // updateTable ignores these once the table has finished.
      const playing = event.type === 'state' || event.type === 'hand_over' || event.handNumber > 0;
      // Play begins: note which club members are seated. The match counts, and is charged, by them.
      if (playing && table && table.status === 'open' && !table.startedWith) {
        table.startedWith = event.seats.filter((s) => !s.isBot && s.userId && this.member(club, s.userId)).map((s) => ({ seat: s.seat, userId: s.userId! }));
        table.membersToCount = club.settings.membersToCount ?? DEFAULT_MEMBERS_TO_COUNT;
      }
      this.updateTable(club.code, roomCode, { status: playing ? 'playing' : 'open', players, handNumber: event.handNumber, scores: event.scores });
    }
  }

  removeTable(code: string, tableCode: string): void {
    const club = this.clubs.get(code.toUpperCase());
    if (!club) return;
    const kept = club.tables.filter((t) => t.code !== tableCode);
    if (kept.length === club.tables.length) return;
    club.tables = kept;
    this.persist(club);
  }

  /**
   * Add a finished match to member standings. `results` carry each seat's final points. With
   * `departed`, a result for an account that is no longer a member is added to its standings on
   * file (it was a member when the match started); without it such a result is ignored.
   */
  recordMatch(code: string, results: Array<{ userId?: string; points: number; handsWon: number }>, opts: { departed?: boolean } = {}): void {
    const club = this.clubs.get(code.toUpperCase());
    if (!club) return;
    const best = Math.max(...results.map((r) => r.points));
    const season = club.season ?? 1;
    for (const r of results) {
      if (!r.userId) continue;
      const m: Standing | undefined = this.member(club, r.userId) ?? (opts.departed ? onFile(club, r.userId, this.now()) : undefined);
      if (!m) continue;
      if ('season' in m && m.season !== season) Object.assign(m, { season, seasonPoints: 0 });
      m.points += r.points;
      m.seasonPoints = (m.seasonPoints ?? 0) + r.points;
      m.matchesPlayed++;
      m.handsWon += r.handsWon;
      if (r.points === best && best > 0) m.matchesWon++;
    }
    this.persist(club);
  }

  /**
   * Members ranked by this season's points (then lifetime points, wins, seniority). Each row
   * carries both `seasonPoints` and `points` (lifetime) and the season number.
   */
  standings(code: string): Array<ClubMember & { seasonPoints: number; lifetimePoints: number; season: number }> {
    const club = this.get(code);
    const season = club.season ?? 1;
    return club.members
      .map((m) => ({ ...m, seasonPoints: m.seasonPoints ?? m.points, lifetimePoints: m.points, season }))
      .sort((a, b) => b.seasonPoints - a.seasonPoints || b.points - a.points || b.matchesWon - a.matchesWon || a.joinedAt - b.joinedAt);
  }

  /**
   * Owner only: archive this season's standings in the club's history, reset every member's
   * season points to zero and start the next season. Lifetime points and match counts stay.
   */
  startSeason(code: string, actorId: string): { club: Club; archived: SeasonRecord } {
    const club = this.get(code);
    this.requireRole(club, actorId, ['owner']);
    const archived: SeasonRecord = {
      season: club.season ?? 1,
      startedAt: club.seasonStartedAt ?? club.createdAt,
      endedAt: this.now(),
      standings: this.standings(club.code).map((m) => ({ userId: m.userId, name: m.name, points: m.seasonPoints })),
    };
    club.seasons = [...(club.seasons ?? []), archived].slice(-CLUB_LIMITS.seasonsKept);
    for (const m of club.members) m.seasonPoints = 0;
    club.season = archived.season + 1;
    club.seasonStartedAt = archived.endedAt;
    this.persist(club);
    return { club, archived };
  }
}
