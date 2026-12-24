/**
 * What a reader says of input it cannot read: whatever the format and
 * source, a failure the person can act on is one
 * sentence written for them (`details.explained`), naming the file and what
 * to do, never only "could not open" with the rule under Details.
 *
 * - A web page in place of data: a Zarr folder's host answering a missing
 *   object with its site page (a single-page site: 200 `text/html`) reads
 *   that object as absent, as a 404 does; a link answered with a page, or a
 *   page saved under a data file's name, is said to be one; a catalog file
 *   answered with a page is not found, not a network failure.
 * - A damaged R file is explained as the HDF5 and Zarr readers' are.
 * - A file whose AnnData parts break the format is explained, at opening
 *   and at a read, as the file's problem with what to do.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import nodeTest from 'node:test';

import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { fetchJson } from '../assets/js/data/data-source.js';
import { downloadRemoteFile } from '../assets/js/data/sources/remote-file.js';
import { isWebPageAnswer, looksLikeWebPage } from '../assets/js/formats/io/byte-source.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { trimDecodedChunks } from '../assets/js/formats/io/decoded-budget.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { createZipWriter } from '../assets/js/formats/zip/writer.js';
import { group, numericDataset, stringDataset, writeHdf5 } from '../assets/js/formats/hdf5/writer.js';
import { EVERY_CHUNK_STORED } from '../assets/js/formats/zarr/every-chunk.js';
import { array, categorical, dense, mapping, minimalAnnData, nullable, sparse, strings, zarrEntries } from './helpers/anndata-store.mjs';
import { copyToMemory } from './helpers/anndata-copy.mjs';
import { onVirtualTimeEach } from './helpers/virtual-time.mjs';

// A request that gets no answer, or a busy one, is asked again after the
// link's back-off, and a silent one ends at its stall timeout: every test
// here runs on virtual time, so those waits take no real time and end in the
// order their lengths say.
const test = onVirtualTimeEach(nodeTest);

const OPTIONS = { decodedChunkCacheBytes: 0 };
const encoder = new TextEncoder();
const PAGE = encoder.encode('<!DOCTYPE html>\n<html lang="en"><head><title>App</title></head><body><div id="root"></div></body></html>');

/** A reader worker's handler, called as the page calls it, its events told to `post`; a failure rejects with its wire form. */
function readerWorker(post = () => {}) {
  const handle = createAnnDataReaderHandler({ post });
  let id = 0;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: ++id, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code, details: reply.error.details });
    return reply.result;
  };
  return { call, close: () => handle({ id: -1, method: 'close', args: [] }) };
}

async function zipped(entries, name = 'cells.zarr.zip') {
  const parts = [];
  const zip = createZipWriter({ write: part => { parts.push(part); } });
  for (const [path, bytes] of entries) await zip.add(path, bytes);
  await zip.finish();
  return new File(parts, name);
}

/** Store entries as the files of a folder picked on this computer. */
const folderOf = entries => new Map([...entries].map(([key, bytes]) => [key, new File([bytes], key.slice(key.lastIndexOf('/') + 1))]));

/** Store entries with their consolidated metadata, as anndata writes a store for a web host. */
function consolidated(tree) {
  const entries = zarrEntries(tree);
  const metadata = {};
  for (const [key, bytes] of entries) {
    if (/(^|\/)\.z(group|attrs|array)$/.test(key)) metadata[key] = JSON.parse(new TextDecoder().decode(bytes));
  }
  entries.set('.zmetadata', encoder.encode(JSON.stringify({ zarr_consolidated_format: 1, metadata })));
  return entries;
}

function withFetch(t, fetchImpl) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  t.after(() => { globalThis.fetch = original; });
}

const explainedAs = (code, pattern) => error => {
  assert.equal(error.code, code, error.message);
  assert.equal(error.details?.explained, true, `explained: ${error.message}`);
  assert.match(error.message, pattern);
  return true;
};

test('a web page is told apart from data by its first bytes and its answer\'s type', () => {
  assert.equal(looksLikeWebPage(PAGE), true);
  assert.equal(looksLikeWebPage(encoder.encode('﻿  <!-- shell -->\n<html><body>x</body></html>')), true);
  assert.equal(looksLikeWebPage(encoder.encode('<HEAD><title>t</title></HEAD>')), true);
  // No format Cellucid reads starts as a page does.
  for (const data of ['\x89HDF\r\n\x1a\n', 'PK\x03\x04', '%%MatrixMarket matrix coordinate', '{"zarr_format": 2}', 'X\n', '<?xml version="1.0"?>', '<htmlish>']) {
    assert.equal(looksLikeWebPage(encoder.encode(data)), false, JSON.stringify(data));
  }
  assert.equal(looksLikeWebPage(new Uint8Array(0)), false);
  const answer = type => new Response(PAGE, { headers: type === null ? {} : { 'Content-Type': type } });
  assert.equal(isWebPageAnswer(answer('text/html; charset=utf-8'), PAGE), true);
  assert.equal(isWebPageAnswer(answer('text/html')), true, 'a body not read is judged by its type');
  assert.equal(isWebPageAnswer(answer('application/octet-stream'), PAGE), false);
  assert.equal(isWebPageAnswer(answer('text/html'), encoder.encode('\x89HDF\r\n\x1a\n')), false, 'a mislabelled data file is data');
});

