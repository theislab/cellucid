/**
 * @fileoverview The numbers of the method `condition-enrichment`: where in
 * the neighbor graph the cells of one condition are more or fewer than
 * those of another, by Milo (Dann, Henderson, Teichmann, Morgan & Marioni
 * 2022): neighbourhoods of the graph by refined sampling, their cells
 * counted by sample, a test of each neighbourhood's counts across the
 * samples of the two conditions, Milo's spatial FDR, and each cell's change
 * as the mean of its neighbourhoods'.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:condition-enrichment`): a change here makes every kept result of
 * the method again. Its words are in `../methods/condition-enrichment.js`.
 * What `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * The chain (`numerics/programs/`):
 * 1. `neighborhoods`: the index cells, drawn, then refined in the latent the
 *    graph was made from over each drawn cell's nearest (the graph of
 *    distances, as miloR refines), and each one's kth distance; each one's
 *    neighbourhood is its row of the symmetric graph, which the later steps
 *    read;
 * 2. `nhood-counts`: each neighbourhood's cells by group (`groupOf`, below);
 * 3. `abundance-test`: with a sample field, edgeR's quasi-likelihood test
 *    of the counts on the design of the samples, as miloR runs it, and
 *    Milo's spatial FDR; with none, each
 *    neighbourhood's smoothed log-ratio of the two conditions;
 * 4. `nhood-spread`: each cell's mean change over its neighbourhoods and,
 *    with a test, whether more than half of them are significant.
 *
 * **Sized by its fields' codes** (`sizedBy`): the design is of samples, so
 * each sample's condition (and covariate) is read of its cells' codes on
 * the page before the chain is laid out. The counts' groups are the sample
 * field's categories, each cell counted in its sample's (as Milo counts
 * cells by sample); the design (`designOf`) holds a row for each, R's
 * `model.matrix(~ covariate + condition)` on the samples of the two
 * conditions compared, in the field's order (the intercept, a column for
 * each covariate value but the first, and the condition last, 1 for the
 * test, the coefficient tested), and a row of NaN for every other sample,
 * which the test leaves out (pertpy's design of those samples alone). With
 * no sample field the groups are the two conditions themselves (`groupOf`:
 * 0 the reference, 1 the test, −1 any other cell). A sample whose cells
 * hold two conditions, or two values of the covariate, is refused before
 * the chain (the design is of samples), and so is a design whose condition
 * the covariate decides.
 *
 * @module app/compute/kernels/condition-enrichment
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { ABUNDANCE_TEST } from '../../../numerics/programs/abundance-test.js';
import { NEIGHBORHOODS } from '../../../numerics/programs/neighborhoods.js';
import { NHOOD_COUNTS } from '../../../numerics/programs/nhood-counts.js';
import { NHOOD_SPREAD } from '../../../numerics/programs/nhood-spread.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { originalOf } from './root.js';

/** The steps of the chain, in order. */
const SAMPLED = 0;
const COUNTS = 1;
const TEST = 2;
const SPREAD = 3;

/** What sizing takes a cell before this page measured one: the fields' codes read and crossed (developer doc 40, condition enrichment). */
const SIZING_CELL_NS = 8;

/** The cells a step of the sizing reads before the page draws. */
const SIZING_CELLS = 1 << 18;

/**
 * The groups a chain laid out before its fields' codes are read is priced
 * at: the two conditions, the fewest a test compares (each more costs a
 * column of counts and of the fit, a small share of the run).
 */
const GROUPS_UNSIZED = 2;

/** A pivot of the design's rank test under this share of its column's length: the column is of the ones before it. */
const RANK_TOLERANCE = 1e-9;

/** Whether a recipe tests across samples (a sample field named), or gives the log-ratio of the two conditions (none). */
export const testsSamples = params => typeof params.sample_key === 'string';

/**
 * The design's columns are linearly independent: modified Gram–Schmidt on
 * the `rows × columns` design (row-major), each column's remainder against
 * its own length.
 */
