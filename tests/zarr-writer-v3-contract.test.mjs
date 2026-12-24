/**
 * The Zarr store writer in format 3, and the store writer of a folder.
 *
 * - A Zarr v3 store of arrays of every kind the writers write is read back
 *   value for value by the app's Zarr reader, consolidated and listed; its
 *   documents are the specification's (§3, "Codecs": `blosc` on every array
 *   Zarr v2 shuffles, `gzip` on every other, `vlen-utf8` for text; keys
 *   `c/…`; the consolidated metadata inline in the root's `zarr.json`).
 * - The Blosc frame is c-blosc 1's (the block sizes and splits numcodecs
 *   writes) and the app's decoder reads it back, compressible or not, under
 *   and over its blocks.
 * - A store's bytes do not depend on how many chunks are encoded at once.
 * - The folder writer writes whole files through a directory handle that
 *   behaves as Chromium's does (a stream replaces its file on close, a file
 *   moves, a folder does not), and a store written into a folder in either
 *   format is read back from the folder's files by the app's reader.
 *
 * What anndata and zarr-python read of stores these writers write is
 * `anndata-round-trip-cross-language-folders.mjs`'s (the folders a save into a
 * Zarr v2 or v3 folder leaves, where this machine has them), and the
 * measured read of every element kind in both formats is developer doc 40's
 * ("Writing in place", the store writer's measurements); no test starts
 * Python here.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { directoryStore, memoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { bloscDecode } from '../assets/js/formats/zarr/codecs/javascript/blosc.js';
import { EVERY_CHUNK_STORED } from '../assets/js/formats/zarr/every-chunk.js';
import { STORE_FORMATS, ZarrStoreWriter, bloscFrame, encodeChunk, v2Codecs } from '../assets/js/formats/zarr/writer.js';
import { recordDtype } from '../assets/js/formats/zarr/format-v2.js';
import { v3DataType, v3FillValue } from '../assets/js/formats/zarr/format-v3.js';
import { REPLACING_SUFFIX, folderStoreWriter } from '../assets/js/formats/zarr/stores/folder-writer.js';
import { diskOperations, filesOf, folderHandle, scratchFolder } from './helpers/folder-handle.mjs';

// ---------------------------------------------------------------------------
// A store of arrays of every kind.
// ---------------------------------------------------------------------------

/** A sink keeping every key's bytes, and the order they came in. */
function keySink() {
  const entries = new Map();
  const order = [];
  return { entries, order, put: async (key, bytes) => { entries.set(key, bytes); order.push(key); } };
}

/** The ten bytes every gzip chunk of every Cellucid writer starts with (RFC 1952: no time, operating system 255). */
const GZIP_HEADER = [0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff];

const TEXT = ['', 'a', 'ünïcode', '日本語', 'emoji 🧬', 'x'.repeat(300), 'last'];
const RECORD_TYPE = recordDtype({ fields: [
  { name: 'names', dtype: { kind: 'string', variable: true } },
  { name: 'scores', dtype: { kind: 'float', bytes: 4 } },
] }, new Map([['names', 5]]));

