/**
 * The method `neighborhood-enrichment` (`assets/js/app/compute/methods/neighborhood-enrichment.js`,
 * `kernels/neighborhood-enrichment.js`, over `numerics/programs/edge-types.js`),
 * run as the page runs it and held to squidpy's `gr.nhood_enrichment` of a
 * planted tissue (`scripts/generate-spatial-reference.py`): the same edges
 * between every two types, and squidpy's z within what its 10,000 shuffles
 * leave open. That its mean and spread are those over every way of dealing
 * the types out is `numerics-edge-types.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DIAGNOSTIC_BUILDERS } from '../assets/js/app/compute/diagnostics.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { readGraph } from './helpers/dataset-folder.mjs';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';
import { CELLS, REFERENCE, plantedTissue, tissueRead } from './helpers/spatial-reference.mjs';

const ENRICHMENT = methodOf('neighborhood-enrichment');
const KEY = 'cell_type_nhood_enrichment';

/** A run over the cell types `types`, the sections `sections` (null: one) and a graph of the tissue. */
function enriched({ places, types, sections = null, within = null, graph }) {
  const { shape, inputs: { sections: sectionsRead, within: withinRead } } = tissueRead({ places, sections, within });
  const { made, resolved } = runAlone(ENRICHMENT, {}, {
    cells: shape.cells, entriesMost: graph.indices.length, labelings: { groupby: { key: 'cell_type', categories: types.categories.length }, ...shape.labelings },
  }, {
    sections: sectionsRead, within: withinRead,
    groupby: { key: 'cell_type', parts: { codes: types.codes }, categories: types.categories },
    graph: { key: 'spatial_connectivities', parts: { indptr: Int32Array.from(graph.indptr), indices: Int32Array.from(graph.indices) } },
  });
  return { made, params: resolved.params, element: elementAt(made, KEY, 'uns') };
}

/** The record held to squidpy's: its counts to the edge, its z to what the shuffles leave open. */
function likeSquidpy({ value }, theirs, what) {
  assert.deepEqual(value.count.shape, [4, 4]);
  assert.deepEqual(Array.from(value.count.$array), theirs.count, `${what}: the edges`);
  value.zscore.$array.forEach((z, at) => {
    const allowed = 0.05 + 0.03 * Math.abs(z);
    assert.ok(Math.abs(z - theirs.zscore[at]) <= allowed, `${what}: z ${z} of pair ${at}, squidpy's ${theirs.zscore[at]}`);
  });
}

test('the edges between every two types are squidpy\'s, and z is the one its shuffles near, within the sections and over one', async t => {
  const { reader, places, sections, types } = await plantedTissue(t);
  const graph = await readGraph(reader, 'spatial_connectivities', { directed: true });
  const { made, params, element } = enriched({ places, types, sections, graph });
  likeSquidpy(element.value === undefined ? {} : element, REFERENCE.enrichment.sections, 'sections');
  assert.deepEqual(params, { groupby: 'cell_type', section_key: 'section', within_key: null });
  assert.deepEqual(element.labeling, { key: 'cell_type', categories: types.categories });
  assert.deepEqual(made.summary, { cells: CELLS, types: 4, edges: 6 * CELLS, sections: 4, across: 0 });
  assert.deepEqual(ENRICHMENT.notes(made.summary), []);
  const { count, mean, log2, cells } = element.value;
  assert.deepEqual(Array.from(cells.$array), Array.from({ length: 4 }, (_, type) => types.codes.filter(code => code === type).length));
  log2.$array.forEach((ratio, at) => assert.ok(Math.abs(ratio - Math.log2(count.$array[at] / mean.$array[at])) < 1e-12));

  const whole = enriched({ places, types, graph: REFERENCE.whole });
  likeSquidpy(whole.element, REFERENCE.enrichment.whole, 'one section');
  assert.equal(whole.params.section_key, false);
});

test('a graph made without the sections: the edges between two are left out and said', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const { made } = enriched({ places, types, sections, graph: REFERENCE.whole });
  assert.ok(made.summary.across > 0 && made.summary.across + made.summary.edges === 6 * CELLS);
  assert.match(ENRICHMENT.notes(made.summary)[0], /edges of the graph join two sections and are not counted/);
});

