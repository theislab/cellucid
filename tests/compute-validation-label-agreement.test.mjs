/**
 * The method `label-agreement` (`assets/js/app/compute/methods/label-agreement.js`,
 * `kernels/label-agreement.js`, over `numerics/programs/label-agreement.js`),
 * run as the page runs it on Pancreas read by the app's reader, held to
 * `fixtures/compute/graph-tools-reference.json`
 * (`scripts/generate-graph-tools-reference.py`): two pairs of labelings
 * (`clusters` against `clusters_coarse`; `cell_type` with cells moved to
 * none and to another category, against `clusters_coarse`), the adjusted
 * Rand index and the normalised mutual information as scikit-learn's bits,
 * the cells scipy's `linear_sum_assignment` matches and the majority match,
 * the table, and every cell's flag and mask.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { readCodes } from './helpers/dataset-folder.mjs';
import { REFERENCE, elementAt, pancreas, runAlone, same } from './helpers/graph-tools-reference.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const AGREEMENT = methodOf('label-agreement');

test('labeling agreement is the method whose kernel this file validates', () => {
  assert.equal(AGREEMENT.family, 'clustering');
});

test('labeling agreement against scikit-learn and scipy on Pancreas: ARI and NMI bit for bit, the cells matched one to one and by majority, every cell\'s flag', async t => {
  const data = await pancreas(t);
  if (data === null) return;
  for (const reference of REFERENCE.agreement) {
    const labels = Int32Array.from(unpacked(reference.codes));
    const { codes: referenceCodes, categories: referenceCategories } = await readCodes(data.reader, reference.reference, REFERENCE.cells);
    assert.deepEqual(referenceCategories, reference.reference_categories);
    for (const matching of ['one-to-one', 'majority']) {
      const what = `${reference.labels} against ${reference.reference}, ${matching}`;
      const shape = {
        cells: REFERENCE.cells,
        labelings: { labels: { key: reference.labels, categories: reference.categories.length }, reference: { key: reference.reference, categories: referenceCategories.length } },
      };
      const { made } = runAlone(AGREEMENT, { labels: reference.labels, reference: reference.reference, matching }, shape, {
        labels: { key: reference.labels, parts: { codes: labels }, categories: reference.categories },
        reference: { key: reference.reference, parts: { codes: referenceCodes }, categories: referenceCategories },
      });
      assert.ok(same(made.summary.ari, reference.ari), `${what}: ARI ${made.summary.ari} where scikit-learn has ${reference.ari}`);
      assert.ok(same(made.summary.nmi, reference.nmi), `${what}: NMI ${made.summary.nmi} where scikit-learn has ${reference.nmi}`);
      const matched = matching === 'one-to-one' ? reference.one_to_one_cells : reference.majority_cells;
      assert.equal(made.summary.matched_cells, matched, `${what}: the cells matched`);
      const key = `${reference.labels}_vs_${reference.reference}_agreement`;
      const record = elementAt(made, key, 'uns').value;
      assert.deepEqual(record.contingency.$array === undefined ? record.contingency : Array.from(record.contingency.$array), reference.contingency, `${what}: the table`);
      // Each cell's flag: its reference category is its category's match; none where it lacks either.
      const flags = elementAt(made, key, 'obs').column;
      // scanpy's booleans where every cell has both labels; else a column with a mask.
      const anyMissing = labels.some((code, cell) => code < 0 || referenceCodes[cell] < 0);
      assert.equal(flags.kind, anyMissing ? 'nullable-boolean' : 'booleans', `${what}: the column's kind`);
      let agreeing = 0;
      for (let cell = 0; cell < REFERENCE.cells; cell++) {
        const missing = labels[cell] < 0 || referenceCodes[cell] < 0;
        if (anyMissing) assert.equal(flags.mask[cell], missing ? 1 : 0, `${what}: cell ${cell}'s mask`);
        if (missing) continue;
        const match = record.matched[labels[cell]];
        const agrees = match !== '' && referenceCategories[referenceCodes[cell]] === match;
        assert.equal(flags.values[cell], agrees ? 1 : 0, `${what}: cell ${cell}'s flag`);
        if (agrees) agreeing++;
      }
      assert.equal(agreeing, matched, `${what}: the cells flagged are the cells matched`);
    }
  }
});

test('agreement of labelings no cell holds both of: the numbers finite, every flag missing, a note saying why', () => {
  const labels = Int32Array.of(0, -1, 1);
  const reference = Int32Array.of(-1, 0, -1);
  const { made } = runAlone(AGREEMENT, { labels: 'a', reference: 'b' }, { cells: 3, labelings: { labels: { key: 'a', categories: 2 }, reference: { key: 'b', categories: 1 } } }, {
    labels: { key: 'a', parts: { codes: labels }, categories: ['x', 'y'] },
    reference: { key: 'b', parts: { codes: reference }, categories: ['u'] },
  });
  assert.equal(made.summary.cells, 0);
  assert.equal(made.summary.agreeing, 0);
  assert.deepEqual(Array.from(elementAt(made, 'a_vs_b_agreement', 'obs').column.mask), [1, 1, 1]);
  assert.match(AGREEMENT.notes(made.summary).join(' '), /No cell has both labels/);
});
