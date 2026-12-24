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
 *   dataset's;
 * - a layout of a stored graph starts from the latent space its record
 *   names (scanpy's `X_pca` where it names none), and of a graph stored
 *   with no record from the mapped one, else the best by its name, of the
 *   graph's own modality: never from an `X_pca` of two columns a file
 *   keeps as a picture;
 * - a labeling chosen as its explicit none (`false`) reads no field and
 *   makes none where Automatic would read one: the recipe of no labeling.
 *
 * Without it a run would make a diffusion map, a PAGA or fates the file
 * already holds, read a stored element as one it is not, or group the cells
 * by a field a person said there is none of.
 *
 * And a field of the person's own as an input, whatever option names it: what
 * its recipe names it by, how it is found again and what refuses it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { askedNow, storedRefusalWords, storedResultKeys } from '../assets/js/app/compute/candidates.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { PRICED_ONCE_OPEN, createResolver } from '../assets/js/app/compute/resolve.js';
import { chainOf, chainSplit, priceOfPlans } from '../assets/js/app/compute/price.js';
import { stepsPlanned } from '../assets/js/numerics/engine/chain.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { defineExample } from './helpers/define-example.mjs';
import { array, categorical, dataFrame, dense, mapping, minimalAnnData, sparse, strings } from './helpers/anndata-store.mjs';
import { EXAMPLE_CORRECTION_SPEC, EXAMPLE_REFERENCE_SPEC, EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';
import { DATASET_KEY, GROUPS, LATENT, keptIds, loadFieldsOf, openComputePage, openReferenceLease, ownCopyOf, plantedDataset, plantedLatent, readElement, removeValues, stepsOf } from './helpers/compute-page.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { PASS_GENES, plantedCounts } from './helpers/compute-counts.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { lineDataset, plantedLine } from './helpers/velocity-line.mjs';
import './helpers/anndata-reader-in-process.mjs';

/**
 * A method that writes an element of every new kind of a trajectory, each
 * in its own group under scanpy's and Palantir's keys: the planted maker of
 * the result a reading method's input names.
 */
const TRAJECTORY = defineExample({
  ...EXAMPLE_SPEC,
  id: 'planted-trajectory',
  title: 'planted trajectory',
  writes: 'obsm X_diffmap, uns diffmap_evals, obs dpt_pseudotime, uns iroot, uns paga, obsm palantir_fate_probabilities, varm gene_trends, uns palantir_waypoints',
  outputs: [
    { role: 'components', structure: 'obsm.components', final: false },
    { role: 'eigenvalues', structure: 'uns.eigenvalues', final: false },
    { role: 'pseudotime', structure: 'obs.numbers', final: true },
    { role: 'root', structure: 'uns.cell', final: true },
    { role: 'abstraction', structure: 'uns.abstraction', by: 'groups', final: true },
    { role: 'fates', structure: 'obsm.table', groups: 'names', final: true },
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

test('a set stored in part is none, one of another shape is none and says why; one at a later number is found past either', async t => {
  const diffmap = reading(['components', 'eigenvalues']);
  // A diffusion map without its eigenvalues: the run makes its own.
  const { file: alone } = await openFile(t, planted({ obsm: { X_diffmap: rows(3) } }));
  assert.equal(await storedResultKeys(alone, TRAJECTORY, diffmap, {}), null);
  // One component where the second on is read; a graph of groups whose column has other categories: no set, with the
  // first element that is not its structure's shape and why.
  const { file: flat } = await openFile(t, planted({ obsm: { X_diffmap: rows(1) }, uns: { diffmap_evals: array(Float32Array.of(1), { dtype: '<f4' }) } }));
  const narrow = await storedResultKeys(flat, TRAJECTORY, diffmap, {});
  assert.deepEqual({ ...narrow, refused: { ...narrow.refused, why: undefined } }, { keys: null, modality: null, refused: { ref: at('obsm', 'X_diffmap'), why: undefined } });
  assert.match(narrow.refused.why, /1 column; it needs 2 at least/);
  const { file: misaligned } = await openFile(t, planted({ uns: { paga: groupGraph(1) } }));
  const unaligned = await storedResultKeys(misaligned, TRAJECTORY, reading(['abstraction']), {});
  assert.deepEqual([unaligned.keys, unaligned.refused.ref], [null, at('uns', 'paga')]);
  assert.ok(unaligned.refused.why.length > 0 && storedRefusalWords(unaligned.refused).includes("uns['paga']"), 'the element refused, and why');
  // A set that fits after one that does not is the set.
  const { file: later } = await openFile(t, planted(merged({ obsm: { X_diffmap: rows(1) }, uns: { diffmap_evals: array(Float32Array.of(1), { dtype: '<f4' }) } }, everyElement('_2'))));
  assert.deepEqual(await storedResultKeys(later, TRAJECTORY, diffmap, {}), { keys: { components: at('obsm', 'X_diffmap_2'), eigenvalues: at('uns', 'diffmap_evals_2') }, modality: null });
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
  const code = resultCode('diffmap');
  const claim = await call('computedClaim', id, code);
  const element = await call('computedPut', claim.write, { slot: 'uns', key: 'diffmap_evals', modality: null, role: 'intermediate', value: { $array: Float32Array.of(1, 0.9, 0.8), shape: [3] } });
  await call('computedFinish', claim.write, { recipe: { method: 'diffmap', params: {}, inputs: [], scope: { cells: null, n: CELLS }, seed: 0, keys: {} }, method: 'diffmap' });
  await call('mount', [{ id, code, scope: { digest: null }, elements: [{ slot: element.slot, key: element.key, modality: null, about: element.about }] }]);
  assert.ok((await call('readUns', 'diffmap_evals')) instanceof Float32Array, 'mounted, it is read');
  assert.equal(await storedResultKeys(file, TRAJECTORY, reading(['components', 'eigenvalues']), {}), null);
});

test('a result is presented in the place of an element a copy recorded of a result, and never of one the file holds of its own', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const recipe = { method: 'diffmap', params: {}, inputs: [], scope: { cells: null, n: CELLS }, seed: 0, keys: {} };
  // A copy wrote X_diffmap of a result and recorded it in uns['cellucid']['computed'] (no in-place marks: a new file);
  // obs['groups'] is the file's own.
  const code = resultCode('diffmap');
  const copied = { id: 'a'.repeat(64), code, method: 'diffmap', recipe, keys: ['obsm/X_diffmap'] };
  const { call } = await openFile(t, planted({ obsm: { X_diffmap: rows(3) }, uns: { cellucid: mapping({ computed: text(JSON.stringify([copied])) }) } }));
  const keep = async (id, spec) => {
    const claim = await call('computedClaim', id, code);
    const element = await call('computedPut', claim.write, { modality: null, role: 'final', ...spec });
    await call('computedFinish', claim.write, { recipe, method: 'diffmap' });
    return { id, code, scope: { digest: null }, elements: [{ slot: element.slot, key: element.key, modality: null, about: element.about }] };
  };
  // The result made again in the session (other values) is shown under the key, in the copy's element's place.
  const again = await keep('b'.repeat(64), { slot: 'obsm', key: 'X_diffmap', array: { values: Float32Array.from({ length: CELLS * 3 }, (_, i) => -i - 1), shape: [CELLS, 3] } });
  const mounted = await call('mount', [again]);
  assert.deepEqual([mounted.added, mounted.replaced], [[], [{ slot: 'obsm', key: 'X_diffmap', modality: null }]]);
  assert.deepEqual(Array.from(await call('readObsmColumns', 'X_diffmap', [0])), [-1, -4, -7, -10, -13, -16]);
  const back = await call('mount', []);
  assert.deepEqual(back.replaced, [{ slot: 'obsm', key: 'X_diffmap', modality: null }], 'let go, the copy\'s element is under the key again');
  assert.deepEqual(Array.from(await call('readObsmColumns', 'X_diffmap', [0])), [0, 0.3, 0.6, 0.9, 1.2, 1.5].map(Math.fround));
  // The file's own column is never presented over.
  const own = await keep('c'.repeat(64), { slot: 'obs', key: 'groups', column: { kind: 'categorical', codes: Int8Array.of(1, 1, 1, 0, 0, 0), categories: ['a', 'b'], ordered: false } });
  await assert.rejects(call('mount', [own]), error => error.code === 'stored-key');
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
  Object.assign(field, { categories: [...GROUPS], codes: Uint8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true });
  return page;
}

test('a labeling chosen as its explicit none reads no field and makes none where Automatic reads one: the recipe of no labeling', async t => {
  const page = await groupsPage(t, {});
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const density = methodOf('embedding-density');
  // The density by groups, its groups left to Automatic read a clustering (here cell_type), with an explicit none; its
  // kernel records the field the plan read, none for the explicit none, as a kernel records an Automatic choice.
  const options = defineOptions({
    id: density.options.id,
    groups: density.options.groups.map(({ id, title, flat }) => ({ id, title, ...(flat ? { flat } : {}) })),
    options: density.options.entries.map(entry => (entry.key === 'groupby'
      ? { ...entry, automatic: 'cluster', explicitNone: { label: 'One group', means: 'every cell together' } }
      : entry)),
  });
  const kernel = { ...density.kernel, resolve: (params, shape) => density.kernel.resolve({ ...params, groupby: shape.labelings.groups?.key ?? null }, shape) };
  const grouping = { ...density, options, kernel };
  const plan = async (method, params) => resolver.runPlans(method, { ...method.options.defaults(), ...params }, { pricing: true });
  const [automatic] = await plan(grouping, {});
  assert.equal(automatic.inputs.groups.key, 'cell_type');
  assert.equal(automatic.shape.labelings.groups.key, 'cell_type');
  const plans = await plan(grouping, { groupby: false });
  assert.deepEqual(plans.map(each => each.method.id), ['embedding-density'], 'nothing is made for it');
  const [none] = plans;
  assert.equal(none.inputs.groups.key, null);
  assert.equal(none.shape.labelings.groups, null);
  const [ungrouped] = await plan(density, {});
  assert.equal(none.id, ungrouped.id, 'one result: the recipe of no labeling');
  assert.deepEqual(await priceOfPlans([none]), await priceOfPlans([ungrouped]));
  // True is no labeling's value.
  await assert.rejects(plan(grouping, { groupby: true }), { code: 'method-option-value' });
  // One that must be said is named by its parameter, with the value that says none.
  await assert.rejects(plan(methodOf('scrublet'), {}), error => error.code === 'method-option-value' && /\bbatch_key\b.*\bfalse\b/.test(error.message));
});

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
  // A cell named by its obs name is the cell at its position: one recipe, one result, however the cell was named.
  const [, byName] = await plan({ root: rootOf('beta', 'cell-5'), cells: { field: 'cell_type', categories: ['beta'] } });
  assert.equal(byName.shape.cell.row, 1);
  assert.deepEqual(byName.recipe.params.root, rootOf('beta', 5));
  assert.equal(byName.id, picked.id);
  // Run so, it is that result, and its step says the name it was asked by.
  const asked = { root: rootOf('beta', 'cell-5'), cells: { field: 'cell_type', categories: ['beta'] } };
  const { outcome, step } = await page.dispatcher.dispatch('compute.dpt', asked);
  await page.compute.queue.whenIdle();
  assert.equal(outcome.result, picked.id);
  assert.match(step.sentence, /^Computed DPT from cell cell-5 of beta \(cell_type\)/);
});

test('two categories compared are recorded each as what it is, by their stored names: exchanging them is another result', async t => {
  const page = await groupsPage(t, { graph: true });
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = methodOf('condition-enrichment');
  const planned = async condition => (await resolver.runPlans(method, { ...method.options.defaults(), condition, sample_key: false }, { pricing: true })).at(-1);
  const compared = (reference, test) => ({ field: 'cell_type', reference, test });
  // The reference is listed after the test in the field, and stays the reference.
  const later = await planned(compared('beta', 'alpha'));
  assert.deepEqual([later.recipe.params.condition, later.shape.categories.codes], [compared('beta', 'alpha'), [1, 0]]);
  const other = await planned(compared('alpha', 'beta'));
  assert.deepEqual([other.recipe.params.condition, other.shape.categories.codes], [compared('alpha', 'beta'), [0, 1]]);
  assert.notEqual(other.id, later.id);
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  field._originalCategories = [...field.categories];
  field.categories = ['Alpha cells', ...field.categories.slice(1)];
  const renamed = await planned(compared('beta', 'Alpha cells'));
  assert.deepEqual([renamed.recipe.params.condition, renamed.id], [compared('beta', 'alpha'), later.id]);
  await assert.rejects(planned(compared('beta', 'omega')), { code: 'no-such-category' });
});

test('a category is named by its text and compared by what its column holds: a number, a decimal one, yes or no; the lines say it so, and Run again takes what they say', async t => {
  const n = 480;
  const ofFour = (categories, dtype) => categorical(Int8Array.from({ length: n }, (_, cell) => cell % 4 % categories.length), array(categories, { dtype }));
  const page = await openComputePage(t, { dataset: {
    n, graph: true,
    obs: {
      batch: ofFour([1n, 2n, 10n, 11n], '<i8'), dose: ofFour([0.5, 1, 2.5, 3], '<f8'), late: ofFour([false, true], '|b1'), yes: array(Array.from({ length: n }, (_, cell) => cell % 4 < 2), { dtype: '|b1' }),
    },
  } });
  loadFieldsOf(t, page);
  /** The lines of a run of `type`, once it is asked again as the page asks it: what it answers is the same result. */
  const linesOf = async (type, params) => {
    await page.act(type, params);
    await page.compute.queue.whenIdle();
    const result = page.computed.value().results.at(-1);
    await page.act(type, { ...askedNow(page.state, result), if_exists: 'replace' });
    await page.compute.queue.whenIdle();
    assert.equal(page.computed.value().results.at(-1).id, result.id, `${type} ${JSON.stringify(params)}`);
    const [{ slot, key }] = result.elements;
    return (await page.act('compute.result', { result: `${slot}/${key}` })).reference_line;
  };
  for (const [field, categories, held] of [['batch', ['1', '10'], '[1,10]'], ['dose', ['0.5', '1'], '[0.5,1]'], ['late', ['true'], '[True]'], ['yes', ['false'], '[False]'], ['cell_type', ['alpha'], '["alpha"]']]) {
    assert.ok((await linesOf('compute.leiden', { cells: { field, categories }, key_added: `within_${field}` })).includes(`adata.obs["${field}"].isin(${held})`), field);
  }
  assert.ok((await linesOf('compute.dpt', { root: { field: 'batch', category: '10' } })).includes('adata.obs["batch"] == 10)'));
  assert.ok((await linesOf('compute.edistance', { control: { field: 'batch', categories: ['1', '2'] } })).includes('.where(~adata.obs["batch"].isin([1,2]), \'control\')'));
  assert.ok((await linesOf('compute.arrange-sections', { basis: 'X_umap_2d', section_key: 'batch', section_order: { field: 'batch', categories: ['10'] } })).includes('first = [10]\n'));
  // scanpy restricts by categories of text alone: a column of text beside it.
  const within = await linesOf('compute.leiden', { restrict_to: { field: 'batch', categories: ['10', '1'] } });
  assert.match(within, /get_indexer\(\[10,1\]\)[^]*rename_categories\(str\)[^]*restrict_to=\("batch_text", named\)/);

  // A category called otherwise since is asked by its new name, and is in the file what it was.
  const field = page.state.obsData.fields.find(each => each.key === 'batch');
  field._originalCategories = [...field.categories];
  field.categories = ['First', ...field.categories.slice(1)];
  const [first] = page.computed.value().results;
  assert.deepEqual(askedNow(page.state, first).cells.categories, ['First', '10']);
  assert.ok((await page.act('compute.result', { result: 'obs/within_batch' })).reference_line.includes('adata.obs["batch"].isin([1,10])'));
  assert.ok((await linesOf('compute.leiden', { cells: { field: 'batch', categories: ['First', '2'] } })).includes('adata.obs["batch"].isin([1,2])'));
});

test('a run asked by a category of a column of numbers, or of yes and no, holds it in its recipe as the column does, and names what it writes by the text', async t => {
  /** A page of `dataset` with such columns, and `ran`: what a run on it wrote, after the same is asked again from its recipe. */
  const pageOf = async ({ n, ...dataset }) => {
    const page = await openComputePage(t, { dataset: { n, ...dataset, obs: {
      batch: categorical(Int8Array.from({ length: n }, (_, cell) => cell % 4), array([1n, 2n, 10n, 11n], { dtype: '<i8' })),
      late: categorical(Int8Array.from({ length: n }, (_, cell) => cell % 2), array([false, true], { dtype: '|b1' })),
    } } });
    loadFieldsOf(t, page);
    const ran = async (type, params) => {
      const outcome = await page.act(type, params);
      const result = page.computed.value().results.at(-1);
      await page.act(type, { ...askedNow(page.state, result), if_exists: 'replace' });
      assert.equal(page.computed.value().results.at(-1).id, result.id, `${type}: asked again`);
      const [{ slot, key }] = result.elements;
      const { reference_line: lines } = await page.act('compute.result', { result: `${slot}/${key}` });
      return { outcome, lines, asked: result.recipe.params, of: at => result.elements.find(element => element.key === at).about };
    };
    return { page, ran };
  };

  const { ran } = await pageOf({ n: 480, graph: true, X: plantedCounts(480, 'csr').X, genes: [...PASS_GENES] });
  // The control's cells keep its name, which is text in a labeling whatever the column holds.
  for (const [field, name, held] of [['batch', '10', 10], ['late', 'false', false]]) {
    const { asked, of } = await ran('compute.mixscape', { control: { field, categories: [name] }, split_by: false });
    assert.deepEqual(asked.control, { field, categories: [held] });
    assert.ok(of('mixscape_class_global').categories.includes(name), `${field}: ${of('mixscape_class_global').categories}`);
  }
  // The categories read as no label are none of the labels carried over.
  const spread = await ran('compute.label-propagation', { labels: 'batch', unlabeled: { field: 'batch', categories: ['2'] } });
  assert.deepEqual([spread.asked.unlabeled.categories, spread.of('batch_propagated').categories], [[2], ['1', '10', '11']]);
  // A fate called what its category is called is not named otherwise.
  const ordered = await ran('compute.palantir', { root: { field: 'cell_type', category: 'alpha', cell: null }, num_waypoints: 40, knn: 10, terminal_states: { field: 'batch', categories: ['10', '2'] } });
  assert.deepEqual([ordered.asked.terminal_states.categories, ordered.of('palantir_fate_probabilities').columns, ordered.outcome.renamed_fates], [[10, 2], ['10', '2'], 0]);

  const line = await pageOf(lineDataset(plantedLine()));
  const fates = await line.ran('compute.velocity-fates', { terminal_states: { field: 'batch', categories: ['1', '10'] }, n_cells: 10 });
  assert.deepEqual([fates.asked.terminal_states.categories, fates.of('velocity_fate_probabilities').columns, fates.outcome.renamed_fates], [[1, 10], ['1', '10'], 0]);
  assert.match(fates.lines, /for end in \[1,10\]:/);
  const positions = { name: 'planted positions', genes: Array.from({ length: 40 }, (_, gene) => ({ gene: `g${gene}`, chromosome: gene < 20 ? '1' : '2', start: 1 + 1000 * gene, end: 500 + 1000 * gene })) };
  const copies = { reference: { field: 'batch', categories: ['2', '10'] }, groupby: 'batch', positions, window_size: 5, step: 1, n_comps: null, values: 'stored' };
  const measured = await line.ran('compute.copy-number', copies);
  assert.deepEqual(measured.asked.reference.categories, [2, 10]);
  assert.match(measured.lines, /reference_key="batch", reference_cat=\[2,10\]/);

  // A category called otherwise on the page is in the recipe what the file calls it, of a column of text too.
  assert.deepEqual((await line.ran('compute.velocity-fates', { terminal_states: { field: 'cell_type', categories: ['alpha', 'gamma'] }, n_cells: 10, key_added: 'text' })).asked.terminal_states.categories, ['alpha', 'gamma']);
  for (const [type, option, params] of [['compute.velocity-fates', 'terminal_states', { n_cells: 10 }], ['compute.copy-number', 'reference', copies]]) {
    const field = line.page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
    Object.assign(field, { _originalCategories: ['alpha', ...field.categories.slice(1)], categories: ['First', ...field.categories.slice(1)] });
    const { asked } = await line.ran(type, { ...params, [option]: { field: 'cell_type', categories: ['First', 'gamma'] }, key_added: 'renamed' });
    assert.deepEqual(asked[option].categories, ['alpha', 'gamma'], type);
  }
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
  // A name no open cell has: the nearest the open cells have, the same but for case first, then those that hold it or that it holds, in the cells' order.
  await refused({ root: rootOf('alpha', 'CELL-47') }, /^Root: no open cell is named "CELL-47"; the nearest names are "cell-47", "cell-4", "cell-470", "cell-471" and "cell-472"\.$/, 'no-such-cell', { kind: 'cell', name: 'CELL-47', field: 'cell_type' });
  // A named cell is held to its category as a position is.
  await refused({ root: rootOf('alpha', 'cell-1') }, /^Root: cell 1 is in "beta", not "alpha", in "cell_type"\.$/, 'cell-other-category');
  await refused({ root: { field: 'absent', category: 'alpha', cell: null } }, /^Root: There is no obs field "absent"/, 'no-such-labeling');
  await refused({ root: rootOf('alpha', 1) }, /^Root: cell 1 is in "beta", not "alpha", in "cell_type"\.$/, 'cell-other-category');
  await refused({ root: rootOf('alpha'), cells: { field: 'cell_type', categories: ['beta'] } }, /^Root: no cell of "alpha" is among the cells it is computed on\.$/, 'category-no-cells');
  await refused({ root: rootOf('alpha', 0), cells: { field: 'cell_type', categories: ['beta'] } }, /^Root: the cell is outside the cells it is computed on\.$/, 'cell-outside-scope');
  // What a call left out is named as it is written there.
  await refused({ root: null }, /^DPT: Root is needed.*\broot\b/, 'method-option-value');
  await refused({ root: rootOf('alpha'), n_dcs: 16 }, /^The diffusion map holds 15 components, fewer than the 16/, 'kernel-refused');
  // A column the page calls otherwise is refused by the name a person reads, the ones offered in its place too; what a
  // replay asks about keeps the name it was given.
  const place = page.state.obsData.fields.findIndex(field => field.key === 'cell_type');
  page.state.renameField('obs', place, 'Cell types');
  await refused({ root: rootOf('alpha', 1) }, /^Root: cell 1 is in "beta", not "alpha", in "Cell types"\.$/, 'cell-other-category');
  await refused({ root: { field: 'absent', category: 'alpha', cell: null } }, /^Root: There is no obs field "absent" in this dataset; its categorical fields are "Cell types"/, 'no-such-labeling', { kind: 'field', name: 'absent', field: null });
  page.state.renameField('obs', place, 'cell_type');
  // A cell that is not open, or not among the cells, while its category has some: its earliest cell is offered.
  await refused({ root: rootOf('alpha', page.n + 4) }, /^Root: cell 484 is not open; leave the cell out to start at the earliest cell of "alpha"\.$/, 'compute-cell-not-open');
  page.state.categoryTransparency = Uint8Array.from({ length: page.n }, (_, cell) => (cell < 8 ? 0 : 1));
  await refused({ root: rootOf('alpha', 0), cells: 'visible' }, /^Root: the cell is outside the cells it is computed on; leave the cell out to start at the earliest cell of "alpha"\.$/, 'cell-outside-scope');
});

test('a method that reads a reference plans its inputs of it on the lease\'s reader and cells, named in its recipe by the reference\'s identity, and is planned whole only once the reference is open', async t => {
  const page = await groupsPage(t, {});
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = defineExample(EXAMPLE_REFERENCE_SPEC);
  const params = { ...method.options.defaults(), reference: 'Planted reference', reference_labels: ['cell_type'] };
  // Before its reference is open (what a run needs first): its method alone; a price waits for the reference.
  const [partial] = await resolver.runPlans(method, params);
  assert.equal(partial.partial, true);
  await assert.rejects(resolver.runPlans(method, params, { pricing: true }), error => error.code === PRICED_ONCE_OPEN);
  const lease = await openReferenceLease(t, { dataset: { n: 120 } });
  const [plan] = await resolver.runPlans(method, params, { pricing: true, reference: lease });
  const reference = `${lease.digest}|cells:all|modality:auto`;
  assert.deepEqual(plan.inputs.matrix.from, { file: DATASET_KEY });
  assert.equal(plan.inputs.matrix.source, undefined, 'an input of the dataset open says no source');
  for (const role of ['reference_matrix', 'labels.0']) {
    assert.equal(plan.inputs[role].source, 'reference');
    assert.deepEqual(plan.inputs[role].from, { file: reference }, 'the recipe names the reference by its identity and the cells it opened');
  }
  assert.equal(plan.inputs['labels.0'].key, 'cell_type');
  assert.equal(plan.sources.reference.adapter, lease.adapter);
  assert.equal(plan.sources.reference.scope.n, 120);
  assert.equal(plan.scope.n, page.n, 'the run itself is on the cells of the dataset open');
  assert.deepEqual(plan.inner, [], 'the reference holds what it reads: nothing is made there first');
  // A labeling the reference does not hold is refused as one of the dataset open is.
  await assert.rejects(resolver.runPlans(method, { ...params, reference_labels: ['absent'] }, { pricing: true, reference: lease }), { code: 'no-such-labeling' });
});

test('a share of the reference is never priced above a larger share, and every price of it reads its own reader', async t => {
  const page = await groupsPage(t, {});
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = defineExample(EXAMPLE_REFERENCE_SPEC);
  const prices = [];
  // Every share up to all but one cell, then every cell: a share is read at its rows among the others, every cell is not.
  for (const cells of [0.25, 0.5, 399 / 400, null]) {
    const lease = await openReferenceLease(t, { dataset: { n: 400 }, cells });
    const params = { ...method.options.defaults(), reference: 'Planted reference', reference_labels: ['cell_type'], reference_cells: cells };
    const plans = await resolver.runPlans(method, params, { pricing: true, reference: lease });
    assert.equal(plans.at(-1).sources.reference.scope.n, cells === null ? 400 : 400 * cells);
    prices.push(await priceOfPlans(plans));
  }
  for (let at = 1; at < prices.length; at++) {
    for (const part of ['ms', 'peakBytes', 'downloadBytes']) {
      assert.ok(prices[at - 1][part] <= prices[at][part], `${part}: ${prices.map(price => price[part]).join(' ≤ ')}`);
    }
  }
  assert.ok(prices[0].ms < prices.at(-1).ms, 'a quarter of the reference reads less of it than every cell');
});

test('DPT runs: from the earliest cell of a category, on a diffusion map made first and linked, or read from the file; the root is the result\'s, and made again from its recipe', async t => {
  const page = await groupsPage(t, { graph: true });
  const { n } = page;
  const outcome = await page.act('compute.dpt', { root: rootOf('alpha') });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label, group, type]) => [type, label, group]), [['compute.diffmap', 'Diffusion map: 15D', 'Compute DPT'], ['compute.dpt', 'Computed DPT', 'Compute DPT']]);
  assert.match(stepsOf(page.history)[0][3], /^Computed a diffusion map of 15 components.*, for Compute DPT$/);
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
  assert.deepEqual(stepsOf(stored.history).map(([, , type]) => type), ['compute.dpt']);
  assert.equal(read.root_cell, 5);
  const values = (await readElement(stored, read.result, 'obs', 'dpt_pseudotime')).parts.values;
  assert.equal(values[5], 0);
  assert.ok(Number.isFinite(values[9]) && values[9] > 0);
  // Made again from its recipe: the file's diffusion map is found where its maker writes each element (obsm, uns).
  const kept = indexOf(stored.computed.value()).byId.get(read.result);
  const remade = await dptPlans(stored).resolver.recipePlans({ id: kept.id, recipe: kept.recipe }, () => null);
  assert.deepEqual(remade.at(-1).inputs.diffmap.keys, { components: 'X_diffmap', evals: 'diffmap_evals' });
});

