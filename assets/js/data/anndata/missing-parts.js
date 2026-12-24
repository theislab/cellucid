/**
 * The stored parts a dataset's file lacks, as the reads of it find them.
 *
 * A chunk of a sparse matrix's values that is not in a Zarr store another
 * program wrote is read as zeros and told (`chunk-absence.js`):
 * `MissingParts` holds what the reads of one opened store were told so far.
 * The page says it once, and on the Dataset card for as long as it is so
 * (`app/missing-parts-notices.js`). Nothing read with a part missing is
 * held for good: a gene index of the matrix is not kept in the browser
 * (`reader/kept-indexes.js`), and a result computed from it names, in its
 * code, the reading it is of (`mark`, `data/kept/result-code.js`), is held
 * for the visit only, and answers nothing once the reading is another. The
 * reader asks for missing parts again before it reads
 * (`anndata-reader-worker.js`): once one is there, what was read without it
 * is let go, and the next read is whole.
 *
 * @module data/anndata/missing-parts
 */

import { randomHex } from '../../utils/byte-text.js';
import { ELEMENT_SLOTS, elementAtPath, elementPath, matrixPath, presentedRef } from './element-slots.js';

/** The array of a sparse matrix that holds its values, below the matrix. */
const VALUES = '/data';

/**
 * What a store lacks, as the page is told it.
 *
 * @typedef {Object} MissingPartsSaid
 * @property {string} mark - What this reading of the store is told from any other by: 16 hex digits, others once the
 *   missing parts were let go of (`clear`)
 * @property {ReadonlyArray<{element: string, parts: number}>} elements - Each element that lacks some, by its path in
 *   the store (`X`, `layers/counts`), with how many are known to be missing: those the reads met
 */

/**
 * An element as a message names it, by its path in the store: `X`, `raw.X`,
 * `layers['counts']`, `mod['rna'].X`.
 *
 * @param {string} path
 * @returns {string}
 */
export function elementNameAt(path) {
  const own = /^mod\/([^/]+)\/(.+)$/.exec(path);
  const rest = own === null ? path : own[2];
  const cut = rest.indexOf('/');
  const name = cut < 0 ? rest : rest === 'raw/X' ? 'raw.X' : `${rest.slice(0, cut)}['${rest.slice(cut + 1)}']`;
  return own === null ? name : `mod['${own[1]}'].${name}`;
}

/** The slots of an expression matrix, as a recipe names one (`element-slots.js` `MatrixRef`). */
const MATRICES = new Set(['X', 'raw', 'layers']);

/**
 * Whether the element the page names `ref` lacks parts: a matrix
 * (`{slot: 'X', key: null}`) or a named one, a modality's by its modality or
 * under the name the cells present it by.
 *
 * @param {MissingPartsSaid|null} missing
 * @param {{slot: string, key: string|null, modality?: string|null}} ref
 * @returns {boolean}
 */
export function lacksParts(missing, { slot, key, modality = null }) {
  if (missing === null) return false;
  if (MATRICES.has(slot)) {
    // A matrix named without its modality may be the default one's: of a store of several it may be any.
    const path = matrixPath({ slot: /** @type {'X'|'raw'|'layers'} */ (slot), key, modality });
    return missing.elements.some(({ element }) => element === path || (modality === null && element.endsWith(`/${path}`) && element.startsWith('mod/')));
  }
  if (typeof key !== 'string' || !Object.hasOwn(ELEMENT_SLOTS, slot)) return false;
  const path = elementPath(presentedRef({ slot, key, modality }));
  return missing.elements.some(({ element }) => {
    const at = elementAtPath(element);
    return at !== null && elementPath(presentedRef(at)) === path;
  });
}

/**
 * The parts of the elements of one opened store that its reads found
 * missing and read as zeros. A part found again stays counted until what
 * was read without it is let go of (`clear`).
 */
export class MissingParts {
  constructor() {
    /** Told of every change. @type {(() => void)|null} */
    this.onChange = null;
    /** The missing parts by their element, each by its key with how to ask for it. @type {Map<string, Map<string, import('../../formats/zarr/array.js').AbsentChunk['ask']>>} */
    this._elements = new Map();
    /** Whether one of them was found since. */
    this.back = false;
    this._mark = null;
  }

  /** What a read of the store was told of a part (`openZarr`'s `onAbsent`). */
  take({ path, key, there, ask }) {
    if (there) {
      this.back = true;
      return;
    }
    const at = path.replace(/^\//, '');
    const element = at.endsWith(VALUES) ? at.slice(0, -VALUES.length) : at;
    let parts = this._elements.get(element);
    if (parts === undefined) this._elements.set(element, parts = new Map());
    const known = parts.has(key);
    // Asked for by the node that read it last: one made again of files that changed reads them as they are.
    parts.set(key, ask);
    if (known) return;
    this._mark ??= randomHex(8);
    this.onChange?.();
  }

  /** Whether none is. */
  get none() {
    return this._elements.size === 0;
  }

  /** What the page is told, or null when none is missing. @returns {MissingPartsSaid|null} */
  said() {
    return this._mark === null ? null : { mark: this._mark, elements: [...this._elements].map(([element, parts]) => ({ element, parts: parts.size })) };
  }

  /**
   * Ask for missing parts again, as many as `atOnce`, the longest unasked
   * first: a read costs one round trip more while some are missing, however
   * many they are, and every one has its turn.
   *
   * @param {number} atOnce
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async askAgain(atOnce, { signal = null } = {}) {
    if (this.back) return;
    const turn = [...this._elements.values()].flatMap(parts => [...parts].map(([key, ask]) => ({ parts, key, ask }))).slice(0, atOnce);
    // Asked now, they are the last of their element the next time.
    for (const { parts, key, ask } of turn) if (parts.delete(key)) parts.set(key, ask);
    // One the host does not answer for is missing still: the read it is asked before says what is wrong.
    await Promise.all(turn.map(({ ask }) => ask({ signal }).catch(() => false)));
  }

  /** Forget them: what was read without them is let go of. */
  clear() {
    this.back = false;
    if (this.none) return;
    this._elements.clear();
    this._mark = null;
    this.onChange?.();
  }
}
