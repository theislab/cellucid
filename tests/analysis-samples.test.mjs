/**
 * The Samples analysis: where the samples of a study lie by the expression
 * of a cell type or by their shares of the types, and what of it each field
 * of theirs explains, against R (edgeR's normalization, `prcomp`,
 * `summary(lm)`; `scripts/generate-samples-reference.R`).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { refusalSentence } from '../assets/js/app/analysis/shared/run-refusals.js';
import { componentsOf, mapOfExpression, mapOfShares, samplesFarFromTheRest } from '../assets/js/app/analysis/stats/sample-map.js';
import { EVERY_CELL, SHARES } from '../assets/js/app/analysis/stats/samples-run.js';
import { testComposition } from '../assets/js/app/analysis/stats/composition-tests.js';
import { describeShareModel, priorCountWords } from '../assets/js/app/analysis/stats/composition-words.js';
import { colorShown, explainedCSV, explainers, factsOf, goTogether, lineOf, mapShown, methodOf, rowsOf, samplesCSV, samplesFigure, valueOf, weightsCSV } from '../assets/js/app/analysis/stats/samples-said.js';
import { saysTheSame, shareAlike, shareTold, toldByChance } from '../assets/js/app/analysis/stats/share-explained.js';
import { fieldsOffered } from '../assets/js/app/analysis/ui/analysis-types/fields-offered.js';
import { SamplesUI } from '../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { DONORS, EACH, samplesOf, siteOf, study } from './helpers/samples-study.mjs';

const reference = JSON.parse(readFileSync(new URL('./fixtures/analysis/samples-reference.json', import.meta.url), 'utf8'));
/** The categories as the file lists them. */
const listed = categories => categories.map((_, at) => at);
const colored = (_categories, colors) => colors;

/** R's numbers and ours, within 1e-9 of the largest of them (JSON null: no number). */
function near(actual, expected, what) {
  assert.equal(actual.length, expected.length, `${what}: how many`);
  const largest = Math.max(1, ...expected.map(value => Math.abs(value ?? 0)));
  expected.forEach((value, at) => {
    if (value === null) assert.ok(Number.isNaN(actual[at]), `${what} ${at}: none`);
    else assert.ok(Math.abs(actual[at] - value) <= 1e-9 * largest, `${what} ${at}: ${actual[at]}, R ${value}`);
  });
}

function nearComponents({ count, scores, share, weights }, expected) {
  // The last components of an exact span are rounding, in R as here: those that hold a share are compared.
  assert.ok(count <= expected.count && expected.share.slice(count).every(value => value < 1e-20), `${count} components, R ${expected.count}`);
  const kept = values => values.filter((_, at) => at % expected.count < count);
  near(share, expected.share.slice(0, count), 'share');
  near(scores, kept(expected.scores), 'score');
  near(weights, kept(expected.weights), 'weight');
}

test('the samples by the expression of a cell type are where edgeR and prcomp put them, on counts and on a normalized matrix', () => {
  for (const { name, input, expected } of reference.expression) {
    const cells = new Float64Array(input.genes * input.units).fill(input.measured);
    const map = mapOfExpression({
      sums: Float64Array.from(input.sums), measured: cells, expressing: Float64Array.from(input.sums, value => (value > 0 ? 1 : 0)), geneCount: input.genes, counts: input.counts,
      unitLibraries: input.unitLibraries === null ? null : Float64Array.from(input.unitLibraries), minCellsPerSample: 10, genesTaken: input.genesTaken, components: input.components,
    });
    assert.deepEqual([...map.units], expected.units, `${name}: a sample of too few molecules is left out`);
    assert.deepEqual([...map.genes], expected.genes, `${name}: the most variable genes`);
    assert.equal(map.genesKept, expected.genesKept);
    if (expected.molecules === null) assert.equal(map.molecules, null);
    else near(map.molecules, expected.molecules, 'molecules');
    nearComponents(map.components, expected);
  }
});

