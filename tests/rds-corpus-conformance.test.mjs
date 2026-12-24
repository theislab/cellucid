/**
 * The R object and MatrixMarket corpora (`tests/fixtures/rds/corpus.zip`,
 * written by `scripts/rds-corpus/generate.R` with SeuratObject 4 and 5 and
 * SingleCellExperiment, and by `scripts/mtx-corpus/generate.py` in each
 * producer's layout; packed by `scripts/rds-corpus/pack.py`), each file
 * opened through the real `openDatasetStore` (the transcoders,
 * `data/anndata/transcode/`) and read back value for value against what R
 * (`readRDS` and the packages' accessors) or scanpy read from the same file:
 * the cells, every obs column (categories and codes, NA kept apart from
 * values), every embedding, the first cells' expression rows of X, the
 * counts layer, the graphs, the modalities and `uns['cellucid']` (an object
 * or a folder with no embedding opens with an empty obsm). Files Cellucid
 * does not show (a matrix kept outside the file, a Seurat v2 object, a
 * symmetric matrix) are refused with their reason, and a `save()` file of
 * several objects asks which to open. A reducedDim's column names read it
 * as a frame by the cases cellucid-r runs too, and a reduction an apply
 * wrote is read under the key it was written from (cellucid-r's session
 * tests open the objects its apply writes through these readers).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { openDatasetStore, openTranscodedStore } from '../assets/js/data/anndata/open.js';
import { writeModel } from '../assets/js/data/anndata/transcode/anndata-model.js';
import { keptStore } from '../assets/js/data/anndata/transcode/kept-store.js';
import { openTranscodeSpace } from '../assets/js/data/anndata/transcode/space.js';
import { checkCorpusEntry } from '../scripts/rds-corpus/check.mjs';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { annDataCellucidRecord, positionalColumnNames, recordedReductionKeys, reductionKey, sceModel } from '../assets/js/data/anndata/transcode/sce.js';
import { seuratModel } from '../assets/js/data/anndata/transcode/seurat.js';
import { recordHomes } from '../assets/js/data/anndata/transcode/r-homes.js';
import { frameColumnsOf, plainValue } from '../assets/js/data/anndata/transcode/r-values.js';
import { experimentPositions, experimentSections, seuratPositions, seuratSections } from '../assets/js/data/anndata/transcode/r-tissue.js';
import { rUnsEntry } from '../assets/js/data/anndata/transcode/r-uns.js';
import { cellsByFeatures } from '../assets/js/data/anndata/transcode/r-matrices.js';

const ARCHIVE = new URL('./fixtures/rds/corpus.zip', import.meta.url);
const CACHE_BYTES = 64 * 1024 * 1024;

const archive = await openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(ARCHIVE)), { name: 'corpus.zip' })));
const paths = archive.entries.map(entry => entry.path);
const read = async path => (await archive.entry(path).read()).slice();
const json = async path => JSON.parse(new TextDecoder().decode(await read(path)));

const expectations = paths.filter(path => path.endsWith('.expected.json'));

test('the corpus holds R objects of every writer and compression, and MatrixMarket folders of every producer', () => {
  const rds = expectations.filter(path => path.startsWith('rds/'));
  const mtx = expectations.filter(path => path.startsWith('mtx/'));
  assert.ok(rds.length >= 20, `${rds.length} R files`);
  assert.ok(mtx.length >= 5, `${mtx.length} MatrixMarket folders`);
  for (const name of ['seurat5_gzip.rds', 'seurat5_bzip2.rds', 'seurat5_xz.rds', 'seurat5_none.rds', 'seurat5_v2.rds',
    'seurat5_split.rds', 'seurat5_multi.rds', 'seurat4.rds', 'seurat4_v2_none.rds', 'sce.rds', 'two_objects.rda']) {
    assert.ok(paths.includes(`rds/${name}`), name);
  }
});

for (const path of expectations) {
  const corpus = path.split('/')[0];
  const name = path.slice(corpus.length + 1, -'.expected.json'.length);
  test(`${corpus}/${name} reads as R or scanpy read it`, async () => {
    await checkCorpusEntry({ paths, read }, corpus, name, await json(path));
  });
}

test('the same object compressed three ways is the same stream once decompressed', async () => {
  // The gzip file was saved first, while the factor levels were still a
  // deferred string (ALTREP); saving expanded them, so the later three
  // serialize the same bytes.
  const { decompressed, readInOrder } = await import('../assets/js/formats/rds/stream.js');
  const plain = await read('rds/seurat5_none.rds');
  for (const name of ['seurat5_bzip2.rds', 'seurat5_xz.rds']) {
    const bytes = await read(`rds/${name}`);
    const file = { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) };
    const { pieces, compressions } = await decompressed(readInOrder(file, { pieceBytes: 4099 }));
    const parts = [];
    for await (const piece of pieces) parts.push(piece);
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    assert.equal(compressions.length, 1, name);
    assert.deepEqual(out, plain, `${name} decompresses to the uncompressed file's bytes`);
  }
});

/**
 * Every worker this thread starts is one in name only, until the test ends: `started(worker)` runs once its starter
 * listens and `told(worker, message)` for each message to it. `worker.say(data)` is a message from it, and
 * `worker.end()` its end unheard (for memory), as `startWorker` tells it (`workerEndedUnheard`).
 */
function installWorker(t, { started = () => {}, told = () => {} }) {
  const workers = [];
  class ToyWorker extends EventTarget {
    constructor() {
      super();
      workers.push(this);
      queueMicrotask(() => started(this));
    }
    say(data) {
      this.onmessage?.({ data });
    }
    end() {
      const error = Object.assign(new Error('it stopped without a word'), { code: 'worker-ended' });
      const event = Object.assign(new Event('error', { cancelable: true }), { message: error.message, error });
      this.onerror?.(event);
      this.dispatchEvent(event);
    }
    postMessage(message) {
      told(this, message);
    }
    terminate() {}
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: ToyWorker });
  t.after(() => (original === undefined ? delete globalThis.Worker : Object.defineProperty(globalThis, 'Worker', original)));
  return workers;
}

