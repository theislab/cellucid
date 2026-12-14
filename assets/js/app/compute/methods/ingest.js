/**
 * @fileoverview The method `ingest`: the cells of the dataset open mapped
 * onto a reference dataset, as scanpy's `tl.ingest` maps them: projected on
 * the reference's principal components, given the labels most of their
 * nearest reference cells carry in each labeling of it carried (with the
 * share of those carrying a label that carry it) and placed
 * on the reference's embedding by umap-learn's transform. Its words; its
 * numbers are `../kernels/ingest.js`.
 *
 * @module app/compute/methods/ingest
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { RECALL_BAR } from '../../../numerics/programs/neighbor-search.js';
import { TRANSFORM_EPOCHS } from '../../../numerics/programs/umap-layout.js';
import { INGEST_KERNEL, INGEST_NEIGHBORS } from '../kernels/ingest.js';
import { REFERENCE_OPTIONS, defineMethod, pythonLiteral, targetSumArgument } from './define-method.js';
import { matrixCode } from './lines.js';
import { MATRIX_OPTION, SEED_OPTION } from './shared.js';

/**
 * How many neighbours a query cell's vote and place are of when none is given, as scanpy's ingest takes them: the
 * words of the option's meaning and help.
 */
const NEIGHBORS_RULE = `the n_neighbors the reference's graph records, else ${INGEST_NEIGHBORS}`;

/**
 * Whether a recipe carries a labeling of the reference: asked, Automatic or some named (false: none); resolved, the
 * fields carried (none: none named, or none found).
 */
const carriesLabels = params => (Array.isArray(params.labels) ? params.labels.length > 0 : params.labels !== false && params.labels !== undefined);

/** The fields of the reference a recipe carries, as its params name them: none while Automatic or none. */
const labelsNamed = params => (Array.isArray(params.labels) ? params.labels : []);

/** Whether a recipe places the cells on an embedding of the reference. */
const placesCells = params => params.embedding !== false && params.embedding !== undefined;

/** The key a placement is written under before the embedding is known: the reference embedding's own key once read. */
const UNNAMED_EMBEDDING = 'X_umap';

