/**
 * Exact point-alpha visibility contract shared by CPU and GPU consumers.
 *
 * Point transparency is one byte a cell, a `Uint8Array` holding exactly 0
 * (hidden) or 1 (shown). Every producer is a binary predicate — category,
 * continuous-range, outlier and per-cell filters either keep a cell or drop
 * it — so no fractional value exists to represent, and a byte represents both
 * values exactly at a quarter of the Float32 cost.
 *
 * The renderer publishes it to WebGL as normalized R8 (`alpha * 255`, so 0 or
 * 255). The shaders discard encoded values below the float literal 0.01, so
 * byte 3 is the first visible value; POINT_VISIBILITY_THRESHOLD is that
 * boundary on the caller's scale, which 1 passes and 0 does not.
 */

import { formatCountOf } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';

export const MIN_VISIBLE_ALPHA_BYTE = 3;

/**
 * A cell's color (RGBA8) never carries its visibility: the transparency
 * does. Its alpha byte says how it is layered instead, the layers drawn
 * bottom to top (`cellLayerRank`):
 *
 * - `UNREAD_ALPHA_BYTE`: a cell a gene sample did not read (a gene read for
 *   a sample of the open cells, `data/anndata/subsample-plan.js`), which has
 *   no value yet. It is drawn first, flat, in a color derived from the
 *   view's background (`rendering/read-cell-layer.js`, `unreadCellColor`),
 *   so the map keeps its shape but recedes; its RGB bytes are not drawn.
 * - `BENEATH_ALPHA_BYTE`: a cell drawn beneath the colored ones -- a
 *   continuous field's no-value gray (a gene's cells read that do not express
 *   it, a missing value) -- so a sparse gene's expressing cells are never
 *   covered by the gray around them.
 * - 255: a cell drawn as usual, over both.
 * - `RAISED_ALPHA_BYTE` and every byte below it: a cell drawn over those, in
 *   its own color, each byte over every greater one -- a categorical
 *   field's smaller groups while Small groups on top is on
 *   (`app/utils/small-groups.js`), the smallest at the lowest byte.
 *
 * The renderer draws a field with several layers in one pass a layer over
 * the same points, and the colored cells of raised groups group by group
 * from a list of their own (`HighPerfRenderer`, `colorLayersOf`,
 * `high-perf/grouped-cell-index.js`); while some cells are not read, the
 * cells read are drawn larger (their density on screen,
 * `readCellSizeMultiplier`) and, whenever there are no more of them than a
 * level of detail draws, every one at that level. A figure draws the layers
 * in the same order (`drawnSequence`). With depth, in 3-D, an upper layer
 * shows over a lower one on the same surface (`cellLayerYield`).
 */
export const BENEATH_ALPHA_BYTE = 254;
export const UNREAD_ALPHA_BYTE = 253;
export const RAISED_ALPHA_BYTE = 252;

/** The layers a color's alpha byte can name: a rank (`cellLayerRank`) is below it. */
export const CELL_LAYER_RANKS = 256;

/**
 * Where a cell's layer byte lies in the pile, from 0 at the bottom: the cells
 * not read, the gray beneath, the cells drawn as usual, then the raised
 * ones, each lower byte over the one before.
 *
 * @param {number} byte
 * @returns {number}
 */
export function cellLayerRank(byte) {
  return byte <= RAISED_ALPHA_BYTE ? 255 - byte : byte === 255 ? 2 : byte - UNREAD_ALPHA_BYTE;
}

/**
 * How far behind its place a cell's depth is taken where depth is tested
 * (3-D), in drawn point diameters, so a cell of an upper layer shows over
 * the cells of a lower one on the same surface while a cell well in front of
 * it still hides it: the uppermost colored layer none, the cells drawn as
 * usual one diameter while some are raised, the layers between in equal
 * steps, the gray beneath one more. The cells not read write no depth.
 *
 * @param {number} byte - The cell's layer.
 * @param {number} top - The uppermost colored layer of its colors (`ColorLayers.top`).
 * @returns {number}
 */
