/**
 * The method `label-propagation` (`assets/js/app/compute/methods/label-propagation.js`,
 * `kernels/label-propagation.js`, over `numerics/programs/codes-subset.js`
 * and `label-spreading.js`), run as the page runs it on Pancreas read by the
 * app's reader, held to `fixtures/compute/graph-tools-reference.json`
 * (`scripts/generate-graph-tools-reference.py`): `clusters` with four cells
 * in five left unlabelled and a category read as no label, against
 * scikit-learn's `LabelSpreading` handed the stored graph: its step count at
 * alpha 0.2 (it stops early) and 0.99 (all 30), every reached cell's label,
 * its confidence within float32's rounding of scikit-learn's share, and each
 * labelled cell its own label and share with Keep the labels given. And the
 * method's recipe, keys and refusals in its words.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import '../assets/js/app/compute/kernels/index.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { REFERENCE, elementAt, pancreas, runAlone } from './helpers/graph-tools-reference.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const PROPAGATION = methodOf('label-propagation');

test('label propagation is the method whose kernel this file validates', () => {
  assert.equal(PROPAGATION.family, 'clustering');
});

test('label propagation: its recipe records the labeling, the categories read as no label, alpha and scikit-learn\'s stop; its keys follow the labeling', () => {
  const shape = {
    cells: 200, entriesMost: 1800, labelings: { labels: { key: 'cell_type', categories: 4 } },
    categories: { field: 'cell_type', categories: ['Unknown'], codes: [3], cells: [20], all: ['T', 'B', 'NK', 'Unknown'] },
  };
  const asked = { ...PROPAGATION.options.defaults(), labels: 'cell_type', unlabeled: { field: 'cell_type', categories: ['Unknown'] } };
  assert.deepEqual(PROPAGATION.kernel.resolve(asked, shape).params, {
    labels: 'cell_type', unlabeled: { field: 'cell_type', categories: ['Unknown'] }, alpha: 0.2, keep_labels: true, max_iter: 30, tol: 1e-3,
  });
  assert.deepEqual(keysAt(PROPAGATION, { params: { ...asked, ...PROPAGATION.kernel.resolve(asked, shape).params } }).written, {
    labels: 'cell_type_propagated', confidence: 'cell_type_propagated_confidence',
  });
  // Categories of another field than the labels carried over are refused in the method's words.
  assert.throws(() => PROPAGATION.kernel.resolve({ ...asked, unlabeled: { field: 'sample', categories: ['x'] } }, { ...shape, categories: { ...shape.categories, field: 'sample' } }), error => {
    assert.ok(error instanceof KernelRefusal && error.code === 'unlabeled-field');
    assert.match(plainSentence(refusalSentence(PROPAGATION, error)), /are of "sample", and the labels carried over are "cell_type"/);
    return true;
  });
  assert.throws(() => PROPAGATION.kernel.resolve(asked, { ...shape, labelings: { labels: null } }), error => error.code === 'no-labels');
});

test('label propagation against scikit-learn\'s LabelSpreading on Pancreas: the steps, each reached cell\'s label and confidence, the labels given kept', async t => {
  const data = await pancreas(t);
  if (data === null) return;
  const reference = REFERENCE.propagation;
  const codes = Int32Array.from(unpacked(reference.codes));
  const { categories } = reference;
  const unlabeledCode = categories.indexOf(reference.unlabeled);
  const placed = { field: reference.labels, categories: [reference.unlabeled], codes: [unlabeledCode], cells: [codes.filter(code => code === unlabeledCode).length], all: categories };
  const shape = { cells: REFERENCE.cells, entriesMost: data.entries, labelings: { labels: { key: reference.labels, categories: categories.length } }, categories: placed };
  const inputs = {
    labels: { key: reference.labels, parts: { codes }, categories },
    unlabeled: { key: reference.labels, parts: { codes } },
    graph: { key: 'connectivities', parts: data.graph },
  };
  const kept = categories.filter(category => category !== reference.unlabeled);
  for (const run of reference.runs) {
    for (const keep of [false, true]) {
      const what = `alpha ${run.alpha}, keep_labels ${keep}`;
      const { made } = runAlone(PROPAGATION, { labels: reference.labels, unlabeled: { field: reference.labels, categories: [reference.unlabeled] }, alpha: run.alpha, keep_labels: keep }, shape, inputs);
      assert.equal(made.summary.steps, run.n_iter, `${what}: scikit-learn's steps`);
      assert.equal(made.summary.converged, run.n_iter < reference.max_iter, `${what}: settled`);
      const labels = elementAt(made, `${reference.labels}_propagated`).column;
      const confidence = elementAt(made, `${reference.labels}_propagated_confidence`).column.values;
      assert.deepEqual(labels.categories, kept, `${what}: the categories, but the one read as no label`);
      const [wantLabels, largest, own] = [unpacked(run.labels), unpacked(run.largest), unpacked(run.own)];
      let filled = 0;
      for (let cell = 0; cell < REFERENCE.cells; cell++) {
        const label = labels.codes[cell] < 0 ? -1 : categories.indexOf(kept[labels.codes[cell]]);
        if (wantLabels[cell] < 0) {
          assert.equal(label, -1, `${what}: cell ${cell} is reached by no labelled cell`);
          assert.ok(Number.isNaN(confidence[cell]));
          continue;
        }
        const given = codes[cell] >= 0 && codes[cell] !== unlabeledCode;
        if (!given) filled++;
        const [wantLabel, share] = keep && given ? [codes[cell], own[cell]] : [wantLabels[cell], largest[cell]];
        assert.equal(label, wantLabel, `${what}: cell ${cell}'s label`);
        assert.ok(Math.abs(confidence[cell] - share) <= 2 ** -24 * share, `${what}: cell ${cell}'s confidence ${confidence[cell]} where scikit-learn has ${share}`);
      }
      assert.equal(made.summary.filled, filled, `${what}: the cells filled`);
    }
  }
});
