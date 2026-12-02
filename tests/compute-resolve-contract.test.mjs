/**
 * What a run reads that the file stores instead of making it
 * (`app/compute/candidates.js` `storedResultKeys`, through the reader's
 * `storedKeys` and `storedElementFits` as a plan asks them):
 *
 * - the file's own set of a method's usual keys is found in every group its
 *   outputs are written in (`obs`, `obsm`, `varm`, `uns`), each element of
 *   the shape its structure is;
 * - a set stored in part (a diffusion map without its eigenvalues), or an
 *   element of another shape (one component where two are read, a graph of
 *   groups whose column changed), is none, and a set at a later number is
 *   found past one stored in part;
 * - an optional element the file lacks is left out; a name given is the
 *   set's suffix;
 * - a computed element is never the file's own;
 * - on a MuData, a set a modality stores is found in the modality's groups
 *   (after the dataset's own), and what reads it (DPT, a UMAP's PAGA start,
 *   Palantir, gene trends along its pseudotime) reads it of the modality and
 *   is the modality's; a modality's graph is read with its own record (the
 *   latent space it names); a method that reads only a graph stays the
 *   dataset's.
 *
 * Without it a run would make a diffusion map, a PAGA or fates the file
 * already holds, or read a stored element as one it is not.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { storedResultKeys } from '../assets/js/app/compute/candidates.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { defineMethod } from '../assets/js/app/compute/methods/define-method.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { array, categorical, dataFrame, dense, mapping, minimalAnnData, sparse, strings } from './helpers/anndata-store.mjs';
import { EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';
import { DATASET_KEY, GROUPS, LATENT, loadFieldsOf, openComputePage, plantedDataset, plantedLatent, readElement, stepsOf } from './helpers/compute-page.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import './helpers/anndata-reader-in-process.mjs';

/**
 * A method that writes an element of every new kind of a trajectory, each
 * in its own group under scanpy's and Palantir's keys: the planted maker of
 * the result a reading method's input names.
 */
const TRAJECTORY = defineMethod({
  ...EXAMPLE_SPEC,
  id: 'planted-trajectory',
  title: 'planted trajectory',
  writes: 'obsm X_diffmap, uns diffmap_evals, obs dpt_pseudotime, uns iroot, uns paga, obsm palantir_fate_probabilities, varm gene_trends, uns palantir_waypoints',
  outputs: [
    { role: 'components', structure: 'obsm.components', final: false },
    { role: 'eigenvalues', structure: 'uns.eigenvalues', final: false },
    { role: 'pseudotime', structure: 'obs.numbers', final: true },
    { role: 'root', structure: 'uns.cell', final: true },
    { role: 'abstraction', structure: 'uns.abstraction', final: true },
    { role: 'fates', structure: 'obsm.table', final: true },
    { role: 'trends', structure: 'varm.table', final: true },
    { role: 'waypoints', structure: 'uns.cells', final: true },
  ],
  name: {
    form: 'set',
    keys: {
      components: 'X_diffmap', eigenvalues: 'diffmap_evals', pseudotime: 'dpt_pseudotime', root: 'iroot', abstraction: 'paga',
      fates: 'palantir_fate_probabilities', trends: 'gene_trends', waypoints: 'palantir_waypoints',
    },
  },
  kernel: { ...EXAMPLE_SPEC.kernel, widths: () => ({ components: 3 }) },
  summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
  diagnostics: [],
});

/** An input of a reading method that reads `required` and `optional` of the planted result. */
const reading = (required, optional = []) => ({ of: TRAJECTORY.id, reads: () => ({ required, optional }) });
const EVERY_ROLE = ['components', 'eigenvalues', 'pseudotime', 'root', 'abstraction', 'fates', 'trends', 'waypoints'];

const CELLS = 6;
const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
const names = Array.from({ length: CELLS }, (_, i) => `cell-${i}`);
const rows = (width, n = CELLS) => dense(Float32Array.from({ length: n * width }, (_, i) => i / 10), [n, width]);
/** A graph of groups by `obs['groups']`: its two groups, or one (no longer the column's). */
const groupGraph = (n = 2) => mapping({
  connectivities: n === 2
    ? sparse({ shape: [2, 2], indptr: Int32Array.of(0, 1, 2), indices: Int32Array.of(1, 0), data: Float32Array.of(0.5, 0.5) })
    : sparse({ shape: [1, 1], indptr: Int32Array.of(0, 0), indices: new Int32Array(0), data: new Float32Array(0) }),
  groups: text('groups'),
});