function fullRank(design, rows, columns) {
  const basis = [];
  for (let c = 0; c < columns; c++) {
    const v = new Float64Array(rows);
    for (let r = 0; r < rows; r++) v[r] = design[r * columns + c];
    let length = 0;
    for (let r = 0; r < rows; r++) length += v[r] * v[r];
    for (const u of basis) {
      let dot = 0;
      for (let r = 0; r < rows; r++) dot += u[r] * v[r];
      for (let r = 0; r < rows; r++) v[r] -= dot * u[r];
    }
    let rest = 0;
    for (let r = 0; r < rows; r++) rest += v[r] * v[r];
    if (!(rest > RANK_TOLERANCE * RANK_TOLERANCE * length)) return false;
    const norm = Math.sqrt(rest);
    for (let r = 0; r < rows; r++) v[r] /= norm;
    basis.push(v);
  }
  return true;
}

/**
 * The design of the samples, as R's `model.matrix(~ covariate +
 * condition)` makes it on the samples of the two conditions (module
 * overview): a row a sample of the field, the intercept, the covariate's
 * values but the first (in code order), the condition last; a row of NaN for
 * a sample of neither condition.
 *
 * @param {Int8Array} side - Each sample: 1 the test, 0 the reference, −1 neither
 * @param {Int32Array|null} covariate - Each sample's covariate code, or null for none read
 * @returns {{design: Float64Array, columns: number, levels: number[]}}
 */
export function designOf(side, covariate) {
  const samples = side.length;
  const levels = covariate === null ? [] : [...new Set(Array.from(covariate).filter((_, s) => side[s] >= 0))].sort((a, b) => a - b);
  const columns = 1 + Math.max(0, levels.length - 1) + 1;
  const design = new Float64Array(samples * columns);
  for (let s = 0; s < samples; s++) {
    if (side[s] < 0) {
      design.fill(NaN, s * columns, (s + 1) * columns);
      continue;
    }
    design[s * columns] = 1;
    for (let at = 1; at < levels.length; at++) design[s * columns + at] = covariate[s] === levels[at] ? 1 : 0;
    design[s * columns + columns - 1] = side[s];
  }
  return { design, columns, levels };
}

/**
 * What a run's fields say before its chain: with a sample field, each
 * sample's side and covariate and the design, else each cell's group; or
 * what refuses the run (`refused`, with its facts). `conditionCodes`: the
 * reference's code and the test's in the condition field.
 *
 * @param {{condition: Int32Array, samples: Int32Array|null, covariate: Int32Array|null}} read - In the scope's order
 * @param {[number, number]} conditionCodes
 * @returns {Generator<undefined, Object, void>}
 */
function* crossedFields(read, conditionCodes) {
  const { condition, samples, covariate } = read;
  const n = condition.length;
  const [reference, test] = conditionCodes;
  const sideOf = code => (code === reference ? 0 : code === test ? 1 : -1);
  if (samples === null) {
    const groupOf = new Int32Array(n);
    let referenceCells = 0;
    let testCells = 0;
    for (let from = 0; from < n; from += SIZING_CELLS) {
      const to = Math.min(n, from + SIZING_CELLS);
      for (let cell = from; cell < to; cell++) {
        const side = sideOf(condition[cell]);
        groupOf[cell] = side;
        if (side === 0) referenceCells++;
        else if (side === 1) testCells++;
      }
      if (to < n) yield;
    }
    return { scope: n, groups: 2, groupOf, referenceCells, testCells, refused: null };
  }
  // Each sample's first condition and covariate seen, and whether it holds another (−2): of its cells of a category.
  const conditionOfSample = [];
  const covariateOfSample = [];
  const grow = sample => {
    while (conditionOfSample.length <= sample) {
      conditionOfSample.push(-1);
      covariateOfSample.push(-1);
    }
  };
  let mixed = null;
  for (let from = 0; from < n; from += SIZING_CELLS) {
    const to = Math.min(n, from + SIZING_CELLS);
    for (let cell = from; cell < to; cell++) {
      const sample = samples[cell];
      const code = condition[cell];
      if (sample < 0 || code < 0) continue;
      grow(sample);
      if (conditionOfSample[sample] === -1) conditionOfSample[sample] = code;
      else if (conditionOfSample[sample] !== code && mixed === null) mixed = { sample, conditions: [conditionOfSample[sample], code], what: 'condition' };
      if (covariate !== null && sideOf(code) >= 0) {
        const value = covariate[cell];
        if (value < 0) {
          if (mixed === null) mixed = { sample, conditions: [], what: 'covariate-missing' };
        } else if (covariateOfSample[sample] === -1) covariateOfSample[sample] = value;
        else if (covariateOfSample[sample] !== value && mixed === null) mixed = { sample, conditions: [covariateOfSample[sample], value], what: 'covariate' };
      }
    }
    if (to < n) yield;
  }
  if (mixed !== null) return { scope: n, refused: mixed };
  // Each sample of the field up to its largest code: its side, its covariate, and the design's row.
  const side = Int8Array.from(conditionOfSample, code => sideOf(code));
  const covariates = covariate === null ? null : Int32Array.from(covariateOfSample);
  const { design, columns, levels } = designOf(side, covariates);
  const kept = side.reduce((count, one) => count + (one >= 0 ? 1 : 0), 0);
  const testSamples = side.reduce((count, one) => count + (one === 1 ? 1 : 0), 0);
  // The rank of the design on the samples it holds.
  const held = new Float64Array(kept * columns);
  let row = 0;
  for (let s = 0; s < side.length; s++) if (side[s] >= 0) held.set(design.subarray(s * columns, (s + 1) * columns), columns * row++);
  return {
    scope: n, groups: side.length, side, design, columns, levels, testSamples, referenceSamples: kept - testSamples,
    confounded: kept > 0 && !fullRank(held, kept, columns), refused: null,
  };
}

