/**
 * Writing into a Zarr folder of this computer in place
 * (`data/anndata/write/in-place.js`), over a folder kept in memory
 * (`helpers/volume.mjs`: only the writer and the app's reader read it here)
 * behind a handle that behaves as Chromium's (`helpers/folder-handle.mjs`), on
 * anndata 0.12's Zarr v2 and v3 folders with and without consolidated
 * metadata, a frame with no columns, a Cellucid-ready store and a MuData:
 *
 * - after a save, every file the folder held keeps its bytes but the
 *   documents that list what it holds and Cellucid's records; the app's
 *   reader reads the folder's own elements as before and each new one as
 *   it was presented; each new element is, file for file, what a copy of
 *   the dataset writes of it; the consolidated metadata keeps its keys in
 *   path order; both marks name each element written;
 * - a second save replaces and removes only what an earlier save wrote, as
 *   both its marks name it; a file's own element, and one whose mark another
 *   writer removed, is never replaced; a folder changed since it was read,
 *   one another tab is saving into, a second tab's save after a first into a
 *   folder without consolidated metadata, a group the folder holds but does
 *   not list, and a journal of a newer Cellucid are refused before a byte is
 *   written; a cancelled save is undone at once;
 * - **a crash at every operation in turn**, on every folder kind: the app's
 *   reader reads the folder an adding save left as before (before its
 *   commit) or with each new element whole (after it), a replacing save's
 *   with each element whole or absent, never mixed; every file of the
 *   folder's own keeps its bytes; and the next save finishes it, unless
 *   another program changed the folder since, when it is refused and writes
 *   nothing.
 *
 * What anndata, zarr-python, mudata, scanpy and cellucid-r read of these
 * folders is `anndata-in-place-cross-language.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { IN_PLACE_ATTRIBUTE, IN_PLACE_JOURNAL, IN_PLACE_RECORD, inPlaceEntries, removeInterruptedRecord, writeInPlace } from '../assets/js/data/anndata/write/in-place.js';
import { REPLACING_SUFFIX } from '../assets/js/formats/zarr/stores/folder-writer.js';
import { folderFilesAfter } from '../assets/js/formats/zarr/stores/directory.js';
import { isArrayNode, isGroup } from '../assets/js/formats/store.js';
import { frameRows } from '../assets/js/data/anndata/elements.js';
import { elementPath } from '../assets/js/data/anndata/element-slots.js';
import { copyFolder, diskOperations, filesOf, folderFiles, folderHandle, memoryFolder } from './helpers/folder-handle.mjs';
import { directoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { copyEntries, elementsStore, extractStore, openFolder, presentedWith } from './helpers/in-place-fixtures.mjs';
import { mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from './helpers/volume.mjs';

// ---------------------------------------------------------------------------
// The folders.

const ANNDATA = 'anndata/anndata-0.12.19.zip';

/** Each folder a save is made into: where it comes from, and what is taken out of it. */
const FOLDERS = [
  { name: 'Zarr v2, consolidated (anndata 0.12)', corpus: ANNDATA, inner: 'obs_categoricals.v2.zarr.zip' },
  { name: 'Zarr v3, consolidated (anndata 0.12)', corpus: ANNDATA, inner: 'obs_categoricals.v3.zarr.zip' },
  { name: 'Zarr v2 without .zmetadata', corpus: ANNDATA, inner: 'obs_categoricals.v2.zarr.zip', listed: true },
  { name: 'Zarr v3 without consolidated metadata', corpus: ANNDATA, inner: 'obs_categoricals.v3.zarr.zip', listed: true },
  { name: 'frames with no columns', corpus: ANNDATA, inner: 'obs_no_columns.v2.zarr.zip' },
  { name: 'a Cellucid-ready store', corpus: null, inner: 'cellucid-ready/ready.zarr.zip' },
  { name: 'a MuData (Zarr v3)', corpus: 'mudata/mudata-0.4.1.zip', inner: 'citeseq.zarr.zip' },
];

/** The folder of `spec`, extracted into `directory`, its consolidated metadata taken out where it is listed. */
async function makeFolder(directory, spec) {
  await extractStore(directory, spec.corpus, spec.inner);
  if (spec.listed) {
    if (readdirSync(directory).includes('.zmetadata')) unlinkSync(path.join(directory, '.zmetadata'));
    else {
      const root = JSON.parse(readFileSync(path.join(directory, 'zarr.json'), 'utf8'));
      delete root.consolidated_metadata;
      writeFileSync(path.join(directory, 'zarr.json'), JSON.stringify(root, null, 2));
    }
  }
  return directory;
}

// ---------------------------------------------------------------------------
// The elements a save adds, presented beside the folder's own.

/**
 * What a save adds to the folder open as `opened`, at `generation` (values
 * differ by it): mounted results (an obs categorical, an obsm array, a
 * graph, an uns record; in a MuData a modality's obsm), and the changes'
 * own (an obs column, colours, Cellucid's records).
 */
