/**
 * The samples of a folder whose matrices are stored arrays -- 10x `.h5`,
 * `.h5ad` and Loom files, each presented as an AnnData by its format's view
 * (`views/`) -- as one dataset, joined and kept as the samples of a
 * MatrixMarket folder are (`matrix-market.js` `transcodeSamples`).
 *
 * Each sample's matrix is read once, in slabs of its stored entries
 * (`graph-lines.js` `sparseGraphLines`, a dense one by rows), so nothing of
 * it is held whole. Every matrix a file has is offered, its `X`, its layers
 * and its `raw`, with its first values; which of them are joined is one
 * decision for all the samples (`samples-values.js`).
 *
 * @module data/anndata/transcode/store-samples
 */

import { isGroup } from '../../../formats/store.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { columnDefect, readCategories, readCodes, readDataFrameIndex, readText, resolveCategoricalColumn } from '../dataframe.js';
import { ANNDATA_OPENING_PATHS, AnnDataFormatError, annDataOpeningPaths, child, frameRows, shapeOf, storedElement, textArrayOf, validateDataFrame } from '../elements.js';
import { sparseGraphLines } from '../graph-lines.js';
import { currentLayoutView, isOlderAnnDataLayout } from '../older-layouts.js';
import { readValueColumn } from '../reader/names.js';
import { sparseContract } from '../sparse.js';
import { readNumbers, readRowSlabs } from '../values.js';
import { areGeneIds } from './joined-samples.js';
import { transcodeSamples } from './matrix-market.js';
import { RObjectRefusal } from './refusals.js';
import { RAW } from './samples-values.js';

/** How many of a matrix's first stored values say what its values are. */
const FIRST_VALUES = 4096;
/** The gene ids of a var frame, as scanpy names the column of a 10x file. */
const GENE_IDS = 'gene_ids';
const FEATURE_TYPES = 'feature_types';

/**
 * One sample's file, opened.
 *
 * @typedef {Object} StoreSample
 * @property {string} name - What tells it from the others
 * @property {string} path
 * @property {Object} identity - Of its file (the byte reader's)
 * @property {Object} root - The AnnData store it is presented as
 * @property {import('../elements.js').AnnDataFormat} format
 */

/** Open one sample's store as far as its columns are known. */
export async function openedStore(root, options) {
  const store = isOlderAnnDataLayout(root) ? await currentLayoutView(root, options) : root;
  await store.load([...ANNDATA_OPENING_PATHS, ...(store.has('mod') ? annDataOpeningPaths('mod/*') : [])], options);
  return store;
}

/** The groups that hold a store's features, one after the other: its modalities', of the same cells, or its own. */
function featureGroupsOf({ root, path }) {
  if (!Array.isArray(root.modalities)) return [{ type: null, group: root }];
  if (root.modalities.some(({ obsmap }) => obsmap !== null)) {
    throw new RObjectRefusal(`${path} holds modalities of different cells, which cannot be read with other samples. Open it alone.`, { reason: 'samples-other-features' });
  }
  return root.modalities.map(({ name }) => ({ type: name, group: root.get(`mod/${name}`) }));
}

/** A column of a frame as a model's, or null where it cannot be read, which is noted. */
async function columnRead(frame, name, format, label, rows, notes, options) {
  const defect = columnDefect(frame, name, format, label, rows);
  try {
    if (defect !== null) throw new AnnDataFormatError('anndata-column-missing', defect);
    await frame.load([name], options);
    return await columnOf(frame, name, format, `${label}['${name}']`, rows, options);
  } catch (error) {
    if (!(error instanceof AnnDataFormatError)) throw error;
    notes.push(`${label} column ${name} was not read: ${error.message}`);
    return null;
  }
}

/** One column of a frame, whole, as a model's (`anndata-model.js`). */
async function columnOf(frame, name, format, label, rows, options) {
  const categorical = resolveCategoricalColumn(frame, name, format);
  if (categorical !== null) {
    const labels = await readCategories(categorical.categories, name, format, options);
    return {
      kind: 'categorical',
      codes: await readCodes(categorical.codes, labels.length, name, format, rows, options),
      categories: Array.from(labels, value => (typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value))),
      ordered: categorical.ordered,
    };
  }
  const node = frame.get(name);
  if (textArrayOf(node) !== null) return { kind: 'strings', values: await readText(node, label, options) };
  return readValueColumn(frame, name, format, label, rows, options);
}

