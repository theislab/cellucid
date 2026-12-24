/**
 * The method `neighborhood-change` (`assets/js/app/compute/methods/neighborhood-change.js`,
 * `kernels/neighborhood-change.js`, over `numerics/programs/edge-groups.js`
 * and `pair-changes.js`), run as the page runs it and held to the ratios of
 * a planted tissue (`scripts/generate-spatial-reference.py`) and to limma's
 * test of them (`scripts/generate-neighborhood-change-reference.R`): of its
 * sections as samples, two of each condition, and of two halves of each
 * section's cells compared within it.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { NEIGHBORHOOD_CHANGE_KERNEL } from '../assets/js/app/compute/kernels/neighborhood-change.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { readCodes, readGraph } from './helpers/dataset-folder.mjs';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';
import { CELLS, REFERENCE, plantedTissue } from './helpers/spatial-reference.mjs';

const CHANGE = methodOf('neighborhood-change');
const { tissue: LIMMA } = JSON.parse(readFileSync(new URL('./fixtures/compute/neighborhood-change-reference.json', import.meta.url), 'utf8'));
const KEY = 'cell_type_nhood_change';

/** A labeling as a run is handed it: its codes and the names of its categories. */
const labels = (codes, categories) => ({ codes: Int32Array.from(codes), categories });

/** A run of two conditions of `condition` (the first is the reference) over the samples, the sections (null: one) and a graph. */
function compared({ types, condition, samples, sections = null, graph, paired = false, named = null }) {
  const cells = types.codes.length;
  const asked = named ?? condition.categories.slice(0, 2);
  const codes = asked.map(name => condition.categories.indexOf(name));
  const read = { condition: condition.codes, samples: samples?.codes ?? null, sections: sections?.codes ?? null, within: null };
  const categories = { field: 'condition', categories: asked, codes, cells: codes.map(code => condition.codes.filter(each => each === code).length), all: condition.categories };
  const labeling = (key, field) => (field === null ? null : { key, categories: field.categories.length });
  const shape = {
    cells, entriesMost: graph.indices.length, categories,
    labelings: { groupby: labeling('cell_type', types), samples: labeling('donor', samples), sections: labeling('section', sections), within: null },
  };
  const options = { groupby: 'cell_type', condition: { field: 'condition', reference: asked[0], test: asked[1] }, sample_key: samples === null ? null : 'donor', paired };
  if (samples !== null) {
    const sizing = NEIGHBORHOOD_CHANGE_KERNEL.sizedBy.sizes(shape, read, { samples: samples.categories });
    let step = sizing.next();
    while (!step.done) step = sizing.next();
    shape.sized = step.value;
  }
  const field = (key, of) => (of === null ? { key: null, parts: { codes: new Int32Array(0) } } : { key, parts: { codes: of.codes }, categories: of.categories });
  const { made, resolved } = runAlone(CHANGE, options, shape, {
    sections: field('section', sections), within: field(null, null), groupby: field('cell_type', types), condition: field('condition', condition), samples: field('donor', samples),
    graph: { key: 'spatial_connectivities', parts: { indptr: Int32Array.from(graph.indptr), indices: Int32Array.from(graph.indices) } },
  });
  return { made, params: resolved.params, element: elementAt(made, KEY, 'uns') };
}

/** Two lists of numbers, NaN beside null, the same within `allowed` of the larger. */
function near(ours, theirs, allowed, what) {
  assert.equal(ours.length, theirs.length, what);
  ours.forEach((value, at) => {
    const other = theirs[at];
    if (other === null) assert.ok(Number.isNaN(value), `${what} ${at}: ${value}, theirs none`);
    else assert.ok(Math.abs(value - other) <= allowed * Math.max(1, Math.abs(other)), `${what} ${at}: ${value}, theirs ${other}`);
  });
}

/** The record held to the tissue's ratios and to limma's test of them. */
function likeLimma({ value }, of) {
  assert.deepEqual(Array.from(value.count.$array), REFERENCE.change[of].seen, `${of}: the edges`);
  near(Array.from(value.log2.$array), REFERENCE.change[of].log2, 1e-13, `${of}: log2`);
  near(Array.from(value.statistic.$array), LIMMA[of].statistic, 1e-8, `${of}: t`);
  near(Array.from(value.pvalue.$array), LIMMA[of].p, 1e-8, `${of}: p`);
  near(Array.from(value.pvalue_adj.$array), LIMMA[of].adjusted, 1e-8, `${of}: adjusted p`);
}