/** Values of every kind, each with the dtype, shape and chunks it is written with. */
function corpus() {
  const record = new Uint8Array(3 * 24);
  const view = new DataView(record.buffer);
  ['ab', 'ünï', 'xyzzy'].forEach((name, row) => {
    [...name].forEach((character, i) => view.setUint32(row * 24 + i * 4, character.codePointAt(0), true));
    view.setFloat32(row * 24 + 20, row + 0.5, true);
  });
  const smooth = Float64Array.from({ length: 300_000 }, (_, i) => Math.round(Math.sin(i / 50) * 1e4) / 8);
  return [
    { path: 'floats', values: Float32Array.from({ length: 1003 }, (_, i) => Math.sin(i) * 1e3), shape: [1003], chunks: [100], dtype: '<f4' },
    // Over one Blosc block (1 MiB of float64 a chunk), so the frame holds a block and a shorter last one.
    { path: 'smooth', values: smooth, shape: [smooth.length], chunks: [smooth.length], dtype: '<f8' },
    { path: 'empty', values: new Float32Array(0), shape: [0], chunks: [1], dtype: '<f4' },
    { path: 'scalar', values: Float64Array.of(Math.PI), shape: [], chunks: [], dtype: '<f8' },
    { path: 'block', values: Int32Array.from({ length: 7 * 5 }, (_, i) => i - 17), shape: [7, 5], chunks: [3, 2], dtype: '<i4' },
    { path: 'rows', values: Float64Array.from({ length: 9 * 4 }, (_, i) => i / 7), shape: [9, 4], chunks: [2, 4], dtype: '<f8', options: { shuffle: false } },
    { path: 'flags', values: Uint8Array.from({ length: 77 }, (_, i) => (i % 3 === 0 ? 1 : 0)), shape: [77], chunks: [10], dtype: '|b1' },
    { path: 'codes', values: Int8Array.from({ length: 50 }, (_, i) => (i % 7) - 1), shape: [50], chunks: [50], dtype: '|i1' },
    { path: 'big', values: BigInt64Array.from({ length: 33 }, (_, i) => BigInt(i) * 2n ** 40n - 5n), shape: [33], chunks: [8], dtype: '<i8' },
    { path: 'unsigned', values: BigUint64Array.from({ length: 5 }, (_, i) => 2n ** 63n + BigInt(i)), shape: [5], chunks: [5], dtype: '<u8' },
    { path: 'shorts', values: Uint16Array.from({ length: 4000 }, (_, i) => i * 13), shape: [4000], chunks: [4000], dtype: '<u2' },
    { path: 'halves', values: Uint16Array.from([0x3c00, 0xc000, 0x7e00, 0x0001]), shape: [4], chunks: [4], dtype: '<f2' },
    { path: 'group/text', values: TEXT, shape: [TEXT.length], chunks: [3], dtype: '|O' },
    { path: 'group/word', values: ['one string'], shape: [], chunks: [], dtype: '|O' },
    { path: 'group/records', values: record, shape: [3], chunks: [2], dtype: RECORD_TYPE },
  ];
}

/** Write the corpus through a store writer, as the element writers write values in hand. */
async function writeCorpus(store) {
  store.group('', { title: 'arrays' });
  store.group('group', { kind: 'nested' });
  for (const { path: at, values, shape, chunks, dtype, options = {} } of corpus()) {
    const array = store.array(at, { shape, chunks, dtype, attrs: { at }, ...v2Codecs(dtype, options) });
    // Values' bytes, or text as it is.
    const bytes = ArrayBuffer.isView(values) ? new Uint8Array(values.buffer, values.byteOffset, values.byteLength) : values;
    if (shape.length === 0) await array.writeChunk([], bytes);
    else if (shape[0] === 0) continue;
    else if (chunks.slice(1).every((extent, axis) => extent === shape[axis + 1])) {
      await array.appendRows(bytes);
      await array.end();
    } else {
      for (let band = 0; band * chunks[0] < shape[0]; band++) {
        const first = band * chunks[0];
        const last = Math.min(shape[0], first + chunks[0]);
        await array.writeColumnBlock(band, 0, values.subarray(first * shape[1], last * shape[1]), shape[1]);
      }
    }
  }
  return store.finish();
}

/** Every array of the corpus read back by the app's reader equals what was written. */
async function assertCorpusReads(root) {
  const read = at => root.get(at).read();
  for (const { path: at, values, dtype } of corpus()) {
    const node = root.get(at);
    assert.deepEqual(node.attrs, { at, [EVERY_CHUNK_STORED]: true }, `${at}: its attributes`);
    if (Array.isArray(dtype)) continue;
    if (dtype === '<f2') {
      // Read as float32 values (`dtypes.js` `float16Values`).
      assert.deepEqual([...await read(at)].map(value => (Number.isNaN(value) ? 'NaN' : value)), [1, -2, 'NaN', 2 ** -24]);
      continue;
    }
    if (dtype === '|O') {
      assert.deepEqual(await read(at), values.length === 1 && node.shape.length === 0 ? values[0] : values, at);
      continue;
    }
    const got = await read(at);
    if (node.shape.length === 0) assert.equal(got, values[0], at);
    else assert.deepEqual([...got], [...values], at);
  }
  assert.deepEqual(await root.get('group/records').readField('names'), ['ab', 'ünï', 'xyzzy']);
  assert.deepEqual([...await root.get('group/records').readField('scores')], [0.5, 1.5, 2.5]);
  assert.deepEqual(root.attrs, { title: 'arrays' });
  assert.deepEqual(root.get('group').attrs, { kind: 'nested' });
}

