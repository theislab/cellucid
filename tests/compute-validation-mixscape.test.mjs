/**
 * The method `mixscape` (`assets/js/app/compute/methods/mixscape.js`,
 * `kernels/mixscape.js`), run whole on a real CRISPR screen and held to
 * pertpy (1.4.0): a cut of Papalexi et al. 2021, 2,000 cells with one guide
 * each, 12 targets beside the non-targeting guides, three replicates.
 *
 * - With the exact nearest cells of the control and a start from the means
 *   of the two groups, which is what the method computes, pertpy changes the
 *   same genes and calls the same cells perturbed, whole, with the neighbors
 *   of each replicate, and with the classes of each replicate too.
 * - Against pertpy as it is (approximate neighbors, a start drawn by a seed)
 *   the classes agree as far as pertpy's of two seeds do.
 * - A planted screen; what a run writes, says and answers; and its refusals
 *   in the method's words.
 *
 * References: `tests/fixtures/compute/perturbation-reference/`
 * (`scripts/generate-perturbation-reference.py`). What each program computes
 * is held to its definition in `numerics-perturbation.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { MIXSCAPE_KERNEL } from '../assets/js/app/compute/kernels/mixscape.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { MIXSCAPE } from '../assets/js/app/compute/methods/mixscape.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf } from './helpers/compute-run.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { PERTURBATION_REFERENCE, SCREEN, perturbationArray } from './helpers/perturbation-reference.mjs';

const { latent, mixscape } = PERTURBATION_REFERENCE;
const [CELLS, WIDTH] = latent.shape;
const COMPONENTS = perturbationArray(latent);
const TARGETS = SCREEN.field('gene_target');
const REPLICATES = SCREEN.field('replicate');
const COUNTS = SCREEN.counts();
const GENES = SCREEN.genes.length;
const MATRIX = inMemoryMatrix({ format: 'csr', shape: [CELLS, GENES], ...COUNTS });
const NT = TARGETS.categories.indexOf(SCREEN.control);

/**
 * How far a chance may lie from pertpy's: its signature is kept in float32,
 * and the logarithm of a mean of such values moves the last steps of a
 * mixture that is still settling.
 */
const CHANCE = 1e-4;

/** The genes a target changes for its cells to be told apart, where the options do not say. */
const MIN_GENES = MIXSCAPE.options.defaults().min_de_genes;

/** `run` made at once: a sizing the page makes in steps. */
function atOnce(run) {
  let step;
  do step = run.next(); while (step.done !== true);
  return step.value;
}

/** The method's run of the screen, or of one like it, sized as a plan sizes it. */
function entryOf(params, {
  codes = TARGETS.codes, categories = TARGETS.categories, values = COMPONENTS, matrix = MATRIX, control = [SCREEN.control], replicates = null, holdsCounts = true, orientation = BY_CELLS,
} = {}) {
  const field = { field: TARGETS.key, categories: control, codes: control.map(name => categories.indexOf(name)), all: [...categories] };
  const sized = atOnce(MIXSCAPE_KERNEL.sizedBy.sizes(
    { categories: field, labelings: {} }, { control: codes, split_by: replicates?.codes ?? null }, { control: categories, split_by: replicates?.categories ?? null },
  ));
  return exampleEntry(MIXSCAPE, {
    params: { control: { field: field.field, categories: control }, split_by: replicates === null ? false : replicates.key, ...params },
    run: () => ({
      shape: {
        cells: codes.length, width: WIDTH, sized, target_sum: 1e4, totals: { source: 'summed' },
        categories: { ...field, cells: field.codes.map(code => codes.filter(each => each === code).length) },
        labelings: { split_by: replicates === null ? null : { key: replicates.key, categories: replicates.categories.length } },
        expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: orientation === BY_CELLS ? 'cells' : 'genes', holdsCounts, varAxis: 'var' },
      },
      inputs: {
        matrix: { key: null, parts: { matrix } },
        rep: { key: 'X_pca', parts: { values } },
        control: { key: field.field, parts: { codes }, answers: { codes: { categories } } },
        ...(replicates === null ? {} : { split_by: { key: replicates.key, parts: { codes: replicates.codes }, answers: { codes: { categories: replicates.categories } } } }),
      },
    }),
  }, { orientation });
}

