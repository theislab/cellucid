/**
 * What the person is told, up front, about a file that cannot be read in
 * parts: one of the formats that are one stream (`access: 'stream'` in
 * `input-formats.js`: an R object, a MatrixMarket folder), a file whose
 * matrix is stored in one piece (`transcode/large-chunks.js`), or any file on a
 * host that serves no parts of files. Such a file is read whole, once,
 * before it opens; the opening says so while it reads
 * (`data/opening-progress.js`, its `note`), and the Dataset box says what
 * became of it (`app/ui/modules/dataset-card.js`).
 *
 * Every sentence names how much is read, that what is read is kept (for
 * later visits, for the tab, or in memory: `transcode/space.js`), and what
 * is read in parts instead. One module, so the opening, the Dataset box and
 * the documentation (`cellucid-python/docs/user_guide/web_app/b_data_loading/
 * 01_loading_options_overview.md`, "Which formats are read in parts") cannot drift apart.
 *
 * @module data/whole-read-notice
 */

import { inputFormat, isInputFormatId } from './input-formats.js';
import { PLACES, placePath } from '../words/place-names.js';
import { formatBytes } from '../utils/format-units.js';
import { upperFirst } from '../utils/text-case.js';

/** What is read in parts instead of a format that is one stream. */
export const READ_IN_PARTS_INSTEAD =
  'A Cellucid-ready AnnData (cellucid_prepare() in R, cellucid.prepare() in Python) is read in parts instead: only what each view needs.';

/** A format label with its article: "an R object (.rds)", "a MatrixMarket folder". */
function withArticle(label) {
  return `${/^([aeiou]|r\b)/i.test(label) ? 'an' : 'a'} ${label}`;
}

/** "all 1.2 GB of it" or "all of it" when the size is not known. */
function howMuch(bytes) {
  return Number.isFinite(bytes) && bytes > 0 ? `all ${formatBytes(bytes)} of it` : 'all of it';
}

/** Why what is read is kept in memory: there is no storage, or it was silent (`utils/storage-wait.js`). */
const KEPT_IN_MEMORY = 'kept in memory until this tab closes (this browser gives this page no storage, or it gave no answer in time)';

/** Where what is read is kept, as a clause. */
function keptClause({ kept, persistent }) {
  if (kept === 'memory') return KEPT_IN_MEMORY;
  return persistent
    ? 'kept in this browser, so opening it again takes seconds'
    : 'kept in this browser until this tab closes';
}

/**
 * The note of an opening that reads a format that is one stream, or opens
 * what such a read kept before.
 *
 * @param {{format: string, bytes?: number|null, kept: 'opfs'|'memory', persistent: boolean, reused: boolean,
 *   arrays?: {bytes: number}|null}} read
 *   `format`: the input format id; `bytes`: the file's size (a folder's:
 *   the files read; the arrays' in the file); `kept`, `persistent`: where the
 *   store is kept (`transcode/session.js` `Conversion`); `reused`: opened from
 *   what an earlier read kept; `arrays`: only a file's matrix is read so, and
 *   the bytes kept of it
 * @returns {string}
 */
export function wholeReadNote({ format, bytes = null, kept, persistent, reused, arrays = null }) {
  const label = isInputFormatId(format) ? inputFormat(format).label : 'file';
  if (arrays !== null) {
    return reused
      ? "Its matrix was opened from this browser's storage, where it was kept when it was first read: it is not read again."
      : `This file holds its matrix in one piece, as R's HDF5 writers store it, so no part of it can be read alone: ${howMuch(bytes)} is read once, ` +
        `and the matrix, ${formatBytes(arrays.bytes)} unpacked, is ${keptClause({ kept, persistent })}. Everything else is read in parts.`;
  }
  if (reused) {
    return `Opened from this browser's storage, where it was kept when it was first read whole: none of the ${label} is read again.`;
  }
  const subject = withArticle(label);
  return `${upperFirst(subject)} cannot be read in parts: ${howMuch(bytes)} is read once, ` +
    `and what Cellucid shows of it is ${keptClause({ kept, persistent })}. ${READ_IN_PARTS_INSTEAD}`;
}

