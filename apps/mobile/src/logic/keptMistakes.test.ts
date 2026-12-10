import { describe, expect, it } from 'vitest';
import { applyAction, chooseAction, matchSnapshot, newGame, nextHand, reviewHand, seatViewsAt, type GameState, type ReviewedMove, type TableView } from '@mjm/engine';
import { shiftDateKey } from './dates';
import { addFromReview, capped, due, keepable, KEPT_DAYS, KEPT_MAX, keptId, recordAnswer, retired, RIGHT_DAYS, validKept, type KeptCandidate, type KeptMistake, type KeptSource } from './keptMistakes';

const SEAT = 0;
const DAY = '2026-12-09';

/** Hands played by a Beginner in seat 0 against Club bots, on a pinned seed, with every graded move and its view. */
function reviewed(hands: number): Array<{ source: KeptSource; candidates: KeptCandidate[] }> {
  const out: Array<{ source: KeptSource; candidates: KeptCandidate[] }> = [];
  let match = 0;
  let start = newGame(`kept-app-${match}`);
  for (let h = 0; h < hands; h++) {
    let s: GameState = start;
    for (let step = 0; step < 600 && s.phase !== 'ended'; step++) {
      for (let seat = 0; seat < 4; seat++) {
        const a = chooseAction(s, seat, { skill: seat === SEAT ? 'beginner' : 'club', seed: `k${seat}` });
        if (!a) continue;
        s = applyAction(s, seat, a);
        break;
      }
    }
    const snap = matchSnapshot(start);
    const moves = reviewHand(snap, start.seed, start.rules, s.actionLog, SEAT).moves;
    const views = new Map(seatViewsAt(snap, start.seed, start.rules, s.actionLog, SEAT, moves.map((m) => m.n)).map((p) => [p.n, p.view]));
    out.push({ source: { matchId: `m-${match}`, hand: start.handNumber, seat: SEAT, keptOn: DAY }, candidates: moves.map((move) => ({ move, view: views.get(move.n)! })) });
    start = s.matchOver ? newGame(`kept-app-${++match}`) : nextHand(s);
  }
  return out;
}

const hands = reviewed(12);
const all = hands.flatMap((h) => h.candidates.map((c) => ({ ...c, source: h.source })));
const find = (pred: (m: ReviewedMove) => boolean) => {
  const c = all.find((x) => pred(x.move));
  if (!c) throw new Error('no such move in the pinned hands');
  return c;
};
const discardMistake = find((m) => m.phase === 'discard' && m.grade === 'mistake' && m.actual.type === 'discard');
const discardInaccuracy = find((m) => m.phase === 'discard' && m.grade === 'inaccuracy');
const claimMistake = find((m) => m.phase === 'claim' && (m.grade === 'mistake' || m.grade === 'blunder'));
// A blunder is rarer: one is made from a real discard-turn position, graded a blunder.
const blunder: KeptCandidate & { source: KeptSource } = all.find((x) => x.move.phase === 'discard' && x.move.grade === 'blunder') ?? { ...discardMistake, move: { ...discardMistake.move, n: discardMistake.move.n + 1000, grade: 'blunder' } };

/** An entry kept from a real position, with its own id and day. */
function entry(id: string, keptOn: string, rightOn: string[] = []): KeptMistake {
  const [k] = addFromReview([], { matchId: id, hand: 0, seat: SEAT, keptOn }, [discardMistake]);
  return { ...k, rightOn };
}

