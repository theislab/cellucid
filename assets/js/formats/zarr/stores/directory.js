/**
 * A store picked or dropped as a folder: its files, keyed by path.
 *
 * Accepts a `Map` from relative path to `File`, or the `File`s of a folder
 * selection (keyed by `webkitRelativePath`). When every path starts with the
 * picked folder's own name (`pbmc.zarr/obs/.zattrs`), that folder is the
 * store root and its name is dropped from the keys. Nothing is read until a
 * key is asked for; reads of many files run many at a time (a view's ahead
 * of background work's, `createLimiter`), each a `File.slice().arrayBuffer()`
 * of only the bytes needed. Every read measures the folder's link
 * (`formats/io/link.js`): what one more read costs, in bytes, is its merge
 * gap. Ranges of one file asked for in the same task, by any number of reads
 * (the inner chunks of a shard, the few counted entries of many genes in one
 * chunk file), are read as one slice where they lie within that gap, as a
 * web host's are (`batchedRanges`): a file read costs a fixed open whatever
 * its length.
 *
 * A file is read through the `File` the folder gave, which reads as it was
 * when given: a file written since is read through the `File` its writer
 * gives (`update`: what a save into the folder wrote and removed,
 * `data/anndata/write/in-place.js`), never by listing the folder again. A
 * read the browser refuses (the file deleted, moved or changed by anything
 * else since) fails naming the file by its path in the folder, and asks for
 * the folder to be opened again (`byte-source.js` `unreadableFile`).
 *
 * @module formats/zarr/stores/directory
 */

import { ZarrFormatError } from '../errors.js';
import { isMacOSMetadata } from '../../zip/names.js';
import { LOCAL_MERGED_READ_BYTES, batchedRanges, createLimiter, normalizeKey, storeRootPrefix } from './common.js';
import { LinkMeter } from '../../io/link.js';
import { LOCAL_POLICY, unreadableFile } from '../../io/byte-source.js';
import { isRefusedFileRead } from '../../io/refused-reads.js';

/**
 * Local file reads in flight at once: enough that chunk files arrive faster
 * than the decode workers consume them; more only buffers files ahead of the
 * decoders and takes the reader thread from the work it does on them. A
 * scheduling choice (measured: 21_decisions_decoders_and_codecs.md).
 */
const LOCAL_CONCURRENCY = 16;

/** What the person does when the browser refuses to read a file of the folder (`byte-source.js` `unreadableFile`). */
const OPEN_FOLDER_AGAIN = 'Open the folder again.';

/**
 * Apply to `files` (keyed by path, each below `prefix`) what changed in the
 * folder: first `removed`, each path removed (a file, or a folder with
 * every file below it), then `files`, each written or rewritten as it is
 * now; both keyed below the store root.
 */
function applyFolderChanges(files, { files: written = new Map(), removed = [] }, prefix) {
  for (const path of removed) {
    const gone = prefix + normalizeKey(path);
    for (const key of [...files.keys()]) if (key === gone || key.startsWith(`${gone}/`)) files.delete(key);
  }
  for (const [key, file] of written) files.set(prefix + normalizeKey(key), file);
}

/**
 * The files of a picked folder (`Map` from path to `File`, as a folder
 * source holds them) after a save into the store it holds changed some
 * (`update`'s changes, keyed below the store root): a new map, the files
 * given left as they are.
 *
 * @param {Map<string, Blob>} files
 * @param {{files?: Map<string, Blob>, removed?: Iterable<string>}} changes
 * @returns {Map<string, Blob>}
 */
export function folderFilesAfter(files, changes) {
  const after = new Map(files);
  applyFolderChanges(after, changes, storeRootPrefix([...files.keys()].map(normalizeKey)) ?? '');
  return after;
}

/**
 * @param {Map<string, Blob>|Iterable<File>} files
 * @param {{name?: string, concurrency?: number, maxReadBytes?: number, link?: LinkMeter|null,
 *          readBlob?: (blob: Blob) => Promise<ArrayBuffer>}} [options]
 *   `maxReadBytes` is the longest slice ranges are merged into (a single
 *   range longer than it is read as it is); `link` measures every read (a
 *   local file's, `LOCAL_POLICY`, by default); `readBlob` reads one file or
 *   slice (default `blob.arrayBuffer()`).
 */
