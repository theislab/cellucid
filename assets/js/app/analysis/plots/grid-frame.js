/**
 * The frame of a plot of rows and columns: where the names of both, the names
 * of runs of them, its trees, the key of its colors and the key of its dots'
 * sizes stand, in px, at the size the plot is drawn at.
 *
 * A plot says what it has (`Grid`) and draws its marks in the room the frame
 * leaves them (`gridFrame`); nothing is placed by a share of the box, so no
 * name lands on another and no title on a name, in a sidebar and in a file
 * alike. The names are written in the largest size at which every one has its
 * line, turned to run up where a column is narrower than its name; on several
 * lines where a column holds them and its names are made of words
 * (`GridNames.folded`), so a long one leaves the marks their height. An axis of
 * more names than the smallest size has lines for is given as many as it
 * holds, evenly spread, its first and its last among them.
 *
 * Runs of an axis's places stand under a bracket with a name of their own:
 * past the marks, on the side the axis's names are not (a set of genes), or
 * past the names themselves (a cell type over its conditions), where the runs
 * also stand a little apart. So do the parts of an axis whose marks are
 * colored by scales of their own (genes, then proteins: `GridNames.breaks`),
 * each with its color bar.
 *
 * Names of rows that are read whole (a pathway's) stand over their marks where
 * the box is too narrow for both side by side (`GridNames.over`). A plot of
 * one column of numbers (bars) has an axis of them in place of its columns'
 * names (`Grid.measure`). An axis has a title where one is written on the plot
 * (`Box.axisNames`): past all of its names, on one line up the rows.
 *
 * A file has no pointer to name the rest: it is as large as the names of an
 * axis that needs every one take (`leastGrid`, a plot type's `leastSize`),
 * unless a journal's page has no room for that many. There the names come
 * first: each is whole as long as every row and column keeps its line, and cut
 * only past that. It says how many it has of an axis it does not name whole,
 * and how many it cut (`note`). A box of the page too low for
 * two rows beside everything else is drawn without its trees, then without
 * its keys: the pointer says a value, and the expanded plot has the room.
 *
 * @module plots/grid-frame
 */

import { escapeHtml } from '../../utils/dom-utils.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { FIGURE_WIDTH_PRESETS } from '../../exports/figure/figure-size.js';
import { plotFilePx } from '../shared/plot-file-size.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { hoverStyle } from './plot-base.js';
import { PlotFactory } from './plot-factory.js';
import { leastNameSize } from './plot-paper.js';
import { leastSizeKeyHeight, sizeKey, sizeKeyMarks } from './size-key.js';
import { CREDIT_ROOM, TOOLBAR_ROOM, creditAnnotation, cutToRoom, linesWithin, nameSlot, namesWithin, textHeight, textWidth, widestOf } from './text-measure.js';

/** The names' sizes, in px: the largest, and the smallest on the page. */
const LARGEST_NAME = 10;
const SMALLEST_NAME = 7;
/** The most of the box's width the rows' names take on the page, and of its height the columns': a longer name is cut. In a file they may take more (`levelRooms`). */
const NAMES_SHARE = Object.freeze({ rows: 0.45, columns: 0.35 });
/** What the rows' names keep of their share, at the least, where the columns' names need the room beside them. */
const NAMES_KEEP = 2 / 3;
/** What is left of that share to the names and to the names of their runs each, where both stand on one side. */
const TWO_LEVELS = 0.65;
/** A row whose name stands over its marks, in px: what is free over the name, which is so nearer to its own marks than to those before it, and what a mark has under it at the least. */
const OVER_NAME = 3;
const UNDER_NAME = 13;
/** Between an axis's names or numbers and its title, in px. */
const AXIS_TITLE_GAP = 4;
/** What stands between two runs whose bracket is past the names, in places. */
const RUN_GAP = 0.4;
/** And between two parts of an axis whose marks have color scales of their own. */
const PART_GAP = 0.6;
/** What stands before the first place and after the last where the marks are dots, in places: a dot as large as its place clears the axis. */
const DOTS_END = 0.15;
/** A run's bracket, in px from the marks or the names: where its ends start, where its line stands, and where its name starts beside and above it. */
const BRACKET = Object.freeze({ ends: 2, line: 6, beside: 10, above: 8 });
/** What stands between two names side by side under their columns, in px, at the most: a letter or a number needs a quarter of its own width. */
const NAMES_APART = 6;
/** What a name on several lines leaves to the next column's, in px. */
const LINES_APART = 4;
/** The names of runs: their size, what stands between two in one row above the marks, and between that row and the next, in px. */
const RUN_NAME = 10;
const RUN_NAME_APART = 8;
const RUN_NAME_ROW = Math.ceil(textHeight(1, RUN_NAME)) + 4;
/** What the page's toolbar needs above a row of such names, which it stands over only while the pointer is on the plot, in px. */
const ABOVE_RUN_NAMES = 22;
/** An axis's tick, and what stands between it and its name, in px. */
const TICK = 3;
const TICK_GAP = 4;
/** What a name leaves to the edge of the box, in px. */
const EDGE = 4;
/** The least room the marks get in a file, across and down, in px. */
const LEAST_PLOT = 60;
/** A journal's page, in px of a file: Nature's 183 by 247 mm. A plot whose names need more is printed with some of them. */
const JOURNAL_PAGE = plotFilePx({ width: FIGURE_WIDTH_PRESETS['double-column'], height: 247 });
/** A tree's room, in px: its share of the box, within these. */
const TREE = Object.freeze({ share: 0.14, min: 16, max: 48 });

/** The width a box has the key of its colors beside the plot from, in px; under it, a narrower one. */
const KEY_BESIDE_FROM = 480;
/** The sizes of a key's title and of its numbers, in px. */
const KEY_TITLE = 10;
const KEY_LABEL = 9;
/** The color bar: its thickness, its length down the plot (alone, and over a key of sizes) and the room before it, in px. */
const BAR = Object.freeze({ thickness: 10, share: 0.5, shareOverSizes: 0.38, shareOfSeveral: 0.56, min: 36, max: 140, gap: 10 });
/** Between a color bar and the next key under it (another bar, the sizes), and between two bars side by side under the plot, in px. */
const KEYS_APART = 8;
const BARS_APART = 16;
/** The longest line of a title beside the plot, in px. */
const KEY_TITLE_LINE = 84;
/** Plotly's own room between a color bar, its title and its numbers, in px. */
const BAR_TITLE_GAP = 5;
const BAR_LABEL_GAP = 4;
/** How high a digit is, in shares of its text's size. */
const DIGIT_HEIGHT = 0.72;
/** The padding Plotly is told to keep around the bar, in px. */
const BAR_PAD = 2;

