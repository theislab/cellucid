/**
 * After a save into a Zarr folder of this computer in place
 * (`data/anndata/write/in-place.js`): the reader takes the folder as the
 * save left it (`AnnDataReader.adoptFolderChanges`, through the reader
 * worker's `writeInPlace`), with no reopen.
 *
 * - The store takes the files written and the paths removed and reads its
 *   metadata again (`formats/zarr/open.js` `refresh`): every array none of
 *   whose files changed is the node it was (what was read and cached of it
 *   stays); a node of the tree before refuses to read a file that changed.
 * - The elements written are the file's own: they leave the mount, the
 *   same values under the same keys; the result whose elements the file
 *   holds whole has its bytes let go from the computed store.
 * - The folder's identity is made again, as a later opening of the folder
 *   makes it, and what is kept of the folder in this browser is filed under
 *   it: the gene index runs (`transcode/space.js` `refileKept`) and the
 *   computed results (`kept/computed-store.js` `refile`), which a later
 *   opening finds.
 * - A second save, planned against the folder as the reader now has it,
 *   finds the folder as read; a result is presented in the place of an
 *   element an earlier save wrote, and a save replaces it there; a removed
 *   element leaves the dataset; the file's own element keeps its key.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, openAsBlob, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { openDatasetStore, refreshFolderStore } from '../assets/js/data/anndata/open.js';
import { IN_PLACE_JOURNAL, writeInPlace } from '../assets/js/data/anndata/write/in-place.js';
import { IN_PLACE_ATTRIBUTE } from '../assets/js/data/anndata/write/copy.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { keepRun, keptIndexGroup, orderKey } from '../assets/js/data/anndata/kept-column-index.js';
import { folderFilesAfter } from '../assets/js/formats/zarr/stores/directory.js';
import { annData, categorical, dataFrame, dense, mapping, sparse, strings, zarrEntries } from './helpers/anndata-store.mjs';
import { diskOperations, folderFiles, folderHandle, scratchFolder } from './helpers/folder-handle.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { folderChangesOf, fromWire } from '../assets/js/utils/error-wire.js';
import { until } from './helpers/until.mjs';
import { isExplainedFailure } from '../assets/js/data/data-source.js';
import { isRefusedFileRead } from '../assets/js/formats/io/refused-reads.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';

const N_OBS = 600;
const N_VARS = 40;

/** A cell-major AnnData: a CSR X (its gene index is kept in this browser), a labeling, a layout. */
function folderTree() {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < N_OBS; cell++) {
    for (let gene = 0; gene < N_VARS; gene++) {
      if ((cell * 7 + gene * 3) % 5 === 0) {
        indices.push(gene);
        data.push(1 + ((cell + gene) % 9));
      }
    }
    indptr.push(data.length);
  }
  const X = sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [N_OBS, N_VARS] });
  return annData({
    X,
    obs: dataFrame({
      _index: strings(Array.from({ length: N_OBS }, (_, i) => `c${i}`)),
      cell_type: categorical(Int8Array.from({ length: N_OBS }, (_, i) => i % 4), ['a', 'b', 'c', 'd']),
    }, { columnOrder: ['cell_type'] }),
    var: dataFrame({ _index: strings(Array.from({ length: N_VARS }, (_, g) => `g${g}`)) }),
    obsm: mapping({ X_umap: dense(Float32Array.from({ length: N_OBS * 2 }, (_, i) => i / 10), [N_OBS, 2]) }),
    uns: mapping({}),
  });
}

/** The tree written as a consolidated Zarr v2 folder, `<scratch>/cells.zarr`, as anndata writes one. */
function writeFolder(scratch) {
  const directory = path.join(scratch, 'cells.zarr');
  const entries = zarrEntries(folderTree());
  const metadata = {};
  for (const [key, bytes] of entries) {
    if (/(^|\/)\.z(group|array|attrs)$/.test(key)) metadata[key] = JSON.parse(new TextDecoder().decode(bytes));
  }
  const sorted = Object.fromEntries(Object.keys(metadata).sort().map(key => [key, metadata[key]]));
  entries.set('.zmetadata', new TextEncoder().encode(JSON.stringify({ metadata: sorted, zarr_consolidated_format: 1 }, null, 4)));
  for (const [key, bytes] of entries) {
    const target = path.join(directory, ...key.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  return directory;
}

/** The folder as a page picks it: its files keyed below its own name. */
function folderSource(directory) {
  const name = path.basename(directory);
  return { files: new Map([...folderFiles(directory)].map(([key, file]) => [`${name}/${key}`, file])), rootName: name };
}

/** A tab's reader worker, called as the page's client calls it; the page holds each kept directory it is told of. */
function readerWorker(t) {
  let handle = null;
  handle = createAnnDataReaderHandler({
    post: message => {
      if (message?.event === 'transcoded' && message.state === 'complete') queueMicrotask(() => handle({ storeHeld: message.directory }));
    },
  });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    // A failure as the page's client rebuilds it from the wire.
    if (reply.error) throw fromWire(structuredClone(reply.error));
    return reply.result;
  };
  t.after(() => call('close').catch(() => {}));
  return call;
}

const idOf = digit => digit.repeat(64);
const recipeOf = method => ({ method, params: {}, inputs: [], scope: { cells: null, n: N_OBS }, seed: 0, keys: {} });
const leidenCodes = shift => Int32Array.from({ length: N_OBS }, (_, i) => (i + shift) % 3);

/** Keep a result of `elements` in the open dataset's computed store; the elements as a mount names them. */
async function keepResult(call, id, method, specs) {
  const claim = await call('computedClaim', id, resultCode(method));
  const elements = [];
  for (const spec of specs) elements.push(await call('computedPut', claim.write, spec));
  await call('computedFinish', claim.write, { recipe: recipeOf(method), method, summary: {}, made: { ms: 1 } });
  return { id, code: resultCode(method), scope: { digest: null, cells: null }, elements: elements.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) };
}

