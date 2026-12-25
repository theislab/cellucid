/**
 * Why a file of the library, or a person's own, cannot be used: the sentence
 * a person reads, which says what to do, and the code of the rule it breaks.
 * An action refused by one is refused by the same code
 * (`app/actions/refusal-codes.js`).
 */

/** The rules a library file is refused by. */
export const LIBRARY_REFUSALS = Object.freeze({
  /** It is not in this browser and could not be downloaded. */
  unavailable: 'library-unavailable',
  /** This browser's storage gives no answer about a person's own file, which is nowhere else. */
  silent: 'library-storage-silent',
  /** What was downloaded is not the file the library lists. */
  changed: 'library-changed',
  /** The library lists no such entry, version or kind of file. */
  noSuchEntry: 'library-no-such-entry',
  /** A library file has no gene set of the name asked for. */
  noSuchSet: 'library-no-such-set',
  /** A person's own file is not in this browser. */
  fileMissing: 'library-file-missing',
  /** A person's own file, or the sets a caller gave, does not hold what the kind asks for. */
  fileUnreadable: 'library-file-unreadable',
  /** Not one of its genes is in the dataset. */
  noGenes: 'library-no-genes',
  /** Not one of its sets, or sources, has as many genes here as was asked for. */
  noSetsInSize: 'library-no-sets-in-size',
});

/**
 * Whether only a way to the file is missing (a connection, the browser's
 * storage): nothing is wrong with what was asked for, so a Run stays on, as
 * pressing it is the next try.
 *
 * @param {any} error
 * @returns {boolean}
 */
export const isOutOfReach = error => error?.code === LIBRARY_REFUSALS.unavailable || error?.code === LIBRARY_REFUSALS.silent;

/** The library's refusal. */
export class LibraryRefused extends Error {
  /**
   * @param {string} code - One of `LIBRARY_REFUSALS`
   * @param {string} message - What is wrong and what to do
   * @param {ErrorOptions} [options]
   */
  constructor(code, message, options) {
    super(message, options);
    this.name = 'LibraryRefused';
    this.code = code;
  }
}

/** A person's own file refused: `name`, then why and what to do. @param {string} name @param {string} why @param {ErrorOptions} [options] */
export function unreadableFile(name, why, options) {
  return new LibraryRefused(LIBRARY_REFUSALS.fileUnreadable, `"${name}" ${why}`, options);
}
