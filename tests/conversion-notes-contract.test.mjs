/**
 * A format read once into this browser (an R object, a MatrixMarket folder)
 * says what became of it, as the Dataset box shows it
 * (`app/ui/modules/dataset-card.js`): where its store is kept (this
 * browser's storage, for later visits when the file's identity names its
 * version, or memory where there is none), whether the file was read whole,
 * whether an earlier opening had kept it, and every part that was not read.
 *
 * The facts travel from the transcoder (`transcode/session.js`) through
 * `openDatasetStore` and the reader to the storage description
 * (`anndata-storage.js`); an AnnData file has none. A dropped part of an R
 * object is named only when it held something: R writes an empty
 * `scale.data` matrix and empty `commands`/`neighbors` lists into every
 * Seurat object.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { TRANSCODERS } from '../assets/js/data/anndata/transcode/index.js';
import { passedOverNotes, rObjectPlan, transcodeRFile } from '../assets/js/data/anndata/transcode/r-object.js';
import { describeAnnDataStorage } from '../assets/js/data/anndata-storage.js';
import { describeDetails, describeLeftOut } from '../assets/js/app/ui/modules/dataset-card.js';
import { readRFile } from '../assets/js/formats/rds/index.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { BYTE_SOURCE_FAILURES, blobByteSource, bytesByteSource, httpByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

const archive = await openZipArchive(createByteReader(bytesByteSource(
  new Uint8Array(readFileSync(new URL('./fixtures/rds/corpus.zip', import.meta.url))),
  { name: 'corpus.zip' },
)));
const read = async path => (await archive.entry(path).read()).slice();
const rFile = async name => new File([await read(`rds/${name}`)], name, { lastModified: 1 });
const byteReaderOf = file => createByteReader(blobByteSource(file));

async function mtxFolder(name) {
  const prefix = `mtx/${name}/`;
  const files = new Map();
  for (const entry of archive.entries) {
    if (!entry.path.startsWith(prefix) || entry.path.endsWith('/')) continue;
    files.set(entry.path.slice(prefix.length), new File([await read(entry.path)], entry.path.split('/').pop()));
  }
  return { files, rootName: name };
}

const open = (source, transcoding = {}) => openDatasetStore({ source }, { decodedChunkCacheBytes: 1 << 24, transcoding });

/** What SeuratObject's pbmc_small carries that Cellucid passes over. */
const PBMC_SMALL_NOT_READ = Object.freeze([
  'assays$RNA@scale.data (15 KB): Cellucid does not use it.',
  'reductions$pca@feature.loadings (3.0 KB): Cellucid does not use it.',
  'reductions$pca@feature.loadings.projected (3.5 KB): Cellucid does not use it.',
  'reductions$pca@jackstraw (4.8 KB): Cellucid does not use it.',
  'commands (7.4 KB): Cellucid does not use it.',
]);

test('a dropped part of an R object keeps the bytes it spanned and whether it held anything', async () => {
  const parsed = await readRFile(byteReaderOf(await rFile('seurat4.rds')), { plan: rObjectPlan('This file') });
  const [assay] = parsed.root.attributes.assays.items;
  const scaleData = assay.attributes['scale.data'];
  assert.equal(scaleData.kind, 'skipped');
  assert.equal(scaleData.empty, true, 'the empty matrix every unscaled assay carries');
  assert.ok(scaleData.bytes > 0);
  assert.equal(parsed.root.attributes.commands.empty, true);
  assert.deepEqual(passedOverNotes(parsed.root), [], 'nothing of an object that left nothing out');

  const saved = await readRFile(byteReaderOf(await rFile('SeuratObject_5.4.0_pbmc_small.rda')), { plan: rObjectPlan('This file') });
  const pbmc = saved.root.items[0].value;
  const scaled = pbmc.attributes.assays.items[0].attributes['scale.data'];
  assert.equal(scaled.empty, false);
  assert.equal(scaled.bytes, 14_925);
  // The reduction's loadings are read (a record may name them as a gene table): the model lists them, not the pass.
  assert.deepEqual(passedOverNotes(pbmc), PBMC_SMALL_NOT_READ.filter(note => !note.startsWith('reductions$pca@feature.loadings ')));
});

/**
 * Open R bytes from a host that answers `answer(start, end, count)`, with
 * nothing keeping what is read (the page's range cache still starting, or a
 * file its host gives no version): the opened object, and the ranges asked.
 */
function openFromHost(bytes, answer = (start, end) => ({ body: bytes.slice(start, end), tag: '"one"' })) {
  const asked = [];
  const fetch = async (url, { headers }) => {
    const [start, last] = /bytes=(\d+)-(\d+)/.exec(headers.Range).slice(1).map(Number);
    asked.push([start, last + 1]);
    const { body, tag, status = 206 } = answer(start, last + 1, asked.length);
    return new Response(body, { status, headers: { ETag: tag, ...(status === 206 ? { 'Content-Range': `bytes ${start}-${last}/${bytes.length}` } : {}) } });
  };
  const url = 'https://example.org/object.rds';
  const context = { memory: true, byteReaderOf: () => createByteReader(httpByteSource({ url, size: bytes.length, etag: '"one"' }, { fetch })) };
  return { asked, opened: transcodeRFile({ file: { name: 'object.rds', size: bytes.length } }, context) };
}