const leidenSpec = shift => ({ slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: leidenCodes(shift), categories: ['0', '1', '2'], ordered: false } });
const layoutSpec = { slot: 'obsm', key: 'X_new', role: 'final', array: { values: Float32Array.from({ length: N_OBS * 2 }, (_, i) => i / 3), shape: [N_OBS, 2] } };

/** `uns['cellucid']['computed']` as a copy records results written: each id with its code, method, recipe and keys. */
const computedRecord = results => JSON.stringify(results.map(({ id, method, keys }) => ({ id, code: resultCode(method), method, recipe: recipeOf(method), keys })));


test('the reader takes what a save into the folder wrote: the file\'s own from then on, no reopen, and what is kept of the folder filed under its new identity', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-changes-'));
  const call = readerWorker(t);
  await call('open', { source: folderSource(directory) });

  // A gene read builds X's gene index, kept in this browser under the folder's identity.
  const gene = await call('getMatrixColumn', 'X', 3);
  await until(async () => (await call('geneReadPlan', 'X')).built === true, 'the gene index built');
  // And a gene index of a matrix the folder does not hold: the folder as the save leaves it names no group of it, so
  // no opening of it could find that index again.
  const { identity } = await openDatasetStore({ source: folderSource(directory) }, { decodedChunkCacheBytes: 0 });
  const orphan = keptIndexGroup({ file: identity, element: 'layers/gone', shape: [N_OBS, N_VARS], order: orderKey(null, false) });
  const orphanValues = new Uint8Array(N_OBS * N_VARS * Float32Array.BYTES_PER_ELEMENT);
  const orphanRun = { layout: 'dense', nRows: N_OBS, nCols: N_VARS, nnz: N_OBS * N_VARS, columnStart: null, arrays: [{ name: 'values', type: 'f32', length: N_OBS * N_VARS, * pieces() { yield orphanValues; } }] };
  assert.notEqual(await keepRun(orphan, { start: 0, fileRows: null, rowPointers: null, parts: orphanRun }, { file: identity, environment: disk.environment }), null);
  const geneIndexes = async () => (await keptCatalog(disk.environment).list()).filter(record => record.kind === 'gene-index').length;
  await until(async () => await geneIndexes() === 2, 'X\'s gene index kept beside it');

  // Two results: one the save writes, and one it does not (kept in the store all the same).
  const written = await keepResult(call, idOf('a'), 'leiden', [leidenSpec(0), layoutSpec]);
  const kept = await keepResult(call, idOf('b'), 'pca', [{ slot: 'obsm', key: 'X_pca', role: 'intermediate', array: { values: new Float32Array(N_OBS * 3).fill(0.5), shape: [N_OBS, 3] } }]);
  await call('computedRefer', { id: 'tab:folder-changes', kind: 'tab', lock: null }, [written.id, kept.id], []);
  await call('mount', [written]);
  const before = await call('getObsField', 'leiden', null, null, 'decide');

  const reply = await call('writeInPlace', folderHandle(directory), {
    write: [{ slot: 'obs', key: 'leiden', modality: null, id: written.id }, { slot: 'obsm', key: 'X_new', modality: null, id: written.id }],
    changes: { cellucid: { computed: computedRecord([{ id: written.id, method: 'leiden', keys: ['obs/leiden', 'obsm/X_new'] }]) } },
  }, null, null);

  // The elements written are the file's own, under the same keys and with the same values; nothing is mounted.
  assert.deepEqual(reply.mount.results, [], 'the result written whole left the mount');
  assert.deepEqual(reply.mount.removed, []);
  assert.equal(reply.mount.obsKeys.filter(key => key === 'leiden').length, 1);
  const after = await call('getObsField', 'leiden', null, null, 'decide');
  assert.deepEqual([...after.codes], [...before.codes]);
  assert.deepEqual(after.categories, before.categories);
  assert.deepEqual([...(await call('getMatrixColumn', 'X', 3)).column], [...gene.column], 'genes read as before');
  const metadata = await call('getDatasetMetadata');
  assert.deepEqual(JSON.parse(metadata.cellucid.computed).map(entry => entry.id), [written.id], 'the file\'s record of results is read again');
  assert.deepEqual(reply.files instanceof Map ? [...reply.files.keys()].filter(key => key.startsWith('obs/leiden/')).length > 0 : false, true);

  // Its values are the file's: nothing refers to the result's bytes, and they are gone once the save answers; the
  // other result stays.
  assert.equal(await call('computedRecord', written.id), null, 'the bytes of the result the file holds whole gone');
  assert.notEqual(await call('computedRecord', kept.id), null);

  // A second save, planned against the folder as the reader has it now, finds the folder as read.
  await call('writeInPlace', folderHandle(directory), {
    write: [{ slot: 'obs', key: 'mine', modality: null, id: 'column-mine' }],
    changes: { obs: [{ name: 'mine', column: { kind: 'numbers', values: Float32Array.from({ length: N_OBS }, (_, i) => i) } }] },
  }, null, null);

  // A later opening of the folder (another tab's worker, the files read anew) is filed where the save left what is
  // kept of the folder: the result not written, and the gene index, are found there.
  const later = readerWorker(t);
  await later('open', { source: folderSource(directory) });
  assert.equal((await later('computedRecord', kept.id))?.id, kept.id, 'the kept result is found under the folder\'s new identity');
  assert.equal((await later('geneReadPlan', 'X')).built, true, 'the kept gene index is found under the folder\'s new identity');
  const fileKeys = new Set((await keptCatalog(disk.environment).list()).map(record => record.fileKey));
  assert.equal(fileKeys.size, 1, 'nothing is left filed under an identity the folder no longer has');
  assert.equal(await geneIndexes(), 1, 'the gene index no opening of the folder could find is let go, X\'s kept');
  const holders = await keptCatalog(disk.environment).holders();
  assert.ok(holders.length > 0 && holders.every(holder => fileKeys.has(holder.fileKey)), 'the holders of its results moved with them');
});

