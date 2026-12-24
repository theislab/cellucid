/**
 * RNA velocity (`assets/js/app/compute/methods/velocity.js`), held to
 * scVelo and to what a direction of cells must be:
 *
 * - **scVelo** (`tests/fixtures/compute/velocity-reference/`: cells and
 *   genes of Pancreas, the stochastic and the steady-state model): the
 *   same velocity genes, their ratios and r², the arrows, each cell's
 *   confidence and length; and the counts a gene's phase portrait draws.
 * - **Planted**: cells along a line whose unspliced counts are what the
 *   spliced ones will be point along it; with the two layers exchanged
 *   they point back; unspliced counts that are a share of the spliced ones
 *   say no direction. The cells and the genes in another order, and the
 *   layout turned, give the same arrows, reordered and turned.
 * - **On a page**: a dataset with the two layers, run as a person runs it
 *   with nothing chosen: the layers found by their names, the arrows bound
 *   to the layout in view and drawn, its coloring kept; and what it
 *   refuses, each with what to do.
 *
 * Bytes across gangs, transports and cuts are the determinism comparison's
 * (`numerics-programs.test.mjs`, the programs' examples).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { embeddingCandidates, latentCandidates } from '../assets/js/app/compute/candidates.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { neighborMeans } from '../assets/js/app/analysis/operations/neighbor-means.js';
import { loadFieldsOf, openComputePage, readElement } from './helpers/compute-page.mjs';
import { apart, lineDataset, plantedLine } from './helpers/velocity-line.mjs';
import { velocityOf, velocityReference } from './helpers/velocity-reference.mjs';

test('against scVelo, by either model: the same velocity genes, their ratios and r², the arrows, the confidence and the length', () => {
  const reference = velocityReference();
  for (const [mode, expected] of Object.entries(reference.models)) {
    const made = velocityOf(reference, { mode });
    const followed = gene => made.genes[gene] === 1;
    assert.deepEqual([...made.genes.keys()].filter(followed), Array.from(expected.velocity_genes), `${mode}: the velocity genes`);
    assert.ok(apart(made.gamma, expected.gamma, { relative: true, keep: followed }) < 1e-5, `${mode}: the ratios`);
    assert.ok(apart(made.r2, expected.r2, { keep: followed }) < 1e-4, `${mode}: r²`);
    assert.ok(apart(made.arrows, expected.arrows) < 1e-4, `${mode}: the arrows`);
    assert.ok(apart(made.confidence, expected.confidence) < 1e-4, `${mode}: the confidence`);
    assert.ok(apart(made.length, expected.length, { relative: true }) < 1e-4, `${mode}: the length`);
    assert.equal(made.summary.velocity_genes, expected.velocity_genes.length);
  }
});

test('against scVelo: the counts a gene\'s phase portrait draws, from the totals the run wrote and the graph it read', () => {
  const reference = velocityReference();
  const made = velocityOf(reference);
  const { genes, ...moments } = reference.moments;
  for (const [layer, totals] of [['spliced', made.spliced_counts], ['unspliced', made.unspliced_counts]]) {
    const { indptr, indices, values } = reference[layer].byRows;
    const columns = Array.from(genes, gene => {
      const column = new Float32Array(reference.cells);
      for (let cell = 0; cell < reference.cells; cell++) for (let e = indptr[cell]; e < indptr[cell + 1]; e++) if (indices[e] === gene) column[cell] = values[e];
      return column;
    });
    const { means } = neighborMeans({ columns, totals: columns.map(() => totals), indptr: reference.graph.indptr, indices: reference.graph.indices });
    means.forEach((mean, at) => assert.ok(apart(mean, moments[layer].filter((_, entry) => entry % genes.length === at)) < 1e-4, `${layer} of gene ${genes[at]}`));
  }
});

// ---------------------------------------------------------------------------
// Planted
// ---------------------------------------------------------------------------

/** How each cell's arrow lies along the planted line: the cosine of the two. */
const alongLine = arrows => Array.from({ length: arrows.length / 2 }, (_, row) => (2 * arrows[2 * row] + arrows[2 * row + 1]) / (Math.sqrt(5) * Math.hypot(arrows[2 * row], arrows[2 * row + 1])));

test('planted: cells whose unspliced counts run ahead of the spliced point along their line, and back with the two exchanged; a share of the spliced counts says no direction', () => {
  const line = plantedLine();
  const inside = (cosine, row) => row < 10 || row >= 190 || cosine > 0.99;
  for (const mode of ['stochastic', 'steady_state']) {
    assert.ok(alongLine(velocityOf(line, { mode }).arrows).every(inside), `${mode}: along the line`);
    assert.ok(alongLine(velocityOf({ ...line, spliced: line.unspliced, unspliced: line.spliced }, { mode }).arrows).every((cosine, row) => inside(-cosine, row)), `${mode}: back along it`);
  }
  const still = velocityOf(plantedLine({ ahead: 0 }), { mode: 'steady_state' });
  assert.ok(still.arrows.every(value => value === 0), 'no arrow');
  assert.equal(still.summary.still, 200, 'and the run says so of every cell');
});