/** A corpus file and its gzip stream, read through a gzip worker as a large file's is. */
async function gzippedCorpusFile() {
  const { decompressed, readInOrder, GUNZIP_WORKER_MIN_BYTES } = await import('../assets/js/formats/rds/stream.js');
  const { gzipSync } = await import('node:zlib');
  const plain = await read('rds/seurat5_none.rds');
  const gzipped = new Uint8Array(gzipSync(plain));
  const file = { size: gzipped.length, read: async (offset, length) => gzipped.subarray(offset, offset + length) };
  const readAll = async () => {
    const { pieces, compressions } = await decompressed(readInOrder(file, { pieceBytes: 4099 }), { bytes: GUNZIP_WORKER_MIN_BYTES });
    const parts = [];
    for await (const piece of pieces) parts.push(piece);
    return { bytes: Buffer.concat(parts), compressions };
  };
  return { plain, readAll };
}

test('a gzip worker the browser ends before it is ready leaves that stream to this thread, and the next stream asks for one again', async t => {
  const workers = installWorker(t, { started: worker => worker.end() });
  const { plain, readAll } = await gzippedCorpusFile();
  for (const turn of [1, 2]) {
    const { bytes, compressions } = await readAll();
    assert.deepEqual(compressions, ['gzip']);
    assert.deepEqual(bytes, Buffer.from(plain), `stream ${turn} decompresses here to the file's bytes`);
    assert.equal(workers.length, turn, 'each large gzip stream asks for a worker');
  }
});

test('a gzip worker that ends amid a stream fails the reading as itself; only bytes the decompressor refused make the file damaged', async t => {
  const { explainFormatError } = await import('../assets/js/data/anndata/open.js');
  const { toWire } = await import('../assets/js/utils/error-wire.js');
  let atInput = worker => worker.end();
  installWorker(t, {
    started: worker => worker.say({ ready: true }),
    told: (worker, message) => { if (message.input !== undefined) atInput(worker); },
  });
  const { readAll } = await gzippedCorpusFile();
  const failed = async () => explainFormatError(await readAll().then(() => null, error => error), 'rds').code;
  assert.equal(await failed(), 'gzip-worker-stopped');
  atInput = worker => worker.say({ error: toWire(new TypeError('incorrect header check')) });
  assert.equal(await failed(), 'file-rds-damaged');
});

test('an h5Seurat file is recognised and refused with the line that converts it', async () => {
  // SeuratDisk's layout (`assays`, `cell.names`, `meta.data`, root
  // `active.assay`/`project`/`version`), written with h5py.
  const bytes = readFileSync(new URL('./fixtures/rds/layout.h5Seurat', import.meta.url));
  await assert.rejects(
    openDatasetStore({ source: { file: new File([bytes], 'pbmc.h5Seurat') } }, { decodedChunkCacheBytes: CACHE_BYTES }),
    error => error.code === 'file-layout-refused' && error.details.reason === 'h5seurat'
  );
});

test('the monthly drift check knows the slots of every class slots.R records, and runs on a schedule', () => {
  const slotsR = readFileSync(new URL('../scripts/rds-corpus/slots.R', import.meta.url), 'utf8');
  const block = /classes <- list\(([\s\S]*?)\n\)/.exec(slotsR)[1];
  const named = [...block.matchAll(/"([A-Za-z0-9]+)"/g)].map(match => match[1]);
  assert.ok(named.includes('Assay5') && named.includes('SingleCellExperiment'), named.join(', '));
  const known = JSON.parse(readFileSync(new URL('../scripts/rds-corpus/known-slots.json', import.meta.url), 'utf8'));
  for (const name of named) assert.ok(Array.isArray(known.slots[name]) && known.slots[name].length > 0, `known-slots.json lists ${name}`);
  const workflow = readFileSync(new URL('../.github/workflows/r-corpus-drift.yml', import.meta.url), 'utf8');
  assert.match(workflow, /schedule:\n\s+- cron: "[^"]+ 1 \* \*"/, 'monthly');
  assert.match(workflow, /sh scripts\/rds-corpus\/drift\.sh Rscript/);
});

test('an R file compressed with zstd reads as the same object, whatever its frames', async () => {
  // R 4.5's saveRDS(compress = "zstd") writes the serialization through a
  // zstd stream. The R builds at hand (the project's R 4.5.3 and
  // conda-forge's) are built without zstd, so these files are R's own
  // uncompressed files compressed with zstd itself (libzstd, through
  // Node): a frame without its size (as a stream writes it), with a
  // checksum, and two frames in a row (a writer flushing).
  const { zstdCompressSync, constants } = await import('node:zlib');
  const { decompressed, readInOrder } = await import('../assets/js/formats/rds/stream.js');
  for (const plain of ['seurat5_none.rds', 'sce_none.rds']) {
    const bytes = await read(`rds/${plain}`);
    const half = bytes.length >> 1;
    const variants = {
      streamed: zstdCompressSync(bytes, { params: { [constants.ZSTD_c_contentSizeFlag]: 0 } }),
      checksummed: zstdCompressSync(bytes, { params: { [constants.ZSTD_c_checksumFlag]: 1, [constants.ZSTD_c_compressionLevel]: 19 } }),
      'two frames': Buffer.concat([zstdCompressSync(bytes.subarray(0, half)), zstdCompressSync(bytes.subarray(half))]),
    };
    for (const [variant, compressed] of Object.entries(variants)) {
      const zstd = new Uint8Array(compressed);
      const file = { size: zstd.length, read: async (offset, length) => zstd.subarray(offset, offset + length) };
      const { pieces, compressions } = await decompressed(readInOrder(file, { pieceBytes: 4099 }));
      const parts = [];
      for await (const piece of pieces) parts.push(piece);
      assert.deepEqual(compressions, ['zstd'], `${plain}, ${variant}`);
      assert.deepEqual(new Uint8Array(Buffer.concat(parts)), bytes, `${plain}, ${variant}: the uncompressed file's bytes`);
    }
    // The whole reader, as a file of the corpus: the uncompressed file's expected values.
    const name = plain.replace('_none', '_zstd');
    const zstd = new Uint8Array(variants.streamed);
    const expected = await json(`rds/${plain}.expected.json`);
    await checkCorpusEntry({ paths: [...paths, `rds/${name}`], read: async path => (path === `rds/${name}` ? zstd.slice() : read(path)) }, 'rds', name, expected);
    // A stream cut inside its frame is refused as damaged, not read short.
    const cut = zstd.subarray(0, zstd.length - 9);
    const file = { size: cut.length, read: async (offset, length) => cut.subarray(offset, offset + length) };
    await assert.rejects((async () => {
      const { pieces } = await decompressed(readInOrder(file, { pieceBytes: 4099 }));
      for await (const piece of pieces) void piece;
    })(), error => error.code === 'rds-zstd-damaged' && error.cause?.code === 'wasm-stream-truncated');
  }
});

