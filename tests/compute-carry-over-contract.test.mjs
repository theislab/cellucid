/**
 * Carry over (`app/compute/carry-over.js`): what was computed before a
 * correction for batches, computed again on it beside the old, on a real
 * page (`helpers/compute-page.mjs`) whose correction is an example of the
 * family `integration` (`helpers/compute-example-method.mjs`). What a
 * correction itself changes is `compute-integration-contract`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import './helpers/compute-example-registry.mjs';
import { mappingActions } from '../assets/js/app/actions/definitions/mapping.js';
import { array, dense } from './helpers/anndata-store.mjs';
import { librarySite } from './helpers/library-site.mjs';

const { indexOf } = await import('../assets/js/app/compute/computed-value.js');
const { createCarryOver } = await import('../assets/js/app/compute/carry-over.js');
const { createMappingDomain } = await import('../assets/js/app/state/domains/mapping.js');
const { PASS_GENES, plantedCounts } = await import('./helpers/compute-counts.mjs');
const { GROUPS, LATENT, idOf, loadFieldsOf, openComputePage, plantedLatent, stepsOf } = await import('./helpers/compute-page.mjs');

const N = 300;
const CORRECTED = 'X_example_corrected';
const GRAPH = 'example_graph_connectivities';

/** The components of the planted latent space, fewer than it has. */
const WIDTH = LATENT.width - 2;
const planted = plantedLatent({ n: N });
const PCA = dense(Float32Array.from({ length: N * WIDTH }, (_, at) => planted[Math.floor(at / WIDTH) * LATENT.width + at % WIDTH]), [N, WIDTH]);

/** A page whose dataset stores counts and components (`X_pca`), and what `dataset` adds; its mapping kept by the history. */
const openPage = async (t, dataset = {}, askCarryOver = null) => {
  const page = await openComputePage(t, {
    askCarryOver,
    dataset: { n: N, X: plantedCounts(N, 'csr').X, genes: [...PASS_GENES], obsm: { X_pca: PCA }, ...dataset },
    extra: [...mappingActions],
    provide: (dispatcher, { state }) => dispatcher.provide('mapping.set', change => state.applyDataMapping({ ...state.getDataMapping(), ...change }, { origin: 'user' })),
    owners: ({ state }) => {
      const mapping = createMappingDomain({ state, refreshUi: () => {} });
      // The page's other domains are stand-ins: it is put back without the Expression values.
      return { mapping: { ...mapping, restore: value => mapping.restore(value) } };
    },
  });
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Uint8Array.from({ length: N }, (_, cell) => cell % GROUPS.length), loaded: true });
  await page.act('mapping.set', { latent: 'X_pca', knn: null });
  return page;
};

/** The element `name` (`obs/leiden`) as the page holds it: its result, or undefined. */
const held = (page, name) => indexOf(page.computed.value()).byKey.get(name)?.result;
/** The key of the array the result that wrote `name` read as `role`. */
const readBy = (page, name, role) => held(page, name).recipe.inputs.find(input => input.role === role).key;
const states = page => Object.fromEntries(page.compute.results().map(row => [row.result, row.state]));
const correct = page => page.act('compute.example-correction', { batch_key: ['cell_type'] });
const dispatch = page => (type, params) => page.dispatcher.dispatch(type, params);

/** Carry over what the mapped correction offers, as its button does: the plan's words, and the ids made. */
async function carry(page, via = dispatch(page)) {
  const plan = await page.compute.carryOver.plan(page.compute.carryOver.offered().id);
  const made = await page.compute.carryOver.run(plan, via);
  return { plan, made, said: plan.requests.map(({ was, name, replaces }) => [was, name, ...replaces]) };
}

