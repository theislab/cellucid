/**
 * A matrix of a transcoded store that is read when one of its values is
 * first asked for: a MatrixMarket folder's layers (`matrix-market.js`), each
 * a file of its own that is read whole, from its start, and may never be
 * looked at.
 *
 * What the matrix is -- its shape, its entries, their type -- is known from
 * its file's first lines, so the store lists it as any other: a `csc_matrix`
 * whose three arrays lie in blobs (`formats/zarr/stores/mapped.js`) that are
 * made at their first read. One pass then keeps the matrix, every cell in
 * the store's order and gene by gene, in this browser under an identity of
 * its own (`session.js` `transcodeOnce`), where a later visit finds it. A
 * reader of the store sees one matrix, read or not yet.
 *
 * @module data/anndata/transcode/later-matrix
 */

import { LinkMeter } from '../../../formats/io/link.js';
import { LOCAL_POLICY } from '../../../formats/io/byte-source.js';
import { sharedOnce } from '../../../utils/abort.js';
import { keptStore } from './kept-store.js';

const PARTS = Object.freeze(['data', 'indices', 'indptr']);
/** The blob of one array of the matrix at `path`. */
const blobOf = (path, part) => `${path}/${part}`;

/**
 * The matrix as the store's writer takes it (`zarr-writer.js` `sparse`), its
 * arrays in the blobs of a `LaterMatrix` at `path`: laid out as a
 * collector's entries are gene by gene (`entries.js` `byFeature`).
 *
 * @param {string} path
 * @param {{shape: [number, number], entries: number, attrs?: Object}} matrix - `attrs`: what its group says beside its shape
 */
export function laterArrays(path, { shape, entries, attrs = {} }) {
  const pointer = entries < 2 ** 31 ? { dtype: '<i4', width: 4 } : { dtype: '<f8', width: 8 };
  const part = (name, count, { dtype, width }) => ({ region: { store: blobOf(path, name), offset: 0, byteLength: count * width }, dtype });
  return {
    format: /** @type {const} */ ('csc'),
    shape,
    attrs,
    data: part('data', entries, { dtype: '<f4', width: 4 }),
    indices: part('indices', entries, { dtype: '<i4', width: 4 }),
    indptr: part('indptr', shape[1] + 1, pointer),
  };
}

/**
 * The arrays of a matrix as kept on their own: each whole under its name.
 *
 * @param {import('./space.js').TranscodeSpace} space
 * @param {{data: Object, indices: Object, indptr: Object}} matrix - Laid out as `laterArrays` says
 * @returns {Promise<{entries: Map<string, Object>, used: Set<string>}>}
 */
export async function keptArrays(space, matrix) {
  const entries = new Map();
  const used = new Set();
  for (const part of PARTS) {
    const { values, region } = matrix[part];
    const { store, offset, byteLength } = region ?? await space.put(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
    entries.set(part, { blob: store, offset, length: byteLength });
    used.add(store);
  }
  return { entries, used };
}

/**
 * @typedef {Object} LaterMatrix
 * @property {number} nObs - Its cells
 * @property {number} entries - Its stored entries
 * @property {number} bytes - What reading it reads: its file's size
 * @property {boolean} read - Whether it has been read in this opening
 * @property {() => Promise<boolean>} look - Whether it is read, or this browser keeps it from an earlier visit
 *   (it is opened then, at no cost): what a price asks first
 * @property {(options?: {signal?: AbortSignal|null}) => Promise<void>} ensure - Read it, once for every caller; one
 *   that stops waiting leaves the pass to the others, and none waiting stops it
 * @property {Map<string, Object>} blobs - Its arrays, by the names `laterArrays` gives them
 */

/**
 * @param {string} path - Where the store holds it (`layers/raw`)
 * @param {(options: {signal: AbortSignal}) => Promise<{entries: Map<string, Object>, blobs: Map<string, Object>}>} keep -
 *   The pass that keeps it (`keptArrays`), or finds it kept
 * @param {{isKept: () => Promise<boolean>, facts: () => {nObs: number, entries: number, bytes: number}}} options -
 *   Whether an earlier visit kept it; what it is, known once the store is open
 * @returns {LaterMatrix}
 */
export function laterMatrix(path, keep, { isKept, facts }) {
  let read = false;
  const kept = sharedOnce(async ({ signal }) => {
    const { entries, blobs } = await keep({ signal });
    read = true;
    return keptStore(entries, blobs, path);
  });
  const looked = sharedOnce(() => isKept());
  // One link for the three: what is measured of a read of them is never the pass before it.
  const link = new LinkMeter(LOCAL_POLICY);
  return {
    get nObs() { return facts().nObs; },
    get entries() { return facts().entries; },
    get bytes() { return facts().bytes; },
    get read() { return read; },
    async look() {
      if (!read && await looked()) await kept();
      return read;
    },
    async ensure({ signal = null } = {}) {
      await kept({ signal });
    },
    blobs: new Map(PARTS.map(part => [blobOf(path, part), {
      link,
      ready: ({ signal = null } = {}) => kept({ signal }),
      async read(offset, length, { signal = null } = {}) {
        const store = await kept({ signal });
        const [bytes] = await store.getRanges(part, [{ offset, length }], { signal });
        return bytes;
      },
    }])),
  };
}
