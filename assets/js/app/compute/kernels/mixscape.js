/**
 * @fileoverview The numbers of the method `mixscape`: which cells of each
 * perturbation of a screen are perturbed, as Mixscape tells them
 * (Papalexi et al. 2021), as pertpy's `Mixscape` gives them. A run is a
 * chain in two parts:
 *
 * 1. each cell's total where the values are normalized by totals summed
 *    over the matrix (`matrix-totals`); which cells are compared, and as
 *    what (`screen-cells`); and the genes each perturbation changes against
 *    the control (`changed-genes`), a pass over the whole matrix;
 * 2. for the cells of the perturbations that change enough genes, and the
 *    control's, the nearest cells of the control (`nearest-references`) and
 *    the classes (`mixture-classes`), one more pass where the values of
 *    those genes fit in memory together, else one for as many perturbations
 *    as do.
 *
 * How many perturbations change genes, and which, sizes the second part: it
 * is laid out at none, the least there are, and made at those found
 * (`chain.js` `second`, `least`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:mixscape`): a change here makes every kept result of the method
 * again. Its words are in `../methods/mixscape.js`. What `resolve`,
 * `chain`, `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * - **The replicates**, where the screen has them, are the categories of a
 *   field: a cell's nearest cells of the control are its own replicate's. A
 *   replicate with fewer than `CONTROL_LEAST` cells of the control compares
 *   nothing, and its cells have no class. With `split_classes` the genes and
 *   the classes are each replicate's own too, a perturbation's cells of one
 *   replicate a group of their own.
 * - **What it writes**: each cell's class (`STAT1 KO`, `STAT1 NP`, the
 *   control's own name), the same without the perturbation's (`KO`, `NP`),
 *   and its chance to be perturbed; and a table of the perturbations. A
 *   perturbation that changes too few genes has no perturbed cells: each is
 *   `NP`, at a chance of 0.
 *
 * @module app/compute/kernels/mixscape
 */

import { exampleCounts, inMemoryMatrix } from '../../../numerics/pass/blocks.js';
import { CHANGED_GENES } from '../../../numerics/programs/changed-genes.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { CLASS_FACTS, MIXTURE_CLASSES, classParts } from '../../../numerics/programs/mixture-classes.js';
import { NEAREST_REFERENCES } from '../../../numerics/programs/nearest-references.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { SCREEN_CELLS, SCREEN_FACTS } from '../../../numerics/programs/screen-cells.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { notCountsOf } from './counts.js';
import { chosenNames } from './labeling.js';
import { scoreValues, storedTotals, summedTotals } from './scores.js';
import { controlOf, requirePerturbation, screenGroups, screenIn } from './screen.js';

/** The option that names the replicates, and the input that reads them. */
const REPLICATES = 'split_by';

/** What sizing takes a cell before this page measured one: its two codes counted. */
const SIZING_CELL_NS = 6;

/** The cells of the control a replicate needs: two, the fewest that spread. */
const CONTROL_LEAST = 2;

/** What a class says of a cell of a perturbation that is not perturbed, and what several categories are called that are one control. */
const NOT_PERTURBED = 'NP';
const SEVERAL = 'control';

/** What a row of `counts` holds (`changed-genes.js`). */
const COUNTS = Object.freeze({ cells: 0, reference: 1, genes: 2, width: 3 });

/** The share of the page's room the numbers of the classes, and those of the genes, take at most: the rest is the stream's and the other steps'. */
const ROOM_SHARE = 0.5;
/** Without a count of the room (a stated shape), as much as a page usually has. */
const ROOM_USUAL = 2 ** 31;

const roomOf = ({ room = ROOM_USUAL }) => Math.max(1, Math.floor(room * ROOM_SHARE));

/** The replicates compared, as `screen-cells.js` takes them: how many, and which each category of their field is, −1 one with no cell of a perturbation or too few of the control's (null: no such field, every cell is of one). Before the codes are read, every category is one. */
function replicatesOf({ labelings, sized = null }) {
  const read = labelings[REPLICATES] ?? null;
  if (read === null) return { setOf: null, sets: 1 };
  if (sized === null) return { setOf: Array.from({ length: read.categories }, (_, code) => code), sets: Math.max(1, read.categories) };
  let sets = 0;
  const setOf = sized.replicates.map(({ control, perturbed }) => (control >= CONTROL_LEAST && perturbed > 0 ? sets++ : -1));
  if (sets === 0) throw new KernelRefusal('mixscape-no-replicate', { field: read.key, replicates: sized.replicates.filter(each => each.control + each.perturbed > 0).length, least: CONTROL_LEAST });
  return { setOf, sets };
}

