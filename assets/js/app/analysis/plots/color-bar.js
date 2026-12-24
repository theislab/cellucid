/**
 * What a color bar says of the values a heatmap draws: the range its colors
 * run over, its middle, and the numbers beside it.
 *
 * @module plots/color-bar
 */

import { DIVERGING_PLOT_COLOR_SCALES } from '../shared/plot-theme.js';
import { ContractError } from '../../../utils/errors.js';
import { formatSignificant } from '../../../utils/format-units.js';

/** The color range a heatmap is drawn over: its values', the z-score's usual, or the one given. */
export function colorRangeOf(rangeMode, zmin, zmax) {
  if (rangeMode === 'auto') return { zauto: true };
  if (rangeMode === 'zscore') return { zauto: false, zmin: -3, zmax: 3 };
  if (!Number.isFinite(zmin) || !Number.isFinite(zmax)) {
    throw new ContractError('heatmap-fixed-range', 'Fixed heatmap range requires finite zmin and zmax');
  }
  if (zmin >= zmax) {
    throw Object.assign(new RangeError('Fixed heatmap range requires zmin less than zmax'), { code: 'heatmap-fixed-range-order' });
  }
  return { zauto: false, zmin, zmax };
}

/** The least share of the color bar between two of its numbers: 16 px of a panel's 110, where "-0.25" and "0" stand clear. */
const LEAST_TICK_SHARE = 0.15;

/**
 * What the drawn values say of the color bar.
 *
 * Its middle: a diverging scale (`RdBu`) over an automatic range of values on
 * both sides of 0 is centered on 0 (Plotly's `zmid`), so its neutral middle
 * is 0 and not the range's midpoint, as the canvas centers one
 * (`color-manager.js` `computeContinuousDomain`).
 *
 * Its numbers: both ends of the range it draws, and 0 between them, so a
 * reader tells the high end from the low one on a bar too short for Plotly's
 * own ticks (which can leave "0" alone). A 0 closer to an end than their two
 * numbers are wide is left out: the end already says it. An automatic range
 * is the drawn values' least and largest, made even about a `zmid` as Plotly
 * makes it. An end of a range that was set (the z-score's, a fixed one) with
 * values past it says so ("≥ 3"): they have its color. A number below 0 has
 * the minus sign Plotly writes on the axes.
 *
 * @param {string} colorscale
 * @param {ReturnType<typeof colorRangeOf>} colorRange
 * @param {Array<ArrayLike<number|null>>} rows - the values drawn
 * @param {(value: number) => string} [words] - How the bar writes a number
 * @returns {{middle: {zmid?: 0}, ticks: {tickmode?: 'array', tickvals?: number[], ticktext?: string[]}}}
 */
export function colorBarOf(colorscale, colorRange, rows, words = value => formatSignificant(value, 2)) {
  const number = value => words(value).replace(/^-/, '−');
  let least = Infinity;
  let most = -Infinity;
  for (const row of rows) {
    for (const value of row) {
      if (!Number.isFinite(value)) continue;
      if (value < least) least = value;
      if (value > most) most = value;
    }
  }
  let low = colorRange.zmin ?? least;
  let high = colorRange.zmax ?? most;
  let middle = {};
  if (colorRange.zauto === true) {
    if (low < 0 && high > 0 && DIVERGING_PLOT_COLOR_SCALES.has(colorscale)) {
      middle = { zmid: 0 };
      high = Math.max(-low, high);
      low = -high;
    }
  }
  // One value everywhere is the bar's one number; Plotly's own would be those around it.
  if (!(high > low)) return { middle, ticks: Number.isFinite(low) ? { tickmode: 'array', tickvals: [low], ticktext: [number(low)] } : {} };
  const zeroApart = Math.min(-low, high) >= LEAST_TICK_SHARE * (high - low);
  const tickvals = zeroApart ? [low, 0, high] : [low, high];
  return { middle, ticks: { tickmode: 'array', tickvals, ticktext: tickvals.map(value => `${value === low && least < low ? '≤ ' : value === high && most > high ? '≥ ' : ''}${number(value)}`) } };
}