test('a diffusion map out of date is made again before a DPT that is left to find it, in its place or beside one of more cells; a named one is read as it is', async t => {
  const page = await groupsPage(t, { adt: 400, latent: false });
  const alpha = { cells: { field: 'cell_type', categories: ['alpha'] }, root: rootOf('alpha') };
  const act = async (type, params) => {
    const before = stepsOf(page.history).length;
    const outcome = await page.act(type, params);
    await page.compute.queue.whenIdle();
    return { outcome, steps: stepsOf(page.history).slice(before).map(([, , each]) => each) };
  };
  const mounted = () => page.computed.value().results;
  const read = ({ outcome }) => {
    const { recipe } = indexOf(page.computed.value()).byId.get(outcome.result);
    const { from } = recipe.inputs.find(({ role }) => role === 'diffmap');
    return mounted().find(({ id }) => id === from.result);
  };
  const stateOf = id => page.compute.results().find(row => row.id === id).state;

  // Another PCA under its name: the graph was made from the one before, and no diffusion map is here yet.
  await act('compute.neighbors', {});
  await act('compute.pca', { random_state: 6 });
  const first = await act('compute.dpt', { ...alpha, key_added: 'first' });
  assert.deepEqual(first.steps, ['compute.neighbors', 'compute.diffmap', 'compute.dpt']);
  // And another: the graph, and the diffusion map made of it, are of the one before.
  await act('compute.pca', { random_state: 7 });
  const second = await act('compute.dpt', { ...alpha, key_added: 'second' });
  assert.deepEqual(second.steps, ['compute.neighbors', 'compute.diffmap', 'compute.dpt']);
  assert.equal(mounted().filter(({ method }) => method === 'diffmap').length, 1, 'made again in its place');
  assert.deepEqual([stateOf(read(second).id), stateOf(second.outcome.result)], ['ready', 'ready'], 'both are of the data now');

  // Asked on every open cell, it is made again on those, in its place, and read of these.
  await act('compute.diffmap', { key_added: 'every' });
  await act('compute.pca', { random_state: 8 });
  const third = await act('compute.dpt', { ...alpha, key_added: 'third' });
  assert.deepEqual([read(third).elements[0].key, read(third).recipe.scope.n], ['X_diffmap_every', page.n]);
  assert.deepEqual([stateOf(read(third).id), stateOf(third.outcome.result)], ['ready', 'ready']);

  // Asked on the cells of two groups: made again of one it would lose the other, so one of these cells is made beside it.
  await act('compute.diffmap', { cells: { field: 'cell_type', categories: ['alpha', 'beta'] }, key_added: 'two' });
  const two = mounted().at(-1).id;
  await act('compute.pca', { random_state: 9 });
  const fourth = await act('compute.dpt', { ...alpha, key_added: 'fourth' });
  assert.ok(mounted().some(({ id }) => id === two), 'the one of two groups stays');
  assert.notEqual(read(fourth).id, two);
  assert.equal(read(fourth).recipe.scope.n, fourth.outcome.cells);
  assert.deepEqual([stateOf(read(fourth).id), stateOf(fourth.outcome.result)], ['ready', 'ready']);

  // Named, it is read as it is, and what is made from it says so.
  const named = await act('compute.dpt', { ...alpha, diffmap: 'obsm/X_diffmap_two', key_added: 'fifth' });
  assert.equal(named.steps.includes('compute.diffmap'), false);
  assert.equal(read(named).id, two);
  assert.notEqual(stateOf(named.outcome.result), 'ready');
});

