/**
 * The PAGA graph's controls (`app/ui/modules/paga-overlay-controls.js`), the
 * parts that decide what is offered and drawn without a page:
 *
 * - the sources: the file's own graphs of groups, then every computed PAGA
 *   the `computed` value mounts, each by its `uns` element (a modality's
 *   own apart), a computed one read with its own result's sizes key, and a
 *   computed one under a key the file lists taking that place; one by a field
 *   of the person's own is named by the field as it is called now;
 * - how a source is named in the select;
 * - what each view's graph is placed and drawn with (`createPagaPlacements`):
 *   the groups' codes over a scope, their centroids, and each group's cells
 *   a view shows, made once and kept, never keeping an array of the cells
 *   the memory model lets go, a view closed or a scope no longer drawn.
 *
 * What the page does with them (the block shown and hidden, a held choice,
 * the plans in each view, Show when done, a failed draw) is walked in
 * `tests/browser/paga-overlay.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';

import { createPagaPlacements, pagaSourceLabel, pagaSources } from '../assets/js/app/ui/modules/paga-overlay-controls.js';
import { computeCentroidsForDimension } from '../assets/js/app/registries/user-defined-fields/centroids.js';
import { DimensionManager } from '../assets/js/data/dimension-manager.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { loadsAsReader } from './helpers/dimension-loads.mjs';

// A full collection on demand, to show that what the placements were made from is gone once let go.
v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc');

const immediately = () => new Promise(resolve => setImmediate(resolve));

/** A mounted computed PAGA as the `computed` value holds it (`app/compute/computed-value.js`). */
function computedPaga(id, { key = 'paga', sizes = 'leiden_sizes', groups = 'leiden', modality = null } = {}) {
  return {
    id,
    elements: [
      { slot: 'uns', key, modality, role: 'final', structure: 'uns.abstraction', digest: `${id}-r`, about: { encoding: 'dict', groups, categories: ['a', 'b'] } },
      { slot: 'uns', key: sizes, modality, role: 'final', structure: 'uns.sizes', digest: `${id}-s`, about: { groups, categories: ['a', 'b'] } },
    ],
  };
}

test('the sources are the file\'s own, then each computed PAGA with its own sizes key; one under a key the file lists takes its place', () => {
  const stored = [
    { key: 'paga', modality: null, groups: 'clusters' },
    { key: 'paga', modality: 'rna', groups: 'leiden' },
  ];
  const sources = pagaSources(stored, {
    results: [
      computedPaga('r1', { key: 'paga_2', sizes: 'null_sizes' }),
      { id: 'r2', elements: [{ slot: 'obsm', key: 'X_umap', modality: null, structure: 'obsm.embedding', about: null }] },
      computedPaga('r3', { key: 'paga', modality: 'rna', sizes: 'leiden_sizes', groups: 'leiden_2' }),
    ],
  });
  assert.deepEqual(sources.map(source => ({ ...source })), [
    { value: 'uns/paga', key: 'paga', modality: null, groups: 'clusters', sizes: null, result: null, own: null, clusters: undefined },
    { value: 'rna:uns/paga', key: 'paga', modality: 'rna', groups: 'leiden_2', sizes: 'leiden_sizes', result: 'r3', own: null, clusters: undefined },
    { value: 'uns/paga_2', key: 'paga_2', modality: null, groups: 'leiden', sizes: 'null_sizes', result: 'r1', own: null, clusters: undefined },
  ]);
  assert.deepEqual(pagaSources([], { results: [] }), []);
  assert.deepEqual(pagaSources(stored.slice(0, 1), null).map(source => source.value), ['uns/paga']);
});

test('one computed by a field of the person\'s own is named by the field as it is called now, and by its name at the run once it is not shown', () => {
  const ran = ['a', 'b'];
  const result = {
    ...computedPaga('r1', { groups: 'My types' }),
    recipe: { inputs: [{ role: 'graph', key: 'connectivities', from: { result: 'r0' } }, { role: 'groups', key: 'My types', from: { own: 'd' } }] },
    own: { groups: { field: 'user_1', values: 'v', categories: ran } },
  };
  const groupsNamed = nameOf => pagaSources([], { results: [result] }, nameOf).map(({ groups }) => groups);
  assert.deepEqual(groupsNamed(id => (id === 'user_1' ? 'Types' : null)), ['Types']);
  assert.deepEqual(groupsNamed(() => null), ['My types']);
  const [{ own }] = pagaSources([], { results: [result] });
  assert.deepEqual([own.result, own.role, own.ran], [result, 'groups', ran]);
});

test('a source is named by its key and its groups, a modality\'s with the modality', () => {
  const [stored, modality] = pagaSources([
    { key: 'paga', modality: null, groups: 'clusters' },
    { key: 'paga', modality: 'rna', groups: null },
  ], null);
  assert.equal(pagaSourceLabel(stored), 'paga · clusters');
  assert.equal(pagaSourceLabel(modality), 'rna:paga');
});

/** The groups' cells weighted by a view's visibility, cell by cell. */
function tallied(codes, visibility, groups) {
  const counts = new Array(groups).fill(0);
  for (let cell = 0; cell < codes.length; cell++) if (codes[cell] < groups) counts[codes[cell]] += visibility[cell];
  return counts;
}

