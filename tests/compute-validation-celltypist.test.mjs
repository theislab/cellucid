/**
 * `celltypist` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/celltypist.js`), against CellTypist
 * 1.7.1's `annotate` (`fixtures/annotation/celltypist-*.json`,
 * `scripts/generate-celltypist-reference.py`): made data in every run it
 * offers, and 10k PBMCs with a model CellTypist trained, its clusters given.
 *
 * - The labels, the second choices, the types above the threshold and the
 *   votes are CellTypist's, each cell's; a confidence is within 1e-6 of its.
 * - Logged values of cells of one other total give the same labels, and
 *   values that are neither counts nor logged are refused.
 * - The table of the clusters and of the genes behind their labels is what
 *   the labels, the scores and the weights say, summed here a cell at a time;
 *   community annotation's suggestions for those clusters are the same labels.
 *
 * What the programs give before anything is stored is held in
 * `numerics-cell-type-model.test.mjs`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CELLTYPIST_KERNEL } from '../assets/js/app/compute/kernels/celltypist.js';
import { modelName } from '../assets/js/app/compute/methods/celltypist.js';
import { keysAt, makerParams, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { predictedLabels, predictionEvidence } from '../assets/js/app/ui/modules/community-annotation/predicted-suggestions.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { skipAbsentSibling } from '../scripts/shared-files.mjs';
import { siblingFile } from './helpers/sibling-file.mjs';
import { BOTH_WAYS, annotationFixture, madeData, realData } from './helpers/annotation-data.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const METHOD = methodOf('celltypist');

/** How near a stored confidence is to CellTypist's: it is written as a 32-bit number. */
const NEAR = 1e-6;

/** A model of a reference, its numbers unpacked. */
const modelOf = ({ types, genes, ...packed }) => ({ types, genes, cells: 300, ...Object.fromEntries(['weights', 'intercepts', 'means', 'scales'].map(name => [name, unpacked(packed[name])])) });

/** What each cell of a labeling is called; null for one of no label. */
const said = ({ column: { codes, categories } }) => Array.from(codes, code => (code < 0 ? null : categories[code]));

/** A table's rows, each by its columns' names. */
const rowsOf = ({ table: { columns } }, categories) => Array.from({ length: (columns[0].codes ?? columns[0].values).length }, (_, row) => Object.fromEntries(
  columns.map(({ name, kind, codes, texts, values }) => [name, kind === 'numbers' ? values[row] : (kind === 'text' ? texts : categories)[codes[row]]]),
));

/**
 * The method run whole on a dataset (`annotation-data.mjs`) by a model, its
 * vote within `clusters` (`codes`, one a cell, and their `names`): what each
 * output holds, by its role, its summary and its notes.
 */
async function run(data, model, clusters, options = {}, { orientation = undefined, counts = true } = {}) {
  const params = { ...METHOD.options.defaults(), model: { file: 'model.pkl', sha256: '0'.repeat(64) }, ...options };
  const positions = new Map([...data.names.entries()].reverse().map(([position, name]) => [name, position]));
  const placed = CELLTYPIST_KERNEL.libraries.model.place({ data: model, positionOf: positions, genes: data.names.length, names: data.names }, params);
  const voting = params.majority_voting;
  const every = await data.read(null, orientation);
  const own = await data.read(placed.positions, orientation);
  const shape = {
    cells: data.cells, totals: { source: 'summed' }, libraries: { model: placed.sizes }, labelings: { clusters: voting ? { key: 'fine', categories: clusters.names.length } : null },
    expression: { genes: data.names.length, selected: placed.sizes.genes, entries: every.X.integers.entries, orientation: 'cells', holdsCounts: counts, varAxis: 'var' },
  };
  const resolved = CELLTYPIST_KERNEL.resolve(params, shape);
  const answer = { ...placed.said, file: { name: 'the fixture' }, found: { genes: model.genes.length, found: placed.sizes.genes, shared: 0 } };
  const recipe = { ...params, ...resolved.params };
  const { written } = keysAt(METHOD, { params: recipe });
  const [made] = computeInline([{
    method: METHOD, resolved, shape, keys: written,
    inputs: { matrix: { key: null, columns: null }, clusters: { key: voting ? 'fine' : null, columns: null }, model: { key: null, columns: null } },
    arrays: { matrix: { streams: { matrix: every.X, 'matrix@model': own.X }, order: every.scopeRow }, clusters: voting ? { codes: clusters.codes } : {}, model: { ...placed.parts, positions: placed.positions } },
    answers: { ...(voting ? { clusters: { codes: { categories: clusters.names } } } : {}), model: Object.fromEntries(Object.keys(placed.parts).map(part => [part, answer])) },
  }]);
  if (made.ended !== null) return { ended: made.ended };
  const of = Object.fromEntries(Object.entries(written).map(([role, key]) => [role, made.elements.find(element => element.key === key)]));
  assert.equal(made.elements.length, Object.keys(written).length);
  return { ...of, summary: made.summary, notes: METHOD.notes(made.summary, recipe), placed };
}