/** A frame's text column as strings, '' where it holds none; null when the frame has no such column of text. */
async function textOf(frame, name, format, options) {
  const column = frame.has(name) ? await columnRead(frame, name, format, 'var', frameRows(frame), [], options) : null;
  if (column === null) return null;
  const { kind, codes, categories, values } = column;
  if (kind === 'categorical') return Array.from(codes, code => (code < 0 ? '' : categories[code]));
  return kind === 'strings' ? values.map(value => value ?? '') : null;
}

/** The ids of a frame's genes: its column of them, else the names that are ids, else the first column that holds ids; null for none. */
async function idsOf(frame, names, format, options) {
  const ids = await textOf(frame, GENE_IDS, format, options);
  if (ids?.every(id => id !== '')) return ids;
  if (areGeneIds(names)) return names;
  const { columnOrder, indexKey } = validateDataFrame(frame, format, 'var');
  for (const column of columnOrder) {
    const held = column === indexKey ? null : await textOf(frame, column, format, options);
    if (held !== null && areGeneIds(held)) return held;
  }
  return null;
}

/** What one or several var frames say of their genes, one frame after the other. @returns {Promise<import('./joined-samples.js').SampleFeatures>} */
async function featuresOf(frames, format, options) {
  const read = [];
  for (const { type, frame } of frames) {
    const { indexKey } = validateDataFrame(frame, format, 'var');
    const { values: names } = await readDataFrameIndex(frame.get(indexKey), format, 'Gene names', null, true, options);
    const ids = await idsOf(frame, names, format, options);
    const types = await textOf(frame, FEATURE_TYPES, format, options);
    read.push({ names, ids, types: type === null ? types : names.map(() => type) });
  }
  const names = read.flatMap(({ names: own }) => own);
  const named = read.some(({ ids }) => ids === null);
  return {
    names,
    ids: named ? names : read.flatMap(({ ids }) => ids),
    types: read.every(({ types }) => types !== null) ? read.flatMap(({ types }) => types) : null,
    columns: [],
    named,
  };
}

/** The matrix at `at` of a store, as `transcodeSamples` places it: its size, and what its first values are. */
async function matrixAt(sample, at, name, options) {
  const { root, format, path } = sample;
  const nodes = at === 'X' && root.everyFeature !== undefined ? [root.everyFeature] : piecesAt(sample, at).map(({ node }) => node);
  let matrixBytes = 0;
  let entries = 0;
  let exact = true;
  const values = [];
  const cells = [];
  for (const node of nodes) {
    if (node === null) throw new RObjectRefusal(`${path} holds no ${at}, which the other samples have.`, { reason: 'no-matrix' });
    if (!isGroup(node)) {
      const [rows, columns] = shapeOf(node, at, 2);
      matrixBytes += await node.storedBytes(undefined, options);
      // Its zeros are not kept: how many values are, only reading it tells.
      entries += rows * columns;
      exact = false;
      const first = Math.min(rows, Math.max(1, Math.ceil(FIRST_VALUES / columns)));
      for await (const { rowStart, values: block } of readRowSlabs(node, 0, first, options)) {
        for (let i = 0; i < block.length; i++) {
          if (Number(block[i]) === 0) continue;
          values.push(Number(block[i]));
          cells.push(rowStart + Math.floor(i / columns));
        }
      }
      continue;
    }
    const { dataArray, dataLength, indicesArray, indptrArray, format: layout } = sparseContract(node, format, `${path} ${at}`);
    entries += dataLength;
    matrixBytes += await dataArray.storedBytes([[0, dataLength]], options) + await indicesArray.storedBytes([[0, dataLength]], options);
    const take = Math.min(dataLength, FIRST_VALUES);
    const [head, pointers] = await Promise.all([
      readNumbers(dataArray, 0, take, `${path} ${at}`, options),
      readNumbers(indptrArray, 0, indptrArray.shape[0], `${path} ${at} indptr`, options),
    ]);
    let line = 0;
    head.forEach((value, i) => {
      while (pointers[line + 1] <= i) line++;
      values.push(value);
      // Stored by gene, which cell each of the first values is of is not read: each stands alone.
      cells.push(layout === 'csr' ? line : i);
    });
  }
  return { name, matrix: path, at, matrixBytes, entries, ...(exact ? {} : { exact: false }), values, cellAt: k => cells[k] };
}