/**
 * @typedef {Object} GridNames
 * @property {string[]} names - From the top, or from the left
 * @property {boolean} all - Whether every one is written: a file is as large as that takes, up to a journal's page, and a panel scrolls
 * @property {GridRun[]|null} [runs] - Runs of its places with a name each, in order, no place in two
 * @property {boolean} [runsPastNames] - Whether the runs' brackets stand past the names; else on the other side of the marks
 * @property {number[]} [breaks] - The first place of each part after the first, where parts of the axis stand apart
 * @property {boolean} [folded] - Columns: whether a name that runs up may stand on several lines, broken between its words, where its column holds them
 * @property {boolean} [over] - Rows without runs: whether each name may stand over its marks, where beside them it would take much of a narrow box
 *
 * @typedef {{name: string, start: number, end: number}} GridRun - `end`: the place after its last
 *
 * @typedef {Object} GridSizes - The key of the dots' sizes
 * @property {string} title
 * @property {(place: number) => number} largest - The largest dot where a place is this many px, in px
 * @property {number} most - The largest `largest` gives
 * @property {(largest: number) => import('./size-key.js').SizeKeyStep[]} steps - The key's steps with that largest dot
 *
 * @typedef {Object} Grid
 * @property {GridNames} rows
 * @property {GridNames|null} columns - null: one column, of numbers (`measure`)
 * @property {string} [measure] - What the numbers of that column are: the title of their axis
 * @property {{above: boolean, beside: boolean}} trees - A tree over the columns, and one right of the rows
 * @property {ReadonlyArray<{title: string, ticks: {tickmode?: 'array', tickvals?: number[], ticktext?: string[]}}>} scales - The color bars, none for no colors: what the colors of each say, and its numbers (`colorBarOf`)
 * @property {GridSizes|null} [sizes] - The key of the dots' sizes; none for marks whose size says nothing
 * @property {string[][]|null} [values] - What the cells write, by row; none for marks that write nothing
 * @property {string} [credit] - Whose data the plot is made with, at its foot
 *
 * @typedef {{width: number, height: number, onPaper?: boolean, axisNames?: {x: string, y: string}}} Box - `axisNames`: what is written of its axes (`plot-names.js`); '' for nothing
 *
 * @typedef {Object} GridAxisNames
 * @property {{family: string, size: number}} font
 * @property {number} angle - 0, or -90 for names that run up
 * @property {number[]} shown - The places that are named
 * @property {string[][]} lines - Their names, each on its lines, cut where they are longer than their room
 * @property {Object|''} title - The axis's, as Plotly's; '' for none
 * @property {number[]} places - Where each place's marks are on the axis, named or not: 1 apart, and more between two runs
 * @property {number} room - The part of a place its marks have: all of it, or what a name over them leaves
 * @property {[number, number]} range - The axis's two ends
 */

const fontOf = size => ({ family: getPlotTheme().fontFamily, size });

/** What an annotation says of a name: the text written, and the whole name under the pointer where that was cut. */
const wordsOf = (name, text) => ({ text: escapeHtml(text), ...(text === name ? {} : { hovertext: escapeHtml(name), hoverlabel: hoverStyle() }) });

/**
 * Names on at most `most` lines each, broken so that the longest line is as
 * short as that allows.
 */
function onLines(names, font, most) {
  // No line is shorter than the longest part of a name that is not broken.
  let short = Math.floor(widestOf(names.flatMap(name => linesWithin(name, font, 0)), font)) - 1;
  let long = Math.ceil(widestOf(names, font));
  while (long - short > 1) {
    const middle = (short + long) >> 1;
    if (names.every(name => linesWithin(name, font, middle).length <= most)) long = middle;
    else short = middle;
  }
  return names.map(name => linesWithin(name, font, long));
}

/**
 * Names on at most `most` lines of `room` px: `text`, those that are longer
 * cut as `namesWithin` cuts them, by as little as leaves each its lines, and `lines`.
 */
function foldedWithin(names, font, most, room) {
  for (let held = most; held > 1; held -= 0.25) {
    const text = namesWithin(names, font, held * room);
    const lines = onLines(text, font, most);
    if (widestOf(lines.flat(), font) <= room) return { text, lines };
  }
  const text = namesWithin(names, font, room);
  return { text, lines: text.map(name => [name]) };
}

const treeRoom = (drawn, side) => (drawn ? Math.round(Math.max(TREE.min, Math.min(TREE.max, side * TREE.share))) : 0);

/** What stands before an axis's first place and after its last, in places. */
const endsOf = ({ sizes = null }) => (sizes === null ? 0 : DOTS_END);

/** Where the places of an axis stand: 1 apart, `RUN_GAP` more between two runs held together past the names, and `PART_GAP` between two parts; `extent`: the axis's length in places, `from` its start. */
function placesOf({ names, runs = null, runsPastNames = false, breaks = [] }, ends) {
  const runStarts = new Set(runs === null || !runsPastNames ? [] : runs.slice(1).map(({ start }) => start));
  const partStarts = new Set(breaks);
  let gaps = 0;
  let parts = 0;
  const places = names.map((_, at) => {
    if (runStarts.has(at)) gaps += 1;
    if (partStarts.has(at)) parts += 1;
    return at + gaps * RUN_GAP + parts * PART_GAP;
  });
  return { places, from: -0.5 - ends, extent: Math.max(1, names.length) + gaps * RUN_GAP + parts * PART_GAP + 2 * ends };
}

/** What the lines of an axis's names take, each `slot` px, and of those of its runs, in px. */
const linesOf = ({ extent, places }, slot, runs) => extent * Math.max(slot, ...runs.filter(list => list !== null && list.length > 1).map(list => RUN_LINE / runsApart(list, places)));

/**
 * The most each level of an axis's names takes past the marks, in px: what the
 * marks' lines leave (`free`), on the page from `least` to its share of the
 * box, in a file its share or more. Two levels that do not both fit whole have
 * half each, and one what the other leaves of its half.
 *
 * @param {number[]} needs - What each level takes whole
 * @param {number} share
 * @param {number} free
 * @param {{onPaper?: boolean, least?: number}} [box]
 */
