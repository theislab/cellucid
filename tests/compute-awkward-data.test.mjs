/**
 * What a run of every method of Compute does with data that leaves it little
 * or nothing to compute from (`helpers/awkward-data.mjs`) and with whole
 * numbers asked past what the data holds: it answers with something, or it
 * is refused by its method, in the method's words for the code (which name
 * what to do); it never ends in a kernel's or the engine's own words, never
 * answers with no value at all, and never with one value throughout as if it
 * had computed something, unless that is the answer (`ANSWERS`, each with
 * why). A new method is held to it without a line here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import '../assets/js/app/compute/kernels/index.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { AWKWARD } from './helpers/awkward-data.mjs';
import { changed, estimated, madeFrom, said } from './helpers/kernel-properties.mjs';
import { drawing } from './helpers/properties.mjs';

/** The examples of more cells than this are left to the engine's own tests: what is tried here does not grow with the cells. */
const FEW_CELLS = 600;

/** The steps of a method that takes many, where the data is refused before the first or never. */
const FEW_STEPS = Object.freeze({ early_exaggeration_iter: 5, n_iter: 5, n_epochs: 5, maxiter: 5 });

const MEASURED = 'each cell is measured alone, and these measure the same';
const FLAGGED = 'no cell lies past a threshold';
const SCORED = 'each cell is scored alone, and the genes scored are expressed as those they are held against';
const TOGETHER = 'the two cells the graph joins are one cluster';
const AGREE = 'every cell with both labels agrees';
const FLAT = 'a gene that does not vary has a flat trend';
const STILL = 'nothing moves, which its summary says';
const RANKED = 'the one gene that varies has the one score';
const NORMAL = 'no cell differs from the normal ones, so none has gained or lost anything';
const NONE_ABOVE = 'no cell has more of a hashtag than the cells without it, so each is negative, which its note says';
const ONE_TYPE = 'the model gives every cell its likeliest type, here the same';
const ONE_ROW = 'one perturbation is left, whose row is the table';

/** By method, where one value throughout is the answer, and why. */
const ANSWERS = Object.freeze({
  'qc-metrics': { 'a matrix of no value': MEASURED, 'a constant matrix': MEASURED },
  'qc-flags': { 'one cell': FLAGGED, 'two cells': FLAGGED, 'five cells': FLAGGED, 'one number throughout the result read': FLAGGED, 'the result read 0 throughout': FLAGGED },
  'normalize-total': { 'one cell': MEASURED, 'a constant matrix': MEASURED },
  harmony: { 'every cell at one point': STILL, 'every cell at the origin': STILL },
  leiden: { 'two cells': TOGETHER, 'five cells': TOGETHER },
  'label-agreement': { 'two cells': AGREE, 'a category of one cell': AGREE, 'two labelings that say the same': AGREE },
  'gene-trends': { 'a matrix of no value': FLAT, 'a constant matrix': FLAT, 'one gene with values': FLAT, 'one cell with values': FLAT },
  'score-genes': { 'one cell': SCORED, 'two cells': SCORED, 'a matrix of no value': SCORED, 'a constant matrix': SCORED, 'one gene with values': SCORED, 'one cell with values': SCORED },
  'score-genes-cell-cycle': { 'one cell': MEASURED },
  'copy-number': { 'one cell': NORMAL, 'two cells': NORMAL, 'a matrix of no value': NORMAL, 'a constant matrix': NORMAL, 'one gene with values': NORMAL, 'one cell with values': NORMAL },
  scrublet: { 'five cells': FLAGGED },
  'spatial-genes': { 'one gene with values': RANKED },
  hashtags: { 'one cell': NONE_ABOVE, 'a constant matrix': NONE_ABOVE },
  'value-axes': { 'one cell': 'an axis from 0 to 1 of one value holds it at 0' },
  edistance: { 'five cells': ONE_ROW },
  celltypist: { 'one cell': ONE_TYPE, 'a constant matrix': ONE_TYPE, 'one gene with values': ONE_TYPE },
});

/** What a run that cannot leave out one value of the matrix ends in: that the values are not what it reads, or its own code for it. */
const UNREADABLE = Object.freeze(['not-counts', 'matrix-not-finite', 'log1p-overflow', 'celltypist-negative', 'celltypist-not-logged', 'liana-negative', 'copy-number-negative', 'mixscape-negative', 'negative', 'programs-negative']);

/** The example with a few steps of each option that says how many. */
function quick(method, example) {
  const few = Object.entries(FEW_STEPS).filter(([key]) => method.options.entries.some(option => option.key === key));
  return { ...example, params: { ...example.params, ...Object.fromEntries(few) } };
}

/** How many values of its own each thing holds that a run says of the cells, the genes or the pairs of cells (its records, where it writes nothing else). */
function valuesOf({ elements }) {
  const ofCells = elements.filter(element => element.slot !== 'uns');
  return Object.entries(said({ elements: ofCells.length > 0 ? ofCells : elements })).filter(([name]) => !/^uns\/[^.]*\.params\b/.test(name))
    .map(([name, each]) => ({ name, held: new Set(each.flat().filter(value => value !== null && (typeof value !== 'number' || Number.isFinite(value)))).size }));
}

/** What a run says: `tells` where one of its things (`valuesOf`) holds two values or more, `one value`, or `no value`. */
function saysOf(made) {
  const most = Math.max(0, ...valuesOf(made).map(({ held }) => held));
  return most > 1 ? 'tells' : most === 1 ? 'one value' : 'no value';
}