/**
 * The note of an opening that downloads a file whole because its host
 * serves no parts of files.
 *
 * @param {{host: string, why: string, bytes?: number|null, kept: 'opfs'|'memory', persistent: boolean}} download
 *   `why`: the host's reason, as a clause (`link-source.js`)
 * @returns {string}
 */
export function wholeDownloadNote({ host, why, bytes = null, kept, persistent }) {
  const where = kept === 'memory'
    ? KEPT_IN_MEMORY
    : persistent
      ? 'kept in this browser, so opening it again downloads nothing'
      : 'kept in this browser until this tab closes';
  return `${host} serves this file only whole (${why}): ${howMuch(bytes)} is downloaded once before it opens, and ${where}. ` +
    'From a host that serves parts of files (GitHub, Zenodo, Hugging Face, a static web server), only what each view needs is read.';
}

/**
 * The note of an opening that downloads a compressed copy of a file read in
 * parts (`x.h5ad.gz`, `input-formats.js` `compressedFormatOfName`): read
 * whole once, decompressed as it arrives, and read in parts from where it
 * is kept.
 *
 * @param {{name: string, bytes?: number|null, kept: 'opfs'|'memory', persistent: boolean}} download
 * @returns {string}
 */
export function compressedCopyNote({ name, bytes = null, kept, persistent }) {
  const where = kept === 'memory'
    ? KEPT_IN_MEMORY
    : persistent
      ? 'kept in this browser, so opening it again downloads nothing'
      : 'kept in this browser until this tab closes';
  return `${name} is a gzip-compressed copy, which has no index a part could be found by: ${howMuch(bytes)} is downloaded once ` +
    `and decompressed as it arrives, then read in parts, ${where}. Where its host also has the uncompressed file, open that one: ` +
    'only what each view needs is read.';
}

/**
 * The Dataset box's one line for a dataset read whole once.
 *
 * @param {{kept: 'opfs'|'memory', persistent?: boolean, whole?: boolean, reused: boolean, arrays?: Object}} conversion
 *   `whole: false`: an uncompressed R file, its structure read and its
 *   arrays read in place, or with `arrays` a file whose matrix alone was read once
 * @returns {string}
 */
export function wholeReadLine(conversion) {
  if (conversion.arrays !== undefined && conversion.reused) return "Matrix opened from this browser's storage, read on an earlier open";
  const read = conversion.arrays !== undefined
    ? 'Matrix read once (it is stored in one piece)'
    : conversion.whole === false ? 'Structure read once (arrays read in place)' : 'Read whole once (it cannot be read in parts)';
  if (conversion.kept === 'memory') return `${read}, into memory for this tab`;
  if (conversion.reused) return `Opened from this browser's storage, ${conversion.whole === false ? 'its structure read' : 'read whole'} on an earlier open`;
  return conversion.persistent === true
    ? `${read}, kept in this browser's storage for next time`
    : `${read}, into this browser's storage for this tab`;
}

/**
 * Where a dataset read whole once is kept, as the Dataset box's Details
 * row says it.
 *
 * @param {{kept: 'opfs'|'memory', persistent?: boolean, reused: boolean}} conversion
 * @returns {string}
 */
export function wholeReadKept(conversion) {
  if (conversion.kept === 'memory') {
    return 'In memory until this tab closes: this browser gives this page no storage (as in a private window), or its storage gave no answer in time';
  }
  const where = "In this browser's storage (the origin-private file system)";
  const until = conversion.persistent === true
    ? ` until it is removed (${placePath(PLACES.session, PLACES.stored)} › Manage…) or the browser needs the room`
    : ' until this tab closes';
  return conversion.reused ? `${where}${until}; read when it was first opened, not again` : `${where}${until}`;
}
