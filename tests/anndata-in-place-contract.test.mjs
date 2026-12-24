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
 * - a table an earlier save wrote is written over itself with its columns or
 *   its categories named anew, and a modality's column, on the modality's own
 *   cells;
 * - a save cut short is not finished over a folder another program changed
 *   since: the next save is refused, and writes nothing.
 *
 * A crash at every operation in turn, on every folder kind, is
 * `anndata-in-place-crashes.mjs`'s (run in the files
 * `anndata-in-place-crashes-<k>-of-3.test.mjs`, beside one another). The
 * folders and the saves are `helpers/in-place-fixtures.mjs`'.
 *
 * What anndata, zarr-python, mudata, scanpy and cellucid-r read of these
 * folders is `anndata-round-trip-cross-language-folders.mjs`'s.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { IN_PLACE_JOURNAL, removeInterruptedRecord } from '../assets/js/data/anndata/write/in-place.js';
import { IN_PLACE_ATTRIBUTE } from '../assets/js/data/anndata/write/copy.js';
import { REPLACING_SUFFIX } from '../assets/js/formats/zarr/stores/folder-writer.js';
import { frameRows } from '../assets/js/data/anndata/elements.js';
import { elementPath } from '../assets/js/data/anndata/element-slots.js';
import { copyFolder, diskOperations, filesOf, folderFiles, folderHandle, memoryFolder } from './helpers/folder-handle.mjs';
import { copyToMemory, openCopy } from './helpers/anndata-copy.mjs';
import { additions, asRead, consolidatedKeys, copyEntries, elementsStore, FOLDERS, makeFolder, open, ownValues, planned, presentedWith, recordKey, rewritable, sameValues, save, storedColumns, takenIn, valuesBelow } from './helpers/in-place-fixtures.mjs';
import { mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from './helpers/volume.mjs';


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

test('a table an earlier save wrote is written over itself with its columns named anew, as a copy names them: their values and the rest of the folder as they were', async t => {
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const first = await open(directory);
    const rows = frameRows(first.root.get('obs'));
    const columns = ['Program 1', 'Program 2'];
    const valueOf = (row, place) => row / 4 + 100 * place;
    const store = await elementsStore(async writer => {
      writer.dict('obsm');
      writer.group('obsm/X_found', { 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': columns });
      await writer.column('obsm/X_found/_index', { kind: 'strings', values: Array.from({ length: rows }, (_, row) => `cell-${row}`) });
      for (const [place, name] of columns.entries()) {
        await writer.column(`obsm/X_found/${name}`, { kind: 'numbers', values: Float32Array.from({ length: rows }, (_, row) => valueOf(row, place)) });
      }
    });
    const table = { slot: 'obsm', key: 'X_found', modality: null, id: 'result-1' };
    const saved = { write: [table], replace: [], remove: [] };
    const record = { computed: JSON.stringify([{ id: 'result-1', code: '', method: 'gene-programs', recipe: {}, keys: ['obsm/X_found'] }]) };
    await save(directory, first, { root: presentedWith(first.root, [{ path: 'obsm/X_found', node: store.get('obsm/X_found') }]), ...saved, changes: { cellucid: record } });

    // A name another column gives up: the values stay in their places.
    const second = await open(directory);
    const before = filesOf(directory);
    const named = { tableColumns: { 'obsm/X_found': ['Program 2', 'Interferon'] } };
    const copied = await openCopy((await copyToMemory(second.root, { changes: named })).bytes);
    t.after(() => copied.root.close?.());
    await save(directory, second, { root: second.root, ...saved, replace: [table], changes: { ...named, cellucid: record } });
    const again = await open(directory);
    for (const [root, where] of [[copied.root, 'the copy'], [again.root, 'the folder']]) {
      const held = root.get('obsm/X_found');
      assert.deepEqual(Array.from(held.attrs['column-order']), named.tableColumns['obsm/X_found'], `${spec.name}: ${where}`);
      assert.deepEqual([...held.keys()].sort(), ['Interferon', 'Program 2', '_index'], `${spec.name}: ${where}`);
      for (const [place, name] of named.tableColumns['obsm/X_found'].entries()) {
        assert.deepEqual(Array.from(await held.get(name).read()), Array.from({ length: rows }, (_, row) => Math.fround(valueOf(row, place))), `${spec.name}: ${where}, ${name}`);
      }
    }
    assert.equal(again.root.get('obsm/X_found').attrs[IN_PLACE_ATTRIBUTE], 'result-1', spec.name);
    const after = filesOf(directory);
    for (const [key, bytes] of before) {
      if (!key.startsWith('obsm/X_found/') && !rewritable(key, [])) assert.ok(Buffer.from(after.get(key)).equals(Buffer.from(bytes)), `${spec.name}: ${key}`);
    }
    // One name a column, no two alike, of a table the dataset holds.
    for (const [given, code] of [
      [{ 'obsm/X_found': ['Interferon'] }, 'copy-table-columns'], [{ 'obsm/X_found': ['a', 'a'] }, 'copy-table-columns'], [{ 'obsm/X_absent': ['a', 'b'] }, 'copy-table-absent'],
      [{ 'obsm/X_found': ['a/b', 'c'] }, 'store-name-path'],
    ]) await assert.rejects(copyToMemory(second.root, { changes: { tableColumns: given } }), { code });
  }
});

test('a table an earlier save wrote is written over itself with its categories named anew: its other columns and the rest of the folder as they were', async t => {
  for (const spec of [FOLDERS[0], FOLDERS[1]]) {
    const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), spec);
    const first = await open(directory);
    const store = await elementsStore(async writer => {
      writer.dict('uns');
      writer.group('uns/pairs', { 'encoding-type': 'dataframe', 'encoding-version': '0.2.0', _index: '_index', 'column-order': ['source', 'target', 'rank'] });
      await writer.column('uns/pairs/_index', { kind: 'numbers', values: BigInt64Array.of(0n, 1n, 2n) });
      await writer.column('uns/pairs/source', { kind: 'strings', values: ['T', 'B', 'T'] });
      await writer.column('uns/pairs/target', { kind: 'categorical', codes: Int8Array.of(1, 0, 0), categories: ['B', 'T'], ordered: false });
      await writer.column('uns/pairs/rank', { kind: 'numbers', values: Float32Array.of(0.5, NaN, 1) });
    });
    const pairs = { slot: 'uns', key: 'pairs', modality: null, id: 'result-1' };
    const saved = { write: [pairs], replace: [], remove: [] };
    const record = { computed: JSON.stringify([{ id: 'liana-1', code: '', method: 'liana', recipe: {}, keys: ['uns/pairs'] }]) };
    await save(directory, first, { root: presentedWith(first.root, [{ path: 'uns/pairs', node: store.get('uns/pairs') }]), ...saved, changes: { cellucid: record } });

    const second = await open(directory);
    const before = filesOf(directory);
    const names = { T: 'B', B: 'B cell' };
    await save(directory, second, { root: second.root, ...saved, replace: [pairs], changes: { tableNames: { 'uns/pairs': { columns: ['source', 'target'], names } }, cellucid: record } });
    const again = await open(directory);
    const table = again.root.get('uns/pairs');
    assert.equal(table.attrs[IN_PLACE_ATTRIBUTE], 'result-1', spec.name);
    assert.deepEqual(Array.from(table.attrs['column-order']), ['source', 'target', 'rank']);
    assert.deepEqual(Array.from(await table.get('source').read(), String), ['B', 'B cell', 'B']);
    assert.deepEqual(Array.from(await table.get('target/categories').read(), String), ['B cell', 'B']);
    const after = filesOf(directory);
    for (const [key, bytes] of before) {
      if (!key.startsWith('uns/pairs/source') && !key.startsWith('uns/pairs/target/categories') && !rewritable(key, [])) assert.ok(Buffer.from(after.get(key)).equals(Buffer.from(bytes)), `${spec.name}: ${key}`);
    }
  }
});

