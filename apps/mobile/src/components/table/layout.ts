/**
 * Table geometry, as pure functions of the usable window size, so the layout rules are testable and the
 * components only draw. Every number here was checked against the five reference viewports in
 * e2e/screens.cjs (390×844, 844×390, 667×375, 360×740, 1024×768).
 */
import { tileDims, type TileSize } from '../tileDims';

export interface TableLayout {
  portrait: boolean;
  tablet: boolean;
  /** Short landscape phones (under 420 px tall): every vertical pixel counts. */
  compact: boolean;
  /**
   * Where the coach goes (see coachBarLines): portrait pins its bar under the felt, over the felt's wooden rail, above
   * the claim strip; a landscape phone gives it a bar above my hand; tablets and tall landscape screens show it in full
   * under the right seat. Never in a share of the felt, which the ponds and the claim buttons can take whole on a small
   * phone.
   */
  coach: 'pinned' | 'rail' | 'side';
  /** The "X discarded Y" pill sits in the HUD on short screens instead of under the compass. */
  statusInHud: boolean;
  /**
   * Claim and discard buttons: in landscape, in the centre column just above my pond (tablets and tall
   * landscape: floating over the empty felt above it; short landscape: a row of their own under the compass
   * and my pond), so they never cover my pond or a side opponent's; in portrait, a strip of their own between
   * the felt and my hand, so they never cover the coach or a pond.
   */
  actions: 'center' | 'strip';
  sideWidth: number;
  /**
   * How far the coach's side panel (coach 'side') reaches into the centre column, beside the side column it sits in: on a
   * screen whose centre has room to spare, up to COACH_PANEL_MAX wide in all. At the side column's 214 px its lines broke
   * every dozen characters (補 / 到胡牌, the showcase review of 20 November). The claim buttons keep clear of the strip it
   * takes (Felt.tsx), and the wall ring is narrower than the centre it leaves, so the panel never covers either.
   */
  coachReach: number;
  plate: number;
  pool: TileSize;
  rail: number;
  centerW: number;
  centerPerRow: number;
  /** My pond's tiles per row on short landscape, where it shares the middle with the compass. */
  myPerRow: number;
  sidePerRow: number;
  /** Live wall drawn around the compass (only where there is room). */
  showWall: boolean;
  wallSize: number;
  compassSize: number;
}

/** The widest the coach's side panel grows to, and the least width of the centre column it leaves for the claim buttons. */
export const COACH_PANEL_MAX = 300;
export const CENTRE_KEEP = 520;

export function tableLayout(width: number, height: number): TableLayout {
  const portrait = height > width;
  const tablet = Math.min(width, height) >= 680;
  const compact = height < 420;
  const sideWidth = portrait ? Math.max(84, Math.min(110, Math.floor(width * 0.24))) : width >= 1000 ? 214 : width >= 760 ? 150 : 128;
  const plate = tablet ? 50 : portrait ? 34 : 32;
  const pool: TileSize = tablet ? 'sm' : 'xs';
  const poolW = tileDims(pool).w + 2;
  const rail = tablet ? 15 : 11;
  const feltInnerW = width - 16 - (rail + 3) * 2;
  const centerW = feltInnerW - sideWidth * 2 - 16;
  const centerPerRow = Math.max(5, Math.min(portrait ? 8 : 12, Math.floor(centerW / poolW)));
  const myPerRow = Math.max(5, Math.min(12, Math.floor((centerW - (compact ? 62 : 74) - 14) / poolW)));
  const sidePerRow = Math.max(3, Math.min(7, Math.floor((sideWidth - 4) / poolW)));
  const showWall = tablet || portrait;
  const wallSize = tablet ? Math.min(centerW - 24, 300) : Math.max(120, Math.min(centerW - 4, 220));
  const compassSize = tablet ? 96 : portrait ? Math.min(66, Math.round(wallSize * 0.42)) : compact ? 62 : 74;
  const coach = portrait ? 'pinned' : height < 520 ? 'rail' : 'side';
  const spare = Math.min(COACH_PANEL_MAX - sideWidth, Math.floor((centerW - CENTRE_KEEP) / 2));
  // A reach of a few pixels changes no line: only one worth a few characters is taken.
  const coachReach = coach === 'side' && spare >= 24 ? spare : 0;
  return {
    portrait,
    tablet,
    compact,
    coach,
    statusInHud: !portrait && !tablet && compact,
    actions: portrait ? 'strip' : 'center',
    sideWidth,
    coachReach,
    plate,
    pool,
    rail,
    centerW,
    centerPerRow,
    myPerRow,
    sidePerRow,
    showWall,
    wallSize,
    compassSize,
  };
}

