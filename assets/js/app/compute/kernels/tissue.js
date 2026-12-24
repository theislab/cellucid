/**
 * @fileoverview The steps every method over a tissue begins with, said
 * once: the sections its cells are in, laid side by side
 * (`numerics/programs/section-grid.js`), and the inputs of a program that
 * searches them (`numerics/programs/section-tree.js` `sectionTreeInputs`).
 *
 * A method of a tissue reads `places` (an embedding whose option's
 * Automatic is a tissue), `sections` and `within` (labelings:
 * `../methods/tissue.js`), and its recipe records the fields as
 * `section_key` (false: one section) and `within_key`.
 *
 * It holds numbers of the kernels that import it, so a change here makes
 * their kept results again (`./neighbors.js`).
 *
 * @module app/compute/kernels/tissue
 */

import { SECTION_GRID, exampleSections } from '../../../numerics/programs/section-grid.js';
import { KernelRefusal } from '../../../numerics/refusal.js';

/** How far apart two sections are laid, in the longer side of the largest: any gap keeps their boxes apart. */
const GAP = 0.05;

/** @typedef {{key: string, categories: number|null}|null} Labeling */

/**
 * The fields that name the sections, as a recipe records them.
 *
 * @param {{labelings: {sections: Labeling, within: Labeling}}} shape
 * @returns {{section_key: string|false, within_key: string|null}}
 */
export const sectionParams = ({ labelings: { sections, within } }) => ({ section_key: sections?.key ?? false, within_key: within?.key ?? null });

/**
 * How many categories the field of the sections and the one they are counted
 * within hold (1: none), and how many codes of each a step reads. A field
 * not read yet is taken to hold as many as the square root of its cells, for
 * the price alone: a run reads the field before it lays its buffers out.
 * Refuses (`needs-section`) a field the sections are counted within where
 * none names them.
 *
 * @param {{cells: number, labelings: {sections: Labeling, within: Labeling}}} shape
 */
export function sectionCodes({ cells, labelings: { sections, within } }) {
  if (sections === null && within !== null) throw new KernelRefusal('needs-section', { within: within.key });
  const most = labeling => (labeling === null ? 1 : Math.max(1, labeling.categories ?? Math.round(Math.sqrt(cells))));
  return {
    params: { codes: most(sections), withins: most(within) },
    lengths: { codes: sections === null ? 0 : cells, within: within === null ? 0 : cells },
  };
}

/** The steps that lay a tissue's sections side by side: one, or none of one section. */
function gridSteps(shape, dims) {
  if (shape.labelings.sections === null) return [];
  const { params, lengths } = sectionCodes(shape);
  return [{ program: SECTION_GRID, params: { dims, ...params, gap: GAP }, inputLengths: { places: shape.cells * dims, ...lengths }, links: {} }];
}

/**
 * A chain that begins with a tissue's sections: `steps` lays them out, and
 * `searching` is what each later step that searches them is given: its
 * params, its inputs and links. `takes(steps)` says, of those later steps by
 * their place in the chain, which engine inputs the method's own fill.
 *
 * @param {{cells: number, labelings: {sections: Labeling, within: Labeling}}} shape
 * @param {number} dims - The coordinates of a cell
 */
export function tissueSteps(shape, dims) {
  const steps = gridSteps(shape, dims);
  const { params, lengths } = sectionCodes(shape);
  const laid = steps.length > 0;
  return {
    steps,
    searching: {
      params: { dim: dims, ...params },
      inputLengths: { places: shape.cells * dims, ...lengths, ...(laid ? {} : { laid: 0 }) },
      links: laid ? { laid: { step: 0, output: 'laid' } } : {},
    },
    takes: searches => {
      const each = parts => [...steps.keys(), ...searches].map(step => ({ step, parts, optional: {} }));
      return { places: each({ values: 'places' }), sections: each({ codes: 'codes' }), within: each({ codes: 'within' }) };
    },
  };
}

/**
 * An example run over a tissue: cells of sections that lie on top of each
 * other (`exampleSections`), of `sections` names within `donors`.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, dims?: number, sections: number, donors?: number, micrometers?: number|null, spot?: number|null}} of - `sections`
 *   0: one section, with no field
 */
export function exampleTissueRun(rng, { n, dims = 2, sections, donors = 1, micrometers = null, spot = null }) {
  const example = exampleSections(rng, { n, dims, codes: Math.max(1, sections), withins: donors });
  const named = (letter, count) => Array.from({ length: count }, (_, at) => `${letter}${at + 1}`);
  const field = (key, letter, count, codes) => ({
    labeling: { key, categories: count },
    input: { key, parts: { codes }, answers: { codes: { categories: named(letter, count) } } },
  });
  const none = { labeling: null, input: { key: null, parts: { codes: new Int32Array(0) } } };
  const section = sections > 0 ? field('section', 's', sections, example.codes) : none;
  const within = donors > 1 ? field('donor', 'd', donors, example.within) : none;
  return {
    shape: { cells: n, embeddings: { places: { key: 'spatial', dims, micrometers, spot } }, labelings: { sections: section.labeling, within: within.labeling } },
    inputs: { places: { key: 'spatial', parts: { values: example.places } }, sections: section.input, within: within.input },
  };
}

/**
 * An example run over a tissue (`exampleTissueRun`) whose cells are of
 * `types` types, most as those beside them, a cell in seventeen of none;
 * `unused` more categories hold no cell.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, sections: number, types: number, unused?: number, donors?: number, micrometers?: number|null, spot?: number|null}} of
 */
export function exampleTypedRun(rng, { types, unused = 0, ...of }) {
  const { shape, inputs } = exampleTissueRun(rng, of);
  const places = inputs.places.parts.values;
  const codes = Int32Array.from({ length: of.n }, (_, cell) => {
    if (cell % 17 === 4) return -1;
    const x = places[cell * 2];
    return rng.unit() < 0.3 || !Number.isFinite(x) ? rng.below(types) : Math.abs(Math.floor(x / 300)) % types;
  });
  const categories = Array.from({ length: types + unused }, (_, type) => `t${type + 1}`);
  return {
    shape: { ...shape, labelings: { ...shape.labelings, groupby: { key: 'cell_type', categories: categories.length } } },
    inputs: { ...inputs, groupby: { key: 'cell_type', parts: { codes }, answers: { codes: { categories } } } },
  };
}