test('a Zarr folder whose host answers a missing object with its site page reads that object as absent', async t => {
  const tree = minimalAnnData({ nObs: 4, genes: ['a', 'b'], obs: { kind: categorical([0, 1, 0, 1], ['x', 'y']) } });
  const entries = consolidated(tree);
  // Left out, as zarr-python leaves out a chunk of fill values only.
  entries.delete('obs/kind/codes/0');
  entries.delete('X/0.0');
  const asked = [];
  withFetch(t, async url => {
    const key = decodeURIComponent(new URL(String(url)).pathname.slice('/site/cells.zarr/'.length));
    asked.push(key);
    const bytes = entries.get(key);
    // A single-page site: its page, 200, for every path it has nothing at.
    return bytes === undefined
      ? new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      : new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
  });
  const worker = readerWorker();
  t.after(() => worker.close());
  const opened = await worker.call('open', { source: { url: 'https://pages.example.org/site/cells.zarr/', name: 'cells.zarr' } });
  assert.equal(opened.nObs, 4);
  const field = await worker.call('getObsField', 'kind');
  assert.deepEqual(Array.from(field.codes), [0, 0, 0, 0], 'the missing codes chunk is its fill value');
  assert.deepEqual(Array.from((await worker.call('getMatrixColumn', 'X', 1)).column), [0, 0, 0, 0], 'the missing X chunk is its fill value');
  assert.ok(asked.includes('obs/kind/codes/0') && asked.includes('X/0.0'));
});

test('a piece every copy of a store holds is asked for again when it is missing, never read as zeros', async t => {
  // Two cells express each gene: the positions of a missing chunk cannot all be cell 0.
  const tree = minimalAnnData({
    nObs: 4, genes: ['a', 'b'], obs: { kind: categorical([0, 1, 0, 1], ['x', 'y']) },
    X: sparse({
      format: 'csc', shape: [4, 2],
      data: Float32Array.of(1, 2, 3, 4), indices: Int32Array.of(0, 1, 2, 3), indptr: Int32Array.of(0, 2, 4),
    }),
  });
  const entries = consolidated(tree);
  const missing = new Set(['X/indices/0', 'var/_index/0', 'obs/kind/categories/0']);
  withFetch(t, async url => {
    const key = decodeURIComponent(new URL(String(url)).pathname.slice('/site/cells.zarr/'.length));
    const bytes = missing.has(key) ? undefined : entries.get(key);
    return new Response(bytes ?? null, { status: bytes === undefined ? 404 : 200 });
  });
  const worker = readerWorker();
  t.after(() => worker.close());
  await worker.call('open', { source: { url: 'https://host.example.org/site/cells.zarr/', name: 'cells.zarr' } });
  const reads = {
    'X/indices/0': () => worker.call('getMatrixColumn', 'X', 1),
    'var/_index/0': () => worker.call('readVarNames', 'X', null),
    'obs/kind/categories/0': () => worker.call('getObsField', 'kind'),
  };
  for (const [key, read] of Object.entries(reads)) {
    await assert.rejects(read(), explainedAs('file-store-incomplete', new RegExp(`^cells\\.zarr is not whole: '${key}' is not in it`)));
  }
  missing.clear();
  assert.deepEqual(Array.from((await reads['X/indices/0']()).column), [0, 0, 3, 4]);
  assert.deepEqual((await reads['obs/kind/categories/0']()).categories, ['x', 'y']);
});

