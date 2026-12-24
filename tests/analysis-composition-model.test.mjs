/**
 * Composition by a linear model of the shares, held to propeller (speckle
 * 1.10.0) and limma 3.66.0
 * (`fixtures/analysis/propeller-reference.json`, made by
 * `scripts/generate-propeller-reference.R`):
 *
 * - two conditions, more, pairs, fields adjusted for, few types, a type
 *   without cells, in some of the pairs or of one share, a number of the
 *   samples, with the line over it (`stats/composition-tests.js`);
 * - the moderation alone (`numerics/linear-models/limma-robust.js`
 *   `eBayesRobust`) of few rows and many, rows of one value and missing values.
 *
 * And what no reference says: samples of any size with the same shares are
 * the same, and why a design has no test.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analysisActions } from '../assets/js/app/actions/definitions/analysis.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import compositionBars from '../assets/js/app/analysis/plots/types/composition-bars.js';
import compositionStrips from '../assets/js/app/analysis/plots/types/composition-strips.js';
import { compositionLeftOut } from '../assets/js/app/analysis/stats/composition-words.js';
import { restoredResultPayload } from '../assets/js/app/analysis/shared/analysis-result-checks.js';
import { createResultEnvelope } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { cautionsOf } from '../assets/js/app/analysis/shared/result-facts.js';
import test from 'node:test';

import { NO_CELLS, NO_VARIATION, ONLY_TYPE, TOO_FEW_PAIRS, isTested, lineAlong, testComposition } from '../assets/js/app/analysis/stats/composition-tests.js';
import { describeShareModel } from '../assets/js/app/analysis/stats/composition-words.js';
import { LIMMA_REFUSALS, LIMMA_ROW, limmaRowAt, limmaWorkLength, lmFit } from '../assets/js/numerics/linear-models/limma.js';
import { eBayesRobust, squeezeVarRobustMomentLength, squeezeVarRobustWorkLength } from '../assets/js/numerics/linear-models/limma-robust.js';
import { ascendingOrderScratch } from '../assets/js/numerics/numeric-order.js';
import { studyOfAmounts, studyOfShares } from './helpers/composition-study.mjs';
import { goldenCodeOf } from './helpers/golden-code.mjs';
import { foldOfLog2 } from '../assets/js/app/analysis/shared/number-utils.js';
import { fieldCategoryCss } from '../assets/js/app/utils/category-state.js';

const reference = JSON.parse(readFileSync(new URL('./fixtures/analysis/propeller-reference.json', import.meta.url), 'utf8'));
const numberOf = value => (value === null ? NaN : value === 'Infinity' ? Infinity : value);

/** Within a relative 1e-8, or both not a number, or both the same infinity. */
function close(actual, expected, label) {
  const wanted = numberOf(expected);
  if (Object.is(actual, wanted) || actual === wanted) return;
  assert.ok(Math.abs(actual - wanted) <= 1e-8 * Math.max(Math.abs(wanted), 1e-4), `${label}: ${actual} is not ${wanted}`);
}

/** A case of the fixture as `testComposition` takes it. */
const inputOf = ({ types, samples, counts, condition, donor, fields, method }) => ({
  counts: Uint32Array.from(counts), typeCount: types, unitCount: samples, samples: true, method, correction: /** @type {const} */ ('bh'),
  conditionOfUnit: Int32Array.from(condition), conditionCount: Math.max(...condition) + 1,
  ...(donor === null ? {} : { unitSample: Int32Array.from(donor), paired: true }),
  covariates: fields.map(({ name, categorical, values }) => ({ name, ofUnit: categorical ? Int32Array.from(values) : Float64Array.from(values), ...(categorical ? { categories: ['0', '1'] } : {}) })),
});

test('a type\'s share is tested as propeller tests it: two conditions, more, pairs, and fields adjusted for', () => {
  assert.ok(reference.shares.some(({ donor }) => donor !== null) && reference.shares.some(({ fields }) => fields.length === 2));
  for (const kase of reference.shares) {
    const out = testComposition(inputOf(kase));
    const { expected } = kase;
    expected.types.forEach((type, row) => {
      const label = `${kase.name}, type ${type}`;
      close(out.statistic[type], expected.statistic[row], `${label}: statistic`);
      close(out.pValue[type], expected.pValue[row], `${label}: p`);
      close(out.adjustedP[type], expected.fdr[row], `${label}: adjusted p`);
      if (expected.pairs !== undefined) assert.equal(out.pairsTested[type], expected.pairs[row], `${label}: its pairs`);
    });
    for (let type = 0; type < kase.types; type++) {
      if (expected.types.includes(type)) continue;
      const why = expected.still?.includes(type) ? NO_VARIATION : kase.donor === null ? NO_CELLS : TOO_FEW_PAIRS;
      assert.deepEqual([out.typeTest[type], out.pValue[type], out.adjustedP[type]], [why, NaN, NaN], `${kase.name}: type ${type} is not tested`);
    }
    const kind = `${Math.max(...kase.condition) > 1 ? 'F-test' : 't-test'}${kase.donor !== null ? ' (paired)' : ''}`;
    const [tests, sharing] = [expected.types.map(type => out.typeTest[type]), out.model.shared?.types ?? 0];
    assert.deepEqual([out.test, new Set(tests), sharing], expected.types.length < 3 ? [kind, new Set([kind]), 0] : [`Moderated ${kind}`, new Set([`Moderated ${kind}`]), expected.types.length],
      `${kase.name}: two types share no variance`);
    assert.deepEqual(out.model.adjusted, kase.fields.map(({ name }) => name));
  }
});