/** The farthest of our confidences from theirs. */
const farthest = (ours, theirs) => Array.from(ours).reduce((most, value, at) => Math.max(most, Math.abs(value - theirs[at])), 0);

/** The made data's reference as every test here reads it. */
function madeReference() {
  const reference = annotationFixture('celltypist-made');
  const model = modelOf(reference.model);
  const { codes, names } = reference.clusters;
  const probabilities = unpacked(reference.probabilities);
  const T = model.types.length;
  return {
    reference, model, clusters: { codes: Int32Array.from(codes), names },
    first: reference.first.map(type => model.types[type]), second: reference.second.map(type => model.types[type]),
    confidence: reference.first.map((type, cell) => probabilities[cell * T + type]), secondConfidence: reference.second.map((type, cell) => probabilities[cell * T + type]),
    probabilities,
  };
}

test('the made data\'s labels, votes and confidences are CellTypist\'s in every run it offers, the same read by cells and by genes', async () => {
  const { reference, model, clusters, first, second, confidence, secondConfidence, probabilities } = madeReference();
  const data = madeData();
  const several = reference.prob.codes.map(code => reference.prob.names[code]);
  for (const [mode, own, { votes }] of [['best match', first, reference.best], ['prob match', several, reference.prob]]) {
    for (const [share, voted] of Object.entries(votes)) {
      for (const conf_by of ['predicted_labels', 'majority_voting']) {
        const what = `${mode}, at least ${share}, confidence of ${conf_by}`;
        const options = { mode, p_thres: reference.threshold, min_prop: Number(share), conf_by, probabilities: true };
        const [made, byGenes] = await Promise.all(BOTH_WAYS.map(([, orientation]) => run(data, model, clusters, options, { orientation })));
        assert.deepEqual(byGenes, made, `${what}: by genes`);
        assert.deepEqual(said(made.labels), own, `${what}: the labels`);
        assert.deepEqual(said(made.second), second, `${what}: the second choices`);
        assert.deepEqual(said(made.voted), Array.from(clusters.codes, cluster => voted.labels[cluster]), `${what}: the votes`);
        for (const { column } of [made.labels, made.second, made.voted]) {
          assert.deepEqual(column.categories, [...new Set(column.categories)].sort(), `${what}: the categories in their order`);
          assert.equal(new Set(column.codes).size, column.categories.length, `${what}: a category no cell has`);
        }
        assert.ok(farthest(made.confidence.column.values, conf_by === 'majority_voting' ? voted.confidence : confidence) < NEAR, `${what}: the confidence`);
        assert.ok(farthest(made.second_confidence.column.values, secondConfidence) < NEAR, `${what}: the second confidence`);
        assert.deepEqual(made.probabilities.frame.shape, [data.cells, model.types.length]);
        assert.ok(farthest(made.probabilities.frame.values, probabilities) < NEAR, `${what}: every probability`);
        assert.equal(made.summary.mixed, voted.labels.filter(label => label === 'Heterogeneous').length);
        assert.deepEqual([made.summary.cells, made.summary.found, made.summary.model_genes, made.summary.types], [data.cells, reference.genesFound, model.genes.length, made.voted.column.categories.length]);
        assert.equal(made.summary.uncertain, made.confidence.column.values.filter(value => value < 0.5).length);
        assert.deepEqual([made.record.value.params.over_clustering, made.record.value.model.types], ['fine', model.types]);
      }
    }
  }
  const alone = await run(data, model, null, { majority_voting: false });
  assert.deepEqual([said(alone.labels), alone.voted, alone.clusters, alone.reasons, alone.probabilities], [first, undefined, undefined, undefined, undefined]);
  assert.equal(alone.summary.clusters, undefined);
});