test('a result left to find is made again as it was asked, not as the run that reads it would make a first one: in its place, and on some of its cells beside it', async t => {
  // Counts along one path: each gene is high where the path passes it.
  const [n, genes] = [320, 40];
  const counts = Float32Array.from({ length: n * genes }, (_, at) => {
    const [cell, gene] = [Math.floor(at / genes), at % genes];
    return Math.floor(12 * Math.exp(-((cell / n * genes - gene) ** 2) / 40)) + (cell * (gene + 3)) % 3;
  });
  const page = await groupsPage(t, { latent: false, n, X: dense(counts, [n, genes]), genes: Array.from({ length: genes }, (_, gene) => `g${gene}`) });
  const act = async (type, params) => {
    const outcome = await page.act(type, params);
    await page.compute.queue.whenIdle();
    return outcome;
  };
  const mapsOf = ({ result }) => {
    const { byId } = indexOf(page.computed.value());
    const { recipe } = byId.get(byId.get(result).recipe.inputs.find(({ role }) => role === 'diffusion').from.result);
    return [recipe.params.n_components, recipe.params.knn, recipe.scope.n];
  };
  const run = { root: rootOf('alpha'), num_waypoints: 60 };
  await act('compute.palantir-diffmap', { n_components: 6, knn: 12 });
  assert.deepEqual(mapsOf(await act('compute.palantir', { ...run, key_added: 'first' })), [6, 12, n]);
  // Of another PCA the maps are made again; Palantir's own Components and Neighbors are for maps nobody made.
  await act('compute.pca', { random_state: 6 });
  const again = await act('compute.palantir', { ...run, key_added: 'second' });
  assert.deepEqual(mapsOf(again), [6, 12, n]);
  assert.equal(page.compute.results().find(({ id }) => id === again.result).state, 'ready');
  // Maps of three groups, out of date, for a run on two: made of the two beside them, as they were asked.
  await act('compute.palantir-diffmap', { n_components: 7, knn: 11, cells: { field: 'cell_type', categories: ['alpha', 'beta', 'gamma'] }, key_added: 'three' });
  await act('compute.pca', { random_state: 7 });
  const some = await act('compute.palantir', { ...run, cells: { field: 'cell_type', categories: ['alpha', 'beta'] }, key_added: 'some' });
  assert.deepEqual(mapsOf(some), [7, 11, n / 2]);
  assert.ok(page.computed.value().results.some(({ recipe }) => recipe.scope.n === n * 3 / 4), 'the maps of three groups stay');
});

