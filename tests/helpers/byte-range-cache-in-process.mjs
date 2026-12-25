/**
 * The page's byte range cache worker run in-process, for Node contract tests
 * (Node has no Web Worker). Importing this module installs it
 * (`setByteRangeCacheWorkerFactory`); `anndata-reader-in-process.mjs` imports
 * it, so every reader a test opens reaches the cache as in the browser.
 *
 * Its messages take the worker's own handler (`createByteRangeCacheHandler`)
 * and each reader's channel is a real `MessagePort` pair, so a reader asks and
 * is answered across a port as in the browser. The cache counts against this
 * realm's memory model, which is the page's here, so the page's state and
 * releases (`memoryState`, `memoryRelease`) reach it without a message. It
 * speaks once, as a browser's does when its code has run, so a reader that
 * opens later asks it from its first read on.
 *
 * @module tests/helpers/byte-range-cache-in-process
 */

import { createByteRangeCache } from '../../assets/js/data/byte-range-cache.js';
import { setByteRangeCacheWorkerFactory } from '../../assets/js/data/byte-range-cache-client.js';
import { createByteRangeCacheHandler } from '../../assets/js/data/byte-range-cache-worker.js';
import { registerResidentHolder, residencyBudgetBytes } from '../../assets/js/data/memory-budget.js';

/** The cache of the worker running now. @type {ReturnType<typeof createByteRangeCache>|null} */
let running = null;

/** A worker of the cache in this realm: an `EventTarget` with `postMessage` and `terminate`, as a browser's. */
export function createInProcessByteRangeCacheWorker() {
  const cache = createByteRangeCache({ budgetBytes: () => residencyBudgetBytes('fetchedRanges') });
  const unregister = registerResidentHolder('fetchedRanges', { label: 'fetched bytes', bytes: () => cache.stats().bytes, trim: cache.trim });
  const handle = createByteRangeCacheHandler(cache);
  const worker = new EventTarget();
  let ended = false;
  /** Each reader's channel id, for `terminate` to close them. */
  const connected = new Set();
  worker.postMessage = message => {
    if (ended) return;
    if (message?.memoryState !== undefined || message?.memoryRelease !== undefined) return;
    if (Number.isSafeInteger(message?.connect)) connected.add(message.connect);
    if (Number.isSafeInteger(message?.disconnect)) connected.delete(message.disconnect);
    handle(message);
  };
  worker.terminate = () => {
    if (ended) return;
    ended = true;
    for (const id of connected) handle({ disconnect: id });
    connected.clear();
    unregister();
    if (running === cache) running = null;
  };
  running = cache;
  queueMicrotask(() => { if (!ended) worker.dispatchEvent(new MessageEvent('message', { data: { event: 'started' } })); });
  return worker;
}

/** The cache the in-process worker running now holds (its `stats()`, `clear()`), or null before a reader started one. */
export function inProcessByteRangeCache() {
  return running;
}

setByteRangeCacheWorkerFactory(() => createInProcessByteRangeCacheWorker());
