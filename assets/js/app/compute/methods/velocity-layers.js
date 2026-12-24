/**
 * @fileoverview What the methods that read a cell's velocity word alike
 * (`velocity.js`, `velocity-fates.js`): the options of the two layers of
 * counts, the genes and the model, the inputs that read them, what a run of
 * them refuses, what it says of the genes that follow the model, and the
 * scVelo lines up to the velocities. Their numbers are
 * `../kernels/velocity-layers.js`.
 *
 * @module app/compute/methods/velocity-layers
 */

import { matrixValue } from '../../../data/anndata/element-slots.js';
import { countNoun, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { matrixNamed, pythonLiteral } from './define-method.js';
import { firstCode, matrixCode, recordCode } from './lines.js';
import { MATRIX_OPTION } from './shared.js';

/** How each gene's ratio is fitted. */
export const MODE_OPTION = Object.freeze({
  key: 'mode', kind: 'select', label: 'Model', default: 'stochastic', scanpy: 'mode',
  choices: [{ value: 'stochastic', label: 'Stochastic' }, { value: 'steady_state', label: 'Steady state' }],
  help: 'How each gene\'s balance of unspliced and spliced is found. Steady state fits a line through the cells that hold the most of the gene. Stochastic fits how the two vary together as well, which steadies the line where few cells are at rest.',
});

/** The genes fitted. */
export const FITTED_GENES_OPTION = Object.freeze({
  key: 'genes', kind: 'genes', label: 'Gene selection', default: null, advanced: true, scanpy: null,
  defaultText: 'The newest gene selection, else the mapped one',
  means: 'A boolean var column (null: the newest computed gene selection, else the data mapping\'s highly variable genes).',
  help: 'The true/false column of the genes fitted; the velocity is over those of them that follow the model. Left to Automatic, the gene selection computed last, else the highly variable genes the data mapping names; with neither, one is computed first.',
});

/** How well a gene follows the model to be read. */
export const MIN_R2_OPTION = Object.freeze({
  key: 'min_r2', kind: 'number', min: 0, max: 1, label: 'Smallest fit r²', default: 0.01, advanced: true, scanpy: 'min_r2',
  help: 'A gene follows the model when its line explains at least this share of how its unspliced counts vary over the cells. Higher keeps fewer genes, those the model fits best.',
});

/** The matrix of spliced counts; its Automatic is of the pair (`candidates.js` `matrixRead`). */
export const SPLICED_OPTION = Object.freeze({
  ...MATRIX_OPTION, automatic: 'spliced', label: 'Spliced counts',
  defaultText: 'The layer named spliced (or mature)',
  means: 'X, raw or layer:<name> (null: the layer named spliced, or mature, where its unspliced pair is there).',
  help: 'The matrix of spliced (mature) counts. Left to Automatic, the layer spliced beside a layer unspliced, or mature beside nascent.',
});

/** The matrix of unspliced counts. */
export const UNSPLICED_OPTION = Object.freeze({
  ...MATRIX_OPTION, key: 'unspliced', automatic: 'unspliced', label: 'Unspliced counts',
  defaultText: 'The layer named unspliced (or nascent)',
  means: 'X, raw or layer:<name> (null: the layer named unspliced, or nascent, where its spliced pair is there).',
  help: 'The matrix of unspliced (nascent) counts, on the genes of the spliced ones. Left to Automatic, the layer unspliced beside a layer spliced, or nascent beside mature.',
});

/** The inputs that read the layers, and the genes of them, made first where the dataset marks none. */
export const LAYER_INPUTS = Object.freeze([
  Object.freeze({ role: 'matrix', kind: 'expression', option: 'matrix' }),
  Object.freeze({ role: 'unspliced', kind: 'expression', option: 'unspliced', beside: 'matrix' }),
]);
export const FITTED_GENES_INPUT = Object.freeze({
  role: 'genes', kind: 'genes', option: 'genes', makes: { method: 'highly-variable-genes', output: 'highly_variable', pass: ['cells', 'matrix'] },
});

/** The words of what the layers and the genes refuse. */
export const LAYER_REFUSALS = Object.freeze({
  'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} missing (not a number), so ${countNoun(count, 'its cell has', 'their cells have')} no total to be scaled by: choose another matrix (Spliced counts, Unspliced counts).`,
  'no-genes': ({ genes }) => `The gene selection marks ${genes === 0 ? 'no gene' : 'one gene'}, and a direction is over two or more: choose another (Gene selection).`,
  negative: ({ layer, count }) => `The ${layer === 'matrix' ? 'spliced' : 'unspliced'} matrix holds ${formatCountOf(count, 'value')} under 0, which no count is: choose the counts themselves (${layer === 'matrix' ? 'Spliced counts' : 'Unspliced counts'}), not values scaled from them.`,
  'no-velocity-genes': ({ genes }) => `${genes === 0 ? 'No gene follows' : 'One gene alone follows'} the balance of unspliced and spliced counts on the cells here, so no cell has a direction: choose more cells (Cells), another gene selection, or check that Spliced counts and Unspliced counts name the right layers.`,
});

/** The same on a status line, by the refusal's code. */
export const LAYER_REFUSAL_LINES = Object.freeze({
  'no-genes': () => 'Too few genes selected',
  negative: () => 'Counts below 0',
  'no-velocity-genes': () => 'No genes follow the model',
});

/** The numbers of the fit in a summary: what was fitted, then what was taken of it. */
export const FITTED_SUMMARY = Object.freeze([
  Object.freeze({ key: 'genes', label: 'Genes fitted', type: 'integer' }),
  Object.freeze({ key: 'velocity_genes', label: 'Genes that follow the model', type: 'integer' }),
  Object.freeze({ key: 'unspliced', label: 'Unspliced share', type: 'number' }),
]);
export const TAKEN_SUMMARY = Object.freeze([
  Object.freeze({ key: 'r2_least', label: 'Smallest fit r² taken', type: 'number' }),
  Object.freeze({ key: 'lowered', label: 'Smallest fit lowered', type: 'boolean' }),
]);

/** Fewer velocity genes than this, or a smaller share of unspliced molecules, and a note says what a direction is worth. */
const FEW_GENES = 50;
const FEW_UNSPLICED = 0.05;

/** A share of the molecules as a percent, two figures. */
export const sharePercent = share => formatPercent(100 * share, { figures: 2 });

/**
 * What a run says of a weak fit: `are`, what its directions are then
 * ("the arrows are guesses").
 *
 * @param {{lowered: boolean, velocity_genes: number, unspliced: number}} summary
 * @param {string} are
 * @returns {string[]}
 */
export const fitNotes = (summary, are) => [
  summary.lowered ? `Fewer than two genes fit as well as asked (Smallest fit r²), so the best-fitted fifth were taken: ${are}.`
    : summary.velocity_genes < FEW_GENES ? `Only ${formatCountOf(summary.velocity_genes, 'gene')} ${countNoun(summary.velocity_genes, 'follows', 'follow')} the model: ${are}.` : null,
  summary.unspliced < FEW_UNSPLICED ? `${sharePercent(summary.unspliced)} of the molecules are unspliced: hardly any signal of a change.` : null,
].filter(sentence => sentence !== null);

/** The models as a sentence names them, by the name scVelo gives each. */
const MODEL_WORDS = Object.freeze({ stochastic: 'stochastic', steady_state: 'steady-state' });
export const modelWords = params => MODEL_WORDS[params.mode] ?? MODEL_WORDS.stochastic;

/** The two layers of counts a step read, in its sentence: " from layers['spliced'] and layers['unspliced']"; nothing before the run found them. */
export function layersWords(params, quote = PLAIN_QUOTE) {
  const layers = [params.matrix, params.unspliced].filter(name => typeof name === 'string').map(name => matrixNamed(name, quote));
  return layers.length === 0 ? '' : ` from ${layers.join(' and ')}`;
}

/**
 * The lines of scVelo's velocities on the layers a run read, in `velocity`,
 * a copy of the cells and genes read: the layers under scVelo's names and
 * scaled, the graph under scanpy's, the averages and the fit.
 *
 * @param {Object} params - The recipe's
 * @param {Object} read - What the run read, by role
 * @param {{near?: (graph: string, data: string) => string[], named?: string}} [of] - `near`: the lines that give the
 *   copy its nearest cells' distances, of a method that reads them, from the graph's key and what the copy is of;
 *   `named`: the arguments that name the velocity
 * @returns {{lines: string[], data: string}} `data`: the object they are a copy of
 */
export function velocityCode(params, read, { near = () => [], named = '' } = {}) {
  const { before, data } = matrixCode(params, read);
  const genes = read.genes?.key ?? params.genes ?? 'highly_variable';
  const lines = [...firstCode('sc.pp.highly_variable_genes', `var[${pythonLiteral(genes)}]`, read.genes), ...before, 'import scvelo as scv', `velocity = ${data}.copy()`];
  // scVelo reads the layers by its own names, and scales each cell of both to the layer's median total over every gene.
  for (const [role, layer] of [['matrix', 'spliced'], ['unspliced', 'unspliced']]) {
    const from = read[role] === undefined ? params[role] ?? `layer:${layer}` : matrixValue(/** @type {any} */ (read[role]));
    if (from !== `layer:${layer}`) lines.push(`velocity.layers[${pythonLiteral(layer)}] = ${from.startsWith('layer:') ? `velocity.layers[${pythonLiteral(from.slice('layer:'.length))}]` : 'velocity.X'}.copy()`);
  }
  lines.push('scv.pp.normalize_per_cell(velocity, enforce=True)', `velocity = velocity[:, velocity.var[${pythonLiteral(genes)}]].copy()`);
  // scVelo reads a graph and its distances by scanpy's usual keys.
  const graph = read.graph?.key ?? params.graph ?? 'connectivities';
  if (graph !== 'connectivities') lines.push(`velocity.obsp["connectivities"] = velocity.obsp[${pythonLiteral(graph)}]`);
  // The genes are chosen: scVelo would leave out those of them the selection called highly_variable does not hold (it reads False as True).
  const chosen = genes === 'highly_variable' ? '' : ', use_highly_variable=None';
  lines.push(
    ...near(graph, data),
    `velocity.uns["neighbors"] = ${recordCode('velocity', 'connectivities', 'distances')}`,
    'scv.pp.moments(velocity, n_pcs=None, n_neighbors=None)',
    `scv.tl.velocity(velocity, mode=${pythonLiteral(params.mode)}, min_r2=${pythonLiteral(params.min_r2)}${chosen}${named})`,
  );
  return { lines, data };
}

/** The papers of a velocity from spliced and unspliced counts, and of the stochastic model. */
export const VELOCITY_CITES = Object.freeze([
  Object.freeze({ text: 'La Manno, G. et al. RNA velocity of single cells. Nature 560, 494-498 (2018).', doi: '10.1038/s41586-018-0414-6' }),
  Object.freeze({ text: 'Bergen, V. et al. Generalizing RNA velocity to transient cell states through dynamical modeling. Nat. Biotechnol. 38, 1408-1414 (2020).', doi: '10.1038/s41587-020-0591-3' }),
]);
