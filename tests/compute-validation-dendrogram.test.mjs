/**
 * The method `dendrogram` (`assets/js/app/compute/methods/dendrogram.js`,
 * `kernels/dendrogram.js`, its program `numerics/programs/group-means.js`
 * over `numerics/hierarchy.js`), held to scanpy's `tl.dendrogram`
 * (`fixtures/compute/dendrogram-reference.json`,
 * `scripts/generate-dendrogram-reference.py`: scanpy 1.11.5, pandas 2.3.3
 * and scipy 1.16.3 on the same cells, in the app's order) bit for bit:
 *
 * - Pancreas' `clusters` on `X_pca` (every column, and the first 10), read by
 *   the app's reader and computed by the kernel as the page computes it: the
 *   linkage matrix, the correlation matrix, the leaves and every list of
 *   `dendrogram_info`, for each of the three correlations and the three
 *   linkages;
 * - Suo's 69 cell types on `scanvi`, which no test reads: linked from the
 *   groups' means pandas made, by the module the program links with
 *   (`numerics-hierarchy` holds the module on its own cases).
 *
 * And the method's recipe, its keys, what it writes as scanpy's dict, and
 * its refusals in its words.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { DENDROGRAM_KERNEL } from '../assets/js/app/compute/kernels/dendrogram.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import {
  DENDROGRAM_COLORS, correlationDistancesInto, correlationWorkLength, correlationsInto, dendrogramDoublesLength, dendrogramInto,
  dendrogramWorkLength, linkageDoublesLength, linkageInto, linkageWorkLength,
} from '../assets/js/numerics/hierarchy.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { datasetReader, readCodes, readRows } from './helpers/dataset-folder.mjs';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/dendrogram-reference.json', import.meta.url), 'utf8'));
const METHOD = methodOf('dendrogram');
const DEFAULTS = METHOD.options.defaults();
const CORRELATIONS = ['pearson', 'spearman', 'kendall'];
const LINKAGES = ['complete', 'average', 'single'];

/** The two values the same double (−0 apart from +0, NaN equal to NaN). */
const same = (a, b) => Object.is(a, b);

