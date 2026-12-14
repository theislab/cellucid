/**
 * Each edge is drawn with its relative strength: its weight over the graph's
 * largest, as the reader worker computes it. What the draw does with it (the
 * strength as the line's opacity, the records gathered by copying bits) is
 * read back from the GPU in `tests/browser/connectivity-edge-gather-parity.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { extractConnectivityEdges } from '../assets/js/data/connectivity-edges.js';
import { edgeListOf } from './helpers/connectivity-edges.mjs';

/** A symmetric CSR graph of 3 cells with edges (0, 1) and (1, 2). */
function graphOf(first, second, Data = Float64Array) {
  return {
    format: 'csr',
    shape: [3, 3],
    indptr: Int32Array.from([0, 1, 3, 4]),
    indices: Int32Array.from([1, 0, 2, 1]),
    data: Data.from([first, first, second, second]),
  };
}

test('weighted rendering uses one deterministic relative-strength encoding', () => {
  const matrix = graphOf(1, 2);
  const snapshot = matrix.data.slice();
  const encoded = extractConnectivityEdges(matrix, 3);

  assert.equal(encoded.maxWeight, 2);
  assert.ok(edgeListOf(encoded).strength instanceof Float32Array);
  assert.deepEqual(Array.from(edgeListOf(encoded).strength), [0.5, 1]);
  assert.deepEqual(matrix.data, snapshot);
  assert.deepEqual(Array.from(edgeListOf(extractConnectivityEdges(graphOf(1, 1), 3)).strength), [1, 1]);
  // Float32 weights give the same strengths as the same values in float64.
  const weights = [0.1, 0.7];
  assert.deepEqual(
    Array.from(edgeListOf(extractConnectivityEdges(graphOf(...weights.map(Math.fround), Float32Array), 3)).strength),
    Array.from(edgeListOf(extractConnectivityEdges(graphOf(...weights.map(Math.fround)), 3)).strength)
  );
  // An edge whose strength underflows float32 is still drawn, as the faintest (a normal float32).
  assert.deepEqual(
    Array.from(edgeListOf(extractConnectivityEdges(graphOf(Number.MIN_VALUE, Number.MAX_VALUE), 3)).strength),
    [2 ** -126, 1]
  );
});