test('neighbors, UMAP, clusters and their purity are computed again on the corrected space with the options they had, beside the old ones, as one group of the history', async t => {
  const page = await openPage(t);
  await page.act('compute.neighbors', { n_neighbors: 12 });
  await page.act('compute.umap', { maxiter: 5, min_dist: 0.3 });
  await page.act('compute.leiden', { resolution: 0.4, key_added: 'leiden' });
  await page.act('compute.label-purity', { labels: 'leiden' });
  // Expression is what it was: the counts of a cell are no other after a correction.
  await page.act('compute.qc-metrics', {});
  assert.equal(page.compute.carryOver.offered(), null, 'nothing is corrected');
  const before = Object.fromEntries(['obsp/connectivities', 'obsm/X_umap', 'obs/leiden', 'obs/total_counts'].map(name => [name, idOf(page, name)]));

  await correct(page);
  const corrected = idOf(page, `obsm/${CORRECTED}`);
  const offered = page.compute.carryOver.offered();
  assert.deepEqual([offered.id, offered.title, offered.to, offered.ids.length], [corrected, 'Example correction', CORRECTED, 4]);

  const steps = stepsOf(page.history).length;
  const { plan, made, said } = await carry(page);
  assert.deepEqual(said, [
    ['neighbors', 'neighbors_example_corrected'], ['X_umap', 'X_umap_example_corrected'],
    ['leiden', 'leiden_example_corrected'], ['leiden_purity', 'leiden_example_corrected_purity'],
  ]);
  // One price for all, each priced as it runs now though what it will read is not there yet.
  assert.ok(plan.time.ms > 0, JSON.stringify(plan.time));
  assert.deepEqual(made.map(id => indexOf(page.computed.value()).byId.get(id).method), ['neighbors', 'umap', 'leiden', 'label-purity']);

  assert.equal(readBy(page, 'obsp/neighbors_example_corrected_connectivities', 'rep'), CORRECTED);
  assert.equal(held(page, 'obsp/neighbors_example_corrected_connectivities').recipe.params.n_neighbors, 12);
  assert.equal(readBy(page, 'obsm/X_umap_example_corrected', 'graph'), 'neighbors_example_corrected_connectivities');
  assert.deepEqual([held(page, 'obsm/X_umap_example_corrected').recipe.params.min_dist, held(page, 'obs/leiden_example_corrected').recipe.params.resolution], [0.3, 0.4]);
  assert.equal(readBy(page, 'obs/leiden_example_corrected_purity', 'labels'), 'leiden_example_corrected');
  // The old ones are what they were.
  for (const [name, id] of Object.entries(before)) assert.equal(idOf(page, name), id, name);
  assert.ok(Object.keys(states(page)).filter(name => name.includes('example_corrected')).every(name => states(page)[name] === 'ready'), JSON.stringify(states(page)));

  const group = 'Carry over to Example correction';
  assert.deepEqual(stepsOf(page.history).slice(steps).map(([, of]) => of), [group, group, group, group]);
  assert.equal(page.compute.carryOver.offered(), null, 'all of it is there');

  // Each says what it is of, through what it was computed from; the old clusters say nothing of it.
  const corrections = name => page.compute.result(name).recipe.filter(row => row.name === CORRECTED).map(row => row.value);
  assert.deepEqual(corrections('obs/leiden_example_corrected'), ['X_pca corrected for cell_type by Example correction']);
  assert.deepEqual(corrections('obsp/neighbors_example_corrected_connectivities'), ['X_pca corrected for cell_type by Example correction']);
  assert.deepEqual(corrections('obs/leiden'), []);
});

test('clusters of the graph the file stores are computed again on neighbors of the size its record says, and a name the file holds is passed over', async t => {
  const page = await openPage(t, { graph: true, record: { use_rep: 'X_pca', n_neighbors: 7 }, obs: { leiden_example_corrected: array(new Float32Array(N)) } });
  await page.act('mapping.set', { knn: 'connectivities' });
  await page.act('compute.leiden', {});
  await correct(page);
  const { said } = await carry(page);
  assert.deepEqual(said, [['neighbors', 'neighbors_example_corrected'], ['leiden', 'leiden_example_corrected_2']]);
  assert.equal(held(page, 'obsp/neighbors_example_corrected_connectivities').recipe.params.n_neighbors, 7);
  assert.equal(readBy(page, 'obsp/neighbors_example_corrected_connectivities', 'rep'), CORRECTED);
  assert.equal(readBy(page, 'obs/leiden_example_corrected_2', 'graph'), 'neighbors_example_corrected_connectivities');
});