for (const format of ['csc', 'csr']) {
  test(`${format}: a missing piece of a sparse matrix's values is read as zeros and said before the values are, once for each; once it is there the next read has it`, async t => {
    // Two cells express each gene, one gene each cell; the values in pieces of two.
    const X = sparse({ format, shape: [4, 2], chunks: 2, data: Float32Array.of(1, 2, 3, 4), ...(format === 'csc'
      ? { indices: Int32Array.of(0, 1, 2, 3), indptr: Int32Array.of(0, 2, 4) }
      : { indices: Int32Array.of(0, 0, 1, 1), indptr: Int32Array.of(0, 1, 2, 3, 4) }) });
    const entries = consolidated(minimalAnnData({ nObs: 4, genes: ['a', 'b'], X }));
    const missing = new Set(['X/data/0']);
    withFetch(t, async url => {
      const key = decodeURIComponent(new URL(String(url)).pathname.slice('/site/cells.zarr/'.length));
      const bytes = missing.has(key) ? undefined : entries.get(key);
      return new Response(bytes ?? null, { status: bytes === undefined ? 404 : 200 });
    });
    const told = [];
    const worker = readerWorker(message => { if (message.event === 'missing-parts') told.push(message); });
    t.after(() => worker.close());
    await worker.call('open', { source: { url: 'https://host.example.org/site/cells.zarr/', name: 'cells.zarr' } });
    const gene = async index => {
      const { column } = await worker.call('getMatrixColumn', 'X', index);
      // Over this link the genes of a matrix stored by cell are read for the first cells alone.
      return [Array.from(column.subarray(0, 2)), told.splice(0).map(({ missing: said, mended }) => [said?.elements ?? null, mended])];
    };
    assert.deepEqual(await gene(0), [[0, 0], [[[{ element: 'X', parts: 1 }], false]]]);
    assert.deepEqual(await gene(0), [[0, 0], []], 'said already');
    missing.clear();
    assert.deepEqual(await gene(0), [[1, 2], [[null, true]]]);
    assert.deepEqual(await gene(0), [[1, 2], []]);
  });
}

test('a store whose writer stored every chunk refuses each one this copy lacks, however it arrives; another writer\'s reads it as the fill value', async t => {
  const tree = minimalAnnData({
    nObs: 4, genes: ['a', 'b'],
    obs: { kind: categorical([0, 1, 0, 1], ['x', 'y']), score: array(Float64Array.of(0.5, 1.5, 0, 2)) },
    X: dense(Float32Array.of(1, 0, 0, 2, 3, 0, 0, 4), [4, 2]),
    extra: { uns: mapping({ seed: array([0], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }) }) },
  });
  // The store as this app writes it: every chunk, a run of zeros too, and the mark that says so.
  const source = await openDatasetStore({ source: { files: folderOf(zarrEntries(tree)), rootName: 'cells.zarr' } }, OPTIONS);
  const archive = await openZipArchive(createByteReader(bytesByteSource((await copyToMemory(source.root)).bytes)));
  const entries = new Map(await Promise.all(archive.entries.map(async entry => [entry.path, await entry.read()])));
  const isChunk = key => !/(^|\/)\.z/.test(key);
  const chunks = [...entries.keys()].filter(isChunk);
  assert.ok(['X/0.0', 'obs/kind/codes/0', 'obs/score/0', 'obsm/X_umap_2d/0.0', 'uns/seed/0'].every(key => chunks.includes(key)), chunks.join(' '));

  let served = entries;
  let answersPages = false;
  withFetch(t, async url => {
    const bytes = served.get(decodeURIComponent(new URL(String(url)).pathname.slice('/site/cells.zarr/'.length)));
    if (bytes !== undefined) return new Response(bytes, { status: 200 });
    return answersPages ? new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } }) : new Response(null, { status: 404 });
  });
  const link = { url: 'https://host.example.org/site/cells.zarr/', name: 'cells.zarr' };
  const arrivals = {
    'a host that answers 404': async () => { answersPages = false; return link; },
    'a host that answers its page': async () => { answersPages = true; return link; },
    'a folder': async () => ({ files: folderOf(served), rootName: 'cells.zarr' }),
    'an archive': async () => ({ file: await zipped(served) }),
  };
  const valueAt = async (arrive, key) => {
    const { root } = await openDatasetStore({ source: await arrive() }, OPTIONS);
    return root.get(key.slice(0, key.lastIndexOf('/'))).read();
  };
  const said = (key, how) => error => {
    // Met as the store opens, it is said there; else by the read that wants it.
    assert.ok(['file-store-incomplete', 'zarr-chunk-missing'].includes(error.code), `${key}, ${how}: ${error.code} ${error.message}`);
    assert.match(error.message, new RegExp(`is not whole: '${key}' is not in it`), how);
    return true;
  };
  for (const [how, arrive] of Object.entries(arrivals)) {
    for (const key of chunks) {
      served = new Map([...entries].filter(([entry]) => entry !== key));
      await assert.rejects(valueAt(arrive, key), said(key, how));
    }
    served = entries;
    for (const key of chunks) await valueAt(arrive, key);
  }
  // A folder copied in part lacks whole arrays, their documents with them: what it was copied from names them.
  for (const [of, key] of [['obsm/', 'obsm/X_umap_2d/0.0'], ['obs/score/', 'obs/score/0'], ['obs/kind/', 'obs/kind/codes/0']]) {
    served = new Map([...entries].filter(([entry]) => !entry.startsWith(of)));
    for (const how of ['a folder', 'an archive']) await assert.rejects(valueAt(arrivals[how], key), said(key, `${how} without ${of}`));
  }
  // The same store from a writer that says nothing of its chunks: Zarr's own rule.
  const unmarked = new Map([...entries].map(([key, bytes]) => [key, isChunk(key) ? bytes : encoder.encode(new TextDecoder().decode(bytes).replaceAll(EVERY_CHUNK_STORED, 'other'))]));
  for (const [how, arrive] of Object.entries(arrivals)) {
    for (const [key, filled] of [['obs/score/0', [0, 0, 0, 0]], ['X/0.0', [0, 0, 0, 0, 0, 0, 0, 0]], ['obs/kind/codes/0', [0, 0, 0, 0]]]) {
      served = new Map([...unmarked].filter(([entry]) => entry !== key));
      assert.deepEqual(Array.from(await valueAt(arrive, key), Number), filled, `${key}, ${how}`);
    }
  }
});

