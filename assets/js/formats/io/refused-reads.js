/**
 * A browser's refusal to read a snapshot of a file: a `File` of a picked
 * file or folder, or an origin-private file's `getFile()`, reads as the file
 * was when it was given. Deleted or moved since, the read fails with
 * `NotFoundError`; written since, `NotReadableError` (Node says
 * `NotReadableError` for both, and Chromium says it as well where it has no
 * memory for the answer: `byte-source.js` `readFileRange` tells the two
 * apart); a permission taken back, `NotAllowedError`
 * or `SecurityError`. A file of the person's is then said by its path
 * (`byte-source.js` `unreadableFile`); a copy this app keeps is damaged and
 * made again (`page-checks.js` `checkedRead`).
 *
 * @module formats/io/refused-reads
 */

const REFUSED_FILE_READS = new Set(['NotFoundError', 'NotReadableError', 'NotAllowedError', 'SecurityError']);

/** Whether `error` is a browser's refusal to read a snapshot of a file, or a failure it caused. */
export function isRefusedFileRead(error) {
  const name = /** @type {{name?: unknown}} */ (error)?.name;
  if (typeof name === 'string' && REFUSED_FILE_READS.has(name)) return true;
  const cause = /** @type {{cause?: unknown}} */ (error)?.cause;
  return cause !== undefined && cause !== error && REFUSED_FILE_READS.has(/** @type {{name?: unknown}} */ (cause)?.name);
}

/**
 * Why the browser refused to read a file, in a person's words.
 *
 * @param {unknown} cause
 * @returns {string}
 */
export function refusedReadReason(cause) {
  const name = /** @type {{name?: unknown}} */ (cause)?.name;
  if (name === 'NotFoundError') return 'it was moved or deleted since it was opened';
  if (name === 'NotReadableError') return 'it was changed, moved or deleted since it was opened';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'this page may no longer read it';
  const words = /** @type {{message?: unknown}} */ (cause)?.message;
  return typeof words === 'string' && words !== '' ? words : String(cause);
}