/** The program's params of the test of a recipe on a sized shape (or laid out at the fewest groups before it is). */
function testParams(params, sized) {
  if (!testsSamples(params)) return { mode: 'ratio', groups: 2 };
  const groups = sized?.groups ?? GROUPS_UNSIZED;
  const columns = sized?.columns ?? 2;
  return { mode: 'test', groups, columns, coefficient: columns - 1 };
}

export const CONDITION_ENRICHMENT_KERNEL = Object.freeze({
  programs: Object.freeze([NEIGHBORHOODS, NHOOD_COUNTS, ABUNDANCE_TEST, NHOOD_SPREAD]),

  /**
   * @param {{condition: {field: string, categories: string[]}|null, sample_key: string|false|null, covariate: string|null,
   *   prop: number, alpha: number, random_state: number, graph?: string|null}} params - The method's options
   * @param {{cells: number, width: number, distances: boolean, categories: {field: string, categories: string[], codes: number[]}|null}} shape -
   *   The cells of the scope, the latent's columns, whether the graph read holds distances, and the categories compared
   *   as the plan placed them
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { condition, sample_key, covariate, prop, alpha, random_state } = params;
    // Both options are required, named before a run: the condition is refused at the chain where a plan names none
    // (`chain`), so the docs' recipe of the defaults resolves; the samples, or no samples, name the test.
    if (sample_key === null || sample_key === undefined) throw new KernelRefusal('needs-samples');
    if (condition !== null && condition !== undefined && condition.categories.length !== 2) {
      throw new KernelRefusal('two-conditions', { field: condition.field, named: condition.categories.length });
    }
    if (typeof shape.distances !== 'boolean') throw new TypeError('Condition enrichment weighs neighbourhoods by their distances, and the plan says nothing of them.');
    if (!shape.distances) throw new KernelRefusal('no-distances');
    const field = condition?.field ?? null;
    if (typeof sample_key === 'string' && (sample_key === field || sample_key === covariate)) throw new KernelRefusal('same-field', { field: sample_key });
    if (typeof covariate === 'string' && covariate === field) throw new KernelRefusal('same-field', { field: covariate });
    if (typeof covariate === 'string' && sample_key === false) throw new KernelRefusal('covariate-no-samples', { covariate });
    const said = {
      // The graph as asked: its two inputs, the distances and the rows, are said in its one row.
      graph: params.graph ?? null,
      condition: condition === null || condition === undefined ? null : { field: condition.field, categories: [...condition.categories] },
      sample_key, covariate: typeof covariate === 'string' ? covariate : null, prop, alpha,
      dimensions: shape.width,
    };
    const resolved = { params: said, seed: random_state, columns: {} };
    // The programs' own checks of their parameters, before anything is read.
    const n = shape.cells;
    shapeOf(NEIGHBORHOODS, { d: shape.width, prop, seed: random_state }, { latent: n * shape.width, distancesIndptr: n + 1, distancesIndices: 0, distancesData: 0 });
    shapeOf(NHOOD_SPREAD, { alpha, flag: testsSamples(said) }, { indptr: n + 1, indices: 0, nhoodOf: n, nhoods: 1, logFC: 0, spatialFdr: 0 });
    return resolved;
  },

  /**
   * Each cell's group, the samples' design and what refuses a run, read of
   * the condition's, the samples' and the covariate's codes on the page in
   * steps a task.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['condition', 'samples', 'covariate']),
    /**
     * @param {{categories: {codes: number[]}}} shape
     * @param {{condition: Int32Array, samples: Int32Array|null, covariate: Int32Array|null}} read - In the scope's order
     */
    *sizes(shape, read) {
      return yield* crossedFields(read, /** @type {[number, number]} */ (shape.categories.codes));
    },
    /** One series: the fields' codes read and crossed. */
    measured: () => ({ series: 'fields', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, width: number, entriesMost?: number|null, categories: {categories: string[], cells: number[]},
   *   sized?: Object|null}} shape - `entriesMost`: the most entries the graph and its distances hold, where they are
   *   handed over (the graph's, the larger: its pattern is the distances' made symmetric); `sized`: `crossedFields`
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const sized = shape.sized ?? null;
    const tests = testsSamples(params);
    if (params.condition === null) throw new KernelRefusal('needs-condition');
    if (sized !== null) refuseOfSized(params, shape, sized);
    const n = shape.cells;
    const d = params.dimensions;
    const entries = shape.entriesMost ?? null;
    const test = testParams(params, sized);
    const pattern = { indptr: n + 1, indices: entries };
    const steps = [
      {
        program: NEIGHBORHOODS, params: { d, prop: params.prop, seed: resolved.seed },
        inputLengths: { latent: n * d, distancesIndptr: n + 1, distancesIndices: entries, distancesData: entries }, links: {},
      },
      { program: NHOOD_COUNTS, params: { groups: test.groups }, inputLengths: { ...pattern, groupOf: n }, links: { index: { step: SAMPLED, output: 'index' }, nhoods: { step: SAMPLED, output: 'nhoods' } } },
      {
        program: ABUNDANCE_TEST, params: test, inputLengths: { design: tests ? test.groups * test.columns : 0 },
        links: { counts: { step: COUNTS, output: 'counts' }, nhoods: { step: SAMPLED, output: 'nhoods' }, kth: { step: SAMPLED, output: 'kth' }, totals: { step: COUNTS, output: 'totals' } },
      },
      {
        program: NHOOD_SPREAD, params: { alpha: params.alpha, flag: tests }, inputLengths: pattern,
        links: { nhoodOf: { step: SAMPLED, output: 'nhoodOf' }, nhoods: { step: SAMPLED, output: 'nhoods' }, logFC: { step: TEST, output: 'logFC' }, spatialFdr: { step: TEST, output: 'spatialFdr' } },
      },
    ];
    const patternOf = step => ({ step, parts: { indptr: 'indptr', indices: 'indices' }, optional: {} });
    return {
      steps,
      // The groups of the log-ratio, and the design of a test, are of the codes read before the chain; laid out before
      // they are (a price), each cell in no group and a design of the fewest samples.
      given: tests
        ? [{ step: TEST, input: 'design', values: sized?.design ?? new Float64Array(test.groups * test.columns) }]
        : [{ step: COUNTS, input: 'groupOf', values: sized?.groupOf ?? new Int32Array(n).fill(-1) }],
      takes: {
        rep: { step: SAMPLED, parts: { values: 'latent' }, optional: {} },
        // Each cell counted in its sample's group.
        ...(tests ? { samples: { step: COUNTS, parts: { codes: 'groupOf' }, optional: {} } } : {}),
        graph: [patternOf(COUNTS), patternOf(SPREAD)],
        distances: { step: SAMPLED, parts: { indptr: 'distancesIndptr', indices: 'distancesIndices', data: 'distancesData' }, optional: {} },
      },
      gives: {
        logfc: { step: SPREAD, parts: { values: 'logfc' } },
        ...(tests ? { significant: { step: SPREAD, parts: { values: 'significant' } } } : {}),
      },
      reads: {
        index: { step: SAMPLED, output: 'index' },
        kth: { step: SAMPLED, output: 'kth' },
        size: { step: COUNTS, output: 'size' },
        logFC: { step: TEST, output: 'logFC' },
        ...(tests ? {
          logCPM: { step: TEST, output: 'logCPM' }, F: { step: TEST, output: 'F' }, pValue: { step: TEST, output: 'pValue' },
          spatialFdr: { step: TEST, output: 'spatialFdr' }, unflagged: { step: SPREAD, output: 'significantMask' },
        } : {}),
      },
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, shape: {cells: number, originals?: Uint32Array|null, sized: Object},
   *   arrays: Record<string, Record<string, any>>, read: Record<string, any>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays, read, filled }) {
    const { params } = resolved;
    const tests = testsSamples(params);
    const index = new Uint32Array(read.index.length);
    for (let h = 0; h < index.length; h++) index[h] = originalOf(shape, read.index[h]);
    const record = { params: recordParams(params, shape), size: Float64Array.from(read.size), kth_distance: Float64Array.from(read.kth), logFC: Float64Array.from(read.logFC) };
    if (tests) {
      const names = filled.samples?.codes?.categories ?? [];
      const conditions = params.condition.categories;
      // The samples the design holds, in the field's order, each with its condition.
      const held = [];
      shape.sized.side.forEach((side, sample) => {
        if (side >= 0) held.push(sample);
      });
      record.samples = held.map(sample => String(names[sample] ?? sample));
      record.sample_condition = held.map(sample => String(conditions[shape.sized.side[sample]]));
      Object.assign(record, { logCPM: Float64Array.from(read.logCPM), F: Float64Array.from(read.F), PValue: Float64Array.from(read.pValue), SpatialFDR: Float64Array.from(read.spatialFdr) });
    }
    const out = {
      logfc: { column: { kind: 'numbers', values: arrays.logfc.values } },
      record: { value: record },
      index: { cells: index },
    };
    if (!tests) return out;
    const mask = read.unflagged;
    // Booleans where every cell has a call; else the cells in no tested neighbourhood are missing.
    out.significant = { column: mask.includes(1) ? { kind: 'nullable-boolean', values: arrays.significant.values, mask } : { kind: 'booleans', values: arrays.significant.values } };
    return out;
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, summaries }) {
    const [sampled, counts, test, spread] = summaries.slice(-4);
    const out = {
      cells: spread.cells,
      nhoods: sampled.nhoods,
      mean_size: sampled.nhoods === 0 ? 0 : counts.members / sampled.nhoods,
      cells_counted: spread.counted,
    };
    if (!testsSamples(resolved.params)) {
      return { ...out, reference_cells: shape.sized.referenceCells, test_cells: shape.sized.testCells };
    }
    return {
      ...out,
      tested: test.tested,
      samples: test.samples,
      test_samples: test.testSamples,
      reference_samples: test.referenceSamples,
      design_columns: shape.sized.columns,
      nhoods_up: spread.nhoodsUp,
      nhoods_down: spread.nhoodsDown,
      cells_significant: spread.significant,
      cells_up: spread.significantUp,
      cells_down: spread.significantDown,
    };
  },

  examples: Object.freeze([
    {
      name: 'six samples of two conditions, a third condition, cells of no sample, an enrichment planted in one region',
      params: { condition: { field: 'condition', categories: ['ctrl', 'stim'] }, sample_key: 'sample', prop: 0.2 },
      run: rng => exampleRun(rng, { n: 900, d: 4, samples: 6, covariate: false }),
    },
    {
      name: 'a covariate of the samples beside the condition',
      params: { condition: { field: 'condition', categories: ['ctrl', 'stim'] }, sample_key: 'sample', covariate: 'batch', prop: 0.25, alpha: 0.2, random_state: 3 },
      run: rng => exampleRun(rng, { n: 700, d: 3, samples: 8, covariate: true }),
    },
    {
      name: 'no samples: each neighbourhood\'s log-ratio of the two conditions',
      params: { condition: { field: 'condition', categories: ['ctrl', 'stim'] }, sample_key: false, prop: 0.3 },
      run: rng => exampleRun(rng, { n: 400, d: 3, samples: 0, covariate: false }),
    },
  ]),
});