test('each sample\'s ratios are those of its own sections, and the conditions are tested as limma tests them, apart and within each sample', async t => {
  const { reader, places, sections, types } = await plantedTissue(t);
  const [graph, condition] = await Promise.all([readGraph(reader, 'spatial_connectivities', { directed: true }), readCodes(reader, 'condition', CELLS)]);
  const { made, params, element } = compared({ types, condition, samples: sections, sections, graph });
  likeLimma(element, 'sections');
  assert.deepEqual(params, { groupby: 'cell_type', condition: { field: 'condition', reference: 'control', test: 'treated' }, sample_key: 'donor', paired: false, section_key: 'section', within_key: null });
  assert.deepEqual([element.value.samples, element.value.sample_condition], [['s1', 's2', 's3', 's4'], ['control', 'control', 'treated', 'treated']]);
  assert.deepEqual(element.value.log2.shape, [4, 4, 4]);
  const { pairs_more: more, pairs_less: less, ...said } = made.summary;
  assert.deepEqual(said, { cells: CELLS, types: 4, edges: 6 * CELLS, sections: 4, reference_samples: 2, test_samples: 2, samples_in_both: 0, pairs_tested: LIMMA.sections.tested });
  assert.equal(more + less, LIMMA.sections.adjusted.filter((p, at) => p !== null && p < 0.05 && at % 4 >= Math.floor(at / 4)).length, 'each pair counts once');
  // The T cells planted among the epithelium of the treated sections: the two lie together more there.
  const [epithelial, tCell] = ['Epithelial', 'T cell'].map(name => types.categories.indexOf(name));
  assert.ok(element.value.difference.$array[epithelial * 4 + tCell] > 1);

  const halves = labels(Array.from({ length: CELLS }, (_, cell) => cell % 2), ['one', 'other']);
  const cut = labels(Array.from(sections.codes, (section, cell) => 2 * section + (places[2 * cell] >= 150 ? 1 : 0)), Array.from({ length: 8 }, (_, part) => `part ${part}`));
  const paired = compared({ types, condition: halves, samples: sections, sections: cut, graph, paired: true });
  likeLimma(paired.element, 'halves');
  assert.deepEqual(paired.element.value.sample_condition, ['one', 'other', 'one', 'other', 'one', 'other', 'one', 'other']);
  assert.deepEqual([paired.made.summary.samples_in_both, paired.made.summary.samples_left_out], [4, 0]);
});

/** The cells of a planted sample, each in one section, and how many of the others there each is joined to. */
const OWN = 500;
const DEGREE = 6;

/** Eight samples, four of each condition, whose cells lie as chance has it: `share` of them of type A in each condition. */
function plantedSamples(seed, share) {
  const rng = makeStream(seed);
  const cells = 8 * OWN;
  const sampleOf = Array.from({ length: cells }, (_, cell) => Math.floor(cell / OWN));
  const conditionOf = sampleOf.map(sample => sample % 2);
  const types = conditionOf.map(condition => (rng.unit() < share[condition] ? 0 : 1 + rng.below(2)));
  const indices = [];
  const indptr = [0];
  for (let cell = 0; cell < cells; cell++) {
    const beside = new Set();
    while (beside.size < DEGREE) {
      const other = sampleOf[cell] * OWN + rng.below(OWN);
      if (other !== cell) beside.add(other);
    }
    indices.push(...[...beside].sort((one, other) => one - other));
    indptr.push(indices.length);
  }
  const samples = labels(sampleOf, Array.from({ length: 8 }, (_, sample) => `d${sample}`));
  return { types: labels(types, ['A', 'B', 'C']), samples, sections: samples, condition: labels(conditionOf, ['ctrl', 'stim']), graph: { indptr, indices } };
}

