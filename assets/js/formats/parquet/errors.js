/**
 * Why a Parquet file could not be read.
 *
 * - `ParquetFormatError`: the file is damaged, cut short or no Parquet file.
 * - `ParquetUnsupportedError`: a valid file uses something this reader does
 *   not read (an encrypted footer, a list column, a codec). `feature` names
 *   it.
 *
 * @module formats/parquet/errors
 */

/** The file is damaged or contradicts itself. */
export class ParquetFormatError extends Error {
  /**
   * @param {string} code - The rule of the format broken: `parquet-…`
   * @param {string} message
   * @param {{cause?: unknown}} [options]
   */
  constructor(code, message, { cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ParquetFormatError';
    this.code = code;
  }
}

/** The file is valid but uses something this reader does not read. */
export class ParquetUnsupportedError extends Error {
  /**
   * @param {string} feature - What is not supported, in a few words
   * @param {string} message
   */
  constructor(feature, message) {
    super(message);
    this.name = 'ParquetUnsupportedError';
    this.feature = feature;
  }
}