/** The matrices at `at`, one after the other: a store's own, or each modality's, whose features follow the one before. */
function piecesAt(sample, at) {
  let from = 0;
  return featureGroupsOf(sample).map(({ group }) => {
    const owner = at.startsWith('raw/') ? child(group, 'raw') : group;
    const piece = { node: at.startsWith('layers/') ? child(child(group, 'layers'), at.slice('layers/'.length)) : storedElement(owner, 'X'), from };
    from += frameRows(child(owner, 'var')) ?? 0;
    return piece;
  });
}

/**
 * A sample to be read (`matrix-market.js` `SampleSource`), with every matrix it has.
 *
 * @param {StoreSample} sample
 * @param {{signal?: AbortSignal|null}} options
 * @returns {import('./matrix-market.js').SampleSource}
 */
export function storeSampleSource(sample, { signal = null }) {
  const { name, path, root, format } = sample;
  return {
    name,
    path,
    async lists(notes, { activity = null } = {}) {
      const options = { signal, activity };
      const obs = root.get('obs');
      const { columnOrder, indexKey } = validateDataFrame(obs, format, `${path} obs`);
      const { values: cells } = await readDataFrameIndex(obs.get(indexKey), format, `${path} cell names`, null, true, options);
      const features = await featuresOf(featureGroupsOf(sample).map(({ type, group }) => ({ type, frame: group.get('var') })), format, options);
      const matrices = [await matrixAt(sample, 'X', '', options)];
      if (!Array.isArray(root.modalities)) {
        const layers = child(root, 'layers')?.keys() ?? [];
        /** One that is damaged is said, and the rest is read. */
        const beside = async (words, read) => {
          try {
            matrices.push(await read());
          } catch (error) {
            if (!(error instanceof AnnDataFormatError)) throw error;
            notes.push(`${words} of ${name} was not read: ${error.message}`);
          }
        };
        for (const layer of layers) await beside(`The layer ${layer}`, () => matrixAt(sample, `layers/${layer}`, layer, options));
        const raw = child(root, 'raw');
        if (isGroup(raw) && storedElement(raw, 'X') !== null && !layers.includes(RAW)) {
          await beside('raw', async () => {
            const own = await featuresOf([{ type: null, frame: raw.get('var') }], format, options);
            const { ids } = own.named === features.named ? own : { ids: own.names };
            const same = ids.length === features.ids.length && ids.every((id, i) => id === features.ids[i]);
            return { ...await matrixAt(sample, 'raw/X', RAW, options), ...(same ? {} : { features: own }) };
          });
        }
      }
      return { cells, features, matrices, columnNames: columnOrder.filter(column => column !== indexKey), embeddingNames: [...(child(root, 'obsm')?.keys() ?? [])] };
    },
    async tables(cells, notes, { activity }) {
      const obs = root.get('obs');
      const { columnOrder, indexKey } = validateDataFrame(obs, format, `${path} obs`);
      const columns = [];
      for (const column of columnOrder) {
        if (column === indexKey) continue;
        const read = await columnRead(obs, column, format, `${path} obs`, cells.length, notes, { signal, activity });
        if (read !== null) columns.push({ name: column, column: read });
      }
      return { columns, obsm: (child(root, 'obsm')?.keys() ?? []).map(key => ({ name: key })) };
    },
  };
}