test('a save that fails once it hid what it replaces is undone, and the reader takes what the undoing changed: the next save asks for no reopen', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-failed-'));
  const call = readerWorker(t);
  await call('open', { source: folderSource(directory) });
  const element = { slot: 'obs', key: 'leiden', modality: null };
  const saving = result => ({ cellucid: { computed: computedRecord([{ id: result.id, method: 'leiden', keys: ['obs/leiden'] }]) } });
  const first = await keepResult(call, idOf('d'), 'leiden', [leidenSpec(0)]);
  await call('mount', [first]);
  await call('writeInPlace', folderHandle(directory), { write: [{ ...element, id: first.id }], changes: saving(first) }, null, null);
  // A result made again, saved in the first one's place; the disk fails once the save hid the first and is writing.
  const second = await keepResult(call, idOf('e'), 'leiden', [leidenSpec(1)]);
  await call('mount', [second]);
  const stage = () => {
    try {
      return JSON.parse(readFileSync(path.join(directory, IN_PLACE_JOURNAL), 'utf8')).stage;
    } catch {
      return null;
    }
  };
  let made = 0;
  const failing = folderHandle(directory, diskOperations({ fail: kind => { if (stage() === 'write' && kind === 'make file' && ++made === 2) throw new Error('the disk is full'); } }));
  await assert.rejects(call('writeInPlace', failing, { write: [{ ...element, id: second.id }], replace: [{ ...element, id: first.id }], changes: saving(second) }, null, null), /the disk is full/);
  // The first is gone from the folder (a replace cannot be undone without its old bytes); the second is shown.
  assert.deepEqual([...(await call('getObsField', 'leiden', null, null, 'decide')).codes], [...leidenCodes(1)]);
  // The next save, with no reopen, finds the folder as the reader has it, and writes the second in the first's place.
  const reply = await call('writeInPlace', folderHandle(directory), { write: [{ ...element, id: second.id }], changes: saving(second) }, null, null);
  assert.deepEqual(reply.written, [element]);
  assert.deepEqual(reply.mount.results, [], 'the result saved whole left the mount');
  const later = readerWorker(t);
  await later('open', { source: folderSource(directory) });
  assert.deepEqual([...(await later('getObsField', 'leiden', null, null, 'decide')).codes], [...leidenCodes(1)], 'the folder holds the second');
});

