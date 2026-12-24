/**
 * Cell types from a linear model as numbers: `programs/linear-model.js` and
 * `programs/cluster-vote.js`, against CellTypist's own scores, labels and
 * votes (`tests/fixtures/annotation/celltypist-*.json`, written by
 * `scripts/generate-celltypist-reference.py`, which says what each holds),
 * and against its answers with a model it publishes, by the library's file.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { makeUniqueNames } from '../assets/js/data/data-mapping.js';
import { readCatalogEntries } from '../assets/js/data/library/catalog.js';
import { modelOnGenes, parseCelltypistModel } from '../assets/js/data/library/celltypist-model.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { CLUSTER_VOTE } from '../assets/js/numerics/programs/cluster-vote.js';
import { LINEAR_MODEL, aboveWords } from '../assets/js/numerics/programs/linear-model.js';
import { skipAbsentSibling } from '../scripts/shared-files.mjs';
import { siblingFile } from './helpers/sibling-file.mjs';
import { BOTH_WAYS, LOGGED, annotationFixture, madeData, realData } from './helpers/annotation-data.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

/** How near the scores are to CellTypist's: the order its sums add in is another one. */
const NEAR = 1e-12;

/** A model of a reference, its numbers unpacked. */
const modelOf = ({ types, genes, ...packed }) => ({ types, genes, ...Object.fromEntries(['weights', 'intercepts', 'means', 'scales'].map(name => [name, unpacked(packed[name])])) });

/** The model on a dataset's genes: the genes both have, ascending, each with its row of the model (a repeated name is its first gene). */
function placeModel(names, model) {
  const rowOf = new Map();
  const position = new Map();
  names.forEach((name, at) => {
    if (!position.has(name)) position.set(name, at);
  });
  model.genes.forEach((name, row) => {
    if (position.has(name)) rowOf.set(position.get(name), row);
  });
  const found = Int32Array.from(rowOf.keys()).sort();
  const rows = Array.from(found, gene => rowOf.get(gene));
  return { found, rows, inputs: modelOnGenes(model, rows) };
}

/** `linear-model` on a dataset: its outputs and summary. */
async function predict(data, model, placed, { orientation, clusters = 0, clusterOf = new Int32Array(0), asked = new Int32Array(0), threshold = null, probabilities = false } = {}) {
  const { outputs, summary } = runInline(LINEAR_MODEL, {
    params: { types: model.types.length, clusters, threshold, probabilities, ...LOGGED },
    inputs: { ...await data.read(placed.found, orientation), totals: data.totals, ...placed.inputs, clusterOf, asked },
  });
  assert.deepEqual([summary.nonFinite, summary.negative], [0, 0]);
  return { ...outputs, summary };
}

/** Each cell's label in the words of a run of CellTypist's: `prob match`'s types above the threshold joined in the model's order. */
function wordsAbove(above, types) {
  const words = aboveWords(types.length);
  return Array.from({ length: above.length / words }, (_, cell) => types.filter((_, t) => (above[cell * words + (t >>> 5)] >>> (t & 31)) & 1).join('|') || 'Unassigned');
}

/** The vote of cells' labels, given as text, within clusters: each cluster's label in words. */
function voteOf(labels, clusterOf, clusters, leastShare) {
  const names = [...new Set(labels)];
  const order = [...names].sort();
  const place = new Map(names.map((name, at) => [name, at]));
  const vote = runInline(CLUSTER_VOTE, {
    params: { labels: names.length, clusters, leastShare },
    inputs: { label: Int32Array.from(labels, name => place.get(name)), clusterOf, placeOf: Int32Array.from(names, name => order.indexOf(name)) },
  }).outputs;
  const said = new Array(clusters);
  vote.code.forEach((code, cell) => {
    said[clusterOf[cell]] ??= code === names.length ? 'Heterogeneous' : names[code];
  });
  return { ...vote, said, ofCells: Array.from(vote.code, code => (code === names.length ? 'Heterogeneous' : names[code])) };
}

function assertNear(ours, theirs, bar, what) {
  assert.equal(ours.length, theirs.length, `${what}: as many`);
  let most = 0;
  for (let at = 0; at < theirs.length; at++) most = Math.max(most, Math.abs(ours[at] - theirs[at]) / Math.max(1, Math.abs(theirs[at])));
  assert.ok(most <= bar, `${what}: ${most} apart`);
}

