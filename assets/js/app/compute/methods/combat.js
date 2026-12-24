/**
 * @fileoverview The method `combat`: the principal components of the
 * selected genes with the batches' differences in each gene's mean and
 * spread evened out, as scanpy's `pp.combat` then `pp.pca`. Its words; its
 * numbers are `../kernels/combat.js`.
 *
 * What it writes beside the components are two small tables of the genes,
 * from which the corrected matrix is `X · scale + shift`: the matrix itself
 * is dense, every cell by every gene, and is neither made nor stored.
 *
 * @module app/compute/methods/combat
 */

import { PLAIN_QUOTE, listNames, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatNames, formatPercent } from '../../../utils/format-units.js';
import {
  AUTOMATIC_VALUES, COMPONENTS_OPTION, COMPONENT_CITE, COMPONENT_RECORDED, COMPONENT_REFUSALS, COMPONENT_SUMMARY, GENES_INPUT, GENES_OPTIONS, VALUES_SAID,
  VALUE_CHOICES, VARIANCE_DIAGNOSTIC, componentNotes, genesCode, log1pCode,
} from './components.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { BATCH_REFUSALS, BATCH_REFUSAL_LINES, CLR_CITE, MATRIX_OPTION, SEED_OPTION, TOTALS_REFUSALS, askedWords, featureNoun, markedWords } from './shared.js';

/** The name of a result when none is given, and the keys written under it. */
const USUAL_NAME = 'pca_combat';
const USUAL_KEYS = Object.freeze({ latent: 'X_pca_combat', loadings: 'PCs_combat', record: 'pca_combat', scale: 'combat_scale', shift: 'combat_shift' });

/** The labels of its two fields, as a refusal names where to change them. */
const BATCH_LABEL = 'Batch field';
const KEPT_LABEL = 'Keep differences between';

/** The variable a method's lines correct in: a copy, so the expression of the dataset stays as it is. */
const CORRECTED = 'corrected';

