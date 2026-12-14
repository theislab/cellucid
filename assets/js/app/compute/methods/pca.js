/**
 * @fileoverview The method `pca`: the principal components of the selected
 * genes, as scanpy's `pp.pca`. Its words; its numbers are
 * `../kernels/pca.js`.
 *
 * @module app/compute/methods/pca
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { PCA_KERNEL } from '../kernels/pca.js';
import { cellsWords, defineMethod, normalizedWords, pythonLiteral, targetSumArgument } from './define-method.js';
import { firstCode, matrixCode } from './lines.js';
import { MATRIX_OPTION, SEED_OPTION, ruledOutWithoutCounts } from './shared.js';

/**
 * What a recipe's components are of, inside its sentence, by the values it
 * resolved (Automatic before a run says nothing yet): log-normalised values
 * with the total they are normalized to (`normalizedWords`), Pearson
 * residuals, or the values as stored.
 */
const VALUES_SAID = Object.freeze({
  log1p: params => ` of values ${normalizedWords(params.target_sum)} · log1p`,
  pearson_residuals: () => ' of Pearson residuals',
  stored: () => ' of the values as stored',
});

/** The name of a result when none is given, and the keys scanpy writes under it. */
const USUAL_NAME = 'pca';
const USUAL_KEYS = Object.freeze({ latent: 'X_pca', loadings: 'PCs', record: 'pca' });
/** The components scanpy computes when told none. */
const USUAL_COMPONENTS = 50;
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
  does: 'principal components of the selected genes\' log-normalised values',
  writes: 'obsm X_pca, varm PCs, uns pca',
  tip: 'Reduces the selected genes to 50 principal components, the latent space neighbors, UMAP and clustering are computed from when the dataset has none. The values are log-normalised from the counts and centred, not scaled, as Single-cell Best Practices advises; the plot of the variance each component explains shows how many carry structure.',
  options: [
    {
      key: 'n_comps', kind: 'number', integer: true, min: 1, label: 'Components', default: USUAL_COMPONENTS, scanpy: 'n_comps',
      help: 'How many principal components to compute. They are capped at one fewer than the cells and than the genes the selection marks, where scanpy would refuse; the result says how many it holds.',
    },
    {
      key: 'use_mask', kind: 'boolean', label: 'Only the selected genes', default: true, scanpy: null,
      help: 'Compute the components of the genes a gene selection marks (highly variable genes), as Single-cell Best Practices advises. Off, every gene of the matrix is used, which is slower and lets genes that only add noise in.',
    },
    {
      key: 'mask_var', kind: 'genes', label: 'Gene selection', default: null, scanpy: 'mask_var', when: params => params.use_mask === true,
      defaultText: 'The newest gene selection, else the mapped one',
      means: 'A boolean var column of the matrix\'s gene axis (null: the newest computed gene selection, else the data mapping\'s highly variable genes).',
      help: 'The true/false column of genes the components are computed from. Left to Automatic, it is the gene selection computed last on this matrix\'s genes, else the highly variable genes the data mapping names.',
    },
    {
      key: 'values', kind: 'select', label: 'Values', default: 'auto', advanced: true, scanpy: null,
      choices: [
        { value: 'auto', label: 'Automatic' },
        { value: 'log1p', label: 'Log-normalised', unusable: ruledOutWithoutCounts },
        { value: 'pearson_residuals', label: 'Pearson residuals', unusable: ruledOutWithoutCounts },
        { value: 'stored', label: 'As stored' },
      ],
      help: 'What the components are computed from. Automatic: on counts, each cell normalised to the Expression values target and log1p taken (log-normalised), as the values shown are; on a matrix that holds no counts, the values as stored. Pearson residuals model the counts instead of normalising them.',
    },
    {
      key: 'zero_center', kind: 'boolean', label: 'Centre each gene', default: true, advanced: true, scanpy: 'zero_center',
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
    { role: 'mask', kind: 'genes', option: 'mask_var', makes: { method: 'highly-variable-genes', output: 'highly_variable', pass: ['cells', 'matrix'] } },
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
  kernel: PCA_KERNEL,
  refusals: {
    'needs-counts': () => 'Log-normalised values and Pearson residuals are made from counts, and this matrix holds values that are not counts: read it as stored, or choose a matrix of counts.',
    'no-genes': () => 'The gene selection marks no gene: there is nothing to take components of.',
    'too-small': ({ cells, genes }) => `PCA needs at least two cells and two genes: these are ${formatCountOf(cells, 'cell')} and ${formatCountOf(genes, 'gene')}.`,
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
    krylov: 'Krylov products after the start',
    block: 'Block width',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'genes', label: 'Genes', type: 'integer' },
    { key: 'components', label: 'Components', type: 'integer' },
    { key: 'rank', label: 'Components that vary', type: 'integer' },
    { key: 'explained', label: 'Variance explained', type: 'number' },
    { key: 'first', label: 'Variance of the first', type: 'number' },
    { key: 'elbow', label: 'Elbow', type: 'integer' },
    { key: 'left_out', label: 'Cells left out', type: 'integer' },
    { key: 'variance_ratio', label: 'Variance ratio by component', type: 'numbers', length: params => params.n_comps },
  ],
  notes: summary => [
    summary.rank < summary.components ? `Only ${formatCountOf(summary.rank, 'component')} of the ${summary.components} ${summary.rank === 1 ? 'carries' : 'carry'} any variance: the cells hold no more, and the others are 0.` : null,
    summary.elbow < summary.components ? `The variance flattens after component ${summary.elbow} (the elbow); neighbors read all ${summary.components} unless told how many (Columns used).` : null,
    summary.left_out > 0 ? `${formatCountOf(summary.left_out, 'cell')} with no total ${summary.left_out === 1 ? 'is' : 'are'} left out: ${summary.left_out === 1 ? 'its components are' : 'their components are'} missing.` : null,
  ].filter(sentence => sentence !== null),
  // The elbow is the summary's; the record's variances draw the same plot of a file's own uns['pca'], without it. The
  // results computed from the components mark the columns they read.
  diagnostics: [{ id: 'variance', title: 'Variance by component', plot: 'barplot', reads: { elements: ['record'], summary: ['elbow'], dependants: true } }],
  describe: (params, outcome) => (typeof outcome?.components === 'number' ? `PCA: ${formatCountOf(outcome.components, 'component')}` : 'Computed PCA'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.components === 'number'
      ? `: ${formatCountOf(outcome.components, 'component')} of ${formatCountOf(outcome.genes, 'gene')}, ${formatPercent(outcome.explained * 100, 1)} of the variance`
      : '';
    return `Computed PCA${VALUES_SAID[params.values]?.(params) ?? ''}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer, layerName } = matrixCode(params, read);
    const args = [data, `n_comps=${params.n_comps}`];
    // The genes the run read; none marked is every gene.
    const genes = params.use_mask ? (read.mask === undefined ? params.mask_var ?? 'highly_variable' : read.mask.key) : null;
    const mask = `mask_var=${pythonLiteral(genes)}`;
    const lines = [...(genes === null ? [] : firstCode('sc.pp.highly_variable_genes', `var[${pythonLiteral(genes)}]`, read.mask)), ...before];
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
    // A recipe names the values it resolved (never Automatic): log-normalised counts are normalised first, of the matrix read.
    if (params.values === 'log1p') lines.push(`sc.pp.normalize_total(${[data, ...targetSumArgument(params.target_sum), ...layer].join(', ')})`, `sc.pp.log1p(${[data, ...layer].join(', ')})`);
    if (params.scale === true) lines.push(`sc.pp.scale(${[data, ...layer].join(', ')})`);
    lines.push(`sc.pp.pca(${args.join(', ')})`);
    return lines.join('\n');
  },
  cite: [
    { text: 'Halko, N., Martinsson, P. G. & Tropp, J. A. Finding structure with randomness: probabilistic algorithms for constructing approximate matrix decompositions. SIAM Rev. 53, 217-288 (2011).', doi: '10.1137/090771806' },
    { text: 'Musco, C. & Musco, C. Randomized block Krylov methods for stronger and faster approximate singular value decomposition. Preprint at arXiv (2015).', doi: '10.48550/arXiv.1504.05477' },
    { text: 'Lause, J., Berens, P. & Kobak, D. Analytic Pearson residuals for normalization of single-cell RNA-seq UMI data. Genome Biol. 22, 258 (2021).', doi: '10.1186/s13059-021-02451-7', when: pearson },
  ],
  differsFromReference: [
    'The components are found by randomized block Krylov iteration, not ARPACK; against scanpy\'s ARPACK the subspace overlaps above 0.9999 and each cell keeps over 99.5% of its 15 nearest neighbours.',
    'Each component\'s sign makes its largest loading positive, as scikit-learn does since 1.5.',
    'The number of components follows the data (one fewer than the cells and than the genes) where scanpy refuses.',
    'varm[\'PCs\'] is float32, and 0 for a gene outside the selection.',
    'uns[\'pca\'] also keeps each gene\'s mean the values were centred by (mean) and, when scaled, the standard deviation they were divided by (std; 1 for a gene that never varies, as pp.scale keeps it), float32 and NaN outside the selection, so other cells can be projected onto the components; scanpy\'s record keeps neither.',
    'Pearson residuals are of each cell\'s total over every gene of the matrix, not over the selected genes, and are never stored as a dense matrix.',
    'The values are not scaled unless asked, and scaling never clips (scanpy\'s max_value is not offered).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
