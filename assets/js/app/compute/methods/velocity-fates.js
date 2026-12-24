/**
 * @fileoverview The method `velocity-fates`: from every cell, the chance
 * that a walk along the cells' RNA velocity arrives in each of the terminal
 * states a person names, as CellRank's `VelocityKernel`,
 * `ConnectivityKernel` and `compute_fate_probabilities` make it. Its words;
 * its numbers are `../kernels/velocity-fates.js`.
 *
 * @module app/compute/methods/velocity-fates
 */

import { categoriesInSentence } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { GRAPH_INPUT, GRAPH_REFUSALS, graphOption, graphWords, markedWords } from './shared.js';
import {
  FITTED_GENES_INPUT, FITTED_GENES_OPTION, FITTED_SUMMARY, LAYER_INPUTS, LAYER_REFUSALS, LAYER_REFUSAL_LINES, MIN_R2_OPTION, MODE_OPTION, SPLICED_OPTION, TAKEN_SUMMARY, UNSPLICED_OPTION, VELOCITY_CITES,
  fitNotes, layersWords, modelWords, velocityCode,
} from './velocity-layers.js';

/** What it stands for: CellRank's estimator, whose `compute_fate_probabilities` says where a walk along a velocity ends. */
const REFERENCE = Object.freeze({ package: 'cellrank', function: 'estimators.GPCCA' });

/** The key of the fates, a column a terminal state, as Palantir's are kept. */
const FATES_KEY = 'velocity_fate_probabilities';

/** Fewer cells than this for a terminal state, and a note says what its fate is worth. */
const FEW_END_CELLS = 10;

/** The walk's chances in CellRank's words: the velocity's, the graph's, or both, each by its share. */
function kernelCode(share) {
  const [along, alike] = ['VelocityKernel', 'ConnectivityKernel'].map(kernel => `cr.kernels.${kernel}(velocity).compute_transition_matrix()`);
  if (share === 0) return along;
  return share === 1 ? alike : `${1 - share} * ${along} + ${share} * ${alike}`;
}

