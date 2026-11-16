/**
 * The pure parts every computation goes through before a number is
 * computed, each held to what it promises:
 *
 * - the option kinds a method's parameters are declared with (`cells`,
 *   `latent`, `graph`, a number or a text that may be nothing): the values
 *   they take, how they read, and the action parameter each derives;
 * - the name and keys of a result (`app/compute/keys.js`): scanpy's keys,
 *   a file's key never replaced, an earlier computed result replaced or kept;
 * - a result's recipe and id (`app/compute/recipe.js`): one id for one set of
 *   values the numbers depend on, finite JSON only;
 * - a run's chain (`app/compute/chain.js`): what is linked, filled, empty and
 *   reused;
 * - `x-array`, which says a string parameter names an array, so a replay on
 *   another dataset names the array made there.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { actionParamsShape, defineAction } from '../assets/js/app/actions/catalog.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { OBS_FIELD_KEY } from '../assets/js/app/actions/definitions/params.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { ARRAY_BY_SLOT, ARRAY_SLOTS, assertActionSchema, schemaProblem, withDefaults } from '../assets/js/app/actions/schema.js';
import { mcpToolOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { CELL_SCOPE_PATTERN, defineOptions, describeValue } from '../assets/js/app/analysis/options/option-schema.js';
import { emptyFill, runChain } from '../assets/js/app/compute/chain.js';
import { decideKeys } from '../assets/js/app/compute/keys.js';
import { defineMethod, elementsOf, keysOf, summaryOf } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { recipeId, recipeOf } from '../assets/js/app/compute/recipe.js';
import { STRUCTURES, structureOf, structuresJson } from '../assets/js/app/compute/structures.js';
import { mapParams, mappingWithArrays } from '../assets/js/app/history/replay.js';
import { FUZZY_GRAPH } from '../assets/js/numerics/programs/fuzzy-graph.js';
import { LEIDEN as LEIDEN_PROGRAM } from '../assets/js/numerics/programs/leiden.js';

const NEIGHBORS = methodOf('neighbors');
const UMAP = methodOf('umap');
const LEIDEN = methodOf('leiden');

test('the option kinds of a computation: the values each takes, how each reads, and the parameter each derives', () => {
  const options = defineOptions({
    id: 'kinds',
    groups: [],
    options: [
      { key: 'cells', kind: 'cells', label: 'Cells', tip: 't', group: 'essentials', default: 'all' },
      { key: 'rep', kind: 'latent', label: 'Latent space', tip: 't', group: 'essentials', default: null, defaultText: 'The mapped one', means: 'An obsm key.' },
      { key: 'graph', kind: 'graph', label: 'Graph', tip: 't', group: 'essentials', default: null },
      { key: 'columns', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns', tip: 't', group: 'essentials', default: null },
      { key: 'scale', kind: 'number', above: 0, label: 'Scale', tip: 't', group: 'essentials', default: 1 },
      { key: 'dimensions', kind: 'number', integer: true, values: [2, 3], label: 'Dimensions', tip: 't', group: 'essentials', default: 2 },
      { key: 'name', kind: 'text', nullable: true, label: 'Name', tip: 't', group: 'essentials', default: null },
    ],
  });
  const refuse = (key, value, context) => options.refuse(key, value, options.defaults(), context);
  // Cells: a word, a page, or the categories of a field.
  for (const value of ['all', 'visible', 'page:Page 1', { field: 'cell_type', categories: ['T cells', 'B cells'] }]) assert.equal(refuse('cells', value), null, JSON.stringify(value));
  for (const value of ['some', 'page:', null, { field: 'cell_type' }, { field: '', categories: ['a'] }, { field: 'f', categories: [] }, { field: 'f', categories: ['a', 'a'] }, { field: 'f', categories: ['a'], more: 1 }]) {
    assert.match(refuse('cells', value), /^Cells must be all, visible/, JSON.stringify(value));
  }
  assert.equal(refuse('cells', 'page:Gone', { cellsRefusal: value => (value === 'page:Gone' ? 'there is no page "Gone"' : null) }), 'Cells: there is no page "Gone"');
  // A latent space and a graph: a key, or nothing for the one the data offers; the open dataset says which keys it has.
  assert.equal(refuse('rep', null), null);
  assert.equal(refuse('rep', 'X_pca'), null);
  assert.match(refuse('rep', ''), /Latent space must be a latent space \(an obsm key\)/);
  assert.match(refuse('graph', 7), /Graph must be a neighbor graph \(an obsp key\)/);
  assert.equal(refuse('rep', 'X_none', { latentRefusal: key => `obsm has no "${key}"` }), 'Latent space: obsm has no "X_none"');
  assert.equal(refuse('graph', 'g', { graphRefusal: () => null }), null);
  // A number that may be nothing, one over a bound it may not reach, one of a few values; a text that may be nothing.
  assert.equal(refuse('columns', null), null);
  assert.match(refuse('columns', 0), /at least 1/);
  assert.match(refuse('scale', 0), /Scale must be more than 0/);
  assert.equal(refuse('scale', 1e-9), null);
  assert.match(refuse('scale', null), /must be a number/);
  assert.match(refuse('dimensions', 4), /Dimensions must be 2 or 3/);
  assert.equal(refuse('name', null), null);
  assert.match(refuse('name', 5), /Name must be text/);
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'boolean', nullable: true, label: 'A', tip: 't', group: 'essentials', default: false }] }), /nullable is true on a number or a text/);

  const said = key => describeValue(options.entry(key), options.defaults()[key]);
  assert.deepEqual(['cells', 'rep', 'graph', 'columns', 'name'].map(said), ['All open cells', 'Automatic', 'Automatic', 'None', 'None']);
  assert.equal(describeValue(options.entry('cells'), 'page:Page 1'), 'Page Page 1');
  assert.equal(describeValue(options.entry('cells'), { field: 'cell_type', categories: ['T cells', 'B cells'] }), 'cell_type: T cells, B cells');
  assert.equal(options.describeDefault('rep'), 'The mapped one');

  // The parameter each derives accepts what the option accepts, and says which array a key names.
  const param = (key, words) => optionParamSchema(options.entry(key), words);
  for (const key of options.keys) assertActionSchema({ ...param(key), default: options.defaults()[key] }, key);
  const cells = param('cells', { labelled: false });
  assert.deepEqual(cells.oneOf[0], { type: 'string', pattern: CELL_SCOPE_PATTERN });
  assert.equal(cells.oneOf[1].properties.field, OBS_FIELD_KEY);
  assert.equal(cells.description, undefined, 'no words of its own where it is not labelled');
  for (const value of ['all', 'page:P', { field: 'f', categories: ['a'] }]) assert.equal(schemaProblem(cells, value), null);
  for (const value of ['none', { field: 'f', categories: [] }, { field: 'f' }]) assert.notEqual(schemaProblem(cells, value), null);
  assert.deepEqual(param('rep', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obsm', description: 'An obsm key.' });
  assert.equal(param('rep').description, 'Latent space: An obsm key.');
  assert.deepEqual(param('graph', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obsp' });
  assert.deepEqual(param('columns', { labelled: false }), { type: ['integer', 'null'], minimum: 1 });
  assert.deepEqual(param('scale', { labelled: false }), { type: 'number', exclusiveMinimum: 0 });
  assert.deepEqual(param('dimensions', { labelled: false }), { type: 'integer', enum: [2, 3] });
  assert.deepEqual(param('name', { labelled: false }), { type: ['string', 'null'], minLength: 1 });
});

test('a method is declared whole or refused by name, and the structures it may write are said once', () => {
  const spec = {
    id: 'example', family: 'clustering', scanpy: 'tl.example', title: 'example clusters', does: 'an example', writes: 'obs example', tip: 'An example.',
    options: [{ key: 'graph', kind: 'graph', label: 'Graph', default: null, scanpy: 'obsp', help: 'The graph.' }],
    inputs: [{ role: 'graph', kind: 'graph', option: 'graph' }],
    outputs: [{ role: 'labels', structure: 'obs.labels', final: true }],
    name: { base: () => 'example', keys: base => ({ labels: base }) },
    kernel: LEIDEN.kernel, recorded: {}, summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
    diagnostics: () => [], describe: () => 'Computed', code: () => 'sc.tl.example(adata)',
    cite: [{ text: 'A paper.', doi: '10.1000/example' }], differsFromScanpy: ['It is an example.'],
  };
  const method = defineMethod(spec);
  assert.equal(method.action, 'compute.example');
  assert.deepEqual(method.options.keys, ['graph', 'cells', 'key_added', 'if_exists', 'show']);
  assert.deepEqual(method.outputs, [{ role: 'labels', slot: 'obs', structure: 'obs.labels', final: true }]);
  assert.deepEqual(method.inputs, [{ role: 'graph', kind: 'graph', slot: 'obsp', option: 'graph', from: null, makes: null }]);
  assert.throws(() => defineMethod({ ...spec, family: 'other' }), /Method 'example': its family is one of/);
  assert.throws(() => defineMethod({ ...spec, options: [...spec.options, { key: 'cells', kind: 'cells', label: 'Cells', default: 'all', scanpy: null, help: 'x' }] }), /every method has the option 'cells'/);
  assert.throws(() => defineMethod({ ...spec, outputs: [{ role: 'labels', structure: 'obs.unknown', final: true }] }), /structure 'obs.unknown', which app\/compute\/structures.js does not list/);
  assert.throws(() => defineMethod({ ...spec, inputs: [{ role: 'graph', kind: 'graph', option: 'missing' }] }), /named by the option 'missing', which the method does not have/);
  assert.throws(() => defineMethod({ ...spec, inputs: [{ role: 'rep', kind: 'latent', option: 'graph' }] }), /is a latent, and its option 'graph' is a graph/);
  assert.throws(() => defineMethod({ ...spec, name: { base: () => 'example', keys: () => ({}) } }), /gives no key for its output 'labels'/);
  assert.throws(() => defineMethod({ ...spec, cite: [{ text: 'A paper.', doi: 'none' }] }), /cite lists what to cite/);
  assert.throws(() => defineMethod({ ...spec, extra: 1 }), /unknown part 'extra'/);
  // What a kernel answers is held to what the method declares.
  assert.throws(() => summaryOf(method, { resolved: {}, shape: {}, summaries: [{ vertices: 3, edgeless: 0, clusters0: 1, quality0: 0 }], about: { labels: { sizes: [3] } } }), /gives the summary number 'clusters', which its summary does not list/);
  assert.throws(() => elementsOf({ ...method, kernel: { elements: () => ({}) } }, { keys: { labels: 'example' } }), /says nothing of what the output 'labels' holds/);

  assert.equal(structureOf('obs.labels'), STRUCTURES['obs.labels']);
  assert.throws(() => structureOf('obs.none'), /There is no structure 'obs.none'/);
  for (const method of METHODS) for (const output of method.outputs) assert.equal(output.slot, STRUCTURES[output.structure].slot);
  assert.deepEqual(Object.keys(JSON.parse(structuresJson()).structures), Object.keys(STRUCTURES));
});

/** The keys in use, from lists of `slot/key`: the file's, and the computed ones each with its result. */
const taken = (file = [], computed = {}) => ({
  file: (slot, key) => file.includes(`${slot}/${key}`),
  computed: (slot, key) => computed[`${slot}/${key}`] ?? null,
});
const keysFor = (method, options, inUse) => decideKeys({ method, params: { ...method.options.defaults(), ...options }, taken: inUse });

