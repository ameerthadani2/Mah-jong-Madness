/**
 * The avatar frame the player equipped (from the Shop: monetisation/useEquipped.ts) on Home: round the player's own avatar
 * in the top bar, and on a first run, before there is a top-bar avatar, round the one on the welcome card; never round the
 * avatars offered to choose from. (The frame on the player's plate at the table: TableCelebration.render.test.tsx.)
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen } from '@testing-library/react-native';
import { HomeScreen } from './HomeScreen';
import { AVATARS, DEFAULT_PROFILE } from '../storage';
import { avatarName } from '../components/Avatars';
import { FakeProviders } from '../test/providers';
import { resetAgeGateForTests } from '../legal/useAgeGate';
import { setEquipped } from '../monetisation/useEquipped';
import { EMPTY_WALLET, type Wallet } from '../monetisation/wallet';

/** A wallet that owns the Jade Bangle frame: only what the wallet owns can be put on. */
const OWNS: Wallet = { ...EMPTY_WALLET, cosmetics: ['frame.jade'] };

beforeEach(async () => {
  // A returning adult player: the age gate is answered (src/legal/useAgeGate.ts reads it from storage).
  await AsyncStorage.clear();
  await AsyncStorage.setItem('mjm.age', JSON.stringify({ birthYear: 1990, at: 0, synced: true }));
  resetAgeGateForTests();
});
afterEach(() => setEquipped('frame', null, OWNS));

async function renderHome(name: string) {
  await render(
    <FakeProviders app={{ profile: { ...DEFAULT_PROFILE, name }, wallet: OWNS }}>
      <HomeScreen />
    </FakeProviders>,
  );
  await screen.findByTestId('open-learn');
}

type Node = ReturnType<typeof screen.getByTestId>;
/** The avatars under `el` drawn with a ring in the gradient `id`: the frame's, or the plain gold one. */
const avatarsIn = (el: Node, id: string) => el.queryAll((n) => n.type === 'RNSVGCircle' && n.props.stroke?.brushRef === id);
/** The nearest button holding `el`, if any. */
function buttonOf(el: Node): Node | null {
  for (let n: Node | null = el; n; n = n.parent) if (n.props.accessibilityRole === 'button') return n;
  return null;
}

describe('the equipped avatar frame on Home', () => {
  it('is round my avatar in the top bar', async () => {
    setEquipped('frame', 'frame.jade', OWNS);
    await renderHome('Mei');
    const profile = screen.getByRole('button', { name: 'Mei. Settings' });
    expect(avatarsIn(profile, 'pt-frame-jade')).toHaveLength(1);
    expect(avatarsIn(screen.container, 'pt-frame-jade')).toHaveLength(1);
  });

  it('is round my avatar on the welcome card of a first run, and round none of the avatars to choose from', async () => {
    setEquipped('frame', 'frame.jade', OWNS);
    await renderHome('');
    expect(screen.queryByRole('button', { name: /\. Settings$/ })).toBeNull();
    const framed = avatarsIn(screen.container, 'pt-frame-jade');
    expect(framed).toHaveLength(1);
    // Mine, beside the welcome: in no button, where each avatar to choose from is one, in the plain gold ring.
    expect(buttonOf(framed[0])).toBeNull();
    for (const c of AVATARS.map((a) => screen.getByRole('button', { name: avatarName(a) }))) {
      expect(avatarsIn(c, 'pt-frame-jade')).toHaveLength(0);
      expect(avatarsIn(c, 'pt-plate-gold')).toHaveLength(1);
    }
  });

  it('is not drawn when none is on: my avatar keeps the plain gold ring', async () => {
    await renderHome('Mei');
    const profile = screen.getByRole('button', { name: 'Mei. Settings' });
    expect(avatarsIn(screen.container, 'pt-frame-jade')).toHaveLength(0);
    expect(avatarsIn(profile, 'pt-plate-gold')).toHaveLength(1);
  });
});
