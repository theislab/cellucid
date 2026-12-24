/**
 * Why a Zarr store could not be read.
 *
 * - `ZarrFormatError`: the store is damaged or contradicts itself (metadata
 *   that is not valid JSON or misses a required field, a chunk that does not
 *   decode to its declared size).
 * - `ZarrUnsupportedError`: a valid store uses something this reader does not
 *   read (a codec, a data type, a chunk grid). `feature` names it, and the
 *   message says so in plain words.
 * - `ZarrNotServedError`: no store is served at a web address as a host
 *   that cannot list must serve one: nothing is published there
 *   (`zarr-no-store`), or the store has no consolidated metadata
 *   (`zarr-not-consolidated`); `page` names the host that answered with a web
 *   page in the store's place, else null. Nothing is damaged; the message
 *   says what to check or do.
 *
 * - `ZarrIncompleteError`: a chunk every whole copy of the store holds is not
 *   there: its array's writer says it stored every one (`every-chunk.js`), or
 *   the store's opener knows none is left out (`openZarr`'s `absence`). This
 *   copy is incomplete. `key` names the object.
 *
 * @module formats/zarr/errors
 */

/** The store is damaged or contradicts itself. */
export class ZarrFormatError extends Error {
  /**
   * @param {string} code - The rule of the format the store breaks (`zarr-…`, a codec's `lz4-…`,
   *   `zstd-…`, `blosc-…`), what a test of it asserts
   * @param {string} message
   * @param {ErrorOptions} [options]
   */
  constructor(code, message, options) {
    super(message, options);
    this.name = 'ZarrFormatError';
    this.code = code;
  }
}

/** The store is valid but uses a feature this reader does not read. */
export class ZarrUnsupportedError extends Error {
  /**
   * @param {string} feature - What is not supported, in a few words
   * @param {string} message
   */
  constructor(feature, message, options) {
    super(message, options);
    this.name = 'ZarrUnsupportedError';
    this.feature = feature;
  }
}

/** No store is served at a web address as a host that cannot list must serve one; nothing is damaged. */
export class ZarrNotServedError extends Error {
  /**
   * @param {'zarr-no-store'|'zarr-not-consolidated'} code - What is not served
   * @param {string} message
   * @param {{page?: string|null} & ErrorOptions} [options] - `page`: the host
   *   that answered with a web page in the store's place
   */
  constructor(code, message, { page = null, ...options } = {}) {
    super(message, options);
    this.name = 'ZarrNotServedError';
    this.code = code;
    this.page = page;
  }
}

/** A chunk every whole copy of the store holds is not in this one. */
export class ZarrIncompleteError extends Error {
  /** @param {string} storeName @param {string} key - The object that is not there */
  constructor(storeName, key) {
    super(
      `${storeName} is not whole: '${key}' is not in it, which every copy of it holds (an upload or a copy that was cut short, ` +
      "a file over the host's size limit, or another program that changed the store and left it out). Upload, copy or write the store again, then try again."
    );
    this.name = 'ZarrIncompleteError';
    this.code = 'zarr-chunk-missing';
    this.key = key;
  }
}
