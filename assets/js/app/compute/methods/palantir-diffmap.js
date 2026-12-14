/**
 * @fileoverview The method `palantir-diffmap`: Palantir's diffusion maps of
 * a latent space and their multiscale space, as Palantir's
 * `utils.run_diffusion_maps` and `utils.determine_multiscale_space`, what
 * Palantir's pseudotime is computed in. Its words; its numbers are
 * `../kernels/palantir-diffmap.js`.
 *
 * @module app/compute/methods/palantir-diffmap
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { RECALL_BAR } from '../../../numerics/programs/neighbor-search.js';
import { countNoun, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { PALANTIR_DIFFMAP_KERNEL } from '../kernels/palantir-diffmap.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { SEED_OPTION } from './shared.js';

/** What it stands for: Palantir's diffusion maps (the multiscale space follows in a second call, `code`). */
const REFERENCE = Object.freeze({ package: 'palantir', function: 'utils.run_diffusion_maps' });

/**
 * The largest residual of a pair the result answers that it says nothing
 * of: the default recipe stays under it on every dataset measured
 * (developer doc 40, the trajectory's numerics).
 */
const RESIDUAL_NOTED = 1e-4;

export const PALANTIR_DIFFMAP = defineMethod({
  id: 'palantir-diffmap',
  family: 'neighbors',
  scanpy: null,
  reference: () => ({ ...REFERENCE }),
  title: 'Palantir map',
  does: 'Palantir\'s diffusion maps of a latent space, with their multiscale space',
  writes: 'obsm DM_EigenVectors and DM_EigenVectors_multiscaled, uns DM_EigenValues',
  tip: 'The diffusion components of an adaptive kernel over each cell\'s nearest neighbors in a latent space, and the multiscale space that weighs them by how slowly they diffuse: what Palantir orders the cells and finds their fates in. Run it to choose the latent space, the neighbors or the components it is made with.',
  options: [
    {
      key: 'pca_key', kind: 'latent', label: 'Latent space', default: null, scanpy: 'pca_key',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space (null: the mapped one, else the best ranked).',
      help: 'The obsm array the neighbors are found in, every column of it (Palantir\'s pca_key). Left to Automatic, it is the latent space the data mapping names, else the best one by name: a batch-integrated latent before PCA; with none, PCA is computed first.',
    },
    {
      key: 'n_components', kind: 'number', integer: true, min: 3, label: 'Components', default: 10, scanpy: 'n_components',
      help: 'How many eigenvectors of the diffusion operator are computed, the stationary one first. The multiscale space keeps the leading ones before the largest gap between their eigenvalues.',
    },
    {
      key: 'knn', kind: 'number', integer: true, min: 3, label: 'Neighbors', default: 30, scanpy: 'knn',
      means: 'The cell itself counted.',
      help: 'How many neighbors a cell has in the kernel, the cell itself counted (Palantir\'s knn, as scanpy counts them). A cell\'s scale is its distance to its neighbor a third of the way down the list, so the kernel adapts to dense and sparse regions.',
    },
    {
      key: 'n_eigs', kind: 'number', integer: true, min: 2, nullable: true, label: 'Multiscale components', default: null, advanced: true, scanpy: 'n_eigs',
      defaultText: 'By the largest eigengap',
      means: 'Palantir\'s count, the stationary component included: n_eigs - 1 columns a connected part (null: by its largest eigenvalue gap).',
      check: (value, record) => (value !== null && typeof record?.n_components === 'number' && value > record.n_components ? 'Multiscale components must be at most the components' : null),
      help: 'How many eigenvectors the multiscale space is made of, the stationary one counted and left out of it: the space has one column fewer, of each connected part of the kernel graph. Left blank, the count is taken where a part\'s eigenvalues fall most between two neighbors, as Palantir takes it.',
    },
    { ...SEED_OPTION, scanpy: 'seed' },
  ],
  // A dataset with no latent space has PCA computed first, on the same cells.
  inputs: [{ role: 'rep', kind: 'latent', option: 'pca_key', makes: { method: 'pca', output: 'latent', pass: ['cells'] } }],
  outputs: [
    { role: 'components', structure: 'obsm.components', final: false },
    { role: 'multiscaled', structure: 'obsm.space', final: false },
    { role: 'evals', structure: 'uns.eigenvalues', final: false },
  ],
  name: { form: 'set', keys: { components: 'DM_EigenVectors', multiscaled: 'DM_EigenVectors_multiscaled', evals: 'DM_EigenValues' } },
  kernel: PALANTIR_DIFFMAP_KERNEL,
  recorded: {
    dimensions: 'Columns compared',
    metric: 'Distance',
    exact: 'Exact search',
    trees: 'Trees',
    columns_searched: 'Neighbors searched',
    columns_joined: 'Neighbors joined a round',
    leaf_size: 'Leaf size',
    rounds: 'Rounds at most',
    delta: 'Stops under this share of entries changed',
    kernel: 'Weights',
    scale_neighbor: 'Neighbor a cell\'s scale is its distance to',
    normalise: 'Operator',
    vectors: 'Eigenvectors',
    block: 'Columns of the block',
    degree: 'Filter degree',
    eigen_rounds: 'Rounds of the eigen iteration',
    small_segment: 'Rows of a connected part solved whole',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'components', label: 'Components', type: 'integer' },
    { key: 'unmade', label: 'Components the graph does not hold', type: 'integer' },
    { key: 'multiscale_components', label: 'Multiscale components', type: 'integer' },
    { key: 'eigenvalue_1', label: 'First diffusion eigenvalue', type: 'number' },
    { key: 'segments', label: 'Connected parts', type: 'integer' },
    { key: 'isolated', label: 'Cells with no edge', type: 'integer' },
    { key: 'residual', label: 'Largest residual', type: 'number' },
    { key: 'products', label: 'Products', type: 'integer' },
    { key: 'recall_mean', label: 'Recall, mean', type: 'number' },
    { key: 'recall_p01', label: 'Recall, 1st percentile', type: 'number', cellValue: true },
    { key: 'non_finite', label: 'Cells left out', type: 'integer' },
  ],
  // The 1st percentile is one cell's recall: withheld (null) from an agent under names and summaries only, the note
  // is said without it.
  notes: summary => {
    const notes = [];
    if (summary.recall_mean < RECALL_BAR.mean || (summary.recall_p01 !== null && summary.recall_p01 < RECALL_BAR.firstPercentile)) {
      notes.push(`The neighbor search found ${formatPercent(summary.recall_mean * 100, 1)} of the true neighbors on average${summary.recall_p01 === null ? '' : ` and ${formatPercent(summary.recall_p01 * 100, 1)} for the hardest hundredth of the cells`}, under what it aims for (${formatPercent(RECALL_BAR.mean * 100)} and ${formatPercent(RECALL_BAR.firstPercentile * 100)}).`);
    }
    if (summary.unmade > 0) {
      notes.push(`The kernel graph's connected parts hold ${formatCountOf(summary.components, 'eigenvector')} of the ${summary.components + summary.unmade} asked for: the other ${countNoun(summary.unmade, 'component is', 'components are')} not numbers.`);
    }
    if (summary.segments > 1) {
      notes.push(`The kernel graph falls into ${formatCountOf(summary.segments, 'connected part')}: the multiscale space holds each part's own leading components (its stationary one left out), and a pseudotime reaches only the cells of its root's part.`);
    }
    if (summary.multiscale_components === 0) notes.push('No diffusion component was made: the multiscale space has no column.');
    if (summary.isolated > 0) notes.push(`${formatCountOf(summary.isolated, 'cell')} with no edge ${summary.isolated === 1 ? 'has' : 'have'} no coordinates.`);
    if (summary.residual > RESIDUAL_NOTED) {
      notes.push(`A component is known only to a residual of ${summary.residual.toPrecision(2)}: the eigenvalues lie closer together than the iteration separates.`);
    }
    if (summary.non_finite > 0) notes.push(`${formatCountOf(summary.non_finite, 'cell')} with a latent value that is not finite ${summary.non_finite === 1 ? 'has' : 'have'} no neighbors.`);
    return notes;
  },
  diagnostics: [],
  describe: params => `Palantir map: ${params.n_components}D`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = params.pca_key === null || params.pca_key === undefined ? '' : ` of ${quote.bare(params.pca_key)}`;
    const made = typeof outcome?.multiscale_components === 'number' ? `: ${formatCountOf(outcome.multiscale_components, 'multiscale component')}` : '';
    return `Computed Palantir diffusion maps${of} (${formatCountOf(params.n_components, 'component')}, ${formatCountOf(params.knn, 'neighbor')})${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const args = [data, `n_components=${params.n_components}`, `knn=${params.knn}`];
    const rep = read.rep?.key ?? params.pca_key;
    if (rep !== null) args.push(`pca_key=${pythonLiteral(rep)}`);
    args.push(`seed=${params.random_state}`);
    const multiscale = [data, ...(params.n_eigs === null ? [] : [`n_eigs=${params.n_eigs}`])];
    return [...before, `palantir.utils.run_diffusion_maps(${args.join(', ')})`, `palantir.utils.determine_multiscale_space(${multiscale.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Setty, M. et al. Characterization of cell fate probabilities in single-cell data with Palantir. Nat. Biotechnol. 37, 451-460 (2019).', doi: '10.1038/s41587-019-0068-4' },
    { text: 'Coifman, R. R. & Lafon, S. Diffusion maps. Appl. Comput. Harmon. Anal. 21, 5-30 (2006).', doi: '10.1016/j.acha.2006.04.006' },
    // NN-descent: the search of a scope too large for the exact one.
    { text: 'Dong, W., Charikar, M. & Li, K. Efficient k-nearest neighbor graph construction for generic similarity measures. In Proc. 20th International Conference on World Wide Web 577-586 (2011).', doi: '10.1145/1963405.1963487', when: params => params.exact === false },
  ],
  differsFromReference: [
    'Palantir is not run: this is Cellucid\'s own implementation from the paper, with Palantir 1.4.6\'s kernel, normalisation and eigengap rule read as a reference.',
    'The neighbors are found by Cellucid\'s own search (exact under 5,600 cells, approximate from there), not scanpy\'s; the result reports the search\'s recall.',
    'The eigenvectors are computed by Cellucid\'s own block solver (Chebyshev-filtered subspace iteration, a fixed number of products), not by ARPACK: the largest eigenvalues, not the largest in magnitude, and each component\'s sign set by a rule rather than by the solver.',
    'A kernel graph of several connected parts has each part\'s own stationary component, which the multiscale space leaves out; Palantir\'s ARPACK returns a mixture of them with eigenvalues next to 1, and scales them by numbers that are nearly infinite.',
    'On a kernel graph of several connected parts each part keeps the components its own eigenvalues choose by Palantir\'s eigengap rule, as Palantir would on that part alone; Palantir\'s rule runs over every part\'s eigenvalues at once and can keep only other parts\' components.',
    'A cell with a latent value that is not finite, or with no neighbor, has no coordinates (a row of NaN).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
