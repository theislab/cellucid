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

import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { checkCorpusEntry } from '../scripts/rds-corpus/check.mjs';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { annDataCellucidRecord, positionalColumnNames, recordedReductionKeys, reductionKey } from '../assets/js/data/anndata/transcode/sce.js';
import { plainValue } from '../assets/js/data/anndata/transcode/r-values.js';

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

test('an h5Seurat file is recognised and refused with the line that converts it', async () => {
  // SeuratDisk's layout (`assays`, `cell.names`, `meta.data`, root
  // `active.assay`/`project`/`version`), written with h5py.
  const bytes = readFileSync(new URL('./fixtures/rds/layout.h5Seurat', import.meta.url));
  await assert.rejects(
    openDatasetStore({ source: { file: new File([bytes], 'pbmc.h5Seurat') } }, { decodedChunkCacheBytes: CACHE_BYTES }),
    error => error.details?.explained === true && error.details?.reason === 'h5seurat' && /SeuratDisk::LoadH5Seurat/.test(error.message)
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
    })(), /zstd stream is damaged/);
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
  for (const { kind, name, key } of keys) assert.equal(reductionKey(name, kind, new Map()), key, `${kind} ${name}`);
  // A record's key comes first: scanvi written from obsm['scanvi'] is read as scanvi.
  assert.equal(reductionKey('scanvi', 'seurat', new Map([['scanvi', 'scanvi']])), 'scanvi');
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

test('an R object\'s records of applies and computed results become the JSON text an AnnData keeps', async () => {
  const record = {
    id: 'pbmc',
    history_applied: { package: 'r', columns: 'leiden' },
    computed: [{ id: 'a', method: 'palantir', keys: 'obsm/DM_EigenVectors' }, { id: 'b', method: 'dpt', keys: ['obs/dpt_pseudotime', 'uns/iroot'] }],
  };
  const written = annDataCellucidRecord(record);
  assert.equal(written.id, 'pbmc');
  assert.deepEqual(JSON.parse(written.history_applied), [{ package: 'r', columns: 'leiden' }]);
  assert.deepEqual(JSON.parse(written.computed), [
    { id: 'a', method: 'palantir', keys: ['obsm/DM_EigenVectors'] },
    { id: 'b', method: 'dpt', keys: ['obs/dpt_pseudotime', 'uns/iroot'] },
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
