/**
 * @fileoverview The method `tissue-neighbors`: which cells lie beside which
 * in a tissue, as squidpy's `gr.spatial_neighbors_knn`, `_radius` and
 * `_grid`. Its words; its numbers are `../kernels/tissue-neighbors.js`.
 *
 * @module app/compute/methods/tissue-neighbors
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { SPOTS_NOTE, SQUIDPY_CITE, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_REFUSALS, TISSUE_REFUSAL_LINES, lengthWords, placesWords, sectionCode, sectionsWords, withoutPlaceNote } from './tissue.js';

/** squidpy's usual name of the graph (`key_added`), and its neighbors of a cell. */
const USUAL_NAME = 'spatial';
const USUAL_NEIGHBORS = 6;
/** A distance within which a cell of a tissue has a handful of neighbors. */
const USUAL_RADIUS = 30;

/** The squidpy function of each rule; the rule left to Automatic is said as the nearest cells before a run took one. */
const FUNCTIONS = Object.freeze({
  auto: 'gr.spatial_neighbors_knn', nearest: 'gr.spatial_neighbors_knn', radius: 'gr.spatial_neighbors_radius', grid: 'gr.spatial_neighbors_grid',
});

/** The rule in words: "the 6 nearest cells", "cells within 30 µm", "2 rings of the grid". */
function ruleWords({ rule, n_neighs = USUAL_NEIGHBORS, radius = USUAL_RADIUS, micrometers, n_rings = 1 }) {
  // Asked and not run yet, whether the scale is known is not: a bare number then.
  if (rule === 'radius') return `cells within ${formatSignificant(radius)}${micrometers === undefined ? '' : micrometers === null ? ' units' : ' µm'}`;
  if (rule === 'grid') return `${formatCountOf(n_rings, 'ring')} of the grid`;
  return `the ${formatCountOf(n_neighs, 'nearest cell')}`;
}

/** How far the nearest cells are, where a run's outcome says it: the median, as one clause. */
function distanceWords(outcome) {
  const [units, micrometers] = [outcome?.distance, outcome?.distance_um];
  return typeof units === 'number' || typeof micrometers === 'number' ? [`median distance ${lengthWords(units, micrometers)}`] : [];
}

