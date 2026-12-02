/**
 * The win celebration and the avatar frame the player equipped (from the Shop: monetisation/useEquipped.ts), at the
 * rendered table (an offline table with three bots, src/test/botTable.tsx). The celebration plays over the table during
 * the hold after the player's own win, and goes when the result sheet comes up; with none equipped nothing plays. The frame
 * is on the player's own plate and on no other seat's. Which results celebrate is celebrate.test.ts's.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { chooseAction, viewToState } from '@mjm/engine';
import type { Session } from '../game/session';
import { RESULT_HOLD_MS } from '../components/table/feel';
import { setEquipped } from '../monetisation/useEquipped';
import { EMPTY_WALLET, type Wallet } from '../monetisation/wallet';
import { botTable } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261203);

/** A wallet that owns the celebration and the frame: only what the wallet owns can be put on. */
const OWNS: Wallet = { ...EMPTY_WALLET, cosmetics: ['win.dragon', 'frame.jade'] };
afterEach(() => {
  setEquipped('celebration', null, OWNS);
  setEquipped('frame', null, OWNS);
});

/**
 * A table at the moment it offers me a win. Hands are played off screen, my seat played the way a bot plays it, until one
 * offers me a win; a hand that ends first is left for a new table (a new deal from the same fixed sequence, so every run
 * finds the same hand).
 */
async function tableOfferingMeAWin(): Promise<Session> {
  for (let hand = 0; hand < 12; hand++) {
    const s = t.start();
    for (let i = 0; i < 400 && !s.client.state.lastResult; i++) {
      const a = t.myActions();
      if (a.some((x) => x.type === 'hu')) return s;
      if (a.length > 0) s.client.act(chooseAction(viewToState(s.client.state.view!), t.mySeat(), { skill: 'pro' }) ?? a[0]);
      await t.wait(700);
    }
  }
  throw new Error('no hand in twelve offered me a win');
}

/** I press Win, and the table settles the hand (the other seats answer the discard first, when it was one). */
async function iWin(session: Session) {
  await fireEvent.press(screen.getByTestId('claim-win'));
  for (let i = 0; i < 30 && !session.client.state.lastResult; i++) await t.wait(100);
  expect(session.client.state.lastResult?.wins.map((w) => w.seat)).toContain(t.mySeat());
}

const celebration = () => screen.queryByTestId('win-celebration', { includeHiddenElements: true });

describe('the win celebration at the table', () => {
  it('plays the one I equipped over the table during the hold after my own win, and goes when the result sheet comes up', async () => {
    setEquipped('celebration', 'win.dragon', OWNS);
    const session = await tableOfferingMeAWin();
    await t.render({ session, app: { wallet: OWNS } });
    expect(celebration()).toBeNull();
    await iWin(session);
    // Over the whole table: the window's size, and in nobody's way.
    const overlay = celebration()!;
    expect(overlay).toBeOnTheScreen();
    expect(overlay.props.pointerEvents).toBe('none');
    const drawing = overlay.queryAll((n) => n.type === 'RNSVGSvgView')[0];
    expect([drawing.props.width, drawing.props.height]).toEqual([390, 844]);
    // The hold over, the result sheet comes up and the celebration is gone.
    await t.wait(RESULT_HOLD_MS.win + 100);
    expect(screen.getByRole('button', { name: 'Next hand' })).toBeOnTheScreen();
    expect(celebration()).toBeNull();
  });

  it('plays nothing after my own win when I have none equipped', async () => {
    // Another deal: a hand this file has not celebrated yet.
    t.reseed(20261207);
    const session = await tableOfferingMeAWin();
    await t.render({ session, app: { wallet: OWNS } });
    await iWin(session);
    // The hold: my hand face up in the middle of the felt, and nothing over the table.
    expect(screen.getByTestId('win-reveal')).toBeOnTheScreen();
    expect(celebration()).toBeNull();
  });
});

describe('the avatar frame at the table', () => {
  /** How many rings on `el` are drawn in the gradient `id` (a frame's, or the plain gold one). */
  const rings = (el: ReturnType<typeof screen.getByTestId>, id: string) => el.queryAll((n) => n.type === 'RNSVGCircle' && n.props.stroke?.brushRef === id).length;

  it('is on my own plate, and on no other seat’s', async () => {
    setEquipped('frame', 'frame.jade', OWNS);
    t.start();
    await t.render({ app: { wallet: OWNS } });
    expect(rings(screen.getByLabelText('Mei'), 'pt-frame-jade')).toBe(1);
    for (const r of [1, 2, 3]) {
      expect(rings(screen.getByTestId(`plate-seat-${r}`), 'pt-frame-jade')).toBe(0);
      expect(rings(screen.getByTestId(`plate-seat-${r}`), 'pt-plate-gold')).toBe(1);
    }
    expect(rings(screen.container, 'pt-frame-jade')).toBe(1);
  });
});