test('with a reference each other condition is compared with it in the one model of them all', () => {
  const several = reference.shares.filter(({ condition }) => Math.max(...condition) > 1);
  for (const design of [({ fields, donor }) => fields.length === 0 && donor === null, ({ fields }) => fields.length > 0, ({ donor }) => donor !== null, ({ expected }) => expected.pairs !== undefined]) assert.ok(several.some(design));
  for (const kase of several) {
    const input = inputOf(kase);
    const plain = testComposition(input);
    const { against, ...overall } = testComposition({ ...input, reference: true });
    assert.deepEqual({ ...overall, against: null }, plain, `${kase.name}: whether any differs is the same question as without a reference`);
    const name = `Moderated t-test${kase.donor === null ? '' : ' (paired)'}`;
    const ofTypes = plain.typeTest.map(test => (isTested(test) ? name : test));
    assert.deepEqual(against.map(({ condition, test: named, typeTest }) => [condition, named, typeTest]), [[1, name, ofTypes], [2, name, ofTypes]]);
    // Each is propeller's test of that contrast, its p-values corrected by themselves.
    against.forEach((one, at) => {
      const expected = kase.expected.against[at];
      kase.expected.types.forEach((type, row) => {
        for (const [key, theirs] of [['statistic', 'statistic'], ['pValue', 'pValue'], ['adjustedP', 'fdr'], ['difference', 'difference']]) {
          close(one[key][type], expected[theirs][row], `${kase.name}, type ${type}: ${key} of condition ${at + 1} over the first`);
        }
      });
    });
    const [first, second] = against;
    // Turned about, the second condition against the first is the same comparison read the other way.
    const turned = testComposition({ ...input, conditionOfUnit: input.conditionOfUnit.map(condition => [1, 0, 2][condition]), reference: true });
    for (const type of kase.expected.types) {
      close(turned.against[0].statistic[type], -first.statistic[type], 'the other way round');
      close(turned.against[0].pValue[type], first.pValue[type], 'the other way round: p');
      close(turned.against[1].difference[type], second.difference[type] - first.difference[type], 'the third against the second');
    }
  }
  // Of two conditions the test is the comparison.
  assert.equal(testComposition({ ...inputOf(reference.shares[0]), reference: true }).against, null);
});

test('along a number a type\'s share changes as limma finds it, across the samples and within each, and its line is that model\'s', () => {
  for (const kind of [({ donor }) => donor !== null, ({ method }) => method === 'clr', ({ fields }) => fields.length === 2, ({ expected }) => expected.pairs?.some(pairs => pairs < 6)]) assert.ok(reference.along.some(kind));
  for (const kase of reference.along) {
    const { expected } = kase;
    const out = testComposition({ ...inputOf({ ...kase, condition: new Array(kase.samples).fill(0) }), conditionCount: 1, number: { name: 'age', ofUnit: Float64Array.from(kase.number) } });
    expected.types.forEach((type, row) => {
      const label = `${kase.name}, type ${type}`;
      for (const [key, theirs] of [['statistic', 'statistic'], ['pValue', 'pValue'], ['adjustedP', 'fdr'], ['difference', 'difference']]) close(out[key][type], expected[theirs][row], `${label}: ${key}`);
      if (expected.pairs !== undefined) assert.equal(out.pairsTested[type], expected.pairs[row], `${label}: the donors holding it`);
      const { at, ...shown } = expected.lines[row];
      const drawn = lineAlong(kase.method, out.along, type, at);
      for (const part of ['line', 'low', 'high']) at.forEach((_, place) => close(drawn[part][place], shown[part][place], `${label}: ${part} at ${at[place]}`));
    });
    for (let type = 0; type < kase.types; type++) {
      if (!expected.types.includes(type)) assert.deepEqual([Number.isNaN(out.pValue[type]), lineAlong(kase.method, out.along, type, [1])], [true, null], `${kase.name}: type ${type} is not tested`);
    }
    assert.equal(out.test, `${kase.types < 3 ? 't' : 'Moderated t'}-test${kase.donor === null ? '' : ' (paired)'}`);
  }
});