/** Height of the portrait action strip (claim buttons are 50 pt plus their shelf). */
export const ACTION_STRIP_H = 60;
/** The portrait action strip's padding, left and right: its buttons have its width less twice this. */
export const ACTION_STRIP_PAD = 12;

/** Height the claim/discard buttons take when docked over the bottom of the centre column in landscape (50 pt buttons, 2 pt inset, 2 pt of air above). */
export const ACTION_DOCK_H = 54;
/** The 'tap a tile' pill the dock shows on my discard turn before a tile is selected. */
export const TAP_HINT_DOCK_H = 34;

/** What the action dock over the centre column shows: nothing, the tap hint pill, or claim/discard buttons. */
export type ActionDock = 'none' | 'hint' | 'buttons';

/** The lines the coach bar shows (CoachPanel.tsx CoachBar): a status line, and lines of advice. */
export interface CoachBarLines {
  status: number;
  advice: number;
}

/**
 * The coach bar's lines where it is placed. Pinned in portrait: the status over two lines of advice on a tall phone or a
 * tablet, two lines of advice alone below that (`statusLine`: portraitCoachStatus). On a landscape phone's rail, the
 * advice alone: one line in a row of its own above the hand at Normal tiles (where every pixel of the felt counts), two
 * beside my plate where Large and Extra-large tiles give the plate a row of its own (`besidePlate`). Whatever does not
 * fit ends in an ellipsis, and the bar opens the coach's sheet, which holds everything.
 */
export function coachBarLines(place: 'pinned' | 'rail', besidePlate = false, statusLine = true): CoachBarLines {
  if (place === 'pinned') return { status: statusLine ? 1 : 0, advice: 2 };
  return { status: 0, advice: besidePlate ? 2 : 1 };
}

/** Portrait: the pinned bar shows the status line too on a window at least this tall (a 390×844 phone, a tablet). */
export const PORTRAIT_COACH_STATUS_MIN_H = 800;

/** Whether the pinned portrait bar shows the status line over its advice (the felt of a shorter phone needs the room). */
export function portraitCoachStatus(height: number): boolean {
  return height >= PORTRAIT_COACH_STATUS_MIN_H;
}

/**
 * How far a coach bar under the felt is drawn up over the felt's wooden rail (the frame keeps 18 px under the felt; the
 * bar stops 2 px short of it): the landscape bar at Normal tiles and the portrait bar.
 */
export const COACH_OVER_RAIL = 16;

/**
 * The pinned coach bar's height as drawn in portrait (CoachPanel.tsx CoachBar `face`): 9 px of border and padding, then
 * the status line (17 px) over two lines of advice (15 px each), or the two lines of advice alone, grown with the OS text
 * size, and never under 44 px, so the bar is its own press on the web too and covers nothing around it.
 */
export function pinnedCoachFace(statusLine: boolean, osScale = 1): number {
  const text = (statusLine ? 17 + 2 * 15 : 2 * 15) * Math.max(1, Number.isFinite(osScale) ? osScale : 1);
  return Math.max(MIN_TOUCH, Math.ceil(9 + text));
}

/** The buttons' row on short landscape: exactly the 50 pt buttons (every pixel of that column counts). */
export const COMPACT_DOCK_H = 50;

/**
 * Short landscape: a centre column narrower than this (252 px on a 568 px phone) draws even two claim buttons small. At
 * full size Pass and a 吃 with its two tiles take about 255 px, 285 at the largest text (324 px on a 640 px phone).
 */
export const COMPACT_NARROW_DOCK = 300;