test('an R object is asked of its host once, from its first byte to its last, though nothing keeps what was read', async () => {
  for (const name of ['seurat5_gzip.rds', 'seurat5_bzip2.rds', 'seurat5_xz.rds']) {
    const bytes = await read(`rds/${name}`);
    const { asked, opened } = openFromHost(bytes);
    assert.equal((await opened).object.kind, 'Seurat');
    let at = 0;
    for (const [start, end] of asked) {
      assert.equal(start, at, `${name}: ${JSON.stringify(asked)}`);
      at = end;
    }
    assert.equal(at, bytes.length);
  }
  const bytes = await read('rds/seurat5_gzip.rds');
  // Shorter than the bytes it is told from, or cut off after them.
  for (const [length, requests] of [[10, 1], [16, 1], [5000, 2]]) {
    const { asked, opened } = openFromHost(bytes.slice(0, length));
    await assert.rejects(opened, { code: 'rds-gzip-damaged' });
    assert.equal(asked.length, requests);
  }
  // Another version, put there once the first bytes were read, is never mixed with them.
  const other = bytes.map(byte => byte ^ 0xff);
  const changed = openFromHost(bytes, (start, end, count) => (count === 1 ? { body: bytes.slice(start, end), tag: '"one"' } : { body: other.slice(start, end), tag: '"two"' }));
  await assert.rejects(changed.opened, { code: BYTE_SOURCE_FAILURES.CHANGED });
  // A host that sends the whole file for a range is not asked again.
  const whole = openFromHost(bytes, () => ({ body: bytes, tag: '"one"', status: 200 }));
  await assert.rejects(whole.opened, { code: BYTE_SOURCE_FAILURES.RANGE_IGNORED });
  assert.equal(whole.asked.length, 1);
});

test('an object read into memory says so, and names every part it did not read', async () => {
  const opened = await open({ file: await rFile('SeuratObject_5.4.0_pbmc_small.rda') }, { memory: true });
  assert.deepEqual(opened.conversion, { kept: 'memory', persistent: false, whole: true, reused: false, notes: PBMC_SMALL_NOT_READ });
  assert.ok(Object.isFrozen(opened.conversion) && Object.isFrozen(opened.conversion.notes));

  const whole = await open({ file: await rFile('seurat5_gzip.rds') }, { memory: true });
  assert.deepEqual(whole.conversion, { kept: 'memory', persistent: false, whole: true, reused: false, notes: [] });
});

test('kept in this browser\'s storage for later visits, then reopened from it', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await rFile('SeuratObject_5.4.0_pbmc_small.rda');
  const first = await TRANSCODERS.rda.transcode({ file }, { byteReaderOf, environment: disk.environment });
  assert.deepEqual(first.conversion, { kept: 'opfs', persistent: true, whole: true, reused: false, notes: PBMC_SMALL_NOT_READ });
  const again = await TRANSCODERS.rda.transcode({ file }, { byteReaderOf, environment: disk.environment });
  assert.deepEqual(again.conversion, { kept: 'opfs', persistent: true, whole: true, reused: true, notes: PBMC_SMALL_NOT_READ },
    'the notes are kept with the store, so a reopening says the same');
});

test('a matrix saved alone says how it was read, kept with the store; an object that says it itself has no such line', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const stats = { n_cells: 25, n_genes: 60, n_obs_fields: 0, n_categorical_fields: 0, n_continuous_fields: 0 };
  const readAs = (opened, name) => describeDetails(
    { name: 'counts', stats },
    describeAnnDataStorage({ file: new File([], name) }, { format: 'rds', layout: 'file', name, conversion: opened.conversion }),
    null,
  ).filter(row => row.label === 'Read as').length;
  const file = await rFile('matrix_sparse.rds');
  const first = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, environment: disk.environment });
  const again = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, environment: disk.environment });
  assert.equal(again.conversion.reused, true);
  assert.equal(again.conversion.readAs, first.conversion.readAs);
  assert.deepEqual([first, again].map(opened => readAs(opened, file.name)), [1, 1]);
  assert.equal(readAs(await open({ file: await rFile('seurat5_gzip.rds') }, { memory: true }), 'seurat5_gzip.rds'), 0);
});

test('a MatrixMarket folder converts as an R object does', async () => {
  const opened = await open(await mtxFolder('kb'), { memory: true });
  assert.equal(opened.format, 'mtx');
  assert.deepEqual(opened.conversion, { kept: 'memory', persistent: false, whole: true, reused: false, notes: [] });
});

