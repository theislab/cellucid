/**
 * Folders and saves for the tests of writing into a Zarr folder in place
 * (`data/anndata/write/in-place.js`): AnnData Zarr folders extracted from the
 * corpora (anndata 0.12's Zarr v2 and v3, consolidated or not, a frame with no
 * columns, a Cellucid-ready store, a MuData), opened as the app opens a
 * folder, and the elements a save adds presented beside the folder's own as
 * the reader presents mounted computed elements (`views/mounted.js`
 * `mountedRoot`); and, for `anndata-in-place-contract.test.mjs` and the
 * crashes of `anndata-in-place-crashes.mjs`, the folders a save is made into
 * (`FOLDERS`), a save planned and made as the page plans one, and what a
 * folder holds, read whole.
 */
import assert from 'node:assert/strict';
import path from 'node:path';

import { openZipArchive } from '../../assets/js/formats/zip/index.js';
import { createByteReader } from '../../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../../assets/js/formats/io/byte-source.js';
import { memoryStore, openZarr } from '../../assets/js/formats/zarr/index.js';
import { ZarrStoreWriter } from '../../assets/js/formats/zarr/writer.js';
import { ReadyElementWriter } from '../../assets/js/data/anndata/write/ready-writer.js';
import { openDatasetStore } from '../../assets/js/data/anndata/open.js';
import { mountedRoot } from '../../assets/js/data/anndata/views/mounted.js';
import { groupWith } from '../../assets/js/data/anndata/views/view-nodes.js';
import { storeRootPrefix } from '../../assets/js/formats/zarr/stores/common.js';
import { folderFilesAfter } from '../../assets/js/formats/zarr/stores/directory.js';
import { isArrayNode, isGroup } from '../../assets/js/formats/store.js';
import { frameRows } from '../../assets/js/data/anndata/elements.js';
import { elementPath } from '../../assets/js/data/anndata/element-slots.js';
import { IN_PLACE_RECORD, inPlaceEntries, writeInPlace } from '../../assets/js/data/anndata/write/in-place.js';
import { IN_PLACE_ATTRIBUTE } from '../../assets/js/data/anndata/write/copy.js';
import { diskOperations, folderFiles, folderHandle } from './folder-handle.mjs';
import { mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from './volume.mjs';
import { copyToMemory } from './anndata-copy.mjs';

const FIXTURES = new URL('../fixtures/', import.meta.url);

/** The entries of a ZIP archive's bytes, each read. */
async function zipEntries(bytes, name) {
  const archive = await openZipArchive(createByteReader(bytesByteSource(bytes, { name })));
  return Promise.all(archive.entries.filter(entry => !entry.path.endsWith('/')).map(async entry => [entry.path, await entry.read()]));
}

/**
 * Extract the store archive `inner` of the corpus archive `corpus` (or a
 * store archive of the fixtures itself, `corpus` null) into `directory`.
 */
export async function extractStore(directory, corpus, inner) {
  let bytes;
  if (corpus === null) bytes = new Uint8Array(readFileSync(new URL(inner, FIXTURES)));
  else {
    const outer = await zipEntries(new Uint8Array(readFileSync(new URL(corpus, FIXTURES))), corpus);
    bytes = outer.find(([entry]) => entry === inner || entry.endsWith(`/${inner}`))?.[1];
    if (bytes === undefined) throw new Error(`${corpus} holds no ${inner}`);
  }
  rmSync(directory, { recursive: true, force: true });
  const entries = await zipEntries(bytes, inner);
  // An archive of the store's folder (`ready.zarr/…`): the folder's own files.
  const prefix = storeRootPrefix(entries.map(([entry]) => entry)) ?? '';
  for (const [entry, data] of entries) {
    const target = path.join(directory, ...entry.slice(prefix.length).split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  return directory;
}

/** Open a folder of this disk as the app opens a picked folder: its presented root, and its files as read. */
export async function openFolder(directory) {
  const files = folderFiles(directory);
  const opened = await openDatasetStore({ source: { files, rootName: path.basename(directory) } }, { decodedChunkCacheBytes: 64 * 1024 * 1024 });
  return { ...opened, files };
}

/**
 * A store in memory written through the Cellucid-ready element layer:
 * `build(writer)` declares its elements. Opened, its root.
 */
export async function elementsStore(build) {
  const files = new Map();
  const store = new ZarrStoreWriter({ put: async (key, bytes) => { files.set(key, bytes); } }, { format: 2 });
  const writer = new ReadyElementWriter(store);
  writer.group('', {});
  await build(writer);
  await store.finish();
  return openZarr(memoryStore(files));
}

/**
 * The folder's root with `elements` presented as the reader presents
 * computed elements: each `{path, node}` (`obs/leiden`, a node of another
 * store) beside the folder's own (`mountedRoot`), or in place of the
 * folder's element at that path (an element an earlier save into the
 * folder wrote, which a save replaces).
 */
export function presentedWith(root, elements) {
  const added = elements.filter(({ path: at }) => !root.has(at));
  const over = elements.filter(({ path: at }) => root.has(at));
  const parts = at => [at.slice(0, at.lastIndexOf('/')), at.slice(at.lastIndexOf('/') + 1)];
  let presented = mountedRoot(root, added.map(({ path: at, node }) => {
    const [parent, key] = parts(at);
    return { parent, key, make: () => node };
  }));
  for (const { path: at, node } of over) presented = shadowed(presented, at.split('/'), node);
  return presented;
}

/** `group` with the node at `names` (a path's names below it) presented in place of its own. */
function shadowed(group, names, node) {
  const [name, ...rest] = names;
  const make = rest.length === 0 ? () => node : () => shadowed(group.get(name), rest, node);
  return groupWith(group, new Map(), { within: new Map([[name, make]]) });
}

/** What a copy of the dataset presented at `root` with `changes` writes: every entry of its archive, by key. */
export async function copyEntries(root, changes) {
  const { bytes } = await copyToMemory(root, { changes });
  return new Map(await zipEntries(bytes, 'copy.zarr.zip'));
}

// ---------------------------------------------------------------------------
// The folders.

const ANNDATA = 'anndata/anndata-0.12.19.zip';

/** Each folder a save is made into: where it comes from, and what is taken out of it. */
export const FOLDERS = [
  { name: 'Zarr v2, consolidated (anndata 0.12)', corpus: ANNDATA, inner: 'obs_categoricals.v2.zarr.zip' },
  { name: 'Zarr v3, consolidated (anndata 0.12)', corpus: ANNDATA, inner: 'obs_categoricals.v3.zarr.zip' },
  { name: 'Zarr v2 without .zmetadata', corpus: ANNDATA, inner: 'obs_categoricals.v2.zarr.zip', listed: true },
  { name: 'Zarr v3 without consolidated metadata', corpus: ANNDATA, inner: 'obs_categoricals.v3.zarr.zip', listed: true },
  { name: 'frames with no columns', corpus: ANNDATA, inner: 'obs_no_columns.v2.zarr.zip' },
  { name: 'a Cellucid-ready store', corpus: null, inner: 'cellucid-ready/ready.zarr.zip' },
  { name: 'a MuData (Zarr v3)', corpus: 'mudata/mudata-0.4.1.zip', inner: 'citeseq.zarr.zip' },
];

/** The folder of `spec`, extracted into `directory`, its consolidated metadata taken out where it is listed. */
export async function makeFolder(directory, spec) {
  await extractStore(directory, spec.corpus, spec.inner);
  if (spec.listed) {
    if (readdirSync(directory).includes('.zmetadata')) unlinkSync(path.join(directory, '.zmetadata'));
    else {
      const root = JSON.parse(readFileSync(path.join(directory, 'zarr.json'), 'utf8'));
      delete root.consolidated_metadata;
      writeFileSync(path.join(directory, 'zarr.json'), JSON.stringify(root, null, 2));
    }
  }
  return directory;
}

// ---------------------------------------------------------------------------
// The elements a save adds, presented beside the folder's own.

/**
 * What a save adds to the folder open as `opened`, at `generation` (values
 * differ by it): mounted results (an obs categorical, an obsm array, a
 * graph, an uns record; in a MuData a modality's obsm), and the changes'
 * own (an obs column, colours, Cellucid's records).
 */
export async function additions(opened, generation = 1, { few = false } = {}) {
  const nObs = frameRows(opened.root.get('obs'));
  const modality = Array.isArray(opened.root.modalities) ? opened.root.modalities[0] : null;
  const entries = 3 * nObs;
  const store = await elementsStore(async writer => {
    for (const group of ['obs', 'obsm', 'obsp', 'uns']) writer.dict(group);
    await writer.column('obs/leiden', { kind: 'categorical', codes: Int8Array.from({ length: nObs }, (_, i) => (i + generation) % 3), categories: ['0', '1', '2'], ordered: false }, 'cell');
    await writer.array('obsm/X_new', { values: Float32Array.from({ length: nObs * 2 }, (_, i) => i / 7 + generation), shape: [nObs, 2], role: 'cell-rows' });
    await writer.sparse('obsp/new_graph', {
      format: 'csr',
      shape: [nObs, nObs],
      data: { values: Float32Array.from({ length: entries }, (_, i) => (i % 5) / 4 + generation) },
      indices: { values: Int32Array.from({ length: entries }, (_, i) => (Math.floor(i / 3) + 1 + (i % 3)) % nObs) },
      indptr: { values: Int32Array.from({ length: nObs + 1 }, (_, i) => 3 * i) },
    });
    await writer.unsValue('uns/leiden', { params: { resolution: generation, n_iterations: -1 } });
    if (modality !== null) {
      writer.dict('mod');
      writer.dict(`mod/${modality.name}`);
      writer.dict(`mod/${modality.name}/obsm`);
      await writer.array(`mod/${modality.name}/obsm/X_mod`, { values: Float64Array.from({ length: modality.nCells * 3 }, (_, i) => -i * generation), shape: [modality.nCells, 3], role: 'cell-rows' });
    }
  });
  const mounted = [
    { slot: 'obs', key: 'leiden' },
    { slot: 'obsm', key: 'X_new' },
    { slot: 'obsp', key: 'new_graph' },
    { slot: 'uns', key: 'leiden' },
    ...(modality === null ? [] : [{ slot: 'obsm', key: 'X_mod', modality: modality.name }]),
  ].filter(element => !few || element.slot === 'obs' || element.slot === 'obsm');
  const root = presentedWith(opened.root, mounted.map(element => ({ path: elementPath(element), node: store.get(elementPath(element)) })));
  const changes = {
    obs: [{ name: 'mine', column: { kind: 'numbers', values: Float32Array.from({ length: nObs }, (_, i) => i * generation) } }],
    uns: { mine_colors: ['#ff0000', `#00ff0${generation}`] },
    cellucid: { computed: JSON.stringify([{ id: `leiden-${generation}`, code: '', method: 'leiden', recipe: {}, keys: ['obs/leiden', 'uns/leiden'] }]) },
  };
  const ids = element => (element.key === 'mine' || element.key === 'mine_colors' ? `field-${generation}` : `result-${generation}`);
  const write = [...mounted, { slot: 'obs', key: 'mine' }, { slot: 'uns', key: 'mine_colors' }].map(element => ({ ...element, modality: element.modality ?? null, id: ids(element) }));
  return { root, store, write, changes };
}

/** The key of an element in the `in_place` record. */
export const recordKey = element => `${element.modality === null ? '' : `${element.modality}:`}${element.slot}/${element.key}`;

/**
 * A save planned against the folder as opened, as a plan of the page plans
 * one: each element replaced where an earlier save wrote it (both marks name
 * it alike), else written; each of `remove` removed where an earlier save
 * wrote it.
 */
export function planned(opened, adding, { remove = [] } = {}) {
  const marks = new Map(opened.recorded.map(entry => [entry.key, entry.id]));
  const ours = element => marks.has(recordKey(element)) && attributeOf(opened, element) === marks.get(recordKey(element));
  return {
    root: adding.root,
    write: adding.write,
    replace: adding.write.filter(ours).map(element => ({ ...element, id: marks.get(recordKey(element)) })),
    remove: remove.filter(ours).map(element => ({ ...element, id: marks.get(recordKey(element)) })),
    changes: adding.changes,
  };
}

function attributeOf(opened, element) {
  return opened.root.get(elementPath(element))?.attrs?.[IN_PLACE_ATTRIBUTE] ?? null;
}

/** Open a folder as the app does, with its `in_place` record read. */
export async function open(directory) {
  const opened = await openFolder(directory);
  const node = opened.root.get(`uns/cellucid/${IN_PLACE_RECORD}`);
  return { ...opened, recorded: node === null || node === undefined ? [] : inPlaceEntries(await node.read()) };
}

/** Save into the folder at `directory` as opened (`onRecovered`: told what undoing a failed save changed). */
export function save(directory, opened, request, { disk = diskOperations(), readOptions = {}, onRecovered = null } = {}) {
  return writeInPlace(request.root, folderHandle(directory, disk), request, { read: opened.files, zarrFormat: opened.zarrVersion, readOptions, onRecovered });
}

/** Each file of `files` as a save checks the folder against it: its size and time, by key. */
export const asRead = files => Object.fromEntries([...files].map(([key, file]) => [key, [file.size, file.lastModified]]).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The folder as opened, with what a save, or the undoing of one, says it changed: as the reader takes it in. */
export const takenIn = (opened, { files, gone }) => ({ ...opened, files: folderFilesAfter(opened.files, { files, removed: gone }) });

// ---------------------------------------------------------------------------
// Reading what a folder holds.

/** Every array below `node`, by its path, read whole. */
export async function valuesBelow(node, at = '', out = new Map()) {
  if (isArrayNode(node)) {
    out.set(at, await node.read());
    return out;
  }
  if (!isGroup(node)) return out;
  for (const key of node.keys()) await valuesBelow(node.get(key), at === '' ? key : `${at}/${key}`, out);
  return out;
}

export function bitsOf(values) {
  if (ArrayBuffer.isView(values)) return Buffer.from(values.buffer, values.byteOffset, values.byteLength).toString('hex');
  return JSON.stringify(values, (_, value) => (typeof value === 'bigint' ? `${value}n` : value));
}

export function sameValues(actual, expected, label) {
  assert.ok(actual !== undefined, `${label} is there`);
  assert.equal(bitsOf(actual), bitsOf(expected), `${label} holds the same values`);
}

/** The keys of the consolidated metadata of a folder, or null without one. */
export function consolidatedKeys(directory) {
  const names = readdirSync(directory);
  if (names.includes('.zmetadata')) return Object.keys(JSON.parse(readFileSync(path.join(directory, '.zmetadata'), 'utf8')).metadata);
  if (!names.includes('zarr.json')) return null;
  const root = JSON.parse(readFileSync(path.join(directory, 'zarr.json'), 'utf8'));
  return root.consolidated_metadata == null ? null : Object.keys(root.consolidated_metadata.metadata);
}

/** The `column-order` the folder's `obs` stores (a MuData's global obs: its own columns only). */
export function storedColumns(files) {
  const document = JSON.parse(new TextDecoder().decode(files.get('obs/.zattrs') ?? files.get('obs/zarr.json')));
  return document.attributes?.['column-order'] ?? document['column-order'];
}

/** Whether a key is a document the protocol may rewrite: the consolidated metadata, a frame's, a record's file. */
export function rewritable(key, frames) {
  return key === '.zmetadata' || key === 'zarr.json' || key.startsWith('uns/cellucid/') ||
    frames.some(frame => key === `${frame}/.zattrs` || key === `${frame}/zarr.json`);
}

/** The values of every array of the folder's own elements, as the app reads them. */
export async function ownValues(opened) {
  return valuesBelow(opened.root);
}