/** What a run of it wrote and said: the label, the overall one and the chance of every cell, the table's rows, the genes each changes, the record and the summary. */
function madeOf(params, screen = {}) {
  const [made] = computeInline([entryOf(params, screen)]);
  const labelsOf = key => {
    const { codes, categories } = elementOf(made, 'obs', key).column;
    return Array.from(codes, code => (code < 0 ? null : categories[code]));
  };
  const { table, labeling } = elementOf(made, 'uns', 'mixscape');
  const columns = table.columns.map(({ name, kind, codes, values, texts }) => [name, kind === 'labels' ? Array.from(codes, code => labeling.categories[code]) : kind === 'text' ? Array.from(codes, code => texts[code]) : Array.from(values)]);
  const words = Math.ceil(GENES / 32);
  const genesOf = group => Array.from({ length: GENES }, (_, gene) => gene).filter(gene => (made.read.changed[group * words + (gene >> 5)] >>> (gene & 31)) & 1);
  return {
    classes: labelsOf('mixscape_class'), overall: labelsOf('mixscape_class_global'), chance: elementOf(made, 'obs', 'mixscape_class_p_ko').column.values,
    rows: Array.from({ length: columns[0][1].length }, (_, row) => Object.fromEntries(columns.map(([name, held]) => [name, held[row]]))),
    genesOf, record: elementOf(made, 'uns', 'mixscape_params').value.params, summary: made.summary,
  };
}

const TARGET_NAMES = TARGETS.categories.filter(name => name !== SCREEN.control);
/** The run each of pertpy's exact ones is compared with. */
const RUNS = { whole: {}, neighbors: { replicates: REPLICATES }, each: { replicates: REPLICATES, params: { split_classes: true } } };

test('with the exact neighbors and a start from the groups\' means pertpy changes the same genes and calls the same cells, whole, by the neighbors of each replicate and by its classes', () => {
  assert.equal(MIXSCAPE.kernel, MIXSCAPE_KERNEL);
  for (const [name, { replicates = null, params = {} }] of Object.entries(RUNS)) {
    for (const orientation of [BY_CELLS, BY_GENES]) {
      const { classes, overall, chance, genesOf } = madeOf(params, { replicates, orientation });
      const { genes, chance: theirs, perturbed } = mixscape[name];
      const splits = Object.keys(genes);
      for (const [at, target] of TARGET_NAMES.entries()) {
        for (const [set, split] of splits.entries()) {
          const changed = genesOf(at * splits.length + set);
          // pertpy keeps none of a target that changes too few.
          assert.deepEqual(changed.length < MIN_GENES ? [] : changed, genes[split][target], `${name}: the genes of ${target} in ${split}`);
        }
      }
      const [own, called] = [perturbationArray(theirs), perturbationArray(perturbed)];
      let farthest = 0;
      for (let cell = 0; cell < CELLS; cell++) {
        const target = TARGETS.categories[TARGETS.codes[cell]];
        const label = target === SCREEN.control ? target : `${target} ${called[cell] === 1 ? 'KO' : 'NP'}`;
        assert.equal(classes[cell], label, `${name}: cell ${cell}`);
        assert.equal(overall[cell], target === SCREEN.control ? target : label.slice(target.length + 1));
        if (target !== SCREEN.control) farthest = Math.max(farthest, Math.abs(chance[cell] - own[cell]));
      }
      assert.ok(farthest <= CHANCE, `${name}: a chance lies ${farthest} from pertpy's`);
    }
  }
});

test('against pertpy as it is, its neighbors approximate and its start drawn, the classes agree as those of two of its seeds do', () => {
  const { classes, rows } = madeOf({}, { replicates: REPLICATES });
  const ours = Uint16Array.from(classes, label => Number(label.endsWith(' KO')));
  const drawn = mixscape.drawn.map(({ perturbed }) => perturbationArray(perturbed));
  const targeted = Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => TARGETS.codes[cell] !== NT);
  const agree = (a, b) => targeted.filter(cell => a[cell] === b[cell]).length / targeted.length;
  for (const theirs of drawn) assert.ok(agree(ours, theirs) >= 0.985, `${agree(ours, theirs)} of the cells, pertpy's two seeds ${agree(...drawn)}`);
  for (const { perturbation, share, cells } of rows) {
    for (const theirs of drawn) {
      const of = targeted.filter(cell => TARGETS.categories[TARGETS.codes[cell]] === perturbation);
      assert.equal(of.length, cells);
      assert.ok(Math.abs(share - of.filter(cell => theirs[cell] === 1).length / cells) <= 0.06, perturbation);
    }
  }
});

