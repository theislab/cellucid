/**
 * The method `edistance` (`assets/js/app/compute/methods/edistance.js`,
 * `kernels/edistance.js`), run whole on a real CRISPR screen and held to
 * pertpy (1.4.0): a cut of Papalexi et al. 2021, 2,000 cells with one guide
 * each, 12 targets beside the non-targeting guides, in scanpy's principal
 * components of it.
 *
 * - Every distance is pertpy's within float32's rounding of its sums, on
 *   every column, on the first ten, and with two categories as one control.
 * - Every p is pertpy's as far as pertpy agrees with itself: its 10,000
 *   permutations by two seeds are the reference, and ours are drawn of the
 *   control's cells alone, once for every target.
 * - What a run writes, says and answers, and its refusals in the method's
 *   words.
 *
 * References: `tests/fixtures/compute/perturbation-reference/`
 * (`scripts/generate-perturbation-reference.py`). What the program computes
 * is held to its definition in `numerics-perturbation.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { EDISTANCE_KERNEL } from '../assets/js/app/compute/kernels/edistance.js';
import { screenIn } from '../assets/js/app/compute/kernels/screen.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { EDISTANCE } from '../assets/js/app/compute/methods/edistance.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf } from './helpers/compute-run.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { PERTURBATION_REFERENCE, SCREEN, perturbationArray } from './helpers/perturbation-reference.mjs';

const { latent, edistance, etest } = PERTURBATION_REFERENCE;
const [CELLS, WIDTH] = latent.shape;
const COMPONENTS = perturbationArray(latent);
const TARGETS = SCREEN.field('gene_target');

/** Of a distance's size: pertpy sums float64 distances of the same float32 components, ours are read off float32 squares. */
const DISTANCE = 1e-6;
/** Standard errors of the difference of two shares of 10,000 draws that a p may lie apart, over the twelve targets. */
const APART = 4;

/** `run` made at once: a sizing the page makes in steps. */
function atOnce(run) {
  let step;
  do step = run.next(); while (step.done !== true);
  return step.value;
}

/** The method's run of `cells` whose targets are `codes`, sized as a plan sizes it. */
function entryOf(params, { codes = TARGETS.codes, values = COMPONENTS, control = [SCREEN.control], categories = TARGETS.categories } = {}) {
  const controlCodes = control.map(name => categories.indexOf(name));
  return exampleEntry(EDISTANCE, {
    params: { control: { field: TARGETS.key, categories: control }, ...params },
    run: () => ({
      shape: {
        cells: codes.length, width: WIDTH, sized: atOnce(screenIn(codes, categories, controlCodes)),
        categories: { field: TARGETS.key, categories: control, codes: controlCodes, cells: controlCodes.map(code => codes.filter(each => each === code).length), all: [...categories] },
      },
      inputs: {
        rep: { key: 'X_pca', parts: { values } },
        control: { key: TARGETS.key, parts: { codes }, answers: { codes: { categories } } },
      },
    }),
  });
}

/** What a run of it wrote and said: its table's rows by the perturbation, their order, its record and its summary. */
function madeOf(params, screen) {
  const [made] = computeInline([entryOf(params, screen)]);
  const { table, labeling } = elementOf(made, 'uns', 'edistance');
  const columns = Object.fromEntries(table.columns.map(({ name, codes, values }) => [name, codes ?? values]));
  const names = Array.from(columns.perturbation, code => labeling.categories[code]);
  const rows = Object.fromEntries(names.map((name, row) => [name, { cells: columns.cells[row], distance: columns.distance[row], p: columns.pvalue[row], adjusted: columns.pvalue_adj[row] }]));
  return { rows, names, summary: made.summary, record: elementOf(made, 'uns', 'edistance_params').value };
}

test('every distance is pertpy\'s, on every column, on the first ten, and with two categories as one control; the farthest first', () => {
  assert.equal(EDISTANCE.kernel, EDISTANCE_KERNEL);
  for (const [name, { n_pcs, control, distance }] of Object.entries(edistance)) {
    const { rows, names, record } = madeOf({ n_pcs, permutations: 1 }, { control });
    assert.deepEqual([...names].sort(), Object.keys(distance).sort(), name);
    for (const [target, own] of Object.entries(distance)) {
      assert.ok(Math.abs(rows[target].distance - own) <= DISTANCE * own, `${name}, ${target}: ${rows[target].distance}, pertpy ${own}`);
    }
    assert.deepEqual(names, Object.keys(distance).sort((a, b) => distance[b] - distance[a]), name);
    assert.deepEqual(record.params, {
      metric: 'edistance', groupby: 'gene_target', control, obsm_key: 'X_pca', n_pcs: n_pcs ?? WIDTH, n_perms: 1, correction: 'fdr_bh', random_state: 0,
    });
  }
});

