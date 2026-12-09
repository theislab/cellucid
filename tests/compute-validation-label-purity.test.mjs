/**
 * The method `label-purity` (`assets/js/app/compute/methods/label-purity.js`,
 * `kernels/label-purity.js`, over `numerics/programs/label-purity.js`), run
 * as the page runs it on Pancreas read by the app's reader, held to
 * `fixtures/compute/graph-tools-reference.json`
 * (`scripts/generate-graph-tools-reference.py`): each cell's purity of
 * `clusters` and of `clusters_coarse` in the stored graph bit for bit with
 * numpy's (its two sums in the graph's stored order), and the run's numbers.
 * And the method's recipe, keys and refusal in its words.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { readCodes } from './helpers/dataset-folder.mjs';
import { REFERENCE, elementAt, pancreas, runAlone, same } from './helpers/graph-tools-reference.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const PURITY = methodOf('label-purity');

test('label purity is the method whose kernel this file validates', () => {
  assert.equal(PURITY.family, 'quality');
});

test('label purity: its recipe records the labeling, its key follows it, and a run with no labeling is refused in its words', () => {
  const shape = { cells: 100, entriesMost: 900, labelings: { labels: { key: 'cell_type', categories: 4 } } };
  const defaults = PURITY.options.defaults();
  assert.deepEqual(PURITY.kernel.resolve(defaults, shape), { params: { labels: 'cell_type', boundary: 0.5 }, seed: null, columns: {} });
  const at = (labels, options = {}, number = 1) => keysAt(PURITY, { params: { ...defaults, ...options, ...PURITY.kernel.resolve({ ...defaults, ...options }, { ...shape, labelings: { labels: { key: labels, categories: 3 } } }).params }, number }).written;
  assert.deepEqual(at('cell_type'), { purity: 'cell_type_purity' });
  assert.deepEqual(at('cell_type', {}, 2), { purity: 'cell_type_purity_2' });
  assert.deepEqual(at('cell_type', { key_added: 'mine' }), { purity: 'mine' });
  assert.deepEqual(at('rna:cell_type'), { purity: 'rna_cell_type_purity' });
  assert.throws(() => PURITY.kernel.resolve(defaults, { ...shape, labelings: { labels: null } }), error => {
    assert.ok(error instanceof KernelRefusal && error.code === 'no-labels');
    assert.match(plainSentence(refusalSentence(PURITY, error)), /no categorical field/);
    return true;
  });
});

test('label purity against numpy on Pancreas: each cell\'s purity bit for bit, of two labelings, and the numbers of the run', async t => {
  const data = await pancreas(t);
  if (data === null) return;
  for (const reference of REFERENCE.purity) {
    const { codes, categories } = await readCodes(data.reader, reference.labels, REFERENCE.cells);
    assert.deepEqual(categories, reference.categories);
    const { made } = runAlone(PURITY, {}, { cells: REFERENCE.cells, entriesMost: data.entries, labelings: { labels: { key: reference.labels, categories: categories.length } } }, {
      labels: { key: reference.labels, parts: { codes }, categories },
      graph: { key: 'connectivities', parts: data.graph },
    });
    const purity = elementAt(made, `${reference.labels}_purity`).column.values;
    const want = unpacked(reference.purity);
    assert.equal(purity.length, want.length);
    for (let cell = 0; cell < want.length; cell++) assert.ok(same(purity[cell], want[cell]), `${reference.labels}: cell ${cell}, ${purity[cell]} where numpy has ${want[cell]}`);
    assert.equal(made.summary.cells, reference.cells);
    assert.equal(made.summary.boundary, reference.boundary);
    assert.ok(Math.abs(made.summary.mean - reference.sum / reference.cells) <= 1e-12, `${reference.labels}: mean purity`);
  }
});

test('label purity of no labelled cell: no purity, the numbers finite, a note saying why', () => {
  const graph = { indptr: Int32Array.of(0, 1, 2), indices: Int32Array.of(1, 0), data: Float32Array.of(1, 1) };
  const { made } = runAlone(PURITY, {}, { cells: 2, entriesMost: 2, labelings: { labels: { key: 'cell_type', categories: 2 } } }, {
    labels: { key: 'cell_type', parts: { codes: Int32Array.of(-1, -1) }, categories: ['a', 'b'] },
    graph: { key: 'connectivities', parts: graph },
  });
  assert.deepEqual(made.summary, { cells: 0, labelled: 0, alone: 0, mean: 0, boundary: 0 });
  assert.ok(Array.from(elementAt(made, 'cell_type_purity').column.values).every(Number.isNaN));
  assert.match(PURITY.notes(made.summary).join(' '), /No cell has a purity/);
});
