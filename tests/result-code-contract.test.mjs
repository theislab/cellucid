/**
 * Values computed by an earlier version of a method, after its code was
 * mended (`data/kept/result-code.js`): a result says the code of every
 * method behind it, wherever its values are.
 *
 * A mend changes a method's values and not what was asked, so the result's
 * id stays. Without its code a clustering made from wrong neighbors would be
 * shown as current and answer Run again with itself, whether this browser
 * kept it, a session brought it or a saved AnnData holds it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { byEarlier } from './helpers/earlier-code.mjs';

const { idOf, keptIds, openComputePage, openFieldsPage, plantedDataset, readElement, savedAnnData } = await import('./helpers/compute-page.mjs');
const { sparse } = await import('./helpers/anndata-store.mjs');
const { CARRY_BOTH, sessionOf } = await import('./helpers/computed-session.mjs');
const { createComputedDomain } = await import('../assets/js/app/state/domains/computed.js');
const { EMPTY_COMPUTED, codeInFile } = await import('../assets/js/app/compute/computed-value.js');
const { methodOf } = await import('../assets/js/app/compute/methods/index.js');
const { arraysShown } = await import('../assets/js/app/compute/results.js');
const { openHistoryFile } = await import('../assets/js/app/session/history-file.js');
const { partsMissingIn, resultCode } = await import('../assets/js/data/kept/result-code.js');
const { getNotificationCenter } = await import('../assets/js/app/notification-center.js');
const { installMissingPartsNotices } = await import('../assets/js/app/missing-parts-notices.js');
const { computedSource, keepCarried } = await import('../assets/js/app/session/session-serializer.js');

const GRAPH = 'obsp/connectivities';
const CLUSTERS = 'obs/leiden';

/** Each result the list shows: its state, and why it is out of date. */
const listed = page => Object.fromEntries(page.compute.results().map(row => [row.result, [row.state, row.staleReasons ?? []]]));

/** The methods each run of `work` computed, those answered by kept values left out. */
async function computed(page, work) {
  const made = [];
  const stop = page.compute.queue.subscribe(event => {
    if (event.kind === 'ended') made.push(...event.run.steps.filter(step => step.state === 'done').map(step => step.method));
  });
  try {
    await work();
    await page.compute.queue.whenIdle();
  } finally {
    stop();
  }
  return made;
}

/** The neighbors and the clusters of them, both made while the neighbors' code was another. */
const clustered = page => byEarlier(['neighbors'], async () => {
  await page.act('compute.neighbors', {});
  await page.act('compute.leiden', {});
});

/** `value` (another page's computed state) shown on `page`, as a session's state is put back. */
async function show(page, value) {
  const domain = createComputedDomain({ computed: page.computed, viewer: page.viewer });
  await domain.restore(value);
  await domain.settle();
  // Known to the history as it is now, as a loaded session is.
  await page.history.reconcile();
}

/** Both are said to be of another version, each naming the method, and Run again makes both by today's code. */
async function saysAndMakesAgain(page) {
  const before = listed(page);
  assert.deepEqual([before[GRAPH][0], before[CLUSTERS][0]], ['out-of-date', 'out-of-date'], JSON.stringify(before));
  assert.deepEqual([before[GRAPH][1], before[CLUSTERS][1]], [
    [`Made with ${methodOf('neighbors').title} of another version of Cellucid: Run again makes it with this one.`],
    [`Made with ${methodOf('neighbors').title} of another version of Cellucid: run "${GRAPH}" again first, then this.`],
  ]);
  // The clusters are run again: the neighbors they are of are made again first.
  assert.deepEqual(await computed(page, () => page.act('compute.leiden', {})), ['neighbors', 'leiden']);
  assert.deepEqual(listed(page), { [GRAPH]: ['ready', []], [CLUSTERS]: ['ready', []] });
  // By today's code now, they answer for themselves.
  assert.deepEqual(await computed(page, () => page.act('compute.leiden', {})), []);
}

