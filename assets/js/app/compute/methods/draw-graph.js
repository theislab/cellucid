/**
 * @fileoverview The method `draw-graph`: a ForceAtlas2 layout of a neighbor
 * graph in 2 or 3 dimensions, as scanpy's `tl.draw_graph` with
 * `layout='fa'`. Its words; its numbers are `../kernels/draw-graph.js`.
 *
 * @module app/compute/methods/draw-graph
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import {
  PAGA_START_OPTION, START_CITES, START_INPUTS, START_OPTION, START_RECORDED, START_REFUSALS, START_SUMMARY, pagaCode, startNotes, startWords,
} from './layout-start.js';
import { cellsCode, graphCode } from './lines.js';
import { GRAPH_INPUT, GRAPH_REFUSALS, SEED_OPTION, graphOption, graphWords } from './shared.js';
import { DRAW_GRAPH_LAYOUT, movementIterations } from '../kernels/facts/draw-graph.js';
import { LAYOUT_STARTS } from '../kernels/facts/layout-start.js';

/**
 * The name of a result when none is given, by its dimensions: the data
 * mapping's own names (`data/data-mapping.js` ranks `X_draw_graph_*` as
 * embeddings), so a result in three dimensions never takes the place of one
 * in two.
 */
const USUAL_NAMES = Object.freeze({ 2: 'X_draw_graph_fa', 3: 'X_draw_graph_fa_3d' });

/** What scanpy puts before the layout's name in the embedding's key (`X_draw_graph_<key_added_ext>`). */
const EMBEDDING_PREFIX = 'X_draw_graph_';

/** scanpy's key of the record, whatever the layout or its key (`tl.draw_graph` writes `uns['draw_graph']`). */
const RECORD_KEY = 'draw_graph';

/** The dimensions scanpy lays ForceAtlas2 out in (`fa2_positions`). */
const SCANPY_DIMENSIONS = 2;

/** The forces scanpy's call of fa2-modified fixes (`fa2_positions`), each beside the option that is it here. */
const SCANPY_FORCES = Object.freeze({ scaling_ratio: ['scalingRatio', 2], gravity: ['gravity', 1], theta: ['barnesHutTheta', 1.2] });

/** The obsm key the lines put a start scanpy does not compute in (`init_pos` names it). */
const START_KEY = 'X_draw_graph_start';

/**
 * The movement in the last iteration over which a layout is said to be
 * still moving: a hundredth of its size. Settled layouts end far under it
 * (developer doc 40, ForceAtlas2).
 */
const MOVEMENT_NOTED = 0.01;

/**
 * The keys of a result named `base`: the embedding's, and its record's. The
 * usual names' records are scanpy's (`draw_graph`, `draw_graph_3d` beside
 * it); a name given is the key of both.
 */
function keysOf(base, given) {
  const usual = !given && base.startsWith(USUAL_NAMES[2]);
  return { embedding: base, draw_graph: usual ? `${RECORD_KEY}${base.slice(USUAL_NAMES[2].length)}` : base };
}

/**
 * The lines that put the start a layout of `params` begins from where
 * scanpy's `init_pos` reads it, and that argument: the latent's first two
 * principal components (as `latent-start.js` takes them: centred, each
 * component's largest entry positive), umap-learn's spectral layout (the
 * closest scanpy's packages have), or PAGA's start.
 *
 * @returns {{before: string[], start: string}}
 */
function startCode(params, read, data) {
  if (params.init_pos === LAYOUT_STARTS.paga) return pagaCode(params, read, data, SCANPY_DIMENSIONS);
  const at = pythonLiteral(START_KEY);
  if (params.init_pos === LAYOUT_STARTS.spectral) {
    const graph = pythonLiteral(read.graph?.key ?? params.graph ?? 'connectivities');
    return {
      before: [
        '# Cellucid lays each connected part out by its own eigenvectors at its principal components; umap-learn\'s spectral layout is the closest',
        'from umap.spectral import spectral_layout',
        `${data}.obsm[${at}] = spectral_layout(None, ${data}.obsp[${graph}], ${SCANPY_DIMENSIONS}, np.random.RandomState(${params.random_state}))`,
      ],
      start: START_KEY,
    };
  }
  const rep = read.rep;
  const columns = Array.isArray(rep?.columns) ? `[:, ${rep.columns[0]}:${rep.columns[1]}]` : '';
  return {
    before: [
      `latent = ${data}.obsm[${pythonLiteral(rep?.key ?? 'X_pca')}]${columns}`,
      'latent = latent - latent.mean(axis=0)',
      `vectors = np.linalg.eigh(latent.T @ latent)[1][:, ::-1][:, :${SCANPY_DIMENSIONS}]`,
      `vectors *= np.sign(vectors[np.abs(vectors).argmax(axis=0), range(${SCANPY_DIMENSIONS})])`,
      `${data}.obsm[${at}] = latent @ vectors`,
    ],
    start: START_KEY,
  };
}