function levelRooms(needs, share, free, { onPaper = false, least = share } = {}) {
  const whole = needs.map(Math.ceil);
  const total = whole.reduce((sum, need) => sum + need, 0);
  const left = whole.map(need => (total <= free ? need : Math.floor(Math.max(free / whole.length, free - (total - need)))));
  return left.map(room => (onPaper ? Math.max(share, room) : Math.min(share, Math.max(least, room))));
}

/** The names of an axis's runs that stand past its names, and on the other side of the marks. */
const runsOf = ({ runs = null, runsPastNames = false }) => ({ past: runsPastNames ? runs : null, opposite: runsPastNames ? null : runs });

const runFont = () => fontOf(RUN_NAME);
const RUN_LINE = Math.ceil(textHeight(1, RUN_NAME));

const middleOf = ({ start, end }, places) => (places[start] + places[end - 1]) / 2;

/** The least distance between two neighboring runs' names, in places: what a line each takes. */
const runsApart = (runs, places) => Math.min(...runs.slice(1).map((run, at) => middleOf(run, places) - middleOf(runs[at], places)));

/** Which runs are named where each name takes a line and a place is `room` px: every one, or as many as have a line, from the first. */
function runsNamed(runs, places, room) {
  let last = -Infinity;
  return runs.map(run => {
    const at = middleOf(run, places) * room;
    if (at - last < RUN_LINE) return false;
    last = at;
    return true;
  });
}

/** The names of runs of rows, and the room their brackets take beside the marks or the rows' names. */
function runsBeside(runs, room) {
  const text = namesWithin(runs.map(({ name }) => name), runFont(), room);
  return { text, room: BRACKET.beside + Math.ceil(widestOf(text, runFont())) };
}

/** No columns but one of numbers, whose axis names it. */
const NO_COLUMNS = Object.freeze({ names: Object.freeze([]), all: false });
const columnsOf = grid => grid.columns ?? NO_COLUMNS;

/** What stands right of the marks and of what is written there: the keys, or an edge. */
const rightOf = (key, over) => (key.beside ? key.room : over ? EDGE : 2 * EDGE);

const NO_NAMES = Object.freeze({ text: [], room: 0 });

/** What the title written on the rows takes left of all their names, in px. */
const rowTitleRoom = ({ axisNames }, { size }) => (axisNames?.y ? AXIS_TITLE_GAP + Math.ceil(textHeight(1, size)) : 0);

/**
 * What stands left and right of the marks with the rows' names in a font: the
 * names and their room, those of their runs on either side, and all of each
 * side, in px. Names that stand over the marks (`over`) take none beside them.
 */
function sidesOf(grid, font, box, { over, key }) {
  const { width, onPaper } = box;
  const { names } = grid.rows;
  const keys = rightOf(key, over);
  const edge = EDGE + rowTitleRoom(box, font);
  if (over) return { text: namesWithin(names, font, width - edge - EDGE), room: 0, past: NO_NAMES, opposite: NO_NAMES, left: edge, right: keys };
  const { past, opposite } = runsOf(grid.rows);
  const runs = past ?? opposite;
  const fixed = TICK + TICK_GAP + edge + (runs === null ? 0 : BRACKET.beside) + keys + treeRoom(grid.trees.beside, width);
  const across = onPaper || columnsOf(grid).all ? Math.max(LEAST_PLOT, linesOf(placesOf(columnsOf(grid), endsOf(grid)), nameSlot(font), [runsOf(columnsOf(grid)).past])) : LEAST_PLOT;
  const needs = [widestOf(names, font), ...(runs === null ? [] : [widestOf(runs.map(({ name }) => name), runFont())])];
  const share = width * NAMES_SHARE.rows * (past === null ? 1 : TWO_LEVELS);
  // Names that may stand over their marks go there before they give way beside them.
  const [ofNames, ofRuns] = levelRooms(needs, share, width - fixed - across, { onPaper, least: grid.rows.over === true ? share : share * NAMES_KEEP });
  const text = namesWithin(names, font, ofNames);
  const room = TICK + TICK_GAP + Math.ceil(widestOf(text, font));
  const beside = runs === null ? NO_NAMES : runsBeside(runs, ofRuns);
  const [left, right] = past === null ? [NO_NAMES, beside] : [beside, NO_NAMES];
  return { text, room, past: left, opposite: right, left: room + left.room + edge, right: right.room + keys };
}

/**
 * Whether the rows' names stand over their marks: in a narrow box where
 * beside them they would take more than their share, or leave the columns'
 * names too little; in any box where the columns' names have their lines,
 * or in a file the names are whole, over the marks alone.
 */
function standOver(grid, box, smallest) {
  const { width } = box;
  if (grid.rows.over !== true) return false;
  const narrow = width < KEY_BESIDE_FROM;
  if (narrow && widestOf(grid.rows.names, fontOf(LARGEST_NAME)) > width * NAMES_SHARE.rows) return true;
  const lines = columnsOf(grid).names.length * nameSlot(fontOf(smallest));
  const holds = over => {
    const { text, left, right } = sidesOf(grid, fontOf(smallest), box, { over, key: keysRoom(grid, box, over) });
    return left + right + lines <= width && (box.onPaper !== true || text.every((name, at) => name === grid.rows.names[at]));
  };
  return !holds(false) && (narrow || holds(true));
}

/** What a credit takes at the plot's foot. */
const footOf = ({ credit }) => (credit ? CREDIT_ROOM : 0);

/** Whether the names of runs of columns stand across under the columns' names: each fits its run. */
const standAcross = (runs, places, columnRoom) => runs.every(({ name, start, end }) => textWidth(name, runFont()) <= (places[end - 1] - places[start] + 1) * columnRoom);

/** The names of runs of columns under the columns' names: across, or all running up. */
function runsBelow(runs, upright, room) {
  if (runs === null) return { ...NO_NAMES, upright };
  if (upright) return { text: runs.map(({ name }) => name), room: BRACKET.above + RUN_LINE, upright };
  return { ...runsBeside(runs, room), upright };
}

/**
 * The names of runs of columns over the marks, each in the lowest row where it
 * clears those beside it: over the middle of its run, or as near to it as the
 * box's edge lets it (`shifts`, in px), and cut where it is wider than the box.
 */
