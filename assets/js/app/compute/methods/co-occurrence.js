/**
 * @fileoverview The method `co-occurrence`: how often cells of each two
 * types lie within a distance of each other in a tissue, over how often
 * chance gives it, at growing distances, as squidpy's `gr.co_occurrence`.
 * Its words; its numbers are `../kernels/co-occurrence.js`.
 *
 * @module app/compute/methods/co-occurrence
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { SPACINGS } from '../../../numerics/facts/pair-rings.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { SPOTS_NOTE, SQUIDPY_CITE, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_REFUSALS, TISSUE_REFUSAL_LINES, TISSUE_TYPES_OPTION, lengthWords, placesWords, sectionCode, sectionsWords } from './tissue.js';

/** The distances asked when no other number is. */
const USUAL_STEPS = 20;

/** The share of all pairs of a section past which a distance is that of the section, not of a neighborhood. */
const SHARE_WIDE = 0.5;

/** The key squidpy's lines put each cell's nearest under. */
const LINES_GRAPH = 'nearest';

export const CO_OCCURRENCE_METHOD = defineMethod({
  id: 'co-occurrence',
  family: 'tissue',
  scanpy: null,
  reference: () => ({ package: 'squidpy', function: 'gr.co_occurrence' }),
  title: 'co-occurrence',
  does: 'how near each other cells of every two types lie in a tissue, more or less than chance, at growing distances',
  writes: 'uns <groupby>_co_occurrence',
  tip: 'Counts the pairs of cells of two types that lie within a distance of each other, in the same section, and compares them with chance, at growing distances. Neighborhood enrichment asks who touches whom; this asks how far it reaches: a curve that falls to 1 within a few cells is a contact, one that stays above is a layer or a region both are in.',
  options: [
    ...TISSUE_OPTIONS.slice(0, 2),
    TISSUE_TYPES_OPTION,
    {
      key: 'radius', kind: 'number', above: 0, nullable: true, label: 'Up to', default: null, scanpy: null,
      defaultText: 'From the cells',
      means: `The greatest distance, in micrometers where the tissue's scale is known, else in the coordinates' units (null: ${SPACINGS} times the distance from a cell to its nearest).`,
      help: `The greatest distance the curves go to: in micrometers where the scale of the tissue is known, else in the units of the coordinates. Left empty, ${SPACINGS} times the distance from a cell to its nearest, the median cell's: about 200 µm where cells lie side by side. The time grows with its square.`,
    },
    {
      key: 'n_steps', kind: 'number', integer: true, min: 1, label: 'Steps', default: USUAL_STEPS, advanced: true, scanpy: null,
      help: 'At how many distances the pairs are counted, evenly up to the greatest. More draw a finer curve, of fewer pairs each.',
    },
    TISSUE_OPTIONS[2],
  ],
  inputs: [...TISSUE_INPUTS, { role: 'groupby', kind: 'labeling', option: 'groupby', none: null }],
  outputs: [{ role: 'pairs', structure: 'uns.pairs', final: true, by: 'groupby' }],
  name: { form: 'set', keys: { pairs: { from: params => `${params.groupby}_co_occurrence` } } },
  refusals: {
    ...TISSUE_REFUSALS,
    'no-cell-placed': facts => (facts.typed === 0
      ? `None of the cells here (${formatCountOf(facts.cells, 'cell')}) has a cell type: choose another field (Cell types), or other cells (Cells).`
      : TISSUE_REFUSALS['no-cell-placed'](facts)),
    'one-type': ({ cells }) => `${cells === 1 ? 'The 1 cell' : `All ${formatCountOf(cells, 'cell')}`} with a type and a place ${countNoun(cells, 'is', 'are')} of one type, and there is no other to lie near: choose another field (Cell types), or more cells (Cells).`,
    'no-neighbor': ({ cells }) => `Each of the ${formatCountOf(cells, 'cell')} with a type and a place is alone in its section. Choose another section field (Section), or more cells (Cells).`,
    'at-one-point': ({ cells }) => `Most of the ${formatCountOf(cells, 'cell')} with a type and a place have another at their very place, so no distance follows from how near they lie: say one (Up to), or choose other coordinates (Coordinates).`,
    'none-within-distance': ({ cells }) => `No two of the ${formatCountOf(cells, 'cell')} with a type and a place lie within this distance of each other in one section: choose a longer distance (Up to), or leave it empty for one that follows from the cells.`,
  },
  refusalLines: {
    ...TISSUE_REFUSAL_LINES,
    'no-cell-placed': facts => (facts.typed === 0 ? 'No cell has a type' : TISSUE_REFUSAL_LINES['no-cell-placed']()),
    'one-type': () => 'Only one cell type',
    'no-neighbor': () => 'No section has two cells',
    'at-one-point': () => 'Most cells lie at one point',
    'none-within-distance': () => 'No two cells this near',
  },
  recorded: { dimensions: 'Dimensions', micrometers: 'Micrometers of one unit' },
  summary: [
    { key: 'cells', label: 'Cells with a type and a place', type: 'integer' },
    { key: 'types', label: 'Cell types', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'within', label: 'Greatest distance, in units', type: 'number', when: params => typeof params.micrometers !== 'number' },
    { key: 'within_um', label: 'Greatest distance', type: 'number', unit: 'µm', when: params => typeof params.micrometers === 'number' },
    { key: 'pairs', label: 'Pairs of cells within it', type: 'integer' },
    { key: 'share', label: 'Their share of all pairs of a section', type: 'number' },
    { key: 'without', label: 'Cells with no type or no place', type: 'integer' },
    { key: 'spots', label: 'Spots of several cells', type: 'boolean' },
  ],
  notes: summary => [
    summary.share >= SHARE_WIDE ? 'Half of all pairs of a section, or more, lie within the greatest distance: the curves end near 1 for that. Choose a shorter one (Up to) to see what lies beside what.' : null,
    summary.without > 0 ? `${formatCountOf(summary.without, 'cell')} ${countNoun(summary.without, 'has no type or no place and is', 'have no type or no place and are')} not counted.` : null,
    summary.spots ? SPOTS_NOTE : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'type-curves', title: 'How near each other', plot: 'lineplot', reads: { elements: ['pairs'] } }],
  describe: (params, _outcome, quote = PLAIN_QUOTE) => (typeof params.groupby === 'string' ? `Co-occurrence: ${quote.bare(params.groupby)}` : 'Co-occurrence by distance'),
  answer: (_params, outcome) => (typeof outcome.pairs !== 'number' ? null : [
    `up to ${lengthWords(outcome.within, outcome.within_um)}`, formatCountOf(outcome.types, 'type'),
  ].join(' · ')),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = typeof params.groupby === 'string' ? `the categories of ${quote.bare(params.groupby)}` : 'the cell types';
    const made = typeof outcome?.pairs === 'number' ? `: ${formatCount(outcome.pairs)} pairs of cells up to ${lengthWords(outcome.within, outcome.within_um)} apart` : '';
    return `Compared how near each other ${of} lie${placesWords(params, quote)} with chance, at ${formatCountOf(params.n_steps ?? USUAL_STEPS, 'distance')}${sectionsWords(params, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const sections = sectionCode(params, read, data);
    const types = pythonLiteral(read.groupby?.key ?? params.groupby ?? 'cell_type');
    const places = pythonLiteral(sections.places);
    const unit = params.micrometers === null || params.micrometers === undefined ? '' : ` / ${params.micrometers}`;
    const steps = params.n_steps ?? USUAL_STEPS;
    const own = params.radius === null || params.radius === undefined;
    const lines = [
      ...before, ...sections.before,
      ...(own ? [
        `sq.gr.spatial_neighbors_knn(${[data, `spatial_key=${places}`, ...sections.args, 'n_neighs=1', `key_added=${pythonLiteral(LINES_GRAPH)}`].join(', ')})`,
        `spacings = ${SPACINGS} * np.median(${data}.obsp[${pythonLiteral(`${LINES_GRAPH}_distances`)}].data)${unit === '' ? '' : ` * ${params.micrometers}`}`,
        `farthest = float(f"{spacings:.2g}")${unit}`,
      ] : [`farthest = ${params.radius}${unit}`]),
      `interval = np.linspace(0, farthest, ${steps + 1})`,
    ];
    if (sections.column === null) return [...lines, `sq.gr.co_occurrence(${data}, cluster_key=${types}, spatial_key=${places}, interval=interval)`].join('\n');
    // squidpy counts the cells of one section, or of all as one: the pairs of each are counted here, and added.
    return [
      'import scipy.spatial',
      ...lines,
      `names, seen, chance = ${data}.obs[${types}].cat.categories, 0, 0`,
      `for one in ${data}.obs.groupby(${pythonLiteral(sections.column)}, observed=True).indices.values():`,
      `    kind, place = ${data}.obs[${types}].iloc[one], ${data}.obsm[${places}][one]`,
      '    trees = [scipy.spatial.cKDTree(place[kind == name]) for name in names]',
      '    pairs = np.array([[a.count_neighbors(b, interval[1:]) if a.n and b.n else 0 * interval[1:] for b in trees] for a in trees], float)',
      '    pairs[np.diag_indices(len(names))] -= np.array([[tree.n] for tree in trees])',
      '    starts = pairs.sum(axis=1)',
      '    seen, chance = seen + pairs, chance + starts[:, None] * starts[None] / np.maximum(starts.sum(axis=0), 1)',
      `${data}.uns[${types} + "_co_occurrence"] = {"occ": seen / chance, "interval": interval}`,
    ].join('\n');
  },
  cite: [SQUIDPY_CITE],
  differsFromReference: [
    'Pairs are counted within each section, and the ratio is of the pairs of every section over those chance gives in each: with one section, squidpy\'s own. squidpy takes no sections, and counts cells of two that lie on top of each other as near.',
    'Where chance gives no pair at a distance, there is no ratio; squidpy writes 0.',
    'The record holds the pairs seen, those of chance and the cells of each type besides squidpy\'s occ and interval.',
    'Distances are compared in double precision; squidpy\'s single precision can put a pair that lies at the very distance of a step on its other side.',
    'A cell with no type, no section or a coordinate that is not finite is left out; squidpy refuses the first.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
