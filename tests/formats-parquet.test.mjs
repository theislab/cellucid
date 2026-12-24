/**
 * Parquet files (`formats/parquet`) read value for value as the libraries
 * that wrote them read them back: pyarrow by every codec, encoding and
 * version of a page, fastparquet with dictionaries of its own
 * (`tests/fixtures/parquet/`, `scripts/formats-corpus/`); only the bytes of
 * the columns asked for; a file that is damaged or uses what is not read
 * refused by what is wrong with it. As a table of cells
 * (`data/anndata/transcode/parquet-table.js`) it joins to the same columns
 * as the text it was made from.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { readParquetTable } from '../assets/js/data/anndata/transcode/parquet-table.js';
import { joinTable, readTable } from '../assets/js/data/anndata/transcode/tables.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { ParquetFormatError, ParquetUnsupportedError } from '../assets/js/formats/parquet/errors.js';
import { openParquet } from '../assets/js/formats/parquet/index.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { StringIndex } from '../assets/js/utils/string-index.js';

const FOLDER = new URL('./fixtures/parquet/', import.meta.url);
const { fixtures } = JSON.parse(readFileSync(new URL('index.json', FOLDER), 'utf8'));

const archives = new Map();
/** The bytes of a corpus path (`writer/name`). */
async function bytesOf(path) {
  const [writer, name] = path.split('/');
  if (!archives.has(writer)) {
    const bytes = new Uint8Array(readFileSync(new URL(`${writer}.zip`, FOLDER)));
    archives.set(writer, await openZipArchive(createByteReader(bytesByteSource(bytes, { name: `${writer}.zip` }))));
  }
  return (await archives.get(writer).entry(name).read()).slice();
}
const expectedOf = async fixture => JSON.parse(new TextDecoder().decode(await bytesOf(fixture.expected)));
const readerOf = bytes => ({ size: bytes.length, read: async (start, length) => bytes.subarray(start, start + length) });

/** A column's values as the corpus writes them (`parquet_value`). */
function valuesOf(column) {
  const { missing } = column;
  if (column.kind === 'bytes') {
    const { bytes, ends } = column.entries;
    return Array.from(column.codes, entry => (entry < 0 ? null : bytes.subarray(entry === 0 ? 0 : ends[entry - 1], ends[entry])));
  }
  return Array.from(column.values, (value, row) => (missing?.[row] === 1 ? null : column.kind === 'booleans' ? value === 1 : value));
}

/** One value held to the corpus's: text as UTF-8, bytes as their numbers, a whole number past 2^53 as its digits. */
function assertValue(value, expected, where) {
  if (value instanceof Uint8Array) {
    const text = new TextDecoder().decode(value);
    if (text !== expected) assert.equal(String.fromCharCode(...value), expected, where);
    return;
  }
  if (typeof value === 'bigint') assert.equal(String(value), String(expected), where);
  else assert.equal(value, expected, where);
}

for (const fixture of fixtures) {
  test(`${fixture.path} is read as its writer reads it`, async () => {
    const expected = await expectedOf(fixture);
    const file = await openParquet(readerOf(await bytesOf(fixture.path)), { label: fixture.path });
    assert.equal(file.rows, expected.rows);
    assert.deepEqual(file.names, Object.keys(expected.columns));
    for (const [name, values] of Object.entries(expected.columns)) {
      if (fixture.refusal === 'codec') {
        await assert.rejects(file.readColumn(name), error => error instanceof ParquetUnsupportedError && error.feature === 'Parquet Brotli');
        continue;
      }
      const read = valuesOf(await file.readColumn(name));
      assert.equal(read.length, values.length);
      read.forEach((value, row) => assertValue(value, values[row], `${name}, row ${row}`));
    }
  });
}

