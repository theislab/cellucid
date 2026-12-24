/**
 * The cell-order digest: what binds a session to the cells it was saved on
 * and their coordinates (`datasetFingerprint.cellOrder.digest`,
 * `app/session/session-context.js`).
 *
 * It has two bases. Over **an embedding the file stores** (an `obsm`
 * array's selected columns, each value rounded to float32), and, when the
 * data mapping enables none the file stores, over **the cells' obs names**
 * as stored (`cellOrder.embedding` and `cellOrder.dimension` are then null).
 * Each cell is named by its **original position** (`cell-identity.js`), and
 * nothing else: not the
 * display coordinates (whose frame depends on which cells were read first),
 * not the order a file stores the cells in or the app opens them in. So the
 * same cells of the same file digest alike whether they were opened whole,
 * grown step by step, cut by Apply, opened in priority order or as given,
 * and a session saved on `k` of them checks against any opening of those
 * `k` cells.
 *
 * Specification (session format 3; the documentation's "Cell-order
 * digest"):
 *
 * - Each cell contributes a 64-bit hash, two 32-bit lanes: MurmurHash3
 *   (x86, 32-bit) of four little-endian 32-bit words -- the cell's original
 *   position, then the float32 bit patterns of its values on axes 0, 1 and
 *   2 (`+0.0`, the zero word, for an axis the embedding does not have; every
 *   NaN as `0x7fc00000`) -- under seed `0x9e3779b1` (low lane) and
 *   `0x85ebca6b` (high lane).
 * - Over the names, the four words are the cell's original position, the
 *   name's hash and two zero words. The name's hash is MurmurHash3 (x86,
 *   32-bit) of its UTF-8 bytes under seed 0, the reference algorithm: its
 *   4-byte blocks read little-endian, a tail of 1 to 3 bytes, and the byte
 *   length mixed in before the final mix (`nameHash`).
 * - A set of cells sums its cells' lanes, each modulo 2^32: the order of
 *   the cells does not matter, and a set's sums are the sums of its parts.
 * - The digest of a set of `n` cells is `fmix32(high ^ fmix32(n ^
 *   0x297a2d39))` then `fmix32(low ^ fmix32(n ^ 0x2c1b3c6d))`, as 16
 *   lowercase hexadecimal digits.
 *
 * Because sums add, the reader worker digests an embedding as it reads it
 * (`embedding-payload.js`): a growth step adds only the rows it reads, a cut
 * keeps the sums of the blocks of rows it keeps (`CellOrderSums`), and
 * saving a session asks for the digest instead of folding every cell on the
 * page. The names are read only when that digest is asked for, in blocks,
 * and only the sums are kept (`reader/names.js`).
 *
 * @module data/cell-order-digest
 */

import { fmix32 } from '../numerics/rng.js';
import { allocateTypedArray } from '../utils/large-arrays.js';
import { ContractError } from '../utils/errors.js';

// MurmurHash3's constants as signed 32-bit integers: past 2^31 an engine
// adds and multiplies them as doubles, which slows every cell
// (23_decisions_partial_reading.md).
const SEED_LOW = 0x9e3779b1 | 0;
const SEED_HIGH = 0x85ebca6b | 0;
const C1 = 0xcc9e2d51 | 0;
const C2 = 0x1b873593;
const ADDED = 0xe6546b64 | 0;
const FINAL_1 = 0x85ebca6b | 0;
const FINAL_2 = 0xc2b2ae35 | 0;
const CANONICAL_NAN = 0x7fc00000;

/**
 * The route below a dataset's base that names the names basis
 * (`DimensionManager.getCellOrderDigest(null)` → the adapter's
 * `getCellOrderDigest`), beside the `obsm/{i}/{cols}` route of an embedding.
 */
export const CELL_ORDER_NAMES_ROUTE = 'obs_names';

/**
 * Open rows a block of sums covers: an opening cut in place keeps the sums
 * of the whole blocks below its last row and reads the rows of the block it
 * cuts through again (fewer than this many) when its digest is asked for.
 */
export const CELL_ORDER_BLOCK_ROWS = 4096;

/** MurmurHash3's per-word scramble. */
function scramble(word) {
  word = Math.imul(word, C1);
  word = (word << 15) | (word >>> 17);
  return Math.imul(word, C2);
}

/** MurmurHash3's per-word step. */
function step(h, k) {
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + ADDED) | 0;
}