test('a remove that fails once it began is undone, and its failure carries what the undoing changed as a save\'s answer says it: the element gone, the folder\'s files as they are', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-remove-failed-'));
  const call = readerWorker(t);
  const opened = folderSource(directory);
  await call('open', { source: opened });
  const element = { slot: 'obsm', key: 'X_new', modality: null };
  const first = await keepResult(call, idOf('f'), 'umap', [layoutSpec]);
  await call('mount', [first]);
  const saved = await call('writeInPlace', folderHandle(directory), {
    write: [{ ...element, id: first.id }], changes: { cellucid: { computed: computedRecord([{ id: first.id, method: 'umap', keys: ['obsm/X_new'] }]) } },
  }, null, null);
  const obsmOf = mount => new Set(mount.obsmFields.fields.map(field => field.obsm));
  assert.ok(obsmOf(saved.mount).has('X_new'), 'the element the first save wrote is listed');
  // The state no longer holds it: a second save removes it, and the disk fails once its removal began.
  const stage = () => {
    try {
      return JSON.parse(readFileSync(path.join(directory, IN_PLACE_JOURNAL), 'utf8')).stage;
    } catch {
      return null;
    }
  };
  let removals = 0;
  const failing = folderHandle(directory, diskOperations({ fail: kind => { if (stage() === 'hide' && kind === 'remove' && ++removals === 2) throw new Error('the disk is full'); } }));
  const error = await call('writeInPlace', failing, { write: [], remove: [{ ...element, id: first.id }], changes: { cellucid: { computed: computedRecord([]) } } }, null, null)
    .then(() => assert.fail('the save failed'), failure => failure);
  assert.match(error.message, /the disk is full/);
  // What the undoing changed crosses with the failure, in a save's answer's shape: the element gone, as removed.
  const changes = folderChangesOf(error);
  assert.notEqual(changes, null, 'the failure carries what the undoing changed');
  assert.deepEqual([changes.written, changes.removed], [[], [element]]);
  assert.ok(changes.gone.includes('obsm/X_new'), `gone: ${changes.gone}`);
  assert.deepEqual(changes.mount.removed, [element], 'the mount as the reader took it says the element left');
  assert.ok(!obsmOf(changes.mount).has('X_new') && obsmOf(changes.mount).has('X_umap'), 'the reader lists it no more, and the folder\'s own as before');
  // The source taken as the client takes it is the folder as it is now: a reader opening it (a new worker) reads
  // every file as the folder holds it.
  const source = { ...opened, files: folderFilesAfter(folderFilesAfter(opened.files, { files: saved.files, removed: saved.gone }), { files: changes.files, removed: changes.gone }) };
  const onDisk = folderSource(directory).files;
  assert.deepEqual([...source.files.keys()].sort(), [...onDisk.keys()].sort(), 'the files as the folder holds them');
  for (const [key, file] of onDisk) assert.equal(source.files.get(key).size, file.size, `${key} as the folder holds it`);
});

test('a save that finds an interrupted one past its commit finishes it and the reader takes that in: the save asks to be made again, and made again it writes, with no reopen', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-finished-'));
  const call = readerWorker(t);
  await call('open', { source: folderSource(directory) });
  const layout = { slot: 'obsm', key: 'X_new', modality: null };
  const first = await keepResult(call, idOf('d'), 'umap', [layoutSpec]);
  await call('mount', [first]);
  const stage = () => {
    try {
      return JSON.parse(readFileSync(path.join(directory, IN_PLACE_JOURNAL), 'utf8')).stage;
    } catch {
      return null;
    }
  };
  // The page is gone once the save recorded its commit: nothing more is written, and its journal stays.
  let gone = false;
  const pageGone = () => Object.assign(new Error('the page is gone'), { code: 'PAGE_GONE' });
  const dying = folderHandle(directory, diskOperations({ fail: () => { if (gone || stage() === 'show') { gone = true; throw pageGone(); } } }));
  await assert.rejects(call('writeInPlace', dying, {
    write: [{ ...layout, id: first.id }], changes: { cellucid: { computed: computedRecord([{ id: first.id, method: 'umap', keys: ['obsm/X_new'] }]) } },
  }, null, null), { code: 'PAGE_GONE' });
  assert.equal(stage(), 'show', 'the journal stays, past the commit');

  // Opened again, as after a reload; a new result is saved into the folder.
  const later = readerWorker(t);
  const reopened = folderSource(directory);
  assert.equal((await later('open', { source: reopened })).interruptedSave, true);
  const second = await keepResult(later, idOf('e'), 'leiden', [leidenSpec(1)]);
  await later('mount', [second]);
  const request = {
    write: [{ slot: 'obs', key: 'leiden', modality: null, id: second.id }],
    changes: { cellucid: { computed: computedRecord([{ id: first.id, method: 'umap', keys: ['obsm/X_new'] }, { id: second.id, method: 'leiden', keys: ['obs/leiden'] }]) } },
  };
  // It finishes the interrupted save, which rewrote what the reader read: the save stops, saying so, and its failure
  // carries what the finish changed, as the reader took it in.
  const stopped = await later('writeInPlace', folderHandle(directory), request, null, null).then(() => assert.fail('the save stopped'), failure => failure);
  assert.equal(stopped.code, 'folder-save-finished', stopped.message);
  assert.match(stopped.message, /it is finished now, and the dataset shows the folder as it is\. Save again to write this one\.$/);
  assert.equal(stage(), null, 'the interrupted save is finished');
  const changes = folderChangesOf(stopped);
  assert.notEqual(changes, null, 'the failure carries what the finish changed');
  assert.ok(changes.gone.includes(IN_PLACE_JOURNAL), `gone: ${changes.gone}`);
  const obsmOf = mount => new Set(mount.obsmFields.fields.map(field => field.obsm));
  assert.ok(obsmOf(changes.mount).has('X_new'), 'the reader lists what the finished save wrote');
  // The source taken as the client takes it is the folder as it is now.
  const files = folderFilesAfter(reopened.files, { files: changes.files, removed: changes.gone });
  const onDisk = folderSource(directory).files;
  assert.deepEqual([...files.keys()].sort(), [...onDisk.keys()].sort(), 'the files as the folder holds them');
  for (const [key, file] of onDisk) assert.equal(files.get(key).size, file.size, `${key} as the folder holds it`);
  // Made again, planned on the folder as the reader now has it: written, the folder not opened again.
  const reply = await later('writeInPlace', folderHandle(directory), request, null, null);
  assert.deepEqual(reply.written.map(element => `${element.slot}/${element.key}`), ['obs/leiden']);
  assert.equal(reply.finishedEarlier, false);
  const metadata = await later('getDatasetMetadata');
  assert.deepEqual(JSON.parse(metadata.cellucid.computed).map(entry => entry.id), [first.id, second.id], 'the file\'s record of results is read again');
});