export const INGEST = defineMethod({
  id: 'ingest',
  family: 'reference',
  scanpy: 'tl.ingest',
  title: 'reference mapping',
  does: 'the cells mapped onto a reference dataset: its labels carried over with their confidence, and a place on its embedding',
  writes: 'obs <labels>, obs <labels>_confidence, obsm X_pca, obsm <embedding>, uns ingest',
  tip: 'Maps the cells onto a reference dataset, as scanpy\'s ingest does: each cell is projected on the reference\'s principal components, takes in each labeling carried the label most of its nearest reference cells carry (its confidence: the share of those carrying a label that carry it), and is placed on the reference\'s embedding among them. Reach for it to annotate new cells from an annotated atlas, or to see where they fall on it. The reference is read in this tab and never shown.',
  options: [
    ...REFERENCE_OPTIONS,
    {
      key: 'labels', kind: 'labelings', source: 'reference', automatic: 'cluster', label: 'Labels carried', default: null, scanpy: 'obs',
      defaultText: 'The reference\'s cell types, else its clusters',
      explicitNone: { label: 'None', means: 'no labels carried over: the cells are placed only' },
      means: 'Categorical obs keys of the reference (null: its cell types or clusters by name; false: none carried).',
      help: 'The categorical fields of the reference whose labels the cells are given, each the label most of its nearest reference cells carry. Several (cell types and their coarse level) are carried by one search of the nearest cells, each voted on its own. Left to Automatic, the reference\'s cell types, else its clusters, by name.',
    },
    {
      key: 'embedding', kind: 'embedding', source: 'reference', label: 'Placed on', default: null, scanpy: 'embedding_method',
      defaultText: 'The reference\'s UMAP, else its first embedding',
      explicitNone: { label: 'None', means: 'the cells are not placed: labels and the projection only' },
      means: 'An obsm key of the reference of 2 or 3 columns (null: its UMAP by name, else its first; false: not placed).',
      help: 'The embedding of the reference the cells are placed on, among their nearest reference cells, by umap-learn\'s transform; the reference\'s own cells keep their places. Left to Automatic, its UMAP, else its first embedding of 2 or 3 columns.',
    },
    {
      key: 'reference_pcs', kind: 'latent', source: 'reference', label: 'Reference components', default: null, advanced: true, scanpy: null,
      defaultText: 'Its principal components, else computed first',
      means: 'An obsm latent of the reference whose loadings it stores (null: X_pca, else PCA computed on the reference first and kept).',
      help: 'The principal components of the reference the cells are projected on. Left to Automatic, the ones it stores (X_pca with its loadings); with none, they are computed on the reference first and kept with it, so a second mapping onto it reuses them.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Components used', default: null, advanced: true, scanpy: null,
      defaultText: 'Every component',
      means: 'The first components of the reference\'s basis used (null: every one).',
      help: 'Project and compare the cells on the first components of the reference only. Left blank, every component of its basis.',
    },
    {
      key: 'n_neighbors', kind: 'number', integer: true, min: 1, nullable: true, label: 'Neighbors', default: null, scanpy: null,
      defaultText: `Reference's, else ${INGEST_NEIGHBORS}`,
      means: `Reference cells a cell is mapped by (null: ${NEIGHBORS_RULE}).`,
      help: `How many of its nearest reference cells each cell's label is voted by and its place is taken among. Left to Automatic, ${NEIGHBORS_RULE}, as scanpy's ingest takes them.`,
    },
    {
      key: 'center', kind: 'select', label: 'Centred by', default: 'query', advanced: true, scanpy: null,
      choices: [{ value: 'query', label: 'The cells\' own means' }, { value: 'reference', label: 'The reference\'s means' }],
      help: 'The gene means the cells\' values are centred by before they are projected: their own (scanpy\'s, which takes out a shift between the two datasets), or the reference\'s, the means of its cells as this run reads them.',
    },
    {
      key: 'weigh', kind: 'select', label: 'Vote', default: 'uniform', advanced: true, scanpy: null,
      choices: [{ value: 'uniform', label: 'One vote a neighbor' }, { value: 'membership', label: 'Weighed by nearness' }],
      help: 'How the nearest reference cells vote for a cell\'s label: one vote each (scanpy\'s), or each weighed by how near it is, as the placement weighs it.',
    },
    {
      key: 'n_epochs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Epochs', default: null, advanced: true, scanpy: null,
      defaultText: `${TRANSFORM_EPOCHS} at every size`,
      means: `The placement's epochs (null: ${TRANSFORM_EPOCHS}).`,
      help: `How many epochs the placement moves the cells for, the reference's cells held where they are. Left blank, ${TRANSFORM_EPOCHS} at every size.`,
    },
    // scanpy's ingest reads X and takes no layer: a layer read is put there in its lines.
    { ...MATRIX_OPTION, scanpy: null },
    {
      ...SEED_OPTION,
      help: 'The seed of the placement\'s draws and of the approximate search of a large dataset\'s nearest reference cells. A smaller dataset is searched exactly, which draws nothing.',
    },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    // The reference's own matrix: read where its means or its scores are computed in the run.
    { role: 'reference_matrix', kind: 'expression', source: 'reference' },
    // Its principal components, with their loadings and record; computed on the reference first where it has none.
    { role: 'basis', kind: 'latent', option: 'reference_pcs', source: 'reference', makes: { method: 'pca', output: 'latent', pass: [] } },
    { role: 'labels', kind: 'labelings', option: 'labels', source: 'reference', none: 'no labels' },
    { role: 'embedding', kind: 'embedding', option: 'embedding', source: 'reference' },
  ],
  outputs: [
    // Each labeling carried: its labels, and their confidence beside them.
    { role: 'labels', structure: 'obs.labels', final: true, each: { list: 'labels' } },
    { role: 'confidence', structure: 'obs.numbers', final: true, each: { list: 'labels' } },
    { role: 'projection', structure: 'obsm.latent', final: true },
    { role: 'placement', structure: 'obsm.embedding', final: true, when: placesCells, writtenWhen: 'the cells are placed on an embedding' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'set',
    // scanpy's keys: each label under the reference's own, the projection as X_pca, the placement under the
    // reference embedding's own key.
    keys: {
      labels: key => key,
      // The confidence beside the label it is of, whatever key the label was given (`cell_type_2_confidence`).
      confidence: { follows: 'labels', ending: '_confidence' },
      projection: 'X_pca',
      placement: { from: params => (typeof params.embedding === 'string' ? params.embedding : UNNAMED_EMBEDDING) },
      record: 'ingest',
    },
  },
  kernel: INGEST_KERNEL,
  refusals: {
    'no-basis': facts => (facts.matrix === false
      ? 'The reference holds no principal components with their loadings and no expression matrix to compute them from.'
      : facts.std === false
        ? 'The reference\'s components were computed on scaled values with no centring, and their record keeps no divisors to scale the cells by.'
        : typeof facts.unusable === 'number'
          ? `The reference's components hold ${formatCountOf(facts.unusable, 'loading, mean or divisor', 'loadings, means or divisors')} that ${countNoun(facts.unusable, 'is', 'are')} not finite: compute PCA on the reference again.`
          : 'The reference holds no principal components with their loadings: name its components, or leave them to Automatic so they are computed first.'),
    'no-shared-genes': ({ basis }) => `The cells and the reference share none of the ${formatCountOf(basis, 'gene')} of its components, by id or by name.`,
    'no-own-genes': ({ basis }) => `The reference's matrix holds none of the ${formatCountOf(basis, 'gene')} of its components, by id or by name: name the matrix they were computed on.`,
    pearson: () => 'The reference\'s components are of Pearson residuals, whose projection needs the reference\'s gene totals and theta: compute PCA on its log-normalized values instead.',
    'no-labels-no-embedding': () => 'Nothing would be carried over: name labels of the reference to carry, an embedding of it to place the cells on, or both.',
    'embedding-dims': ({ key, dims }) => `The reference's embedding ${quoteName(key)} has ${formatCountOf(dims, 'column')}: the cells are placed on an embedding of 2 or 3.`,
    'no-cells': ({ cells, references }) => (references < 1 ? 'The reference has no cells to map onto.' : `There are no cells to map (${formatCountOf(cells, 'cell')}).`),
  },
  recorded: {
    reference_id: 'The reference\'s id', reference_version: 'The reference\'s version', dims: 'Embedding columns', basis: 'Components\' key', origin: 'Components made', match: 'Genes matched by', values: 'Values of the cells',
    reference_values: 'Values of the reference', assumed: 'The reference\'s values inferred', scale: 'Scaled', means: 'Means centred by',
    stds: 'Divisors scaled by', exact: 'Exact search', a: 'Curve a', b: 'Curve b',
    target_sum: 'Total normalized to', totals: 'Cells\' totals', reference_totals: 'The reference\'s cells\' totals',
  },
  summary: [
    { key: 'cells', label: 'Cells mapped', type: 'integer' },
    { key: 'references', label: 'Reference cells', type: 'integer' },
    { key: 'components', label: 'Components', type: 'integer' },
    { key: 'basis_genes', label: 'Genes of the components', type: 'integer' },
    { key: 'shared', label: 'Of them in the cells\' genes', type: 'integer' },
    { key: 'left_out', label: 'Of them left out', type: 'integer' },
    { key: 'assumed', label: 'The reference\'s values inferred', type: 'boolean' },
    { key: 'exact', label: 'Exact search', type: 'boolean' },
    { key: 'k', label: 'Neighbors', type: 'integer' },
    { key: 'recall_mean', label: 'Search recall, mean', type: 'number' },
    { key: 'recall_p01', label: 'Search recall, 1st percentile', type: 'number', cellValue: true },
    { key: 'recall_under_bar', label: 'Recall under the bar', type: 'boolean' },
    { key: 'unplaced', label: 'Cells with no projection', type: 'integer' },
    // One number a labeling carried, in the order carried.
    { key: 'voted', label: 'Cells labelled, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
    { key: 'unlabelled', label: 'Cells no labelled neighbor reached, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
    { key: 'votes_tied', label: 'Votes tied, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
    { key: 'confidence_mean', label: 'Mean confidence, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
    { key: 'share_under_half', label: 'Share of cells under 0.5 confidence, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
    { key: 'epochs', label: 'Epochs', type: 'integer', when: placesCells },
    { key: 'placed', label: 'Cells placed', type: 'integer', when: placesCells },
    { key: 'placement_non_finite', label: 'Cells not placed', type: 'integer', when: placesCells },
  ],
  notes: summary => {
    const notes = [];
    if (summary.left_out > 0) {
      notes.push(`${formatCountOf(summary.left_out, 'gene')} of the reference's ${formatCountOf(summary.basis_genes, 'component gene')} ${countNoun(summary.left_out, 'is', 'are')} not among the cells' genes (or ${countNoun(summary.left_out, 'is', 'are')} named twice): ${countNoun(summary.left_out, 'its', 'their')} part of each projection is left out.`);
    }
    if (summary.assumed) notes.push('The reference\'s components do not record the values they were computed from: they were taken as log1p of counts where its matrix holds counts, else as stored.');
    if (summary.recall_under_bar) {
      notes.push(`The search found ${formatSignificant(summary.recall_mean, 3)} of the nearest reference cells on average (1st percentile ${formatSignificant(summary.recall_p01, 3)}), under its bar of ${RECALL_BAR.mean} and ${RECALL_BAR.firstPercentile}.`);
    }
    if (summary.unplaced > 0) notes.push(`${formatCountOf(summary.unplaced, 'cell')} ${countNoun(summary.unplaced, 'has', 'have')} a projection that is not finite: no label and no place.`);
    // Of each labeling carried: the most cells one leaves with no label.
    const unlabelled = Math.max(0, ...(summary.unlabelled ?? []));
    if (unlabelled > 0) {
      const of = (summary.unlabelled ?? []).length > 1 ? ' in a labeling carried' : '';
      notes.push(`No labelled reference cell is among the nearest of ${formatCountOf(unlabelled, 'cell')}${of}: ${countNoun(unlabelled, 'it has', 'they have')} no label there.`);
    }
    return notes;
  },
  // Each carried label's confidence, a box of every cell; the query's density over the reference's on the embedding.
  diagnostics: [
    { id: 'confidence', title: 'Confidence by label', plot: 'boxplot', reads: { elements: ['confidence', 'labels'] }, when: carriesLabels },
    { id: 'placement', title: 'Where the cells land', plot: 'gene-heatmap', reads: { elements: ['record'] }, when: placesCells },
  ],
  describe: () => 'Reference mapping',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const onto = typeof params.reference === 'string' ? ` onto ${quote.bare(params.reference)}` : ' onto a reference';
    const shared = typeof outcome?.shared === 'number' ? ` (${formatCountOf(outcome.shared, 'gene')} shared)` : '';
    const carried = [];
    if (labelsNamed(params).length > 0) carried.push(`carried ${labelsNamed(params).map(key => quote.bare(key)).join(', ')}`);
    if (typeof params.embedding === 'string') carried.push(`placed on ${quote.bare(params.embedding)}`);
    return `Mapped${onto}${shared}${carried.length === 0 ? '' : `: ${carried.join(', ')}`}`;
  },
  // scanpy's ingest of the cells read onto the reference, on their shared genes, each normalized as the recipe read it.
  code: (params, read = {}) => {
    const { before, data, layerName } = matrixCode(params, read);
    const reference = typeof params.reference === 'string' ? params.reference : 'the reference';
    const normalised = (values, of) => (values === 'log1p' || values === 'norm'
      ? [`sc.pp.normalize_total(${[of, ...targetSumArgument(params.target_sum)].join(', ')})`, ...(values === 'log1p' ? [`sc.pp.log1p(${of})`] : [])]
      : []);
    // The reference is the person's to open as AnnData: a sample's file, a file of theirs, or a link's.
    const lines = [`# adata_ref: ${pythonLiteral(reference)} as AnnData`, ...before];
    // Automatic's neighbours are of the reference's graph as it was opened, before its graph is made again below. An
    // older scanpy records each param as a one-element array (`[15]`), which pp.neighbors refuses: `np.squeeze` reads
    // it as the number, as the page does.
    const neighbors = params.n_neighbors ?? 'n_neighbors';
    if (params.n_neighbors === null || params.n_neighbors === undefined) {
      lines.push(`n_neighbors = int(np.squeeze(adata_ref.uns.get("neighbors", {}).get("params", {}).get("n_neighbors", ${INGEST_NEIGHBORS})))`);
    }
    // scanpy's ingest reads X: a layer read is put there.
    if (layerName !== null) lines.push(`${data}.X = ${data}.layers[${pythonLiteral(layerName)}].copy()`);
    lines.push(...normalised(params.reference_values, 'adata_ref'), ...normalised(params.values, data));
    lines.push(`shared = adata_ref.var_names.intersection(${data}.var_names)`, `adata_ref, ${data} = adata_ref[:, shared].copy(), ${data}[:, shared].copy()`);
    lines.push(`sc.pp.pca(adata_ref, n_comps=${params.n_pcs ?? 50}, random_state=${params.random_state})`);
    lines.push(`sc.pp.neighbors(adata_ref, n_neighbors=${neighbors}, random_state=${params.random_state})`);
    // The fields named, else the one Automatic read.
    const labels = Array.isArray(params.labels) ? params.labels : params.labels === false ? [] : [read['labels.0']?.key].filter(key => typeof key === 'string');
    const embedding = typeof params.embedding === 'string' ? params.embedding : read.embedding?.key ?? null;
    const args = [data, 'adata_ref'];
    if (labels.length > 0) args.push(`obs=${pythonLiteral(labels.length === 1 ? labels[0] : labels)}`);
    if (embedding !== null && params.embedding !== false) {
      // scanpy places on the reference's own UMAP, under X_umap.
      lines.push(`sc.tl.umap(adata_ref, random_state=${params.random_state})`);
      args.push('embedding_method="umap"');
    } else {
      args.push('embedding_method=[]');
    }
    lines.push(`sc.tl.ingest(${args.join(', ')})`);
    return lines.join('\n');
  },
  cite: [
    { text: 'Wolf, F. A., Angerer, P. & Theis, F. J. SCANPY: large-scale single-cell gene expression data analysis. Genome Biol. 19, 15 (2018).', doi: '10.1186/s13059-017-1382-0' },
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426', when: placesCells },
    { text: 'Dong, W., Charikar, M. & Li, K. Efficient k-nearest neighbor graph construction for generic similarity measures. In Proc. 20th International Conference on World Wide Web 577-586 (2011).', doi: '10.1145/1963405.1963487', when: params => params.exact === false },
  ],
  differsFromReference: [
    'The genes of the two datasets are matched by id (a version suffix left out) or by name, upper-cased, whichever shares more of the components\' genes; scanpy needs the two datasets to hold the same genes in the same order. A component gene the cells lack has its part of each projection left out.',
    'The reference\'s components are those it stores, else computed on it first and kept with it; scanpy needs the reference to hold them and a neighbor graph.',
    'The reference\'s coordinates are the projection of its matrix in the run, centred by its own means, by the same arithmetic as the cells\' (the same as its stored X_pca where that was made of the same values); scanpy reads its stored X_pca. Centred by the reference\'s means, those are the means of that projection.',
    'Each cell has a confidence: the share of its nearest labelled reference cells that carry its label. scanpy gives none.',
    'The vote can be weighed by nearness; scanpy\'s is one vote a neighbor. A tie goes to the category listed first, as scanpy\'s does.',
    `A large dataset's nearest reference cells are found by Cellucid's own search (its recall is reported), a smaller one's exactly; scanpy searches with pynndescent's index of the reference.`,
    `The placement runs ${TRANSFORM_EPOCHS} epochs at every size, on the embedding the reference stores; umap-learn runs 100 epochs to 10,000 cells and 30 above, and scanpy places on the reference's own UMAP. Each epoch moves every cell from the positions the epoch before left: the result is the same in every browser and on any number of cores.`,
  ],
});
