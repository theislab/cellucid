/**
 * @fileoverview The JavaScript twin of the app's WebAssembly kernels
 * (`assets/wasm/numerics.wasm`, built from every C file in
 * `scripts/wasm-numerics/`): the exports of each file's twin together, so a
 * WebAssembly program runs on the twin as it runs on the binary.
 *
 * It is the oracle the binaries are compared with, bit for bit, and never a
 * run-time path. One twin a C file: `neighbors-twin.mjs` for `neighbors.c`,
 * `nmf-twin.mjs` for `nmf.c`, `shortest-paths-twin.mjs` for `shortest-paths.c`, `shuffles-twin.mjs` for
 * `shuffles.c`, `tiles-twin.mjs` for `tiles.c`, `velocity-twin.mjs` for
 * `velocity.c`. A kernel added to a C file joins its twin; a C file added
 * joins this list
 * (`tests/numerics-neighbors.test.mjs` holds the binaries' exports equal to
 * this twin's).
 *
 * @module tests/helpers/numerics-twin
 */

import { neighborsTwin } from './neighbors-twin.mjs';
import { nmfTwin } from './nmf-twin.mjs';
import { shortestPathsTwin } from './shortest-paths-twin.mjs';
import { shufflesTwin } from './shuffles-twin.mjs';
import { tilesTwin } from './tiles-twin.mjs';
import { velocityTwin } from './velocity-twin.mjs';

/**
 * The kernels over an arena's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {Record<string, Function>} The exports of `numerics.wasm`
 */
export function twin(buffer) {
  return { ...neighborsTwin(buffer), ...nmfTwin(buffer), ...shortestPathsTwin(buffer), ...shufflesTwin(buffer), ...tilesTwin(buffer), ...velocityTwin(buffer) };
}