test('a reducedDim whose column names are a table\'s is read as a frame, by the cases cellucid-r runs too', () => {
  const { positional } = JSON.parse(readFileSync(new URL('./fixtures/reduced-dim-names.json', import.meta.url), 'utf8'));
  assert.ok(positional.length > 0);
  for (const { columns, positional: expected } of positional) assert.equal(positionalColumnNames(columns), expected, JSON.stringify(columns));
});

test('a reduction is read as the obsm key the shared cases say, one already named as a key as itself', () => {
  const { keys } = JSON.parse(readFileSync(new URL('./fixtures/reduced-dim-names.json', import.meta.url), 'utf8'));
  assert.ok(keys.some(({ name, key }) => name === key) && keys.some(({ name, key }) => key === `X_${name}`));
  for (const { name, key } of keys) assert.equal(reductionKey(name, new Map()), key, name);
  // A record's key comes first: scanvi written from obsm['scanvi'] is read as scanvi.
  assert.equal(reductionKey('scanvi', new Map([['scanvi', 'scanvi']])), 'scanvi');
});

test('a reduction an apply wrote is read under the key it was written from, the default modality\'s alone', () => {
  const record = {
    computed: [
      { id: 'a', keys: ['obsm/DM_EigenVectors', 'uns/DM_EigenValues', 'obsm/X_diffmap'] },
      { id: 'b', keys: 'rna:obsm/X_umap_2' },
      { id: 'c', keys: ['adt:obsm/X_pca'] },
    ],
  };
  assert.deepEqual([...recordedReductionKeys(record, 'sce', 'rna')], [['DM_EigenVectors', 'DM_EigenVectors'], ['DiffusionMap', 'X_diffmap'], ['umap_2', 'X_umap_2']]);
  assert.deepEqual([...recordedReductionKeys(record, 'seurat', 'rna')], [['DM_EigenVectors', 'DM_EigenVectors'], ['diffmap', 'X_diffmap'], ['umap_2', 'X_umap_2']]);
  assert.deepEqual([...recordedReductionKeys(null, 'sce', 'main')], []);
  assert.deepEqual([...recordedReductionKeys({ computed: 'damaged' }, 'sce', 'main')], []);
});

test('a missing integer of an R object is a missing number, in a matrix, an embedding and a table of positions', async () => {
  const NA = -2147483648;
  // What saveRDS() writes of matrix(as.integer(values), 2, dimnames = list(c("a", "b"), c("x", "y", "z"))).
  const integerMatrix = values => {
    const int = value => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    const text = value => [...int(0x00040009), ...int(value.length), ...new TextEncoder().encode(value)];
    const named = name => [...int(1026), ...int(1), ...text(name)];
    const texts = names => [...int(16), ...int(names.length), ...names.flatMap(text)];
    return Uint8Array.from([0x58, 0x0a, ...int(3), ...int(0x040503), ...int(0x030500), ...int(5), ...new TextEncoder().encode('UTF-8'),
      ...int(13 | 512), ...int(values.length), ...values.flatMap(int),
      ...named('dim'), ...int(13), ...int(2), ...int(2), ...int(3),
      ...named('dimnames'), ...int(19), ...int(2), ...texts(['a', 'b']), ...texts(['x', 'y', 'z']), ...int(254)]);
  };
  const valuesOf = async (bytes, name) => {
    const opened = await openDatasetStore({ source: { file: new File([bytes], name) } }, { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true } });
    const X = opened.root.get('X');
    const values = Array.from(await X.read());
    const cells = [...await opened.root.get('obs').get('_index').read()];
    return Object.fromEntries(['x', 'y', 'z'].map(cell => [cell, values.slice(cells.indexOf(cell) * 2, cells.indexOf(cell) * 2 + 2)]));
  };
  // As it is, its values read in place, and compressed.
  const holed = integerMatrix([1, NA, 3, 4, 2147483647, -5]);
  for (const [bytes, how] of [[holed, 'none'], [gzipSync(holed), 'gzip']]) {
    assert.deepEqual(await valuesOf(bytes, 'counts.rds'), { x: [1, NaN], y: [3, 4], z: [2147483647, -5] }, how);
  }
  assert.deepEqual(await valuesOf(integerMatrix([1, 2, 3, 4, 5, 6]), 'counts.rds'), { x: [1, 2], y: [3, 4], z: [5, 6] });

  const integers = (values, ...dim) => ({
    kind: 'integer', length: values.length, values: Int32Array.from(values), attributes: { dim: { kind: 'integer', values: Int32Array.from(dim), length: dim.length, attributes: {} } },
  });
  assert.deepEqual(Array.from((await experimentPositions(integers([1, NA, 10, 20], 2, 2), 2, {})).values), [1, NaN, 10, 20]);
  const space = await openTranscodeSpace(null, { memory: true });
  const context = { space, readRegion: region => space.read(region) };
  const written = await writeModel({
    obs: { names: ['x', 'y'], columns: [] }, obsm: [{ name: 'X_umap', rows: 2, columns: 2, node: integers([1, NA, 10, 20], 2, 2) }], obsp: [], modalities: [], uns: {}, notes: [],
  }, space, { ...context, ordered: false });
  const embedding = [];
  for (const [, held] of [...written.entries].filter(([path]) => /^obsm\/X_umap\/[\d.]+$/.test(path)).sort()) {
    const bytes = held.bytes ?? await space.read({ store: held.blob, offset: held.offset, byteLength: held.length });
    embedding.push(...new Float64Array(bytes.slice().buffer));
  }
  assert.deepEqual(embedding, [1, NaN, 10, 20]);
  // The values of a sparse matrix, by cell and as triplets.
  const entries = { i: integers([0, 1, 0]), x: integers([7, NA, 9]), nrow: 2, ncol: 2 };
  for (const matrix of [{ kind: 'csc', p: integers([0, 2, 3]), ...entries }, { kind: 'coo', j: integers([0, 0, 1]), ...entries }]) {
    const { data } = await cellsByFeatures(matrix, context);
    const numbers = data.values ?? new Float64Array((await space.read(data.region)).slice().buffer);
    assert.deepEqual(Array.from(numbers), [7, NaN, 9], matrix.kind);
  }
});

