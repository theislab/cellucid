/**
 * One of the page's own files, a WebAssembly module (`wasm-module.js`) or a
 * font a PDF holds (`app/exports/figure/pdf/`), fetched as a dataset's bytes
 * are (`byte-source.js` `fetchOnce` under `withRetries`): a request that
 * stays silent for its link's timeout is aborted and made again, and one that
 * keeps failing ends what needed the file with the same failure a dataset
 * read ends with (`STALLED`, `NETWORK`, the host's status), naming the file.
 * A server that accepts the request and never answers leaves nothing waiting
 * with nothing said.
 *
 * @module formats/io/page-file
 */

import {
  fetchOnce, isTransientAnswer, refusedStatusError, transientStatusError, withRetries,
} from './byte-source.js';
import { ResponseClock } from './link.js';

/**
 * The bytes at `url`. Rejects with a `ByteSourceError` naming the file, once
 * it was asked again for as long as a dataset's read is.
 *
 * @param {URL} url
 * @param {{fetchImpl?: typeof fetch, clock?: ResponseClock}} [options] - `fetchImpl`: the page's `fetch`
 *   by default; `clock`: the link the request is timed on (a new one of real time by default; tests give
 *   a virtual clock)
 * @returns {Promise<Uint8Array>}
 */
export async function pageFileBytes(url, { fetchImpl = (input, init) => globalThis.fetch(input, init), clock = new ResponseClock() } = {}) {
  const what = url.pathname;
  return withRetries(async () => {
    const { response, bytes, said } = await fetchOnce(url.href, {}, { fetchImpl, clock, label: what });
    if (bytes !== null) return bytes;
    throw isTransientAnswer(response, said) ? transientStatusError(response, what, said) : refusedStatusError(response, what, said);
  }, { clock });
}
