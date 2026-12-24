/**
 * Bytes that do not decode are read once more, from their host.
 *
 * What is fetched is kept as it arrives, before anything decodes it: by the
 * byte reader, in the page's memory (`range-cache.js`) and in this browser
 * (`data/kept/kept-parts.js`). So bytes changed on their way would be read
 * from there each time they are asked for. A piece that breaks its format is
 * therefore read anew (`readAnew` of a byte source or reader, the option
 * `anew` of a Zarr store: past every copy kept, which the bytes that arrive
 * replace) and decoded again. A piece that breaks it still is so at its
 * host, and that is told.
 *
 * What no piece shows alone (uncompressed values outside their matrix) fails
 * the read that puts the pieces together: asked again, that read doubts the
 * copies (`doubtCopies` of a byte reader or a store, for as long as it runs:
 * `data/anndata-reader-worker.js`).
 *
 * @module formats/io/anew
 */

/**
 * The piece `attempt(false)` reads and decodes; where its bytes break their
 * format (`damaged(error)`), what `attempt(true)` makes of them read anew.
 *
 * @template T
 * @param {(anew: boolean) => Promise<T>} attempt
 * @param {(error: unknown) => boolean} damaged
 * @returns {Promise<T>}
 */
export function decodedOrAnew(attempt, damaged) {
  return attempt(false).catch(error => {
    if (!damaged(error)) throw error;
    return attempt(true);
  });
}
