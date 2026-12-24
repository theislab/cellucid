/**
 * Codecs one container's reader decodes are decoded wherever the same bytes
 * arrive: hdf5plugin's Blosc, Zstandard and LZ4 HDF5 filters read with the
 * Blosc, zstd and LZ4 decoders the Zarr reader has, and Zarr arrays
 * compressed with numcodecs' bz2 and lzma (xz) read with the decompressors
 * the R reader has, and hdf5plugin's bitshuffle filter (every way it
 * stores a chunk; an AnnData written with it) read with the WebAssembly
 * module's bitshuffle, LZ4 and zstd (`scripts/generate-codec-fixtures.py`).
 * A chunk is said to be damaged only when its decoder refused its bytes.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { crc32, zstdCompressSync } from 'node:zlib';

import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { FILTER, unfilter } from '../assets/js/formats/hdf5/filters.js';
import { memoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { configureDecodePool } from '../assets/js/formats/io/decode-pool.js';
import { createNodeDecodeWorker } from './helpers/node-decode-worker.mjs';

const FIXTURES = new URL('./fixtures/codecs/', import.meta.url);
const EXPECTED = Float32Array.from({ length: 60 }, (_, i) => i * 0.5 + 1);
const BITSHUFFLE = JSON.parse(readFileSync(new URL('bitshuffle.json', FIXTURES), 'utf8'));
const openFixture = name => openHdf5(createByteReader(bytesByteSource(new Uint8Array(readFileSync(new URL(name, FIXTURES))), { name })));

/** A Zarr v2 store whose array `a` is the fixture folder `name`. */
function codecFixture(name) {
  const entries = new Map([['.zgroup', new TextEncoder().encode('{"zarr_format":2}')]]);
  const folder = new URL(`${name}/`, FIXTURES);
  for (const file of readdirSync(folder)) entries.set(`a/${file}`, new Uint8Array(readFileSync(new URL(file, folder))));
  return entries;
}

// First in this file: this thread compiles the decoders once, for whatever needs them next.
test('a chunk whose decoder could not run here is not said to be damaged; one its decoder refused is', async t => {
  configureDecodePool({ createWorker: null });
  t.after(() => configureDecodePool());
  const filters = await openFixture('hdf5plugin-filters.h5');
  const bitshuffled = await openFixture('hdf5plugin-bitshuffle.h5');
  const [firstBitshuffled] = Object.keys(BITSHUFFLE).filter(key => key !== 'h5ad');
  const real = globalThis.WebAssembly;
  globalThis.WebAssembly = {};
  try {
    for (const node of [...['blosc', 'zstd', 'lz4'].map(name => filters.get(name)), bitshuffled.get(firstBitshuffled)]) {
      await assert.rejects(node.read(), { code: 'webassembly-unavailable' }, node.path);
    }
  } finally {
    globalThis.WebAssembly = real;
  }
  const unzstd = stored => unfilter(stored, [{ id: FILTER.ZSTD, flags: 0, clientData: [] }], 0, 240, 'Chunk [0] of /x');
  const frame = new Uint8Array(zstdCompressSync(new Uint8Array(240).fill(7)));
  assert.deepEqual(await unzstd(frame), new Uint8Array(240).fill(7));
  await assert.rejects(unzstd(frame.subarray(0, frame.length - 1)), { code: 'hdf5-filter-damaged' });
  // A whole chunk that uses what Cellucid does not read is not damaged either: a zstd frame that names a dictionary,
  // and an xz stream through the delta filter (its first block's filter id, under a new checksum).
  await assert.rejects(unzstd(Uint8Array.of(...frame.subarray(0, 4), frame[4] | 1, 9, ...frame.subarray(5))), { name: 'Hdf5UnsupportedError' });
  const entries = codecFixture('lzma');
  const chunk = [...entries.keys()].find(key => /^a\/\d/.test(key));
  const xz = entries.get(chunk).slice();
  const header = xz.subarray(12, 12 + 4 * (xz[12] + 1));
  header[2] = 3;
  new DataView(header.buffer, header.byteOffset).setUint32(header.length - 4, crc32(header.subarray(0, -4)), true);
  entries.set(chunk, xz);
  await assert.rejects((await openZarr(memoryStore(entries))).get('a').read(), { name: 'ZarrUnsupportedError' });
});

