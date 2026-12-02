/**
 * Home fitted to the window it is drawn in (src/screens/HomeScreen.tsx, logic/homeFit.ts): on a phone held sideways the
 * art shrinks and the blurbs go, so the cards, their buttons and the links under them end above the bottom edge; on an
 * upright phone the rules line and the profile line are shown whole, My clubs and Quick match take their short labels,
 * and under 360 pt the Play card's text gets more of its row; the links and the bot chips take a press of 44 pt; and the
 * lessons are counted out of the lessons there are.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Dimensions, StyleSheet } from 'react-native';
import { act, render, screen, within } from '@testing-library/react-native';
import { BOT_SKILLS, LESSONS, type BotSkill } from '@mjm/engine';
import { HomeScreen } from './HomeScreen';
import { MIN_TOUCH } from '../components/table/layout';
import { LINK_SLOP } from '../logic/homeFit';
import { botLabel } from '../logic/rules-text';
import { setLocalePreference } from '../i18n';
import { resetAgeGateForTests } from '../legal/useAgeGate';
import { DEFAULT_PROFILE, DEFAULT_PROGRESS, type Progress } from '../storage';
import { FakeProviders } from '../test/providers';

const realWindow = Dimensions.get('window');
/** Windows Home is drawn in: phones upright, a phone held sideways, a small tablet held sideways. */
const UPRIGHT = [390, 844] as const;
const SMALL_UPRIGHT = [320, 568] as const;
const SIDEWAYS = [844, 390] as const;
const SMALL_SIDEWAYS = [667, 375] as const;
const ROOMY = [960, 600] as const;

const CLUBS_BLURB = 'Your rules, your members. Share a code and play anywhere.';
const SHOP_BLURB = 'Table looks and coaching. Never luck.';

beforeEach(async () => {
  // A returning adult player (src/legal/useAgeGate.ts reads the answer from storage).
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  resetAgeGateForTests();
});
afterEach(async () => {
  Dimensions.set({ window: realWindow, screen: realWindow });
  await act(async () => setLocalePreference('auto'));
});

async function renderHome([width, height]: readonly [number, number], progress: Progress = DEFAULT_PROGRESS) {
  const dims = { width, height, scale: 2, fontScale: 1 };
  Dimensions.set({ window: dims, screen: dims });
  await render(
    <FakeProviders app={{ profile: { ...DEFAULT_PROFILE, name: 'Mei' }, progress }}>
      <HomeScreen />
    </FakeProviders>,
  );
  await screen.findByTestId('open-learn');
}

const styleOf = (el: { props: { style?: unknown } }) => StyleSheet.flatten(el.props.style as never) as Record<string, number | string | undefined>;
/** The words drawn on a button (its outline copies are hidden from screen readers, and from these queries). */
const drawnOn = (testID: string) => within(screen.getByTestId(testID));

describe('Home on a phone held sideways', () => {
  it('leaves the blurbs out and shrinks the art, so the buttons and links end above the bottom edge', async () => {
    await renderHome(SIDEWAYS);
    expect(screen.queryByText(CLUBS_BLURB)).toBeNull();
    expect(screen.queryByText(SHOP_BLURB)).toBeNull();
    expect(styleOf(screen.getByTestId('home-play-art')).height).toBeLessThanOrEqual(50);
  });

  it('control: where there is room, the blurbs are there and the art is taller', async () => {
    await renderHome(ROOMY);
    expect(screen.getByText(CLUBS_BLURB)).toBeOnTheScreen();
    expect(screen.getByText(SHOP_BLURB)).toBeOnTheScreen();
    expect(styleOf(screen.getByTestId('home-play-art')).height).toBeGreaterThan(100);
  });
});