test('linear model: the made data\'s labels, second choices, probabilities, types above the threshold and clusters are CellTypist\'s, by cells and by genes', async () => {
  const reference = annotationFixture('celltypist-made');
  const { threshold } = reference;
  const model = modelOf(reference.model);
  const data = madeData();
  const placed = placeModel(data.names, model);
  assert.equal(placed.found.length, reference.genesFound);
  const T = model.types.length;
  const [scores, probabilities, sums, values] = ['scores', 'probabilities', 'clusterScores', 'clusterValues'].map(name => unpacked(reference[name]));
  const clusterOf = Int32Array.from(reference.clusters.codes);
  const clusters = reference.clusters.names.length;
  const size = new Int32Array(clusters);
  for (const cluster of clusterOf) size[cluster]++;
  for (const [way, orientation] of BOTH_WAYS) {
    const made = await predict(data, model, placed, { orientation, clusters, clusterOf, threshold, probabilities: true });
    assert.deepEqual([...made.label], reference.first, `${way}: the labels`);
    assert.deepEqual([...made.second], reference.second, `${way}: the second choices`);
    assertNear(made.score, Float64Array.from(made.label, (type, cell) => scores[cell * T + type]), NEAR, `${way}: the scores`);
    assertNear(made.secondScore, Float64Array.from(made.second, (type, cell) => scores[cell * T + type]), NEAR, `${way}: the second scores`);
    assert.deepEqual(made.confidence, Float32Array.from(made.label, (type, cell) => made.probabilities[cell * T + type]), `${way}: a cell's confidence is its label's probability`);
    assert.deepEqual(made.secondConfidence, Float32Array.from(made.second, (type, cell) => made.probabilities[cell * T + type]), `${way}: and the second's`);
    assertNear(made.probabilities, probabilities, 1e-7, `${way}: every probability`);
    const several = wordsAbove(made.above, model.types);
    assert.deepEqual(several, reference.prob.codes.map(code => reference.prob.names[code]), `${way}: the types above ${threshold}`);

    // A cluster's scores and scaled values are its cells' on average, and one splits into the other, gene by gene.
    assertNear(made.clusterScores.map((mean, at) => mean * size[Math.floor(at / T)]), sums, 1e-11, `${way}: the clusters' scores`);
    const G = placed.found.length;
    const column = new Map(reference.foundGenes.map((row, at) => [row, at]));
    assertNear(made.clusterValues.map((mean, at) => mean * size[Math.floor(at / G)]), Float64Array.from({ length: clusters * G }, (_, at) => values[Math.floor(at / G) * G + column.get(placed.rows[at % G])]), 1e-11, `${way}: the clusters' values`);
    const { weights, intercept } = placed.inputs;
    for (let cluster = 0; cluster < clusters; cluster++) {
      let apart = intercept[0] - intercept[1];
      for (let gene = 0; gene < G; gene++) apart += (weights[gene * T] - weights[gene * T + 1]) * made.clusterValues[cluster * G + gene];
      assertNear([apart], [made.clusterScores[cluster * T] - made.clusterScores[cluster * T + 1]], 1e-11, `${way}: cluster ${cluster}'s two scores apart`);
    }

    for (const [mode, labels] of [['best', Array.from(made.label, type => model.types[type])], ['prob', several]]) {
      for (const [share, voted] of Object.entries(reference[mode].votes)) {
        const vote = voteOf(labels, clusterOf, clusters, Number(share));
        assert.deepEqual(vote.said, voted.labels, `${way}, ${mode}, at least ${share}: the clusters' labels`);
        // The confidence of the voted label: the highest where that is no type of the model.
        const asked = Int32Array.from(vote.ofCells, name => model.types.indexOf(name));
        const again = await predict(data, model, placed, { orientation, asked });
        assertNear(again.confidence, voted.confidence, 1e-7, `${way}, ${mode}, at least ${share}: the voted label's confidence`);
        assert.deepEqual(again.label, made.label);
      }
    }
  }
});

