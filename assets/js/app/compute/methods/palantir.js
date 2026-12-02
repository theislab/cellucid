/**
 * @fileoverview The method `palantir`: Palantir's pseudotime, the
 * probability of each cell's fate and the entropy of them, from a root, as
 * Palantir's `core.run_palantir`. Its words; its numbers are
 * `../kernels/palantir.js`.
 *
 * @module app/compute/methods/palantir
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { categoriesWords } from '../../actions/definitions/params.js';
import { RECALL_BAR } from '../../../numerics/programs/neighbor-search.js';
import { countNoun, formatCount, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { PALANTIR_KERNEL } from '../kernels/palantir.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode, firstCode, rootCode } from './lines.js';
import { SEED_OPTION } from './shared.js';

/** What it stands for: Palantir's own run. */
const REFERENCE = Object.freeze({ package: 'palantir', function: 'core.run_palantir' });

/**
 * The root in words, as a step's label says it: the cell a run found as
 * the earliest of its category once it ran (its outcome's `root_cell`,
 * which the data guard may withhold), a cell named outright, or the rule.
 *
 * @param {{field: string, category: string, cell: number|null}|null} root
 * @param {{root_cell?: number}|null} outcome
 * @param {any} quote
 */
function rootWords(root, outcome, quote) {
  if (root === null || root === undefined) return '';
  const of = `${quote.bare(root.category)} (${quote.bare(root.field)})`;
  if (root.cell !== null && root.cell !== undefined) return ` from cell ${formatCount(root.cell)} of ${of}`;
  return typeof outcome?.root_cell === 'number' ? ` from cell ${formatCount(outcome.root_cell)}, the earliest of ${of}` : ` from the earliest cell of ${of}`;
}

/** Palantir's keys of its diffusion maps. */
const DIFFUSION_KEYS = Object.freeze({ components: 'DM_EigenVectors', multiscaled: 'DM_EigenVectors_multiscaled' });

/** Palantir's keys of what it writes, by output role. */
const PALANTIR_KEYS = Object.freeze({ pseudotime: 'palantir_pseudotime', entropy: 'palantir_entropy', fates: 'palantir_fate_probabilities', waypoints: 'palantir_waypoints' });

/** The variable the lines hold the cells Palantir orders in: those with coordinates in its space. */
const ORDERED = 'palantir_of';

