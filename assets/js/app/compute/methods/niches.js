/**
 * @fileoverview The method `niches`: the cells of a tissue grouped by what
 * lives around them, the cellular neighborhoods of Schürch et al. (2020).
 * Its words; its numbers are `../kernels/niches.js`.
 *
 * @module app/compute/methods/niches
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { SEED_OPTION } from './shared.js';
import { SPOTS_NOTE, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_REFUSALS, TISSUE_REFUSAL_LINES, TISSUE_TYPES_OPTION, lengthWords, placesWords, sectionCode, sectionsWords } from './tissue.js';

/** The name of the result when none is given, and the numbers of the paper: how many cells a neighborhood is, and how many kinds of them. */
const USUAL_NAME = 'niche';
const USUAL_NEIGHBORS = 30;
const USUAL_NICHES = 10;

/** The key squidpy's lines put their graph under. */
const LINES_GRAPH = 'niche';

export const NICHES_METHOD = defineMethod({
  id: 'niches',
  family: 'tissue',
  scanpy: null,
  reference: () => ({ package: 'sklearn', function: 'cluster.KMeans' }),
  title: 'niches',
  does: 'the cells of a tissue in groups by the cell types that live around them',
  writes: 'obs niche, obsm X_niche_shares, uns niche',
  tip: 'Takes the nearest cells of each cell in its own section, counts the cell types among them, and groups the cells whose surroundings are alike: a niche is a part of the tissue with one mixture of cell types, such as a layer, a follicle or the rim of a tumor. The niche is a field like any other: rename its groups, compare them between samples, or test genes between them.',
  options: [
    ...TISSUE_OPTIONS.slice(0, 2),
    TISSUE_TYPES_OPTION,
    {
      key: 'n_neighs', kind: 'number', integer: true, min: 2, label: 'Nearest cells', default: USUAL_NEIGHBORS, scanpy: 'n_neighs',
      means: 'The cell itself counted.',
      help: 'How many cells the surroundings of a cell are, itself counted. Fewer see small structures and more noise; more see broad regions. The result says how far they reach.',
    },
    {
      key: 'n_niches', kind: 'number', integer: true, min: 2, label: 'Niches', default: USUAL_NICHES, scanpy: 'n_clusters',
      help: 'How many groups to make. No rule finds the right number: start with 10, look at what each is made of, and ask for more where one holds two things, for fewer where two are alike.',
    },
    TISSUE_OPTIONS[2],
    {
      key: 'n_init', kind: 'number', integer: true, min: 1, label: 'Starts', default: 10, advanced: true, scanpy: 'n_init',
      help: 'How many times the grouping starts anew; the best is kept. With one start, another seed can draw quite other niches.',
    },
    SEED_OPTION,
  ],
  inputs: [...TISSUE_INPUTS, { role: 'groupby', kind: 'labeling', option: 'groupby', none: null }],
  outputs: [
    { role: 'labels', structure: 'obs.labels', final: true, groups: 'numbers' },
    { role: 'space', structure: 'obsm.space', final: false },
    { role: 'niches', structure: 'uns.record', final: true },
  ],
  name: { form: 'named', base: () => USUAL_NAME, keys: base => ({ labels: base, space: `X_${base}_shares`, niches: base }) },
  refusals: {
    ...TISSUE_REFUSALS,
    'no-cell-placed': facts => (facts.typed === 0
      ? `None of the cells here (${formatCountOf(facts.cells, 'cell')}) has a cell type: choose another field (Cell types), or other cells (Cells).`
      : TISSUE_REFUSALS['no-cell-placed'](facts)),
    'one-type': ({ cells }) => `${cells === 1 ? 'The 1 cell' : `All ${formatCountOf(cells, 'cell')}`} with a type and a place ${countNoun(cells, 'is', 'are')} of one type, so every cell has the same around it: choose another field (Cell types), or more cells (Cells).`,
  },
  refusalLines: {
    ...TISSUE_REFUSAL_LINES,
    'no-cell-placed': facts => (facts.typed === 0 ? 'No cell has a type' : TISSUE_REFUSAL_LINES['no-cell-placed']()),
    'one-type': () => 'Only one cell type',
  },
  recorded: { dimensions: 'Dimensions', micrometers: 'Micrometers of one unit' },
  summary: [
    { key: 'cells', label: 'Cells in a niche', type: 'integer' },
    { key: 'niches', label: 'Niches', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'reach', label: 'Reach of the nearest cells, median, in units', type: 'number', cellValue: true, when: params => typeof params.micrometers !== 'number' },
    { key: 'reach_um', label: 'Reach of the nearest cells, median', type: 'number', unit: 'µm', cellValue: true, when: params => typeof params.micrometers === 'number' },
    { key: 'explained', label: 'Share of the variation the niches explain', type: 'number' },
    { key: 'largest', label: 'Largest niche', type: 'integer', unit: 'cells' },
    { key: 'smallest', label: 'Smallest niche', type: 'integer', unit: 'cells' },
    { key: 'without', label: 'Cells with no type or no place', type: 'integer' },
    { key: 'fewer', label: 'Cells in a section of fewer cells', type: 'integer' },
    { key: 'settled', label: 'Settled', type: 'boolean' },
    { key: 'spots', label: 'Spots of several cells', type: 'boolean' },
  ],
  notes: (summary, params = {}) => [
    typeof params.n_niches === 'number' && summary.niches < params.n_niches ? `The cells here have only ${formatCountOf(summary.niches, 'different surrounding')}: there are no more niches than that.` : null,
    summary.without > 0 ? `${formatCountOf(summary.without, 'cell')} ${countNoun(summary.without, 'has no type or no place and is', 'have no type or no place and are')} in no niche.` : null,
    summary.fewer > 0 ? `${formatCountOf(summary.fewer, 'cell')} ${countNoun(summary.fewer, 'is', 'are')} in a section with fewer cells than Nearest cells: the whole section is around ${countNoun(summary.fewer, 'it', 'them')}.` : null,
    summary.settled ? null : 'The niches were still moving when the rounds ended.',
    summary.spots ? SPOTS_NOTE : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'niche-composition', title: 'What each niche is made of', plot: 'gene-heatmap', reads: { elements: ['niches', 'labels'] } }],
  describe: params => formatCountOf(params.n_niches ?? USUAL_NICHES, 'niche').replace(/^./, first => first.toUpperCase()),
  answer: (_params, outcome) => (typeof outcome.niches !== 'number' ? null : [
    formatCountOf(outcome.niches, 'niche'),
    ...(typeof outcome.reach === 'number' || typeof outcome.reach_um === 'number' ? [`${lengthWords(outcome.reach, outcome.reach_um)} around a cell`] : []),
  ].join(' · ')),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const by = typeof params.groupby === 'string' ? ` of ${quote.bare(params.groupby)}` : '';
    const made = typeof outcome?.niches === 'number' ? `: ${formatCountOf(outcome.niches, 'niche')} of ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Grouped the cells into niches by the categories${by} among their ${formatCountOf(params.n_neighs ?? USUAL_NEIGHBORS, 'nearest cell')}${placesWords(params, quote)}${sectionsWords(params, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const sections = sectionCode(params, read, data);
    const types = read.groupby?.key ?? params.groupby ?? 'cell_type';
    const name = params.key_added ?? USUAL_NAME;
    const graph = [data, `spatial_key=${pythonLiteral(sections.places)}`, ...sections.args, `n_neighs=${params.n_neighs - 1}`, `key_added=${pythonLiteral(LINES_GRAPH)}`];
    return [
      ...before, ...sections.before,
      `sq.gr.spatial_neighbors_knn(${graph.join(', ')})`,
      `types = pd.get_dummies(${data}.obs[${pythonLiteral(types)}]).to_numpy(float)`,
      `around = types + ${data}.obsp[${pythonLiteral(`${LINES_GRAPH}_connectivities`)}] @ types`,
      `${data}.obsm[${pythonLiteral(`X_${name}_shares`)}] = around / around.sum(axis=1, keepdims=True)`,
      `niches = sklearn.cluster.KMeans(n_clusters=${params.n_niches}, n_init=${params.n_init}, random_state=${params.random_state})`,
      `${data}.obs[${pythonLiteral(name)}] = pd.Categorical(niches.fit_predict(${data}.obsm[${pythonLiteral(`X_${name}_shares`)}]).astype(str))`,
    ].join('\n');
  },
  cite: [
    { text: 'Schürch, C. M. et al. Coordinated cellular neighborhoods orchestrate antitumoral immunity at the colorectal cancer invasive front. Cell 182, 1341-1359.e19 (2020).', doi: '10.1016/j.cell.2020.07.005' },
  ],
  differsFromReference: [
    'The draws are Cellucid\'s own, so one start ends elsewhere than one of scikit-learn\'s; the best of ten reaches the same sum of squared distances.',
    'The niches are numbered by their size, the largest 0; scikit-learn\'s numbers follow its draws.',
    'Of two cells equally far, the one earlier in the file is the neighbor; squidpy\'s choice between them depends on its search.',
    'A cell with no type, no section or a coordinate that is not finite is in no niche, and is nobody\'s neighbor.',
    'Where there are fewer different surroundings than niches asked for, there are as many niches as those; scikit-learn leaves groups empty.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
