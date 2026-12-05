/**
 * The club owner's plan (`ClubOwners`, under `ClubRegistry`; clubs.ts names the parts): decision 5, owning a club needs
 * The Four Winds Club once the store is live. Which clubs an account owns and which of them its plan covers, the lapse on
 * record for each club and each account (filed when a club passes on), the check of every owner, and the table cap of a
 * club whose owner's plan lapsed.
 */
import { CLUB_LIMITS, type Club } from './clubrecords';
import { ClubCore } from './clubcore';

export abstract class ClubOwners extends ClubCore {
  /**
   * Decision 5: once the store is live, owning a club needs The Four Winds Club. `hasPlan` says
   * whether an account holds it (the wallet); null turns the check off (development, pre-store
   * builds), and every club keeps its full table cap.
   */
  useOwnerPlan(hasPlan: ((userId: string) => Promise<boolean>) | null): void {
    this.ownerPlan = hasPlan;
  }

  /** True while the owner-plan check is on (the store is live). */
  get ownerPlanRequired(): boolean {
    return this.ownerPlan !== null;
  }

  /**
   * Bring one club's record of its owner's plan up to date: cleared while the plan is active and
   * covers this club, set to now the first time it is seen missing (the 7-day grace starts then).
   * A lapse already on record is kept while the plan stays missing, so passing the club back and
   * forth between two accounts without a plan never starts a new grace; and a lapse is filed under
   * the account that had it (`ownerLapses`), so it is still there when the club comes back to that
   * account from a subscriber. A wallet that cannot answer changes nothing.
   */
  async refreshOwnerPlan(code: string): Promise<void> {
    const check = this.ownerPlan;
    const club = this.clubs.get(code.toUpperCase());
    if (!check || !club) return;
    const ownerId = club.ownerId;
    let active: boolean;
    try {
      active = await check(ownerId);
    } catch (e) {
      console.error(`[signal] owner plan check for club ${club.code} failed:`, (e as Error).message);
      return;
    }
    // The club may have been deleted or passed on while the wallet answered.
    if (this.clubs.get(club.code) !== club || club.ownerId !== ownerId) return;
    const now = this.now();
    let next: number | null;
    let changed = false;
    if (active) {
      // The account holds the plan: whatever lapse it had on file anywhere is over.
      this.forgetLapses(ownerId);
      // A plan covers three clubs; one beyond them runs as a lapsed club until it is passed on.
      next = this.covered(club) ? null : (club.ownerLapsedAt ?? now);
    } else {
      const own = this.accountLapse(ownerId);
      next = Math.min(club.ownerLapsedAt ?? now, own ?? now);
      changed = this.fileLapse(club, ownerId, own ?? now, null);
    }
    if (next !== (club.ownerLapsedAt ?? null)) {
      club.ownerLapsedAt = next;
      changed = true;
    }
    if (changed) this.persist(club);
  }

  /**
   * True when this club is one of the `CLUB_LIMITS.ownedClubsPerUser` its owner's plan covers: the
   * first three they own, oldest first. Nobody can create or be handed a fourth, but an account
   * merge, or a deleted owner's club with nobody else to take it, can leave an account with more.
   */
  covered(club: Club): boolean {
    const owned = this.ownedBy(club.ownerId).sort((a, b) => a.createdAt - b.createdAt || a.code.localeCompare(b.code));
    return owned.indexOf(club) < CLUB_LIMITS.ownedClubsPerUser;
  }

  /** When this account's lapse as a club owner began, from every club's file; undefined when it has none. */
  private accountLapse(userId: string): number | undefined {
    let at: number | undefined;
    for (const c of this.clubs.values()) for (const l of c.ownerLapses ?? []) if (l.userId === userId && (at === undefined || l.lapsedAt < at)) at = l.lapsedAt;
    return at;
  }

  /** Record (or bring up to date) an account's lapse in a club's file. Returns whether the file changed. */
  private fileLapse(club: Club, userId: string, lapsedAt: number, until: number | null): boolean {
    const file = (club.ownerLapses ??= []);
    const row = file.find((l) => l.userId === userId);
    if (row) {
      if (row.lapsedAt <= lapsedAt && row.until === until) return false;
      row.lapsedAt = Math.min(row.lapsedAt, lapsedAt);
      row.until = until;
      return true;
    }
    file.push({ userId, lapsedAt, until });
    // Keep the file small: the owner's own row and the most recent departures.
    if (file.length > CLUB_LIMITS.ownerLapsesPerClub) {
      file.sort((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity));
      file.splice(0, file.length - CLUB_LIMITS.ownerLapsesPerClub);
    }
    return true;
  }

  /** The account holds the plan again: drop its lapse from every club's file. */
  private forgetLapses(userId: string): void {
    for (const c of this.clubs.values()) {
      const kept = (c.ownerLapses ?? []).filter((l) => l.userId !== userId);
      if (kept.length === (c.ownerLapses ?? []).length) continue;
      c.ownerLapses = kept;
      this.persist(c);
    }
  }

  /**
   * The club has just passed from `prevOwnerId` to `club.ownerId`. A lapse it was running under
   * is filed under the account that had it, and the new owner starts with the earliest lapse on
   * file: their own from any club, or one this club passed on from within `lapseMemoryMs` (so a
   * chain of accounts without a plan cannot restart the grace through a subscriber). The caller
   * then asks the wallet (`refreshOwnerPlan`), which clears it for an owner whose plan covers it.
   */
  protected ownerPassed(club: Club, prevOwnerId: string): void {
    const now = this.now();
    if (typeof club.ownerLapsedAt === 'number') this.fileLapse(club, prevOwnerId, club.ownerLapsedAt, now);
    let onFile = this.accountLapse(club.ownerId);
    for (const l of club.ownerLapses ?? []) {
      if (l.userId === club.ownerId || l.until === null || now - l.until > CLUB_LIMITS.lapseMemoryMs) continue;
      if (onFile === undefined || l.lapsedAt < onFile) onFile = l.lapsedAt;
    }
    if (onFile !== undefined) club.ownerLapsedAt = Math.min(club.ownerLapsedAt ?? onFile, onFile);
  }

  /** Check every club's owner (the hourly pruner runs this). One run at a time. */
  checkOwnerPlans(): Promise<void> {
    if (!this.ownerPlan) return Promise.resolve();
    this.planCheck ??= (async () => {
      try {
        for (const code of [...this.clubs.keys()]) await this.refreshOwnerPlan(code);
      } finally {
        this.planCheck = null;
      }
    })();
    return this.planCheck;
  }

  /**
   * True when the club runs on one open table because its owner's plan lapsed more than
   * `CLUB_LIMITS.ownerGraceMs` ago (only while the store is live).
   */
  ownerRestricted(club: Club): boolean {
    if (!this.ownerPlan || typeof club.ownerLapsedAt !== 'number') return false;
    return this.now() - club.ownerLapsedAt >= CLUB_LIMITS.ownerGraceMs;
  }

  /** Clubs this account owns. */
  ownedBy(userId: string): Club[] {
    return [...this.clubs.values()].filter((c) => c.ownerId === userId);
  }
}
