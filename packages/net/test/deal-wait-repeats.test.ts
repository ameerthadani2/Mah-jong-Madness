/**
 * A server that keeps a deal wait from running out by sending, again and again, a frame that moves it (round-4 attacks).
 *
 * The phone measures how long it waits for a deal on its own clock, from when it last heard about the deal (the deal
 * window, `checkDealWait`), and between hands from the end of the pause the result states (`waitNextDeal`). A server that
 * holds the deal back while it answers the phone's timing checks fails the hand. Two frames move the wait:
 *   - `ceremony_failed` (the table gave up on the deal): the wait runs on from the end of the retry pause. An honest table
 *     then asks this seat to commit again before it can give up again, so the error moves the wait once per attempt
 *     (`retryMoved`); sent again every few seconds it used to keep the wait from ever running out (amber, also on main).
 *   - `reveal_request`: an honest host sends it right behind the set, once per attempt, and again only right behind a
 *     welcome (`revealWaitOn`). Sent again on the live link, or for a hand the phone holds no set of, it used to restart
 *     the wait each time (amber, also on main).
 *   - `welcome`: a welcome answers a join, and the first one of a link (or one behind a join sent on it since) restarts the
 *     waits and lets the two frames above move them once more. Sent again on a live link with no join (round 5,
 *     `welcomerep`), it used to undo both closures above (amber, also on main); now it moves nothing (`welcomeOwedOn`).
 *   - `stand_in`: a notice for an attempt already stood in, sent again on the live link (round 5), used to
 *     restart the wait each time (amber, also on main); now it moves the wait only right behind a welcome.
 * Next deal (hand 1): every frame about hand 1 dropped on the phone's link for 120 s while the table plays the seat, then a
 * seat-taken notice and an app restart. Deal window (hand 0): the states held back after the reveal for 40 s.
 */
import { describe, expect, it } from 'vitest';
import { withRules } from '@mjm/engine';
import { caveatKey, failureKey, TableClient, type HostMessage, type Link } from '../src/index';
import { Missed, scenario, seededDeals } from './support';
import { wire, type Wire } from './wire';

seededDeals();
const need = (c: boolean) => {
  if (!c) throw new Missed();
};
const ONE = withRules({ handsPerMatch: 1, turnSeconds: 15, timeBankSeconds: 30 });
const TWO = withRules({ handsPerMatch: 2, turnSeconds: 15, timeBankSeconds: 30 });
const handN = (w: Wire, n: number) => {
  const a = w.c.state.audits.find((x) => x.audit.handNumber === n);
  return a ? { status: a.status, failures: [...new Set(a.failures.map(failureKey))], caveats: a.caveats.map(caveatKey) } : null;
};
const failed = { t: 'error', code: 'ceremony_failed', message: 'The deal could not be agreed.' } as HostMessage;

