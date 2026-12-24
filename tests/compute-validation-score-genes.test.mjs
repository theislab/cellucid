/**
 * `score-genes` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/score-genes.js`, its program
 * `numerics/programs/gene-score.js`), on Pancreas read by the app's reader,
 * against `fixtures/compute/score-genes-reference.json`
 * (`scripts/generate-score-genes-reference.py`: scanpy 1.11.5, numpy and
 * scipy on the values the app makes of the same counts), by the bars of the
 * methods' decision record:
 *
 * - the module score equal to scanpy's `tl.score_genes` to float rounding
 *   where every bin a gene of the list falls in holds at most the control
 *   size (the controls are then every gene of those bins, whatever draws
 *   them): each score within 2^-20 of scanpy's, the rounding of two means
 *   to float32 and of the sums' orders;
 * - at scanpy's control size of 50, within scanpy's own spread over 20
 *   seeds: the root mean square of the score's distance from the mean of
 *   scanpy's 20 no more than the largest distance of one scanpy seed from
 *   the mean of the other 19;
 * - the mean, the median and the mean z-score within 2^-20 of numpy's (sums
 *   in single and double precision), UCell within one float32 rounding of
 *   the numpy transcription of its package's `u_stat`;
 * - a list matched by the one name rule (by case; a name the matrix does
 *   not hold left out and recorded), the values left to Automatic (counts
 *   log-normalised, as each run here is asked), the record of what was scored, the
 *   refusal of a list of which the matrix holds no gene, in its method's
 *   words.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SCORE_GENES_KERNEL } from '../assets/js/app/compute/kernels/score-genes.js';
import '../assets/js/app/compute/kernels/index.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { skipAbsentDataset } from './helpers/dataset-folder.mjs';
import { SCORE_REFERENCE_URL, pancreas, scoreOnPancreas } from './helpers/score-pancreas.mjs';

const REFERENCE = JSON.parse(readFileSync(SCORE_REFERENCE_URL, 'utf8'));
const SCORE_GENES = methodOf('score-genes');
/** The reference's list, asked as a person may type it: by another case, with a name the matrix does not hold. */
const ASKED = { name: 'Endocrine', genes: [REFERENCE.list[0].toLowerCase(), ...REFERENCE.list.slice(1), 'NOTAGENE'] };
/** Two means rounded to float32 and sums in other orders: a score's distance from a reference in float64. */
const ROUNDING = 2 ** -20;

/** The largest distance between a score and a reference, a missing value equal only to another. */
function largestDistance(ours, theirs) {
  let most = 0;
  for (let cell = 0; cell < theirs.length; cell++) {
    const reference = theirs[cell] ?? NaN;
    if (Number.isNaN(reference) && Number.isNaN(ours[cell])) continue;
    most = Math.max(most, Math.abs(ours[cell] - reference) / Math.max(1, Math.abs(reference)));
  }
  return most;
}

/** The score `elements` hold, and the record. */
const scoreOf = elements => ({ score: elements.score.column.values, record: elements.record.value });

test('the module score of Pancreas is scanpy\'s to float rounding where the controls are every gene of the list\'s bins, and within scanpy\'s spread over 20 seeds at its control size', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  const exact = REFERENCE.module.exact;
  const all = await scoreOnPancreas(SCORE_GENES, { gene_list: ASKED, flavor: 'module', ctrl_size: exact.ctrl_size, n_bins: exact.n_bins }, read);
  const ours = scoreOf(all.elements);
  const distance = largestDistance(ours.score, exact.scores);
  t.diagnostic(`exact controls: largest distance ${distance.toExponential(2)}, ${ours.record.control_genes.length} controls`);
  assert.ok(distance <= ROUNDING, `the score is ${distance} from scanpy's`);
  // The list as found: by case, the name the matrix does not hold left out and recorded.
  assert.deepEqual(ours.record.genes, REFERENCE.list);
  assert.deepEqual(ours.record.missing_genes, ['NOTAGENE']);
  assert.equal(all.summary.missing, 1);
  assert.equal(all.summary.controls, ours.record.control_genes.length);

  const seeded = REFERENCE.module.seeds;
  const usual = await scoreOnPancreas(SCORE_GENES, { gene_list: ASKED, flavor: 'module' }, read);
  const score = scoreOf(usual.elements).score;
  let squares = 0;
  for (let cell = 0; cell < score.length; cell++) squares += (score[cell] - seeded.mean[cell]) ** 2;
  const apart = Math.sqrt(squares / score.length);
  const bar = Math.max(...seeded.apart);
  t.diagnostic(`scanpy's control size: ${apart.toFixed(5)} from scanpy's mean over ${seeded.seeds} seeds; one of its seeds from the others' up to ${bar.toFixed(5)}`);
  assert.ok(apart <= bar, `the score lies ${apart} from scanpy's mean over its seeds, past its own spread ${bar}`);
  assert.deepEqual(usual.resolved.params.gene_list, { name: 'Endocrine', genes: REFERENCE.list });
  assert.equal(usual.resolved.seed, 0);
});

