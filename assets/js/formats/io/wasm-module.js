/**
 * The numeric kernels' WebAssembly module (`app/worker-pool/kernel-run.js`),
 * compiled from its address. Its bytes are fetched as a dataset's are
 * (`byte-source.js` `fetchOnce` under `withRetries`): a request that stays
 * silent for its link's timeout is aborted and made again, and one that
 * keeps failing ends the run that needed the module with the same failure a
 * dataset read ends with (`STALLED`, `NETWORK`, the host's status), naming
 * the file. A server that accepts the request and never answers no longer
 * leaves a Compute run waiting with nothing said.
 *
 * The module is compiled from its bytes, read whole: it is far below the
 * size from which an engine keeps a compiled module for the next visit
 * (Chromium caches a streamed module of 128 KiB or more), and compiling from
 * the bytes took no longer than compiling from the stream in Chromium,
 * Firefox and WebKit, cold and warm, within one timer step.
 *
 * A `file:` address (Node: the tests, the measuring scripts) is read from
 * disk.
 *
 * @module formats/io/wasm-module
 */

import {
  fetchOnce, isTransientAnswer, refusedStatusError, transientStatusError, withRetries,
} from './byte-source.js';
import { ResponseClock } from './link.js';

/**
 * Compile the WebAssembly module at `url`. Rejects with the failure of its
 * fetch (a `ByteSourceError` naming the file, once it was asked again for as
 * long as a dataset's read is) or of its compiling.
 *
 * @param {URL} url
 * @param {{fetchImpl?: typeof fetch, clock?: ResponseClock}} [options] - `fetchImpl`: the page's `fetch`
 *   by default; `clock`: the link the request is timed on (a new one of real time by default; tests give
 *   a virtual clock)
 * @returns {Promise<WebAssembly.Module>}
 */
export async function compileWasmModule(url, { fetchImpl = (input, init) => globalThis.fetch(input, init), clock = new ResponseClock() } = {}) {
  if (url.protocol === 'file:') {
    const { readFileSync } = globalThis.process.getBuiltinModule('node:fs');
    const { fileURLToPath } = globalThis.process.getBuiltinModule('node:url');
    return WebAssembly.compile(readFileSync(fileURLToPath(url)));
  }
  const what = url.pathname;
  const bytes = await withRetries(async () => {
    const { response, bytes: body, said } = await fetchOnce(url.href, {}, { fetchImpl, clock, label: what });
    if (body !== null) return body;
    throw isTransientAnswer(response, said) ? transientStatusError(response, what, said) : refusedStatusError(response, what, said);
  }, { clock });
  return WebAssembly.compile(bytes);
}
