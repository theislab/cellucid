/**
 * The library's kind `droplets`: what the raw matrix of a capture says of its
 * soup. A person's own only (`own-droplets.js` reads one): the droplets with
 * no cell in them, summed gene by gene, and the barcodes of the others, by
 * which a sample is known to be of the capture. One file of it holds the
 * captures of every sample of a dataset: a line of JSON, then the numbers its
 * arrays are, as bytes, for those of a hundred captures of a wide panel are
 * more than one text can be.
 *
 * Of a capture whose surface proteins were counted too, it holds what the
 * proteins read in droplets without a cell, by the droplets' molecules of
 * RNA, so that whoever reads it says which droplets are empty: summed over
 * those of at most `EMPTY_MOST`, and one by one for those up to `NEAR_MOST`,
 * of which some are cells.
 */

import { ensemblStableId } from '../gene-sets/ensembl-id.js';
import { isPlainRecord } from '../../utils/exact-record.js';
import { formatCompactCount, formatCount, formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray, copyTypedArray } from '../../utils/large-arrays.js';
import { bytesOfText, textOfContent } from './table-text.js';

/**
 * The most molecules of a droplet that is taken to hold no cell: the least
 * one holds is 1. Enough droplets have as few that the soup's profile is
 * sharp, and a cell has more.
 */
export const EMPTY_MOST = 100;

/**
 * The most molecules of a droplet whose proteins are kept: what holds more
 * is a cell in every capture, or what is left of one.
 */
export const NEAR_MOST = 1000;

/**
 * @typedef {Object} Capture - The droplets of one capture
 * @property {string} name - The file it was read from, and what its barcodes are told from the others' by where the file holds several
 * @property {number} droplets - Those of 1 to `EMPTY_MOST` molecules
 * @property {number} molecules - Theirs
 * @property {Float64Array} sums - Theirs by gene
 * @property {Uint32Array} barcodes - The codes (`barcodeOf`) of the droplets with more, ascending; none where its droplets are not named by barcodes
 * @property {CaptureProteins|null} proteins - What its proteins read in droplets without a cell; null where none were counted
 */

/**
 * The proteins of a capture's droplets, on the file's `proteins`.
 *
 * @typedef {Object} CaptureProteins
 * @property {Float64Array} droplets - How many droplets have 1, 2, … `EMPTY_MOST` molecules of RNA
 * @property {Float64Array} sums - By those molecules, then by protein: the sum over them of how far the logarithm of the
 *   protein's count lies above a count of 0 (`numerics/dsb-values.js` `dsbAbove`)
 * @property {Float64Array} squares - Of its squares
 * @property {{barcodes: Uint32Array, molecules: Uint16Array, counts: Uint8Array|Uint16Array|Uint32Array}} near - Each
 *   droplet of more, up to `NEAR_MOST`, that is named by a barcode: its code, its molecules of RNA, and its count of each protein (a row a droplet)
 */

/**
 * @typedef {Object} Droplets
 * @property {string[]} ids - The genes with a molecule in a droplet, by the identifier the file gives them; where it gives none, by name
 * @property {string[]} names - Their names
 * @property {{ids: string[], names: string[]}|null} proteins - The proteins counted, alike; null where none were
 * @property {Capture[]} captures
 * @property {{captures: number, droplets: number, genes: number, proteins: number}} counts
 */

/** @type {(value: unknown) => value is string} */
const isText = value => typeof value === 'string';
/** @type {(value: unknown) => value is number} */
const isCount = value => Number.isSafeInteger(value) && /** @type {number} */ (value) >= 0;

/** The end of the line a file starts with, and what fills the line up. */
const LINE_END = 10;
const SPACE = 32;

/** What the line and every array's bytes fill up a multiple of, so an array is read where it is and not copied out. */
const ALIGNED = 8;
const aligned = bytes => Math.ceil(bytes / ALIGNED) * ALIGNED;

