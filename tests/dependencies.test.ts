/**
 * The lockfile against the advisories the project has acted on (docs/ARCHITECTURE.md, Dependency advisories). For each
 * package below, every copy the lockfile installs must be a release with the fixes: at or above the fixed release of its
 * major line, or on a line released after the advisories. The `overrides` in the root package.json (and the game
 * server's own `ws` range) are what hold them there; these tests fail if an install brings an older copy back.
 *
 * - picomatch, which Metro, Jest's workers, the Expo command line and Vite match file paths with: a ReDoS
 *   (GHSA-c2c7-rcm5-vvqj) and a method injection (GHSA-3v7f-55p6-f55p).
 * - ws: memory exhaustion through unbounded automatic pong replies (GHSA-37g9-w4hg-h9qr). The game server takes
 *   WebSocket connections from anyone, so its copy matters most; the 7.x copies run React Native's development servers.
 * - cross-spawn: command and argument injection on Windows (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh,
 *   GHSA-w3gc-668g-rf8f), in the Expo tools that start other programs.
 * - terser: an input source map's sources written into the output (GHSA-6jpm-p5cq-9q44), in Metro's and Vite's minifiers.
 * - node-forge: TLS client crashes, a slow regular expression, weak signature checks (GHSA-w4xr-hqv8-ch44 and four
 *   more), in the Expo tools that make and sign certificates.
 * - minimatch: denial of service and a wrong escape() (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4, GHSA-hqmv-qgp3-jx75,
 *   GHSA-cf2h-pxjq-68xw). Only the 11.x line has a fixed release (11.0.8); the game server's copy, under its crash
 *   reporter, is held on it. The 9.x and 10.x copies of Jest and the Expo tools have none to move to yet (see the docs).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> };
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { overrides?: Record<string, unknown> };
const server = JSON.parse(readFileSync(join(ROOT, 'apps', 'signal', 'package.json'), 'utf8')) as { dependencies: Record<string, string> };

const parts = (version: string) => version.split('.').map(Number);
const atLeast = (version: string, min: string) => {
  const [a, b] = [parts(version), parts(min)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

/** Each package's first release with every fix, by major line; lines after `newestCovered` came after the advisories. */
const ADVISORIES: Record<string, { fixed: Record<number, string>; newestCovered: number }> = {
  picomatch: { fixed: { 2: '2.3.2', 3: '3.0.2', 4: '4.0.4' }, newestCovered: 4 },
  ws: { fixed: { 7: '7.5.14', 8: '8.23.0' }, newestCovered: 8 },
  'cross-spawn': { fixed: { 7: '7.1.1' }, newestCovered: 7 },
  terser: { fixed: { 5: '5.51.3' }, newestCovered: 5 },
  'node-forge': { fixed: { 1: '1.4.4' }, newestCovered: 1 },
};

/** Whether a release of `name` has the fixes: at or above its line's fixed release, or on a line released after them. */
const fixed = (name: string, version: string) => {
  const { fixed: lines, newestCovered } = ADVISORIES[name];
  const major = parts(version)[0];
  return major > newestCovered || (lines[major] !== undefined && atLeast(version, lines[major]));
};

const copiesOf = (name: string) =>
  Object.entries(lock.packages)
    .filter(([path]) => new RegExp(`(^|/)node_modules/${name.replace('/', '\\/')}$`).test(path))
    .map(([path, entry]) => ({ path, version: entry.version ?? '' }));

describe('the advisories acted on', () => {
  it('know a fixed release when they see one', () => {
    expect(['2.3.2', '3.0.2', '4.0.4', '4.0.7', '5.0.0'].filter((v) => fixed('picomatch', v))).toEqual(['2.3.2', '3.0.2', '4.0.4', '4.0.7', '5.0.0']);
    expect(['1.2.0', '2.3.1', '3.0.1', '4.0.3'].filter((v) => fixed('picomatch', v))).toEqual([]);
    expect(['7.5.13', '7.5.14', '8.22.1', '8.23.0', '9.0.0'].filter((v) => fixed('ws', v))).toEqual(['7.5.14', '8.23.0', '9.0.0']);
    expect(['7.0.6', '7.1.1', '8.0.0'].filter((v) => fixed('cross-spawn', v))).toEqual(['7.1.1', '8.0.0']);
    expect(['5.51.2', '5.51.3'].filter((v) => fixed('terser', v))).toEqual(['5.51.3']);
    expect(['1.4.3', '1.4.4'].filter((v) => fixed('node-forge', v))).toEqual(['1.4.4']);
  });

  for (const name of Object.keys(ADVISORIES)) {
    it(`are fixed in every copy of ${name} the lockfile installs`, () => {
      const copies = copiesOf(name);
      expect(copies.length, name).toBeGreaterThan(0);
      for (const { path, version } of copies) expect(fixed(name, version), `${path}: ${name} ${version}`).toBe(true);
    });
  }

  it("hold picomatch's lines in use at their fixed releases by an override in the root package.json", () => {
    const lines = [...new Set(copiesOf('picomatch').map(({ version }) => parts(version)[0]))].filter((major) => major <= ADVISORIES.picomatch.newestCovered);
    expect(lines.length).toBeGreaterThan(0);
    for (const major of lines) {
      const override = pkg.overrides?.[`picomatch@^${major}`];
      const floor = typeof override === 'string' ? /^\^(\d+\.\d+\.\d+)$/.exec(override)?.[1] : undefined;
      expect(floor, `overrides["picomatch@^${major}"]`).toBeDefined();
      expect(floor && atLeast(floor, ADVISORIES.picomatch.fixed[major]) && parts(floor)[0] === major, `overrides["picomatch@^${major}"] = ^${floor}`).toBe(true);
    }
  });

  it("ask, in the game server's own package.json, for a ws with the fix, so a fresh install cannot pick an older one", () => {
    const floor = /^\^(\d+\.\d+\.\d+)$/.exec(server.dependencies.ws ?? '')?.[1];
    expect(floor, 'apps/signal ws').toBeDefined();
    expect(fixed('ws', floor!), `apps/signal ws ^${floor}`).toBe(true);
  });

  it("keep the game server's minimatch, under its crash reporter, on a fixed 11.x release", () => {
    const serverCopies = copiesOf('minimatch').filter(({ version }) => parts(version)[0] === 11);
    expect(serverCopies.length).toBeGreaterThan(0);
    for (const { path, version } of serverCopies) expect(atLeast(version, '11.0.8'), `${path}: minimatch ${version}`).toBe(true);
  });
});
