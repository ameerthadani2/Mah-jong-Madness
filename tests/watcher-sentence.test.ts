/**
 * The game server's sentence to a watcher whose place a player needed (WATCHER_DROPPED, apps/signal/src/roompeers.ts)
 * against the app's reading of it (isWatcherMadeWay, apps/mobile/src/logic/reconnect.ts): the app tells that ending
 * from a table that closed by this sentence alone, and then asks the watcher to join again instead of saying the table
 * is gone. If the server rewords it, this fails. The app's file is imported by path at run time (it is pure
 * TypeScript), so the typecheck of this folder does not pull in the app, as in catalog.test.ts.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WATCHER_DROPPED } from '../apps/signal/src/rooms';

describe("the server's sentence to a watcher who made way for a player", () => {
  it('is the one the app recognises', async () => {
    const path = fileURLToPath(new URL('../apps/mobile/src/logic/reconnect.ts', import.meta.url));
    const { isWatcherMadeWay } = (await import(/* @vite-ignore */ path)) as { isWatcherMadeWay: (message: unknown) => boolean };
    expect(WATCHER_DROPPED.length).toBeGreaterThan(0);
    expect(isWatcherMadeWay(WATCHER_DROPPED)).toBe(true);
  });
});