test('linear model: a model of two types that holds one row of weights is that row and its negative', async () => {
  const reference = annotationFixture('celltypist-made');
  const data = madeData();
  const placed = placeModel(data.names, modelOf(reference.model));
  const T = reference.model.types.length;
  const weights = Float64Array.from({ length: 2 * placed.found.length }, (_, at) => (at % 2 === 0 ? -1 : 1) * placed.inputs.weights[Math.floor(at / 2) * T + 2]);
  const intercept = Float64Array.of(-placed.inputs.intercept[2], placed.inputs.intercept[2]);
  const two = await predict(data, { types: ['no', 'yes'] }, { ...placed, inputs: { ...placed.inputs, weights, intercept } });
  const scores = unpacked(reference.scores);
  two.label.forEach((label, cell) => {
    const score = scores[cell * T + 2];
    assert.equal(label, score > 0 ? 1 : 0);
    assert.equal(two.secondScore[cell], -two.score[cell]);
    assert.ok(Math.abs(two.score[cell] - Math.abs(score)) < NEAR * Math.max(1, Math.abs(score)));
  });
});

test('linear model: 10k PBMCs with a model CellTypist trained get its labels, its scores and its votes', async t => {
  const reference = annotationFixture('celltypist-pbmc');
  const data = await realData(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (data === null) return;
  const model = modelOf(reference.model);
  const placed = placeModel(data.names, model);
  assert.equal(placed.found.length, reference.genesFound);
  const T = model.types.length;
  const clusterOf = Int32Array.from(unpacked(reference.clusters.codes));
  const clusters = reference.clusters.count;
  const made = await predict(data, model, placed, { clusters, clusterOf, threshold: reference.prob.threshold, probabilities: true });
  assert.deepEqual(made.label, Int32Array.from(unpacked(reference.first)));
  assert.deepEqual(made.second, Int32Array.from(unpacked(reference.second)));
  assertNear(made.score, unpacked(reference.firstScore), NEAR, 'the scores');
  assertNear(made.secondScore, unpacked(reference.secondScore), NEAR, 'the second scores');
  const sampled = unpacked(reference.sampleScores);
  assertNear(Array.from(sampled, (_, at) => made.probabilities[Math.floor(at / T) * reference.sampleEvery * T + (at % T)]), sampled.map(score => 1 / (1 + Math.exp(-score))), 1e-7, 'every probability');
  const several = unpacked(reference.prob.codes);
  assert.deepEqual(wordsAbove(made.above, model.types), Array.from(several, code => reference.prob.names[code]));
  const size = new Int32Array(clusters);
  for (const cluster of clusterOf) size[cluster]++;
  assertNear(made.clusterScores.map((mean, at) => mean * size[Math.floor(at / T)]), unpacked(reference.clusterScores), 1e-11, 'the clusters\' scores');
  const labels = Array.from(made.label, type => model.types[type]);
  for (const [share, voted] of Object.entries(reference.votes)) assert.deepEqual(voteOf(labels, clusterOf, clusters, Number(share)).said, voted, `the vote at least ${share}`);
});

test('linear model: the library\'s file of a model CellTypist publishes gives CellTypist\'s own answer for 10k PBMCs', async t => {
  const library = siblingFile('cellucid-library', 'library/');
  if (skipAbsentSibling(t, library !== null, 'no checkout of cellucid-library (CELLUCID_LIBRARY_ROOT)')) return;
  const data = await realData(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (data === null) return;
  const reference = annotationFixture('celltypist-immune-all-low');
  const { entry, version } = reference.model;
  const { path } = readCatalogEntries(JSON.parse(readFileSync(`${library}library.json`, 'utf8'))).find(({ id }) => id === entry).versions.find(each => each.version === version);
  const model = parseCelltypistModel(gunzipSync(readFileSync(`${library}${path}`)));
  // Two genes of one name are told apart as anndata does it, and the model names one so (`MATR3-1`).
  const placed = placeModel(makeUniqueNames(data.names).names, model);
  assert.equal(placed.found.length, reference.genesFound);
  const made = await predict(data, model, placed);
  assert.deepEqual(made.label, Int32Array.from(unpacked(reference.first)));
  assert.deepEqual(made.second, Int32Array.from(unpacked(reference.second)));
  assertNear(made.score, unpacked(reference.firstScore), NEAR, 'the scores');
  assertNear(made.secondScore, unpacked(reference.secondScore), NEAR, 'the second scores');
});