test('an input read as it is though it is out of date is said before the run, when it ends and by its step: a PAGA a layout starts from, and one a person names; what the run makes again first is not', async t => {
  const page = await groupsPage(t, { adt: 400, latent: false });
  const act = async (type, params) => {
    const outcome = await page.act(type, params);
    await page.compute.queue.whenIdle();
    return outcome;
  };
  /** What the form says before a run of it; its price in words, the notification at its end and its step say it too. */
  const said = async (type, params) => {
    const { inputsStale, steps, words } = await page.compute.priceRun(type, params);
    const { notes = [] } = await act(type, params);
    for (const { sentence } of inputsStale) {
      assert.ok(notes.includes(sentence), notes.join(' '));
      for (const place of [words, JSON.stringify(page.told.at(-1))]) assert.ok(place.includes(sentence.slice(0, -1)), place);
    }
    assert.equal(notes.filter(note => note.includes('is read as it is')).length, inputsStale.length);
    return [steps.map(({ method }) => method), inputsStale.map(({ role, line }) => [role, line])];
  };
  for (const type of ['neighbors', 'diffmap', 'leiden', 'paga']) await act(`compute.${type}`, {});
  assert.deepEqual(await said('compute.umap', { init_pos: 'paga', key_added: 'before' }), [['umap'], []]);
  await act('compute.pca', { random_state: 6 });
  assert.deepEqual(await said('compute.umap', { init_pos: 'paga', key_added: 'after' }), [['neighbors', 'umap'], [['paga', 'Result out of date']]]);
  assert.deepEqual(await said('compute.dpt', { root: rootOf('alpha'), diffmap: 'obsm/X_diffmap', key_added: 'named' }), [['dpt'], [['diffmap', 'Result out of date']]]);
  assert.deepEqual(await said('compute.label-purity', { labels: 'leiden' }), [['label-purity'], [['labels', 'Input out of date']]]);
  assert.deepEqual(await said('compute.dpt', { root: rootOf('alpha'), key_added: 'found' }), [['diffmap', 'dpt'], []]);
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
  await refused({ graph: true }, /^UMAP reads PAGA, and none was computed on this dataset\.$/, 'compute-input-not-computed');
  // A stored one whose groups are no longer its column's is no PAGA a start can read (`storedElementFits`): said so.
  await refused({ graph: true, uns: { paga: pagaOfGroups({ groups: 3 }) } }, /^UMAP reads PAGA, and the file's uns\['paga'\] cannot be read: uns\['paga'\] has 3 groups; .+\.$/, 'computed-input-unusable');
});

test('a UMAP started from a stored PAGA runs, each cell near its group, and is planned again from its recipe', async t => {
  const page = await groupsPage(t, { graph: true, uns: { paga: pagaOfGroups() } });
  const outcome = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([, , type]) => type), ['compute.umap']);
  assert.deepEqual({ groups: outcome.start_groups, ungrouped: outcome.start_ungrouped, laid: outcome.start_laid_out }, { groups: 4, ungrouped: 0, laid: false });
  const layout = (await readElement(page, outcome.result, 'obsm', 'X_umap')).parts.values;
  assert.ok(layout.every(Number.isFinite));
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const [again] = await umapPlans(page).resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual(again.shape.result.abstractions, { paga: { groups: 4, edges: 3, dimensions: 2 } });
  assert.deepEqual(again.inputs.paga.abstraction, { paga: 'cell_type' });
});

test('a ForceAtlas2 layout started from a stored PAGA runs through the page in 2 and 3 dimensions, each cell near its group, under scanpy\'s keys', async t => {
  const page = await groupsPage(t, { graph: true, uns: { paga: pagaOfGroups() } });
  const flat = await page.act('compute.draw-graph', { init_pos: 'paga', maxiter: 20 });
  const deep = await page.act('compute.draw-graph', { init_pos: 'paga', maxiter: 20, n_components: 3 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label]) => label), ['ForceAtlas2: 2D', 'ForceAtlas2: 3D']);
  // The record's places in 2D; laid out by the start in 3D, by the rule PAGA lays its own out with.
  assert.deepEqual([flat.start_groups, flat.start_ungrouped, flat.start_laid_out, flat.iterations], [4, 0, false, 20]);
  assert.deepEqual([deep.start_groups, deep.start_laid_out, deep.dimensions], [4, true, 3]);
  for (const [outcome, key, dim] of [[flat, 'X_draw_graph_fa', 2], [deep, 'X_draw_graph_fa_3d', 3]]) {
    const layout = (await readElement(page, outcome.result, 'obsm', key)).parts.values;
    assert.equal(layout.length, outcome.cells * dim);
    assert.ok(layout.every(Number.isFinite), key);
    // Every tenth iteration's movement and the last's.
    assert.deepEqual(outcome.movement_iterations, [10, 20]);
    assert.equal(outcome.movement_by_iteration.length, 2);
    assert.equal(outcome.movement_by_iteration[1], outcome.movement);
  }
  // Each result's record is its own key, so the 3D layout leaves the 2D one where it is.
  assert.deepEqual(new Set(page.computed.value().results.flatMap(result => Object.values(result.recipe.keys))), new Set(['X_draw_graph_fa', 'draw_graph', 'X_draw_graph_fa_3d', 'draw_graph_3d']));
});

/** The recipes of every result computed on `page` so far, mounted or not: what a result made again is told. */
function recipesOf(page) {
  const known = new Map();
  const note = () => { for (const result of page.computed.value().results) known.set(result.id, result.recipe); };
  return { note, recipeOf: id => known.get(id) ?? null };
}