/** A dataset storing `obs`, `obsm`, `varm` and `uns` elements beside two groups of cells. */
function planted({ obs = {}, obsm = {}, varm = {}, uns = {} } = {}) {
  const tree = minimalAnnData({ nObs: CELLS, genes: ['g0', 'g1'], obs: { groups: categorical(Int8Array.of(0, 0, 0, 1, 1, 1), ['a', 'b']), ...obs }, extra: { uns: mapping(uns) } });
  tree.children.obsm = mapping({ ...tree.children.obsm.children, ...obsm });
  tree.children.varm = mapping(varm);
  return tree;
}

/** Every element of the planted result stored under the keys at `suffix`. */
const everyElement = (suffix = '') => ({
  obs: { [`dpt_pseudotime${suffix}`]: array(Float32Array.of(0, 1, 2, 3, 4, 5), { dtype: '<f4' }) },
  obsm: {
    [`X_diffmap${suffix}`]: rows(3),
    [`palantir_fate_probabilities${suffix}`]: dataFrame({ _index: strings(names), Beta: array(new Float32Array(CELLS)) }),
  },
  varm: { [`gene_trends${suffix}`]: dataFrame({ _index: strings(['g0', 'g1']), '0.0': array(new Float32Array(2)) }) },
  uns: {
    [`diffmap_evals${suffix}`]: array(Float32Array.of(1, 0.9, 0.8), { dtype: '<f4' }),
    [`iroot${suffix}`]: array([2n], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
    [`paga${suffix}`]: groupGraph(),
    [`palantir_waypoints${suffix}`]: strings(['cell-1', 'cell-4']),
  },
});

const merged = (...parts) => Object.fromEntries(['obs', 'obsm', 'varm', 'uns'].map(group => [group, Object.assign({}, ...parts.map(part => part[group] ?? {}))]));

/** A planted dataset open in a tab's reader worker, and the file a plan reads of it. */
const openFile = (t, tree) => openSource(t, pickedFolder(tree, 'planted.zarr'));

/** A folder a person picked open in a tab's reader worker, and the file a plan reads of it (`modalities`: a MuData's). */
async function openSource(t, source, modalities = null) {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code ?? null });
    return reply.result;
  };
  t.after(() => call('close'));
  await call('open', { source });
  const asked = [];
  const file = {
    keys: (slot, modality) => { asked.push(modality === null ? slot : `${modality}:${slot}`); return call('storedKeys', slot, { modality }); },
    fits: (ref, structure) => call('storedElementFits', ref, structure),
    modalities,
  };
  return { call, file, asked };
}

const at = (slot, key) => ({ slot, key, modality: null });

test('the file\'s own set is found in every group its outputs are written in, each element of its structure\'s shape', async t => {
  const { file, asked } = await openFile(t, planted(everyElement()));
  assert.deepEqual(await storedResultKeys(file, TRAJECTORY, reading(EVERY_ROLE), {}), {
    keys: {
      components: at('obsm', 'X_diffmap'), eigenvalues: at('uns', 'diffmap_evals'), pseudotime: at('obs', 'dpt_pseudotime'), root: at('uns', 'iroot'),
      abstraction: at('uns', 'paga'), fates: at('obsm', 'palantir_fate_probabilities'), trends: at('varm', 'gene_trends'), waypoints: at('uns', 'palantir_waypoints'),
    },
    modality: null,
  });
  assert.deepEqual([...new Set(asked)].sort(), ['obs', 'obsm', 'uns', 'varm'], 'each group the roles are in is asked its keys once');
  // An optional element the file lacks is left out; one it holds is read.
  const lacking = everyElement();
  delete lacking.uns.palantir_waypoints;
  const { file: some } = await openFile(t, planted(lacking));
  assert.deepEqual(await storedResultKeys(some, TRAJECTORY, reading(['components', 'eigenvalues'], ['root', 'waypoints']), {}), {
    keys: { components: at('obsm', 'X_diffmap'), eigenvalues: at('uns', 'diffmap_evals'), root: at('uns', 'iroot') }, modality: null,
  });
});

