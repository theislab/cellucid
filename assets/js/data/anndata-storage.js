/**
 * Where one open AnnData dataset is stored, as the Dataset box in the
 * Session panel says it: the format, how it is packaged, whether it is read
 * from this computer or in place from a host, its address, and its size when
 * the host or the file system states one.
 *
 * Every fact is read from the source the reader opened (`{file}`: a `File`
 * or a remote file `{url, size}`; `{files, rootName}`: a picked folder, or
 * remote files that make one dataset;
 * `{url}`: a store folder on a web host) and from what the reader found it
 * to be (its input format, layout and Zarr version); nothing is guessed from
 * a dataset's name.
 *
 * @module data/anndata-storage
 */

import { isInputFormatId } from './input-formats.js';
import { addressOf } from './transfer-log.js';
import { elementNameAt } from './anndata/missing-parts.js';
import { formatCountOf } from '../utils/format-units.js';

/**
 * @typedef {Object} AnnDataStorage
 * @property {string} format - The input format id (`data/input-formats.js`)
 * @property {2|3|null} zarrVersion - The Zarr format version, null for any other container
 * @property {'file'|'zip'|'folder'} layout - How the dataset arrived
 * @property {boolean} remote - Read in place from a host, not from this computer
 * @property {string|null} url - The address read from (remote only), without a query string
 * @property {string} name - The file or folder name
 * @property {number|null} bytes - Size of the file, archive or folder, when known
 * @property {import('./anndata/transcode/session.js').Conversion|null} conversion -
 *   For a format, or arrays of a file, read once into this browser
 *   (`anndata/transcode/`): where the store is kept for the tab's life,
 *   whether an earlier opening in the tab had kept it, what was not read,
 *   and how it was read where the source does not say it; null for a file
 *   read in place
 * @property {readonly string[]} notes - What the reader left out of the
 *   dataset as it opened, and why (a column it cannot read: `AnnDataReader.notes`)
 * @property {readonly string[]} unmetDefaults - The defaults the file states
 *   about itself that it no longer holds (`BaseAnnDataAdapter.unmetDefaults`)
 * @property {ReadonlyArray<{element: string, parts: number}>} [missing] - The parts of its elements that the reads so far
 *   found missing and took as zero (`anndata/missing-parts.js`)
 */

function isRemote(file) {
  return file !== null && typeof file === 'object' && typeof file.url === 'string' &&
    !(typeof Blob !== 'undefined' && file instanceof Blob);
}

/** A reader's conversion facts, checked and frozen (null when there are none). */
function conversionOf(conversion) {
  if (conversion === null || conversion === undefined) return null;
  const { kept, persistent, whole, reused, notes, readAs, arrays = null, matrices = null } = conversion;
  if ((kept !== 'opfs' && kept !== 'memory') || typeof persistent !== 'boolean' || typeof whole !== 'boolean' ||
    typeof reused !== 'boolean' || !Array.isArray(notes) || notes.some(note => typeof note !== 'string') ||
    (readAs !== undefined && typeof readAs !== 'string') ||
    (arrays !== null && !(Array.isArray(arrays.paths) && arrays.paths.every(path => typeof path === 'string') && sizeOf({ size: arrays.bytes }) !== null)) ||
    (matrices !== null && !(Array.isArray(matrices) && matrices.every(({ matrix, file }) => typeof matrix === 'string' && typeof file === 'string')))) {
    throw new TypeError(
      'A conversion says where it is kept (opfs or memory), whether for later visits, whether the file was read whole, ' +
      'whether it was reused, its notes, how it was read where the source does not say it, the arrays it is of when it is not of the file, and which file each of several matrices is of.'
    );
  }
  return Object.freeze({
    kept, persistent, whole, reused, notes: Object.freeze([...notes]), ...(readAs === undefined ? {} : { readAs }),
    ...(arrays === null ? {} : { arrays: Object.freeze({ paths: Object.freeze([...arrays.paths]), bytes: arrays.bytes }) }),
    ...(matrices === null ? {} : { matrices: Object.freeze([...matrices]) }),
  });
}

