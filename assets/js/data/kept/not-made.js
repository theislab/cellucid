/**
 * The one refusal of a computed result whose values are not in this browser
 * now: never made here, removed for room, written by other code, or found
 * damaged. The reader presents such a result all the same (its kind, its
 * categories, its place in every list: `anndata/views/mounted.js`), and a
 * read of its values refuses with this. One place answers it: the reader's
 * client (`anndata-reader-client.js` `setNotMadeHandler`) has the result
 * made and asks again, so no caller of the reader knows a result can be
 * missing.
 *
 * @module data/kept/not-made
 */

/** The code the refusal crosses a thread boundary with (`utils/error-wire.js` keeps `code` and `details`). */
export const COMPUTED_NOT_MADE = 'COMPUTED_NOT_MADE';

/** Why a result's values are not here. */
export const NOT_MADE_REASONS = Object.freeze(['never', 'evicted', 'other-code', 'damaged']);

/** A read of a computed element whose values are not in this browser now. */
export class ComputedNotMade extends Error {
  /**
   * @param {{id: string, slot?: string|null, key?: string|null}} what - The result, and the element read when one is known
   */
  constructor({ id, slot = null, key = null }) {
    super(slot === null
      ? 'A computed result is not in this browser now: it is made again when it is needed.'
      : `${slot}['${key}'] was computed and is not in this browser now: it is made again when it is needed.`);
    this.name = 'ComputedNotMade';
    this.code = COMPUTED_NOT_MADE;
    this.details = Object.freeze({ id, slot, key });
  }
}

/**
 * The result a failure says is not made (`{id, slot, key}`), or null for
 * any other failure: by its code, so it is told on either side of a thread
 * boundary, and through a failure that wraps it (`cause`).
 *
 * @param {unknown} error
 * @returns {{id: string, slot: string|null, key: string|null}|null}
 */
export function notMadeOf(error) {
  for (let at = /** @type {any} */ (error), depth = 0; at !== null && typeof at === 'object' && depth < 8; at = at.cause, depth++) {
    if (at.code === COMPUTED_NOT_MADE && typeof at.details?.id === 'string') {
      return { id: at.details.id, slot: at.details.slot ?? null, key: at.details.key ?? null };
    }
  }
  return null;
}