/**
 * The refusal of a sized run, if any: a sample of two conditions or two
 * covariate values, a design the covariate decides, or a side with no cell.
 */
function refuseOfSized(params, shape, sized) {
  const field = params.condition.field;
  const [reference, test] = params.condition.categories;
  if (sized.refused !== null) {
    const { sample, conditions, what } = sized.refused;
    throw new KernelRefusal(what === 'condition' ? 'sample-two-conditions' : what === 'covariate' ? 'sample-two-covariates' : 'sample-no-covariate', {
      sample, conditions, field, samplesField: params.sample_key, covariate: params.covariate,
    });
  }
  if (!testsSamples(params)) {
    if (sized.referenceCells === 0 || sized.testCells === 0) throw new KernelRefusal('side-empty', { field, category: sized.referenceCells === 0 ? reference : test });
    return;
  }
  if (sized.confounded) throw new KernelRefusal('design-confounded', { covariate: params.covariate, field });
}

/** What the record says of the recipe: the condition compared, the samples, the parameters, the design's columns. */
function recordParams(params, shape) {
  const [reference, test] = params.condition.categories;
  const out = {
    condition_key: params.condition.field, test, reference, sample_key: testsSamples(params) ? params.sample_key : null,
    covariate: params.covariate, prop: params.prop, alpha: params.alpha, test_kind: testsSamples(params) ? 'edgeR-QL' : 'log-ratio',
  };
  if (testsSamples(params)) {
    const columns = ['intercept', ...(shape.sized.levels ?? []).slice(1).map(level => `${params.covariate}:${level}`), params.condition.field];
    out.design = columns;
  }
  return out;
}