test('its picture: a scale even on both sides that a type gathered with itself does not stretch, a dot where chance gives few edges, and who lies beside whom in words', async () => {
  const types = ['A', 'B', 'C', 'none'];
  const square = values => ({ $array: Float64Array.from(values), shape: [4, 4] });
  const count = [900, 100, 0, 0, 120, 400, 30, 0, 0, 34, 3, 0, 0, 0, 0, 0];
  const mean = [100, 200, 20, 0, 200, 100, 15, 0, 20, 15, 1, 0, 0, 0, 0, 0];
  const log2 = count.map((seen, at) => (mean[at] === 0 ? NaN : seen === 0 ? -Infinity : Math.log2(seen / mean[at])));
  const element = {
    labeling: { key: 'cell_type', categories: types },
    value: { zscore: square(log2), count: square(count), mean: square(mean), sd: square(mean), log2: square(log2), cells: { $array: Int32Array.of(50, 40, 5, 0), shape: [4] } },
  };
  const [diagnostic] = ENRICHMENT.diagnostics;
  const { plot, table, notes } = await DIAGNOSTIC_BUILDERS[diagnostic.id].draw({}, diagnostic, { method: ENRICHMENT, element: async () => element, names: async (_role, names) => names, summary: () => 1 });
  const { values, genes, groupNames } = plot.pageData.matrix;
  assert.deepEqual([genes, groupNames], [['A', 'B', 'C'], ['A', 'B', 'C']]);
  // The widest ratio of two types is that of B with C (34 for 15); A beside C was never seen, and is at the low end.
  const most = Math.log2(34 / 15);
  assert.deepEqual([plot.options.zmin, plot.options.zmax], [-most, most]);
  assert.equal(values[2 * 3 + 0], Math.fround(-most));
  // A row is a type, a column its neighbors': A's neighbors of B, half as many as by chance.
  assert.deepEqual([values[1 * 3 + 0], values[0 * 3 + 1]], [Math.fround(Math.log2(0.5)), Math.fround(Math.log2(0.6))]);
  assert.deepEqual(plot.options.marks, [{ row: 2, column: 2 }]);
  assert.deepEqual(table.rows[0], ['A', 'A', Math.log2(9), Math.log2(9), 900, 100, 50]);
  assert.deepEqual(table.rows.at(-1).slice(0, 5), ['C', 'A', null, null, 0]);
  assert.deepEqual(notes, ['Strongest: A with A; B with C.', 'Least: A with C.', 'A dot marks a pair chance gives fewer than 5 edges: its color says little.', '1 type with no cell is not drawn.']);
});

test('what cannot be counted is refused with what to do, and its lines ask squidpy for the graph and the sections that were read', async t => {
  const { places, sections, types } = await plantedTissue(t);
  const refused = read => {
    let refusal = null;
    assert.throws(() => enriched({ places, sections, graph: REFERENCE.within, types, ...read }), error => { refusal = error; return typeof error.code === 'string'; });
    return ENRICHMENT.refusals[refusal.code](refusal.facts);
  };
  assert.match(refused({ types: { ...types, codes: new Int32Array(CELLS) } }), /^All 480 cells with a type and a section are of one type/);
  assert.match(refused({ types: { ...types, codes: new Int32Array(CELLS).fill(-1) } }), /^None of the cells here is in a category/);
  assert.match(refused({ graph: { indptr: new Int32Array(CELLS + 1), indices: [] } }), /has a neighbor with one in its own section\. Run Tissue neighbors first/);

  const lines = (asked, read = {}) => ENRICHMENT.code({ ...ENRICHMENT.options.defaults(), ...asked }, read);
  const at = (slot, key) => ({ slot, key, modality: null, from: { file: 'x' }, columns: null });
  assert.equal(lines({ groupby: 'cell_type', section_key: 'slice' }), 'sq.gr.nhood_enrichment(adata, cluster_key="cell_type", library_key="slice", n_perms=10000)');
  const other = lines({}, { groupby: at('obs', 'kind'), sections: at('obs', 'slice'), within: at('obs', 'donor'), graph: at('obsp', 'beside') }).split('\n');
  assert.match(other[0], /^adata\.obs\["tissue_section"\] = /);
  assert.equal(other[1], 'adata.obsp["beside_connectivities"] = adata.obsp["beside"]');
  assert.equal(other[2], 'sq.gr.nhood_enrichment(adata, cluster_key="kind", library_key="tissue_section", connectivity_key="beside_connectivities", n_perms=10000)');
});
