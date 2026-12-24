/**
 * Copies of datasets (`data/anndata/write/copy.js`) for contract tests:
 * written to memory, opened again with the app's own opener, and compared
 * with their source element by element.
 *
 * `compareCopy(source, copy)` walks the source as the reader presents it
 * and finds every array again in the copy as the reader presents that:
 * the same shape, the same attributes, the same values (typed arrays bit
 * for bit, text item for item). A cell-major expression matrix of the
 * source (`csr_matrix`), which a copy writes gene-major, is compared as its
 * entries (row, gene, value) in row order. What it returns says what was
 * compared, so a test can require that a matrix was.
 */
import assert from 'node:assert/strict';

import { openDatasetStore } from '../../assets/js/data/anndata/open.js';
import { writeAnnDataCopy } from '../../assets/js/data/anndata/write/copy.js';
import { createByteReader } from '../../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../../assets/js/formats/io/byte-source.js';
import { isArrayNode, isGroup } from '../../assets/js/formats/store.js';
import { EVERY_CHUNK_STORED } from '../../assets/js/formats/zarr/every-chunk.js';
import { parseJson } from '../../assets/js/formats/zarr/json.js';
import { openZipArchive } from '../../assets/js/formats/zip/index.js';
import { folderKey, portableElementName } from '../../assets/js/data/anndata/write/names.js';

const CACHE_BYTES = 64 * 1024 * 1024;

/** A sink holding every part in memory, and the archive as one array. */
export function memorySink() {
  const parts = [];
  let size = 0;
  return {
    async write(part) {
      const bytes = part instanceof Blob ? new Uint8Array(await part.arrayBuffer()) : part;
      assert.ok(bytes instanceof Uint8Array, 'an archive is written as bytes');
      parts.push(bytes);
      size += bytes.length;
    },
    bytes() {
      const out = new Uint8Array(size);
      let at = 0;
      for (const part of parts) {
        out.set(part, at);
        at += part.length;
      }
      return out;
    },
    get size() {
      return size;
    },
  };
}

/** Open a source as the app opens it: its presented store root. */
export async function openSource(source) {
  return openDatasetStore({ source }, { decodedChunkCacheBytes: CACHE_BYTES });
}

/** Copy the store at `root` into memory: the archive's bytes, each array saying that it holds every chunk, and what the copy said. */
export async function copyToMemory(root, options = {}) {
  const sink = memorySink();
  const result = await writeAnnDataCopy(root, sink, options);
  const bytes = sink.bytes();
  assert.equal(bytes.length, result.bytes, 'the archive is as long as the copy says');
  const archive = await openZipArchive(createByteReader(bytesByteSource(bytes, { name: 'copy.zarr.zip' })));
  const { metadata } = parseJson(new TextDecoder().decode(await archive.entry('.zmetadata').read()), '.zmetadata');
  for (const key of Object.keys(metadata).filter(name => name.endsWith('.zarray'))) {
    const at = key.slice(0, -'/.zarray'.length);
    assert.equal(metadata[`${at}/.zattrs`]?.[EVERY_CHUNK_STORED], true, `${at}: every chunk is stored`);
  }
  return { bytes, result };
}

/** Open copied bytes as a `.zarr.zip`. */
export async function openCopy(bytes, name = 'copy.zarr.zip') {
  return openSource({ file: new File([bytes], name) });
}

/** A typed array's bytes, to compare values bit for bit (NaN payloads included). */
function bitsOf(values) {
  return Buffer.from(values.buffer, values.byteOffset, values.byteLength);
}

function sameValues(actual, expected, label) {
  if (ArrayBuffer.isView(expected)) {
    assert.ok(ArrayBuffer.isView(actual), `${label}: numbers`);
    assert.equal(actual.constructor.name, expected.constructor.name, `${label}: the same type`);
    assert.equal(actual.length, expected.length, `${label}: the same length`);
    assert.ok(bitsOf(actual).equals(bitsOf(expected)), `${label}: the same values, bit for bit`);
    return;
  }
  if (Array.isArray(expected)) {
    assert.deepEqual(Array.from(actual, String), Array.from(expected, item => String(item ?? '')), `${label}: the same text`);
    return;
  }
  assert.deepEqual(typeof actual === 'bigint' ? actual : actual, expected, `${label}: the same value`);
}

/**
 * A node's attributes as JSON would carry them (BigInts as numbers), for
 * comparison; an HDF5 attribute of raw bytes (an object reference), and what
 * a server says of a matrix's first values, which a copy leaves out, are left
 * out here too, and so is what a copy adds of a matrix's first cells.
 */
function plainAttributes(node) {
  const attrs = { ...(node.attrs ?? {}) };
  delete attrs.cellucid_first_values;
  delete attrs.cellucid_cell_totals;
  for (const key of Object.keys(attrs)) if (node.attributeType?.(key)?.dtype?.kind === 'opaque') delete attrs[key];
  return JSON.parse(JSON.stringify(attrs, (_, value) => (typeof value === 'bigint' ? Number(value) : value)));
}

