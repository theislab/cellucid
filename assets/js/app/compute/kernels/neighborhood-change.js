/**
 * @fileoverview The numbers of the method `neighborhood-change`: whether
 * two cell types lie side by side more in one condition than in another,
 * across samples. The edges of a graph of a tissue are counted between
 * every two types in each section and summed over the sections of a unit
 * (`numerics/programs/edge-groups.js`), and each pair's ratio to chance is
 * tested across the units of the two conditions by limma's moderated t, the
 * pairs' variances judged together (`numerics/programs/pair-changes.js`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:neighborhood-change`): a change here makes every kept result of
 * the method again. Its words are in `../methods/neighborhood-change.js`.
 * What `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * **A unit** is a sample's cells of one of the two conditions, as
 * condition enrichment's (`./condition-enrichment.js`): a donor who gave
 * both organs is two. They stand in the sample field's order, the reference
 * before the test. A unit is asked about a pair where chance gives it as
 * many edges as a section needs to tell one (`EXPECTED_LEAST`).
 * **Paired**, only the samples with a unit of each are held, and the
 * conditions are compared within each.
 *
 * **Sized by its fields' codes** (`sizedBy`): the units, and the sections
 * as the program counts them, are what the fields' codes on the page say
 * before the chain is laid out (`crossedFields`). A section whose cells are
 * of two units is counted as two, one of each: an edge between two samples
 * or two conditions is neither's.
 *
 * @module app/compute/kernels/neighborhood-change
 */

import { shapeOf } from '../../../numerics/program.js';
import { EDGE_GROUPS } from '../../../numerics/programs/edge-groups.js';
import { exampleEdges } from '../../../numerics/programs/edge-types.js';
import { PAIR_CHANGES } from '../../../numerics/programs/pair-changes.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { EXPECTED_LEAST } from './facts/neighborhood-enrichment.js';
import { sectionParams } from './tissue.js';

/** The steps of the chain, in order. */
const COUNTED = 0;
const TESTED = 1;

/** The fewest samples of each condition a test compares, and the fewest samples of both a paired one does. */
const SAMPLES_LEAST = 2;
const PAIRS_LEAST = 3;

/** What sizing takes a cell before this page measured one: four fields' codes read and crossed, twice. */
const SIZING_CELL_NS = 25;

/** The cells a step of the sizing reads before the page draws. */
const SIZING_CELLS = 1 << 18;

/** What a chain laid out before its fields' codes are read is priced at: the fewest units a test compares, a section each. */
const UNITS_UNSIZED = 2 * SAMPLES_LEAST;

/**
 * The units of a run, those it holds first to last (module overview).
 *
 * @typedef {Object} Units
 * @property {Int32Array} sample - Each unit's sample, by its code
 * @property {Int32Array} side - Its condition: 0 the reference, 1 the test
 * @property {Int32Array} mate - The unit of the same sample in the other condition, −1 for none
 */

/** The types a run counts between: the field's categories. */
const typesOf = ({ cells, labelings: { groupby } }) => groupby.categories ?? Math.max(1, Math.round(Math.sqrt(cells)));

/**
 * What a run's fields say before its chain: the units, and of each cell the
 * section it is counted in, a number of a unit and a section that have
 * cells (−1: no unit, no section), with each one's unit.
 *
 * @param {{condition: Int32Array, samples: Int32Array, sections?: Int32Array|null, within?: Int32Array|null}} read - In the scope's order
 * @param {{samples: string[]}} names
 * @param {[number, number]} conditionCodes - The reference's and the test's in the condition field
 * @returns {Generator<undefined, {placeOf: Int32Array, unitOf: Int32Array, units: Units, names: string[], referenceCells: number, testCells: number}, void>}
 */