export const PALANTIR = defineMethod({
  id: 'palantir',
  family: 'trajectory',
  scanpy: null,
  reference: () => ({ ...REFERENCE }),
  title: 'Palantir',
  does: 'a pseudotime from a root, with the probability of each fate and the entropy of them',
  writes: 'obs palantir_pseudotime and palantir_entropy, obsm palantir_fate_probabilities, uns palantir_waypoints',
  tip: 'Orders the cells by their distance from a root along a neighbor graph of Palantir\'s diffusion components, refined by waypoints sampled across the data, and gives each cell the probability of reaching each terminal state and the entropy of those. Choose the root as a category whose earliest cell is found, or pick a cell; the terminal states are found, or named by their categories. Each fate becomes a field to color and filter by.',
  options: [
    {
      key: 'root', kind: 'cell', required: true, label: 'Root', default: null, scanpy: 'early_cell',
      defaultText: 'Chosen before a run',
      means: '{field, category}: the earliest cell of that category starts the order; add cell (an original position) to start at one cell.',
      help: 'The cell the pseudotime starts from (Palantir\'s early cell). Choose a category (the start of the process, such as a progenitor type) and its earliest cell is found: the end of the first diffusion component inside it facing away from the other cells. Or pick a cell on the plot or name it; the category travels with it, so the step replays on another dataset from that category\'s earliest cell.',
    },
    {
      key: 'terminal_states', kind: 'categories', label: 'Terminal states', default: null, scanpy: 'terminal_states',
      defaultText: 'Found automatically',
      means: '{field, categories}: one terminal state a category, its cell at a diffusion component\'s end (null: found from the waypoints\' chain).',
      help: 'Where the process ends. Left to Automatic, the terminal states are the waypoints a walk along the pseudotime ends in most, and each fate is named by its cell\'s category in the root\'s field; when fewer than two stand out, name them. Named, each category is one terminal state, its cell at an end of a diffusion component as Palantir\'s find_terminal_states takes it (else its cell latest in the pseudotime), and its fate is named by it.',
    },
    {
      key: 'num_waypoints', kind: 'number', integer: true, min: 3, label: 'Waypoints', default: 1200, advanced: true, scanpy: 'num_waypoints',
      help: 'How many cells are sampled to stand for every part of the data: the pseudotime is refined by each waypoint\'s view of it, and the fates are walks among them. More follow finer structure and take longer; the shortest paths from each are the longest part of the run.',
    },
    {
      key: 'knn', kind: 'number', integer: true, min: 3, label: 'Neighbors', default: 30, advanced: true, scanpy: 'knn',
      means: 'The cell itself counted; also of diffusion maps made first.',
      help: 'How many neighbors a cell has in the graph its distances are measured along, the cell itself counted (Palantir\'s knn); the waypoints\' chain takes as many. A diffusion map made first for it takes the same.',
    },
    {
      key: 'max_iterations', kind: 'number', integer: true, min: 1, label: 'Refinements at most', default: 25, advanced: true, scanpy: 'max_iterations',
      help: 'How many times the pseudotime is refined at most: it stops sooner once two in a row agree (a correlation above 0.9999).',
    },
    {
      key: 'use_early_cell_as_start', kind: 'boolean', label: 'Start at the root', default: false, advanced: true, scanpy: 'use_early_cell_as_start',
      help: 'Whether the root itself starts the pseudotime. Off, the start is the cell at an edge of the diffusion components nearest the root, as Palantir takes it.',
    },
    {
      key: 'diffusion', kind: 'result', label: 'Diffusion maps', default: null, advanced: true, scanpy: null,
      defaultText: 'The newest Palantir diffusion map, else the file\'s own, else computed first',
      means: 'Palantir\'s diffusion maps as obsm/<key> (null: the newest computed, else the file\'s DM_EigenVectors, else made first).',
      help: 'Palantir\'s diffusion maps the root is found on and the pseudotime is computed in. Left to Automatic, the newest one computed; else the DM_EigenVectors, DM_EigenVectors_multiscaled and DM_EigenValues the file stores; else they are computed first with the latent space, components, neighbors and seed here, of the same cells.',
    },
    {
      key: 'pca_key', kind: 'latent', label: 'Latent space', default: null, advanced: true, scanpy: 'pca_key',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space of diffusion maps made first (null: the mapped one, else the best ranked).',
      help: 'The obsm array Palantir\'s diffusion maps are made of, where they are made first. Left to Automatic, the latent space the data mapping names, else the best one by name.',
    },
    {
      key: 'n_components', kind: 'number', integer: true, min: 3, label: 'Components', default: 10, advanced: true, scanpy: 'n_components',
      help: 'How many eigenvectors Palantir\'s diffusion maps made first hold, the stationary one first.',
    },
    { ...SEED_OPTION, scanpy: 'seed' },
  ],
  inputs: [
    { role: 'root', kind: 'cell', option: 'root' },
    { role: 'terminals', kind: 'categories', option: 'terminal_states' },
    {
      role: 'diffusion', kind: 'result', option: 'diffusion', of: 'palantir-diffmap', reads: () => ({ required: ['components', 'multiscaled', 'evals'], optional: [] }),
      makes: { method: 'palantir-diffmap', output: 'components', pass: ['cells', 'pca_key', 'n_components', 'knn', 'random_state'] },
    },
  ],
  outputs: [
    // Its lineages are its fates: gene trends along it follow each (`define-method.js`, an output's `lineages`).
    { role: 'pseudotime', structure: 'obs.numbers', final: true, lineages: 'fates' },
    { role: 'entropy', structure: 'obs.numbers', final: true },
    { role: 'fates', structure: 'obsm.table', final: true },
    { role: 'waypoints', structure: 'uns.cells', final: true },
  ],
  name: { form: 'set', keys: { ...PALANTIR_KEYS } },
  kernel: PALANTIR_KERNEL,
  refusals: {
    'terminal-is-root': ({ category, field }) => `${category} (${field}) is the root's category, where the process starts: it is no terminal state of it.`,
    'root-unplaced': () => 'The root has no coordinates in Palantir\'s diffusion maps: its row of them is not a number, or the maps hold no component of its connected part. Choose another root, or make the maps with more components (Components).',
    'root-part-at-one-point': ({ cells }) => `The root's connected part of the diffusion maps (${formatCountOf(cells, 'cell')}) lies at one point of the multiscale space: the maps hold none of its diffusion components. Make Palantir's diffusion maps with more components (Components).`,
    'no-space': ({ components }) => `Palantir's diffusion maps here (${formatCountOf(components, 'component')}) hold no diffusion component, only the stationary one of each connected part of their graph: their multiscale space has no column to order the cells in. Make them with more components (Components) than the graph has connected parts.`,
  },
  recorded: {
    metric: 'Distance',
    exact: 'Exact search',
    trees: 'Trees',
    columns_searched: 'Neighbors searched',
    leaf_size: 'Leaf size',
    rounds: 'Rounds at most',
    delta: 'Stops under this share of entries changed',
    kernel: 'Weights',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'root_cell', label: 'Root cell', type: 'integer', cellValue: true },
    { key: 'start_cell', label: 'Start cell', type: 'integer', cellValue: true },
    { key: 'waypoints', label: 'Waypoints', type: 'integer' },
    { key: 'reached', label: 'Cells reached', type: 'integer' },
    { key: 'unreached', label: 'Cells not reached', type: 'integer' },
    { key: 'outside', label: 'Cells in another connected part', type: 'integer' },
    { key: 'iterations', label: 'Refinements', type: 'integer' },
    { key: 'converged', label: 'Refinements settled', type: 'boolean' },
    { key: 'terminal_states', label: 'Terminal states', type: 'integer' },
    { key: 'unreached_terminals', label: 'Terminal categories not reached', type: 'integer' },
    { key: 'latest_terminals', label: 'Terminal categories at their latest cell', type: 'integer' },
    { key: 'no_fate', label: 'Cells with no fate', type: 'integer' },
    { key: 'renamed_fates', label: 'Fates named otherwise than their category', type: 'integer' },
    { key: 'bandwidth', label: 'Bandwidth', type: 'number' },
    { key: 'recall_mean', label: 'Recall, mean', type: 'number' },
    { key: 'recall_p01', label: 'Recall, 1st percentile', type: 'number', cellValue: true },
  ],
  // The 1st percentile is one cell's recall: withheld (null) from an agent under names and summaries only, the note
  // is said without it.
  notes: summary => {
    const notes = [];
    if (summary.terminal_states === 0) {
      notes.push('No terminal state stood out: the fates have no column and the entropy is not a number. Name the terminal categories (Terminal states) to have fates.');
    } else if (summary.terminal_states === 1) {
      notes.push('One terminal state stood out: every cell\'s fate is that one, and its entropy is 0. Name the terminal categories (Terminal states) to have fates to tell apart.');
    }
    if (summary.unreached > 0) {
      const outside = summary.outside > 0 ? `, ${formatCount(summary.outside)} of them in another connected part of the diffusion map than the root` : '';
      notes.push(`${formatCountOf(summary.unreached, 'cell')} ${summary.unreached === 1 ? 'is' : 'are'} not reached from the start along the neighbor graph${outside}, and ${summary.unreached === 1 ? 'has' : 'have'} no pseudotime, fate or entropy.`);
    }
    if (summary.unreached_terminals > 0) {
      notes.push(`${formatCount(summary.unreached_terminals)} ${countNoun(summary.unreached_terminals, 'terminal category has', 'terminal categories have')} no cell the start reaches: ${summary.unreached_terminals === 1 ? 'its' : 'their'} fate is 0 for every cell.`);
    }
    if (summary.renamed_fates > 0) {
      notes.push(`${formatCount(summary.renamed_fates)} ${countNoun(summary.renamed_fates, 'fate is', 'fates are')} named otherwise than ${summary.renamed_fates === 1 ? 'its category' : 'their categories'}, as a store can name a column: / \\ : * ? " < > | become _ (NK/T is NK_T), and a name met again ends _2.`);
    }
    if (summary.latest_terminals > 0) {
      notes.push(`${formatCount(summary.latest_terminals)} ${countNoun(summary.latest_terminals, 'terminal category has', 'terminal categories have')} no cell the start reaches at an end of a diffusion component: ${summary.latest_terminals === 1 ? 'its terminal state is its' : 'each one\'s terminal state is its'} latest cell in the pseudotime.`);
    }
    if (summary.no_fate > 0) notes.push(`${formatCountOf(summary.no_fate, 'cell')} reached from the start ${summary.no_fate === 1 ? 'reaches' : 'reach'} no terminal state, and ${summary.no_fate === 1 ? 'has' : 'have'} no fate.`);
    if (!summary.converged && summary.iterations > 0) notes.push(`The pseudotime was refined ${formatCountOf(summary.iterations, 'time')} and had not settled: raise Refinements at most for one that has.`);
    if (summary.recall_mean < RECALL_BAR.mean || (summary.recall_p01 !== null && summary.recall_p01 < RECALL_BAR.firstPercentile)) {
      notes.push(`The neighbor search found ${formatPercent(summary.recall_mean * 100, 1)} of the true neighbors on average${summary.recall_p01 === null ? '' : ` and ${formatPercent(summary.recall_p01 * 100, 1)} for the hardest hundredth of the cells`}, under what it aims for (${formatPercent(RECALL_BAR.mean * 100)} and ${formatPercent(RECALL_BAR.firstPercentile * 100)}).`);
    }
    return notes;
  },
  diagnostics: [
    { id: 'by-group', title: 'Pseudotime by group', plot: 'boxplot', reads: { elements: ['pseudotime', 'entropy'], inputs: ['root'] } },
    { id: 'fates', title: 'Fates by group', plot: 'gene-heatmap', reads: { elements: ['fates', 'pseudotime'], inputs: ['root'] } },
  ],
  describe: (params, outcome, quote = PLAIN_QUOTE) => {
    const ends = params.terminal_states === null || params.terminal_states === undefined
      ? '' : ` to ${categoriesWords(params.terminal_states.categories, quote)} of ${quote.bare(params.terminal_states.field)}`;
    const found = typeof outcome?.terminal_states === 'number' ? `: ${formatCountOf(outcome.terminal_states, 'terminal state')}` : '';
    return `Computed Palantir${rootWords(params.root, outcome, quote)}${ends}${cellsWords(params.cells, quote)}${found}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const { components, multiscaled } = read.diffusion?.keys ?? DIFFUSION_KEYS;
    const space = multiscaled === DIFFUSION_KEYS.multiscaled ? [] : [`eigvec_key=${pythonLiteral(multiscaled)}`];
    const lines = [
      ...firstCode('palantir.utils.run_diffusion_maps and determine_multiscale_space', `obsm[${pythonLiteral(multiscaled)}]`, read.diffusion),
      ...before, ...rootCode(params.root, data, components), `early_cell = ${data}.obs_names[root]`,
      // Palantir's neighbour search stops on a row that is not finite: such a cell (no edge in the graph) is in no order.
      `${ORDERED} = ${data}[np.isfinite(${data}.obsm[${pythonLiteral(multiscaled)}]).all(axis=1)].copy()`,
    ];
    const args = [ORDERED, 'early_cell', `num_waypoints=${params.num_waypoints}`, `knn=${params.knn}`, `max_iterations=${params.max_iterations}`, `use_early_cell_as_start=${pythonLiteral(params.use_early_cell_as_start)}`, ...space, `seed=${params.random_state}`];
    if (params.terminal_states !== null && params.terminal_states !== undefined) {
      const { field, categories } = params.terminal_states;
      lines.push(`terminal_states = palantir.utils.find_terminal_states(${[ORDERED, pythonLiteral(categories), pythonLiteral(field), ...space].join(', ')})`);
      args.splice(2, 0, 'terminal_states=terminal_states');
    }
    const [pseudotime, entropy, fates, waypoints] = ['pseudotime', 'entropy', 'fates', 'waypoints'].map(role => pythonLiteral(PALANTIR_KEYS[role]));
    lines.push(
      `palantir.core.run_palantir(${args.join(', ')})`,
      // Its results on every cell: none on a cell left out.
      `for key in (${pseudotime}, ${entropy}): ${data}.obs[key] = ${ORDERED}.obs[key]`,
      `${data}.obsm[${fates}] = ${ORDERED}.obsm[${fates}].reindex(${data}.obs_names); ${data}.uns[${waypoints}] = ${ORDERED}.uns[${waypoints}]`,
    );
    return lines.join('\n');
  },
  cite: [
    { text: 'Setty, M. et al. Characterization of cell fate probabilities in single-cell data with Palantir. Nat. Biotechnol. 37, 451-460 (2019).', doi: '10.1038/s41587-019-0068-4' },
    { text: 'Dijkstra, E. W. A note on two problems in connexion with graphs. Numer. Math. 1, 269-271 (1959).', doi: '10.1007/BF01386390' },
    // NN-descent: the search of a scope too large for the exact one.
    { text: 'Dong, W., Charikar, M. & Li, K. Efficient k-nearest neighbor graph construction for generic similarity measures. In Proc. 20th International Conference on World Wide Web 577-586 (2011).', doi: '10.1145/1963405.1963487', when: params => params.exact === false },
  ],
  differsFromScanpy: [
    'Palantir is not run: this is Cellucid\'s own implementation from the paper, with Palantir 1.4.6\'s weights, refinement, chain and terminal-state rule read as a reference.',
    'The neighbor graph is never joined: a cell in another connected part of the graph than the start, or of the diffusion map than the root, has no pseudotime, fate or entropy, where Palantir joins the parts.',
    'The stationary distribution of the waypoints\' chain is a fixed number of steps of the lazy chain, not an iterative eigensolver\'s vector; no terminal state is chosen when none stands out.',
    'A named terminal category no diffusion component ends in (in the root\'s connected part) has its cell latest in the pseudotime as its terminal state, where Palantir\'s find_terminal_states skips it; a terminal state found is named by its cell\'s category in the root\'s field, not by the cell\'s name.',
    'A fate is named as a store can name a column (NK/T as NK_T, a name met again with _2), where Palantir keeps its name as it is.',
    'The neighbors are found by Cellucid\'s own search (exact under 5,600 cells, approximate from there), and the shortest paths by its own search on that graph.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
