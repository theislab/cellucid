/**
 * @fileoverview The method `mixscape`: which cells of each perturbation of a
 * screen are perturbed, and which only carry its guide, as pertpy's
 * `Mixscape` (Papalexi et al. 2021). Its words; its numbers are
 * `../kernels/mixscape.js`.
 *
 * @module app/compute/methods/mixscape
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { CLR_CITE, CONTROL_OPTION, SCORE_VALUES_OPTION, MAPPED_MATRIX_OPTION, PROTEIN_REFUSALS, SCREEN_REFUSALS, controlCode, controlWords, scoreValuesCode, scoreValuesSaid } from './shared.js';

/** pertpy's defaults. */
const USUAL = Object.freeze({ n_neighbors: 20, n_dims: 15, min_de_genes: 5, logfc_threshold: 0.25, pval_cutoff: 0.05, perturbation_type: 'KO' });

/** The column of the classes, whose name begins the others', and the table of the perturbations. */
const USUAL_NAME = 'mixscape_class';
const USUAL_TABLE = 'mixscape';

/** The control's cells below which its own spread is told roughly, so a note says so. */
const CONTROL_FEW = 100;

const split = params => params.split_by !== false;

export const MIXSCAPE = defineMethod({
  id: 'mixscape',
  family: 'perturbation',
  scanpy: null,
  reference: () => ({ package: 'pertpy', function: 'tl.Mixscape' }),
  title: 'perturbed cells',
  does: 'which cells of each perturbation of a screen are perturbed and which escaped it (Mixscape), with the share of perturbed cells of each',
  writes: 'obs mixscape_class (STAT1 KO, STAT1 NP, NT), mixscape_class_global (KO, NP, NT) and mixscape_class_p_ko, uns mixscape (a row a perturbation, the most cells perturbed first: its cells, the genes it changes, its perturbed cells and their share), uns mixscape_params',
  version: 1,
  tip: 'A cell that carries a guide is not always changed by it. Each cell is compared with the control\'s cells most like it, which takes out the cell cycle and the replicate; the genes the perturbation changes then say how far the cell went from the control toward the perturbation\'s other cells, and a mixture of two groups tells the perturbed (KO) from those that escaped (NP). A perturbation that changes too few genes has no perturbed cells. The perturbed cells were chosen by the genes they change, so a test of them against the control finds those genes too readily: read its p-values as a ranking.',
  options: [
    CONTROL_OPTION,
    {
      key: 'split_by', kind: 'labeling', automatic: 'sample', explicitNone: { label: 'No replicates', means: 'every cell is compared with the control\'s cells of any replicate' },
      label: 'Replicates', default: null, scanpy: null,
      defaultText: 'The sample field, else none',
      means: 'A categorical obs key (null: the sample field by its name, else none), or false for no replicates.',
      help: 'The field that says which replicate, donor or batch each cell is of. A cell is compared with the control\'s cells of its own replicate only, so what differs between replicates is not taken for an effect. Left to Automatic, the field the data names as its sample. A replicate with fewer than 2 cells of the control has nothing to compare with, and its cells get no class.',
    },
    {
      key: 'split_classes', kind: 'boolean', label: 'Classes in each replicate', default: false, advanced: true, scanpy: null, when: split,
      help: 'Finds the changed genes and the perturbed cells in each replicate on its own, not over all of them together. For replicates that respond differently, each with enough cells of every perturbation: a few dozen change too few genes to be told.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: null, advanced: true,
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'An obsm latent space (null: the mapped one, else the best ranked).',
      help: 'The obsm array the most alike cells of the control are found in. Left to Automatic, the latent space the data mapping names, else the best one by name, else a PCA made first.',
    },
    {
      key: 'n_dims', kind: 'number', integer: true, min: 1, label: 'Columns used', default: USUAL.n_dims, advanced: true, scanpy: null,
      help: 'How many of the latent space\'s first columns the cells are compared in (the first principal components); all of them where it has fewer.',
    },
    {
      key: 'n_neighbors', kind: 'number', integer: true, min: 1, label: 'Neighbors', default: USUAL.n_neighbors, advanced: true, scanpy: null,
      help: 'How many of the control\'s most alike cells each cell is compared with: their mean is what the cell would express had nothing been done to it. Fewer follow the cell\'s own state more closely, more are less noisy.',
    },
    {
      key: 'min_de_genes', kind: 'number', integer: true, min: 1, label: 'Min genes', default: USUAL.min_de_genes, advanced: true, scanpy: null,
      help: 'How many genes a perturbation must change against the control for its cells to be told apart, and how many cells must stay perturbed. With fewer, all its cells are called not perturbed (NP).',
    },
    {
      key: 'logfc_threshold', kind: 'number', min: 0, label: 'Min |log2FC|', default: USUAL.logfc_threshold, advanced: true, scanpy: null,
      help: 'How far a gene\'s mean must move, up or down, to be one the perturbation changes: 0.25 is a fifth more or less.',
    },
    {
      key: 'pval_cutoff', kind: 'number', above: 0, max: 1, label: 'Max adjusted p', default: USUAL.pval_cutoff, advanced: true, scanpy: null,
      help: 'The adjusted p of the Wilcoxon test under which a gene is one the perturbation changes.',
    },
    {
      key: 'perturbation_type', kind: 'text', label: 'Label of a perturbed cell', default: USUAL.perturbation_type, advanced: true, scanpy: null,
      help: 'What a perturbed cell is called after its perturbation: KO for a knockout, or KD for CRISPRi, OE for CRISPRa.',
    },
    SCORE_VALUES_OPTION,
    MAPPED_MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'rep', kind: 'latent', option: 'use_rep', makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
    { role: 'control', kind: 'categories', option: 'control', none: null },
    { role: 'split_by', kind: 'labeling', option: 'split_by', none: 'no replicates' },
  ],
  outputs: [
    { role: 'overall', structure: 'obs.labels', final: true, groups: 'names' },
    { role: 'classes', structure: 'obs.labels', final: true, groups: 'names' },
    { role: 'chance', structure: 'obs.numbers', final: true },
    { role: 'perturbations', structure: 'uns.table', final: true, by: 'control' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    argument: 'new_class_name',
    base: () => USUAL_NAME,
    keys: (base, given) => {
      const table = !given && base.startsWith(USUAL_NAME) ? `${USUAL_TABLE}${base.slice(USUAL_NAME.length)}` : base;
      return { overall: `${base}_global`, classes: base, chance: `${base}_p_ko`, perturbations: table, record: `${table}_params` };
    },
  },
  mostWhy: 'how many genes its perturbations change',
  refusals: {
    ...SCREEN_REFUSALS,
    ...PROTEIN_REFUSALS,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: read them as stored, or choose a matrix of counts.',
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} not a finite number, and a cell is told by its values: choose another matrix.`,
    'mixscape-negative': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} below 0, as z-scores are, and a mean of cells is taken of counts or logged values: choose one of those under Matrix (raw, or a layer).`,
    'mixscape-few-control': ({ cells, least }) => `The control has ${formatCountOf(cells, 'cell')} to compare with, and its spread is measured between ${least} at least: check more of its categories under Control, or choose more cells (Cells).`,
    'mixscape-no-replicate': ({ field, replicates, least }) => `${replicates === 1 ? 'The 1 replicate' : `None of the ${formatCountOf(replicates, 'replicate')}`} of ${quoteName(field)} ${replicates === 1 ? 'does not hold' : 'holds'} both ${formatCountOf(least, 'cell')} of the control and a cell of a perturbation: choose another field under Replicates, or No replicates.`,
    'mixscape-replicates-of-screen': ({ field }) => `${quoteName(field)} says what was done to each cell, and a replicate holds cells of the control beside the others: choose another field under Replicates, or No replicates.`,
    'mixscape-label': ({ label }) => (label === '' ? 'A perturbed cell has no label: type one under Label of a perturbed cell, such as KO.' : `${quoteName(label)} is what a cell that is not perturbed is called: type another label under Label of a perturbed cell, such as KO.`),
  },
  recorded: { dimensions: 'Columns compared', target_sum: 'Normalized to', totals: 'Cell totals' },
  summary: [
    { key: 'cells', label: 'Cells of a perturbation', type: 'integer' },
    { key: 'perturbed', label: 'Perturbed cells', type: 'integer' },
    { key: 'control_cells', label: 'Cells of the control', type: 'integer' },
    { key: 'perturbations', label: 'Perturbations', type: 'integer' },
    { key: 'found', label: 'With perturbed cells', type: 'integer' },
    { key: 'unchanged', label: 'With too few genes', type: 'integer' },
    { key: 'unfound', label: 'With too few cells', type: 'integer' },
    { key: 'replicates_left_out', label: 'Replicates left out', type: 'integer', when: split },
    { key: 'cells_left_out', label: 'Their cells', type: 'integer', when: split },
    { key: 'without', label: 'Cells of no category', type: 'integer' },
    { key: 'non_finite', label: 'Cells left out', type: 'integer' },
  ],
  notes: ({ control_cells: control, replicates_left_out: replicates, cells_left_out: apart, without, non_finite: nonFinite }) => [
    control < CONTROL_FEW ? `The control has ${formatCountOf(control, 'cell')}: the cells most like each other one, and their own spread, are told on few.` : null,
    replicates > 0 ? `${formatCountOf(replicates, 'replicate')} ${countNoun(replicates, 'has', 'have')} fewer than 2 cells of the control, or none of a perturbation: ${countNoun(replicates, 'its', 'their')} ${formatCountOf(apart, 'cell')} ${countNoun(apart, 'gets', 'get')} no class.` : null,
    without > 0 ? `${formatCountOf(without, 'cell')} of no category or replicate ${countNoun(without, 'is', 'are')} left out.` : null,
    nonFinite > 0 ? `${formatCountOf(nonFinite, 'cell')} with a latent value that is not finite ${countNoun(nonFinite, 'is', 'are')} left out.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'perturbed-cells', title: 'Perturbed cells of each', plot: 'barplot', reads: { elements: ['perturbations', 'record'] } },
  ],
  describe: () => 'Perturbed cells',
  answer: (params, { perturbations, found, perturbed, cells }) => (found === 0
    ? `No perturbed cells in ${formatCountOf(perturbations, 'perturbation')}`
    : `${formatPercent((100 * perturbed) / cells)} of cells perturbed, in ${formatCount(found)} of ${formatCountOf(perturbations, 'perturbation')}`
  ),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.perturbations === 'number' ? `: ${formatCount(outcome.found)} of ${formatCountOf(outcome.perturbations, 'perturbation')} ${countNoun(outcome.found, 'has', 'have')} some` : '';
    const as = typeof outcome?.name === 'string' && outcome.name !== USUAL_NAME ? ` as ${quote.bare(outcome.name)}` : '';
    const within = typeof params.split_by === 'string' ? `, within each ${quote.bare(params.split_by)}` : '';
    const near = typeof params.use_rep === 'string' ? `, against its neighbors in ${quote.bare(params.use_rep)}` : '';
    const values = scoreValuesSaid(params);
    return `Told the perturbed cells of each perturbation from ${controlWords(params.control, quote)}${near}${within}${values === '' ? '' : `, by expression${values}`}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${as}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer, layerName } = matrixCode(params, read);
    const { before: merged, groupby, contrast } = controlCode(params.control, data);
    const rep = read.rep?.key ?? params.use_rep ?? 'X_pca';
    const replicates = read.split_by?.key ?? (typeof params.split_by === 'string' ? params.split_by : null);
    const asked = keys => keys.filter(key => params[key] !== undefined && params[key] !== USUAL[key]).map(key => `${key}=${pythonLiteral(params[key])}`);
    const dimensions = params.dimensions ?? params.n_dims;
    const signature = [
      data, groupby, contrast, ...(replicates === null ? [] : [`split_by=${pythonLiteral(replicates)}`]),
      `use_rep=${pythonLiteral(rep)}`, ...asked(['n_neighbors']), ...(dimensions === undefined || dimensions === USUAL.n_dims ? [] : [`n_dims=${dimensions}`]),
    ];
    const classes = [
      data, groupby, contrast, "layer='X_pert'", ...(params.split_classes === true && replicates !== null ? [`split_by=${pythonLiteral(replicates)}`] : []),
      ...asked(['min_de_genes', 'logfc_threshold', 'pval_cutoff', 'perturbation_type']),
      ...(typeof params.key_added === 'string' ? [`new_class_name=${pythonLiteral(params.key_added)}`] : []),
    ];
    return [
      ...before, ...scoreValuesCode(params, data, layer), ...merged,
      // Both of pertpy's steps read X.
      ...(layerName === null ? [] : [`${data}.X = ${data}.layers[${pythonLiteral(layerName)}].copy()`]),
      'mixscape = pt.tl.Mixscape()',
      `mixscape.perturbation_signature(${signature.join(', ')})`,
      `mixscape.mixscape(${classes.join(', ')})`,
    ].join('\n');
  },
  cite: [
    { text: 'Papalexi, E. et al. Characterizing the molecular regulation of inhibitory immune checkpoints with multimodal single-cell screens. Nat. Genet. 53, 322-331 (2021).', doi: '10.1038/s41588-021-00778-2' },
    { text: 'Heumos, L. et al. Pertpy: an end-to-end framework for perturbation analysis. Nat. Methods 23, 350-359 (2026).', doi: '10.1038/s41592-025-02909-7' },
    CLR_CITE,
  ],
  differsFromReference: [
    'The most alike cells of the control are found exactly; pertpy finds them approximately (PyNNDescent), and its classes move a little with them.',
    'The mixture starts from the means of the control\'s cells and of the perturbation\'s; pertpy draws its start at random, so its classes move with the seed. There is no seed here.',
    'A perturbation\'s cells that are not perturbed are always named by it (STAT1 NP); pertpy names those plain NP where fewer than Min genes cells stay perturbed.',
    'uns mixscape is a table of the perturbations; pertpy keeps there each cell\'s place between the two groups at the first step.',
    'The chance is written as mixscape_class_p_ko whatever a perturbed cell is called; pertpy ends the name with that label. It is a 32-bit number.',
    'Several categories can be one control, called control; pertpy reads one.',
    'Cells with no category, of no replicate or of one with fewer than 2 cells of the control, or with a latent value that is not finite, have no class and are read by no test; pertpy refuses them or gives them one.',
    'Automatic values of a matrix of counts are normalized and log1p taken; pertpy reads X as stored, whatever it holds.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
