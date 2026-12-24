/**
 * `score-genes-cell-cycle` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/score-genes-cell-cycle.js`, its programs
 * `numerics/programs/gene-score.js` and `numerics/programs/cell-phase.js`),
 * on Pancreas read by the app's reader, against
 * `fixtures/compute/score-genes-reference.json`
 * (`scripts/generate-score-genes-reference.py`: scanpy 1.11.5's
 * `tl.score_genes_cell_cycle` over 20 seeds on the values the app makes of
 * the same counts), by the bars of the methods' decision record:
 *
 * - Tirosh et al. 2016's lists matched to Pancreas's mouse genes by the one
 *   name rule: by case, and a symbol renamed since under its current name;
 *   scanpy's control size of the lists as given; the values left to
 *   Automatic, counts log-normalised;
 * - each cell's phase agreeing with scanpy's on at least the share scanpy
 *   agrees with itself across its seeds (the least share one seed agrees
 *   with the other 19 on, on average);
 * - its scores following those Pancreas stores (`S_score`, `G2M_score`, as
 *   scvelo computed them) as closely as scanpy's own do: a correlation at
 *   least the least of scanpy's over its seeds;
 * - how sure each phase is: the share of the runs by the seed and by the
 *   seeds after it that give the cell its phase, and the cells they call;
 * - a run where either list has no gene in the matrix refused, saying the
 *   genes found of each, by case and by the symbol a renamed one has now.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SCORE_GENES_CELL_CYCLE_KERNEL } from '../assets/js/app/compute/kernels/score-genes-cell-cycle.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { fillObsValues } from '../assets/js/data/anndata/reader/compute-reads.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { target } from './helpers/compute-reads.mjs';
import { skipAbsentDataset } from './helpers/dataset-folder.mjs';
import { SCORE_REFERENCE_URL, pancreas, placeList, scoreOnPancreas } from './helpers/score-pancreas.mjs';
import { PHASE_DRAWS } from '../assets/js/app/compute/kernels/facts/score-genes-cell-cycle.js';

const REFERENCE = JSON.parse(readFileSync(SCORE_REFERENCE_URL, 'utf8')).cell_cycle;
const CELL_CYCLE = methodOf('score-genes-cell-cycle');
/** The reference's phases, one character a cell: `1` G1, `2` G2M, `S` S. */
const LETTERS = Object.freeze({ G1: '1', G2M: '2', S: 'S' });

/** The share of cells two phases agree on. */
const agreement = (a, b) => [...a].filter((letter, cell) => letter === b[cell]).length / a.length;

/** Pearson's correlation of two lists of numbers. */
function correlation(a, b) {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/** A numeric obs column of Pancreas, at the app's cells. */
async function storedValues(read, key) {
  const into = target('f64', read.cells, 1);
  await fillObsValues(read.reader, key, { target: into.handoff, signal: new AbortController().signal, as: 'values' });
  return into.taken();
}

test('the cell cycle of Pancreas: Tirosh\'s lists matched by case and renamed symbol, each cell\'s phase agreeing with scanpy\'s as scanpy agrees with itself, its scores following those it stores', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  const { elements, summary, resolved, placed } = await scoreOnPancreas(CELL_CYCLE, {}, read);
  // The genes found of each list, as the reference matched them; scanpy's control size of the lists as given.
  assert.deepEqual(placed.s.genes, REFERENCE.s.found);
  assert.deepEqual(placed.g2m.genes, REFERENCE.g2m.found);
  assert.ok(placed.s.genes.includes('Cenpu'), 'MLF1IP is found under its current symbol');
  assert.equal(resolved.params.ctrl_size, Math.min(REFERENCE.s.found.length + REFERENCE.s.missing.length, REFERENCE.g2m.found.length + REFERENCE.g2m.missing.length));
  assert.equal(summary.s_genes, REFERENCE.s.found.length);
  assert.deepEqual(elements.record.value.s_genes.missing_genes, REFERENCE.s.missing);

  const { codes, categories } = elements.phase.column;
  const ours = Array.from(codes, code => LETTERS[categories[code]]).join('');
  const seeds = REFERENCE.phases;
  const withScanpy = seeds.reduce((sum, phases) => sum + agreement(ours, phases), 0) / seeds.length;
  const selfAgreement = seeds.map((phases, s) => seeds.reduce((sum, other, o) => sum + (o === s ? 0 : agreement(phases, other)), 0) / (seeds.length - 1));
  const bar = Math.min(...selfAgreement);
  t.diagnostic(`phase: ${(100 * withScanpy).toFixed(2)}% of cells as scanpy's seeds on average; one of its seeds agrees with the others on ${(100 * bar).toFixed(2)}% at least`);
  assert.ok(withScanpy >= bar, `the phases agree with scanpy's on ${withScanpy}, under its own ${bar}`);
  assert.equal(summary.g1 + summary.s + summary.g2m + summary.unscored, read.cells);

  // Pancreas stores the scores scvelo computed: the method's follow them as closely as scanpy's own scores do.
  for (const [role, key] of [['s_score', 'S_score'], ['g2m_score', 'G2M_score']]) {
    const stored = await storedValues(read, key);
    const r = correlation(elements[role].column.values, stored);
    const bar = REFERENCE.stored_correlation[key];
    t.diagnostic(`${key}: correlation ${r.toFixed(4)} with the one Pancreas stores; scanpy's over its seeds ${bar.toFixed(4)} at least`);
    assert.ok(r >= bar, `${key}: correlation ${r} with the one Pancreas stores, under scanpy's least ${bar}`);
  }
});