test('a column of an R data frame is read by what it is: dates and times as their text in time order, one with no value a row left out with its reason', async () => {
  const classed = (...names) => ({ class: { kind: 'string', length: names.length, values: names } });
  const integers = (values, attributes = null) => ({ kind: 'integer', length: values.length, values: Int32Array.from(values), attributes });
  const doubles = (values, attributes) => ({ kind: 'double', length: values.length, values: Float64Array.from(values), attributes });
  const NA = -2147483648;
  const notes = [];
  const read = await frameColumnsOf([
    { name: 'day', node: doubles([19724, 19723, NaN, 19724], classed('Date')) },
    { name: 'day_as_integer', node: integers([-1, NA, 0, -1], classed('Date')) },
    { name: 'time', node: doubles([1704187800, 1704187799.25, NaN, Infinity], classed('POSIXct', 'POSIXt')) },
    { name: 'n', node: integers([4, 5, 6, 7]) },
    { name: 'tags', node: { kind: 'list', items: [], attributes: null, s4: false } },
    { name: 'nested', node: { kind: 'S4', attributes: classed('DFrame'), s4: true } },
    { name: 'short', node: integers([4]) },
  ], 4, { readRegion: null }, notes, 'obs');
  const shown = Object.fromEntries(read.map(({ name, column }) => [name, column.kind === 'categorical'
    ? { categories: column.categories, codes: Array.from(column.codes) } : column.kind]));
  assert.deepEqual(shown, {
    day: { categories: ['2024-01-01', '2024-01-02'], codes: [1, 0, -1, 1] },
    day_as_integer: { categories: ['1969-12-31', '1970-01-01'], codes: [0, -1, 1, 0] },
    time: { categories: ['2024-01-02T09:29:59.250Z', '2024-01-02T09:30:00Z'], codes: [1, 0, -1, -1] },
    n: 'numbers',
  });
  assert.deepEqual(notes, [
    "obs column 'tags' was not read: a list column.",
    "obs column 'nested' was not read: a DFrame column.",
    "obs column 'short' was not read: 1 value for 4 rows.",
  ]);
});

test('a spot of a Seurat image is placed at its column and its row, whichever of the two the image holds first', async () => {
  const vector = (kind, values, attributes = {}) => ({ kind, values, length: values.length, attributes });
  const text = (...values) => vector('string', values);
  const numbers = (values, attributes) => vector('double', Float64Array.from(values), attributes);
  const list = (members, attributes = {}) => ({ kind: 'list', items: Object.values(members), length: Object.keys(members).length, attributes: { names: text(...Object.keys(members)), ...attributes } });
  const image = (className, attributes) => ({ kind: 'S4', attributes: { class: text(className), ...attributes } });
  // Three spots of an image: the first in the object's third row, the last not among its cells.
  const [columns, rows] = [[10, 20, 30], [400, 500, 600]];
  const centroids = (first, second) => ({
    boundaries: list({ centroids: image('Centroids', { cells: text('c', 'a', 'x'), coords: numbers([...first, ...second], { dim: vector('integer', Int32Array.of(3, 2)) }) }) }),
  });
  const visium1 = { coordinates: list({ imagerow: numbers(rows), imagecol: numbers(columns) }, { class: text('data.frame'), 'row.names': text('c', 'a', 'x') }) };
  for (const [what, slice] of [
    ['Visium v1', image('VisiumV1', visium1)],
    ['Visium v2, before the image said which it holds first', image('VisiumV2', centroids(rows, columns))],
    ['Visium v2, its x the column', image('VisiumV2', { ...centroids(columns, rows), coords_x_orientation: text('horizontal') })],
    ['a field of view', image('FOV', centroids(columns, rows))],
  ]) {
    const notes = [];
    const spatial = await seuratPositions({ attributes: { images: list({ slice }) } }, new Map([['a', 0], ['b', 1], ['c', 2]]), 3, {}, notes);
    assert.deepEqual(Array.from(spatial.values), [20, NaN, 10, 500, NaN, 400], what);
    assert.deepEqual(notes, []);
  }
});

