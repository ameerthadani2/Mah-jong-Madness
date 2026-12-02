import { describe, expect, it } from 'vitest';
import { en, zhTW } from '../i18n/locales';
import { CONSENT_KEY, ConsentStore, DEFAULT_CONSENT, consentReducer, effectiveConsent, parseConsent, shouldAskConsent, type KeyValueStore } from './consent';

function memoryKv(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: async (k) => data[k] ?? null,
    setItem: async (k, v) => {
      data[k] = v;
    },
  };
}

describe('consent state machine', () => {
  it('is opt-in: both services are off until the player says yes', () => {
    expect(effectiveConsent(DEFAULT_CONSENT)).toEqual({ analytics: false, crash: false });
    // Passing the age gate is not an answer to the question.
    expect(effectiveConsent(consentReducer(DEFAULT_CONSENT, { type: 'given' }))).toEqual({ analytics: false, crash: false });
    expect(effectiveConsent(consentReducer(DEFAULT_CONSENT, { type: 'given', minor: true }))).toEqual({ analytics: false, crash: false });
  });

  it('asks once, after the age gate, in a build that has something to ask about', () => {
    const both = { analytics: true, crash: true };
    const gated = consentReducer(DEFAULT_CONSENT, { type: 'given' });
    expect(shouldAskConsent(gated, both)).toBe(true);
    expect(shouldAskConsent(gated, { analytics: false, crash: true })).toBe(true);
    // No keys in the build (the web preview, a build without the services): nothing to ask.
    expect(shouldAskConsent(gated, { analytics: false, crash: false })).toBe(false);
    // A minor is never asked; both stay off.
    expect(shouldAskConsent(consentReducer(DEFAULT_CONSENT, { type: 'given', minor: true }), both)).toBe(false);
  });

  it('a yes switches both on, a no leaves both off, and either answer is remembered so the question is not asked again', () => {
    const both = { analytics: true, crash: true };
    const gated = consentReducer(DEFAULT_CONSENT, { type: 'given' });
    const yes = consentReducer(gated, { type: 'answer', agree: true });
    expect(effectiveConsent(yes)).toEqual({ analytics: true, crash: true });
    expect(shouldAskConsent(yes, both)).toBe(false);
    const no = consentReducer(gated, { type: 'answer', agree: false });
    expect(effectiveConsent(no)).toEqual({ analytics: false, crash: false });
    expect(shouldAskConsent(no, both)).toBe(false);
    // A yes covers only the services the question listed.
    expect(effectiveConsent(consentReducer(gated, { type: 'answer', agree: true, about: { analytics: false, crash: true } }))).toEqual({ analytics: false, crash: true });
    // The answer survives a restart.
    expect(shouldAskConsent(parseConsent(JSON.stringify(no)), both)).toBe(false);
    expect(effectiveConsent(parseConsent(JSON.stringify(yes)))).toEqual({ analytics: true, crash: true });
    // Passing the age gate again (a new year typed after a reset of the gate) does not ask again or undo the answer.
    expect(shouldAskConsent(consentReducer(no, { type: 'given' }), both)).toBe(false);
    expect(effectiveConsent(consentReducer(yes, { type: 'given' }))).toEqual({ analytics: true, crash: true });
  });

  it('a player who already chose in Settings is not asked, and each switch stays independent', () => {
    const both = { analytics: true, crash: true };
    let s = consentReducer(DEFAULT_CONSENT, { type: 'given' });
    s = consentReducer(s, { type: 'crash', on: true });
    expect(shouldAskConsent(s, both)).toBe(false);
    expect(effectiveConsent(s)).toEqual({ analytics: false, crash: true });
    s = consentReducer(s, { type: 'analytics', on: true });
    s = consentReducer(s, { type: 'crash', on: false });
    expect(effectiveConsent(s)).toEqual({ analytics: true, crash: false });
    // After a yes, a switch turned off in Settings stays off.
    const yes = consentReducer(consentReducer(DEFAULT_CONSENT, { type: 'answer', agree: true }), { type: 'analytics', on: false });
    expect(effectiveConsent(yes)).toEqual({ analytics: false, crash: true });
    expect(consentReducer(s, { type: 'reset' })).toEqual(DEFAULT_CONSENT);
  });

  it('a record stored before the question existed: a switch set then counts as a choice, none set means ask', () => {
    const both = { analytics: true, crash: true };
    // An older install that passed the age gate and never touched Settings had both on by default: now off, and asked once.
    const untouched = parseConsent('{"v":1,"given":true,"minor":false,"analytics":null,"crash":null}');
    expect(effectiveConsent(untouched)).toEqual({ analytics: false, crash: false });
    expect(shouldAskConsent(untouched, both)).toBe(true);
    const choseOff = parseConsent('{"v":1,"given":true,"minor":false,"analytics":false,"crash":null}');
    expect(choseOff.asked).toBe(true);
    expect(shouldAskConsent(choseOff, both)).toBe(false);
  });

  it('reads stored records defensively', () => {
    expect(parseConsent(null)).toEqual(DEFAULT_CONSENT);
    expect(parseConsent('not json')).toEqual(DEFAULT_CONSENT);
    expect(parseConsent('{"v":2,"given":true}')).toEqual(DEFAULT_CONSENT);
    expect(parseConsent('{"v":1,"given":true,"analytics":"yes","crash":false}')).toEqual({ v: 1, given: true, minor: false, analytics: null, crash: false, asked: true });
    expect(parseConsent('{"v":1,"given":true,"asked":"yes"}')).toEqual({ v: 1, given: true, minor: false, analytics: null, crash: null, asked: false });
  });

  it('persists every change under its own key and tells subscribers', async () => {
    const kv = memoryKv({ [CONSENT_KEY]: JSON.stringify({ v: 1, given: true, minor: false, analytics: true, crash: true, asked: true }) });
    const store = new ConsentStore(kv);
    const seen: boolean[] = [];
    store.subscribe((c) => seen.push(c.analytics));
    expect(store.loaded).toBe(false);
    await store.load();
    expect(store.loaded).toBe(true);
    store.dispatch({ type: 'analytics', on: false });
    expect(seen).toEqual([true, false]);
    await Promise.resolve();
    expect(JSON.parse(kv.data[CONSENT_KEY]).analytics).toBe(false);
    // A fresh store (the next launch) sees the saved choice.
    const next = new ConsentStore(kv);
    await next.load();
    expect(next.effective.analytics).toBe(false);
  });

  it('keeps a choice made while the stored record is still loading', async () => {
    let release: (v: string | null) => void = () => undefined;
    const kv: KeyValueStore = { getItem: () => new Promise((r) => (release = r)), setItem: async () => undefined };
    const store = new ConsentStore(kv);
    const loading = store.load();
    store.dispatch({ type: 'crash', on: false });
    release(JSON.stringify({ v: 1, given: false, crash: true }));
    await loading;
    expect(store.effective.crash).toBe(false);
  });

  it('survives a storage that throws', async () => {
    const store = new ConsentStore({ getItem: () => Promise.reject(new Error('blocked')), setItem: () => Promise.reject(new Error('full')) });
    await store.load();
    expect(store.effective).toEqual({ analytics: false, crash: false });
    expect(() => store.dispatch({ type: 'given' })).not.toThrow();
  });
});

describe('the one-time privacy question on screen', () => {
  // Rendered in src/screens/Home.render.test.tsx: Home shows the question after the age gate and only until it is
  // answered, either answer is recorded, and the server is told when there is a session. The two buttons looking alike
  // (the same kind and width, No first) is rendered in src/components/ConsentQuestion.render.test.tsx. What stays here
  // is the wording in both languages.
  it('has a neutral question and two answers of about the same length', () => {
    for (const locale of [en, zhTW]) {
      expect(locale.privacy.ask.yes.length).toBeGreaterThan(0);
      expect(locale.privacy.ask.no.length).toBeGreaterThan(0);
      // Neither label is dressed up or played down.
      expect(Math.abs([...locale.privacy.ask.yes].length - [...locale.privacy.ask.no].length)).toBeLessThanOrEqual(3);
    }
    expect(en.privacy.ask.body).toMatch(/off unless you say yes/i);
  });

  // The two switches in Settings, and the choice they send the server, are rendered in src/screens/Settings.render.test.tsx;
  // the choice sent once the account is known, in src/auth/AuthProvider.render.test.tsx.
});

// The crash reporter around the app (./platform.native.ts) is run with stand-ins for its SDKs in ./platform.native.test.ts.