export function cellLayerYield(byte, top) {
  if (byte === BENEATH_ALPHA_BYTE) return top === 255 ? 1 : 2;
  return top === 255 || byte === UNREAD_ALPHA_BYTE ? 0 : (byte - top) / (255 - top);
}

/**
 * What the alpha byte of an RGBA8 color array says, named by every consumer
 * that reads one: `'layer'` for a field's colors of the cells (the bytes
 * `cellLayerRank` orders; their visibility is the transparency), `'opacity'` for the colors of markers of their own
 * (centroids), whose alpha byte is the marker's opacity, 0 hiding it.
 *
 * @param {unknown} meaning
 * @param {string} label - What to name in the failure.
 * @returns {'layer'|'opacity'}
 */
export function requireColorAlphaMeaning(meaning, label) {
  if (meaning !== 'layer' && meaning !== 'opacity') {
    throw new ContractError('alpha-meaning', `${label} must say what its colors' alpha byte is: 'layer' or 'opacity', not ${String(meaning)}.`);
  }
  return meaning;
}

/** Platform byte order of the RGBA8 words read below. */
const LITTLE_ENDIAN = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;

/**
 * The layers of a field's colors: whether they are more than one
 * (`layered`), how many cells are gray beneath (`beneath`) and not read
 * (`unread`), and the byte of the uppermost colored layer (`top`): 255 while
 * no cell is raised, else the lowest byte a raised cell has.
 *
 * @typedef {Readonly<{layered: boolean, beneath: number, unread: number, top: number}>} ColorLayers
 */

/** The answer for colors with every cell drawn as usual. @type {ColorLayers} */
const SINGLE_LAYER = Object.freeze({ layered: false, beneath: 0, unread: 0, top: 255 });

/** Words one pass of `commonBits` answers for (`colorLayersOf`). */
const LAYER_BLOCK_WORDS = 4096;

/** The bits set in every word of `words[from, to)`. */
function commonBits(words, from, to) {
  let bits = -1;
  for (let i = from; i < to; i++) bits &= words[i];
  return bits;
}

/** How many words of `words[from, to)` hold `byte` in the eight bits from `shift`. */
function countWordByte(words, from, to, shift, byte) {
  let count = 0;
  for (let i = from; i < to; i++) {
    if (((words[i] >>> shift) & 0xff) === byte) count++;
  }
  return count;
}

/** The byte of the uppermost colored layer among `top` and the words of `words[from, to)`: the lowest that is neither gray layer's. */
function uppermostWordByte(words, from, to, shift, top) {
  let lowest = top;
  for (let i = from; i < to; i++) {
    const byte = (words[i] >>> shift) & 0xff;
    if (byte < lowest && byte !== BENEATH_ALPHA_BYTE && byte !== UNREAD_ALPHA_BYTE) lowest = byte;
  }
  return lowest;
}

/**
 * The layers of `colors` (RGBA8, `ColorLayers`). A block of words whose alpha
 * bytes have every bit in common holds cells drawn as usual alone, and one
 * whose alpha bytes differ in the lowest bit alone holds only them and the
 * gray beneath, so the cells of the first are not looked at one by one and
 * those of the second once: the frame that first draws a coloring waits for
 * this answer.
 *
 * @param {Uint8Array} colors
 * @returns {ColorLayers}
 */