test('a set stored in part, or of another shape, is none; one at a later number is found past it', async t => {
  const diffmap = reading(['components', 'eigenvalues']);
  // A diffusion map without its eigenvalues: the run makes its own.
  const { file: alone } = await openFile(t, planted({ obsm: { X_diffmap: rows(3) } }));
  assert.equal(await storedResultKeys(alone, TRAJECTORY, diffmap, {}), null);
  // One component where the second on is read; a graph of groups whose column has other categories.
  const { file: flat } = await openFile(t, planted({ obsm: { X_diffmap: rows(1) }, uns: { diffmap_evals: array(Float32Array.of(1), { dtype: '<f4' }) } }));
  assert.equal(await storedResultKeys(flat, TRAJECTORY, diffmap, {}), null);
  const { file: misaligned } = await openFile(t, planted({ uns: { paga: groupGraph(1) } }));
  assert.equal(await storedResultKeys(misaligned, TRAJECTORY, reading(['abstraction']), {}), null);
  // Stored in part at 1, whole at 2: the set at 2.
  const { file: second } = await openFile(t, planted(merged({ obsm: { X_diffmap: rows(3) } }, everyElement('_2'))));
  assert.deepEqual(await storedResultKeys(second, TRAJECTORY, diffmap, {}), { keys: { components: at('obsm', 'X_diffmap_2'), eigenvalues: at('uns', 'diffmap_evals_2') }, modality: null });
  // A name given is the set's suffix.
  const { file: named } = await openFile(t, planted(everyElement('_mine')));
  assert.deepEqual(await storedResultKeys(named, TRAJECTORY, diffmap, { key_added: 'mine' }), { keys: { components: at('obsm', 'X_diffmap_mine'), eigenvalues: at('uns', 'diffmap_evals_mine') }, modality: null });
  assert.equal(await storedResultKeys(named, TRAJECTORY, diffmap, {}), null);
});

test('a computed element is never the file\'s own', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const { call, file } = await openFile(t, planted({ obsm: { X_diffmap: rows(3) } }));
  // The eigenvalues computed and mounted beside the stored components: the file holds the components alone.
  const id = 'c'.repeat(64);
  const claim = await call('computedClaim', id);
  const element = await call('computedPut', claim.write, { slot: 'uns', key: 'diffmap_evals', modality: null, role: 'intermediate', value: { $array: Float32Array.of(1, 0.9, 0.8), shape: [3] } });
  await call('computedFinish', claim.write, { recipe: { method: 'diffmap', params: {}, inputs: [], scope: { cells: null, n: CELLS }, seed: 0, keys: {} }, method: 'diffmap' });
  await call('mount', [{ id, scope: { digest: null }, elements: [{ slot: element.slot, key: element.key, modality: null, about: element.about }] }]);
  assert.ok((await call('readUns', 'diffmap_evals')) instanceof Float32Array, 'mounted, it is read');
  assert.equal(await storedResultKeys(file, TRAJECTORY, reading(['components', 'eigenvalues']), {}), null);
});

// ---------------------------------------------------------------------------
// A run of DPT planned on a page: its diffusion map read from the file or made first, its root placed.

/**
 * A page of the planted groups with their field's codes read, as the
 * legend reads them before a root is chosen (this page has no loader of
 * the obs fields of its own).
 */
async function groupsPage(t, dataset) {
  const page = await openComputePage(t, { dataset });
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true });
  return page;
}

/** DPT's plans on a page, priced (nothing told to the reader) or for a run. */
function dptPlans(page) {
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const dpt = methodOf('dpt');
  return { resolver, plan: (params = {}, { pricing = true } = {}) => resolver.runPlans(dpt, { ...dpt.options.defaults(), ...params }, { pricing }) };
}

/** The root at the earliest cell of `category` of the planted groups, or at one cell. */
const rootOf = (category, cell = null) => ({ field: 'cell_type', category, cell });

/** The planted eigenvalues of a stored diffusion map of the fixture's 8 columns: one part's own 1, then falling. */
const EVALS = Float32Array.from({ length: LATENT.width }, (_, j) => 1 - 0.01 * j);

