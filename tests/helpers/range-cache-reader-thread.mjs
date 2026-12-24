/**
 * A reader worker's side of the page's byte range cache, on a thread of its
 * own for a Node test (`node-pool-workers.mjs` runs it as a browser runs a
 * worker). It adopts each port the page hands it (`{rangeCachePort}`,
 * `adoptRangeCachePort`) and reads a file of patterned bytes through the
 * cache (`withRangeCache`) when asked (`{read: {offset, length, done}}`): it
 * answers which ranges it fetched from the file's host and
 * whether the bytes read are the file's, then sets `done` (an `Int32Array`
 * over shared memory, when given) to 1, so a test may hold the page's
 * thread until it has read.
 *
 * @module tests/helpers/range-cache-reader-thread
 */

import { adoptRangeCachePort, withRangeCache } from '../../assets/js/formats/io/range-cache.js';

/** The file: 100,000 bytes of a pattern. */
const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 31 + 7) & 255);
/** Each read the file's host was asked for, `[offset, length]`. */
const fetched = [];
const source = Object.freeze({
  size: bytes.length,
  read: async (offset, length) => {
    fetched.push([offset, length]);
    return bytes.slice(offset, offset + length);
  },
});
let cached = source;
/**
 * What times the reads: it never takes the cache for silent, so a held range is answered by the cache or not at all,
 * however late a busy machine lets the cache's thread run.
 */
const responses = Object.freeze({ watchSilence: () => ({ stop() {} }) });

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = async ({ data }) => {
    if (data?.rangeCachePort !== undefined) {
      adoptRangeCachePort(data.rangeCachePort, { running: data.rangeCacheRunning });
      cached = withRangeCache(source, 'patterned');
      return;
    }
    if (data?.read !== undefined) {
      const { offset, length, done = null } = data.read;
      const before = fetched.length;
      const read = await cached.read(offset, length, { link: { responses } });
      self.postMessage({ fetched: fetched.slice(before), same: read.every((value, i) => value === bytes[offset + i]) });
      if (done !== null) {
        Atomics.store(done, 0, 1);
        Atomics.notify(done, 0);
      }
    }
  };
}
