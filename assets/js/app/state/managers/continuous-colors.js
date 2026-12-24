/**
 * @fileoverview Per-cell kernels of continuous coloring.
 *
 * A continuous field is colored by one pass that writes each cell's whole
 * RGBA word: the colormap bytes come from the colormap's exact byte table
 * (`getColormapByteTable`), and an alpha byte that layers it, never its
 * visibility (the view's transparency alone): opaque, the no-value gray's
 * `BENEATH_ALPHA_BYTE`, drawn beneath the colored cells, or, for a gene
 * sample's cells not read, `UNREAD_ALPHA_BYTE`, drawn faded beneath every
 * cell read (`rendering/read-cell-layer.js`).
 *
 * A column is either dense (`Float32Array`/`Float64Array`, one value a cell)
 * or sparse (`{length, indices: Uint32Array, values: Float32Array|Float64Array,
 * readRows?}` with every cell not in `indices` below `readRows` holding 0 and
 * every cell from `readRows` on NaN: a gene sample's cells not read; default
 * `length`). Both kernels accept either and produce the same result for the
 * same cell values; a sparse column costs one word fill over the cells plus
 * its stored entries. A dense column whose sparse form was noted beside it
 * (`data/column-forms.js`: a gene's, made by the reader worker) is read
 * through that form, so a gene costs the fill and its entries, not a pass
 * over every cell's value.
 *
 * @module state/managers/continuous-colors
 */

import {
  COLORMAP_TABLE_BUCKETS,
  getColormapByteTable,
} from '../../../data/palettes.js';
import { NEUTRAL_GRAY_UINT8 } from '../../../rendering/neutral-gray.js';
import { BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE } from '../../../rendering/alpha-visibility.js';
import { columnFormOf } from '../../../data/column-forms.js';
import {
  createNonFiniteTally,
  recordNonFiniteValue,
} from '../../../data/continuous-payload-diagnosis.js';
import { log10 } from '../../../numerics/det-math.js';
import { ContractError } from '../../../utils/errors.js';

const word = (r, g, b, a) => new Uint32Array(Uint8Array.of(r, g, b, a).buffer)[0];

/** The table's "sample this `t` exactly" byte, as a word mask. */
const EXACT_SAMPLE_MASK = word(0, 0, 0, 1);
/**
 * The no-value gray (NaN, a non-positive value on a log scale, a value at or
 * below the neutral floor), with the alpha byte that draws it beneath every
 * colored cell (`BENEATH_ALPHA_BYTE`): its whole word, so no OPAQUE is or'ed
 * in.
 */
const MISSING_WORD = word(NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, BENEATH_ALPHA_BYTE);
/**
 * A cell a gene sample did not read: the bottom layer (`UNREAD_ALPHA_BYTE`),
 * drawn in a color faded from the view's background
 * (`rendering/read-cell-layer.js`); its RGB bytes are the neutral gray for a
 * reader that draws no layers.
 */
const UNREAD_WORD = word(NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, UNREAD_ALPHA_BYTE);
/** The alpha byte of every color: opaque. */
const OPAQUE = word(0, 0, 0, 255);

const sampleBytes = new Uint8Array(4);
const sampleWord = new Uint32Array(sampleBytes.buffer);
const sample = [0, 0, 0];

function isDenseColumn(column) {
  return column instanceof Float32Array || column instanceof Float64Array;
}

/** Sparse columns whose indices are proven strictly increasing and in range. */
const PROVEN_SPARSE_COLUMNS = new WeakSet();

/** The cells of a sparse column that were read: its `readRows`, else every one. */
function readRowsOf(column) {
  return column.readRows === undefined ? column.length : column.readRows;
}

function requireSparseColumn(column) {
  if (PROVEN_SPARSE_COLUMNS.has(column)) return column;
  if (
    column === null
    || typeof column !== 'object'
    || ArrayBuffer.isView(column)
    || !Number.isSafeInteger(column.length)
    || column.length < 0
    || !(column.indices instanceof Uint32Array)
    || !(column.values instanceof Float32Array || column.values instanceof Float64Array)
    || column.indices.length !== column.values.length
    || (column.readRows !== undefined && (!Number.isSafeInteger(column.readRows) || column.readRows < 0 || column.readRows > column.length))
  ) {
    throw new ContractError('continuous-column-form',
      'A continuous column must be a Float32Array, a Float64Array, or {length, indices: Uint32Array, values, readRows?}.'
    );
  }
  const { indices } = column;
  const read = readRowsOf(column);
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= read) {
      throw Object.assign(new RangeError(
        `Sparse column index ${k} must increase strictly and stay below ${read}.`
      ), { code: 'continuous-column-index-order' });
    }
    previous = cell;
  }
  PROVEN_SPARSE_COLUMNS.add(column);
  return column;
}

