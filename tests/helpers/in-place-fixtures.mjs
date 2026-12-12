/**
 * Folders and saves for the tests of writing into a Zarr folder in place
 * (`data/anndata/write/in-place.js`): AnnData Zarr folders extracted from the
 * corpora (anndata 0.12's Zarr v2 and v3, consolidated or not, a frame with no
 * columns, a Cellucid-ready store, a MuData), opened as the app opens a
 * folder, and the elements a save adds presented beside the folder's own as
 * the reader presents mounted computed elements (`views/mounted.js`
 * `mountedRoot`).
 */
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
import { folderFiles } from './folder-handle.mjs';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from './volume.mjs';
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