test('an old one stays whatever it is called: numbered past the file\'s, or under the name a carried one would take', async t => {
  const page = await openPage(t, { obsm: { X_pca: PCA, X_umap: dense(new Float32Array(N * 2), [N, 2]) } });
  await page.act('compute.neighbors', {});
  await page.act('compute.umap', { maxiter: 5 });
  await page.act('compute.leiden', { key_added: 'groups' });
  await page.act('compute.leiden', { key_added: 'groups_example_corrected', resolution: 2, graph: 'connectivities' });
  const before = ['obsm/X_umap_2', 'obs/groups', 'obs/groups_example_corrected'].map(name => [name, idOf(page, name)]);
  await correct(page);
  assert.deepEqual((await carry(page)).said, [
    ['neighbors', 'neighbors_example_corrected'], ['X_umap_2', 'X_umap_example_corrected'],
    ['groups', 'groups_example_corrected_2'], ['groups_example_corrected', 'groups_example_corrected_example_corrected'],
  ]);
  for (const [name, id] of before) assert.equal(idOf(page, name), id, name);
});

test('a carried one is named by what the correction adds to the name of what it corrected, which may be numbered past the file\'s', async t => {
  // A stored X_pca of its first two components only: the components computed here take the next name.
  const page = await openPage(t, { obsm: { X_pca: dense(plantedLatent({ n: N }).subarray(0, 2 * N), [N, 2]) } });
  await page.act('compute.pca', { use_mask: false, n_comps: 4 });
  await page.act('mapping.set', { latent: 'pca_2', knn: null });
  await page.act('compute.neighbors', {});
  await page.act('compute.combat', { batch_key: 'cell_type', use_mask: false, n_comps: 4 });
  assert.deepEqual((await carry(page)).said, [['neighbors', 'neighbors_combat']]);
});

test('what is carried is known as there though the corrected space is of another width, by its options and its seed', async t => {
  const page = await openPage(t);
  // The next steps read the wider latent space; the correction is of X_pca, cut to fewer columns.
  await page.act('mapping.set', { latent: LATENT.key });
  await page.act('compute.umap', { maxiter: 5, random_state: 4 });
  await page.act('compute.leiden', {});
  await correct(page);
  assert.ok(held(page, `obsm/${CORRECTED}`).recipe.params.dimensions < LATENT.width);
  await carry(page);
  assert.equal(held(page, 'obsm/X_umap_example_corrected').recipe.seed, 4);
  assert.equal(page.compute.carryOver.offered(), null);
  // Another seed is another result: one a person made does not stand for it.
  await page.act('compute.umap', { maxiter: 5, random_state: 9, graph: 'neighbors_example_corrected_connectivities', key_added: 'X_umap_example_corrected' });
  assert.equal(page.compute.carryOver.offered().ids.length, 1);
});

test('a corrected graph carries what reads a graph, and no neighbors, which it takes the place of', async t => {
  const page = await openPage(t);
  await page.act('compute.neighbors', {});
  await page.act('compute.umap', { maxiter: 5 });
  await page.act('compute.leiden', {});
  await page.act('compute.example-batch-graph', { batch_key: 'cell_type' });
  assert.equal(page.compute.carryOver.offered().to, GRAPH);
  const { said } = await carry(page);
  assert.deepEqual(said, [['X_umap', 'X_umap_example_graph'], ['leiden', 'leiden_example_graph']]);
  assert.deepEqual([readBy(page, 'obsm/X_umap_example_graph', 'graph'), readBy(page, 'obs/leiden_example_graph', 'graph')], [GRAPH, GRAPH]);
  assert.equal(page.compute.carryOver.offered(), null);
});