async function additions(opened, generation = 1, { few = false } = {}) {
  const nObs = frameRows(opened.root.get('obs'));
  const modality = Array.isArray(opened.root.modalities) ? opened.root.modalities[0] : null;
  const entries = 3 * nObs;
  const store = await elementsStore(async writer => {
    for (const group of ['obs', 'obsm', 'obsp', 'uns']) writer.dict(group);
    await writer.column('obs/leiden', { kind: 'categorical', codes: Int8Array.from({ length: nObs }, (_, i) => (i + generation) % 3), categories: ['0', '1', '2'], ordered: false }, 'cell');
    await writer.array('obsm/X_new', { values: Float32Array.from({ length: nObs * 2 }, (_, i) => i / 7 + generation), shape: [nObs, 2], role: 'cell-rows' });
    await writer.sparse('obsp/new_graph', {
      format: 'csr',
      shape: [nObs, nObs],
      data: { values: Float32Array.from({ length: entries }, (_, i) => (i % 5) / 4 + generation) },
      indices: { values: Int32Array.from({ length: entries }, (_, i) => (Math.floor(i / 3) + 1 + (i % 3)) % nObs) },
      indptr: { values: Int32Array.from({ length: nObs + 1 }, (_, i) => 3 * i) },
    });
    await writer.unsValue('uns/leiden', { params: { resolution: generation, n_iterations: -1 } });
    if (modality !== null) {
      writer.dict('mod');
      writer.dict(`mod/${modality.name}`);
      writer.dict(`mod/${modality.name}/obsm`);
      await writer.array(`mod/${modality.name}/obsm/X_mod`, { values: Float64Array.from({ length: modality.nCells * 3 }, (_, i) => -i * generation), shape: [modality.nCells, 3], role: 'cell-rows' });
    }
  });
  const mounted = [
    { slot: 'obs', key: 'leiden' },
    { slot: 'obsm', key: 'X_new' },
    { slot: 'obsp', key: 'new_graph' },
    { slot: 'uns', key: 'leiden' },
    ...(modality === null ? [] : [{ slot: 'obsm', key: 'X_mod', modality: modality.name }]),
  ].filter(element => !few || element.slot === 'obs' || element.slot === 'obsm');
  const root = presentedWith(opened.root, mounted.map(element => ({ path: elementPath(element), node: store.get(elementPath(element)) })));
  const changes = {
    obs: [{ name: 'mine', column: { kind: 'numbers', values: Float32Array.from({ length: nObs }, (_, i) => i * generation) } }],
    uns: { mine_colors: ['#ff0000', `#00ff0${generation}`] },
    cellucid: { computed: JSON.stringify([{ id: `leiden-${generation}`, method: 'leiden', recipe: {}, keys: ['obs/leiden', 'uns/leiden'] }]) },
  };
  const ids = element => (element.key === 'mine' || element.key === 'mine_colors' ? `field-${generation}` : `result-${generation}`);
  const write = [...mounted, { slot: 'obs', key: 'mine' }, { slot: 'uns', key: 'mine_colors' }].map(element => ({ ...element, modality: element.modality ?? null, id: ids(element) }));
  return { root, store, write, changes };
}

/** The key of an element in the `in_place` record. */
const recordKey = element => `${element.modality === null ? '' : `${element.modality}:`}${element.slot}/${element.key}`;

/**
 * A save planned against the folder as opened, as a plan of the page plans
 * one: each element replaced where an earlier save wrote it (both marks name
 * it alike), else written; each of `remove` removed where an earlier save
 * wrote it.
 */
function planned(opened, adding, { remove = [] } = {}) {
  const marks = new Map(opened.recorded.map(entry => [entry.key, entry.id]));
  const ours = element => marks.has(recordKey(element)) && attributeOf(opened, element) === marks.get(recordKey(element));
  return {
    root: adding.root,
    write: adding.write,
    replace: adding.write.filter(ours).map(element => ({ ...element, id: marks.get(recordKey(element)) })),
    remove: remove.filter(ours).map(element => ({ ...element, id: marks.get(recordKey(element)) })),
    changes: adding.changes,
  };
}

function attributeOf(opened, element) {
  return opened.root.get(elementPath(element))?.attrs?.[IN_PLACE_ATTRIBUTE] ?? null;
}

/** Open a folder as the app does, with its `in_place` record read. */
async function open(directory) {
  const opened = await openFolder(directory);
  const node = opened.root.get(`uns/cellucid/${IN_PLACE_RECORD}`);
  return { ...opened, recorded: node === null || node === undefined ? [] : inPlaceEntries(await node.read()) };
}

/** Save into the folder at `directory` as opened (`onRecovered`: told what undoing a failed save changed). */
function save(directory, opened, request, { disk = diskOperations(), readOptions = {}, onRecovered = null } = {}) {
  return writeInPlace(request.root, folderHandle(directory, disk), request, { read: opened.files, zarrFormat: opened.zarrVersion, readOptions, onRecovered });
}

