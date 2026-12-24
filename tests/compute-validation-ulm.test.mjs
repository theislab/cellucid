/**
 * `ulm` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/ulm.js`, its program
 * `numerics/programs/ulm.js`), against decoupler 2.3.1's `mt.ulm`
 * (`fixtures/enrichment/activity-reference.json`,
 * `scripts/generate-activity-reference.py`): a few cells of the 10k PBMCs
 * and of Pancreas with PROGENy and CollecTRI, the matrix as float32, as a
 * file holds it, read by cells and by genes, a part of the cells at a time.
 *
 * - A score within 1e-6 of its size, or of 0.01 where it is nearer 0, of
 *   what decoupler writes; an adjusted p-value within 1e-6 of its size
 *   (decoupler rounds both to float32).
 * - The network laid over the data's genes: the strongest genes of a
 *   pathway alone, two genes that are one of the data counted once, as the
 *   data names it, a source named as a store can name a column, and the
 *   refusals.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ULM_KERNEL } from '../assets/js/app/compute/kernels/ulm.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { computeInline } from './helpers/compute-inline.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/enrichment/activity-reference.json', import.meta.url), 'utf8'));
const ULM = methodOf('ulm');
const TYPES = { float32: Float32Array, float64: Float64Array, uint16: Uint16Array, uint32: Uint32Array };

/** An array of the fixture: its type, then its bytes in base64. */
function unpacked(text) {
  const [type, data] = text.split(':');
  return new TYPES[type](Uint8Array.from(Buffer.from(data, 'base64')).buffer);
}

/** A network of the fixture as the library's parser gives one. */
function networkOf({ genes, sources, gene, source, weight }) {
  return { source: Array.from(unpacked(source), at => sources[at]), target: Array.from(unpacked(gene), at => genes[at]), weight: unpacked(weight), padj: null };
}

/** The matrix of a case by cells and by genes, its values float32. */
function matrixOf(cells) {
  const [indptr, indices, values] = [cells.start, cells.gene, cells.value].map(unpacked);
  const rows = indptr.length - 1;
  const genes = cells.genes.length;
  const byGene = Array.from({ length: genes }, () => []);
  for (let row = 0; row < rows; row++) for (let e = indptr[row]; e < indptr[row + 1]; e++) byGene[indices[e]].push([row, values[e]]);
  const entries = byGene.flat();
  let past = 0;
  return {
    rows, genes,
    byRows: { indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), values: Float32Array.from(values) },
    byGenes: { indptr: Int32Array.from([0, ...byGene.map(list => (past += list.length))]), indices: Int32Array.from(entries, ([row]) => row), values: Float32Array.from(entries, ([, value]) => value) },
  };
}

/** What each output holds of the method run whole on `matrix`, `network` laid over `names` as a plan lays it (`library-inputs.js`). */
function runOn(matrix, names, network, asked, { orientation = BY_CELLS, room = undefined } = {}) {
  const params = { ...ULM.options.defaults(), values: 'stored', ...asked };
  const { parts, sizes, said } = ULM_KERNEL.libraries.network.place({ data: network, positionOf: new Map(names.map((name, at) => [name, at])), genes: names.length, names }, params);
  const shape = {
    cells: matrix.rows, target_sum: 1e4, totals: { source: 'summed' }, libraries: { network: sizes }, ...(room === undefined ? {} : { room }),
    expression: { genes: names.length, selected: names.length, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: false, varAxis: 'var' },
  };
  const resolved = ULM_KERNEL.resolve(params, shape);
  const answers = { ...said, file: { name: 'the fixture' }, found: { genes: new Set(network.target).size, found: 1, shared: 0 } };
  const [made] = computeInline([{
    method: ULM, resolved, shape, keys: keysAt(ULM, { params: { ...params, ...resolved.params } }).written,
    inputs: { matrix: { key: null, columns: null }, network: { key: null, columns: null } },
    arrays: { matrix: { matrix, orientation }, network: parts },
    answers: { network: { geneStart: answers, edgeSource: answers, edgeWeight: answers } },
  }]);
  const role = ({ slot, key }) => (slot === 'uns' ? 'record' : key.endsWith('_padj') ? 'adjusted' : 'scores');
  return Object.fromEntries(made.elements.map(element => [role(element), element]));
}

/** The largest distance of `ours` from `theirs`, of the size of theirs or of `least`. */
function largestDistance(ours, theirs, least) {
  assert.equal(ours.length, theirs.length);
  return ours.reduce((most, value, at) => Math.max(most, Math.abs(value - theirs[at]) / Math.max(least, Math.abs(theirs[at]))), 0);
}