test('DPT from a stored X_diffmap with its eigenvalues makes no diffusion map; without them it makes one, read where the run makes it', async t => {
  const stored = await groupsPage(t, { graph: true, latent: 'X_diffmap', uns: { diffmap_evals: array(EVALS, { dtype: '<f4' }) } });
  const [own, ...rest] = await dptPlans(stored).plan({ root: rootOf('alpha'), n_dcs: LATENT.width });
  assert.deepEqual(rest, []);
  assert.equal(own.method.id, 'dpt');
  assert.deepEqual(own.inputs.diffmap, {
    slot: 'obsm', key: 'X_diffmap', modality: null, from: { file: DATASET_KEY }, columns: null, keys: { components: 'X_diffmap', evals: 'diffmap_evals' }, resultModality: null, ownRows: false,
  });
  assert.deepEqual(own.shape.result, { roles: ['components', 'evals'], widths: { components: LATENT.width } });
  assert.deepEqual(own.feeds, {});

  const alone = await groupsPage(t, { graph: true, latent: 'X_diffmap' });
  const plans = await dptPlans(alone).plan({ root: rootOf('alpha') });
  assert.deepEqual(plans.map(each => [each.method.id, each.why]), [['diffmap', 'needs'], ['dpt', 'asked']]);
  const [diffmap, made] = plans;
  assert.deepEqual(made.feeds, { diffmap: { method: 0, output: 'components' } });
  assert.deepEqual(made.inputs.diffmap.keys, { components: diffmap.keys.components, evals: diffmap.keys.evals });
  assert.deepEqual(made.shape.result.widths, { components: diffmap.resolved.params.n_comps });
});

test('a root is placed on the run\'s cells: the field\'s stored key, the stored category its label names, a cell named outright as its scope row', async t => {
  const page = await groupsPage(t, { graph: true });
  const { n } = page;
  const { plan } = dptPlans(page);
  const [, earliest] = await plan({ root: rootOf('alpha') });
  assert.deepEqual(earliest.shape.cell, { field: 'cell_type', category: 'alpha', code: 0, row: -1, cells: n / GROUPS.length });
  assert.deepEqual(earliest.recipe.params, { n_dcs: 10, root: rootOf('alpha') });
  assert.equal(earliest.shape.originals, null, 'every cell of the file: a scope row is its original position');
  assert.deepEqual(earliest.inputs.root, { slot: 'obs', key: 'cell_type', modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false });
  // A cell named outright, on the cells of one category: its scope row among them.
  const [, picked] = await plan({ root: rootOf('beta', 5), cells: { field: 'cell_type', categories: ['beta'] } });
  assert.equal(picked.shape.cell.row, 1);
  assert.deepEqual([...picked.shape.originals.subarray(0, 3)], [1, 5, 9]);
  assert.deepEqual(picked.recipe.params.root, rootOf('beta', 5));
  // A category shown renamed is its stored one in the recipe; the legend's label is what is asked.
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  field._originalCategories = [...field.categories];
  field.categories = ['Alpha cells', ...field.categories.slice(1)];
  const [, renamed] = await plan({ root: rootOf('Alpha cells') });
  assert.deepEqual(renamed.recipe.params.root, rootOf('alpha'));
  assert.equal(renamed.id, earliest.id, 'one recipe, one result, whatever the category is shown as');
});