test('logged values are read by what their cells add up to: of 10,000 as they are, of one other total rescaled to it, of many as they are with a note', async () => {
  const { model, clusters, first, second, confidence } = madeReference();
  const logged = total => madeData((count, all) => Math.log1p((count * (total ?? all)) / all));
  const [stored, million] = await Promise.all([1e4, 1e6].map(total => run(logged(total), model, clusters, {}, { counts: false })));
  for (const [made, rescaled, notes] of [[stored, false, 0], [million, true, 1]]) {
    assert.deepEqual([said(made.labels), said(made.second)], [first, second]);
    assert.ok(farthest(made.confidence.column.values, confidence) < NEAR);
    assert.equal(made.record.value.values_read.rescaled, rescaled);
    assert.equal(made.notes.length, notes);
  }
  for (const total of [million.summary.total_least, million.summary.total_most]) assert.ok(Math.abs(total - 1e6) < 1);
  // Every fifth value left out once logged: cells of many totals.
  const without = (count, all, at) => (at % 5 === 0 ? 0 : count);
  const many = await run(madeData((...value) => Math.log1p(without(...value))), model, clusters, {}, { counts: false });
  let at = 0;
  const totals = annotationFixture('made').counts.map(row => row.filter(count => count > 0).reduce((sum, count) => sum + without(count, null, at++), 0));
  for (const [total, counted] of [[many.summary.total_least, Math.min(...totals)], [many.summary.total_most, Math.max(...totals)]]) assert.ok(Math.abs(total - counted) < 1e-6 * counted);
  assert.deepEqual([many.record.value.values_read.rescaled, many.notes.length], [false, 1]);
});

test('values that are neither counts nor logged are refused, each by what is wrong with it', async () => {
  const { model, clusters } = madeReference();
  const refused = async (valueOf, code, facts, { counts = false } = {}) => {
    const error = await run(madeData(valueOf), model, clusters, {}, { counts }).then(() => null, thrown => thrown);
    assert.ok(error instanceof KernelRefusal, `${code}: ${error}`);
    assert.deepEqual([error.code, error.facts], [code, facts]);
    assert.ok(refusalSentence(METHOD, error).length > 0);
  };
  await refused((count, total, at) => (at < 3 ? NaN : count), 'matrix-not-finite', { count: 3 });
  await refused((count, total, at) => (at < 5 ? -1 : count), 'celltypist-negative', { count: 5 });
  await refused((count, total, at) => (at < 2 ? 10 : Math.log1p(count)), 'celltypist-not-logged', { count: 2 });
  // Of a matrix the plan took for counts, in a gene the model does not name too: a cell with a missing value has no
  // total to be normalized by, and what is no count ends the run.
  await refused((count, total, at) => (at === 0 ? NaN : count), 'matrix-not-finite', { count: 1 }, { counts: true });
  assert.equal((await run(madeData((count, total, at) => (at === 0 ? -1 : count)), model, clusters)).ended?.negative, 1);
});