/** Each file of `files` as a save checks the folder against it: its size and time, by key. */
const asRead = files => Object.fromEntries([...files].map(([key, file]) => [key, [file.size, file.lastModified]]).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The folder as opened, with what a save, or the undoing of one, says it changed: as the reader takes it in. */
const takenIn = (opened, { files, gone }) => ({ ...opened, files: folderFilesAfter(opened.files, { files, removed: gone }) });

// ---------------------------------------------------------------------------
// Reading what a folder holds.

/** Every array below `node`, by its path, read whole. */
async function valuesBelow(node, at = '', out = new Map()) {
  if (isArrayNode(node)) {
    out.set(at, await node.read());
    return out;
  }
  if (!isGroup(node)) return out;
  for (const key of node.keys()) await valuesBelow(node.get(key), at === '' ? key : `${at}/${key}`, out);
  return out;
}

function bitsOf(values) {
  if (ArrayBuffer.isView(values)) return Buffer.from(values.buffer, values.byteOffset, values.byteLength).toString('hex');
  return JSON.stringify(values, (_, value) => (typeof value === 'bigint' ? `${value}n` : value));
}

function sameValues(actual, expected, label) {
  assert.ok(actual !== undefined, `${label} is there`);
  assert.equal(bitsOf(actual), bitsOf(expected), `${label} holds the same values`);
}

/** The keys of the consolidated metadata of a folder, or null without one. */
function consolidatedKeys(directory) {
  const names = readdirSync(directory);
  if (names.includes('.zmetadata')) return Object.keys(JSON.parse(readFileSync(path.join(directory, '.zmetadata'), 'utf8')).metadata);
  if (!names.includes('zarr.json')) return null;
  const root = JSON.parse(readFileSync(path.join(directory, 'zarr.json'), 'utf8'));
  return root.consolidated_metadata == null ? null : Object.keys(root.consolidated_metadata.metadata);
}

/** The `column-order` the folder's `obs` stores (a MuData's global obs: its own columns only). */
function storedColumns(files) {
  const document = JSON.parse(new TextDecoder().decode(files.get('obs/.zattrs') ?? files.get('obs/zarr.json')));
  return document.attributes?.['column-order'] ?? document['column-order'];
}

/** Whether a key is a document the protocol may rewrite: the consolidated metadata, a frame's, a record's file. */
function rewritable(key, frames) {
  return key === '.zmetadata' || key === 'zarr.json' || key.startsWith('uns/cellucid/') ||
    frames.some(frame => key === `${frame}/.zattrs` || key === `${frame}/zarr.json`);
}

/** The values of every array of the folder's own elements, as the app reads them. */
async function ownValues(opened) {
  return valuesBelow(opened.root);
}

// ---------------------------------------------------------------------------

test('a save adds each element as a copy writes it, marked twice, and rewrites only the lists and the records', async t => {
  for (const spec of FOLDERS) {
    const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const opened = await open(directory);
    const before = filesOf(directory);
    const consolidatedBefore = consolidatedKeys(directory);
    assert.equal(consolidatedBefore === null, spec.listed === true || spec.inner === 'citeseq.zarr.zip' && consolidatedBefore === null, `${spec.name}: consolidated as made`);
    const own = await ownValues(opened);
    const adding = await additions(opened);
    const result = await save(directory, opened, planned(opened, adding));
    const label = spec.name;

    // The folder's own files keep their bytes but the lists and the records.
    const after = filesOf(directory);
    const frames = ['obs'];
    for (const [key, bytes] of before) {
      assert.ok(after.has(key), `${label}: ${key} is still there`);
      if (!rewritable(key, frames)) assert.ok(Buffer.from(after.get(key)).equals(Buffer.from(bytes)), `${label}: ${key} keeps its bytes`);
    }
    assert.ok(!after.has(IN_PLACE_JOURNAL), `${label}: no journal is left`);
    assert.ok(![...after.keys()].some(key => key.endsWith(REPLACING_SUFFIX)), `${label}: no replacement is left beside its file`);
    const keys = consolidatedKeys(directory);
    if (consolidatedBefore === null) assert.equal(keys, null, `${label}: a folder without consolidated metadata gains none`);
    else assert.deepEqual(keys, [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), `${label}: the consolidated metadata keeps its keys in path order`);
    assert.deepEqual(result.written.map(element => elementPath(element)), adding.write.map(element => elementPath(element)), `${label}: every element is written`);
    assert.equal(result.finishedEarlier, false);
    for (const key of result.files.keys()) assert.ok(after.has(key), `${label}: ${key} is answered as written`);

    // The app reads the folder's own as before, and every new element as presented.
    const again = await open(directory);
    const read = await ownValues(again);
    for (const [at, values] of own) {
      if (!at.startsWith('uns/cellucid/')) sameValues(read.get(at), values, `${label}: ${at}`);
    }
    for (const element of adding.write) {
      const at = elementPath(element);
      const expected = await valuesBelow(adding.root.get(at), at);
      for (const [inner, values] of expected) sameValues(read.get(inner), values, `${label}: ${inner}`);
      assert.equal(again.root.get(at).attrs[IN_PLACE_ATTRIBUTE], element.id, `${label}: ${at} is marked`);
    }
    assert.deepEqual(again.recorded, adding.write.map(element => ({ key: recordKey(element), id: element.id }))
      .sort((a, b) => (a.key < b.key ? -1 : 1)), `${label}: the record names each element written`);
    assert.deepEqual(result.inPlace, again.recorded, `${label}: the record is answered as written`);
    assert.equal(again.root.get('uns/cellucid/computed') === null, false);
    assert.equal(await again.root.get('uns/cellucid/computed').read(), adding.changes.cellucid.computed, `${label}: Cellucid's records are written`);
    assert.deepEqual(storedColumns(after), [...storedColumns(before), 'leiden', 'mine'], `${label}: the frame lists its new columns after its own`);

    // File for file what a copy writes of each element (Zarr v2: a copy is v2), but the mark.
    if (opened.zarrVersion === 2) {
      const copy = await copyEntries(adding.root, adding.changes);
      for (const element of adding.write) {
        const at = elementPath(element);
        const inFolder = [...after.keys()].filter(key => key.startsWith(`${at}/`));
        assert.ok(inFolder.length > 0);
        for (const key of inFolder) {
          assert.ok(copy.has(key), `${label}: the copy writes ${key}`);
          if (key.endsWith('.zattrs') && key === `${at}/.zattrs`) {
            const { [IN_PLACE_ATTRIBUTE]: mark, ...attrs } = JSON.parse(new TextDecoder().decode(after.get(key)));
            assert.equal(mark, element.id);
            assert.deepEqual(attrs, JSON.parse(new TextDecoder().decode(copy.get(key))), `${label}: ${key} is the copy's but the mark`);
          } else if (/\.z(array|attrs|group)$/.test(key)) {
            assert.deepEqual(JSON.parse(new TextDecoder().decode(after.get(key))), JSON.parse(new TextDecoder().decode(copy.get(key))), `${label}: ${key} is the copy's`);
          } else {
            assert.ok(Buffer.from(after.get(key)).equals(Buffer.from(copy.get(key))), `${label}: ${key} holds the copy's bytes`);
          }
        }
      }
    }
  }
});

test('a second save replaces and removes only what an earlier save wrote, as both marks name it', async t => {
  for (const spec of [FOLDERS[0], FOLDERS[1], FOLDERS[3], FOLDERS[5], FOLDERS[6]]) {
    const label = spec.name;
    const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const first = await open(directory);
    const own = await ownValues(first);
    const one = await additions(first, 1);
    await save(directory, first, planned(first, one));

    // The second save writes the same keys anew (replace) but obsm/X_new, which it removes.
    const second = await open(directory);
    const betweenFiles = filesOf(directory);
    const two = await additions(second, 2);
    two.write = two.write.filter(element => element.key !== 'X_new');
    const request = planned(second, two, { remove: [{ slot: 'obsm', key: 'X_new', modality: null }] });
    assert.equal(request.replace.length, two.write.length, `${label}: every element written again is the first save's`);
    assert.equal(request.remove.length, 1);
    const result = await save(directory, second, request);
    assert.deepEqual(result.replaced.map(element => elementPath(element)), two.write.map(element => elementPath(element)));
    assert.deepEqual(result.removed, [{ slot: 'obsm', key: 'X_new', modality: null }]);

    const after = filesOf(directory);
    for (const [key, bytes] of betweenFiles) {
      const written = two.write.some(element => key.startsWith(`${elementPath(element)}/`)) || key.startsWith('obsm/X_new/');
      if (!written && !rewritable(key, ['obs'])) assert.ok(Buffer.from(after.get(key)).equals(Buffer.from(bytes)), `${label}: ${key} keeps its bytes`);
    }
    assert.ok(![...after.keys()].some(key => key.startsWith('obsm/X_new/')), `${label}: the removed element is gone`);
    const again = await open(directory);
    const read = await ownValues(again);
    for (const [at, values] of own) if (!at.startsWith('uns/cellucid/')) sameValues(read.get(at), values, `${label}: ${at}`);
    for (const element of two.write) {
      const at = elementPath(element);
      if (at === 'obs/mine') sameValues(read.get(at), two.changes.obs[0].column.values, `${label}: ${at}, the second save's`);
      else if (at === 'uns/mine_colors') sameValues(read.get(at), two.changes.uns.mine_colors, `${label}: ${at}, the second save's`);
      else for (const [inner, values] of await valuesBelow(two.root.get(at), at)) sameValues(read.get(inner), values, `${label}: ${inner}, the second save's`);
      assert.equal(again.root.get(at).attrs[IN_PLACE_ATTRIBUTE], element.id, `${label}: ${at} is marked by the second save`);
    }
    assert.equal(again.root.get('obsm/X_new') ?? null, null);
    assert.deepEqual(again.recorded, two.write.map(element => ({ key: recordKey(element), id: element.id })).sort((a, b) => (a.key < b.key ? -1 : 1)),
      `${label}: the record names what the folder holds of the saves, the removed one no more`);
    assert.deepEqual(storedColumns(after), [...storedColumns(betweenFiles)], `${label}: a replaced column keeps its place`);
  }
});

test("a file's own element, and one whose mark another program took away, is never replaced or removed", async t => {
  const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), FOLDERS[0]);
  const first = await open(directory);
  const one = await additions(first, 1);
  await save(directory, first, planned(first, one));

  // The folder's own column, named as if a save had written it.
  let opened = await open(directory);
  let before = filesOf(directory);
  const own = { slot: 'obs', key: 'plain', modality: null, id: 'result-1' };
  const theirs = await additions(opened, 2);
  // Each refusal says which element by its path, and why by its key.
  const refused = (code, path) => error => error.code === code && error.message.startsWith(`${path} `);
  await assert.rejects(save(directory, opened, { ...planned(opened, theirs), write: [...theirs.write, own], replace: [own] }),
    refused('FOLDERS_OWN', 'obs/plain'));
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  // Written over without a replace: refused as a key the folder holds.
  await assert.rejects(save(directory, opened, { ...planned(opened, theirs), replace: [] }), { code: 'IN_FOLDER_ALREADY' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  await assert.rejects(save(directory, opened, { root: theirs.root, write: [], remove: [own], changes: {} }), refused('FOLDERS_OWN', 'obs/plain'));

  // Another program rewrote obs/leiden's attributes, as anndata writes them: its mark is gone.
  const attributes = path.join(directory, 'obs/leiden/.zattrs');
  const { [IN_PLACE_ATTRIBUTE]: mark, ...rest } = JSON.parse(readFileSync(attributes, 'utf8'));
  assert.equal(mark, 'result-1');
  writeFileSync(attributes, JSON.stringify(rest, null, 4));
  opened = await open(directory);
  before = filesOf(directory);
  const leiden = { slot: 'obs', key: 'leiden', modality: null, id: 'result-1' };
  await assert.rejects(save(directory, opened, { ...planned(opened, theirs), replace: [leiden] }), refused('FOLDERS_OWN', 'obs/leiden'));
  await assert.rejects(save(directory, opened, { root: theirs.root, write: [], remove: [leiden], changes: {} }), refused('FOLDERS_OWN', 'obs/leiden'));
  // The record names another id than the element's mark: the folder's own too.
  await assert.rejects(save(directory, opened, { root: theirs.root, write: [], remove: [{ slot: 'obsm', key: 'X_new', modality: null, id: 'result-9' }], changes: {} }),
    refused('FOLDERS_OWN', 'obsm/X_new'));
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
});

test('a folder changed since it was read, another tab saving into it, and a journal this Cellucid cannot read are refused before a byte is written', async t => {
  const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), FOLDERS[0]);
  const opened = await open(directory);
  const adding = await additions(opened);

  // A document the save rewrites changed after the reader read it.
  const attributes = path.join(directory, 'obs/.zattrs');
  const text = readFileSync(attributes, 'utf8');
  writeFileSync(attributes, `${text}\n`);
  let before = filesOf(directory);
  await assert.rejects(save(directory, opened, planned(opened, adding)), { code: 'FOLDER_CHANGED' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  writeFileSync(attributes, text);

  // A path the save would make is there already, though the folder did not list it.
  const fresh = await open(directory);
  writeFileSync(path.join(directory, 'obsm', 'X_new'), 'not a node');
  before = filesOf(directory);
  await assert.rejects(save(directory, fresh, planned(fresh, await additions(fresh))),
    error => error.code === 'IN_FOLDER_ALREADY' && error.message.startsWith('obsm/X_new '));
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  unlinkSync(path.join(directory, 'obsm', 'X_new'));

  // Two saves at once into the folder as one tab read it: the second finds the folder held, and is refused.
  const reopened = await open(directory);
  const request = planned(reopened, await additions(reopened));
  const [a, b] = await Promise.allSettled([save(directory, reopened, request), save(directory, reopened, request)]);
  assert.equal([a, b].filter(outcome => outcome.status === 'fulfilled').length, 1, 'one of two saves at once runs');
  assert.equal([a, b].find(outcome => outcome.status === 'rejected').reason.code, 'FOLDER_BUSY');

  // A journal of a newer Cellucid: refused, never taken for none.
  const later = await open(directory);
  writeFileSync(path.join(directory, IN_PLACE_JOURNAL), JSON.stringify({ cellucid: 'cellucid-in-place', version: 99, stage: 'write' }));
  before = filesOf(directory);
  await assert.rejects(save(directory, later, planned(later, await additions(later, 2))), { code: 'JOURNAL_UNREADABLE' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  // A journal of a save in another Zarr format than the folder's: refused, never finished as this format.
  writeFileSync(path.join(directory, IN_PLACE_JOURNAL), JSON.stringify({ cellucid: 'cellucid-in-place', version: 1, zarr_format: 3, stage: 'write', add: [], hide: [], frames: {} }));
  before = filesOf(directory);
  await assert.rejects(save(directory, later, planned(later, await additions(later, 2))), { code: 'JOURNAL_OTHER_FORMAT' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');

  // Two tabs that read a folder without consolidated metadata alike, saving one after the other: the first makes
  // uns['cellucid'], which the second's reading did not hold; the second finds it, and is refused before a byte is
  // written, so the first's record stays.
  for (const spec of [FOLDERS[2], FOLDERS[3]]) {
    const listed = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const [tabA, tabB] = [await open(listed), await open(listed)];
    await save(listed, tabA, savingOnly(await additions(tabA, 1), ['obsm/X_new']));
    const recorded = [{ key: 'obsm/X_new', id: 'result-1' }];
    assert.deepEqual((await open(listed)).recorded, recorded, `${spec.name}: the first tab's save is recorded`);
    before = filesOf(listed);
    await assert.rejects(save(listed, tabB, savingOnly(await additions(tabB, 2), ['obsp/new_graph'])), { code: 'FOLDER_CHANGED' }, `${spec.name}: the second tab is refused`);
    assert.deepEqual(filesOf(listed), before, `${spec.name}: nothing is written`);
  }

  // A group the folder holds that its consolidated metadata does not list (written after it was consolidated): what
  // a save would make there is the folder's own, so the save is refused, and the group keeps every file.
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    const unlisted = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const opened = await open(unlisted);
    writeGroup(unlisted, 'uns/cellucid', opened.zarrVersion, { owner: 'the person' });
    writeGroup(unlisted, 'uns/cellucid/notes', opened.zarrVersion, { kept: true });
    const holding = await open(unlisted);
    before = filesOf(unlisted);
    await assert.rejects(save(unlisted, holding, planned(holding, await additions(holding))), error => error.code === 'FOLDER_HOLDS_UNLISTED' && error.message.includes('uns/cellucid'), `${spec.name}: refused`);
    assert.deepEqual(filesOf(unlisted), before, `${spec.name}: nothing is written`);
  }
});

/** A save of only the elements at `paths` of what `adding` presents, with its Cellucid records: no frame changes. */
function savingOnly(adding, paths) {
  return { root: adding.root, write: adding.write.filter(element => paths.includes(elementPath(element))), replace: [], remove: [], changes: { cellucid: adding.changes.cellucid } };
}

/** A group of the folder at `directory` written as anndata writes a dict, with `attributes` besides. */
function writeGroup(directory, at, zarrVersion, attributes) {
  const folder = path.join(directory, ...at.split('/'));
  mkdirSync(folder, { recursive: true });
  const attrs = { 'encoding-type': 'dict', 'encoding-version': '0.1.0', ...attributes };
  if (zarrVersion === 2) {
    writeFileSync(path.join(folder, '.zgroup'), JSON.stringify({ zarr_format: 2 }));
    writeFileSync(path.join(folder, '.zattrs'), JSON.stringify(attrs));
  } else {
    writeFileSync(path.join(folder, 'zarr.json'), JSON.stringify({ zarr_format: 3, node_type: 'group', attributes: attrs }));
  }
}

test('a save cancelled, or failing, while it writes is undone at once', async t => {
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const opened = await open(directory);
    const before = filesOf(directory);
    const controller = new AbortController();
    let files = 0;
    const disk = diskOperations({ fail: kind => { if (kind === 'make file' && ++files === 6) controller.abort(new DOMException('Cancelled', 'AbortError')); } });
    await assert.rejects(save(directory, opened, planned(opened, await additions(opened)), { disk, readOptions: { signal: controller.signal } }), /Cancelled|abort/i);
    assert.deepEqual(filesOf(directory), before, `${spec.name}: the folder is as it was`);

    let closes = 0;
    const failing = diskOperations({ fail: kind => { if (kind === 'close' && ++closes === 4) throw new Error('the disk is full'); } });
    const again = await open(directory);
    await assert.rejects(save(directory, again, planned(again, await additions(again)), { disk: failing }), /the disk is full/);
    assert.deepEqual(filesOf(directory), before, `${spec.name}: a failed save leaves the folder as it was`);
  }
});

test('a cancel, or a failure, once the save has recorded its commit: the save finishes whole and resolves, and the next save finds the folder as it said', async t => {
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    const scratch = memoryFolder(t);
    // The same save, uncut, into a copy of the folder: what the folder holds once it is done.
    const reference = copyFolder(await makeFolder(path.join(scratch, 'source.zarr'), spec), path.join(scratch, 'reference.zarr'));
    const uncut = await open(reference);
    await save(reference, uncut, planned(uncut, await additions(uncut)));
    for (const cut of ['cancel', 'failure']) {
      const directory = copyFolder(path.join(scratch, 'source.zarr'), path.join(scratch, `${cut}.zarr`));
      const opened = await open(directory);
      const controller = new AbortController();
      let cutShort = false;
      // Cut at the first disk operation after the journal records the commit's stage.
      const disk = diskOperations({ fail: () => {
        if (cutShort || journalStage(directory) !== 'show') return;
        cutShort = true;
        if (cut === 'cancel') controller.abort(new DOMException('Cancelled', 'AbortError'));
        else throw new Error('the disk is full');
      } });
      const result = await save(directory, opened, planned(opened, await additions(opened)), { disk, readOptions: { signal: controller.signal } });
      assert.ok(cutShort, `${spec.name}: cut short (${cut}) after the commit was recorded`);
      assert.ok(result.written.length > 0, `${spec.name}, ${cut}: it says what it wrote`);
      assert.deepEqual(filesOf(directory), filesOf(reference), `${spec.name}, ${cut}: the folder holds the whole save, and no journal`);
      // As said, taken in: the folder as read is the folder as it is, and the next save, planned on the folder as the
      // reader now presents it, writes.
      assert.deepEqual(asRead(takenIn(opened, result).files), asRead(folderFiles(directory)), `${spec.name}, ${cut}: the files as said`);
      const presented = { ...(await open(directory)), files: takenIn(opened, result).files };
      const again = await save(directory, presented, planned(presented, await additions(presented, 2, { few: true })));
      assert.ok(again.replaced.length > 0, `${spec.name}, ${cut}: the next save replaces what this one wrote`);
    }
  }
});

test('a save undone after it hid what it replaces says what the undoing changed: the next save, taking that in, finds the folder as read', async t => {
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const first = await open(directory);
    await save(directory, first, planned(first, await additions(first)));
    // A second save replaces every element the first wrote, and fails once it has hidden them and started writing.
    const opened = await open(directory);
    const request = planned(opened, await additions(opened, 2));
    assert.ok(request.replace.length > 0, `${spec.name}: the second save replaces`);
    let made = 0;
    const disk = diskOperations({ fail: kind => { if (journalStage(directory) === 'write' && kind === 'make file' && ++made === 3) throw new Error('the disk is full'); } });
    const told = [];
    await assert.rejects(save(directory, opened, request, { disk, onRecovered: changes => { told.push(changes); } }), /the disk is full/);
    assert.equal(told.length, 1, `${spec.name}: told once`);
    const [changes] = told;
    // What it hid had begun to be removed: gone, and said so, as the elements they were.
    const key = element => `${element.modality ?? ''}:${element.slot}/${element.key}`;
    assert.deepEqual(changes.removed.map(key).sort(), request.replace.map(key).sort(), `${spec.name}: the elements it hid are gone`);
    assert.deepEqual([changes.written, changes.replaced], [[], []]);
    for (const element of request.replace) assert.equal(readdirSync(directory).includes(element.slot) && filesOf(directory).has(`${elementPath(element)}/.zattrs`), false);
    // Not taken in, the folder is not as read; taken in, it is, and the next save writes.
    assert.deepEqual(asRead(takenIn(opened, changes).files), asRead(folderFiles(directory)), `${spec.name}: the files as said`);
    const adding = await additions(opened, 3);
    const fresh = { root: adding.root, write: adding.write, replace: [], remove: [], changes: adding.changes };
    await assert.rejects(save(directory, opened, fresh), error => error.code === 'FOLDER_CHANGED');
    const result = await save(directory, takenIn(opened, changes), fresh);
    assert.deepEqual(result.written.map(key).sort(), fresh.write.map(key).sort(), `${spec.name}: every element written again`);
  }
});

/** The stage the journal in `directory` records now, or null (none, or made and not yet written). */
function journalStage(directory) {
  try {
    return JSON.parse(readFileSync(path.join(directory, IN_PLACE_JOURNAL), 'utf8')).stage;
  } catch {
    return null;
  }
}

/**
 * A save into the folder at `directory` as `plan(opened)` plans it, the page dying at the first disk operation
 * `where(kind, name, stage)` names (`stage`: what the journal records then), found on a copy of the folder first.
 */
async function crashWhere(directory, scratch, plan, where) {
  const trial = copyFolder(directory, path.join(scratch, 'trial.zarr'));
  let count = 0;
  let at = null;
  const counting = diskOperations({ fail: (kind, name) => { count++; if (at === null && where(kind, name, journalStage(trial))) at = count; } });
  const tried = await open(trial);
  await save(trial, tried, await plan(tried), { disk: counting });
  rmSync(trial, { recursive: true, force: true });
  assert.ok(at !== null, 'the save makes the operation it is cut short at');
  const opened = await open(directory);
  await assert.rejects(save(directory, opened, await plan(opened), { disk: diskOperations({ crashAt: at }) }), /Crashed at operation/);
}

/**
 * What anndata leaves when another program drops the obs column `name` and consolidates the metadata again: its
 * folder gone, `obs`'s `column-order` without it, the consolidated metadata as the folder holds it.
 */
function dropColumn(directory, name, zarrVersion) {
  rmSync(path.join(directory, 'obs', name), { recursive: true });
  const without = order => order.filter(column => column !== name);
  if (zarrVersion === 2) {
    const attributes = JSON.parse(readFileSync(path.join(directory, 'obs/.zattrs'), 'utf8'));
    attributes['column-order'] = without(attributes['column-order']);
    writeFileSync(path.join(directory, 'obs/.zattrs'), JSON.stringify(attributes, null, 4));
    const consolidated = JSON.parse(readFileSync(path.join(directory, '.zmetadata'), 'utf8'));
    for (const key of Object.keys(consolidated.metadata)) if (key.startsWith(`obs/${name}/`)) delete consolidated.metadata[key];
    consolidated.metadata['obs/.zattrs'] = attributes;
    writeFileSync(path.join(directory, '.zmetadata'), JSON.stringify(consolidated, null, 4));
  } else {
    const document = JSON.parse(readFileSync(path.join(directory, 'obs/zarr.json'), 'utf8'));
    document.attributes['column-order'] = without(document.attributes['column-order']);
    writeFileSync(path.join(directory, 'obs/zarr.json'), JSON.stringify(document, null, 2));
    const root = JSON.parse(readFileSync(path.join(directory, 'zarr.json'), 'utf8'));
    const entries = root.consolidated_metadata.metadata;
    for (const key of Object.keys(entries)) if (key === `obs/${name}` || key.startsWith(`obs/${name}/`)) delete entries[key];
    entries.obs.attributes = document.attributes;
    writeFileSync(path.join(directory, 'zarr.json'), JSON.stringify(root, null, 2));
  }
}

/** Another program's Zarr v2 array of `rows` × 1 float64 zeros written at `at`, without Cellucid's mark. */
function writeOwnArray(directory, at, rows) {
  const folder = path.join(directory, ...at.split('/'));
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, '.zarray'), JSON.stringify({ chunks: [rows, 1], compressor: null, dtype: '<f8', fill_value: 0.0, filters: null, order: 'C', shape: [rows, 1], zarr_format: 2 }));
  writeFileSync(path.join(folder, '.zattrs'), JSON.stringify({ 'encoding-type': 'array', 'encoding-version': '0.2.0' }));
  writeFileSync(path.join(folder, '0.0'), new Uint8Array(rows * 8));
}

