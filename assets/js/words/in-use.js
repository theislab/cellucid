/**
 * @fileoverview What is said of something a person removes while an open tab
 * uses it: it stays until that tab closes, then it goes by itself
 * (`data/kept/room.js` `removeOnceFree`).
 *
 * @module words/in-use
 */

/** What became of what was removed in use, as a sentence. `counted`: how many of what ("2 saved states"). */
export const staysInUse = (count, counted) => `${counted} in use by an open tab ${count === 1 ? 'stays' : 'stay'} until that tab closes.`;

/** What a row says of it before it is removed: a removal waits for its tab. */
export const REMOVED_ONCE_FREE = 'In use by an open tab: once removed, it stays until that tab closes.';

/** What a row says of it once it was removed: nothing more can be asked of it. */
export const LEAVING = 'removed once its tab closes';
