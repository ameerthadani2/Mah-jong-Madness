/**
 * A table's rules are fixed from the match's first deal: every option, the optional 嚦咕嚦咕, 一條龍 and 三色同順
 * included. The phone pins the rule set the table published (`welcome`) when the first hand is dealt and replays
 * every hand under it, so a server cannot switch a variant on or off mid-match, nor score hands under rules other
 * than the ones it published, without the audit failing the hand. These tests go over every key of a rule set, so
 * a rule added later is covered without a change here.
 */
import { describe, expect, it } from 'vitest';
import { chooseAction, DEFAULT_RULES, LATER_RULES_OFF, legalActions, RULE_LIMITS, SPEED_PRESETS, withRules, type GameSpeed, type RuleSet } from '@mjm/engine';
import { LoopbackHub, TableClient, TableHost, transportLink, type HostMessage, type Link } from '../src/index';
import { Missed, scenario, seededDeals, testLimit } from './support';

seededDeals(20261205);

const RULES_CHANGED = 'Host changed the rules mid-match';
const RULES = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });

interface HostInternals {
  sendTo: (peerId: string, msg: HostMessage) => void;
  roomCode: string;
  rules: RuleSet;
  matchId: string;
  seatInfo: () => unknown[];
  seats: Array<{ token?: string }>;
  botSkill: string;
}

/** A link that passes every frame through `edit` on its way to the client. */
function editing(hub: LoopbackHub, id: string, edit: (m: HostMessage) => HostMessage): Link {
  const base = transportLink(hub.create(id), 'host');
  return { ...base, onMessage: (f) => base.onMessage((m) => f(edit(m))) } as Link;
}

/**
 * One player at seat 0 who moves itself, three Club bots; `shown` edits the rules the player is told of, and
 * `before` the host, before it starts.
 */
function table(code: string, rules: RuleSet = RULES, shown: (r: RuleSet) => RuleSet = (r) => r, before: (h: HostInternals) => void = () => undefined) {
  const clock = { now: 1_000_000 };
  const hub = new LoopbackHub();
  const queue: Array<{ at: number; fn: () => void }> = [];
  const host = new TableHost(hub.create('host'), { roomCode: code, rules, now: () => clock.now, matchId: `m-${code}`, botSkill: 'club', schedule: (fn, ms) => queue.push({ at: clock.now + ms, fn }) });
  const edit = (m: HostMessage): HostMessage => (m.t === 'welcome' ? ({ ...m, rules: shown(m.rules as RuleSet) } as HostMessage) : m);
  const c = new TableClient(editing(hub, 'p0', edit), 'P0', undefined, {}, { now: () => clock.now });
  const h = host as unknown as HostInternals;
  before(h);
  c.join();
  host.start();
  const step = () => {
    const s = c.localState();
    if (s && host.phase === 'playing' && legalActions(s, 0).length > 0) {
      c.act(chooseAction(s, 0, { seed: 'p' })!);
      return;
    }
    clock.now += 500;
    for (const job of queue.splice(0).filter((j) => (j.at <= clock.now ? true : (queue.push(j), false)))) job.fn();
    host.tick();
  };
  return {
    host,
    h,
    c,
    /** Play until the hand under way has seen a few turns. */
    intoHand() {
      for (let g = 0; g < 4000 && !(host.phase === 'playing' && host.game!.turnCounter >= 2); g++) step();
      if (host.phase !== 'playing') throw new Missed();
    },
    /** Play the hand out and wait for its audit. */
    playOut() {
      for (let g = 0; g < 40_000 && host.phase === 'playing'; g++) step();
      expect(host.phase).not.toBe('playing');
      for (let g = 0; g < 200 && c.state.audits.length === 0; g++) step();
      expect(c.state.audits.length).toBeGreaterThan(0);
    },
    /** A welcome, as an honest table sends one after a reconnect, with the given rules. */
    welcome(rules: RuleSet) {
      h.sendTo('p0', { t: 'welcome', seat: 0, roomCode: h.roomCode, rules: rules as never, seats: h.seatInfo() as never, matchId: h.matchId, token: h.seats[0].token!, botSkill: h.botSkill as never });
    },
    /** The problems the client holds against the hand under way, before its audit. */
    flags(): string[] {
      const tamper = (c as unknown as { tamper: Map<number, string[]> }).tamper;
      return [...tamper.values()].flat();
    },
  };
}

/** Another legal value for one rule: a number one step inside its range, the other side of a switch, another speed. */
function otherValue(r: RuleSet, key: keyof RuleSet): RuleSet {
  const v = r[key];
  if (typeof v === 'boolean') return { ...r, [key]: !v };
  if (key === 'speed') return { ...r, speed: (Object.keys(SPEED_PRESETS) as GameSpeed[]).find((s) => s !== r.speed)! };
  const [lo, hi] = RULE_LIMITS[key as keyof typeof RULE_LIMITS];
  return { ...r, [key]: (v as number) < hi ? (v as number) + 1 : Math.max(lo, (v as number) - 1) };
}

const KEYS = Object.keys(DEFAULT_RULES) as Array<keyof RuleSet>;