test('a save that finds an interrupted one that added an element to a listed folder undoes it, and the reader takes that in: the element left the dataset, and one saved at its key later reads as saved', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-undone-'));
  // A listed folder: a reader sees each node as its documents land.
  rmSync(path.join(directory, '.zmetadata'));
  const layout = { slot: 'obsm', key: 'X_new', modality: null };
  const spec = values => ({ ...layoutSpec, array: { values, shape: [N_OBS, 2] } });
  const firstValues = Float32Array.from({ length: N_OBS * 2 }, (_, i) => i / 3);
  const laterValues = Float32Array.from({ length: N_OBS * 2 }, (_, i) => -i / 7);
  const call = readerWorker(t);
  await call('open', { source: folderSource(directory) });
  const first = await keepResult(call, idOf('7'), 'umap', [spec(firstValues)]);
  await call('mount', [first]);
  // The page is gone once the element's documents landed and before the journal records the commit.
  const stage = () => {
    try {
      return JSON.parse(readFileSync(path.join(directory, IN_PLACE_JOURNAL), 'utf8')).stage;
    } catch {
      return null;
    }
  };
  let gone = false;
  const landed = () => existsSync(path.join(directory, 'obsm', 'X_new', '.zarray'));
  const dying = folderHandle(directory, diskOperations({
    fail: (kind, name) => {
      if (gone || (stage() === 'write' && landed() && name.startsWith(IN_PLACE_JOURNAL))) {
        gone = true;
        throw Object.assign(new Error('the page is gone'), { code: 'PAGE_GONE' });
      }
    },
  }));
  const record = id => ({ cellucid: { computed: computedRecord([{ id, method: 'umap', keys: ['obsm/X_new'] }]) } });
  await assert.rejects(call('writeInPlace', dying, { write: [{ ...layout, id: first.id }], changes: record(first.id) }, null, null), { code: 'PAGE_GONE' });
  assert.equal(stage(), 'write', 'the journal stays, before the commit');

  // Opened again, as after a reload: the folder lists the element the interrupted save added, and it is read.
  const later = readerWorker(t);
  const opened = await later('open', { source: folderSource(directory) });
  assert.equal(opened.interruptedSave, true);
  const obsmOf = mount => new Set(mount.obsmFields.fields.map(field => field.obsm));
  assert.ok(obsmOf(opened).has('X_new'), 'a listed folder shows what the interrupted save added');
  assert.deepEqual(Array.from(await later('readObsmColumns', 'X_new', [0])), Array.from({ length: N_OBS }, (_, i) => firstValues[i * 2]));

  // The next save (of another element) finishes the interrupted one, which undoes what it added: the reader names
  // it as having left, no result presenting it.
  const labels = await keepResult(later, idOf('9'), 'leiden', [leidenSpec(1)]);
  await later('mount', [labels]);
  const labeling = { write: [{ slot: 'obs', key: 'leiden', modality: null, id: labels.id }], changes: { cellucid: { computed: computedRecord([{ id: labels.id, method: 'leiden', keys: ['obs/leiden'] }]) } } };
  const stopped = await later('writeInPlace', folderHandle(directory), labeling, null, null).then(() => assert.fail('the save stopped'), failure => failure);
  assert.equal(stopped.code, 'folder-save-finished', stopped.message);
  const changes = folderChangesOf(stopped);
  assert.ok(changes.gone.includes('obsm/X_new'), `gone: ${changes.gone}`);
  assert.ok(changes.mount.removed.some(element => element.slot === 'obsm' && element.key === 'X_new'), 'the element left the dataset, as the page is told');
  assert.ok(!obsmOf(changes.mount).has('X_new'), 'the reader lists it no more');

  // A layout saved at that key later reads as that save wrote it, nothing of the undone one.
  const second = await keepResult(later, idOf('8'), 'umap', [spec(laterValues)]);
  await later('mount', [second]);
  const reply = await later('writeInPlace', folderHandle(directory), { write: [{ ...layout, id: second.id }], changes: record(second.id) }, null, null);
  assert.deepEqual(reply.written, [layout]);
  assert.deepEqual(Array.from(await later('readObsmColumns', 'X_new', [0])), Array.from({ length: N_OBS }, (_, i) => laterValues[i * 2]));
});

