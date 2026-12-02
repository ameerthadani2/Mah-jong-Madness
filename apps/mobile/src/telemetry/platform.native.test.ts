/**
 * The crash reporter on a phone (./platform.native.ts), run with stand-ins for the Sentry and PostHog SDKs: the app's
 * root is wrapped whenever the build can report crashes, Sentry itself starts only from `start()`, which the telemetry
 * client calls once the player has agreed (./client.ts), and each report is checked against the choice again before
 * it leaves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  close: vi.fn(async () => true),
  captureException: vi.fn(),
  wrap: vi.fn((root: unknown) => ({ wrapped: root })),
}));
vi.mock('@sentry/react-native', () => sentry);
vi.mock('posthog-react-native', () => ({ default: vi.fn() }));

const DSN = 'https://key@sentry.example.com/1';
const Root = (() => null) as unknown as ComponentType<Record<string, unknown>>;

/** The module as a phone loads it at launch: it keeps whether a DSN was seen and whether Sentry runs, so each test loads it afresh. */
async function launch() {
  vi.resetModules();
  return (await import('./platform.native')).telemetryPlatform;
}

beforeEach(() => {
  vi.clearAllMocks();
  // React Native's flag for a development build, which the module reads when Sentry starts.
  vi.stubGlobal('__DEV__', false);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the crash reporter around the app', () => {
  it('leaves the root as it is in a build with no DSN', async () => {
    const platform = await launch();
    expect(platform.createCrash(undefined, () => true)).toBeNull();
    expect(platform.wrapRoot(Root)).toBe(Root);
    expect(sentry.wrap).not.toHaveBeenCalled();
  });

  it('wraps the root whenever the build can report crashes, before the player has agreed and before anything starts', async () => {
    const platform = await launch();
    platform.createCrash(DSN, () => false);
    expect(platform.wrapRoot(Root)).toEqual({ wrapped: Root });
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('starts Sentry only from start(), once, and reports only while it runs', async () => {
    const platform = await launch();
    const crash = platform.createCrash(DSN, () => true)!;
    crash.capture(new Error('before'), { source: 'caught' });
    expect(sentry.init).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
    crash.start!();
    crash.start!();
    expect(sentry.init).toHaveBeenCalledTimes(1);
    expect(sentry.init).toHaveBeenCalledWith(expect.objectContaining({ dsn: DSN, sendDefaultPii: false, enableAutoSessionTracking: false }));
    const error = new Error('while on');
    crash.capture(error, { source: 'caught' });
    expect(sentry.captureException).toHaveBeenCalledWith(error, { tags: { source: 'caught' } });
    // Turned off in Settings: Sentry closes, and nothing more is reported.
    await crash.stop!();
    expect(sentry.close).toHaveBeenCalledTimes(1);
    crash.capture(new Error('after'), { source: 'caught' });
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('checks the player’s choice again before each report leaves', async () => {
    let allowed = true;
    const platform = await launch();
    platform.createCrash(DSN, () => allowed)!.start!();
    const { beforeSend } = sentry.init.mock.calls[0][0] as { beforeSend: (event: object) => object | null };
    const event = { message: 'boom' };
    expect(beforeSend(event)).toBe(event);
    allowed = false;
    expect(beforeSend(event)).toBeNull();
  });
});
