/**
 * The stores this page's catalog listings converted in memory, until an
 * opening of the page takes them.
 *
 * A dataset list counts a file that cannot be read in parts by converting it
 * (`AnnDataReaderClient.describe`). Where the browser gives the site no
 * storage (a private window) nothing can be kept of that, so the reader
 * worker hands the store to the page, and the opening that follows opens it
 * without reading the file again (`anndata/transcode/space.js` `HandedStore`).
 *
 * They are counted in the memory model as what making one again costs, a pass
 * over the whole file (the share of the gene-column indexes,
 * `memory-budget.js`): over its budget, or once memory is given back, the
 * ones converted first go, and an opening of such a file reads it again.
 *
 * @module data/listed-stores
 */

import { noteMemoryChanged, registerResidentHolder, residencyBudgetBytes } from './memory-budget.js';

const SHARE = 'columnIndex';

/** The stores held, by the file each is of, the one converted first first. @type {Map<string, import('./anndata/transcode/space.js').HandedStore>} */
const held = new Map();
/** Stops counting them; null while none is held. @type {(() => void)|null} */
let stopCounting = null;

function bytesOf(store) {
  let bytes = 0;
  for (const blob of store.blobs.values()) bytes += blob.size;
  return bytes;
}

function heldBytes() {
  let bytes = 0;
  for (const store of held.values()) bytes += bytesOf(store);
  return bytes;
}

/** Let the stores converted first go until the others take no more than `budget`. */
function trim(budget) {
  const before = held.size;
  let bytes = heldBytes();
  for (const [key, store] of held) {
    if (bytes <= budget) break;
    held.delete(key);
    bytes -= bytesOf(store);
  }
  return held.size < before ? 'files a dataset list had read' : null;
}

/**
 * Hold a store a listing converted; one of the same file held already is replaced.
 *
 * @param {import('./anndata/transcode/space.js').HandedStore} store
 */
export function holdListedStore(store) {
  held.delete(store.key);
  held.set(store.key, store);
  stopCounting ??= registerResidentHolder(SHARE, { label: 'converted files of a dataset list', bytes: heldBytes, trim });
  trim(residencyBudgetBytes(SHARE));
  noteMemoryChanged();
}

/**
 * Every store held, for the opening that follows: it opens the one of its
 * file, and the page holds none of them any more.
 *
 * @returns {import('./anndata/transcode/space.js').HandedStore[]}
 */
export function takeListedStores() {
  const taken = [...held.values()];
  held.clear();
  stopCounting?.();
  stopCounting = null;
  if (taken.length > 0) noteMemoryChanged();
  return taken;
}