export const COMBAT = defineMethod({
  id: 'combat',
  family: 'integration',
  scanpy: 'pp.combat',
  title: 'ComBat',
  does: 'principal components with each gene\'s mean and spread evened out between batches',
  writes: 'obsm X_pca_combat, varm PCs_combat, combat_scale and combat_shift, uns pca_combat',
  version: 3,
  tip: 'Fits each gene\'s mean and spread in each batch and evens them out, then computes components of the corrected values, which the next neighbors, UMAP and clusters read. It assumes the batches hold the same kinds of cells: where they do not, it takes part of that difference out too, unless the field that says it is named under Keep differences between. Expression values stay as they are: colors, tests and plots read them uncorrected, for the corrected matrix is not kept. Two small tables, combat_scale and combat_shift, rebuild it in Python or R.',
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, label: BATCH_LABEL, default: null, scanpy: 'key',
      defaultText: 'Not chosen: a batch field is needed',
      means: 'The categorical obs key of the batches (a donor, a sample, a run); required.',
      help: 'The field that says which batch each cell is of: a donor, a sample, a sequencing run. In every gene, the batches\' means and spreads are evened out, and the components are made of the values so corrected. Those values are not kept: the expression stays as it is.',
    },
    {
      key: 'covariates', kind: 'labelings', automatic: 'none', label: KEPT_LABEL, default: null, scanpy: 'covariates',
      defaultText: 'None',
      means: 'Categorical obs keys whose differences are kept (a condition, cell types; null: none).',
      help: 'Fields whose differences stay in the values: a condition, the cell types. Without them, a difference between conditions goes with the batches\' wherever the batches hold them in different shares. A field that follows the batches, each batch of one condition, cannot be told apart from them and is refused.',
    },
    COMPONENTS_OPTION,
    ...GENES_OPTIONS,
    {
      key: 'values', kind: 'select', label: 'Values', default: 'auto', advanced: true, scanpy: null,
      choices: [VALUE_CHOICES.auto, VALUE_CHOICES.log1p, VALUE_CHOICES.stored],
      help: `What is corrected. ${AUTOMATIC_VALUES} ComBat takes values that are spread about evenly around their mean, as log-normalized ones are, never counts.`,
    },
    // scanpy's ComBat takes no layer: the lines put a layer read where its call reads it.
    { ...MATRIX_OPTION, scanpy: null },
    SEED_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    GENES_INPUT,
    { role: 'batch', kind: 'labeling', option: 'batch_key', batches: true },
    { role: 'covariates', kind: 'labelings', option: 'covariates', none: 'no field' },
  ],
  outputs: [
    { role: 'latent', structure: 'obsm.latent', final: false, mapped: 'replace' },
    { role: 'loadings', structure: 'varm.loadings', final: false },
    { role: 'record', structure: 'uns.decomposition', final: false },
    { role: 'scale', structure: 'varm.table', final: false },
    { role: 'shift', structure: 'varm.table', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    // As PCA's: with no name given its own keys; a name is the key of the components, and starts the tables'.
    keys: (base, given) => (!given && base === USUAL_NAME ? { ...USUAL_KEYS } : { latent: base, loadings: base, record: base, scale: `${base}_scale`, shift: `${base}_shift` }),
  },
  refusals: {
    ...TOTALS_REFUSALS,
    'needs-counts': () => 'Log-normalized values are made from counts, and this matrix holds values that are not counts: read it as stored, or choose a matrix of counts.',
    ...COMPONENT_REFUSALS,
    ...BATCH_REFUSALS,
    'needs-batch': () => `ComBat needs a batch field: name one in ${BATCH_LABEL}.`,
    'batch-kept': ({ field }) => `${quoteName(field)} is the batch field, whose differences are what is taken out: leave it out of ${KEPT_LABEL}.`,
    'cells-without-covariate': ({ field, cells }) => `${formatCountOf(cells, 'cell')} ${countNoun(cells, 'has', 'have')} no value in ${quoteName(field)}, whose differences are to be kept: leave ${countNoun(cells, 'it', 'them')} out (Cells, the categories of ${quoteName(field)}), or leave the field out of ${KEPT_LABEL}.`,
    'covariate-follows-batches': ({ batch, fields }) => `${listNames(fields)} ${fields.length === 1 ? 'follows' : 'together follow'} the batches of ${quoteName(batch)}: some batches share no value of ${fields.length === 1 ? 'it' : 'them'} with the others, so the difference to keep cannot be told apart from the one to take out. Leave ${fields.length === 1 ? 'it' : 'one'} out of ${KEPT_LABEL}, or choose another batch field.`,
    'batches-without-totals': ({ cells }) => `Once the cells with no counts are left out, ${formatCountOf(cells, 'cell')} remain and a batch has fewer than two of them, or no longer shares a value of the fields kept with the others: choose cells that have counts (Cells), or another batch field.`,
    'genes-that-vary': ({ genes, vary }) => `Of the ${formatCountOf(genes, 'gene')} read, ${vary === 0 ? 'none varies' : 'only one varies'} within the batches: ComBat learns the batches' differences from many genes. Choose a gene selection that marks more.`,
    'batch-that-never-varies': ({ cells }) => `In a batch of ${formatCountOf(cells, 'cell')} every gene read has the same spread, so there is nothing to learn its correction from: leave that batch out (Cells), or choose another batch field or gene selection.`,
  },
  refusalLines: {
    ...BATCH_REFUSAL_LINES,
    'cells-without-covariate': ({ cells }) => `${formatCountOf(cells, 'cell')} ${countNoun(cells, 'lacks', 'lack')} a kept field`,
    'covariate-follows-batches': ({ fields }) => (fields.length === 1 ? 'A kept field follows batches' : 'Kept fields follow batches'),
  },
  recorded: COMPONENT_RECORDED,
  summary: [
    { key: 'batches', label: 'Batches corrected', type: 'integer' },
    ...COMPONENT_SUMMARY,
    { key: 'unvarying', label: 'Genes that never vary', type: 'integer' },
    { key: 'iterations', label: 'Most fitting rounds', type: 'integer' },
  ],
  notes: summary => [
    'The corrected values are not kept: colors, tests and plots read the expression as it was.',
    ...componentNotes(summary),
    summary.unvarying > 0 ? `${formatCountOf(summary.unvarying, 'gene')} ${countNoun(summary.unvarying, 'never varies', 'never vary')} within the batches, and ${countNoun(summary.unvarying, 'takes', 'take')} no part in what the batches' differences are learned from.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [VARIANCE_DIAGNOSTIC],
  describe: (params, outcome) => (typeof outcome?.batches === 'number' ? `ComBat: ${formatCountOf(outcome.batches, 'batch', 'batches')}` : 'ComBat'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const kept = params.covariates === null || params.covariates === undefined ? '' : `, keeping the differences between ${formatNames(params.covariates.map(field => quote.bare(field)))}`;
    const made = typeof outcome?.components === 'number'
      ? `: ${formatCountOf(outcome.components, 'component')}${askedWords(outcome.components, params.n_comps)} of ${formatCountOf(outcome.genes, featureNoun(params))}${markedWords(params.mask_var, quote)} over ${formatCountOf(outcome.batches, 'batch', 'batches')}, ${formatPercent(outcome.explained * 100, 1)} of the variance`
      : '';
    return `Corrected the batches of ${quote.bare(String(params.batch_key))} with ComBat${kept}, and computed PCA${VALUES_SAID[params.values]?.(params) ?? ''}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layerName } = matrixCode(params, read);
    const { genes, first, marks } = genesCode(params, read, data);
    const kept = params.covariates === null || params.covariates === undefined ? [] : [`covariates=${JSON.stringify(params.covariates)}`];
    const given = params.key_added ?? null;
    return [
      ...first, ...before, ...marks,
      `${CORRECTED} = ${data}.copy()`,
      ...(layerName === null ? [] : [`${CORRECTED}.X = ${CORRECTED}.layers[${pythonLiteral(layerName)}].copy()`]),
      ...log1pCode(params, CORRECTED),
      ...(genes === null ? [] : [`${CORRECTED} = ${CORRECTED}[:, ${CORRECTED}.var[${pythonLiteral(genes)}]].copy()`]),
      `sc.pp.combat(${[CORRECTED, `key=${pythonLiteral(params.batch_key)}`, ...kept].join(', ')})`,
      `sc.pp.pca(${[CORRECTED, `n_comps=${params.n_comps}`, 'mask_var=None', `random_state=${params.random_state}`, ...(given === null ? [] : [`key_added=${pythonLiteral(given)}`])].join(', ')})`,
      `${data}.obsm[${pythonLiteral(given ?? USUAL_KEYS.latent)}] = ${CORRECTED}.obsm[${pythonLiteral(given ?? 'X_pca')}]`,
    ].join('\n');
  },
  cite: [
    { text: 'Johnson, W. E., Li, C. & Rabinovic, A. Adjusting batch effects in microarray expression data using empirical Bayes methods. Biostatistics 8, 118-127 (2007).', doi: '10.1093/biostatistics/kxj037' },
    ...COMPONENT_CITE,
    CLR_CITE,
  ],
  differsFromReference: [
    'The corrected matrix is not made: within a batch (and one combination of the fields kept) ComBat\'s correction of a gene is a straight line, so each gene\'s lines are computed from its means and spreads, and the components are of the values as each line corrects them. varm[\'combat_scale\'] (a column a batch) and varm[\'combat_shift\'] (a column a batch, or a batch and its values of the fields kept) hold the lines, float32 and NaN for a gene that was not read.',
    'A gene that never varies within the batches takes no part in the priors and the iteration. In scanpy one such gene ends the iteration of every batch after its first pass.',
    'A field kept that repeats part of another (cell types beside their lineage) is fitted once, where scanpy inverts a matrix that has no inverse; one that follows the batches is refused.',
    'Fields kept are categorical; scanpy\'s numeric covariates are not offered.',
    'The components are those of the method PCA: found by randomized block Krylov iteration, not ARPACK, each one\'s sign making its largest loading positive, their number one fewer than the cells and than the genes at most.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