/** A claim button's ink outline, each side (ActionBar.tsx). */
export const CLAIM_BORDER = 3;
/** The gap between the buttons of a 吃 row drawn to fit (fitChiChoices). */
export const CHI_FIT_GAP = 4;
/** A 吃 option's tiles, drawn to fit or not: a small claim button's (a pond's are 20 px). */
export const CHI_FIT_TILE = 16;

export interface ChiFit {
  /** Each button's padding, left and right, inside its outline. */
  pad: number;
  /** Between the buttons. */
  gap: number;
  /** How wide the row is drawn: ‹ and Pass at MIN_TOUCH, and the options. */
  width: number;
  /** Whether that is no wider than the dock. */
  fits: boolean;
}

/**
 * A phone's claim row with several 吃 options opened from its 吃 button (ActionBar.tsx): ‹ (back to the other claims),
 * Pass and `n` options of two tiles each, in one row that does not wrap, `width` px wide: the short landscape dock (240 px
 * on a 568 px phone, at every tile size: the side seats' columns set it), or the portrait strip (296 px on a 320 px
 * phone). Drawn as usual (small buttons, even with Pass's English gloss gone), ‹, Pass and three options took 301 px at
 * 568x320, and the dock scrolled sideways; in English at 320x568 they took 327 px, and ‹ was cut at the screen's edge.
 * Drawn to fit, ‹ and Pass are a MIN_TOUCH-wide press each and the options share what is left, each at least MIN_TOUCH
 * wide, their tiles CHI_FIT_TILE: the padding is the only thing that gives, from 4 px down to 2. That is the least: at
 * 2 px an option is 43 px, so it is a MIN_TOUCH press whatever its tiles, and smaller tiles would gain nothing. Five
 * buttons of 44 px and their gaps take 236 px; a narrower row says it does not fit (and the dock scrolls).
 */
export function fitChiChoices(width: number, n: number): ChiFit {
  const gap = CHI_FIT_GAP;
  const fixed = 2 * MIN_TOUCH + gap * Math.max(0, n + 1);
  const at = (pad: number): ChiFit => {
    const w = fixed + n * Math.max(MIN_TOUCH, 2 * CLAIM_BORDER + 2 * pad + 2 * CHI_FIT_TILE + 1);
    return { pad, gap, width: w, fits: w <= width };
  };
  for (let pad = 4; pad > 2; pad--) {
    const fit = at(pad);
    if (fit.fits) return fit;
  }
  return at(2);
}

/** Height the landscape action dock takes: claim/discard buttons (larger on tablets), the tap-hint pill, or nothing. */
export function dockHeight(dock: ActionDock, big: boolean, compact = false): number {
  return dock === 'buttons' ? (big ? ACTION_DOCK_H + 10 : compact ? COMPACT_DOCK_H : ACTION_DOCK_H) : dock === 'hint' ? TAP_HINT_DOCK_H : 0;
}

/** Short landscape: the compass shrinks to the middle row's height (`rowH`, measured) and goes when under 40 px. */
export function compactCompassSize(rowH: number, max: number): number {
  if (rowH <= 0) return max;
  const s = Math.min(max, rowH - 6);
  return s >= 40 ? s : 0;
}

export interface HandLayout {
  /** Width of one hand tile. */
  tile: number;
  /** Width reserved for my plate on the left (landscape only). */
  plateW: number;
}

/** Hand tile size: a full hand (16 − 3 per meld, +1 drawn) always fits, so the size never jumps between turns. */
export function handLayout(width: number, l: Pick<TableLayout, 'portrait' | 'tablet' | 'compact'>, handCount: number, meldTiles: number, meldCount: number): HandLayout {
  const smW = tileDims('sm').w;
  const meldW = meldTiles * (smW + 1) + meldCount * 8;
  const plateW = l.portrait ? 0 : l.tablet ? 124 : 82;
  const slots = Math.max(handCount, 17 - 3 * meldCount, 2);
  const room = width - 24 - plateW - (l.portrait ? 0 : meldW + (meldW ? 10 : 0)) - 12;
  // Portrait: the hand wraps into two rows of nine.
  const tile = l.portrait ? Math.max(28, Math.min(48, Math.floor((room - 4) / 9.4))) : Math.max(24, Math.min(l.compact ? 42 : l.tablet ? 60 : 50, Math.floor((room - 10) / slots) - 2));
  return { tile, plateW };
}

