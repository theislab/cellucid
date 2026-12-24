/**
 * @fileoverview The numbers of the method `arrange-sections`: the sections
 * of a dataset laid side by side (`numerics/programs/section-grid.js`), with
 * which parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:arrange-sections`): a change here makes every kept result of the
 * method again. Its words are in `../methods/arrange-sections.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * @module app/compute/kernels/arrange-sections
 */

import { shapeOf } from '../../../numerics/program.js';
import { SECTION_GRID, exampleSections } from '../../../numerics/programs/section-grid.js';
import { ContractError } from '../../../utils/errors.js';

/** How far apart two sections stand at least, in the longer side of the largest section: enough to see where one ends. */
const GAP = 0.05;

/**
 * How many categories the sections' field and the one they are counted
 * within hold (1: none). A field not read yet is taken to hold as many as
 * the square root of its cells, for the price alone: a run reads the field
 * before it lays its buffers out.
 *
 * @param {{cells: number, labelings: {sections: {categories: number|null, first?: {categories: string[], codes: number[]}}|null, within: {categories: number|null, first?: {categories: string[], codes: number[]}}|null}}} shape
 */
function categoriesOf(shape) {
  const { sections, within } = shape.labelings;
  const most = labeling => Math.max(1, labeling.categories ?? Math.round(Math.sqrt(shape.cells)));
  if (sections === null) throw new ContractError('arrange-sections-field', 'Sections in a grid are of a categorical field, and the plan names none.');
  return { codes: most(sections), withins: within === null ? 1 : most(within) };
}

const programParams = (resolved, shape) => ({
  dims: resolved.params.dimensions, ...categoriesOf(shape), gap: resolved.params.gap,
  first: shape.labelings.sections.first?.codes ?? [], firstWithin: shape.labelings.within?.first?.codes ?? [],
});

/** The order a labeling's categories are taken in as the recipe says it: those first, by the names the dataset stores. */
const orderTaken = labeling => ({ field: labeling.key, categories: labeling.first?.categories ?? [] });

const inputLengthsOf = (resolved, shape) => ({
  places: shape.cells * resolved.params.dimensions,
  codes: shape.cells,
  within: shape.labelings.within === null ? 0 : shape.cells,
});