test('a type that only grows more common changes no pair, and a sample whose section is given twice counts once', () => {
  const planted = plantedSamples(7, [0.15, 0.6]);
  const { made, element } = compared(planted);
  assert.deepEqual([made.summary.pairs_tested, made.summary.pairs_more, made.summary.pairs_less], [6, 0, 0]);
  for (const difference of element.value.difference.$array) assert.ok(Math.abs(difference) < 0.15, `a change of ${difference} where only the shares changed`);

  // The first sample's section a second time, as another section of the same sample: twice its edges, not another sample.
  const cells = planted.types.codes.length;
  const again = field => labels([...field.codes, ...field.codes.subarray(0, OWN)], field.categories);
  const { indptr, indices } = planted.graph;
  const twice = compared({
    types: again(planted.types), condition: again(planted.condition), samples: again(planted.samples),
    sections: labels([...planted.sections.codes, ...new Int32Array(OWN).fill(8)], [...planted.sections.categories, 'again']),
    graph: {
      indptr: [...indptr, ...indptr.slice(1, OWN + 1).map(entry => entry + indices.length)],
      indices: [...indices, ...indices.slice(0, indptr[OWN]).map(cell => cell + cells)],
    },
  });
  assert.equal(twice.made.summary.reference_samples, 4);
  twice.element.value.log2.$array.forEach((ratio, at) => {
    const once = element.value.log2.$array[at];
    if (at >= 9) assert.ok(Object.is(ratio, once), `another sample's ratio ${at} moved`);
    // Of its own, only the half edge added weighs half as much.
    else assert.ok(Math.abs(ratio - once) < 0.01, `the sample's ratio ${at}: ${once}, ${ratio} given twice`);
  });
});

test('what cannot be compared is refused with what to do, and its lines name the fields, the graph and the test', () => {
  const planted = plantedSamples(3, [0.3, 0.3]);
  const refused = (changed, options = {}) => {
    let refusal = null;
    assert.throws(() => compared({ ...planted, ...changed, ...options }), error => { refusal = error; return typeof error.code === 'string'; });
    return CHANGE.refusals[refusal.code](refusal.facts).replaceAll(/<\/?cellucid-data>/g, '');
  };
  const cells = planted.types.codes.length;
  assert.match(refused({ samples: null }), /^The test is of samples: choose the field that says which donor or sample each cell is of/);
  assert.match(refused({ condition: labels(planted.condition.codes, ['ctrl', 'stim', 'none']), named: ['ctrl', 'none'] }), /^No cell of "none" \("condition"\) is among these cells/);
  assert.match(refused({ samples: labels(planted.condition.codes, ['one', 'two']) }), /^"stim" has 1 sample with cells in a section here, and a test compares at least 2 of each condition/);
  assert.match(refused({ paired: true }), /^Pairing compares samples with cells of both conditions, at least 3 of them, and these cells hold 0/);
  assert.match(refused({ types: labels(new Int32Array(cells), ['A', 'B', 'C']) }), /^All 4,000 cells of these samples with a type are of one type/);
  assert.match(refused({ graph: { indptr: new Int32Array(cells + 1), indices: [] } }), /has a neighbor with one in its own section\. Run Tissue neighbors first/);

  const at = (slot, key) => ({ slot, key, modality: null, from: { file: 'x' }, columns: null });
  const asked = { ...CHANGE.options.defaults(), groupby: 'cell_type', condition: { field: 'age', reference: 'young', test: 'old' }, sample_key: 'donor', section_key: 'slice' };
  const lines = CHANGE.code(asked, { graph: at('obsp', 'beside') });
  for (const said of ['factor(sce[["cell_type"]])', 'colPair(sce, "beside", asSparse = TRUE)', 'section <- factor(sce[["slice"]])', 'sample = factor(sce[["donor"]])', 'factor(sce[["age"]], levels = c("young", "old"))', 'model.matrix(~ condition, design)', 'limma::eBayes(']) {
    assert.ok(lines.includes(said), `the lines name ${said}`);
  }
  assert.ok(CHANGE.code({ ...asked, paired: true, within_key: 'slide' }).includes('model.matrix(~ sample + condition, design)'));
  assert.ok(CHANGE.code({ ...asked, within_key: 'slide' }).includes('interaction(sce[["slice"]], sce[["slide"]], drop = TRUE)'));
  assert.equal(CHANGE.sentence(asked), 'Compared how often the categories of cell_type lie side by side within each section of slice, old against young (age), across donor');
});
