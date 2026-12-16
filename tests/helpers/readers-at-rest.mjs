/**
 * The idle hold of this realm's byte readers held at rest, imported for its
 * effect (`import './helpers/readers-at-rest.mjs'`).
 *
 * A byte reader lets go of the gap bytes it fetched once it has fetched
 * nothing for `SURPLUS_IDLE_MS` (`formats/io/byte-reader.js`), on
 * `setTimeout` unless it is given timers of its own (`after`). Between two
 * reads a test does work of its own (a decode, a comparison, the next
 * call), and on a loaded machine that work outlasts the hold: the bytes go,
 * the next read fetches them again, and a test that counts requests or
 * bytes, or what the realm's readers hold, passes at rest and fails beside
 * other work. A reader opened from a fixture file through the reader worker
 * (`compute-reads.mjs`, `data/anndata/open.js`) is made where a test cannot
 * hand it timers.
 *
 * So the readers of a realm that imports this module, given no timers of
 * their own, hold their surplus on timers that never fire, as on a machine
 * where no time passes between two reads: the surplus goes only when what
 * they hold is bounded (`cacheBytes`, the realm's hold budget,
 * `configureByteReaders`). A test of the hold itself gives its reader timers
 * (`createByteReader(source, {after})`).
 *
 * @module tests/helpers/readers-at-rest
 */

import { holdReaderIdle } from '../../assets/js/formats/io/byte-reader.js';

/** Timers that never fire: what cancels one does nothing. */
export function neverAfter() {
  return () => {};
}

holdReaderIdle(neverAfter);