test('a Zarr v3 store of every kind of array reads back value for value, consolidated and listed, its documents the specification\'s', async () => {
  for (const consolidated of [true, false]) {
    const sink = keySink();
    const finished = await writeCorpus(new ZarrStoreWriter(sink, { format: 3, consolidated }));
    const documents = finished.documents;
    const doc = at => documents[`${at}/zarr.json`];

    // Codecs by the specification's table: blosc where Zarr v2 shuffles, gzip elsewhere, vlen-utf8 for text.
    assert.deepEqual(doc('floats').codecs, [
      { name: 'bytes', configuration: { endian: 'little' } },
      { name: 'blosc', configuration: { typesize: 4, cname: 'zlib', clevel: 6, shuffle: 'shuffle', blocksize: 0 } },
    ]);
    assert.deepEqual(doc('rows').codecs, [{ name: 'bytes', configuration: { endian: 'little' } }, { name: 'gzip', configuration: { level: 6 } }], 'unshuffled when asked');
    assert.deepEqual(doc('flags').codecs, [{ name: 'bytes' }, { name: 'gzip', configuration: { level: 6 } }], 'one-byte values have no byte order and are not shuffled');
    assert.deepEqual(doc('group/text').codecs, [{ name: 'vlen-utf8', configuration: {} }, { name: 'gzip', configuration: { level: 6 } }]);
    assert.deepEqual(doc('group/records').codecs[1], { name: 'gzip', configuration: { level: 6 } }, 'records are never shuffled');
    // Every gzip chunk starts with the header cellucid-python and cellucid-r write: no time, operating system 255.
    const gzipped = [...sink.entries].filter(([key]) => /^(rows|flags|group\/text|group\/records)\/c\//.test(key));
    assert.ok(gzipped.length >= 4);
    for (const [key, bytes] of gzipped) assert.deepEqual([...bytes.subarray(0, 10)], GZIP_HEADER, key);
    assert.deepEqual(doc('group/records').data_type, { name: 'structured', configuration: { fields: [['names', { name: 'fixed_length_utf32', configuration: { length_bytes: 20 } }], ['scores', 'float32']] } });
    assert.equal(doc('group/records').fill_value, 'A'.repeat(32), 'a record is filled with its 24 zero bytes');
    assert.deepEqual(['halves', 'big', 'unsigned', 'shorts', 'codes', 'group/text', 'flags'].map(at => doc(at).data_type),
      ['float16', 'int64', 'uint64', 'uint16', 'int8', 'string', 'bool']);
    assert.deepEqual([doc('group/text').fill_value, doc('flags').fill_value, doc('floats').fill_value], ['', false, 0]);
    assert.deepEqual(doc('block').chunk_key_encoding, { name: 'default', configuration: { separator: '/' } });
    assert.deepEqual(documents['group/zarr.json'], { attributes: { kind: 'nested' }, zarr_format: 3, node_type: 'group' });

    // Chunks first, under c/…, then the documents; the root's zarr.json last when consolidated.
    const firstDocument = sink.order.findIndex(key => key.endsWith('zarr.json'));
    assert.ok(sink.order.slice(firstDocument).every(key => key.endsWith('zarr.json')), 'every document follows every chunk');
    assert.deepEqual(sink.order.filter(key => key.startsWith('block/c/')), ['0/0', '0/1', '0/2', '1/0', '1/1', '1/2', '2/0', '2/1', '2/2'].map(key => `block/c/${key}`));
    assert.ok(sink.entries.has('scalar/c') && sink.entries.has('group/word/c'), 'a scalar\'s chunk is c');
    assert.ok(![...sink.entries.keys()].some(key => key.startsWith('empty/c')), 'an empty array has no chunk');
    const root = JSON.parse(new TextDecoder().decode(sink.entries.get('zarr.json')));
    if (consolidated) {
      assert.equal(sink.order.at(-1), 'zarr.json');
      assert.equal(sink.order.filter(key => key === 'zarr.json').length, 1, 'the root is written once, holding the consolidated metadata');
      assert.deepEqual(finished.consolidated, root);
      assert.deepEqual(Object.keys(root), ['attributes', 'zarr_format', 'consolidated_metadata', 'node_type']);
      const inline = root.consolidated_metadata;
      assert.equal(inline.kind, 'inline');
      assert.equal(inline.must_understand, false);
      const keys = Object.keys(inline.metadata);
      assert.deepEqual(keys, [...keys].sort(), 'in path order');
      assert.deepEqual(keys.length, Object.keys(documents).length - 1, 'every node but the root');
      assert.deepEqual(inline.metadata.group, { attributes: { kind: 'nested' }, zarr_format: 3, consolidated_metadata: { kind: 'inline', must_understand: false, metadata: {} }, node_type: 'group' });
      assert.deepEqual(inline.metadata.floats, doc('floats'));
    } else {
      assert.equal(finished.consolidated, null);
      assert.deepEqual(root, { attributes: { title: 'arrays' }, zarr_format: 3, node_type: 'group' });
    }
    // The app's reader: from the consolidated metadata, or by listing every document.
    await assertCorpusReads(await openZarr(memoryStore(sink.entries)));
    if (consolidated) continue;
    // A bytes codec that names no byte order, as zarr-python 3.1 writes a record array's: the records are read
    // little-endian, as zarr-python reads them; numbers of more than one byte with none are refused, as there.
    const unordered = at => {
      const entries = new Map(sink.entries);
      const document = { ...doc(at), codecs: [{ name: 'bytes' }, ...doc(at).codecs.slice(1)] };
      entries.set(`${at}/zarr.json`, new TextEncoder().encode(JSON.stringify(document)));
      return memoryStore(entries);
    };
    const records = (await openZarr(unordered('group/records'))).get('group/records');
    assert.deepEqual([await records.readField('names'), [...await records.readField('scores')]], [['ab', 'ünï', 'xyzzy'], [0.5, 1.5, 2.5]]);
    await assert.rejects(openZarr(unordered('floats')), { code: 'zarr-bytes-endian-missing' });
  }
});

test('Zarr v3 writes what it can name and refuses the rest: NaN fills by name, no record field holding an array', async () => {
  assert.equal(v3FillValue(NaN, '<f4'), 'NaN');
  assert.equal(v3FillValue(-Infinity, '<f8'), '-Infinity');
  assert.equal(v3FillValue(2n ** 63n, '<u8'), 2n ** 63n);
  assert.equal(v3FillValue(null, [['a', '<u2']]), 'AAA=', 'two zero bytes');
  assert.deepEqual(v3DataType('<U3'), { name: 'fixed_length_utf32', configuration: { length_bytes: 12 } });
  assert.throws(() => v3DataType([['pair', '<i2', [2]]]), { code: 'zarr3-record-field' });
  assert.throws(() => v3DataType('>f4'), { code: 'zarr3-dtype' });
  assert.throws(() => new ZarrStoreWriter(keySink(), { format: 4 }), { code: 'zarr-write-format' });
});

test('every array says its writer stored every chunk: a store short of one is not finished, and one it lost later is refused, never read as its fill value', async () => {
  for (const format of [2, 3]) {
    const written = async chunks => {
      const sink = keySink();
      const store = new ZarrStoreWriter(sink, { format });
      store.group('');
      const array = store.array('values', { shape: [6], chunks: [2], dtype: '<f4', fill: NaN, attrs: { kept: 1 }, ...v2Codecs('<f4') });
      for (const at of chunks) await array.writeChunk([at], new Uint8Array(Float32Array.of(at, at + 0.5).buffer));
      await store.finish();
      return sink.entries;
    };
    // Nothing that would say the array is whole is written before that is known.
    await assert.rejects(written([0, 2]), { code: 'zarr-write-every-chunk', message: /^values: .*1 chunk never was/ });
    await assert.rejects(written([0, 1, 2, 2]), { code: 'zarr-write-every-chunk', message: /1 chunk too many/ });
    const entries = await written([0, 1, 2]);
    const lost = format === 2 ? 'values/1' : 'values/c/1';
    assert.ok(entries.delete(lost));
    const attributes = (await openZarr(memoryStore(entries))).get('values').attrs;
    assert.deepEqual(attributes, { kept: 1, [EVERY_CHUNK_STORED]: true });
    await assert.rejects((await openZarr(memoryStore(entries))).get('values').read(), { code: 'zarr-chunk-missing', key: lost });
    // The same array as another program writes it says nothing of the kind: Zarr's own rule, the fill value.
    for (const [key, bytes] of entries) {
      if (/\.zattrs$|zarr\.json$|\.zmetadata$/.test(key)) entries.set(key, new TextEncoder().encode(new TextDecoder().decode(bytes).replaceAll(`"${EVERY_CHUNK_STORED}": true`, '"another": true')));
    }
    const values = await (await openZarr(memoryStore(entries))).get('values').read();
    assert.deepEqual([...values].map(value => (Number.isNaN(value) ? 'NaN' : value)), [0, 0.5, 'NaN', 'NaN', 2, 2.5]);
  }
});

test('a Blosc frame is c-blosc 1\'s, block for block, and the app\'s decoder reads every one back', async () => {
  // Block sizes and splits as numcodecs 0.16.3 (c-blosc 1.21.7) writes them for cname zlib, clevel 6, byte shuffle.
  const header = frame => {
    const view = new DataView(frame.buffer, frame.byteOffset, 16);
    return { version: [frame[0], frame[1]], flags: frame[2], typesize: frame[3], bytes: view.getUint32(4, true), block: view.getUint32(8, true), total: view.getUint32(12, true) };
  };
  const smooth = (count, Type) => Type.from({ length: count }, (_, i) => Math.round(Math.sin(i / 300) * 1000));
  for (const [values, block, split] of [
    [smooth(1000, Float32Array), 4000, true],
    [smooth(8192, Float32Array), 32768, true],
    [smooth(65536, Float32Array), 262144, true],
    [smooth(262144, Float32Array), 1048576, true],
    [smooth(300000, Float32Array), 1048576, true],
    [smooth(65536, Float64Array), 524288, true],
    [smooth(262144, Float64Array), 1048576, true],
    [smooth(65536, Int16Array), 131072, true],
    [BigInt64Array.from(smooth(300000, Float64Array), BigInt), 1048576, true],
    [smooth(100, Float32Array), 400, false],
  ]) {
    const bytes = new Uint8Array(values.buffer);
    const frame = bloscFrame(bytes, values.BYTES_PER_ELEMENT, 6);
    const head = header(frame);
    assert.equal(head.block, block, `${values.length} × ${values.BYTES_PER_ELEMENT} bytes: the block`);
    assert.equal((head.flags & 0x10) === 0, split, `${values.length} × ${values.BYTES_PER_ELEMENT} bytes: split`);
    assert.equal(head.flags & 0xe1, 0x61, 'zlib, byte shuffle');
    assert.deepEqual([head.version, head.typesize, head.bytes, head.total], [[2, 1], values.BYTES_PER_ELEMENT, bytes.length, frame.length]);
    assert.deepEqual(await bloscDecode(frame, bytes.length), bytes);
  }
  // The block by level, as numcodecs writes it: level 0 copies the buffer, in blocks of 16 KiB.
  for (const [values, level, block, flags] of [
    [smooth(300000, Float32Array), 0, 16384, 0x63],
    [smooth(20000, Float64Array), 0, 16384, 0x63],
    [smooth(300000, Float32Array), 1, 131072, 0x61],
    [smooth(300000, Int8Array), 1, 65536, 0x61],
    [smooth(10000, Float64Array), 1, 80000, 0x61],
    [smooth(300000, Float32Array), 3, 524288, 0x61],
    [smooth(300000, Int8Array), 3, 131072, 0x61],
    [smooth(300000, Float32Array), 9, 1048576, 0x61],
    [smooth(300000, Int8Array), 9, 262144, 0x61],
  ]) {
    const bytes = new Uint8Array(values.buffer);
    const frame = bloscFrame(bytes, values.BYTES_PER_ELEMENT, level);
    assert.deepEqual([header(frame).block, header(frame).flags], [block, flags], `${values.length} × ${values.BYTES_PER_ELEMENT} bytes at level ${level}`);
    assert.deepEqual(await bloscDecode(frame, bytes.length), bytes);
  }
  assert.throws(() => bloscFrame(new Uint8Array(8), 4, 10), { code: 'zarr-write-blosc-level' });
  assert.throws(() => bloscFrame(new Uint8Array(512), 256, 6), { code: 'zarr-write-blosc-typesize' });
  // Values zlib cannot shrink: each stream stored as it is, or the buffer copied whole when the streams outgrow it.
  let seed = 7;
  const noise = Uint8Array.from({ length: 1 << 20 }, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24);
  for (const [length, typesize] of [[64, 4], [400, 4], [4096, 8], [noise.length, 4], [noise.length - 12, 2]]) {
    const bytes = noise.subarray(0, length);
    const frame = bloscFrame(bytes, typesize, 6);
    assert.ok(frame.length <= length + 16, `${length} bytes: never more than the buffer and its header`);
    assert.deepEqual(await bloscDecode(frame, length), bytes, `${length} bytes of noise in values of ${typesize}`);
  }
  assert.equal(header(bloscFrame(noise.subarray(0, 64), 4, 6)).flags & 0x02, 0x02, 'under 128 bytes, copied whole');
  assert.deepEqual(encodeChunk(noise.subarray(0, 4096), { filters: null, compressor: { id: 'blosc', cname: 'zlib', clevel: 6, shuffle: 1, typesize: 8, blocksize: 0 } }),
    bloscFrame(noise.subarray(0, 4096), 8, 6));
  // A gzip chunk's header is the same at every level (fflate's would name the level), and inflates to the values.
  for (const level of [1, 6, 9]) {
    const member = encodeChunk(noise.subarray(0, 4096), { filters: null, compressor: { id: 'gzip', level } });
    assert.deepEqual([...member.subarray(0, 10)], GZIP_HEADER, `level ${level}`);
    assert.deepEqual(new Uint8Array(gunzipSync(member)), noise.subarray(0, 4096), `level ${level}`);
  }
  assert.throws(() => encodeChunk(noise.subarray(0, 8), { filters: null, compressor: { id: 'blosc', cname: 'lz4', clevel: 6, shuffle: 1, typesize: 4, blocksize: 0 } }), { code: 'zarr-write-blosc-frames' });
});

test('a store\'s bytes do not depend on how many chunks are encoded at once, nor where', async () => {
  for (const format of [2, 3]) {
    const one = keySink();
    await writeCorpus(new ZarrStoreWriter(one, { format }));
    const many = keySink();
    // An encoder elsewhere: each chunk a few turns later, out of the order they were asked in.
    let pending = 0;
    const elsewhere = async (values, codecs) => {
      for (let turn = 4 - (pending++ % 4); turn > 0; turn--) await Promise.resolve();
      return encodeChunk(values, codecs);
    };
    await writeCorpus(new ZarrStoreWriter(many, { format, inFlight: 5, encode: elsewhere }));
    assert.deepEqual(many.order, one.order, `Zarr v${format}: the keys in the same order`);
    for (const [key, bytes] of one.entries) assert.deepEqual(many.entries.get(key), bytes, `Zarr v${format}: ${key}`);
  }
});

test('a store written into a folder, in either format, reads back from the folder\'s files; a listed folder never shows a node before what it holds', async t => {
  for (const format of [2, 3]) {
    for (const consolidated of [true, false]) {
      const directory = path.join(scratchFolder(t), 'store.zarr');
      mkdirSync(directory);
      const folder = folderStoreWriter(folderHandle(directory));
      const order = [];
      const sink = { put: async (key, bytes) => { order.push(key); await folder.put(key, bytes); } };
      await writeCorpus(new ZarrStoreWriter(sink, { format, consolidated, documentOrder: 'innermost-first' }));

      // Every document after those of the nodes inside it, and a node's attributes before its declaring document.
      const documents = order.filter(key => /(^|\/)(\.z\w+|zarr\.json)$/.test(key) && !(consolidated && key === order.at(-1)));
      const nodeOf = key => key.split('/').slice(0, -1).join('/');
      const inside = (inner, outer) => inner !== outer && (outer === '' || inner.startsWith(`${outer}/`));
      documents.forEach((outer, last) => {
        for (const inner of documents.slice(last + 1)) {
          assert.ok(!inside(nodeOf(inner), nodeOf(outer)), `Zarr v${format}: ${inner} is written after ${outer}, a document of a node around it`);
        }
      });
      for (const node of ['', 'group', 'group/text', 'floats']) {
        const [declares] = STORE_FORMATS[format].declaring(node).filter(key => documents.includes(key));
        const own = documents.filter(key => nodeOf(key) === node);
        if (declares !== undefined) assert.equal(own.at(-1), declares, `Zarr v${format}: ${node || 'the root'} is declared by its last document`);
      }
      assert.equal(order.at(-1), consolidated ? (format === 2 ? '.zmetadata' : 'zarr.json') : (format === 2 ? '.zgroup' : 'zarr.json'));

      const files = filesOf(directory);
      assert.ok(!readdirSync(directory, { recursive: true }).some(name => String(name).endsWith('.crswap')), 'no swap file is left');
      assert.equal(files.has(format === 2 ? '.zmetadata' : 'zarr.json'), format === 3 || consolidated);
      const local = new Map([...files].map(([key, bytes]) => [key, new File([bytes], path.basename(key))]));
      await assertCorpusReads(await openZarr(directoryStore(local)));
    }
  }
});

test('the folder writer writes whole files: made folders, a failed write leaves the old bytes, a replacement moves over its file, removals', async t => {
  const directory = scratchFolder(t);
  const disk = diskOperations();
  const folder = folderStoreWriter(folderHandle(directory, disk));
  const text = value => new TextEncoder().encode(value);
  const read = key => readFileSync(path.join(directory, ...key.split('/')), 'utf8');

  const wide = text('..first..');
  await folder.put('a/b/c/0', wide.subarray(2, 7));
  await folder.put('a/b/.zattrs', text('{}'));
  assert.equal(read('a/b/c/0'), 'first');
  await folder.put('a/b/c/0', text('second, longer'));
  assert.equal(read('a/b/c/0'), 'second, longer', 'a file is replaced whole');

  disk.fail = (kind, name) => { if (kind === 'write' && name === '0') throw new Error('the disk is full'); };
  await assert.rejects(folder.put('a/b/c/0', text('third')), /the disk is full/);
  assert.equal(read('a/b/c/0'), 'second, longer', 'a failed write leaves the old bytes');
  assert.deepEqual(readdirSync(path.join(directory, 'a/b/c')), ['0'], 'and no swap file');
  disk.fail = null;

  await folder.put('.zmetadata', text('old'));
  await folder.replace('.zmetadata', text('new'));
  assert.equal(read('.zmetadata'), 'new');
  assert.ok(!readdirSync(directory).includes(`.zmetadata${REPLACING_SUFFIX}`), 'the replacement moved over its file');
  disk.fail = (kind, name) => { if (kind === 'write' && name.endsWith(REPLACING_SUFFIX)) throw new Error('cut off'); };
  await assert.rejects(folder.replace('.zmetadata', text('never')), /cut off/);
  assert.equal(read('.zmetadata'), 'new', 'a replacement cut off leaves the file');
  disk.fail = null;

  const file = await folder.file('a/b/c/0');
  assert.equal(await file.text(), 'second, longer');
  assert.equal(file.size, 14);
  assert.equal(await folder.file('a/b/c/9'), null);
  assert.equal(await folder.file('nowhere/at/all'), null);
  assert.equal(await folder.file('a/b'), null, 'a folder is not a file');

  assert.equal(await folder.remove('a/b'), true);
  assert.ok(!readdirSync(path.join(directory, 'a')).includes('b'), 'a folder goes with what it holds');
  assert.equal(await folder.remove('a/b'), false, 'what is not there is no error');
  await folder.put('a/b/c/1', text('again'));
  assert.equal(read('a/b/c/1'), 'again', 'a removed folder is made again');

  await assert.rejects(folder.put('a/../b', text('x')), { code: 'zarr-folder-key' });
  await assert.rejects(folder.put('a//b', text('x')), { code: 'zarr-folder-key' });
  assert.throws(() => folderStoreWriter(null), { code: 'zarr-folder-handle' });

  // A handle with no file move: a replacement says the browser cannot.
  const noMove = folderHandle(directory);
  const plain = { ...noMove, async getFileHandle(name, options) { const handle = await noMove.getFileHandle(name, options); return { ...handle, getFile: handle.getFile, createWritable: handle.createWritable, move: undefined }; } };
  await assert.rejects(folderStoreWriter(plain).replace('x.json', text('{}')), { code: 'zarr-folder-move-unavailable' });
});