test('hdf5plugin\'s Blosc, Zstandard and LZ4 filters are undone', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('hdf5plugin-filters.h5', FIXTURES)));
  const root = await openHdf5(createByteReader(bytesByteSource(bytes, { name: 'hdf5plugin-filters.h5' })));
  for (const name of ['blosc', 'zstd', 'lz4']) {
    const values = await root.get(name).read();
    assert.deepEqual(Array.from(values), Array.from(EXPECTED), name);
    // A part of the array reads the chunks it lies in.
    assert.deepEqual(Array.from(await root.get(name).read([[5, 9], [1, 3]])), [26, 27, 31, 32, 36, 37, 41, 42].map(v => v * 0.5 + 1), `${name} part`);
  }
});

test('Zarr arrays compressed with numcodecs\' bz2, lzma and Blosc-zlib (every shuffle) are decoded', async () => {
  for (const name of ['bz2', 'lzma', 'blosc_zlib_noshuffle', 'blosc_zlib_bitshuffle', 'blosc_zlib_blocks']) {
    const root = await openZarr(memoryStore(codecFixture(name)));
    assert.deepEqual(Array.from(await root.get('a').read()), Array.from(EXPECTED), name);
  }
});

const sumOf = values => Array.from(values, Number).reduce((sum, value) => sum + value, 0);

async function readBitshuffled() {
  const root = await openFixture('hdf5plugin-bitshuffle.h5');
  for (const [name, { sum, first, last }] of Object.entries(BITSHUFFLE).filter(([key]) => key !== 'h5ad')) {
    const values = await root.get(name).read();
    assert.deepEqual(Array.from(values.subarray(0, 5), Number), first, `${name} first`);
    assert.deepEqual(Array.from(values.subarray(values.length - 5), Number), last, `${name} last`);
    assert.ok(Math.abs(sumOf(values) - sum) <= Math.abs(sum) * 1e-12, `${name} sum`);
  }
}

test('hdf5plugin\'s bitshuffle filter is undone: LZ4, zstd and stored blocks, every element size, short last blocks and elements left over', async () => {
  configureDecodePool({ createWorker: null });
  await readBitshuffled();
  // The same on decode workers, where the reader sends chunks large enough.
  configureDecodePool({ createWorker: () => createNodeDecodeWorker(), size: 2, minBytes: 1024 });
  try {
    await readBitshuffled();
  } finally {
    configureDecodePool();
  }
});

test('an AnnData written with hdf5plugin\'s bitshuffle reads in full: matrix, categorical, strings, embedding', async () => {
  const root = await openFixture('bitshuffle.h5ad');
  await root.load(['X', 'obsm', 'obs']);
  const expected = BITSHUFFLE.h5ad;
  const [data, indices, indptr] = await Promise.all(['X/data', 'X/indices', 'X/indptr'].map(path => root.get(path).read()));
  assert.equal(data.length, expected.nnz);
  assert.equal(Number(indptr.at(-1)), expected.nnz);
  const sums = new Float64Array(expected.column_sums.length);
  for (let i = 0; i < data.length; i++) sums[Number(indices[i])] += data[i];
  sums.forEach((sum, column) => assert.ok(Math.abs(sum - expected.column_sums[column]) < 1e-4, `column ${column}`));
  assert.ok(Math.abs(sumOf(await root.get('obsm/X_umap').read()) - expected.umap_sum) < 1e-3);
  const codes = await root.get('obs/group/codes').read();
  const categories = await root.get('obs/group/categories').read();
  const counts = {};
  for (const code of codes) counts[categories[code]] = (counts[categories[code]] ?? 0) + 1;
  assert.deepEqual(counts, expected.group_counts);
  const names = await root.get('obs/_index').read();
  assert.deepEqual([names[0], names[499]], ['cell0', 'cell499']);
});

test('a Blosc-zlib frame decodes to the same bytes with either DEFLATE decoder the probe may choose', async () => {
  const { bloscDecode } = await import('../assets/js/formats/zarr/codecs/blosc.js');
  for (const name of ['blosc_zlib_noshuffle', 'blosc_zlib_bitshuffle', 'blosc_zlib_blocks']) {
    const folder = new URL(`${name}/`, FIXTURES);
    for (const file of readdirSync(folder).filter(entry => !entry.startsWith('.'))) {
      const frame = new Uint8Array(readFileSync(new URL(file, folder)));
      const size = 4 * 4 * 5;
      const key = `deflate:${Math.floor(Math.log2(size))}`;
      const native = await bloscDecode(frame, size, { [key]: 'native' });
      const fflate = await bloscDecode(frame, size, { [key]: 'fflate' });
      assert.deepEqual(fflate, native, `${name}/${file}`);
      const chunk = Number(file.split('.')[0]);
      assert.deepEqual(Array.from(new Float32Array(native.buffer, native.byteOffset, 20)), Array.from(EXPECTED.subarray(chunk * 20, chunk * 20 + 20)), `${name}/${file}`);
    }
  }
});