test('a store folder a site has nothing at, or a sign-in page answers, is said to be missing and who answered, not damaged JSON', async t => {
  withFetch(t, async () => new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } }));
  const source = { source: { url: 'https://pages.example.org/site/typo.zarr/', name: 'typo.zarr' } };
  // A store's remedy, never a file's ("direct download link") nor damage's ("write it again").
  await assert.rejects(
    openDatasetStore(source, OPTIONS),
    explainedAs('zarr-not-served', /^typo\.zarr: no Zarr store is at this address: pages\.example\.org answered with a web page instead of the store's files \(a sign-in, preview or error page, or the site's own page for an address it has nothing at\)\. Check the address, and that the store is shared publicly\.$/)
  );
  // Nothing answers at all (a wrong path, GitHub Pages hiding dot-files): said so, and nothing of damage either.
  globalThis.fetch = async () => new Response(null, { status: 404 });
  await assert.rejects(
    openDatasetStore(source, OPTIONS),
    explainedAs('zarr-not-served', /^typo\.zarr: no Zarr store is at this address \(no zarr\.json, \.zmetadata, \.zgroup or \.zarray\)\. Check the address; .*\.nojekyll file\.$/)
  );
});

test('a link answered with a web page is said to be one, with what to do, whatever the read', async t => {
  const answers = [
    // The whole file asked for, answered with a sign-in page.
    async () => new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } }),
    // A range asked for, answered with a page (a preview host ignoring it).
    async () => new Response(PAGE, { status: 206, headers: { 'Content-Type': 'text/html', 'Content-Range': `bytes 0-${PAGE.length - 1}/4096` } }),
  ];
  for (const answer of answers) {
    withFetch(t, answer);
    await assert.rejects(
      openDatasetStore({ source: { file: { url: 'https://share.example.org/cells.h5ad', size: 4096, name: 'cells.h5ad' } } }, OPTIONS),
      explainedAs('unreadable', /^cells\.h5ad: share\.example\.org answered with a web page instead of the file .* direct download link/)
    );
  }
  // Its first bytes read with the probe (`describeRemoteFile`): said before any read.
  await assert.rejects(
    openDatasetStore({ source: { file: { url: 'https://share.example.org/cells.h5ad', size: PAGE.length, name: 'cells.h5ad', head: { bytes: PAGE, etag: null, ms: 5 } } } }, OPTIONS),
    explainedAs('file-web-page', /^cells\.h5ad: its link answered with a web page .* direct download link/)
  );
});