test('the samples by their shares of the types are where prcomp puts their centered log-ratios; a type without cells is no axis', () => {
  const { input, expected } = reference.shares;
  const { types, components } = mapOfShares(Uint32Array.from(input.counts), input.types, input.samples, input.components);
  assert.deepEqual([...types], expected.types);
  nearComponents(components, expected);
});

test('a map is refused by code where there is none: too few samples, samples alike, one cell type', () => {
  assert.throws(() => mapOfShares(Uint32Array.of(4, 5, 6, 7), 2, 2, 5), { code: 'samples-map-few', facts: { samples: 2 } });
  assert.throws(() => mapOfShares(Uint32Array.of(4, 5, 6, 0, 0, 0), 2, 3, 5), { code: 'samples-map-one-type' });
  assert.throws(() => mapOfShares(Uint32Array.of(4, 4, 4, 9, 9, 9), 2, 3, 5), { code: 'samples-map-alike' });
  // Each gene in one of six samples: the filter by expression, asked for two, keeps none. No filter is spoken of, which a map has not.
  const lone = Float64Array.from({ length: 24 }, (_, at) => (Math.floor(at / 6) === at % 6 ? 50 : 0));
  assert.throws(() => mapOfExpression({
    sums: lone, measured: new Float64Array(24).fill(20), expressing: lone.map(Math.sign), geneCount: 4, counts: true, unitLibraries: new Float64Array(6).fill(1e6), minCellsPerSample: 10, genesTaken: 4, components: 5,
  }), { code: 'samples-map-few-counts' });
  // Cells enough and molecules too few: another end than too few samples with cells.
  assert.throws(() => mapOfExpression({
    sums: Float64Array.from({ length: 12 }, (_, at) => at), measured: new Float64Array(12).fill(20), expressing: new Float64Array(12).fill(5), geneCount: 4, counts: true, unitLibraries: null, minCellsPerSample: 10, genesTaken: 4, components: 2,
  }), { code: 'samples-map-few-molecules', facts: { samples: 0, least: 1000 } });
  // Two samples of one donor beside a third: one direction, not two.
  assert.equal(componentsOf(Float64Array.of(1, 1, 4, 2, 2, 9), 2, 3, 5).count, 1);
});

const fields = reference.fields.map(({ name, number, ofSamples }) => ({
  name, of: number ? Float64Array.from(ofSamples, value => value ?? NaN) : Int32Array.from(ofSamples, code => code ?? -1),
}));

test('what a field tells of a component is R\'s adjusted R², and how far two fields say the same is on its scale', () => {
  fields.forEach(({ name, of }, at) => {
    near(reference.values.map(values => shareTold(Float64Array.from(values), of)), reference.told[at], name);
    near(fields.map(other => shareAlike(of, other.of)), reference.alike[at], `${name} with`);
    // How often chance tells as much: R's F of the same model.
    const parameters = of instanceof Int32Array ? new Set(of.filter(code => code >= 0)).size : 2;
    const held = of.filter(value => (of instanceof Int32Array ? value >= 0 : Number.isFinite(value))).length;
    reference.chance[at].forEach((chance, row) => {
      if (chance !== null) assert.ok(Math.abs(toldByChance(reference.told[at][row], held, parameters) / chance - 1) < 1e-9, `${name}, chance of ${row}`);
    });
  });
});

test('a field that can tell nothing has no share: one value, or as many categories as samples', () => {
  const y = Float64Array.of(1, 5, 2, 8);
  assert.ok(Number.isNaN(shareTold(y, Int32Array.of(0, 0, 0, -1))));
  assert.ok(Number.isNaN(shareTold(y, Int32Array.of(0, 1, 2, 3))));
  assert.ok(Number.isNaN(shareTold(y, Float64Array.of(3, 3, 3, 3))));
  assert.ok(Number.isNaN(shareTold(Float64Array.of(2, 2, 2, 2), Int32Array.of(0, 1, 0, 1))));
  assert.ok(Number.isNaN(shareAlike(Int32Array.of(0, 1, 2, 3), Int32Array.of(0, 0, 1, 1))));
});