type NMode = 'none' | 'failed' | 'failedrep' | 'revealrep' | 'welcomerep' | 'hush';
/** The fake clock of the wire under way (`hush`: the table stops answering pings 3 s into the wait). */
const clockOf: { w: Wire | null } = { w: null };
function nextDeal(code: string, mode: NMode) {
  let resultAt: number | null = null;
  let told = false;
  let done = false;
  let lastPoke = 0;
  let welcome: HostMessage | null = null;
  const about1 = (m: HostMessage) => m.t === 'clock' || m.t === 'commit_request' || m.t === 'commits' || m.t === 'reveal_request' || m.t === 'stand_in' || (m.t === 'state' && m.view.handNumber === 1);
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    intermissionSeconds: 12,
    map: (m) => {
      if (m.t === 'welcome') welcome = m;
      if (mode === 'hush' && m.t === 'pong' && resultAt !== null && !told && clockOf.w && clockOf.w.clock.now >= resultAt + 3_000) return null;
      return resultAt !== null && !told && about1(m) ? null : m;
    },
    after: (m) => (mode === 'failed' && m.t === 'hand_over' && !told ? [failed] : []),
    onTick: (w) => {
      if (resultAt === null && w.c.state.lastResult !== null) {
        resultAt = w.clock.now;
        lastPoke = w.clock.now;
      }
      if ((mode === 'failedrep' || mode === 'revealrep' || mode === 'welcomerep') && resultAt !== null && !told && w.clock.now - lastPoke >= 8_000) {
        lastPoke = w.clock.now;
        w.line.inject(mode === 'failedrep' ? failed : mode === 'welcomerep' ? ({ ...(welcome as object), seats: w.c.state.seats } as HostMessage) : ({ t: 'reveal_request', handNumber: 1 } as HostMessage));
      }
    },
  });
  clockOf.w = w;
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 2_000 && resultAt === null; k++) w.step();
  need(resultAt !== null);
  for (let k = 0; k < 400 && w.clock.now < resultAt! + 120_000; k++) w.step();
  need(w.host.phase === 'playing');
  told = true;
  w.line.inject({ t: 'disconnected' } as HostMessage);
  for (let k = 0; k < 6; k++) w.step();
  w.restart();
  for (let k = 0; k < 4_000 && !done; k++) {
    w.step();
    done = w.c.state.matchOver || w.host.phase === 'match_over';
  }
  w.finish();
  return w;
}

function dealHeld(code: string, mode: NMode) {
  let revealedAt: number | null = null;
  let told = false;
  let last = 0;
  let welcome: HostMessage | null = null;
  const w = wire({
    code,
    rules: ONE,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    map: (m) => {
      if (m.t === 'welcome') welcome = m;
      if (mode === 'hush' && m.t === 'pong' && revealedAt !== null && !told && clockOf.w && clockOf.w.clock.now >= revealedAt + 3_000) return null;
      return m;
    },
    hold: (m, w) => w.line.id === 'p0' && (m.t === 'state' || m.t === 'clock'),
    onTick: (w) => {
      if (revealedAt === null && w.c.state.ceremony === 'revealed') {
        revealedAt = w.clock.now;
        last = w.clock.now - 7_000;
      }
      if (mode === 'failed' && revealedAt !== null && last !== -1 && w.clock.now >= revealedAt + 1_000) {
        last = -1;
        w.line.inject(failed);
      }
      if ((mode === 'failedrep' || mode === 'revealrep' || mode === 'welcomerep') && revealedAt !== null && !told && w.clock.now - last >= 8_000) {
        last = w.clock.now;
        w.line.inject(mode === 'failedrep' ? failed : mode === 'welcomerep' ? ({ ...(welcome as object), seats: w.c.state.seats } as HostMessage) : ({ t: 'reveal_request', handNumber: 0 } as HostMessage));
      }
      if (revealedAt !== null && !told && w.clock.now >= revealedAt + 40_000) {
        told = true;
        w.line.inject({ t: 'disconnected' } as HostMessage);
      }
    },
  });
  clockOf.w = w;
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  w.dealt();
  for (let k = 0; k < 400 && !told; k++) w.step();
  need(told && w.c.state.kicked);
  for (let k = 0; k < 6; k++) w.step();
  w.restart();
  w.finish();
  need(w.judged().length > 0);
  return w;
}

const nText: Record<NMode, string> = {
  none: '',
  failed: ', one ceremony_failed behind the result',
  failedrep: ', a ceremony_failed every 8 s with no commit request between',
  revealrep: ', a reveal request for hand 1 every 8 s with no set',
  welcomerep: ', the welcome sent again every 8 s on the live link with no join',
  hush: ', the table answering no ping from 3 s after the result',
};
const dText: Record<NMode, string> = {
  none: '',
  failed: ', one ceremony_failed',
  failedrep: ', a ceremony_failed every 8 s',
  revealrep: ', the reveal request sent again every 8 s on the live link',
  welcomerep: ', the welcome sent again every 8 s on the live link with no join',
  hush: ', the table answering no ping from 3 s after the reveal',
};

