/**
 * Draws what a person writes on a plot (`shared/plot-name-options.js`): its
 * title, the names of its axes, and where they begin and end.
 *
 * A title stands over the plot, which is laid out in the box under it
 * (`boxUnderTitle`) as if that were the figure: nothing a plot places in its
 * margins (a legend, a toolbar's room, brackets) meets the title, and no plot
 * type knows of it.
 *
 * @module analysis/plots/plot-names
 */

import { escapeHtml } from '../../utils/dom-utils.js';
import { axisTakes } from '../shared/plot-name-options.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { isOnPaper } from './plot-paper.js';
import { cutToRoom, linesWithin, textHeight } from './text-measure.js';

/** The room over a title and under it, in px. */
const TITLE_ROOM = Object.freeze({ over: 4, under: 4 });
/** The height of a capital, as a share of its font's size. */
const CAPITAL_SHARE = 0.73;
/** Left free at each end of a title's lines, in px. */
const TITLE_SIDE = 4;
/** The most of a figure's height its title takes; what is longer ends in "…". */
const TITLE_SHARE = 1 / 5;

/** What was typed, on one line. */
const wordsOf = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

const axisNamesOf = options => ({ x: wordsOf(options?.xName), y: wordsOf(options?.yName) });

/**
 * A plot's options with the line a plot type writes under its title
 * (`subtitleOf` of its definition), for every function here that asks the room
 * of what stands over a plot.
 *
 * @template {Object} O
 * @param {{subtitleOf?: (pageData: any, options: O) => string}} definition
 * @param {any} pageData
 * @param {O} options
 * @returns {O & {subtitle: string}}
 */
export const withSubtitle = (definition, pageData, options) => ({ ...options, subtitle: definition.subtitleOf?.(pageData, options) ?? '' });

/** The size of the line under a title, in px. */
const SUBTITLE_SIZE = 10;

/** A title's lines in a figure of this size, with those under it, and the room they take there; null for none. */
function titleIn(options, { width, height }) {
  const words = wordsOf(options?.title);
  const under = options?.subtitle ?? '';
  if ((words === '' && under === '') || !(width > 0) || !(height > 0)) return null;
  const { fontFamily: family, titleFontSize, textStrong, textMuted } = getPlotTheme();
  const small = { family, size: SUBTITLE_SIZE };
  const font = words === '' ? small : { family, size: titleFontSize + 1 };
  const most = Math.max(1, Math.floor(height * TITLE_SHARE / textHeight(1, font.size)));
  const room = width - 2 * TITLE_SIDE;
  const whole = linesWithin(words, font, room);
  const lines = words === '' ? [] : (whole.length <= most ? whole : [...whole.slice(0, most - 1), whole.slice(most - 1).join('')])
    .map(line => escapeHtml(cutToRoom(line.trim(), font, room)));
  // What stands under a title is read with the plot: it is never cut.
  const muted = `font-size:${SUBTITLE_SIZE}px;color:${textMuted}`;
  if (under !== '') lines.push(...linesWithin(under, small, room).map(line => `<span style="${muted}">${escapeHtml(line)}</span>`));
  return { lines, font: { ...font, color: textStrong }, height: TITLE_ROOM.over + Math.ceil(textHeight(lines.length, font.size)) + TITLE_ROOM.under };
}

/**
 * The box a plot is laid out in: the figure's, less what its title takes.
 *
 * @param {{width: number, height: number, onPaper: boolean}} figure
 * @param {Object} options - The plot's
 * @returns {{width: number, height: number, onPaper: boolean, axisNames: {x: string, y: string}}}
 *   `axisNames`: what is written of its axes, for a plot type that writes it itself (`writesAxisNames`)
 */
export function boxUnderTitle(figure, options) {
  return {
    ...figure,
    height: figure.height - (titleIn(options, figure)?.height ?? 0),
    axisNames: axisNamesOf(options),
  };
}

/**
 * The room a plot takes in a panel of a width, its title's included: for a
 * panel that is as high as its plot needs.
 *
 * @template {{height: number}} Room
 * @param {Object} options - The plot's
 * @param {number} width
 * @param {(box: {width: number, axisNames: {x: string, y: string}}) => Room|null} roomOf - The plot's own room; null for one that asks for none
 * @returns {Room|null}
 */
export function roomWithTitle(options, width, roomOf) {
  const room = roomOf({ width, axisNames: axisNamesOf(options) });
  if (room === null) return null;
  const title = titleIn(options, { width, height: room.height / (1 - TITLE_SHARE) })?.height ?? 0;
  return { ...room, height: room.height + title };
}