test('trends of genes are carried for the pseudotime they run along, whose root stays the cells it named', async t => {
  const page = await openPage(t);
  loadFieldsOf(t, page);
  await page.act('compute.neighbors', {});
  await page.act('compute.dpt', { root: { field: 'cell_type', category: GROUPS[1], cell: null } });
  await page.act('compute.gene-trends', { use_mask: false });
  await correct(page);
  assert.deepEqual((await carry(page)).said, [
    ['neighbors', 'neighbors_example_corrected'], ['X_diffmap', 'X_diffmap_example_corrected'],
    ['dpt_pseudotime', 'dpt_pseudotime_example_corrected'], ['gene_trends_all', 'gene_trends_all_example_corrected'],
  ]);
  assert.equal(readBy(page, 'varm/gene_trends_all_example_corrected', 'pseudotime'), 'dpt_pseudotime_example_corrected');
  assert.equal(page.compute.carryOver.offered(), null);
});

test('components are what a correction starts from: none is computed again, though their genes were chosen by clusters that are', async t => {
  const page = await openPage(t);
  await page.act('compute.neighbors', {});
  await page.act('compute.leiden', {});
  await page.act('compute.highly-variable-genes', { batch_key: 'leiden' });
  await page.act('compute.pca', { n_comps: 5 });
  await correct(page);
  const { made } = await carry(page);
  assert.deepEqual(made.map(id => indexOf(page.computed.value()).byId.get(id).method), ['neighbors', 'leiden', 'highly-variable-genes']);
  assert.equal(page.compute.carryOver.offered(), null);
});

test('of another latent space than the one corrected, what was left to Automatic is carried and what a person named is not, but where something left to Automatic read it', async t => {
  const page = await openPage(t);
  await page.act('mapping.set', { latent: LATENT.key });
  await page.act('compute.neighbors', {});
  await page.act('compute.neighbors', { use_rep: LATENT.key, n_neighbors: 9, key_added: 'near' });
  await page.act('compute.leiden', { graph: 'near_connectivities', key_added: 'leiden_example_corrected' });
  await page.act('compute.neighbors', { use_rep: LATENT.key, n_neighbors: 11, key_added: 'mapped' });
  await page.act('mapping.set', { knn: 'mapped_connectivities' });
  await page.act('compute.leiden', { key_added: 'leiden' });
  const named = idOf(page, 'obs/leiden_example_corrected');
  await correct(page);
  assert.deepEqual((await carry(page)).said, [
    ['neighbors', 'neighbors_example_corrected'], ['mapped', 'mapped_example_corrected'],
    // Clusters of another graph have the name: they keep it.
    ['leiden', 'leiden_example_corrected_2'],
  ]);
  assert.equal(idOf(page, 'obs/leiden_example_corrected'), named);
});

test('what a person computed on the correction already is not computed twice, and what is carried reads it', async t => {
  const page = await openPage(t);
  await page.act('compute.neighbors', { key_added: 'near' });
  await page.act('compute.leiden', { graph: 'near_connectivities' });
  await correct(page);
  await page.act('compute.neighbors', { key_added: 'mine', use_rep: CORRECTED });
  const { said } = await carry(page);
  assert.deepEqual(said, [['leiden', 'leiden_example_corrected']]);
  assert.equal(readBy(page, 'obs/leiden_example_corrected', 'graph'), 'mine_connectivities');
  // Computed since, left to Automatic: it reads the correction, so nothing is from before it.
  await page.act('compute.neighbors', { n_neighbors: 8, key_added: 'since' });
  assert.equal(page.compute.carryOver.offered(), null);
});

