/**
 * Gene signature on Compute's scores: the steps a run takes first (one
 * `compute.score-genes` a set, the analysis's options under the method's
 * names), the mounted result each step made (found by its request), and
 * the comparison of the fields at each group's cells with their statistics.
 * The scores' own arithmetic is `numerics/programs/gene-score.js`'s
 * (`numerics-gene-score.test.mjs`, the program's examples).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { SIGNATURE_OPTIONS, signatureComputes } from '../assets/js/app/analysis/options/signature-options.js';
import { analysisModeNamed } from '../assets/js/app/analysis/options/analysis-modes.js';
import { scoreElementsOf, scoreFieldIs, scoreResultOf } from '../assets/js/app/analysis/shared/signature-scores.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { withDefaults } from '../assets/js/app/actions/schema.js';
import { medianInPlace } from '../assets/js/numerics/order-stats.js';

const OPTIONS = Object.freeze({
  ...SIGNATURE_OPTIONS.defaults(),
  geneSets: [{ name: 'T cells', genes: ['CD3E', 'cd3d', 'NOPE'] }, { name: 'Empty', genes: ['NOPE2'] }, { name: 'B', genes: ['MS4A1'] }],
});

test('a run takes one gene score a set it scores, the analysis\'s options under the method\'s names and only its flavour\'s', () => {
  const mode = analysisModeNamed('signature');
  assert.equal(mode.computes, signatureComputes);
  const scored = set => set.name !== 'Empty';
  for (const [method, own] of [
    ['mean', {}], ['median', {}], ['mean_z', {}],
    ['module', { ctrl_size: 4, n_bins: 3, random_state: 7 }],
    ['ucell', { max_rank: 9 }],
  ]) {
    const steps = signatureComputes({ ...OPTIONS, method, controlSize: 4, bins: 3, seed: 7, maxRank: 9 }, scored);
    assert.deepEqual(steps.map(step => step.params.gene_list.name), ['T cells', 'B'], 'a set of which the dataset holds no gene is not scored');
    assert.deepEqual(steps[0], {
      type: 'compute.score-genes',
      params: {
        // The genes as typed: the method matches them by the one name rule.
        gene_list: { name: 'T cells', genes: ['CD3E', 'cd3d', 'NOPE'] },
        flavor: method, ...own, cells: 'all', key_added: null, if_exists: 'replace', show: false,
      },
    });
    // Every step is one the action takes as it is.
    for (const step of steps) getActionCatalog().check(step.type, step.params);
  }
  // The flavours are the method's.
  assert.deepEqual(SIGNATURE_OPTIONS.entry('method').choices.map(choice => choice.value), ['module', 'mean', 'median', 'mean_z', 'ucell']);
});

/** A mounted score result, as `computed-value.js` holds it, of a step's request. */
function mounted(id, step, key, { show = step.params.show, ifExists = step.params.if_exists } = {}) {
  return {
    id,
    method: 'score-genes',
    asked: { type: step.type, v: 1, params: withDefaults(getActionCatalog().get(step.type).params, { ...step.params, show, if_exists: ifExists }) },
    recipe: { params: { values: 'normalized_log1p' } },
    elements: [
      { slot: 'obs', key, modality: null, role: 'final', structure: 'obs.numbers', digest: 'd1', about: {} },
      { slot: 'uns', key, modality: null, role: 'final', structure: 'uns.record', digest: 'd2', about: {} },
    ],
    summary: null,
  };
}

test('a set\'s score is the result mounted with its step\'s request, whatever it asked of showing and of a name held before', () => {
  const [t, b] = signatureComputes({ ...OPTIONS, method: 'module' }, set => set.name !== 'Empty');
  const value = {
    results: [mounted('r-t', t, 'T cells', { show: true, ifExists: 'keep' }), mounted('r-b', b, 'B')],
    inputs: {},
  };
  assert.equal(scoreResultOf(value, t).id, 'r-t');
  assert.equal(scoreResultOf(value, b).id, 'r-b');
  // Scored otherwise (another seed): no result answers it.
  assert.equal(scoreResultOf(value, { ...t, params: { ...t.params, random_state: 1 } }), null);
  const { score, record, field } = scoreElementsOf(value.results[0]);
  assert.deepEqual([score.structure, record.structure, field], ['obs.numbers', 'uns.record', 'T cells']);
  assert.equal(scoreFieldIs(value, 'T cells', 'r-t'), true);
  assert.equal(scoreFieldIs(value, 'T cells', 'r-old'), false, 'another result under the name');
  assert.equal(scoreFieldIs(value, 'Gone', 'r-t'), false, 'no field of the name');
  // A modality's score is read under the name the page lists it by.
  const modal = mounted('r-m', t, 'T cells');
  modal.elements[0].modality = 'rna';
  assert.equal(scoreElementsOf(modal).field, 'rna:T cells');
});

test('the comparison reads each set\'s field at each group\'s cells, its statistics the exact ones', async () => {
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis._computeManager = null;
  const scores = Float32Array.of(0.5, NaN, -1, 2, 3.25, 0);
  const groups = [
    { pageId: 'a', pageName: 'A', cellIndices: Uint32Array.of(0, 2, 4) },
    { pageId: 'b', pageName: 'B', cellIndices: Uint32Array.of(1, 3, 5) },
  ];
  const { sets: [set] } = await analysis.signatureOfScores({
    sets: [{ name: 'S', genes: ['G1'], controlGenes: ['G2'], constantGenes: [], scores }],
    groups,
  });
  assert.deepEqual(set.pages.map(page => Array.from(page.scores)), [[0.5, -1, 3.25], [NaN, 2, 0]]);
  assert.equal(set.pages[0].cellIndices, groups[0].cellIndices);
  const exact = values => {
    const finite = values.filter(Number.isFinite);
    // Welford's running mean, in the scores' order.
    let mean = 0;
    finite.forEach((x, at) => { mean += (x - mean) / (at + 1); });
    return { count: finite.length, mean, median: medianInPlace(Float64Array.from(finite), finite.length), min: Math.min(...finite), max: Math.max(...finite) };
  };
  for (const page of set.pages) {
    const { count, mean, median, min, max } = page.statistics;
    assert.deepEqual({ count, mean, median, min, max }, exact(Array.from(page.scores)));
  }
  assert.deepEqual([set.genes, set.controlGenes, set.constantGenes], [['G1'], ['G2'], []]);
  // A group naming a cell that is not open is refused, not read past the field.
  await assert.rejects(
    analysis.signatureOfScores({ sets: [{ name: 'S', genes: [], controlGenes: [], constantGenes: [], scores }], groups: [{ pageId: 'c', pageName: 'C', cellIndices: Uint32Array.of(6) }] }),
    /Cell 6 of C is not an open cell/,
  );
  // Superseded while it summarized: nothing.
  assert.equal(await analysis.signatureOfScores({ sets: [{ name: 'S', genes: [], controlGenes: [], constantGenes: [], scores }], groups, isCurrent: () => false }), null);
});