describe('the rules are fixed from the first deal', () => {
  it('covers every key of a rule set, the optional patterns among them', () => {
    expect(KEYS).toEqual(expect.arrayContaining(['liguTai', 'straightTai', 'tripleChowTai']));
    for (const key of KEYS) expect(otherValue(RULES, key)[key], key).not.toEqual(RULES[key]);
  });

  it('flags a welcome mid-match that changes any one rule, and not one that repeats them', () => {
    for (const key of KEYS) {
      scenario(() => {
        const t = table(`RP${KEYS.indexOf(key)}`);
        t.intoHand();
        // An honest reconnect repeats the rules (an unknown key is dropped by the sanitiser and changes nothing).
        t.welcome({ ...t.h.rules, junk: 1 } as unknown as RuleSet);
        expect(t.flags(), key).not.toContain(RULES_CHANGED);
        t.welcome(otherValue(t.h.rules, key));
        expect(t.flags(), key).toContain(RULES_CHANGED);
        // The table shows the rules it pinned, not the new ones.
        expect(t.c.state.rules, key).toEqual(t.h.rules);
      });
    }
  }, testLimit(60_000));

  for (const [code, label, on] of [
    ['RS1', 'switches 一條龍 on mid-match', { straightTai: 3 }],
    ['RS2', 'switches 三色同順 on mid-match', { tripleChowTai: 2 }],
  ] as const) {
    it(`fails the hand of a table that ${label}`, () =>
      scenario(() => {
        const t = table(code);
        t.intoHand();
        t.welcome(withRules({ ...t.h.rules, ...on }));
        t.playOut();
        expect(t.c.state.auditStatus).toBe('failed');
        expect(t.c.state.auditFailures).toContain(RULES_CHANGED);
      }));
  }
});

describe('the phone replays every hand under the rules the table published', () => {
  it('an honest table that scores both patterns stays green', () =>
    scenario(() => {
      const t = table('RG1', withRules({ ...RULES, straightTai: 3, tripleChowTai: 2 }));
      t.intoHand();
      expect(t.c.state.rules).toMatchObject({ straightTai: 3, tripleChowTai: 2 });
      t.playOut();
      expect([t.c.state.auditStatus, t.c.state.auditFailures]).toEqual(['ok', []]);
    }));

  for (const [code, key] of [
    ['RH1', 'straightTai'],
    ['RH2', 'tripleChowTai'],
  ] as const) {
    it(`a table that deals under ${key} 4 but tells the player 0 fails the hand`, () =>
      scenario(() => {
        // The host plays with the pattern on; what reaches the phone says it is off.
        const t = table(code, withRules({ ...RULES, [key]: 4 }), (r) => ({ ...r, [key]: 0 }));
        t.intoHand();
        expect(t.c.state.rules?.[key]).toBe(0);
        t.playOut();
        expect(t.c.state.auditStatus).toBe('failed');
        // Every state the phone was shown carries the rules the host plays by, so none is in the replay.
        expect(t.c.state.auditFailures).toEqual(expect.arrayContaining(['The state this seat was shown at turn 0 is not in the replay', 'Replaying the action log does not reproduce the final state']));
      }));
  }
});

describe('a build from before 一條龍 and 三色同順', () => {
  /**
   * Its rule sets: it drops both keys, as `sanitizeRules` drops any key it does not know. A phone on this build told
   * the rules without them reads both as 0, and a state or a view with both at 0 hashes as one without them, so it
   * replays and hashes every hand as a phone on that build would.
   */
  const older = (r: RuleSet): RuleSet => {
    const out: Record<string, unknown> = { ...r };
    for (const key of Object.keys(LATER_RULES_OFF)) delete out[key];
    return out as unknown as RuleSet;
  };

  it('hosts a table that does not play them for a phone on this build, and the hand stays green', () =>
    scenario(() => {
      const t = table('RB1', RULES, (r) => r, (h) => {
        h.rules = older(h.rules);
      });
      t.intoHand();
      // The host's states, views and welcome carry neither key; the phone reads both as 0.
      expect(t.host.game!.rules).not.toHaveProperty('straightTai');
      expect(t.c.state.view!.rules).toEqual(older(RULES));
      expect(t.c.state.rules).toMatchObject({ straightTai: 0, tripleChowTai: 0 });
      t.playOut();
      expect([t.c.state.auditStatus, t.c.state.auditFailures]).toEqual(['ok', []]);
    }));

  it('is a phone that a host on this build keeps green at a table that does not play them', () =>
    scenario(() => {
      const t = table('RB2', RULES, older);
      t.intoHand();
      // The host plays with both keys at 0; the views it sends leave them out, as that build's own views do.
      expect(t.host.game!.rules).toMatchObject({ straightTai: 0, tripleChowTai: 0 });
      expect(t.c.state.view!.rules).toEqual(older(RULES));
      t.playOut();
      expect([t.c.state.auditStatus, t.c.state.auditFailures]).toEqual(['ok', []]);
    }));

  for (const [code, on] of [
    ['RB3', { straightTai: 3 }],
    ['RB4', { tripleChowTai: 2 }],
  ] as const) {
    it(`is a phone that fails every hand at a table that plays ${Object.keys(on)[0]}, which it cannot score`, () =>
      scenario(() => {
        const t = table(code, withRules({ ...RULES, ...on }), older);
        t.intoHand();
        expect(t.c.state.view!.rules).toMatchObject(on);
        t.playOut();
        expect(t.c.state.auditStatus).toBe('failed');
        expect(t.c.state.auditFailures).toEqual(expect.arrayContaining(['The state this seat was shown at turn 0 is not in the replay', 'The view of the table this seat was shown at turn 0 is not the replayed one']));
      }));
  }
});