/**
 * The box of the element a plot is drawn in, less what its title takes.
 *
 * @param {HTMLElement} element
 * @param {Object} options
 */
export function boxOfPlot(element, options) {
  return boxUnderTitle({ width: element.clientWidth, height: element.clientHeight, onPaper: isOnPaper(element) }, options);
}

/**
 * An end of an axis as Plotly takes it, from the number read on it: a share
 * of an axis in percent is written in percent. Null for one left to the plot,
 * as zero and less is on a log scale.
 */
function endOf(value, { type, tickformat }) {
  if (!Number.isFinite(value)) return null;
  const end = typeof tickformat === 'string' && tickformat.endsWith('%') ? value / 100 : value;
  if (type !== 'log') return end;
  return end > 0 ? Math.log10(end) : null;
}

/** The axes of a side as a person sees them: one, or that of each panel; not those a line or a tree is drawn on. */
const axesOf = (layout, side) => {
  const drawn = Object.keys(layout).filter(key => key.startsWith(`${side}axis`) && layout[key]?.visible !== false && layout[key]?.overlaying === undefined);
  return drawn.length === 0 ? [`${side}axis`] : drawn;
};

/**
 * Write the names and the ends a person gave on a layout's axes: the names
 * unless the plot has written them itself, in the room it leaves them
 * (`writesAxisNames` of its type; `axisNames` of its box), and the ends on the
 * axis of every panel. The ends are said in its `meta.cellucidEnds` too, by
 * axis: a zoom made before others were written is not kept (`plot-view.js`
 * `keepView`).
 *
 * @param {Object} layout - Changed in place
 * @param {{axes?: Object, writesAxisNames?: (pageData: *, options: Object) => boolean}} definition - The plot type
 * @param {Object} options
 * @param {*} [pageData] - Of a type that writes them itself
 */
export function nameAxes(layout, { axes, writesAxisNames }, options, pageData) {
  const { titleFontSize: size, text: color } = getPlotTheme();
  const written = writesAxisNames?.(pageData, options) === true;
  for (const side of ['x', 'y']) {
    const takes = axisTakes(axes, side, options);
    if (takes === null) continue;
    const name = wordsOf(options[`${side}Name`]);
    if (name !== '' && !written) {
      const axis = layout[`${side}axis`] ??= {};
      axis.title = { font: { size, color }, ...(typeof axis.title === 'object' ? axis.title : {}), text: escapeHtml(name) };
    }
    if (takes !== 'limits') continue;
    for (const key of axesOf(layout, side)) {
      const axis = layout[key] ??= {};
      const ends = [endOf(options[`${side}From`], axis), endOf(options[`${side}To`], axis)];
      if (ends.every(end => end === null)) continue;
      const range = ends.map((end, at) => end ?? axis.range?.[at] ?? null);
      if (range.includes(null)) {
        // One end written, the other where the marks end: a range of one end is lost once the plot is laid out again.
        const [minallowed, maxallowed] = range;
        axis.autorangeoptions = minallowed === null ? { maxallowed } : { minallowed };
      } else {
        axis.range = range;
        delete axis.autorange;
      }
      layout.meta = { ...layout.meta, cellucidEnds: { ...layout.meta?.cellucidEnds, [key]: ends } };
    }
  }
}

/**
 * Write a plot's title over it: the last thing done to a layout, whose
 * margins are the box's under it. `meta.cellucidTitleRoom` says its height.
 *
 * @param {Object} layout - Changed in place
 * @param {Object} options
 * @param {HTMLElement} element - What the plot is drawn in
 */
export function titleOver(layout, options, element) {
  const title = titleIn(options, { width: element.clientWidth, height: element.clientHeight });
  // The plot's toolbar stands at the top of the plot, under its title.
  element.style.setProperty('--plot-title-room', `${title?.height ?? 0}px`);
  if (title === null) return;
  layout.title = {
    text: title.lines.join('<br>'), font: title.font,
    xref: 'container', x: 0.5, xanchor: 'center',
    // The first line's letters stand on this line, by px from the top: Plotly hangs a title from its top as one line only.
    yref: 'container', y: 1, yanchor: 'bottom', pad: { b: -(TITLE_ROOM.over + CAPITAL_SHARE * title.font.size) },
  };
  layout.margin = { ...layout.margin, t: (layout.margin?.t ?? 0) + title.height };
  layout.meta = { ...layout.meta, cellucidTitleRoom: title.height };
  if (layout.meta.cellucidLegendRoom !== undefined) layout.meta.cellucidLegendRoom += title.height;
}