describe('kept mistakes: what is kept', () => {
  it('a discard mistake and a blunder are kept; an inaccuracy and a claim-phase move are not', () => {
    expect(keepable(discardMistake.move)).toBe(true);
    expect(keepable(blunder.move)).toBe(true);
    expect(keepable(discardInaccuracy.move)).toBe(false);
    expect(keepable(claimMistake.move)).toBe(false);
    const list = addFromReview([], discardMistake.source, [discardInaccuracy, claimMistake, discardMistake, blunder]);
    expect(list.map((k) => k.firstGrade)).toEqual(['mistake', 'blunder']);
    const k = list[0];
    expect(k).toEqual({
      v: 1,
      id: keptId(discardMistake.source.matchId, discardMistake.source.hand, discardMistake.move.n),
      keptOn: DAY,
      view: discardMistake.view,
      seat: SEAT,
      actual: discardMistake.move.actual,
      firstGrade: 'mistake',
      firstReasonKey: discardMistake.move.reasonKey,
      firstReasonParams: discardMistake.move.reasonParams,
      firstBest: discardMistake.move.best,
      rightOn: [],
    });
    expect(k.firstBest).not.toBeNull();
  });

  it('every keepable move of the pinned hands is kept once, and a second look at a hand adds nothing', () => {
    let list: readonly KeptMistake[] = [];
    for (const h of hands) list = addFromReview(list, h.source, h.candidates);
    const keepables = all.filter((c) => keepable(c.move)).length;
    expect(keepables).toBeGreaterThan(1);
    expect(list).toHaveLength(Math.min(keepables, KEPT_MAX));
    for (const h of hands) expect(addFromReview(list, h.source, h.candidates)).toBe(list);
    // Every kept view reads back as sound.
    expect(validKept(JSON.parse(JSON.stringify(list)), DAY)).toEqual(list);
  });

  it('reopening an old hand keeps its old day', () => {
    const first = addFromReview([], { ...discardMistake.source, keptOn: '2026-11-01' }, [discardMistake]);
    const again = addFromReview(first, { ...discardMistake.source, keptOn: DAY }, [discardMistake, blunder]);
    expect(again.find((k) => k.id === first[0].id)!.keptOn).toBe('2026-11-01');
    expect(again).toHaveLength(2);
  });

  it('a move joined to the view of another move is not kept', () => {
    // A view of another discard turn, where the tile thrown is not in the hand.
    const tile = (discardMistake.move.actual as { tile: number }).tile;
    const other = all.find((c) => c.move.phase === 'discard' && !c.view.players[SEAT].hand!.includes(tile))!;
    expect(addFromReview([], discardMistake.source, [{ move: discardMistake.move, view: other.view }])).toEqual([]);
  });

  it(`a ${KEPT_MAX + 1}st entry drops the oldest`, () => {
    let list: readonly KeptMistake[] = [];
    for (let i = 0; i < KEPT_MAX; i++) list = addFromReview(list, { matchId: `m-${i}`, hand: 0, seat: SEAT, keptOn: shiftDateKey(DAY, -KEPT_MAX + i) }, [discardMistake]);
    expect(list).toHaveLength(KEPT_MAX);
    const more = addFromReview(list, { matchId: 'm-new', hand: 0, seat: SEAT, keptOn: DAY }, [discardMistake]);
    expect(more).toHaveLength(KEPT_MAX);
    expect(more.map((k) => k.id)).toEqual([...list.slice(1).map((k) => k.id), keptId('m-new', 0, discardMistake.move.n)]);
    // The oldest goes by its day, wherever it sits in the list.
    const old = entry('m-old', '2026-01-01');
    expect(capped([...list, old]).map((k) => k.id)).toEqual(list.map((k) => k.id));
    // A hand older than every entry of a full list is dropped at once, and the same list comes back.
    expect(addFromReview(list, { matchId: 'm-older', hand: 0, seat: SEAT, keptOn: '2026-01-01' }, [discardMistake])).toBe(list);
  });
});