/** What a run ends in: `tells`, `one value`, `no value`, or the code it is refused by; any other end is thrown. */
function endOf(method, example, run) {
  let made;
  try {
    made = madeFrom(method, example, run);
  } catch (error) {
    if (!(error instanceof KernelRefusal)) throw error;
    assert.ok(Object.hasOwn(method.refusals, error.code), `its kernel refuses with '${error.code}', which it does not word`);
    // The words are a line of the run's facts and of what its fills answered, as `run.js` hands them.
    refusalSentence(method, error, Object.fromEntries(Object.entries(run.inputs).map(([role, input]) => [role, input?.answers])));
    return error.code;
  }
  if (made.ended !== null) return 'not-counts';
  return saysOf(made);
}

/** A whole number asked past what the few cells hold, for each option that is one. */
const PAST = 1000;

/** The few cells it is asked of. */
const FIVE = /** @type {{change: (method: Object, run: Object) => Object|null}} */ (AWKWARD.find(({ says }) => says === 'five cells')).change;

/** An example with each whole number of the method asked past the data in turn, where its option takes it. */
function askedPast(method, example) {
  const params = { ...method.options.defaults(), ...example.params };
  return method.options.entries
    .filter(option => option.kind === 'number' && option.integer === true && option.values === undefined && !Object.hasOwn(FEW_STEPS, option.key)
      && !option.check?.(PAST, params))
    .map(option => ({ ...example, name: `${example.name}, ${option.key} ${PAST}`, params: { ...example.params, [option.key]: PAST } }));
}

const examplesOf = method => method.kernel.examples.map(example => [quick(method, example), example.run(drawing(1))]).filter(([, run]) => run !== null && run.shape.cells <= FEW_CELLS);

for (const method of METHODS) {
  test(`${method.id}: data that leaves nothing to compute from is refused by the method`, () => {
    const answers = ANSWERS[method.id] ?? {};
    const answered = new Set();
    const wrong = [];
    for (const [example, run] of examplesOf(method)) {
      for (const { says, change, unreadable = false } of AWKWARD) {
        const awkward = change(method, run);
        if (awkward === null) continue;
        let end;
        try {
          end = endOf(method, example, awkward);
        } catch (error) {
          wrong.push(`${says}, ${example.name}: ends in "${error.message}"`);
          continue;
        }
        if (end === 'no value') wrong.push(`${says}, ${example.name}: answers with no value at all, and says nothing`);
        if (unreadable && !['tells', 'one value', ...UNREADABLE].includes(end)) wrong.push(`${says}, ${example.name}: says '${end}', which is not what is wrong`);
        if (end !== 'one value') continue;
        if (Object.hasOwn(answers, says)) answered.add(says);
        else wrong.push(`${says}, ${example.name}: answers with one value throughout, and says nothing`);
      }
    }
    for (const [example, run] of examplesOf(method)) {
      const few = FIVE(method, run) ?? run;
      for (const past of askedPast(method, example)) {
        try {
          endOf(method, past, few);
        } catch (error) {
          wrong.push(`${past.name}, five cells: ends in "${error.message}"`);
        }
      }
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(Object.keys(answers).filter(says => !answered.has(says)), [], 'an answer of one value that is not one');
  });
}

test('estimated counts are read by every method that reads counts, and only where the reader says that they are', () => {
  const [taken, refused] = [new Set(), new Set()];
  for (const method of METHODS) {
    for (const [example, run] of examplesOf(method)) {
      if (run.shape.expression?.holdsCounts !== true) continue;
      const fractions = changed(method, run, { scale: 0.75 });
      const whole = endOf(method, example, run);
      assert.equal(endOf(method, example, estimated(fractions)), whole, `${method.id}, ${example.name}`);
      if (whole === 'tells') {
        // Each of its numbers too, so that none is as a run leaves it that ended early.
        const held = new Map(valuesOf(madeFrom(method, example, estimated(fractions))).map(each => [each.name, each.held]));
        const lost = valuesOf(madeFrom(method, example, run)).filter(each => each.held > 2 && held.get(each.name) <= 1).map(({ name }) => name);
        assert.deepEqual(lost, [], `${method.id}, ${example.name}: one value throughout`);
      }
      taken.add(method.id);
      if (whole !== 'not-counts' && endOf(method, example, fractions) === 'not-counts') refused.add(method.id);
    }
  }
  // Values the reader took for whole counts, and that are not, end what normalizes or models them.
  assert.deepEqual([...refused].sort(), ['combat', 'decontx', 'dsb', 'gene-trends', 'hashtags', 'highly-variable-genes', 'ingest', 'pca', 'scrublet']);
  assert.ok(taken.has('qc-metrics') && taken.has('normalize-total') && taken.has('liana'));
});

/** A result of nothing that its record, all such a method writes, would tell as numbers: each by its code. */
const RECORDED = Object.freeze([
  ['dendrogram', 'every cell at one point', 'groups-alike'],
  ['paga', 'one category left', 'one-group'],
  ['paga', 'a graph that joins no cells', 'no-labeled-neighbor'],
  ['liana', 'a matrix of no value', 'liana-no-row'],
]);

test('a record of groups that nothing tells apart is refused, not written', () => {
  for (const [id, says, code] of RECORDED) {
    const { change } = /** @type {{change: (method: Object, run: Object) => Object|null}} */ (AWKWARD.find(each => each.says === says));
    for (const [example, run] of examplesOf(methodOf(id))) assert.equal(endOf(methodOf(id), example, change(methodOf(id), run)), code, `${id}, ${says}`);
  }
});