/** The array of `Type` a file's line says is at `place`, `[from, to)` of the bytes after it (`numbers`); null where none is. */
function numbersOf(numbers, place, Type) {
  if (!Array.isArray(place) || place.length !== 2 || !place.every(isCount)) return null;
  const [from, to] = place;
  if (from > to || to > numbers.length || (to - from) % Type.BYTES_PER_ELEMENT !== 0) return null;
  const at = numbers.byteOffset + from;
  return at % Type.BYTES_PER_ELEMENT === 0 ? new Type(numbers.buffer, at, (to - from) / Type.BYTES_PER_ELEMENT) : new Type(numbers.slice(from, to).buffer);
}

/** Whole numbers in as few bytes each as the largest of them takes. @param {ArrayLike<number>} values */
export function narrowest(values) {
  let most = 0;
  for (let at = 0; at < values.length; at++) if (values[at] > most) most = values[at];
  const what = 'What is kept of the raw droplets';
  return most < 2 ** 8 ? copyTypedArray(Uint8Array, values, what) : most < 2 ** 16 ? copyTypedArray(Uint16Array, values, what) : copyTypedArray(Uint32Array, values, what);
}

/** `count` whole numbers as `narrowest` holds them, or null. */
function narrowestOf(numbers, place, count) {
  const bytes = numbersOf(numbers, place, Uint8Array);
  if (bytes === null || count === 0) return bytes?.length === 0 ? bytes : null;
  const Type = [Uint8Array, Uint16Array, Uint32Array].find(each => each.BYTES_PER_ELEMENT * count === bytes.length);
  return Type === undefined ? null : numbersOf(numbers, place, Type);
}

/** What a capture's proteins read, or null where that is not whole. */
function captureProteinsOf(given, proteins, numbers) {
  if (!isPlainRecord(given) || !isPlainRecord(given.near)) return null;
  const [droplets, sums, squares] = [given.droplets, given.sums, given.squares].map(each => numbersOf(numbers, each, Float64Array));
  if (droplets?.length !== EMPTY_MOST || sums?.length !== EMPTY_MOST * proteins || squares?.length !== sums.length) return null;
  if (!droplets.every(isCount) || ![sums, squares].every(each => each.every(value => value >= 0 && Number.isFinite(value)))) return null;
  const barcodes = numbersOf(numbers, given.near.barcodes, Uint32Array);
  const molecules = numbersOf(numbers, given.near.molecules, Uint16Array);
  if (barcodes === null || molecules?.length !== barcodes.length) return null;
  const counts = narrowestOf(numbers, given.near.counts, barcodes.length * proteins);
  return counts === null ? null : { droplets, sums, squares, near: { barcodes, molecules, counts } };
}

/**
 * The captures of a file in the library's form, on `genes` genes and `proteins` proteins (null: none counted), their
 * arrays in `numbers`; null where one is not whole.
 */
function capturesOf(given, genes, proteins, numbers) {
  if (!Array.isArray(given) || given.length === 0) return null;
  const captures = [];
  for (const each of given) {
    if (!isPlainRecord(each)) return null;
    const { name, droplets, molecules } = each;
    if (!isText(name) || !isCount(droplets) || !isCount(molecules)) return null;
    const sums = numbersOf(numbers, each.sums, Float64Array);
    const barcodes = numbersOf(numbers, each.barcodes, Uint32Array);
    if (sums === null || barcodes === null || sums.length !== genes || !sums.every(isCount)) return null;
    const own = proteins === null ? null : captureProteinsOf(each.proteins, proteins, numbers);
    if (proteins !== null && own === null) return null;
    captures.push({ name, droplets, molecules, sums, barcodes, proteins: own });
  }
  return captures;
}

/** The identifiers and names of some features, or null where the two do not name one or more. @returns {{ids: string[], names: string[]}|null} */
function featuresOf(given) {
  if (!isPlainRecord(given) || ![given.ids, given.names].every(list => Array.isArray(list) && list.every(isText))) return null;
  const { ids, names } = /** @type {{ids: string[], names: string[]}} */ (/** @type {unknown} */ (given));
  return ids.length === 0 || ids.length !== names.length ? null : { ids, names };
}

