/**
 * A dataset's published starting view (`assets/js/app/session/published-default.js`):
 * a format-4 session of one tracker of one root and no content a person
 * made. Publishing turns a Save into one (the head becomes the root; steps
 * and conversations go; the person's layout is not carried), refuses a
 * capture whose steps made content, and binds the fingerprint to the
 * identity the catalog serves, refusing to restate what the capture was
 * taken against. The profile the app's restore checks is the same function.
 * What was computed in the browser is no part of a starting view: it names
 * no computed result, and a capture whose view shows a computed array is
 * refused, naming the array.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  STARTING_VIEW_CONTENT_DOMAINS, STARTING_VIEW_OMITTED_DOMAINS, assertPublishedDefaultProfile, assertPublishedDefaultRoot,
  STARTING_VIEW_SHOWN_CONTROL_IDS, computedArraysNamed, keepShownControls, rebindPublishedDefaultFingerprint, trimToPublishedDefault,
} from '../assets/js/app/session/published-default.js';
import { namedComputed, openHistoryFile, readHistoryFileManifest, writeHistoryFile } from '../assets/js/app/session/history-file.js';
import { SAVE_DEFAULTS, carriedComputed, writeSharedHistory } from '../assets/js/app/session/share-scope.js';
import { DOMAIN_IDS } from '../assets/js/app/actions/domains.js';
import { EMPTY_COMPUTED, withResult } from '../assets/js/app/compute/computed-value.js';
import { createBy, createTracker } from '../assets/js/app/history/model.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { HEADER, setup } from './helpers/history-fixtures.mjs';

/** A Save of the page's history (the page's own path, `writeSharedHistory`). */
async function save(page, { chats = false, header = HEADER } = {}) {
  const whole = await page.history.readWhole();
  try {
    const { blob } = await writeSharedHistory({
      snapshot: whole.snapshot, shown: page.history.shownHashes(), valueOf: whole.valueOf, staleAt: page.history.staleAt,
      choice: { ...SAVE_DEFAULTS, chats }, header, catalog: page.dispatcher.catalog, version: '0.9.6',
      newTrackerId: () => 't-00000000-0000-4000-8000-0000000000ff', now: Date.parse(header.createdAt),
    });
    return blob;
  } finally {
    whole.release();
  }
}

async function framedView() {
  const page = setup();
  await page.history.startTracker({ name: 'Framing' });
  await page.dispatcher.dispatch('color.by', { field: 'cell_type' });
  await page.dispatcher.dispatch('camera.set', { at: 2 });
  return page;
}

const PUBLISHED = Object.freeze({ ...HEADER.datasetFingerprint, datasetId: 'demo-published', name: 'Demo (published)' });

test('publishing makes one tracker of one root: the head, without steps, conversations, source, cells or layout', async () => {
  const page = await framedView();
  page.history.setChat(page.history.active.id, 'c1', { messages: ['framed'] });
  const view = await trimToPublishedDefault(await save(page, { chats: true }), PUBLISHED);
  const manifest = await readHistoryFileManifest(view);
  assert.deepEqual(assertPublishedDefaultProfile(manifest), manifest);
  assert.equal(manifest.source, null);
  assert.equal(Object.hasOwn(manifest, 'cells') || Object.hasOwn(manifest, 'genes'), false);
  assert.equal(manifest.datasetFingerprint.datasetId, 'demo-published');
  assert.equal(manifest.trackers.length, 1);
  assert.equal(manifest.trackers[0].name, 'Starting view');
  assert.deepEqual(manifest.trackers[0].chats, []);
  assert.ok(manifest.chunks.every(chunk => chunk.priority === 'eager'));
  const file = await openHistoryFile(view, { signal: null, onProgress: null });
  const eager = await file.readEager();
  await file.readRest();
  const [root] = eager.history.trackers[0].steps;
  assert.equal(eager.history.trackers[0].steps.length, 1);
  assert.deepEqual(assertPublishedDefaultRoot(root), root);
  for (const id of STARTING_VIEW_OMITTED_DOMAINS) assert.equal(id in root.after, false, id);
  const shown = id => eager.values.get(root.after[id]);
  assert.equal(shown('colors').by, 'cell_type');
  assert.equal(shown('camera').at, 2);
  // Published again, it is the same file (nothing of the capture's time or ids leaks into it twice).
  const again = await trimToPublishedDefault(view, PUBLISHED);
  assert.deepEqual(new Uint8Array(await again.arrayBuffer()), new Uint8Array(await view.arrayBuffer()));
});

test('publishing refuses a capture whose steps made content, naming it', async () => {
  assert.deepEqual([...STARTING_VIEW_CONTENT_DOMAINS], ['field-overlays', 'gene-sets', 'visibility', 'highlights', 'camera-path']);
  const page = await framedView();
  await page.dispatcher.dispatch('highlight.cells', { label: 'T cells', cells: Uint32Array.of(1, 2) });
  await assert.rejects(
    trimToPublishedDefault(await save(page), PUBLISHED),
    /Publishing would carry content made in the capture \(highlight pages and their groups of cells\)\. A starting view holds no content a person made\./,
  );
  // Undone, the capture publishes: the head holds the root's highlights again.
  await page.history.undo();
  const manifest = await readHistoryFileManifest(await trimToPublishedDefault(await save(page), PUBLISHED));
  assert.deepEqual(assertPublishedDefaultProfile(manifest), manifest);
});

