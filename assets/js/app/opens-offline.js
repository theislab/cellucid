/**
 * @fileoverview Whether this browser opens Cellucid with no network.
 *
 * The code cache (`service-worker.js`) answers the start page only once it
 * keeps it with every file it may need. The page asks for that itself, once
 * its startup is over: a page that did not start is not one to keep, and
 * nothing is read for a later visit while this one opens a dataset. The
 * boot script publishes the worker to ask (`window.cellucidCodeCache`,
 * index.html, CELLUCID_PAGE_BOOT).
 *
 * @module app/opens-offline
 */

import { openingAtRest, openingBegins } from '../data/opening-rest.js';
import { cancel } from '../utils/abort.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';

/**
 * What a visit knows of it:
 *
 * - `kept`: this browser opens Cellucid with no network;
 * - `later`: a later visit makes it so (the worker of an earlier Cellucid is
 *   being replaced, or a file did not arrive);
 * - `refused`: this browser keeps nothing for this page (a private window, an
 *   address without https, no room).
 *
 * @typedef {'kept'|'later'|'refused'} OfflineOpening
 */

/**
 * Ask this build's code cache to keep the page, and say whether it does. One
 * kept already is answered at once; any other answer is asked for again. An
 * opening comes first: one under way is waited for, and one that begins
 * meanwhile makes the code cache stop after the file it is at, until it is at
 * rest.
 *
 * @param {object} [page]
 * @param {Promise<ServiceWorker|'later'|'refused'>} [page.codeCache] - The boot script's
 * @param {string} [page.address] - The address the visit asked for the page at
 * @returns {Promise<OfflineOpening|null>} null on a page that runs its sources, which has no code cache
 */
export async function keepForOffline({
  codeCache = /** @type {any} */ (globalThis).cellucidCodeCache,
  address = performance.getEntriesByType('navigation')[0]?.name ?? globalThis.location.href,
} = {}) {
  if (codeCache === undefined) return null;
  const worker = await codeCache;
  if (typeof worker === 'string') return worker;
  for (;;) {
    await openingAtRest();
    const { port1: here, port2: there } = new MessageChannel();
    const { promise: answered, resolve } = /** @type {ReturnType<typeof promiseWithResolvers<string>>} */ (promiseWithResolvers());
    here.onmessage = event => resolve(event.data);
    worker.postMessage({ page: address }, [there]);
    const asking = new AbortController();
    openingBegins(asking.signal).then(() => here.postMessage('pause'), () => {});
    const outcome = await answered;
    cancel(asking, 'released', 'The code cache answered.');
    here.close();
    if (outcome !== 'paused') return outcome === 'kept' || outcome === 'refused' ? outcome : 'later';
  }
}