function* crossedFields({ condition, samples, sections = null, within = null }, names, conditionCodes) {
  const n = condition.length;
  const [reference, test] = conditionCodes;
  const cells = [0, 0];
  const placeOf = new Int32Array(n).fill(-1);
  // A unit (2 × its sample's code + its side), its section and what that is counted within, as one number.
  let codes = 1;
  let withins = 1;
  for (let i = 0; i < n; i++) {
    if (sections !== null && sections[i] >= codes) codes = sections[i] + 1;
    if (within !== null && within[i] >= withins) withins = within[i] + 1;
  }
  yield;
  const held = new Map();
  const seen = [];
  for (let from = 0; from < n; from += SIZING_CELLS) {
    const to = Math.min(n, from + SIZING_CELLS);
    for (let i = from; i < to; i++) {
      const side = condition[i] === reference ? 0 : condition[i] === test ? 1 : -1;
      if (side >= 0) cells[side]++;
      const section = sections === null ? 0 : sections[i];
      const counted = within === null ? 0 : within[i];
      if (side < 0 || samples[i] < 0 || section < 0 || counted < 0) continue;
      const key = ((2 * samples[i] + side) * withins + counted) * codes + section;
      let at = held.get(key);
      if (at === undefined) {
        at = seen.push(key) - 1;
        held.set(key, at);
      }
      placeOf[i] = at;
    }
    if (to < n) yield;
  }
  // In the order of the fields, not of the cells: the cells' order decides no bit of a sum over sections.
  const order = Array.from(seen.keys()).sort((a, b) => seen[a] - seen[b]);
  const rank = new Int32Array(seen.length);
  order.forEach((at, place) => { rank[at] = place; });
  for (let from = 0; from < n; from += SIZING_CELLS) {
    const to = Math.min(n, from + SIZING_CELLS);
    for (let i = from; i < to; i++) if (placeOf[i] >= 0) placeOf[i] = rank[placeOf[i]];
    if (to < n) yield;
  }
  const crossOf = order.map(at => Math.floor(seen[at] / (codes * withins)));
  const crosses = [...new Set(crossOf)];
  const unitAt = new Map(crosses.map((cross, unit) => [cross, unit]));
  return {
    placeOf,
    unitOf: Int32Array.from(crossOf, cross => unitAt.get(cross)),
    units: {
      sample: Int32Array.from(crosses, cross => cross >> 1),
      side: Int32Array.from(crosses, cross => cross & 1),
      mate: Int32Array.from(crosses, cross => unitAt.get(cross ^ 1) ?? -1),
    },
    names: names.samples,
    referenceCells: cells[0],
    testCells: cells[1],
  };
}

/**
 * The units a run holds of those its fields say, every one or, paired,
 * those with a mate, numbered from 0; `at`: each unit's number among them,
 * −1 for one left out.
 *
 * @param {Units} units
 * @param {boolean} paired
 * @returns {Units & {at: Int32Array}}
 */
function heldUnits(units, paired) {
  const kept = Array.from(units.side.keys()).filter(unit => !paired || units.mate[unit] >= 0);
  const at = new Int32Array(units.side.length).fill(-1);
  kept.forEach((unit, place) => { at[unit] = place; });
  return {
    at,
    sample: Int32Array.from(kept, unit => units.sample[unit]),
    side: Int32Array.from(kept, unit => units.side[unit]),
    mate: Int32Array.from(kept, unit => (units.mate[unit] < 0 ? -1 : at[units.mate[unit]])),
  };
}

/** The units of a sized run, or what they refuse it for (module overview). */
function unitsOfSized(params, { units, referenceCells, testCells }) {
  const { field, reference, test } = params.condition;
  if (referenceCells === 0 || testCells === 0) throw new KernelRefusal('side-empty', { field, category: referenceCells === 0 ? reference : test });
  const held = heldUnits(units, params.paired);
  if (params.paired && held.side.length < 2 * PAIRS_LEAST) throw new KernelRefusal('pairs-too-few', { pairs: held.side.length / 2, least: PAIRS_LEAST });
  for (const [side, category] of [[1, test], [0, reference]]) {
    const samples = held.side.reduce((count, each) => count + (each === side ? 1 : 0), 0);
    if (samples < SAMPLES_LEAST) throw new KernelRefusal('samples-too-few', { category, samples, least: SAMPLES_LEAST });
  }
  return held;
}