test('the profile refuses anything but one state', async () => {
  const page = await framedView();
  const saved = await readHistoryFileManifest(await save(page));
  const view = await readHistoryFileManifest(await trimToPublishedDefault(await save(page), PUBLISHED));
  assert.throws(() => assertPublishedDefaultProfile(saved), /it names a source/);
  const cases = [
    [m => { m.trackers.push({ ...m.trackers[0], id: 'other' }); }, /holds 2 trackers, not one/],
    [m => { m.trackers[0].headId = 's9'; }, /it holds steps/],
    [m => { m.trackers[0].chats = ['chat/0/0']; }, /holds a conversation/],
    [m => { m.chunks[m.chunks.length - 1].priority = 'lazy'; }, /values beyond its one state/],
    [m => { m.cells = {}; }, /names the cells it was saved on/],
  ];
  for (const [mutate, pattern] of cases) {
    const changed = structuredClone(view);
    mutate(changed);
    assert.throws(() => assertPublishedDefaultProfile(changed), pattern);
  }
  assert.throws(() => assertPublishedDefaultRoot({ after: { layout: 'a'.repeat(64) } }), /sets docked and floating panels, analysis windows' places and sizes, open sections, sidebar, theme, which stay the person's own/);
});

/** A computed result as a `computed` value mounts it: one element a slot and key. */
function computedResult(method, elements) {
  return {
    id: Buffer.from(method).toString('hex').padEnd(64, '0'), method, asked: null, summary: { cells: 4 },
    recipe: { method, params: {}, inputs: [], scope: { cells: null, n: 4 }, seed: 0, keys: {} },
    elements: elements.map(([slot, key]) => ({ slot, key, modality: null, role: 'final', structure: `${slot}.x`, digest: 'd'.repeat(64), about: {} })),
  };
}

const CAPTURED = [computedResult('leiden', [['obs', 'clusters'], ['uns', 'leiden']]), computedResult('umap', [['obsm', 'X_made']]), computedResult('neighbors', [['obsp', 'made_graph']])]
  .reduce(withResult, EMPTY_COMPUTED);

/** A Save whose one state holds `values` (by domain) and mounts the computed results above. */
async function captureWith(values) {
  const pool = new Map();
  const roots = {};
  for (const domain of DOMAIN_IDS) {
    const held = domain === 'computed' ? CAPTURED : values[domain] ?? null;
    roots[domain] = await hashValue(held);
    pool.set(roots[domain], held);
  }
  const tracker = createTracker({
    id: 't-33333333-3333-4333-8333-333333333333', name: 'Capture', dataset: { id: HEADER.datasetFingerprint.datasetId, name: 'Demo', cellOrder: null },
    createdAt: Date.parse(HEADER.createdAt), by: createBy({ origin: 'user' }), rootValues: roots,
  });
  const history = { activeTracker: tracker.id, trackers: [tracker] };
  const scope = {
    trackers: [tracker.id], branches: [{ tracker: tracker.id, branches: ['b0'] }], content: 'history', results: 'include', intermediates: 'include',
    notes: true, chats: false, journal: true, times: 'exact', source: 'name',
  };
  // Saved in a browser that holds none of the values: each result travels as its recipe.
  const computed = await carriedComputed(namedComputed(history, hash => pool.get(hash), scope), { record: async () => null, read: null, scopeCells: async () => null });
  return writeHistoryFile({
    header: { ...HEADER, source: null }, app: { version: '0.9.8', catalog: 'c'.repeat(64) }, actions: [], scope, history, stale: [], valueOf: hash => pool.get(hash), computed,
  });
}

