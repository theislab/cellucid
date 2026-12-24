/**
 * @fileoverview The numbers of the method `condition-enrichment`: where in
 * the neighbor graph the cells of one condition are more or fewer than
 * those of another, by Milo (Dann, Henderson, Teichmann, Morgan & Marioni
 * 2022): neighbourhoods of the graph by refined sampling, their cells
 * counted by unit (a sample's cells of one condition), a test of each
 * neighbourhood's counts across the units of the two conditions, Milo's
 * spatial FDR, and each cell's change as the mean of its neighbourhoods'.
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
 *    of the counts on the design of the units, as miloR runs it, and Milo's
 *    spatial FDR; with none, each neighbourhood's smoothed log-ratio of the
 *    two conditions;
 * 4. `nhood-spread`: each cell's mean change over its neighbourhoods and,
 *    with a test, whether more than half of them are significant.
 *
 * **Sized by its fields** (`sizedBy`): the test is of units, which the
 * fields' codes and numbers on the page say before the chain is laid out
 * (`crossedFields`). **A unit** is a sample and one of the two conditions
 * compared: a donor who gave both organs is two units, a sample of one
 * condition is one (Composition's units, `presentCompositionUnits`, and the
 * id miloR's vignettes paste of the two fields). They stand in the sample
 * field's order, the reference before the test, and the counts' groups are
 * they: each cell is counted in its unit, a cell of no sample or of no
 * condition compared in none. With no sample field the groups are the two
 * conditions themselves (0 the reference, 1 the test, −1 any other cell).
 *
 * **The design** (`designOfUnits`) is that of every test of samples
 * (`analysis/stats/sample-design.js`): R's `model.matrix(~ covariates +
 * condition)`, a row a unit: the intercept, each field adjusted for (a column
 * for each category but the first, or one of its numbers), and the condition
 * last, 1 for the test, the coefficient tested. **Paired** (`paired`), it is
 * `~ sample + covariates + condition` on the samples with a unit of each
 * condition: the conditions are compared within each sample. A field
 * adjusted for has one value a unit, so a batch may differ between a donor's
 * two organs. A unit with no value of one is left out, and paired one with no
 * other; its row is NaN, which the test leaves out. A field that says nothing
 * the pairs and the fields before it do not is left out by name.
 *
 * What the fields refuse, they refuse before the chain: fewer pairs or
 * samples than a test compares, a unit of two values of a field, fields that
 * decide the condition together, and a design of no residual degree of
 * freedom.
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
import { LEAST_SAMPLES, sampleDesign } from '../../analysis/stats/sample-design.js';
import { unitFieldReader } from '../../analysis/stats/sample-units.js';
import { originalOf } from './root.js';
import { testsSamples } from './facts/condition-enrichment.js';

/** The steps of the chain, in order. */
const SAMPLED = 0;
const COUNTS = 1;
const TEST = 2;
const SPREAD = 3;

/** What sizing takes a cell before this page measured one: the fields read and crossed (developer doc 40, condition enrichment). */
const SIZING_CELL_NS = 8;

/** The cells a step of the sizing reads before the page draws. */
const SIZING_CELLS = 1 << 18;

/**
 * The groups a chain laid out before its fields are read is priced
 * at: the two conditions, the fewest a test compares (each more costs a
 * column of counts and of the fit, a small share of the run).
 */
const GROUPS_UNSIZED = 2;

/**
 * The units of a test, each a sample's cells of one of the two conditions
 * (module overview), in the sample field's order, the reference first.
 *
 * @typedef {Object} Units
 * @property {Int32Array} sample - Each unit's sample, by its code
 * @property {Int8Array} side - Its condition: 0 the reference, 1 the test
 * @property {Array<{ofUnit: Int32Array|Float64Array, differsIn: number}>} covariates - Each field adjusted for (`sample-units.js` `fieldOfUnits`)
 */

/** The samples with several of the units `held`. */
function samplesInBoth(units, held) {
  const counts = new Map();
  for (const unit of held) counts.set(units.sample[unit], (counts.get(units.sample[unit]) ?? 0) + 1);
  return [...counts.values()].filter(count => count > 1).length;
}

/** By units, their design unpaired and paired, made once each. @type {WeakMap<Units, Map<boolean, ReturnType<typeof sampleDesign>>>} */
const designsOf = new WeakMap();