test('a root the dataset or the cells do not hold is refused in the option\'s words, a missing category named for a replay to ask about', async t => {
  const page = await groupsPage(t, { graph: true });
  const { plan } = dptPlans(page);
  const refused = async (params, words, code, missing = null) => {
    await assert.rejects(plan(params), error => {
      assert.ok(error instanceof ActionRefused, String(error));
      assert.match(error.message, words);
      assert.equal(error.code, code);
      if (missing !== null) assert.deepEqual(error.missing, missing);
      return true;
    });
  };
  await refused({ root: rootOf('omega') }, /^Root: There is no category "omega" in "cell_type"/, 'no-such-category', { kind: 'category', name: 'omega', field: 'cell_type' });
  await refused({ root: { field: 'absent', category: 'alpha', cell: null } }, /^Root: There is no obs field "absent"/, 'no-target');
  await refused({ root: rootOf('alpha', 1) }, /^Root: cell 1 is in "beta", not "alpha", in "cell_type"\.$/, 'bad-params');
  await refused({ root: rootOf('alpha'), cells: { field: 'cell_type', categories: ['beta'] } }, /^Root: no cell of "alpha" is among the cells it is computed on\.$/, 'no-cells');
  await refused({ root: rootOf('alpha', 0), cells: { field: 'cell_type', categories: ['beta'] } }, /^Root: the cell is outside the cells it is computed on\.$/, 'no-cells');
  await refused({ root: null }, /^DPT: Root is needed/, 'bad-params');
  await refused({ root: rootOf('alpha'), n_dcs: 16 }, /^The diffusion map holds 15 components, fewer than the 16/, 'bad-params');
  // A cell that is not open, or not among the cells, while its category has some: its earliest cell is offered.
  await refused({ root: rootOf('alpha', page.n + 4) }, /^Root: cell 484 is not open; leave the cell out to start at the earliest cell of "alpha"\.$/, 'no-cells');
  page.state.categoryTransparency = Uint8Array.from({ length: page.n }, (_, cell) => (cell < 8 ? 0 : 1));
  await refused({ root: rootOf('alpha', 0), cells: 'visible' }, /^Root: the cell is outside the cells it is computed on; leave the cell out to start at the earliest cell of "alpha"\.$/, 'no-cells');
});

test('DPT runs: from the earliest cell of a category, on a diffusion map made first and linked, or read from the file; the root is the result\'s, and made again from its recipe', async t => {
  const page = await groupsPage(t, { graph: true });
  const { n } = page;
  const outcome = await page.act('compute.dpt', { root: rootOf('alpha') });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label]) => label.split(',')[0]), ['Computed a diffusion map of 15 components on 480 cells', `Computed DPT from cell ${outcome.root_cell}`]);
  assert.equal(outcome.root_cell % GROUPS.length, 0, 'an alpha cell');
  // The planted groups are apart in the graph: alpha's part alone is reached.
  assert.deepEqual({ reached: outcome.reached, unreached: outcome.unreached }, { reached: n / GROUPS.length, unreached: n - n / GROUPS.length });
  assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'dpt_pseudotime' }, { slot: 'uns', key: 'iroot' }]);
  const pseudotime = (await readElement(page, outcome.result, 'obs', 'dpt_pseudotime')).parts.values;
  for (let cell = 0; cell < n; cell++) assert.equal(Number.isNaN(pseudotime[cell]), cell % GROUPS.length !== 0, `cell ${cell}`);
  assert.equal(pseudotime[outcome.root_cell], 0);
  assert.ok(Math.max(...Array.from(pseudotime).filter(Number.isFinite)) === 1);

  // Made again from its recipe: the root placed by its stored category, on the recipe's cells.
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const plans = await dptPlans(page).resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual(plans.at(-1).shape.cell, { field: 'cell_type', category: 'alpha', code: 0, row: -1, cells: n / GROUPS.length });

  // A diffusion map the file stores is read whole (its rows, and its eigenvalues from uns): no map is made.
  const stored = await groupsPage(t, { graph: true, latent: 'X_diffmap', uns: { diffmap_evals: array(EVALS, { dtype: '<f4' }) } });
  const read = await stored.act('compute.dpt', { root: rootOf('beta', 5), n_dcs: LATENT.width });
  await stored.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(stored.history).map(([label]) => label), ['Computed DPT from cell 5 of beta (cell_type): 120 cells reached']);
  assert.equal(read.root_cell, 5);
  const values = (await readElement(stored, read.result, 'obs', 'dpt_pseudotime')).parts.values;
  assert.equal(values[5], 0);
  assert.ok(Number.isFinite(values[9]) && values[9] > 0);
  // Made again from its recipe: the file's diffusion map is found where its maker writes each element (obsm, uns).
  const kept = indexOf(stored.computed.value()).byId.get(read.result);
  const remade = await dptPlans(stored).resolver.recipePlans({ id: kept.id, recipe: kept.recipe }, () => null);
  assert.deepEqual(remade.at(-1).inputs.diffmap.keys, { components: 'X_diffmap', evals: 'diffmap_evals' });
});

