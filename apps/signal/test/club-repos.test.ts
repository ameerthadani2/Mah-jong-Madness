/**
 * The club repository's newer fields (migration 0005), against memory and (with DATABASE_URL_TEST)
 * Postgres: variant tables, the owner's plan lapse and the ban list, through a save and a load, an
 * account merge and an account deletion.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_RULES, randomHex, sanitizeRules } from '@mjm/engine';
import type { Club } from '../src/clubs';
import { createPool, type Pool } from '../src/db';
import { migrate } from '../src/migrate';
import { createMemoryRepos, createPgRepos, DELETED_PLAYER_NAME, type Repos } from '../src/repos';

const PG_URL = process.env.DATABASE_URL_TEST?.trim();
const T0 = Date.UTC(2026, 10, 9, 8, 0, 0);

function clubOf(code: string, ownerId: string, memberId: string, bannedId: string): Club {
  const member = (userId: string, role: 'owner' | 'member') => ({ userId, name: userId.slice(0, 4), role, joinedAt: T0, points: 0, seasonPoints: 0, matchesPlayed: 0, matchesWon: 0, handsWon: 0 });
  return {
    code,
    name: 'Repo club',
    description: '',
    ownerId,
    createdAt: T0,
    rules: { ...DEFAULT_RULES },
    settings: { membersCanOpenTables: true, joinRequiresApproval: false, botSkill: 'pro' },
    members: [member(ownerId, 'owner'), member(memberId, 'member')],
    pending: [],
    tables: [
      { code: `${code.slice(0, 4)}H1`, label: 'House', rules: { ...DEFAULT_RULES }, createdBy: ownerId, createdAt: T0, status: 'open', players: [], handNumber: 0, scores: [0, 0, 0, 0], variant: false },
      { code: `${code.slice(0, 4)}V1`, label: 'Variant', rules: { ...DEFAULT_RULES, basePoints: 500 }, createdBy: ownerId, createdAt: T0 + 1, status: 'open', players: [], handNumber: 0, scores: [0, 0, 0, 0], variant: true },
    ],
    season: 1,
    seasonStartedAt: T0,
    seasons: [],
    bans: [{ userId: bannedId, name: 'Griefer', bannedAt: T0 + 5_000, by: ownerId }],
    ownerLapsedAt: T0 + 60_000,
  };
}

function contract(name: string, repos: () => Repos) {
  describe(name, () => {
    const user = async () => (await repos().users.create({ id: randomUUID(), kind: 'guest', createdAt: T0 })).id;
    const code = () => randomHex(3).toUpperCase().padEnd(6, 'Q');

    it('keeps variant tables, the owner lapse, the bot skill and the ban list through a save and a load', async () => {
      const r = repos();
      const [owner, member, banned] = [await user(), await user(), await user()];
      const c = clubOf(code(), owner, member, banned);
      await r.clubs.save(c);
      const back = (await r.clubs.get(c.code))!;
      expect(back.tables.map((t) => [t.label, t.variant])).toEqual([
        ['House', false],
        ['Variant', true],
      ]);
      expect(back.ownerLapsedAt).toBe(T0 + 60_000);
      expect(back.settings.botSkill).toBe('pro');
      expect(back.bans).toEqual([{ userId: banned, name: 'Griefer', bannedAt: T0 + 5_000, by: owner }]);
      // Unbanning and clearing the lapse are saved too.
      await r.clubs.save({ ...back, bans: [], ownerLapsedAt: null });
      const again = (await r.clubs.get(c.code))!;
      expect(again.bans ?? []).toEqual([]);
      expect(again.ownerLapsedAt ?? null).toBeNull();
    });

    it('keeps house rules that play 嚦咕嚦咕 (liguTai) through a save and a load; a club saved without it reads as off', async () => {
      const r = repos();
      const [owner, member, banned] = [await user(), await user(), await user()];
      const c = clubOf(code(), owner, member, banned);
      // As an owner's rules edit stores them: through the engine's sanitiser.
      c.rules = sanitizeRules({ ...DEFAULT_RULES, liguTai: 8, junk: true });
      c.tables[1].rules = sanitizeRules({ ...DEFAULT_RULES, liguTai: 12 });
      await r.clubs.save(c);
      const back = (await r.clubs.get(c.code))!;
      expect(back.rules.liguTai).toBe(8);
      expect(sanitizeRules(back.rules)).toEqual(c.rules);
      expect(back.tables[1].rules.liguTai).toBe(12);
      // Rules stored by a build that had no 嚦咕嚦咕 load with it off.
      const { liguTai: _l, ...older } = DEFAULT_RULES;
      void _l;
      await r.clubs.save({ ...back, rules: older as typeof DEFAULT_RULES });
      expect(sanitizeRules((await r.clubs.get(c.code))!.rules).liguTai).toBe(0);
    });

    it('keeps house rules that score 一條龍 and 三色同順 through a save and a load; a club saved without them reads as off', async () => {
      const r = repos();
      const [owner, member, banned] = [await user(), await user(), await user()];
      const c = clubOf(code(), owner, member, banned);
      c.rules = sanitizeRules({ ...DEFAULT_RULES, straightTai: 3, tripleChowTai: 2 });
      // A value past the limit is clamped before it is stored, as an owner's edit is.
      c.tables[1].rules = sanitizeRules({ ...DEFAULT_RULES, straightTai: 16, tripleChowTai: 99 });
      await r.clubs.save(c);
      const back = (await r.clubs.get(c.code))!;
      expect([back.rules.straightTai, back.rules.tripleChowTai]).toEqual([3, 2]);
      expect(sanitizeRules(back.rules)).toEqual(c.rules);
      expect([back.tables[1].rules.straightTai, back.tables[1].rules.tripleChowTai]).toEqual([16, 16]);
      expect(back.tables[0].rules).toEqual(DEFAULT_RULES);
      // Rules stored by a build that had neither option load with both off.
      const { straightTai: _s, tripleChowTai: _t, ...older } = DEFAULT_RULES;
      void _s;
      void _t;
      await r.clubs.save({ ...back, rules: older as typeof DEFAULT_RULES });
      const reloaded = sanitizeRules((await r.clubs.get(c.code))!.rules);
      expect([reloaded.straightTai, reloaded.tripleChowTai]).toEqual([0, 0]);
    });

    it('moves a ban with a merged account and lets it beat a membership there; anonymises it on deletion', async () => {
      const r = repos();
      const [owner, member, banned] = [await user(), await user(), await user()];
      const c = clubOf(code(), owner, member, banned);
      await r.clubs.save(c);
      // The banned account is merged into the member's account: the ban follows, the membership goes.
      expect(await r.clubs.moveMemberships(banned, { userId: member, name: 'Merged' })).toContain(c.code);
      const merged = (await r.clubs.get(c.code))!;
      expect(merged.bans!.map((b) => b.userId)).toEqual([member]);
      expect(merged.members.map((m) => m.userId)).toEqual([owner]);
      expect(await r.clubs.anonymiseUser(member)).toContain(c.code);
      expect((await r.clubs.get(c.code))!.bans![0].name).toBe(DELETED_PLAYER_NAME);
      // Deleting the club takes its bans with it.
      expect(await r.clubs.delete(c.code)).toBe(true);
      expect(await r.clubs.get(c.code)).toBeNull();
    });

    it("keeps the owner-lapse file through a save and a load, and moves an account's lapse with a merge", async () => {
      const r = repos();
      const [owner, member, other, target] = [await user(), await user(), await user(), await user()];
      const c = clubOf(code(), owner, member, other);
      c.ownerLapses = [
        { userId: owner, lapsedAt: T0 + 60_000, until: null },
        { userId: member, lapsedAt: T0 - 5_000, until: T0 + 1_000 },
      ];
      await r.clubs.save(c);
      expect((await r.clubs.get(c.code))!.ownerLapses).toEqual(c.ownerLapses);
      // The former owner's account is merged into another: only its lapse names it in this club.
      await r.clubs.save({ ...c, members: c.members.filter((m) => m.userId !== member) });
      expect(await r.clubs.moveMemberships(member, { userId: target, name: 'Target' })).toEqual([c.code]);
      expect((await r.clubs.get(c.code))!.ownerLapses).toEqual([
        { userId: owner, lapsedAt: T0 + 60_000, until: null },
        { userId: target, lapsedAt: T0 - 5_000, until: T0 + 1_000 },
      ]);
      // A club with nothing on file reads back without the field.
      await r.clubs.save({ ...c, ownerLapses: [] });
      expect((await r.clubs.get(c.code))!.ownerLapses ?? []).toEqual([]);
    });

    it('keeps standings on file and the list of who started a match through a save and a load; a merge and a purge follow the account', async () => {
      const r = repos();
      const [owner, member, gone, target] = [await user(), await user(), await user(), await user()];
      const c: Club = { ...clubOf(code(), owner, member, gone), bans: [] };
      c.former = [{ userId: gone, leftAt: T0 + 9_000, season: 1, points: -320, seasonPoints: -120, matchesPlayed: 2, matchesWon: 0, handsWon: 1 }];
      c.tables[0].startedWith = [
        { seat: 0, userId: owner },
        { seat: 2, userId: gone },
      ];
      c.tables[0].membersToCount = 4;
      c.settings = { ...c.settings, membersToCount: 2 };
      await r.clubs.save(c);
      const back = (await r.clubs.get(c.code))!;
      expect(back.former).toEqual(c.former);
      expect(back.tables.map((t) => t.startedWith)).toEqual([c.tables[0].startedWith, undefined]);
      // The members a match needed when it started, and the club's setting, read back as saved.
      expect(back.tables.map((t) => t.membersToCount)).toEqual([4, undefined]);
      expect(back.settings.membersToCount).toBe(2);
      expect(await r.clubs.clubsForUser(gone)).toEqual([]);
      expect(await r.clubs.isMember(c.code, gone)).toBe(false);

      // The departed account is merged into another that is not in the club: the file follows it.
      expect(await r.clubs.moveMemberships(gone, { userId: target, name: 'Target' })).toEqual([c.code]);
      const merged = (await r.clubs.get(c.code))!;
      expect(merged.former).toEqual([{ ...c.former[0], userId: target }]);
      expect(merged.tables[0].startedWith).toEqual([
        { seat: 0, userId: owner },
        { seat: 2, userId: target },
      ]);
      // Merged into a member instead, the results are added to the member's row.
      expect(await r.clubs.moveMemberships(target, { userId: member, name: 'Member' })).toEqual([c.code]);
      const folded = (await r.clubs.get(c.code))!;
      expect(folded.former ?? []).toEqual([]);
      expect(folded.members.find((m) => m.userId === member)).toMatchObject({ points: -320, seasonPoints: -120, matchesPlayed: 2, handsWon: 1 });

      // A file for an account that is deleted and purged goes with it, and a stale copy still saves.
      const stale: Club = { ...folded, former: [{ ...c.former[0], userId: gone }] };
      await r.clubs.save(stale);
      await r.users.update(gone, { deletedAt: T0 });
      expect(await r.users.purgeDeletedIds(T0 + 1)).toContain(gone);
      expect((await r.clubs.get(c.code))!.former ?? []).toEqual([]);
      await r.clubs.save(stale);
      if (r.kind === 'pg') expect((await r.clubs.get(c.code))!.former ?? []).toEqual([]);
    });

    it('keeps the record of matches closed mid-play through a save and a load; a merge and a deletion follow the account', async () => {
      const r = repos();
      const [owner, member, other, target] = [await user(), await user(), await user(), await user()];
      const c: Club = { ...clubOf(code(), owner, member, other), bans: [] };
      c.closedMatches = [
        {
          table: 'ROOM01',
          label: 'Friday',
          closedAt: T0 + 70_000,
          closedBy: { userId: member, name: 'Mem' },
          handNumber: 2,
          seats: [
            { seat: 0, name: 'Boss', userId: owner, isBot: false, points: -140 },
            { seat: 1, name: 'Mem', userId: member, isBot: false, points: 140 },
            { seat: 2, name: 'Bot', isBot: true, points: 0 },
            { seat: 3, name: 'Bot', isBot: true, points: 0 },
          ],
        },
      ];
      await r.clubs.save(c);
      expect((await r.clubs.get(c.code))!.closedMatches).toEqual(c.closedMatches);
      // A club with none reads back without the field.
      const plain = { ...clubOf(code(), owner, member, other), bans: [] };
      await r.clubs.save(plain);
      expect((await r.clubs.get(plain.code))!.closedMatches ?? []).toEqual([]);

      // The member (an admin when they closed the table) left the club and is merged into another
      // account, which is not in the club: their seat and their closure in the record follow.
      await r.clubs.save({ ...c, members: c.members.filter((m) => m.userId !== member) });
      expect(await r.clubs.moveMemberships(member, { userId: target, name: 'Target' })).toContain(c.code);
      const moved = (await r.clubs.get(c.code))!.closedMatches![0];
      expect(moved.seats[1]).toEqual({ seat: 1, name: 'Target', userId: target, isBot: false, points: 140 });
      expect(moved.closedBy).toEqual({ userId: target, name: 'Target' });
      // Deleting that account takes its name from the record, as a seat and as the one who closed it.
      expect(await r.clubs.anonymiseUser(target)).toContain(c.code);
      const after = (await r.clubs.get(c.code))!.closedMatches![0];
      expect(after.closedBy).toEqual({ userId: target, name: DELETED_PLAYER_NAME });
      expect(after.seats[1]).toEqual({ seat: 1, name: DELETED_PLAYER_NAME, userId: target, isBot: false, points: 140 });
      expect(after.seats[0].name).toBe('Boss');
    });

    it('keeps the date of a join request through saves, and gives a request stored without one no date', async () => {
      const r = repos();
      const [owner, member, banned, asker, old] = [await user(), await user(), await user(), await user(), await user()];
      const c: Club = { ...clubOf(code(), owner, member, banned), pending: [{ userId: asker, name: 'Asker', requestedAt: T0 + 7_000 }, { userId: old, name: 'Old request' }] };
      await r.clubs.save(c);
      const read = async () => Object.fromEntries((await r.clubs.get(c.code))!.pending.map((p) => [p.name, p.requestedAt]));
      expect(await read()).toEqual({ Asker: T0 + 7_000, 'Old request': undefined });
      // A later save (the club changed for another reason) keeps it; approving clears it.
      await r.clubs.save({ ...c, description: 'Changed' });
      expect(await read()).toEqual({ Asker: T0 + 7_000, 'Old request': undefined });
      const row = c.members[1];
      await r.clubs.save({ ...c, pending: [], members: [...c.members, { ...row, userId: asker, name: 'Asker', joinedAt: T0 + 8_000 }] });
      const after = (await r.clubs.get(c.code))!;
      expect(after.pending).toEqual([]);
      expect(after.members.find((m) => m.userId === asker)).toMatchObject({ name: 'Asker', joinedAt: T0 + 8_000 });
    });

    it("passes a deleted owner's club to the first admin or member who owns fewer than 3 clubs and has not deleted their account", async () => {
      const r = repos();
      const [gone, busyAdmin, deleted, heir, late] = [await user(), await user(), await user(), await user(), await user()];
      // The senior admin already owns three clubs.
      for (let i = 0; i < 3; i++) await r.clubs.save({ ...clubOf(code(), busyAdmin, late, gone), bans: [] });
      const row = (userId: string, role: 'owner' | 'admin' | 'member', joinedAt: number, name = userId.slice(0, 4)) => ({ userId, name, role, joinedAt, points: 0, seasonPoints: 0, matchesPlayed: 0, matchesWon: 0, handsWon: 0 });
      const c: Club = {
        ...clubOf(code(), gone, heir, late),
        bans: [],
        members: [row(gone, 'owner', T0), row(busyAdmin, 'admin', T0 + 1), row(deleted, 'member', T0 + 2, DELETED_PLAYER_NAME), row(heir, 'member', T0 + 3), row(late, 'member', T0 + 4)],
      };
      // A second club where the only other member is at the cap: they take it all the same.
      const onlyBusy: Club = { ...clubOf(code(), gone, busyAdmin, late), bans: [] };
      // And one where only a deleted player is left: nobody can run it, so it is dissolved.
      const onlyDeleted: Club = { ...clubOf(code(), gone, deleted, late), bans: [], members: [row(gone, 'owner', T0), row(deleted, 'member', T0 + 1, DELETED_PLAYER_NAME)] };
      for (const club of [c, onlyBusy, onlyDeleted]) await r.clubs.save(club);

      expect([...(await r.clubs.anonymiseUser(gone))].sort()).toEqual([c.code, onlyBusy.code, onlyDeleted.code].sort());
      const after = (await r.clubs.get(c.code))!;
      expect(after.ownerId).toBe(heir);
      expect(after.members.map((m) => [m.userId, m.role]).sort()).toEqual(
        [
          [gone, 'member'],
          [busyAdmin, 'admin'],
          [deleted, 'member'],
          [heir, 'owner'],
          [late, 'member'],
        ].sort(),
      );
      expect((await r.clubs.get(onlyBusy.code))!.ownerId).toBe(busyAdmin);
      expect(await r.clubs.get(onlyDeleted.code)).toBeNull();
    });
  });
}

let memory: Repos;
beforeAll(() => {
  memory = createMemoryRepos();
});
contract('club repository (memory)', () => memory);

describe.skipIf(!PG_URL)('club repository (postgres)', () => {
  let admin: Pool | undefined;
  let pool: Pool | undefined;
  let pg: Repos;
  const schema = 'mjm_clubs_' + randomHex(6);

  beforeAll(async () => {
    admin = createPool(PG_URL!, { max: 1 });
    await admin.query('CREATE SCHEMA ' + schema);
    pool = createPool(PG_URL!, { options: '-c search_path=' + schema });
    await migrate(pool, { log: () => {} });
    pg = createPgRepos(pool);
  });
  afterAll(async () => {
    await pool?.end();
    await admin?.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin?.end();
  });

  contract('contract', () => pg);
});