export function directoryStore(files, {
  name,
  concurrency = LOCAL_CONCURRENCY,
  maxReadBytes = LOCAL_MERGED_READ_BYTES,
  link = null,
  readBlob = blob => blob.arrayBuffer(),
} = {}) {
  const meter = link ?? new LinkMeter(LOCAL_POLICY);
  const raw = new Map();
  if (files instanceof Map) {
    for (const [path, file] of files) raw.set(normalizeKey(path), file);
  } else {
    for (const file of files) raw.set(normalizeKey(file.webkitRelativePath || file.name), file);
  }
  for (const key of [...raw.keys()]) if (key === '' || isMacOSMetadata(key)) raw.delete(key);
  const prefix = storeRootPrefix(raw.keys());
  if (prefix === null) {
    throw new ZarrFormatError('The selected folder does not hold a Zarr store: it has no zarr.json, .zgroup, .zarray or .zmetadata at its top. Select the .zarr folder itself.');
  }
  const map = new Map();
  for (const [key, file] of raw) if (key.startsWith(prefix)) map.set(key.slice(prefix.length), file);
  const storeName = name ?? (prefix ? prefix.slice(0, -1) : 'store.zarr');
  const limit = createLimiter(concurrency);
  const stats = { requests: 0, bytes: 0 };

  async function readSlice(file, start, end, signal, activity) {
    activity?.planned?.(end - start);
    return limit(async () => {
      const begun = meter.begin();
      let bytes;
      try {
        bytes = new Uint8Array(await readBlob(start === 0 && end === file.size ? file : file.slice(start, end)));
      } catch (error) {
        meter.end(begun, null);
        if (!isRefusedFileRead(error)) throw error;
        throw unreadableFile(`${storeName}/${keyOfFile(file)}`, error, { again: OPEN_FOLDER_AGAIN });
      }
      meter.end(begun, bytes.length);
      if (bytes.length !== end - start) {
        throw new ZarrFormatError(`${storeName}: a file changed while the store was open; open it again.`);
      }
      stats.requests++;
      stats.bytes += bytes.length;
      activity?.fetched?.(bytes.length, 1);
      return bytes;
    }, signal, activity);
  }

  /** The key `file` is read under now (a refused read names it; found then, never kept). */
  const keyOfFile = file => {
    for (const [key, held] of map) if (held === file) return key;
    return file.name ?? 'a file';
  };

  // A key the store's documents name in another Unicode form than the
  // folder's file name (a decomposed `café` from macOS, a composed one in
  // the metadata) finds its file in one form (`open.js` `sameForm`).
  let byForm = null;
  const fileOf = key => {
    const file = map.get(key);
    if (file !== undefined) return file;
    byForm ??= new Map([...map].map(([path, item]) => [path.normalize('NFC'), item]));
    return byForm.get(key.normalize('NFC'));
  };

  const get = async (key, { signal = null, activity = null } = {}) => {
    const file = fileOf(key);
    if (file === undefined) return null;
    return readSlice(file, 0, file.size, signal, activity);
  };
  /** What one more read costs on the folder's link, in bytes (its merge gap). */
  const mergeGapBytes = () => meter.mergeGapBytes;
  const ranged = batchedRanges({
    read: (file, start, end, { signal, activity }) => readSlice(file, start, end, signal, activity),
    gap: mergeGapBytes,
    maxBytes: () => maxReadBytes,
  });

  /**
   * Take what changed in the folder since it was given: `removed`, each path
   * removed (a file, or a folder with every file below it), then `files`,
   * each file written or rewritten as it is now; both by key below the
   * store root.
   *
   * @param {{files?: Map<string, Blob>, removed?: Iterable<string>}} changes
   */
  function update(changes) {
    applyFolderChanges(map, changes, '');
    byForm = null;
  }

  return Object.freeze({
    name: storeName,
    get,
    getMany: (keys, options) => Promise.all(keys.map(key => get(key, options))),
    async getRanges(key, ranges, options = {}) {
      const file = fileOf(key);
      if (file === undefined) return null;
      return Promise.all(ranges.map(range => {
        const start = range.suffix !== undefined ? Math.max(0, file.size - range.suffix) : range.offset;
        const end = range.suffix !== undefined ? file.size : range.offset + range.length;
        if (start < 0 || end > file.size) throw new ZarrFormatError(`${storeName}: '${key}' is shorter than its index says.`);
        return ranged(file, start, end - start, options);
      }));
    },
    mergeGapBytes,
    storedSize: key => fileOf(key)?.size ?? 0,
    list: () => [...map.keys()],
    stats: () => ({ ...stats }),
    update,
  });
}