test('two fields say the same when they part the samples alike, under any names; a sample only one has a value of tells them apart', () => {
  const site = Int32Array.of(0, 1, 0, 1, 2);
  assert.equal(saysTheSame(site, Int32Array.of(4, 0, 4, 0, 1)), true);
  assert.equal(saysTheSame(site, Int32Array.of(4, 0, 4, 0, 0)), false);
  assert.equal(saysTheSame(site, Int32Array.of(0, 1, 0, 1, -1)), false);
  assert.equal(saysTheSame(Float64Array.of(1, 2, NaN), Float64Array.of(1, 2, NaN)), true);
  assert.equal(saysTheSame(Float64Array.of(1, 2), Float64Array.of(1, 3)), false);
  assert.equal(saysTheSame(Float64Array.of(0, 1), Int32Array.of(0, 1)), false);
});

test('a sample far from the rest on one of the first two components is named; among fewer than ten the dots show it', () => {
  const along = [-2, -1, -0.5, 0, 0.2, 0.4, 0.9, 1.3, 2.1, 30];
  const scores = Float64Array.from(along.flatMap((value, k) => [value, (k % 3) - 1, k === 0 ? 90 : 0]));
  assert.deepEqual(samplesFarFromTheRest({ count: 3, scores, share: new Float64Array(3), weights: new Float64Array(0) }), [9], 'the third component names none');
  // Two groups of samples: the smaller is far from the middle, which is in the larger, and none of it is a stray.
  const parted = Float64Array.of(-2, -1.9, -2.1, -2.05, -1.95, -2.02, -1.98, -2.03, 3, 3.1, 2.9, 3.05);
  assert.deepEqual(samplesFarFromTheRest({ count: 1, scores: parted, share: new Float64Array(1), weights: new Float64Array(0) }), []);
  parted[2] = -9;
  assert.deepEqual(samplesFarFromTheRest({ count: 1, scores: parted, share: new Float64Array(1), weights: new Float64Array(0) }), [2]);
  assert.deepEqual(samplesFarFromTheRest({ count: 3, scores: scores.subarray(3), share: new Float64Array(3), weights: new Float64Array(0) }), []);
});

test('a field of too many categories to say anything is offered with that reason, one of a category a sample is not', () => {
  const categoricalFields = [['donor', 12], ['sex', 2], ['sex · site', 8], ['library', 12], ['barcode', 400], ['unread', null]].map(([key, categoryCount]) => ({ key, categoryCount }));
  const offered = (more = {}) => fieldsOffered({ asked: [], samples: 'donor', categoricalFields, numbers: [], refusal: key => (key === 'donor' ? 'the samples' : null), page: { state: {}, fieldOf: () => null }, least: 2, perSample: 1 / 2, ...more })
    .map(({ value, unusable }) => [value, unusable ?? null]);
  assert.deepEqual(offered(), [['sex', null], ['sex · site', '8 categories for 12 samples'], ['unread', null]]);
  // One asked for is not ruled out here: the run says what is wrong with it.
  assert.deepEqual(offered({ asked: ['sex · site'] })[1], ['sex · site', null]);
  // Where a field may have a category a sample (Adjust for), none of fewer is too many.
  assert.deepEqual(offered({ least: 0, perSample: 1 }).map(([value, why]) => [value, why]), [['sex', null], ['sex · site', null], ['library', null], ['unread', null]]);
});