test('a Seurat object is all its cells by their own names, and its tissue is under a key no assay has', async () => {
  const vector = (kind, values, attributes = {}) => ({ kind, values, length: values.length, attributes });
  const text = values => vector('string', values);
  const whole = values => vector('integer', Int32Array.from(values));
  const numbers = (values, attributes) => vector('double', Float64Array.from(values), attributes);
  const list = (members, attributes = {}) => ({ kind: 'list', items: Object.values(members), length: Object.keys(members).length, attributes: { names: text(Object.keys(members)), ...attributes } });
  const object = (className, attributes) => ({ kind: 'S4', attributes: { class: text([className]), ...attributes } });
  // One gene, a count of 1 in every cell.
  const assay = cells => object('Assay', { counts: object('dgCMatrix', {
    i: whole(cells.map(() => 0)), p: whole([0, ...cells.map((_, at) => at + 1)]), x: numbers(cells.map(() => 1)), Dim: whole([1, cells.length]),
    Dimnames: { kind: 'list', items: [text(['G1']), text(cells)], length: 2, attributes: {} },
  }) });
  const cells = ['a', 'b', 'c'];
  const read = (assays, active, rowNames = cells) => seuratModel(object('Seurat', {
    assays: list(assays), 'active.assay': text([active]), images: list({ slice: object('FOV', {
      boundaries: list({ centroids: object('Centroids', { cells: text(cells), coords: numbers([1, 2, 3, 4, 5, 6], { dim: whole([3, 2]) }) }) }),
    }) }),
    'meta.data': list({ depth: numbers([7, 8, 9]) }, { class: text(['data.frame']), 'row.names': text(rowNames) }),
  }), {});
  const seen = model => [model.obs.names, model.obs.columns.map(column => column.name), model.obsm.map(entry => [entry.name, Array.from(entry.values)]), model.modalities.map(({ name, cells: own }) => [name, own])];
  const at = [1, 2, 3, 4, 5, 6];
  // A sketch, an assay of a part of the cells, is the active one: the object is every cell of its table.
  assert.deepEqual(seen(await read({ RNA: assay(cells), sketch: assay(['c', 'a']) }, 'sketch')),
    [cells, ['depth'], [['spatial', at]], [['sketch', ['c', 'a']], ['RNA', null]]]);
  // A table written over with other row names keeps the cells' order: the names are the assay's.
  for (const rowNames of [['1', '45', '61'], ['s1', 's2', 's3']]) {
    assert.deepEqual(seen(await read({ RNA: assay(cells) }, 'RNA', rowNames)), [cells, ['depth'], [['spatial', at]], [['RNA', null]]]);
  }
  // Seurat's name for a slide's assay, beside another: a MuData keeps an assay's mask of cells under its name.
  assert.deepEqual(seen(await read({ Spatial: assay(cells), SCT: assay(cells) }, 'SCT'))[2], [['X_spatial', at]]);
  assert.deepEqual(seen(await read({ Spatial: assay(cells) }, 'Spatial'))[2], [['spatial', at]]);
});

// The nodes of a parsed R object, by hand.
const text = (values, attributes = {}) => ({ kind: 'string', values, length: values.length, attributes });
const whole = values => ({ kind: 'integer', values: Int32Array.from(values), length: values.length, attributes: {} });
const list = (members, attributes = {}) => ({ kind: 'list', items: Object.values(members), length: Object.keys(members).length, attributes: { names: text(Object.keys(members)), ...attributes } });
const object = (className, attributes, pkg) => ({ kind: 'S4', attributes: { class: text([className], pkg === undefined ? {} : { package: text([pkg]) }), ...attributes } });
const frame = (columns, names) => list(columns, { class: text(['data.frame']), 'row.names': text(names) });
const numbers = values => ({ kind: 'double', values: Float64Array.from(values), length: values.length, attributes: {} });
const names = (features, cells) => ({ kind: 'list', items: [text(features), text(cells)], length: 2, attributes: {} });
const held = (features, cells) => object('dgCMatrix', {
  i: whole([]), p: whole(Array(cells.length + 1).fill(0)), x: numbers([]),
  Dim: whole([features.length, cells.length]), Dimnames: names(features, cells),
});

test('an assay or an experiment kept outside the file is left out and named where another is read; the one the object is shown by is refused', async () => {
  const table = (columns, rows, names) => object('DFrame', { nrows: whole([rows]), listData: list(columns), ...(names ? { rownames: text(names) } : {}) });
  const outside = (features, cells) => object('MatrixDir', { dir: text(['/data/adt']), dim: whole([features.length, cells.length]), Dim: whole([features.length, cells.length]), Dimnames: names(features, cells) }, 'BPCells');
  const context = { readRegion: async () => new Uint8Array(0) };
  const cells = ['a', 'b', 'c'];
  const [genes, proteins] = [['g1', 'g2'], ['p1']];
  const read = ({ modalities, notes, obs }) => ({ read: modalities.map(({ name, cells: of }) => [name, of]), notes, cells: obs.names });

  // Seurat: assays of version 4, and one of version 5 whose layers were moved out.
  const seurat = (active, assays, tools = {}) => seuratModel(object('Seurat', {
    'active.assay': text([active]), assays: list(assays), tools: list(tools), 'meta.data': frame({ sample: text(['x', 'y', 'x']) }, cells),
  }), context);
  const rna = object('Assay', { counts: held(genes, cells), data: held(genes, cells) });
  const adt = object('Assay', { counts: outside(proteins, cells), data: outside(proteins, cells) });
  const logMap = rows => ({ ...whole(rows.map(() => 1)), attributes: { dim: whole([rows.length, 1]), dimnames: names(rows, ['counts']) } });
  const moved = object('Assay5', { layers: list({}), cells: logMap(cells), features: logMap(proteins) });
  assert.deepEqual(read(await seurat('RNA', { ADT: adt, RNA: rna })), {
    read: [['RNA', null]], cells,
    notes: ['assays$ADT@data is kept outside the file (MatrixDir at /data/adt) and was not read.', 'assays$ADT@counts is kept outside the file (MatrixDir at /data/adt) and was not read.'],
  });
  assert.deepEqual(read(await seurat('RNA', { RNA: rna, ADT: moved }, { SaveSeuratRds: list({ path: text(['/data/adt']) }) })), {
    read: [['RNA', null]], cells,
    notes: ['assays$ADT has no layers in the file (SaveSeuratRds() moved them to /data/adt) and was not read.'],
  });
  await assert.rejects(seurat('ADT', { RNA: rna, ADT: adt }), { reason: 'external-matrix', slot: 'assays$ADT' });
  await assert.rejects(seurat('ADT', { RNA: rna, ADT: moved }), { reason: 'external-matrix', slot: 'assays$ADT' });
  // Shown by an assay of some of the cells, the object keeps every row of its meta.data.
  const some = object('Assay', { counts: held(proteins, ['c', 'a']), data: held(proteins, ['c', 'a']) });
  const partial = await seurat('ADT', { RNA: object('Assay', { counts: outside(genes, cells), data: outside(genes, cells) }), ADT: some });
  assert.deepEqual(read(partial).read, [['ADT', ['c', 'a']]]);
  assert.deepEqual(read(partial).cells, cells);
  assert.deepEqual(partial.obs.columns.map(({ name, node }) => [name, node.length]), [['sample', 3]]);

  // SingleCellExperiment: the alternative experiment named with its place, the main one refused.
  const assaysOf = members => object('ShallowSimpleListAssays', { data: object('SimpleList', { listData: list(members) }) });
  const sce = (counts, alternative) => sceModel(object('SingleCellExperiment', {
    assays: assaysOf({ counts }), colData: table({}, 3, cells), NAMES: text(genes),
    int_colData: table({ altExps: table({ ADT: object('SummarizedExperimentByColumn', { se: object('SummarizedExperiment', { assays: assaysOf({ counts: alternative }), NAMES: text(proteins), colData: table({}, 3, cells) }) }) }, 3) }, 3),
  }), context);
  assert.deepEqual(read(await sce(held(genes, cells), outside(proteins, cells))), {
    read: [['main', null]], cells,
    notes: ['altExps$ADT@assays$counts is kept outside the file (MatrixDir at /data/adt) and was not read.'],
  });
  await assert.rejects(sce(outside(genes, cells), held(proteins, cells)), { reason: 'external-matrix', slot: 'assays$counts' });
});