function runsAbove(runs, { places, from }, columnRoom, left, width) {
  if (runs === null) return { text: [], rows: [], shifts: [], room: 0 };
  const ends = [];
  const rows = [];
  const shifts = [];
  const text = namesWithin(runs.map(({ name }) => name), runFont(), width - 2 * EDGE);
  runs.forEach((run, order) => {
    const middle = left + (middleOf(run, places) - from) * columnRoom;
    const half = textWidth(text[order], runFont()) / 2;
    const at = Math.max(EDGE + half, Math.min(width - EDGE - half, middle));
    let row = 0;
    while (row < ends.length && ends[row] > at - half) row += 1;
    ends[row] = at + half + RUN_NAME_APART;
    rows.push(row);
    shifts.push(at - middle);
  });
  return { text, rows, shifts, room: BRACKET.above + ends.length * RUN_NAME_ROW };
}

const keyFonts = () => ({ title: fontOf(KEY_TITLE), label: fontOf(KEY_LABEL) });

/** No key, and none beside the plot. */
const NO_KEYS = Object.freeze({ beside: false, titles: [], titleHeights: [], barsHigh: 0, room: 0, sizeTitle: [], sizesFrom: 0, high: 0 });

/** The middle of each of `count` color bars side by side under marks that are `width` px wide, and how long each is, in px. */
function barsUnder(count, width) {
  const all = width * 0.9;
  const length = Math.max(1, (all - (count - 1) * BARS_APART) / count);
  return { length, middles: Array.from({ length: count }, (_, at) => (width - all) / 2 + length / 2 + at * (length + BARS_APART)) };
}

/**
 * The keys' titles and the room they take: in a column beside the plot, the
 * color bars over the sizes, or under it in a box too narrow for one, the
 * bars side by side; no room for none. A title takes as many lines as it
 * needs: a color bar's, under the plot, stands over the middle of its bar,
 * with the room to the nearer edge, or to the next bar's, on both sides. The
 * sizes have the room of a dot of `largest` px. Under rows' names that
 * stand over their marks (`over`) the keys are under the plot too.
 * `barsHigh`: what the shortest bars take with their titles, where they stand
 * over one another.
 */
function keysRoom(grid, box, over, largest = grid.sizes?.most) {
  const { width } = box;
  const { scales, sizes = null } = grid;
  if (scales.length === 0 && sizes === null) return NO_KEYS;
  const fonts = keyFonts();
  const heightOf = lines => Math.ceil(textHeight(lines.length, KEY_TITLE)) + BAR_TITLE_GAP;
  if (over || width < KEY_BESIDE_FROM) {
    // The names in their largest size leave the titles the least.
    const { left, right } = sidesOf(grid, fontOf(LARGEST_NAME), box, { over, key: NO_KEYS });
    const { length, middles } = barsUnder(scales.length, width - left - right - treeRoom(grid.trees.beside, width));
    const titles = scales.map(({ title }, at) => {
      const middle = left + middles[at];
      const toEdge = 2 * Math.min(middle, width - middle) - 2 * EDGE;
      return linesWithin(title, fonts.title, scales.length === 1 ? toEdge : Math.min(toEdge, length + BARS_APART - 2 * EDGE));
    });
    // Beside each other the bars stand in one line, under the longest title.
    const titleHeight = Math.max(0, ...titles.map(heightOf));
    const bar = scales.length === 0 ? 0 : titleHeight + BAR.thickness + BAR_LABEL_GAP + Math.ceil(textHeight(1, KEY_LABEL));
    const sizesFrom = bar === 0 ? 0 : bar + KEYS_APART;
    const sizeTitle = sizes === null ? [] : linesWithin(sizes.title, fonts.title, width - 2 * EDGE);
    const taken = sizes === null ? bar : sizesFrom + sizeKey(sizeTitle, sizes.steps(largest), { direction: 'across', room: width - 2 * EDGE, fonts }).height;
    return { beside: false, titles, titleHeights: titles.map(heightOf), barsHigh: 0, room: taken + EDGE, sizeTitle, sizesFrom, high: 0 };
  }
  const titles = scales.map(({ title }) => linesWithin(title, fonts.title, KEY_TITLE_LINE));
  const titleHeights = titles.map(heightOf);
  const barRoom = Math.max(0, ...scales.map(({ ticks: { ticktext: labels = [] } }, at) => Math.max(widestOf(titles[at], fonts.title), BAR.thickness + BAR_LABEL_GAP + widestOf(labels, fonts.label))));
  const sizeTitle = sizes === null ? [] : linesWithin(sizes.title, fonts.title, KEY_TITLE_LINE);
  const steps = sizes === null ? [] : sizes.steps(sizes.most);
  const sizesWide = sizes === null ? 0 : sizeKey(sizeTitle, steps, { direction: 'down', room: Infinity, fonts }).width;
  const barsHigh = titleHeights.reduce((sum, height) => sum + height + BAR.min, 0) + Math.max(0, scales.length - 1) * KEYS_APART;
  const sizesFrom = scales.length === 0 ? 0 : KEYS_APART;
  return {
    beside: true, titles, titleHeights, barsHigh, sizeTitle, sizesFrom,
    room: BAR.gap + Math.ceil(Math.max(barRoom, sizesWide)) + EDGE,
    high: barsHigh + (sizes === null ? 0 : sizesFrom + leastSizeKeyHeight(sizeTitle, steps, fonts)),
  };
}

/**
 * The numbers beside a bar of `length` px: the two at its ends stand within it,
 * so the upper one keeps clear of the bar's title.
 */
function numbersBeside(ticks, length) {
  const { tickvals } = ticks;
  if (tickvals === undefined || tickvals.length < 2) return ticks;
  const low = tickvals[0];
  const high = tickvals[tickvals.length - 1];
  const half = ((KEY_LABEL * DIGIT_HEIGHT) / 2 / length) * (high - low);
  return { ...ticks, tickvals: [low + half, ...tickvals.slice(1, -1), high - half] };
}