test('the table of the clusters is their cells\' labels counted, and each gene behind one what it adds to the first type over the next, the least sure cluster first', async () => {
  const { reference, model, clusters, first, confidence } = madeReference();
  const { clusters: table, reasons, labels, confidence: sure, placed } = await run(madeData(), model, clusters);
  const rows = rowsOf(table, clusters.names);
  const T = model.types.length;
  const [values, scores] = ['clusterValues', 'clusterScores'].map(name => unpacked(reference[name]));
  assert.deepEqual(rows.map(row => row.cluster).sort(), [...clusters.names].sort());
  assert.deepEqual(rows.map(row => row.share), rows.map(row => row.share).sort((a, b) => a - b));
  let lows = 0;
  for (const row of rows) {
    const cluster = clusters.names.indexOf(row.cluster);
    const cells = first.map((_, cell) => cell).filter(cell => clusters.codes[cell] === cluster);
    const votes = model.types.map(type => [type, cells.filter(cell => first[cell] === type).length]).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    assert.deepEqual([row.cells, row.label, row.share], [cells.length, votes[0][0], votes[0][1] / cells.length], row.cluster);
    // Where every cell has one label, the next is the type of the highest score of the others.
    const own = scores.subarray(cluster * T, (cluster + 1) * T);
    const byScore = model.types.map((_, type) => type).sort((a, b) => own[b] - own[a]).map(type => model.types[type]);
    const next = votes[1] ?? [byScore.find(type => type !== votes[0][0]), 0];
    assert.deepEqual([row.next_label, row.next_share], [next[0], next[1] / cells.length], row.cluster);
    const sure = cells.map(cell => confidence[cell]).sort((a, b) => a - b);
    assert.ok(Math.abs(row.median_confidence - (sure[(sure.length - 1) >> 1] + sure[sure.length >> 1]) / 2) < NEAR, row.cluster);
    // What each gene adds, from CellTypist's own scaled values summed over the cluster's cells.
    const [a, b] = [row.label, row.next_label].map(type => model.types.indexOf(type));
    const G = reference.foundGenes.length;
    const adds = reference.foundGenes.map((gene, at) => ({ gene: model.genes[gene], z: values[cluster * G + at] / cells.length, weight: model.weights[a * model.genes.length + gene] - model.weights[b * model.genes.length + gene] }))
      .map(({ gene, z, weight }) => [gene, weight * z, z])
      .filter(([, added]) => added > 0).sort((x, y) => y[1] - x[1]).slice(0, 10);
    const behind = rowsOf(reasons, clusters.names).filter(reason => reason.cluster === row.cluster);
    assert.deepEqual(behind.map(reason => [reason.type, reason.over, reason.gene]), adds.map(([gene]) => [row.label, row.next_label, gene]), row.cluster);
    assert.ok(farthest(behind.map(reason => reason.adds), adds.map(([, added]) => added)) < 1e-9, row.cluster);
    assert.ok(farthest(behind.map(reason => reason.mean_z), adds.map(([, , z]) => z)) < 1e-9, row.cluster);
    // A gene lower here than in the model's cells speaks by its absence: named apart, never as one the cluster has.
    assert.deepEqual([row.high_genes, row.low_genes], [adds.filter(([, , z]) => z >= 0), adds.filter(([, , z]) => z < 0)].map(some => some.map(([gene]) => gene).join(', ')), row.cluster);
    lows += adds.filter(([, , z]) => z < 0).length;
  }
  assert.ok(lows > 0, 'the made data has a gene that speaks by its absence');
  assert.equal(placed.said.used, reference.genesFound);

  // What the labels suggest for the field voted on in community annotation, whichever it is, counted from the cells.
  const field = { codes: clusters.codes, categories: clusters.names };
  const suggested = predictedLabels(field, labels.column, sure.column.values);
  const bySize = rows.toSorted((a, b) => clusters.names.indexOf(a.cluster) - clusters.names.indexOf(b.cluster));
  assert.deepEqual(suggested.map(each => [clusters.names[each.category], each.label, each.cells / each.of, each.of]), bySize.map(row => [row.cluster, row.label, row.share, row.cells]));
  assert.ok(suggested.every((each, at) => Math.abs(each.confidence - bySize[at].median_confidence) < NEAR));
  // A cell of no label counts for none, a category without a labelled cell has none, nor has one mostly left unassigned; of equals the first by name.
  const some = { codes: [0, 0, 0, 1, 1, 2, 3, 3, 9], categories: ['a', 'b', 'c', 'd'] };
  const own = { codes: [1, 0, -1, 2, 2, -1, 0, 0, 0], categories: ['B cell', 'A cell', 'Unassigned'] };
  assert.deepEqual(predictedLabels(some, own, [0.5, 0.9, 1, 0, 0, 1, 0.25, 0.75, 1]), [
    { category: 0, label: 'A cell', cells: 1, of: 2, confidence: 0.7 }, { category: 3, label: 'B cell', cells: 2, of: 2, confidence: 0.5 },
  ]);
  const said = { cells: 1412, of: 1431, confidence: 0.9349 };
  assert.equal(predictionEvidence({ by: 'Immune_All_Low', version: 'v2' }, said), 'Predicted · Immune_All_Low v2: 1,412 of 1,431 cells, median confidence 0.93');
  assert.equal(predictionEvidence({ by: 'mine', version: null }, said), 'Predicted · mine: 1,412 of 1,431 cells, median confidence 0.93');
});

test('a cell of no cluster keeps its own label, has no voted one, and is counted in the notes', async () => {
  const { model, clusters, first } = madeReference();
  const every = await run(madeData(), model, clusters);
  const some = await run(madeData(), model, { ...clusters, codes: clusters.codes.map((code, cell) => (cell < 3 ? -1 : code)) });
  assert.deepEqual([said(some.labels), said(some.voted).slice(0, 3)], [first, [null, null, null]]);
  assert.ok(!said(some.voted).slice(3).includes(null));
  assert.deepEqual([every, some].map(({ summary, notes }) => [summary.unclustered, notes.length]), [[0, 0], [3, 1]]);
  assert.match(some.notes[0], /^3 cells are in no cluster and have no voted label/);
});