export const VELOCITY_FATES = defineMethod({
  id: 'velocity-fates',
  family: 'trajectory',
  scanpy: null,
  reference: () => ({ ...REFERENCE }),
  title: 'velocity fates',
  does: 'from each cell, the chance that its RNA velocity leads to each of the terminal states named, from its unspliced and spliced counts',
  writes: `obsm ${FATES_KEY}`,
  version: 1,
  tip: 'Shows where cells are heading in the end. From each cell a walk goes from neighbor to neighbor, mostly the way its RNA velocity points, until it arrives in one of the terminal states you name; a cell\'s fate for a state is the chance that its walk arrives there before any other. Each fate becomes a field from 0 to 1 to color and filter by, and a cell torn between two states shows in both. It needs spliced and unspliced counts, as velocyto, STARsolo and kb-python write them, and computes the velocities itself. The fates are only as good as the velocities: compute RNA velocity too, and look at its confidence.',
  options: [
    {
      key: 'terminal_states', kind: 'categories', required: true, label: 'Terminal states', default: null, scanpy: 'terminal_states',
      defaultText: 'Not chosen: a field and two or more of its categories',
      means: '{field, categories}: the categories a walk may end in, two or more, each one fate; required.',
      help: 'Where the process ends: the categories of a field that hold its finished types, two or more. Each stands on its cells nearest its middle, and each gives one fate. Leave out types on the way, where cells do not stay.',
    },
    { ...MODE_OPTION, advanced: true },
    {
      key: 'n_cells', kind: 'number', integer: true, min: 1, label: 'Cells a terminal state', default: 30, advanced: true, scanpy: 'n_cells',
      help: 'How many cells stand for each terminal state: those nearest the middle of its category in the latent space the graph was made from. A walk ends once it arrives at one of them; a category of fewer cells gives all it has.',
    },
    {
      key: 'connectivity_weight', kind: 'number', min: 0, max: 1, label: 'Share of similarity', default: 0.2, advanced: true, scanpy: null,
      help: 'The share of each step taken to a similar cell whichever way the velocity points (CellRank\'s connectivity kernel); the rest follows the velocity. A little of it steadies the walk where velocities are noisy; at 1 the velocity takes no part.',
    },
    FITTED_GENES_OPTION,
    MIN_R2_OPTION,
    graphOption(null),
    SPLICED_OPTION,
    UNSPLICED_OPTION,
  ],
  inputs: [
    ...LAYER_INPUTS,
    GRAPH_INPUT,
    // The latent space the graph was made from: a terminal state's middle is taken in it.
    { role: 'rep', kind: 'latent', from: 'graph' },
    { role: 'terminals', kind: 'categories', option: 'terminal_states' },
    FITTED_GENES_INPUT,
  ],
  outputs: [
    { role: 'fates', structure: 'obsm.table', final: true, groups: 'names' },
  ],
  name: { form: 'set', keys: { fates: FATES_KEY } },
  mostWhy: 'how many rounds its walk needs',
  refusals: {
    ...LAYER_REFUSALS,
    ...GRAPH_REFUSALS,
    'needs-ends': () => 'Velocity fates are of terminal states: choose the field and two or more of its categories (Terminal states).',
    'one-end': ({ category }) => `Terminal states names ${quoteName(category)} alone, and every walk that ends would end there: name two or more.`,
    'end-unplaced': ({ category }) => `No cell of ${quoteName(category)} has a place in the latent space the graph was made from, so its middle cannot be found: leave it out of Terminal states, or use a graph of another latent space.`,
  },
  refusalLines: {
    ...LAYER_REFUSAL_LINES,
    'one-end': () => 'Needs a second terminal state',
    'end-unplaced': () => 'A terminal state has no place',
  },
  recorded: { dimensions: 'Columns of the latent space' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'terminal_states', label: 'Terminal states', type: 'integer' },
    { key: 'end_cells', label: 'Cells that stand for them', type: 'integer' },
    { key: 'end_cells_fewest', label: 'Fewest cells of one', type: 'integer' },
    ...FITTED_SUMMARY,
    ...TAKEN_SUMMARY,
    { key: 'still', label: 'Cells with no direction', type: 'integer' },
    { key: 'unreached', label: 'Cells with no fate', type: 'integer' },
    { key: 'settled', label: 'Fates settled', type: 'boolean' },
    { key: 'renamed_fates', label: 'Fates named otherwise than their category', type: 'integer' },
  ],
  notes: summary => [
    ...fitNotes(summary, 'the fates are guesses'),
    summary.settled ? null : 'The fates had not settled when the run ended: part of the graph hardly leads to a terminal state. Name one there (Terminal states), or raise Share of similarity.',
    summary.end_cells_fewest < FEW_END_CELLS ? `One terminal state stands on ${formatCountOf(summary.end_cells_fewest, 'cell')} only: a walk seldom meets so few, so its fate reads low.` : null,
    summary.unreached > 0 ? `${formatCountOf(summary.unreached, 'cell')} ${countNoun(summary.unreached, 'reaches', 'reach')} no terminal state along the neighbor graph, and ${countNoun(summary.unreached, 'has', 'have')} no fate.` : null,
    summary.still > 0 ? `${formatCountOf(summary.still, 'cell')} ${countNoun(summary.still, 'has', 'have')} no direction: from ${countNoun(summary.still, 'it', 'them')}, a walk goes to any neighbor alike.` : null,
    summary.renamed_fates > 0 ? `${formatCount(summary.renamed_fates)} ${countNoun(summary.renamed_fates, 'fate is', 'fates are')} named otherwise than ${summary.renamed_fates === 1 ? 'its category' : 'their categories'}, as a store can name a column: / \\ : * ? " < > | become _ (NK/T is NK_T), and a name met again ends _2.` : null,
    'A fate is a chance under these velocities, not a lineage that was traced: where their confidence is low, so is what the fates say.',
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'fates', title: 'Fates by group', plot: 'gene-heatmap', reads: { elements: ['fates'], inputs: ['terminals'] } },
  ],
  describe: () => 'Computed velocity fates',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const named = params.terminal_states ?? null;
    const ends = named === null ? '' : ` to ${categoriesInSentence(named.categories, quote)} of ${quote.bare(named.field)}`;
    const over = typeof outcome?.velocity_genes === 'number' ? `, over ${formatCountOf(outcome.velocity_genes, 'gene')}${markedWords(params.genes, quote)}` : '';
    return `Computed velocity fates${ends} with the ${modelWords(params)} model${layersWords(params, quote)}${graphWords(params, outcome, quote, { lead: 'along' })}${cellsWords(params.cells, quote)}${over}`;
  },
  code: (params, read = {}) => {
    // The walk is over the graph's weights; scVelo asks that a graph has distances as well, and reads none here.
    const { lines, data } = velocityCode(params, read, { near: () => ['velocity.obsp["distances"] = velocity.obsp["connectivities"]  # scVelo asks for distances, and reads none here'] });
    const { field, categories } = params.terminal_states ?? { field: 'clusters', categories: [] };
    const space = read.rep?.key ?? 'X_pca';
    return [
      ...lines,
      'velocity = velocity[np.diff(velocity.obsp["connectivities"].indptr) > 0].copy()  # CellRank takes no cell without a neighbor',
      'import cellrank as cr',
      `walk = cr.estimators.GPCCA(${kernelCode(params.connectivity_weight)})`,
      // Each terminal state's cells nearest its middle, of equal distances the first; named by text, as CellRank finds a fate (a number is a position to it).
      `space, ends = velocity.obsm[${pythonLiteral(space)}], {}`,
      `for end in ${pythonLiteral(categories)}:`,
      `    cells = np.flatnonzero(velocity.obs[${pythonLiteral(field)}] == end)`,
      `    ends[str(end)] = velocity.obs_names[cells[np.argsort(((space[cells] - space[cells].mean(0)) ** 2).sum(1), kind="stable")[:${params.n_cells}]]].tolist()`,
      'walk.set_terminal_states(ends)',
      // Where PETSc is not installed CellRank solves by GMRES at its own tolerance, whichever solver is named, unless told not to use it.
      'walk.compute_fate_probabilities(solver="bicgstab", use_petsc=False, tol=1e-9)',
      `${data}.obsm[${pythonLiteral(FATES_KEY)}] = pd.DataFrame(np.asarray(walk.fate_probabilities[list(ends)]), index=velocity.obs_names, columns=list(ends)).reindex(${data}.obs_names)`,
    ].join('\n');
  },
  cite: [
    { text: 'Lange, M. et al. CellRank for directed single-cell fate mapping. Nat. Methods 19, 159-170 (2022).', doi: '10.1038/s41592-021-01346-6' },
    { text: 'Weiler, P. et al. CellRank 2: unified fate mapping in multiview single-cell data. Nat. Methods 21, 1196-1205 (2024).', doi: '10.1038/s41592-024-02303-9' },
    ...VELOCITY_CITES,
    { text: 'van der Vorst, H. A. Bi-CGSTAB: a fast and smoothly converging variant of Bi-CG for the solution of nonsymmetric linear systems. SIAM J. Sci. Stat. Comput. 13, 631-644 (1992).', doi: '10.1137/0913035' },
  ],
  differsFromReference: [
    'CellRank is not run: this is Cellucid\'s own implementation of its velocity and connectivity kernels and of its fates, on velocities of Cellucid\'s own (RNA velocity says where those differ from scVelo\'s).',
    'The terminal states are the categories you name, each by its cells nearest the middle of the category; CellRank\'s search for macrostates and terminal states is not offered.',
    'The linear systems are solved by BiCGSTAB, each held to a billionth of what it began with; CellRank\'s own choice is GMRES, to a millionth.',
    'A cell no walk leads from to a terminal state has no fate, where CellRank refuses the whole run.',
    'A fate is named as a store can name a column (NK/T as NK_T, a name met again with _2).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