test('a file downloaded whole whose link answers with a web page is refused before anything is kept', async t => {
  withFetch(t, async () => new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  let stored = 0;
  const environment = { navigator: { storage: { getDirectory: async () => { stored++; throw new Error('nothing is kept'); } } } };
  await assert.rejects(
    downloadRemoteFile({ url: 'https://share.example.org/cells.h5ad.gz', name: 'cells.h5ad.gz', size: null, compression: 'gzip' }, { environment }),
    explainedAs('link-web-page', /^cells\.h5ad\.gz: share\.example\.org answered with a web page instead of the file/)
  );
  assert.equal(stored, 0, 'the page is never written to this browser\'s storage');
});

test('a web page saved under a data file\'s name is said to be one, for every format the name promises', async () => {
  for (const name of ['cells.h5ad', 'cells.zarr.zip', 'cells.loom', 'cells.h5mu', 'object.rds', 'filtered_feature_bc_matrix.h5']) {
    await assert.rejects(
      openDatasetStore({ source: { file: new File([PAGE], name) } }, OPTIONS),
      explainedAs('file-web-page', new RegExp(`^${name.replace(/\./g, '\\.')} is a web page saved under a data file's name, not the data\\. Download the file itself`)),
      name
    );
  }
});

test('a catalog file answered with a web page is said as that, by its host, not as a file its host called missing or a network failure', async t => {
  withFetch(t, async () => new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(fetchJson('https://pages.example.org/catalog/datasets.json', 'remote'),
    explainedAs('fetch-web-page', /^pages\.example\.org answered with a web page instead of datasets\.json: a sign-in page/));
  // A name whose percent sign encodes nothing never takes the reason's place.
  await assert.rejects(fetchJson('https://pages.example.org/10%.json', 'remote'), explainedAs('fetch-web-page', /instead of 10%\.json/));
});

test('a damaged or truncated R file is explained with what to do, for every compression', async () => {
  const archive = await openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(new URL('./fixtures/rds/corpus.zip', import.meta.url))), { name: 'corpus.zip' })));
  for (const name of ['seurat5_gzip.rds', 'seurat5_xz.rds', 'seurat5_bzip2.rds', 'sce.rds']) {
    const bytes = (await archive.entry(`rds/${name}`).read()).slice();
    await assert.rejects(
      openDatasetStore({ source: { file: new File([bytes.subarray(0, bytes.length >> 1)], name) } }, OPTIONS),
      error => {
        assert.equal(error.code, 'file-rds-damaged');
        assert.equal(error.details?.explained, true, `${name}: ${error.message}`);
        // The browser's decompressor may name no reason: no empty brackets.
        assert.ok(!error.message.includes('()'), error.message);
        return true;
      },
      name
    );
  }
});

/** Open a crafted store as a `.zarr.zip` in the reader worker; `read` reads after opening. */
async function failureOf(tree, read = null) {
  const worker = readerWorker();
  try {
    await worker.call('open', { source: { file: await zipped(zarrEntries(tree)) } });
    if (read === null) return null;
    await read(worker.call);
    return null;
  } catch (error) {
    return error;
  } finally {
    await worker.close();
  }
}

test('a file whose AnnData parts break the format is explained at opening, naming the element and what to do', async () => {
  const cases = [
    ['obs without its index', tree => { delete tree.children.obs.children._index; }, /obs index child '_index' was not found/],
    ['a numeric obs index', tree => { tree.children.obs.children._index = array(new Float32Array([1, 2, 3, 4])); }, /Observation index encoding-type must be exactly 'string-array'/],
    ['a column listed twice', tree => { tree.children.obs.attrs['column-order'] = ['kind', 'kind']; }, /column-order contains duplicate column 'kind'/],
    ['no var', tree => { delete tree.children.var; }, /var is required/],
    ['X with fewer rows than obs', tree => { tree.children.X = dense(new Float32Array(6), [3, 2]); }, /length 4 does not match 3/],
    ['sparse data and indices of different lengths', tree => {
      tree.children.X = sparse({ shape: [4, 2], data: new Float32Array([1]), indices: new Int32Array([0, 1]), indptr: new Int32Array([0, 1, 2, 2, 2]) });
    }, /data and indices lengths differ/],
    ['a dense X of text', tree => { tree.children.X = strings(Array.from({ length: 8 }, (_, i) => `v${i}`), { shape: [4, 2] }); }, /Dense X encoding-type must be exactly 'array'/],
  ];
  for (const [label, breakIt, rule] of cases) {
    const tree = minimalAnnData({ nObs: 4, genes: ['a', 'b'], obs: { kind: categorical([0, 1, 0, 1], ['x', 'y']) } });
    breakIt(tree);
    const error = await failureOf(tree);
    assert.ok(error !== null, `${label} is refused`);
    assert.equal(error.details?.explained, true, `${label}: ${error.message}`);
    assert.equal(error.code, 'file-breaks-format', label);
    assert.match(error.message, rule, label);
    assert.match(error.message, /Write it again with anndata/, label);
  }
});