test('a UMAP started from a computed PAGA is made again after that PAGA was replaced: the PAGA made again first, read from what the run stored', async t => {
  const page = await groupsPage(t, { graph: true });
  const recipes = recipesOf(page);
  const paga = await page.act('compute.paga', { groups: 'cell_type' });
  const umap = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  recipes.note();
  // Another PAGA under scanpy's key takes its place: the UMAP's is mounted no more.
  await page.act('compute.paga', { groups: 'cell_type', random_state: 5 });
  await page.compute.queue.whenIdle();
  assert.equal(indexOf(page.computed.value()).byId.has(paga.result), false);
  const made = (await readElement(page, umap.result, 'obsm', 'X_umap')).parts.values;

  // Its plans: the PAGA again, then the UMAP, which reads the PAGA as parts once it is stored, its size known then and
  // its groups the field the PAGA groups by.
  const result = indexOf(page.computed.value()).byId.get(umap.result);
  const plans = await umapPlans(page).resolver.recipePlans({ id: result.id, recipe: result.recipe }, recipes.recipeOf);
  assert.deepEqual(plans.map(plan => [plan.method.id, plan.id]), [['paga', paga.result], ['umap', umap.result]]);
  const [, again] = plans;
  assert.deepEqual(again.feeds, { paga: { method: 0, output: 'paga', stored: true } });
  assert.deepEqual(again.shape.result.abstractions, { paga: null });
  assert.deepEqual(again.inputs.paga.abstraction, { paga: 'cell_type' });
  // Priced before the PAGA is made: by the most its programs declare (4 groups, each pair joined at most once).
  const price = await priceOfPlans(plans);
  assert.deepEqual(price.steps.map(step => step.method), ['paga', 'umap']);
  assert.ok(Number.isFinite(price.peakBytes) && price.peakBytes > 0);

  // Its bytes gone from this browser, and the PAGA's too: both made again in one run, the UMAP the same to the byte.
  const { history } = page;
  for (let step = 0; step < 3; step++) await history.undo();
  const kept = await keptCatalog(page.disk.environment).list();
  const removed = await removeComputedResults(kept.filter(record => [umap.result, paga.result].includes(record.id)).map(record => `result:${record.path}`), page.disk.environment);
  assert.deepEqual(removed, { removed: 2, held: 0 });
  for (let step = 0; step < 3; step++) await history.redo();
  assert.equal(page.compute.results().find(row => row.result === 'obsm/X_umap').state, 'not-made');
  await page.compute.make(umap.result);
  await page.compute.queue.whenIdle();
  assert.deepEqual((await readElement(page, umap.result, 'obsm', 'X_umap')).parts.values, made);
  // The PAGA it started from is kept again, by its own recipe.
  assert.ok((await keptIds(page)).includes(paga.result));
});

test('a UMAP whose PAGA and the groups that PAGA was computed by are both mounted no more reads each cell\'s group as the clusters it was computed by hold it', async t => {
  const page = await groupsPage(t, { graph: true });
  const recipes = recipesOf(page);
  const leiden = await page.act('compute.leiden', {});
  const paga = await page.act('compute.paga', { groups: 'leiden' });
  const umap = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  recipes.note();
  await page.act('compute.leiden', { resolution: 0.5, key_added: 'leiden' });
  await page.act('compute.paga', { groups: 'leiden' });
  await page.compute.queue.whenIdle();
  const { id, recipe } = indexOf(page.computed.value()).byId.get(umap.result);
  const { resolver } = umapPlans(page);
  assert.deepEqual(resolver.keptFirst({ recipe }, recipes.recipeOf), [leiden.result], 'kept in this browser before the run is planned');
  const [first, again] = await resolver.recipePlans({ id, recipe }, recipes.recipeOf);
  assert.deepEqual([first.id, again.id], [paga.result, id]);
  const { parts, literals } = await readElement(page, leiden.result, 'obs', 'leiden');
  for (const { labels } of [first.inputs.groups.own, again.inputs.paga.groupsOwn.paga]) {
    assert.deepEqual([labels.categories, [...labels.column.values]], [literals.categories, [...parts.codes]]);
  }
});

test('a method that makes its PAGA first reads it as parts once it is stored, on its own chain, sized by the PAGA\'s programs before', async t => {
  const page = await groupsPage(t, { graph: true });
  const umap = methodOf('umap');
  // UMAP as a method whose PAGA is made first, by the groups the cells are of (UMAP's own never is).
  const making = { ...umap, inputs: umap.inputs.map(input => (input.role === 'paga' ? { ...input, makes: { method: 'paga', output: 'paga', pass: ['cells'] } } : input)) };
  const { resolver } = umapPlans(page);
  const plans = await resolver.runPlans(making, { ...umap.options.defaults(), init_pos: 'paga' }, { pricing: true });
  assert.deepEqual(plans.map(plan => [plan.method.id, plan.why]), [['paga', 'needs'], ['umap', 'asked']]);
  const [, reader] = plans;
  assert.deepEqual([reader.feeds.paga, reader.shape.result.abstractions, reader.inputs.paga.abstraction], [
    { method: 0, output: 'paga', stored: true }, { paga: null }, { paga: 'cell_type' },
  ]);
  // The chain stops before it: the PAGA is stored first, and the reader reads it from the store.
  assert.deepEqual(chainSplit(plans).now.map(plan => plan.method.id), ['paga']);
  // The price plans both, the reader by the PAGA's declared size: 4 groups, 6 pairs at most, places in 2 dimensions.
  const priced = chainOf(plans);
  const start = priced.steps[priced.methods[1].steps[0]];
  assert.deepEqual([start.params.groups, start.inputLengths.edgeA, start.inputLengths.pos], [4, 6, 8]);
});

// ---------------------------------------------------------------------------
// A MuData whose modality holds the result: what scanpy run on the modality writes (`sc.tl.diffmap(mdata['hto'])`,
// `sc.tl.paga(mdata['hto'], groups='cell_type')`), found in the modality and read of it.

/** The planted rows of `n` cells as a dense array of the fixture's latent width: a stored diffusion map. */
const storedComponents = n => dense(Float32Array.from({ length: n * LATENT.width }, (_, at) => Math.sin(at)), [n, LATENT.width]);

test('a set a modality stores is found in the modality\'s groups, named as the page names it, after the dataset\'s own', async t => {
  const evals = array(EVALS, { dtype: '<f4' });
  const read = async (dataset, input) => storedResultKeys((await openSource(t, plantedDataset(dataset), ['adt', 'hto'])).file, TRAJECTORY, input, {});
  const modality = { adt: 40, modalityGroups: true, modalityElements: { hto: { obsm: { X_diffmap: storedComponents(480) }, uns: { diffmap_evals: evals, paga: pagaOfGroups() } } } };
  assert.deepEqual(await read(modality, reading(['components', 'eigenvalues'])), {
    keys: { components: { slot: 'obsm', key: 'hto:X_diffmap', modality: null }, eigenvalues: { slot: 'uns', key: 'diffmap_evals', modality: 'hto' } }, modality: 'hto',
  });
  assert.deepEqual(await read(modality, reading(['abstraction'])), { keys: { abstraction: { slot: 'uns', key: 'paga', modality: 'hto' } }, modality: 'hto' });
  // The dataset's own first; a set in part in a modality (no eigenvalues there) is none.
  assert.deepEqual((await read({ ...modality, uns: { paga: pagaOfGroups() } }, reading(['abstraction'])))?.modality, null);
  assert.equal(await read({ adt: 40, modalityElements: { hto: { obsm: { X_diffmap: storedComponents(480) } } }, uns: { diffmap_evals: evals } }, reading(['components', 'eigenvalues'])), null);
  // A graph of groups by a column the modality does not have is none, said of the modality's element.
  const other = await read({ adt: 40, modalityElements: { hto: { uns: { paga: pagaOfGroups() } } } }, reading(['abstraction']));
  assert.deepEqual([other.keys, other.modality, other.refused.ref], [null, 'hto', { slot: 'uns', key: 'paga', modality: 'hto' }]);
  assert.ok(other.refused.why.length > 0 && storedRefusalWords(other.refused).includes("mod['hto'].uns['paga']"), 'the modality\'s element refused, and why');
});