test('what Seurat computed on a sketch is the sketch\'s, on its cells; every cell, with its meta.data, is the object\'s', async () => {
  const cells = ['a', 'b', 'c', 'd'];
  const sketched = ['d', 'b'];
  const assay = of => object('Assay', { counts: held(['g1', 'g2'], of), data: held(['g1', 'g2'], of) });
  const reduction = (of, on, values) => object('DimReduc', {
    'assay.used': text([on]), 'cell.embeddings': { ...numbers(values), attributes: { dim: whole([of.length, 2]), dimnames: names(of, ['umap_1', 'umap_2']) } },
  });
  // SketchData() leaves the sketch the default assay; ProjectData() adds the reductions of every cell.
  const root = object('Seurat', {
    'active.assay': text(['sketch']), assays: list({ RNA: assay(cells), sketch: assay(sketched) }), 'meta.data': frame({ kind: text(['x', 'y', 'x', 'z']) }, cells),
    reductions: list({ umap: reduction(sketched, 'sketch', [4, 2, 40, 20]), 'full.umap': reduction(cells, 'RNA', [1, 2, 3, 4, 10, 20, 30, 40]) }),
    graphs: list({
      sketch_snn: object('Graph', { i: whole([0, 1, 1]), p: whole([0, 2, 3]), x: numbers([1, 0.25, 1]), Dim: whole([2, 2]), Dimnames: names(sketched, sketched), 'assay.used': text(['sketch']) }),
    }),
  });
  const space = await openTranscodeSpace(null, { memory: true });
  const context = { space, readRegion: region => space.read(region) };
  const model = await seuratModel(root, context);
  assert.deepEqual(model.notes, []);
  const written = await writeModel(model, space, context);
  const { root: store } = await openTranscodedStore(keptStore(written.entries, await space.finish({}, written.used), 'sketch.rds'), { name: 'sketch.rds', layout: 'file', decodedBudget: CACHE_BYTES });
  const order = [...await store.get('obs/_index').read()];
  assert.deepEqual([...order].sort(), cells);
  const codes = await store.get('obs/kind/codes').read();
  const kinds = await store.get('obs/kind/categories').read();
  assert.deepEqual(cells.map(cell => kinds[codes[order.indexOf(cell)]]), ['x', 'y', 'x', 'z']);
  assert.deepEqual([...store.get('obsm').keys()].sort(), ['X_full.umap', 'sketch:X_umap']);
  const placed = await store.get('obsm/sketch:X_umap').read();
  assert.deepEqual(cells.map(cell => Array.from(placed.subarray(order.indexOf(cell) * 2, order.indexOf(cell) * 2 + 2))), [[NaN, NaN], [2, 20], [NaN, NaN], [4, 40]]);
  // The graph in its own cells' order: the edge from `d` to `b`, and one from each to itself.
  const rows = [...await store.get('mod/sketch/obs/_index').read()];
  const graph = store.get('mod/sketch/obsp/sketch_snn');
  const [starts, minor, weights] = await Promise.all(['indptr', 'indices', 'data'].map(part => graph.get(part).read()));
  const edges = [];
  for (let column = 0; column < rows.length; column++) for (let at = Number(starts[column]); at < Number(starts[column + 1]); at++) edges.push([rows[minor[at]], rows[column], weights[at]]);
  assert.deepEqual(edges.sort((one, other) => `${one}` < `${other}` ? -1 : 1), [['b', 'b', 1], ['b', 'd', 0.25], ['d', 'd', 1]]);
  assert.deepEqual([...store.get('obsp').keys()], ['sketch:sketch_snn']);
});

