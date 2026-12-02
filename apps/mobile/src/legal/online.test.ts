import { describe, expect, it } from 'vitest';
import { gatingScreen, onlineEntry, type OnlineEntryInputs } from './online';

const ok: OnlineEntryInputs = { ageLoaded: true, ageStatus: 'allowed', gateKind: 'open', authStatus: 'guest' };

describe('online entry guard', () => {
  it('lets a player in only with an age answer that allows it, an up-to-date build and a usable account', () => {
    expect(onlineEntry(ok)).toBe('ok');
    expect(onlineEntry({ ...ok, authStatus: 'offline' })).toBe('ok');
    expect(onlineEntry({ ...ok, authStatus: 'account' })).toBe('ok');
  });

  it('never connects before the stored age answer has loaded, and asks when there is none', () => {
    expect(onlineEntry({ ...ok, ageLoaded: false, ageStatus: 'unknown' })).toBe('wait');
    expect(onlineEntry({ ...ok, ageStatus: 'unknown' })).toBe('ask');
  });

  it('keeps a blocked player out of every online path, whatever else is true', () => {
    expect(onlineEntry({ ...ok, ageStatus: 'blocked' })).toBe('blocked');
    expect(onlineEntry({ ...ok, ageStatus: 'blocked', authStatus: 'signed_out' })).toBe('blocked');
  });

  it('puts the update block first: a build below minBuild does nothing online, not even for a tapped notification', () => {
    expect(onlineEntry({ ...ok, gateKind: 'update' })).toBe('update');
    expect(onlineEntry({ ...ok, gateKind: 'update', ageLoaded: false })).toBe('update');
    expect(gatingScreen('update', 'table')).toBeNull();
  });

  it('asks a signed-out account to sign in rather than minting a guest', () => {
    expect(onlineEntry({ ...ok, authStatus: 'signed_out' })).toBe('sign_in');
    expect(gatingScreen('sign_in', 'table')).toBe('online');
    expect(gatingScreen('sign_in', 'club')).toBe('clubs');
    expect(gatingScreen('ask', 'club')).toBe('clubs');
    expect(gatingScreen('blocked', 'table')).toBe('online');
    expect(gatingScreen('ok', 'table')).toBeNull();
  });
});

// Every way onto the game server goes through the guard, rendered with each screen while the guard says no: Online
// (screens/Online.render.test.tsx), Clubs and a club (screens/Clubs.render.test.tsx), Home's Resume
// (screens/HomeOnline.render.test.tsx) and a tapped notification (push/PushBridge.render.test.tsx). The lobby, the table,
// Settings, the Shop and Review open no socket to the server whatever is pressed on them (OnlineEntry.render.test.tsx).