/** Everything's place with the names in one size. */
function placedAt(size, grid, box, { over, key }) {
  const { width, height, onPaper } = box;
  const font = fontOf(size);
  const slot = nameSlot(font);
  const rowSlot = slot + (over ? OVER_NAME + UNDER_NAME : 0);
  const { names: columnNamed } = columnsOf(grid);
  const trees = { above: treeRoom(grid.trees.above, height), beside: treeRoom(grid.trees.beside, width) };
  const runs = { rows: runsOf(grid.rows), columns: runsOf(columnsOf(grid)) };
  const ends = endsOf(grid);
  // Under their names the marks have no axis beside them to clear.
  const axes = { rows: placesOf(grid.rows, ends), columns: placesOf(columnsOf(grid), over ? 0 : ends) };
  const { text: rowText, room: rowNames, past: runsLeft, opposite: runsRight, left, right } = sidesOf(grid, font, box, { over, key });
  const across = Math.max(1, width - left - right - trees.beside);
  const count = columnNamed.length;
  const columnRoom = across / axes.columns.extent;
  const widest = widestOf(columnNamed, font);
  const upright = widest + Math.min(NAMES_APART, widest / 4) <= columnRoom;
  // How many names stand side by side is their size's alone, so only those written are measured: a long name left out takes no room.
  const columnsHeld = upright ? count : Math.floor((across / slot) * (Math.max(1, count) / axes.columns.extent));
  const columnsShown = PlotFactory.spreadTickIndices(count, Math.max(2, columnsHeld));
  const written = columnsShown.map(at => columnNamed[at]);
  // More air to the next name than between the lines of one.
  const most = upright || columnsOf(grid).folded !== true ? 1 : Math.max(1, Math.floor((columnRoom - LINES_APART) / textHeight(1, size)));
  const title = box.axisNames?.x || (grid.measure ?? '');
  const titled = title === '' ? [] : linesWithin(title, font, 2 * Math.min(left + across / 2, width - left - across / 2) - 2 * EDGE);
  const titleRoom = titled.length === 0 ? 0 : AXIS_TITLE_GAP + Math.ceil(textHeight(titled.length, size));
  const runsOver = runsAbove(runs.columns.opposite, axes.columns, columnRoom, left, width);
  const top = runsOver.room > 0 ? (onPaper ? EDGE : ABOVE_RUN_NAMES) + runsOver.room : onPaper ? 2 * EDGE : TOOLBAR_ROOM;
  const under = EDGE + (key.beside ? 0 : key.room) + footOf(grid);
  const runsUpright = runs.columns.past === null || standAcross(runs.columns.past, axes.columns.places, columnRoom);
  const runsFixed = runs.columns.past === null ? 0 : runsUpright ? BRACKET.above + RUN_LINE : BRACKET.beside;
  const downLines = Math.max(LEAST_PLOT, linesOf(axes.rows, rowSlot, [runs.rows.past, runs.rows.opposite]));
  const [ofNames, ofRuns] = levelRooms(
    [upright ? slot : widestOf(onLines(written, font, most).flat(), font), ...(runsUpright ? [] : [widestOf(runs.columns.past.map(({ name }) => name), runFont())])],
    height * NAMES_SHARE.columns * (runs.columns.past === null ? 1 : TWO_LEVELS),
    height - top - trees.above - TICK - TICK_GAP - runsFixed - titleRoom - under - downLines, { onPaper },
  );
  const { text: columnText, lines: columnLines } = upright ? { text: written, lines: written.map(name => [name]) } : foldedWithin(written, font, most, ofNames);
  const columnNames = TICK + TICK_GAP + (grid.measure !== undefined ? Math.ceil(textHeight(1, KEY_LABEL)) : upright ? slot : Math.ceil(widestOf(columnLines.flat(), font)));
  const runsUnder = runsBelow(runs.columns.past, runsUpright, ofRuns);
  const names = columnNames + runsUnder.room + titleRoom;
  const bottom = names + under;
  const down = Math.max(1, height - top - bottom - trees.above);
  const rowsHeld = Math.floor((down / rowSlot) * (Math.max(1, grid.rows.names.length) / axes.rows.extent));
  const rowsShown = PlotFactory.spreadTickIndices(rowText.length, Math.max(2, rowsHeld));
  return {
    // Everything beside the plot is measured here: Plotly, which keeps more free around a color bar than it takes, moves nothing.
    font, slot, rowSlot, over, titled, margin: { l: left, r: right, t: top, b: bottom, pad: 0, autoexpand: false }, trees, axes, across, down, names, upright, rowText, rowsShown, columnsShown, columnLines, rowsHeld, columnsHeld,
    cut: rowsShown.filter(at => rowText[at] !== grid.rows.names[at]).length + columnText.filter((text, at) => text !== written[at]).length,
    runs: { ...runs, rowNames, columnNames, left: runsLeft, right: runsRight, under: runsUnder, over: runsOver },
  };
}

/** The part of a place its marks have: all of it, or what a name over them leaves. */
const markRoom = ({ over, slot, axes, down }) => (over ? 1 - (OVER_NAME + slot) / (down / axes.rows.extent) : 1);

/** The largest dot where the names and the keys leave each place its room, in px; 0 for marks whose size says nothing. */
const largestIn = ({ sizes = null }, placed) => {
  const { axes, across, down } = placed;
  return sizes === null ? 0 : sizes.largest(Math.min(across / axes.columns.extent, markRoom(placed) * down / axes.rows.extent));
};

/**
 * What a box decides before the names' size: whether the rows' names stand
 * over their marks, and the keys' room. Under the plot the keys' dots take
 * room from the plot, whose dots are smaller for it: laid out for the largest
 * dot there can be the plot's own is too small, for that one too large, and
 * that is the room given.
 */
function arrangedIn(grid, box, smallest) {
  const over = standOver(grid, box, smallest);
  let key = keysRoom(grid, box, over);
  if (key.beside || (grid.sizes ?? null) === null) return { over, key };
  for (let time = 0; time < 2; time++) key = keysRoom(grid, box, over, largestIn(grid, placedAt(smallest, grid, box, { over, key })));
  return { over, key };
}

/**
 * The brackets of the runs, as a layout's shapes, and their names, as its
 * annotations; a name that was cut says itself whole under the pointer.
 * `unnamed`: how many have no room for a line of their own; `cut`: how many
 * names were cut.
 */
