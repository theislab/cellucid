/**
 * A Marker genes result's test and correction in scanpy's words
 * (`app/analysis/shared/rank-genes-groups.js` `SCANPY_METHODS`,
 * `SCANPY_CORRECTIONS`): one table, which the copy writes
 * `uns['rank_genes_groups']['params']` by and cellucid-python and
 * cellucid-r read as the shared `rank-genes-groups-names.json`.
 *
 * - every test and correction the Marker genes and Differential expression
 *   forms offer is a row, with a label of the form's own, and every row is
 *   offered: a choice added to the form with no scanpy name fails here, not
 *   when a person saves an AnnData;
 * - the rows are the tests the statistics run (`TEST_METHODS`);
 * - the record names each row as the table does, and refuses a test or a
 *   correction that is no row; a Wilcoxon record also says scanpy's
 *   `tie_correct` its score was computed under and its p-value convention,
 *   and the default convention is scanpy's default (`tie_correct=False`).
 *
 * That each scanpy name is the test scanpy runs under it is held by
 * `analysis-scanpy-rank-genes-parity.test.mjs` (scanpy's own numbers); that
 * the packages' copy is this table, by `shared-files-contract.test.mjs` and
 * their own tests.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { TEST_METHODS } from '../assets/js/app/analysis/operations/gene-statistics.js';
import { SCANPY_CORRECTIONS, SCANPY_METHODS, SCANPY_TIE_CORRECT } from '../assets/js/app/analysis/shared/scanpy-names.js';
import { rankGenesGroupsOf } from '../assets/js/app/analysis/shared/rank-genes-groups.js';

/** A Marker genes result of two genes and one tested group, tested and corrected as given. */
function result(method, correction, pConvention = 'normal') {
  return {
    stats: {
      genes: ['CD3E', 'NKG7'],
      groups: [{ groupName: 'T', tested: true, cellCount: 3 }, { groupName: 'NK', tested: false, cellCount: 2 }],
      scoresByGroup: [[2, 1], [0, 0]],
      pValuesByGroup: [[0.01, 0.2], [Number.NaN, Number.NaN]],
      adjustedPValuesByGroup: [[0.02, 0.2], [Number.NaN, Number.NaN]],
      log2FoldChangeByGroup: [[1.5, 0.5], [0, 0]],
      pctInByGroup: [[100, 50], [0, 0]],
      pctRefByGroup: [[0, 50], [0, 0]],
    },
    metadata: { method, correction, pConvention, groupBy: 'cell_type' },
  };
}

test('every test and correction a form offers is a row of scanpy\'s names, and every row is offered', () => {
  for (const schema of [MARKER_OPTIONS, DE_OPTIONS]) {
    for (const [key, table] of [['method', SCANPY_METHODS], ['correction', SCANPY_CORRECTIONS], ['pConvention', SCANPY_TIE_CORRECT]]) {
      const choices = schema.entry(key).choices;
      assert.deepEqual(choices.map(choice => choice.value), Object.keys(table), `${schema.id} ${key}`);
      for (const choice of choices) assert.ok(typeof choice.label === 'string' && choice.label !== '', `${schema.id} ${key} ${choice.value} has a label`);
    }
  }
  assert.deepEqual(Object.keys(SCANPY_METHODS), [...TEST_METHODS]);
  // A form left as it opens writes scanpy's default record.
  for (const schema of [MARKER_OPTIONS, DE_OPTIONS]) assert.equal(SCANPY_TIE_CORRECT[schema.entry('pConvention').default], false, schema.id);
});

test('the record names each test and correction as the table does, and refuses one that is no row', () => {
  for (const [method, scanpyMethod] of Object.entries(SCANPY_METHODS)) {
    for (const [correction, scanpyCorrection] of Object.entries(SCANPY_CORRECTIONS)) {
      const { params } = rankGenesGroupsOf(result(method, correction), { matrix: 'X' });
      assert.deepEqual(params, {
        groupby: 'cell_type', reference: 'rest', method: scanpyMethod, use_raw: false, corr_method: scanpyCorrection,
        ...(method === 'wilcox' ? { tie_correct: false, cellucid_pvals: 'normal' } : {}),
      });
    }
  }
  for (const [pConvention, tieCorrect] of [['exact', true], ['normal', false], ['normal_tie', true]]) {
    const { params } = rankGenesGroupsOf(result('wilcox', 'bh', pConvention), { matrix: 'X' });
    assert.deepEqual([params.tie_correct, params.cellucid_pvals], [tieCorrect, pConvention], pConvention);
  }
  // A t-test has no tie factor: its record holds scanpy's keys only, whatever convention the form kept.
  assert.ok(!Object.hasOwn(rankGenesGroupsOf(result('ttest', 'bh', 'exact'), { matrix: 'X' }).params, 'tie_correct'));
  assert.throws(() => rankGenesGroupsOf(result('wilcox', 'bh', 'exact_mid'), { matrix: 'X' }), { code: 'scanpy-p-convention-name' });
  assert.throws(() => rankGenesGroupsOf(result('logreg', 'bh'), { matrix: 'X' }), { code: 'scanpy-method-name' });
  assert.throws(() => rankGenesGroupsOf(result('wilcox', 'holm'), { matrix: 'X' }), { code: 'scanpy-correction-name' });
  // A name every object answers to is no row either.
  assert.throws(() => rankGenesGroupsOf(result('constructor', 'bh'), { matrix: 'X' }), { code: 'scanpy-method-name' });
  assert.throws(() => rankGenesGroupsOf(result('wilcox', 'toString'), { matrix: 'X' }), { code: 'scanpy-correction-name' });
});
