/**
 * A claim the table made for me, at the rendered table (an offline table with three bots, src/test/botTable.tsx): when my
 * sets grow by one in the same hand without my having sent a claim (the table played my turn when my clock ran out), the
 * table tells me so, as it does a tile it discarded for me, naming the call in my language, and says it on iOS too. A
 * claim I made myself brings no such notice: src/screens/TablePlay.render.test.tsx ("a claim taken ...").
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { AccessibilityInfo } from 'react-native';
import { act, screen } from '@testing-library/react-native';
import { kindOf, type Meld, type TableView, type TileId } from '@mjm/engine';
import { setLocalePreference } from '../i18n';
import { botTable, myDiscardTurn } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261117);
afterEach(() => setLocalePreference('auto'));

/**
 * The table's next view shows a Kong of mine I did not ask for, as when my clock ran out on my turn and the table played
 * it: the four tiles of my hand's first kind leave the hand for my sets. (Put straight into the table client's state, past
 * its intake, as TableMelds.render.test.tsx does.)
 */
async function tableMakesMyKong() {
  const view = t.client().state.view!;
  const me = t.mySeat();
  const hand = view.players[me].hand ?? [];
  const kind = kindOf(hand[0]);
  const tiles = [0, 1, 2, 3].map((i) => (kind * 4 + i) as TileId);
  const kong: Meld = { type: 'kong', tiles, concealed: true };
  const players = view.players.map((p, i) => (i === me ? { ...p, melds: [...p.melds, kong], hand: hand.filter((x) => !tiles.includes(x)) } : p));
  await act(async () => (t.client() as unknown as { update(p: { view: TableView }): void }).update({ view: { ...view, players } }));
}

describe('a claim the table made for me', () => {
  it('is told to me in English, naming the call, and said on iOS', async () => {
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    t.start();
    await t.render();
    await t.playUntil(myDiscardTurn);
    expect(screen.queryByTestId('auto-discard-notice')).toBeNull();
    said.mockClear();
    await tableMakesMyKong();
    const sentence = 'Time ran out: the table called Kong 槓 for you.';
    expect(screen.getByTestId('auto-discard-notice')).toHaveTextContent(sentence);
    expect(said.mock.calls.flat()).toContain(sentence);
    // It goes after a while, as the notice of a discard made for me does.
    await t.wait(4000);
    expect(screen.queryByTestId('auto-discard-notice')).toBeNull();
  });

  it('is told to me in Chinese in a Chinese table', async () => {
    setLocalePreference('zh-TW');
    t.start();
    await t.render();
    await t.playUntil(myDiscardTurn);
    await tableMakesMyKong();
    expect(screen.getByTestId('auto-discard-notice')).toHaveTextContent('時間到了：已替你喊「槓」。');
  });
});
