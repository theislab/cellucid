/**
 * How computed results travel in a session file
 * (`app/session/history-file.js` `manifest.computed`,
 * `share-scope.js` `carriedComputed`, `session-serializer.js`
 * `computedSource` and `keepCarried`).
 *
 * - The file: every result its values mount is listed with its elements;
 *   the values of the ones it carries are ordinary `array` chunks on the
 *   scope's rows, read back as the computed store takes an element; a file
 *   written again from what was read is the same bytes; a result that
 *   travels as its recipe has no array.
 * - The choice: Results decides the results a person asked for,
 *   Intermediates what was computed on the way; steps only name none; a
 *   result the writing browser does not hold travels as its recipe whatever
 *   was chosen.
 * - Untrusted input: an array the file lacks, the cells of a scope under
 *   another digest and a result named by steps only are refused as damage.
 * - Two browsers: results kept in one dataset's computed store are written
 *   by the reader's own calls, put into another store before a mount of
 *   them, mounted as made with the same values, and written again as the
 *   same bytes; a recipe-only result is mounted not made with its scope
 *   known; an id that is not its recipe's is refused.
 *
 * Without it a session would restore the names of computed data and none
 * of its values, or values under a name they were not computed for.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { readFileSync } from 'node:fs';

import { HISTORY_GOLDEN_EXPECTED_PATH, goldenSession } from '../scripts/generate-history-golden.mjs';
import { GENES } from '../scripts/history-golden-dataset.mjs';
import { createBy, createHistory } from '../assets/js/app/history/model.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { EMPTY_COMPUTED, withResult } from '../assets/js/app/compute/computed-value.js';
import { recipeId } from '../assets/js/app/compute/recipe.js';
import { outputsOf } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { DOMAIN_IDS } from '../assets/js/app/actions/domains.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { readBundle } from '../assets/js/app/session/bundle/reader.js';
import { writeBundle } from '../assets/js/app/session/bundle/writer.js';
import { namedComputed, openHistoryFile, readHistoryFile, readHistoryFileManifest, staleOf, valuesAtStep, writeHistoryFile } from '../assets/js/app/session/history-file.js';
import { computedSource, keepCarried } from '../assets/js/app/session/session-serializer.js';
import { SAVE_DEFAULTS, SHARE_DEFAULTS, STATE_DEFAULTS, carriedComputed, shareHistory } from '../assets/js/app/session/share-scope.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { cellSetDigest } from '../assets/js/data/cell-identity.js';
import { geneOrderDigest } from '../assets/js/data/anndata/var-axes.js';
import { CARRY_BOTH, sessionOf } from './helpers/computed-session.mjs';
import { describeTwins, pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import './helpers/anndata-reader-in-process.mjs';

const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const expected = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));

/** The golden history written as its generator writes it. */
async function goldenFile() {
  const session = await goldenSession();
  const history = { activeHistory: session.activeHistory, histories: session.histories };
  const blob = await writeHistoryFile({
    header: session.header, app: session.app, actions: session.actions, scope: session.scope, history, stale: session.stale,
    valueOf: hash => session.values.get(hash), computed: session.computed,
  });
  return { session, history, blob };
}

