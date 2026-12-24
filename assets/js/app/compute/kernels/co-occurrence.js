/**
 * @fileoverview The numbers of the method `co-occurrence`: how often cells
 * of each two types lie within a distance of each other, at steps up to the
 * greatest, over how often chance gives it
 * (`numerics/programs/pair-rings.js`), and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:co-occurrence`): a change here makes every kept result of the
 * method again. Its words are in `../methods/co-occurrence.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * **Sized by where the cells lie** (`sizedBy`): what a run takes is how many
 * pairs of cells lie that near, which grows with the square of the distance
 * asked. A sample of the cells, every pair of it by its distance, says about
 * how many that is, for the price alone: no number of the result reads it.
 *
 * The record is squidpy's (`occ`, types by types by distances, and
 * `interval`, the distances with the 0 they start at, in the coordinates'
 * units) with the pairs seen (`count`), those of chance (`mean`) and the
 * cells of each type beside.
 *
 * @module app/compute/kernels/co-occurrence
 */

import { shapeOf } from '../../../numerics/program.js';
import { PAIR_RINGS, edgeOf } from '../../../numerics/programs/pair-rings.js';
import { SECTION_GRID } from '../../../numerics/programs/section-grid.js';
import { exampleTypedRun, sectionParams, tissueSteps } from './tissue.js';

/** The cells of the sample: two million pairs, a few milliseconds. */
const SAMPLED = 2048;

/** The cells of the sample a step reads the pairs of before the page draws. */
const SAMPLED_A_STEP = 256;

/** The bins a distance's square is counted in: four for each doubling of the square, by the first bits of a float32. */
const BINS = 1 << 10;
const BIN_SHIFT = 21;

/** What sizing takes a cell before this page measured one: its coordinates and its section's code read. */
const SIZING_CELL_NS = 20;

/** The cells within the distance a run takes itself, about: those within twenty times the distance between neighbors. */
const OWN_PAIRS = 350;

/** The types a run counts: the field's categories. */
const typesOf = ({ cells, labelings: { groupby } }) => groupby.categories ?? Math.max(1, Math.round(Math.sqrt(cells)));

/**
 * How many pairs of cells lie at each distance, about: every pair of a
 * sample, evenly of the cells in their order, that is of one section, by
 * the square of its distance, in steps a page runs one a task.
 *
 * @param {{cells: number, embeddings: {places: {dims: number}}}} shape
 * @param {{places: Float32Array, sections: Int32Array|null, within: Int32Array|null}} read - In the scope's order
 * @returns {Generator<undefined, {share: number, pairs: number[]}, void>} `pairs`: by bin; `share`: the sample's of the cells
 */
function* sampledPairs({ cells, embeddings: { places: { dims } } }, { places, sections, within }) {
  const taken = Math.min(cells, SAMPLED);
  const rows = Array.from({ length: taken }, (_, at) => Math.floor((at * cells) / taken));
  const square = new Float32Array(1);
  const bits = new Uint32Array(square.buffer);
  const pairs = new Array(BINS).fill(0);
  for (let a = 0; a < taken; a++) {
    const i = rows[a];
    for (let b = a + 1; b < taken; b++) {
      const j = rows[b];
      if ((sections !== null && (sections[i] !== sections[j] || sections[i] < 0)) || (within !== null && (within[i] !== within[j] || within[i] < 0))) continue;
      let sum = 0;
      for (let axis = 0; axis < dims; axis++) {
        const apart = places[i * dims + axis] - places[j * dims + axis];
        sum += apart * apart;
      }
      square[0] = sum;
      if (Number.isFinite(square[0])) pairs[bits[0] >>> BIN_SHIFT]++;
    }
    if (a % SAMPLED_A_STEP === SAMPLED_A_STEP - 1) yield;
  }
  return { share: cells === 0 ? 1 : taken / cells, pairs };
}

/** About how many pairs of cells lie within `reach`, each counted from both of its cells, by a sample of them. */
function pairsWithin({ share, pairs }, reach) {
  // A square past a float32 is infinite, in a bin past every pair's.
  const square = new Float32Array([reach * reach]);
  const last = new Uint32Array(square.buffer)[0] >>> BIN_SHIFT;
  let within = 0;
  for (let bin = 0; bin <= last; bin++) within += pairs[bin];
  return (2 * within) / (share * share);
}

/** The program's own params of a recipe, and about how many pairs a run of it visits. */
function ringParams({ radius, n_steps, micrometers }, shape) {
  const scale = micrometers ?? 1;
  const sized = shape.sized ?? null;
  return {
    types: typesOf(shape), steps: n_steps, radius: radius ?? 0, scale,
    expected: radius === null || sized === null ? OWN_PAIRS * shape.cells : pairsWithin(sized, radius / scale),
  };
}