/**
 * The droplets of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content - Kept as long as they are: their arrays are its bytes
 * @returns {Droplets|null}
 */
export function parseDroplets(content) {
  const line = content.indexOf(LINE_END);
  let given;
  try {
    given = JSON.parse(textOfContent(content.subarray(0, Math.max(0, line))));
  } catch {
    return null;
  }
  if (!isPlainRecord(given)) return null;
  const genes = featuresOf(given);
  const proteins = given.proteins === undefined ? null : featuresOf(given.proteins);
  if (genes === null || (given.proteins !== undefined && proteins === null)) return null;
  const captures = capturesOf(given.captures, genes.ids.length, proteins?.ids.length ?? null, content.subarray(line + 1));
  if (captures === null) return null;
  const droplets = captures.reduce((sum, capture) => sum + capture.droplets, 0);
  return { ...genes, proteins, captures, counts: { captures: captures.length, droplets, genes: genes.ids.length, proteins: proteins?.ids.length ?? 0 } };
}

/**
 * Some captures' droplets as a file in the library's form.
 *
 * @param {Pick<Droplets, 'ids'|'names'|'proteins'|'captures'>} droplets
 * @returns {Uint8Array}
 */
export function writeDroplets({ ids, names, proteins, captures }) {
  /** @type {ArrayBufferView[]} */
  const arrays = [];
  let bytes = 0;
  const placed = values => {
    const from = bytes;
    arrays.push(values);
    bytes += aligned(values.byteLength);
    return [from, from + values.byteLength];
  };
  const said = captures.map(({ name, droplets, molecules, sums, barcodes, proteins: own }) => ({
    name, droplets, molecules, sums: placed(sums), barcodes: placed(barcodes),
    ...(own === null ? {} : {
      proteins: {
        droplets: placed(own.droplets), sums: placed(own.sums), squares: placed(own.squares),
        near: { barcodes: placed(own.near.barcodes), molecules: placed(own.near.molecules), counts: placed(own.near.counts) },
      },
    }),
  }));
  const text = bytesOfText(JSON.stringify({ ids, names, ...(proteins === null ? {} : { proteins }), captures: said }));
  let at = aligned(text.length + 1);
  const content = allocateTypedArray(Uint8Array, at + bytes, 'What is kept of the raw droplets');
  content.set(text);
  content.fill(SPACE, text.length, at - 1);
  content[at - 1] = LINE_END;
  for (const { buffer, byteOffset, byteLength } of arrays) {
    content.set(new Uint8Array(buffer, byteOffset, byteLength), at);
    at += aligned(byteLength);
  }
  return content;
}

/**
 * How much a file of droplets holds: "812,345 empty droplets"; to a method
 * that reads its proteins (`tells`), "32 proteins", the droplets it takes as
 * empty being its own to choose.
 *
 * @param {Record<string, number>} counts
 * @param {'proteins'|null} [tells]
 */
export function sizeOfDroplets({ droplets, captures, proteins }, tells = null) {
  const several = captures > 1 ? `${formatCount(captures)} captures · ` : '';
  if (tells === 'proteins') return `${several}${proteins === 0 ? 'no proteins' : formatCountOf(proteins, 'protein')}`;
  return `${several}${captures > 1 ? formatCompactCount(droplets) : formatCount(droplets)} empty droplets`;
}

/**
 * The names a file's genes, or its proteins, are looked for by among a
 * dataset's: their identifiers or their names, whichever the dataset has more
 * of. A dataset that kept no identifiers names a few genes by theirs all the same.
 *
 * @param {{ids: string[], names: string[]}} features
 * @param {import('./gene-match.js').DatasetGenes} dataset
 * @returns {string[]}
 */
export function dropletGenes({ ids, names }, dataset) {
  const stable = word => ensemblStableId(word) ?? word;
  const known = new Set([...dataset.names, ...(dataset.identities?.ids.keys() ?? [])].map(stable));
  const held = words => words.reduce((count, word) => count + (known.has(stable(word)) ? 1 : 0), 0);
  return held(ids) >= held(names) ? ids : names;
}
