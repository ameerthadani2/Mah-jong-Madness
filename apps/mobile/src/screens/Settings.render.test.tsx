import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { DEFAULT_RULES, RULE_LIMITS, type RuleSet } from '@mjm/engine';
import { SettingsScreen } from './SettingsScreen';
import { FakeProviders, sessionClient } from '../test/providers';
import { DisplayScaleProvider, displayScale } from '../display/DisplayScale';
import { DEFAULT_PROFILE, DEFAULT_SETTINGS, type Settings } from '../storage';
import { en } from '../i18n/locales';
import { setLocalePreference } from '../i18n';
import { DISPLAY_KEY } from '../display/scale';
import { consent, telemetryAvailable } from '../telemetry';
import { storeServer } from '../monetisation/server';
import type { SupportContact } from '../legal/support';
import type { AppState } from '../app-state';
import type { AuthContextValue } from '../auth/AuthProvider';

// The build's support contact (src/legal/support.ts reads it once from the build): none, as in a test build, unless a
// test names one.
let mockSupport: SupportContact | null = null;
jest.mock('../legal/support', () => {
  const actual = jest.requireActual<object>('../legal/support');
  return Object.defineProperty({ ...actual }, 'SUPPORT', { get: () => mockSupport, enumerable: true });
});

beforeEach(async () => {
  await AsyncStorage.clear();
});
afterEach(() => {
  displayScale.set({ tileScale: 1, textScale: 1, colourMarks: false });
  setLocalePreference('auto');
  mockSupport = null;
});

async function renderSettings(app: Partial<AppState> = {}, auth: Partial<AuthContextValue> = {}) {
  const setSettings = jest.fn<(s: Settings) => void>();
  const go = jest.fn();
  await render(
    <DisplayScaleProvider>
      <FakeProviders app={{ setSettings, go, screen: { name: 'settings' }, ...app }} auth={auth}>
        <SettingsScreen />
      </FakeProviders>
    </DisplayScaleProvider>,
  );
  const last = () => setSettings.mock.calls[setSettings.mock.calls.length - 1][0];
  return { setSettings, go, last };
}