test('a field known to be of each cell is not offered: an axis, what Compute wrote, and one held here that differs within a sample; one asked for stays', () => {
  const held = (key, codes, more = {}) => ({ key, loaded: true, codes: Uint8Array.from(codes), categories: ['a', 'b'], ...more });
  // Four cells of each of two donors, each donor before (two cells) and after.
  const fields = [
    held('donor', [0, 0, 0, 0, 1, 1, 1, 1]), held('time', [0, 0, 1, 1, 0, 0, 1, 1]),
    held('sex', [0, 0, 0, 0, 1, 1, 1, 1]), held('batch', [0, 0, 1, 1, 1, 1, 0, 0]), held('phase', [0, 1, 0, 1, 0, 1, 0, 1]),
    held('gaps', [0, 255, 0, 0, 255, 255, 255, 1]), { key: 'unread', loaded: false, codes: null, categories: null },
    held('leiden', [0, 0, 0, 0, 1, 1, 1, 1]), held('mine', [0, 0, 0, 0, 1, 1, 1, 1], { _isUserDefined: true }),
  ];
  const numbers = [
    { key: 'age', loaded: true, values: Float32Array.of(30, 30, 30, 30, 41, NaN, 41, 41) }, { key: 'n_genes', loaded: true, values: Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8) },
    { key: 'X_umap 1', obsm: 'X_umap', loaded: false }, { key: 'total_counts', loaded: false },
  ];
  const all = [...fields, ...numbers];
  const page = { state: { isComputedArray: (slot, key) => slot === 'obs' && ['leiden', 'mine', 'total_counts'].includes(key) }, fieldOf: key => all.find(field => field.key === key) ?? null };
  const offered = (more = {}) => fieldsOffered({
    asked: [], samples: 'donor', categoricalFields: fields.map(({ key, categories }) => ({ key, categoryCount: categories?.length ?? null })), numbers: numbers.map(({ key }) => ({ key })),
    refusal: key => (['donor', 'time'].includes(key) ? 'taken' : null), page, ...more,
  }).map(({ value }) => value);
  // Of a donor: the batch differs between before and after.
  assert.deepEqual(offered(), ['sex', 'gaps', 'unread', 'mine', 'age']);
  // Of a donor before and after, as a test between the two takes them, it does not.
  assert.deepEqual(offered({ apart: ['time'] }), ['sex', 'batch', 'gaps', 'unread', 'mine', 'age']);
  // Parted by pages, what differs within a donor may not within a page's part of one: nothing is ruled out by it.
  assert.deepEqual(offered({ apart: null }), ['sex', 'batch', 'phase', 'gaps', 'unread', 'mine', 'age', 'n_genes']);
  assert.deepEqual(offered({ asked: ['phase', 'X_umap 1'] }), ['sex', 'phase', 'gaps', 'unread', 'mine', 'age', 'X_umap 1']);
  // Read since, and of each cell after all.
  Object.assign(fields.find(({ key }) => key === 'unread'), { loaded: true, codes: Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0), categories: ['a', 'b'] });
  assert.deepEqual(offered(), ['sex', 'gaps', 'mine', 'age']);
});