describe('kept mistakes: reading the list back', () => {
  const good = entry('m-1', DAY);

  it('drops other versions, damaged entries, broken views and repeats', () => {
    const broken = (view: unknown) => ({ ...good, id: 'm-b:0:1', view });
    const v = good.view;
    const raw = [
      good,
      { ...good, v: 2, id: 'm-v2:0:1' },
      { ...good, id: 'no-numbers' },
      { ...good, id: 'm-d:0:1', keptOn: 'yesterday' },
      { ...good, id: 'm-g:0:1', firstGrade: 'inaccuracy' },
      { ...good, id: 'm-a:0:1', actual: { type: 'pong' } },
      { ...good, id: 'm-r:0:1', rightOn: [1] },
      broken(null),
      broken({ ...v, players: v.players.slice(0, 3) }),
      broken({ ...v, players: v.players.map((p, i) => (i === SEAT ? { ...p, hand: undefined } : p)) }),
      broken({ ...v, players: v.players.map((p, i) => (i === SEAT ? p : { ...p, hand: [1, 2, 3] })) }),
      broken({ ...v, phase: 'claim' }),
      // A move the rebuilt table does not allow (a tile not in the hand).
      { ...good, id: 'm-t:0:1', actual: { type: 'discard', tile: [...Array(144).keys()].find((t) => !v.players[SEAT].hand!.includes(t))! } },
      good,
      'junk',
    ];
    expect(validKept(raw, DAY)).toEqual([good]);
    expect(validKept({ not: 'a list' }, DAY)).toEqual([]);
    expect(validKept(null, DAY)).toEqual([]);
  });

  it('drops an entry whose view is damaged anywhere inside', () => {
    const v = good.view;
    const others = (change: (p: TableView['players'][number]) => object) => v.players.map((p, i) => (i === SEAT ? p : change(p)));
    const own = (change: (p: TableView['players'][number]) => object) => v.players.map((p, i) => (i === SEAT ? change(p) : p));
    /** A change to one other seat only, so the view stays sound but for the change. */
    const one = (change: (p: TableView['players'][number]) => object) => v.players.map((p, i) => (i === (SEAT + 1) % 4 ? change(p) : p));
    const hand = v.players[SEAT].hand!;
    // Ids that sit nowhere in the view: a tile of play, three of one kind, and a flower.
    const shown = new Set([...hand, ...v.players.flatMap((p) => [...p.melds.flatMap((m) => m.tiles), ...p.discards, ...p.flowers])]);
    const notShown = [...Array(136).keys()].find((t) => !shown.has(t))!;
    const flowerNotShown = [136, 137, 138, 139, 140, 141, 142, 143].find((t) => !shown.has(t))!;
    const kind = [...Array(34).keys()].find((k) => [0, 1, 2].every((i) => !shown.has(k * 4 + i)))!;
    const tripleNotShown = [kind * 4, kind * 4 + 1, kind * 4 + 2];
    expect(flowerNotShown).toBeDefined();
    const damaged: Array<[string, unknown]> = [
      ['own sets not sets', { ...v, players: own((p) => ({ ...p, melds: [{ junk: 1 }] })) }],
      ["another seat's sets with a null", { ...v, players: others((p) => ({ ...p, melds: [null] })) }],
      ["another seat's discards not tiles", { ...v, players: others((p) => ({ ...p, discards: ['x', null] })) }],
      ['rules empty', { ...v, rules: {} }],
      ['rules all junk', { ...v, rules: Object.fromEntries(Object.keys(v.rules).map((key) => [key, 'zz'])) }],
      ['rules out of range', { ...v, rules: { ...v.rules, basePoints: -5 } }],
      ['wall count below 0', { ...v, tilesRemaining: -5 }],
      ['wall count too big', { ...v, tilesRemaining: 1e9 }],
      ['own tile twice', { ...v, players: own((p) => ({ ...p, hand: [hand[0], ...hand.slice(0, -1)] })) }],
      ['scores missing', { ...v, scores: undefined }],
      ['round wind a word', { ...v, prevailingWind: 'east' }],
      ['dealer seat 9', { ...v, dealerSeat: 9 }],
      ["another seat's hand count 99", { ...v, players: others((p) => ({ ...p, handCount: 99 })) }],
      ['a wall smuggled in', { ...v, wall: [...Array(144).keys()] }],
      ['a log smuggled in', { ...v, actionLog: [{ n: 0, seat: 0, action: { type: 'draw' } }] }],
      // One tile id in two places, or a flower where only tiles of play go.
      ["own tile also in another seat's discards", { ...v, players: others((p) => ({ ...p, discards: [...p.discards, hand[0]] })) }],
      ["one id three times in another seat's discards", { ...v, players: one((p) => ({ ...p, discards: [...p.discards, notShown, notShown, notShown] })) }],
      ['a flower id in a discard pile', { ...v, players: one((p) => ({ ...p, discards: [...p.discards, flowerNotShown] })) }],
      ['a flower id in a set', { ...v, players: one((p) => ({ ...p, melds: [...p.melds, { type: 'pong', tiles: [flowerNotShown, ...tripleNotShown.slice(1)], concealed: false }] })) }],
      ['a tile of play in a flower row', { ...v, players: one((p) => ({ ...p, flowers: [...p.flowers, notShown] })) }],
      ['a flower in the own hand', { ...v, players: own((p) => ({ ...p, hand: [...p.hand!.slice(0, -1), flowerNotShown] })) }],
      ['the last drawn tile not in the hand', { ...v, lastDrawn: notShown }],
      // The fields copied from the table: each of its type, and no key a view never holds.
      ['last discard not a tile', { ...v, lastDiscard: { tile: 'x', seat: 1 } }],
      ['last discard null', { ...v, lastDiscard: null }],
      ['last tile drawn a word', { ...v, lastTileDrawn: 'x' }],
      ['last tile drawn missing', { ...v, lastTileDrawn: undefined }],
      ['draw source unknown', { ...v, drawSource: 'zz' }],
      ['dealer discards below 0', { ...v, dealerDiscards: -1 }],
      ['turn counter a word', { ...v, turnCounter: 'x' }],
      ['any claim a word', { ...v, anyClaimThisHand: 'x' }],
      ['hand number a word', { ...v, handNumber: 'x' }],
      ['match over a word', { ...v, matchOver: 'x' }],
      ['an extra key', { ...v, extra: 1 }],
      ["an extra key on a seat", { ...v, players: others((p) => ({ ...p, extra: 1 })) }],
      ["a set's claimed tile not in the set", { ...v, players: own((p) => ({ ...p, melds: [{ type: 'pong', tiles: tripleNotShown, concealed: false, claimed: 'zz' }] })) }],
    ];
    for (const [why, view] of damaged) expect(validKept([{ ...good, view }], DAY), why).toEqual([]);
    expect(validKept([good], DAY)).toEqual([good]);
    // The coach's move then, which the drill names to the player: of a kept kind, of its own shape, and legal there.
    const notInHand = [...Array(136).keys()].find((t) => !hand.includes(t))!;
    const badBest: Array<[string, unknown]> = [
      ['a discard with no tile', { type: 'discard' }],
      ['a move of no known kind', { type: 'zz' }],
      ['a pass', { type: 'pass' }],
      ['a word', 'discard'],
      ['a discard of a tile not in the hand', { type: 'discard', tile: notInHand }],
    ];
    for (const [why, firstBest] of badBest) expect(validKept([{ ...good, firstBest }], DAY), why).toEqual([]);
    expect(validKept([{ ...good, firstBest: null }], DAY)).toHaveLength(1);
    // The same changes made soundly are kept: a fresh tile in a discard pile, a fresh flower in a flower row.
    const sound = [
      { ...v, players: one((p) => ({ ...p, discards: [...p.discards, notShown] })) },
      { ...v, players: one((p) => ({ ...p, flowers: [...p.flowers, flowerNotShown] })) },
    ];
    for (const view of sound) expect(validKept([{ ...good, view }], DAY)).toHaveLength(1);
  });

  it('drops impossible and far-future days', () => {
    const tomorrow = shiftDateKey(DAY, 1);
    const raw = [
      { ...good, id: 'm-x1:0:1', keptOn: '2026-13-45' },
      { ...good, id: 'm-x2:0:1', keptOn: '9999-12-31' },
      { ...good, id: 'm-x3:0:1', keptOn: shiftDateKey(DAY, 2) },
      { ...good, id: 'm-x4:0:1', rightOn: ['2030-01-01'] },
      { ...good, id: 'm-x5:0:1', rightOn: ['2026-02-30'] },
      // A day ahead is allowed: the phone may have moved across time zones.
      { ...good, id: 'm-ok:0:1', keptOn: tomorrow, rightOn: [tomorrow] },
    ];
    expect(validKept(raw, DAY).map((k) => k.id)).toEqual(['m-ok:0:1']);
  });

  it(`drops entries more than ${KEPT_DAYS} days old, and retired ones`, () => {
    const edge = entry('m-edge', shiftDateKey(DAY, -KEPT_DAYS));
    const old = entry('m-old', shiftDateKey(DAY, -KEPT_DAYS - 1));
    const done = entry('m-done', DAY, ['2026-12-01', '2026-12-02']);
    expect(validKept([edge, old, done], DAY).map((k) => k.id)).toEqual([edge.id]);
  });

  it(`keeps at most ${KEPT_MAX}, the oldest dropped`, () => {
    const raw = Array.from({ length: KEPT_MAX + 3 }, (_, i) => entry(`m-${i}`, shiftDateKey(DAY, -i)));
    const read = validKept(raw, DAY);
    expect(read).toHaveLength(KEPT_MAX);
    expect(read.map((k) => k.id)).toEqual(raw.slice(0, KEPT_MAX).map((k) => k.id));
  });
});