describe('Settings switches', () => {
  it('the sound switch turns sound effects off and says so', async () => {
    const { last } = await renderSettings();
    const sound = screen.getByRole('switch', { name: 'Sound effects and calls' });
    expect(sound).toBeChecked();
    await fireEvent.press(sound);
    expect(last()).toEqual({ ...DEFAULT_SETTINGS, sound: false });
    expect(screen.getByRole('switch', { name: 'Sound effects and calls' })).not.toBeChecked();
    // With sound off there is nothing to test.
    expect(screen.getByRole('button', { name: 'Test sound' })).toBeDisabled();
  });

  it('the coach switch changes the coach setting and nothing else', async () => {
    const { last } = await renderSettings();
    const coach = screen.getByRole('switch', { name: 'Show the coach at bot tables (never online)' });
    const before = DEFAULT_SETTINGS.coach;
    await fireEvent.press(coach);
    expect(last()).toEqual({ ...DEFAULT_SETTINGS, coach: !before });
    const after = screen.getByRole('switch', { name: 'Show the coach at bot tables (never online)' });
    if (before) expect(after).not.toBeChecked();
    else expect(after).toBeChecked();
  });

  it('a house-rule switch changes that rule, and Reset puts the defaults back', async () => {
    const { last } = await renderSettings();
    const draw = screen.getByRole('switch', { name: '流局連莊 a drawn hand keeps the dealer' });
    await fireEvent.press(draw);
    expect(last().rules).toEqual({ ...DEFAULT_RULES, drawKeepsDealer: !DEFAULT_RULES.drawKeepsDealer });
    await fireEvent.press(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(last().rules).toEqual(DEFAULT_RULES);
  });
});

describe('Settings language', () => {
  it('follows the device until a language is chosen, then saves the choice', async () => {
    const { last } = await renderSettings();
    expect(screen.getByRole('button', { name: 'Follow device' })).toBeSelected();
    await fireEvent.press(screen.getByRole('button', { name: '繁體中文' }));
    expect(last().locale).toBe('zh-TW');
    expect(screen.getByRole('button', { name: '繁體中文' })).toBeSelected();
    expect(screen.getByRole('button', { name: 'Follow device' })).not.toBeSelected();
  });
});

describe('Settings tile size', () => {
  it('saves the tile size and shows it chosen, leaving the text size alone', async () => {
    await renderSettings();
    const card = screen.getByTestId('display-settings');
    const [tilesNormal, textNormal] = within(card).getAllByRole('button', { name: 'Normal' });
    expect(tilesNormal).toBeSelected();
    const [tilesLarge] = within(card).getAllByRole('button', { name: 'Large' });
    await fireEvent.press(tilesLarge);
    expect(displayScale.get().tileScale).toBe(1.25);
    expect(displayScale.get().textScale).toBe(1);
    expect(within(card).getAllByRole('button', { name: 'Large' })[0]).toBeSelected();
    expect(textNormal).toBeSelected();
  });
});

describe('Settings colour-blind marks', () => {
  // The previews are pictures, hidden from screen readers: queried with the hidden elements.
  const HIDDEN = { includeHiddenElements: true };
  const marksIn = (el: ReturnType<typeof screen.getByTestId>) => within(el).queryAllByTestId(/^(mark-|tick-mark|cross-mark)/, HIDDEN).length;

  it('are off at first; the switch turns them on, saves them beside the sizes and shows them in its preview', async () => {
    await renderSettings();
    const card = screen.getByTestId('display-settings');
    const marks = within(card).getByRole('switch', { name: 'Colour-blind marks' });
    expect(marks).not.toBeChecked();
    expect(displayScale.get().colourMarks).toBe(false);
    // The preview: a plant and a season of one number, the red and green dragons, a tile judged right and one judged wrong;
    // no marks yet.
    expect(marksIn(screen.getByTestId('marks-preview', HIDDEN))).toBe(0);
    expect(within(card).getByText(/a ring for the seasons or in a square for the plants/)).toBeOnTheScreen();
    await fireEvent.press(marks);
    expect(displayScale.get()).toEqual({ tileScale: 1, textScale: 1, colourMarks: true });
    expect(within(screen.getByTestId('display-settings')).getByRole('switch', { name: 'Colour-blind marks' })).toBeChecked();
    expect(JSON.parse((await AsyncStorage.getItem(DISPLAY_KEY))!)).toEqual({ tileScale: 1, textScale: 1, colourMarks: true });
    // Both flowers' badges, the dragons' letters (R and G), the tick and the cross.
    const preview = screen.getByTestId('marks-preview', HIDDEN);
    expect(within(preview).getAllByTestId('mark-plants', HIDDEN)).toHaveLength(1);
    expect(within(preview).getAllByTestId('mark-seasons', HIDDEN)).toHaveLength(1);
    expect(within(preview).getAllByTestId('mark-dragon', HIDDEN)).toHaveLength(2);
    expect(within(preview).getAllByTestId('tick-mark', HIDDEN)).toHaveLength(1);
    expect(within(preview).getAllByTestId('cross-mark', HIDDEN)).toHaveLength(1);
    // The preview is a picture: hidden from screen readers, as the tile-size preview is, on the web too
    // (DisplaySettingsWeb.render.test.tsx).
    expect(preview.props).toMatchObject({ 'aria-hidden': true, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
    expect(screen.getByTestId('tiles-preview', HIDDEN).props).toMatchObject({ 'aria-hidden': true, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
    await fireEvent.press(within(screen.getByTestId('display-settings')).getByRole('switch', { name: 'Colour-blind marks' }));
    expect(displayScale.get().colourMarks).toBe(false);
    expect(marksIn(screen.getByTestId('marks-preview', HIDDEN))).toBe(0);
  });

  it('are named and explained in Traditional Chinese, where the dragons keep no letter', async () => {
    setLocalePreference('zh-TW');
    await renderSettings();
    const card = screen.getByTestId('display-settings');
    await fireEvent.press(within(card).getByRole('switch', { name: '色盲輔助標記' }));
    expect(within(card).getByText(/四季印在實心圓裡、四君子印在方框裡/)).toBeOnTheScreen();
    const preview = screen.getByTestId('marks-preview', HIDDEN);
    expect(within(preview).queryAllByTestId('mark-dragon', HIDDEN)).toHaveLength(0);
    expect(within(preview).getAllByTestId(/^mark-(plants|seasons)$/, HIDDEN)).toHaveLength(2);
  });
});

describe('Settings bots and looks', () => {
  it('a free bot tier is chosen and described; Pro sends a player without Coach Gold to the Shop', async () => {
    const { last, go } = await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: 'Beginner' }));
    expect(last().botSkill).toBe('beginner');
    expect(screen.getByText('Makes efficiency mistakes and never folds. Good for learning the flow.')).toBeOnTheScreen();
    // A locked chip works (it opens the Shop), so it is announced as locked, not as disabled.
    const pro = screen.getByRole('button', { name: 'Pro, locked: opens the Shop' });
    expect(pro).toBeEnabled();
    await fireEvent.press(pro, { nativeEvent: {} });
    expect(go).toHaveBeenCalledWith({ name: 'shop' });
    expect(last().botSkill).toBe('beginner');
  });

  it('a free table look is chosen; a locked one opens the Shop instead', async () => {
    const { last, go } = await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: 'Midnight Blue' }));
    expect(last().tableTheme).toBe('midnight');
    expect(screen.getByRole('button', { name: 'Midnight Blue' })).toBeSelected();
    await fireEvent.press(screen.getByRole('button', { name: 'Night Market' }));
    expect(go).toHaveBeenCalledWith({ name: 'shop' });
    expect(last().tableTheme).toBe('midnight');
  });
});