/** A column as the kernels read it: a dense column's noted sparse form, else itself. */
function readableColumn(column) {
  return isDenseColumn(column) ? columnFormOf(column) ?? column : column;
}

/**
 * Number of cells a dense or sparse column covers.
 *
 * @param {unknown} column
 * @returns {number}
 */
function continuousColumnLength(column) {
  if (isDenseColumn(column)) return column.length;
  return requireSparseColumn(column).length;
}

/**
 * Range and non-finite tally of a column's cell values, in one pass over its
 * stored values (a sparse column's implicit zeros count as one value 0).
 *
 * @param {Float32Array|Float64Array|{length: number, indices: Uint32Array, values: Float32Array|Float64Array}} column
 * @returns {{tally: object, min: number, max: number, minPositive: number, maxPositive: number}}
 */
export function scanContinuousColumn(column) {
  const length = continuousColumnLength(column);
  const source = readableColumn(column);
  const sparse = !isDenseColumn(source);
  const values = sparse ? source.values : source;
  const indices = sparse ? source.indices : null;
  let min = Infinity;
  let max = -Infinity;
  let minPositive = Infinity;
  let maxPositive = -Infinity;
  const tally = createNonFiniteTally(length);
  if (sparse) {
    const read = readRowsOf(source);
    // Indices strictly increase, so a stored value never stands for an
    // implicit zero; a column with fewer stored values than cells read holds one.
    if (values.length < read) {
      min = 0;
      max = 0;
    }
    // The cells not read are NaN: counted, as each one would be.
    tally.nan += length - read;
  }
  for (let k = 0; k < values.length; k++) {
    const value = values[k];
    if (!Number.isFinite(value)) {
      recordNonFiniteValue(tally, value, sparse ? indices[k] : k);
      continue;
    }
    if (value < min) min = value;
    if (value > max) max = value;
    if (value > 0) {
      if (value < minPositive) minPositive = value;
      if (value > maxPositive) maxPositive = value;
    }
  }
  return { tally, min, max, minPositive, maxPositive };
}

/**
 * The rule that places a value on the colour map: `t = (v - min) / (max -
 * min)`, or `(log10(v) - log10(min)) / (log10(max) - log10(min))` on a log
 * scale, `0.5` on a constant domain, unclamped; NaN for a value drawn in the
 * no-value gray (missing, non-positive on a log scale, at or below
 * `neutralAtOrBelow`). The colours and the positions the density ink mixes
 * (`writeContinuousPositions`) both place a value by it.
 *
 * @param {{min: number, max: number, scale: 'linear'|'log', neutralAtOrBelow?: number|null}} domain
 * @returns {(value: number) => number}
 */
function continuousPositionRule(domain) {
  const useLog = domain.scale === 'log';
  const domainMin = domain.min;
  const logMin = useLog ? log10(domainMin) : 0;
  const denom = useLog ? (log10(domain.max) - logMin) : (domain.max - domainMin);
  const constant = denom === 0;
  // NaN never compares: no neutral floor.
  const neutralAtOrBelow = domain.neutralAtOrBelow ?? NaN;
  return (value) => {
    if (value !== value || (useLog && value <= 0) || value <= neutralAtOrBelow) return NaN;
    if (constant) return 0.5;
    if (useLog) return (log10(value) - logMin) / denom;
    return (value - domainMin) / denom;
  };
}

/**
 * How many whole numbers from 0 on keep their word once one cell has it
 * (`writeCountWords`): any that 16 bits hold.
 */
const KEPT_WHOLE_NUMBERS = 65_536;

/**
 * Write the RGBA word of a gene's counts on a log scale, from the first value
 * to the first that is no small whole number (a fraction, a count too large
 * to keep; a missing value is passed over), which is where the caller goes
 * on. Counts are the same few numbers over and over, so each number's word is
 * found once and kept: a logarithm for a number, not for a cell.
 *
 * @param {Uint32Array} words
 * @param {Float32Array|Float64Array} values
 * @param {number} count
 * @param {Uint32Array|null} cells The cell of each value; null where the values are the cells'
 * @param {(value: number) => number} wordAt
 * @returns {number} How many of the values are written.
 */