for (const { name, organism, cells, minTargets, expected } of FIXTURE.cases) {
  for (const [library, { cells: reference }] of Object.entries(expected)) {
    test(`the activities of ${name} with ${library} are decoupler's, read by cells and by genes, all cells at once and a few`, t => {
      const matrix = matrixOf(cells);
      const network = networkOf(FIXTURE.networks[organism][library]);
      const asked = { tmin: minTargets, padj: true };
      const byCells = runOn(matrix, cells.genes, network, asked);
      const { scores, adjusted, record } = byCells;
      assert.deepEqual(scores.frame.shape, [matrix.rows, reference.sources.length]);
      assert.deepEqual(scores.frame.columns, reference.sources);
      assert.deepEqual(adjusted.frame.columns, reference.sources);
      const apart = largestDistance(scores.frame.values, unpacked(reference.written), 0.01);
      const adjustedApart = largestDistance(adjusted.frame.values, unpacked(reference.adjusted), 1e-300);
      t.diagnostic(`largest distance of a score ${apart.toExponential(2)}, of an adjusted p-value ${adjustedApart.toExponential(2)}`);
      assert.ok(apart <= 1e-6, `a score is ${apart} from decoupler's`);
      assert.ok(adjustedApart <= 1e-6, `an adjusted p-value is ${adjustedApart} from decoupler's`);
      assert.equal(record.value.n_genes, cells.genes.length);
      assert.deepEqual(record.value.sources, reference.sources);
      for (const room of [undefined, 1]) {
        const byGenes = runOn(matrix, cells.genes, network, asked, { orientation: BY_GENES, room });
        assert.deepEqual(byGenes, byCells, `by genes, room ${room}`);
      }
      const alone = runOn(matrix, cells.genes, network, { tmin: minTargets });
      assert.deepEqual(Object.keys(alone), ['scores', 'record']);
      assert.deepEqual(alone.scores, scores);
    });
  }
}

const NAMES = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'];
const PAIRS = [['B/x', 'G0', 2], ['B/x', 'G1', -1], ['B/x', 'G2', 1], ['A', 'G3', 1], ['A', 'alias of G4', 7], ['A', 'G4', 1], ['A', 'G0', -2], ['A', 'nowhere', 1], ['C', 'G5', 1]];
const placed = (params, pairs = PAIRS) => ULM_KERNEL.libraries.network.place({
  data: { source: pairs.map(([source]) => source), target: pairs.map(([, target]) => target), weight: Float64Array.from(pairs, ([, , weight]) => weight) },
  positionOf: new Map([...NAMES.map((name, at) => [name, at]), ['alias of G4', 4]]), genes: NAMES.length, names: NAMES,
}, params);

test('a network is laid over the data\'s genes: its sources in the order of their names, a gene of the data once, those of too few targets left out', () => {
  const { parts, sizes, said } = placed({ tmin: 2, network: { file: 'mine.csv', sha256: '0'.repeat(64) } });
  assert.deepEqual(said, { sources: ['A', 'B/x'], columns: ['A', 'B_x'] });
  assert.deepEqual(sizes, { sources: 2, edges: 6 });
  assert.deepEqual([...parts.geneStart], [0, 2, 3, 4, 5, 6, 6]);
  assert.deepEqual([...parts.edgeSource], [1, 0, 1, 1, 0, 0]);
  assert.deepEqual([...parts.edgeWeight], [2, -2, -1, 1, 1, 1]);
});

test('the genes a pathway are read of PROGENy alone, the first of each in the file, by the options asked and by the recipe', () => {
  const progeny = { entry: 'progeny-human', version: '1', sha256: '0'.repeat(64) };
  for (const params of [{ network: progeny, tmin: 1, top: 2 }, { network: null, tmin: 1, top: 2 }, { tmin: 1, top: 2 }]) assert.deepEqual(placed(params).sizes, { sources: 3, edges: 5 });
  const collectri = { entry: 'collectri-human', version: '1', sha256: '0'.repeat(64) };
  assert.equal(placed({ network: collectri, tmin: 1, top: 2 }).sizes.edges, 7);
  const shape = { expression: { holdsCounts: false } };
  assert.deepEqual(ULM_KERNEL.resolve({ network: progeny, tmin: 5, top: 100, values: 'stored', padj: false }, shape).params, { tmin: 5, top: 100, values: 'stored', padj: false });
  assert.deepEqual(ULM_KERNEL.resolve({ network: collectri, tmin: 5, top: 100, values: 'stored', padj: false }, shape).params, { tmin: 5, values: 'stored', padj: false });
  const { most } = ULM_KERNEL.libraries.network;
  assert.deepEqual(most({ counts: { sources: 14, edges: 900 }, genes: 9 }, { network: progeny, top: 50 }), { sources: 14, edges: 700 });
  assert.deepEqual(most({ counts: { sources: 14, edges: 900 }, genes: 9 }, { network: collectri, top: 50 }), { sources: 14, edges: 900 });
});

test('Automatic values are counts log-normalized, and any other matrix as stored', () => {
  const asked = { network: null, tmin: 5, top: null, values: 'auto', padj: false };
  const about = { target_sum: 1e4, totals: { source: 'stored', key: 'total_counts' } };
  const valuesOf = holdsCounts => ULM_KERNEL.resolve(asked, { expression: { holdsCounts }, ...about }).params;
  assert.deepEqual(valuesOf(true), { tmin: 5, values: 'normalized_log1p', target_sum: 1e4, totals: { source: 'stored', key: 'total_counts' }, padj: false });
  for (const holdsCounts of [false, null]) assert.deepEqual(valuesOf(holdsCounts), { tmin: 5, values: 'stored', padj: false });
});

test('a network of no source with enough targets, and a value that is not a finite number, are refused in the method\'s words', () => {
  const refusedAs = (run, words) => assert.throws(run, error => {
    assert.ok(error instanceof KernelRefusal, error.stack);
    assert.match(refusalSentence(ULM, error), words);
    return true;
  });
  refusedAs(() => placed({ tmin: 5 }), /^No pathway or factor of the network has 5 target genes among the genes these cells express: lower Min targets/);
  const { cells, organism } = FIXTURE.cases[0];
  const matrix = matrixOf(cells);
  matrix.byRows.values[3] = NaN;
  refusedAs(() => runOn(matrix, cells.genes, networkOf(FIXTURE.networks[organism].progeny), {}), /^1 value of the matrix is not a finite number/);
});