export const CO_OCCURRENCE_KERNEL = Object.freeze({
  programs: Object.freeze([SECTION_GRID, PAIR_RINGS]),

  sizedBy: Object.freeze({
    roles: Object.freeze(['places', 'sections', 'within']),
    sizes: sampledPairs,
    /** One series: every sample is of as many cells, and what grows is the reading of them. */
    measured: () => ({ series: 'places', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{radius: number|null, n_steps: number}} params - The method's options
   * @param {{cells: number, embeddings: {places: {key: string, dims: number, micrometers?: number|null, spot?: number|null}},
   *   labelings: {groupby: {key: string, categories: number|null}, sections: import('./tissue.js').Labeling, within: import('./tissue.js').Labeling}}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve({ radius, n_steps }, shape) {
    const { key, dims, micrometers = null } = shape.embeddings.places;
    // How long a unit is changes a distance in micrometers, asked or answered.
    const params = { groupby: shape.labelings.groupby.key, basis: key, ...sectionParams(shape), radius, n_steps, dimensions: dims, micrometers };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    const { searching } = tissueSteps(shape, dims);
    const laid = shape.labelings.sections === null ? 0 : shape.cells * dims;
    shapeOf(PAIR_RINGS, { ...searching.params, ...ringParams(params, shape) }, { ...searching.inputLengths, laid, labels: shape.cells });
    return { params, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: Object, sized?: {share: number, pairs: number[]}|null}} shape - `sized`: `sampledPairs`
   */
  chain({ params }, shape) {
    const { steps, searching, takes } = tissueSteps(shape, params.dimensions);
    const at = steps.length;
    return {
      steps: [
        ...steps,
        { program: PAIR_RINGS, params: { ...searching.params, ...ringParams(params, shape) }, inputLengths: { ...searching.inputLengths, labels: shape.cells }, links: searching.links },
      ],
      takes: { ...takes([at]), groupby: { step: at, parts: { codes: 'labels' }, optional: {} } },
      gives: { pairs: { step: at, parts: { occ: 'ratio', count: 'count', mean: 'mean' } } },
      reads: { typeCells: { step: at, output: 'typeCells' } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, arrays: {pairs: Record<string, Float64Array>}, summaries: Array<Record<string, number>>,
   *   read: {typeCells: Float64Array}}} made
   */
  elements({ resolved: { params }, arrays, summaries, read }) {
    const types = read.typeCells.length;
    const steps = params.n_steps;
    const reach = summaries.at(-1).radius / (params.micrometers ?? 1);
    return {
      pairs: {
        value: {
          params: {
            cluster_key: params.groupby, spatial_key: params.basis, radius: reach,
            ...(params.micrometers === null ? {} : { micrometers: params.micrometers }),
            ...(params.section_key === false ? {} : { library_key: params.section_key }),
            ...(params.within_key === null ? {} : { within_key: params.within_key }),
          },
          ...Object.fromEntries(Object.entries(arrays.pairs).map(([member, values]) => [member, { $array: values, shape: [types, types, steps] }])),
          interval: { $array: Float64Array.from({ length: steps + 1 }, (_, r) => edgeOf(reach, steps, r)), shape: [steps + 1] },
          cells: { $array: Int32Array.from(read.typeCells), shape: [types] },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, embeddings: {places: {spot?: number|null}}}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved: { params: { micrometers } }, shape, summaries }) {
    const { placed, sections, present, pairs, possible, radius } = summaries.at(-1);
    return {
      cells: placed,
      types: present,
      sections,
      pairs,
      ...(micrometers === null ? { within: radius } : { within_um: radius }),
      share: pairs / possible,
      without: shape.cells - placed,
      spots: (shape.embeddings.places.spot ?? null) !== null,
    };
  },

  examples: Object.freeze([
    {
      name: 'five cell types at eight distances in sections counted within donors, a cell in seventeen of no type',
      params: { radius: 400, n_steps: 8 },
      run: rng => sized(exampleTypedRun(rng, { n: 700, sections: 3, donors: 2, types: 5 })),
    },
    {
      name: 'one section of spots with no field, a distance of its own in micrometers, a type with no cell',
      params: { section_key: false, n_steps: 5 },
      run: rng => sized(exampleTypedRun(rng, { n: 200, sections: 0, types: 2, unused: 1, micrometers: 0.5, spot: 55 })),
    },
  ]),
});

/** An example's run, sized as a plan sizes one. */
function sized({ shape, inputs }) {
  const codesOf = ({ key, parts }) => (key === null ? null : parts.codes);
  const steps = sampledPairs(shape, { places: inputs.places.parts.values, sections: codesOf(inputs.sections), within: codesOf(inputs.within) });
  let step;
  do step = steps.next(); while (step.done !== true);
  return { shape: { ...shape, sized: step.value }, inputs };
}
