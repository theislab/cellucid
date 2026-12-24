/**
 * An HDF5 file whose matrix is one compressed chunk (R's HDF5 writers store
 * an array so, however long it is) is read once into this browser and its
 * matrix kept in chunks a part can be read of
 * (`data/anndata/transcode/large-chunks.js`): when that happens, that the
 * numbers are the file's under every storage HDF5 has for them, that every
 * other array stays the file's, and what is said of it.
 *
 * The files (`fixtures/hdf5/one-chunk-matrix.h5`, `large-chunks.h5`) are
 * h5py's; what each array holds is checked against HDF5's own reader in
 * `hdf5-reader-conformance.test.mjs`.
 */
import './helpers/readers-at-rest.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { arraysReadOnce, keepLargeChunks } from '../assets/js/data/anndata/transcode/large-chunks.js';
import { describeAnnDataStorage } from '../assets/js/data/anndata-storage.js';
import { wholeReadLine, wholeReadNote } from '../assets/js/data/whole-read-notice.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { openZarr } from '../assets/js/formats/zarr/index.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { blobByteSource } from '../assets/js/formats/io/byte-source.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

const fixture = name => readFileSync(new URL(`./fixtures/hdf5/${name}`, import.meta.url));
/** A 10x matrix as DropletUtils' `write10xCounts` stores it. */
const BYTES = fixture('one-chunk-matrix.h5');
const fileOf = (bytes = BYTES) => new File([bytes], 'filtered.h5', { lastModified: 1 });
const byteReaderOf = file => createByteReader(blobByteSource(file));

const CELLS = 1200;
const GENES = 1000;
const valueOf = i => 1 + (7 * Math.floor(i / GENES) + 3 * (i % GENES)) % 11;
/** Where an array differs from `expected(i)`; -1: nowhere. */
const firstDifference = (values, expected) => values.findIndex((value, i) => Number(value) !== expected(i));

/** What a reader keeps of decoded chunks: room for the matrix's values (9.6 MB) and not for its indices beside them (4.8 MB), and for both. */
const LESS = 10_000_000;
const MORE = 15_000_000;

const open = (budget, transcoding = {}) => openDatasetStore({ source: { file: fileOf() } }, { decodedChunkCacheBytes: budget, transcoding });

test('a matrix in one chunk larger than what is kept of decoded chunks is read once; one that fits, and a listing, read in place', async () => {
  const once = await open(LESS, { memory: true });
  assert.equal(once.format, 'tenx-h5');
  assert.deepEqual(once.conversion.arrays, { paths: ['matrix/data', 'matrix/indices'], bytes: CELLS * GENES * 12 });
  assert.equal(once.conversion.whole, false);
  const X = once.root.get('X');
  assert.deepEqual({ ...X.get('data').attrs }, { note: 'one chunk' });
  assert.equal(firstDifference(await X.get('data').read(), valueOf), -1);
  assert.equal(firstDifference(await X.get('indices').read(), i => i % GENES), -1);
  assert.ok(X.get('data').chunks[0] * 8 <= 1 << 22, 'a gene is read of chunks of the store, not of the file');
  // One cell's genes and one stretch inside, as a reader asks for them.
  assert.deepEqual(Array.from(await X.get('data').read([[7 * GENES + 5, 7 * GENES + 9]])), [5, 6, 7, 8].map(g => valueOf(7 * GENES + g)));

  for (const budget of [MORE, 0]) {
    const inPlace = await open(budget, { memory: true });
    assert.equal(inPlace.conversion, undefined);
    assert.deepEqual([...inPlace.root.get('X').get('data').chunks], [CELLS * GENES]);
  }
});

test('every storage of the same numbers gives the same numbers', async () => {
  const file = fileOf(fixture('large-chunks.h5'));
  const root = await openHdf5(byteReaderOf(file), { load: [''], decodedChunkCacheBytes: LESS });
  const names = ['big_endian', 'checksum', 'chunk_past_the_end', 'no_shuffle', 'one_never_written', 'two_dimensional'];
  assert.deepEqual([...arraysReadOnce(root, LESS).keys()].sort(), names);
  const kept = await keepLargeChunks(root, { file, identity: null, keptBytes: LESS, context: { memory: true, byteReaderOf } });
  const store = await openZarr(kept.store, { decodedChunkCacheBytes: 1 << 27 });
  for (const name of names) {
    const node = store.get(name);
    const inFile = root.get(name);
    assert.deepEqual([node.shape, node.dtype.kind, node.dtype.bytes, node.dtype.littleEndian],
      [inFile.shape, inFile.dtype.kind, inFile.dtype.bytes, inFile.dtype.littleEndian], name);
    assert.equal(firstDifference(await node.read(), i => (name === 'one_never_written' && i < 600_000 ? 3 : valueOf(i))), -1, name);
  }
});

test('kept for later visits: the next opening reads the matrix of the kept store, and none of it of the file', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const said = [];
  const transcoding = { environment: disk.environment, onWholeRead: read => said.push(read) };
  const first = await open(LESS, transcoding);
  const again = await open(LESS, transcoding);
  assert.deepEqual([first, again].map(({ conversion }) => [conversion.kept, conversion.persistent, conversion.reused]), [['opfs', true, false], ['opfs', true, true]]);
  assert.equal(firstDifference(await again.root.get('X').get('data').read(), valueOf), -1);
  assert.deepEqual(said.map(read => read.reused), [false, true]);
  assert.ok(said[0].bytes > 0 && said[0].bytes < BYTES.length, 'the price is the matrix\'s bytes in the file');
  // Said of the matrix, not of the file, before it is read and on the dataset's card.
  assert.match(wholeReadNote(said[0]), /holds its matrix in one piece/);
  assert.match(wholeReadNote(said[1]), /not read again/);
  const storage = describeAnnDataStorage({ file: fileOf() }, { format: 'tenx-h5', layout: 'file', name: 'filtered.h5', conversion: first.conversion });
  assert.deepEqual(storage.conversion, first.conversion);
  assert.match(wholeReadLine(storage.conversion), /^Matrix read once/);
});

test('a damaged matrix is refused as damaged, and nothing of it is kept', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const root = await openHdf5(byteReaderOf(fileOf()), { load: [''], decodedChunkCacheBytes: LESS });
  const [{ stored }] = await root.get('matrix/data').chunkBands();
  const bytes = new Uint8Array(BYTES);
  bytes.fill(0xff, stored.offset + 200, stored.offset + 260);
  await assert.rejects(openDatasetStore({ source: { file: fileOf(bytes) } },
    { decodedChunkCacheBytes: LESS, transcoding: { environment: disk.environment } }), error => error.code === 'file-hdf5-damaged' && error.cause.code === 'inflate-damaged');
  assert.equal((await open(LESS, { environment: disk.environment })).conversion.reused, false);
});