test('one run maps the donors by each cell type and by their shares, and says which field sets them apart', async () => {
  const full = await samplesOf(study());
  assert.deepEqual(full.maps.map(({ name, samples, refusal }) => [name, samples.length, refusal]), [['T cell', 12, null], ['B cell', 10, null], [SHARES, 12, null]]);
  // The fields of the donors, those that part them alike once and under the name that is no id's; the others by why they are none.
  assert.deepEqual(full.fields.map(({ name, same }) => [name, same]), [['site', ['collection_id']], ['sex', []], ['age', []]]);
  assert.deepEqual(full.leftOut, [{ name: 'phase', why: 'differs' }, { name: 'organ', why: 'same' }, { name: 'plate', why: 'many' }]);
  assert.equal(valueOf(full.fields[0], 3), 'south');

  // The map of most cells is shown first: the site explains it, and nothing explains the B cells, which it leaves alone.
  const map = mapShown(full, null);
  const rows = rowsOf(full, map);
  assert.deepEqual([map.name, rows[0].name, rows.slice(-2).map(({ name }) => name)], ['T cell', 'site', ['Molecules', 'Cells']]);
  const [first] = explainers(rows);
  assert.deepEqual([first.row.name, first.component, first.told > 0.95], ['site', 0, true]);
  assert.match(lineOf(full, map, rows), /^12 samples · a field explains (9\d|100)%$/);
  assert.equal(colorShown(rows, null).name, 'site');
  assert.equal(colorShown(rows, 'age').name, 'age');
  // A sample far from the rest on a map that is not shown is said, with that map; on the one shown it is not said twice.
  const strayed = { ...full, maps: full.maps.map(each => (each.name === 'T cell' ? each : { ...each, far: [2] })) };
  const facts = shown => Object.fromEntries(factsOf(strayed, mapShown(strayed, shown), rowsOf(strayed, mapShown(strayed, shown))).map(({ label, value }) => [label, value]));
  const [onCells, onShares] = strayed.maps.slice(1).map(each => strayed.samples.names[each.samples[2]]);
  assert.equal(facts(null)['Far on other maps'], onCells === onShares
    ? `${onCells} (B cell, ${SHARES}). Choose the map to look at it there.`
    : `${onCells} (B cell), ${onShares} (${SHARES}). Choose the map to look at it there.`);
  assert.equal(facts(null)['Far from the rest'], undefined);
  assert.equal(facts('B cell')['Far on other maps'], `${onShares} (${SHARES}). Choose the map to look at it there.`);
  assert.match(facts('B cell')['Far from the rest'], new RegExp(`^${onCells}: `));
  const cells = mapShown(full, 'B cell');
  assert.equal(explainers(rowsOf(full, cells)).some(({ row }) => row.name === 'site'), false);
  assert.equal(cells.smallSamples, 1, 'four B cells are too few; a donor of none is no small sample');

  // Computed by a pool, whose answers come in another order: the same numbers.
  const { summary: _took, metadata: _tuning, ...numbers } = full;
  const { summary: _took2, metadata: _tuning2, ...pooled } = await samplesOf(study(), { workers: 4 });
  assert.deepEqual(pooled, numbers);
});

test('a field that tells most of a component explains it where chance would seldom tell as much: of six samples it is too few to say', () => {
  const of = (count, told) => {
    const samples = Int32Array.from({ length: count }, (_, sample) => sample);
    const full = { fields: [{ name: 'site', categories: ['north', 'south'], ofSamples: samples.map(sample => sample % 2), same: [] }], samples: { field: 'donor', names: [...samples].map(String) }, summary: { minCellsPerSample: 10 }, maps: [], leftOut: [] };
    const map = { samples, count: 1, share: [0.4], told: Float64Array.of(told, 0), molecules: null, far: [], alike: Float64Array.of(1, 0, 0, 1), smallSamples: 0, unread: [] };
    const rows = rowsOf(full, map);
    return { line: lineOf(full, map, rows), facts: factsOf(full, map, rows).map(({ label }) => label) };
  };
  assert.deepEqual(of(6, 0.6), { line: '6 samples · too few to say why', facts: ['Too few to say'] });
  assert.deepEqual(of(12, 0.6), { line: '12 samples · a field explains 60%', facts: ['site', 'What to do'] });
  assert.deepEqual(of(40, 0.4), { line: '40 samples · unexplained', facts: ['No explanation'] }, 'sure of it, but less than half');
});

