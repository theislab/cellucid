/**
 * What colours a view's cells, as the density ink needs to know it, and the
 * mix its ink is drawn in (`INK_MIXES`). The renderer keeps one coloring a
 * view; the figure export reads the same record, so a figure inks as the
 * screen does.
 *
 * - `{field: 'none'}`: no field colours the cells (each is the neutral
 *   grey): the ink is the theme's (`neutralInkColor`).
 * - `{field: 'categorical'}`: a category's colour per cell: the ink is their
 *   mean colour (`colors`), always.
 * - `{field: 'continuous', cells, colorMap, readValues}`: a continuous field
 *   drawn through a colour map: the ink is the map at the cells' mean
 *   position on it (`values`, the default) or, by the person's choice, their
 *   mean colour (`colors`). `colorMap` holds the map's stops (sRGB, 0..1,
 *   evenly spaced from 0 to 1, as `data/palettes.js` holds them);
 *   `readValues()` answers each of the `cells` cells' position on the map
 *   (0..1, one float a cell in source order; a cell drawn grey or not read
 *   may hold any value: its ink is in a lower layer). It is read only when
 *   the ink draws values, so a coloring costs nothing until then. A view of
 *   another number of cells is not described by it (`inkMixOf`).
 *
 * @module rendering/ink/ink-coloring
 */

import { INK_MIXES } from './ink-shaders.js';

/**
 * @typedef {{field: 'none'} | {field: 'categorical'} | {
 *   field: 'continuous',
 *   cells: number,
 *   colorMap: ReadonlyArray<ReadonlyArray<number>>,
 *   readValues: () => Float32Array,
 * }} InkColoring
 */

/** The coloring of a view no coloring was published for: its colours mix. */
export const CATEGORICAL_INK_COLORING = Object.freeze({ field: 'categorical' });

/** The coloring of a view no field colours. */
export const NEUTRAL_INK_COLORING = Object.freeze({ field: 'none' });

/** The continuous colorings `requireInkColoring` made. */
const CHECKED_COLORINGS = new WeakSet();

/**
 * The coloring checked and frozen (its stops copied, its reader kept); a
 * coloring it made already is answered as is, so one record keeps one
 * identity from the state to the renderer.
 *
 * @param {unknown} coloring
 * @returns {Readonly<InkColoring>}
 */
export function requireInkColoring(coloring) {
  if (coloring === null || typeof coloring !== 'object') {
    throw new TypeError('An ink coloring is {field: "none" | "categorical" | "continuous", ...}.');
  }
  if (CHECKED_COLORINGS.has(coloring)) return /** @type {Readonly<InkColoring>} */ (coloring);
  const { field } = /** @type {{field?: unknown}} */ (coloring);
  if (field === 'none') return NEUTRAL_INK_COLORING;
  if (field === 'categorical') return CATEGORICAL_INK_COLORING;
  if (field !== 'continuous') {
    throw new RangeError(`An ink coloring's field is "none", "categorical" or "continuous", not ${String(field)}.`);
  }
  const { cells, colorMap, readValues } = /** @type {{cells?: unknown, colorMap?: unknown, readValues?: unknown}} */ (coloring);
  if (!Number.isSafeInteger(cells) || /** @type {number} */ (cells) < 0) {
    throw new RangeError(`A continuous ink coloring names the cells it describes, a whole number, not ${String(cells)}.`);
  }
  if (typeof readValues !== 'function') {
    throw new TypeError('A continuous ink coloring reads its cells\' positions on the colour map through readValues().');
  }
  if (!Array.isArray(colorMap) || colorMap.length < 2) {
    throw new TypeError('A continuous ink coloring\'s colour map is two stops or more.');
  }
  const stops = colorMap.map((stop, index) => {
    if (stop === null || typeof stop !== 'object' || stop.length !== 3) {
      throw new TypeError(`Colour map stop ${index} is three channels from 0 to 1.`);
    }
    const rgb = Array.from(/** @type {ArrayLike<number>} */ (stop));
    if (!rgb.every(channel => channel >= 0 && channel <= 1)) {
      throw new RangeError(`Colour map stop ${index} has a channel outside 0 to 1.`);
    }
    return Object.freeze(rgb);
  });
  const checked = Object.freeze({
    field: 'continuous',
    cells: /** @type {number} */ (cells),
    colorMap: Object.freeze(stops),
    readValues: /** @type {() => Float32Array} */ (readValues),
  });
  CHECKED_COLORINGS.add(checked);
  return checked;
}

/**
 * The mix the ink of a view of `cells` cells is drawn in: the person's
 * (`mix`) for a continuous field of those cells, the mean colour for any
 * other (and for a coloring published for other cells).
 *
 * @param {Readonly<InkColoring>} coloring
 * @param {keyof typeof INK_MIXES} mix
 * @param {number} cells
 * @returns {keyof typeof INK_MIXES}
 */
export function inkMixOf(coloring, mix, cells) {
  return coloring.field === 'continuous' && coloring.cells === cells ? mix : 'colors';
}

/**
 * A mix the person may choose (`INK_MIXES`), checked.
 *
 * @param {unknown} mix
 * @returns {keyof typeof INK_MIXES}
 */
export function requireInkMix(mix) {
  if (typeof mix !== 'string' || !Object.hasOwn(INK_MIXES, mix)) {
    throw new RangeError(`The ink mixes ${Object.keys(INK_MIXES).map(name => `"${name}"`).join(' or ')}, not ${String(mix)}.`);
  }
  return /** @type {keyof typeof INK_MIXES} */ (mix);
}

/**
 * An ink strength, checked: finite and above 0 (1 puts the typical cell at
 * `TYPICAL_INK`).
 *
 * @param {unknown} strength
 * @returns {number}
 */
export function requireInkStrength(strength) {
  if (typeof strength !== 'number' || !(Number.isFinite(strength) && strength > 0)) {
    throw new RangeError(`The ink's strength is a finite number above 0, not ${String(strength)}.`);
  }
  return strength;
}

/**
 * The mix a new viewer inks a continuous field in: its values, so the ink is
 * a colour the legend has.
 */
export const DEFAULT_INK_MIX = 'values';

/** The strength a new viewer inks with. */
export const DEFAULT_INK_STRENGTH = 1;