test('variances are moderated as limma\'s robust eBayes moderates them: few rows, many, rows of one value, missing values', () => {
  for (const { name, rows, samples, values, design, columns, tested, expected } of reference.moderation) {
    const work = new Float64Array(limmaWorkLength(rows, samples, columns));
    const { order, keys } = ascendingOrderScratch(rows);
    const scratch = { robust: new Float64Array(squeezeVarRobustWorkLength(rows)), moment: new Float64Array(squeezeVarRobustMomentLength(rows)), order: new Uint32Array(order), keys: new Uint32Array(keys) };
    lmFit(Float64Array.from(values, numberOf), rows, samples, Float64Array.from(design), columns, tested, work, { coefficients: tested > 1 ? new Float64Array(rows * tested) : null });
    eBayesRobust(work, rows, tested, scratch);
    for (const [row, key] of [[tested > 1 ? 'F' : 't', 'statistic'], ['pValue', 'pValue'], ['dfPriorOwn', 'dfPrior'], ['s2Prior', 's2Prior'], ['s2Post', 's2Post']]) {
      expected[key].forEach((value, at) => close(work[limmaRowAt(LIMMA_ROW[row], rows) + at], value, `${name}: ${key} of row ${at}`));
    }
  }
  // Every row of one value, its residual exactly 0 as `fitShares` hands it: no variance to share.
  const still = new Float64Array(limmaWorkLength(12, 6, 2));
  lmFit(new Float64Array(72), 12, 6, Float64Array.from({ length: 12 }, (_, at) => (at % 2 === 0 || at > 6 ? 1 : 0)), 2, 1, still);
  const { order, keys } = ascendingOrderScratch(12);
  assert.throws(() => eBayesRobust(still, 12, 1, { robust: new Float64Array(squeezeVarRobustWorkLength(12)), moment: new Float64Array(squeezeVarRobustMomentLength(12)), order: new Uint32Array(order), keys: new Uint32Array(keys) }),
    { name: 'KernelRefusal', code: LIMMA_REFUSALS.noPriorVariance });
});

test('the same shares in samples of any size are the same: a rare type is not called different for being counted in fewer cells', () => {
  // 8,000 cells a sample against 800, every sample with the same shares, the rarest in ten cells of the large and one of the small.
  const shares = [[4000, 400], [2500, 250], [1490, 149], [10, 1]];
  const conditionOfUnit = Int32Array.of(0, 0, 0, 0, 1, 1, 1, 1);
  const wobble = [1, 1.1, 0.9, 1, 1, 0.9, 1.1, 1];
  const counts = Uint32Array.from(shares.flatMap(([large, small], type) => Array.from(conditionOfUnit, (condition, unit) => (type === 0 ? Math.round((condition === 0 ? large : small) * wobble[unit]) : condition === 0 ? large : small))));
  for (const method of ['logit', 'clr']) {
    const { pValue, difference } = testComposition({ counts, typeCount: 4, unitCount: 8, conditionOfUnit, conditionCount: 2, samples: true, method, correction: 'bh' });
    for (let type = 0; type < 4; type++) {
      assert.ok(Math.abs(difference[type]) < 1e-3, `${method}: type ${type} differs by ${difference[type]}`);
      assert.ok(pValue[type] > 0.9, `${method}: type ${type} has p ${pValue[type]}`);
    }
  }
  // Every sample the same: nothing tells chance from a difference, no type is tested, and each says why. By the ranks of
  // several conditions alike; of two every order of tied ranks is as likely, and the p is 1.
  const alikeBy = (method, conditions) => testComposition({ counts: Uint32Array.from(shares.flatMap(([large]) => new Array(6).fill(large))), typeCount: 4, unitCount: 6, conditionOfUnit: Int32Array.from({ length: 6 }, (_, unit) => unit % conditions), conditionCount: conditions, samples: true, method, correction: 'bh' });
  for (const [method, conditions] of /** @type {const} */ ([['logit', 2], ['clr', 2], ['logit', 3], ['rank', 3]])) {
    const { pValue, typeTest } = alikeBy(method, conditions);
    assert.ok(pValue.every(Number.isNaN) && typeTest.every(why => why === NO_VARIATION && !isTested(why)), `${method}: ${typeTest.join(', ')}`);
  }
  assert.deepEqual([...alikeBy('rank', 2).pValue], [1, 1, 1, 1]);
});