/** Neighbors a person computed, each `{name, params}`, before a correction and after it. */
const COMPUTED_GRAPHS = [[], [['near', { n_neighbors: 12 }]], [['near', { n_neighbors: 12 }], ['twin', { n_neighbors: 12 }]]];
const BY_HAND = [[], [['mine', { n_neighbors: 12 }]], [['part', { n_neighbors: 5, cells: { field: 'cell_type', categories: ['alpha', 'beta'] } }]]];
/** The clusters there were: of every cell or of two groups, left to Automatic or of a graph named (`last`: the last one computed). */
const READERS = [
  [['whole', {}]],
  [['part_of', { cells: { field: 'cell_type', categories: ['alpha', 'beta'] } }], ['whole', {}]],
  [['whole', {}], ['named', { graph: 'last', resolution: 0.8 }], ['stored', { graph: 'connectivities', resolution: 0.6 }]],
];

test('once what a correction put out of date is carried nothing is offered, and nothing is ever replaced, whatever the old results read', async t => {
  // Every graph computed before beside every one by hand, with the file's graph and without; the clusters, and whether
  // the first carry is stopped after its first result, change from one to the next.
  const mixtures = [0, 1].flatMap(stored => COMPUTED_GRAPHS.flatMap((computed, at) => BY_HAND.map((byHand, byHandAt) => {
    const readersAt = (at + byHandAt + stored) % READERS.length;
    const stopped = (at + byHandAt) % 2 === 1;
    return {
      graph: stored === 1, computed, byHand, readers: READERS[readersAt], stopped,
      name: `${stored === 1 ? 'the file\'s graph, ' : ''}${at} computed before, ${byHandAt} by hand, clusters ${readersAt}${stopped ? ', stopped once' : ''}`,
    };
  })));
  for (const { graph, computed, byHand, readers, stopped, name: mixture } of mixtures) {
    await t.test(mixture, async sub => {
      const page = await openPage(sub, graph ? { graph: true, record: { use_rep: 'X_pca', n_neighbors: 7 } } : {});
      if (graph) await page.act('mapping.set', { knn: 'connectivities' });
      for (const [name, params] of computed) await page.act('compute.neighbors', { ...params, key_added: name });
      const last = computed.at(-1)?.[0];
      for (const [name, params] of readers) {
        if ((params.graph === 'last' && last === undefined) || (params.graph === 'connectivities' && !graph)) continue;
        await page.act('compute.leiden', { ...params, ...(params.graph === 'last' ? { graph: `${last}_connectivities` } : {}), key_added: name });
      }
      await correct(page);
      for (const [name, params] of byHand) await page.act('compute.neighbors', { ...params, use_rep: CORRECTED, key_added: name });

      /** Carry over all that is offered, or its first result alone: whatever was there stays. */
      const carryOn = async (left = Infinity) => {
        if (page.compute.carryOver.offered() === null) return;
        const before = new Map(indexOf(page.computed.value()).byKey);
        const { plan } = await carry(page, (type, params) => (left-- > 0 ? page.dispatcher.dispatch(type, params) : null));
        assert.deepEqual(plan.requests.flatMap(({ replaces }) => replaces), []);
        for (const [name, { result }] of before) assert.equal(idOf(page, name), result.id, `${name} stays`);
      };
      if (stopped) await carryOn(1);
      await carryOn();
      assert.equal(page.compute.carryOver.offered(), null, 'all of it is there');

      // Each stands beside its original, of the same cells, over neighbors of the corrected space that hold the cells of
      // the graph it read; clusters of the graph the file stores, named, are what a person chose.
      const { byId } = indexOf(page.computed.value());
      const graphOf = result => byId.get(result.recipe.inputs.find(input => input.role === 'graph').from.result);
      assert.equal(held(page, 'obs/stored_example_corrected'), undefined);
      for (const name of ['whole', 'part_of', 'named'].filter(each => held(page, `obs/${each}`) !== undefined)) {
        const [original, carried] = [name, `${name}_example_corrected`].map(each => held(page, `obs/${each}`));
        assert.equal(carried.recipe.scope.cells, original.recipe.scope.cells, name);
        assert.equal(graphOf(carried).recipe.inputs.find(input => input.role === 'rep').key, CORRECTED);
        assert.ok([null, graphOf(original)?.recipe.scope.cells ?? null].includes(graphOf(carried).recipe.scope.cells), `${name} over neighbors of the cells its graph held`);
      }
    });
  }
});