/** MurmurHash3's final mix (`fmix32`), of a hash that is only summed: its bits as a signed integer. */
function finish(h) {
  h ^= h >>> 16;
  h = Math.imul(h, FINAL_1);
  h ^= h >>> 13;
  h = Math.imul(h, FINAL_2);
  return h ^ (h >>> 16);
}

/** The words of the cells being folded, up to three a cell, and the same bytes as float32 values. */
const WORDS = new Int32Array(3 * CELL_ORDER_BLOCK_ROWS);
const VALUES = new Float32Array(WORDS.buffer);

/**
 * Add the first `cells` cells of `WORDS`, `width` words each, to running
 * lane sums: the one fold of every digest here. A word a cell does not have
 * is the zero word, which its scramble leaves zero.
 */
function foldWords(sums, cells, width, originals, first) {
  let low = sums.low | 0;
  let high = sums.high | 0;
  for (let row = 0, at = 0; row < cells; row++, at += width) {
    const position = scramble((originals === null ? first + row : originals[first + row]) | 0);
    const w0 = scramble(WORDS[at]);
    const w1 = width > 1 ? scramble(WORDS[at + 1]) : 0;
    const w2 = width > 2 ? scramble(WORDS[at + 2]) : 0;
    // The length of what is hashed ends it: four words, 16 bytes.
    low = (low + finish(step(step(step(step(SEED_LOW, position), w0), w1), w2) ^ 16)) | 0;
    high = (high + finish(step(step(step(step(SEED_HIGH, position), w0), w1), w2) ^ 16)) | 0;
  }
  sums.low = low >>> 0;
  sums.high = high >>> 0;
}

const UTF8 = new TextEncoder();
/** A name's UTF-8 bytes, grown to hold the longest name met (3 bytes a UTF-16 unit at most). */
let nameBytes = new Uint8Array(256);

/**
 * The 32-bit hash of an obs name: MurmurHash3 (x86, 32-bit) of its UTF-8
 * bytes under seed 0.
 *
 * @param {string} name
 * @returns {number} An unsigned 32-bit integer
 */
export function nameHash(name) {
  if (typeof name !== 'string') throw new ContractError('obs-name-type', 'An obs name is a string.');
  if (nameBytes.length < 3 * name.length) nameBytes = allocateTypedArray(Uint8Array, Math.max(3 * name.length, 2 * nameBytes.length), 'An obs name\'s bytes');
  const bytes = nameBytes;
  const length = UTF8.encodeInto(name, bytes).written;
  const whole = length & ~3;
  let h = 0;
  for (let at = 0; at < whole; at += 4) {
    h = step(h, scramble(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)));
  }
  const tail = length & 3;
  if (tail > 0) {
    let k = bytes[whole];
    if (tail > 1) k |= bytes[whole + 1] << 8;
    if (tail > 2) k |= bytes[whole + 2] << 16;
    h ^= scramble(k);
  }
  return fmix32(h ^ length);
}

/**
 * Add cells to running lane sums.
 *
 * @param {{low: number, high: number}} sums - Updated in place
 * @param {Float32Array|Float64Array} values - `width` stored values per cell, row-major
 * @param {number} width - 1, 2 or 3
 * @param {ArrayLike<number>|null} originals - The original position of each open row (`openOriginalsOf`); null: row `i` is `i`
 * @param {number} [first=0] - The open row of `values`' first cell
 */
export function addCellOrderSums(sums, values, width, originals, first = 0) {
  if (!Number.isSafeInteger(width) || width < 1 || width > 3) {
    throw Object.assign(new RangeError('A cell-order digest is taken over 1, 2 or 3 columns.'), { code: 'cell-order-digest-columns' });
  }
  if (values.length % width !== 0) throw Object.assign(new RangeError('Values do not fill whole cells.'), { code: 'cell-order-digest-values' });
  const cells = values.length / width;
  for (let row = 0; row < cells; row += CELL_ORDER_BLOCK_ROWS) {
    const rows = Math.min(CELL_ORDER_BLOCK_ROWS, cells - row);
    const block = values.subarray(row * width, (row + rows) * width);
    VALUES.set(block);
    for (let at = 0; at < block.length; at++) if (block[at] !== block[at]) WORDS[at] = CANONICAL_NAN;
    foldWords(sums, rows, width, originals, first + row);
  }
  return sums;
}

