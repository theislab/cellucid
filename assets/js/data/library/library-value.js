/**
 * How a library file is named in an option, a step, a recipe and a session:
 * `{entry, version, sha256}` for one of the library's, `{file, sha256}` for a
 * person's own, and by `sha256` alone where the content is what counts (a
 * recipe's input), so the same file through either door is one result.
 *
 * A caller may write less (an entry's id), or send a person's own file or sets:
 * `store.js` `completeLibraryValue` makes the full form of it, which is what
 * a step records.
 */

import { isPlainRecord } from '../../utils/exact-record.js';

/** @typedef {{entry: string, version: string, sha256: string}} LibraryEntryValue */
/** @typedef {{file: string, sha256: string}} OwnFileValue */
/** @typedef {LibraryEntryValue|OwnFileValue} LibraryValue */

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DIGEST = /^[0-9a-f]{64}$/;

/** Whether `value` is the SHA-256 of a library file's content. */
export function isLibraryDigest(value) {
  return typeof value === 'string' && DIGEST.test(value);
}

/** Whether `value` can name an entry of the library. */
export function isLibraryId(value) {
  return typeof value === 'string' && ID.test(value);
}

/** Whether `value` can name a version of an entry. */
export function isLibraryVersion(value) {
  return typeof value === 'string' && VERSION.test(value);
}

const holdsOnly = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

/** Whether `value` is the full name of an entry of the library. @returns {value is LibraryEntryValue} */
export function isLibraryEntryValue(value) {
  return isPlainRecord(value) && holdsOnly(value, ['entry', 'version', 'sha256'])
    && isLibraryId(value.entry) && isLibraryVersion(value.version) && isLibraryDigest(value.sha256);
}

/** Whether `value` is the full name of a person's own file. @returns {value is OwnFileValue} */
export function isOwnFileValue(value) {
  return isPlainRecord(value) && holdsOnly(value, ['file', 'sha256'])
    && typeof value.file === 'string' && value.file.trim() !== '' && isLibraryDigest(value.sha256);
}

/** Whether `value` is a library file's full name. @returns {value is LibraryValue} */
export function isLibraryValue(value) {
  return isLibraryEntryValue(value) || isOwnFileValue(value);
}

/**
 * A library file's name as a step says it: the entry and its version as every
 * caller names them ("hallmark-human 2026.1"), a file by its own name. Takes
 * what a caller may write too (`store.js` `completeLibraryValue`), for a step
 * not run yet.
 *
 * @param {LibraryValue|string|{entry: string, version?: string}|{file: string, content: string}|{name: string}} value
 * @returns {string}
 */
export function libraryValueName(value) {
  if (typeof value === 'string') return value;
  const { entry, version, file, name } = /** @type {Record<string, string|undefined>} */ (value);
  return entry === undefined ? String(file ?? name) : version === undefined ? entry : `${entry} ${version}`;
}

/**
 * The files named anywhere in `value` (a step's parameters, the options of an
 * analysis, a recipe) that can be a person's own: each digest once, with the
 * first name it is met under. A recipe's input names a file by its digest
 * alone (`{library: <sha256>}`), whoever's it is: its name is null until
 * another place says it.
 *
 * @param {unknown} value - JSON data; typed arrays in it are passed over
 * @param {Map<string, string|null>} [found]
 * @returns {Map<string, string|null>} Digest to name
 */
export function ownFilesNamedIn(value, found = new Map()) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return found;
  if (Array.isArray(value)) {
    for (const item of value) ownFilesNamedIn(item, found);
    return found;
  }
  if (isOwnFileValue(value)) {
    found.set(value.sha256, found.get(value.sha256) ?? value.file);
    return found;
  }
  if (isPlainRecord(value) && holdsOnly(value, ['library']) && isLibraryDigest(value.library)) {
    const digest = /** @type {string} */ (value.library);
    if (!found.has(digest)) found.set(digest, null);
    return found;
  }
  for (const item of Object.values(value)) ownFilesNamedIn(item, found);
  return found;
}