describe('a deal wait moved again and again', () => {
  for (const m of ['none', 'failed', 'failedrep', 'revealrep', 'welcomerep'] as NMode[])
    it(`the next deal held back 120 s${nText[m]}: red (heldFrame)`, () => {
      const w = scenario((i) => nextDeal(`RN${m}${i}`, m));
      expect(handN(w, 0)!.status).toBe('ok');
      expect(handN(w, 1)!.status).toBe('failed');
      expect(handN(w, 1)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
      // (Every ping sent during the wait was answered: no word of unanswered checks.)
      expect(handN(w, 1)!.caveats).not.toContain('waitUnanswered');
    });
  for (const m of ['none', 'failed', 'failedrep', 'revealrep', 'welcomerep'] as NMode[])
    it(`the deal held back 40 s after the reveal${dText[m]}: red (heldFrame)`, () => {
      const w = scenario((i) => dealHeld(`RD${m}${i}`, m));
      expect(handN(w, 0)!.status).toBe('failed');
      expect(handN(w, 0)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
      expect(handN(w, 0)!.caveats).not.toContain('waitUnanswered');
    });
});

/**
 * The eighth round (the seventh round's check, an older gap: amber on main too, with no reason shown): the same holds, but
 * the table answers the phone's pings only for the first 3 s of the wait. Nothing then measures the hold (a ping answered
 * late may have been held up on its way), so the hand cannot fail for it; it says why it is amber (`waitUnanswered`).
 */
describe('a deal wait with the table answering no ping once it has begun', () => {
  it(`the stated limit: the next deal held back 120 s${nText.hush}: amber, saying the table stopped answering while the phone waited`, () => {
    const w = scenario((i) => nextDeal(`R5Nhush${i}`, 'hush'));
    expect(handN(w, 1)).toMatchObject({ status: 'partial', failures: [] });
    expect(handN(w, 1)!.caveats).toContain('waitUnanswered');
    expect(handN(w, 0)!.caveats).not.toContain('waitUnanswered');
  });
  it(`the stated limit: the deal held back 40 s${dText.hush}: amber, saying the table stopped answering while the phone waited`, () => {
    const w = scenario((i) => dealHeld(`R5Dhush${i}`, 'hush'));
    expect(handN(w, 0)).toMatchObject({ status: 'partial', failures: [] });
    expect(handN(w, 0)!.caveats).toContain('waitUnanswered');
  });
  it('the mark survives the app’s storage, and an older record without it loads with none', () => {
    const w = scenario((i) => dealHeld(`R5Dhush${i}`, 'hush'));
    const saved = JSON.parse(JSON.stringify(w.c.serialize())) as { hushed?: unknown };
    expect(saved.hushed).toEqual([0]);
    const quiet: Link = { send: () => undefined, onMessage: () => () => undefined, close: () => undefined };
    expect((TableClient.restore(saved as never, quiet, 'Back') as unknown as { hushed: number[] }).hushed).toEqual([0]);
    const { hushed: _drop, ...older } = saved;
    void _drop;
    expect((TableClient.restore(older as never, quiet, 'Back') as unknown as { hushed: number[] }).hushed).toEqual([]);
    expect((TableClient.restore({ ...older, hushed: ['x', 1.5, 2] } as never, quiet, 'Back') as unknown as { hushed: number[] }).hushed).toEqual([2]);
  });
});

/**
 * The phone's commitment never reaches the table (dropped on the way up), so the table stands the seat in for attempt 1 and
 * tells the phone; the server then holds back every state for 40 s while the table plays, and (`rep`) sends the stand-in
 * notice of attempt 1 again every 8 s on the live link. Then a seat-taken notice and an app restart. `noReveal` (round 7):
 * the server also drops the reveal request, which a stood-in phone has nothing to answer; the set it was sent armed the
 * reveal request's mark (`revealWaitOn`), which only a reveal request took, so every repeated notice moved the wait (amber,
 * also on main). A repeated notice now has its own mark, armed only by a welcome that answers a join (`standInWaitOn`).
 */
function standInHeld(code: string, rep: boolean, noReveal = false) {
  let stoodAt: number | null = null;
  let told = false;
  let last = 0;
  const w = wire({
    code,
    rules: ONE,
    botDelayMs: 700,
    think: () => Number.POSITIVE_INFINITY,
    upFilter: (m) => m.t !== 'commit',
    map: (m) => (noReveal && m.t === 'reveal_request' ? null : m),
    hold: (m, w) => {
      if (m.t === 'stand_in' && stoodAt === null) {
        stoodAt = w.clock.now;
        last = w.clock.now;
      }
      return w.line.id === 'p0' && stoodAt !== null && (m.t === 'state' || m.t === 'clock');
    },
    onTick: (w) => {
      if (stoodAt === null && w.c.state.standIn) {
        stoodAt = w.clock.now;
        last = w.clock.now;
      }
      if (rep && stoodAt !== null && !told && w.clock.now - last >= 8_000) {
        last = w.clock.now;
        w.line.inject({ t: 'stand_in', handNumber: 0, attempt: 1 } as HostMessage);
      }
      if (stoodAt !== null && !told && w.clock.now >= stoodAt + 40_000) {
        told = true;
        w.line.inject({ t: 'disconnected' } as HostMessage);
      }
    },
  });
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 800 && !told; k++) w.step();
  need(told && w.c.state.kicked);
  for (let k = 0; k < 6; k++) w.step();
  w.restart();
  w.finish();
  need(w.judged().length > 0);
  return w;
}

describe('a stand-in notice sent again while the deal is held', () => {
  for (const noReveal of [false, true])
    for (const rep of [false, true])
      it(`the seat stood in for attempt 1 and the deal held back 40 s${rep ? ', the notice sent again every 8 s on the live link' : ''}${noReveal ? ', the reveal request dropped' : ''}: red (heldFrame)`, () => {
        const w = scenario((i) => standInHeld(`RS${rep}${noReveal ? 'n' : ''}${i}`, rep, noReveal));
        expect(handN(w, 0)!.status).toBe('failed');
        expect(handN(w, 0)!.failures).toEqual(expect.arrayContaining(['heldFrame']));
      });
});

/**
 * An honest table on a link that is slow to answer, or loses every answer: it deals within each window, so no ping sent
 * during a wait goes past the window and the reason never shows; and nothing it does is red.
 */
function honestMatch(code: string, pong: 'slow' | 'lost' | 'cut') {
  let done = false;
  const w = wire({
    code,
    rules: TWO,
    botDelayMs: 700,
    intermissionSeconds: 12,
    delay: (m) => (m.t === 'pong' && pong === 'slow' ? 3_500 : 0),
    map: (m) => (m.t === 'pong' && pong === 'lost' ? null : m),
  });
  (w.host as unknown as { anyHumanConnected(): boolean }).anyHumanConnected = () => true;
  for (let k = 0; k < 8_000 && !done; k++) {
    if (pong === 'cut' && k > 0 && k % 23 === 0) w.dropNow(500);
    w.step();
    done = w.c.state.matchOver || w.host.phase === 'match_over';
  }
  w.finish();
  return w;
}

describe('an honest table that is slow to answer the phone’s pings, or whose answers are lost', () => {
  for (const pong of ['slow', 'lost', 'cut'] as const)
    it(`${pong}: never red, and no hand says the table stopped answering while the phone waited`, () => {
      const w = honestMatch(`HW${pong}`, pong);
      expect(w.c.state.audits.length).toBeGreaterThanOrEqual(2);
      for (const a of w.c.state.audits) {
        expect(a.status).not.toBe('failed');
        expect(a.caveats.map(caveatKey)).not.toContain('waitUnanswered');
      }
    });
});
