import { describe, expect, it } from 'vitest';
import { en, zhTW } from '../i18n/locales';
import { hudShowsCode, lobbyControls, lobbySeated } from './lobby';

describe('what the lobby offers', () => {
  it('a quick-match table has no code to share, no invite link and nothing to start: nobody else can enter it', () => {
    expect(lobbyControls({ quickMatch: true })).toEqual({ share: false, addBot: false, start: false });
  });

  it('a private or club table keeps its share code, Add bot and Start', () => {
    expect(lobbyControls({ quickMatch: false })).toEqual({ share: true, addBot: true, start: true });
    expect(lobbyControls({})).toEqual({ share: true, addBot: true, start: true });
  });

  it('what the quick-match lobby says instead carries no table code and no invite link', () => {
    for (const locale of [en, zhTW]) {
      const lobby = (locale as { lobby: Record<string, string> }).lobby;
      for (const key of ['quickTable', 'quickClosed']) {
        expect(lobby[key], key).toBeTruthy();
        expect(lobby[key]).not.toContain('%{code}');
        expect(lobby[key]).not.toContain('%{link}');
      }
    }
  });
});

describe('a lobby without a seat', () => {
  it('is not a lobby: a table that refused the join (full, or already playing) seats nobody', () => {
    expect(lobbySeated({ seat: null })).toBe(false);
    expect(lobbySeated({ seat: 0 })).toBe(true);
    expect(lobbySeated({ seat: 3 })).toBe(true);
  });

  // A refused seat shows the reason and Back only, with no share code, Add bot or Start: rendered in
  // src/screens/Lobby.render.test.tsx ("shows only the reason and Back when the table refused the seat").

  // Online, Home's Resume and a tapped notification wait for the table to seat the player before they open the lobby:
  // rendered in src/screens/Online.render.test.tsx, src/screens/HomeOnline.render.test.tsx and
  // src/push/PushBridge.render.test.tsx. A notification that cannot be followed lands on Online or the table's club with
  // the reason (PushBridge.render.test.tsx), and Online shows it ("shows why a table link could not be followed").
});

describe('the table code in the table header', () => {
  it('is shown at a private or club table in landscape', () => {
    expect(hudShowsCode({ roomCode: 'ABC123' }, false)).toBe(true);
    expect(hudShowsCode({ roomCode: 'ABC123', quickMatch: false }, false)).toBe(true);
  });

  it('is never shown at a quick-match table: nobody can use that code', () => {
    expect(hudShowsCode({ roomCode: '6TYR8N', quickMatch: true }, false)).toBe(false);
    expect(hudShowsCode({ roomCode: '6TYR8N', quickMatch: true }, true)).toBe(false);
  });

  it('is not shown at the local table or in portrait', () => {
    expect(hudShowsCode({ roomCode: 'LOCAL' }, false)).toBe(false);
    expect(hudShowsCode({ roomCode: 'ABC123' }, true)).toBe(false);
  });

  // The header showing the code at a private table and hiding it at a quick-match one is rendered in
  // src/components/table/TableHud.render.test.tsx, and with the table kind the table screen passes it in
  // src/screens/QuickMatchHud.render.test.tsx.
});