test('of a corrected space and a corrected graph, both mapped, the last with anything left is offered; what reads the graph the mapping names is from before neither', async t => {
  const page = await openPage(t);
  await page.act('compute.neighbors', {});
  await page.act('compute.leiden', {});
  await correct(page);
  await carry(page);
  await page.act('compute.example-batch-graph', { batch_key: 'cell_type' });
  const { latent, knn } = page.state.getDataMapping();
  assert.deepEqual({ latent, knn }, { latent: CORRECTED, knn: GRAPH });
  assert.deepEqual((await carry(page)).said, [['leiden', 'leiden_example_graph']]);
  await page.act('compute.leiden', { key_added: 'now' });
  assert.equal(readBy(page, 'obs/now', 'graph'), GRAPH);
  assert.equal(page.compute.carryOver.offered(), null);
});

test('the notification of a correction asks about Carry over, where anything was computed before it', async t => {
  const asked = [];
  const page = await openPage(t, {}, id => asked.push(id));
  await correct(page);
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.offers, []);
  await page.act('compute.neighbors', { use_rep: 'X_pca' });
  await page.act('compute.example-correction', { batch_key: ['cell_type'], strength: 3 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.offers.map(({ label }) => label), ['Carry over']);
  page.offers[0].run();
  assert.deepEqual(asked, [idOf(page, `obsm/${CORRECTED}`)]);
});

test('the notification of a correction stands for as long as the next steps read it: another correction and Undo take it back', async t => {
  const page = await openPage(t, {}, () => {});
  await page.act('compute.neighbors', { use_rep: 'X_pca' });
  await page.act('compute.leiden', {});
  const next = () => { const { latent, knn } = page.state.getDataMapping(); return { latent, knn }; };
  await page.act('compute.example-batch-graph', { batch_key: 'cell_type' });
  await page.compute.queue.whenIdle();
  assert.deepEqual([next().knn, page.offers.length, page.withdrawn], [GRAPH, 1, []]);
  // Clusters of the graph leave it as it is.
  await page.act('compute.leiden', { key_added: 'now' });
  assert.deepEqual(page.withdrawn, []);
  // A corrected space takes its place, for the clusters too: only the newer card stands.
  await correct(page);
  await page.compute.queue.whenIdle();
  assert.deepEqual(next(), { latent: CORRECTED, knn: null });
  assert.deepEqual([page.offers.length, page.withdrawn], [2, ['offer-1']]);
  // Neighbors in the corrected space are its own.
  await page.act('compute.neighbors', {});
  assert.deepEqual(page.withdrawn, ['offer-1']);
  await page.history.undo();
  await page.history.undo();
  assert.deepEqual(next(), { latent: 'X_pca', knn: GRAPH });
  assert.deepEqual(page.withdrawn, ['offer-1', 'offer-2']);
});

test('another dataset opened stops it before its next result', async () => {
  let history = {};
  const ran = [];
  const carryOver = createCarryOver({ state: null, computed: null, resolver: null, priceRun: null, getHistory: () => history });
  const request = type => ({ type, params: {} });
  const made = await carryOver.run({ title: 'Example correction', requests: ['compute.neighbors', 'compute.umap'].map(request) }, async type => {
    ran.push(type);
    history = {};
    return { outcome: { result: type }, step: null };
  });
  assert.deepEqual([ran, made], [['compute.neighbors'], ['compute.neighbors']]);
});