export const ARRANGE_SECTIONS_KERNEL = Object.freeze({
  programs: Object.freeze([SECTION_GRID]),

  /**
   * @param {{section_key: string, within_key: string|null}} params - The method's options
   * @param {{cells: number, embeddings: {embedding: {key: string, dims: number}}, labelings: {sections: {categories: number|null, first?: {categories: string[], codes: number[]}}|null, within: {categories: number|null, first?: {categories: string[], codes: number[]}}|null}}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { key, dims } = shape.embeddings.embedding;
    const resolved = {
      params: { basis: key, section_key: params.section_key, section_order: orderTaken(shape.labelings.sections), within_key: params.within_key, ...(shape.labelings.within === null ? {} : { within_order: orderTaken(shape.labelings.within) }), dimensions: dims, gap: GAP },
      seed: null,
      columns: {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(SECTION_GRID, programParams(resolved, shape), inputLengthsOf(resolved, shape));
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: {sections: {categories: number|null, first?: {categories: string[], codes: number[]}}|null, within: {categories: number|null, first?: {categories: string[], codes: number[]}}|null}}} shape
   */
  chain(resolved, shape) {
    return {
      steps: [{ program: SECTION_GRID, params: programParams(resolved, shape), inputLengths: inputLengthsOf(resolved, shape), links: {} }],
      takes: {
        embedding: { step: 0, parts: { values: 'places' }, optional: {} },
        sections: { step: 0, parts: { codes: 'codes' }, optional: {} },
        // With no field to count them within, the fill hands over no cell.
        within: { step: 0, parts: { codes: 'within' }, optional: {} },
      },
      gives: { embedding: { step: 0, parts: { values: 'laid' } } },
      reads: { section: { step: 0, output: 'section' }, shift: { step: 0, output: 'shift' } },
    };
  },

  /**
   * The columns of the embedding, before it is made: what a later step of
   * the same run reads it with.
   *
   * @param {{params: {dimensions: number}}} resolved
   * @returns {{embedding: number}}
   */
  widths(resolved) {
    return { embedding: resolved.params.dimensions };
  },

  /**
   * The cells side by side, and the record: which embedding they were of,
   * which fields name the sections, and one a section laid, in the order of
   * the grid, its categories and how far it was moved (`shift`: what is
   * added to a coordinate of the embedding, so an image of the section
   * follows its cells).
   *
   * @param {{resolved: {params: Object}, shape: {cells: number, labelings: {sections: {categories: number|null, first?: {categories: string[], codes: number[]}}|null, within: {categories: number|null, first?: {categories: string[], codes: number[]}}|null}}, arrays: Record<string, Record<string, any>>,
   *   read: Record<string, Float64Array>, filled: Record<string, Record<string, any>>, summaries: Array<Record<string, number>>}} made
   */
  elements({ resolved, shape, arrays, read, filled, summaries }) {
    const { basis, section_key, within_key, dimensions } = resolved.params;
    const [{ sections: count, columns }] = summaries;
    const names = filled.sections.codes.categories.map(String);
    const codes = Array.from(read.section.subarray(0, count));
    const { codes: held } = categoriesOf(shape);
    const within = within_key === null ? {} : { within: codes.map(code => String(filled.within.codes.categories[Math.floor(code / held)])) };
    return {
      embedding: { array: { values: arrays.embedding.values, shape: [shape.cells, dimensions] } },
      record: {
        value: {
          basis,
          section_key,
          within_key,
          sections: codes.map(code => names[code % held]),
          ...within,
          shift: { $array: Float64Array.from(read.shift.subarray(0, count * 2)), shape: [count, 2] },
          columns,
        },
      },
    };
  },

  /**
   * @param {{shape: {cells: number}, summaries: Array<Record<string, number>>}} made
   */
  summary({ shape, summaries }) {
    const [{ cells, sections, columns, rows }] = summaries;
    return { cells, without: shape.cells - cells, sections, grid_columns: columns, grid_rows: rows };
  },

  examples: Object.freeze([
    {
      name: 'sections named once each, in two dimensions',
      params: { section_key: 'section' },
      run: rng => exampleRun(rng, { n: 600, dims: 2, codes: 7, withins: 1 }),
    },
    {
      name: 'some sections first, the others in the order they are stored',
      params: { section_key: 'section' },
      run: rng => exampleRun(rng, { n: 600, dims: 2, codes: 7, withins: 1, first: [4, 1] }),
    },
    {
      name: 'slices counted within each donor, in three dimensions',
      params: { section_key: 'slice', within_key: 'donor' },
      run: rng => exampleRun(rng, { n: 500, dims: 3, codes: 3, withins: 4, first: [2], firstWithin: [3, 0] }),
    },
  ]),
});

/** An example run: cells of sections that lie on top of each other (`exampleSections`). */
function exampleRun(rng, { n, dims, codes, withins, first = [], firstWithin = [] }) {
  const example = exampleSections(rng, { n, dims, codes, withins });
  const named = (letter, count) => Array.from({ length: count }, (_, at) => `${letter}${at + 1}`);
  const counted = withins > 1;
  const order = (letter, count, taken) => ({ categories: taken.map(code => named(letter, count)[code]), codes: taken });
  const labelings = {
    sections: { key: counted ? 'slice' : 'section', categories: codes, first: order('s', codes, first) },
    within: counted ? { key: 'donor', categories: withins, first: order('d', withins, firstWithin) } : null,
  };
  return {
    shape: { cells: n, embeddings: { embedding: { key: 'spatial', dims } }, labelings },
    inputs: {
      embedding: { key: 'spatial', parts: { values: example.places } },
      sections: { key: labelings.sections.key, parts: { codes: example.codes }, answers: { codes: { categories: named('s', codes) } } },
      within: counted
        ? { key: 'donor', parts: { codes: example.within }, answers: { codes: { categories: named('d', withins) } } }
        : { key: null, parts: { codes: new Int32Array(0) } },
    },
  };
}
