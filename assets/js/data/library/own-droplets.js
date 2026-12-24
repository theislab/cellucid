/**
 * A person's own files of raw droplets as a file of the library
 * (`droplets.js`): one matrix a capture, as Cell Ranger writes it
 * (`raw_feature_bc_matrix`, its one file or its three), or an `.h5ad` or
 * `.loom` of the same (`raw-droplets-files.js`). Each is read in a reader of
 * its own, beside the dataset open, and only what is said of its soup is
 * kept: a file of hundreds of megabytes becomes a few.
 */

import { isExplainedFailure } from '../data-source.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { narrowest, writeDroplets } from './droplets.js';
import { unreadableFile } from './library-refused.js';

/**
 * Several files' features as one list, each by its identifier and name: the
 * list, and where each file's are in it (-1 for one left out).
 *
 * @param {Array<{ids: string[], names: string[]}>} files
 * @param {(file: number, feature: number) => boolean} holds - Whether one of a file is of the list
 * @returns {{ids: string[], names: string[], placed: number[][]}}
 */
function together(files, holds) {
  /** @type {Map<string, number>} */
  const places = new Map();
  const ids = [];
  const names = [];
  const placed = files.map((each, file) => each.ids.map((id, feature) => {
    if (!holds(file, feature)) return -1;
    const key = `${id}\t${each.names[feature]}`;
    let place = places.get(key);
    if (place === undefined) {
      places.set(key, place = ids.length);
      ids.push(id);
      names.push(each.names[feature]);
    }
    return place;
  }));
  return { ids, names, placed };
}

/** The rows of `rows`, a value at each of `places`, with each value at its place among `count`; one of no place reads 0. */
function placedRows(rows, places, count) {
  const width = places.length;
  const length = (rows.length / width) * count;
  const what = 'What a capture\'s proteins read';
  const out = rows instanceof Float64Array ? allocateTypedArray(Float64Array, length, what) : allocateTypedArray(Uint32Array, length, what);
  for (let from = 0, to = 0; from < rows.length; from += width, to += count) {
    for (let at = 0; at < width; at++) out[to + places[at]] += rows[from + at];
  }
  return out;
}

/** What a capture's proteins read, on the list of `count` proteins of all the files, where its own are at `places`. */
function onEveryProtein({ droplets, sums, squares, near }, places, count) {
  if (places.length === count && places.every((place, at) => place === at)) return { droplets, sums, squares, near };
  return {
    droplets, sums: placedRows(sums, places, count), squares: placedRows(squares, places, count), near: { ...near, counts: narrowest(placedRows(near.counts, places, count)) },
  };
}

/**
 * The files' droplets in the library's form: the genes with a molecule in
 * one of them, each by its identifier and name, and every capture's sums over
 * those; and where each file counted proteins too, every protein and what each
 * capture's read. Files of which some counted none hold none: a protein's
 * background is told from every capture alike.
 *
 * @param {Array<{name: string, read: import('../anndata/droplets.js').DropletsRead}>} files - By name
 * @returns {Uint8Array}
 */
function writtenDroplets(files) {
  const { ids, names, placed } = together(files.map(({ read }) => read), (file, gene) => files[file].read.captures.some(capture => capture.sums[gene] > 0));
  const proteins = files.every(({ read }) => read.proteins !== null)
    ? together(files.map(({ read }) => /** @type {{ids: string[], names: string[]}} */ (read.proteins)), () => true)
    : null;
  const captures = files.flatMap(({ name, read }, file) => read.captures.map(({ around, droplets, molecules, sums, barcodes, proteins: own }) => {
    const genes = allocateTypedArray(Float64Array, ids.length, 'A capture\'s molecules by gene');
    placed[file].forEach((place, gene) => { if (place >= 0) genes[place] += sums[gene]; });
    return {
      name: read.captures.length === 1 ? name : `${name} (${around})`, droplets, molecules, sums: genes, barcodes,
      proteins: proteins === null ? null : onEveryProtein(/** @type {import('./droplets.js').CaptureProteins} */ (own), proteins.placed[file], proteins.ids.length),
    };
  }));
  return writeDroplets({ ids, names, proteins: proteins === null ? null : { ids: proteins.ids, names: proteins.names }, captures });
}

/**
 * A person's own raw droplets as one file of the library.
 *
 * @param {ReadonlyArray<import('../raw-droplets-files.js').RawDroplets>} captures - One or more
 * @param {{createReader: () => import('../anndata-reader-client.js').AnnDataReaderClient, signal?: AbortSignal|null,
 *   onProgress?: ((done: number) => void)|null}} ask - `createReader`: a reader of their own, closed when they are read;
 *   `onProgress`: told the part of the files read so far, 0 to 1
 * @returns {Promise<import('./kinds.js').OwnContent>}
 */
export async function readOwnDroplets(captures, { createReader, signal = null, onProgress = null }) {
  const whole = captures.reduce((sum, { size }) => sum + size, 0);
  const read = [];
  let before = 0;
  const client = createReader();
  try {
    for (const capture of captures) {
      const { name, size } = capture;
      try {
        read.push({ name, read: await client.readDroplets(capture, { signal, onProgress: onProgress === null ? null : done => onProgress((before + done * size) / Math.max(1, whole)) }) });
      } catch (error) {
        if (!isExplainedFailure(error)) throw error;
        throw unreadableFile(name, `cannot be read as raw droplets. ${error.message}`);
      }
      before += size;
    }
  } finally {
    client.close();
  }
  // The same files are the same content in whichever order they were chosen.
  read.sort((a, b) => (a.name < b.name ? -1 : 1));
  const unnamed = read.filter(each => each.read.captures.some(({ barcodes }) => barcodes.length === 0));
  const notes = unnamed.length === 0 ? [] : [`${formatCountOf(unnamed.length, 'file')} ${unnamed.length === 1 ? 'names its' : 'name their'} droplets by no barcode, so whose sample ${unnamed.length === 1 ? 'it is' : 'they are'} cannot be checked.`];
  return { content: writtenDroplets(read), notes };
}