function writeCountWords(words, values, count, cells, wordAt) {
  // 0 is no word yet: the alpha byte of a word is never 0.
  const kept = new Uint32Array(KEPT_WHOLE_NUMBERS);
  for (let k = 0; k < count; k++) {
    const value = values[k];
    const whole = value | 0;
    let rgba = MISSING_WORD;
    if (whole === value && whole >= 0 && whole < KEPT_WHOLE_NUMBERS) {
      rgba = kept[whole];
      if (rgba === 0) {
        rgba = wordAt(value);
        kept[whole] = rgba;
      }
    } else if (value === value) {
      return k;
    }
    words[cells === null ? k : cells[k]] = rgba;
  }
  return count;
}

/**
 * Write the RGBA word of a dense column's cells from `from` to `cells`, each
 * asked for (`wordAt`). Neighboring cells often share a value (a gene's
 * zeros, a rounded covariate): the word of the cell before is used again.
 *
 * @param {Uint32Array} words
 * @param {Float32Array|Float64Array} column
 * @param {number} from
 * @param {number} cells
 * @param {(value: number) => number} wordAt
 */
function writeEachWord(words, column, from, cells, wordAt) {
  let previous = NaN;
  let previousWord = MISSING_WORD;
  for (let cell = from; cell < cells; cell++) {
    const value = column[cell];
    if (value !== previous) {
      previousWord = wordAt(value);
      previous = value;
    }
    words[cell] = previousWord;
  }
}

/**
 * Write the RGBA word of a dense column's first `cells` cells on a linear
 * scale that spans a range: `wordAt` of every value, without a call for a
 * cell unless its bucket of the table asks for the exact sample.
 *
 * @param {Uint32Array} words
 * @param {Float32Array|Float64Array} column
 * @param {number} cells
 * @param {{min: number, max: number, neutralAtOrBelow?: number|null}} domain
 * @param {Uint32Array} table The colormap's bytes, a word a bucket.
 * @param {(value: number) => number} wordAt
 */
function writeLinearWords(words, column, cells, domain, table, wordAt) {
  const min = domain.min;
  const denom = domain.max - min;
  // NaN never compares: no neutral floor.
  const neutralAtOrBelow = domain.neutralAtOrBelow ?? NaN;
  const last = COLORMAP_TABLE_BUCKETS;
  for (let cell = 0; cell < cells; cell++) {
    const value = column[cell];
    if (value !== value || value <= neutralAtOrBelow) {
      words[cell] = MISSING_WORD;
      continue;
    }
    const x = (value - min) / denom * last;
    const rgb = table[x <= 0 ? 0 : x >= last ? last : x | 0];
    words[cell] = (rgb & EXACT_SAMPLE_MASK) === 0 ? rgb | OPAQUE : wordAt(value);
  }
}

/**
 * Write every cell's RGBA word for a continuous column.
 *
 * Exactly the bytes of the per-cell rule: a missing value is neutral gray; a
 * value at or below `neutralAtOrBelow` (a gene's cells that do not express
 * it: their zeros, when the data has no negative value) is neutral gray too,
 * so the expressing cells are what the colormap shows; a constant domain
 * samples `t = 0.5`; otherwise `t = (v - min) / (max - min)`, or
 * `(log10(v) - log10(min)) / (log10(max) - log10(min))` on a log scale, and
 * each channel is `Math.round(colormap(t) * 255)`. The alpha byte is 255,
 * and `BENEATH_ALPHA_BYTE` for the neutral gray: it is drawn beneath the
 * colored cells. A sparse column's cells from `readRows` on (not read) are
 * the neutral gray with `UNREAD_ALPHA_BYTE`: drawn faded, beneath every cell
 * read; so are a column's cells from `domain.readRows` on (a gene sample's
 * cells not read, `getGeneSample`), whatever the column holds there -- a
 * dense column cannot tell a cell not read from a missing value itself.
 *
 * @param {Uint8Array} colors Word-aligned RGBA8, four bytes a cell.
 * @param {Float32Array|Float64Array|{length: number, indices: Uint32Array, values: Float32Array|Float64Array}} column
 * @param {{min: number, max: number, scale: 'linear'|'log', neutralAtOrBelow?: number|null, readRows?: number|null}} domain
 * @param {{colors: number[][], sampleInto: Function}} colormap
 */
