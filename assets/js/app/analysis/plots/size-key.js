/**
 * The key of a plot whose dots say something by their size: one dot for each
 * step of the scale, with its label, under the scale's title.
 *
 * A plot hands over the diameters its own dots have at each step, made with
 * the largest dot it draws with, and the key draws those: a reader compares
 * the two by eye, so a key's dot of another size than the plot's of the same
 * value is a wrong number. Where the key has too little room it shows fewer
 * steps, and never a smaller dot.
 *
 * It is laid out down a column beside the plot, or in a row above it, in px.
 *
 * @module plots/size-key
 */

import { textHeight, textWidth, widestOf } from './text-measure.js';

/** Between a dot and its label: down a column, and in a row. */
const LABEL_GAP = Object.freeze({ down: 4, across: 2 });
/** What a row of the column leaves between one dot, or one label with its frame, and the next. */
const ROW_AIR = 3;
/** Between one step and the next in a row: where there is room, and the least. */
const STEP_GAP = 8;
const LEAST_STEP_GAP = 2;
/** Between the title and the first dot. */
const TITLE_GAP = 4;
/** A dot's outline, the plot's (`marker.line.width`) and the key's: both are as large to the eye. */
export const DOT_OUTLINE = 0.5;

/**
 * @typedef {Object} SizeKeyStep
 * @property {number} diameter - As the plot draws a dot of this value, in px
 * @property {string} label
 */

/**
 * @typedef {Object} SizeKey - In px from its left and upper corner
 * @property {string[]} title - Its lines
 * @property {Array<SizeKeyStep & {x: number, y: number, labelX: number}>} entries -
 *   Each dot's centre, and where its label starts
 * @property {number} width
 * @property {number} height
 */

/** The steps a key may show, the most first: all; every other, down from the largest; the two ends; the largest. */
const choicesOf = steps => [
  steps,
  steps.filter((_, index) => (steps.length - 1 - index) % 2 === 0),
  steps.filter((_, index) => index === 0 || index === steps.length - 1),
  steps.slice(-1),
];

const titleHeightOf = (title, font) => Math.ceil(textHeight(title.length, font.size)) + TITLE_GAP;

function column(title, steps, { title: titleFont, label: labelFont }) {
  const line = Math.ceil(textHeight(1, labelFont.size));
  const widest = steps.reduce((most, { diameter }) => Math.max(most, diameter), 0);
  const labelX = widest + LABEL_GAP.down;
  let height = titleHeightOf(title, titleFont);
  const entries = steps.map(({ diameter, label }) => {
    const row = Math.max(line, Math.ceil(diameter)) + ROW_AIR;
    height += row;
    return { diameter, label, x: widest / 2, y: height - row / 2, labelX };
  });
  return { title, entries, width: Math.max(widestOf(title, titleFont), labelX + widestOf(steps.map(step => step.label), labelFont)), height };
}

function row(title, steps, { title: titleFont, label: labelFont }, room) {
  const taken = steps.map(({ diameter, label }) => diameter + LABEL_GAP.across + textWidth(label, labelFont));
  const sum = taken.reduce((total, each) => total + each, 0);
  const between = Math.max(1, steps.length - 1);
  // A little apart, or as near as the room asks.
  const apart = Math.max(LEAST_STEP_GAP, Math.min(STEP_GAP, (room - sum) / between));
  const top = titleHeightOf(title, titleFont);
  const high = Math.max(Math.ceil(textHeight(1, labelFont.size)), ...steps.map(({ diameter }) => Math.ceil(diameter)));
  let across = 0;
  const entries = steps.map(({ diameter, label }, index) => {
    const x = across + diameter / 2;
    const labelX = across + diameter + LABEL_GAP.across;
    across += taken[index] + apart;
    return { diameter, label, x, y: top + high / 2, labelX };
  });
  return { title, entries, width: Math.max(widestOf(title, titleFont), across - apart), height: top + high };
}

/**
 * The key of a size scale, with as many of its steps as its room holds, the
 * largest always among them.
 *
 * @param {string[]} title - Its lines
 * @param {ReadonlyArray<SizeKeyStep>} steps - From the smallest dot to the largest
 * @param {object} place
 * @param {'down'|'across'} place.direction
 * @param {number} place.room - The height of the column, or the width of the row
 * @param {{title: {size: number, family: string}, label: {size: number, family: string}}} place.fonts
 * @returns {SizeKey}
 */
export function sizeKey(title, steps, { direction, room, fonts }) {
  let key = null;
  for (const shown of choicesOf(steps)) {
    key = direction === 'down' ? column(title, shown, fonts) : row(title, shown, fonts, room);
    if ((direction === 'down' ? key.height : key.width) <= room) break;
  }
  return key;
}

/** The least height of a column that shows a scale: its smallest and its largest step. */
export const leastSizeKeyHeight = (title, steps, fonts) => column(title, choicesOf(steps)[2], fonts).height;

/**
 * A key as a layout's shapes and annotations.
 *
 * @param {SizeKey} key
 * @param {{x: 0|1, left: number, top: number}} corner - Its left and upper corner, in px from the plot's left (`x: 0`)
 *   or right edge (`x: 1`) and down from its upper one
 * @param {{fonts: Object, theme: {text: string}, escape: (text: string) => string}} style
 * @returns {{shapes: Object[], annotations: Object[]}}
 */
export function sizeKeyMarks(key, { x, left, top }, { fonts, theme, escape }) {
  const text = (words, font, xshift, yshift, yanchor) => ({
    xref: 'paper', yref: 'paper', x, y: 1, xanchor: 'left', yanchor, align: 'left', showarrow: false,
    xshift, yshift, text: words, font: { ...font, color: theme.text },
  });
  return {
    shapes: key.entries.map(entry => {
      const across = left + entry.x;
      const down = top + entry.y;
      const radius = entry.diameter / 2;
      return {
        type: 'circle', xref: 'paper', yref: 'paper', xsizemode: 'pixel', ysizemode: 'pixel', xanchor: x, yanchor: 1,
        x0: across - radius, x1: across + radius, y0: -down - radius, y1: -down + radius,
        fillcolor: theme.textMuted, line: { width: DOT_OUTLINE, color: theme.axisLine },
      };
    }),
    annotations: [
      text(key.title.map(escape).join('<br>'), fonts.title, left, -top, 'top'),
      ...key.entries.map(entry => text(escape(entry.label), fonts.label, left + entry.labelX, -(top + entry.y), 'middle')),
    ],
  };
}
