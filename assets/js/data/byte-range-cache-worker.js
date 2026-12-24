/**
 * The page's byte range cache (`byte-range-cache.js`), in a worker of its
 * own: it answers every reader worker's questions at once, not between the
 * page's tasks.
 *
 * On the page's thread the cache would answer only between the page's tasks,
 * and a reader would wait for a page drawing a growth step, or fetch again
 * what the page holds (developer doc 22, "Bytes kept across readers and
 * visits"). This thread does nothing but answer. Where a busy page still
 * holds a message between two workers (WebKit), it holds the reader's
 * requests too, and waiting costs nothing that fetching would not
 * (`formats/io/range-cache.js` `ask`).
 *
 * The page starts it with the first reader worker of a host's files
 * (`byte-range-cache-client.js`) and posts, on the worker's own port: its
 * memory state and releases first (`memory-budget.js`, as to every worker it
 * starts), then `{connect: id, port}` for each reader's channel (the port's
 * other end is the reader's, `adoptRangeCachePort`) and `{disconnect: id, ended}`
 * once that reader's worker has ended. What the cache keeps counts against
 * the `fetchedRanges` share in this thread's memory model, reported to the
 * page as it changes.
 *
 * @module data/byte-range-cache-worker
 */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../workers/worker-script.js';
import { createByteRangeCache } from './byte-range-cache.js';
import { noteMemoryChanged, receiveMemoryMessage, registerResidentHolder, residencyBudgetBytes, setMemoryReporter } from './memory-budget.js';

/**
 * Answer the page's messages about reader channels for `cache`:
 * `{connect: id, port}` answers the reader through `port`, `{disconnect: id}`
 * closes it, or with `ended` only forgets it: that reader left, and its port
 * closes at the `{end: true}` it carries after every range the cache is to keep.
 *
 * @param {ReturnType<typeof createByteRangeCache>} cache
 * @returns {(message: unknown) => boolean} Whether the message was one of these
 */
export function createByteRangeCacheHandler(cache) {
  /** The closer of each reader's channel, by the page's id. */
  const channels = new Map();
  return message => {
    if (message === null || typeof message !== 'object') return false;
    if (Number.isSafeInteger(message.connect) && typeof message.port?.postMessage === 'function') {
      channels.get(message.connect)?.();
      channels.set(message.connect, cache.connect(message.port));
      return true;
    }
    if (Number.isSafeInteger(message.disconnect)) {
      if (message.ended !== true) channels.get(message.disconnect)?.();
      channels.delete(message.disconnect);
      return true;
    }
    return false;
  };
}

if (
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function' &&
  typeof window === 'undefined'
) {
  // This thread counts against the page's memory model: the page hands it
  // its state first (`receiveMemoryMessage`), and hears what it holds.
  setMemoryReporter(message => self.postMessage(message));
  const cache = createByteRangeCache({ budgetBytes: () => residencyBudgetBytes('fetchedRanges'), onChange: noteMemoryChanged });
  registerResidentHolder('fetchedRanges', { label: 'fetched bytes', bytes: () => cache.stats().bytes, trim: cache.trim });
  const handle = createByteRangeCacheHandler(cache);
  self.onmessage = event => {
    if (receiveMemoryMessage(event.data)) return;
    handle(event.data);
  };
}