test('every p is pertpy\'s within the chance of the permutations, and the same targets differ from the control', () => {
  const { permutations, pvalue } = etest;
  const { rows, summary } = madeOf({ permutations });
  const off = [];
  for (const target of Object.keys(pvalue[0])) {
    // Both of pertpy's seeds, each a draw of its own; a permutation counted in is 1 of 10,000.
    const theirs = (pvalue[0][target] + pvalue[1][target]) / 2;
    const chance = Math.sqrt(theirs * (1 - theirs) * (1 / permutations + 1 / (2 * permutations)));
    if (Math.abs(rows[target].p - theirs) > APART * chance + 2 / permutations) off.push(`${target}: ${rows[target].p}, pertpy ${pvalue.map(each => each[target])}`);
  }
  assert.deepEqual(off, []);
  const differ = Object.keys(rows).filter(target => rows[target].adjusted < 0.05);
  assert.deepEqual(differ.sort(), Object.keys(pvalue[0]).filter(target => pvalue[0][target] < 0.01).sort());
  assert.equal(summary.differ, differ.length);
});

test('a run says how many cells and perturbations it compared, and its words what they found', () => {
  // Fifty cells of no category, and one whose place is not finite.
  const codes = TARGETS.codes.map((code, cell) => (cell % 40 === 3 ? -1 : code));
  const values = Float32Array.from(COMPONENTS);
  const nt = TARGETS.categories.indexOf(SCREEN.control);
  const lost = codes.indexOf(nt);
  values[lost * WIDTH + 2] = NaN;
  const { rows, summary } = madeOf({ permutations: 999 }, { codes, values });
  const count = name => codes.filter(code => code === TARGETS.categories.indexOf(name)).length;
  assert.deepEqual([summary.without, summary.non_finite, summary.control_cells, summary.perturbations], [50, 1, count(SCREEN.control) - 1, 12]);
  assert.equal(summary.cells, CELLS - 51);
  for (const [name, { cells }] of Object.entries(rows)) assert.equal(cells, count(name), name);
  const control = { field: 'gene_target', categories: ['NT'] };
  assert.equal(EDISTANCE.answer({ control }, summary), `${summary.differ} of 12 perturbations differ from NT`);
  assert.equal(plainSentence(EDISTANCE.sentence({ control, cells: 'all' }, { ...summary, name: 'edistance' })), `Measured how far each perturbation lies from NT of gene_target: ${summary.differ} of 12 perturbations differ`);
  const notes = EDISTANCE.notes(summary).join(' ');
  assert.match(notes, /^50 cells of no category are left out\. 1 cell with a latent value that is not finite is left out\.$/);
});

test('permutations too few for the perturbations, and a control of few cells, are said', () => {
  const summary = { cells: 5000, control_cells: 60, perturbations: 2000, differ: 0, without: 0, non_finite: 0, permutations_drawn: 1000 };
  const [few, permutations] = EDISTANCE.notes(summary);
  assert.match(few, /control has 60 cells/);
  assert.match(permutations, /1,000 permutations give no p under 0\.001: of 2,000 perturbations.* Take 40,000\.$/);
  assert.deepEqual(EDISTANCE.notes({ ...summary, control_cells: 2000, permutations_drawn: 40_000 }), []);
});

test('no control, no perturbation, a control of one cell and more columns than there are, are refused with what to do', () => {
  const refused = run => {
    try {
      run();
    } catch (error) {
      return refusalSentence(EDISTANCE, error);
    }
    return null;
  };
  assert.match(refused(() => EDISTANCE_KERNEL.resolve({ ...EDISTANCE.options.defaults() }, { cells: 10, width: 4, categories: null })), /control/i);
  assert.match(refused(() => entryOf({ n_pcs: WIDTH + 1 })), new RegExp(`${WIDTH} columns, fewer than the first ${WIDTH + 1}`));
  const nt = TARGETS.categories.indexOf(SCREEN.control);
  assert.match(refused(() => madeOf({}, { codes: TARGETS.codes.map(() => nt) })), /no perturbation to compare/);
  let kept = 0;
  assert.match(refused(() => madeOf({}, { codes: TARGETS.codes.map(code => (code === nt && kept++ > 0 ? -1 : code)) })), /The control has 1 cell .* 2 at least/);
});