/**
 * Add cells to running lane sums over their obs names (the names basis).
 *
 * @param {{low: number, high: number}} sums - Updated in place
 * @param {ArrayLike<string>} names - One obs name per cell, as stored
 * @param {ArrayLike<number>|null} originals - As in `addCellOrderSums`
 * @param {number} [first=0] - The open row of the first name
 */
export function addCellOrderNameSums(sums, names, originals, first = 0) {
  for (let row = 0; row < names.length; row += CELL_ORDER_BLOCK_ROWS) {
    const rows = Math.min(CELL_ORDER_BLOCK_ROWS, names.length - row);
    for (let at = 0; at < rows; at++) WORDS[at] = nameHash(names[row + at]);
    foldWords(sums, rows, 1, originals, first + row);
  }
  return sums;
}

/**
 * Add cells to running lane sums over their labels in a column of
 * categories (`field-digest.js`): each cell's original position, the hash of
 * its label (`nameHash`) and two zero words; a cell with no label has the
 * zero word for the hash, and 1 for the word after it.
 *
 * @param {{low: number, high: number}} sums - Updated in place
 * @param {Uint8Array|Uint16Array|Uint32Array} codes - One code per cell
 * @param {Uint32Array} hashes - The hash of each category's label; a code past them is a cell with no label
 * @param {ArrayLike<number>|null} originals - As in `addCellOrderSums`
 * @param {number} [first=0] - The open row of the first code
 */
export function addCellLabelSums(sums, codes, hashes, originals, first = 0) {
  for (let row = 0; row < codes.length; row += CELL_ORDER_BLOCK_ROWS) {
    const rows = Math.min(CELL_ORDER_BLOCK_ROWS, codes.length - row);
    for (let at = 0; at < rows; at++) {
      const code = codes[row + at];
      const labeled = code < hashes.length;
      WORDS[2 * at] = labeled ? hashes[code] : 0;
      WORDS[2 * at + 1] = labeled ? 0 : 1;
    }
    foldWords(sums, rows, 2, originals, first + row);
  }
  return sums;
}

/**
 * The digest of some cells' obs names in one pass (a test, a tool), or of an
 * axis's gene names, each at its place (`anndata/var-axes.js`).
 *
 * @param {ArrayLike<string>} names
 * @param {Uint32Array|null} [originals=null] - The original position of each
 *   row; null when row `i` is original position `i`
 * @returns {string}
 */
export function cellOrderNameDigest(names, originals = null) {
  if (originals !== null && originals.length !== names.length) {
    throw Object.assign(new RangeError('A cell-order digest names one original position per cell.'), { code: 'cell-order-digest-positions' });
  }
  const sums = addCellOrderNameSums({ low: 0, high: 0 }, names, originals);
  return cellOrderDigestOf(sums, names.length);
}

/**
 * The digest of `cells` cells from their lane sums.
 *
 * @param {{low: number, high: number}} sums
 * @param {number} cells
 * @returns {string} 16 lowercase hexadecimal characters
 */
export function cellOrderDigestOf({ low, high }, cells) {
  if (!Number.isSafeInteger(cells) || cells < 0 || cells > 0xffffffff) {
    throw Object.assign(new RangeError(`A cell-order digest counts 0 to 2^32 - 1 cells, not ${cells}.`), { code: 'cell-order-digest-count' });
  }
  const first = fmix32((high ^ fmix32(cells ^ 0x297a2d39)) >>> 0);
  const second = fmix32((low ^ fmix32(cells ^ 0x2c1b3c6d)) >>> 0);
  return first.toString(16).padStart(8, '0') + second.toString(16).padStart(8, '0');
}

/**
 * The digest of some cells' stored values in one pass (a dataset read whole
 * by a tool, a test).
 *
 * @param {Float32Array|Float64Array} values - `width` values per cell, row-major
 * @param {number} width
 * @param {Uint32Array|null} [originals=null] - The original position of each
 *   row; null when row `i` is original position `i`
 * @returns {string}
 */
export function cellOrderDigest(values, width, originals = null) {
  const cells = values.length / width;
  if (originals !== null && originals.length !== cells) {
    throw Object.assign(new RangeError('A cell-order digest names one original position per cell.'), { code: 'cell-order-digest-positions' });
  }
  const sums = addCellOrderSums({ low: 0, high: 0 }, values, width, originals);
  return cellOrderDigestOf(sums, cells);
}

