/**
 * What the Clubs screens say beside the clubs themselves: that diamonds and points have no monetary value, on the list
 * of clubs and next to a club's standings, and, to a banned account, the way to support. The rest of the Clubs screens
 * is in Clubs.render.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_RULES } from '@mjm/engine';
import { ClubScreen, ClubsScreen } from './ClubsScreen';
import { clubsApi, type Club, type ClubMember } from '../api/clubs';
import { FakeProviders, sessionClient } from '../test/providers';
import type { AuthContextValue } from '../auth/AuthProvider';
import type { SupportContact } from '../legal/support';

// The build's support contact (src/legal/support.ts reads it once from the build): none, as in a test build, unless a
// test names one.
let mockSupport: SupportContact | null = null;
jest.mock('../legal/support', () => {
  const actual = jest.requireActual<object>('../legal/support');
  return Object.defineProperty({ ...actual }, 'SUPPORT', { get: () => mockSupport, enumerable: true });
});

const ME = 'u-me';
const NO_VALUE = 'Diamonds and points have no monetary value and cannot be redeemed or transferred.';
const signedIn: Partial<AuthContextValue> = { status: 'guest', user: { id: ME } as AuthContextValue['user'], client: sessionClient(ME), ensure: async () => true };
const member = (userId: string, name: string, role: ClubMember['role'], points: number) => ({ userId, name, role, joinedAt: 0, points, seasonPoints: points, lifetimePoints: points, matchesPlayed: 1, matchesWon: 0 }) as ClubMember;
/** A club I am a member of, as the server sends it to a member. */
const CLUB = { code: 'AB12', name: 'Friday Club', description: '', ownerId: 'u-owner', season: 1, rules: DEFAULT_RULES, settings: { membersCanOpenTables: true, joinRequiresApproval: false }, members: [member('u-owner', 'Owner', 'owner', 40), member(ME, 'Mei', 'member', -40)], pending: [], tables: [] } as unknown as Club;

beforeEach(async () => {
  await AsyncStorage.clear();
  // An adult who answered the age gate: the Clubs screens ask before anything reaches the server.
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  // Every club call is a stand-in below; anything else the network is asked gets nothing.
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 404 }));
});
afterEach(() => {
  jest.restoreAllMocks();
  mockSupport = null;
});

async function renderList(auth: Partial<AuthContextValue> = signedIn) {
  await render(
    <FakeProviders app={{ screen: { name: 'clubs' } }} auth={auth}>
      <ClubsScreen />
    </FakeProviders>,
  );
}

describe('the Clubs list', () => {
  it('says diamonds and points have no monetary value', async () => {
    jest.spyOn(clubsApi, 'mine').mockResolvedValue([]);
    await renderList();
    expect(await screen.findByText('You are not in any club yet.')).toBeOnTheScreen();
    expect(screen.getByText(NO_VALUE)).toBeOnTheScreen();
  });

  it('shows a banned account the ban and the way to support, in a build that names a support contact', async () => {
    mockSupport = { kind: 'email', address: 'help@example.com' };
    await renderList({ ...signedIn, banned: true });
    const card = within(await screen.findByTestId('clubs-banned'));
    expect(card.getByText('If you think this is a mistake, contact support.')).toBeOnTheScreen();
    expect(card.getByRole('button', { name: 'Contact support' })).toBeOnTheScreen();
  });
});

describe('a club’s standings', () => {
  it('say diamonds and points have no monetary value, beside the points', async () => {
    jest.spyOn(clubsApi, 'get').mockResolvedValue(CLUB);
    await render(
      <FakeProviders app={{ screen: { name: 'club', code: 'AB12' } }} auth={signedIn}>
        <ClubScreen code="AB12" />
      </FakeProviders>,
    );
    await screen.findByText('Friday Club');
    await fireEvent.press(screen.getByRole('button', { name: 'Standings' }));
    expect(screen.getByText('-40')).toBeOnTheScreen();
    expect(screen.getByText(NO_VALUE)).toBeOnTheScreen();
  });
});
