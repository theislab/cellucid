/**
 * The edges of a tissue counted section by section
 * (`assets/js/numerics/programs/edge-groups.js`) against every edge of each
 * section, and their sums against the program that counts the sections
 * together. The parts and the scope are in the program's module overview;
 * its bytes on any number of workers are held by `numerics-programs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { EDGE_GROUPS } from '../assets/js/numerics/programs/edge-groups.js';
import { EDGE_TYPES, exampleEdges } from '../assets/js/numerics/programs/edge-types.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const TYPES = 5;
const CODES = 7;
const N = 1400;
const edges = exampleEdges(makeStream(3, 0), { n: N, types: TYPES, codes: CODES, withins: 1, degree: 6 });

const run = (inputs, params) => runInline(EDGE_GROUPS, { params: { types: TYPES, codes: CODES, withins: 1, groups: 0, least: 5, ...params }, inputs: { groupOf: new Int32Array(0), ...inputs }, guard: true });

/** Every edge of section `s`, by the types it joins, and what chance gives of them. */
function sectionByHand({ labels, codes, indptr, indices }, s) {
  const seen = new Float64Array(TYPES * TYPES);
  const typed = new Float64Array(TYPES);
  let cells = 0;
  let all = 0;
  const here = i => codes[i] === s && labels[i] >= 0;
  for (let i = 0; i < codes.length; i++) {
    if (!here(i)) continue;
    cells++;
    typed[labels[i]]++;
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      if (!here(indices[e]) || indices[e] === i) continue;
      seen[labels[i] * TYPES + labels[indices[e]]]++;
      all++;
    }
  }
  const expected = seen.map((_, at) => {
    const [a, b] = [Math.floor(at / TYPES), at % TYPES];
    return (all * typed[a] * (typed[b] - (a === b ? 1 : 0))) / (cells * (cells - 1));
  });
  return { seen, expected, typed };
}

test('a group\'s edges are those of its sections, and so are the ones chance gives', () => {
  const groupOf = Int32Array.of(2, 0, -1, 2, 1, 0, 0);
  const { outputs: { count, mean, cells }, summary } = run({ ...edges, groupOf }, { groups: 4 });
  for (let g = 0; g < 4; g++) {
    const sections = [...groupOf.keys()].filter(s => groupOf[s] === g).map(s => sectionByHand(edges, s));
    for (let at = 0; at < TYPES * TYPES; at++) {
      assert.equal(count[g * TYPES * TYPES + at], sections.reduce((sum, { seen }) => sum + seen[at], 0));
      const expected = sections.reduce((sum, each) => sum + each.expected[at], 0);
      assert.ok(Math.abs(mean[g * TYPES * TYPES + at] - expected) <= 1e-12 * expected, `group ${g}, pair ${at}`);
    }
    for (let type = 0; type < TYPES; type++) assert.equal(cells[g * TYPES + type], sections.reduce((sum, { typed }) => sum + typed[type], 0));
  }
  assert.equal(summary.sections, 6);
  assert.equal(summary.edges, count.reduce((sum, value) => sum + value, 0));
});

test('every section of one group is what the sections counted together are, to the bit', () => {
  const { groupOf: _, ...inputs } = edges;
  const together = runInline(EDGE_TYPES, { params: { types: TYPES, codes: CODES, withins: 1 }, inputs, guard: true });
  const { outputs, summary } = run({ ...edges, groupOf: new Int32Array(CODES) }, { groups: 1 });
  assert.deepEqual(outputs.count, together.outputs.count);
  assert.deepEqual(outputs.mean, together.outputs.mean);
  assert.deepEqual(outputs.cells, together.outputs.cells);
  assert.deepEqual(summary, together.summary);
});

test('a pair is told in the sections where chance gives it enough edges, and above chance in some of those', () => {
  const sections = Array.from({ length: CODES }, (_, s) => sectionByHand(edges, s));
  for (const least of [0, 5, 14]) {
    const { told, above } = run(edges, { least }).outputs;
    for (let at = 0; at < TYPES * TYPES; at++) {
      const those = sections.filter(({ expected }) => expected[at] >= least);
      assert.equal(told[at], those.length);
      assert.equal(above[at], those.filter(({ seen, expected }) => seen[at] > expected[at]).length);
    }
  }
});

test('a section given twice doubles both, so no ratio changes', () => {
  const { labels, codes, indptr, indices } = edges;
  const last = indptr[N];
  const twice = {
    labels: Int32Array.of(...labels, ...labels),
    codes: Int32Array.from({ length: 2 * N }, (_, i) => (i < N ? codes[i] : codes[i - N] < 0 ? -1 : codes[i - N] + CODES)),
    within: new Int32Array(0),
    indptr: Int32Array.from({ length: 2 * N + 1 }, (_, i) => (i <= N ? indptr[i] : last + indptr[i - N])),
    indices: Int32Array.from({ length: 2 * last }, (_, e) => (e < last ? indices[e] : indices[e - last] + N)),
  };
  const once = run({ ...edges, groupOf: new Int32Array(CODES) }, { groups: 1 }).outputs;
  const both = run({ ...twice, groupOf: new Int32Array(2 * CODES) }, { codes: 2 * CODES, groups: 1 }).outputs;
  assert.deepEqual([...both.count], [...once.count].map(value => 2 * value));
  for (let at = 0; at < once.mean.length; at++) assert.ok(Math.abs(both.mean[at] - 2 * once.mean[at]) <= 1e-12 * both.mean[at]);
});

test('cells of one type, and types that never lie side by side in a section, are refused with what a sentence needs', () => {
  assert.throws(() => run({ ...edges, labels: new Int32Array(N) }, {}), error => error.code === 'one-type' && error.facts.types === 1);
  assert.throws(() => run({ ...edges, codes: Int32Array.from({ length: N }, (_, i) => i) }, { codes: N }), error => error.code === 'no-typed-edge' && error.facts.sections > 0 && error.facts.across > 0);
});
