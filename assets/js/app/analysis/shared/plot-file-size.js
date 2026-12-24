/**
 * The printed size of a plot's image file.
 *
 * A plot is saved as a figure's panel is printed: at a width and a height in
 * millimetres, laid out in the px its text is set in on the page
 * (`PLOT_FILE_PX_PER_INCH`), so its 9 to 12 px text prints at 5.25 to 7 pt
 * whatever the size, and a PNG says its resolution. One size for every
 * plot of the page, set beside the PNG, SVG and PDF buttons of any of them
 * (`ui/components/export.js`) and read by an agent's export
 * (`analysis.export`), which may ask for another.
 *
 * @module analysis/shared/plot-file-size
 */

import { FIGURE_WIDTH_PRESETS } from '../../exports/figure/figure-size.js';
import { FIGURE_EXPORT_DPIS } from '../../exports/figure/session-settings.js';
import { requireExactKeys } from '../../../utils/exact-record.js';
import { createListenerSet } from '../../../utils/listener-set.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * @typedef {{width: number, height: number, dpi: number}} PlotFileSize - `width` and `height` in millimetres, `dpi`
 *   a PNG's resolution in dots per inch (one of Figure export's, `FIGURE_EXPORT_DPIS`)
 */

/**
 * A plot's image file (`plots/plot-file.js`).
 * @typedef {Object} PlotFile
 * @property {Blob} image
 * @property {number} width - Its printed width, in whole millimetres
 * @property {number} height
 * @property {boolean} larger - Whether it is larger than asked, as its plot needs the room
 * @property {string|null} note - What the plot leaves out at this size, as it says on the page (`layout.meta.cellucidNote`)
 */

/**
 * The layout px an inch of a plot's file: a plot's largest text, 12 px (a
 * title, an axis's name), is 7 pt there, the most journals take, and its
 * smallest on paper, 9 px (`plots/plot-paper.js`), 5.25 pt, over the 5 pt
 * they take at least.
 */
export const PLOT_FILE_PX_PER_INCH = 12 / (7 / 72);

/** A journal's double column at 3:2, near the expanded view's own plot, at the resolution journals ask of figures. */
const DEFAULT_SIZE = Object.freeze({ width: FIGURE_WIDTH_PRESETS['double-column'], height: 122, dpi: 300 });

/**
 * A plot file's size, checked whole.
 *
 * @param {PlotFileSize} size
 * @returns {PlotFileSize}
 */
export function requirePlotFileSize(size) {
  requireExactKeys(size, ['dpi', 'height', 'width'], 'A plot file size');
  for (const side of ['width', 'height']) {
    if (!Number.isFinite(size[side]) || size[side] <= 0) throw new ContractError('plot-file-size', `A plot file's ${side} is a positive number of millimetres`);
  }
  if (!FIGURE_EXPORT_DPIS.includes(size.dpi)) throw new ContractError('plot-file-size', `A plot file's resolution is one of ${FIGURE_EXPORT_DPIS.join(', ')} dpi`);
  return size;
}

/**
 * The size a plot's file is laid out at, in whole layout px.
 *
 * @param {PlotFileSize} size
 * @returns {{width: number, height: number}}
 */
export function plotFilePx({ width, height }) {
  const px = mm => Math.max(1, Math.round((mm / 25.4) * PLOT_FILE_PX_PER_INCH));
  return { width: px(width), height: px(height) };
}

/** What a length of a plot's file, in layout px, prints at in millimetres. @param {number} px @returns {number} */
export const mmOfPlotFilePx = px => (px / PLOT_FILE_PX_PER_INCH) * 25.4;

/** @type {PlotFileSize} */
let current = DEFAULT_SIZE;
const listeners = createListenerSet('the plot file size changed');

/** The size plots are saved at now. @returns {PlotFileSize} */
export function plotFileSize() {
  return current;
}

/** Save plots at `size` from now on. @param {PlotFileSize} size */
export function setPlotFileSize(size) {
  current = Object.freeze({ ...requirePlotFileSize(size) });
  listeners.notify(current);
}

/** Hear the size change; returns what stops it. @param {(size: PlotFileSize) => void} listener */
export function onPlotFileSize(listener) {
  return listeners.add(listener);
}