/**
 * The design of the units (module overview), or why they have none.
 *
 * @param {Units} units
 * @param {boolean} paired
 * @param {ReadonlyArray<{name: string, categories: ReadonlyArray<string>|null}>} fields - The fields adjusted for, in the units' order
 */
export function designOfUnits(units, paired, fields) {
  if (!designsOf.has(units)) designsOf.set(units, new Map());
  const made = designsOf.get(units);
  if (!made.has(paired)) {
    made.set(paired, sampleDesign({
      question: 'groups',
      // The test is the group compared, the reference the one it is read against.
      units: { unitGroup: Int32Array.from(units.side, side => 1 - side), unitSample: units.sample, firstUnit: Int32Array.of(0, units.side.length), groups: [[null, null]] },
      covariates: fields.map(({ name, categories }, f) => ({ name, ofUnit: units.covariates[f].ofUnit, ...(categories === null ? {} : { categories }) })),
      paired,
    }));
  }
  return made.get(paired);
}

/** The fields a recipe adjusts for, each with its categories (null: numbers). */
const fieldsAdjusted = (params, names) => (params.covariates ?? []).map((name, f) => ({ name, categories: names.covariates[f] }));

/** The design of a sized run a test was laid out on. */
const designOfRun = ({ params }, { sized: { units, names } }) => designOfUnits(units, params.paired, fieldsAdjusted(params, names)).design;

/** A design's rows, a row a unit: of NaN for one it leaves out. */
export function rowsOfUnits({ fitUnits, matrix, columns }, units) {
  const rows = new Float64Array(units.side.length * columns).fill(NaN);
  fitUnits.forEach((unit, row) => rows.set(matrix.subarray(row * columns, (row + 1) * columns), unit * columns));
  return rows;
}

/**
 * What a run's fields say before its chain: each cell's group, and with a
 * sample field the units the groups are; with none, the cells of each side.
 * `conditionCodes`: the reference's code and the test's in the condition
 * field; `names`: each field's categories (null: numbers), by which a unit
 * is named.
 *
 * @typedef {{samples: string[]|null, covariates: Array<string[]|null>}} FieldNames
 * @param {{condition: Int32Array, samples: Int32Array|null, covariates: Array<Int32Array|Float64Array>}} read - In the scope's order: codes (-1:
 *   none), or numbers (NaN)
 * @param {FieldNames} names
 * @param {[number, number]} conditionCodes
 * @returns {Generator<undefined, {groupOf: Int32Array, units: Units|null, names: FieldNames, referenceCells: number, testCells: number}, void>}
 */
function* crossedFields(read, names, conditionCodes) {
  const { condition, samples, covariates } = read;
  const n = condition.length;
  const [reference, test] = conditionCodes;
  const groupOf = new Int32Array(n);
  /** Each condition's cells. */
  const cells = [0, 0];
  /** By sample and side (2 × the sample's code + the side): whether it has cells. */
  const held = new Uint8Array(2 * (names.samples?.length ?? 0));
  for (let from = 0; from < n; from += SIZING_CELLS) {
    const to = Math.min(n, from + SIZING_CELLS);
    for (let cell = from; cell < to; cell++) {
      const code = condition[cell];
      const side = code === reference ? 0 : code === test ? 1 : -1;
      if (side >= 0) cells[side]++;
      if (samples === null || side < 0 || samples[cell] < 0) {
        groupOf[cell] = samples === null ? side : -1;
        continue;
      }
      groupOf[cell] = 2 * samples[cell] + side;
      held[groupOf[cell]] = 1;
    }
    if (to < n) yield;
  }
  const said = { groupOf, units: null, names, referenceCells: cells[0], testCells: cells[1] };
  if (samples === null) return said;
  // The units are the samples' sides that have cells, in that order; each cell's place among them.
  const present = Array.from(held.keys()).filter(at => held[at] === 1);
  const unitAt = new Int32Array(held.length);
  present.forEach((at, unit) => { unitAt[at] = unit; });
  for (let from = 0; from < n; from += SIZING_CELLS) {
    const to = Math.min(n, from + SIZING_CELLS);
    for (let cell = from; cell < to; cell++) if (groupOf[cell] >= 0) groupOf[cell] = unitAt[groupOf[cell]];
    if (to < n) yield;
  }
  const readers = covariates.map(values => unitFieldReader({ cellUnit: groupOf, unitCount: present.length }, values instanceof Int32Array ? { codes: values, missingCode: -1 } : { values }));
  for (const { read: readCells } of readers) {
    for (let from = 0; from < n; from += SIZING_CELLS) {
      readCells(from, Math.min(n, from + SIZING_CELLS));
      yield;
    }
  }
  const units = {
    sample: Int32Array.from(present, at => at >> 1), side: Int8Array.from(present, at => at & 1), covariates: readers.map(reader => reader.said()),
  };
  return { ...said, units };
}