function bracketsOf(placed) {
  const theme = getPlotTheme();
  const { runs, axes, trees, across, down } = placed;
  const rowNamed = list => runsNamed(list, axes.rows.places, down / axes.rows.extent);
  let unnamed = 0;
  let cut = 0;
  const shapes = [];
  const annotations = [];
  const name = (run, text, at, named = true) => {
    if (!named) {
      unnamed += 1;
      return;
    }
    if (text !== run.name) cut += 1;
    annotations.push({ showarrow: false, font: { ...runFont(), color: theme.textStrong }, ...wordsOf(run.name, text), ...at });
  };
  /** A line and its two ends, `out` px from the marks' edge `edge` (0 or 1), where `sign` leads away from them. */
  const bracket = (axis, { start, end }, edge, sign, out) => {
    const { places } = axes[axis];
    const [from, to] = [places[start] - 0.4, places[end - 1] + 0.4];
    const [ends, line] = [sign * (out + BRACKET.ends), sign * (out + BRACKET.line)];
    const stroke = (low, high, first, last) => ({
      type: 'line', line: { width: 1, color: theme.textMuted },
      ...(axis === 'columns'
        ? { xref: 'x', yref: 'paper', ysizemode: 'pixel', yanchor: edge, x0: low, x1: high, y0: first, y1: last }
        : { xref: 'paper', yref: 'y', xsizemode: 'pixel', xanchor: edge, y0: low, y1: high, x0: first, x1: last }),
    });
    shapes.push(stroke(from, to, line, line), stroke(from, from, ends, line), stroke(to, to, ends, line));
    return middleOf({ start, end }, places);
  };
  runs.columns.opposite?.forEach((run, at) => {
    const out = trees.above;
    const middle = bracket('columns', run, 1, 1, out);
    name(run, runs.over.text[at], { xref: 'x', yref: 'paper', x: middle, y: 1, yanchor: 'bottom', xshift: runs.over.shifts[at], yshift: out + BRACKET.above + runs.over.rows[at] * RUN_NAME_ROW });
  });
  const opposite = runs.rows.opposite === null ? [] : rowNamed(runs.rows.opposite);
  runs.rows.opposite?.forEach((run, at) => {
    const middle = bracket('rows', run, 1, 1, 0);
    name(run, runs.right.text[at], { xref: 'paper', yref: 'y', x: 1, y: middle, xanchor: 'left', xshift: BRACKET.beside }, opposite[at]);
  });
  const under = runs.columns.past === null || runs.under.upright ? [] : runsNamed(runs.columns.past, axes.columns.places, across / axes.columns.extent);
  runs.columns.past?.forEach((run, at) => {
    const middle = bracket('columns', run, 0, -1, runs.columnNames);
    name(run, runs.under.text[at], {
      xref: 'x', yref: 'paper', x: middle, y: 0, yanchor: 'top', textangle: runs.under.upright ? 0 : -90,
      yshift: -(runs.columnNames + (runs.under.upright ? BRACKET.above : BRACKET.beside)),
    }, under[at]);
  });
  const past = runs.rows.past === null ? [] : rowNamed(runs.rows.past);
  runs.rows.past?.forEach((run, at) => {
    const middle = bracket('rows', run, 0, -1, runs.rowNames);
    name(run, runs.left.text[at], { xref: 'paper', yref: 'y', x: 0, y: middle, xanchor: 'right', xshift: -(runs.rowNames + BRACKET.beside) }, past[at]);
  });
  return { shapes, annotations, unnamed, cut };
}

/**
 * The frame of a plot in a box.
 *
 * @param {Grid} grid
 * @param {Box} box
 * @returns {{margin: {l: number, r: number, t: number, b: number, pad: 0, autoexpand: false}, rows: GridAxisNames, columns: GridAxisNames,
 *   cells: {x: [number, number], y: [number, number]}, plot: {width: number, height: number},
 *   trees: {above: boolean, beside: boolean}, colorbars: ReadonlyArray<Object|null>, largest: number, shapes: Object[], annotations: Object[],
 *   values: ReturnType<typeof cellValues>, note: string|null}}
 *   `cells`: the marks' part of the plot area, whose rest above and right of it is the trees'; `plot`: the marks' size
 *   in px; `trees`: which are drawn; `colorbars`: where Plotly draws the bar of each of the plot's scales, with its title and the font of its
 *   numbers, null each where they have no room; `largest`: the largest dot, in px, 0 without a key of sizes; `shapes` and
 *   `annotations`: the key of sizes and the runs' brackets, of the layout; `values`: the trace's text, null for none and where the cells have no room;
 *   `note`: what a file leaves out, null for nothing
 */