test('a save cut short is not finished over a folder another program changed since: the next save is refused, and writes nothing', async t => {
  const adding = async opened => planned(opened, await additions(opened));
  // Cut short while writing (before its commit), and once its show is recorded (after it); another program then
  // drops one of obs's own columns, as anndata does, and the next save would write the save's column lists back.
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    for (const [when, where] of [
      ['while it writes', (kind, _name, stage) => stage === 'write' && kind === 'write'],
      ['at its commit', (_kind, _name, stage) => stage === 'show'],
    ]) {
      const label = `${spec.name}, cut short ${when}`;
      const scratch = memoryFolder(t);
      const directory = await makeFolder(path.join(scratch, 'store.zarr'), spec);
      await crashWhere(directory, scratch, adding, where);
      dropColumn(directory, 'single', (await open(directory)).zarrVersion);
      const before = filesOf(directory);
      const opened = await open(directory);
      await assert.rejects(save(directory, opened, await adding(opened)), { code: 'INTERRUPTED_CHANGED' }, `${label}: refused`);
      assert.deepEqual(filesOf(directory), before, `${label}: nothing is written, the journal left`);
      // The person removes the record: the journal goes, nothing else; the folder no longer holds one to finish.
      assert.equal(await removeInterruptedRecord(folderHandle(directory), { read: opened.files }), true, `${label}: it held one`);
      const after = filesOf(directory);
      assert.deepEqual([...before.keys()].filter(key => !after.has(key)), [IN_PLACE_JOURNAL], `${label}: only the record goes`);
      assert.ok([...after].every(([key, bytes]) => Buffer.compare(bytes, before.get(key)) === 0), `${label}: every other file as it was`);
      assert.equal(await removeInterruptedRecord(folderHandle(directory), { read: opened.files }), false, `${label}: none left`);
    }
  }

  // In a folder without consolidated metadata, another program writes its own element where the save was adding
  // one: the next save does not remove it.
  const scratch = memoryFolder(t);
  const directory = await makeFolder(path.join(scratch, 'store.zarr'), FOLDERS[2]);
  await crashWhere(directory, scratch, adding, (kind, _name, stage) => stage === 'write' && kind === 'write');
  const opened = await open(directory);
  writeOwnArray(directory, 'obsm/X_new', frameRows(opened.root.get('obs')));
  const before = filesOf(directory);
  const again = await open(directory);
  await assert.rejects(save(directory, again, await adding(again)), { code: 'INTERRUPTED_CHANGED' }, 'refused');
  assert.deepEqual(filesOf(directory), before, 'the other program\'s element keeps every file');
});