test('one stopped keeps what landed and offers the rest; a second correction of other strength takes the place of the carried ones', async t => {
  const page = await openPage(t);
  await page.act('compute.neighbors', {});
  await page.act('compute.leiden', {});
  await correct(page);
  const during = [];
  const correction = idOf(page, `obsm/${CORRECTED}`);
  /** Why pressing Carry over for the correction `id` now would make nothing; null where it would. */
  const nothing = async (id = correction) => (await page.compute.carryOver.plan(id)).nothing;
  const stopped = await carry(page, async (type, params) => {
    during.push([page.compute.carryOver.offered(), await nothing()]);
    return type === 'compute.leiden' ? null : page.dispatcher.dispatch(type, params);
  });
  assert.deepEqual(during, [[null, 'under way'], [null, 'under way']], 'one under way is not offered a second time');
  assert.equal(await nothing(), null);
  assert.equal(stopped.made.length, 1);
  assert.deepEqual(page.compute.carryOver.offered().ids, [idOf(page, 'obs/leiden')]);
  assert.deepEqual((await carry(page)).said, [['leiden', 'leiden_example_corrected']]);
  assert.deepEqual([await nothing(), await nothing('one that was removed')], ['carried', 'removed']);

  await page.act('compute.example-correction', { batch_key: ['cell_type'], strength: 3 });
  assert.deepEqual((await carry(page)).said, [
    ['neighbors', 'neighbors_example_corrected', 'neighbors_example_corrected'], ['leiden', 'leiden_example_corrected', 'leiden_example_corrected'],
  ]);
  assert.equal(page.compute.carryOver.offered(), null);
});

test('neighbors a method makes for its own use are made again by it, in the one group; steps a person made in between leave each result a step of its own', async t => {
  const page = await openPage(t);
  await page.act('compute.tsne', { n_iter: 20, early_exaggeration_iter: 10, perplexity: 10 });
  await page.act('compute.neighbors', {});
  await correct(page);
  let steps = stepsOf(page.history).length;
  const { said } = await carry(page);
  assert.deepEqual(said.map(([was]) => was).sort(), ['X_tsne', 'neighbors']);
  assert.equal(readBy(page, 'obsm/X_tsne_example_corrected', 'rep') ?? CORRECTED, CORRECTED);
  const group = 'Carry over to Example correction';
  assert.deepEqual(stepsOf(page.history).slice(steps).map(([, of]) => of), [group, group, group], 'the t-SNE\'s own neighbors too');

  await page.act('compute.leiden', { graph: 'connectivities' });
  await page.act('compute.umap', { graph: 'connectivities', maxiter: 5 });
  await page.act('compute.leiden', { graph: 'connectivities', resolution: 2, key_added: 'fine' });
  steps = stepsOf(page.history).length;
  await carry(page, async (type, params) => {
    const done = await page.dispatcher.dispatch(type, params);
    if (params.key_added === 'leiden_example_corrected') await page.act('mapping.set', { knn: 'connectivities' });
    return done;
  });
  assert.deepEqual(stepsOf(page.history).slice(steps).map(([, of]) => of), [null, null, null, null]);
});

test('the fine clusters a cell type prediction made for its vote are made again on the corrected graph, and the prediction within them', async t => {
  librarySite(t);
  const page = await openPage(t, { genes: ['CD3E', 'CD79A', 'LYZ', 'MS4A1', 'NKG7', 'g5', 'g6'] });
  await page.act('compute.neighbors', {});
  await page.act('compute.celltypist', { model: 'cells-human' });
  await correct(page);
  const { said } = await carry(page);
  assert.deepEqual(said.map(([was]) => was).sort(), ['majority_voting', 'neighbors', 'over_clustering']);
  assert.equal(readBy(page, 'obs/over_clustering_example_corrected', 'graph'), 'neighbors_example_corrected_connectivities');
  assert.equal(readBy(page, 'obs/celltypist_example_corrected_majority_voting', 'clusters'), 'over_clustering_example_corrected');
});
