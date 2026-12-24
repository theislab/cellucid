/**
 * The mark of an array whose writer stores every chunk.
 *
 * Zarr reads a chunk that is not there as the fill value, and most writers
 * leave out a chunk that holds nothing else, so by itself a store does not
 * say whether a missing chunk is a run of zeros or a file that was lost: an
 * upload cut short, a file over a host's size limit, a folder copied in
 * part. Cellucid's writers (this app's, cellucid-python's, cellucid-r's)
 * store every chunk and say so on each array, in its attributes; the read of
 * a chunk such an array lacks is then refused (`errors.js`
 * `ZarrIncompleteError`), never filled in.
 *
 * It is on each array, not on the store: a program that adds an array of its
 * own to the store, or writes one again, writes that array's attributes
 * itself, so an array carries the mark only where its writer put it. It is a
 * plain attribute, which Zarr and AnnData let any program ignore.
 *
 * @module formats/zarr/every-chunk
 */

/** The attribute of an array whose writer stores every chunk: `true`. */
export const EVERY_CHUNK_STORED = 'cellucid-every-chunk-stored';

/**
 * Whether an array's attributes say its writer stored every chunk.
 *
 * @param {Readonly<Object>|null|undefined} attributes
 * @returns {boolean}
 */
export function storesEveryChunk(attributes) {
  return attributes?.[EVERY_CHUNK_STORED] === true;
}

/**
 * The chunks a whole array of `shape` has: one for a scalar, none where an
 * axis is empty.
 *
 * @param {readonly number[]} shape
 * @param {readonly number[]} chunks
 * @returns {number}
 */
export function chunkCountOf(shape, chunks) {
  return shape.reduce((product, extent, axis) => product * Math.ceil(extent / chunks[axis]), 1);
}