test('the corpus has every codec, both versions of a page and every encoding', () => {
  const names = fixtures.map(({ path }) => path.replace(/^[^/]+\//, ''));
  for (const name of ['codec-none', 'codec-snappy', 'codec-gzip', 'codec-zstd', 'codec-lz4', 'pages-2', 'encodings-1', 'encodings-2', 'checksums', 'structure', 'no-rows']) {
    assert.ok(names.includes(`${name}.parquet`), name);
  }
});

test('a column of lists is not among those a row has a value of, and is refused by name', async () => {
  const file = await openParquet(readerOf(await bytesOf('pyarrow-27.0.0/structure.parquet')), { label: 'a.parquet' });
  assert.deepEqual(file.names, ['at.x', 'at.y']);
  await assert.rejects(file.readColumn('lists.list.element'), error => error instanceof ParquetUnsupportedError && error.feature === 'Parquet lists');
  await assert.rejects(file.readColumn('nothing'), { code: 'parquet-no-column' });
});

test('only the footer is read to open a file, and only the bytes of a column to read it', async () => {
  const bytes = await bytesOf('pyarrow-27.0.0/codec-none.parquet');
  const reads = [];
  const file = await openParquet({ size: bytes.length, read: async (start, length) => { reads.push([start, length]); return bytes.subarray(start, start + length); } }, { label: 'a.parquet' });
  assert.equal(reads.length, 1);
  await file.readColumn('place');
  assert.equal(reads.length, 3, 'a read a group of rows');
  // 200 numbers of 8 bytes, their pages' headers and dictionaries.
  assert.ok(reads.slice(1).reduce((sum, [, length]) => sum + length, 0) < 200 * 8 * 2);
});

test('a file cut short, one of another kind and one whose page changed are refused by what is wrong', async () => {
  const bytes = await bytesOf('pyarrow-27.0.0/checksums.parquet');
  const open = held => openParquet(readerOf(held), { label: 'a.parquet' });
  await assert.rejects(open(bytes.subarray(0, bytes.length - 100)), { code: 'parquet-signature' });
  await assert.rejects(open(new Uint8Array(4)), { code: 'parquet-signature' });
  const long = bytes.slice();
  long.set([255, 255, 255, 127], bytes.length - 8);
  await assert.rejects(open(long), { code: 'parquet-footer-length' });
  const encrypted = bytes.slice();
  encrypted.set(new TextEncoder().encode('PARE'), bytes.length - 4);
  await assert.rejects(open(encrypted), error => error instanceof ParquetUnsupportedError && error.feature === 'Parquet encryption');
  const changed = bytes.slice();
  changed[300] ^= 1;
  await assert.rejects(open(changed).then(file => file.readColumn('cell_id')), { code: 'parquet-page-checksum' });
});

test('a byte changed anywhere is read or refused as damage, never another failure', async () => {
  for (const name of ['codec-snappy', 'pages-2', 'encodings-2', 'codec-lz4']) {
    const bytes = await bytesOf(`pyarrow-27.0.0/${name}.parquet`);
    for (let at = 5; at < bytes.length; at += 97) {
      const changed = bytes.slice();
      changed[at] ^= 1 << (at % 8);
      try {
        const file = await openParquet(readerOf(changed), { label: 'a.parquet' });
        for (const column of file.names) await file.readColumn(column);
      } catch (error) {
        assert.ok(error instanceof ParquetFormatError || error instanceof ParquetUnsupportedError, `${name}, byte ${at}: ${error.stack}`);
      }
    }
  }
});

test('a table of cells joins to the columns its text joins to', async () => {
  const fixture = fixtures.find(({ path }) => path.endsWith('/codec-zstd.parquet'));
  const { columns, rows } = await expectedOf(fixture);
  // The matrix's own order: the table's reversed, with a cell the table does not have.
  const cells = StringIndex.of([...columns.cell_id].reverse().concat('another-1'));
  const names = ['cell_id', 'label', 'place', 'count', 'wide', 'total', 'flag'];
  const field = value => (value === null ? '' : String(value));
  const text = [names.join(','), ...Array.from({ length: rows }, (_, row) => names.map(name => field(columns[name][row])).join(','))].join('\n');
  const asText = name => name === 'count';
  const options = { cells, asText };
  const parquet = joinTable(await readParquetTable(readerOf(await bytesOf(fixture.path)), { ...options, label: 'cells.parquet' }), cells.size);
  const csv = joinTable(await readTable(readerOf(new TextEncoder().encode(text)), { ...options, header: true }), cells.size);
  assert.equal(parquet.matched, rows);
  const held = new Map(parquet.columns.map(({ name, column }) => [name, column]));
  assert.deepEqual(names.slice(1).map(name => held.get(name).kind), ['categorical', 'numbers', 'categorical', 'categorical', 'numbers', 'categorical']);
  for (const { name, column } of csv.columns) assert.deepEqual(held.get(name), column, name);
  // A name two cells have and one row holds: neither cell's, in both.
  const repeated = { cells: StringIndex.of([...columns.cell_id, columns.cell_id[0]]), asText };
  const fromParquet = await readParquetTable(readerOf(await bytesOf(fixture.path)), { ...repeated, label: 'cells.parquet' });
  const fromText = await readTable(readerOf(new TextEncoder().encode(text)), { ...repeated, header: true });
  assert.deepEqual([fromParquet.unplaced, [...fromParquet.rowOf]], [{ uneven: 1, unordered: 0 }, [-1, ...Array.from({ length: rows - 1 }, (_, row) => row + 1)]]);
  assert.deepEqual([fromText.unplaced, [...fromText.rowOf]], [fromParquet.unplaced, [...fromParquet.rowOf]]);
});