/** A screen planted in the counts of the control's cells: `A` raises 40 genes in all its cells, `B` in every other of them, `C` in none, `D` is three cells of `A`'s kind. */
function planted() {
  const control = Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => TARGETS.codes[cell] === NT);
  const names = ['A', 'B', 'C', 'D', 'NT'];
  const kind = at => (at < 12 ? (at % 4 === 0 ? 3 : 4) : at % 5 === 4 ? 0 : at % 5 === 3 ? 1 : at % 5 === 2 ? 2 : 4);
  const codes = Int32Array.from(control, (_, at) => kind(at));
  const moved = control.map((_, at) => codes[at] === 0 || codes[at] === 3 || (codes[at] === 1 && at % 2 === 0));
  const [indptr, indices, data] = [[0], [], []];
  const values = new Float32Array(control.length * WIDTH);
  for (const [row, cell] of control.entries()) {
    const held = new Map();
    for (let e = COUNTS.indptr[cell]; e < COUNTS.indptr[cell + 1]; e++) held.set(COUNTS.indices[e], COUNTS.data[e]);
    if (moved[row]) for (let gene = 5; gene < GENES; gene += GENES / 40) held.set(Math.floor(gene), (held.get(Math.floor(gene)) ?? 0) + 6);
    for (const gene of [...held.keys()].sort((a, b) => a - b)) {
      indices.push(gene);
      data.push(held.get(gene));
    }
    indptr.push(indices.length);
    values.set(COMPONENTS.subarray(cell * WIDTH, (cell + 1) * WIDTH), row * WIDTH);
  }
  return { codes, categories: names, values, matrix: inMemoryMatrix({ format: 'csr', shape: [control.length, GENES], indptr, indices, data }), moved };
}

test('of a planted screen the target that moves every cell is perturbed, the one that moves half in that half, the one that moves none in none', () => {
  const screen = planted();
  const { rows, classes, summary, chance } = madeOf({}, screen);
  const of = Object.fromEntries(rows.map(row => [row.perturbation, row]));
  assert.ok(of.A.share > 0.95, `A: ${of.A.share}`);
  assert.ok(Math.abs(of.B.share - 0.5) < 0.05, `B: ${of.B.share}`);
  for (const [cell, code] of screen.codes.entries()) if (code === 1) assert.equal(classes[cell], screen.moved[cell] ? 'B KO' : 'B NP');
  // No gene changes, or too few cells are there for one to be told.
  for (const name of ['C', 'D']) assert.deepEqual([of[name].genes < 5, of[name].perturbed], [true, 0], name);
  assert.equal(of.D.cells, 3);
  for (const [cell, code] of screen.codes.entries()) if (code === 4) assert.equal(chance[cell], 0);
  assert.deepEqual([summary.perturbations, summary.found, summary.unchanged, summary.unfound], [4, 2, 2, 0]);
});

test('a run says what it compared and what it left out, records what it read, and its words say what it found', () => {
  // Fifty cells of no category, one with no place, one of no replicate, and a replicate with one cell of the control.
  const codes = TARGETS.codes.map((code, cell) => (cell % 40 === 3 ? -1 : code));
  const values = Float32Array.from(COMPONENTS);
  const splits = REPLICATES.codes.slice();
  const small = REPLICATES.categories.indexOf('rep2');
  const lost = codes.findIndex((code, cell) => code === NT && splits[cell] !== small);
  values[lost * WIDTH + 2] = NaN;
  const nowhere = codes.findIndex((code, cell) => code !== NT && code >= 0 && splits[cell] !== small);
  splits[nowhere] = -1;
  let kept = 0;
  for (let cell = 0; cell < CELLS; cell++) if (codes[cell] === NT && splits[cell] === small && kept++ > 0) splits[cell] = 0;
  const { classes, overall, chance, summary, record, rows } = madeOf({}, { codes, values, replicates: { ...REPLICATES, codes: splits } });
  const apart = Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => codes[cell] >= 0 && splits[cell] === small);
  assert.deepEqual([summary.without, summary.non_finite, summary.replicates_left_out, summary.cells_left_out], [51, 1, 1, apart.length]);
  for (const cell of [...apart, lost, nowhere, 3]) assert.deepEqual([classes[cell], overall[cell], chance[cell]], [null, null, NaN]);
  assert.equal(summary.cells + summary.control_cells, classes.filter(label => label !== null).length);
  assert.equal(summary.perturbed, classes.filter(label => label?.endsWith(' KO')).length);
  assert.equal(summary.cells, rows.reduce((sum, row) => sum + row.cells, 0));
  assert.deepEqual(rows.map(row => row.share), rows.map(row => row.share).sort((a, b) => b - a));
  assert.deepEqual(record, {
    method: 'mixscape', pert_key: 'gene_target', control: ['NT'], split_by: 'replicate', split_classes: false, split_left_out: ['rep2'], use_rep: 'X_pca', n_neighbors: 20, n_dims: 15,
    min_de_genes: 5, logfc_threshold: 0.25, pval_cutoff: 0.05, perturbation_type: 'KO', values: 'normalized_log1p', target_sum: 1e4, totals: { source: 'summed' },
  });
  const control = { field: 'gene_target', categories: ['NT'] };
  assert.match(MIXSCAPE.answer({ control }, summary), new RegExp(`^\\d+% of cells perturbed, in ${summary.found} of 12 perturbations$`));
  assert.equal(MIXSCAPE.answer({ control }, { ...summary, found: 0, perturbed: 0 }), 'No perturbed cells in 12 perturbations');
  assert.equal(plainSentence(MIXSCAPE.sentence({ control, split_by: 'replicate', cells: 'all' }, { ...summary, name: 'mixscape_class' })),
    `Told the perturbed cells of each perturbation from NT of gene_target, within each replicate: ${summary.found} of 12 perturbations have some`);
  assert.deepEqual(MIXSCAPE.notes(summary), [
    `1 replicate has fewer than 2 cells of the control, or none of a perturbation: its ${apart.length} cells get no class.`,
    '51 cells of no category or replicate are left out.', '1 cell with a latent value that is not finite is left out.',
  ]);
  assert.match(MIXSCAPE.notes({ ...summary, control_cells: 40 })[0], /control has 40 cells/);
});

