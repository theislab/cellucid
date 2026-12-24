/**
 * What the validation tests of the methods over a tissue share: squidpy's
 * numbers (`fixtures/compute/spatial-reference.json`) and the planted tissue
 * they are of (`browser/fixtures/compute-tissue-first-class.h5ad`), both
 * written by `scripts/generate-spatial-reference.py`, as a run is handed
 * them.
 */
import { readFileSync } from 'node:fs';

import { sourceReader } from './compute-reads.mjs';
import { readCodes, readPass, readRows } from './dataset-folder.mjs';
import { passMatrixOf } from './matrix-pass.mjs';

export const REFERENCE = JSON.parse(readFileSync(new URL('../fixtures/compute/spatial-reference.json', import.meta.url), 'utf8'));

const FIXTURE = 'compute-tissue-first-class.h5ad';

/** The cells of the planted tissue. */
export const CELLS = 480;

/** The planted tissue: its places, its sections and types as codes, and the reader its other arrays are read by. */
export async function plantedTissue(t) {
  const reader = await sourceReader(t, { file: new File([readFileSync(new URL(`../browser/fixtures/${FIXTURE}`, import.meta.url))], FIXTURE) });
  const [places, sections, types] = await Promise.all([readRows(reader, 'spatial', CELLS, 2), readCodes(reader, 'section', CELLS), readCodes(reader, 'cell_type', CELLS)]);
  return { reader, places, sections, types };
}

/** The planted tissue's counts, a row a cell, with the names of its genes. */
export async function plantedCounts(reader) {
  const { blocks, cut } = await readPass(reader, null);
  const { rows, genes, orientation } = cut.integers;
  const { indptr, indices, data } = passMatrixOf(blocks, { orientation, rows, genes });
  return { shape: [rows, genes], indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data, names: [...(await reader.readVarNames('X', null)).index] };
}

/** What a run over a tissue reads, by role: `sections` and `within` as `{codes, categories}`, null for none; and its shape. */
export function tissueRead({ places, dims = 2, sections = null, within = null, micrometers = null, spot = null }) {
  const cells = places.length / dims;
  const field = (key, read) => (read === null ? { key: null, parts: { codes: new Int32Array(0) } } : { key, parts: { codes: read.codes }, categories: read.categories });
  const labeling = (key, read) => (read === null ? null : { key, categories: read.categories.length });
  return {
    shape: { cells, embeddings: { places: { key: 'spatial', dims, micrometers, spot } }, labelings: { sections: labeling('section', sections), within: labeling('donor', within) } },
    inputs: { places: { key: 'spatial', parts: { values: places } }, sections: field('section', sections), within: field('donor', within) },
  };
}