export function writeContinuousColors(colors, column, domain, colormap) {
  const n = continuousColumnLength(column);
  if (
    !(colors instanceof Uint8Array)
    || colors.length !== n * 4
    || colors.byteOffset % 4 !== 0
  ) {
    throw new ContractError('continuous-colors-alignment',
      'Continuous coloring requires word-aligned colors for every cell.'
    );
  }
  const table = new Uint32Array(getColormapByteTable(colormap).buffer);
  const buckets = COLORMAP_TABLE_BUCKETS;
  const positionOf = continuousPositionRule(domain);
  const rgbOf = (value) => {
    const t = positionOf(value);
    if (t !== t) return MISSING_WORD;
    const x = t * buckets;
    const rgb = table[x <= 0 ? 0 : x >= buckets ? buckets : x | 0];
    if ((rgb & EXACT_SAMPLE_MASK) === 0) return rgb;
    colormap.sampleInto(t, sample);
    sampleBytes[0] = Math.round(sample[0] * 255);
    sampleBytes[1] = Math.round(sample[1] * 255);
    sampleBytes[2] = Math.round(sample[2] * 255);
    sampleBytes[3] = 255;
    return sampleWord[0];
  };

  const words = new Uint32Array(colors.buffer, colors.byteOffset, n);
  const source = readableColumn(column);
  // The cells read: the domain's sample, and a sparse column's own read cells.
  const sampled = domain.readRows ?? n;
  if (!Number.isSafeInteger(sampled) || sampled < 0 || sampled > n) {
    throw Object.assign(new RangeError(`A continuous coloring's cells read must be a whole number from 0 to ${n}.`), { code: 'continuous-cells-read' });
  }
  // `rgbOf` answers whole words: a colormap entry made opaque here, the
  // no-value gray with its own alpha byte.
  const wordAt = (value) => {
    const rgb = rgbOf(value);
    return rgb === MISSING_WORD ? rgb : rgb | OPAQUE;
  };

  if (isDenseColumn(source)) {
    words.fill(UNREAD_WORD, sampled);
    if (domain.scale !== 'log' && domain.min !== domain.max) {
      writeLinearWords(words, column, sampled, domain, table, wordAt);
      return;
    }
    const from = domain.scale === 'log' ? writeCountWords(words, column, sampled, null, wordAt) : 0;
    writeEachWord(words, column, from, sampled, wordAt);
    return;
  }

  // A sparse column, or a dense one's noted form: the cells read hold 0 but
  // for their entries, the others are not read (the bottom layer).
  const read = Math.min(readRowsOf(source), sampled);
  words.fill(wordAt(0), 0, read);
  words.fill(UNREAD_WORD, read);
  const { indices, values } = source;
  let entries = values.length;
  while (entries > 0 && indices[entries - 1] >= read) entries--;
  for (let k = domain.scale === 'log' ? writeCountWords(words, values, entries, indices, wordAt) : 0; k < entries; k++) {
    words[indices[k]] = wordAt(values[k]);
  }
}

/**
 * Write every cell's position on the colour map for a continuous column, as
 * its colours place it (`continuousPositionRule`), clamped to 0..1 as the
 * map's sampler clamps: what the density ink's mix of values reads
 * (`rendering/ink/ink-coloring.js`). A cell drawn in the no-value gray or
 * not read holds 0: its ink is in a lower layer, which never reads it.
 *
 * @param {Float32Array} positions One float a cell.
 * @param {Float32Array|Float64Array|{length: number, indices: Uint32Array, values: Float32Array|Float64Array}} column
 * @param {{min: number, max: number, scale: 'linear'|'log', neutralAtOrBelow?: number|null, readRows?: number|null}} domain
 */
export function writeContinuousPositions(positions, column, domain) {
  const n = continuousColumnLength(column);
  if (!(positions instanceof Float32Array) || positions.length !== n) {
    throw new ContractError('continuous-positions-length', 'Continuous positions are one float for every cell.');
  }
  const sampled = domain.readRows ?? n;
  if (!Number.isSafeInteger(sampled) || sampled < 0 || sampled > n) {
    throw Object.assign(new RangeError(`A continuous coloring's cells read must be a whole number from 0 to ${n}.`), { code: 'continuous-cells-read' });
  }
  const rule = continuousPositionRule(domain);
  const positionOf = (value) => {
    const t = rule(value);
    return t !== t || t <= 0 ? 0 : t >= 1 ? 1 : t;
  };
  const source = readableColumn(column);
  if (isDenseColumn(source)) {
    positions.fill(0, sampled);
    let previous = NaN;
    let previousPosition = 0;
    for (let cell = 0; cell < sampled; cell++) {
      const value = column[cell];
      if (value !== previous) {
        previousPosition = positionOf(value);
        previous = value;
      }
      positions[cell] = previousPosition;
    }
    return;
  }
  const read = Math.min(readRowsOf(source), sampled);
  positions.fill(positionOf(0), 0, read);
  positions.fill(0, read);
  const { indices, values } = source;
  for (let k = 0; k < values.length && indices[k] < read; k++) positions[indices[k]] = positionOf(values[k]);
}