test('what the samples cannot answer is said by a code, and the shares are counted all the same', () => {
  const counts = Uint32Array.of(40, 50, 45, 80, 85, 90, 60, 50, 55, 20, 15, 10, 30, 20, 25, 35, 30, 25);
  const input = { counts, typeCount: 3, unitCount: 6, conditionCount: 2, samples: true, method: /** @type {const} */ ('logit'), correction: /** @type {const} */ ('bh') };
  const halves = Int32Array.of(0, 0, 0, 1, 1, 1);
  const sex = { name: 'sex', ofUnit: Int32Array.of(0, 1, 0, 1, 0, 1), categories: ['f', 'm'] };
  const site = { name: 'site', ofUnit: halves, categories: ['x', 'y'] };

  const adjusted = testComposition({ ...input, conditionOfUnit: halves, covariates: [sex] });
  assert.deepEqual([adjusted.refusal, adjusted.model.adjusted, [...adjusted.unitsPerCondition]], [null, ['sex'], [3, 3]]);
  // A sample without a value of a field is in neither the test nor the means beside it.
  const unknown = testComposition({ ...input, conditionOfUnit: halves, covariates: [{ ...sex, ofUnit: Int32Array.of(0, 1, 0, 1, 0, -1) }] });
  assert.deepEqual([[...unknown.unitsPerCondition], unknown.model.withoutValue], [[3, 2], 1]);
  assert.ok(Math.abs(unknown.meanProportion[1] - (80 / 135 + 85 / 130) / 2) < 1e-12);

  const refusalOf = more => testComposition({ ...input, conditionOfUnit: halves, ...more }).refusal;
  assert.deepEqual(refusalOf({ covariates: [sex, site] }), { code: 'confounded', fields: ['site'], one: { group: 0, field: 'site', category: 'x' } });
  // Whatever the test: two conditions of which one has a single sample have none, and of several that one is left out by its name.
  for (const [method, name] of /** @type {const} */ ([['logit', 'Moderated F-test'], ['clr', 'Moderated F-test'], ['rank', 'Kruskal-Wallis']])) {
    const one = testComposition({ ...input, method, conditionOfUnit: Int32Array.of(0, 1, 1, 1, 1, 1) });
    assert.deepEqual([one.refusal, one.test, [...one.unitsPerCondition]], [{ code: 'few-samples', units: [1, 5], needs: 2 }, 'none', [1, 5]], method);
    assert.ok(one.pValue.every(Number.isNaN) && one.typeTest.every(why => !isTested(why)) && one.meanProportion.every(Number.isFinite), method);
    const three = testComposition({ ...input, method, conditionCount: 3, conditionOfUnit: Int32Array.of(0, 0, 0, 1, 1, 2) });
    assert.deepEqual([three.leftOut, [...three.unitsPerCondition], three.test, three.refusal], [[2], [3, 2, 0], name, null]);
    assert.ok(Number.isNaN(three.meanProportion[2]) && three.typeTest.every(isTested), method);
    assert.deepEqual(compositionLeftOut({ conditions: ['old', 'young', 'fetal'], asked: [], test: three }), ['Fetal left out: fewer than 2 samples'], method);
    // R 4.5.3's kruskal.test of the five samples compared.
    if (method === 'rank') [0.08326451666355056, 0.08326451666355056, 0.1386406338132209].forEach((p, type) => close(three.pValue[type], p, `type ${type}`));
  }
  // A type that is every cell has no share to compare, and says so by every test.
  for (const method of /** @type {const} */ (['logit', 'clr', 'rank'])) {
    for (const samples of [true, false]) {
      const alone = testComposition({ ...input, method, samples, conditionOfUnit: halves, counts: counts.map((count, at) => (at < 6 ? count : 0)) });
      assert.deepEqual([alone.typeTest, [...alone.pValue]], [[ONLY_TYPE, NO_CELLS, NO_CELLS], [NaN, NaN, NaN]], `${method}, ${samples ? 'samples' : 'cells'}`);
    }
  }
  // The one left out is compared with no reference; a reference of one sample has nothing compared with it. Whatever the test.
  for (const method of /** @type {const} */ (['logit', 'clr', 'rank'])) {
    const withReference = codes => testComposition({ ...input, method, conditionCount: 3, conditionOfUnit: Int32Array.from(codes), reference: true });
    assert.deepEqual(withReference([0, 0, 0, 1, 1, 2]).against.map(({ condition }) => condition), [1], method);
    const lone = withReference([0, 1, 1, 1, 2, 2]);
    assert.deepEqual([lone.refusal, lone.against, lone.test], [{ code: 'few-of-reference', units: [1, 3, 2] }, null, 'none'], method);
  }
  assert.throws(() => testComposition({ ...input, method: 'rank', conditionOfUnit: halves, covariates: [sex] }), { code: 'composition-covariates' });
});