test('the mean, the median, the mean z-score and UCell of Pancreas are numpy\'s', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  for (const flavor of ['mean', 'median', 'mean_z']) {
    const { elements, summary } = await scoreOnPancreas(SCORE_GENES, { gene_list: ASKED, flavor }, read);
    const distance = largestDistance(scoreOf(elements).score, REFERENCE[flavor]);
    t.diagnostic(`${flavor}: largest distance ${distance.toExponential(2)}`);
    assert.ok(distance <= ROUNDING, `${flavor}: ${distance} from numpy's`);
    assert.equal(summary.genes, REFERENCE.list.length - (summary.constant ?? 0));
  }
  // UCell reads the counts as stored, whatever the values asked: its ranks are the counts'.
  const { elements, resolved } = await scoreOnPancreas(SCORE_GENES, { gene_list: ASKED, flavor: 'ucell', max_rank: REFERENCE.ucell.max_rank }, read);
  assert.equal(resolved.params.values, 'stored');
  const scores = scoreOf(elements).score;
  const unequal = REFERENCE.ucell.scores.filter((value, cell) => Math.fround(value) !== scores[cell]).length;
  t.diagnostic(`UCell: ${unequal} of ${scores.length} cells not numpy's float32`);
  assert.equal(unequal, 0);
});

test('a list of which the matrix holds no gene is refused in its method\'s words; one it holds is recorded by name', async t => {
  const shape = { cells: 10, target_sum: 1e4, totals: { source: 'summed' }, expression: { genes: 5, selected: 5, entries: 20, orientation: 'cells', holdsCounts: true, varAxis: 'var' } };
  const defaults = SCORE_GENES.options.defaults();
  const refused = (asked, placed) => {
    try {
      SCORE_GENES_KERNEL.resolve({ ...defaults, gene_list: asked }, { ...shape, geneLists: { genes: placed } });
    } catch (error) {
      assert.ok(error instanceof KernelRefusal);
      // As the person reads it: the set's name, which the sentence marks for an agent, quoted.
      return plainSentence(refusalSentence(SCORE_GENES, error));
    }
    return null;
  };
  assert.equal(refused({ name: 'Mito', genes: ['MT-CO1', 'MT-ND1'] }, { genes: [], missing: ['MT-CO1', 'MT-ND1'], entries: 0 }),
    'None of the 2 genes of the gene set "Mito" is a gene of the matrix it reads.');
  assert.equal(refused({ name: 'Mito', genes: [] }, { genes: [], missing: [], entries: 0 }), 'The gene set "Mito" names no gene: add the genes to score.');
  assert.equal(refused({ name: 'Mito', genes: ['MT-CO1'] }, { genes: ['MT-CO1'], missing: [], entries: 3 }), null);
  // UCell's rank cutoff, refused before a run where the list cannot fit under it.
  assert.throws(() => SCORE_GENES_KERNEL.resolve({ ...defaults, flavor: 'ucell', max_rank: 3, gene_list: { name: 'S', genes: ['a', 'b', 'c', 'd', 'e'] } },
    { ...shape, geneLists: { genes: { genes: ['a', 'b', 'c', 'd', 'e'], missing: [], entries: 9 } } }), error => error instanceof KernelRefusal && error.code === 'max-rank'
      && /UCell's rank cutoff \(3, at most the genes of the matrix\) must be more than half of one more than the list's 5 genes/.test(refusalSentence(SCORE_GENES, error)));
});

test('Automatic values are counts normalized and log1p, and any other matrix as stored; the named ones as named, the normalized refused where there are no counts', () => {
  const totals = { source: 'stored', key: 'total_counts' };
  const list = { genes: ['a'], missing: [], entries: 1 };
  /** The values a method's recipe holds of a matrix. */
  const valuesOf = (id, values, holdsCounts) => {
    const method = methodOf(id);
    const { params } = method.kernel.resolve({ ...method.options.defaults(), ...(id === 'score-genes' ? { gene_list: { name: 'S', genes: ['a'] } } : {}), ...(values === null ? {} : { values }) }, {
      cells: 10, target_sum: 1e4, totals, geneLists: { genes: list, s: list, g2m: list },
      expression: { genes: 5, selected: 5, entries: 20, orientation: 'cells', holdsCounts, varAxis: 'var' },
    });
    return { values: params.values, target_sum: params.target_sum, totals: params.totals };
  };
  const stored = { values: 'stored', target_sum: undefined, totals: undefined };
  for (const id of ['score-genes', 'score-genes-cell-cycle']) {
    assert.deepEqual(valuesOf(id, null, true), { values: 'normalized_log1p', target_sum: 1e4, totals }, id);
    for (const holdsCounts of [false, null]) assert.deepEqual(valuesOf(id, null, holdsCounts), stored, id);
    assert.deepEqual(valuesOf(id, 'stored', true), stored, id);
    assert.deepEqual(valuesOf(id, 'normalized', true), { values: 'normalized', target_sum: 1e4, totals }, id);
    assert.deepEqual(valuesOf(id, 'log1p', true), { ...stored, values: 'log1p' }, id);
    assert.throws(() => valuesOf(id, 'normalized', false), { code: 'needs-counts' });
  }
  // The sentence of the methods text names them, once a run resolved them.
  const said = params => methodOf('score-genes-cell-cycle').sentence(params, null);
  assert.equal(said({ values: 'normalized_log1p', target_sum: 1e4 }), 'Scored the cell cycle of values normalized to 10,000 · log1p');
  assert.equal(said({ values: 'stored' }), 'Scored the cell cycle of the values as stored');
  assert.equal(said({ values: 'auto' }), 'Scored the cell cycle');
});