/** The cells of the control and of the perturbations in each category of the replicates' field, in steps a page draws between. */
function* replicatesIn(codes, control, isControl, categories) {
  const held = Array.from({ length: categories }, () => ({ control: 0, perturbed: 0 }));
  for (let cell = 0; cell < codes.length; cell++) {
    if (cell > 0 && cell % STEP_CELLS === 0) yield;
    if (codes[cell] < 0 || control[cell] < 0) continue;
    if (isControl.has(control[cell])) held[codes[cell]].control++;
    else held[codes[cell]].perturbed++;
  }
  return held;
}

/** The cells a step reads before the page draws. */
const STEP_CELLS = 1 << 18;

/**
 * What the first part says the second compares: each group's cells where it
 * changes `min_de_genes` genes, else none, and the control's cells of each
 * replicate. Made of a run of fewer cells, each count in the cells of this
 * one (`chain.js`, "A second part made from what the first made").
 */
function comparedOf({ counts, facts }, { cells, params, sets }) {
  const scale = cells / facts[sets * SCREEN_FACTS.length];
  const now = count => (scale === 1 ? count : Math.max(CONTROL_LEAST, Math.floor(count * scale)));
  const references = Array.from({ length: sets }, (_, set) => {
    const held = facts[set * SCREEN_FACTS.length];
    return held >= CONTROL_LEAST ? now(held) : 0;
  });
  const row = (group, field) => counts[group * COUNTS.width + field];
  const taken = Array.from({ length: counts.length / COUNTS.width }, (_, group) => (
    row(group, COUNTS.genes) >= params.min_de_genes && row(group, COUNTS.cells) >= CONTROL_LEAST ? now(row(group, COUNTS.cells)) : 0
  ));
  return { references, taken, changes: taken.map((held, group) => (held === 0 ? 0 : row(group, COUNTS.genes))) };
}

/** Why a run has no classes to make once its cells were looked at: too few of the control's have a place. */
function requireControl(facts, sets) {
  let control = 0;
  for (let set = 0; set < sets; set++) control += facts[set * SCREEN_FACTS.length];
  if (control < CONTROL_LEAST) throw new KernelRefusal('mixscape-few-control', { cells: control, least: CONTROL_LEAST });
}

/** The labels of a run: every cell's class by the number `mixture-classes.js` gives it, and the same without the perturbation's name. */
function classNames(params, targets) {
  const control = params.control.categories.length === 1 ? chosenNames(params.control)[0] : SEVERAL;
  const words = [NOT_PERTURBED, params.perturbation_type];
  return { every: [control, ...targets.flatMap(({ name }) => words.map(word => `${name} ${word}`))], whole: [control, ...words] };
}

/** Codes among `names` as a column of labels: those a cell has, in their order, each once whatever number it has. */
function labelColumn(codes, names) {
  const held = new Uint8Array(names.length);
  for (const code of codes) if (code >= 0) held[code] = 1;
  const categories = [...new Set(names.filter((_, code) => held[code] === 1))];
  const placeOf = new Map(categories.map((name, at) => [name, at]));
  const place = Int32Array.from(names, name => placeOf.get(name) ?? -1);
  return { column: { kind: 'categorical', codes: codes.map(code => (code < 0 ? -1 : place[code])), categories, ordered: false } };
}

/**
 * What a run found of each perturbation, and of each replicate of it where
 * the classes are each replicate's own: the most of its cells perturbed
 * first, then the most genes it changes, then as the field lists them; its
 * replicates together, in their order.
 *
 * @param {{counts: Float64Array, found: Float64Array}} read
 * @param {{targets: ReadonlyArray<import('./screen.js').Target>, sets: number}} of - `sets`: the replicates told apart, 1 where they are not
 * @returns {Array<{target: import('./screen.js').Target, set: number, cells: number, genes: number, perturbed: number}>}
 */
function perturbationRows({ counts, found }, { targets, sets }) {
  const rows = targets.map((target, at) => Array.from({ length: sets }, (_, set) => {
    const group = at * sets + set;
    return {
      target, set, cells: counts[group * COUNTS.width + COUNTS.cells], genes: counts[group * COUNTS.width + COUNTS.genes],
      perturbed: found[group * CLASS_FACTS.length + CLASS_FACTS.indexOf('perturbed')],
    };
  }).filter(row => row.cells > 0)).filter(own => own.length > 0);
  const total = (own, key) => own.reduce((sum, row) => sum + row[key], 0);
  const share = own => total(own, 'perturbed') / total(own, 'cells');
  return rows.sort((a, b) => share(b) - share(a) || total(b, 'genes') - total(a, 'genes') || a[0].target.code - b[0].target.code).flat();
}

