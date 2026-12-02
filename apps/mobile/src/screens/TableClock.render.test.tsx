/**
 * My turn clock at the rendered table (an offline table with three bots, src/test/botTable.tsx): the HUD chip and my seat's
 * ring count my move down second by second on their own, so the table screen around them does not re-render every second,
 * and they count it on the table client's own clock (`TurnClock.own`), not on the phone's wall clock.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, within } from '@testing-library/react-native';
import * as useTable from '../game/useTable';
import { botTable, myDiscardTurn } from '../test/botTable';

jest.setTimeout(60_000);

const t = botTable(20261117);

/** The seconds the HUD chip says are left on my move. */
const chipSeconds = () => Number(/(\d+) seconds left$/.exec(screen.getByTestId('hud-clock').props.accessibilityLabel as string)?.[1]);
/** How much of my plate's timer ring is drawn (the length of its arc). */
function myRing(): number {
  const arcs = screen.getByLabelText('Mei').queryAll((n) => n.type === 'RNSVGCircle' && Array.isArray(n.props.strokeDasharray));
  expect(arcs).toHaveLength(1);
  return Number(arcs[0].props.strokeDasharray[0]);
}

describe('my turn clock at the table', () => {
  it('counts down in the HUD chip and on my seat’s ring second by second, while the table screen itself does not re-render', async () => {
    // Each render of the table screen reads the table's state once (useSession): a count of the screen's renders.
    const renders = jest.spyOn(useTable, 'useSession');
    t.start();
    await t.render();
    await t.playUntil(myDiscardTurn);
    const before = renders.mock.calls.length;
    const chip: number[] = [];
    const ring: number[] = [];
    for (let s = 0; s < 5; s++) {
      chip.push(chipSeconds());
      ring.push(myRing());
      await t.wait(1000);
    }
    // A second less each second, and the ring a step shorter each time.
    expect(chip.map((x, i) => x - chip[0] + i)).toEqual([0, 0, 0, 0, 0]);
    expect(chip[0]).toBeGreaterThanOrEqual(14);
    for (let i = 1; i < ring.length; i++) expect(ring[i]).toBeLessThan(ring[i - 1]);
    // Five seconds counted, and the screen rendered at most once in them (the table client publishes its round trip at
    // most every 10 s); a screen that counted the clock itself would have rendered five times.
    expect(renders.mock.calls.length - before).toBeLessThanOrEqual(1);
    // The count does follow the screen: my discard re-renders it.
    const tile = within(screen.getByTestId('hand-discard')).getAllByRole('button')[0];
    await fireEvent.press(tile);
    await fireEvent.press(tile);
    expect(renders.mock.calls.length - before).toBeGreaterThan(1);
  });

  it('counts my move on the table client’s own clock: a phone clock set back a minute gives me no minute more', async () => {
    t.start();
    await t.render();
    await t.playUntil(myDiscardTurn);
    await t.wait(2000);
    const left = chipSeconds();
    const ring = myRing();
    expect(left).toBeLessThanOrEqual(13);
    // The phone's wall clock goes back a minute; the deadline the table sent, read against it, would now be 70 s away.
    jest.setSystemTime(Date.now() - 60_000);
    await t.wait(1000);
    expect(chipSeconds()).toBe(left - 1);
    expect(myRing()).toBeLessThan(ring);
  });
});