test('phase_agreement is the share of the runs by this seed and the seeds after it that give the cell its phase, and the summary says the range of their calls', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  const runs = [];
  for (let k = 0; k < PHASE_DRAWS; k++) runs.push(await scoreOnPancreas(CELL_CYCLE, { random_state: 4 + k }, read));
  const phases = runs.map(run => run.elements.phase.column.codes);
  const [{ elements, summary }] = runs;
  const expected = Float32Array.from({ length: read.cells }, (_, cell) => phases.filter(codes => codes[cell] === phases[0][cell]).length / PHASE_DRAWS);
  assert.deepEqual(elements.agreement.column.values, expected);
  assert.equal(summary.unsure, expected.filter(share => share < 1).length);
  assert.ok(summary.unsure > 0 && summary.unsure < read.cells / 2, `${summary.unsure} cells change phase with the draw`);
  for (const role of ['s', 'g2m']) {
    const called = runs.map(run => run.summary[role]);
    assert.deepEqual([summary[`${role}_least`], summary[`${role}_most`]], [Math.min(...called), Math.max(...called)], role);
  }
  assert.equal(elements.record.value.params.phase_draws, PHASE_DRAWS);
});

test('a run where either list has no gene in the matrix is refused, saying the genes found of each, as the matrix spells them', () => {
  const defaults = CELL_CYCLE.options.defaults();
  assert.deepEqual([defaults.s_genes, defaults.g2m_genes], [null, null], 'the lists left to Automatic, Tirosh\'s');
  const [tiroshS, tiroshG2m] = ['s_genes', 'g2m_genes'].map(key => CELL_CYCLE.options.entry(key).automatic);
  /** What the person reads on a matrix of these genes, each found one with one entry; null where the run may go. */
  const refusedOn = names => {
    const placed = Object.fromEntries([['s', tiroshS], ['g2m', tiroshG2m]].map(([role, set]) => {
      const { genes, missing } = placeList(names, set.genes);
      return [role, { genes, missing, entries: genes.length }];
    }));
    try {
      SCORE_GENES_CELL_CYCLE_KERNEL.resolve(defaults, {
        cells: 10, target_sum: 1e4, totals: { source: 'summed' },
        expression: { genes: names.length, selected: names.length, entries: 20, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
        geneLists: placed,
      });
    } catch (error) {
      assert.ok(error instanceof KernelRefusal && error.code === 'no-cycle-genes');
      // As the person reads it: the genes found, which the sentence marks for an agent, quoted.
      return plainSentence(refusalSentence(CELL_CYCLE, error));
    }
    return null;
  };
  assert.equal(refusedOn(['CENPF', 'GATA1', 'KLF1']),
    'The cell-cycle phase needs a gene of each list in the matrix it reads: of the 43 S phase genes it holds none, of the 54 G2/M phase genes 1 ("CENPF").');
  // A mouse matrix after the renames: `Jpt1` is the list's HN1, `Cenpu` its MLF1IP.
  assert.equal(refusedOn(['Gata1', 'Jpt1', 'Cenpf']),
    'The cell-cycle phase needs a gene of each list in the matrix it reads: of the 43 S phase genes it holds none, of the 54 G2/M phase genes 2 ("Cenpf, Jpt1").');
  assert.equal(refusedOn(['Cenpu', 'Gata1']),
    'The cell-cycle phase needs a gene of each list in the matrix it reads: of the 43 S phase genes it holds 1 ("Cenpu"), of the 54 G2/M phase genes none.');
  assert.equal(refusedOn(['Cenpu', 'Gata1', 'Jpt1']), null);
});