test('10k PBMCs with a model CellTypist trained get its labels, its confidences and its votes', async t => {
  const reference = annotationFixture('celltypist-pbmc');
  const data = await realData(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (data === null) return;
  const model = modelOf(reference.model);
  const clusters = { codes: Int32Array.from(unpacked(reference.clusters.codes)), names: Array.from({ length: reference.clusters.count }, (_, at) => String(at)) };
  const words = codes => Array.from(unpacked(codes), code => model.types[code]);
  const chance = scores => Array.from(unpacked(scores), score => 1 / (1 + Math.exp(-score)));
  for (const [share, votes] of Object.entries(reference.votes)) {
    const made = await run(data, model, clusters, { min_prop: Number(share) });
    assert.deepEqual(said(made.labels), words(reference.first));
    assert.deepEqual(said(made.second), words(reference.second));
    assert.deepEqual(said(made.voted), Array.from(clusters.codes, cluster => votes[cluster]), `at least ${share}`);
    assert.ok(farthest(made.confidence.column.values, chance(reference.firstScore)) < NEAR);
    assert.ok(farthest(made.second_confidence.column.values, chance(reference.secondScore)) < NEAR);
  }
});

test('a model is laid over the data\'s genes: ascending, of two that are one gene the one named as the data names it, else the first, and refused where there is none', () => {
  const { model } = madeReference();
  const { place, most } = CELLTYPIST_KERNEL.libraries.model;
  const names = ['x', 'a', 'b'];
  const [one, two, three] = model.genes;
  const { positions, sizes, said: words } = place({ data: model, positionOf: new Map([[one, 2], [two, 1], [three, 2]]), genes: 3, names }, {});
  assert.deepEqual([Array.from(positions), words.genes, sizes.genes, sizes.types, words.used], [[1, 2], ['a', 'b'], 2, model.types.length, 2]);
  const G = model.genes.length;
  const { parts } = place({ data: model, positionOf: new Map([[one, 2], [two, 1], [three, 2]]), genes: 3, names }, {});
  assert.deepEqual(Array.from(parts.weights), [1, 0].flatMap(gene => model.types.map((_, type) => model.weights[type * G + gene])));
  // Its first and third gene are the data's last: the one the model calls as the data does is what CellTypist, which knows exact names alone, reads.
  for (const [called, row] of [[one, 0], [three, 2]]) {
    const placed = place({ data: model, positionOf: new Map([[one, 2], [three, 2]]), genes: 3, names: ['x', 'a', called] }, {});
    assert.deepEqual([placed.said.genes, Array.from(placed.parts.weights)], [[called], model.types.map((_, type) => model.weights[type * G + row])], called);
    assert.deepEqual([placed.parts.mean[0], placed.parts.scale[0]], [model.means[row], model.scales[row]], called);
  }
  assert.throws(() => place({ data: model, positionOf: new Map(), genes: 3, names }, {}), { code: 'celltypist-no-gene' });
  assert.deepEqual(most({ counts: { types: 98, genes: 6_639, cells: 1 }, genes: 2_000 }, {}).genes, 2_000);
});

test('the clusters it makes for its own vote are finer the more cells there are, at CellTypist\'s resolutions', () => {
  const input = METHOD.inputs.find(({ role }) => role === 'clusters');
  const at = cells => makerParams(methodOf('leiden'), input, METHOD.options.defaults(), cells);
  assert.deepEqual([4_999, 5_000, 20_000, 40_000, 100_000, 200_000].map(cells => at(cells).resolution), [5, 10, 15, 20, 25, 30]);
  assert.equal(at(1).key_added, 'over_clustering');
});

test('every model CellTypist publishes is called by its own name, which is how its lines load it', t => {
  const library = siblingFile('cellucid-library', 'library/');
  if (skipAbsentSibling(t, library !== null, 'no checkout of cellucid-library (CELLUCID_LIBRARY_ROOT)')) return;
  const own = JSON.parse(readFileSync(`${library}library.json`, 'utf8')).entries.filter(({ id }) => id.startsWith('celltypist-'));
  assert.ok(own.length > 0);
  for (const { id, title } of own) assert.equal(modelName({ entry: id }), title);
  assert.match(METHOD.code({ ...METHOD.options.defaults(), model: { entry: 'celltypist-immune-all-low', version: 'v2', sha256: '0'.repeat(64) } }), /model="Immune_All_Low\.pkl"/);
  const mine = { file: 'mine.pkl', sha256: '0'.repeat(64) };
  assert.equal(modelName(mine), 'mine');
  assert.match(METHOD.code({ ...METHOD.options.defaults(), model: mine }), /model="mine\.pkl"/);
});