/** A store that cannot be listed: read as its consolidated metadata says, as anndata and zarr-python read it. */
function unlisted(store) {
  const { list: _list, ...rest } = store;
  return rest;
}

/** The arrays below each element of `elements` in a folder's values, by element path. */
function byElement(values, paths) {
  const out = new Map(paths.map(at => [at, new Map()]));
  for (const [at, value] of values) {
    const owner = paths.find(path => at === path || at.startsWith(`${path}/`));
    if (owner !== undefined) out.get(owner).set(at, value);
  }
  return out;
}

/** Whether two sets of arrays are the same arrays with the same values. */
function same(a, b) {
  return a.size === b.size && [...a].every(([at, value]) => b.has(at) && bitsOf(b.get(at)) === bitsOf(value));
}

/**
 * The operations a save makes, crashed in turn, are split among this many
 * tests (operation `n` in test `n % CRASH_SLICES`): each test runs a few
 * dozen crashes and finishes well within the runner's bound on a test
 * however loaded the machine, and together they crash every operation.
 */
const CRASH_SLICES = 6;

/**
 * Crash a save at every operation in turn of `slice` (operations `slice`,
 * `slice + CRASH_SLICES`, …), on a copy of the folder each time; read what
 * it left as the app reads it; then save again, as the next save is
 * planned from the folder as opened, until the save is done.
 */