test('what a file records of a result is found by the name the page gives its element; what no result writes is the file\'s own', () => {
  const code = resultCode('leiden');
  const recorded = [{ id: 'a', code, keys: ['obs/leiden', 'rna:obs/leiden', 'uns/paga', 'rna:uns/paga'] }];
  const codes = [
    [{ slot: 'obs', key: 'leiden' }, code],
    [{ slot: 'obs', key: 'rna:leiden', modality: null }, code],
    [{ slot: 'uns', key: 'paga', modality: 'rna' }, code],
    [{ slot: 'uns', key: 'paga', modality: 'hto' }, ''],
    [{ slot: 'obs', key: 'louvain', modality: null }, ''],
    [{ slot: 'layers', key: 'counts', modality: 'rna' }, ''],
    [{ slot: 'layers', key: 'counts', modality: null }, ''],
  ];
  assert.deepEqual(codes.map(([element]) => codeInFile(recorded, element)), codes.map(([, expected]) => expected));
  // Read by a computation or an analysis: each array under the page's name, with that code; a layer among them, which a result may write.
  const read = arraysShown({ value: () => EMPTY_COMPUTED, statusOf: () => null, codeInFile: ref => codeInFile(recorded, ref) }, codes.map(([element]) => element));
  assert.deepEqual(read.map(array => [array.key, array.code]), [
    ['obs/leiden', code], ['obs/rna:leiden', code], ['rna:uns/paga', code], ['hto:uns/paga', ''], ['obs/louvain', ''], ['rna:layers/counts', ''], ['layers/counts', ''],
  ]);
});

test('clusters made from neighbors of an earlier version say so and are made again, though Leiden\'s own code is the same', async t => {
  const page = await openComputePage(t);
  await clustered(page);
  await saysAndMakesAgain(page);
});

test('a result read with a part of the matrix missing names that reading in its code, is held for the visit alone and answers a run only while the part is missing', async t => {
  // One count of each cell, in pieces of twenty cells, as another program stores them.
  const n = 60;
  const X = sparse({ shape: [n, 2], chunks: 20, data: new Float32Array(n).fill(3), indices: Int32Array.from({ length: n }, (_, cell) => cell % 2), indptr: Int32Array.from({ length: n + 1 }, (_, cell) => cell) });
  const { files } = plantedDataset({ n, X });
  const documents = [...files].filter(([key]) => /(^|\/)\.z(group|attrs|array)$/.test(key));
  const metadata = Object.fromEntries(await Promise.all(documents.map(async ([key, file]) => [key, JSON.parse(await file.text())])));
  files.set('.zmetadata', new File([JSON.stringify({ zarr_consolidated_format: 1, metadata })], '.zmetadata'));
  const lacking = new Set(['X/data/1']);
  const { fetch } = globalThis;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = async url => {
    const key = decodeURIComponent(new URL(String(url)).pathname.slice('/planted.zarr/'.length));
    const file = lacking.has(key) ? undefined : files.get(key);
    return file === undefined ? new Response(null, { status: 404 }) : new Response(await file.arrayBuffer(), { status: 200, headers: { ETag: '"1"' } });
  };
  const page = await openComputePage(t, { source: { url: 'https://host.example.org/planted.zarr/', name: 'planted.zarr' } });
  const notices = ['warning', 'info'].map(kind => t.mock.method(getNotificationCenter(), kind, () => kind));
  let readAgain = 0;
  t.after(installMissingPartsNotices({ readGenesAgain: async () => { readAgain++; } }));
  const said = () => [...notices.map(({ mock }) => mock.callCount()), readAgain, page.adapter.missingParts()?.elements ?? null];
  const run = () => page.act('compute.qc-metrics', {});
  const totals = async () => Array.from((await readElement(page, idOf(page, 'obs/total_counts'), 'obs', 'total_counts')).parts.values);
  const marks = () => partsMissingIn(page.computed.statusOf(idOf(page, 'obs/total_counts')).code);

  await run();
  assert.deepEqual(await totals(), Array.from({ length: n }, (_, cell) => (cell >= 20 && cell < 40 ? 0 : 3)));
  assert.deepEqual([marks().length, listed(page)['obs/total_counts'], await keptIds(page)], [1, ['ready', []], []]);
  assert.deepEqual(await computed(page, run), [], 'the same reading answers');
  assert.deepEqual(said(), [1, 0, 0, [{ element: 'X', parts: 1 }]], 'said once');

  lacking.clear();
  assert.deepEqual(await computed(page, run), ['qc-metrics']);
  assert.deepEqual([await totals(), marks(), (await keptIds(page)).length], [new Array(n).fill(3), [], 1]);
  assert.deepEqual(said(), [1, 1, 1, null], 'that they are there, once the genes were read again');
});

