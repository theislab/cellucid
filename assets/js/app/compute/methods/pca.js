/**
 * @fileoverview The method `pca`: the principal components of the selected
 * genes, as scanpy's `pp.pca`. Its words; its numbers are
 * `../kernels/pca.js`.
 *
 * @module app/compute/methods/pca
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf, formatPercent } from '../../../utils/format-units.js';
import {
  AUTOMATIC_VALUES, COMPONENTS_OPTION, COMPONENT_CITE, COMPONENT_RECORDED, COMPONENT_REFUSALS, COMPONENT_SUMMARY, GENES_INPUT, GENES_OPTIONS, VALUES_SAID,
  VALUE_CHOICES, VARIANCE_DIAGNOSTIC, componentNotes, genesCode, log1pCode,
} from './components.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { CLR_CITE, ESTIMATED_COUNTS_SENTENCE, MATRIX_OPTION, SEED_OPTION, TOTALS_REFUSALS, askedWords, featureNoun, markedWords, ruledOutWithoutCounts } from './shared.js';

/** What a recipe's components are of, inside its sentence (`components.js` `VALUES_SAID`), Pearson residuals beside. */
const PCA_VALUES_SAID = Object.freeze({ ...VALUES_SAID, pearson_residuals: () => ' of Pearson residuals' });

/** The name of a result when none is given, and the keys scanpy writes under it. */
const USUAL_NAME = 'pca';
const USUAL_KEYS = Object.freeze({ latent: 'X_pca', loadings: 'PCs', record: 'pca' });
/** scanpy's overdispersion of Pearson residuals. */
const USUAL_THETA = 100;

/** Whether the values a recipe computes from are Pearson residuals. */
const pearson = params => params.values === 'pearson_residuals';