/** A graph of the planted groups of `cell_type`: alpha joined to beta and gamma, gamma to delta; places where `pos`. */
const pagaOfGroups = ({ pos = true, groups = GROUPS.length } = {}) => mapping({
  connectivities: sparse({
    shape: [groups, groups],
    indptr: Int32Array.of(0, 2, 3, 5, 6).subarray(0, groups + 1),
    indices: Int32Array.of(1, 2, 0, 0, 3, 2),
    data: Float32Array.of(0.4, 0.2, 0.4, 0.2, 0.7, 0.7),
  }),
  groups: text('cell_type'),
  ...(pos ? { pos: dense(Float64Array.of(0, 0, 2, 1, -1, 3, 4, 4), [groups, 2]) } : {}),
});

/** UMAP's plans on a page, priced. */
function umapPlans(page) {
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const umap = methodOf('umap');
  return { resolver, plan: (params = {}) => resolver.runPlans(umap, { ...umap.options.defaults(), ...params }, { pricing: true }) };
}

test('a UMAP reads a PAGA only for a PAGA start: the record read whole when it is planned, its size the kernel\'s and its groups\' field the run\'s', async t => {
  const page = await groupsPage(t, { graph: true, uns: { paga: pagaOfGroups() } });
  const { plan } = umapPlans(page);
  // Started from the principal components, the PAGA input reads nothing, and the recipe says so.
  const [usual] = await plan();
  assert.deepEqual(usual.inputs.paga, { slot: 'uns', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, keys: {}, ownRows: false });
  assert.equal(usual.shape.result, undefined);
  assert.deepEqual(usual.recipe.inputs.find(input => input.role === 'paga'), { role: 'paga', slot: 'uns', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, keys: {} });
  // The Computed details say it in words, as they say a labeling read of no field.
  assert.deepEqual(recipeRows(usual.recipe).find(row => row.name === 'PAGA'), { name: 'PAGA', value: 'none' });
  // Started from PAGA: the file's own, read whole.
  const [started] = await plan({ init_pos: 'paga' });
  assert.deepEqual(started.inputs.paga.keys, { paga: 'paga' });
  assert.deepEqual(started.inputs.paga.abstraction, { paga: 'cell_type' });
  assert.deepEqual(started.shape.result.abstractions, { paga: { groups: 4, edges: 3, dimensions: 2 } });
  const [unplaced] = await umapPlans(await groupsPage(t, { graph: true, uns: { paga: pagaOfGroups({ pos: false }) } })).plan({ init_pos: 'paga', n_components: 3 });
  assert.deepEqual(unplaced.shape.result.abstractions, { paga: { groups: 4, edges: 3, dimensions: null } });

  const refused = async (dataset, words, code) => {
    await assert.rejects(umapPlans(await groupsPage(t, dataset)).plan({ init_pos: 'paga' }), error => {
      assert.ok(error instanceof ActionRefused, String(error));
      assert.match(error.message, words);
      assert.equal(error.code, code);
      return true;
    });
  };
  // None is never made first: which groups it is by is the person's choice.
  await refused({ graph: true }, /^UMAP reads PAGA, and none was computed on this dataset\.$/, 'no-input');
  // A stored one whose groups are no longer its column's is no PAGA a start can read (`storedElementFits`).
  await refused({ graph: true, uns: { paga: pagaOfGroups({ groups: 3 }) } }, /^UMAP reads PAGA, and none was computed on this dataset\.$/, 'no-input');
});

test('a UMAP started from a stored PAGA runs, each cell near its group, and is planned again from its recipe', async t => {
  const page = await groupsPage(t, { graph: true, uns: { paga: pagaOfGroups() } });
  const outcome = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label]) => label.split(',')[0]), ['Computed UMAP in 2D from PAGA: X_umap']);
  assert.deepEqual({ groups: outcome.start_groups, ungrouped: outcome.start_ungrouped, laid: outcome.start_laid_out }, { groups: 4, ungrouped: 0, laid: false });
  const layout = (await readElement(page, outcome.result, 'obsm', 'X_umap')).parts.values;
  assert.ok(layout.every(Number.isFinite));
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const [again] = await umapPlans(page).resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual(again.shape.result.abstractions, { paga: { groups: 4, edges: 3, dimensions: 2 } });
  assert.deepEqual(again.inputs.paga.abstraction, { paga: 'cell_type' });
});