test('the images of an R object are sections of uns as Scanpy keeps them: bytes by row, each with its scale', async () => {
  const vector = (kind, values, attributes = {}) => ({ kind, values, length: values.length, attributes });
  const text = (values, attributes) => vector('string', values, attributes);
  const numbers = (values, attributes) => vector('double', Float64Array.from(values), attributes);
  const whole = (...values) => vector('integer', Int32Array.from(values));
  const list = (members, attributes = {}) => ({ kind: 'list', items: Object.values(members), length: Object.keys(members).length, attributes: { names: text(Object.keys(members)), ...attributes } });
  const object = (className, attributes) => ({ kind: 'S4', attributes: { class: text([className]), ...attributes } });
  // Two rows by three columns, R's first index the fastest: red counts the pixels by row, green is half, blue is past both ends.
  const pixels = [0, 3, 1, 4, 2, 5].map(at => at / 255).concat(Array(6).fill(0.5), [-1, 2, NaN, 0, 1, 1]);
  const bytes = [0, 128, 0, 1, 128, 0, 2, 128, 255, 3, 128, 255, 4, 128, 0, 5, 128, 255];
  const factors = spot => list(Object.fromEntries(Object.entries({ spot, fiducial: 144, hires: 0.17, lowres: 0.05 }).map(([name, value]) => [name, numbers([value])])));
  const slide = (spot, image = numbers(pixels, { dim: whole(2, 3, 3) })) => object('VisiumV2', { image, 'scale.factors': factors(spot) });
  const large = numbers(new Float64Array(601), { dim: whole(601, 1, 1) });
  const sections = await seuratSections({ attributes: { images: list({ slice1: slide(89), 'a/b': slide(0.17, large), fov: object('FOV', {}) }) } }, {});
  assert.deepEqual(sections, {
    slice1: {
      images: { lowres: { $array: Uint8Array.from(bytes), shape: [2, 3, 3] } },
      scalefactors: { spot_diameter_fullres: 89, fiducial_diameter_fullres: 144, tissue_hires_scalef: 0.17, tissue_lowres_scalef: 0.05 },
    },
    // Longer than Space Ranger's lowres; and Seurat before 5.1 kept the scale of hires as the spot's width.
    a_b: {
      images: { hires: { $array: new Uint8Array(601), shape: [601, 1] } },
      scalefactors: { fiducial_diameter_fullres: 144, tissue_hires_scalef: 0.17, tissue_lowres_scalef: 0.05 },
    },
  });

  // A SpatialExperiment keeps an image as colors by row, one of its samples' as a file beside it.
  const raster = text(['#000000', '#0102FFff', null, '#fffefd'], { dim: whole(2, 2), class: text(['raster']) });
  const table = object('DFrame', {
    nrows: whole(3),
    listData: list({
      sample_id: text(['B', 'A', 'B']), image_id: text(['lowres', 'lowres', 'hires']), scaleFactor: numbers([0.05, 0.04, 0.17]),
      data: { kind: 'list', items: [object('LoadedSpatialImage', { image: raster }), object('StoredSpatialImage', { path: text(['/a.png']) }), object('LoadedSpatialImage', { image: raster })], length: 3, attributes: {} },
    }),
  });
  const notes = [];
  const image = { $array: Uint8Array.of(0, 0, 0, 1, 2, 255, 255, 255, 255, 255, 254, 253), shape: [2, 2, 3] };
  assert.deepEqual(await experimentSections(table, {}, notes), {
    B: { images: { lowres: image, hires: image }, scalefactors: { tissue_lowres_scalef: 0.05, tissue_hires_scalef: 0.17 } },
  });
  assert.deepEqual(notes, ['imgData(x)$A$lowres (StoredSpatialImage) holds no colors in the file and was not read.']);
  const coords = names => numbers([1, 2, 10, 20], { dim: whole(2, 2), dimnames: { kind: 'list', items: [null, names && text(names)], length: 2, attributes: {} } });
  assert.deepEqual(Array.from((await experimentPositions(coords(['pxl_row_in_fullres', 'pxl_col_in_fullres']), 2, {})).values), [10, 20, 1, 2]);
  assert.deepEqual(Array.from((await experimentPositions(coords(null), 2, {})).values), [1, 2, 10, 20]);
  assert.equal(await experimentPositions(null, 2, {}), null);

  // And one carried over from an AnnData (metadata(x)$spatial) is the array it was.
  assert.deepEqual(await rUnsEntry(list({ hires: numbers(pixels.slice(0, 6), { dim: whole(1, 2, 3) }) }), {}, 'metadata$spatial', notes), {
    hires: { $array: Float64Array.from([0, 1, 2, 3, 4, 5], at => at / 255), shape: [1, 2, 3] },
  });
});

test('a data frame an R object keeps beside its records is a data frame of uns, and one inside a record stays the record it is', async () => {
  const vector = (kind, values, attributes = {}) => ({ kind, values, length: values.length, attributes });
  const text = (...values) => vector('string', values);
  const list = (members, attributes = {}) => ({ kind: 'list', items: Object.values(members), length: Object.keys(members).length, attributes: { names: text(...Object.keys(members)), ...attributes } });
  const frame = (columns, rowNames) => list(columns, { class: text('data.frame'), 'row.names': rowNames });
  const counted = rows => vector('integer', Int32Array.of(-2147483648, -rows));
  const pairs = {
    source: text('T cell', 'B cell', 'T cell'),
    group: vector('integer', Int32Array.of(2, 1, 2), { class: text('factor'), levels: text('b', 'a') }),
    'a/b': vector('double', Float64Array.of(0.5, NaN, 2)),
    receptor: text('CCR5', null, 'CCR5'),
  };
  const notes = [];
  const { uns } = await recordHomes({
    kind: 'sce', record: null, defaultModality: 'main', features: new Map(), loadingsOf: () => null, tables: new Map(),
    columns: new Map([['rna', [{ name: 'leiden' }]]]),
    entries: [
      { name: 'leiden_rna_colors', value: text('#112233', '#445566') },
      { name: 'liana_res', value: frame(pairs, counted(3)) },
      { name: 'markers', value: frame({ gene: text('CD3D', 'MS4A1') }, text('CD3D', 'MS4A1')) },
      { name: 'rank_genes_groups', value: list({ names: frame({ T: text('CD3D', 'CD3E') }, counted(2)) }) },
    ],
  }, { readRegion: async () => new Uint8Array(0) }, notes);
  const { liana_res: table, markers, rank_genes_groups: record, ...others } = uns.get(null);
  // The colors of a modality's own column are in that modality's uns, as Scanpy keeps them.
  assert.deepEqual(Object.keys(others), []);
  assert.deepEqual(uns.get('rna'), { leiden_colors: ['#112233', '#445566'] });
  // Its rows counted from 0, its text as it is, a factor its levels in order, text with one missing a category of each value.
  assert.deepEqual(table.$frame.index, BigInt64Array.of(0n, 1n, 2n));
  assert.deepEqual(table.$frame.columns, [
    { name: 'source', column: { kind: 'strings', values: ['T cell', 'B cell', 'T cell'] } },
    { name: 'group', column: { kind: 'categorical', codes: Int8Array.of(1, 0, 1), categories: ['b', 'a'], ordered: false } },
    { name: 'a_b', column: { kind: 'numbers', values: Float64Array.of(0.5, NaN, 2) } },
    { name: 'receptor', column: { kind: 'categorical', codes: Int8Array.of(0, -1, 0), categories: ['CCR5'], ordered: false } },
  ]);
  assert.equal(notes.length, 1, 'the column renamed is said');
  assert.deepEqual(markers.$frame, { index: ['CD3D', 'MS4A1'], columns: [{ name: 'gene', column: { kind: 'strings', values: ['CD3D', 'MS4A1'] } }] });
  assert.deepEqual(Object.keys(record.names), ['$recordBytes'], 'scanpy\'s names a group stay a record array');
});