export function gridFrame(grid, box) {
  if (!(box?.width > 0) || !(box?.height > 0)) throw new RangeError('A plot of rows and columns is laid out for a box of positive size.');
  if (box.onPaper !== true) {
    const { down, rowSlot } = placedAt(SMALLEST_NAME, grid, box, arrangedIn(grid, box, SMALLEST_NAME));
    const { trees, scales, sizes = null } = grid;
    if (down < 2 * rowSlot && (trees.above || trees.beside)) return gridFrame({ ...grid, trees: { above: false, beside: false } }, box);
    if (down < 2 * rowSlot && (scales.length > 0 || sizes !== null)) return { ...gridFrame({ ...grid, scales: [], sizes: null }, box), colorbars: scales.map(() => null) };
  }
  const theme = getPlotTheme();
  const smallest = leastNameSize(box, SMALLEST_NAME);
  const arranged = arrangedIn(grid, box, smallest);
  const { over, key } = arranged;
  const least = placedAt(smallest, grid, box, arranged);
  // An axis that has not a line for each name at the smallest size has fewer names, and no say in their size past a line for its two ends.
  const every = { rows: least.rowsHeld >= grid.rows.names.length, columns: least.columnsHeld >= columnsOf(grid).names.length };
  let placed = least;
  for (let size = LARGEST_NAME; size > smallest; size--) {
    const larger = placedAt(size, grid, box, arranged);
    if (larger.rowsHeld < 2 && grid.rows.names.length > 1) continue;
    if ((every.rows && larger.rowsHeld < grid.rows.names.length) || (every.columns && larger.columnsHeld < columnsOf(grid).names.length)) continue;
    // In a file a smaller size may have the names whole.
    if (box.onPaper === true && larger.cut > least.cut) continue;
    placed = larger;
    break;
  }
  const { margin, trees, axes, across, down } = placed;
  const plot = { width: across + trees.beside, height: down + trees.above };
  const { font, rowsShown } = placed;
  const rangeOf = ({ from, extent }) => /** @type {[number, number]} */ ([from, from + extent]);
  /** Past the names of the axis and those of its runs, which Plotly does not know of. */
  const titleOf = (lines, runsRoom) => (lines.length === 0 ? '' : {
    text: writtenOn(lines), font: { ...font, color: theme.text }, standoff: AXIS_TITLE_GAP + runsRoom,
  });
  const { t: above, b: below } = margin;
  const up = above + trees.above + down / 2;
  const rowTitle = box.axisNames?.y ? [cutToRoom(box.axisNames.y, font, 2 * Math.min(up, down / 2 + below) - 2 * EDGE)] : [];
  // Under its name a mark has the rest of its place.
  const room = markRoom(placed);
  const middleOfName = 0.5 - room - placed.slot / 2 / (down / axes.rows.extent);
  const rows = {
    font, angle: 0, shown: over ? [] : rowsShown, lines: over ? [] : rowsShown.map(at => [placed.rowText[at]]),
    places: axes.rows.places.map(place => place + (1 - room) / 2), room, range: rangeOf(axes.rows), title: titleOf(rowTitle, placed.runs.left.room),
  };
  const columns = { font, angle: placed.upright ? 0 : -90, shown: placed.columnsShown, lines: placed.columnLines, places: axes.columns.places, room: 1, range: rangeOf(axes.columns), title: titleOf(placed.titled, placed.runs.under.room) };
  const missing = [[placed.columnsShown, columnsOf(grid), 'below'], [rowsShown, grid.rows, over ? 'in' : 'beside']]
    .filter(([shown, { names }]) => shown.length < names.length)
    .map(([shown, { names }, where]) => `${formatCount(shown.length)} of ${formatCount(names.length)} names fit ${where} the plot`);
  const written = grid.values ?? null;
  const values = written === null ? null : cellValues(written, { width: across / axes.columns.extent, height: down / axes.rows.extent }, box);
  if (written !== null && values === null) missing.push('values do not fit in the cells');
  const common = {
    thickness: BAR.thickness, lenmode: 'pixels', outlinewidth: 0,
    tickfont: { ...fontOf(KEY_LABEL), color: theme.textMuted },
  };
  const keyTitleOf = lines => ({ text: writtenOn(lines), side: 'top', font: { ...fontOf(KEY_TITLE), color: theme.text } });
  const { sizes = null } = grid;
  const largest = largestIn(grid, placed);
  // Down the side the keys may run on into the bottom margin, which holds nothing there but a credit.
  const column = plot.height + margin.b - EDGE - footOf(grid);
  const bars = grid.scales.length;
  const share = bars > 1 ? BAR.shareOfSeveral / bars : sizes === null ? BAR.share : BAR.shareOverSizes;
  /** What the titles of bars over one another take, and the room between them. */
  const betweenBars = key.barsHigh - bars * BAR.min;
  /** How long each is where they have `room` px together. */
  const barsIn = room => (room - betweenBars) / Math.max(1, bars);
  let barLength = Math.max(BAR.min, Math.min(BAR.max, Math.round(plot.height * share), Math.floor(barsIn(column))));
  const { unnamed, cut, ...marks } = bracketsOf(placed);
  if (unnamed > 0) missing.push(`${formatCountOf(unnamed, 'bracket')} without a name`);
  if (placed.cut + cut > 0) missing.push(`${formatCountOf(placed.cut + cut, 'name')} cut short`);
  if (over) {
    // On the plot's own ground: the lines of an axis of numbers do not run through a name.
    marks.annotations.push(...rowsShown.map(at => ({
      showarrow: false, xref: 'paper', yref: 'y', x: 0, y: axes.rows.places[at] + middleOfName, xanchor: 'left', yanchor: 'middle', align: 'left',
      bgcolor: theme.plotBg, font: { ...font, color: theme.text }, ...wordsOf(grid.rows.names[at], placed.rowText[at]),
    })));
  }
  if (grid.credit) marks.annotations.push(creditAnnotation(grid.credit, theme, { width: box.width, margin }));
  if (sizes !== null) {
    const fonts = keyFonts();
    // As many steps as stand under the shortest color bars, which then have the rest.
    const steps = sizeKey(key.sizeTitle, sizes.steps(largest), {
      direction: key.beside ? 'down' : 'across', room: key.beside ? column - key.barsHigh - key.sizesFrom : box.width - 2 * EDGE, fonts,
    });
    if (bars > 0) barLength = Math.max(BAR.min, Math.min(barLength, barsIn(column - key.sizesFrom - steps.height)));
    const corner = key.beside
      ? { x: /** @type {const} */ (1), left: placed.runs.right.room + BAR.gap, top: betweenBars + bars * barLength + key.sizesFrom }
      : { x: /** @type {const} */ (0), left: Math.max(EDGE - margin.l, Math.min((plot.width - steps.width) / 2, plot.width + margin.r - EDGE - steps.width)), top: plot.height + placed.names + EDGE + key.sizesFrom };
    const drawn = sizeKeyMarks(steps, corner, { fonts, theme, escape: escapeHtml });
    marks.shapes.push(...drawn.shapes);
    marks.annotations.push(...drawn.annotations);
  }
  const { length: barAcross, middles } = barsUnder(bars, across);
  /** How far down the plot a bar beside it begins, with its title, in px. */
  const barFrom = at => key.titleHeights.slice(0, at).reduce((sum, height) => sum + height + barLength + KEYS_APART, 0);
  const longestTitle = Math.max(0, ...key.titleHeights);
  return {
    margin,
    rows,
    columns,
    cells: { x: [0, across / plot.width], y: [0, down / plot.height] },
    plot: { width: across, height: down },
    trees: grid.trees,
    colorbars: grid.scales.map(({ ticks }, at) => (key.beside
      ? { ...common, orientation: 'v', len: key.titleHeights[at] + barLength, x: 1 + (placed.runs.right.room + BAR.gap - BAR_PAD) / plot.width, xanchor: 'left', xpad: BAR_PAD, y: 1 - barFrom(at) / plot.height, yanchor: 'top', ypad: 0, title: keyTitleOf(key.titles[at]), ...numbersBeside(ticks, barLength) }
      : { ...common, orientation: 'h', len: Math.round(bars === 1 ? plot.width * 0.9 : barAcross), x: bars === 1 ? 0.5 : middles[at] / plot.width, xanchor: 'center', y: 0, yanchor: 'top', ypad: placed.names + EDGE + longestTitle - key.titleHeights[at], tickangle: 0, ...ticks, title: keyTitleOf(key.titles[at]) })),
    largest,
    ...marks,
    values,
    note: missing.length === 0 ? null : missing.join(' · '),
  };
}

/**
 * The least box of a plot: every name of the axes that need them all in the
 * smallest size, and room for the marks and the keys. A file's is no larger
 * than a journal's page for its names; a panel of the page scrolls to one.
 *
 * @param {Grid} grid
 * @param {Box} box - The one asked for
 * @returns {{width: number, height: number}}
 */