export const TISSUE_NEIGHBORS_METHOD = defineMethod({
  id: 'tissue-neighbors',
  family: 'tissue',
  scanpy: null,
  reference: ({ rule = 'auto' }) => ({ package: 'squidpy', function: FUNCTIONS[rule] }),
  title: 'tissue neighbors',
  does: 'which cells lie beside which in a tissue, within each section, as a graph with distances',
  writes: 'obsp spatial_connectivities and spatial_distances, uns spatial_neighbors',
  tip: 'Joins each cell of a tissue to the cells beside it in its own section: its nearest cells, every cell within a distance, or the spots around a spot on a grid. The later methods of this row count over these neighbors and make them with the defaults when there are none; run it yourself to choose the rule. It says who lies beside whom, never who is like whom: clusters and UMAP read the neighbor graph of a latent space.',
  options: [
    ...TISSUE_OPTIONS.slice(0, 2),
    {
      key: 'rule', kind: 'select', label: 'Neighbors are', default: 'auto', scanpy: null,
      choices: [
        { value: 'auto', label: 'Automatic' },
        { value: 'nearest', label: 'The nearest cells' },
        { value: 'radius', label: 'Within a distance' },
        { value: 'grid', label: 'Spots of a grid' },
      ],
      means: 'auto: the grid where the file says how wide a spot is (Visium), else the nearest.',
      help: 'Which cells count as beside a cell. The nearest cells gives every cell as many neighbors, however dense the tissue; Within a distance gives each as many as lie that near, so a sparse part has few. Spots of a grid is for spots in rows (Visium): the ring of spots around each. Left to Automatic, the grid where the file says how wide its spots are, else the nearest cells.',
    },
    {
      key: 'n_neighs', kind: 'number', integer: true, min: 1, label: 'How many', default: USUAL_NEIGHBORS, scanpy: 'n_neighs',
      means: 'The cell itself not counted; of a grid, the spots around one.',
      help: 'How many nearest cells, the cell itself not counted; on a grid, the spots around one: 6 where the rows are offset (Visium), 4 on a square grid.',
      when: params => params.rule !== 'radius',
    },
    {
      key: 'radius', kind: 'number', above: 0, label: 'Distance', default: USUAL_RADIUS, scanpy: 'radius',
      means: 'In micrometers where the tissue\'s scale is known, else in the coordinates\' units.',
      help: 'How near a neighbor is at most: in micrometers where the scale of the tissue is known (from the file, or as set in the data mapping), else in the units of the coordinates.',
      when: params => params.rule === 'radius',
    },
    {
      key: 'n_rings', kind: 'number', integer: true, min: 1, label: 'Rings', default: 1, advanced: true, scanpy: 'n_rings',
      help: 'Of spots on a grid, how many rings around each count: 1, the spots that touch it; 2, those and the ones around them.',
      when: params => params.rule === 'grid',
    },
    TISSUE_OPTIONS[2],
  ],
  inputs: [...TISSUE_INPUTS],
  outputs: [
    { role: 'connectivities', structure: 'obsp.adjacency', final: false },
    { role: 'distances', structure: 'obsp.distances', final: false },
    { role: 'neighbors', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({ connectivities: `${base}_connectivities`, distances: `${base}_distances`, neighbors: `${base}_neighbors` }),
  },
  refusals: {
    ...TISSUE_REFUSALS,
    'no-tissue-neighbor': ({ cells, sections }) => `None of the ${formatCountOf(cells, 'cell')} with a place, in ${formatCountOf(sections, 'section')}, has another beside it: each is alone in its section, or lies at one point with the others. Choose another section field (Section), more cells (Cells) or other coordinates (Coordinates).`,
    'none-within-distance': ({ cells, sections }) => `No two of the ${formatCountOf(cells, 'cell')} with a place, in ${formatCountOf(sections, 'section')}, lie within this distance of each other in one section: choose a longer one (Distance), or The nearest cells (Neighbors are), which says how far apart they lie.`,
  },
  refusalLines: {
    ...TISSUE_REFUSAL_LINES,
    'no-tissue-neighbor': () => 'No cell has a neighbor',
    'none-within-distance': () => 'No two cells this near',
  },
  recorded: { dimensions: 'Dimensions', micrometers: 'Micrometers of one unit' },
  summary: [
    { key: 'cells', label: 'Cells placed', type: 'integer' },
    { key: 'without', label: 'Cells with no place', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'edges', label: 'Edges', type: 'integer' },
    { key: 'neighbors_median', label: 'Neighbors of a cell, median', type: 'number', cellValue: true },
    { key: 'alone', label: 'Cells with no neighbor', type: 'integer' },
    { key: 'distance', label: 'Distance to a neighbor, median, in units', type: 'number', cellValue: true, when: params => params.rule !== 'radius' && typeof params.micrometers !== 'number' },
    { key: 'distance_um', label: 'Distance to a neighbor, median', type: 'number', unit: 'µm', cellValue: true, when: params => params.rule !== 'radius' && typeof params.micrometers === 'number' },
    { key: 'spots', label: 'Spots of several cells', type: 'boolean' },
  ],
  notes: summary => [
    withoutPlaceNote(summary.without),
    summary.alone > 0 ? `${formatCountOf(summary.alone, 'cell')} ${countNoun(summary.alone, 'has', 'have')} no neighbor: nothing in ${countNoun(summary.alone, 'its', 'their')} section lies near enough.` : null,
    summary.spots ? SPOTS_NOTE : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [],
  describe: params => `Tissue graph: ${ruleWords(params).replace(/^the |^cells within | nearest cells?$| of the grid$/g, '')}`,
  // How many neighbors a cell has is asked of the nearest cells and of one ring, and found of the other rules.
  answer: (params, outcome) => (typeof outcome.neighbors_median !== 'number' ? null : [
    ...(params.rule !== 'radius' && !(params.rule === 'grid' && params.n_rings > 1) ? [] : [formatCountOf(outcome.neighbors_median, 'neighbor')]),
    ...distanceWords(outcome),
  ].join(' · ') || null),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = [
      ...(typeof outcome?.edges === 'number' ? [formatCountOf(outcome.edges, 'edge')] : []),
      ...distanceWords(outcome),
    ];
    return `Joined each cell to ${ruleWords(params)}${sectionsWords(params, quote)}${placesWords(params, quote)}${cellsWords(params.cells, quote)}${made.length === 0 ? '' : `: ${made.join(', ')}`}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const sections = sectionCode(params, read, data);
    const rule = params.rule ?? 'auto';
    const micrometers = params.micrometers ?? null;
    const args = [data, `spatial_key=${pythonLiteral(sections.places)}`, ...sections.args];
    if (rule === 'radius') args.push(`radius=${micrometers === null ? params.radius : params.radius / micrometers}`);
    else args.push(`n_neighs=${params.n_neighs}`);
    if (rule === 'grid') args.push(`n_rings=${params.n_rings}`);
    if (params.key_added !== null) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    return [...before, ...sections.before, `sq.${FUNCTIONS[rule]}(${args.join(', ')})`].join('\n');
  },
  cite: [SQUIDPY_CITE],
  differsFromReference: [
    'Of two cells equally far, the one earlier in the file is the neighbor; squidpy\'s choice between them depends on its search.',
    'A cell with no section, or with a coordinate that is not finite, has no neighbors and is counted; squidpy refuses such coordinates.',
    'A section with fewer cells than neighbors asked for joins each cell to all the others, where squidpy stops with an error.',
    'The distances are stored as float32.',
    'The neighbors squidpy finds by triangulation (Delaunay) are not offered.',
  ],
});