test('a component of the shares that is one cell type is said to be, since the other shares fall as its rises', () => {
  const types = Array.from({ length: 10 }, (_, type) => `T${type}`);
  const said = (weightsOf, of = 'shares', rows = types.length) => {
    const samples = Int32Array.from({ length: 12 }, (_, sample) => sample);
    const full = { fields: [], types, genes: types, samples: { field: 'donor', names: [...samples].map(String) }, summary: { minCellsPerSample: 10 }, maps: [], leftOut: [] };
    const map = { of, rows: Int32Array.from({ length: rows }, (_, row) => row), weights: Float32Array.from({ length: rows }, (_, row) => weightsOf(row, rows)), samples, count: 1, share: [0.6], told: Float64Array.of(0), molecules: null, far: [], alike: Float64Array.of(1), smallSamples: 0, unread: [] };
    return factsOf(full, map, rowsOf(full, map)).filter(({ label }) => label === 'Shares sum to 100%').map(({ value }) => value);
  };
  // One type alone changes: its log-ratio by one part, every other's the other way.
  const alone = (row, rows) => (row === 3 ? 1 - 1 / rows : -1 / rows);
  assert.deepEqual(said(alone), ['Component 1 is mostly T3. A sample\'s shares sum to 100%: as the share of T3 rises, the others fall.']);
  assert.deepEqual(said(row => (row % 2 === 0 ? 1 : -1)), [], 'half of the types against the others');
  assert.deepEqual(said(alone, 'expression'), [], 'genes are no shares');
  assert.deepEqual(said(row => [0.8, -0.5, -0.3][row], 'shares', 3), [], 'of three types one is near any direction');
});