export interface ResultLayout {
  /** Short landscape: results on the left, scores and buttons on the right. */
  twoCol: boolean;
  /** Score chips two per row (short screens), so the buttons stay on screen. */
  scoreCols: 1 | 2 | 4;
  /** Narrow portrait: buttons stacked full width, the two secondary ones sharing a row. */
  stackButtons: boolean;
  /**
   * The review button says "Review" rather than "Review my hand": in the two-column sheet, and on a phone under 360 pt,
   * where the row's half (125 pt on a 320 pt phone) is narrower than the long label (132 pt).
   */
  shortReview: boolean;
}

export function resultLayout(width: number, height: number): ResultLayout {
  const twoCol = width > height && height < 560;
  return { twoCol, scoreCols: twoCol ? (height < 420 ? 2 : 1) : width < 480 ? 2 : 4, stackButtons: !twoCol && width < 480, shortReview: twoCol || width < 360 };
}

export interface MatchOverLayout {
  /** Short landscape (under 420 px tall): the card takes its small sizes. */
  compact: boolean;
  /** The overlay's padding, and the most height the card may take: past it the card scrolls. */
  pad: number;
  maxHeight: number;
  /** Ribbon title size, trophy size, portrait size and the rank rows' vertical padding. */
  title: number;
  trophy: number;
  avatar: number;
  rowPad: number;
}

/**
 * The match-over card: four ranks, the note beside final scores this phone could not check, and the way
 * home. On a 375 px high phone the usual sizes are taller than the window, so the card takes smaller ones
 * there and, at any size, scrolls inside the window rather than running off it (a larger text setting or
 * the note can always add lines).
 */
export function matchOverLayout(height: number): MatchOverLayout {
  const compact = height < 420;
  const pad = compact ? 8 : 16;
  return { compact, pad, maxHeight: Math.max(120, height - 2 * pad), title: compact ? 22 : 28, trophy: compact ? 26 : 34, avatar: compact ? 26 : 34, rowPad: compact ? 1 : 4 };
}

/** Largest tile width (≤ max) that puts `count` tiles with `gap` px between them inside `room` px. */
export function fitTile(room: number, count: number, max: number, gap = 2, min = 18): number {
  if (count <= 0) return max;
  return Math.max(min, Math.min(max, Math.floor((room - gap * (count - 1)) / count)));
}

/** Smallest effective touch target, in points, for anything pressable. */
export const MIN_TOUCH = 44;

/** hitSlop that grows a `size`-point control to at least MIN_TOUCH. */
export function slopFor(size: number, atLeast = 0): number {
  return Math.max(atLeast, Math.ceil((MIN_TOUCH - size) / 2));
}

/**
 * The web ignores hitSlop, so there an opponent's seat button (Felt.tsx SeatBox) is padded this much above and below,
 * with an equal negative margin that keeps its place, to make its press at least MIN_TOUCH tall: `drawn` is the seat's
 * box as it measures, less the padding it has now. In landscape a phone draws the across seat as its plate alone (37 to
 * 40 px) until it has discarded; a seat already MIN_TOUCH tall, or not measured yet, takes none.
 */
export function seatPressPad(drawn: number): number {
  if (!Number.isFinite(drawn) || drawn <= 0) return 0;
  return Math.max(0, Math.ceil((MIN_TOUCH - drawn) / 2));
}

/**
 * Tablets in landscape: the wall ring's size from the centre column's measured height, less the across seat
 * and my pond (and the column's gaps); 0 (the compass alone) when not even `min` fits. Unmeasured: `max`.
 */
export function landscapeWallSize(columnH: number, topH: number, pondH: number, max: number, min: number): number {
  if (columnH <= 0 || topH <= 0) return max;
  const room = Math.min(max, columnH - topH - pondH - 24);
  return room >= min ? Math.round(room) : 0;
}