/** The program's params of the test of a recipe on its units and their design (or laid out at the fewest before they are read). */
function testParams(params, units, design) {
  if (!testsSamples(params)) return { mode: 'ratio', groups: 2 };
  return { mode: 'test', groups: units?.side.length ?? GROUPS_UNSIZED, columns: design?.columns ?? 2 };
}

export const CONDITION_ENRICHMENT_KERNEL = Object.freeze({
  programs: Object.freeze([NEIGHBORHOODS, NHOOD_COUNTS, ABUNDANCE_TEST, NHOOD_SPREAD]),

  /**
   * @param {{condition: {field: string, reference: string, test: string}|null, sample_key: string|false|null, paired: boolean, covariates: string[]|null,
   *   prop: number, alpha: number, random_state: number, graph?: string|null}} params - The method's options
   * @param {{cells: number, width: number, distances: boolean, categories: {field: string, categories: string[], codes: number[]}|null}} shape -
   *   The cells of the scope, the latent's columns, whether the graph read holds distances, and the categories compared
   *   as the plan placed them
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { condition, sample_key, paired, prop, alpha, random_state } = params;
    const covariates = params.covariates ?? [];
    // Both options are required, named before a run: the condition is refused at the chain where a plan names none
    // (`chain`), so the docs' recipe of the defaults resolves; the samples, or no samples, name the test.
    if (sample_key === null || sample_key === undefined) throw new KernelRefusal('needs-samples');
    if (typeof shape.distances !== 'boolean') throw new TypeError('Condition enrichment weighs neighbourhoods by their distances, and the plan says nothing of them.');
    if (!shape.distances) throw new KernelRefusal('no-distances');
    const field = condition?.field ?? null;
    const named = [field, ...(typeof sample_key === 'string' ? [sample_key] : []), ...covariates];
    const again = named.find((name, at) => name !== null && named.indexOf(name) < at);
    if (again !== undefined) throw new KernelRefusal('same-field', { field: again });
    if (covariates.length > 0 && sample_key === false) throw new KernelRefusal('covariates-no-samples');
    const said = {
      // The graph as asked: its two inputs, the distances and the rows, are said in its one row.
      graph: params.graph ?? null,
      // Each category as the file holds it, where the plan placed it: a result made again finds the same one after a rename.
      condition: condition === null || condition === undefined ? null
        : { field: condition.field, reference: shape.categories?.categories[0] ?? condition.reference, test: shape.categories?.categories[1] ?? condition.test },
      // Pairs are of samples: with none there is nothing to pair.
      sample_key, paired: testsSamples(params) && paired, covariates: covariates.length === 0 ? null : [...covariates], prop, alpha,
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
   * Each cell's unit and what the units are (or, with no samples, each
   * cell's condition), read of the condition, the samples and the fields
   * adjusted for on the page in steps a task.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['condition', 'samples', 'covariates']),
    /**
     * @param {{categories: {codes: number[]}}} shape
     * @param {{condition: Int32Array, samples: Int32Array|null, covariates: Array<Int32Array|Float64Array>}} read - In the scope's order
     * @param {FieldNames} names - Each field's categories (null: numbers)
     */
    *sizes(shape, read, { samples, covariates }) {
      return yield* crossedFields(read, { samples, covariates }, /** @type {[number, number]} */ (shape.categories.codes));
    },
    /** One series: the fields read and crossed. */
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
    const design = sized === null ? null : designOfSized(params, sized);
    const n = shape.cells;
    const d = params.dimensions;
    const entries = shape.entriesMost ?? null;
    const test = testParams(params, sized?.units, design);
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
      // Each cell's group and the design of a test are of the fields read before the chain; laid out before they are (a
      // price), a design of the fewest units.
      given: [
        { step: COUNTS, input: 'groupOf', ofCells: sized?.groupOf ?? null },
        ...(tests ? [{ step: TEST, input: 'design', values: design === null ? new Float64Array(test.groups * test.columns) : rowsOfUnits(design, sized.units) }] : []),
      ],
      takes: {
        rep: { step: SAMPLED, parts: { values: 'latent' }, optional: {} },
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
   *   arrays: Record<string, Record<string, any>>, read: Record<string, any>}} made
   */
  elements({ resolved, shape, arrays, read }) {
    const { params } = resolved;
    const tests = testsSamples(params);
    const index = new Uint32Array(read.index.length);
    for (let h = 0; h < index.length; h++) index[h] = originalOf(shape, read.index[h]);
    const record = { params: recordParams(params, shape), size: Float64Array.from(read.size), kth_distance: Float64Array.from(read.kth), logFC: Float64Array.from(read.logFC) };
    if (tests) {
      const { units, names } = shape.sized;
      // The units the design holds, in its rows' order: each one's sample, and its condition.
      const held = Array.from(designOfRun(resolved, shape).fitUnits);
      record.samples = held.map(unit => names.samples[units.sample[unit]]);
      const { reference, test } = params.condition;
      record.sample_condition = held.map(unit => String([reference, test][units.side[unit]]));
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
    const { paired, covariates } = resolved.params;
    const { fitUnits, adjusted, saysNothing, withoutValue, unpaired } = designOfRun(resolved, shape);
    return {
      ...out,
      tested: test.tested,
      samples: test.samples,
      test_samples: test.testSamples,
      reference_samples: test.referenceSamples,
      samples_in_both: samplesInBoth(shape.sized.units, fitUnits),
      ...(paired ? { samples_left_out: unpaired } : {}),
      ...(covariates === null ? {} : { adjusted_for: adjusted, fields_left_out: saysNothing, samples_without_value: withoutValue }),
      samples_uncounted: fitUnits.length - test.samples,
      design_columns: test.columns,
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
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: 'sample', prop: 0.2 },
      run: rng => exampleRun(rng, { n: 900, d: 4, samples: 6 }),
    },
    {
      name: 'samples of both conditions compared within each, others left out, a field adjusted for that differs between a sample\'s two conditions',
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: 'sample', paired: true, covariates: ['batch'], prop: 0.25, random_state: 5 },
      run: rng => exampleRun(rng, { n: 900, d: 3, samples: 7, fields: 1, both: 5 }),
    },
    {
      name: 'two fields of the samples adjusted for beside the condition',
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: 'sample', covariates: ['batch', 'site'], prop: 0.25, alpha: 0.2, random_state: 3 },
      run: rng => exampleRun(rng, { n: 700, d: 3, samples: 8, fields: 2 }),
    },
    {
      name: 'a number of the samples adjusted for beside a field, a sample with no value of it left out',
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: 'sample', covariates: ['batch', 'age'], prop: 0.25, random_state: 7 },
      run: rng => exampleRun(rng, { n: 800, d: 3, samples: 9, fields: 1, number: true }),
    },
    {
      name: 'no samples: each neighbourhood\'s log-ratio of the two conditions',
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: false, prop: 0.3 },
      run: rng => exampleRun(rng, { n: 400, d: 3, samples: 0 }),
    },
  ]),
});