export const NEIGHBORHOOD_CHANGE_KERNEL = Object.freeze({
  programs: Object.freeze([EDGE_GROUPS, PAIR_CHANGES]),

  /**
   * @param {{condition: {field: string, reference: string, test: string}|null, sample_key: string|null, paired: boolean}} params - The method's options
   * @param {{cells: number, labelings: {groupby: {key: string, categories: number|null}, samples: import('./tissue.js').Labeling,
   *   sections: import('./tissue.js').Labeling, within: import('./tissue.js').Labeling},
   *   categories?: {categories: string[]}|null}} shape - `categories`: the condition's two as the file holds them, the reference first
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { condition = null, sample_key: sampled = null, paired } = params;
    const { groupby } = shape.labelings;
    // Both are required, named before a run: they are refused at the chain where a plan names none, so the docs' recipe
    // of the defaults resolves.
    const fields = [groupby.key, condition?.field ?? null, sampled].filter(key => key !== null);
    const twice = fields.find((key, at) => fields.indexOf(key) !== at);
    if (twice !== undefined) throw new KernelRefusal('same-field', { field: twice });
    const types = typesOf(shape);
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(EDGE_GROUPS, { types, codes: 1, withins: 1, groups: UNITS_UNSIZED, least: EXPECTED_LEAST }, { labels: shape.cells, codes: shape.cells, within: 0, indptr: shape.cells + 1, indices: 0, groupOf: 1 });
    return {
      params: {
        groupby: groupby.key,
        // Each category as the file holds it, where the plan placed it: a result made again finds the same one after a rename.
        condition: condition === null ? null
          : { field: condition.field, reference: shape.categories?.categories[0] ?? condition.reference, test: shape.categories?.categories[1] ?? condition.test },
        sample_key: sampled, paired, ...sectionParams(shape),
      },
      seed: null,
      columns: {},
    };
  },

  /** Each cell's unit and section, read of the four fields' codes on the page in steps a task. */
  sizedBy: Object.freeze({
    roles: Object.freeze(['condition', 'samples', 'sections', 'within']),
    /**
     * @param {{categories: {codes: number[]}}} shape
     * @param {{condition: Int32Array, samples: Int32Array, sections: Int32Array|null, within: Int32Array|null}} read
     * @param {{samples: string[]}} names
     */
    *sizes(shape, read, names) {
      return yield* crossedFields(read, names, /** @type {[number, number]} */ (shape.categories.codes));
    },
    /** One series: the fields' codes read and crossed. */
    measured: () => ({ series: 'fields', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null, labelings: Object, sized?: Object|null}} shape - `entriesMost`: the
   *   most entries the graph holds, where it is handed over; `sized`: `crossedFields`
   */
  chain({ params }, shape) {
    if (params.condition === null) throw new KernelRefusal('needs-condition');
    if (params.sample_key === null) throw new KernelRefusal('needs-samples');
    const sized = shape.sized ?? null;
    const held = sized === null ? null : unitsOfSized(params, sized);
    const types = typesOf(shape);
    const groups = held?.side.length ?? UNITS_UNSIZED;
    const places = sized?.unitOf.length ?? UNITS_UNSIZED;
    const none = new Int32Array(0);
    return {
      steps: [
        {
          program: EDGE_GROUPS, params: { types, codes: places, withins: 1, groups, least: EXPECTED_LEAST },
          inputLengths: { labels: shape.cells, codes: shape.cells, within: 0, indptr: shape.cells + 1, indices: shape.entriesMost ?? null, groupOf: places }, links: {},
        },
        {
          program: PAIR_CHANGES, params: { groups, types, paired: params.paired, least: EXPECTED_LEAST },
          inputLengths: { side: groups, mate: params.paired ? groups : 0 },
          links: { count: { step: COUNTED, output: 'count' }, mean: { step: COUNTED, output: 'mean' } },
        },
      ],
      given: [
        { step: COUNTED, input: 'codes', ofCells: sized?.placeOf ?? null },
        { step: COUNTED, input: 'within', values: none },
        { step: COUNTED, input: 'groupOf', values: sized === null ? new Int32Array(places) : Int32Array.from(sized.unitOf, unit => held.at[unit]) },
        { step: TESTED, input: 'side', values: held?.side ?? new Int32Array(groups) },
        { step: TESTED, input: 'mate', values: !params.paired ? none : held?.mate ?? new Int32Array(groups) },
      ],
      takes: {
        groupby: { step: COUNTED, parts: { codes: 'labels' }, optional: {} },
        graph: { step: COUNTED, parts: { indptr: 'indptr', indices: 'indices' }, optional: {} },
      },
      gives: {},
      reads: {
        ...Object.fromEntries(['count', 'mean', 'cells'].map(output => [output, { step: COUNTED, output }])),
        ...Object.fromEntries(['log2', 'reference', 'test', 'difference', 'statistic', 'pvalue', 'adjusted', 'referenceSamples', 'testSamples'].map(output => [output, { step: TESTED, output }])),
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: Object}, read: Record<string, any>}} made
   */
  elements({ resolved: { params }, shape: { sized }, read }) {
    const held = heldUnits(sized.units, params.paired);
    const groups = held.side.length;
    const types = read.cells.length / groups;
    const { field, reference, test } = params.condition;
    const pairs = output => ({ $array: read[output].slice(), shape: [types, types] });
    const each = output => ({ $array: read[output].slice(), shape: [groups, types, types] });
    return {
      change: {
        value: {
          params: { condition_key: field, reference, test, sample_key: params.sample_key, paired: params.paired, edges_least: EXPECTED_LEAST },
          samples: Array.from(held.sample, sample => sized.names[sample]),
          sample_condition: Array.from(held.side, side => (side === 1 ? test : reference)),
          log2: each('log2'), count: each('count'), mean: each('mean'),
          cells: { $array: read.cells.slice(), shape: [groups, types] },
          reference: pairs('reference'), test: pairs('test'), difference: pairs('difference'),
          statistic: pairs('statistic'), pvalue: pairs('pvalue'), pvalue_adj: pairs('adjusted'),
          reference_samples: pairs('referenceSamples'), test_samples: pairs('testSamples'),
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved: { params }, shape: { sized: { units } }, summaries }) {
    const [counted, tested] = summaries.slice(-2);
    const held = heldUnits(units, params.paired);
    const testSamples = held.side.reduce((count, side) => count + side, 0);
    return {
      cells: counted.labeled,
      types: counted.present,
      edges: counted.edges,
      sections: counted.sections,
      reference_samples: held.side.length - testSamples,
      test_samples: testSamples,
      samples_in_both: units.mate.reduce((count, mate) => count + (mate >= 0 ? 1 : 0), 0) / 2,
      ...(params.paired ? { samples_left_out: units.side.length - held.side.length } : {}),
      pairs_tested: tested.tested,
      pairs_more: tested.more,
      pairs_less: tested.less,
    };
  },

  examples: Object.freeze([
    {
      name: 'six samples of two conditions with two sections each, a third condition, cells of no sample',
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: 'sample' },
      run: rng => exampleRun(rng, { sections: 13, sampleOf: section => section % 7, conditionOf: section => (section % 7 === 6 ? 2 : (section % 7) % 2) }),
    },
    {
      name: 'four samples compared within each, one of a single condition left out, sections cut in two by the condition',
      params: { condition: { field: 'condition', reference: 'ctrl', test: 'stim' }, sample_key: 'sample', paired: true },
      run: rng => exampleRun(rng, { sections: 5, sampleOf: section => section, conditionOf: (section, cell) => (section === 4 ? 0 : cell % 2) }),
    },
  ]),
});

/**
 * An example's shape and inputs: cells of three types in sections and a
 * graph of them (`exampleEdges`), each section of a sample and each cell of
 * a condition as `sampleOf` and `conditionOf` say, every 23rd cell of no
 * sample; sized as a plan sizes them.
 */
function exampleRun(rng, { sections, sampleOf, conditionOf }) {
  const n = 1500;
  const { labels, codes, indptr, indices } = exampleEdges(rng, { n, types: 3, codes: sections, withins: 1, degree: 6 });
  const samples = Int32Array.from(codes, (section, cell) => (section < 0 || cell % 23 === 22 ? -1 : sampleOf(section)));
  const condition = Int32Array.from(codes, (section, cell) => (section < 0 ? -1 : conditionOf(section, cell)));
  const field = (key, letter, count, values) => ({ key, parts: { codes: values }, answers: { codes: { categories: Array.from({ length: count }, (_, at) => `${letter}${at + 1}`) } } });
  const conditions = ['ctrl', 'stim', 'other'];
  const shape = {
    cells: n, entriesMost: indices.length,
    labelings: { groupby: { key: 'cell_type', categories: 3 }, samples: { key: 'sample', categories: sections }, sections: { key: 'section', categories: sections }, within: null },
    categories: { field: 'condition', categories: ['ctrl', 'stim'], codes: [0, 1], cells: [0, 0], all: conditions },
  };
  const inputs = {
    groupby: field('cell_type', 't', 3, labels), samples: field('sample', 'd', sections, samples), sections: field('section', 's', sections, codes),
    within: { key: null, parts: { codes: new Int32Array(0) } },
    condition: { key: 'condition', parts: { codes: condition }, answers: { codes: { categories: conditions } } },
    graph: { key: 'spatial_connectivities', parts: { indptr, indices, data: new Float32Array(indices.length).fill(1) } },
  };
  const sizes = NEIGHBORHOOD_CHANGE_KERNEL.sizedBy.sizes(shape, { condition, samples, sections: codes, within: null }, { samples: inputs.samples.answers.codes.categories });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return { shape: { ...shape, sized: step.value }, inputs };
}
