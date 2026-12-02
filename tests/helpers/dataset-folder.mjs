/**
 * A dataset of `cellucid-datasets` (the sibling checkout) open in a reader
 * of this thread, as a person picks its folder, and what a computation reads
 * of it, as the app's computation reads hand it over: a graph's rows (its
 * diagonal apart) and an obsm array's rows.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { openDatasetStore } from '../../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../../assets/js/data/anndata/reader.js';
import { fillGraph, fillObsmRows, graphShape } from '../../assets/js/data/anndata/reader/compute-reads.js';
import { siblingRoot } from '../../scripts/shared-files.mjs';
import { graphTargets, releaseTargets, target } from './compute-reads.mjs';

/**
 * The dataset folder `name` of `cellucid-datasets/anndata` open in a reader
 * closed when the test ends; null where that repository is not checked out.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} name - A folder of `anndata/` (`pancreas.zarr`)
 * @returns {Promise<AnnDataReader|null>}
 */
export async function datasetReader(t, name) {
  const root = siblingRoot('cellucid-datasets');
  if (root === null) return null;
  const folder = path.join(root, 'anndata', name);
  const files = new Map();
  const walk = (at, relative) => {
    for (const entry of readdirSync(at)) {
      const full = path.join(at, entry);
      const inside = relative === '' ? entry : `${relative}/${entry}`;
      if (statSync(full).isDirectory()) walk(full, inside);
      else files.set(inside, new File([readFileSync(full)], entry));
    }
  };
  walk(folder, '');
  const opened = await openDatasetStore({ source: { files, rootName: name } }, { decodedChunkCacheBytes: 1 << 26 });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => {
    reader.close();
    releaseTargets();
  });
  return reader;
}

/** The graph `obsp[key]` as a computation is handed it: its rows, and each cell's weight to itself apart. */
export async function readGraph(reader, key) {
  const shape = await graphShape(reader, key);
  const given = graphTargets(shape.n, shape.nnzBound, { diagonal: true });
  await fillGraph(reader, key, { targets: given.targets, signal: new AbortController().signal });
  return given.taken();
}

/** The rows of `obsm[key]` (`columns` a row), as float32. */
export async function readRows(reader, key, cells, columns) {
  const into = target('f32', cells * columns, columns);
  await fillObsmRows(reader, key, { target: into.handoff, signal: new AbortController().signal });
  return into.taken();
}