test('the classes of each replicate are rows of their own, two controls are one, and another word names a perturbed cell', () => {
  const each = madeOf({ split_classes: true }, { replicates: REPLICATES });
  assert.equal(each.rows.length, 36);
  assert.deepEqual(each.rows.slice(0, 3).map(row => row.replicate), ['rep1', 'rep2', 'rep3']);
  assert.equal(new Set(each.rows.slice(0, 3).map(row => row.perturbation)).size, 1);
  assert.equal(each.summary.perturbations, 12);
  const joined = madeOf({ perturbation_type: 'KD' }, { control: ['NT', 'CAV1'] });
  assert.deepEqual([...new Set(joined.overall)].sort(), ['KD', 'NP', 'control']);
  assert.deepEqual([...new Set(joined.classes)].filter(label => /CAV1|NT$/.test(label)), []);
  assert.equal(joined.summary.perturbations, 11);
});

test('no control, no replicate to compare within, values that are no counts or logged ones, and labels that say nothing, are refused with what to do', () => {
  const refused = run => {
    try {
      run();
    } catch (error) {
      return plainSentence(refusalSentence(MIXSCAPE, error));
    }
    return null;
  };
  assert.match(refused(() => MIXSCAPE_KERNEL.resolve(MIXSCAPE.options.defaults(), { cells: 10, width: 4, categories: null, labelings: {} })), /under Control/);
  assert.match(refused(() => madeOf({}, { codes: TARGETS.codes.map(() => NT) })), /no perturbation to compare/);
  let kept = 0;
  assert.match(refused(() => madeOf({}, { codes: TARGETS.codes.map(code => (code === NT && kept++ > 0 ? -1 : code)) })), /The control has 1 cell .* 2 at least/);
  const oneless = Float32Array.from(COMPONENTS, (value, at) => (TARGETS.codes[Math.floor(at / WIDTH)] === NT ? NaN : value));
  assert.match(refused(() => madeOf({}, { values: oneless })), /The control has 0 cells/);
  // Each replicate of the control or of the perturbations alone.
  const apart = { ...REPLICATES, codes: TARGETS.codes.map(code => (code === NT ? 0 : 1)) };
  assert.match(refused(() => madeOf({}, { replicates: apart })), /None of the 2 replicates of "replicate" holds both 2 cells of the control and a cell of a perturbation: .*No replicates/);
  assert.match(refused(() => entryOf({}, { replicates: { ...TARGETS } })), /"gene_target" says what was done to each cell/);
  assert.match(refused(() => entryOf({ perturbation_type: ' ' })), /no label/);
  assert.match(refused(() => entryOf({ perturbation_type: 'NP' })), /"NP" is what a cell that is not perturbed is called/);
  const scaled = inMemoryMatrix({ format: 'csr', shape: [CELLS, GENES], indptr: COUNTS.indptr, indices: COUNTS.indices, data: Float32Array.from(COUNTS.data, (value, at) => (at % 900 === 0 ? -value : value)) });
  assert.match(refused(() => madeOf({ values: 'stored' }, { matrix: scaled, holdsCounts: false })), /below 0, as z-scores are/);
  assert.match(refused(() => entryOf({ values: 'normalized_log1p' }, { holdsCounts: false })), /values that are not counts/);
});