/**
 * What of a dataset was not read, a sentence each: what a conversion passed
 * over, then what the reader left out as it opened.
 *
 * @param {AnnDataStorage|null} storage
 * @returns {string[]}
 */
export function leftOutNotes(storage) {
  return [...(storage?.conversion?.notes ?? []), ...(storage?.notes ?? [])];
}

/** How many parts of a dataset its reads found missing so far. */
export const missingCount = storage => (storage?.missing ?? []).reduce((sum, { parts }) => sum + parts, 0);

/**
 * What is said of a dataset some of whose stored parts are not there, a
 * sentence each: how many of each element, what their values are taken as,
 * and what else looks so; none of a dataset read whole.
 *
 * @param {Pick<AnnDataStorage, 'missing'>|null} storage
 * @returns {string[]}
 */
export function missingNotes(storage) {
  const missing = storage?.missing ?? [];
  if (missing.length === 0) return [];
  return [
    ...missing.map(({ element, parts }) => `${formatCountOf(parts, 'part')} of ${elementNameAt(element)} ${parts === 1 ? 'was' : 'were'} found missing where this dataset is read from: the values there are taken as zero.`),
    'A part that holds only zeros may have been left out on purpose; a file cut short, or not uploaded whole, looks the same. Compare it with the original.',
  ];
}

function sizeOf(value) {
  return Number.isSafeInteger(value?.size) && value.size >= 0 ? value.size : null;
}

/**
 * Describe the storage of one dataset from the source its reader opened.
 *
 * @param {Object} source - What `AnnDataReaderClient.open()` was given
 * @param {{format: string, layout: 'file'|'zip'|'folder', name: string, zarrVersion?: 2|3|null,
 *   conversion?: Object|null, notes?: string[], droplets?: import('./anndata/droplet-choice.js').OpenedDroplets|null}} opened - What
 *   the reader found the source to be, the name it gave it, for a format read once, its conversion, what it left out, and which
 *   droplets of a file of every droplet are open
 * @param {string[]} [unmetDefaults] - The file's own defaults it no longer holds
 * @returns {Readonly<AnnDataStorage>}
 */
export function describeAnnDataStorage(source, { format, layout, name, zarrVersion = null, conversion = null, notes = [], droplets = null }, unmetDefaults = []) {
  if (!isInputFormatId(format)) throw new TypeError(`Unknown input format '${String(format)}'.`);
  const version = zarrVersion === 2 || zarrVersion === 3 ? zarrVersion : null;
  const converted = conversionOf(conversion);
  if (!Array.isArray(notes) || notes.some(note => typeof note !== 'string')) {
    throw new TypeError('What the reader left out of a dataset is a list of sentences.');
  }
  const said = { conversion: converted, notes: Object.freeze([...notes]), unmetDefaults: Object.freeze([...unmetDefaults]), droplets };
  if (source?.file !== undefined) {
    if (layout !== 'file' && layout !== 'zip') throw new TypeError(`One file cannot arrive in a ${String(layout)} layout.`);
    const remote = isRemote(source.file);
    return Object.freeze({
      format,
      zarrVersion: version,
      layout,
      remote,
      url: remote ? addressOf(source.file.url) : null,
      name,
      bytes: sizeOf(source.file),
      ...said,
    });
  }
  if (layout !== 'folder') throw new TypeError(`A folder cannot arrive in a ${String(layout)} layout.`);
  if (source?.files instanceof Map) {
    let bytes = 0;
    for (const file of source.files.values()) bytes += sizeOf(file) ?? 0;
    // Files on a host that make one dataset (`loadRemoteFileSet`): the
    // address is the folder the first of them is in.
    const [first] = source.files.values();
    const remote = isRemote(first);
    return Object.freeze({
      format,
      zarrVersion: version,
      layout,
      remote,
      url: remote ? addressOf(new URL('.', first.url).href) : null,
      name,
      bytes,
      ...said,
    });
  }
  if (typeof source?.url === 'string') {
    return Object.freeze({
      format,
      zarrVersion: version,
      layout,
      remote: true,
      url: addressOf(source.url),
      name,
      bytes: null,
      ...said,
    });
  }
  throw new TypeError('A dataset source is a file {file}, a folder {files, rootName} or a folder URL {url}.');
}