export function leastGrid(grid, box) {
  const smallest = leastNameSize(box, SMALLEST_NAME);
  const page = box.onPaper === true ? JOURNAL_PAGE : { width: Infinity, height: Infinity };
  let { width, height } = box;
  // A larger box has more room for a long name, which takes some of what it gained: until it holds them all.
  for (;;) {
    const arranged = arrangedIn(grid, { ...box, width, height }, smallest);
    const { key } = arranged;
    const { margin, slot, rowSlot, trees, axes, runs, upright } = placedAt(smallest, grid, { ...box, width, height }, arranged);
    const taken = ({ all }, axis, slot, runs, beside, most) => {
      const lines = linesOf(axis, slot, runs);
      return beside + (all && beside + lines <= most ? Math.max(LEAST_PLOT, lines) : LEAST_PLOT);
    };
    const wide = Math.ceil(upright ? 0 : taken(columnsOf(grid), axes.columns, slot, [runs.columns.past], margin.l + margin.r + trees.beside, page.width));
    const high = Math.ceil(Math.max(taken(grid.rows, axes.rows, rowSlot, [runs.rows.past, runs.rows.opposite], margin.t + margin.b + trees.above, page.height), key.beside ? margin.t + key.high + EDGE + footOf(grid) : 0));
    if (wide <= width && high <= height) return { width, height };
    width = Math.max(width, wide);
    height = Math.max(height, high);
  }
}

/**
 * The room a plot takes in a panel of a width, which scrolls to one that
 * needs more to name every row and column (a plot type's `panelRoom`). The
 * expanded view gives it the least box it is read in (`leastGrid`) or more.
 *
 * @param {Grid} grid
 * @param {{width: number, axisNames?: {x: string, y: string}}} panelBox
 * @param {{row: number, least?: number, most?: number}} panel - A row's height, and how low and high the panel lets a plot be, in px
 * @returns {{height: number, minWidth: number}} `minWidth`: what it scrolls to where the panel is narrower, else 0: a
 *   panel made narrower asks again (`ui/components/plot-room.js`)
 */
export function roomOfGrid(grid, { width, axisNames }, { row, least = 0, most = Infinity }) {
  const box = leastGrid(grid, { width, height: 1, axisNames });
  const tall = { width: box.width, height: Infinity, axisNames };
  const { margin, rowSlot, trees, axes } = placedAt(LARGEST_NAME, grid, tall, arrangedIn(grid, tall, SMALLEST_NAME));
  return {
    height: Math.max(least, Math.min(Math.ceil(margin.t + margin.b + trees.above + axes.rows.extent * Math.max(row, rowSlot)), most), box.height),
    minWidth: box.width > width ? box.width : 0,
  };
}

/**
 * The values written in the cells of a heatmap (a `Grid`'s, the samples' map's two tables), in one size: the largest at
 * which each stands inside its cell. Where the smallest size does not fit
 * they are left out, since written over one another they are read by no one
 * and hide the colors.
 *
 * @param {string[][]} words - By row, a cell's value as it is written
 * @param {{width: number, height: number}} cell - A cell's size
 * @param {Box} box
 * @returns {{text: string[][], texttemplate: string, textfont: {family: string, size: number}}|null} Of the trace; null for no room
 */
export function cellValues(words, cell, box) {
  const smallest = leastNameSize(box, SMALLEST_NAME);
  if (cell.height < textHeight(1, smallest)) return null;
  const longest = [...new Set(words.flat())].sort((a, b) => b.length - a.length).filter((word, _, [first]) => word.length === first.length);
  for (let size = LARGEST_NAME; size >= smallest; size--) {
    const font = fontOf(size);
    if (cell.height >= textHeight(1, size) && widestOf(longest, font) + EDGE <= cell.width) return { text: words, texttemplate: '%{text}', textfont: font };
  }
  return null;
}

/** Lines as a label of Plotly's. */
const writtenOn = lines => lines.map(escapeHtml).join('<br>');

/**
 * The axis of a frame's names, as Plotly's: a category at each place, by its
 * name as the traces give it (HTML text).
 *
 * @param {string[]} names - Every name of the axis
 * @param {GridAxisNames} named
 * @param {[number, number]} domain - The marks' part of the plot area
 * @returns {Object}
 */
export function gridAxis(names, { font, angle, shown, lines, title }, domain) {
  return {
    title, type: 'category', automargin: false, fixedrange: false, showgrid: false, zeroline: false, domain,
    ticks: 'outside', ticklen: TICK, tickangle: angle, tickfont: { ...font, color: getPlotTheme().text },
    tickmode: 'array', tickvals: shown.map(at => escapeHtml(names[at])), ticktext: lines.map(writtenOn),
  };
}

/**
 * The axis of a frame's numbers (`Grid.measure`), as Plotly's.
 *
 * @param {GridAxisNames} columns - The frame's, whose title says what the numbers are
 * @param {[number, number]} domain - The marks' part of the plot area
 * @param {[number, number]} range
 * @returns {Object}
 */
export function measureAxis({ title }, domain, range) {
  const theme = getPlotTheme();
  return {
    type: 'linear', domain, range, automargin: false, fixedrange: false, zeroline: true, zerolinecolor: theme.axisLine, gridcolor: theme.grid,
    tickfont: { ...fontOf(KEY_LABEL), color: theme.textMuted }, nticks: 5,
    title,
  };
}

/**
 * The axis of a frame's names by their places (`GridAxisNames.places`), for
 * marks drawn at them: an axis by name would draw a name that stands twice (a
 * gene in two sets, a condition of every cell type) once.
 *
 * @param {GridAxisNames} named
 * @param {[number, number]} domain - The marks' part of the plot area
 * @param {{fromTop?: boolean}} [options] - Rows, whose first is the highest
 * @returns {Object}
 */
export function placeAxis({ font, angle, shown, lines, places, range, title }, domain, { fromTop = false } = {}) {
  return {
    title, type: 'linear', automargin: false, fixedrange: false, showgrid: false, zeroline: false, domain, range: fromTop ? [range[1], range[0]] : [...range],
    ticks: 'outside', ticklen: TICK, tickangle: angle, tickfont: { ...font, color: getPlotTheme().text }, ticklabeloverflow: 'allow',
    tickmode: 'array', tickvals: shown.map(at => places[at]), ticktext: lines.map(writtenOn),
  };
}