test('a run takes the fields it adjusts for from the cells it counts, and refuses one the samples cannot answer by its name', async () => {
  const { ui, run, reads, donors } = studyOfShares();
  const plain = await run({});
  const adjusted = await run({ adjustFor: ['sex', 'age'] });
  assert.deepEqual([plain.test.model.adjusted, adjusted.test.model.adjusted], [[], ['sex', 'age']]);
  assert.ok(adjusted.test.pValue[0] < plain.test.pValue[0], 'the sexes differ by more than the conditions: taken out, less is left to chance');
  assert.deepEqual([...adjusted.counts], [...plain.counts]);
  assert.equal(ui._resultAbout(adjusted, new Array(12).fill(40)).test, 'Moderated t-test of logit proportions, adjusted for sex and age');

  // Sizes of clones grow with the cells read of a sample: said with a test of them, whoever cut them from the number.
  const said = async options => ui._resultLimits(await run(options)).filter(({ label }) => label === 'Clone sizes').map(({ tone }) => tone);
  assert.deepEqual(await said({}), []);
  ui.dataLayer.state.obsData.fields.push({ ...ui.dataLayer.obsFieldOf('cell_type'), key: 'expanded', _operation: { type: 'cut', edges: [1] }, _sourceField: { sourceKey: 'clone_size' } });
  assert.deepEqual([await said({ cellTypes: 'expanded' }), await said({ cellTypes: 'expanded', condition: '' })], [['warning'], []]);
  // An agent reads it with the result.
  assert.match(cautionsOf(ui._resultSay({ composition: await run({ cellTypes: 'expanded' }) }).facts).join(' '), /Clones/);

  await assert.rejects(run({ adjustFor: ['site'] }), { code: 'samples-confounded', message: /site/ });
  await assert.rejects(run({ adjustFor: ['phase'] }), { code: 'samples-field-differs', message: /S0.*phase/ });

  // Ranks take no field: said above Run where they were chosen first, and nothing without a test across samples.
  Object.assign(ui, { _openCells: () => null, _covariateRefusal: () => null });
  const asked = { cellTypes: 'cell_type', samples: 'sample', condition: 'condition', onlyTypes: { mode: 'all' }, method: 'rank', adjustFor: ['sex'] };
  assert.match(ui._getRunBlocker(asked).asSet, /^Ranks adjust for nothing\. /);
  for (const other of [{ method: 'logit' }, { adjustFor: null }, { samples: '' }]) assert.equal(ui._getRunBlocker({ ...asked, ...other }), null);

  // Without a test across samples nothing is adjusted for, and nothing more is read.
  reads.length = 0;
  assert.deepEqual([(await run({ samples: '', adjustFor: ['sex'] })).asked, reads], [[], ['cell_type', 'condition']]);

  // Two samples a donor: said with the run of the donors, which the sexes within one could not be taken out of.
  ui.mayShare = [donors];
  const shared = (await run({ adjustFor: ['sex'] })).sharedDonors;
  assert.deepEqual([shared.field, shared.donors, shared.asSamples], ['donor', 6, { without: ['sex'], follows: null, blocked: null }]);
  assert.equal((await run({ adjustFor: ['donor'], condition: 'sex' })).sharedDonors, null, 'a donor in the model is told apart by it');
});

test('a run compares every condition with the reference chosen, whatever its place among the categories', async () => {
  const { ui, run, result } = studyOfShares();
  // Two conditions: the reference is what the other is over.
  const [plain, turned] = [await run({}), await run({ reference: 'disease' })];
  assert.deepEqual([plain.conditions, plain.reference, turned.conditions, turned.reference], [['healthy', 'disease'], 'healthy', ['disease', 'healthy'], 'disease']);
  close(turned.test.log2Ratio[0], -plain.test.log2Ratio[0], 'the ratio the other way');
  close(turned.test.pValue[0], plain.test.pValue[0], 'and the same p');
  assert.equal(turned.test.against, null);

  const { composition: three, data } = await result({ condition: 'stage', reference: 'none', adjustFor: ['sex'] });
  assert.deepEqual([three.conditions, three.test.against.map(({ condition }) => three.conditions[condition])], [['none', 'late', 'early'], ['late', 'early']]);
  // Each unit is of the condition its cells have.
  assert.deepEqual(three.units.map(({ condition }) => condition), [...new Array(4).fill('none'), ...new Array(4).fill('early'), ...new Array(4).fill('late')]);
  assert.deepEqual(Array.from(three.conditionOfUnit, condition => three.conditions[condition]), three.units.map(({ condition }) => condition));
  // The table, the file and an agent have the columns of each comparison, which say of which over which.
  Object.assign(ui, { _lastResult: { composition: three }, _resultInputs: null });
  const [header, ...lines] = ui.tableFile().csv.split('\n').map(line => line.split(','));
  const table = ui._resultTable({ composition: three }, Infinity);
  for (const stage of ['late', 'early']) {
    const compared = three.test.against.find(({ condition }) => three.conditions[condition] === stage);
    for (const [column, numbers] of [[`ratio_${stage}_over_none`, compared.log2Ratio.map(foldOfLog2)], [`log2_ratio_${stage}_over_none`, compared.log2Ratio], [`model_log2_difference_${stage}_over_none`, compared.difference], [`p_adjusted_${stage}_over_none`, compared.adjustedP]]) {
      for (const row of table.rows) assert.equal(row[table.columns.indexOf(column)], numbers[three.types.indexOf(row[0])], column);
      for (const line of lines) assert.equal(Number(line[header.indexOf(column)]), numbers[three.types.indexOf(line[0])], `${column} in the file`);
    }
  }
  assert.deepEqual(header.filter(column => table.columns.includes(column)), table.columns);
  assert.equal(table.about.compared_with, 'none');
  assert.deepEqual(table.about.against_reference.differ.map(({ name, types_tested: tested }) => [name, tested]), [['late', 4], ['early', 4]]);
  assert.equal(schemaProblem(analysisActions.find(action => action.type === 'analysis.result').result.properties.about, table.about), null);
  // The reference is drawn first, the last of its field's; the marks of each comparison stand over its own condition's samples, and none over the reference's.
  const { against, significance, conditions } = data.strips;
  assert.deepEqual([conditions, against.reference, significance.every(mark => mark === '')], [['none', 'late', 'early'], 0, true]);
  assert.ok(against.marks[1][0] !== '' && against.marks[0].every(mark => mark === ''));
  const traces = compositionStrips.buildTraces(data.strips);
  const marks = traces.filter(({ mode }) => mode === 'text');
  assert.deepEqual(marks.map(({ offsetgroup, legendgroup }) => [offsetgroup, legendgroup]), traces.filter(({ type }) => type === 'box').map(({ offsetgroup, legendgroup }) => [offsetgroup, legendgroup]));

  // Beside the comparisons the one test of them all is named for what it asks.
  assert.deepEqual(table.columns.slice(-3), ['test_any', 'p_value_any', 'p_adjusted_any']);
  assert.equal(table.about.test, 'Moderated F-test of logit proportions, any difference, adjusted for sex');
  assert.equal(table.about.against_reference.test, 'each against none by itself: Moderated t-test in the same model, corrected within each comparison');
  assert.equal(table.about.by_chance, undefined, 'two comparisons are not many');

  // Of many, how often one shows a change that is only chance: on the line above Run, with the result, to an agent.
  const { composition: doses } = await result({ condition: 'dose', reference: 'none' });
  const said = 'With 5 comparisons, about 1 result in 4 shows a change that is only chance. Check p, any.';
  assert.equal(ui._resultTable({ composition: doses }, 1).about.by_chance, said);
  assert.deepEqual(ui._resultSay({ composition: doses }).facts.filter(({ label }) => label === 'By chance'), [{ label: 'By chance', value: said }]);
  ui._fieldGroups = { groups: field => (field === 'dose' ? doses.conditions : three.conditions).map(name => ({ id: name, name, count: 40 })) };
  assert.deepEqual([{ condition: 'dose', reference: 'none' }, { condition: 'dose', reference: '' }, { condition: 'stage', reference: 'none' }].map(options => ui._getRunNotice(options)),
    [{ text: '5 comparisons: check p, any', whole: said, warning: null }, null, null]);

  // The same people at several visits: each compared with itself, in the one model of every visit.
  const visits = { samples: 'person', condition: 'visit', reference: 'before' };
  const [apart, paired] = [await run(visits), await run({ ...visits, paired: true })];
  assert.deepEqual([apart.samplesInBoth, apart.test.pairs, paired.test.pairs, [...paired.test.pairsTested]], [4, null, 4, [4, 4, 4, 4]]);
  assert.deepEqual([paired.test.test, ...paired.test.against.map(one => one.test)], ['Moderated F-test (paired)', 'Moderated t-test (paired)', 'Moderated t-test (paired)']);
  assert.match(ui._resultSay({ composition: paired }).facts[0].value, /^week 1 and week 4, each against before within each of the 4 samples \(person\) with cells in two conditions or more, /);
  assert.deepEqual([apart, paired].map(of => ui._resultSay({ composition: of }).actions.map(({ label }) => label)), [['Pair them'], []]);
  await assert.rejects(run({ ...visits, paired: true, method: 'rank' }), { code: 'composition-paired-conditions', message: /3 conditions.*visit.*another Test/ });

  // One whose cells are not among those counted has nothing to be compared with it.
  await assert.rejects(run({ condition: 'stage', reference: 'gone' }), { code: 'analysis-reference-no-cells', message: /gone.*stage/ });
});