test('a key an earlier save into the folder wrote is Cellucid\'s, not the file\'s own, while both its marks name it: a run may take it', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-keys-'));
  const call = readerWorker(t);
  await call('open', { source: folderSource(directory) });
  const own = await call('storedKeys', 'obs');
  const written = await keepResult(call, idOf('c'), 'leiden', [leidenSpec(1)]);
  await call('mount', [written]);
  await call('writeInPlace', folderHandle(directory), {
    write: [{ slot: 'obs', key: 'leiden', modality: null, id: written.id }, { slot: 'obs', key: 'mine', modality: null, id: 'column-mine' }],
    changes: {
      obs: [{ name: 'mine', column: { kind: 'numbers', values: Float32Array.from({ length: N_OBS }, (_, i) => i) } }],
      cellucid: { computed: computedRecord([{ id: written.id, method: 'leiden', keys: ['obs/leiden'] }]) },
    },
  }, null, null);
  // The folder holds both now, marked: neither is a key the file holds of its own.
  assert.deepEqual(await call('storedKeys', 'obs'), own);
  // Another program rewrote `mine` (its attributes anew, the mark gone, and the consolidated metadata with them):
  // it is the file's own from then on.
  const attributes = path.join(directory, 'obs', 'mine', '.zattrs');
  const held = JSON.parse(readFileSync(attributes, 'utf8'));
  delete held[IN_PLACE_ATTRIBUTE];
  writeFileSync(attributes, JSON.stringify(held));
  const consolidated = path.join(directory, '.zmetadata');
  if (existsSync(consolidated)) {
    const document = JSON.parse(readFileSync(consolidated, 'utf8'));
    document.metadata['obs/mine/.zattrs'] = held;
    writeFileSync(consolidated, JSON.stringify(document));
  }
  const later = readerWorker(t);
  await later('open', { source: folderSource(directory) });
  assert.deepEqual(await later('storedKeys', 'obs'), [...own, 'mine']);
});

