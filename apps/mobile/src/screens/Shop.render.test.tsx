import '../test/mockStore';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { AccessibilityInfo, Platform, ScrollView, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';
import { ShopScreen } from './ShopScreen';
import { FakeProviders } from '../test/providers';
import { SUBSCRIPTIONS } from '../monetisation/catalog';
import type { ShopFocus } from '../logic/shopFocus';
import { colors, contrast } from '../theme';

/** Platform.OS for one test (jest-expo runs as iOS); put back after each test. */
const realOS = Platform.OS;
function setOS(os: typeof Platform.OS) {
  (Platform as { OS: typeof Platform.OS }).OS = os;
}
afterEach(() => setOS(realOS));

beforeEach(async () => {
  // An adult who answered the age gate (the Shop asks before it shows anything for sale).
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function renderShop(focus?: ShopFocus) {
  await render(
    <FakeProviders app={{ screen: { name: 'shop', focus } }}>
      <ShopScreen focus={focus} />
    </FakeProviders>,
  );
}

/** True when `a` comes before `b` reading down the page. */
function above(a: TestInstance, b: TestInstance): boolean {
  const page = screen.root!.queryAll(() => true);
  return page.includes(a) && page.includes(b) && page.indexOf(a) < page.indexOf(b);
}

describe('the Shop', () => {
  it('says first what money can and cannot buy', async () => {
    await renderShop();
    const promise = await screen.findByText('Looks, coaching and club ownership only. Nothing here changes the tiles you draw, and joining clubs is free.');
    expect(promise).toBeOnTheScreen();
    // Shown whole: a line limit would cut "joining clubs is free" off on a phone.
    expect(promise.props.numberOfLines).toBeUndefined();
    expect(screen.getByText('Diamonds and points have no monetary value and cannot be redeemed or transferred.')).toBeOnTheScreen();
  });

  it('shows each look’s description whole, never cut mid-sentence', async () => {
    await renderShop();
    fireEvent.press(await screen.findByTestId('shop-tab-looks'));
    const line = await screen.findByText(/Deep jade felt, walnut rail with gold stud/);
    // The whole sentence is there and no line limit cuts it on a narrow card.
    expect(line).toHaveTextContent(/Deep jade felt, walnut rail with gold stud[^.]*\./);
    expect(line.props.numberOfLines).toBeUndefined();
    for (const el of screen.getAllByText(/ · /)) expect(el.props.numberOfLines).toBeUndefined();
  });

  it('lists the diamond packs with the store price on each buy button', async () => {
    await renderShop();
    expect(await screen.findByText('A small top-up.')).toBeOnTheScreen();
    expect(screen.getByText('1,200 plus 100 bonus.')).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: '$0.99' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '$4.99' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '$99.99' })).toBeEnabled();
  });

  it('says what a purchase did in a line a screen reader speaks', async () => {
    setOS('ios');
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await renderShop();
    await fireEvent.press(await screen.findByRole('button', { name: '$0.99' }));
    const line = await screen.findByTestId('shop-message');
    expect(line.props.accessibilityLiveRegion).toMatch(/^(polite|assertive)$/);
    const text = String(within(line).getByText(/\S/).props.children);
    expect(text).not.toBe('');
    // iOS ignores live regions: the same words are announced.
    expect(said).toHaveBeenCalledWith(text);
  });

  it('draws its ribbons and its diamonds note in ink on a colour that ink reads on, not white on a bright colour', async () => {
    await renderShop();
    const flat = (el: { props: { style?: unknown } }) => StyleSheet.flatten(el.props.style as never) as { color?: string; backgroundColor?: string };
    const ribbon = await screen.findByText('+8%');
    expect(flat(ribbon).color).toBe(colors.ink);
    const behind = flat(ribbon.parent as never).backgroundColor!;
    expect(behind).toBe(colors.danger);
    expect(contrast(colors.ink, behind)).toBeGreaterThanOrEqual(4.5);
    const note = screen.getByText(/^Diamonds buy table looks/);
    expect(flat(note).color).toBe(colors.ink);
    expect(contrast(flat(note).color!, colors.cream)).toBeGreaterThanOrEqual(4.5);
  });

  it('links the Terms of Service and the Privacy Policy', async () => {
    await renderShop();
    expect(await screen.findByRole('link', { name: 'Terms of Service' })).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeOnTheScreen();
  });

  it('shows each plan with its price per month or year', async () => {
    await renderShop();
    await fireEvent.press(await screen.findByRole('tab', { name: 'Plans' }));
    expect(screen.getByRole('tab', { name: 'Plans' })).toBeSelected();
    expect(screen.getByText('Coach Gold')).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: '$6.99/mo' })).toBeEnabled();
  });
});

describe('the Shop opened for a plan', () => {
  // The Shop's ScrollView in a test is React Native's stand-in, whose scrollTo is a mock shared by every instance.
  const scrollTo = jest.mocked(ScrollView.prototype.scrollTo);
  beforeEach(() => {
    scrollTo.mockClear();
  });
  const layOut = (y: number) => fireEvent(screen.getByTestId('shop-plans'), 'layout', { nativeEvent: { layout: { x: 0, y, width: 358, height: 600 } } });

  it('opens on Plans with the plan the player was told about first, and the cards above their explanation', async () => {
    await renderShop('fourwinds');
    expect(await screen.findByRole('tab', { name: 'Plans' })).toBeSelected();
    const plans = screen.getByTestId('shop-plans');
    expect(within(plans).getAllByTestId(/^product-/).map((card) => card.props.testID)).toEqual(['product-fourwinds.month', 'product-fourwinds.year', 'product-coach.gold.month', 'product-coach.gold.year']);
    expect(above(plans, screen.getByText(/^Free: the coach at bot tables/))).toBe(true);
  });

  it('scrolls the plans into view once they are laid out, and only the first time', async () => {
    await renderShop('gold');
    await screen.findByTestId('shop-plans');
    await layOut(640);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 632, animated: false });
    expect(scrollTo.mock.contexts[0]).toHaveProperty('props.testID', 'shop');
    // A later layout (the phone turned, a price arrived) leaves where the player has scrolled to alone.
    await layOut(700);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('does not scroll by itself when the player opens Plans', async () => {
    await renderShop();
    await fireEvent.press(await screen.findByRole('tab', { name: 'Plans' }));
    await layOut(640);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('shows each plan’s description whole, a yearly plan’s billing terms included', async () => {
    await renderShop('gold');
    await screen.findByTestId('shop-plans');
    expect(screen.getByText('黃金教練 年繳 · Coach Gold, billed once a year. Renews every year until cancelled.')).toBeOnTheScreen();
    for (const plan of SUBSCRIPTIONS) {
      const line = within(screen.getByTestId(`product-${plan.id}`)).getByText(`${plan.titleZh} · ${plan.description}`);
      expect(line.props.numberOfLines).toBeUndefined();
    }
  });
});