test('types that only gave their share to one that changed are named, with the test of the others alone', async () => {
  const { ui, run, result } = studyOfAmounts(sample => (sample < 6 ? {} : { NK: 6, pDC: 1.6 }));
  const found = await run({});
  const called = found.types.filter((_, type) => found.test.adjustedP[type] <= 0.05);
  assert.deepEqual(called, ['T', 'B', 'NK', 'Mono', 'DC', 'pDC'], 'by the shares every type changes');
  // The pDCs, whose share fell, are more among the other cells: they are not said to be moved.
  const [{ movers, moved }] = found.moved;
  assert.deepEqual([movers.map(({ type, rises }) => [found.types[type], rises]), moved.map(type => found.types[type])], [[['NK', true]], ['T', 'B', 'Mono', 'DC']]);
  const [caution, ...others] = ui._resultLimits(found).filter(({ use }) => use !== null);
  assert.deepEqual([others, caution.tone, caution.value], [[], 'info',
    'A sample\'s shares sum to 100%: as the share of NK rises, the others fall. Among the other cells alone, no difference is found for T, B, Mono, DC.']);
  assert.deepEqual(caution.use, { label: 'Test without NK', options: { cellTypes: 'cell_type', onlyTypes: { mode: 'subset', ids: ['T', 'B', 'Mono', 'DC', 'pDC'] } } });
  assert.ok(ui._resultSay({ composition: found }).facts.some(({ value, tone }) => value === caution.value && tone === 'info'), 'the person and an agent read it with the result');

  // The run it offers finds the one that changed besides, says whose shares it tested wherever it says shares, and offers no more.
  const { composition: without, data } = await result(caution.use.options);
  assert.deepEqual(without.types.filter((_, type) => without.test.adjustedP[type] <= 0.05), ['pDC']);
  assert.deepEqual([without.without, without.moved], [['NK'], []]);
  for (const words of [ui._comparedWords(without), ui._runWords({ composition: without }), compositionBars.buildLayout(data, { view: 'bars' }).yaxis.title.text, compositionStrips.buildLayout(data.strips).yaxis.title.text]) assert.match(words, /cells without NK\b/);
  const { composition: few } = await result({ onlyTypes: { mode: 'subset', ids: ['T', 'B'] } });
  assert.match(ui._runWords({ composition: few }), /cells of 2 of 6 cell types; /);

  // Two that changed together are left out together; two that changed among many are still two that changed.
  const two = await studyOfAmounts(sample => (sample < 6 ? {} : { T: 5, NK: 5 })).run({});
  assert.deepEqual(two.moved.map(({ movers: of, moved: types }) => [of.map(({ type }) => two.types[type]).sort(), types.map(type => two.types[type])]), [[['NK', 'T'], ['B', 'Mono', 'DC', 'pDC']]]);
  assert.equal(ui._resultLimits(two).find(({ use }) => use !== null).use.label, 'Test without T and NK');

  const apart = studyOfAmounts(sample => (sample < 6 ? {} : { NK: 6, T: 0.2 }));
  assert.match(apart.ui._resultLimits(await apart.run({})).find(({ use }) => use !== null).value, /^A sample's shares sum to 100%: as the share of NK rises and that of T falls, the others move with them\. /);

  // Nothing changed, or no samples to say so: nothing is said.
  assert.deepEqual((await studyOfAmounts(() => ({})).run({})).moved, []);
  assert.deepEqual((await studyOfAmounts(sample => (sample < 6 ? {} : { NK: 6 })).run({ samples: '' })).moved, []);

  // Several conditions against a reference: which of them, once for the types that moved both.
  const stages = await studyOfAmounts(sample => (sample < 4 ? {} : { NK: 6 })).run({ condition: 'stage', reference: 'none' });
  assert.equal(ui._resultLimits(stages).filter(({ use }) => use !== null).length, 1);
  assert.match(ui._resultLimits(stages).find(({ use }) => use !== null).value, /as the share of NK rises in late and early, the others fall\. Among the other cells alone, no difference is found in late for .+; in early for .+\.$/);
});

test('a run follows a number of the samples: a column of numbers, or categories that write them', async () => {
  const { ui, run, result, donors } = studyOfShares();
  const along = { condition: 'day', compareAs: 'number' };
  const { composition: days, data, options } = await result(along);
  assert.deepEqual([days.number.name, days.conditions, days.test.test, [...days.test.unitsPerCondition]], ['day', [], 'Moderated t-test', [12]]);
  assert.deepEqual([...days.number.ofUnit], Array.from({ length: 12 }, (_, sample) => [0, 7, 28][sample % 3]));
  assert.equal((await run({ condition: 'day' })).number, null, 'as groups the days are three conditions');
  assert.equal((await run({ condition: 'dose', compareAs: 'number' })).number, null, 'a category that is no number leaves groups to compare');

  // The table, the file and an agent say how much each share changes for one more of it.
  Object.assign(ui, { _lastResult: { composition: days, data, options }, _resultInputs: null });
  const table = ui._resultTable({ composition: days }, Infinity);
  const [header, ...lines] = ui.tableFile().csv.split('\n').map(line => line.split(','));
  assert.deepEqual(table.columns.slice(0, 6), ['cell_type', 'cells', 'proportion', 'mean_proportion', 'model_log2_difference_per_1_of_day', 'test']);
  assert.deepEqual(header.filter(column => table.columns.includes(column)), table.columns);
  for (const line of lines) close(Number(line[header.indexOf('model_log2_difference_per_1_of_day')]), days.test.difference[days.types.indexOf(line[0])], 'in the file');
  assert.equal(schemaProblem(analysisActions.find(action => action.type === 'analysis.result').result.properties.about, table.about), null);
  assert.equal(table.about.test, 'Moderated t-test of logit proportions along day');
  assert.match(ui._resultSay({ composition: days }).text, /^\d of 4 types change · 12 samples$/);

  // What is drawn is the samples over it, of the type that changes most surely, with the line of its test.
  const [surest] = [...days.types.keys()].sort((a, b) => days.test.pValue[a] - days.test.pValue[b]);
  assert.deepEqual([data.along.number, data.along.panels.map(({ name }) => name), options.view], ['day', [days.types[surest]], 'strips']);
  const [{ points, line }] = data.along.panels;
  assert.deepEqual(points.map(({ sample, at }) => [sample, at]).slice(0, 2), [['S0', 0], ['S1', 7]]);
  points.forEach(({ value, cells }, unit) => close(value, days.counts[surest * 12 + unit] / cells, 'a point is its sample\'s share as it is'));
  assert.deepEqual([line.at[0], line.at.at(-1)], [0, 28]);
  assert.ok(line.low.every((low, at) => low < line.line[at] && line.line[at] < line.high[at]));

  // The points are a file of their own: every cell type in each sample, a sample left out with why.
  const file = ui._pointsFile().csv.split('\n').map(line => line.split(','));
  assert.deepEqual(file[0], ['cell_type', 'sample', 'day', 'proportion', 'cells', 'line', 'line_low', 'line_high', 'left_out']);
  assert.equal(file.length, 1 + 4 * 12);
  const unknown = await run({ ...along, condition: 'week' });
  Object.assign(ui, { _lastResult: { composition: unknown } });
  assert.deepEqual([[...unknown.test.unitsPerCondition], ui._resultSay({ composition: unknown }).facts.find(({ label }) => label === 'Left out').value], [[11], '1 sample with no value of week left out.']);
  assert.match(ui._pointsFile().csv.split('\n').at(-1), /^,S11,.*,no value of week$/);

  // What cannot be followed says why.
  Object.assign(ui, { _openCells: () => null, _covariateRefusal: () => null });
  const asked = { cellTypes: 'cell_type', samples: 'sample', onlyTypes: { mode: 'all' }, method: 'logit', adjustFor: null, ...along };
  assert.equal(ui._getRunBlocker(asked), null);
  assert.match(ui._getRunBlocker({ ...asked, samples: '' }), /^Choose Samples\./);
  assert.match(ui._getRunBlocker({ ...asked, method: 'rank' }).asSet, /^Ranks follow no number\./);
  await assert.rejects(run({ condition: 'genes' }), { code: 'samples-number-of-cells', message: /genes/ });

  // The people seen on several days: said, with the run that follows the days within each.
  ui.mayShare = [{ ...donors, field: 'person', codes: Uint8Array.from({ length: 480 }, (_, cell) => Math.floor(cell / 120)), categories: ['P0', 'P1', 'P2', 'P3'] }];
  const { sharedDonors } = await run(along);
  assert.deepEqual([sharedDonors.field, sharedDonors.asSamples], ['person', { without: [], follows: 'day', blocked: null }]);
});

test('a number measured several times in each sample is followed within it, the sample a term of the model', async () => {
  const { ui, run } = studyOfShares();
  const visits = { samples: 'person', condition: 'day', compareAs: 'number' };
  await assert.rejects(run(visits), { code: 'samples-field-differs', message: /P0.*Pair samples/ });
  const paired = await run({ ...visits, paired: true });
  assert.deepEqual([paired.test.test, paired.test.pairs, paired.units.length, paired.units[1].label], ['Moderated t-test (paired)', 4, 12, 'P0 · 7']);
  // Each person's cells of a day are one observation: the samples of those days with the person adjusted for.
  const blocked = await run({ samples: 'sample', condition: 'day', compareAs: 'number', adjustFor: ['person'] });
  for (const key of ['statistic', 'pValue', 'difference']) paired.test[key].forEach((value, type) => close(value, blocked.test[key][type], key));
  const { facts } = ui._resultSay({ composition: paired });
  assert.match(facts[0].value, /^Change with day within each of the 4 samples \(person\) with two values of day or more, /);
  // One change for all of them is what the model takes for granted: said beside the result and in the model's words; of samples not paired there is none to say.
  const alike = 'he change along day is taken to be alike in every person; where they change at different rates, the test finds too much';
  assert.equal(facts.find(({ label }) => label === 'Rates').value, `T${alike}.`);
  assert.ok(describeShareModel(paired).endsWith(`; t${alike}`));
  assert.equal(ui._resultSay({ composition: blocked }).facts.some(({ label }) => label === 'Rates'), false);
  // One value in each person leaves nothing to follow within them.
  assert.equal((await run({ samples: 'person', condition: 'height' })).test.model.left, 2);
  await assert.rejects(run({ samples: 'person', condition: 'height', paired: true }), { code: 'samples-number-of-donors', message: /height.*person/ });
});

test('a kept result comes back with its model, and one whose model or numbers are damaged is refused', async () => {
  const { result } = studyOfShares();
  const made = await result({ adjustFor: ['sex'], condition: 'stage', reference: 'none' });
  const along = await result({ condition: 'day', compareAs: 'number' });
  const kept = of => ({ ...createResultEnvelope('composition', of), provenance: { arrays: [], cells: null, code: goldenCodeOf('composition'), dataset: null, genesBy: null, genesReadFor: null, mapping: null, options: {}, pages: [], values: null, visible: null } });
  for (const one of [made, along]) assert.deepEqual(restoredResultPayload(kept(one), 'composition'), one);
  const damaged = (change, of = made) => {
    const copy = structuredClone(of);
    change(copy.composition);
    return kept(copy);
  };
  for (const change of [
    composition => { delete composition.test.model; },
    composition => { composition.test.model.adjusted = 'sex'; },
    composition => { composition.test.leftOut = [7]; },
    composition => { composition.test.model.shared.priorDf = 0; },
    composition => { composition.test.difference = composition.test.difference.slice(1); },
    composition => { delete composition.asked; },
    composition => { composition.reference = 'late'; },
    composition => { composition.test.against[1].condition = 3; },
    composition => { composition.test.against[0].pValue = composition.test.against[0].pValue.slice(1); },
  ]) assert.throws(() => restoredResultPayload(damaged(change), 'composition'), { code: 'analysis-result-invalid' });
  for (const change of [
    composition => { composition.number = null; },
    composition => { composition.number.ofUnit = composition.number.ofUnit.slice(1); },
    composition => { composition.test.along.values = composition.test.along.values.slice(1); },
    composition => { delete composition.test.along.line.reach; },
  ]) assert.throws(() => restoredResultPayload(damaged(change, along), 'composition'), { code: 'analysis-result-invalid' });
});
