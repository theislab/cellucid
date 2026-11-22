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
 *   correction that is no row.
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
import { SCANPY_CORRECTIONS, SCANPY_METHODS, rankGenesGroupsOf } from '../assets/js/app/analysis/shared/rank-genes-groups.js';

/** A Marker genes result of two genes and one tested group, tested and corrected as given. */
function result(method, correction) {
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
    metadata: { method, correction, groupBy: 'cell_type' },
  };
}

test('every test and correction a form offers is a row of scanpy\'s names, and every row is offered', () => {
  for (const schema of [MARKER_OPTIONS, DE_OPTIONS]) {
    for (const [key, table] of [['method', SCANPY_METHODS], ['correction', SCANPY_CORRECTIONS]]) {
      const choices = schema.entry(key).choices;
      assert.deepEqual(choices.map(choice => choice.value), Object.keys(table), `${schema.id} ${key}`);
      for (const choice of choices) assert.ok(typeof choice.label === 'string' && choice.label !== '', `${schema.id} ${key} ${choice.value} has a label`);
    }
  }
  assert.deepEqual(Object.keys(SCANPY_METHODS), [...TEST_METHODS]);
});

test('the record names each test and correction as the table does, and refuses one that is no row', () => {
  for (const [method, scanpyMethod] of Object.entries(SCANPY_METHODS)) {
    for (const [correction, scanpyCorrection] of Object.entries(SCANPY_CORRECTIONS)) {
      const { params } = rankGenesGroupsOf(result(method, correction), { matrix: 'X' });
      assert.deepEqual(params, { groupby: 'cell_type', reference: 'rest', method: scanpyMethod, use_raw: false, corr_method: scanpyCorrection });
    }
  }
  assert.throws(() => rankGenesGroupsOf(result('logreg', 'bh'), { matrix: 'X' }), /tested with 'logreg' has no scanpy name/);
  assert.throws(() => rankGenesGroupsOf(result('wilcox', 'holm'), { matrix: 'X' }), /corrected with 'holm' has no scanpy name/);
  // A name every object answers to is no row either.
  assert.throws(() => rankGenesGroupsOf(result('constructor', 'bh'), { matrix: 'X' }), /tested with 'constructor' has no scanpy name/);
  assert.throws(() => rankGenesGroupsOf(result('wilcox', 'toString'), { matrix: 'X' }), /corrected with 'toString' has no scanpy name/);
});