test('DPT from a diffusion map a modality stores reads it of the modality and is the modality\'s, made again alike from its recipe', async t => {
  const page = await groupsPage(t, { graph: true, adt: 40, modalityElements: { hto: { obsm: { X_diffmap: storedComponents(480) }, uns: { diffmap_evals: array(EVALS, { dtype: '<f4' }) } } } });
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

test('the components of a panel of proteins are of every one but its isotype controls and hashtags, no gene selection made first, and are made again alike', async t => {
  const page = await groupsPage(t, { adt: 480, panel: ['CD3', 'Mouse-IgG1', 'CD4', 'CD8', 'IgG2a_control', 'IgD', 'Hashtag_1', 'CD19'] });
  const pca = methodOf('pca');
  const resolverOf = of => createResolver({ state: of.state, computed: of.computed, getAdapter: () => of.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const resolver = resolverOf(page);
  const plan = params => resolver.runPlans(pca, { ...pca.options.defaults(), ...params }, { pricing: true });
  const [own, ...rest] = await plan({});
  assert.deepEqual(rest, [], 'no gene selection is made');
  assert.deepEqual([own.inputs.mask.key, own.inputs.mask.without.names, own.inputs.mask.without.patterns.map(({ family }) => family), own.shape.genesSelected], [null, null, ['isotype', 'hashtag'], 5]);
  const outcome = await page.act('compute.pca', {});
  await page.compute.queue.whenIdle();
  assert.equal(outcome.genes, 5);
  const { values } = (await readElement(page, outcome.result, 'varm', 'PCs', 'adt')).parts;
  const width = values.length / 8;
  const read = Array.from({ length: 8 }, (_, protein) => values.subarray(protein * width, (protein + 1) * width).some(value => value !== 0 && !Number.isNaN(value)));
  assert.deepEqual(read, [true, false, true, true, false, true, false, true]);
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const [again] = await resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual([again.id, again.shape.genesSelected, again.selection.facts.selected], [result.id, 5, 5]);
  const [every] = await plan({ use_mask: false });
  assert.deepEqual([every.inputs.mask.without, every.shape.genesSelected], [undefined, 8]);
  // A panel with neither reads every protein, recorded as such.
  const [plain] = await resolverOf(await groupsPage(t, { adt: 480 })).runPlans(pca, pca.options.defaults(), { pricing: true });
  assert.deepEqual([plain.inputs.mask.without, plain.shape.genesSelected], [undefined, 3]);
});

test('a UMAP started from a PAGA a modality stores reads it of the modality, by the modality\'s column, and is the modality\'s', async t => {
  const page = await groupsPage(t, { graph: true, adt: 40, modalityGroups: true, modalityElements: { hto: { uns: { paga: pagaOfGroups() } } } });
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

test('a UMAP started from a PAGA a modality of some cells stores, with no graph anywhere, is the modality\'s: its graph is made first on every cell and read stored, sized before it is made by what its maker declares', async t => {
  const page = await groupsPage(t, { adt: 40, modalityGroups: 'adt', modalityElements: { adt: { uns: { paga: pagaOfGroups() } } } });
  const plans = await umapPlans(page).plan({ init_pos: 'paga' });
  assert.deepEqual(plans.map(plan => [plan.method.id, plan.modality, plan.scope.n]), [['neighbors', null, page.n], ['umap', 'adt', 40]]);
  const [, umap] = plans;
  assert.deepEqual([umap.inputs.paga.key, umap.inputs.paga.modality, umap.inputs.paga.abstraction], ['paga', 'adt', { paga: 'adt:cell_type' }]);
  // A graph of every cell is not handed row for row to a plan of the modality's cells: it is stored first, and read
  // stored on those cells.
  assert.deepEqual(umap.feeds, { graph: { method: 0, output: 'connectivities', stored: true } });
  // No cells a run can name are the modality's alone, so the layout reads the graph of the others too, and says so.
  assert.deepEqual(umap.inputsApart.map(({ role, made, line }) => [role, made, line]), [['graph', page.n, 'Graph of other cells']]);
  const { now, later } = chainSplit(plans);
  assert.deepEqual([now.map(plan => plan.method.id), later.map(plan => plan.method.id)], [['neighbors'], ['umap']]);
  // Priced before the graph is made, the layout reads it at the entries its maker declares: as many as a UMAP of every
  // cell is handed by the same graph made in its own chain.
  const layoutOf = chain => {
    const priced = chainOf(chain);
    return { steps: priced.steps, layout: priced.steps[priced.methods.at(-1).steps.at(-1)] };
  };
  const stored = layoutOf(plans).layout;
  const linked = layoutOf(await umapPlans(await groupsPage(t, {})).plan());
  const handed = input => {
    const { step, output } = linked.layout.links[input];
    return stepsPlanned(linked.steps, { transport: 'shared', workers: 1 })[step].specs[output].length;
  };
  assert.deepEqual([stored.inputLengths.indptr, stored.inputLengths.indices], [41, handed('indices')]);
  const outcome = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  await page.compute.queue.whenIdle();
  assert.deepEqual({ groups: outcome.start_groups, ungrouped: outcome.start_ungrouped, cells: outcome.cells }, { groups: 4, ungrouped: 0, cells: 40 });
  assert.deepEqual(outcome.arrays.map(array => [array.key, array.modality]), [['X_umap', 'adt'], ['umap', 'adt']]);
  // The file's own graph is read there too, and said: made again on the cells a run names, it would be the same one.
  const read = await umapPlans(await groupsPage(t, { graph: true, adt: 40, modalityGroups: 'adt', modalityElements: { adt: { uns: { paga: pagaOfGroups() } } } })).plan({ init_pos: 'paga' });
  assert.deepEqual(read.map(plan => [plan.method.id, plan.scope.n, plan.inputsApart.map(({ role, made }) => [role, made])]), [['umap', 40, [['graph', page.n]]]]);
});

test('Palantir from diffusion maps a modality stores is the modality\'s, and gene trends along its pseudotime follow its fates by the names the page gives them', async t => {
  const n = 480;
  // One line through every cell, the groups along it: every cell reachable from the first.
  const line = width => dense(Float32Array.from({ length: n * width }, (_, at) => (at % width === 0 ? 1 : at % width === 1 ? Math.floor(at / width) / n : 0.01 * Math.sin(at))), [n, width]);
  const page = await groupsPage(t, {
    adt: 40, genes: ['g0', 'g1', 'g2'], X: dense(Float32Array.from({ length: n * 3 }, (_, at) => (at * 7) % 5), [n, 3]),
    modalityElements: { hto: { obsm: { DM_EigenVectors: line(3), DM_EigenVectors_multiscaled: line(3) }, uns: { DM_EigenValues: array(Float32Array.of(1, 0.9, 0.8), { dtype: '<f4' }) } } },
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

/**
 * The methods that lay a graph out in 2 or 3 dimensions from the latent space it was made from, offering a start
 * (UMAP, ForceAtlas2): the options `startsOf` asks each with.
 */
const LAYOUTS = METHODS.filter(method => method.inputs.some(input => input.from === 'graph')
  && ['n_components', 'init_pos'].every(key => method.options.entries.some(entry => entry.key === key)));

/**
 * Where each layout of a stored graph starts in each of its dimensions,
 * from the principal components: the latent space its plan reads (key and
 * columns) and whether the plan followed the data mapping's latent; or the
 * code it is refused with.
 */
async function startsOf(page, params = {}) {
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const starts = [];
  for (const method of LAYOUTS) {
    for (const dimensions of [2, 3]) {
      const asked = { ...method.options.defaults(), init_pos: 'pca', n_components: dimensions, ...params };
      try {
        const plan = (await resolver.runPlans(method, asked, { pricing: true })).at(-1);
        starts.push({ method: method.id, dimensions, key: plan.inputs.rep.key, columns: plan.inputs.rep.columns, followed: plan.followed.includes('latent') });
      } catch (error) {
        if (!(error instanceof ActionRefused)) throw error;
        starts.push({ method: method.id, dimensions, refused: error.code });
      }
    }
  }
  return starts;
}

/** What `startsOf` gives where every layout in every dimension reads `read`, and where `refused3d` the 3D ones are refused with that code. */
const everyStart = (read, refused3d = null) => LAYOUTS.flatMap(method => [2, 3].map(dimensions => (
  dimensions === 3 && refused3d !== null ? { method: method.id, dimensions, refused: refused3d } : { method: method.id, dimensions, ...read })));

test('a layout of a stored graph starts from the latent its record names (X_pca where it names none), else from the mapped latent, else the best by its name, of the graph\'s own modality', async t => {
  const n = 480;
  assert.ok(LAYOUTS.length > 0, 'no method lays a graph out from the latent it was made from with a choice of dimensions and start (an input from the graph, n_components and init_pos): the cases here walk none');
  const planted = plantedLatent({ n });
  // A latent space named as scanpy's principal components, of `width` columns: two is a picture of the cells, not a latent space.
  const pca = width => ({ X_pca: dense(Float32Array.from({ length: n * width }, (_, at) => planted[Math.floor(at / width) * LATENT.width + (at % width)]), [n, width]) });
  const mapLatent = (page, key) => page.state.applyDataMapping({ ...page.state.getDataMapping(), latent: key }, { origin: 'user' });

  // The record names the latent and its columns: read as it says, whatever the data mapping names.
  const named = await groupsPage(t, { graph: true, obsm: pca(2) });
  await mapLatent(named, 'X_pca');
  assert.deepEqual(await startsOf(named), everyStart({ key: LATENT.key, columns: null, followed: false }));
  const columns = await groupsPage(t, { graph: true, record: { use_rep: LATENT.key, n_pcs: 4 }, obsm: pca(2) });
  assert.deepEqual(await startsOf(columns), everyStart({ key: LATENT.key, columns: [0, 4], followed: false }));
  // A record that names no latent is scanpy's of X_pca, the one it reads when told none.
  const usual = await groupsPage(t, { graph: true, record: {}, obsm: pca(5) });
  await mapLatent(usual, LATENT.key);
  assert.deepEqual(await startsOf(usual), everyStart({ key: 'X_pca', columns: null, followed: false }));

  // A graph stored with no record is of the mapped latent, not of an X_pca of two columns.
  const bare = await groupsPage(t, { graph: true, record: false, obsm: pca(2) });
  await mapLatent(bare, LATENT.key);
  assert.deepEqual(await startsOf(bare), everyStart({ key: LATENT.key, columns: null, followed: true }));
  // Mapped, the X_pca of two columns is read, and a PCA start in 3 dimensions is refused (a spectral start is not).
  await mapLatent(bare, 'X_pca');
  assert.deepEqual(await startsOf(bare), everyStart({ key: 'X_pca', columns: null, followed: true }, 'kernel-refused'));
  assert.deepEqual((await startsOf(bare, { init_pos: 'spectral' })).map(start => start.key), LAYOUTS.flatMap(() => ['X_pca', 'X_pca']));
  // Nothing mapped: the best latent space by its name, never the X_pca of two columns.
  const unmapped = await groupsPage(t, { graph: true, record: false, obsm: pca(2) });
  assert.equal(unmapped.state.getDataMapping().latent, null);
  assert.deepEqual(await startsOf(unmapped), everyStart({ key: LATENT.key, columns: null, followed: true }));

  // A modality's graph is of the modality's own latent spaces: the one its record names; else the mapped one where it is
  // the modality's, else the modality's best by its name, never the dataset's mapped latent.
  const modalLatents = { hto: { obsm: { ...pca(5), [LATENT.key]: dense(planted, [n, LATENT.width]) } } };
  const modal = await groupsPage(t, { graph: true, adt: 40, modalityGraph: true, modalityElements: modalLatents });
  await mapLatent(modal, 'hto:X_pca');
  assert.deepEqual(await startsOf(modal, { graph: 'hto:connectivities' }), everyStart({ key: `hto:${LATENT.key}`, columns: null, followed: false }));
  const modalBare = await groupsPage(t, { graph: true, record: false, adt: 40, modalityGraph: true, modalityElements: modalLatents });
  await mapLatent(modalBare, LATENT.key);
  assert.deepEqual(await startsOf(modalBare, { graph: 'hto:connectivities' }), everyStart({ key: `hto:${LATENT.key}`, columns: null, followed: true }));
  await mapLatent(modalBare, 'hto:X_pca');
  assert.deepEqual(await startsOf(modalBare, { graph: 'hto:connectivities' }), everyStart({ key: 'hto:X_pca', columns: null, followed: true }));

  // A record that names a latent space the file does not hold, and none recognized by its name: refused.
  const unknown = await groupsPage(t, { graph: true, latent: 'X_custom' });
  assert.deepEqual(await startsOf(unknown), LAYOUTS.flatMap(method => [2, 3].map(dimensions => ({ method: method.id, dimensions, refused: 'compute-no-graph-latent' }))));
});

test('neighbors of every cell of a MuData whose mapped modality measured some, with no latent stored: PCA made first on the modality\'s cells, read stored through every cell', async t => {
  const page = await openComputePage(t, { dataset: { n: 480, adt: 400, latent: false } });
  const { resolver } = dptPlans(page);
  const neighbors = methodOf('neighbors');
  const plans = await resolver.runPlans(neighbors, neighbors.options.defaults(), { pricing: true });
  assert.deepEqual(plans.map(plan => [plan.method.id, plan.scope.n]), [['pca', 400], ['neighbors', 480]]);
  // The chain links rows of the same cells only: the PCA of 400 cells is read stored, as a latent the modality stores is.
  const [, reader] = plans;
  assert.deepEqual(reader.feeds, { rep: { method: 0, output: 'latent', stored: true } });
  // PCA's chain stops before it. (A panel of proteins has no gene selection to make first.)
  const { now, later } = chainSplit(plans);
  assert.deepEqual([now.map(plan => plan.method.id), later.map(plan => plan.method.id)], [['pca'], ['neighbors']]);
  const outcome = await page.act('compute.neighbors', {});
  await page.compute.queue.whenIdle();
  // A cell the modality did not measure has no latent row: left out and said, as on a latent stored in that modality.
  assert.equal(outcome.non_finite, 80);
  assert.equal(outcome.notes.length, 1);
  assert.ok(outcome.notes[0].startsWith('80 cells '), outcome.notes[0]);
  const made = page.computed.value().results.find(result => result.method === 'neighbors');
  assert.equal(made.recipe.scope.n, 480);
  assert.deepEqual(made.recipe.inputs.find(input => input.role === 'rep').key, 'adt:X_pca');
  // Its lines run on the modality those components are in, and what reads its graph finds it there.
  const linesOf = async result => (await page.act('compute.result', { result })).reference_line.split('\n');
  assert.deepEqual((await linesOf('obsp/connectivities')).slice(0, 2), ['adata = mdata.mod["adt"]', 'adata.obsm["adt:X_pca"] = adata.obsm["X_pca"]']);
  await page.act('compute.leiden', {});
  await page.compute.queue.whenIdle();
  assert.equal((await linesOf('obs/leiden'))[0], 'adata = mdata.mod["adt"]');
  // Of the proteins of some clusters: the column is where the clusters' lines wrote it.
  loadFieldsOf(t, page);
  await page.act('compute.qc-metrics', { cells: { field: 'leiden', categories: ['0'] } });
  await page.compute.queue.whenIdle();
  assert.deepEqual((await linesOf('obs/adt:total_counts')).slice(0, 4), [
    'adata = mdata.mod["adt"]', 'held = mdata if "leiden" in mdata.obs else mdata.mod["adt"]  # a copy Cellucid saved holds it on the whole object',
    'adata.obs["leiden"] = held.obs["leiden"]', 'subset = adata[adata.obs["leiden"].isin(["0"])].copy()',
  ]);

  // Made again from its recipe once that PCA is replaced, it reads what the PCA of 400 cells keeps, whose rows no chain
  // links to those of every cell: the same graph, the 80 cells left out again.
  const recipes = recipesOf(page);
  recipes.note();
  const pca = page.computed.value().results.find(result => result.method === 'pca');
  await page.act('compute.pca', { random_state: 7 });
  await page.compute.queue.whenIdle();
  assert.equal(indexOf(page.computed.value()).byId.has(pca.id), false);
  assert.deepEqual(resolver.keptFirst(made, recipes.recipeOf), [pca.id]);
  const again = await resolver.recipePlans(made, recipes.recipeOf);
  assert.deepEqual(again.map(plan => [plan.id, plan.feeds, plan.inputs.rep.rowsOwn.width, plan.shape.width]), [[made.id, {}, plans[1].shape.width, plans[1].shape.width]]);
  const { rows, width } = again[0].inputs.rep.rowsOwn;
  const kept = (await readElement(page, pca.id, 'obsm', 'X_pca', 'adt')).parts.values;
  assert.deepEqual(rows.filter(value => !Number.isNaN(value)), kept);
  assert.equal(rows.length - kept.length, 80 * width);
  const { distances } = made.recipe.keys;
  const graph = (await readElement(page, made.id, 'obsp', distances)).parts;
  await removeValues(page, page.computed.value().results.filter(({ recipe }) => recipe.scope.cells !== null).map(({ id }) => id));
  await page.compute.make(made.id);
  await page.compute.queue.whenIdle();
  assert.deepEqual((await readElement(page, made.id, 'obsp', distances)).parts, graph);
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

test('a field of the person\'s own is named in a recipe by what it says of the run\'s cells: the same labels are one input under any name, a category or a cell changed another, worked out once an array', async t => {
  const page = await groupsPage(t, { graph: true });
  const { state, n } = page;
  const resolver = createResolver({ state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const paga = methodOf('paga');
  const planOf = async (groups, more = {}) => (await resolver.runPlans(paga, { ...paga.options.defaults(), groups, ...more }, { pricing: true })).at(-1);
  const hashed = [];
  const digest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
  t.mock.method(globalThis.crypto.subtle, 'digest', (name, bytes) => {
    hashed.push(bytes.byteLength);
    return digest(name, bytes);
  });
  const codesHashed = cells => hashed.filter(length => length === 4 * cells).length;

  const mine = await ownCopyOf(page, 'cell_type', { name: 'My types' });
  const first = await planOf('My types');
  assert.deepEqual(first.recipe.inputs.find(input => input.role === 'groups'), { role: 'groups', slot: 'obs', key: 'My types', modality: null, from: { own: first.inputs.groups.own.digest }, columns: null });
  assert.deepEqual(first.shape.labelings.groups, { key: 'My types', categories: GROUPS.length });
  assert.ok(first.reads.includes('field-overlays'));
  // Priced again it is found by what was worked out, and so is a copy that holds the same labels; on other cells it is another.
  assert.equal((await planOf('My types')).id, first.id);
  assert.equal(codesHashed(n), 1);
  const same = await ownCopyOf(page, 'cell_type', { name: 'The same' });
  const fromOf = plan => plan.recipe.inputs.find(input => input.role === 'groups').from.own;
  assert.equal(fromOf(await planOf('The same')), fromOf(first));
  const some = { cells: { field: 'cell_type', categories: ['alpha', 'beta'] } };
  assert.notEqual(fromOf(await planOf('My types', some)), fromOf(first));
  await planOf('My types', some);
  assert.deepEqual([codesHashed(n), codesHashed(n / 2)], [2, 1]);
  // A category's name is part of what a graph of groups holds; which cells are in it, always.
  state.renameField('obs', state.obsData.fields.indexOf(mine), 'Renamed');
  assert.equal(fromOf(await planOf('Renamed')), fromOf(first));
  state.renameCategory('obs', state.obsData.fields.indexOf(mine), 0, 'A');
  const named = await planOf('Renamed');
  assert.notEqual(fromOf(named), fromOf(first));
  assert.equal(named.inputs.groups.own.values, first.inputs.groups.own.values, 'the cells\' part of it is what it was');
  state.mergeCategoriesToNewField(state.obsData.fields.indexOf(same), 0, 1, { editInPlace: true });
  const merged = await planOf('The same');
  assert.equal(merged.shape.labelings.groups.categories, GROUPS.length - 1);
  assert.notEqual(merged.inputs.groups.own.values, first.inputs.groups.own.values);
});

test('a labeling taken in the order its field lists is planned in it and says it: the step by the names shown, the recipe by those stored, whatever the legend lists afterwards', async t => {
  const page = await groupsPage(t, {});
  const { state } = page;
  const resolver = createResolver({ state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const grid = methodOf('arrange-sections');
  const planOf = async params => (await resolver.runPlans(grid, { ...grid.options.defaults(), section_key: 'cell_type', ...params }, { pricing: true })).at(-1);
  const at = () => state.obsData.fields.findIndex(field => field.key === 'cell_type');
  const orderOf = plan => [plan.params.section_order.categories, plan.recipe.params.section_order.categories, plan.shape.labelings.sections.first.codes];
  const [alpha, beta, gamma, delta] = GROUPS;

  const inFile = await planOf({});
  assert.deepEqual(orderOf(inFile), [[], [], []], 'the order of the file, said');
  assert.deepEqual([inFile.params.within_order, Object.hasOwn(inFile.recipe.params, 'within_order')], [null, false], 'counted within nothing, nothing is said of its order');

  // The fewest names that say it: those after them are as the file stores them.
  state.setCategoryOrder('obs', at(), [3, 1, 0, 2]);
  const listed = await planOf({});
  assert.deepEqual(orderOf(listed), [[delta, beta], [delta, beta], [3, 1]]);
  assert.notEqual(listed.id, inFile.id);
  assert.equal((await planOf({ section_order: { field: 'cell_type', categories: [delta, beta] } })).id, listed.id, 'asked for by name it is the same result');
  assert.equal((await planOf({ section_order: { field: 'cell_type', categories: [delta, beta, alpha, gamma] } })).id, listed.id, 'every name written out too');
  assert.equal((await planOf({ section_order: { field: 'cell_type', categories: [] } })).id, inFile.id);

  // A renamed category keeps its place.
  state.renameCategory('obs', at(), 3, 'D');
  const renamed = await planOf({});
  assert.deepEqual([orderOf(renamed), renamed.id], [[['D', beta], [delta, beta], [3, 1]], listed.id]);

  // Listed otherwise since, what was laid is planned again as it was laid; a step run again names its order.
  state.setCategoryOrder('obs', at(), null);
  const again = (await resolver.recipePlans({ id: listed.id, recipe: listed.recipe }, () => null)).at(-1);
  assert.deepEqual([again.shape.labelings.sections.first, again.id], [{ categories: [delta, beta], codes: [3, 1] }, listed.id]);
  assert.equal((await planOf({ section_order: renamed.params.section_order })).id, listed.id);

  // A name the field does not have is said and left out; another field's order is refused.
  const strange = await planOf({ section_order: { field: 'cell_type', categories: ['epsilon', beta] } });
  assert.deepEqual(orderOf(strange)[2], [1]);
  assert.match(plainSentence(strange.notes.join(' ')), /^Order of the sections: "cell_type" has no "epsilon", so the order leaves it out\./);
  await assert.rejects(planOf({ section_order: { field: 'site', categories: [beta] } }), { code: 'method-option-value' });

  // A field of the person's own, by its labels.
  const mine = await ownCopyOf(page, 'cell_type', { name: 'My types' });
  state.setCategoryOrder('obs', state.obsData.fields.indexOf(mine), [2, 0, 1, 3]);
  const own = (await resolver.runPlans(grid, { ...grid.options.defaults(), section_key: 'My types' }, { pricing: true })).at(-1);
  assert.deepEqual(orderOf(own), [[gamma], [gamma], [2]]);
});

test('a kernel sized by what it reads is told each category by its name, whoever holds the field, a column of the dataset or a field of the person\'s own, and of several fields each one\'s in the order named', async t => {
  const halves = Int8Array.from({ length: 480 }, (_, cell) => cell % 2);
  const page = await groupsPage(t, { obs: { half: categorical(halves, ['even', 'odd']) } });
  Object.assign(page.state.obsData.fields.find(field => field.key === 'half'), { categories: ['even', 'odd'], codes: Uint8Array.from(halves), loaded: true });
  await ownCopyOf(page, 'cell_type', { name: 'My types' });
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const density = methodOf('embedding-density');
  const told = [];
  const sizedBy = { ...density.kernel.sizedBy, * sizes(shape, read, names) { told.push({ names, codes: read.groups === null ? null : Array.from(read.groups.subarray(0, 5)) }); return yield* density.kernel.sizedBy.sizes(shape, read, names); } };
  const spied = { ...density, kernel: { ...density.kernel, sizedBy } };
  for (const groupby of ['cell_type', 'My types', null]) await resolver.runPlans(spied, { ...density.options.defaults(), groupby }, { pricing: true });
  // An embedding has no categories, so none of its role; a labeling not read, null.
  assert.deepEqual(told, [
    { names: { groups: [...GROUPS] }, codes: [0, 1, 2, 3, 0] },
    { names: { groups: [...GROUPS] }, codes: [0, 1, 2, 3, 0] },
    { names: { groups: null }, codes: null },
  ]);
  // Several fields named at once: the codes and the categories of each, in the order named.
  const lists = [];
  const { kernel } = EXAMPLE_CORRECTION_SPEC;
  const correction = defineExample({
    ...EXAMPLE_CORRECTION_SPEC,
    kernel: { ...kernel, sizedBy: { roles: ['batch'], * sizes(shape, read, names) { lists.push({ codes: read.batch.map(codes => Array.from(codes.subarray(0, 5))), names: names.batch }); return {}; }, measured: () => ({ series: 'fields', cellNs: 1 }) } },
  });
  for (const batch_key of [['My types', 'half'], ['half']]) await resolver.runPlans(correction, { ...correction.options.defaults(), batch_key, use_rep: LATENT.key }, { pricing: true });
  assert.deepEqual(lists, [
    { codes: [[0, 1, 2, 3, 0], [0, 1, 0, 1, 0]], names: [[...GROUPS], ['even', 'odd']] },
    { codes: [[0, 1, 0, 1, 0]], names: [['even', 'odd']] },
  ]);
});

test('a screen\'s control left to Automatic is the categories named like one, of the fields named like a perturbation, read until one holds some: the result is that of naming them, and says which it took', async t => {
  const n = 120;
  const screen = (names, codeOf) => categorical(Int8Array.from({ length: n }, (_, cell) => codeOf(cell)), names);
  const open = async obs => {
    const page = await openComputePage(t, { dataset: { n, obs } });
    return { page, read: loadFieldsOf(t, page) };
  };
  const strength = (page, params = {}) => page.act('compute.edistance', { permutations: 20, ...params });
  const targets = screen(['JAK2', 'NT', 'STAT1'], cell => cell % 3);
  const { page } = await open({ gene_target: targets, plate: screen(['control', 'p2'], cell => cell % 2) });
  const found = await strength(page);
  assert.equal(found.refused, undefined);
  const [result] = page.computed.value().results;
  assert.deepEqual(result.recipe.params.control, { field: 'gene_target', categories: ['NT'] });
  assert.deepEqual(found.resolved.control, { field: 'gene_target', categories: ['NT'] });
  await page.act('compute.remove', { result: 'uns/edistance' });
  await strength(page, { control: { field: 'gene_target', categories: ['NT'] } });
  assert.equal(page.computed.value().results[0].id, result.id, 'one result, found or named');

  // The best named field holds no control: the next one's guides are read, and every one that targets nothing is the control.
  const { page: guided, read } = await open({ gene_target: screen(['JAK2', 'STAT1'], cell => cell % 2), guide_id: screen(['JAK2g1', 'NTg1', 'NTg2', 'STAT1g1'], cell => cell % 4) });
  assert.deepEqual((await strength(guided)).resolved.control, { field: 'guide_id', categories: ['NTg1', 'NTg2'] });
  assert.equal(read.length, 2);

  // None found, or nothing beside it: refused with what to do.
  const { page: none } = await open({ gene_target: screen(['JAK2', 'STAT1'], cell => cell % 2) });
  await assert.rejects(strength(none), { code: 'kernel-refused', message: /under Control, choose the field/ });
  await assert.rejects(strength(page, { control: { field: 'gene_target', categories: ['NT'] }, cells: { field: 'gene_target', categories: ['NT'] } }), { code: 'kernel-refused', message: /Every cell here is of the control/ });
});

test('a kernel that refuses values is told as a refusal; one that fails is not', async t => {
  const page = await groupsPage(t);
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const density = methodOf('embedding-density');
  const planned = thrown => resolver.runPlans({ ...density, kernel: { ...density.kernel, resolve() { throw thrown; } } }, density.options.defaults(), { pricing: true });
  for (const failure of [new TypeError('cells is undefined'), new RangeError('Invalid typed array length: -1')]) {
    await assert.rejects(planned(failure), error => error === failure);
  }
  await assert.rejects(planned(new KernelRefusal('no-density', { cells: 3, groups: 1, dimensions: 2 })), error => error instanceof ActionRefused && error.code === 'kernel-refused');
});

test('a field of the person\'s own is found again for a result made again, by its labels whatever it is called now, else in what the History keeps; deleted, changed or of another kind it is refused with what to do', async t => {
  const n = 300;
  const time = Float32Array.from({ length: n }, (_, cell) => ((cell * 7) % n) / n);
  const X = plantedCounts(n, 'csr').X;
  const samples = Int8Array.from({ length: n }, (_, cell) => (cell >> 2) % 6);
  const page = await openComputePage(t, { dataset: { n, X, genes: [...PASS_GENES], graph: true, obs: { time: array(time, { dtype: '<f4' }), stage: categorical(samples.map(sample => sample % 2), ['a', 'b']), sample: categorical(samples, ['s0', 's1', 's2', 's3', 's4', 's5']) } } });
  loadFieldsOf(t, page);
  const { state } = page;
  /** The labels the History of a page would hold, when it holds any. */
  const kept = [];
  const resolver = createResolver({ state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready', labelsKept: async function* () { yield* kept; } });
  const fresh = (id, params) => resolver.runPlans(methodOf(id), { ...methodOf(id).options.defaults(), ...params }, { pricing: true });
  await ownCopyOf(page, 'cell_type', { name: 'types' });
  await ownCopyOf(page, 'time', { name: 'pushed', values: time });
  await ownCopyOf(page, 'time', { name: 'age', values: Float32Array.from(samples, sample => 30 + 3 * ((sample * 5) % 7)) });
  await page.act('compute.paga', { groups: 'types' });
  // What the runs below read first is made: a plan made again names what is here.
  for (const id of ['diffmap', 'highly-variable-genes']) await page.act(`compute.${id}`, {});
  const compared = { condition: { field: 'stage', reference: 'a', test: 'b' }, sample_key: 'sample' };
  await page.act('compute.condition-enrichment', compared);
  const root = { field: 'types', category: GROUPS[0], cell: null };
  // One a kind of input that reads a field of the cells: the method, what names the field, the field.
  const kinds = [
    ['paga', { groups: 'types', key_added: 'again' }, 'types'],
    ['dpt', { root }, 'types'],
    ['leiden', { restrict_to: { field: 'types', categories: [GROUPS[0], GROUPS[1]] } }, 'types'],
    ['gene-trends', { pseudotime: 'pushed' }, 'pushed'],
    ['value-axes', { x: { type: 'continuous_obs', key: 'time' }, y: { type: 'continuous_obs', key: 'pushed' } }, 'pushed'],
    ['condition-enrichment', { ...compared, covariates: ['age'] }, 'age'],
    ['umap', { init_pos: 'paga', init_paga: 'uns/paga', maxiter: 2 }, 'types'],
  ];
  const refused = code => error => error instanceof ActionRefused && error.code === code;
  for (const [id, params, name] of kinds) {
    const [plan] = (await fresh(id, params)).slice(-1);
    const again = () => resolver.recipePlans({ id: plan.id, recipe: plan.recipe }, () => null);
    const ownOf = plans => Object.values(plans.at(-1).inputs).map(input => input.own ?? Object.values(input.groupsOwn ?? {})[0]).find(own => own !== undefined);
    const read = ownOf([plan]);
    assert.equal(ownOf(await again()).digest, read.digest, id);
    const at = state.obsData.fields.findIndex(field => field.key === name && field._isUserDefined === true);
    // Called otherwise, it is the field still, and is not there under its old name.
    state.renameField('obs', at, 'otherwise');
    const found = ownOf(await again());
    assert.deepEqual([found.digest, found.labels.key], [read.digest, 'otherwise'], id);
    // A graph of its groups is read under the names it has now.
    if (id === 'umap') assert.equal(ownOf(await fresh(id, params)).labels.key, 'otherwise');
    else await assert.rejects(fresh(id, params), error => ['no-such-labeling', 'no-such-numeric-field'].includes(error.code), id);
    state.renameField('obs', at, name);
    // Deleted, a run asked by it says so; what was computed by it is made again of what the History keeps, else refused.
    state.deleteField('obs', at);
    await assert.rejects(fresh(id, params), refused('field-deleted'), id);
    await assert.rejects(again(), refused(id === 'umap' ? 'result-unreadable' : 'rerun-own-field-gone'), id);
    kept.push(read.labels);
    assert.equal(ownOf(await again()).digest, read.digest, id);
    kept.length = 0;
    state.restoreField('obs', at);
    assert.equal(ownOf(await fresh(id, params)).digest, read.digest, id);
  }
  // One of another kind than the option reads.
  await assert.rejects(fresh('paga', { groups: 'pushed' }), refused('field-not-categorical'));
  await assert.rejects(fresh('gene-trends', { pseudotime: 'types' }), refused('field-not-numeric'));
  // A numeric copy holds no values of its own: it is read as the column it copies, one result with it, until that is deleted.
  const place = key => state.obsData.fields.findIndex(field => field.key === key);
  await state.duplicateField('obs', place('time'), { newKey: 'copied' });
  const trends = async pseudotime => (await fresh('gene-trends', { pseudotime })).at(-1);
  assert.equal((await trends('copied')).id, (await trends('time')).id);
  state.deleteField('obs', place('time'));
  await assert.rejects(trends('copied'), refused('field-deleted'));
});