export const PCA = defineMethod({
  id: 'pca',
  family: 'prepare',
  scanpy: 'pp.pca',
  reference: params => ({ package: 'scanpy', function: pearson(params) ? 'experimental.pp.normalize_pearson_residuals_pca' : 'pp.pca' }),
  title: 'PCA',
  does: 'principal components of the selected genes\' log-normalized values',
  writes: 'obsm X_pca, varm PCs, uns pca',
  version: 3,
  tip: 'Reduces the selected genes to 50 principal components, the latent space neighbors, UMAP and clustering are computed from when the dataset has none. The values are log-normalized from the counts and centered, not scaled, as Single-cell Best Practices advises. The result\'s plot shows how much of the variance each component explains, not how many components to use.',
  options: [
    COMPONENTS_OPTION,
    ...GENES_OPTIONS,
    {
      key: 'values', kind: 'select', label: 'Values', default: 'auto', advanced: true, scanpy: null,
      choices: [
        VALUE_CHOICES.auto,
        VALUE_CHOICES.log1p,
        { value: 'pearson_residuals', label: 'Pearson residuals', unusable: ruledOutWithoutCounts },
        VALUE_CHOICES.stored,
      ],
      help: `What the components are computed from. ${AUTOMATIC_VALUES} Pearson residuals model the counts instead of normalizing them.`,
    },
    {
      key: 'zero_center', kind: 'boolean', label: 'Center each gene', default: true, advanced: true, scanpy: 'zero_center',
      help: 'Take each gene\'s mean out before the components are computed, as principal components are defined. Off, the components are of the values as they are (scanpy\'s truncated SVD), which keeps the first component close to the mean.',
    },
    {
      key: 'scale', kind: 'boolean', label: 'Scale each gene', default: false, advanced: true, scanpy: null,
      help: 'Divide each gene by its standard deviation, so every gene weighs the same whatever its spread. Off by default, as Single-cell Best Practices advises: scaling lifts genes that only vary by noise. A gene that never varies is left as it is.',
    },
    {
      key: 'theta', kind: 'number', min: 0, label: 'Overdispersion', default: USUAL_THETA, advanced: true, scanpy: 'theta', when: pearson,
      help: 'The overdispersion of the negative binomial the Pearson residuals are of: larger is closer to a Poisson. 100 is scanpy\'s and Lause et al.\'s choice.',
    },
    {
      key: 'clip', kind: 'number', min: 0, nullable: true, label: 'Clip residuals at', default: null, advanced: true, scanpy: 'clip', when: pearson,
      defaultText: 'Square root of the cells',
      help: 'The largest magnitude a Pearson residual keeps. Left blank, the square root of the number of cells, as scanpy clips them.',
    },
    MATRIX_OPTION,
    SEED_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    GENES_INPUT,
  ],
  outputs: [
    { role: 'latent', structure: 'obsm.latent', final: false },
    { role: 'loadings', structure: 'varm.loadings', final: false },
    { role: 'record', structure: 'uns.decomposition', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    // scanpy's keys: with no name given `X_pca`, `PCs` and `pca`; a name is the key in all three.
    keys: (base, given) => (!given && base === USUAL_NAME ? { ...USUAL_KEYS } : { latent: base, loadings: base, record: base }),
  },
  refusals: {
    ...TOTALS_REFUSALS,
    'needs-counts': () => 'Log-normalized values and Pearson residuals are made from counts, and this matrix holds values that are not counts: read it as stored, or choose a matrix of counts.',
    ...COMPONENT_REFUSALS,
  },
  recorded: COMPONENT_RECORDED,
  summary: [...COMPONENT_SUMMARY, { key: 'estimated', label: 'Estimated counts', type: 'boolean', when: params => params.estimated === true && pearson(params) }],
  notes: summary => [...componentNotes(summary), ...(summary.estimated === true ? [ESTIMATED_COUNTS_SENTENCE] : [])],
  diagnostics: [VARIANCE_DIAGNOSTIC],
  describe: (params, outcome) => (typeof outcome?.components === 'number' ? `PCA: ${formatCountOf(outcome.components, 'component')}` : 'Computed PCA'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.components === 'number'
      ? `: ${formatCountOf(outcome.components, 'component')}${askedWords(outcome.components, params.n_comps)} of ${formatCountOf(outcome.genes, featureNoun(params))}${markedWords(params.mask_var, quote)}, ${formatPercent(outcome.explained * 100, 1)} of the variance`
      : '';
    return `Computed PCA${PCA_VALUES_SAID[params.values]?.(params) ?? ''}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer, layerName } = matrixCode(params, read);
    const args = [data, `n_comps=${params.n_comps}`];
    // The genes the run read; none marked is every gene.
    const { genes, first, marks } = genesCode(params, read, data);
    const mask = `mask_var=${pythonLiteral(genes)}`;
    const lines = [...first, ...before, ...marks];
    if (pearson(params)) {
      // scanpy's Pearson recipe reads X and writes X_pca; what it hands on to pp.pca is kwargs_pca.
      args.push(`theta=${params.theta}`);
      if (params.clip !== null && params.clip !== undefined) args.push(`clip=${params.clip}`);
      args.push(mask, `random_state=${params.random_state}`);
      if (params.zero_center === false) args.push('kwargs_pca={"zero_center": False}');
      // It takes no layer: a layer read is put where its call reads it.
      if (layerName !== null) lines.push(`${data}.X = ${data}.layers[${pythonLiteral(layerName)}].copy()`);
      return [...lines, `sc.experimental.pp.normalize_pearson_residuals_pca(${args.join(', ')})`].join('\n');
    }
    args.push(mask);
    if (params.zero_center === false) args.push('zero_center=False');
    args.push(...layer, `random_state=${params.random_state}`);
    if (params.key_added !== null && params.key_added !== undefined) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    lines.push(...log1pCode(params, data, layer));
    if (params.scale === true) lines.push(`sc.pp.scale(${[data, ...layer].join(', ')})`);
    lines.push(`sc.pp.pca(${args.join(', ')})`);
    return lines.join('\n');
  },
  cite: [
    ...COMPONENT_CITE,
    { text: 'Lause, J., Berens, P. & Kobak, D. Analytic Pearson residuals for normalization of single-cell RNA-seq UMI data. Genome Biol. 22, 258 (2021).', doi: '10.1186/s13059-021-02451-7', when: pearson },
    CLR_CITE,
  ],
  differsFromReference: [
    'The components are found by randomized block Krylov iteration, not ARPACK; against scanpy\'s ARPACK the subspace overlaps above 0.9999 and each cell keeps over 99.5% of its 15 nearest neighbors.',
    'Each component\'s sign makes its largest loading positive, as scikit-learn does since 1.5.',
    'The number of components follows the data (one fewer than the cells and than the genes) where scanpy refuses.',
    'varm[\'PCs\'] is float32, and 0 for a gene outside the selection.',
    'uns[\'pca\'] also keeps each gene\'s mean the values were centered by (mean) and, when scaled, the standard deviation they were divided by (std; 1 for a gene that never varies, as pp.scale keeps it), float32 and NaN outside the selection, so other cells can be projected onto the components; scanpy\'s record keeps neither.',
    'Pearson residuals are of each cell\'s total over every gene of the matrix, not over the selected genes, and are never stored as a dense matrix.',
    'The values are not scaled unless asked, and scaling never clips (scanpy\'s max_value is not offered).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