async function crashEverywhere(t, spec, { replacing, slice }) {
  const scratch = memoryFolder(t);
  const base = await makeFolder(path.join(scratch, 'base.zarr'), spec);
  const remove = replacing ? [{ slot: 'obsm', key: 'X_new', modality: null }] : [];
  if (replacing) {
    const first = await open(base);
    await save(base, first, planned(first, await additions(first, 1, { few: true })));
  }
  const saveInto = async (directory, disk) => {
    const opened = await open(directory);
    const adding = await additions(opened, 2, { few: true });
    if (replacing) adding.write = adding.write.filter(element => element.key !== 'X_new');
    return save(directory, opened, planned(opened, adding, { remove }), { disk });
  };
  const values = async directory => valuesBelow((await open(directory)).root);
  const baseValues = await values(base);
  const baseFiles = filesOf(base);
  const consolidatedKey = baseFiles.has('.zmetadata') ? '.zmetadata' : baseFiles.has('zarr.json') && consolidatedKeys(base) !== null ? 'zarr.json' : null;

  // A save that is not cut short: how many operations it makes, and what it leaves.
  const whole = path.join(scratch, 'whole.zarr');
  copyFolder(base, whole);
  const counted = diskOperations();
  await saveInto(whole, counted);
  const operations = counted.operations();
  const finalValues = await values(whole);
  // The save's elements, a modality's also where the reader places it in the global slot (`obsm/<modality>:<key>`).
  const modality = (await open(base)).root.modalities?.[0]?.name ?? null;
  const elements = ['obs/leiden', 'obsm/X_new', 'obs/mine', 'uns/mine_colors',
    ...(modality === null ? [] : [`mod/${modality}/obsm/X_mod`, `obsm/${modality}:X_mod`])];
  // Every file the folder held of its own keeps its bytes, whatever the save, its crash and the next save did.
  const ownFilesKept = (directory, label) => {
    const now = filesOf(directory);
    for (const [key, bytes] of baseFiles) {
      if (rewritable(key, ['obs']) || elements.some(element => key.startsWith(`${element}/`))) continue;
      assert.ok(now.has(key) && Buffer.from(now.get(key)).equals(Buffer.from(bytes)), `${label}: the folder's own ${key} keeps its bytes`);
    }
  };
  const finalBy = byElement(finalValues, elements);
  const baseBy = byElement(baseValues, elements);
  assert.ok(operations > 20, `${spec.name}: a save makes ${operations} operations`);
  // The store as a reader of its consolidated metadata reads it: every array below the root, by path.
  const rawElements = elements;
  const rawBase = consolidatedKey === null ? null : await valuesBelow(await openZarr(unlisted(directoryStore(folderFiles(base)))));
  const rawFinal = consolidatedKey === null ? null : await valuesBelow(await openZarr(unlisted(directoryStore(folderFiles(whole)))));
  const rawBaseBy = rawBase === null ? null : byElement(rawBase, rawElements);
  const rawFinalBy = rawFinal === null ? null : byElement(rawFinal, rawElements);

  let committedSeen = false;
  for (let crashAt = slice === 0 ? CRASH_SLICES : slice; crashAt <= operations; crashAt += CRASH_SLICES) {
    const label = `${spec.name}${replacing ? ', replacing' : ''}, a crash at operation ${crashAt} of ${operations}`;
    const directory = path.join(scratch, `at-${crashAt}.zarr`);
    copyFolder(base, directory);
    const disk = diskOperations({ crashAt });
    await assert.rejects(saveInto(directory, disk), /Crashed at operation/, `${label}: the page dies there`);
    assert.ok(disk.crashed);

    ownFilesKept(directory, label);
    // As a reader of the consolidated metadata reads it (anndata, zarr-python), where the folder has one: an
    // adding save before its commit, as before; else each element whole as before, whole as after, or absent.
    const committed = consolidatedKey !== null && !Buffer.from(filesOf(directory).get(consolidatedKey)).equals(Buffer.from(baseFiles.get(consolidatedKey)));
    committedSeen ||= committed;
    if (consolidatedKey !== null) {
      const raw = await openZarr(unlisted(directoryStore(folderFiles(directory))));
      // Every column a frame lists is a node the consolidated metadata holds (anndata reads no frame otherwise).
      for (const name of raw.get('obs').attrs['column-order'] ?? []) assert.ok(raw.get('obs').has(name), `${label}: obs lists '${name}', which the consolidated metadata holds`);
      const left = await valuesBelow(raw);
      const leftBy = byElement(left, rawElements);
      for (const at of rawElements) {
        const [now, was, then] = [leftBy.get(at), rawBaseBy.get(at), rawFinalBy.get(at)];
        assert.ok(same(now, was) || same(now, then) || now.size === 0, `${label}: ${at}, read by its consolidated metadata, is whole as before, whole as after, or absent`);
        if (!replacing && !committed) assert.ok(same(now, was), `${label}: ${at}, read by its consolidated metadata, reads as before the save`);
      }
      for (const [at, value] of rawBase) {
        if (at.startsWith('uns/cellucid/') || rawElements.some(element => at === element || at.startsWith(`${element}/`))) continue;
        if (!replacing && !committed) assert.ok(left.has(at) && bitsOf(left.get(at)) === bitsOf(value), `${label}: ${at} reads as before`);
      }
      if (!replacing && !committed) assert.deepEqual([...left.keys()].sort(), [...rawBase.keys()].sort(), `${label}: nothing new is read before the commit`);
    }

    // As the app opens it: it opens; the folder's own elements read as before. A consolidated folder is read
    // by its consolidated metadata, so each element is whole as before, whole as after, or absent; a listed one
    // shows each node as its documents land (no directory moves), so each array is whole, as before or after.
    const opened = await open(directory);
    const left = await valuesBelow(opened.root);
    const leftBy = byElement(left, elements);
    for (const at of elements) {
      const [now, was, then] = [leftBy.get(at), baseBy.get(at), finalBy.get(at)];
      if (consolidatedKey !== null) {
        assert.ok(same(now, was) || same(now, then) || now.size === 0, `${label}: ${at}, as the app reads it, is whole as before, whole as after, or absent`);
      } else {
        for (const [inner, value] of now) {
          assert.ok(bitsOf(value) === bitsOf(was.get(inner)) || bitsOf(value) === bitsOf(then.get(inner)), `${label}: ${inner}, as the app reads it, is whole as before or as after`);
        }
      }
    }
    for (const [at, value] of baseValues) {
      if (at.startsWith('uns/cellucid/') || elements.some(element => at === element || at.startsWith(`${element}/`))) continue;
      assert.ok(left.has(at) && bitsOf(left.get(at)) === bitsOf(value), `${label}: the folder's own ${at} reads as before`);
    }
    for (const [at, value] of left) {
      if (!at.startsWith('uns/cellucid/')) continue;
      assert.ok(bitsOf(value) === bitsOf(baseValues.get(at)) || bitsOf(value) === bitsOf(finalValues.get(at)), `${label}: the record ${at} is old or new, whole`);
    }

    // The next save finishes it: one that finds it finished stops there, and the folder is opened again.
    let done = false;
    for (let attempt = 0; attempt < 2 && !done; attempt++) {
      try {
        await saveInto(directory, diskOperations());
        done = true;
      } catch (error) {
        assert.equal(error.code, 'SAVE_FINISHED', `${label}: the next save finishes it (${error.message})`);
      }
    }
    assert.ok(done, `${label}: a save after it is done`);
    ownFilesKept(directory, `${label}, saved again`);
    const finished = filesOf(directory);
    assert.ok(!finished.has(IN_PLACE_JOURNAL) && ![...finished.keys()].some(key => key.endsWith(REPLACING_SUFFIX)), `${label}: nothing of the crash is left`);
    const after = await values(directory);
    assert.deepEqual([...after.keys()].sort(), [...finalValues.keys()].sort(), `${label}: the folder holds what a whole save leaves`);
    for (const [at, value] of finalValues) assert.equal(bitsOf(after.get(at)), bitsOf(value), `${label}: ${at} as a whole save leaves it`);
    rmSync(directory, { recursive: true, force: true });
  }
  if (consolidatedKey !== null) assert.ok(committedSeen, `${spec.name}: some crash falls after the commit`);
}

// A save of some 150 operations a folder, each crashed and its stop read and finished, in CRASH_SLICES tests.
for (let slice = 0; slice < CRASH_SLICES; slice++) {
  const which = `operations ≡ ${slice} mod ${CRASH_SLICES}`;
  for (const spec of [FOLDERS[0], FOLDERS[1], FOLDERS[2], FOLDERS[4], FOLDERS[5], FOLDERS[6]]) {
    test(`a save that adds into ${spec.name}, cut short at each operation (${which}), leaves the folder as it was read before its commit and each element whole after it; the next save finishes it`, async t => {
      await crashEverywhere(t, spec, { replacing: false, slice });
    });
  }
  for (const spec of [FOLDERS[0], FOLDERS[1], FOLDERS[3], FOLDERS[4], FOLDERS[6]]) {
    test(`a save that replaces and removes in ${spec.name}, cut short at each operation (${which}), leaves each element whole or absent; the next save finishes it`, async t => {
      await crashEverywhere(t, spec, { replacing: true, slice });
    });
  }
}