/**
 * The design of a sized run (`designOfUnits`; null with no samples), or what its
 * fields refuse it for (module overview).
 */
function designOfSized(params, { units, names, referenceCells, testCells }) {
  const { field, reference, test } = params.condition;
  if (referenceCells === 0 || testCells === 0) throw new KernelRefusal('side-empty', { field, category: referenceCells === 0 ? reference : test });
  if (units === null) return null;
  const fields = fieldsAdjusted(params, names);
  const several = units.covariates.findIndex(({ differsIn }) => differsIn >= 0);
  if (several >= 0) {
    const unit = units.covariates[several].differsIn;
    // A sample of both conditions is named with the one whose cells they are.
    const both = units.sample.filter(sample => sample === units.sample[unit]).length > 1;
    throw new KernelRefusal('sample-two-values', { covariate: fields[several].name, sample: names.samples[units.sample[unit]], condition: both ? [reference, test][units.side[unit]] : null });
  }
  const { design, refusal } = designOfUnits(units, params.paired, fields);
  if (refusal === null) return design;
  // Of too few samples, those with no value of a field adjusted for, which are left out.
  const { withoutValue: count = 0 } = /** @type {{withoutValue?: number}} */ (refusal);
  const without = count === 0 ? null : { count, fields: fields.map(({ name }) => name) };
  switch (refusal.code) {
    case 'few-pairs': throw new KernelRefusal('pairs-too-few', { pairs: refusal.pairs, least: LEAST_SAMPLES, without });
    case 'few-samples': {
      // The test's samples, then the reference's.
      const side = refusal.units.findIndex(samples => samples < LEAST_SAMPLES);
      throw new KernelRefusal('samples-too-few', { side: ['test', 'reference'][side], samples: refusal.units[side], least: LEAST_SAMPLES, without });
    }
    case 'confounded': throw new KernelRefusal('design-confounded', { fields: refusal.fields, field, one: refusal.one === null ? null : { ...refusal.one, group: [test, reference][refusal.one.group] } });
    case 'saturated': throw new KernelRefusal('design-saturated', { samples: refusal.units, columns: refusal.columns });
    default: throw new TypeError(`Condition enrichment compares two conditions, and its design is refused as '${refusal.code}'.`);
  }
}