test('the cells and the genes in another order give the same arrows, reordered; the layout turned, the same turned', () => {
  const plain = plantedLine();
  const made = velocityOf(plain);
  const [cellAt, geneAt] = [row => (row * 77) % 200, column => (column * 7) % 40];
  const mixed = velocityOf(plantedLine({ cellAt, geneAt }));
  for (let row = 0; row < 200; row++) for (const column of [0, 1]) assert.ok(Math.abs(mixed.arrows[2 * row + column] - made.arrows[2 * cellAt(row) + column]) < 1e-5, `cell ${cellAt(row)}`);
  for (let column = 0; column < 40; column++) assert.ok(Math.abs(mixed.gamma[column] - made.gamma[geneAt(column)]) < 1e-6, `gene ${geneAt(column)}`);
  const turned = velocityOf({ ...plain, umap: plain.umap.map((_, at) => (at % 2 === 0 ? -plain.umap[at + 1] : plain.umap[at - 1])) });
  for (let row = 0; row < 200; row++) {
    assert.ok(Math.abs(turned.arrows[2 * row] + made.arrows[2 * row + 1]) < 1e-5 && Math.abs(turned.arrows[2 * row + 1] - made.arrows[2 * row]) < 1e-5, `cell ${row}`);
  }
});

// ---------------------------------------------------------------------------
// On a page
// ---------------------------------------------------------------------------

test('on a page: with nothing chosen the two layers are found by their names, and the arrows land bound to the layout in view and drawn, its coloring kept', async t => {
  const shown = [];
  const line = plantedLine();
  const page = await openComputePage(t, { dataset: lineDataset(line, ['mature', 'nascent']), vectorField: { show: async field => { shown.push(field); } } });
  const colored = page.state.getActiveField?.()?.key ?? null;
  const outcome = await page.act('compute.velocity', { show: true });
  assert.equal(outcome.name, 'velocity');
  const { result } = indexOf(page.computed.value()).byKey.get('obs/velocity_confidence');
  const read = Object.fromEntries(result.recipe.inputs.map(input => [input.role, input.key]));
  assert.deepEqual([read.matrix, read.unspliced, read.genes], ['mature', 'nascent', 'highly_variable']);
  const [binding] = page.state.dataMapping.vectorFields;
  assert.deepEqual([binding.key, binding.embedding.key], [`velocity_${result.recipe.params.basis.slice(2)}`, result.recipe.params.basis]);
  assert.deepEqual(shown, ['velocity'], 'the overlay draws them');
  assert.equal(page.state.getActiveField?.()?.key ?? null, colored, 'the view keeps its coloring');
  const genes = await readElement(page, result.id, 'var', 'velocity_genes');
  assert.equal(genes.parts.values.reduce((sum, value) => sum + value, 0), outcome.velocity_genes);
  // Arrows are no layout and no latent space: neither list offers them, and naming them says what they are drawn on.
  for (const listed of [embeddingCandidates, latentCandidates]) assert.ok(!listed(page.state).some(({ key }) => key === binding.key), listed.name);
  await assert.rejects(page.act('compute.velocity', { basis: binding.key }), { code: 'embedding-unusable', message: new RegExp(`is a vector field, a direction a cell on .*${binding.embedding.key}`) });
  await assert.rejects(page.act('compute.neighbors', { use_rep: binding.key }), { code: 'latent-unusable', message: /it is a vector field/ });
});

test('on a page: a gene\'s phase portrait is its counts on the cells the run was of, in the view\'s colors', async t => {
  const line = plantedLine();
  const page = await openComputePage(t, { dataset: lineDataset(line) });
  loadFieldsOf(t, page);
  await page.act('compute.velocity', { cells: { field: 'cell_type', categories: ['alpha', 'beta'] } });
  const colored = page.state.getFields().findIndex(field => field.key === 'cell_type');
  await page.state.ensureFieldLoaded(colored);
  page.state.setActiveField(colored);
  const { result } = indexOf(page.computed.value()).byKey.get('obs/velocity_confidence');
  const { plot, picks } = await page.compute.diagnostic('obs/velocity_confidence', 'phase-portrait', { choice: { gene: 'g7' } });
  const [{ xValues, yValues, xLabel, yLabel, colorVariable, colorValues, categoryKey }] = plot.pageData;
  assert.deepEqual([result.recipe.scope.n, xValues.length, yValues.length, xLabel, yLabel], [100, 100, 100, 'g7 · spliced', 'g7 · unspliced']);
  assert.equal(picks[0].options.length, 40);
  assert.deepEqual([colorVariable, colorValues.slice(0, 4), categoryKey.map(entry => entry.name)], ['cell_type', ['alpha', 'beta', 'alpha', 'beta'], ['alpha', 'beta']]);

  // A page that reads its genes for a sample of the cells says what to read, and draws the same once it is read.
  const sampled = await openComputePage(t, { dataset: lineDataset(line), cellSubset: { mode: 'all', genes: 120, order: { method: 'blocks', seed: 0, blockSize: 4 } } });
  loadFieldsOf(t, sampled);
  await sampled.act('compute.velocity', { cells: { field: 'cell_type', categories: ['alpha', 'beta'] } });
  const drawn = async () => (await sampled.compute.diagnostic('obs/velocity_confidence', 'phase-portrait', { choice: { gene: 'g7' } })).plot;
  assert.match((await drawn()).options.emptyText, /^Read genes for every cell \(.*\) to draw this\.$/);
  await sampled.client.growGeneSample('X', sampled.n);
  const [again] = (await drawn()).pageData;
  assert.deepEqual([again.xValues, again.yValues], [xValues, yValues]);
});

test('on a page: what says no velocity is refused, each with what to do', async t => {
  const line = plantedLine();
  const none = await openComputePage(t, { dataset: { graph: true } });
  await assert.rejects(none.act('compute.velocity', {}), { code: 'compute-no-splicing-layers', message: /as two layers velocyto, STARsolo or kb-python write.*name them \(Spliced counts, Unspliced counts\)/ });
  const page = await openComputePage(t, { dataset: lineDataset(line) });
  const refused = (params, message) => assert.rejects(page.act('compute.velocity', params), { message }, JSON.stringify(params));
  await refused({ matrix: 'layer:spliced', unspliced: 'layer:spliced' }, /Spliced counts and Unspliced counts both read .*name another matrix for one of them/);
});