test('a field or gene whose stored values break the format is explained at its read', async () => {
  const fields = [
    ['codes past the categories', categorical([0, 5, 0, 1], ['x', 'y']), /Categorical code 5 for 'bad' is outside/],
    ['a category named twice', categorical([0, 1, 0, 1], ['x', 'x']), /contain a duplicate label/],
    ['a nullable mask shorter than its values', nullable('nullable-integer', [1n, 2n, 3n, 4n], [0, 1, 0]), /Nullable mask for 'bad' length 3 does not match 4/],
  ];
  for (const [label, column, rule] of fields) {
    const tree = minimalAnnData({ nObs: 4, genes: ['a', 'b'], obs: { bad: column } });
    const error = await failureOf(tree, call => call('getObsField', 'bad'));
    assert.ok(error !== null, `${label} is refused`);
    assert.equal(error.details?.explained, true, `${label}: ${error.message}`);
    assert.equal(error.code, 'file-breaks-format', label);
    assert.match(error.message, rule, label);
  }
  const matrices = [
    ['a CSR column index past the shape', sparse({ shape: [4, 2], data: new Float32Array([1, 2]), indices: new Int32Array([0, 5]), indptr: new Int32Array([0, 1, 1, 2, 2]) }),
      /Sparse matrix column index 5 at entry 1 is outside its 2-column shape/],
    // Rising past the stored values, then falling: the value past them is named, not the last.
    ['CSR pointers past the stored values', sparse({ shape: [4, 2], data: new Float32Array([1, 2]), indices: new Int32Array([0, 1]), indptr: new Int32Array([0, 1, 3, 2, 2]) }),
      /Sparse X indptr 3 at row 2 is past its 2 stored values/],
    ['a CSC row index past the shape', sparse({ format: 'csc', shape: [4, 2], data: new Float32Array([1, 2]), indices: new Int32Array([0, 9]), indptr: new Int32Array([0, 1, 2]) }),
      /Sparse column row index 9 at entry 1 is outside its 4-row shape/],
  ];
  for (const [label, X, rule] of matrices) {
    const tree = minimalAnnData({ nObs: 4, genes: ['a', 'b'], X });
    const error = await failureOf(tree, call => call('getMatrixColumn', 'X', 1));
    assert.ok(error !== null, `${label} is refused`);
    assert.equal(error.details?.explained, true, `${label}: ${error.message}`);
    assert.match(error.message, rule, label);
  }
});