// ---------------------------------------------------------------------------
// A MuData whose modality holds the result: what scanpy run on the modality writes (`sc.tl.diffmap(mdata['hto'])`,
// `sc.tl.paga(mdata['hto'], groups='cell_type')`), found in the modality and read of it.

/** The planted rows of `n` cells as a dense array of the fixture's latent width: a stored diffusion map. */
const storedComponents = n => dense(Float32Array.from({ length: n * LATENT.width }, (_, at) => Math.sin(at)), [n, LATENT.width]);

test('a set a modality stores is found in the modality\'s groups, named as the page names it, after the dataset\'s own', async t => {
  const evals = array(EVALS, { dtype: '<f4' });
  const read = async (dataset, input) => storedResultKeys((await openSource(t, plantedDataset(dataset), ['adt', 'hto'])).file, TRAJECTORY, input, {});
  const modality = { adt: 40, modalityGroups: true, modalityElements: { obsm: { X_diffmap: storedComponents(480) }, uns: { diffmap_evals: evals, paga: pagaOfGroups() } } };
  assert.deepEqual(await read(modality, reading(['components', 'eigenvalues'])), {
    keys: { components: { slot: 'obsm', key: 'hto:X_diffmap', modality: null }, eigenvalues: { slot: 'uns', key: 'diffmap_evals', modality: 'hto' } }, modality: 'hto',
  });
  assert.deepEqual(await read(modality, reading(['abstraction'])), { keys: { abstraction: { slot: 'uns', key: 'paga', modality: 'hto' } }, modality: 'hto' });
  // The dataset's own first; a set in part in a modality (no eigenvalues there) is none.
  assert.deepEqual((await read({ ...modality, uns: { paga: pagaOfGroups() } }, reading(['abstraction'])))?.modality, null);
  assert.equal(await read({ adt: 40, modalityElements: { obsm: { X_diffmap: storedComponents(480) } }, uns: { diffmap_evals: evals } }, reading(['components', 'eigenvalues'])), null);
  // A graph of groups by a column the modality does not have is none.
  assert.equal(await read({ adt: 40, modalityElements: { uns: { paga: pagaOfGroups() } } }, reading(['abstraction'])), null);
});

test('DPT from a diffusion map a modality stores reads it of the modality and is the modality\'s, made again alike from its recipe', async t => {
  const page = await groupsPage(t, { graph: true, adt: 40, modalityElements: { obsm: { X_diffmap: storedComponents(480) }, uns: { diffmap_evals: array(EVALS, { dtype: '<f4' }) } } });
  const [own, ...rest] = await dptPlans(page).plan({ root: rootOf('alpha'), n_dcs: LATENT.width });
  assert.deepEqual(rest, [], 'no diffusion map is made');
  assert.equal(own.modality, 'hto');
  assert.deepEqual(own.inputs.diffmap, {
    slot: 'obsm', key: 'hto:X_diffmap', modality: null, from: { file: DATASET_KEY }, columns: null,
    keys: { components: 'hto:X_diffmap', evals: 'diffmap_evals' }, resultModality: 'hto', ownRows: false,
  });
  const outcome = await page.act('compute.dpt', { root: rootOf('alpha'), n_dcs: LATENT.width });
  await page.compute.queue.whenIdle();
  assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'dpt_pseudotime', modality: 'hto' }, { slot: 'uns', key: 'iroot', modality: 'hto' }]);
  const values = (await readElement(page, outcome.result, 'obs', 'dpt_pseudotime', 'hto')).parts.values;
  assert.equal(values[outcome.root_cell], 0);
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const [again] = await dptPlans(page).resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual([again.modality, again.inputs.diffmap.resultModality], ['hto', 'hto']);
});

