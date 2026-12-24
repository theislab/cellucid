/**
 * The method `spatial-genes` (`assets/js/app/compute/methods/spatial-genes.js`,
 * `kernels/spatial-genes.js`, over `numerics/programs/autocorrelation.js`),
 * run as the page runs it and held to squidpy's `gr.spatial_autocorr` of a
 * planted tissue (`scripts/generate-spatial-reference.py`): of one section,
 * its Moran's I and both p-values; within four, the I of values each
 * section's own mean was taken from. What the p-values within sections are is
 * `numerics-autocorrelation.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DIAGNOSTIC_BUILDERS } from '../assets/js/app/compute/diagnostics.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { readGraph } from './helpers/dataset-folder.mjs';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';
import { CELLS, REFERENCE, plantedCounts, plantedTissue, tissueRead } from './helpers/spatial-reference.mjs';

const GENES = methodOf('spatial-genes');
const KEYS = ['moranI', 'moranI_pval_norm', 'moranI_pval_norm_fdr_bh'];

/** The p-values adjusted by their definition: the least of `p · tests / rank` from each rank on. */
const benjaminiHochberg = p => p.map(value => Math.min(1, ...p.filter(other => other >= value).map(other => (other * p.length) / p.filter(each => each <= other).length)));

/** A run over the genes `positions` (null: every one) of `counts` read as stored, the sections `sections` (null: one) and a graph of the tissue. */
function scored({ counts, places, sections = null, graph, positions = null, asked = {} }) {
  const { shape, inputs } = tissueRead({ places, sections });
  const [cells, genes] = counts.shape;
  const { made, resolved } = runAlone(GENES, { values: 'stored', min_cells: 0, ...asked }, {
    cells, genesSelected: positions?.length ?? genes, entriesMost: graph.indices.length, labelings: shape.labelings, target_sum: 1e4, totals: { source: 'summed' },
    expression: { genes, selected: positions?.length ?? genes, entries: counts.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  }, {
    matrix: { key: null, parts: { matrix: inMemoryMatrix({ format: 'csr', ...counts }) } }, genes: { key: null, parts: { positions: positions ?? Int32Array.from({ length: genes }, (_, gene) => gene) } },
    sections: inputs.sections, within: inputs.within,
    graph: { key: 'spatial_connectivities', parts: { indptr: Int32Array.from(graph.indptr), indices: Int32Array.from(graph.indices), data: new Float32Array(graph.indices.length).fill(1) } },
  });
  return { made, params: resolved.params, columns: KEYS.map(key => elementAt(made, key, 'var').column.values) };
}

const near = (values, wanted, what, within) => values.forEach((value, gene) => assert.ok(Math.abs(value - wanted[gene]) <= within, `${what} of gene ${gene}: ${value}, squidpy's ${wanted[gene]}`));

test('Moran\'s I and its p-values are squidpy\'s over one section, and its I of the values about each section\'s mean within four', async t => {
  const { reader, places, sections } = await plantedTissue(t);
  const counts = await plantedCounts(reader);
  const whole = scored({ counts, places, graph: REFERENCE.whole });
  for (const [at, name] of ['I', 'p', 'adjusted'].entries()) near(whole.columns[at], REFERENCE.moran.whole[name], name, 1e-6);
  assert.deepEqual(whole.params, { section_key: false, within_key: null, values: 'stored', min_cells: 0 });

  const { made, columns: [score] } = scored({ counts, places, sections, graph: await readGraph(reader, 'spatial_connectivities', { directed: true }) });
  near(score, REFERENCE.moran.sections.I, 'I within sections', 1e-6);
  const patterned = made.summary.patterned;
  assert.deepEqual(made.summary, { cells: CELLS, sections: 4, edges: 6 * CELLS, genes: 40, patterned, few: 0, constant: 0, non_finite: 0, across: 0 });
  // The genes planted by the cell type and by the depth lead, every one before a gene that is flat within its section.
  const first = counts.names.toSorted((a, b) => score[counts.names.indexOf(b)] - score[counts.names.indexOf(a)]).slice(0, 16);
  assert.ok(first.every(name => /^(Epithelial|Fibroblast|Macrophage|T|Depth)\d$/.test(name)), first.join(', '));
});

test('a gene in fewer cells than asked has no score, and genes selected are scored as among all, and adjusted alone', async t => {
  const { reader, places, sections } = await plantedTissue(t);
  const counts = await plantedCounts(reader);
  const of = Array.from({ length: 40 }, (_, gene) => counts.indices.filter(each => each === gene).length);
  const least = of.toSorted((a, b) => a - b)[8];
  const { made, columns } = scored({ counts, places, sections, graph: REFERENCE.within, asked: { min_cells: least } });
  assert.equal(made.summary.few, of.filter(cells => cells < least).length);
  for (const values of columns) of.forEach((cells, gene) => assert.equal(Number.isNaN(values[gene]), cells < least, `gene ${gene}`));

  const positions = Int32Array.of(3, 11, 25);
  const every = scored({ counts, places, sections, graph: REFERENCE.within });
  const some = scored({ counts, places, sections, graph: REFERENCE.within, positions });
  for (const [at, values] of some.columns.entries()) values.forEach((value, gene) => assert.ok(positions.includes(gene) ? at === 2 || value === every.columns[at][gene] : Number.isNaN(value), `${KEYS[at]} of gene ${gene}`));
  near(some.columns[2].filter(value => !Number.isNaN(value)), benjaminiHochberg(Array.from(positions, gene => every.columns[1][gene])), 'adjusted', 1e-15);
});

test('its picture and table: the first genes as bars with the highest at the top, every gene that has a score in the table, the highest first', async () => {
  const values = Float64Array.from({ length: 30 }, (_, gene) => (gene === 4 ? NaN : ((gene * 7) % 30) / 30));
  const [diagnostic] = GENES.diagnostics;
  const { plot, table, notes } = await DIAGNOSTIC_BUILDERS[diagnostic.id].draw(
    { method: 'spatial-genes', elements: ['score', 'p_value', 'adjusted'].map((role, at) => ({ slot: 'var', key: KEYS[at], role })), recipe: { params: {}, keys: { score: KEYS[0], p_value: KEYS[1], adjusted: KEYS[2] } } },
    diagnostic, { method: GENES, element: async () => ({ column: { kind: 'numbers', values } }), geneNames: async () => Array.from({ length: 30 }, (_, gene) => `g${gene}`) },
  );
  // Bars that lie are drawn from the bottom up.
  assert.deepEqual([plot.pageData[0].categories.length, plot.pageData[0].categories.at(-1), plot.pageData[0].categories[0], plot.pageData[0].heightsLabel], [20, 'g17', 'g27', 'moranI']);
  assert.deepEqual([table.columns, table.rows.length, table.rows[0]], [['gene', ...KEYS, 'rank'], 29, ['g17', 29 / 30, 29 / 30, 29 / 30, 1]]);
  assert.deepEqual(notes, ['The first 20 of 29 genes; the table holds every one.']);
});

test('what cannot be scored is refused with what to do, and its lines take each section\'s mean before squidpy is asked', async t => {
  const { reader, places, sections } = await plantedTissue(t);
  const counts = await plantedCounts(reader);
  const refused = read => {
    let refusal = null;
    assert.throws(() => scored({ counts, places, sections, graph: REFERENCE.within, ...read }), error => { refusal = error; return typeof error.code === 'string'; });
    return GENES.refusals[refusal.code](refusal.facts);
  };
  assert.match(refused({ graph: { indptr: new Int32Array(CELLS + 1), indices: [] } }), /^None of the cells here \(480 cells\) has a neighbor in its own section\. Run Tissue neighbors first/);
  assert.match(refused({ asked: { min_cells: 481 } }), /^None of the 40 genes can be scored: 40 in fewer cells than asked/);

  const lines = (asked, read = {}) => GENES.code({ ...GENES.options.defaults(), ...asked }, read).split('\n');
  assert.deepEqual(lines({ section_key: false, values: 'stored', min_cells: 0 }), [
    'genes = list(adata.var_names)',
    'sq.gr.spatial_autocorr(adata, mode="moran", genes=genes)',
    'adata.var["moranI"] = adata.uns["moranI"]["I"]',
    'adata.var["moranI_pval_norm"] = adata.uns["moranI"]["pval_norm"]',
    'adata.var["moranI_pval_norm_fdr_bh"] = adata.uns["moranI"]["pval_norm_fdr_bh"]',
  ]);
  const centered = lines({ section_key: 'slice', values: 'normalized_log1p', target_sum: 1e4, matrix: 'layer:counts' });
  assert.match(centered[0], /^sc\.pp\.normalize_total\(adata, target_sum=10000, layer="counts"\)/);
  assert.equal(centered.filter(line => line.includes('groupby(adata.obs["slice"].to_numpy())')).length, 1);
  assert.ok(centered.includes('sq.gr.spatial_autocorr(adata, mode="moran", genes=genes, layer="centered")'));
});