test('what broke its format is read from its host on the next try: bytes changed on their way are kept by no copy', async t => {
  const { createByteRangeCache } = await import('../assets/js/data/byte-range-cache.js');
  const { adoptRangeCachePort } = await import('../assets/js/formats/io/range-cache.js');
  const cache = createByteRangeCache({ budgetBytes: 1 << 24 });
  const { port1, port2 } = new MessageChannel();
  const disconnect = cache.connect(port1);
  adoptRangeCachePort(port2);
  t.after(() => { adoptRangeCachePort(null); disconnect(); });
  const X = sparse({ format: 'csc', shape: [4, 2], data: Float32Array.of(1, 2, 3, 4), indices: Int32Array.of(0, 3, 1, 2), indptr: Int32Array.of(0, 2, 4) });
  const entries = consolidated(minimalAnnData({ nObs: 4, genes: ['a', 'b'], X }));
  const archive = new Uint8Array(await (await zipped(entries)).arrayBuffer());
  /** Whose next answer is changed: a key of the folder, or a place in the archive. */
  let next = null;
  let requests = 0;
  withFetch(t, async (url, init = {}) => {
    requests++;
    const { pathname } = new URL(String(url));
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers ?? {}).get('Range') ?? '');
    const key = pathname.startsWith('/cells.zarr/') ? decodeURIComponent(pathname.slice('/cells.zarr/'.length)) : null;
    const whole = key === null ? archive : entries.get(key);
    if (whole === undefined) return new Response(null, { status: 404 });
    const start = range === null ? 0 : Number(range[1]);
    const body = Uint8Array.from(whole.subarray(start, range === null ? whole.length : Number(range[2]) + 1));
    if (key === null ? next >= start && next < start + body.length && next !== null : next === key) {
      body[key === null ? next - start : 0] ^= 0xff;
      next = null;
    }
    const headers = { ETag: '"v1"', 'Content-Length': String(body.length) };
    return range === null ? new Response(body, { status: 200, headers })
      : new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${start + body.length - 1}/${whole.length}` } });
  });
  const worker = readerWorker();
  t.after(() => worker.close());
  // At opening: the archive's end record, which nothing but the opening reads.
  const file = { url: 'https://host.example.org/cells.zarr.zip', name: 'cells.zarr.zip', size: archive.length, identity: { kind: 'remote', key: 'cells', version: '"v1"' } };
  next = archive.length - 22;
  await assert.rejects(worker.call('open', { source: { file } }), explainedAs('file-incomplete', /./));
  assert.equal((await worker.call('open', { source: { file } })).nObs, 4, 'opened by the next try');
  // At a read of a folder: values no codec checks, refused where they are read as a matrix.
  await worker.call('open', { source: { url: 'https://host.example.org/cells.zarr/', name: 'cells.zarr' } });
  next = 'X/indices/0';
  await assert.rejects(worker.call('getMatrixColumn', 'X', 0), explainedAs('file-breaks-format', /outside its 4-row shape/));
  // The try again ends no other read under way.
  const [again, other] = await Promise.all([worker.call('getMatrixColumn', 'X', 0), worker.call('readObsmColumns', 'X_umap_2d', [0, 1])]);
  assert.deepEqual(Array.from(again.column), [1, 0, 0, 2], 'read by the next try');
  assert.ok(other);
  /** Both genes, right, with nothing decoded left to answer them and no request: read from what took the changed bytes' place. */
  const readFromCopies = async () => {
    const asked = requests;
    await worker.call('clearCache');
    trimDecodedChunks(0);
    assert.deepEqual(Array.from((await worker.call('getMatrixColumn', 'X', 0)).column), [1, 0, 0, 2]);
    assert.deepEqual(Array.from((await worker.call('getMatrixColumn', 'X', 1)).column), [0, 3, 4, 0]);
    assert.equal(requests, asked, 'only the try again goes past what is kept');
  };
  await readFromCopies();
  // In an archive small enough to be held whole from its opening, an entry's checksum shows it at the first read.
  next = new TextDecoder('latin1').decode(archive).indexOf('X/indices/0') + 'X/indices/0'.length;
  await worker.call('open', { source: { file: { ...file, url: 'https://host.example.org/again.zarr.zip', identity: { ...file.identity, key: 'again' } } } });
  assert.equal(next, null, 'changed as the archive was opened');
  assert.deepEqual(Array.from((await worker.call('getMatrixColumn', 'X', 0)).column), [1, 0, 0, 2], 'read again at once');
  await readFromCopies();
});

test('a format presented as AnnData whose parts break its layout is explained in its own terms', async t => {
  // A Cell Ranger matrix naming one gene for four features.
  const texts = (prefix, count) => stringDataset(Array.from({ length: count }, (_, i) => `${prefix}${i}`));
  const matrix = writeHdf5(group({}, [['matrix', group({}, [
    ['barcodes', texts('AAAC-', 6)],
    ['data', numericDataset('int32', [3], new Int32Array([1, 2, 3]))],
    ['indices', numericDataset('int64', [3], new BigInt64Array([0n, 1n, 2n]))],
    ['indptr', numericDataset('int64', [7], new BigInt64Array([0n, 1n, 2n, 3n, 3n, 3n, 3n]))],
    ['shape', numericDataset('int32', [2], new Int32Array([4, 6]))],
    ['features', group({}, [
      ['id', texts('E', 4)], ['name', texts('G', 1)],
      ['feature_type', stringDataset(Array(4).fill('Gene Expression'))], ['genome', stringDataset(Array(4).fill('GRCh38'))],
    ])],
  ])]]));
  const projection = `Barcode,UMAP-1,UMAP-2\n${Array.from({ length: 6 }, (_, i) => `AAAC-${i},${i},${(i * 2) % 5}`).join('\n')}\n`;
  const worker = readerWorker();
  t.after(() => worker.close());
  await assert.rejects(worker.call('open', { source: { rootName: 'outs', files: new Map([
    ['outs/filtered_feature_bc_matrix.h5', new File([matrix], 'filtered_feature_bc_matrix.h5')],
    ['outs/analysis/umap/gene_expression_2_components/projection.csv', new File([projection], 'projection.csv')],
  ]) } }), explainedAs('file-breaks-format', /^This Cell Ranger outs\/ folder file is not laid out as its format requires: Variable index length 1 does not match 4\. Read filtered_feature_bc_matrix\.h5 with scanpy/));
});

test('a file is refused for what it is: the part its own layout needs, never one of a format it is not', async t => {
  // A Loom or 10x file missing the part its layout needs is refused in its
  // format's terms, not read as AnnData; an HDF5 file or Zarr store of no
  // format at all is refused as one, and an AnnData store without obs for
  // its obs. (A file with no embedding is refused nowhere: it opens.)
  const worker = readerWorker();
  t.after(() => worker.close());
  const refusalOf = async file => {
    try {
      await worker.call('open', { source: { file } });
    } catch (error) {
      return error;
    }
    return null;
  };
  const texts = (prefix, count) => stringDataset(Array.from({ length: count }, (_, i) => `${prefix}${i}`));
  const loom = matrix => writeHdf5(group({}, [
    ...(matrix === null ? [] : [['matrix', matrix]]),
    ['col_attrs', group({}, [['CellID', texts('c', 4)], ['X_umap', numericDataset('float32', [4, 2], new Float32Array(8))]])],
    ['row_attrs', group({}, [['Gene', texts('g', 3)]])],
  ]));
  const tenx = arrays => writeHdf5(group({}, [['matrix', group({}, [
    ['barcodes', texts('AAAC-', 4)],
    ...arrays,
    ['shape', numericDataset('int32', [2], new Int32Array([3, 4]))],
    ['features', group({}, [['id', texts('E', 3)], ['name', texts('G', 3)], ['feature_type', stringDataset(Array(3).fill('Gene Expression'))]])],
  ])]]));
  const loomRule = /a Loom file holds its genes × cells matrix at \/matrix, a two-dimensional array; this one /;
  const cases = [
    ['a Loom file without /matrix', new File([loom(null)], 'cells.loom'),
      /^This Loom \(\.loom\) file is not laid out as its format requires: /, loomRule, /this one has none\. Write it again with loompy/],
    ['a Loom file whose /matrix is one-dimensional', new File([loom(numericDataset('float32', [12], new Float32Array(12)))], 'cells.loom'),
      loomRule, /holds a 1-dimensional array there/],
    ['a Loom file whose /matrix is a group', new File([loom(group({}, []))], 'cells.loom'), loomRule, /holds a group there/],
    // The content decides the format the refusal speaks of, not the name.
    ['a Loom file named .h5', new File([loom(null)], 'cells.h5'), /^This Loom \(\.loom\) file is not laid out/],
    ['a 10x matrix without its data and pointers', new File([tenx([['indices', numericDataset('int64', [1], new BigInt64Array([0n]))]])], 'filtered_feature_bc_matrix.h5'),
      /^This 10x Cell Ranger HDF5 \(\.h5\) file is not laid out as its format requires: its matrix group \/matrix has no data and indptr arrays/],
    ['an HDF5 file of no format, named .h5ad', new File([writeHdf5(group({}, [['notes', texts('n', 3)]]))], 'cells.h5ad'),
      /^cells\.h5ad is an HDF5 file, but not in any format Cellucid reads from one \(AnnData \(\.h5ad\), Loom \(\.loom\), /, /it has no obs, var or X/],
    ['an HDF5 file of no format, named .loom', new File([writeHdf5(group({}, [['notes', texts('n', 3)]]))], 'cells.loom'),
      /^cells\.loom is an HDF5 file, but not in any format Cellucid reads/],
    ['a Zarr store of no format', await zipped(zarrEntries({ kind: 'group', attrs: {}, children: { notes: strings(['a', 'b']) } })),
      /^cells\.zarr\.zip is a Zarr store, but not in any format Cellucid reads from one/],
  ];
  for (const [label, file, ...rules] of cases) {
    const error = await refusalOf(file);
    assert.ok(error !== null, `${label} is refused`);
    assert.equal(error.details?.explained, true, `${label}: ${error.message}`);
    for (const rule of rules) assert.match(error.message, rule, label);
  }
  // An AnnData store without obs (nor an embedding) is refused for its obs.
  const tree = minimalAnnData({ nObs: 4, genes: ['a', 'b'], obsm: null });
  delete tree.children.obs;
  delete tree.children.obsm;
  const error = await failureOf(tree);
  assert.equal(error?.code, 'file-breaks-format');
  assert.match(error.message, /obs is required/);
});

test('a truncated HDF5 file names both sizes in bytes', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url)));
  await assert.rejects(
    openDatasetStore({ source: { file: new File([bytes.subarray(0, 1000)], 'cells.h5ad') } }, OPTIONS),
    // Nothing can read it to write it again: the way on is another copy of it.
    explainedAs('file-incomplete', /the superblock says it is [\d,]+ bytes long, but it is 1,000 bytes\).* Download or copy it again/)
  );
});

test('an archive of something else, and a Git LFS pointer, say what they are and the step before opening', async () => {
  const opened = async (names, name) => openDatasetStore({ source: { file: await zipped(names.map(path => [path, encoder.encode('x')]), name) } }, OPTIONS);
  for (const [names, name, said] of [
    [['data.h5ad'], 'data.h5ad.zip', /holds data\.h5ad\. Unpack it, then open that file\.$/],
    [['s1/a.h5ad', 's2/b.rds', 'readme.txt'], 'all.zip', /holds s1\/a\.h5ad and 1 other file Cellucid opens\. Unpack it, then open one of them\.$/],
    [['m/matrix.mtx.gz', 'm/features.tsv.gz', 'm/barcodes.tsv.gz'], 'mtx.zip', /holds a dataset's folder \(MatrixMarket folder\) further in\. Unpack it, then choose that folder/],
    [['a/b/cells.zarr/.zgroup'], 'deep.zip', /holds a dataset's folder \(AnnData Zarr\) further in/],
    [['notes/readme.md'], 'notes.zip', /holds no file or folder Cellucid opens\. It opens an \.h5ad file, /],
  ]) await assert.rejects(opened(names, name), explainedAs('file-archive-of-other-data', said), name);
  // Named a store, without a store's metadata: a store that lost it.
  await assert.rejects(opened(['X/0.0'], 'cells.zarr.zip'), explainedAs('file-store-damaged', /no zarr\.json/));
  const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 12\n';
  await assert.rejects(openDatasetStore({ source: { file: new File([pointer], 'cells.h5ad') } }, OPTIONS), explainedAs('file-lfs-pointer', /^cells\.h5ad is a Git LFS pointer.* git lfs pull/));
});