/** A sparse matrix group's entries as `[row, column, value]`, rows then columns ascending. */
async function sparseEntries(group) {
  const shape = group.attrs.shape.map(Number);
  const format = group.attrs['encoding-type'];
  // A column window (one feature type of a 10x matrix) is its real matrix's columns from `start`.
  const window = group.columnWindow ?? null;
  const real = window?.matrix ?? group;
  const [data, indices, indptr] = await Promise.all(['data', 'indices', 'indptr'].map(key => real.get(key).read()));
  const entries = [];
  const major = format === 'csr_matrix' ? shape[0] : shape[1];
  for (let line = 0; line < major; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) {
      const other = Number(indices[k]) - (window?.start ?? 0);
      if (other < 0 || (window !== null && other >= shape[1])) continue;
      entries.push(format === 'csr_matrix' ? [line, other, data[k]] : [other, line, data[k]]);
    }
  }
  entries.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { shape, entries, dataType: data.constructor.name };
}

/**
 * Compare a copy with its source, element by element.
 *
 * @param {Object} source - The source's presented root
 * @param {Object} copy - The copy's presented root
 * @param {{skip?: (path: string) => boolean}} [options] - Paths not compared
 * @returns {Promise<{arrays: number, transposed: string[]}>}
 */
export async function compareCopy(source, copy, { skip = () => false } = {}) {
  await source.load();
  await copy.load();
  const seen = { arrays: 0, transposed: [] };
  // A MuData's columns placed on its cells (`<modality>:<column>`) are the
  // reader's, presented alike in the source and the copy, never stored.
  const placed = name => (copy.modalities ?? []).some(modality => name.startsWith(`${modality.name}:`));
  const walk = async (from, to, path) => {
    for (const [key, as] of copiedNames(from, placed)) {
      const at = path === '' ? key : `${path}/${key}`;
      if (skip(at)) continue;
      const node = from.get(key);
      const other = to.get(as);
      assert.ok(other !== null, `${at} is in the copy`);
      if (isArrayNode(node)) {
        assert.ok(isArrayNode(other), `${at} is an array in the copy`);
        assert.deepEqual([...other.shape], [...node.shape], `${at}: the same shape`);
        // Whether a store says it holds every chunk is its writer's word, not the data's (`copyToMemory` holds a copy to it).
        const [attributes, expected] = [other, node].map(array => {
          const { [EVERY_CHUNK_STORED]: _, ...rest } = plainAttributes(array);
          return rest;
        });
        assert.deepEqual(attributes, expected, `${at}: the same attributes`);
        if (node.dtype.kind === 'compound' || node.dtype.kind === 'opaque') continue;
        sameValues(await other.read(), await node.read(), at);
        seen.arrays++;
        continue;
      }
      if (!isGroup(node)) continue;
      assert.ok(isGroup(other), `${at} is a group in the copy`);
      if (node.attrs['encoding-type'] === 'csr_matrix' && (other.attrs['encoding-type'] === 'csc_matrix' || node.columnWindow)) {
        const [expected, actual] = await Promise.all([sparseEntries(node), sparseEntries(other)]);
        assert.deepEqual(actual.shape, expected.shape, `${at}: the same shape`);
        assert.equal(actual.dataType, expected.dataType, `${at}: values of the same type`);
        assert.deepEqual(actual.entries, expected.entries, `${at}: the same entries`);
        seen.transposed.push(at);
        seen.arrays += 3;
        continue;
      }
      const attrs = plainAttributes(node);
      const copied = plainAttributes(other);
      // A MuData copy's reader places each modality's columns and mask in
      // obs (`<modality>:<column>`, `<modality>:measured`), where a source
      // presented by a layout of its own (10x) may not: only those may be added.
      if (Array.isArray(attrs['column-order'])) {
        // Each column under the name the copy gives it (`portableElementName`).
        const names = copiedNames(node, placed);
        attrs['column-order'] = attrs['column-order'].map(name => names.get(name) ?? name);
      }
      if (Array.isArray(copied['column-order']) && Array.isArray(attrs['column-order'])) {
        copied['column-order'] = copied['column-order'].filter(name => attrs['column-order'].includes(name) || !placed(name));
      }
      assert.deepEqual(copied, attrs, `${at}: the same attributes`);
      await walk(node, other, at);
    }
  };
  await walk(source, copy, '');
  return seen;
}

/**
 * A group's children and the names the copy writes them under, as
 * `copy.js` names them (`portableElementName`): a dataframe's columns in
 * their order after its index (a column named with `/`, which an HDF5 file
 * stores as a group of that prefix, by its whole name), then its other
 * children; any other group's children in turn.
 *
 * @returns {Map<string, string>}
 */
function copiedNames(group, placed) {
  const names = new Map();
  const portable = (name, taken) => (placed(name) ? name : portableElementName(name, taken));
  const order = Array.isArray(group.attrs?.['column-order']) ? group.attrs['column-order'].map(String) : null;
  if (order === null) {
    const taken = new Set();
    for (const key of group.keys()) names.set(key, portable(key, taken));
    return names;
  }
  const index = typeof group.attrs._index === 'string' ? group.attrs._index : '_index';
  const taken = new Set([folderKey(index)]);
  if (group.has(index)) names.set(index, index);
  for (const name of order) if (!names.has(name) && group.has(name)) names.set(name, portable(name, taken));
  for (const key of group.keys()) {
    if (names.has(key) || order.some(name => name.startsWith(`${key}/`))) continue;
    names.set(key, portable(key, taken));
  }
  return names;
}

export { isArrayNode, isGroup };
