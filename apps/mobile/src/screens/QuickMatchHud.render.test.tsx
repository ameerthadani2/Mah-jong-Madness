/**
 * The table screen tells its header what kind of table it is (src/screens/TableScreen.tsx, logic/lobby.ts hudShowsCode): on
 * a phone held sideways the header shows a private table's code, for the players to share, and never a quick-match
 * table's, which nobody can use to join. The table is an offline one dressed as an online table (as in
 * TableLeave.render.test.tsx), its bots on fake timers.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { Dimensions } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { DEFAULT_RULES } from '@mjm/engine';
import { TableScreen } from './TableScreen';
import { createLocalSession, type Session } from '../game/session';
import { FakeProviders } from '../test/providers';

const realWindow = Dimensions.get('window');
let local: Session | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  // A phone held sideways: the header has room for the table code.
  const sideways = { width: 844, height: 390, scale: 2, fontScale: 1 };
  Dimensions.set({ window: sideways, screen: sideways });
});
afterEach(() => {
  local?.close();
  local = null;
  jest.clearAllTimers();
  jest.useRealTimers();
  Dimensions.set({ window: realWindow, screen: realWindow });
});

async function renderTable(quickMatch: boolean) {
  local = createLocalSession('Mei', 'panda', DEFAULT_RULES);
  local.host!.start();
  const session: Session = { ...local, mode: 'online', roomCode: '6TYR8N', quickMatch };
  await render(
    <FakeProviders app={{ session, screen: { name: 'table' } }}>
      <TableScreen />
    </FakeProviders>,
  );
  await screen.findByRole('button', { name: 'Leave table' });
}

describe('the table code in the table header', () => {
  it('is shown at a private table, for the players to share', async () => {
    await renderTable(false);
    expect(screen.getByText('6TYR8N')).toBeOnTheScreen();
  });

  it('is never shown at a quick-match table, whose code nobody can use', async () => {
    await renderTable(true);
    expect(screen.queryByText('6TYR8N')).toBeNull();
  });
});