export function colorLayersOf(colors) {
  let beneath = 0;
  let unread = 0;
  let top = 255;
  if (colors.byteOffset % 4 === 0) {
    const words = new Uint32Array(colors.buffer, colors.byteOffset, colors.length >>> 2);
    const shift = LITTLE_ENDIAN ? 24 : 0;
    for (let from = 0; from < words.length; from += LAYER_BLOCK_WORDS) {
      const to = Math.min(words.length, from + LAYER_BLOCK_WORDS);
      const common = (commonBits(words, from, to) >>> shift) & 0xff;
      if (common === 255) continue;
      beneath += countWordByte(words, from, to, shift, BENEATH_ALPHA_BYTE);
      if (common === BENEATH_ALPHA_BYTE) continue;
      unread += countWordByte(words, from, to, shift, UNREAD_ALPHA_BYTE);
      top = uppermostWordByte(words, from, to, shift, top);
    }
  } else {
    for (let i = 3; i < colors.length; i += 4) {
      if (colors[i] === BENEATH_ALPHA_BYTE) beneath++;
      else if (colors[i] === UNREAD_ALPHA_BYTE) unread++;
      else if (colors[i] < top) top = colors[i];
    }
  }
  return beneath + unread > 0 || top !== 255 ? Object.freeze({ layered: true, beneath, unread, top }) : SINGLE_LAYER;
}

export const POINT_VISIBILITY_THRESHOLD = Math.fround(
  (MIN_VISIBLE_ALPHA_BYTE - 0.5) / 255
);

/**
 * Require one exact point-transparency array: a `Uint8Array` of `pointCount`
 * entries, each exactly 0 or 1.
 *
 * @param {unknown} values
 * @param {number} pointCount
 * @param {string} label - What to name in the failure.
 * @returns {Uint8Array}
 */
export function requirePointTransparency(values, pointCount, label) {
  if (!(values instanceof Uint8Array) || values.length !== pointCount) {
    throw new ContractError('visibility-mask-length',
      `${label} must be a Uint8Array with exactly ${formatCountOf(pointCount, 'entry', 'entries')}.`
    );
  }
  const index = firstNonBinaryByte(values);
  if (index >= 0) {
    throw Object.assign(new RangeError(
      `${label} entry ${index} must be exactly 0 or 1.`
    ), { code: 'visibility-mask-value' });
  }
  return values;
}

/*
 * Per-cell 0/1 byte arrays are read four cells to a 32-bit word where the
 * bytes start on a word boundary: a byte is 0 or 1 iff its upper seven bits
 * are clear (`word & 0xfefefefe` is 0 for four such bytes), in either byte
 * order. The word loop is a function of its own so it is compiled for its
 * loop alone.
 */

/** Index of the first word of `words[from, to)` holding a byte above 1, or -1. */
function firstNonBinaryWord(words, from, to) {
  for (let i = from; i < to; i++) {
    if ((words[i] & 0xfefefefe) !== 0) return i;
  }
  return -1;
}

/**
 * The index of the first byte of `bytes` that is neither 0 nor 1, or -1.
 *
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function firstNonBinaryByte(bytes) {
  const n = bytes.length;
  const head = Math.min(n, (4 - (bytes.byteOffset & 3)) & 3);
  for (let i = 0; i < head; i++) {
    if (bytes[i] > 1) return i;
  }
  const wordCount = (n - head) >>> 2;
  if (wordCount > 0) {
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset + head, wordCount);
    const word = firstNonBinaryWord(words, 0, wordCount);
    if (word >= 0) {
      let i = head + word * 4;
      while (bytes[i] <= 1) i++;
      return i;
    }
  }
  for (let i = head + wordCount * 4; i < n; i++) {
    if (bytes[i] > 1) return i;
  }
  return -1;
}

/** Whether `words[from, to)` and `other[from, to)` differ anywhere. */
function wordsDiffer(words, other, from, to) {
  for (let i = from; i < to; i++) if (words[i] !== other[i]) return true;
  return false;
}

/** Whether any word of `words[from, to)` is not `word`. */
function wordsLeave(words, word, from, to) {
  for (let i = from; i < to; i++) if (words[i] !== word) return true;
  return false;
}

/** Write `words[from, to)`, four 0/1 bytes each, into `target` from its first word on, each byte times 255. */
function scaleWords(words, from, to, target) {
  for (let i = from; i < to; i++) target[i - from] = Math.imul(words[i], 255);
}

/** Words whose byte sums fit in a byte each: a cell adds one at most. */
const COUNTED_BLOCK_WORDS = 255;

