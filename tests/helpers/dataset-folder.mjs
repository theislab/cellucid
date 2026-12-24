/**
 * A dataset of `cellucid-datasets` (the sibling checkout) open in a reader
 * of this thread, as a person picks its folder, and what a computation reads
 * of it, as the app's computation reads hand it over: a graph's rows (its
 * diagonal apart), an obsm array's rows, a categorical column's codes and a
 * pass over the matrix.
 *
 * What a test may read is `DATASET_FOLDERS` and `DATASET_FILES`: CI's Node
 * job checks out each of them (`tests/ci-sibling-checkouts-contract.test.mjs`),
 * so one a test starts reading fails that contract until the job checks it
 * out. One that is not there skips its test through `skipAbsentSibling`,
 * which fails it where siblings are required.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { fillGraph, fillObsmRows, fillObsValues, graphReadAhead, graphShape } from '../../assets/js/data/anndata/reader/compute-reads.js';
import { fillPassOrder, matrixPassMajors, streamFree, streamMatrix } from '../../assets/js/data/anndata/reader/matrix-pass.js';
import { readHandoff } from '../../assets/js/numerics/engine/handoff.js';
import { skipAbsentSibling } from '../../scripts/shared-files.mjs';
import { graphTargets, sourceReader, target } from './compute-reads.mjs';
import { cutOf, streamReader, wireOf } from './matrix-pass.mjs';
import { siblingFile } from './sibling-file.mjs';

/** The folders of `cellucid-datasets/anndata` the tests read. */
export const DATASET_FOLDERS = Object.freeze(['pancreas.zarr']);

/** The files of `cellucid-datasets/anndata` the tests read. */
export const DATASET_FILES = Object.freeze(['pbmc10k_v3_filtered_feature_bc_matrix.h5']);

/**
 * Where `name` of `cellucid-datasets/anndata` is; null where it is not
 * checked out (the repository is not, or only part of it is).
 *
 * @param {string} name - One of `DATASET_FOLDERS` or `DATASET_FILES`
 * @returns {string|null}
 */
export function datasetPath(name) {
  if (!DATASET_FOLDERS.includes(name) && !DATASET_FILES.includes(name)) throw new RangeError(`${name} is not a dataset the tests read (DATASET_FOLDERS, DATASET_FILES), which CI checks out`);
  const found = siblingFile('cellucid-datasets', `anndata/${name}${DATASET_FOLDERS.includes(name) ? '/' : ''}`);
  return found !== null && existsSync(found) ? found : null;
}

/**
 * Skips the running test when the dataset `name` is not checked out
 * (`skipAbsentSibling`: a failure where siblings are required); true when it
 * did.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} name
 */
export function skipAbsentDataset(t, name) {
  return skipAbsentSibling(t, datasetPath(name) !== null, `cellucid-datasets/anndata/${name} is not checked out beside this repository`);
}

/**
 * A folder on this disk as a person picks it: each file under it by its
 * path inside the folder.
 *
 * @param {string} folder
 * @returns {{files: Map<string, File>, rootName: string}}
 */
export function pickedDisk(folder) {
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
  return { files, rootName: path.basename(folder) };
}

/**
 * The dataset `name` of `cellucid-datasets/anndata` as a person picks it;
 * null where it is not checked out.
 *
 * @param {string} name - One of `DATASET_FOLDERS` or `DATASET_FILES`
 */
export function datasetSource(name) {
  const found = datasetPath(name);
  if (found === null) return null;
  return DATASET_FILES.includes(name) ? { file: new File([readFileSync(found)], name) } : pickedDisk(found);
}

/**
 * The dataset `name` open in a reader closed when the test ends;
 * null, the test skipped (`skipAbsentDataset`), where it is not checked out.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} name - One of `DATASET_FOLDERS` or `DATASET_FILES`
 * @returns {Promise<import('../../assets/js/data/anndata/reader.js').AnnDataReader|null>}
 */
export async function datasetReader(t, name) {
  if (skipAbsentDataset(t, name)) return null;
  return sourceReader(t, datasetSource(name));
}

/** The graph `obsp[key]` as a computation is handed it: its rows, and each cell's weight to itself apart; `directed`: read as the directed graph it is. */
export async function readGraph(reader, key, { directed = false } = {}) {
  const readAhead = graphReadAhead(reader);
  const shape = await graphShape(reader, key, { readAhead, directed });
  const given = graphTargets(shape.n, shape.nnzBound, { diagonal: !directed });
  await fillGraph(reader, key, { targets: given.targets, signal: new AbortController().signal, readAhead, directed });
  return given.taken();
}

/** The rows of `obsm[key]` (`columns` a row), as float32. */
export async function readRows(reader, key, cells, columns) {
  const into = target('f32', cells * columns, columns);
  await fillObsmRows(reader, key, { target: into.handoff, signal: new AbortController().signal });
  return into.taken();
}

/** The categorical column `obs[key]` as each cell's code, with its categories. */
export async function readCodes(reader, key, cells) {
  const into = target('i32', cells, 1);
  const answer = await fillObsValues(reader, key, { target: into.handoff, signal: new AbortController().signal, as: 'codes' });
  return { codes: await into.taken(), categories: answer.categories };
}

/**
 * What the velocity check (`velocity-check.mjs`) reads of a dataset of the
 * trajectory references: its groups' codes, its UMAP and the velocity in it.
 *
 * @param {Object} reader
 * @param {{cells: number, groups: {key: string}}} dataset - Its entry in `trajectory.json`
 */
export async function readVelocityInputs(reader, dataset) {
  const n = dataset.cells;
  const groups = await readCodes(reader, dataset.groups.key, n);
  return {
    dataset, n, codes: groups.codes, categories: groups.categories,
    umap: await readRows(reader, 'X_umap', n, 2),
    velocity: await readRows(reader, 'velocity_umap', n, 2),
  };
}

/**
 * One traversal of `X` over `genes` (null: every gene) as the reader
 * delivers it to a run: its cut, its blocks, the majors read, the pass
 * order (each pass row's scope row; empty where they are the same), and
 * the blocks as a program's streamed input (`source`).
 *
 * @param {Object} reader
 * @param {ReadonlyArray<number>|null} genes
 */
export async function readPass(reader, genes) {
  const majors = await matrixPassMajors(reader, 'X', { genes });
  const cut = cutOf(majors, 2 ** 21);
  const wire = wireOf(cut, 1);
  const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
  await streamMatrix(reader, 'X', { genes, plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
  const { port1, port2 } = new MessageChannel();
  const shape = { type: 'u32', length: majors.rows, row: 1 };
  const [order] = await Promise.all([readHandoff({ ...shape, port: port2 }), fillPassOrder(reader, 'X', { target: { ...shape, port: port1 }, signal: new AbortController().signal })]);
  const blocks = read.blocks;
  return {
    cut, blocks, majors, scopeRow: majors.permuted ? order : new Uint32Array(0),
    source: { stream: true, integers: cut.integers, plan: cut.plan, block: j => blocks[j] },
  };
}