describe('Home text', () => {
  it('shows the rules line and the profile line whole on an upright phone', async () => {
    await renderHome(UPRIGHT);
    expect(screen.getByTestId('home-rules').props.numberOfLines).toBeUndefined();
    expect(screen.getByText('0 hands · no wins yet').props.numberOfLines).toBe(2);
  });

  it('control: on a phone held sideways, where height is short, they keep to their lines', async () => {
    await renderHome(SIDEWAYS);
    expect(screen.getByTestId('home-rules').props.numberOfLines).toBe(2);
    expect(screen.getByText('0 hands · no wins yet').props.numberOfLines).toBe(1);
  });

  it('counts the lessons done out of the lessons there are (one no longer taught does not count)', async () => {
    expect(LESSONS.length).toBeGreaterThan(6);
    const done = { [LESSONS[0].id]: true, [LESSONS[1].id]: true, 'lesson-no-longer-taught': true };
    await renderHome(ROOMY, { ...DEFAULT_PROGRESS, lessonsDone: done });
    expect(screen.getByText(`2/${LESSONS.length} lessons`)).toBeOnTheScreen();
  });

  it('uses the short labels for My clubs and Quick match on an upright phone, where the card buttons are narrowest', async () => {
    setLocalePreference('zh-TW');
    await renderHome(UPRIGHT);
    expect(drawnOn('open-clubs').getByText('進入')).toBeOnTheScreen();
    // A screen reader still says the whole name.
    expect(screen.getByRole('button', { name: '我的俱樂部' })).toBe(screen.getByTestId('open-clubs'));
    expect(drawnOn('open-quickmatch').getByText('配對')).toBeOnTheScreen();
  });

  it('control: held sideways, even a small phone has room for the whole labels', async () => {
    setLocalePreference('zh-TW');
    await renderHome(SMALL_SIDEWAYS);
    expect(drawnOn('open-clubs').getByText('我的俱樂部')).toBeOnTheScreen();
    expect(drawnOn('open-quickmatch').getByText('快速配對')).toBeOnTheScreen();
  });

  it('gives the Play card’s text more of its row on a phone under 360 pt, so 開始打牌 is whole on its button', async () => {
    await renderHome(SMALL_UPRIGHT);
    const small = styleOf(screen.getByTestId('home-play-art')).width as number;
    expect(small).toBe(112);
  });

  it('control: from 360 pt the Play card’s art keeps its width', async () => {
    await renderHome(UPRIGHT);
    expect(styleOf(screen.getByTestId('home-play-art')).width).toBe(156);
  });
});

describe('Home touch targets on a phone', () => {
  it('the text links under the cards take a press of 44 pt, reaching up no further than the gap to the button above', async () => {
    await renderHome(ROOMY);
    for (const name of ['Quick table', 'Daily puzzle']) {
      const link = screen.getByRole('link', { name });
      const slop = link.props.hitSlop as typeof LINK_SLOP;
      expect(slop).toEqual(LINK_SLOP);
      const drawn = styleOf(link).minHeight as number;
      expect(drawn + slop.top + slop.bottom).toBeGreaterThanOrEqual(MIN_TOUCH);
      // The card's foot spaces its buttons and the link: a tap on the button's bottom edge stays the button's.
      const gap = styleOf(link.parent!).gap as number;
      expect(slop.top).toBeLessThanOrEqual(gap - 2);
    }
  });

  it('the bot chips take a press of 44 pt', async () => {
    await renderHome(UPRIGHT);
    const skills = Object.keys(BOT_SKILLS) as BotSkill[];
    const chips = skills.map((k) => screen.getByRole('button', { name: new RegExp(`^${botLabel(k, 'en', true)}\\b`) }));
    expect(chips.length).toBeGreaterThanOrEqual(3);
    for (const chip of chips) {
      const drawn = chip.children.find((c): c is typeof chip => typeof c !== 'string')!;
      const slop = chip.props.hitSlop as number;
      expect((styleOf(drawn).minHeight as number) + 2 * slop).toBeGreaterThanOrEqual(MIN_TOUCH);
    }
  });
});
