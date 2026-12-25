/**
 * The page's own WebAssembly modules are fetched as a dataset's bytes are
 * (`assets/js/formats/io/wasm-module.js`): a request that stays silent is
 * aborted and made again, one that answers later compiles, and one that
 * never answers ends with the failure a dataset read ends with (`STALLED`,
 * naming the file), never a wait with nothing said. Once it is here, the module
 * waits for nothing: an engine's compiler that finishes unheard holds up no read. A host's refusal is
 * the read's refusal (`HTTP` with its status). A failure that crosses the
 * workers' wire is said to the person as on the thread that raised it.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { BYTE_SOURCE_FAILURES, ByteSourceError } from '../assets/js/formats/io/byte-source.js';
import { ResponseClock } from '../assets/js/formats/io/link.js';
import { compileWasmModule } from '../assets/js/formats/io/wasm-module.js';
import { fromWire, toWire } from '../assets/js/utils/error-wire.js';
import { isInternalFailure, sayFailure } from '../assets/js/utils/errors.js';
import { virtualTime } from './helpers/virtual-time.mjs';

const BYTES = readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url));

/** A fetch whose `silent` first requests never answer (until their signal aborts them), then answers `answer()`. */
function fetchSilentFirst(silent, answer) {
  const asked = [];
  const fetchImpl = (url, init) => {
    asked.push(url);
    if (asked.length > silent) return Promise.resolve(answer());
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  };
  return { asked, fetchImpl };
}

test('a module whose request stalls is asked again and compiles from the answer that comes', async () => {
  const time = virtualTime();
  const clock = new ResponseClock({ clock: time.now, after: time.after });
  const { asked, fetchImpl } = fetchSilentFirst(1, () => new Response(BYTES, { headers: { 'Content-Type': 'application/wasm' } }));
  const module = await compileWasmModule(new URL('https://wasm-stall.test/assets/wasm/numerics.wasm?v=1'), { fetchImpl, clock });
  assert.ok(module instanceof WebAssembly.Module);
  assert.equal(asked.length, 2, 'the silent request was aborted and made again');
  assert.ok(time.now() >= 1000, 'after a whole stall timeout, not at once');
});

test('a module is there once its bytes are, where the engine\'s compiler never says that it finished', async t => {
  // What a worker in WebKit can meet: the module is compiled, and the worker that waits for the promise is not woken.
  const { promise: unheard, resolve } = Promise.withResolvers();
  for (const promised of ['compile', 'compileStreaming', 'instantiate', 'instantiateStreaming']) {
    t.mock.method(WebAssembly, promised, () => { resolve(`waits for WebAssembly.${promised}`); return new Promise(() => {}); });
  }
  const { fetchImpl } = fetchSilentFirst(0, () => new Response(BYTES, { headers: { 'Content-Type': 'application/wasm' } }));
  for (const [url, options] of [[new URL('https://wasm-unheard.test/assets/wasm/numerics.wasm?v=1'), { fetchImpl }], [new URL('../assets/wasm/codecs.wasm', import.meta.url)]]) {
    const module = await Promise.race([compileWasmModule(url, options), unheard]);
    assert.ok(module instanceof WebAssembly.Module, `${module}`);
  }
});

test('a module whose host never answers fails as a dataset read does: stalled, naming the file', async () => {
  const time = virtualTime();
  const clock = new ResponseClock({ clock: time.now, after: time.after });
  const { asked, fetchImpl } = fetchSilentFirst(Infinity, () => null);
  const failure = await compileWasmModule(new URL('https://wasm-silent.test/assets/wasm/numerics.wasm?v=1'), { fetchImpl, clock }).then(
    () => assert.fail('a module no host answered for compiled'),
    error => error,
  );
  assert.ok(failure instanceof ByteSourceError);
  assert.equal(failure.code, BYTE_SOURCE_FAILURES.STALLED);
  assert.equal(failure.details.url, '/assets/wasm/numerics.wasm');
  assert.ok(asked.length >= 2, 'asked again before it failed');

  const onThePage = fromWire(toWire(failure, { thread: 'pool', request: 'run' }));
  assert.equal(onThePage.code, BYTE_SOURCE_FAILURES.STALLED);
  assert.equal(onThePage.details.url, '/assets/wasm/numerics.wasm');
  assert.equal(isInternalFailure(onThePage), false, 'said as a read that stalled, not as a problem inside Cellucid');
  assert.equal(sayFailure(onThePage), sayFailure(failure));
});

test('a module the host refuses fails with the host\'s status, unasked again', async () => {
  const { asked, fetchImpl } = fetchSilentFirst(0, () => new Response('gone', { status: 404 }));
  await assert.rejects(
    compileWasmModule(new URL('https://wasm-missing.test/assets/wasm/numerics.wasm?v=1'), { fetchImpl }),
    error => error instanceof ByteSourceError && error.status === 404,
  );
  assert.equal(asked.length, 1);
});