test('a file lists every computed result its values mount; the values it carries are array chunks, read back as the store takes them, and written again as the same bytes', async () => {
  const { session, history, blob } = await goldenFile();
  const manifest = await readHistoryFileManifest(blob);
  const { results, scopes } = manifest.computed;
  assert.deepEqual(results.map(result => result.id), [...results.map(result => result.id)].sort(), 'by id');
  assert.deepEqual(new Map(results.map(result => [result.id, result.code])), new Map(expected.computed.results.map(result => [result.id, result.code])), 'each by the code its state names');
  const carried = results.filter(result => result.elements[0].arrays !== null);
  const recipes = results.filter(result => result.elements[0].arrays === null);
  // The golden's results: each carried, but those the writing store did not hold (the second clustering of the branch
  // of computations, t-SNE's quality), which travel as their recipes.
  assert.equal(carried.length, expected.computed.results.filter(result => result.carried).length);
  const notCarried = expected.computed.results.filter(result => !result.carried);
  assert.deepEqual(recipes.map(result => result.id), notCarried.map(result => result.id).sort(), 'the results the writing store did not hold travel as their recipes');
  assert.deepEqual(recipes.map(result => result.elements.map(({ slot, key, literals }) => [`${slot}/${key}`, literals])),
    recipes.map(result => notCarried.find(each => each.id === result.id).keys.map(name => [name, null])));
  // Every element the tips mount: what every tip applied in order leaves, those a later result replaced under the same
  // keys (the cut's leiden_R) and those an apply took off the object (the dendrogram of the groups the cut refined).
  assert.deepEqual(carried.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`)).sort(), [
    ...Object.keys(expected.computed.elements), ...Object.values(expected.computed.replaced).flatMap(Object.keys),
    ...Object.values(expected.computed.removed).flatMap(Object.keys),
  ].sort());
  // One scope, every result on it but the one of every cell (a scope of no digest); its cells among the first
  // chunks, the values with the rest (the head mounts none).
  const [scope] = Object.keys(scopes);
  assert.equal(scope, expected.computed.scope.digest);
  assert.deepEqual(results.map(result => result.scope), results.map(result => expected.computed.results.find(each => each.id === result.id).scope));
  const chunkOf = digest => manifest.chunks.find(chunk => chunk.kind === 'array' && chunk.digest === digest);
  assert.equal(chunkOf(scopes[scope]).priority, 'eager');
  assert.equal(chunkOf(scopes[scope]).encoding, 'cell-set');
  const named = carried.flatMap(result => result.elements.flatMap(element => Object.values(element.arrays)));
  // An array chunk for each array of each element as the store holds it (a graph's three, a column's values, a
  // nullable column's values and mask, a record's arrays); a record of JSON alone names none.
  let arrays = 0;
  for (const result of carried) for (const element of result.elements) arrays += Object.keys((await session.computed.read(result.id, element)).parts).length;
  assert.equal(named.length, arrays);
  for (const digest of named) assert.equal(chunkOf(digest).priority, 'lazy');

  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const eager = await file.readEager();
  assert.deepEqual([...eager.computed.scopes.keys()], [scope]);
  assert.equal(cellSetDigest(session.header.datasetFingerprint.cellCount, eager.computed.scopes.get(scope)), scope);
  assert.deepEqual(eager.computed.results, []);
  const rest = await file.readRest();
  assert.deepEqual(rest.computed.results.map(result => result.id), carried.map(result => result.id));
  // Each element as the store answers it: its literals, and each part an array.
  for (const result of rest.computed.results) {
    for (const element of result.elements) {
      const { parts, literals } = await session.computed.read(result.id, element);
      assert.deepEqual(element.literals, literals, `${element.slot}/${element.key}`);
      assert.deepEqual(Object.keys(element.parts), Object.keys(parts));
      for (const [part, array] of Object.entries(parts)) {
        assert.equal(element.parts[part].constructor, array.constructor, `${element.key} ${part}`);
        assert.deepEqual(element.parts[part], array, `${element.key} ${part}`);
      }
    }
  }
  // Written again from what was read: the same file.
  const values = new Map([...eager.values, ...rest.values]);
  const read = new Map(rest.computed.results.map(result => [result.id, new Map(result.elements.map(element => [`${element.slot}/${element.key}`, element]))]));
  const again = await writeHistoryFile({
    header: session.header, app: session.app, actions: session.actions, scope: session.scope, history, stale: staleOf(manifest), valueOf: hash => values.get(hash),
    computed: {
      results: results.map(result => ({
        id: result.id, code: result.code, scope: result.scope, shown: false, carry: result.elements[0].arrays !== null,
        elements: result.elements.map(({ slot, key, modality, role }) => ({ slot, key, modality, role })),
      })),
      scopes: Object.fromEntries(eager.computed.scopes), genes: rest.computed.genes,
      read: async (id, element) => {
        const held = read.get(id).get(`${element.slot}/${element.key}`);
        return { parts: held.parts, literals: held.literals };
      },
    },
  });
  assert.deepEqual(await bytesOf(again), await bytesOf(blob));

  // Values stored by gene go to a dataset that lists the same genes in the same order; elsewhere the results that hold some
  // stay their recipes, and the others go as they are.
  assert.deepEqual(rest.computed.genes, { X: geneOrderDigest(GENES) });
  const said = new Map([...values.values()].flatMap(value => value?.results ?? []).map(result => [result.id, { method: result.method, recipe: result.recipe, summary: result.summary }]));
  const takenBy = async names => {
    const taken = [];
    const store = { geneOrder: async () => (names === null ? null : geneOrderDigest(names)), computedClaim: async id => { taken.push(id); return { record: {} }; } };
    return [await keepCarried(store, rest.computed, said, null), taken];
  };
  const every = rest.computed.results.map(result => result.id);
  const others = rest.computed.results.filter(result => !result.elements.some(element => element.slot === 'var' || element.slot === 'varm')).map(result => result.id);
  assert.ok(others.length > 0 && others.length < every.length);
  assert.deepEqual(await takenBy(GENES), [0, every]);
  assert.deepEqual(await takenBy(GENES.map(name => `${name}-1`)), [0, every], 'names a writer made unique');
  for (const names of [[...GENES].reverse(), GENES.slice(1), null]) assert.deepEqual(await takenBy(names), [every.length - others.length, others]);
});

test('Results decides the results a person asked for, Intermediates what was computed on the way; steps only name none', async () => {
  const session = await goldenSession();
  const active = session.histories.find(history => history.id === session.activeHistory);
  const snapshot = { dataset: active.dataset, activeHistory: session.activeHistory, histories: session.histories };
  const share = async (choice, shown = valuesAtStep(active.steps, active.headId)) => shareHistory({
    snapshot, shown, choice, valueOf: hash => session.values.get(hash), catalog: session.catalog,
    newHistoryId: () => 't-77777777-7777-4777-8777-777777777777', now: Date.UTC(2026, 10, 4),
  });
  const recipeOf = new Map();
  for (const value of session.values.values()) for (const result of value?.results ?? []) recipeOf.set(result.id, result);
  const labelOf = id => `${recipeOf.get(id).method}${recipeOf.get(id).elements.some(element => element.key.includes('r0.5')) ? ' 0.5' : ''}`;
  const carriedOf = shared => Object.fromEntries(shared.computed.results.map(result => [labelOf(result.id), result.carry]));
  // A result a person asked for writes an output its method declares final at its recipe (a clustering, an
  // embedding); one computed on the way writes none (the neighbor graphs, t-SNE's own among them, PCA, the diffusion
  // maps). Save keeps both; a Share keeps the results and leaves the intermediates to their recipes; either may be turned.
  const asked = new Map([...recipeOf.values()].map(result => [labelOf(result.id), outputsOf(methodOf(result.method), result.recipe.params).some(output => output.final)]));
  assert.ok([...asked.values()].includes(true) && [...asked.values()].includes(false), 'the golden holds results asked for and intermediates');
  const carried = (results, intermediates) => Object.fromEntries([...asked].map(([label, final]) => [label, final ? results : intermediates]));
  assert.deepEqual(carriedOf(await share(SAVE_DEFAULTS)), carried(true, true));
  assert.deepEqual(carriedOf(await share({ ...SAVE_DEFAULTS, intermediates: 'recompute' })), carried(true, false));
  assert.deepEqual(carriedOf(await share({ ...SAVE_DEFAULTS, results: 'recompute' })), carried(false, true));
  const everyBranch = { ...SHARE_DEFAULTS, branches: null };
  assert.deepEqual(carriedOf(await share(everyBranch)), carried(true, false));
  assert.equal((await share(everyBranch)).scope.intermediates, 'recompute');
  // The branches a Share holds by default (main and shown) hold no computation here.
  assert.deepEqual((await share(SHARE_DEFAULTS)).computed, { results: [], scopes: [] });
  const steps = await share({ ...SAVE_DEFAULTS, content: 'steps', intermediates: 'include' });
  assert.deepEqual(steps.computed, { results: [], scopes: [] });
  assert.equal(steps.scope.intermediates, 'recompute');
  // A state: what is shown now. At the tip of the computations, every result it mounts, each shown.
  assert.deepEqual((await share(STATE_DEFAULTS)).computed, { results: [], scopes: [] });
  const tip = valuesAtStep(active.steps, active.branches.find(branch => branch.name === 'Computed').tip);
  const state = await share(STATE_DEFAULTS, tip);
  assert.deepEqual(carriedOf(state), { neighbors: false, leiden: true, umap: true, 'leiden 0.5': true });
  assert.ok(state.computed.results.every(result => result.shown));
  assert.equal(state.computed.scopes.length, 1);
  // What the writing browser does not hold travels as its recipe, whatever was chosen; nothing is read for it.
  // The browser holds every result but the first UMAP.
  const missing = expected.computed.results.find(result => result.keys.includes('obsm/X_umap_2')).id;
  const kept = await carriedComputed((await share(SAVE_DEFAULTS)).computed, {
    record: async (id, code) => (id === missing ? null : { code, elements: [{ slot: 'obs', key: 'k', modality: null, role: 'final' }] }),
    read: async () => { throw new Error('read for nothing'); },
    scopeCells: async () => Uint32Array.of(1, 2),
  });
  assert.deepEqual(kept.results.map(result => [result.id, result.carry]).sort(), expected.computed.results.map(result => [result.id, result.id !== missing]).sort());
  assert.deepEqual(kept.results.find(result => result.id === missing).elements.map(element => element.key), ['X_umap_2', 'umap_2']);
  // A history that names a result needs somewhere to read its scope from; one that names none needs nothing.
  await assert.rejects(carriedComputed((await share(SAVE_DEFAULTS)).computed, null), { code: 'share-computed-dataset-closed' });
  await assert.rejects(carriedComputed((await share(SAVE_DEFAULTS)).computed, { record: async () => null, read: null, scopeCells: async () => null }), { code: 'share-computed-cells-unknown' });
  assert.deepEqual(await carriedComputed({ results: [], scopes: [] }, null), { results: [], scopes: {}, genes: {}, read: null });
});

test('an array a notebook pushed travels with its values whatever is chosen, since nothing computes it again; steps only name none', async () => {
  const result = (method, slot, key, role) => ({
    id: `${method}-${key}`.padEnd(64, '0'), code: resultCode(method), method, asked: null, summary: { cells: 4 },
    recipe: { method, params: {}, inputs: [], scope: { cells: null, n: 4 }, seed: null, keys: {} },
    elements: [{ slot, key, modality: null, role, structure: `${slot}.x`, digest: 'd'.repeat(64), about: {} }],
  });
  const value = [result('pushed', 'obsm', 'X_given', 'final'), result('pushed', 'obsp', 'given_graph', 'final'), result('umap', 'obsm', 'X_umap', 'final'), result('neighbors', 'obsp', 'distances', 'intermediate')]
    .reduce(withResult, EMPTY_COMPUTED);
  const values = new Map();
  const roots = {};
  for (const domain of DOMAIN_IDS) {
    roots[domain] = await hashValue(domain === 'computed' ? value : null);
    values.set(roots[domain], domain === 'computed' ? value : null);
  }
  const tree = createHistory({
    id: 't-22222222-2222-4222-8222-222222222222', name: 'Pushed', dataset: { id: 'd', name: 'D', cellOrder: null },
    createdAt: Date.UTC(2026, 10, 4), by: createBy({ origin: 'user' }), rootValues: roots,
  });
  const history = { activeHistory: tree.id, histories: [tree] };
  const carried = scope => Object.fromEntries(namedComputed(history, hash => values.get(hash), scope).results.map(each => [each.elements[0].key, each.carry]));
  assert.deepEqual(carried({ content: 'history', results: 'include', intermediates: 'include' }), { X_given: true, given_graph: true, X_umap: true, distances: true });
  assert.deepEqual(carried({ content: 'history', results: 'recompute', intermediates: 'recompute' }), { X_given: true, given_graph: true, X_umap: false, distances: false });
  assert.deepEqual(carried({ content: 'state', results: 'recompute', intermediates: 'recompute' }), { X_given: true, given_graph: true, X_umap: false, distances: false });
  assert.deepEqual(namedComputed(history, hash => values.get(hash), { content: 'steps', results: 'recompute', intermediates: 'recompute' }), { results: [], scopes: [] });
  // One this browser does not hold travels as its record all the same: a save reads what is here.
  const kept = await carriedComputed(namedComputed(history, hash => values.get(hash), { content: 'history', results: 'recompute', intermediates: 'recompute' }), {
    record: async () => null, read: async () => { throw new Error('read for nothing'); }, scopeCells: async () => null,
  });
  assert.deepEqual(kept.results.map(each => each.carry), [false, false, false, false]);
});

/** A file's manifest and chunks, to write it again changed. */
async function chunksOf(blob) {
  const { manifest, chunkStream } = await readBundle(blob, { signal: null, onProgress: null });
  const chunks = [];
  for await (const chunk of chunkStream) chunks.push(chunk.bytes);
  return { manifest, chunks };
}

test('what a file says of its computed results is checked before it is believed', async () => {
  const { blob } = await goldenFile();
  const { manifest, chunks } = await chunksOf(blob);
  const refusal = async changed => {
    try {
      await readHistoryFile(await writeBundle({ manifest: changed, chunks }));
    } catch (error) {
      return error.message;
    }
    return null;
  };
  const withComputed = change => {
    const computed = structuredClone(manifest.computed);
    change(computed);
    return { ...manifest, computed };
  };
  const first = manifest.computed.results.findIndex(result => result.elements[0].arrays !== null);
  assert.equal(await refusal(manifest), null);
  assert.match(await refusal(withComputed(computed => { computed.results[first].elements[0].arrays.extra = `Float32Array:4:${'0'.repeat(64)}`; })), /names an array the file does not hold/);
  assert.match(await refusal(withComputed(computed => { computed.results.reverse(); })), /sorted by id/);
  assert.match(await refusal(withComputed(computed => { computed.results[first].elements[0].arrays = null; })), /every element of it, or of none/);
  assert.match(await refusal(withComputed(computed => { computed.scopes = {}; })), /carries values on a scope the file does not hold the cells of/);
  assert.match(await refusal(withComputed(computed => { computed.unknown = 1; })), /unknown field/);
  // The cells of a scope under another digest: not the cells the results were computed on.
  const [scope] = Object.keys(manifest.computed.scopes);
  const other = 'f'.repeat(16);
  assert.match(await refusal(withComputed(computed => {
    computed.scopes = { [other]: computed.scopes[scope] };
    for (const result of computed.results) result.scope = other;
  })), /the cells of the scope f{16} are not the cells its digest names/);
  // The cells of a scope are among the first chunks: a restore mounts on them.
  const lazy = { ...manifest, chunks: manifest.chunks.map(chunk => (chunk.digest === manifest.computed.scopes[scope] ? { ...chunk, priority: 'lazy' } : chunk)) };
  assert.match(await refusal(lazy), /out of order|among its first chunks/);
});

// ---------------------------------------------------------------------------
// Two browsers: a dataset's computed store, read from and put into by its reader worker

/** A tab's reader worker, its requests by name; and the calls of it a session reads and writes computed results by. */
function worker(t) {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code ?? null });
    return reply.result;
  };
  let open = true;
  const close = async () => {
    if (open) await call('close');
    open = false;
  };
  t.after(close);
  // As `BaseAnnDataAdapter` forwards them to its reader; an element put is copied to the worker, as a message is.
  const adapter = {
    computedClaim: (id, code) => call('computedClaim', id, code),
    computedPut: (write, spec) => call('computedPut', write, structuredClone(spec)),
    computedFinish: (write, said) => call('computedFinish', write, said),
    computedAbort: write => call('computedAbort', write),
    computedRead: (id, element, { code = null } = {}) => call('computedRead', id, element, { code }),
    computedRecord: (id, code = null) => call('computedRecord', id, code),
    defineScope: cells => call('defineScope', cells),
    scopeCells: digest => call('scopeCells', digest),
    geneOrder: async axis => geneOrderDigest((await call('readVarNames', axis, null)).index),
  };
  return { call, adapter, close };
}

const N = 240;
const SCOPE = Uint32Array.from({ length: N }, (_, i) => i).filter(i => i % 3 !== 1);

/** A storage of its own for what follows, as another browser has. */
function browser(t) {
  const disk = opfsOnDisk();
  const uninstall = disk.installAsGlobal();
  let gone = false;
  const leave = () => {
    if (gone) return;
    gone = true;
    uninstall();
    disk.cleanup();
  };
  t.after(leave);
  return leave;
}

/**
 * Two results kept in the open dataset's store as a run keeps them: a
 * clustering with an embedding (asked for), and a graph with its record
 * (computed on the way). Answers the `computed` value that mounts both.
 */
async function computeTwo(call, twins) {
  const { digest } = await call('defineScope', twins.scope);
  let value = EMPTY_COMPUTED;
  const made = [];
  for (const [method, keys] of [['clusters', ['leiden', 'X_umap', 'zz_pairs']], ['graph', ['neighbors_graph', 'zneighbors']]]) {
    const recipe = { method, params: { n: 1 }, inputs: [], scope: { cells: digest, n: twins.scope.length }, seed: 0, keys: Object.fromEntries(keys.map(key => [key, key])) };
    const id = await recipeId(recipe);
    const code = resultCode(method);
    const claim = await call('computedClaim', id, code);
    const elements = [];
    for (const element of twins.elements.filter(candidate => keys.includes(candidate.key))) elements.push({ ...await call('computedPut', claim.write, structuredClone(element)) });
    const summary = { cells: twins.scope.length };
    await call('computedFinish', claim.write, { recipe, method, summary });
    const result = {
      id, code, method, asked: { type: `compute.${method}`, v: 1, params: {} }, recipe, summary,
      elements: elements.map(({ slot, key, modality, role, digest: of, about }) => ({ slot, key, modality, role, structure: key === 'zz_pairs' ? 'uns.table' : `${slot}.x`, digest: of, about })),
    };
    value = withResult(value, result);
    made.push(result);
  }
  return { value, made, digest };
}

const mountRequests = value => value.results.map(result => ({
  id: result.id, code: result.code, scope: { digest: result.recipe.scope.cells },
  elements: result.elements.map(({ slot, key, modality, structure, about }) => ({ slot, key, modality, form: STRUCTURES[structure]?.form, about })),
}));

test('two browsers: results are read from one dataset\'s computed store and put into another\'s before they are mounted, with the same values and the same file again', async t => {
  const twins = describeTwins({ n: N, scope: SCOPE });
  const leaveFirst = browser(t);
  const first = worker(t);
  await first.call('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  const { value, made, digest } = await computeTwo(first.call, twins);
  const said = new Map(made.map(result => [result.id, { method: result.method, recipe: result.recipe, summary: result.summary }]));
  const written = await sessionOf(value, CARRY_BOTH, computedSource(first.adapter), { n: N });
  const shared = await sessionOf(value, { results: 'include', intermediates: 'recompute' }, computedSource(first.adapter), { n: N });
  const originals = new Map();
  for (const result of made) for (const element of result.elements) originals.set(`${result.id}/${element.key}`, await first.call('computedRead', result.id, element));
  const manifest = await readHistoryFileManifest(written.blob);
  assert.deepEqual(Object.keys(manifest.computed.scopes), [digest]);
  // The state's opening mounts both: their arrays are among the first chunks.
  const eagerArrays = manifest.computed.results.flatMap(result => result.elements.flatMap(element => Object.values(element.arrays)));
  for (const named of eagerArrays) assert.equal(manifest.chunks.find(chunk => chunk.digest === named).priority, 'eager');
  await first.close();
  leaveFirst();

  // Another browser: the same dataset, nothing computed. The file's results go to its store, then they are mounted.
  const leaveSecond = browser(t);
  const second = worker(t);
  await second.call('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  assert.equal(await second.call('scopeCells', digest), null, 'the scope is not known here yet');
  const file = await openHistoryFile(written.blob, { signal: null, onProgress: null });
  const eager = await file.readEager();
  assert.deepEqual(eager.computed.results.map(result => result.id).sort(), made.map(result => result.id).sort());
  await keepCarried(second.adapter, eager.computed, said, null);
  const rest = await file.readRest();
  assert.deepEqual(rest.computed.results, []);
  assert.deepEqual(await second.call('scopeCells', digest), SCOPE);
  const snapshot = await second.call('mount', mountRequests(value));
  assert.deepEqual(snapshot.results.map(result => [result.id, result.made]), made.map(result => [result.id, true]));
  // The same values, and the same digests as the state names.
  for (const result of made) {
    assert.deepEqual(snapshot.results.find(each => each.id === result.id).elements.map(element => element.digest), result.elements.map(element => element.digest));
    for (const element of result.elements) {
      const read = await second.call('computedRead', result.id, element);
      assert.deepEqual(read, originals.get(`${result.id}/${element.key}`), `${element.slot}/${element.key}`);
    }
  }
  // Saved again here: the same bytes. Put again: nothing changes (each is kept already).
  const again = await sessionOf(value, CARRY_BOTH, computedSource(second.adapter), { n: N });
  assert.deepEqual(await bytesOf(again.blob), await bytesOf(written.blob));
  await keepCarried(second.adapter, eager.computed, said, null);
  // A result under an id that is not its recipe's is refused before anything of it is stored.
  const forged = new Map([...said].map(([id, of]) => [id, { ...of, recipe: { ...of.recipe, params: { n: 2 } } }]));
  await assert.rejects(keepCarried(second.adapter, { results: eager.computed.results }, forged, null), { code: 'session-computed-recipe-id' });
  await second.close();
  leaveSecond();

  // A third browser opens the share: the graph travels as its recipe, mounted not made, on a scope it knows.
  browser(t);
  const third = worker(t);
  await third.call('open', { source: pickedFolder(twins.base, 'computed.zarr') });
  const sharedFile = await openHistoryFile(shared.blob, { signal: null, onProgress: null });
  const sharedEager = await sharedFile.readEager();
  await sharedFile.readRest();
  const graph = made.find(result => result.method === 'graph');
  assert.deepEqual(sharedEager.computed.results.map(result => result.id), made.filter(result => result !== graph).map(result => result.id));
  await keepCarried(third.adapter, sharedEager.computed, said, null);
  const partly = await third.call('mount', mountRequests(value));
  assert.deepEqual(partly.results.map(result => [result.id, result.made, result.reason]), made.map(result => [result.id, result !== graph, result === graph ? 'never' : null]));
  // A save from here carries what is here: the graph's recipe, whatever is chosen.
  const fromThird = await readHistoryFileManifest((await sessionOf(value, CARRY_BOTH, computedSource(third.adapter), { n: N })).blob);
  assert.deepEqual(fromThird.computed.results.find(result => result.id === graph.id).elements.map(element => element.arrays), graph.elements.map(() => null));
});
