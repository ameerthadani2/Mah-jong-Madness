/**
 * The "Contact support" link: nothing at all in a build that names no support contact, and otherwise the sentence
 * that says why support is the way out and a link that opens a message with the player's id, or the help page. And
 * two places that show it under a ban: the sign-in prompt and the table. (The account card, Quick match, the Clubs
 * screen and Settings are checked with their own render tests.)
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_RULES } from '@mjm/engine';
import { SupportLink } from './SupportLink';
import { SignInPrompt } from './SignInPrompt';
import { TableScreen } from '../screens/TableScreen';
import { createLocalSession, type Session } from '../game/session';
import { FakeProviders } from '../test/providers';
import type { AuthContextValue } from '../auth/AuthProvider';
import type { SupportContact } from '../legal/support';

// The build's support contact (src/legal/support.ts reads it once from the build): none, as in a test build, unless a
// test names one.
let mockSupport: SupportContact | null = null;
jest.mock('../legal/support', () => {
  const actual = jest.requireActual<object>('../legal/support');
  return Object.defineProperty({ ...actual }, 'SUPPORT', { get: () => mockSupport, enumerable: true });
});

const EMAIL: SupportContact = { kind: 'email', address: 'help@example.com' };
const MISTAKE = 'If you think this is a mistake, contact support.';
const player = (id: string) => ({ id, displayName: 'Mei', kind: 'guest' }) as AuthContextValue['user'];

let opened: jest.Mock<(url: string) => Promise<void>>;
beforeEach(() => {
  opened = jest.fn(async () => undefined);
  jest.spyOn(Linking, 'openURL').mockImplementation(opened);
});
afterEach(() => {
  jest.restoreAllMocks();
  mockSupport = null;
});

async function renderLink(reason: 'mistake' | 'birthYear', auth: Partial<AuthContextValue> = {}) {
  await render(
    <FakeProviders auth={auth}>
      <SupportLink reason={reason} />
    </FakeProviders>,
  );
}

describe('the Contact support link', () => {
  it('is not there at all in a build that names no support contact', async () => {
    await renderLink('mistake');
    expect(screen.queryByRole('button', { name: 'Contact support' })).toBeNull();
    expect(screen.queryByText(MISTAKE)).toBeNull();
  });

  it('says why, and opens a message to the address with the player’s id', async () => {
    mockSupport = EMAIL;
    await renderLink('mistake', { user: player('u-123') });
    expect(screen.getByText(MISTAKE)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
    expect(opened).toHaveBeenCalledWith('mailto:help@example.com?subject=Mahjong%20Mania%20support&body=Player%20ID%3A%20u-123%0A%0A');
  });

  it('under a birth year typed by mistake, says support can correct it, and opens the help page of a build that has one', async () => {
    mockSupport = { kind: 'url', url: 'https://example.com/help' };
    await renderLink('birthYear');
    expect(screen.getByText('If the birth year was entered by mistake, support can correct it.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
    expect(opened).toHaveBeenCalledWith('https://example.com/help');
  });
});

describe('a ban points to support', () => {
  it('in the sign-in prompt', async () => {
    mockSupport = EMAIL;
    await render(
      <FakeProviders auth={{ status: 'signed_out', banned: true, user: player('u-1') }}>
        <SignInPrompt />
      </FakeProviders>,
    );
    const card = within(screen.getByTestId('sign-in-banned'));
    expect(card.getByText(MISTAKE)).toBeOnTheScreen();
    expect(card.getByRole('button', { name: 'Contact support' })).toBeOnTheScreen();
  });

  describe('at the table', () => {
    // The bots move on timers: fake ones keep the table still while the test looks at it.
    let session: Session | null = null;
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      session?.close();
      session = null;
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    it('when the account is banned while playing online', async () => {
      mockSupport = EMAIL;
      const local = createLocalSession('Mei', 'panda', DEFAULT_RULES);
      local.host!.start();
      // An online table whose link the game server closed for a ban (a socket closed with 4403).
      session = { ...local, mode: 'online', status: 'lost', lostReason: 'banned' };
      await render(
        <FakeProviders app={{ session, screen: { name: 'table' } }}>
          <TableScreen />
        </FakeProviders>,
      );
      const banner = within(await screen.findByTestId('link-banned'));
      expect(banner.getByText(MISTAKE)).toBeOnTheScreen();
      expect(banner.getByRole('button', { name: 'Contact support' })).toBeOnTheScreen();
    });
  });
});