describe('Settings profile', () => {
  it('says when the server refused the name, and keeps the typed name', async () => {
    const setProfile = jest.fn();
    await renderSettings({ profile: { ...DEFAULT_PROFILE, name: 'Badname', refusedName: 'Badname' }, setProfile });
    expect(screen.getByText('This name is not allowed. Please choose another one.')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('profile-name'), 'Mei');
    expect(setProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Mei' }));
    expect(screen.queryByText('This name is not allowed. Please choose another one.')).toBeNull();
  });
});

describe('Settings house rules', () => {
  // A club's rules are edited with the same editor (components/RuleEditor.tsx), so a table of either kind can play the
  // same rules: the same names, and the engine's limits, which the server holds a club's rules to as well.
  const numbers = Object.keys(RULE_LIMITS) as Array<keyof typeof RULE_LIMITS>;
  const named = (k: keyof typeof RULE_LIMITS) => en.clubs.ruleEditor.fields[k];
  const rulesAt = (end: 0 | 1): RuleSet => ({ ...DEFAULT_RULES, ...Object.fromEntries(numbers.map((k) => [k, RULE_LIMITS[k][end]])) });

  it('have one stepper for each number of a club’s rules, under the name the club’s editor gives it, and no other', async () => {
    await renderSettings();
    for (const k of numbers) {
      expect(screen.getByRole('button', { name: `${named(k)} −` })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: `${named(k)} +` })).toBeOnTheScreen();
    }
    // No second stepper of Settings' own, with limits of its own.
    expect(screen.getAllByRole('button', { name: / −$/ })).toHaveLength(numbers.length);
    expect(screen.getAllByRole('button', { name: / \+$/ })).toHaveLength(numbers.length);
  });

  it('stop each number at the least value a club’s rules allow', async () => {
    await renderSettings({ settings: { ...DEFAULT_SETTINGS, rules: rulesAt(0) } });
    for (const k of numbers) {
      expect(screen.getByRole('button', { name: `${named(k)} −` })).toBeDisabled();
      expect(screen.getByRole('button', { name: `${named(k)} +` })).toBeEnabled();
    }
  });

  it('stop each number at the greatest value a club’s rules allow', async () => {
    await renderSettings({ settings: { ...DEFAULT_SETTINGS, rules: rulesAt(1) } });
    for (const k of numbers) {
      expect(screen.getByRole('button', { name: `${named(k)} +` })).toBeDisabled();
      expect(screen.getByRole('button', { name: `${named(k)} −` })).toBeEnabled();
    }
  });
});