test('a column of a modality an earlier save wrote is written over itself relabeled, on the modality\'s own cells, its colors in the modality\'s uns', async t => {
  const directory = await makeFolder(path.join(memoryFolder(t), 'store.zarr'), FOLDERS[6]);
  const first = await open(directory);
  const modality = first.root.modalities.at(-1).name;
  const measured = frameRows(first.root.get(`mod/${modality}/obs`));
  const at = `mod/${modality}/obs/clusters`;
  const codes = Int8Array.from({ length: measured }, (_, row) => row % 3);
  const store = await elementsStore(async writer => {
    for (const group of ['mod', `mod/${modality}`, `mod/${modality}/obs`]) writer.dict(group);
    await writer.column(at, { kind: 'categorical', codes, categories: ['0', '1', '2'], ordered: false });
  });
  const clusters = { slot: 'obs', key: 'clusters', modality, id: 'result-1' };
  const record = { computed: JSON.stringify([{ id: 'result-1', code: '', method: 'leiden', recipe: {}, keys: [`${modality}:obs/clusters`] }]) };
  await save(directory, first, { root: presentedWith(first.root, [{ path: at, node: store.get(at) }]), write: [clusters], replace: [], remove: [], changes: { cellucid: record } });

  const second = await open(directory);
  // Every cell's code as the page holds it: the modality's row of the cell, none on one it did not measure.
  const held = await second.root.get(`obs/${modality}:clusters/codes`).read();
  const column = { kind: 'categorical', codes: Int8Array.from(held), categories: ['zero', '1', '2'], ordered: false };
  const colors = { slot: 'uns', key: 'clusters_colors', modality, id: 'field-1' };
  const before = filesOf(directory);
  await save(directory, second, {
    root: second.root, write: [clusters, colors], replace: [clusters], remove: [],
    changes: { obs: [{ name: 'clusters', modality, column }], modalityUns: { [modality]: { clusters_colors: ['#111111', '#222222', '#333333'] } }, cellucid: record },
  });
  const again = await open(directory);
  assert.deepEqual(Array.from(await again.root.get(`${at}/categories`).read(), String), ['zero', '1', '2']);
  assert.deepEqual(Array.from(await again.root.get(`${at}/codes`).read(), Number), [...codes]);
  assert.deepEqual(Array.from(await again.root.get(`mod/${modality}/uns/clusters_colors`).read(), String), ['#111111', '#222222', '#333333']);
  const after = filesOf(directory);
  for (const [key, bytes] of before) {
    if (!key.startsWith(`${at}/`) && !rewritable(key, [`mod/${modality}/obs`])) assert.ok(Buffer.from(after.get(key)).equals(Buffer.from(bytes)), key);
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
    refused('folder-element-own', 'obs/plain'));
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  // Written over without a replace: refused as a key the folder holds.
  await assert.rejects(save(directory, opened, { ...planned(opened, theirs), replace: [] }), { code: 'folder-element-there' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  await assert.rejects(save(directory, opened, { root: theirs.root, write: [], remove: [own], changes: {} }), refused('folder-element-own', 'obs/plain'));

  // Another program rewrote obs/leiden's attributes, as anndata writes them: its mark is gone.
  const attributes = path.join(directory, 'obs/leiden/.zattrs');
  const { [IN_PLACE_ATTRIBUTE]: mark, ...rest } = JSON.parse(readFileSync(attributes, 'utf8'));
  assert.equal(mark, 'result-1');
  writeFileSync(attributes, JSON.stringify(rest, null, 4));
  opened = await open(directory);
  before = filesOf(directory);
  const leiden = { slot: 'obs', key: 'leiden', modality: null, id: 'result-1' };
  await assert.rejects(save(directory, opened, { ...planned(opened, theirs), replace: [leiden] }), refused('folder-element-own', 'obs/leiden'));
  await assert.rejects(save(directory, opened, { root: theirs.root, write: [], remove: [leiden], changes: {} }), refused('folder-element-own', 'obs/leiden'));
  // The record names another id than the element's mark: the folder's own too.
  await assert.rejects(save(directory, opened, { root: theirs.root, write: [], remove: [{ slot: 'obsm', key: 'X_new', modality: null, id: 'result-9' }], changes: {} }),
    refused('folder-element-own', 'obsm/X_new'));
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
  await assert.rejects(save(directory, opened, planned(opened, adding)), { code: 'folder-changed' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  writeFileSync(attributes, text);

  // A path the save would make is there already, though the folder did not list it.
  const fresh = await open(directory);
  writeFileSync(path.join(directory, 'obsm', 'X_new'), 'not a node');
  before = filesOf(directory);
  await assert.rejects(save(directory, fresh, planned(fresh, await additions(fresh))),
    error => error.code === 'folder-element-there' && error.message.startsWith('obsm/X_new '));
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  unlinkSync(path.join(directory, 'obsm', 'X_new'));

  // Two saves at once into the folder as one tab read it: the second finds the folder held, and is refused.
  const reopened = await open(directory);
  const request = planned(reopened, await additions(reopened));
  const [a, b] = await Promise.allSettled([save(directory, reopened, request), save(directory, reopened, request)]);
  assert.equal([a, b].filter(outcome => outcome.status === 'fulfilled').length, 1, 'one of two saves at once runs');
  assert.equal([a, b].find(outcome => outcome.status === 'rejected').reason.code, 'folder-save-elsewhere');

  // A journal of a newer Cellucid: refused, never taken for none.
  const later = await open(directory);
  writeFileSync(path.join(directory, IN_PLACE_JOURNAL), JSON.stringify({ cellucid: 'cellucid-in-place', version: 99, stage: 'write' }));
  before = filesOf(directory);
  await assert.rejects(save(directory, later, planned(later, await additions(later, 2))), { code: 'folder-journal-unreadable' });
  assert.deepEqual(filesOf(directory), before, 'nothing is written');
  // A journal of a save in another Zarr format than the folder's: refused, never finished as this format.
  writeFileSync(path.join(directory, IN_PLACE_JOURNAL), JSON.stringify({ cellucid: 'cellucid-in-place', version: 1, zarr_format: 3, stage: 'write', add: [], hide: [], frames: {} }));
  before = filesOf(directory);
  await assert.rejects(save(directory, later, planned(later, await additions(later, 2))), { code: 'folder-journal-other-format' });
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
    await assert.rejects(save(listed, tabB, savingOnly(await additions(tabB, 2), ['obsp/new_graph'])), { code: 'folder-changed' }, `${spec.name}: the second tab is refused`);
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
    await assert.rejects(save(unlisted, holding, planned(holding, await additions(holding))), error => error.code === 'folder-holds-unlisted' && error.message.includes('uns/cellucid'), `${spec.name}: refused`);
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
    await assert.rejects(save(directory, opened, planned(opened, await additions(opened)), { disk, readOptions: { signal: controller.signal } }), error => error === controller.signal.reason);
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
    await assert.rejects(save(directory, opened, fresh), error => error.code === 'folder-changed');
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
  await assert.rejects(save(directory, opened, await plan(opened), { disk: diskOperations({ crashAt: at }) }), { name: 'AbortError' });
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

test('a save that finished an interrupted one says to open the folder again when the open dataset could not take the finish, and only then', async t => {
  const scratch = memoryFolder(t);
  const source = await makeFolder(path.join(scratch, 'source.zarr'), FOLDERS[0]);
  // The disk operation at which the journal has recorded the commit, found on a copy.
  const trial = copyFolder(source, path.join(scratch, 'trial.zarr'));
  const tried = await open(trial);
  let made = 0;
  let commit = null;
  await save(trial, tried, planned(tried, await additions(tried)), {
    disk: diskOperations({ fail: () => { made++; if (commit === null && journalStage(trial) === 'show') commit = made; } }),
  });
  for (const taken of [true, false]) {
    const directory = copyFolder(source, path.join(scratch, `${taken}.zarr`));
    const first = await open(directory);
    await assert.rejects(save(directory, first, planned(first, await additions(first)), { disk: diskOperations({ crashAt: commit }) }));
    assert.equal(journalStage(directory), 'show', 'cut short past its commit');
    const opened = await open(directory);
    const failure = new Error('its metadata could not be read');
    await assert.rejects(
      save(directory, opened, planned(opened, await additions(opened, 2)), { onRecovered: () => { if (!taken) throw failure; } }),
      error => {
        assert.equal(error.code, taken ? 'folder-save-finished' : 'save-folder-open-again');
        assert.equal(error.cause, taken ? undefined : failure);
        return true;
      }
    );
    assert.equal(journalStage(directory), null, 'finished either way');
  }
});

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
      await assert.rejects(save(directory, opened, await adding(opened)), { code: 'folder-changed-since-interrupted' }, `${label}: refused`);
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
  await assert.rejects(save(directory, again, await adding(again)), { code: 'folder-changed-since-interrupted' }, 'refused');
  assert.deepEqual(filesOf(directory), before, 'the other program\'s element keeps every file');
});
