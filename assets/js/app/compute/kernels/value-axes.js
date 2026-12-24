/**
 * @fileoverview The numbers of the method `value-axes`: two values of each
 * cell as the two axes of a map (`numerics/programs/value-pairs.js`), a gene,
 * a protein or a number of the cells on each.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:value-axes`): a change here makes every kept result of the method
 * again. Its words are in `../methods/value-axes.js`. What `resolve`,
 * `chain`, `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * - **The recipe** holds the two values asked and, of a gene or protein, what
 *   its values were in when they were read (`x_values`, `y_values`:
 *   `data/expression-transform.js` `ValuesRecord`, null for values as
 *   stored): a map is of the values the page showed then, whatever it shows
 *   later.
 * - **What it writes**: `obsm['X_<x>_<y>']`, a row `(x, y)` a cell (float32;
 *   NaN on both axes for a cell without both values), and its record in
 *   `uns['<x>_<y>']`: what each column is (`columns`), the scale, and what a
 *   gene's values were in, by the name a score's recipe gives them
 *   (`./scores.js`; `clr`: the centered log ratio of a cell's proteins;
 *   `dsb`: their values normalized by dsb, as the matrix holds them).
 *
 * @module app/compute/kernels/value-axes
 */

import { VALUE_PAIRS } from '../../../numerics/programs/value-pairs.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { LOG1P, NORMALIZED, NORMALIZED_LOG1P, STORED } from './scores.js';
import { AXES, valuesKey } from './facts/value-axes.js';

/** The name of the values of a record (`ValuesRecord`; null: as stored). */
function valuesName(record) {
  if (record === null) return STORED;
  if (record.target?.rule === 'dsb') return 'dsb';
  if (!record.normalize) return LOG1P;
  if (record.target.rule === 'clr') return 'clr';
  return record.log1p ? NORMALIZED_LOG1P : NORMALIZED;
}

export const VALUE_AXES_KERNEL = Object.freeze({
  programs: Object.freeze([VALUE_PAIRS]),

  /**
   * @param {{x: {type: string, key: string}, y: {type: string, key: string}, scale: string}} params - The method's options
   * @param {{values: Record<string, {record?: Object|null}>}} shape - By axis: what a gene's values are in (none of a number of the cells)
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { x, y, scale } = params;
    if (x === null || y === null) throw new KernelRefusal('needs-value', { axis: x === null ? 'x' : 'y' });
    if (x.type === y.type && x.key === y.key) throw new KernelRefusal('same-value', { value: x.key });
    const read = AXES.filter(axis => shape.values?.[axis]?.record !== undefined).map(axis => [valuesKey(axis), shape.values[axis].record]);
    return { params: { x: { ...x }, y: { ...y }, scale, ...Object.fromEntries(read) }, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number}} shape
   */
  chain({ params }, { cells }) {
    return {
      steps: [{ program: VALUE_PAIRS, params: { unit: params.scale === 'unit' }, inputLengths: { x: cells, y: cells }, links: {} }],
      takes: Object.fromEntries(AXES.map(axis => [axis, { step: 0, parts: { values: axis }, optional: {} }])),
      gives: { embedding: { step: 0, parts: { values: 'pairs' } } },
    };
  },

  widths: () => ({ embedding: AXES.length }),

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays }) {
    const { params } = resolved;
    return {
      embedding: { array: { values: arrays.embedding.values, shape: [shape.cells, AXES.length] } },
      record: {
        value: {
          columns: AXES.map(axis => params[axis].key),
          params: { scale: params.scale, ...Object.fromEntries(AXES.filter(axis => params[valuesKey(axis)] !== undefined).map(axis => [valuesKey(axis), valuesName(params[valuesKey(axis)])])) },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, summaries: Array<Record<string, number>>}} made
   */
  summary({ shape, summaries }) {
    const [pairs] = summaries;
    return { cells: pairs.cells, without: shape.cells - pairs.cells, x_min: pairs.x_min, x_max: pairs.x_max, y_min: pairs.y_min, y_max: pairs.y_max };
  },

  examples: Object.freeze([
    {
      name: 'a protein against another as they are shown, cells without one of them',
      params: { x: { type: 'gene_expression', key: 'prot:CD4' }, y: { type: 'gene_expression', key: 'prot:CD8a' }, scale: 'values' },
      run: rng => exampleRun(rng, { cells: 300, x: { normalize: true, log1p: true, totals: 'each cell\'s own', field: null, target: { rule: 'clr', sum: 1, cells: null } }, y: null, missing: true }),
    },
    {
      name: 'a gene against a number of the cells, each axis from 0 to 1',
      params: { x: { type: 'gene_expression', key: 'CD3E' }, y: { type: 'continuous_obs', key: 'total_counts' }, scale: 'unit' },
      run: rng => exampleRun(rng, { cells: 200, x: null, y: undefined, missing: false }),
    },
  ]),
});

/** An example's shape and inputs: two values a cell, one in thirteen missing where asked. */
function exampleRun(rng, { cells, x, y, missing }) {
  const values = scale => Float64Array.from({ length: cells }, (_, i) => (missing && i % 13 === 0 ? NaN : scale * rng.unit()));
  return {
    shape: { cells, values: { x: { record: x }, y: y === undefined ? {} : { record: y } } },
    inputs: { x: { key: 'CD4', parts: { values: values(4) } }, y: { key: 'CD8a', parts: { values: values(3000) } } },
  };
}