test('a result that holds loadings and gene tables: each is read from its own place, a table the record names under the names of its columns, whatever they say', async () => {
  const text = (...values) => ({ kind: 'string', values, length: values.length, attributes: {} });
  const matrix = (values, rows, columns) => ({
    kind: 'double', values: Float64Array.from(values), length: values.length,
    attributes: { dim: { kind: 'integer', values: Int32Array.of(rows.length, columns.length), length: 2, attributes: {} }, dimnames: { kind: 'list', items: [text(...rows), text(...columns)], length: 2, attributes: {} } },
  });
  const genes = ['g0', 'g1', 'g2'];
  // By column, as R holds them: the loadings of the genes read, and a table with a column a batch, its batches numbered.
  const loadings = matrix([1, 2, 3, 4], ['g0', 'g2'], ['PC_1', 'PC_2']);
  const scale = matrix([5, 6, 7, 8, 9, 10], genes, ['s1', 's2']);
  const record = { computed: [{ id: 'r1', method: 'combat', keys: ['obsm/X_pca_combat', 'varm/PCs_combat', 'varm/combat_scale'], tables: 'varm/combat_scale' }] };
  const homes = (kind, held, given = record) => recordHomes({
    kind, record: given, defaultModality: 'main', features: new Map([['main', genes]]), loadingsOf: name => (name === 'pca_combat' ? loadings : null),
    entries: kind === 'seurat' ? Object.entries(held).map(([name, value]) => ({ name, value })) : [],
    tables: new Map([['main', new Map(kind === 'seurat' ? [] : Object.entries(held))]]), columns: new Map(),
  }, { readRegion: async () => new Uint8Array(0) }, []);
  const components = { name: 'PCs_combat', rows: 3, columns: 2, values: Float64Array.of(1, 3, 0, 0, 2, 4) };
  const table = { name: 'combat_scale', rows: 3, columns: 2, values: Float64Array.of(5, 8, 6, 9, 7, 10), names: ['s1', 's2'] };
  for (const kind of ['seurat', 'sce']) {
    const { varm, uns } = await homes(kind, { combat_scale: scale });
    assert.deepEqual(varm.get('main'), [components, table], kind);
    assert.deepEqual(uns.get(null), {}, `${kind}: a table is not a record of uns too`);
    assert.deepEqual((await homes(kind, {})).varm.get('main'), [components], `${kind}: a table taken out of the object is not its loadings`);
  }
  // The record as JSON text, as an importer of an AnnData carries it.
  assert.deepEqual((await homes('sce', { combat_scale: scale }, annDataCellucidRecord(record))).varm.get('main'), [components, table]);
  // One the record does not say is a table is one by its columns' names alone: numbered, they are places.
  assert.deepEqual((await homes('sce', { combat_scale: scale, other: scale })).varm.get('main').at(-1), { name: 'other', rows: 3, columns: 2, values: table.values });
});

test('an R object\'s records of applies and computed results become the JSON text an AnnData keeps', async () => {
  const record = {
    id: 'pbmc',
    history_applied: { package: 'r', columns: 'leiden' },
    computed: [
      { id: 'a', method: 'palantir', keys: 'obsm/palantir_fate_probabilities', tables: 'obsm/palantir_fate_probabilities', follows: [] },
      { id: 'b', method: 'paga', keys: ['uns/paga', 'uns/leiden_sizes'], tables: [], follows: [{ key: 'uns/paga', groups: 'leiden', categories: '0', columns: 'cluster' }] },
    ],
  };
  const written = annDataCellucidRecord(record);
  assert.equal(written.id, 'pbmc');
  assert.deepEqual(JSON.parse(written.history_applied), [{ package: 'r', columns: 'leiden' }]);
  assert.deepEqual(JSON.parse(written.computed), [
    { id: 'a', method: 'palantir', keys: ['obsm/palantir_fate_probabilities'], tables: ['obsm/palantir_fate_probabilities'], follows: [] },
    { id: 'b', method: 'paga', keys: ['uns/paga', 'uns/leiden_sizes'], tables: [], follows: [{ key: 'uns/paga', groups: 'leiden', categories: ['0'], columns: ['cluster'] }] },
  ]);
  assert.equal(Object.hasOwn(written, 'analyses'), false);
  // Text already (an AnnData's record carried by an R object) stays as it is.
  assert.equal(annDataCellucidRecord({ computed: '[]' }).computed, '[]');
  // R's NULL members are the history model's nullable fields: kept as null in the text, left out of the rest.
  // The record as the parser gives it: list(id = "pbmc", citation = NULL, history_applied = list(...), analyses = list(...)).
  const text = value => ({ kind: 'string', values: [value], length: 1, attributes: {} });
  const nothing = { kind: 'null' };
  const list = (entries, named = true) => ({
    kind: 'list',
    items: entries.map(([, value]) => value),
    length: entries.length,
    attributes: named ? { names: { kind: 'string', values: entries.map(([name]) => name), length: entries.length, attributes: {} } } : {},
  });
  const parsed = list([
    ['id', text('pbmc')],
    ['citation', nothing],
    ['history_applied', list([['', list([['expression', list([['target', list([['kind', text('fixed')], ['cells', nothing]])]])]])]], false)],
    ['analyses', list([['', list([['key', text('rank_genes_groups')], ['provenance', list([['scope', nothing]])]])]], false)],
  ]);
  const nulls = annDataCellucidRecord(await plainValue(parsed, { readRegion: async () => new Uint8Array(0) }));
  assert.deepEqual(Object.keys(nulls).sort(), ['analyses', 'history_applied', 'id']);
  assert.equal(JSON.parse(nulls.history_applied)[0].expression.target.cells, null);
  assert.equal(JSON.parse(nulls.analyses)[0].provenance.scope, null);
});
