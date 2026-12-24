/**
 * @fileoverview The app's side of `scripts/check-gene-selection-lines.py`:
 * gene selection run in one thread on the matrices and options it is
 * handed, each run's columns with the lines the method prints for it.
 *
 * Reads the file its argument names, `{matrices: {<name>: {shape, indptr,
 * indices, data, counts, log1p}}, codes: {<name>: number[]}, runs: [{matrix,
 * asked}]}` (`codes`: each cell's batch, −1 for none; an `asked` with
 * `batch_key` reads its matrix's), and prints, a run each, `{code, columns}`
 * or `{code, refused}`: a column's numbers are strings, as JSON has no NaN
 * and no infinity.
 *
 * @module scripts/lib/gene-selection-runs
 */

import { readFileSync } from 'node:fs';

import { keysAt, resolvedParams } from '../../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { BY_CELLS } from '../../assets/js/numerics/pass/cuts.js';
import { KernelRefusal } from '../../assets/js/numerics/refusal.js';
import { computeInline } from '../../tests/helpers/compute-inline.mjs';

const HVG = methodOf('highly-variable-genes');
const { matrices, codes, runs } = JSON.parse(readFileSync(process.argv[2], 'utf8'));

process.stdout.write(JSON.stringify(runs.map(({ matrix: name, asked: options }) => {
  const { shape: [cells, genes], indptr, indices, data, counts, log1p } = matrices[name];
  const batched = options.batch_key !== null;
  const asked = { ...HVG.options.defaults(), ...options };
  const shape = {
    cells, target_sum: 1e4, totals: { source: 'summed' }, log1p, labelings: { batches: batched ? { categories: Math.max(...codes[name]) + 1 } : null },
    expression: { genes, selected: genes, entries: data.length, orientation: 'cells', holdsCounts: counts, varAxis: 'var' },
  };
  const resolved = HVG.kernel.resolve(asked, shape);
  const code = HVG.code(resolvedParams(HVG, asked, resolved.params), {});
  try {
    const [made] = computeInline([{
      method: HVG, resolved, shape, keys: keysAt(HVG, { params: { ...asked, ...resolved.params } }).written,
      inputs: { matrix: { key: null, columns: null, slot: 'X' }, batches: { key: options.batch_key, columns: null } },
      arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr, indices, data }), orientation: BY_CELLS }, batches: { codes: Int32Array.from(batched ? codes[name] : []) } },
    }]);
    return { code, columns: Object.fromEntries(made.elements.filter(element => element.column !== undefined).map(({ key, column }) => [key, Array.from(column.values, value => String(Number(value)))])) };
  } catch (error) {
    if (!(error instanceof KernelRefusal)) throw error;
    return { code, refused: error.code };
  }
})));