export const DRAW_GRAPH = defineMethod({
  id: 'draw-graph',
  family: 'neighbors',
  scanpy: 'tl.draw_graph',
  title: 'ForceAtlas2',
  does: 'a ForceAtlas2 layout of a neighbor graph in 2 or 3 dimensions',
  writes: 'obsm X_draw_graph_fa, or X_draw_graph_fa_3d in 3 dimensions, and uns draw_graph',
  tip: 'Lays the cells out by ForceAtlas2, a force-directed drawing of the neighbor graph: cells joined in it pull together and every cell pushes the others away. It keeps continuous paths between groups readable, the picture trajectories are often read on; started from PAGA, the groups keep the arrangement PAGA gives them. Read which cells are together, not how far apart groups are.',
  options: [
    {
      key: 'n_components', kind: 'number', integer: true, values: [2, 3], label: 'Dimensions', default: 2, scanpy: null,
      help: 'A layout in two or in three dimensions. Each is a result of its own (X_draw_graph_fa, X_draw_graph_fa_3d), so a view can show either.',
    },
    START_OPTION,
    PAGA_START_OPTION,
    graphOption('neighbors_key'),
    {
      key: 'maxiter', kind: 'number', integer: true, min: 1, label: 'Iterations', default: 500, advanced: true, scanpy: 'maxiter',
      help: 'How many steps the layout takes. Its movement by iteration (in the result\'s details) shows whether they were enough: a layout still moving in its last steps takes more.',
    },
    {
      key: 'scaling_ratio', kind: 'number', above: 0, label: 'Scaling', default: 2, advanced: true, scanpy: null,
      help: 'How strongly every cell pushes the others away against the pull of the graph\'s edges. Larger values spread the layout out. scanpy fixes it at 2.',
    },
    {
      key: 'gravity', kind: 'number', min: 0, label: 'Gravity', default: 1, advanced: true, scanpy: null,
      help: 'How strongly every cell is pulled towards the center, which keeps the parts of a graph that are not joined near each other. scanpy fixes it at 1.',
    },
    {
      key: 'theta', kind: 'number', min: 0, label: 'Barnes-Hut θ', default: 0.7, advanced: true, scanpy: null,
      help: 'How far a region of cells must be before its push is counted as one: 0 counts every pair exactly, which is slowest; larger values are faster and coarser. 0.7 keeps as many of each cell\'s neighbors as the exact sum does; scanpy uses 1.2.',
    },
    // A start from the principal components draws nothing.
    { ...SEED_OPTION, when: params => params.init_pos !== LAYOUT_STARTS.pca },
  ],
  inputs: [GRAPH_INPUT, ...START_INPUTS],
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'draw_graph', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: params => USUAL_NAMES[params.n_components],
    keys: keysOf,
    // scanpy names the embedding X_draw_graph_<key_added_ext>.
    argument: 'key_added_ext',
  },
  refusals: {
    ...START_REFUSALS,
    ...GRAPH_REFUSALS,
    'forces-past-double': ({ iteration }) => `The forces of the layout passed what a number holds at iteration ${iteration + 1}: lower the scaling.`,
  },
  recorded: {
    tolerance: 'Jitter tolerance',
    tree_levels: 'Levels of the Barnes-Hut tree',
    tree_leaf_points: 'Cells of a leaf of the tree at most',
    ...START_RECORDED,
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'iterations', label: 'Iterations', type: 'integer' },
    { key: 'dimensions', label: 'Dimensions', type: 'integer' },
    { key: 'non_finite', label: 'Cells not placed', type: 'integer' },
    { key: 'movement', label: 'Movement in the last iteration', type: 'number', unit: 'of the layout\'s size' },
    { key: 'movement_iterations', label: 'Iterations of the movement kept', type: 'numbers', length: params => movementIterations(params).length },
    { key: 'movement_by_iteration', label: 'Movement by iteration', type: 'numbers', length: params => movementIterations(params).length },
    ...START_SUMMARY,
  ],
  notes: summary => [
    ...startNotes(summary),
    ...(summary.movement > MOVEMENT_NOTED ? [`The layout still moved ${formatPercent(summary.movement * 100, { figures: 2 })} of its size in its last iteration: more iterations would settle it further.`] : []),
  ],
  diagnostics: [{ id: 'by-iteration', title: 'Movement by iteration', plot: 'barplot', reads: { summary: ['movement_by_iteration', 'movement_iterations'] } }],
  describe: params => `ForceAtlas2: ${params.n_components === 3 ? '3D' : '2D'}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.cells === 'number' ? `, ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Computed a ForceAtlas2 layout in ${params.n_components === 3 ? '3D' : '2D'}${graphWords(params, outcome, quote)}${startWords(params)}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const graph = graphCode(params, read, data);
    const start = startCode(params, read, data);
    const name = params.key_added ?? USUAL_NAMES[params.n_components];
    const keys = keysOf(name, params.key_added !== null && params.key_added !== undefined);
    const args = [data, `layout=${pythonLiteral(DRAW_GRAPH_LAYOUT)}`, `init_pos=${pythonLiteral(start.start)}`, `maxiter=${params.maxiter}`, `random_state=${params.random_state}`, ...graph.args];
    // scanpy writes X_draw_graph_<key_added_ext>: a name of that form is given as its end, another is moved after.
    const prefixed = name.startsWith(EMBEDDING_PREFIX);
    const ext = prefixed ? name.slice(EMBEDDING_PREFIX.length) : name;
    if (ext !== DRAW_GRAPH_LAYOUT) args.push(`key_added_ext=${pythonLiteral(ext)}`);
    const differ = Object.entries(SCANPY_FORCES).filter(([key, [, fixed]]) => params[key] !== fixed);
    const lines = [
      ...before, ...graph.before, ...start.before,
      ...(params.n_components === SCANPY_DIMENSIONS ? [] : [`# scanpy lays ForceAtlas2 out in ${SCANPY_DIMENSIONS} dimensions: this is the closest call to a layout in ${params.n_components}`]),
      ...(differ.length === 0 ? [] : [`# scanpy's call fixes ${differ.map(([key, [named, fixed]]) => `${named}=${fixed}`).join(', ')}; this layout used ${differ.map(([key]) => `${key}=${params[key]}`).join(', ')}`]),
      `sc.tl.draw_graph(${args.join(', ')})`,
    ];
    if (!prefixed) lines.push(`${data}.obsm[${pythonLiteral(name)}] = ${data}.obsm.pop(${pythonLiteral(`${EMBEDDING_PREFIX}${ext}`)})`);
    if (keys.draw_graph !== RECORD_KEY) lines.push(`${data}.uns[${pythonLiteral(keys.draw_graph)}] = ${data}.uns.pop(${pythonLiteral(RECORD_KEY)})`);
    return lines.join('\n');
  },
  cite: [
    { text: 'Jacomy, M., Venturini, T., Heymann, S. & Bastian, M. ForceAtlas2, a continuous graph layout algorithm for handy network visualization designed for the Gephi software. PLoS ONE 9, e98679 (2014).', doi: '10.1371/journal.pone.0098679' },
    { text: 'Barnes, J. & Hut, P. A hierarchical O(N log N) force-calculation algorithm. Nature 324, 446-449 (1986).', doi: '10.1038/324446a0' },
    ...START_CITES,
  ],
  differsFromReference: [
    'The layout starts from the principal components of the latent space the graph was made from unless another start is asked, not from scanpy\'s random start (init_pos=None); a spectral start, which scanpy does not offer, is another choice, and a PAGA start is scanpy\'s.',
    'The repulsion is summed with a Barnes-Hut θ of 0.7 unless another is asked, where scanpy\'s call of fa2-modified fixes 1.2: at 1.2 the layout keeps fewer of each cell\'s neighbors than the exact sum does, and 0.7 is the largest θ that keeps as many. The scaling and the gravity, which scanpy fixes at 2 and 1, are options.',
    'A layout in 3 dimensions is offered, written as X_draw_graph_fa_3d with its record as uns draw_graph_3d; scanpy lays ForceAtlas2 out in 2 dimensions only, and writes every layout\'s record as uns draw_graph.',
    'A PAGA start in 3 dimensions lays the groups out in 3 dimensions from PAGA\'s connectivities, and one from a PAGA that was never laid out lays its groups out first, where scanpy needs sc.pl.paga to have laid them out; the draws that spread a group\'s cells are Cellucid\'s, and a cell of no group starts at the middle of the groups.',
    'The speed rule is written from the paper; the constants the paper leaves open are chosen so the first steps match fa2-modified\'s. Each iteration moves every cell from the positions the iteration before left, its sums in one order: the result is the same in every browser and on any number of cores.',
    'A cell whose start holds a value that is not finite gets no position (a row of NaN), and pushes and pulls no other.',
  ],
});