test('a scope\'s codes are the field\'s inside it and no group outside it, made once while it is drawn', () => {
  const placements = createPagaPlacements({ sliceMs: 8, yieldToMacrotask: immediately });
  const codes = Uint16Array.from([0, 1, 2, 1, 0, 2]);
  assert.equal(placements.codesOver(codes, null), codes, 'every open cell: the field\'s own');
  const rows = Int32Array.from([1, -1, 4]);
  const scoped = placements.codesOver(codes, rows);
  assert.deepEqual([...scoped], [65535, 1, 65535, 65535, 0, 65535]);
  assert.equal(placements.codesOver(codes, rows), scoped, 'kept while drawn');
  placements.letGo();
  assert.notEqual(placements.codesOver(codes, rows), scoped, 'let go when nothing is drawn');
});

test('the graph keeps no embedding the memory model let go, no view closed and no scope no longer drawn', async () => {
  const cells = 2_000;
  const groups = 4;
  const manager = new DimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap' },
      items: { X_umap: { label: 'UMAP', dimension: 2, path: 'obsm/0/0-1', source: { key: 'X_umap', columns: [0, 1] } } },
    },
  });
  manager.registerLayouts(['tsne', 'pca'].map(layoutKey => ({
    layoutKey, dimension: 2, label: layoutKey, path: `obsm/${layoutKey}/0-1`, provenance: null, origin: 'mapping',
  })));
  loadsAsReader(manager, async layoutKey => Float32Array.from({ length: cells * 2 }, (_, at) => Math.sin(at * layoutKey.length)));
  const placements = createPagaPlacements({ sliceMs: 8, yieldToMacrotask: immediately });
  const codes = Uint8Array.from({ length: cells }, (_, cell) => cell % groups);
  const indices = Array.from({ length: groups }, (_, group) => group);

  // The overlay on while the live view shows each of three embeddings in turn, a view kept and closed, and a
  // PAGA of some cells drawn; then the PAGA of every cell drawn.
  async function showEach() {
    const shown = [];
    for (const layoutKey of ['X_umap', 'tsne', 'pca']) {
      manager.setViewLayout('live', layoutKey);
      const positions = await manager.getPositions(layoutKey, { showProgress: false });
      assert.deepEqual(await placements.centroidsOf(codes, positions, 2, groups, null), computeCentroidsForDimension(codes, indices, positions, 2));
      await placements.visibleCountsOf(codes, new Uint8Array(cells).fill(1), groups, null);
      shown.push(new WeakRef(positions));
    }
    const scoped = placements.codesOver(codes, Int32Array.from({ length: cells / 2 }, (_, at) => at * 2));
    await placements.centroidsOf(scoped, manager.getResidentPositions('pca'), 2, groups, null);
    placements.letGo();
    return { shown, scoped: new WeakRef(scoped) };
  }
  const { shown, scoped } = await showEach();
  // The memory model lets go of the embeddings no view shows.
  assert.equal(manager.trimUnshown(0), 'the positions of 2 layouts no view shows');
  await immediately();
  collectGarbage();
  assert.deepEqual(shown.map(held => held.deref() instanceof Float32Array), [false, false, true], 'only the embedding shown is held');
  assert.equal(scoped.deref(), undefined, 'the scope no longer drawn is gone');
  assert.ok(placements.hasCentroids(codes, manager.getResidentPositions('pca'), groups), 'the shown embedding\'s centroids are kept');
});

test('a setting moved counts nothing; a visibility change counts each view once, in slices, and stops the count it makes stale', async () => {
  // More cells than one look at the clock covers, so a count yields.
  const cells = 1_100_000;
  const groups = 5;
  const codes = Uint16Array.from({ length: cells }, (_, cell) => (cell % 97 === 0 ? 65535 : cell % groups));
  const views = [0.2, 0.5, 0.9].map(share => Uint8Array.from({ length: cells }, (_, cell) => ((cell * 7919) % 1000 < share * 1000 ? 1 : 0)));
  let yields = 0;
  const placements = createPagaPlacements({ sliceMs: 0, yieldToMacrotask: () => { yields++; return immediately(); } });
  const countEach = () => Promise.all(views.map(visibility => placements.visibleCountsOf(codes, visibility, groups, null)));

  assert.deepEqual((await countEach()).map(counts => [...counts]), views.map(visibility => tallied(codes, visibility, groups)));
  const oneCount = yields / views.length;
  assert.ok(oneCount >= 1, 'a count is sliced');

  // A slider moved draws again: the counts kept, no pass.
  yields = 0;
  await countEach();
  assert.equal(yields, 0);

  // A view's visibility written in place, and said: each view counted once more, the change in the new counts.
  views[0].fill(0);
  placements.visibilityChanged();
  assert.deepEqual([...(await countEach())[0]], new Array(groups).fill(0));
  assert.equal(yields, oneCount * views.length);

  // A count under way when the visibility changes again is stopped, and its waiter hears a cancellation.
  placements.visibilityChanged();
  const stale = placements.visibleCountsOf(codes, views[1], groups, null);
  placements.visibilityChanged();
  await assert.rejects(stale, isCancellation);

  // A draw that stops waiting (superseded) leaves the count to the draw after it: one pass in all.
  yields = 0;
  const superseded = new AbortController();
  const left = placements.visibleCountsOf(codes, views[2], groups, superseded.signal);
  superseded.abort(cancelled('superseded', 'A newer draw.'));
  await assert.rejects(left, isCancellation);
  assert.deepEqual([...await placements.visibleCountsOf(codes, views[2], groups, null)], tallied(codes, views[2], groups));
  assert.equal(yields, oneCount);
});
