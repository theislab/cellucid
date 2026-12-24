/**
 * `gene-programs` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/gene-programs.js`), against cNMF 1.7.1
 * (`fixtures/compute/gene-programs-reference.json`,
 * `scripts/generate-gene-programs-reference.py`). The random starts of the
 * two are not the same draws, so the programs are matched one to one by the
 * correlation of their gene scores before they are compared.
 *
 * - Counts planted with five programs: each cell's planted share of each
 *   program is found, and cNMF's usages, scores, stability and error, the
 *   matrix read by cells and by genes with the same bytes.
 * - The 10k PBMCs, every cell and gene, at 8, 10 and 12 programs in one
 *   ladder: each number's gene scores and usages, its 50 best genes, its
 *   stability and its error.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { GENE_PROGRAMS_KERNEL } from '../assets/js/app/compute/kernels/gene-programs.js';
import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { assignmentWorkLength, largestAssignment } from '../assets/js/numerics/linalg/assignment.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BOTH_WAYS, realData } from './helpers/annotation-data.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/gene-programs-reference.json', import.meta.url), 'utf8'));
const METHOD = methodOf('gene-programs');

/** Pearson's correlation of two columns of numbers over the rows both have one. */
function correlation(a, b) {
  const rows = Array.from(a.keys()).filter(row => Number.isFinite(a[row]) && Number.isFinite(b[row]));
  const mean = values => rows.reduce((sum, row) => sum + values[row], 0) / rows.length;
  const [overA, overB] = [mean(a), mean(b)];
  let [ab, aa, bb] = [0, 0, 0];
  for (const row of rows) {
    ab += (a[row] - overA) * (b[row] - overB);
    aa += (a[row] - overA) ** 2;
    bb += (b[row] - overB) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/** Column `p` of a table of `width` columns, at the rows given (every row unless said). */
const columnOf = (values, width, p, rows = null) => (rows === null ? Float64Array.from({ length: values.length / width }, (_, row) => values[row * width + p]) : Float64Array.from(rows, row => values[row * width + p]));

/** For each of our programs the reference's that is most like it, one to one, by the correlation of their columns. */
function matched(ours, theirs) {
  const count = ours.length;
  const weights = Float64Array.from({ length: count * count }, (_, at) => 1 + correlation(ours[Math.floor(at / count)], theirs[at % count]));
  const pairs = new Int32Array(count);
  largestAssignment(weights, count, count, pairs, new Float64Array(assignmentWorkLength(count, count)));
  assert.deepEqual([...new Set(pairs)].sort((a, b) => a - b), Array.from({ length: count }, (_, p) => p), 'every program has one of its own');
  return pairs;
}

const columnsOf = (values, width, rows = null) => Array.from({ length: width }, (_, p) => columnOf(values, width, p, rows));

/**
 * The method run whole over every cell, at each number of `numbers` in one
 * ladder: by number, its three elements and its summary.
 */
function run(numbers, { cells, genes, entries, positions, matrix, orientation = undefined }, options = {}) {
  const params = { ...METHOD.options.defaults(), restarts: REFERENCE.restarts, outlier_cut: REFERENCE.cut, sample_key: false, ...options };
  const shape = {
    cells, genesSelected: positions.length, totals: { source: 'summed' }, labelings: { samples: null },
    expression: { genes, selected: genes, entries, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  };
  const rungs = numbers.map(n_programs => {
    const resolved = GENE_PROGRAMS_KERNEL.resolve({ ...params, n_programs }, shape);
    return { resolved, keys: keysAt(METHOD, { params: { ...params, n_programs, ...resolved.params } }).written };
  });
  const [made] = computeInline([{
    method: METHOD, resolved: rungs[0].resolved, keys: rungs[0].keys, shape, sweep: numbers, rungs,
    inputs: { matrix: { key: null, columns: null }, mask: { key: 'highly_variable', columns: null }, samples: { key: null, columns: null } },
    arrays: { matrix: { ...matrix, ...(orientation === undefined ? {} : { orientation }) }, mask: { positions } },
  }]);
  return made.rungs.map((rung, at) => {
    const element = role => rung.elements.find(({ key, slot }) => key === rungs[at].keys[role] && slot === METHOD.outputs.find(output => output.role === role).structure.split('.')[0]);
    return { usages: element('usages').frame, scores: element('scores').frame, record: element('record').value, summary: rung.summary };
  });
}

test('programs planted in counts are found, each cell\'s share of each, and are cNMF\'s, read by cells and by genes', t => {
  const { cells, genes, programs, stability, error, ...packed } = REFERENCE.planted;
  const counts = unpacked(packed.counts);
  const shares = unpacked(packed.shares);
  const theirs = { usages: unpacked(packed.usages), scores: unpacked(packed.scores) };
  const indptr = [0];
  const indices = [];
  for (let cell = 0; cell < cells; cell++) {
    for (let gene = 0; gene < genes; gene++) if (counts[cell * genes + gene] > 0) indices.push(cell * genes + gene);
    indptr.push(indices.length);
  }
  const matrix = inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr, indices: indices.map(at => at % genes), data: indices.map(at => counts[at]) });
  const data = { cells, genes, entries: indices.length, positions: Int32Array.from({ length: genes }, (_, gene) => gene), matrix: { matrix } };
  const [[byCells], [byGenes]] = BOTH_WAYS.map(([, orientation]) => run([programs], { ...data, orientation }));
  assert.deepEqual(byGenes, byCells);

  const { usages, scores, summary } = byCells;
  const pairs = matched(columnsOf(scores.values, programs), columnsOf(theirs.scores, programs));
  const planted = matched(columnsOf(usages.values, programs), columnsOf(shares, programs));
  for (let p = 0; p < programs; p++) {
    const own = columnOf(usages.values, programs, p);
    const toPlanted = correlation(own, columnOf(shares, programs, planted[p]));
    const toTheirs = [correlation(own, columnOf(theirs.usages, programs, pairs[p])), correlation(columnOf(scores.values, programs, p), columnOf(theirs.scores, programs, pairs[p]))];
    t.diagnostic(`program ${p + 1}: usage to the planted share ${toPlanted.toFixed(4)}, to cNMF's ${toTheirs[0].toFixed(6)}, scores ${toTheirs[1].toFixed(6)}`);
    assert.ok(toPlanted >= 0.99, `program ${p + 1}'s usage is ${toPlanted} from the planted share`);
    assert.ok(Math.min(...toTheirs) >= 0.9999, `program ${p + 1} is ${toTheirs} from cNMF's`);
  }
  assert.ok(Math.abs(summary.stability - stability) < 0.01, `the stability ${summary.stability} is not cNMF's ${stability}`);
  assert.ok(Math.abs(summary.error / error - 1) < 1e-3, `the error ${summary.error} is not cNMF's ${error}`);
});

/**
 * The seed of the PBMC's run. These cells hold more than one consensus at 10
 * and at 12 programs: two runs of cNMF itself, of other seeds, find all the
 * same programs in about half of the cases, and so do one of cNMF's and one
 * of ours (developer doc 40, gene programs, has the count). This is a seed
 * whose starts settle where the reference's did, so what is made of the
 * starts is compared closely.
 */
const PBMC_SEED = 1;

test('the 10k PBMCs\' programs are cNMF\'s at 8, 10 and 12 programs', async t => {
  const data = await realData(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (data === null) return;
  const { cells, genes, every, learned, numbers } = REFERENCE.pbmc;
  assert.deepEqual([data.cells, data.names.length], [cells, genes]);
  const positions = Int32Array.from(unpacked(learned));
  const [all, own] = await Promise.all([data.read(null), data.read(positions)]);
  const made = run(numbers.map(({ programs }) => programs), {
    cells, genes, entries: all.X.integers.entries, positions, matrix: { streams: { matrix: all.X, 'matrix@mask': own.X }, order: all.scopeRow },
  }, { random_state: PBMC_SEED });
  const rows = Array.from({ length: Math.ceil(cells / every) }, (_, at) => at * every);
  numbers.forEach((reference, at) => {
    const { programs } = reference;
    const { usages, scores, summary } = made[at];
    const theirs = { usages: unpacked(reference.usages), scores: unpacked(reference.scores), best: unpacked(reference.best) };
    const best = theirs.best.length / programs;
    const ours = columnsOf(scores.values, programs, positions);
    const pairs = matched(ours, columnsOf(theirs.scores, programs));
    const said = Array.from({ length: programs }, (_, p) => {
      const pair = pairs[p];
      const score = columnOf(scores.values, programs, p);
      const first = Array.from(score.keys()).filter(gene => Number.isFinite(score[gene])).sort((a, b) => score[b] - score[a] || a - b).slice(0, best);
      const known = new Set(theirs.best.subarray(best * pair, best * (pair + 1)));
      return [correlation(ours[p], columnOf(theirs.scores, programs, pair)), correlation(columnOf(usages.values, programs, p, rows), columnOf(theirs.usages, programs, pair)), first.filter(gene => known.has(gene)).length];
    });
    const least = part => Math.min(...said.map(each => each[part]));
    t.diagnostic(`${programs} programs: scores ${least(0).toFixed(4)}, usages ${least(1).toFixed(4)}, ${least(2)} of the ${best} best genes at the least; stability ${summary.stability.toFixed(4)} (cNMF ${reference.stability.toFixed(4)}), error ${summary.error.toFixed(5)} (${reference.error.toFixed(5)})`);
    assert.ok(least(0) >= 0.98 && least(1) >= 0.98 && least(2) >= 45, `${programs} programs: ${JSON.stringify(said)}`);
    assert.ok(Math.abs(summary.stability - reference.stability) < 0.05, `${programs} programs: the stability ${summary.stability} is not cNMF's ${reference.stability}`);
    assert.ok(Math.abs(summary.error / reference.error - 1) < 1e-3, `${programs} programs: the error ${summary.error} is not cNMF's ${reference.error}`);
  });
});
