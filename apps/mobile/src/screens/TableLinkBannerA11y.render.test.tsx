/**
 * The link banner at the rendered table (an offline table with three bots, src/test/botTable.tsx, whose session the test
 * says is reconnecting, then lost) as a screen reader meets it: VoiceOver ignores live regions, so on iOS the table
 * announces the banner itself; on Android the banner is a live region and nothing is announced, so it is not read twice.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AccessibilityInfo, Platform } from 'react-native';
import { act, screen } from '@testing-library/react-native';
import type { Session } from '../game/session';
import type { ReconnectState } from '../logic/reconnect';
import { botTable } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261117);

/** Platform.OS for one test (jest-expo runs as iOS); put back after each test. */
const realOS = Platform.OS;
function setOS(os: typeof Platform.OS) {
  (Platform as { OS: typeof Platform.OS }).OS = os;
}
afterEach(() => setOS(realOS));

/** An offline table whose link the test drives, as an online session reports its own (`onStatus`). */
function withLink(table: Session) {
  const listeners = new Set<(s: ReconnectState) => void>();
  let link: ReconnectState = { status: 'connected', attempt: 0, reason: null };
  const session: Session = {
    ...table,
    get status() {
      return link.status;
    },
    get attempt() {
      return link.attempt;
    },
    get lostReason() {
      return link.reason;
    },
    onStatus: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
  const set = async (next: ReconnectState) => {
    link = next;
    await act(async () => {
      for (const l of listeners) l(next);
    });
  };
  return { session, set };
}

/** What the table announces from now on. (AccessibilityInfo is jest's stand-in, whose calls stay recorded from test to test.) */
function announcements() {
  const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  said.mockClear();
  return () => said.mock.calls.flat();
}

const RECONNECTING = 'Reconnecting…';
const LOST = 'Connection lost. Your seat is saved. A bot plays for you until you are back.';

describe('the link banner at the table', () => {
  it('on iOS, is announced when the table starts reconnecting, and again when it gives up', async () => {
    setOS('ios');
    const said = announcements();
    const { session, set } = withLink(t.start());
    await t.render({ session });
    expect(said()).not.toContain(RECONNECTING);
    await set({ status: 'reconnecting', attempt: 1, reason: null });
    expect(screen.getByText(RECONNECTING)).toBeOnTheScreen();
    expect(said()).toContain(RECONNECTING);
    await set({ status: 'lost', attempt: 10, reason: 'exhausted' });
    expect(screen.getByTestId('link-lost')).toBeOnTheScreen();
    expect(said()).toContain(LOST);
  });

  it('on Android, is a live region of its own and is not announced', async () => {
    setOS('android');
    const said = announcements();
    const { session, set } = withLink(t.start());
    await t.render({ session });
    await set({ status: 'reconnecting', attempt: 1, reason: null });
    let banner: ReturnType<typeof screen.getByText> | null = screen.getByText(RECONNECTING);
    while (banner && banner.props.accessibilityLiveRegion === undefined) banner = banner.parent;
    expect(banner?.props.accessibilityLiveRegion).toBe('polite');
    await set({ status: 'lost', attempt: 10, reason: 'exhausted' });
    expect(screen.getByTestId('link-lost').props.accessibilityLiveRegion).toBe('assertive');
    expect(said()).not.toContain(RECONNECTING);
    expect(said()).not.toContain(LOST);
  });
});
