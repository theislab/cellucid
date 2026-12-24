/**
 * @fileoverview The numbers of the method `neighborhood-enrichment`: the
 * edges of a graph of a tissue between every two cell types, against what
 * the same types dealt out again within each section would give
 * (`numerics/programs/edge-types.js`), in how many of the sections a pair
 * lies together more than chance (`edge-groups.js`), and what the result
 * holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:neighborhood-enrichment`): a change here makes every kept result
 * of the method again. Its words are in
 * `../methods/neighborhood-enrichment.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The record is squidpy's (`zscore` and `count`, types by types in the
 * order of the field's categories, the row the type an edge starts from),
 * with the mean and the spread the shuffles have, the ratio the heatmap
 * shows, the sections that can tell a pair (chance gives it 5 edges or more
 * there) and those of them in which it lies together more than chance, and
 * the cells of each type beside them. A labeling a step of the
 * same run makes has as many categories as `kernels/paga.js` estimates,
 * for the price alone.
 *
 * @module app/compute/kernels/neighborhood-enrichment
 */

import { shapeOf } from '../../../numerics/program.js';
import { EDGE_GROUPS } from '../../../numerics/programs/edge-groups.js';
import { EDGE_TYPES, exampleEdges } from '../../../numerics/programs/edge-types.js';
import { sectionCodes, sectionParams } from './tissue.js';
import { EXPECTED_LEAST } from './facts/neighborhood-enrichment.js';

/** The types a run counts between: the field's categories. */
const typesOf = ({ cells, labelings: { groupby } }) => groupby.categories ?? Math.max(1, Math.round(Math.sqrt(cells)));

/** The steps of the chain, in order: every section together, then each by itself. */
const TOGETHER = 0;
const APART = 1;

/** What both steps read: the programs' params and the lengths of their inputs. */
function counting(shape, entries) {
  const { params, lengths } = sectionCodes(shape);
  const sectioned = shape.labelings.sections !== null;
  return {
    params: { types: typesOf(shape), codes: sectioned ? params.codes : 0, withins: sectioned ? params.withins : 1 },
    inputLengths: { labels: shape.cells, ...lengths, indptr: shape.cells + 1, indices: entries },
  };
}

export const NEIGHBORHOOD_ENRICHMENT_KERNEL = Object.freeze({
  programs: Object.freeze([EDGE_TYPES, EDGE_GROUPS]),

  /**
   * @param {Object} params - The method's options
   * @param {{cells: number, entriesMost?: number|null, labelings: {groupby: {key: string, categories: number|null},
   *   sections: import('./tissue.js').Labeling, within: import('./tissue.js').Labeling}}} shape - `labelings`: the cell
   *   types, the sections and what they are counted within
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const step = counting(shape, 0);
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(EDGE_TYPES, step.params, step.inputLengths);
    return { params: { groupby: shape.labelings.groupby.key, ...sectionParams(shape) }, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null, labelings: Object}} shape - `entriesMost`: the most entries the
   *   graph holds, where it is handed over (a graph an earlier step of the run makes says its own)
   */
  chain(resolved, shape) {
    const take = parts => [TOGETHER, APART].map(step => ({ step, parts, optional: {} }));
    const step = counting(shape, shape.entriesMost ?? null);
    return {
      steps: [
        { program: EDGE_TYPES, ...step, links: {} },
        { program: EDGE_GROUPS, params: { ...step.params, groups: 0, least: EXPECTED_LEAST }, inputLengths: { ...step.inputLengths, groupOf: 0 }, links: {} },
      ],
      given: [{ step: APART, input: 'groupOf', values: new Int32Array(0) }],
      takes: {
        groupby: take({ codes: 'labels' }),
        sections: take({ codes: 'codes' }),
        within: take({ codes: 'within' }),
        graph: take({ indptr: 'indptr', indices: 'indices' }),
      },
      gives: { enrichment: { step: TOGETHER, parts: { zscore: 'zscore', count: 'count', log2: 'log2', mean: 'mean', sd: 'sd', cells: 'cells' } } },
      reads: { sections: { step: APART, output: 'told' }, sections_above: { step: APART, output: 'above' } },
    };
  },

  /**
   * @param {{shape: Object, arrays: Record<string, Record<string, any>>, read: Record<string, any>}} made
   */
  elements({ arrays: { enrichment: { cells, ...between } }, read }) {
    const types = cells.length;
    return {
      enrichment: {
        value: {
          ...Object.fromEntries(Object.entries({ ...between, sections: read.sections.slice(), sections_above: read.sections_above.slice() })
            .map(([member, values]) => [member, { $array: values, shape: [types, types] }])),
          cells: { $array: cells, shape: [types] },
        },
      },
    };
  },

  /**
   * @param {{summaries: Array<Record<string, number>>}} made
   */
  summary({ summaries }) {
    const { labeled, edges, across, sections, present } = summaries.at(-2);
    return { cells: labeled, types: present, edges, sections, across };
  },

  examples: Object.freeze([
    {
      name: 'six cell types in sections counted within donors, an edge between sections, cells of no type and of no section',
      params: {},
      run: rng => {
        const { labels, codes, within, indptr, indices } = exampleEdges(rng, { n: 900, types: 6, codes: 3, withins: 2, degree: 6 });
        const field = (key, letter, count, values) => ({ key, parts: { codes: values }, answers: { codes: { categories: Array.from({ length: count }, (_, at) => `${letter}${at + 1}`) } } });
        return {
          shape: {
            cells: 900, entriesMost: indices.length,
            labelings: { groupby: { key: 'cell_type', categories: 6 }, sections: { key: 'section', categories: 3 }, within: { key: 'donor', categories: 2 } },
          },
          inputs: {
            groupby: field('cell_type', 't', 6, labels), sections: field('section', 's', 3, codes), within: field('donor', 'd', 2, within),
            graph: { key: 'spatial_connectivities', parts: { indptr, indices, data: new Float32Array(indices.length).fill(1) } },
          },
        };
      },
    },
    {
      name: 'one section with no field, a type with no cell',
      params: { section_key: false },
      run: rng => {
        const { labels, indptr, indices } = exampleEdges(rng, { n: 300, types: 4, codes: 0, withins: 1, degree: 6 });
        const none = () => ({ key: null, parts: { codes: new Int32Array(0) } });
        return {
          shape: { cells: 300, entriesMost: indices.length, labelings: { groupby: { key: 'cell_type', categories: 5 }, sections: null, within: null } },
          inputs: {
            groupby: { key: 'cell_type', parts: { codes: labels }, answers: { codes: { categories: ['a', 'b', 'c', 'd', 'none'] } } },
            sections: none(), within: none(),
            graph: { key: 'spatial_connectivities', parts: { indptr, indices, data: new Float32Array(indices.length).fill(1) } },
          },
        };
      },
    },
  ]),
});
