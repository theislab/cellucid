/**
 * What follows a result (`app/compute/follow-ups.js`), on a real page
 * (`helpers/compute-page.mjs`): the clusters of a copy number result, which
 * part the clones planted in its tumor, their names, their price, and what
 * shows them.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { categorical, dense } from './helpers/anndata-store.mjs';
import { drawing } from './helpers/properties.mjs';

const { indexOf } = await import('../assets/js/app/compute/computed-value.js');
const { showingActions } = await import('../assets/js/app/compute/ui/follow-up.js');
const { idOf, openFieldsPage, stepsOf } = await import('./helpers/compute-page.mjs');

const CELLS = 180;
const A_CHROMOSOME = 60;
const CHROMOSOMES = ['1', '2', '7', '12'];
const GENES = CHROMOSOMES.flatMap(chromosome => Array.from({ length: A_CHROMOSOME }, (_, at) => ({ gene: `g${chromosome}_${at}`, chromosome, start: 1 + 1000 * at, end: 500 + 1000 * at })));
const TYPES = ['T cell', 'B cell', 'tumor'];
/** Half the tumor's cells have half as much again of every gene of chromosome 7. */
const isGained = cell => cell % 3 === 2 && cell % 2 === 0;

/** Normal cells of two types and a tumor of two clones, the same but for one chromosome. */
function clones() {
  const rng = drawing(5);
  const level = GENES.map(() => 4 + 16 * rng.unit());
  const X = dense(Float32Array.from({ length: CELLS * GENES.length }, (_, at) => {
    const gene = at % GENES.length;
    return Math.round(level[gene] * (0.8 + 0.4 * rng.unit()) * (isGained(Math.floor(at / GENES.length)) && GENES[gene].chromosome === '7' ? 1.5 : 1));
  }), [CELLS, GENES.length]);
  return { n: CELLS, X, genes: GENES.map(({ gene }) => gene), latent: false, categorical: false, obs: { cell_type: categorical(Int8Array.from({ length: CELLS }, (_, cell) => cell % 3), TYPES) } };
}

const RUN = Object.freeze({
  reference: { field: 'cell_type', categories: ['T cell', 'B cell'] }, groupby: 'cell_type', positions: { name: 'planted positions', genes: GENES }, window_size: 20, step: 5, n_comps: 5,
});

const held = (page, name) => indexOf(page.computed.value()).byKey.get(name)?.result;
const readBy = (page, name, role) => held(page, name).recipe.inputs.find(input => input.role === role).key;
const via = page => (type, params) => page.dispatcher.dispatch(type, params);

/** Compute what follows the result `id`, as its button does: the plan. */
async function follow(page, id) {
  const plan = await page.compute.followUps.plan(id);
  assert.equal(await page.compute.followUps.run(plan, via(page)), true);
  return plan;
}

test('the clusters of a copy number result part the clones of its tumor, beside the clusters of the expression, as one group of the history', async t => {
  const page = await openFieldsPage(t, { dataset: clones() });
  await page.act('compute.pca', { use_mask: false, n_comps: 5 });
  await page.act('compute.leiden', {});
  assert.equal(page.compute.followUps.offered(idOf(page, 'obs/leiden')), null, 'nothing follows a clustering');
  const before = [idOf(page, 'obs/leiden'), idOf(page, 'obsp/connectivities')];

  await page.act('compute.copy-number', RUN);
  const id = idOf(page, 'uns/cnv');
  assert.deepEqual(page.compute.followUps.offered(id), { title: 'Cluster by copy number' });
  const steps = stepsOf(page.history).length;
  const plan = await follow(page, id);
  assert.deepEqual([plan.of, plan.requests.map(({ what, name }) => [what, name])], ['X_cnv_pca', [['Neighbors', 'neighbors_cnv'], ['Leiden', 'leiden_cnv'], ['UMAP', 'X_umap_cnv']]]);
  assert.ok(plan.time.ms > 0, JSON.stringify(plan.time));
  assert.equal(readBy(page, 'obsp/neighbors_cnv_connectivities', 'rep'), 'X_cnv_pca');
  assert.deepEqual(['obs/leiden_cnv', 'obsm/X_umap_cnv'].map(name => readBy(page, name, 'graph')), ['neighbors_cnv_connectivities', 'neighbors_cnv_connectivities']);
  assert.deepEqual([idOf(page, 'obs/leiden'), idOf(page, 'obsp/connectivities')], before, 'what was there stays');
  assert.deepEqual(stepsOf(page.history).slice(steps).map(([, group]) => group), Array(3).fill('Cluster by copy number'));

  // A cluster that holds cells of the clone holds no other cell.
  const { data } = await page.adapter.getObsFieldData('leiden_cnv');
  const clustersOf = holds => new Set(Array.from(data).filter((_, cell) => holds(cell)));
  const others = clustersOf(cell => !isGained(cell));
  assert.ok([...clustersOf(isGained)].every(cluster => !others.has(cluster)), 'the clone is a cluster of its own');

  // Shown: the layout, its clusters, and the genome by them.
  assert.equal(page.compute.followUps.offered(id), null, 'all of it is there');
  assert.equal((await page.compute.followUps.plan(id)).nothing, 'there');
  const shown = showingActions(page.compute, id);
  assert.deepEqual(shown.map(({ type }) => type), ['view.embedding.set', 'color.by', 'analysis.genome-heatmap.set']);
  assert.deepEqual([shown[1].params.field.key, shown[2].params], ['leiden_cnv', { show: true, options: { result: 'obs/cnv_score', by: 'leiden_cnv' } }]);
});

test('what a person computed of it stands for its own, the rest is named past what is held, and a result without components is offered nothing', async t => {
  const page = await openFieldsPage(t, { dataset: clones() });
  await page.act('compute.copy-number', { ...RUN, n_comps: null });
  assert.equal(page.compute.followUps.offered(idOf(page, 'uns/cnv')), null, 'no latent space was asked for');

  await page.act('compute.copy-number', { ...RUN, key_added: 'tumor' });
  const id = idOf(page, 'uns/tumor');
  await page.act('compute.neighbors', { use_rep: 'X_tumor_pca', n_neighbors: 9, key_added: 'mine' });
  await page.act('compute.leiden', { key_added: 'leiden_tumor', graph: 'mine_connectivities', resolution: 2 });
  await page.act('compute.remove', { result: 'obs/leiden_tumor' });
  await page.act('field.duplicate', { field: { source: 'obs', key: 'cell_type' }, name: 'leiden_tumor' });
  const plan = await follow(page, id);
  assert.deepEqual(plan.requests.map(({ name }) => name), ['leiden_tumor_2', 'X_umap_tumor']);
  assert.equal(readBy(page, 'obs/leiden_tumor_2', 'graph'), 'mine_connectivities');

  await page.act('compute.remove', { result: 'uns/tumor', with_dependents: true });
  assert.equal((await page.compute.followUps.plan(id)).nothing, 'removed');
});
