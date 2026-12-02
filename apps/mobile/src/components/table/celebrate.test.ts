import { describe, expect, it } from 'vitest';
import { celebrationFor } from './celebrate';

const won = { type: 'win' as const, wins: [{ seat: 0 }] };

describe('win celebration and avatar frame at the table', () => {
  it('plays the equipped celebration during the hold after the player’s own win', () => {
    expect(celebrationFor(won, 0, 'win.dragon', true)).toBe('win.dragon');
  });

  it('plays nothing when someone else won, after the hold, with none equipped, or on a draw', () => {
    expect(celebrationFor(won, 1, 'win.dragon', true)).toBeNull();
    expect(celebrationFor(won, 0, 'win.dragon', false)).toBeNull();
    expect(celebrationFor(won, 0, null, true)).toBeNull();
    expect(celebrationFor({ type: 'draw', wins: [] }, 0, 'win.dragon', true)).toBeNull();
    expect(celebrationFor(won, 0, 'frame.jade', true)).toBeNull();
  });

  // Played over the table and gone with the hold, and the frame on the player's own plate: src/screens/TableCelebration.render.test.tsx; on Home: src/screens/HomeFrame.render.test.tsx.
});