/** The replicates that hold cells and are not compared, by their codes; none of a run without replicates. */
function replicatesLeftOut(shape) {
  const { setOf } = replicatesOf(shape);
  return setOf === null ? [] : [...setOf.keys()].filter(code => setOf[code] < 0 && shape.sized.replicates[code].control + shape.sized.replicates[code].perturbed > 0);
}

/** The replicates a run tells apart, by their names in the field's order; null where the classes are made of all of them together. */
function replicateNames({ params }, { setOf }, names) {
  if (!params.split_classes) return null;
  return names.filter((_, code) => setOf[code] >= 0);
}

export const MIXSCAPE_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, SCREEN_CELLS, CHANGED_GENES, NEAREST_REFERENCES, MIXTURE_CLASSES]),

  takesRoom: true,

  /**
   * @param {{control: {field: string, categories: string[]}|null, n_neighbors: number, n_dims: number, min_de_genes: number, logfc_threshold: number,
   *   pval_cutoff: number, split_classes: boolean, perturbation_type: string, values: string}} params - The method's options
   * @param {{width: number, categories: {field: string, categories: string[]}|null, labelings: Record<string, {key: string}|null>,
   *   expression: {holdsCounts: boolean|null}, target_sum?: number, totals?: {source: string, key?: string}}} shape - `width`:
   *   the columns the latent stores
   * @returns {{params: Object, seed: null, columns: {rep?: [number, number]}}} Nothing is drawn, so no seed
   */
  resolve(params, shape) {
    const control = controlOf(shape);
    const replicates = shape.labelings[REPLICATES]?.key ?? null;
    if (replicates === control.field) throw new KernelRefusal('mixscape-replicates-of-screen', { field: replicates });
    const label = params.perturbation_type.trim();
    if (label === '' || label === NOT_PERTURBED) throw new KernelRefusal('mixscape-label', { label });
    const dimensions = Math.min(params.n_dims, shape.width);
    return {
      params: {
        control, [REPLICATES]: replicates, split_classes: replicates !== null && params.split_classes,
        n_neighbors: params.n_neighbors, dimensions, min_de_genes: params.min_de_genes, logfc_threshold: params.logfc_threshold,
        pval_cutoff: params.pval_cutoff, perturbation_type: label, ...scoreValues(params.values, shape),
      },
      seed: null,
      columns: dimensions < shape.width ? { rep: /** @type {[number, number]} */ ([0, dimensions]) } : {},
    };
  },

  sizedBy: Object.freeze({
    roles: Object.freeze(['control', REPLICATES]),
    /**
     * @param {{categories: {codes: number[]}|null, labelings: Record<string, {categories: number}|null>}} shape
     * @param {Record<string, Int32Array|null>} read - In the scope's order
     * @param {Record<string, ReadonlyArray<string>|null>} names
     * @returns {Generator<undefined, Object|null, void>} The screen (`./screen.js`) with the `replicates`, each category's
     *   cells of the control and of the perturbations (null without); null for no control, which `resolve` refuses
     */
    *sizes({ categories }, { control: codes, [REPLICATES]: splits }, { control: names, [REPLICATES]: replicates }) {
      if (categories === null) return null;
      const screen = yield* screenIn(codes, names, categories.codes);
      return { ...screen, replicates: splits === null ? null : yield* replicatesIn(splits, codes, new Set(categories.codes), replicates.length) };
    },
    /** One series: a field's codes counted, beside another's. */
    measured: () => ({ series: 'screen', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, categories: {all: string[], codes: number[]}, labelings: Record<string, {categories: number}|null>,
   *   expression: {genes: number, orientation: string}, room?: number, sized?: Object|null}} shape
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns
   */
  chain({ params }, shape, fed = {}) {
    const { cells, sized = null } = shape;
    const { control, dimensions: d } = params;
    if (sized !== null) {
      requirePerturbation(control, sized);
      if (sized.control < CONTROL_LEAST) throw new KernelRefusal('mixscape-few-control', { cells: sized.control, least: CONTROL_LEAST });
    }
    const { setOf, sets } = replicatesOf(shape);
    const { groupOf, sizes } = screenGroups(shape);
    const targets = sizes.length - 1;
    const apart = params.split_classes && sets > 1;
    const { genes, orientation } = shape.expression;
    const words = Math.ceil(genes / 32);
    const room = roomOf(shape);
    const width = fed.rep === undefined ? d : fed.rep.width ?? d;
    const summed = summedTotals(params);
    const read = { values: params.values, ...(targetSumOf(params) === undefined ? {} : { targetSum: targetSumOf(params) }) };
    /** Where a step that reads the matrix takes the cells' totals: of the step that sums them, or an obs field's, or none. */
    const totals = summed ? { lengths: {}, links: { totals: { step: 0, output: 'total' } } } : { lengths: { totals: storedTotals(params) ? cells : 0 }, links: {} };
    const screened = summed ? 1 : 0;
    const changing = screened + 1;
    const near = changing + 1;
    const classes = near + 1;
    const stream = { X: { matrix: 'matrix', order: 'scopeRow' } };
    const role = { step: screened, output: 'role' };
    const set = { step: screened, output: 'set' };
    /** The second part's params, of the groups compared. */
    const second = ({ references, taken, changes, changed }) => {
      const own = apart ? references : [references.reduce((sum, held) => sum + held, 0)];
      const k = Math.min(params.n_neighbors, Math.max(1, ...references));
      return {
        [near]: { d, width, k, sets, apart, references, taken },
        [classes]: {
          k, sets: own.length, references: own, taken, changes, least: params.min_de_genes, ...read,
          parts: classParts({ genes, changed, taken, references: own, byCells: orientation === 'cells', room }),
        },
      };
    };
    // Laid out at no perturbation that changes genes, which leaves the control's cells to find each other: about as many a replicate.
    const groups = targets * (apart ? sets : 1);
    const none = second({
      references: Array.from({ length: sets }, () => Math.max(CONTROL_LEAST, Math.floor((sized === null ? sizes[0] : (sized.control * cells) / sized.cells) / sets))),
      taken: new Array(groups).fill(0), changes: new Array(groups).fill(0), changed: new Uint32Array(groups * words),
    });
    const held = none[near].references.reduce((sum, count) => sum + count, 0);
    return {
      steps: [
        ...(summed ? [totalsStep(params.totals)] : []),
        {
          program: SCREEN_CELLS, params: { d, width, groupOf, sets, setOf, least: CONTROL_LEAST },
          inputLengths: { latent: cells * width, codes: cells, splits: setOf === null ? 0 : cells }, links: {},
        },
        {
          program: CHANGED_GENES,
          params: {
            groupOf: Array.from({ length: targets + 1 }, (_, group) => group), targets, sets: apart ? sets : 1, reference: Math.max(sizes[0], Math.min(cells, held)),
            level: params.pval_cutoff, leastFold: params.logfc_threshold, room, ...read,
          },
          inputLengths: { ...totals.lengths, ...(apart ? {} : { setOf: 0 }) }, links: { ...totals.links, codes: role, ...(apart ? { setOf: set } : {}) }, streams: stream,
        },
        {
          program: NEAREST_REFERENCES, params: none[near],
          inputLengths: { latent: cells * width, ...(sets > 1 ? {} : { setOf: 0 }) }, links: { role, ...(sets > 1 ? { setOf: set } : {}) },
        },
        {
          program: MIXTURE_CLASSES, params: none[classes],
          inputLengths: { ...totals.lengths },
          links: { ...totals.links, role, order: { step: near, output: 'order' }, nearest: { step: near, output: 'nearest' }, changed: { step: changing, output: 'changed' } }, streams: stream,
        },
      ],
      part: near,
      second: { least: true, inputs: [], make: made => {
        requireControl(made.facts, sets);
        return { params: second({ ...comparedOf(made, { cells, params, sets }), changed: made.changed }) };
      } },
      takes: {
        rep: [screened, near].map(step => ({ step, parts: { values: 'latent' }, optional: {} })),
        control: { step: screened, parts: { codes: 'codes' }, optional: {} },
        ...(setOf === null ? {} : { [REPLICATES]: { step: screened, parts: { codes: 'splits' }, optional: {} } }),
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: [changing, classes].map(step => ({ step, parts: { totals: 'totals' }, optional: {} })) } : {}),
      },
      gives: { chance: { step: classes, parts: { values: 'chance' } } },
      reads: {
        counts: { step: changing, output: 'counts' }, changed: { step: changing, output: 'changed' }, facts: { step: screened, output: 'facts' },
        classOf: { step: classes, output: 'classOf' }, found: { step: classes, output: 'facts' },
      },
    };
  },

  /** The values the genes were tested in: of a matrix read as counts, whether it held any; else why there are no classes to make of them. */
  ended({ resolved: { params }, summaries }) {
    if (summaries.length !== (summedTotals(params) ? 3 : 2)) return null;
    const { nonFinite, negative } = summaries[summaries.length - 1];
    if (nonFinite + negative === 0) return null;
    if (params.totals !== undefined) return notCountsOf({ nonFinite, negative, nonInteger: 0 }, undefined, true);
    if (nonFinite > 0) throw new KernelRefusal('matrix-not-finite', { count: nonFinite });
    throw new KernelRefusal('mixscape-negative', { count: negative });
  },

  /**
   * @param {{resolved: {params: Object}, shape: Object, inputs: Record<string, {key: string}>, arrays: Record<string, Record<string, any>>,
   *   read: Record<string, any>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays, read, filled }) {
    const { params } = resolved;
    const { targets } = shape.sized;
    const names = classNames(params, targets);
    const replicates = replicateNames(resolved, replicatesOf(shape), filled[REPLICATES]?.codes.categories ?? []);
    const rows = perturbationRows(/** @type {any} */ (read), { targets, sets: replicates?.length ?? 1 });
    const countsOf = value => Int32Array.from(rows, value);
    return {
      classes: labelColumn(read.classOf, names.every),
      overall: labelColumn(read.classOf.map(code => (code <= 0 ? code : 2 - (code & 1))), names.whole),
      chance: { column: { kind: 'numbers', values: arrays.chance.values } },
      perturbations: {
        table: {
          columns: [
            { name: 'perturbation', kind: 'labels', codes: Int32Array.from(rows, ({ target }) => target.code) },
            ...(replicates === null ? [] : [{ name: 'replicate', kind: 'text', codes: Int32Array.from(rows, ({ set }) => set), texts: replicates }]),
            { name: 'cells', kind: 'numbers', values: countsOf(row => row.cells) },
            { name: 'genes', kind: 'numbers', values: countsOf(row => row.genes) },
            { name: 'perturbed', kind: 'numbers', values: countsOf(row => row.perturbed) },
            { name: 'share', kind: 'numbers', values: Float64Array.from(rows, row => row.perturbed / row.cells) },
          ],
        },
      },
      record: {
        value: {
          params: {
            method: 'mixscape', pert_key: params.control.field, control: params.control.categories, split_by: params[REPLICATES], split_classes: params.split_classes,
            // The replicates that hold too few cells of the control to compare with, or none of a perturbation.
            ...(params[REPLICATES] === null ? {} : { split_left_out: replicatesLeftOut(shape).map(code => (filled[REPLICATES]?.codes.categories ?? [])[code]) }),
            use_rep: inputs.rep.key, n_neighbors: params.n_neighbors, n_dims: params.dimensions, min_de_genes: params.min_de_genes, logfc_threshold: params.logfc_threshold,
            pval_cutoff: params.pval_cutoff, perturbation_type: params.perturbation_type, values: params.values,
            ...(params.target_sum === undefined ? {} : { target_sum: params.target_sum }), ...(params.totals === undefined ? {} : { totals: params.totals }),
          },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: Object, summaries: Array<Record<string, number>>, read: Record<string, any>}} made
   */
  summary({ resolved, shape, summaries, read }) {
    const { params } = resolved;
    const at = summedTotals(params) ? 1 : 0;
    const { nonFinite, withoutSet, alone } = summaries[at];
    const { targets, without } = shape.sized;
    const { sets } = replicatesOf(shape);
    const apart = params.split_classes ? sets : 1;
    const rows = perturbationRows(/** @type {any} */ (read), { targets, sets: apart });
    /** The perturbations of which a row says so. */
    const many = says => new Set(rows.filter(says).map(row => row.target.code)).size;
    const found = many(row => row.perturbed > 0);
    const changing = many(row => row.genes >= params.min_de_genes);
    const compared = new Set(rows.map(row => row.target.code)).size;
    const sum = value => rows.reduce((total, row) => total + value(row), 0);
    let control = 0;
    for (let set = 0; set < sets; set++) {
      const held = read.facts[set * SCREEN_FACTS.length];
      if (held >= CONTROL_LEAST) control += held;
    }
    return {
      perturbations: compared, found, unchanged: compared - changing, unfound: changing - found,
      cells: sum(row => row.cells), perturbed: sum(row => row.perturbed), control_cells: control,
      replicates_left_out: replicatesLeftOut(shape).length,
      cells_left_out: alone, without: without + withoutSet, non_finite: nonFinite,
    };
  },

  examples: Object.freeze([
    {
      name: 'counts log-normalised by totals summed from the matrix, two controls, replicates of which one holds none of them, cells of no category',
      params: { n_neighbors: 6, min_de_genes: 3 },
      run: rng => exampleRun(rng, { rows: 460, genes: 60, replicates: 3 }),
    },
    {
      name: 'the genes and the classes of each replicate, by stored totals, the first 3 columns of the latent',
      params: { n_neighbors: 5, n_dims: 3, min_de_genes: 2, split_classes: true },
      run: rng => exampleRun(rng, { rows: 420, genes: 50, replicates: 2, totals: true }),
    },
    {
      name: 'the values as stored, no replicates, another word for a perturbed cell',
      params: { n_neighbors: 4, min_de_genes: 3, values: 'stored', perturbation_type: 'KD' },
      run: rng => exampleRun(rng, { rows: 300, genes: 40 }),
    },
    {
      name: 'no perturbation that changes enough genes',
      params: { min_de_genes: 40, values: 'log1p' },
      run: rng => exampleRun(rng, { rows: 240, genes: 30 }),
    },
  ]),
});