test('the name and keys of a result: scanpy\'s keys, a file\'s key never replaced, a computed one replaced or kept', () => {
  // The usual names, as scanpy writes them.
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken()), { refusal: null, name: 'neighbors', keys: { distances: 'distances', connectivities: 'connectivities', neighbors: 'neighbors' }, replaces: [] });
  assert.deepEqual(keysFor(NEIGHBORS, { key_added: 'near' }, taken()).keys, { distances: 'near_distances', connectivities: 'near_connectivities', neighbors: 'near' });
  assert.deepEqual(keysFor(NEIGHBORS, { key_added: 'neighbors' }, taken()).keys, { distances: 'neighbors_distances', connectivities: 'neighbors_connectivities', neighbors: 'neighbors' }, 'a name given is a prefix, whatever it is: scanpy\'s key_added');
  assert.deepEqual(keysFor(UMAP, {}, taken()).keys, { embedding: 'X_umap', umap: 'umap' });
  assert.deepEqual(keysFor(UMAP, { n_components: 3 }, taken()).keys, { embedding: 'X_umap_3d', umap: 'umap_3d' });
  assert.deepEqual(keysFor(UMAP, { key_added: 'X_mine' }, taken()).keys, { embedding: 'X_mine', umap: 'X_mine' }, 'a given name is the key of both, as scanpy\'s key_added');
  assert.deepEqual(keysFor(LEIDEN, {}, taken()).keys, { labels: 'leiden', leiden: 'leiden' });
  assert.deepEqual(keysFor(LEIDEN, { resolution: 0.5 }, taken()).keys, { labels: 'leiden_r0.5', leiden: 'leiden_r0.5' });
  assert.deepEqual(keysOf(LEIDEN, { ...LEIDEN.options.defaults(), resolution: 2 }), { labels: 'leiden_r2', leiden: 'leiden_r2' });

  // A key the file stores is never replaced: the usual name takes the first number no key of the file has, in every slot it writes.
  assert.equal(keysFor(LEIDEN, {}, taken(['obs/leiden'])).name, 'leiden_2');
  assert.equal(keysFor(LEIDEN, {}, taken(['uns/leiden', 'obs/leiden_2'])).name, 'leiden_3', 'a key of any slot it writes moves the name');
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken(['obsp/connectivities'])).keys, { distances: 'neighbors_2_distances', connectivities: 'neighbors_2_connectivities', neighbors: 'neighbors_2' });
  assert.deepEqual(keysFor(UMAP, {}, taken(['obsm/X_umap'])).keys, { embedding: 'X_umap_2', umap: 'umap_2' });
  // A name the person gave that the file stores is refused, with the one that is free.
  assert.deepEqual(keysFor(LEIDEN, { key_added: 'cell_type' }, taken(['obs/cell_type', 'obs/cell_type_2'])), {
    refusal: 'The file stores obs[\'cell_type\'], and a computed result never replaces what the file stores: give another name (cell_type_3 is free).',
  });
  assert.match(keysFor(LEIDEN, { key_added: 'a/b' }, taken()).refusal, /The obs key 'a\/b' contains a character/);

  // Among computed keys the person says: replace (each mounted element under a key it writes), or keep both.
  const computed = { 'obs/leiden': 'result-a', 'uns/leiden': 'result-a', 'obs/leiden_2': 'result-b' };
  assert.deepEqual(keysFor(LEIDEN, {}, taken([], computed)), {
    refusal: null, name: 'leiden', keys: { labels: 'leiden', leiden: 'leiden' },
    replaces: [{ slot: 'obs', key: 'leiden', result: 'result-a' }, { slot: 'uns', key: 'leiden', result: 'result-a' }],
  });
  assert.deepEqual(keysFor(LEIDEN, { if_exists: 'keep' }, taken([], computed)), { refusal: null, name: 'leiden_3', keys: { labels: 'leiden_3', leiden: 'leiden_3' }, replaces: [] });
  assert.equal(keysFor(LEIDEN, { key_added: 'leiden', if_exists: 'keep' }, taken([], computed)).name, 'leiden_3');
  // A step run again on a file that stores the usual key replaces what it made there, and does not add another.
  const onFile = taken(['obs/leiden'], { 'obs/leiden_2': 'result-b', 'uns/leiden_2': 'result-b' });
  assert.deepEqual(keysFor(LEIDEN, {}, onFile).replaces, [{ slot: 'obs', key: 'leiden_2', result: 'result-b' }, { slot: 'uns', key: 'leiden_2', result: 'result-b' }]);
  assert.equal(keysFor(LEIDEN, { if_exists: 'keep' }, onFile).name, 'leiden_3');
  // One key of several taken: only that element is replaced.
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken([], { 'obsp/distances': 'result-c' })).replaces, [{ slot: 'obsp', key: 'distances', result: 'result-c' }]);
});