describe('Settings legal card', () => {
  it('links the Terms of Service and the Privacy Policy, and says diamonds and points have no monetary value', async () => {
    await renderSettings();
    const card = within(screen.getByTestId('settings-legal'));
    expect(card.getByRole('link', { name: 'Privacy Policy' })).toBeOnTheScreen();
    expect(card.getByText('Diamonds and points have no monetary value and cannot be redeemed or transferred.')).toBeOnTheScreen();
    // A link opens the bundled text in a build with no published page.
    await fireEvent.press(card.getByRole('link', { name: 'Terms of Service' }));
    expect(screen.getByTestId('legal-terms')).toBeOnTheScreen();
  });

  it('offers Contact support in a build that names a support contact, with no sentence about a mistake', async () => {
    mockSupport = { kind: 'email', address: 'help@example.com' };
    await renderSettings();
    const card = within(screen.getByTestId('settings-legal'));
    expect(card.getByRole('button', { name: 'Contact support' })).toBeOnTheScreen();
    expect(card.queryByText('If you think this is a mistake, contact support.')).toBeNull();
  });
});

describe('Settings privacy switches', () => {
  // A build with both telemetry keys: a test build has none, and then the two switches are not shown.
  const was = { ...telemetryAvailable };
  beforeAll(() => {
    Object.assign(telemetryAvailable, { analytics: true, crash: true });
  });
  afterAll(() => {
    Object.assign(telemetryAvailable, was);
  });
  beforeEach(async () => {
    await consent.load();
    consent.dispatch({ type: 'reset' });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const signedIn = { status: 'guest' as const, client: sessionClient('u-1'), user: { id: 'u-1' } as AuthContextValue['user'] };

  it('switch usage statistics and crash reports on and off, each on its own, and tell the server the statistics choice', async () => {
    const send = jest.spyOn(storeServer, 'sendAnalyticsConsent').mockResolvedValue(undefined as never);
    await renderSettings({}, signedIn);
    const stats = () => screen.getByRole('switch', { name: 'Share usage statistics' });
    const crashes = () => screen.getByRole('switch', { name: 'Send crash reports' });
    expect(stats()).not.toBeChecked();
    expect(crashes()).not.toBeChecked();
    await fireEvent.press(stats());
    expect(consent.effective).toEqual({ analytics: true, crash: false });
    expect(stats()).toBeChecked();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ auth: signedIn.client }), true);
    // Crash reports are this phone's own business: the server is not told.
    await fireEvent.press(crashes());
    expect(consent.effective).toEqual({ analytics: true, crash: true });
    expect(send).toHaveBeenCalledTimes(1);
    await fireEvent.press(stats());
    expect(consent.effective).toEqual({ analytics: false, crash: true });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ auth: signedIn.client }), false);
  });

  it('keep the choice on the phone with no server session, and send nothing', async () => {
    const send = jest.spyOn(storeServer, 'sendAnalyticsConsent').mockResolvedValue(undefined as never);
    await renderSettings();
    await fireEvent.press(screen.getByRole('switch', { name: 'Share usage statistics' }));
    expect(consent.effective.analytics).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
});
