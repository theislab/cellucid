/**
 * Which of two groups a number is over (`words/over-reference.js`): one rule
 * for every analysis and method that compares two. What is chosen as the
 * reference is it; where nothing is, the one named like a control, and where
 * no name says so, or a person put the categories in an order of their own,
 * the one listed first (`DataLayer.referenceAmong`). So one study says the
 * same of "disease" in all of them, and what turns one, turns every one,
 * words and sign together.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { compositionOptions } from '../assets/js/app/analysis/options/composition-options.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { runStatisticalTests } from '../assets/js/app/analysis/stats/statistical-tests.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { studyOfAmounts } from './helpers/composition-study.mjs';
import { everyCellShown } from './helpers/every-cell-shown.mjs';
import { heldCells } from './helpers/held-cells.mjs';

/** Two conditions: T cells are three times as many in the second, and the gene is higher there. */
const HEALTHY = ['healthy', 'disease'];

/** Composition's run: what it says it compared, and which way the change of the T cells goes. */
async function composition(names, listed, options = {}) {
  const { ui, run } = studyOfAmounts(sample => (sample < 6 ? {} : { T: 3 }), { condition: listed }, names);
  const { dataLayer } = ui;
  Object.assign(dataLayer.state, { ...everyCellShown(4800), pointCount: 4800 });
  Object.assign(ui, { _cellsToCount: () => null, _fieldGroups: { groups: () => dataLayer.placesOf('condition', names).map(place => ({ id: names[place], name: names[place], count: 2400 })) } });
  const { reference: taken } = ui._optionsTaken({ ...compositionOptions.defaults({}), samples: 'sample', condition: 'condition', ...options });
  ui._options = { ...compositionOptions.defaults({}), samples: 'sample', condition: 'condition', ...options };
  assert.deepEqual(names.map(category => ui.takesReferenceAgain({ field: 'condition', category })), names.map(category => (options.reference ?? '') === '' && category !== taken),
    'the form of a run applied again names the one it took where it names none, and Automatic is the other now');
  const composition = await run({ ...options, reference: taken });
  const { cautions: _of, ...about } = ui._resultAbout(composition, []);
  const over = Object.keys(Object.fromEntries(ui._resultTable({ composition }, 1).columns.map(column => [column, 1]))).find(column => column.startsWith('log2_ratio_'));
  return { words: ui._comparedWords(composition).split(',')[0].replace(/ \(6 samples\)/g, ''), reference: about.compared_with, column: over, sign: Math.sign(composition.test.log2Ratio[0]), statistic: Math.sign(composition.test.statistic[0]) };
}

/** The field of two conditions, three cells each. */
function twoConditions(names, listed) {
  const codes = Uint8Array.of(0, 0, 0, 1, 1, 1);
  return { codes, field: { key: 'condition', categories: names, codes, _categoryOrder: listed } };
}

/** Differential expression of a field's groups: the reference its form gives a run of these two. */
function severalGroups(names, listed, reference = '') {
  const { codes, field } = twoConditions(names, listed);
  const ui = Object.create(DEAnalysisUI.prototype);
  Object.assign(ui, {
    dataLayer: { ...CATEGORY_LISTING, state: { ...everyCellShown(6), pointCount: 6, obsData: { fields: [field] } }, getVariableInfo: () => field, getPages: () => [] },
    _groups: ui._holdGroups(), _counted: new Map(), _fieldFailures: new Map(),
    _fields: new Map([['condition', { codes, categories: names, groups: names.map((name, code) => ({ optionId: name, groupName: name, code, color: null })) }]]),
  });
  return ui._optionsTaken({ ...DE_OPTIONS.defaults({}), compare: 'any', field: 'condition', replicates: 'sample', reference }).reference;
}