test('a recipe is what the numbers depend on, in one form, and its id is one for one recipe', async () => {
  const shape = { cells: 50_000, width: 30 };
  const recipe = options => {
    const params = { ...NEIGHBORS.options.defaults(), ...options };
    return recipeOf({
      method: NEIGHBORS, resolved: NEIGHBORS.kernel.resolve(params, shape), scope: { cells: null, n: shape.cells },
      inputs: { rep: { key: 'X_pca', from: { file: 'file-key' } } }, keys: decideKeys({ method: NEIGHBORS, params, taken: taken() }).keys,
    });
  };
  /** The same value with every record's keys in the opposite order. */
  const reversed = value => (Array.isArray(value) ? value.map(reversed)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value);
  const usual = recipe({});
  assert.deepEqual(Object.keys(usual), ['method', 'params', 'inputs', 'scope', 'seed', 'keys']);
  assert.deepEqual(usual.inputs, [{ role: 'rep', slot: 'obsm', key: 'X_pca', modality: null, from: { file: 'file-key' }, columns: null }]);
  assert.deepEqual(recipe({ n_pcs: 10 }).inputs[0].columns, [0, 10]);
  assert.deepEqual(usual.scope, { cells: null, n: 50_000 });
  const id = await recipeId(usual);
  assert.match(id, /^[0-9a-f]{64}$/);
  // How the options were given, shown or named leaves the recipe as it is: the same result, made once.
  assert.equal(await recipeId(recipe({ show: true, if_exists: 'keep', cells: 'visible' })), id, 'what is not a value the numbers depend on is not in it');
  assert.deepEqual(Object.keys(reversed(usual)), Object.keys(usual).reverse());
  assert.equal(await recipeId(reversed(usual)), id, 'the order of its keys is not part of it');
  for (const other of [recipe({ n_neighbors: 16 }), recipe({ random_state: 1 }), recipe({ key_added: 'near' }), { ...usual, scope: { cells: 'digest', n: 50_000 } }, { ...usual, inputs: [{ ...usual.inputs[0], from: { result: 'a'.repeat(64) } }] }]) {
    assert.notEqual(await recipeId(other), id);
  }
  // An input a later method follows takes the columns it is told; a recipe is finite JSON.
  const umap = recipeOf({
    method: UMAP, resolved: UMAP.kernel.resolve(UMAP.options.defaults(), { cells: 100, width: 10 }), scope: { cells: null, n: 100 }, keys: keysOf(UMAP, UMAP.options.defaults()),
    inputs: { graph: { key: 'connectivities', from: { result: id } }, rep: { key: 'X_pca', from: { file: 'file-key' }, columns: [0, 10] } },
  });
  assert.deepEqual(umap.inputs.map(input => [input.role, input.slot, input.from, input.columns]), [['graph', 'obsp', { result: id }, null], ['rep', 'obsm', { file: 'file-key' }, [0, 10]]]);
  // Every option the numbers depend on is in the recipe: a layout from another learning rate is another result.
  const slower = { ...umap, params: UMAP.kernel.resolve({ ...UMAP.options.defaults(), alpha: 0.5 }, { cells: 100, width: 10 }).params };
  assert.deepEqual([umap.params.alpha, slower.params.alpha], [1, 0.5]);
  assert.notEqual(await recipeId(slower), await recipeId(umap));
  assert.throws(() => recipeOf({ method: UMAP, resolved: UMAP.kernel.resolve(UMAP.options.defaults(), { cells: 100, width: 10 }), scope: { cells: null, n: 100 }, keys: {}, inputs: { graph: { key: 'g', from: { file: 'f' } } } }), /needs its input 'rep'/);
  await assert.rejects(async () => recipeId({ ...usual, params: { ...usual.params, delta: Infinity } }), /finite numbers: recipe.params.delta is Infinity/);
  await assert.rejects(async () => recipeId({ ...usual, seed: undefined }), /recipe.seed is undefined/);
  await assert.rejects(async () => recipeId({ ...usual, scope: { cells: new Uint32Array(2), n: 2 } }), /recipe.scope.cells is a typed array/);
});

