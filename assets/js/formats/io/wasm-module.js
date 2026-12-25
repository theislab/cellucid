/**
 * The page's WebAssembly modules, the numeric kernels'
 * (`app/worker-pool/kernel-run.js`) and the decoders' (`wasm-codecs.js`),
 * compiled from their address. Their bytes are fetched as a dataset's are
 * (`page-file.js`): a request that keeps failing ends what needed the module
 * (a Compute run, a dataset's read), naming the file.
 *
 * A module is compiled from its bytes, read whole: each is below the size
 * from which an engine keeps a compiled module for the next visit (Chromium
 * caches a streamed module of 128 KiB or more; the decoders' is 100 KB), and
 * compiling from the bytes is no slower than from the stream in Chromium,
 * Firefox and WebKit (developer doc 21, the decoders' module).
 *
 * It is made with the constructor, on the thread that asked: a worker that
 * waits for `WebAssembly.compile` can sleep on once it is compiled, since an
 * engine may lose the wake-up, and a read then stands still until something
 * else is sent to that worker (developer doc 21, no promise of the engine's
 * compiler is waited for). The constructor takes these modules no longer.
 *
 * A `file:` address (Node: the tests, the measuring scripts) is read from
 * disk.
 *
 * @module formats/io/wasm-module
 */

import { pageFileBytes } from './page-file.js';

/**
 * Compile the WebAssembly module at `url`. Rejects with the failure of its
 * fetch (a `ByteSourceError` naming the file, once it was asked again for as
 * long as a dataset's read is) or of its compiling.
 *
 * @param {URL} url
 * @param {Parameters<typeof pageFileBytes>[1]} [options]
 * @returns {Promise<WebAssembly.Module>}
 */
export async function compileWasmModule(url, options) {
  if (url.protocol === 'file:') {
    const { readFileSync } = globalThis.process.getBuiltinModule('node:fs');
    const { fileURLToPath } = globalThis.process.getBuiltinModule('node:url');
    return new WebAssembly.Module(readFileSync(fileURLToPath(url)));
  }
  return new WebAssembly.Module(await pageFileBytes(url, options));
}
