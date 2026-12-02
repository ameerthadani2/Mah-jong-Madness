/**
 * Home's text links on the web, which ignores hitSlop (src/screens/HomeScreen.tsx `linkWebPress`): each is padded to a
 * press of 44 pt, the padding taken back by an equal negative margin, so the link keeps its place under the card's
 * buttons. A phone's hitSlop is checked in HomeFit.render.test.tsx.
 */
// The web before anything else: HomeScreen reads the platform as it loads.
import '../test/onWeb';
import { beforeEach, describe, expect, it } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Dimensions } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { HomeScreen } from './HomeScreen';
import { MIN_TOUCH } from '../components/table/layout';
import { LINK_SLOP } from '../logic/homeFit';
import { resetAgeGateForTests } from '../legal/useAgeGate';
import { DEFAULT_PROFILE } from '../storage';
import { FakeProviders } from '../test/providers';

beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  resetAgeGateForTests();
});

describe('Home on the web', () => {
  it('pads each text link to a 44 pt press, and takes the padding back so the link keeps its place', async () => {
    // A window wide enough for the cards side by side, with their links.
    const dims = { width: 960, height: 600, scale: 1, fontScale: 1 };
    Dimensions.set({ window: dims, screen: dims });
    await render(
      <FakeProviders app={{ profile: { ...DEFAULT_PROFILE, name: 'Mei' } }}>
        <HomeScreen />
      </FakeProviders>,
    );
    for (const name of ['Quick table', 'Daily puzzle']) {
      const link = await screen.findByRole('link', { name });
      expect(link).toHaveStyle({ paddingTop: LINK_SLOP.top, marginTop: -LINK_SLOP.top, paddingBottom: LINK_SLOP.bottom, marginBottom: -LINK_SLOP.bottom, minHeight: MIN_TOUCH });
    }
  });
});
