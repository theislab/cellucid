/**
 * The size text takes when Plotly draws it, measured before the plot is
 * drawn: a layout that places labels, legends and color bars side by side
 * reserves the room each one needs instead of guessing it from a character
 * count, so no label lands on another at any size of the plot.
 *
 * Plotly draws SVG text in the font a layout names; the canvas measures the
 * same font, so the widths agree to a fraction of a pixel.
 *
 * @module plots/text-measure
 */

import { escapeHtml } from '../../utils/dom-utils.js';
import { nameParts, shortNames } from '../../../utils/short-names.js';

/** Plotly's spacing of the lines of one text (`svg_text_utils` LINE_SPACING). */
const PLOTLY_LINE_SPACING = 1.3;

/** @type {CanvasRenderingContext2D|null} */
let context = null;

/**
 * What has been measured since the page's thread was last free, by font: the
 * width of each text, and the names of each list as a room holds them; and
 * of each list, what its names are cut by. A layout tries sizes and places
 * until one fits, and asks the same of the same names each time
 * (37_decisions_analysis.md, `analysis-measured-once`). None is kept past that:
 * a font may arrive once the thread is free, and gives a text another width.
 *
 * @typedef {{size: number, family: string, weight: 'normal'|'bold', widths: Map<string, number>,
 *   names: WeakMap<ReadonlyArray<string>, Map<string, ReadonlyArray<string>>>}} MeasuredFont
 * @type {MeasuredFont[]}
 */
let measured = [];
/** @type {WeakMap<ReadonlyArray<string>, import('../../../utils/short-names.js').NamePart[][]>} */
let parts = new WeakMap();
/** The one asked for last, whose font the context has: setting a font parses it, a cost every measured label would pay. @type {MeasuredFont|null} */
let last = null;

/** @param {{size: number, family: string, weight?: 'normal'|'bold'}} font @returns {MeasuredFont} */
function measuredIn({ size, family, weight = 'normal' }) {
  const same = font => font.size === size && font.family === family && font.weight === weight;
  if (last !== null && same(last)) return last;
  if (measured.length === 0) queueMicrotask(() => { [measured, parts, last] = [[], new WeakMap(), null]; });
  last = measured.find(same) ?? null;
  if (last === null) measured.push(last = { size, family, weight, widths: new Map(), names: new WeakMap() });
  context ??= document.createElement('canvas').getContext('2d');
  context.font = `${weight} ${size}px ${family}`;
  return last;
}

/**
 * The width of one line of text, in CSS pixels.
 *
 * @param {string} text
 * @param {{size: number, family: string, weight?: 'normal'|'bold'}} font
 * @returns {number}
 */
export function textWidth(text, font) {
  const { widths } = measuredIn(font);
  let width = widths.get(text);
  if (width === undefined) widths.set(text, width = context.measureText(text).width);
  return width;
}

/**
 * The height of `lines` lines of text in one Plotly label, in CSS pixels.
 *
 * @param {number} lines
 * @param {number} size - The font size in px
 */
export function textHeight(lines, size) {
  return lines * size * PLOTLY_LINE_SPACING;
}

/**
 * The room one name takes beside the next (a row's, or a column's turned to
 * run down): a line as Plotly spaces it, to a whole pixel. The cells its
 * letters are drawn in are lower than that in every engine, so names a slot
 * apart have air between them (measured: 37_decisions_analysis.md).
 *
 * @param {{size: number}} font
 * @returns {number}
 */
export function nameSlot({ size }) {
  return Math.ceil(textHeight(1, size));
}

/**
 * The widest of some one-line labels, in CSS pixels; 0 for none.
 *
 * @param {ReadonlyArray<string>} labels
 * @param {{size: number, family: string}} font
 * @returns {number}
 */
export function widestOf(labels, font) {
  return labels.reduce((widest, label) => Math.max(widest, textWidth(label, font)), 0);
}