test('a run\'s chain: a method that needs another reads its arrays where they lie, a stored graph is handed over, a kept result computes nothing', async () => {
  const shape = { cells: 900, width: 12 };
  const entry = (method, more = {}) => ({ method, resolved: method.kernel.resolve(method.options.defaults(), shape), shape, ...more });
  const feeds = { graph: { method: 0, output: 'connectivities' } };

  // Neighbors, then the clusters and the layout of its graph: three history steps, one chain.
  const { steps, methods: [neighbors, leiden, umap] } = runChain([entry(NEIGHBORS), entry(LEIDEN, { feeds }), entry(UMAP, { feeds })]);
  assert.deepEqual([neighbors.steps, leiden.steps, umap.steps], [[0, 1], [2], [3]]);
  assert.equal(steps[1].program, FUZZY_GRAPH);
  assert.deepEqual(neighbors.fills, [{ role: 'rep', part: 'values', step: 0, input: 'latent' }]);
  assert.deepEqual(steps[2].links, { indptr: { step: 1, output: 'indptr' }, indices: { step: 1, output: 'indices' }, data: { step: 1, output: 'data' } });
  assert.deepEqual(leiden.fills, [], 'nothing of a graph the run made is read from storage');
  // A made graph has no weights of cells to themselves: that part, and the subset no one names, are handed over empty.
  assert.deepEqual(leiden.empties, [{ step: 2, input: 'selfWeight' }, { step: 2, input: 'subset' }]);
  assert.deepEqual(steps[2].inputLengths, { selfWeight: 0, subset: 0 });
  // The layout reads the graph in place and the latent from whoever opened the chain.
  assert.deepEqual(Object.keys(steps[3].links).sort(), ['data', 'indices', 'indptr']);
  assert.deepEqual(umap.fills, [{ role: 'rep', part: 'values', step: 3, input: 'latent' }]);
  assert.deepEqual(umap.gives, { embedding: { step: 3, parts: { values: 'positions' } } });

  // A graph the file stores, or a result already kept: every part is handed over, the diagonal apart.
  const stored = { ...shape, entriesMost: 20_000 };
  const { steps: [alone], methods: [own] } = runChain([{ ...entry(LEIDEN), shape: stored }]);
  assert.equal(alone.program, LEIDEN_PROGRAM);
  assert.deepEqual(own.fills.map(fill => [fill.part, fill.input]), [['indptr', 'indptr'], ['indices', 'indices'], ['data', 'data'], ['diagonal', 'selfWeight']]);
  assert.deepEqual(alone.inputLengths, { indptr: 901, indices: 20_000, data: 20_000, selfWeight: 900, subset: 0 });
  assert.deepEqual(own.empties, [{ step: 0, input: 'subset' }]);
  const { steps: afterKept, methods: [kept, later] } = runChain([entry(NEIGHBORS, { reuse: true }), { ...entry(LEIDEN, { feeds }), shape: stored }]);
  assert.deepEqual(kept, { method: 'neighbors', reuse: true, steps: [], fills: [], empties: [], gives: {} });
  assert.equal(afterKept.length, 1);
  assert.equal(later.fills.length, 4, 'a kept result is read like any stored array');

  // What the run cannot be is said: a graph handed over with no size, a method read before it is made.
  assert.throws(() => runChain([entry(LEIDEN)]), /its engine input 'indices' is handed over, so the run says how many elements it holds at most/);
  assert.throws(() => runChain([entry(LEIDEN, { feeds }), entry(NEIGHBORS)]), /reads its input 'graph' from a method that is not before it in the run/);
  assert.throws(() => runChain([entry(NEIGHBORS), entry(LEIDEN, { feeds: { graph: { method: 0, output: 'neighbors' } } })]), /which that method's kernel does not give/);

  // An empty input is filled with no element of its type.
  const empty = new SharedArrayBuffer(0);
  await emptyFill({ type: 'f32', length: 0, row: 1, shared: { buffer: empty, byteOffset: 0 } }, null);
});

test('x-array: a string that names an array says its slot, changes no value, and follows the keys a replay made', () => {
  for (const slot of ARRAY_SLOTS) assertActionSchema({ type: ['string', 'null'], 'x-array': slot }, slot);
  assert.throws(() => assertActionSchema({ type: 'integer', 'x-array': 'obs' }, 'p'), /x-array annotates a string with the slot/);
  assert.throws(() => assertActionSchema({ type: 'string', 'x-array': 'cells' }, 'p'), /one of obs, var, obsm/);
  assert.deepEqual(actionParamsShape({ type: 'string', minLength: 1, 'x-array': 'obs' }), { type: 'string', minLength: 1 }, 'saying which array a string names is no new version of a parameter');

  const catalog = getActionCatalog();
  // No tool carries the annotation: an agent reads the parameter's own words.
  const leiden = catalog.get('compute.leiden');
  assert.equal(JSON.stringify(mcpToolOf({ ...leiden, tool: 'compute_leiden' })).includes('x-array'), false);
  assert.equal(leiden.params.properties.graph['x-array'], 'obsp');
  assert.equal(catalog.get('compute.neighbors').params.properties.use_rep['x-array'], 'obsm');
  assert.equal(catalog.get('mapping.set').params.properties.knn['x-array'], 'obsp');
  assert.equal(catalog.get('mapping.set').params.properties.latent['x-array'], 'obsm');

  // On another dataset a replay's neighbors wrote neighbors_2 (the file stores connectivities) and its clusters leiden_2:
  // the later steps of that replay name what it made, each in its own slot.
  let mapping = mappingWithArrays(null,
    { arrays: [{ slot: 'obsp', key: 'distances' }, { slot: 'obsp', key: 'connectivities' }, { slot: 'uns', key: 'neighbors' }] },
    { arrays: [{ slot: 'obsp', key: 'neighbors_2_distances' }, { slot: 'obsp', key: 'neighbors_2_connectivities' }, { slot: 'uns', key: 'neighbors_2' }] });
  mapping = mappingWithArrays(mapping, { arrays: [{ slot: 'obs', key: 'leiden' }, { slot: 'uns', key: 'leiden' }] }, { arrays: [{ slot: 'obs', key: 'leiden_2' }, { slot: 'uns', key: 'leiden_2' }] });
  const recorded = withDefaults(leiden.params, { graph: 'connectivities', resolution: 2, cells: { field: 'leiden', categories: ['3'] } });
  const here = mapParams(leiden, recorded, mapping);
  assert.equal(here.graph, 'neighbors_2_connectivities');
  assert.deepEqual(here.cells, { field: 'leiden_2', categories: ['3'] });
  assert.deepEqual({ ...here, graph: null, cells: null }, { ...recorded, graph: null, cells: null }, 'nothing else of the step changes');
  assert.equal(mapParams(catalog.get('mapping.set'), { knn: 'connectivities', latent: 'connectivities' }, mapping).knn, 'neighbors_2_connectivities');
  assert.equal(mapParams(catalog.get('mapping.set'), { knn: 'connectivities', latent: 'connectivities' }, mapping).latent, 'connectivities', 'a pair holds for its slot alone');
  // A result is named by its slot and key together: removing or reading "obsp/connectivities" there names what the replay made here.
  const remove = catalog.get('compute.remove');
  assert.equal(remove.params.properties.result['x-array'], ARRAY_BY_SLOT);
  assert.equal(catalog.get('compute.result').params.properties.result['x-array'], ARRAY_BY_SLOT);
  assert.deepEqual(mapParams(remove, { result: 'obsp/connectivities', with_dependents: true }, mapping), { result: 'obsp/neighbors_2_connectivities', with_dependents: true });
  assert.deepEqual(mapParams(remove, { result: 'obs/leiden', with_dependents: false }, mapping), { result: 'obs/leiden_2', with_dependents: false });
  assert.deepEqual(mapParams(remove, { result: 'obsm/connectivities', with_dependents: false }, mapping), { result: 'obsm/connectivities', with_dependents: false }, 'a key of another slot is another array');
  // The options every method has carry their words for people (`x-doc`), and no tool carries them.
  for (const key of ['cells', 'key_added', 'if_exists', 'show']) {
    const param = leiden.params.properties[key];
    assert.ok(typeof param['x-doc'] === 'string' && param['x-doc'].length > 40 && param.description === undefined, key);
  }
  // A method's own option that says nothing more to an agent than its name does the same; one that does keeps those words.
  assert.equal(leiden.params.properties.n_iterations['x-doc'], LEIDEN.options.entry('n_iterations').help);
  assert.equal(leiden.params.properties.n_iterations.description, undefined);
  assert.deepEqual([leiden.params.properties.graph.description, leiden.params.properties.graph['x-doc']], [LEIDEN.options.entry('graph').means, undefined]);
  assert.equal(JSON.stringify(mcpToolOf({ ...leiden, tool: 'compute_leiden' })).includes('x-doc'), false);
  assert.deepEqual(actionParamsShape({ type: 'boolean', 'x-doc': 'Words.' }), { type: 'boolean' });
  assert.throws(() => assertActionSchema({ type: 'boolean', description: 'a', 'x-doc': 'b' }, 'p'), /x-doc is the words of a parameter that has no description/);
  // A definition whose schema the catalog checks may carry it (a string alone).
  assert.doesNotThrow(() => defineAction({
    type: 'example.named', title: 'An example', summary: 'x', group: 'Example', reads: [], effect: 'view', touches: ['settings'],
    params: { type: 'object', additionalProperties: false, properties: { column: OBS_FIELD_KEY } }, describe: () => 'x', code: () => 'x',
  }));
});