/**
 * The lane sums of an embedding over the first `covered` open rows of an
 * opening, in blocks of `CELL_ORDER_BLOCK_ROWS` rows, so the sums of any
 * shorter prefix are known to its last whole block. A state made for the
 * same cells in another order knows only its total (`blocks` null).
 */
export class CellOrderSums {
  constructor() {
    /** @type {Uint32Array|null} Two lanes per block; null: only the total is known */
    this._blocks = new Uint32Array(0);
    /** Rows `[0, covered)` are summed. */
    this.covered = 0;
    /** @type {{low: number, high: number}} */
    this._total = { low: 0, high: 0 };
  }

  /**
   * The sums of every open cell of an opening of the same cells in another
   * order: their total, without blocks.
   *
   * @param {CellOrderSums} sums - Of the earlier opening, complete over `cells`
   * @returns {CellOrderSums}
   */
  static reordered(sums) {
    const next = new CellOrderSums();
    next._blocks = null;
    next.covered = sums.covered;
    next._total = { ...sums._total };
    return next;
  }

  /** Whether rows can be added after `covered` (a reordered total cannot be cut or grown). */
  get extendable() {
    return this._blocks !== null;
  }

  /** The lane sums of rows `[0, covered)`. */
  get total() {
    return { ...this._total };
  }

  /**
   * Add rows `[first, first + values.length / width)`; `first` must be
   * `covered`.
   *
   * @param {Float32Array|Float64Array} values
   * @param {number} width
   * @param {number} first - Open row of `values`' first cell
   * @param {Uint32Array|null} originals - The original position of each open row; null: row `i` is `i`
   */
  add(values, width, first, originals) {
    if (this._blocks === null || first !== this.covered) {
      throw Object.assign(new RangeError(`Cell-order sums cover rows to ${this.covered}; rows from ${first} cannot be added.`), { code: 'cell-order-digest-rows' });
    }
    const cells = values.length / width;
    const end = first + cells;
    const blocks = Math.ceil(end / CELL_ORDER_BLOCK_ROWS);
    if (this._blocks.length < 2 * blocks) {
      const grown = allocateTypedArray(Uint32Array, Math.max(2 * blocks, 2 * this._blocks.length), 'Cell-order sums');
      grown.set(this._blocks);
      this._blocks = grown;
    }
    for (let row = first; row < end;) {
      const block = Math.floor(row / CELL_ORDER_BLOCK_ROWS);
      const stop = Math.min(end, (block + 1) * CELL_ORDER_BLOCK_ROWS);
      const part = values.subarray((row - first) * width, (stop - first) * width);
      const added = addCellOrderSums({ low: 0, high: 0 }, part, width, originals, row);
      this._blocks[2 * block] = (this._blocks[2 * block] + added.low) >>> 0;
      this._blocks[2 * block + 1] = (this._blocks[2 * block + 1] + added.high) >>> 0;
      this._total.low = (this._total.low + added.low) >>> 0;
      this._total.high = (this._total.high + added.high) >>> 0;
      row = stop;
    }
    this.covered = end;
  }

  /**
   * The sums of the first `rows` open rows, as far as they are known: every
   * whole block below `rows`, and the rows of the block `rows` cuts through
   * when this state covers exactly to `rows`. The rest is read again.
   *
   * @param {number} rows
   * @returns {CellOrderSums}
   */
  prefix(rows) {
    const next = new CellOrderSums();
    if (this._blocks === null) return next;
    const end = Math.min(rows, this.covered);
    const kept = end === this.covered ? end : Math.floor(end / CELL_ORDER_BLOCK_ROWS) * CELL_ORDER_BLOCK_ROWS;
    const blocks = Math.ceil(kept / CELL_ORDER_BLOCK_ROWS);
    next._blocks = this._blocks.slice(0, 2 * blocks);
    let low = 0;
    let high = 0;
    for (let block = 0; block < blocks; block++) {
      low = (low + next._blocks[2 * block]) | 0;
      high = (high + next._blocks[2 * block + 1]) | 0;
    }
    next._total = { low: low >>> 0, high: high >>> 0 };
    next.covered = kept;
    return next;
  }

  /** A copy that can be added to without changing this one. */
  clone() {
    const next = new CellOrderSums();
    next._blocks = this._blocks === null ? null : this._blocks.slice();
    next.covered = this.covered;
    next._total = { ...this._total };
    return next;
  }

  /** The digest of rows `[0, covered)`. */
  digest() {
    return cellOrderDigestOf(this._total, this.covered);
  }
}