describe('kept mistakes: asking again', () => {
  const a = entry('m-a', '2026-12-01');
  const b = entry('m-b', '2026-12-02');

  it(`two right answers on the same day do not retire an entry; on ${RIGHT_DAYS} different days they do`, () => {
    let list: readonly KeptMistake[] = [a, b];
    const once = recordAnswer(list, a.id, true, DAY);
    expect(once.retired).toBe(false);
    list = once.list;
    expect(list.find((k) => k.id === a.id)!.rightOn).toEqual([DAY]);
    const twice = recordAnswer(list, a.id, true, DAY);
    expect(twice).toEqual({ list, retired: false });
    expect(twice.list).toBe(list);
    const next = recordAnswer(list, a.id, true, shiftDateKey(DAY, 1));
    expect(next.retired).toBe(true);
    expect(next.list.map((k) => k.id)).toEqual([b.id]);
    expect(retired({ rightOn: [DAY, shiftDateKey(DAY, 3)] })).toBe(true);
  });

  it('a wrong answer, or an id not on the list, changes nothing', () => {
    const list = [a, b];
    expect(recordAnswer(list, a.id, false, DAY).list).toBe(list);
    expect(recordAnswer(list, 'm-x:0:1', true, DAY).list).toBe(list);
  });

  it('an entry answered right today is not due today; it is due tomorrow', () => {
    const { list } = recordAnswer([a, b], a.id, true, DAY);
    expect(due(list, DAY).map((k) => k.id)).toEqual([b.id]);
    expect(due(list, shiftDateKey(DAY, 1)).map((k) => k.id)).toEqual([a.id, b.id]);
  });

  it('nothing changes the list it is given', () => {
    const list = Object.freeze([Object.freeze({ ...a, rightOn: Object.freeze([]) as unknown as string[] }), b]) as readonly KeptMistake[];
    const before = JSON.stringify(list);
    recordAnswer(list, a.id, true, DAY);
    addFromReview(list, { matchId: 'm-z', hand: 0, seat: SEAT, keptOn: DAY }, [discardMistake]);
    capped(list, 1);
    due(list, DAY);
    expect(JSON.stringify(list)).toBe(before);
  });

  it('a kept view is the seat’s own, at its discard turn', () => {
    const v: TableView = a.view;
    expect(v.viewerSeat).toBe(SEAT);
    expect(v.phase).toBe('discard');
    expect(v.players.filter((p, i) => i !== SEAT).every((p) => p.hand === undefined)).toBe(true);
  });
});