test('the store reads its metadata again: an array none of whose files changed is the node it was, a node of the tree before refuses a changed file, and the identity is a later opening\'s', async t => {
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-refresh-'));
  const source = folderSource(directory);
  const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 16 * 1024 * 1024 });
  t.after(() => opened.root.close());
  const own = opened.stored.get('obs/cell_type/codes');
  const write = async (root, save) => writeInPlace(root, folderHandle(directory), save, {
    read: new Map([...source.files].map(([key, file]) => [key.slice('cells.zarr/'.length), file])), zarrFormat: 2,
  });
  const leiden = async shift => {
    const { openZarr, memoryStore } = await import('../assets/js/formats/zarr/index.js');
    const { ZarrStoreWriter } = await import('../assets/js/formats/zarr/writer.js');
    const { ReadyElementWriter } = await import('../assets/js/data/anndata/write/ready-writer.js');
    const files = new Map();
    const store = new ZarrStoreWriter({ put: async (key, bytes) => { files.set(key, bytes); } }, { format: 2 });
    const writer = new ReadyElementWriter(store);
    writer.group('', {});
    writer.dict('obs');
    await writer.column('obs/leiden', { kind: 'categorical', codes: Int8Array.from(leidenCodes(shift)), categories: ['0', '1', '2'], ordered: false }, 'cell');
    await store.finish();
    return (await openZarr(memoryStore(files))).get('obs/leiden');
  };
  const { mountedRoot } = await import('../assets/js/data/anndata/views/mounted.js');
  const first = await leiden(0);
  const result = await write(mountedRoot(opened.root, [{ parent: 'obs', key: 'leiden', make: () => first }]), {
    write: [{ slot: 'obs', key: 'leiden', modality: null, id: 'first' }],
  });
  const { opened: now, files } = await refreshFolderStore(opened, source.files, { files: result.files, removed: result.gone });
  assert.equal(now.stored.get('obs/cell_type/codes'), own, 'an array none of whose files changed is the node it was');
  assert.equal(now.stored.get('obs/leiden/codes').attrs?.[IN_PLACE_ATTRIBUTE] ?? now.stored.get('obs/leiden').attrs[IN_PLACE_ATTRIBUTE], 'first');
  assert.deepEqual([...await now.stored.get('obs/leiden/codes').read()], [...leidenCodes(0)]);
  // The identity a later opening of the folder makes, from its files as they are.
  const later = folderSource(directory);
  const fresh = await openDatasetStore({ source: later }, { decodedChunkCacheBytes: 0 });
  t.after(() => fresh.root.close());
  assert.deepEqual(now.identity, fresh.identity);
  assert.notDeepEqual(now.identity, opened.identity);
  assert.deepEqual(new Set(files.keys()), new Set(folderSource(directory).files.keys()));
  assert.deepEqual(folderFilesAfter(source.files, { files: result.files, removed: result.gone }).size, files.size);

  // A replacing save: the node of the tree before refuses the file that another took the place of.
  const old = now.stored.get('obs/leiden/codes');
  const oldCategories = now.stored.get('obs/leiden/categories');
  // A part of its chunk, read: the decoded chunk is kept for the next read of it.
  assert.deepEqual([...await old.read([[0, 10]])], [...leidenCodes(0).subarray(0, 10)]);
  const second = await leiden(1);
  const { groupWith } = await import('../assets/js/data/anndata/views/view-nodes.js');
  const presented = groupWith(now.root, new Map(), { within: new Map([['obs', () => groupWith(now.root.get('obs'), new Map(), { within: new Map([['leiden', () => second]]) })]]) });
  const replaced = await writeInPlace(presented, folderHandle(directory), {
    write: [{ slot: 'obs', key: 'leiden', modality: null, id: 'second' }],
    replace: [{ slot: 'obs', key: 'leiden', modality: null, id: 'first' }],
  }, { read: new Map([...files].map(([key, file]) => [key.slice('cells.zarr/'.length), file])), zarrFormat: 2 });
  const { opened: then } = await refreshFolderStore(now, files, { files: replaced.files, removed: replaced.gone });
  // Nothing decoded of the file another took the place of is read for the new one.
  assert.deepEqual([...await then.stored.get('obs/leiden/codes').read([[0, 10]])], [...leidenCodes(1).subarray(0, 10)]);
  assert.deepEqual([...await then.stored.get('obs/leiden/codes').read()], [...leidenCodes(1)]);
  assert.equal(then.stored.get('obs/cell_type/codes'), own);
  await assert.rejects(oldCategories.read(), { code: 'zarr-key-changed' });
  // So does a node of a tree as it was opened, before any refresh (the later opening's, of the first save's files).
  const opening = fresh.stored.get('obs/leiden/categories');
  const { opened: freshNow } = await refreshFolderStore(fresh, later.files, { files: replaced.files, removed: replaced.gone });
  await assert.rejects(opening.read(), { code: 'zarr-key-changed' });
  assert.deepEqual([...await freshNow.stored.get('obs/leiden/codes').read()], [...leidenCodes(1)]);
});

