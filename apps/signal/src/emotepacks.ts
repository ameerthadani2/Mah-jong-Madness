/**
 * Who owns which paid emote pack, as the tables ask it: the gate the room registry takes
 * (`RoomRegistryOptions.emotePacks`, roomcore.ts) and the server's answer, read from the wallet and remembered per account.
 */

/** Ownership of the paid emote packs, as the tables ask it (see `EmotePackOwners`). */
export interface EmotePackGate {
  /** Whether the account owns the pack (a product id such as `emotes.zodiac`); a promise while the answer is being read. */
  owns(userId: string, pack: string): boolean | Promise<boolean>;
  /** The account sat down at a table: have the answer ready before its first emote. */
  warm?(userId: string): void;
}

/** How long an account's emote packs are remembered. */
export const EMOTE_PACKS_TTL_MS = 60_000;
/** How soon a pack the account did not own is looked up again (so a pack bought mid-match works within seconds). */
export const EMOTE_PACKS_RECHECK_MS = 10_000;
/** Accounts remembered at most; the oldest answers go first. */
const EMOTE_PACKS_MAX = 20_000;

/**
 * Each account's emote packs, read once (from the wallet's cosmetics) and remembered for about a
 * minute, so an emote at the table does not cost a database round trip. A pack the account did
 * not own when last read is looked up again after `recheckMs`. When the read fails the last known
 * answer stands, and with none the emote is dropped.
 */
export class EmotePackOwners implements EmotePackGate {
  private readonly known = new Map<string, { packs: ReadonlySet<string>; at: number }>();
  private readonly reading = new Map<string, Promise<ReadonlySet<string>>>();
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly recheckMs: number;

  constructor(
    private readonly load: (userId: string) => Promise<Iterable<string>>,
    opts: { now?: () => number; ttlMs?: number; recheckMs?: number } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.ttlMs = opts.ttlMs ?? EMOTE_PACKS_TTL_MS;
    this.recheckMs = opts.recheckMs ?? EMOTE_PACKS_RECHECK_MS;
  }

  owns(userId: string, pack: string): boolean | Promise<boolean> {
    const hit = this.known.get(userId);
    if (hit) {
      const age = this.now() - hit.at;
      if (age < (hit.packs.has(pack) ? this.ttlMs : this.recheckMs)) return hit.packs.has(pack);
    }
    return this.read(userId).then((packs) => packs.has(pack));
  }

  warm(userId: string): void {
    const hit = this.known.get(userId);
    if (!hit || this.now() - hit.at >= this.ttlMs) void this.read(userId);
  }

  /** Forget an account's answer (after a purchase, say). */
  forget(userId: string): void {
    this.known.delete(userId);
  }

  private read(userId: string): Promise<ReadonlySet<string>> {
    let reading = this.reading.get(userId);
    if (reading) return reading;
    reading = this.load(userId)
      .then((ids): ReadonlySet<string> => {
        const packs = new Set(ids);
        this.known.delete(userId);
        this.known.set(userId, { packs, at: this.now() });
        if (this.known.size > EMOTE_PACKS_MAX) this.known.delete(this.known.keys().next().value as string);
        return packs;
      })
      .catch((): ReadonlySet<string> => this.known.get(userId)?.packs ?? new Set<string>())
      .finally(() => this.reading.delete(userId));
    this.reading.set(userId, reading);
    return reading;
  }
}