test('the figure, the words and the files of a result say the same of every sample', async () => {
  const full = await samplesOf(study());
  const map = mapShown(full, 'B cell');
  const rows = rowsOf(full, map);
  const figure = samplesFigure(full, map, { rows, color: colorShown(rows, 'site'), listed, colored });
  assert.deepEqual(figure.points.names, ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9']);
  assert.deepEqual(figure.color.ofPoints.map(at => figure.color.categories[at]), figure.points.names.map((_, donor) => ['north', 'south'][siteOf(donor)]));
  assert.deepEqual(samplesFigure(full, map, { rows, color: colorShown(rows, 'Cells'), listed, colored }).color.values, Array(10).fill(20), 'how many cells, not their logarithm');
  assert.equal(figure.alike.length, rows.length ** 2);
  rows.forEach((row, at) => assert.equal(figure.alike[at * rows.length + at], 1, row.name));

  const facts = Object.fromEntries(factsOf(full, map, rows).map(({ label, value }) => [label, value]));
  assert.match(facts['The same'], /site is also collection_id/);
  assert.match(facts['Left out'], /^1 sample of donor left out: fewer than 10 cells or 1,000 molecules of B cell\.$/);
  // The map of the shares leaves a sample out by all its cells counted, and is made with the prior Composition's model is.
  const shares = mapShown(full, SHARES);
  assert.equal(factsOf(full, { ...shares, smallSamples: 2 }, rowsOf(full, shares)).find(({ label }) => label === 'Left out').value, '2 samples of donor left out: fewer than 10 cells.');
  const composition = testComposition({ counts: Uint32Array.of(4, 5, 6, 7, 6, 5, 4, 3), typeCount: 2, unitCount: 4, conditionOfUnit: Int32Array.of(0, 0, 1, 1), conditionCount: 2, samples: true, method: 'clr', correction: 'bh' });
  for (const said of [methodOf(full, shares), describeShareModel({ method: 'clr', fields: { samples: 'donor', condition: 'site' }, test: composition })]) assert.ok(said.includes(priorCountWords()), said);

  const lines = samplesCSV(full).split('\n').map(line => line.split(','));
  assert.deepEqual(lines[0].slice(0, 7), ['map', 'sample', 'cells', 'molecules', 'site', 'sex', 'age']);
  assert.deepEqual([lines.length, new Set(lines.slice(1).map(([name]) => name)).size], [1 + 12 + 10 + 12, 3]);
  const row = lines.find(([name, sample]) => name === 'B cell' && sample === 'D3');
  assert.deepEqual([row[2], row[4], row[6], Number(row[7])], ['20', 'south', '29', map.scores[3 * map.count]]);
  assert.equal(explainedCSV(full).split('\n').find(line => line.startsWith('T cell,1,')).split(',')[3], 'site');
  assert.equal(weightsCSV(full).split('\n').filter(line => line.startsWith(`${SHARES},`)).length, 2);
});

test('where genes are read for the first donors of the file, a map of expression is of those, counts them against every donor with enough cells, and names the rest; the shares are of every donor', async () => {
  const full = await samplesOf(study(), { read: 8 * EACH });
  const alone = await samplesOf(study());
  const [cells, shares] = [mapShown(full, 'B cell'), mapShown(full, SHARES)];
  // Every map without its types: of twelve donors, one has no B cell and one four.
  const said = map => [lineOf(full, map, rowsOf(full, map)), map.unread];
  assert.deepEqual(said(mapShown(full, 'T cell')), ['8 of 12 samples', ['D8', 'D9', 'D10', 'D11']]);
  assert.deepEqual(said(cells), ['8 of 10 samples', ['D8', 'D9']]);
  assert.match(said(shares)[0], /^12 samples · /, 'with every sample, what explains them too');
  assert.deepEqual(shares.unread, []);
  assert.equal(cells.smallSamples, 1, 'the donor of four B cells is small however many of them are read');
  assert.deepEqual(shares.scores, mapShown(alone, SHARES).scores);

  const facts = factsOf(full, cells, rowsOf(full, cells)).filter(({ label }) => label === 'Not read');
  assert.deepEqual([facts.length, facts[0].tone], [1, 'warning']);
  assert.match(facts[0].value, /^Samples of donor not read: 2 of B cell \(D8, D9\)\..*320 cells that genes are read for/);
  // The result keeps the cells its genes were read for: a page that reads more of them later says nothing else of it.
  const ui = Object.assign(Object.create(SamplesUI.prototype), { _shown: { group: null, color: null }, dataLayer: { ...CATEGORY_LISTING, state: { obsData: { fields: [] }, getGeneSample: () => null } } });
  assert.deepEqual([full, alone].map(run => ui._resultGeneSample(ui._buildResult(run))?.cells ?? null), [8 * EACH, null]);
  // The file has them too, with a place nowhere.
  const row = samplesCSV(full).split('\n').map(line => line.split(',')).find(([name, sample]) => name === 'B cell' && sample === 'D9');
  assert.deepEqual([row[2], row[3], row[4], new Set(row.slice(7))], ['', '', 'south', new Set([''])]);
});

test('the maps and the colors of the figure are listed in the order given to their fields\' categories, each in its legend\'s color', async () => {
  const full = await samplesOf(study());
  const fields = [
    { key: 'cell_type', categories: ['T cell', 'B cell'], _categoryOrder: [1, 0] },
    { key: 'site', categories: ['north', 'south'], _categoryOrder: [1, 0], _categoryColors: Uint8Array.of(10, 20, 30, 40, 50, 60) },
  ];
  const ui = Object.assign(Object.create(SamplesUI.prototype), { _shown: { group: 'B cell', color: 'site' }, _lastResult: { full }, dataLayer: { ...CATEGORY_LISTING, state: { obsData: { fields } } } });
  assert.deepEqual(ui._resultTable({ full }, 10).about.maps, ['B cell', 'T cell', SHARES]);
  assert.deepEqual([...new Set(ui.tableFile().csv.split('\n').slice(1).map(line => line.split(',')[0]))], ['B cell', 'T cell', SHARES]);
  const { color, points } = ui._buildResult(full).data;
  assert.deepEqual([color.categories, color.colors], [['south', 'north'], ['rgb(40,50,60)', 'rgb(10,20,30)']]);
  assert.deepEqual(color.ofPoints.map(at => color.categories[at]), points.names.map((_, donor) => ['north', 'south'][siteOf(donor)]));
});

test('how deeply the donors were measured is said when it is what sets them apart, and nothing is offered to adjust for', async () => {
  // Ten of the genes are the ambient of the tube, as much in every donor: the fewer of a donor's own molecules, the more of it.
  const data = study({ deep: donor => 1 / 2 ** (donor % 4) });
  for (const gene of data.genes.slice(20)) data.columns[gene].fill(20);
  data.fields = { sex: data.fields.sex };
  const full = await samplesOf(data, { types: null });
  assert.deepEqual(full.maps.map(({ name }) => name), [EVERY_CELL]);
  const map = mapShown(full, null);
  const rows = rowsOf(full, map);
  const [first] = explainers(rows);
  assert.equal(first.row.name, 'Molecules');
  assert.equal(first.row.field, null);
  assert.match(lineOf(full, map, rows), /depth explains/);
  assert.equal(factsOf(full, map, rows).find(({ label }) => label === 'Molecules').tone, 'warning');
});

test('an action that names a map or a color the result does not have, or a type that has no map, is refused; a map and a color there are is shown', async () => {
  const data = study();
  data.types.codes = data.types.codes.map((type, cell) => (cell % EACH === 1 && cell < 2 * EACH ? 2 : type));
  data.types.names = [...data.types.names, 'NK'];
  const full = await samplesOf(data);
  const ui = Object.assign(Object.create(SamplesUI.prototype), { _shown: { group: null, color: null }, _lastResult: { full }, _resultInputs: { provenance: { options: { cellTypes: 'cell_type' } } } });
  // What is not there is named with it, so a replay's report can offer another in its place.
  for (const [view, code, missing] of [
    [{ group: 'Mast' }, 'samples-map-unknown', { kind: 'category', name: 'Mast', field: 'cell_type' }], [{ group: 'NK' }, 'samples-map-none', undefined],
    [{ color: 'batch' }, 'samples-color-unknown', { kind: 'field', name: 'batch', field: null }],
  ]) {
    assert.throws(() => ui._prepareViewParams(view), error => error.code === code && isDeepStrictEqual(error.missing, missing));
  }
  assert.equal(typeof ui._prepareViewParams({ group: 'B cell', color: 'sex' }), 'function');
  assert.equal(ui._prepareViewParams({ group: null })(), false, 'what is shown already');
  ui._lastResult = null;
  assert.throws(() => ui._prepareViewParams({ group: 'B cell' }), { code: 'analysis-no-result' });
});

test('a field a person names that is none of the donors is refused by its name and why; two fields that say nearly the same go together', async () => {
  for (const [name, why, facts] of [['phase', 'differs', { sample: 'D0' }], ['organ', 'same', { sample: null }], ['plate', 'many', { categories: DONORS }]]) {
    const message = refusalSentence('samples-field-not-theirs', { samples: DONORS, categories: 0, ...facts, name, why });
    await assert.rejects(samplesOf(study(), { fields: ['site', name] }), { code: 'samples-field-not-theirs', message }, name);
  }
  // One donor of the north collected at the south's site: nearly the same.
  const data = study();
  data.fields = { site: data.fields.site, batch: { ...data.fields.site, codes: data.fields.site.codes.slice() }, age: data.fields.age };
  for (let cell = 0; cell < EACH; cell++) data.fields.batch.codes[cell] = 255;
  const full = await samplesOf(data);
  const map = mapShown(full, 'T cell');
  assert.deepEqual(goTogether(rowsOf(full, map), map).map(({ one, other }) => [one.name, other.name]), [['site', 'batch']]);
});

test('without expression the donors are mapped by their shares; where no map can be drawn the run says why', async () => {
  const shares = await samplesOf(study(), { matrix: null });
  assert.deepEqual(shares.maps.map(({ name }) => name), [SHARES]);
  assert.equal(mapShown(shares, null).name, SHARES);
  const data = study();
  await assert.rejects(samplesOf(data, { cells: Uint32Array.from({ length: 2 * EACH }, (_, cell) => cell) }), { code: 'samples-map-few' });
  await assert.rejects(samplesOf(data, { types: null, minCellsPerSample: 41 }), { code: 'samples-map-few' });
});