// Every cell open, and a subsample (its rows read through the store's whole decoded chunks, `views/cell-subset.js`).
for (const [opening, cellSubset] of [['every cell open', null], ['a subsample open', { mode: 'subsample', method: 'blocks', k: 300, seed: 3, blockSize: 40 }]]) {
  test(`${opening}: a result is presented in the place of an element an earlier save wrote, and a save replaces it there; a removed element leaves the dataset; the file's own keeps its key`, async t => {
    const disk = opfsOnDisk();
    t.after(disk.cleanup);
    t.after(disk.installAsGlobal());
    const directory = writeFolder(scratchFolder(t, 'cellucid-folder-replace-'));
    const call = readerWorker(t);
    const opened = await call('open', { source: folderSource(directory), cellSubset });
    // Each open cell's original position (a subsample's open order): the values of a column at the first 50 open cells.
    const order = opened.cellSubset?.openOrder ?? null;
    // Labels, not codes: a subsample codes a column by the categories its open cells hold.
    const firstRows = codes => Array.from({ length: 50 }, (_, i) => String(codes[order === null ? i : order[i]]));
    const labelsOf = field => [...field.codes].map(code => field.categories[code]);
    const rows = async (of = call) => labelsOf(await of('getObsField', 'leiden', [0, 50], null, 'decide'));
    const first = await keepResult(call, idOf('c'), 'leiden', [leidenSpec(0), layoutSpec]);
    await call('mount', [first]);
    await call('writeInPlace', folderHandle(directory), {
      write: [{ slot: 'obs', key: 'leiden', modality: null, id: first.id }, { slot: 'obsm', key: 'X_new', modality: null, id: first.id }],
      changes: { cellucid: { computed: computedRecord([{ id: first.id, method: 'leiden', keys: ['obs/leiden', 'obsm/X_new'] }]) } },
    }, null, null);
    // Read from the file now: what is decoded of it is kept for the next read.
    assert.deepEqual(await rows(), firstRows(leidenCodes(0)));

    // The file's own element keeps its key; one an earlier save wrote has a result presented in its place.
    const own = await keepResult(call, idOf('d'), 'labels', [{ slot: 'obs', key: 'cell_type', role: 'final', column: { kind: 'categorical', codes: leidenCodes(2), categories: ['0', '1', '2'], ordered: false } }]);
    await assert.rejects(call('mount', [own]), { code: 'stored-key' });
    const second = await keepResult(call, idOf('e'), 'leiden', [leidenSpec(1)]);
    const mounted = await call('mount', [second]);
    assert.deepEqual(mounted.obsKeys.filter(key => key === 'leiden'), ['leiden'], 'presented in its place: one key, in its place in the list');
    assert.deepEqual(await rows(), firstRows(leidenCodes(1)));
    // The key was the folder's element and is the result's now: another array under a key the dataset had, which
    // the page reads again, not a key that joined. Let go, the folder's element is under it again: not a key that left.
    const leiden = [{ slot: 'obs', key: 'leiden', modality: null }];
    assert.deepEqual({ added: mounted.added, removed: mounted.removed, replaced: mounted.replaced }, { added: [], removed: [], replaced: leiden });
    const back = await call('mount', []);
    assert.deepEqual({ added: back.added, removed: back.removed, replaced: back.replaced }, { added: [], removed: [], replaced: leiden });
    assert.deepEqual(back.obsKeys.filter(key => key === 'leiden'), ['leiden'], 'the folder\'s element is listed again');
    assert.deepEqual(await rows(), firstRows(leidenCodes(0)));
    await call('mount', [second]);
    assert.deepEqual(await rows(), firstRows(leidenCodes(1)));

    // The save replaces it there, and removes the layout the state no longer names.
    const reply = await call('writeInPlace', folderHandle(directory), {
      write: [{ slot: 'obs', key: 'leiden', modality: null, id: second.id }],
      replace: [{ slot: 'obs', key: 'leiden', modality: null, id: first.id }],
      remove: [{ slot: 'obsm', key: 'X_new', modality: null, id: first.id }],
      changes: { cellucid: { computed: computedRecord([{ id: second.id, method: 'leiden', keys: ['obs/leiden'] }]) } },
    }, null, null);
    assert.deepEqual(reply.mount.results, []);
    assert.deepEqual(reply.mount.removed, [{ slot: 'obsm', key: 'X_new', modality: null }]);
    // Read from the file again: nothing decoded of what was there before is taken for it.
    assert.deepEqual(await rows(), firstRows(leidenCodes(1)));
    const probes = await call('probeMapping', { counts: false });
    assert.ok(!JSON.stringify(probes).includes('X_new'), 'the removed layout is no longer offered');
    const later = readerWorker(t);
    await later('open', { source: folderSource(directory), cellSubset });
    assert.deepEqual(await rows(later), firstRows(leidenCodes(1)), 'a later opening reads what was saved');
  });
}

test('a file of the folder deleted under the reader fails its read on the page named by its path, with the worker\'s own stack, the request and the read it failed in', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const directory = writeFolder(scratchFolder(t, 'cellucid-folder-deleted-'));
  // Each file as a browser gives a picked folder's: a snapshot of the file on disk, which reads no more once it is gone.
  const files = new Map();
  for (const key of folderFiles(directory).keys()) files.set(`cells.zarr/${key}`, await openAsBlob(path.join(directory, ...key.split('/'))));
  const call = readerWorker(t);
  await call('open', { source: { files, rootName: 'cells.zarr' } });
  const codes = 'obs/cell_type/codes/0';
  rmSync(path.join(directory, ...codes.split('/')));
  await assert.rejects(call('getObsField', 'cell_type', null, null, 'decide'), error => {
    const named = [error, error.cause].find(each => each?.path !== undefined);
    assert.equal(isExplainedFailure(error), true, 'said as what it is, with what to do next');
    assert.equal(named?.path, `cells.zarr/${codes}`, 'the file named by its path in the folder');
    assert.ok(isRefusedFileRead(named), 'the browser\'s refusal is its cause');
    assert.equal(error.thread, 'the AnnData reader worker');
    assert.equal(error.request, 'getObsField');
    assert.equal(typeof (error.read ?? error.cause?.read), 'string', 'the read it failed in');
    assert.match(error.stack, /formats\/zarr\/stores\/directory\.js/, 'the frames of the worker that raised it');
    return true;
  });
});