test('what was computed in the browser is no part of a starting view: it names no computed result, and a view that shows a computed array is refused', async () => {
  assert.ok(STARTING_VIEW_OMITTED_DOMAINS.includes('computed'));
  // A capture in which things were computed and the view shows none of them: published without them.
  const stored = { 'active-field': { views: [{ source: 'obs', key: 'cell_type' }] }, mapping: { knn: 'connectivities', embeddings: { enabled: [{ key: 'X_umap', columns: [0, 1] }] } } };
  const capture = await captureWith(stored);
  assert.equal((await readHistoryFileManifest(capture)).computed.results.length, 3);
  const view = await trimToPublishedDefault(capture, PUBLISHED);
  const manifest = await readHistoryFileManifest(view);
  assert.equal(Object.hasOwn(manifest, 'computed'), false, 'the file names no computed result');
  assert.deepEqual(assertPublishedDefaultProfile(manifest), manifest);
  const file = await openHistoryFile(view, { signal: null, onProgress: null });
  const eager = await file.readEager();
  await file.readRest();
  const [root] = eager.history.trackers[0].steps;
  assert.equal('computed' in root.after, false);
  assert.deepEqual(eager.values.get(root.after['active-field']), stored['active-field']);

  // Whatever part of the view names a computed array, by that array's key: a coloring, an embedding shown, the mapped graph.
  for (const [values, array] of [
    [{ 'active-field': { views: [null, { source: 'obs', key: 'clusters' }] } }, "obs['clusters']"],
    [{ views: { layouts: [{ embedding: { key: 'X_made', columns: [0, 1] } }] } }, "obsm['X_made']"],
    [{ mapping: { knn: 'made_graph' } }, "obsp['made_graph']"],
    [{ filters: { fields: { clusters: { hidden: ['0'] } } } }, "obs['clusters']"],
  ]) {
    await assert.rejects(trimToPublishedDefault(await captureWith({ ...stored, ...values }), PUBLISHED), error => error.message.includes(array), array);
  }
  // A record a method keeps in uns is no array a view shows: a stored column of the same name is the file's own.
  await trimToPublishedDefault(await captureWith({ ...stored, 'active-field': { views: [{ source: 'obs', key: 'leiden' }] } }), PUBLISHED);
  assert.deepEqual(computedArraysNamed(CAPTURED, { colors: { fields: { clusters: {} } }, highlights: [{ from: { key: 'X_made' } }], camera: { at: 'clusters' } }), [
    { slot: 'obs', key: 'clusters', domains: ['colors', 'camera'] }, { slot: 'obsm', key: 'X_made', domains: ['highlights'] },
  ]);
  assert.deepEqual(computedArraysNamed(EMPTY_COMPUTED, stored), []);
  assert.deepEqual(computedArraysNamed(undefined, stored), []);

  // A file that names computed results is no starting view, and neither is a root that sets the domain.
  const naming = structuredClone(manifest);
  naming.computed = (await readHistoryFileManifest(capture)).computed;
  assert.throws(() => assertPublishedDefaultProfile(naming), /not a starting view/);
  assert.throws(() => assertPublishedDefaultRoot({ after: { computed: 'a'.repeat(64) } }), /not a starting view/);
});

test('publishing needs the identity it ships under', async () => {
  const page = await framedView();
  await assert.rejects(trimToPublishedDefault(await save(page)), /Published dataset fingerprint/);
});

test('publishing rebinds a capture to the identity it ships under, never restating what it was taken against', () => {
  const captured = structuredClone(HEADER.datasetFingerprint);
  const rebound = rebindPublishedDefaultFingerprint(captured, PUBLISHED);
  assert.deepEqual(rebound, { ...captured, datasetId: 'demo-published', name: 'Demo (published)' });
  assert.notStrictEqual(rebound.cellOrder.embedding, captured.cellOrder.embedding);
  assert.notStrictEqual(rebound.dataMapping, captured.dataMapping);
  const cellOrder = changes => ({ cellOrder: { ...captured.cellOrder, ...changes } });
  for (const [label, override] of [
    ['cell count', { cellCount: captured.cellCount - 1 }],
    ['gene count', { varCount: captured.varCount + 1 }],
    ['cell-order embedding', cellOrder({ embedding: { key: 'X_umap', columns: [1, 0] } })],
    ['cell-order digest', cellOrder({ digest: '0000000000000000' })],
    ['data mapping', { dataMapping: { ...captured.dataMapping, geneNames: 'column:gene_symbols' } }],
  ]) {
    assert.throws(
      () => rebindPublishedDefaultFingerprint(captured, { ...PUBLISHED, ...override }),
      new RegExp(`cannot be published as "demo-published".*${label}`, 's'),
      label,
    );
  }
  assert.throws(() => rebindPublishedDefaultFingerprint(captured, { ...PUBLISHED, datasetId: null }), /must name the dataset it ships beside/);
  assert.throws(() => rebindPublishedDefaultFingerprint({ ...captured, cellOrder: { dimension: 2, digest: 'x' } }, PUBLISHED), /must contain exactly/);
});

test('a starting view leaves the viewer background as shown, the person\'s own look like the theme', () => {
  const values = {
    settings: {
      controls: {
        'background-select': { type: 'select', value: 'studio' },
        'point-size': { type: 'range', value: '4' },
      },
      figureExport: null,
    },
    colors: { by: 'cell_type' },
  };
  const shown = {
    settings: {
      controls: {
        'background-select': { type: 'select', value: 'studio-dark' },
        'point-size': { type: 'range', value: '2' },
      },
      figureExport: null,
    },
  };
  const applied = keepShownControls(values, id => shown[id]);
  assert.deepEqual(STARTING_VIEW_SHOWN_CONTROL_IDS, ['background-select']);
  assert.deepEqual(applied.settings.controls['background-select'], { type: 'select', value: 'studio-dark' });
  assert.deepEqual(applied.settings.controls['point-size'], { type: 'range', value: '4' }, 'every other setting is the view\'s');
  assert.equal(applied.colors, values.colors);
  assert.equal(values.settings.controls['background-select'].value, 'studio', 'the file\'s values are not changed');
  assert.equal(keepShownControls({ colors: values.colors }, () => assert.fail('no settings, nothing read')).colors, values.colors);
});