/** The entries of a part of a stored matrix, slab after slab. @returns {import('./matrix-market.js').EntriesOfPart} */
const entriesOfStores = samples => async ({ matrix, at }, { signal, activity, onEntries }) => {
  const sample = samples.find(({ path }) => path === matrix);
  const { root, format } = sample;
  const pieces = at === 'X' && root.everyFeature !== undefined ? [{ node: root.everyFeature, from: 0 }] : piecesAt(sample, at);
  const readOptions = { signal, activity };
  const said = { announced: true };
  let cells = allocateTypedArray(Int32Array, 0, 'Matrix entries');
  let features = cells;
  let values = allocateTypedArray(Float32Array, 0, 'Matrix entries');
  const room = count => {
    if (cells.length >= count) return;
    cells = allocateTypedArray(Int32Array, count, 'Matrix entries');
    features = allocateTypedArray(Int32Array, count, 'Matrix entries');
    values = allocateTypedArray(Float32Array, count, 'Matrix entries');
  };
  for (const { node, from } of pieces) {
    if (!isGroup(node)) {
      const width = node.shape[1];
      for await (const { rowStart, values: block } of readRowSlabs(node, 0, node.shape[0], { ...readOptions, ...said })) {
        throwIfAborted(signal);
        room(block.length);
        let count = 0;
        for (let i = 0; i < block.length; i++) {
          const value = Number(block[i]);
          if (value === 0) continue;
          cells[count] = rowStart + Math.floor(i / width);
          features[count] = from + (i % width);
          values[count++] = value;
        }
        onEntries(cells, features, values, count);
      }
      continue;
    }
    const lines = await sparseGraphLines(node, format, `${matrix} ${at}`, readOptions, said);
    for await (const { start, end, pointers, indices, data } of lines.slabs) {
      throwIfAborted(signal);
      const count = data.length;
      room(count);
      const [major, minor] = lines.format === 'csr' ? [cells, features] : [features, cells];
      const [ofMajor, ofMinor] = lines.format === 'csr' ? [0, from] : [from, 0];
      for (let line = start; line < end; line++) major.fill(line + ofMajor, pointers[line - start], pointers[line - start + 1]);
      if (ofMinor === 0) minor.set(indices);
      else for (let k = 0; k < count; k++) minor[k] = indices[k] + ofMinor;
      values.set(data);
      onEntries(cells, features, values, count);
    }
  }
};

/**
 * Transcode the samples of a folder, each a stored matrix, into one dataset.
 *
 * @param {ReadonlyArray<StoreSample>} samples - Two or more, opened (`openedStore`)
 * @param {{name: string, kind: string, format: string, link: Object|null, notes?: string[],
 *   sheets?: ReadonlyArray<import('./sample-sheet.js').SampleSheet>, read?: import('./matrix-market.js').SampleSource[]|null}} dataset - `kind`: what one of them is;
 *   `notes`: what of the samples' own folders is not in the dataset; `sheets`: what is known of each of them (`sample-sheet.js`);
 *   `read`: what was read of them before they were chosen (`samples-look.js`), null for nothing
 * @param {Object} context - The transcoder context
 */
export async function transcodeStoreSamples(samples, { name, kind, format, link, notes = [], sheets = [], read = null }, context) {
  const own = context.createActivity?.({ kind: 'transcode', label: `the cells and genes of ${name}` }) ?? null;
  const activity = own ?? context.activity ?? null;
  try {
    const opened = await transcodeSamples({
      samples: read ?? samples.map(sample => storeSampleSource(sample, context)),
      sheets,
      notes,
      name,
      kind,
      identity: { kind: 'store-samples', format, samples: samples.map(sample => sample.name), files: samples.map(({ path, identity }) => ({ path, ...identity })) },
      url: null,
      // What the map reads of each file is a small part of it: the matrix is read after the map, whatever its size.
      mapBytes: 0,
      link,
      layerNames: [...new Set(samples.flatMap(({ root }) => child(root, 'layers')?.keys() ?? [])), RAW],
      entriesOf: entriesOfStores(samples),
      activity,
    }, context);
    own?.finish();
    return opened;
  } catch (error) {
    own?.finish(error);
    throw error;
  }
}
