/**
 * The determinism comparison of one kernel program
 * (`assets/js/numerics/program.js`): every example it gives is run in one
 * thread with the write guard, with its units reversed, and on gangs of 2
 * and 3 workers on shared memory and of 3 on handed-over buffers; a
 * WebAssembly program runs its JavaScript twin and its binary, and its
 * 64-bit binary in a 64-bit memory where this Node makes one. Every run's
 * outputs and summary are compared, byte for byte, with the first. Nothing
 * is compared with a stored value.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runInline } from '../../assets/js/numerics/engine/inline.js';
import { wideMemoryAvailable } from '../../assets/js/utils/large-arrays.js';
import { makeStream } from '../../assets/js/numerics/rng.js';
import { runOnGang } from './node-gang.mjs';
import { TOY_KERNELS, TOY_KERNELS_WASM, toyKernelsTwin } from './toy-programs.mjs';

/** Where the app's WebAssembly kernels and their JavaScript twin are. */
const APP_TWIN = new URL('../../assets/js/numerics/wasm/neighbors-twin.js', import.meta.url);
const APP_BINARY = new URL('../../assets/wasm/numerics.wasm', import.meta.url);
const APP_BINARY_WIDE = new URL('../../assets/wasm/numerics64.wasm', import.meta.url);

/**
 * The twin's factory and the compiled binaries a WebAssembly program runs
 * with (`wide`: the 64-bit one, null where this Node makes no 64-bit memory
 * or the program has none); none for a JavaScript program.
 */
async function kernelsOf(program) {
  if (!program.wasm) return { twin: undefined, module: null, wide: null };
  if (program === TOY_KERNELS) return { twin: toyKernelsTwin, module: new WebAssembly.Module(TOY_KERNELS_WASM), wide: null };
  assert.ok(
    existsSync(fileURLToPath(APP_TWIN)) && existsSync(fileURLToPath(APP_BINARY)),
    `Program '${program.id}' calls the WebAssembly kernels: their twin (${APP_TWIN.pathname}, exporting twin(buffer)) and their binary (${APP_BINARY.pathname}) must exist.`
  );
  const { twin } = await import(APP_TWIN.href);
  return {
    twin,
    module: new WebAssembly.Module(readFileSync(fileURLToPath(APP_BINARY))),
    wide: wideMemoryAvailable() ? new WebAssembly.Module(readFileSync(fileURLToPath(APP_BINARY_WIDE))) : null,
  };
}

const bytesOf = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);

/** `other` is `first`: the same summary, the same outputs of the same kinds, the same bytes. */
export function assertSameRun(first, other, what) {
  assert.deepStrictEqual(other.summary, first.summary, `${what}: the summary`);
  assert.deepStrictEqual(Object.keys(other.outputs).sort(), Object.keys(first.outputs).sort(), `${what}: the outputs`);
  for (const [name, expected] of Object.entries(first.outputs)) {
    const actual = other.outputs[name];
    assert.equal(actual.constructor, expected.constructor, `${what}: the type of '${name}'`);
    assert.equal(actual.length, expected.length, `${what}: the length of '${name}'`);
    assert.ok(bytesOf(actual).equals(bytesOf(expected)), `${what}: the bytes of '${name}'`);
  }
}

/**
 * Compare every example of `program` across the executors.
 *
 * @param {Object} program
 * @param {ReturnType<typeof import('./node-gang.mjs').startNodeGang>} gang - At least three threads
 */
export async function compareProgram(program, gang) {
  assert.ok(program.examples.length > 0, `Program '${program.id}' gives no examples: the comparison of its bytes across workers and transports has nothing to run.`);
  const { twin, module, wide } = await kernelsOf(program);
  for (const example of program.examples) {
    const what = `${program.id}, ${example.name}`;
    const { params } = example;
    const inputs = example.inputs(makeStream(1));
    const first = runInline(program, { params, inputs, kernels: twin, guard: true });
    assertSameRun(first, runInline(program, { params, inputs, kernels: twin, guard: true, order: 'reverse' }), `${what}, units reversed`);
    if (program.wasm) assertSameRun(first, runInline(program, { params, inputs, kernels: module, guard: true }), `${what}, the binary`);
    for (const [members, transport] of [[2, 'shared'], [3, 'shared'], [3, 'handed']]) {
      assertSameRun(first, await runOnGang(gang, program, { params, inputs, members, transport, module }), `${what}, ${members} workers ${transport}`);
    }
    if (wide !== null) {
      assertSameRun(first, runInline(program, { params, inputs, kernels: wide, wide: true, guard: true }), `${what}, the 64-bit binary`);
      for (const transport of ['shared', 'handed']) {
        assertSameRun(first, await runOnGang(gang, program, { params, inputs, members: 2, transport, module: wide, wide: true }), `${what}, the 64-bit binary, 2 workers ${transport}`);
      }
    }
  }
}