/**
 * An example's shape and inputs: a latent in groups and its graph (a
 * symmetric pattern, each entry's distance the latent rows' Euclidean),
 * the cells' samples by turns (every 13th cell of none), each sample's
 * condition by its parity, a third condition for a few cells of a sample of
 * its own, and the test condition's cells three times as many in the first
 * group's region; a covariate of the samples (their place by halves);
 * sized as a plan sizes them.
 */
function exampleRun(rng, { n, d, samples, covariate }) {
  const latent = exampleLatent(rng, n, d);
  for (let i = 0; i < n; i++) latent[i * d] += 2 * (i % 3);
  const { indptr, indices } = exampleGraph(rng, { n, groups: 3, degree: 6 });
  const data = new Float32Array(indices.length);
  for (let i = 0; i < n; i++) {
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      let sum = 0;
      for (let t = 0; t < d; t++) sum += (latent[i * d + t] - latent[indices[e] * d + t]) ** 2;
      data[e] = Math.fround(Math.sqrt(sum));
    }
  }
  const sampleOf = samples === 0 ? null : Int32Array.from({ length: n }, (_, cell) => (cell % 13 === 0 ? -1 : cell % samples));
  // The test condition (1) in odd samples; in the first region a cell of an even sample is moved to the next odd one two
  // times in three, so the test's cells are three times as many there; a third condition (2) in a sample of its own.
  const condition = Int32Array.from({ length: n }, (_, cell) => {
    if (sampleOf === null) return cell % 3 === 0 && rng.below(4) > 0 ? 1 : rng.below(2);
    const sample = sampleOf[cell];
    if (sample < 0) return rng.below(2);
    if (cell % 3 === 0 && sample % 2 === 0 && rng.below(3) > 0) {
      sampleOf[cell] = (sample + 1) % samples;
      return (sample + 1) % 2;
    }
    return sample % 2;
  });
  if (sampleOf !== null) {
    for (let cell = 0; cell < n; cell += 29) {
      sampleOf[cell] = samples;
      condition[cell] = 2;
    }
  }
  const batchOf = covariate && sampleOf !== null ? Int32Array.from(sampleOf, sample => (sample < 0 ? -1 : Math.floor((2 * sample) / samples) % 2)) : null;
  const categories = count => Array.from({ length: count }, (_, at) => `v${at}`);
  const shape = {
    cells: n, width: d, distances: true, entriesMost: indices.length,
    categories: { field: 'condition', categories: ['ctrl', 'stim'], codes: [0, 1], cells: [0, 0], all: ['ctrl', 'stim', 'other'] },
  };
  const sizes = CONDITION_ENRICHMENT_KERNEL.sizedBy.sizes(shape, { condition, samples: sampleOf, covariate: batchOf });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      graph: { key: 'condition_enrichment_neighbors_connectivities', parts: { indptr, indices } },
      distances: { key: 'condition_enrichment_neighbors_distances', parts: { indptr, indices, data } },
      rep: { key: 'X_latent', parts: { values: latent } },
      condition: { key: 'condition', parts: { codes: condition }, answers: { codes: { categories: ['ctrl', 'stim', 'other'] } } },
      samples: sampleOf === null ? { key: null, parts: {} } : { key: 'sample', parts: { codes: sampleOf }, answers: { codes: { categories: categories(samples + 1) } } },
      covariate: batchOf === null ? { key: null, parts: {} } : { key: 'batch', parts: { codes: batchOf }, answers: { codes: { categories: categories(2) } } },
    },
  };
}
