/**
 * The ink a drawn point deposits (`u_inkWeight`), so a view's ink holds the
 * mass of every cell whichever level of detail draws it, and the share of
 * the cells that are read (`InkPass.end`'s `readShare`). The renderer and the
 * figure export's rasterizer both weigh their passes here.
 *
 * A level of detail draws `drawn` of a view's `cells` points, each
 * `sizeMultiplier` times wider than a cell (`lod-levels.js`): a point stands
 * for `cells / drawn` cells over `sizeMultiplier²` times a cell's sprite
 * area, so it deposits `(cells / drawn) / sizeMultiplier²` a pixel and the
 * level deposits what every cell would at full detail. A sprite under one
 * pixel's area deposits its true area (`INK_VS`), so this holds for sprites
 * of any size.
 *
 * While some cells are not read (`rendering/read-cell-layer.js`), the cells
 * read are drawn larger (`readSizeMultiplier`) and stand for every cell, so
 * the colour of the ink is estimated over the whole cloud; the cells not
 * read are their own bottom layer at the level's weight. The typical density
 * then counts the read cells' ink at the read share (`readShare`), so the
 * mass it reads is every cell's once.
 *
 * @module rendering/ink/ink-weights
 */

import { formatCountOf } from '../../utils/format-units.js';

/**
 * @typedef {object} InkPassWeights
 * @property {number} lower - What a point of the level deposits: every pass
 *   when every cell is read, else the pass of the cells not read.
 * @property {number} read - What a point of a read cell deposits while some
 *   cells are not read (`lower` when every cell is read).
 * @property {number} readShare - The share of the cells that are read, 1
 *   when every one is.
 */

/**
 * @param {number} value
 * @param {string} label
 */
function requirePositive(value, label) {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`The ink's ${label} is a finite number above 0, not ${value}.`);
  }
  return value;
}

/**
 * The weights of one view's passes.
 *
 * @param {object} draw
 * @param {number} draw.cells - The view's cells (every one, drawn or not).
 * @param {number} draw.drawn - The points the level draws (`cells` at full detail).
 * @param {number} draw.sizeMultiplier - The level's sprite size over a cell's (1 at full detail).
 * @param {number} draw.readCells - The cells read (`cells` when every one is).
 * @param {number} draw.readDrawn - The read cells the pass of read cells
 *   draws: every one when drawn from their own list, else their expected
 *   share of the level (`readCells · drawn / cells`). Unused when every cell
 *   is read or none is.
 * @param {number} draw.readSizeMultiplier - The read cells' sprite size over
 *   a cell's (`readCellSizeMultiplier`, at least `sizeMultiplier`).
 * @returns {InkPassWeights}
 */
export function inkPassWeights({ cells, drawn, sizeMultiplier, readCells, readDrawn, readSizeMultiplier }) {
  if (!Number.isSafeInteger(cells) || cells < 1) {
    throw new RangeError(`The ink weighs a view of one cell or more, not ${cells}.`);
  }
  if (!Number.isSafeInteger(drawn) || drawn < 1 || drawn > cells) {
    throw new RangeError(`A level draws from 1 point to ${formatCountOf(cells, 'point')}, not ${drawn}.`);
  }
  if (!Number.isSafeInteger(readCells) || readCells < 0 || readCells > cells) {
    throw new RangeError(`The cells read are from 0 to ${cells}, not ${readCells}.`);
  }
  requirePositive(sizeMultiplier, 'level size');
  const lower = (cells / drawn) / (sizeMultiplier * sizeMultiplier);
  if (readCells === cells || readCells === 0) {
    return { lower, read: lower, readShare: readCells / cells };
  }
  requirePositive(readDrawn, 'count of read cells drawn');
  requirePositive(readSizeMultiplier, 'read cells\' size');
  return {
    lower,
    read: (cells / readDrawn) / (readSizeMultiplier * readSizeMultiplier),
    readShare: readCells / cells,
  };
}