/** Added to the lower seven bits of each byte of a word, sets the top bit of one from `MIN_VISIBLE_ALPHA_BYTE` on. */
const TO_TOP_BIT = (0x80 - MIN_VISIBLE_ALPHA_BYTE) * 0x01010101;

/**
 * How many bytes of the words `marks[from, to)` are at least
 * `MIN_VISIBLE_ALPHA_BYTE` where the 0/1 byte of `alphas` is 1: four cells
 * are judged by one sum, with no branch on any.
 */
function countMarkedWords(marks, alphas, from, to) {
  let count = 0;
  for (let block = from; block < to; block += COUNTED_BLOCK_WORDS) {
    const end = Math.min(to, block + COUNTED_BLOCK_WORDS);
    let sums = 0;
    for (let i = block; i < end; i++) {
      const word = marks[i];
      sums = (sums + (((((word & 0x7f7f7f7f) + TO_TOP_BIT) | word) >>> 7) & alphas[i] & 0x01010101)) | 0;
    }
    count += (sums & 0xff) + ((sums >>> 8) & 0xff) + ((sums >>> 16) & 0xff) + (sums >>> 24);
  }
  return count;
}

/** The whole words of `bytes[from, to)`: a view over `bytes`, their first word in it and the one after their last; null when `from` is on no word boundary. */
function wordRange(bytes, from, to) {
  if (((bytes.byteOffset | from) & 3) !== 0) return null;
  return {
    words: new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >>> 2),
    first: from >>> 2,
    end: to >>> 2,
  };
}

/**
 * Whether the visibility of any cell of `[from, to)` differs between two
 * generations of 0/1 bytes; `accepted` null is every cell shown.
 *
 * @param {Uint8Array} alphas
 * @param {Uint8Array|null} accepted
 * @param {number} from
 * @param {number} to
 * @returns {boolean}
 */
export function visibilityMoved(alphas, accepted, from, to) {
  let at = from;
  const next = wordRange(alphas, from, to);
  const held = accepted === null ? null : wordRange(accepted, from, to);
  if (next !== null && (accepted === null || held !== null)) {
    if (held === null ? wordsLeave(next.words, 0x01010101, next.first, next.end) : wordsDiffer(next.words, held.words, next.first, next.end)) return true;
    at = next.end * 4;
  }
  for (let i = at; i < to; i++) if (alphas[i] !== (accepted === null ? 1 : accepted[i])) return true;
  return false;
}

/**
 * How many of the first `count` cells are marked (a byte of `marks` from
 * `MIN_VISIBLE_ALPHA_BYTE` on) and shown.
 *
 * @param {Uint8Array} marks - An intensity a cell.
 * @param {Uint8Array} alphas - Exactly 0 or 1 a cell.
 * @param {number} count
 * @returns {number}
 */
export function countShownMarks(marks, alphas, count) {
  let shown = 0;
  let at = 0;
  const marked = wordRange(marks, 0, count);
  const visible = wordRange(alphas, 0, count);
  if (marked !== null && visible !== null) {
    shown = countMarkedWords(marked.words, visible.words, 0, marked.end);
    at = marked.end * 4;
  }
  for (let i = at; i < count; i++) if (marks[i] >= MIN_VISIBLE_ALPHA_BYTE && alphas[i] === 1) shown++;
  return shown;
}

/**
 * Write the R8 texels of cells `[from, to)` into `target` from its first byte
 * on: 255 for a cell shown, 0 for one hidden.
 *
 * @param {Uint8Array} alphas - Exactly 0 or 1 a cell.
 * @param {number} from
 * @param {number} to
 * @param {Uint8Array} target - At least `to - from` bytes.
 */
export function writeVisibilityTexels(alphas, from, to, target) {
  let at = from;
  const read = wordRange(alphas, from, to);
  const written = wordRange(target, 0, to - from);
  if (read !== null && written !== null) {
    scaleWords(read.words, read.first, read.end, written.words);
    at = read.end * 4;
  }
  for (let i = at; i < to; i++) target[i - from] = alphas[i] * 255;
}
