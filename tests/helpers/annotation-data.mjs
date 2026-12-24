/**
 * The datasets the references of cell type prediction and of ligand and
 * receptor inference were made on (`scripts/lib/annotation_data.py`), as a
 * pass program reads them: each a stream of some genes over every cell with
 * the cells' totals, read by the app's reader where it is a file.
 *
 * @module tests/helpers/annotation-data
 */
import { readFileSync } from 'node:fs';

import { runInline } from '../../assets/js/numerics/engine/inline.js';
import { inMemoryMatrix, streamOfMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../../assets/js/numerics/pass/cuts.js';
import { MATRIX_TOTALS } from '../../assets/js/numerics/programs/matrix-totals.js';
import { datasetReader, readPass } from './dataset-folder.mjs';

/** A fixture of `tests/fixtures/annotation/`, parsed. */
export const annotationFixture = name => JSON.parse(readFileSync(new URL(`../fixtures/annotation/${name}.json`, import.meta.url), 'utf8'));

/** What a program normalises counts to for both tools: ln(1 + x) of 10,000 a cell. */
export const LOGGED = Object.freeze({ values: 'normalized_log1p', targetSum: 1e4 });

/**
 * A dataset as the programs' tests read it.
 *
 * @typedef {Object} AnnotationData
 * @property {number} cells
 * @property {string[]} names - The genes' names as the reader has them
 * @property {Float64Array} totals - Each cell's, over every gene, at scope rows
 * @property {(genes?: ArrayLike<number>|null, orientation?: number) => Promise<{X: Object, scopeRow: Uint32Array}>} read - The
 *   stream of some genes (ascending; every one when null)
 * @property {string[]|Int32Array|null} types - Each cell's type at scope rows, where the data holds it
 */

/**
 * The made matrix, read by cells or by genes.
 *
 * @param {(count: number, total: number, at: number) => number} [valueOf] - What it holds of a count above 0, by its
 *   cell's total and its place among them: the count unless said
 * @returns {AnnotationData}
 */
export function madeData(valueOf = count => count) {
  const { genes: names, types, counts } = annotationFixture('made');
  const indptr = [0];
  const indices = [];
  const data = [];
  for (const row of counts) {
    const total = row.reduce((sum, count) => sum + count, 0);
    row.forEach((count, gene) => {
      if (count === 0) return;
      indices.push(gene);
      data.push(valueOf(count, total, data.length));
    });
    indptr.push(indices.length);
  }
  const matrix = inMemoryMatrix({ format: 'csr', shape: [counts.length, names.length], indptr, indices, data });
  return {
    cells: counts.length, names, types,
    totals: Float64Array.from(counts, row => row.reduce((sum, count) => sum + count, 0)),
    read: async (genes = null, orientation = BY_GENES) => ({
      X: streamOfMatrix(matrix, { ...(genes === null ? {} : { genes: Array.from(genes) }), slotEntries: 1500, unitEntries: 200, orientations: [orientation] }).cut({ orientation }),
      scopeRow: new Uint32Array(0),
    }),
  };
}

/** Both ways a matrix is read. */
export const BOTH_WAYS = Object.freeze([['by cells', BY_CELLS], ['by genes', BY_GENES]]);

/**
 * A dataset of `cellucid-datasets` read by the app's reader; null, the test
 * skipped, where it is not checked out. A pass's scope is every cell in the
 * order of the file the store was made from, whatever order the store holds
 * them in, so a program's scope rows are the rows Python's tools read.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} name - As `datasetReader` takes it
 * @returns {Promise<(AnnotationData & {labels: (key: string) => Promise<string[]>})|null>} `labels`: a categorical
 *   column's label of each scope row
 */
export async function realData(t, name) {
  const reader = await datasetReader(t, name);
  if (reader === null) return null;
  const every = await readPass(reader, null);
  const totals = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: every.source, scopeRow: every.scopeRow, genes: new Int32Array(0) } }).outputs.total;
  return {
    cells: every.majors.rows, names: [...(await reader.readVarNames('X', null)).index], totals, types: null,
    read: async (genes = null) => {
      const { source, scopeRow } = genes === null ? every : await readPass(reader, Array.from(genes));
      return { X: source, scopeRow };
    },
    labels: async key => {
      const { codes, categories } = await reader.getObsField(key);
      // A column is in the store's own order; `cellucid_original_position` says where each of its rows stood.
      const positions = (await reader.getObsField('cellucid_original_position')).values;
      const labels = new Array(codes.length);
      codes.forEach((code, row) => {
        labels[Number(positions[row])] = categories[code];
      });
      return labels;
    },
  };
}