/**
 * An example's shape and inputs: a matrix of counts, a latent space, and a
 * field whose first and fourth categories are the control. The second
 * category raises a third of the genes in all its cells, the third in half
 * of them, the last none.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, replicates?: number, totals?: boolean}} of - `replicates`: how many categories the
 *   field of them has, the last with no cell of the control where there are three; 0 for no such field
 */
function exampleRun(rng, { rows, genes, replicates = 0, totals = false }) {
  const names = ['NT 1', 'A', 'B', 'NT 2', 'C'];
  const codes = Int32Array.from({ length: rows }, (_, row) => (row % 37 === 5 ? -1 : [0, 1, 3, 2, 0, 4][row % 6]));
  const isControl = row => codes[row] === 0 || codes[row] === 3;
  const splits = Int32Array.from({ length: rows }, (_, row) => (row % 41 === 7 ? -1 : replicates === 3 && row % 9 === 0 && !isControl(row) ? 2 : Math.floor(row / 6) % 2));
  const counts = exampleCounts(rng, { rows, genes, density: 0.4 });
  const { indptr, indices, values } = counts.byRows;
  const raised = Float32Array.from(values);
  for (let row = 0; row < rows; row++) {
    const moved = codes[row] === 1 || (codes[row] === 2 && Math.floor(row / 12) % 2 === 0);
    for (let e = indptr[row]; e < indptr[row + 1]; e++) if (moved && indices[e] % 3 === codes[row] - 1) raised[e] *= 6;
  }
  const matrix = inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data: raised });
  const width = 5;
  const latent = exampleLatent(rng, rows, width);
  latent[11 * width] = NaN;
  const field = { field: 'target', categories: [names[0], names[3]], codes: [0, 3], all: names };
  const read = replicates > 0 ? { key: 'replicate', categories: replicates } : null;
  const replicateNamed = Array.from({ length: replicates }, (_, at) => `rep${at + 1}`);
  const sizes = MIXSCAPE_KERNEL.sizedBy.sizes({ categories: field, labelings: read === null ? {} : { [REPLICATES]: read } }, { control: codes, [REPLICATES]: read === null ? null : splits }, { control: names, [REPLICATES]: read === null ? null : replicateNamed });
  let step;
  do step = sizes.next(); while (step.done !== true);
  const stored = Float64Array.from({ length: rows }, (_, row) => 1 + raised.subarray(indptr[row], indptr[row + 1]).reduce((sum, value) => sum + value, 0));
  return {
    shape: {
      cells: rows, width, target_sum: 1e4, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      categories: { ...field, cells: [0, 3].map(code => codes.filter(each => each === code).length) },
      labelings: { [REPLICATES]: read },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      sized: step.value,
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: stored } : { matrix } },
      rep: { key: 'X_latent', parts: { values: latent } },
      control: { key: 'target', parts: { codes }, answers: { codes: { categories: names } } },
      ...(read === null ? {} : { [REPLICATES]: { key: 'replicate', parts: { codes: splits }, answers: { codes: { categories: replicateNamed } } } }),
    },
  };
}