/** Every element of a typed or plain array as the same double as the reference's. */
function assertBits(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label}: its length`);
  for (let i = 0; i < expected.length; i++) assert.ok(same(actual[i], expected[i]), `${label}[${i}]: ${actual[i]} where scanpy has ${expected[i]}`);
}

/** A run of the dendrogram alone on a labeling and a latent handed over, computed in this thread as the page computes it. */
function dendrogramRun({ codes, categories, rows, width, groupby, rep, options = {} }) {
  const params = { ...DEFAULTS, ...options };
  const shape = { cells: codes.length, width, labelings: { groups: { key: groupby, categories: categories.length } } };
  const resolved = DENDROGRAM_KERNEL.resolve(params, shape);
  const columns = resolved.columns.rep ?? null;
  const d = columns === null ? width : columns[1];
  const values = new Float32Array(codes.length * d);
  for (let cell = 0; cell < codes.length; cell++) values.set(rows.subarray(cell * width, cell * width + d), cell * d);
  const [made] = computeInline([{
    method: METHOD, params, resolved, shape,
    keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { groups: { key: groupby, columns: null }, rep: { key: rep, columns } },
    arrays: { groups: { codes }, rep: { values } },
    answers: { groups: { codes: { categories } } },
  }]);
  return { made, resolved };
}

/** What a run wrote of the record scanpy's dict holds, against the reference's of one correlation and linkage. */
function assertRecord(record, reference, correlation, label) {
  const want = reference.correlations[correlation];
  const linked = want.linkages[record.linkage_method];
  assertBits(record.linkage.$array, linked.linkage, `${label}: the linkage`);
  assertBits(record.correlation_matrix.$array, want.correlation_matrix, `${label}: the correlation matrix`);
  assert.deepEqual(Array.from(record.categories_idx_ordered.$array), linked.categories_idx_ordered, `${label}: the leaves`);
  assert.deepEqual(record.categories_ordered, linked.categories_ordered, `${label}: the categories in order`);
  const info = record.dendrogram_info;
  assertBits(info.icoord.$array, linked.dendrogram_info.icoord, `${label}: icoord`);
  assertBits(info.dcoord.$array, linked.dendrogram_info.dcoord, `${label}: dcoord`);
  assert.deepEqual(info.ivl, linked.dendrogram_info.ivl, `${label}: ivl`);
  assert.deepEqual(Array.from(info.leaves.$array), linked.dendrogram_info.leaves, `${label}: leaves`);
  assert.deepEqual(info.color_list, linked.dendrogram_info.color_list, `${label}: color_list`);
  assert.deepEqual(info.leaves_color_list, linked.dendrogram_info.leaves_color_list, `${label}: leaves_color_list`);
}

test('dendrogram is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, DENDROGRAM_KERNEL);
  assert.equal(METHOD.family, 'clustering');
});

test('dendrogram: its recipe records the labeling, the columns read, the correlation and the linkage; its key is scanpy\'s', () => {
  const shape = (labeling, width = 30) => ({ cells: 100, width, labelings: { groups: labeling } });
  assert.deepEqual(DENDROGRAM_KERNEL.resolve(DEFAULTS, shape({ key: 'cell_type', categories: 8 })), {
    params: { groupby: 'cell_type', n_pcs: 30, cor_method: 'pearson', linkage_method: 'complete' }, seed: null, columns: {},
  });
  assert.deepEqual(DENDROGRAM_KERNEL.resolve({ ...DEFAULTS, n_pcs: 12 }, shape({ key: 'leiden', categories: null })).columns, { rep: [0, 12] });
  // The key follows the labeling, a number and a name as every named result's do; one a store cannot hold is made portable.
  const at = (key, options = {}, number = 1) => keysAt(METHOD, { params: { ...DEFAULTS, ...options, ...DENDROGRAM_KERNEL.resolve({ ...DEFAULTS, ...options }, shape({ key, categories: 4 })).params }, number }).written;
  assert.deepEqual(at('cell_type'), { dendrogram: 'dendrogram_cell_type' });
  assert.deepEqual(at('cell_type', {}, 2), { dendrogram: 'dendrogram_cell_type_2' });
  assert.deepEqual(at('cell_type', { key_added: 'by_type' }), { dendrogram: 'by_type' });
  assert.deepEqual(at('rna:cell_type'), { dendrogram: 'dendrogram_rna_cell_type' });
  assert.throws(() => DENDROGRAM_KERNEL.resolve(DEFAULTS, { cells: 10, width: 4, labelings: { groups: null } }), /groups of a labeling/);
});

test('dendrogram refuses in its words: more columns than the latent holds, one category, categories with no cell', () => {
  const sentence = (code, facts, read) => plainSentence(refusalSentence(METHOD, new KernelRefusal(code, facts), read));
  assert.throws(() => DENDROGRAM_KERNEL.resolve({ ...DEFAULTS, n_pcs: 40 }, { cells: 10, width: 30, labelings: { groups: { key: 'a', categories: 3 } } }), error => {
    assert.ok(error instanceof KernelRefusal && error.code === 'too-few-columns');
    assert.match(sentence(error.code, error.facts), /holds 30 columns, fewer than the 40 asked for/);
    return true;
  });
  assert.throws(() => DENDROGRAM_KERNEL.resolve(DEFAULTS, { cells: 10, width: 3, labelings: { groups: { key: 'a', categories: 1 } } }), error => error.code === 'one-group');
  assert.match(sentence('one-group', { groups: 1 }), /two groups or more, and the labeling has 1 category/);
  // Found by the run's program by its code: named from the labeling's categories the run read, and how many there are.
  const read = { groups: { codes: { categories: ['T', 'B', 'NK', 'Mono', 'DC'] } } };
  const one = sentence('groups-without-cells', { empty: 1, first: 2, groups: 5 }, read);
  assert.ok(one.includes('"NK"') && !/"(T|B|Mono|DC)"/.test(one), one);
  const three = sentence('groups-without-cells', { empty: 3, first: 0, groups: 5 }, read);
  assert.ok(/\b3 categories\b/.test(three) && three.includes('"T"'), three);
  // A run whose scope leaves a category with no cell is refused by its program, with nothing written.
  const codes = Int32Array.from({ length: 60 }, (_, cell) => (cell % 3 === 1 ? 0 : cell % 3));
  const rows = Float32Array.from({ length: 60 * 4 }, (_, at) => Math.sin(at));
  assert.throws(() => dendrogramRun({ codes, categories: ['a', 'b', 'c'], rows, width: 4, groupby: 'g', rep: 'X_pca' }), error => {
    assert.ok(error instanceof KernelRefusal);
    assert.deepEqual([error.code, error.facts], ['groups-without-cells', { empty: 1, first: 1, groups: 3 }]);
    return true;
  });
});

test('dendrogram against scanpy on Pancreas: every correlation and linkage, the linkage, the correlations, the leaves and the drawing bit for bit', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  for (const reference of REFERENCE.datasets.filter(each => each.folder === 'pancreas.zarr')) {
    const n = reference.cells;
    const { codes, categories } = await readCodes(reader, reference.groupby, n);
    assert.deepEqual(categories, reference.categories);
    const width = 50;
    const rows = await readRows(reader, reference.use_rep, n, width);
    const options = reference.n_pcs === null ? {} : { n_pcs: reference.n_pcs };
    for (const cor_method of CORRELATIONS) {
      for (const linkage_method of LINKAGES) {
        const label = `Pancreas ${reference.groupby} on ${reference.use_rep}${reference.n_pcs === null ? '' : ` (${reference.n_pcs} columns)`}, ${cor_method} and ${linkage_method}`;
        const { made } = dendrogramRun({ codes, categories, rows, width, groupby: reference.groupby, rep: reference.use_rep, options: { ...options, cor_method, linkage_method } });
        const [element] = made.elements;
        assert.equal(element.key, `dendrogram_${reference.groupby}`);
        assert.deepEqual(element.labeling, { key: reference.groupby, categories });
        const record = element.value;
        assert.deepEqual(record.groupby, [reference.groupby]);
        assert.equal(record.use_rep, reference.use_rep);
        assert.deepEqual([record.cor_method, record.linkage_method], [cor_method, linkage_method]);
        assertRecord(record, reference, cor_method, label);
        assert.deepEqual(made.summary, {
          cells: n, groups: categories.length, n_pcs: reference.columns, height: reference.correlations[cor_method].linkages[linkage_method].linkage.at(-2), non_finite: 0,
        });
      }
    }
  }
});

test('dendrogram against scanpy on Suo\'s 69 cell types: from the means pandas makes, the linkage, the correlations, the leaves and the drawing bit for bit', () => {
  const reference = REFERENCE.datasets.find(each => each.folder === 'suo.zarr');
  const k = reference.categories.length;
  const m = reference.columns;
  const means = Float64Array.from(reference.means);
  for (const cor_method of CORRELATIONS) {
    const correlations = new Float64Array(k * k);
    correlationsInto(means, k, m, cor_method, correlations, new Float64Array(correlationWorkLength(k, m)), new Int32Array(m), true);
    assertBits(correlations, reference.correlations[cor_method].correlation_matrix, `Suo ${cor_method}: the correlation matrix`);
    for (const linkage_method of LINKAGES) {
      const label = `Suo ${cor_method} and ${linkage_method}`;
      const want = reference.correlations[cor_method].linkages[linkage_method];
      const condensed = new Float64Array((k * (k - 1)) / 2);
      correlationDistancesInto(correlations, k, condensed);
      const Z = new Float64Array(4 * (k - 1));
      linkageInto(null, null, condensed, k, linkage_method, true, Z, new Int32Array(linkageWorkLength(k)), new Float64Array(linkageDoublesLength(k)));
      assertBits(Z, want.linkage, `${label}: the linkage`);
      const drawn = { icoord: new Float64Array(4 * (k - 1)), dcoord: new Float64Array(4 * (k - 1)), leaves: new Int32Array(k), colors: new Int32Array(k - 1), leafColors: new Int32Array(k) };
      dendrogramInto(Z, k, drawn.icoord, drawn.dcoord, drawn.leaves, drawn.colors, drawn.leafColors, new Int32Array(dendrogramWorkLength(k)), new Float64Array(dendrogramDoublesLength(k)));
      assertBits(drawn.icoord, want.dendrogram_info.icoord, `${label}: icoord`);
      assertBits(drawn.dcoord, want.dendrogram_info.dcoord, `${label}: dcoord`);
      assert.deepEqual(Array.from(drawn.leaves), want.dendrogram_info.leaves, `${label}: leaves`);
      assert.deepEqual(Array.from(drawn.leaves, leaf => reference.categories[leaf]), want.dendrogram_info.ivl, `${label}: ivl`);
      assert.deepEqual(Array.from(drawn.colors, color => DENDROGRAM_COLORS[color]), want.dendrogram_info.color_list, `${label}: color_list`);
      assert.deepEqual(Array.from(drawn.leafColors, color => DENDROGRAM_COLORS[color]), want.dendrogram_info.leaves_color_list, `${label}: leaves_color_list`);
    }
  }
});