test('a session of an earlier version shows the values it carries as what they are, and they answer no run', async t => {
  const before = await openComputePage(t);
  await clustered(before);
  const value = before.computed.value();
  const { blob } = await byEarlier(['neighbors'], () => sessionOf(value, CARRY_BOTH, computedSource(before.adapter), { n: before.n }));
  const wrong = await before.adapter.computedRead(value.results.at(-1).id, { slot: 'obs', key: 'leiden', modality: null });

  const page = await openComputePage(t);
  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const carried = (await file.readEager()).computed;
  await file.readRest();
  await keepCarried(page.adapter, carried, new Map(value.results.map(result => [result.id, { method: result.method, recipe: result.recipe, summary: result.summary }])), null);
  await show(page, value);
  // Shown as saved, computed by nobody: the values are here.
  assert.equal(page.computed.statusOf(value.results.at(-1).id).made, true);
  assert.deepEqual(await page.adapter.computedRead(value.results.at(-1).id, { slot: 'obs', key: 'leiden', modality: null }), wrong);
  await saysAndMakesAgain(page);
  // Made again beside them, not over them: the state the session holds is shown again as it was.
  await show(page, value);
  assert.deepEqual([listed(page)[GRAPH][0], listed(page)[CLUSTERS][0]], ['out-of-date', 'out-of-date']);
});

for (const [by, methods] of [['another version of a method', ['neighbors']], ['this version', []]]) {
  test(`Run again shows what this browser computed, never what a session says ${by} computed`, async t => {
    const before = await openComputePage(t);
    await byEarlier(methods, async () => {
      await before.act('compute.neighbors', {});
      await before.act('compute.leiden', {});
    });
    // The session as somebody else's: its clusters came out different there, and it carries recipes only.
    const value = before.computed.value();
    const graph = value.results[0];
    const clusters = value.results.at(-1);
    const elsewhere = { ...clusters, summary: { ...clusters.summary, clusters: 99 }, elements: clusters.elements.map(element => ({ ...element, digest: '0'.repeat(64) })) };

    const page = await openComputePage(t);
    await show(page, { ...value, results: [graph, elsewhere] });
    assert.deepEqual([graph, elsewhere].map(({ id }) => page.computed.statusOf(id).made), [false, false]);
    for (const { id } of [graph, elsewhere]) await page.computed.make(id);
    await page.compute.queue.whenIdle();
    // Said as it ends, and another version named only where the session's values say it made them.
    assert.deepEqual(page.told, [`Leiden computed again. The values came out different from the saved ones${methods.length === 0 ? '' : ', which another version of Cellucid computed'}; the new ones are shown.`]);
    // Its values are this browser's own by now, its numbers still the session's: the list says that they differ.
    assert.equal(listed(page)[CLUSTERS][0], 'values-changed');

    const made = await computed(page, async () => assert.equal((await page.act('compute.leiden', {})).clusters, clusters.summary.clusters));
    assert.deepEqual(made, [], 'the values are here: nothing is computed for them again');
    const shown = page.computed.value().results.find(({ id }) => id === elsewhere.id);
    assert.equal(shown.summary.clusters, clusters.summary.clusters);
    assert.equal(shown.code, resultCode('leiden', [resultCode('neighbors')]));
    assert.deepEqual(shown.elements.map(({ digest }) => digest), clusters.elements.map(({ digest }) => digest));
    assert.deepEqual(listed(page)[CLUSTERS], ['ready', []]);
  });
}

test('an AnnData saved by an earlier version holds the values as what they are, and the next save replaces them', async t => {
  const before = await openFieldsPage(t);
  await clustered(before);
  const { bytes } = await byEarlier(['neighbors'], () => savedAnnData(before));
  const value = before.computed.value();

  const page = await openFieldsPage(t, { source: { file: new File([bytes], 'saved.zarr.zip', { lastModified: 1_700_000_000_000 }) } });
  await show(page, value);
  await saysAndMakesAgain(page);
  // Another computation's values are under the keys now, though the results are the same ones.
  const { rows } = await savedAnnData(page, { overwrite: true });
  const status = name => rows.find(row => row.name === name).status;
  assert.deepEqual([status(GRAPH), status(CLUSTERS)], ['replace', 'replace'], JSON.stringify(rows.map(row => [row.name, row.status])));
});