test('an AnnData file is read in place and has no conversion', async () => {
  const bytes = readFileSync(new URL('./browser/fixtures/catalog/current-ui.h5ad', import.meta.url));
  const opened = await open({ file: new File([bytes], 'current-ui.h5ad') });
  assert.equal(opened.conversion, undefined);
});

test('the storage description carries the conversion, checked, and null for every other format', () => {
  const file = new File([new Uint8Array(4)], 'pbmc_small.rds');
  const conversion = { kept: 'opfs', persistent: true, whole: true, reused: false, notes: ['commands (7.4 KB): Cellucid does not use it.'] };
  const storage = describeAnnDataStorage({ file }, { format: 'rds', layout: 'file', name: 'pbmc_small.rds', conversion });
  assert.deepEqual(storage.conversion, conversion);
  assert.ok(Object.isFrozen(storage.conversion) && Object.isFrozen(storage.conversion.notes));

  const h5ad = describeAnnDataStorage({ file: new File([new Uint8Array(4)], 'cells.h5ad') }, { format: 'h5ad', layout: 'file', name: 'cells.h5ad' });
  assert.equal(h5ad.conversion, null);
  const folder = describeAnnDataStorage({ files: new Map([['matrix.mtx', file]]), rootName: 'kb' }, {
    format: 'mtx', layout: 'folder', name: 'kb', conversion: { kept: 'memory', persistent: false, whole: true, reused: false, notes: [] },
  });
  assert.equal(folder.conversion.kept, 'memory');

  const good = { kept: 'opfs', persistent: true, whole: true, reused: false, notes: [] };
  for (const bad of [{ ...good, kept: 'disk' }, { ...good, reused: 'no' }, { ...good, notes: [1] }, { ...good, persistent: undefined }, { ...good, whole: 1 }]) {
    assert.throws(() => describeAnnDataStorage({ file }, { format: 'rds', layout: 'file', name: 'x.rds', conversion: bad }), TypeError);
  }
});

test('what was not read is one line and one list: columns of a file read in place, parts of a converted one, the reader\'s columns among them', () => {
  const left = ["obs column 'qc' uses an unsupported element type; the column was not read."];
  const h5ad = describeAnnDataStorage({ file: new File([new Uint8Array(4)], 'cells.h5ad') }, { format: 'h5ad', layout: 'file', name: 'cells.h5ad', notes: left });
  assert.deepEqual([...h5ad.notes], left);
  assert.ok(Object.isFrozen(h5ad.notes));
  assert.deepEqual(describeAnnDataStorage({ file: new File([new Uint8Array(4)], 'cells.h5ad') }, { format: 'h5ad', layout: 'file', name: 'cells.h5ad' }).notes, []);
  assert.throws(() => describeAnnDataStorage({ file: new File([new Uint8Array(4)], 'x.h5ad') }, { format: 'h5ad', layout: 'file', name: 'x.h5ad', notes: [1] }), TypeError);
  assert.deepEqual(describeLeftOut(h5ad), { line: '1 column not read', notes: left });
  assert.deepEqual(describeLeftOut({ ...h5ad, notes: [] }), { line: '', notes: [] });
  const rds = describeAnnDataStorage({ file: new File([new Uint8Array(4)], 'x.rds') }, {
    format: 'rds', layout: 'file', name: 'x.rds', notes: left,
    conversion: { kept: 'memory', persistent: false, whole: true, reused: false, notes: ['commands (7.4 KB): Cellucid does not use it.'] },
  });
  assert.deepEqual(describeLeftOut(rds), { line: '2 parts not read', notes: ['commands (7.4 KB): Cellucid does not use it.', ...left] });
  // What the file says it opens with and no longer holds is counted apart, and listed after them.
  const unmet = ["defaults.knn names obsp['gone'], which this file does not have."];
  const stale = describeAnnDataStorage({ file: new File([new Uint8Array(4)], 'cells.h5ad') }, { format: 'h5ad', layout: 'file', name: 'cells.h5ad', notes: left }, unmet);
  assert.deepEqual(describeLeftOut(stale), { line: '1 column not read · 1 default not used', notes: [...left, ...unmet] });
  assert.deepEqual(describeLeftOut({ ...stale, notes: [] }), { line: '1 default not used', notes: unmet });
  // Parts its reads found missing are counted over its elements and listed first, one sentence each by the element's name.
  const { line, notes } = describeLeftOut({ ...stale, missing: [{ element: 'X', parts: 1 }, { element: 'mod/rna/layers/counts', parts: 3 }] });
  assert.equal(line, '4 parts missing · 1 column not read · 1 default not used');
  assert.deepEqual([notes[0].split(' ').slice(0, 4), notes[1].split(' ').slice(0, 4)], [['1', 'part', 'of', 'X'], ['3', 'parts', 'of', "mod['rna'].layers['counts']"]]);
  assert.deepEqual(notes.slice(-2), [...left, ...unmet]);
});