/**
 * A label that stands alone, as much of it as `room` px holds: its end cut
 * to "…" where it holds less than the whole. Names of a list are cut by
 * `namesWithin`.
 *
 * @param {string} label
 * @param {{size: number, family: string}} font
 * @param {number} room
 * @returns {string}
 */
export function cutToRoom(label, font, room) {
  if (textWidth(label, font) <= room) return label;
  let kept = 0;
  let past = label.length;
  while (past - kept > 1) {
    const middle = (kept + past) >> 1;
    if (textWidth(`${label.slice(0, middle).trimEnd()}…`, font) <= room) kept = middle;
    else past = middle;
  }
  return `${label.slice(0, kept).trimEnd()}…`;
}

/** What the names of a list are cut by, made once (`nameParts`). */
function partsOf(names) {
  if (!parts.has(names)) parts.set(names, nameParts(names));
  return parts.get(names);
}

/**
 * The names of a list, an axis's or a row of panels', each within `room` px:
 * one that is longer is cut where it is like the others and keeps what tells
 * it apart, and its end only where that alone is longer than the room.
 *
 * @param {ReadonlyArray<string>} names - The whole list, as read
 * @param {{size: number, family: string, weight?: 'normal'|'bold'}} font
 * @param {number|ReadonlyArray<number>} room - By place where they differ
 * @returns {ReadonlyArray<string>}
 */
export function namesWithin(names, font, room) {
  const lists = measuredIn(font).names;
  if (!lists.has(names)) lists.set(names, new Map());
  const within = lists.get(names);
  const rooms = String(room);
  if (!within.has(rooms)) {
    within.set(rooms, shortNames(names, room, text => textWidth(text, font), partsOf).map((name, place) => cutToRoom(name, font, typeof room === 'number' ? room : room[place])));
  }
  return within.get(rooms);
}

/**
 * A label on as many lines as keep each within `room` px, broken after a
 * space (not a no-break one), an underscore or a hyphen and before a bracket
 * (a column of a table: `fates[Beta]`), the dot between two parts of a label
 * on the line of the first; a part longer than the room is a line of its own.
 *
 * @param {string} label
 * @param {{size: number, family: string, weight?: 'normal'|'bold'}} font
 * @param {number} room
 * @returns {string[]}
 */
export function linesWithin(label, font, room) {
  const lines = [''];
  for (const part of label.match(/\[?(?:[^\s_[-]|\u00a0)+(?:\s+·(?=\s))?[\s_-]*|[\s_[-]+/g) ?? []) {
    const longer = lines[lines.length - 1] + part;
    if (longer === part || textWidth(longer.trimEnd(), font) <= room) lines[lines.length - 1] = longer;
    else lines.push(part);
  }
  return lines.map(line => line.trimEnd());
}

/** The least room above a plot's marks, in px: its toolbar stands there, clear of the first row. */
export const TOOLBAR_ROOM = 30;

/** A figure's credit, in px: its font, and the room it takes under everything else. */
const CREDIT_SIZE = 9;
export const CREDIT_ROOM = 14;

/**
 * Whose data a figure was made with, small at its foot, as a layout's
 * annotation: whole where it has room, else cut.
 *
 * @param {string} credit
 * @param {{fontFamily: string, textMuted: string}} theme
 * @param {{width: number, margin: {r: number, b: number}}} frame - The figure's width and its margins, `CREDIT_ROOM` in the lower one
 */
export function creditAnnotation(credit, theme, { width, margin }) {
  const font = { family: theme.fontFamily, size: CREDIT_SIZE, color: theme.textMuted };
  // Written from its right edge (`align`): an exported figure is read in the fonts its reader has.
  return {
    xref: 'paper', yref: 'paper', showarrow: false, x: 1, xanchor: 'right', align: 'right', xshift: margin.r - 4, y: 0, yanchor: 'bottom', yshift: 2 - margin.b,
    text: escapeHtml(cutToRoom(credit, font, width - 8)), font,
  };
}