/** What the record says of the recipe: the condition compared, the samples, the parameters, the design's columns by name. */
function recordParams(params, shape) {
  const { reference, test } = params.condition;
  const out = {
    condition_key: params.condition.field, test, reference, sample_key: testsSamples(params) ? params.sample_key : null,
    paired: params.paired, covariates: params.covariates, prop: params.prop, alpha: params.alpha, test_kind: testsSamples(params) ? 'edgeR-QL' : 'log-ratio',
  };
  if (testsSamples(params)) {
    const { names } = shape.sized;
    // Each term beside the condition, by its field and the category a column of it is of; a number's column by its field.
    const terms = [...(params.paired ? [{ name: params.sample_key, categories: names.samples }] : []), ...fieldsAdjusted(params, names)];
    out.design = designOfRun({ params }, shape).columnsOf.map(({ term, code }) => (term === null ? 'intercept'
      : term === terms.length ? params.condition.field : code === null ? terms[term].name : `${terms[term].name}:${terms[term].categories[code]}`));
  }
  return out;
}

/**
 * An example's shape and inputs: a latent in groups and its graph (a
 * symmetric pattern, each entry's distance the latent rows' Euclidean),
 * the cells' samples by turns (every 13th cell of none), each sample's
 * condition by its parity (the first `both` samples' cells of both, drawn),
 * a third condition for a few cells of a sample of its own, and the test
 * condition's cells three times as many in the first group's region; fields
 * of the samples to adjust for, the first their place by halves (of the first
 * `both`, one value in each condition), the second by turns of three, and
 * with `number` a number that rises with no field, the last sample with none;
 * sized as a plan sizes them.
 */
function exampleRun(rng, { n, d, samples, fields = 0, both = 0, number = false }) {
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
    if (sample < both) return rng.below(4) < (cell % 3 === 0 ? 3 : 2) ? 1 : 0;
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
  const valueOf = [
    (sample, cell) => (sample < both ? sample + condition[cell] : Math.floor((2 * sample) / samples)) % 2,
    sample => Math.floor(sample / 2) % 3,
  ].slice(0, fields);
  /** @type {Array<Int32Array|Float64Array>} */
  const adjusted = valueOf.map(of => Int32Array.from(sampleOf ?? [], (sample, cell) => (sample < 0 ? -1 : of(sample, cell))));
  if (number) adjusted.push(Float64Array.from(sampleOf ?? [], sample => (sample < 0 || sample >= samples - 1 ? NaN : 40 + ((sample * 7) % 11) * 2.5)));
  const categories = count => Array.from({ length: count }, (_, at) => `v${at}`);
  const categoriesOf = values => (values instanceof Int32Array ? categories(3) : null);
  const shape = {
    cells: n, width: d, distances: true, entriesMost: indices.length,
    categories: { field: 'condition', categories: ['ctrl', 'stim'], codes: [0, 1], cells: [0, 0], all: ['ctrl', 'stim', 'other'] },
  };
  const sizes = CONDITION_ENRICHMENT_KERNEL.sizedBy.sizes(shape, { condition, samples: sampleOf, covariates: adjusted }, {
    samples: sampleOf === null ? null : categories(samples + 1), covariates: adjusted.map(categoriesOf),
  });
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
      ...Object.fromEntries(adjusted.map((values, f) => [`covariates.${f}`, categoriesOf(values) === null ? { key: 'age', parts: { values } }
        : { key: ['batch', 'site'][f], parts: { codes: values }, answers: { codes: { categories: categories(3) } } }])),
    },
  };
}