test('of two conditions the one named like a control is the reference in every analysis, else the first listed, and an order made by hand turns them all', async () => {
  for (const [names, listed, compared, reference] of [
    [HEALTHY, null, 'disease', 'healthy'],
    // Listed A to Z, or so by the file: the name says it all the same.
    [HEALTHY, [1, 0], 'disease', 'healthy'],
    [['disease', 'healthy'], null, 'disease', 'healthy'],
    // Moved by hand: the first is the person's.
    [['ctrl', 'stim'], [1, 0], 'ctrl', 'stim'],
    // No name says it.
    [['A', 'B'], null, 'B', 'A'],
    [['A', 'B'], [1, 0], 'A', 'B'],
  ]) {
    const sign = compared === names[1] ? 1 : -1;
    assert.deepEqual(await composition(names, listed), {
      words: `${compared} against ${reference}`, reference, column: `log2_ratio_${compared}_over_${reference}`, sign, statistic: sign,
    }, 'Composition');
    assert.equal(severalGroups(names, listed), reference, 'Differential expression of several groups');

    // Detailed and Gene signature: the groups as they are listed, the reference marked.
    const dataLayer = { ...CATEGORY_LISTING, state: { pointCount: 6, obsData: { fields: [twoConditions(names, listed).field] } } };
    const values = { [names[0]]: [1, 2, 3, 2, 1], [names[1]]: [5, 6, 7, 6, 8] };
    const taken = GeneSignatureUI.prototype._referenceOf.call({ dataLayer }, 'condition', names.map(pageName => ({ pageId: `of ${pageName}`, pageName })), twoConditions(names, listed).field);
    assert.equal(taken, `of ${reference}`, 'Gene signature');
    const pages = dataLayer.placesOf('condition', names).map(place => names[place])
      .map(pageName => ({ pageId: pageName, pageName, isReference: pageName === reference, values: Float32Array.from(values[pageName]), cellCount: 5 }));
    for (const { effectSize, effectSizeType, statistic } of runStatisticalTests(pages, 'continuous_obs')) {
      assert.equal(Math.sign(effectSize), sign, effectSizeType);
      assert.ok(effectSizeType.endsWith(`(${compared} over ${reference})`), effectSizeType);
      if (effectSizeType.startsWith('Cohen')) assert.equal(Math.sign(statistic), sign);
    }
    const [{ effectSizeType: odds }] = runStatisticalTests(pages.map(page => ({ ...page, values: page.pageName === compared ? ['no', 'yes', 'yes', 'yes'] : ['no', 'no', 'no', 'yes'] })), 'categorical_obs');
    assert.equal(odds, `sample OR (${compared} over ${reference}; yes over no)`);
  }
});

test('a reference that is chosen stays it, whatever the order', async () => {
  for (const listed of [null, [1, 0]]) {
    for (const [compared, reference, sign] of [['disease', 'healthy', 1], ['healthy', 'disease', -1]]) {
      assert.deepEqual(await composition(HEALTHY, listed, { reference }), {
        words: `${compared} against ${reference}`, reference, column: `log2_ratio_${compared}_over_${reference}`, sign, statistic: sign,
      });
      assert.equal(severalGroups(HEALTHY, listed, reference), reference);
    }
  }
});

test('two pages are compared as they are listed, the one named like a control the reference, else the first', () => {
  const groups = (...names) => ['pageA', 'pageB'].map(key => DE_OPTIONS.defaultOf(key, { pages: names.map(name => ({ id: name, name })) }));
  assert.deepEqual(groups('p1', 'p2', 'p3'), ['p2', 'p1'], 'Group A over Group B');
  assert.deepEqual(groups('tumor', 'edge', 'normal tissue'), ['tumor', 'normal tissue']);
});

test('a method of two conditions names both, and its colors, or its answer where it colors no cell, say which end is which', () => {
  const comparing = METHODS.filter(method => method.options.entries.some(({ kind }) => kind === 'comparison'));
  assert.ok(comparing.length > 0);
  for (const method of comparing) {
    const entry = method.options.entries.find(({ kind }) => kind === 'comparison');
    const asked = { [entry.key]: { field: 'condition', reference: 'healthy', test: 'disease' } };
    const signed = method.outputs.filter(output => output.ends !== null);
    for (const { ends } of signed) assert.deepEqual(ends(asked), { above: 'more disease', below: 'more healthy' }, method.id);
    if (signed.length > 0) continue;
    const found = Object.fromEntries(method.summary.map(({ key }) => [key, 3]));
    assert.match(method.answer(asked, found), /in disease: 3 more .*, 3 less/, method.id);
  }
});
