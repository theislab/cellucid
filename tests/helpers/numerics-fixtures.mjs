/**
 * The references of the numeric kernels
 * (`tests/fixtures/numerics/graph-reference.json`, written by
 * `scripts/generate-numerics-fixtures.py`), read: its arrays unpacked into
 * typed arrays, and what the tests of the graph, the layout and the clusters
 * all need of a sparse matrix and of a program's stated cost.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buffersOf, checkedStreams, outputCutsOf, shapeOf, workOf } from '../../assets/js/numerics/program.js';
import { STREAM_SLOTS } from '../../assets/js/numerics/engine/inline.js';

const TYPES = { f64: Float64Array, f32: Float32Array, i32: Int32Array, u16: Uint16Array, u8: Uint8Array };

/** The fixture, parsed. */
export function graphReference() {
  return JSON.parse(readFileSync(new URL('../fixtures/numerics/graph-reference.json', import.meta.url), 'utf8'));
}

/** A packed array (`{type, base64}`) as its typed array. */
export function unpacked({ type, base64 }) {
  const bytes = Buffer.from(base64, 'base64');
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new TYPES[type](copy.buffer);
}

/** A packed sparse matrix as `{indptr, indices, data}`, its indices as 32-bit integers. */
export function unpackedMatrix(matrix) {
  return { indptr: unpacked(matrix.indptr), indices: Int32Array.from(unpacked(matrix.indices)), data: unpacked(matrix.data) };
}

/**
 * A graph as the kernels write and read one: columns ascend in each row, no
 * row holds itself, no weight is 0, every weight is finite, and each entry
 * has a mirror of the same bits.
 */
export function assertSymmetricGraph({ indptr, indices, data }, what) {
  const n = indptr.length - 1;
  assert.equal(indptr[0], 0, `${what}: the first row begins at 0`);
  assert.equal(indptr[n], indices.length, `${what}: the last pointer is the entry count`);
  assert.equal(data.length, indices.length, `${what}: one weight an entry`);
  for (let i = 0; i < n; i++) {
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      const j = indices[e];
      assert.ok(j >= 0 && j < n && j !== i, `${what}: row ${i} holds column ${j}`);
      assert.ok(e === indptr[i] || indices[e - 1] < j, `${what}: row ${i} ascends`);
      assert.ok(data[e] > 0 && Number.isFinite(data[e]), `${what}: the weight of (${i}, ${j}) is ${data[e]}`);
      let low = indptr[j];
      let high = indptr[j + 1] - 1;
      let mirror = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (indices[middle] === i) {
          mirror = middle;
          break;
        }
        if (indices[middle] < i) low = middle + 1;
        else high = middle - 1;
      }
      assert.ok(mirror >= 0, `${what}: (${i}, ${j}) has a mirror`);
      assert.ok(Object.is(data[mirror], data[e]), `${what}: (${i}, ${j}) and its mirror hold the same bits`);
    }
  }
}

const SINGLE = new Float32Array(1);
const SINGLE_BITS = new Int32Array(SINGLE.buffer);

/** How many float32 values lie between two positive float32 numbers (0: the same). */
export function float32Steps(a, b) {
  SINGLE[0] = a;
  const left = SINGLE_BITS[0];
  SINGLE[0] = b;
  return Math.abs(left - SINGLE_BITS[0]);
}

/**
 * What a run of `program` is priced from at a size: the work it states, summed, and the bytes of its buffers
 * (one worker's scratch included); an output stream cut as a run whose caller cuts none is (`outputCutsOf`), in the
 * slots a chain gives it unless asked (`engine/chain.js`).
 */
export function costOf(program, params, inputLengths) {
  const streams = outputCutsOf(program, params, inputLengths);
  const S = shapeOf(program, params, inputLengths, checkedStreams(program, streams), Object.fromEntries(Object.entries(streams).map(([name, cut]) => [name, Math.max(1, Math.min(STREAM_SLOTS, cut.integers.blocks))])));
  const bytes = Object.values(buffersOf(program, S)).filter(spec => spec.over === null).reduce((sum, spec) => sum + spec.bytes, 0);
  const work = workOf(program, S, params).reduce((sum, { count }) => sum + count, 0);
  return { bytes, work };
}

/** A smaller scope never costs more: `costs` (smallest scope first) do not fall in work or in bytes. */
export function assertCostsRise(costs, what) {
  for (let at = 1; at < costs.length; at++) {
    assert.ok(costs[at].work >= costs[at - 1].work, `${what}: the work of a larger scope is no less`);
    assert.ok(costs[at].bytes >= costs[at - 1].bytes, `${what}: the bytes of a larger scope are no fewer`);
  }
  assert.ok(costs.at(-1).work > costs[0].work && costs.at(-1).bytes > costs[0].bytes, `${what}: the cost follows the size`);
}