test('a UMAP started from a PAGA a modality stores reads it of the modality, by the modality\'s column, and is the modality\'s', async t => {
  const page = await groupsPage(t, { graph: true, adt: 40, modalityGroups: true, modalityElements: { uns: { paga: pagaOfGroups() } } });
  const [started] = await umapPlans(page).plan({ init_pos: 'paga' });
  assert.equal(started.modality, 'hto');
  assert.deepEqual([started.inputs.paga.key, started.inputs.paga.modality, started.inputs.paga.resultModality], ['paga', 'hto', 'hto']);
  assert.deepEqual(started.inputs.paga.abstraction, { paga: 'hto:cell_type' });
  assert.deepEqual(started.shape.result.abstractions, { paga: { groups: 4, edges: 3, dimensions: 2 } });
  const outcome = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  await page.compute.queue.whenIdle();
  assert.deepEqual({ groups: outcome.start_groups, ungrouped: outcome.start_ungrouped }, { groups: 4, ungrouped: 0 });
  assert.deepEqual(outcome.arrays.map(array => [array.key, array.modality]), [['X_umap', 'hto'], ['umap', 'hto']]);
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const [again] = await umapPlans(page).resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual([again.modality, again.inputs.paga.abstraction], ['hto', { paga: 'hto:cell_type' }]);
});

test('Palantir from diffusion maps a modality stores is the modality\'s, and gene trends along its pseudotime follow its fates by the names the page gives them', async t => {
  const n = 480;
  // One line through every cell, the groups along it: every cell reachable from the first.
  const line = width => dense(Float32Array.from({ length: n * width }, (_, at) => (at % width === 0 ? 1 : at % width === 1 ? Math.floor(at / width) / n : 0.01 * Math.sin(at))), [n, width]);
  const page = await groupsPage(t, {
    adt: 40, genes: ['g0', 'g1', 'g2'], X: dense(Float32Array.from({ length: n * 3 }, (_, at) => (at * 7) % 5), [n, 3]),
    modalityElements: { obsm: { DM_EigenVectors: line(3), DM_EigenVectors_multiscaled: line(3) }, uns: { DM_EigenValues: array(Float32Array.of(1, 0.9, 0.8), { dtype: '<f4' }) } },
  });
  const palantir = await page.act('compute.palantir', { root: rootOf('alpha', 0), terminal_states: { field: 'cell_type', categories: ['beta', 'gamma'] }, num_waypoints: 40, knn: 10 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(palantir.arrays.map(array => [array.slot, array.key, array.modality]), [
    ['obs', 'palantir_pseudotime', 'hto'], ['obs', 'palantir_entropy', 'hto'], ['obsm', 'palantir_fate_probabilities', 'hto'], ['uns', 'palantir_waypoints', 'hto'],
  ]);
  loadFieldsOf(t, page);
  const trends = methodOf('gene-trends');
  const [plan] = await dptPlans(page).resolver.runPlans(trends, { ...trends.options.defaults(), pseudotime: 'hto:palantir_pseudotime', use_mask: false }, { pricing: true });
  assert.deepEqual(plan.shape.pseudotime, { key: 'hto:palantir_pseudotime', lineages: ['beta', 'gamma'], weights: 'hto:palantir_fate_probabilities' });
});

test('a UMAP of a modality\'s graph starts from the latent space the modality\'s neighbors record names, the modality\'s own', async t => {
  const page = await groupsPage(t, { graph: true, adt: 40, modalityGraph: true, modalityElements: { obsm: { [LATENT.key]: dense(plantedLatent(), [480, LATENT.width]) } } });
  const [plan] = await umapPlans(page).plan({ graph: 'hto:connectivities' });
  assert.deepEqual([plan.inputs.graph.key, plan.inputs.rep.key], ['hto:connectivities', `hto:${LATENT.key}`]);
});

test('a diffusion map of a modality\'s graph, and DPT from it, are the dataset\'s: they read the graph as the page names it', async t => {
  const page = await groupsPage(t, { graph: true, adt: 40, modalityGraph: true });
  const diffmap = await page.act('compute.diffmap', { graph: 'hto:connectivities' });
  const dpt = await page.act('compute.dpt', { root: rootOf('alpha') });
  await page.compute.queue.whenIdle();
  assert.deepEqual([...diffmap.arrays, ...dpt.arrays].map(array => array.modality ?? null), [null, null, null, null]);
  // The planted groups are apart in the graph: alpha's part alone is reached, as on the graph stored at the root.
  assert.equal(dpt.reached, page.n / GROUPS.length);
});
