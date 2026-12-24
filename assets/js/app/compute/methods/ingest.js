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
import { countNoun, formatCount, formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { MIN_DIST_SPREADS_MOST } from '../../../numerics/facts/umap-layout.js';
import { ORIGINAL_NAME_COLUMN } from '../../../data/anndata/reserved-names.js';
import { REFERENCE_OPTIONS, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { CLR_CITE, ESTIMATED_RECORDED, EXPRESSION_REFUSALS, MATRIX_OPTION, SEED_OPTION, TOTALS_REFUSALS, recallShortWords, scoreValuesCode } from './shared.js';
import { TRANSFORM_EPOCHS } from '../../../numerics/facts/umap-layout.js';
import { INGEST_NEIGHBORS } from '../kernels/facts/ingest.js';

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

/** The share of the cells outside the reference from which a result says so: most of them. */
const OUTSIDE_SAID = 0.5;

/**
 * The mean confidence of a labeling under which a result says so: between studies, nearly every mapping that failed
 * lies under it (developer docs, "Compute, reference mapping", "What tells a failed mapping").
 */
const CONFIDENCE_SAID = 0.8;

/**
 * What says that a mapping is to be checked, as one line: how unsure its labels are, the stronger sign, then how many
 * cells lie outside the reference. Null where neither speaks.
 */
function mappingToCheck({ share_outside, confidence_mean, voted }) {
  // Of the labelings carried, the least sure of those any cell was given a label of; none where the cells are placed only.
  const sure = (confidence_mean ?? []).filter((_, i) => voted[i] > 0);
  const least = sure.length === 0 ? null : Math.min(...sure);
  const outside = share_outside >= OUTSIDE_SAID
    ? `about ${formatPercent(100 * share_outside)} of the cells lie outside the reference, farther from it than its own cells lie from each other` : null;
  if (least !== null && least < CONFIDENCE_SAID) {
    // A mean that would round to the bar reads as the number before it.
    const mean = formatSignificant(Math.min(least, CONFIDENCE_SAID - 0.01), 2);
    const unsure = `The nearest reference cells often disagree on a cell's label (mean confidence ${mean}${sure.length > 1 ? ' in the least sure labeling' : ''}, under ${CONFIDENCE_SAID})`;
    return `${unsure}${outside === null ? ', which may be a neighboring type\'s' : `, and ${outside}: many labels may be another type's`}. Check the labels by their marker genes.`;
  }
  if (outside === null) return null;
  return `${upperFirst(outside)}. Check ${least === null ? 'where they are placed' : `the labels by their marker genes, however sure they look (mean confidence ${formatSignificant(least, 2)})`}.`;
}

/** Whether a recipe places the cells on an embedding of the reference. */
const placesCells = params => params.embedding !== false && params.embedding !== undefined;

/** The key a placement is written under before the embedding is known: the reference embedding's own key once read. */
const UNNAMED_EMBEDDING = 'X_umap';

export const INGEST = defineMethod({
  id: 'ingest',
  family: 'cell-types',
  scanpy: 'tl.ingest',
  title: 'reference mapping',
  version: 3,
  does: 'the cells mapped onto a reference dataset: its labels carried over with their confidence, and a place on its embedding',
  writes: 'obs <labels>, obs <labels>_confidence, obsm X_pca, obsm <embedding>, uns ingest',
  tip: 'Maps the cells onto a reference dataset, as scanpy\'s ingest does but for the means taken off them first (Centered by): each cell is projected on the reference\'s principal components, takes in each labeling carried the label most of its nearest reference cells carry (its confidence: the share of those carrying a label that carry it), and is placed on the reference\'s embedding among them. Reach for it to annotate new cells from an annotated atlas, or to see where they fall on it. The reference is read in this tab and never shown.',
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
      key: 'center', kind: 'select', label: 'Centered by', default: 'reference', advanced: true, scanpy: null,
      choices: [{ value: 'reference', label: 'The reference\'s means' }, { value: 'query', label: 'The cells\' own means' }],
      means: 'The gene means to center the cells by. query: their own, as scanpy, for the same cell types in the same proportions processed differently.',
      help: 'Whose mean of each gene is taken off the cells\' values before they are compared with the reference. The reference\'s means compare each cell as it was measured: for cells that hold only some of the reference\'s cell types, or hold them in other proportions. The cells\' own means (scanpy\'s) also take out what sets the two datasets apart as a whole: for datasets of the same cell types in about the same proportions that were processed differently (another genome build, counting software or chemistry).',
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
      help: 'The seed of the placement\'s draws. The labels draw nothing: they are the same under every seed.',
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
    { role: 'labels', structure: 'obs.labels', final: true, groups: 'names', each: { list: 'labels' } },
    { role: 'confidence', structure: 'obs.numbers', final: true, each: { list: 'labels' }, sureFrom: 0.5 },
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
  mostWhy: 'how much of the reference each cell is compared with',
  refusals: {
    ...TOTALS_REFUSALS,
    ...EXPRESSION_REFUSALS,
    'no-basis': facts => (facts.matrix === false
      ? 'The reference holds no principal components with their loadings and no expression matrix to compute them from.'
      : facts.std === false
        ? 'The reference\'s components were computed on scaled values with no centering, and their record keeps no divisors to scale the cells by.'
        : typeof facts.unusable === 'number'
          ? `The reference's components hold ${formatCountOf(facts.unusable, 'loading, mean or divisor', 'loadings, means or divisors')} that ${countNoun(facts.unusable, 'is', 'are')} not finite: compute PCA on the reference again.`
          : 'The reference holds no principal components with their loadings: name its components, or leave them to Automatic so they are computed first.'),
    'no-shared-genes': ({ basis, twice }) => `The cells and the reference share none of the ${formatCountOf(basis, 'gene')} of its components, by id or by name${twice > 0 ? `; ${formatCount(twice)} of them ${countNoun(twice, 'has', 'have')} a name that several genes of a dataset have` : ''}.`,
    'no-own-genes': ({ basis }) => `The reference's matrix holds none of the ${formatCountOf(basis, 'gene')} of its components, by id or by name: name the matrix they were computed on.`,
    pearson: () => 'The reference\'s components are of Pearson residuals, whose projection needs the reference\'s gene totals and theta: compute PCA on its log-normalized values instead.',
    'no-labels-no-embedding': () => 'Nothing would be carried over: name labels of the reference to carry, an embedding of it to place the cells on, or both.',
    'embedding-dims': ({ key, dims }) => `The reference's embedding ${quoteName(key)} has ${formatCountOf(dims, 'column')}: the cells are placed on an embedding of 2 or 3.`,
    'embedding-curve': ({ key }) => `The reference's embedding ${quoteName(key)} is a UMAP of a minimum distance over ${MIN_DIST_SPREADS_MOST} times its spread, too far for cells to be placed on it: choose another embedding, or none.`,
    'no-cells': ({ cells, references }) => (references < 1 ? 'The reference has no cells to map onto.' : `There are no cells to map (${formatCountOf(cells, 'cell')}).`),
  },
  recorded: {
    reference_id: 'The reference\'s id', reference_version: 'The reference\'s version', dims: 'Embedding columns', basis: 'Components\' key', origin: 'Components made', match: 'Genes matched by', named_twice: 'Genes left out, a name of several', values: 'Values of the cells',
    reference_values: 'Values of the reference', assumed: 'The reference\'s values inferred', scale: 'Scaled', means: 'Means centered by',
    stds: 'Divisors scaled by', exact: 'Exact search', a: 'Curve a', b: 'Curve b',
    target_sum: 'Total normalized to', totals: 'Cells\' totals', reference_totals: 'The reference\'s cells\' totals',
    ...ESTIMATED_RECORDED, reference_estimated: 'Estimated counts in the reference',
  },
  summary: [
    { key: 'cells', label: 'Cells mapped', type: 'integer' },
    { key: 'references', label: 'Reference cells', type: 'integer' },
    { key: 'components', label: 'Components', type: 'integer' },
    { key: 'basis_genes', label: 'Genes of the components', type: 'integer' },
    { key: 'shared', label: 'Of them in both datasets', type: 'integer' },
    { key: 'left_out', label: 'Of them left out', type: 'integer' },
    { key: 'named_twice', label: 'Left out, a name of several genes', type: 'integer' },
    { key: 'assumed', label: 'The reference\'s values inferred', type: 'boolean' },
    { key: 'exact', label: 'Exact search', type: 'boolean' },
    { key: 'k', label: 'Neighbors', type: 'integer' },
    { key: 'recall_mean', label: 'Search recall, mean', type: 'number' },
    { key: 'recall_p01', label: 'Search recall, 1st percentile', type: 'number', cellValue: true },
    { key: 'recall_under_bar', label: 'Recall under the bar', type: 'boolean' },
    { key: 'unplaced', label: 'Cells with no projection', type: 'integer' },
    { key: 'share_outside', label: 'Share of cells outside the reference', type: 'number' },
    // One number a labeling carried, in the order carried.
    { key: 'voted', label: 'Cells labeled, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
    { key: 'unlabelled', label: 'Cells no labeled neighbor reached, by labeling', type: 'numbers', length: params => labelsNamed(params).length, when: carriesLabels },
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
      const twice = summary.named_twice === 0 ? ''
        : `, ${formatCount(summary.named_twice)} of them because several genes of a dataset have ${countNoun(summary.named_twice, 'its name', 'their names')}`;
      notes.push(`${formatCountOf(summary.left_out, 'gene')} of the reference's ${formatCountOf(summary.basis_genes, 'component gene')} ${countNoun(summary.left_out, 'is', 'are')} not found in both matrices${twice}: the cells and the reference are compared on the other ${formatCount(summary.shared)}.`);
    }
    if (summary.assumed) notes.push('The reference\'s components do not record the values they were computed from: they were taken as log1p of counts where its matrix holds counts, else as stored.');
    if (summary.recall_under_bar) {
      notes.push(`The search found ${recallShortWords(summary.recall_mean, summary.recall_p01, 'the nearest reference cells')}.`);
    }
    const check = mappingToCheck(summary);
    if (check !== null) notes.push(check);
    if (summary.unplaced > 0) notes.push(`${formatCountOf(summary.unplaced, 'cell')} ${countNoun(summary.unplaced, 'has', 'have')} a projection that is not finite: no label and no place.`);
    // Of each labeling carried: the most cells one leaves with no label.
    const unlabelled = Math.max(0, ...(summary.unlabelled ?? []));
    if (unlabelled > 0) {
      const of = (summary.unlabelled ?? []).length > 1 ? ' in a labeling carried' : '';
      notes.push(`No labeled reference cell is among the nearest of ${formatCountOf(unlabelled, 'cell')}${of}: ${countNoun(unlabelled, 'it has', 'they have')} no label there.`);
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
    const shared = typeof outcome?.shared === 'number' ? ` (${formatCount(outcome.shared)} of its ${formatCountOf(outcome.basis_genes, 'component gene')} shared)` : '';
    // The space the cells are placed in: the reference's components, by their key there.
    const by = typeof params.reference_pcs === 'string' ? ` by its ${quote.bare(params.reference_pcs)}` : '';
    const carried = [];
    if (labelsNamed(params).length > 0) carried.push(`carried ${labelsNamed(params).map(key => quote.bare(key)).join(', ')}`);
    if (typeof params.embedding === 'string') carried.push(`placed on ${quote.bare(params.embedding)}`);
    return `Mapped${matrixWords(params.matrix, quote)}${onto}${by}${shared}${carried.length === 0 ? '' : `: ${carried.join(', ')}`}`;
  },
  // scanpy's ingest of the cells read onto the reference, on their shared genes, each normalized as the recipe read it.
  code: (params, read = {}) => {
    const { before, data, layerName } = matrixCode(params, read);
    const reference = typeof params.reference === 'string' ? params.reference : 'the reference';
    const normalised = (values, of, totals) => scoreValuesCode({
      values: { log1p: 'normalized_log1p', norm: 'normalized' }[values], target_sum: params.target_sum, totals,
    }, of, []);
    // The reference is the person's to open as AnnData: a sample's file, a file of theirs, or a link's; and what of it the run read.
    const { reference_modality: modality, reference_cells: cells } = params;
    const partRead = [];
    if (typeof modality === 'string') partRead.push(`, its modality ${pythonLiteral(modality)}`);
    if (typeof cells === 'number') partRead.push(`, ${cells <= 1 ? `a share of ${cells}` : formatCount(cells)} of its cells (chosen uniformly)`);
    const lines = [`# adata_ref: ${pythonLiteral(reference)} as AnnData${partRead.join('')}`, ...before];
    // Automatic's neighbours are of the reference's graph as it was opened, before its graph is made again below. An
    // older scanpy records each param as a one-element array (`[15]`), which pp.neighbors refuses: `np.squeeze` reads
    // it as the number, as the page does.
    const neighbors = params.n_neighbors ?? 'n_neighbors';
    if (params.n_neighbors === null || params.n_neighbors === undefined) {
      lines.push(`n_neighbors = int(np.squeeze(adata_ref.uns.get("neighbors", {}).get("params", {}).get("n_neighbors", ${INGEST_NEIGHBORS})))`);
    }
    // scanpy's ingest reads X: a layer read is put there.
    if (layerName !== null) lines.push(`${data}.X = ${data}.layers[${pythonLiteral(layerName)}].copy()`);
    lines.push(...normalised(params.reference_values, 'adata_ref', params.reference_totals), ...normalised(params.values, data, params.totals));
    if ((params.named_twice ?? 0) === 0) lines.push(`shared = adata_ref.var_names.intersection(${data}.var_names)`);
    else {
      // The names as the files give them, also of a file whose writer made them unique and kept them beside.
      lines.push(
        '# a name that several genes of a dataset have is left out',
        `alone = lambda data: data.var_names[~data.var.get(${pythonLiteral(ORIGINAL_NAME_COLUMN)}, data.var_names.to_series()).duplicated(keep=False).to_numpy()]`,
        `shared = alone(adata_ref).intersection(alone(${data}))`,
        // anndata takes genes by name only where each name is one gene's.
        `for each in (adata_ref, ${data}): each.var_names_make_unique()`,
      );
    }
    lines.push(`adata_ref, ${data} = adata_ref[:, shared].copy(), ${data}[:, shared].copy()`);
    lines.push(`sc.pp.pca(adata_ref, n_comps=${params.n_pcs ?? 50}, ${params.center === 'none' ? 'zero_center=False, ' : ''}random_state=${params.random_state})`);
    // scanpy's ingest takes the cells' own means off them where the components say they are centred, else none: the
    // lines say which. With none taken off either side, the cells lie to the reference's as with its means off both.
    const byReference = params.center === 'reference';
    if (byReference) {
      lines.push(
        '# centered by the reference\'s means: ingest centers neither side, and they are taken off after it',
        'adata_ref.obsm["X_pca"] = adata_ref.X @ adata_ref.varm["PCs"]',
        'adata_ref.uns["pca"]["params"]["zero_center"] = False',
      );
    } else if (params.center === 'query') {
      lines.push('# centered by the cells\' own means, scanpy\'s way: ingest takes them off the cells', 'adata_ref.uns["pca"]["params"]["zero_center"] = True');
    }
    lines.push(`sc.pp.neighbors(adata_ref, n_neighbors=${neighbors}, random_state=${params.random_state})`);
    // The fields named, else the one Automatic read.
    const labels = Array.isArray(params.labels) ? params.labels : params.labels === false ? [] : [read['labels.0']?.key].filter(key => typeof key === 'string');
    const embedding = typeof params.embedding === 'string' ? params.embedding : read.embedding?.key ?? null;
    const args = [data, 'adata_ref'];
    if (labels.length > 0) args.push(`obs=${pythonLiteral(labels.length === 1 ? labels[0] : labels)}`);
    if (embedding !== null && params.embedding !== false) {
      // scanpy places on the reference's own UMAP, under X_umap.
      lines.push(`sc.tl.umap(adata_ref, random_state=${params.random_state})`);
      args.push('embedding_method=["umap", "pca"]');
    } else {
      args.push('embedding_method=["pca"]');
    }
    if (labels.length > 0 && params.weigh === 'membership') lines.push('# scanpy gives each neighbor one vote: Cellucid weighed each by nearness, so some labels differ');
    if (args.at(-1).includes('"umap"') && typeof params.n_epochs === 'number' && params.n_epochs !== TRANSFORM_EPOCHS) {
      lines.push(`# scanpy sets no epochs: Cellucid placed the cells in ${params.n_epochs}`);
    }
    lines.push(`sc.tl.ingest(${args.join(', ')})`);
    if (byReference) lines.push(`${data}.obsm["X_pca"] = ${data}.obsm["X_pca"] - np.asarray(adata_ref.X.mean(axis=0)) @ adata_ref.varm["PCs"]`);
    return lines.join('\n');
  },
  cite: [
    { text: 'Wolf, F. A., Angerer, P. & Theis, F. J. SCANPY: large-scale single-cell gene expression data analysis. Genome Biol. 19, 15 (2018).', doi: '10.1186/s13059-017-1382-0' },
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426', when: placesCells },
    { text: 'Jégou, H., Douze, M. & Schmid, C. Product quantization for nearest neighbor search. IEEE Trans. Pattern Anal. Mach. Intell. 33, 117-128 (2011).', doi: '10.1109/TPAMI.2010.57', when: params => params.exact === false },
    CLR_CITE,
  ],
  differsFromReference: [
    'The genes of the two datasets are matched by id (a version suffix left out) or by name, upper-cased, whichever shares more of the components\' genes; scanpy needs the two datasets to hold the same genes in the same order. A component gene that either lacks is left out of both projections, as if the components never held it, and so is one whose name several genes of either have: scanpy, after `var_names_make_unique`, takes the first of one dataset for the first of the other.',
    'The reference\'s components are those it stores, else computed on it first and kept with it; scanpy needs the reference to hold them and a neighbor graph.',
    'The reference\'s coordinates are the projection of its matrix in the run, centered by its own means, by the same arithmetic as the cells\' (the same as its stored X_pca where that was made of the same values); scanpy reads its stored X_pca.',
    'The cells are centered by the reference\'s means, those of its cells as the run reads them, so where a cell lies does not depend on the cells mapped with it; scanpy centers them by their own means, which Centered by offers.',
    'Each cell has a confidence: the share of its nearest labeled reference cells that carry its label. scanpy gives none.',
    'The vote can be weighed by nearness; scanpy\'s is one vote a neighbor. A tie goes to the category listed first, as scanpy\'s does.',
    'Each cell is compared with every reference cell, or, where the cells are many, with the partitions of the reference that can hold a near one: so many that 99% of the nearest reference cells of a sample of 2,000 cells are found. The recall is reported. scanpy searches with pynndescent\'s index of the reference.',
    `The placement runs ${TRANSFORM_EPOCHS} epochs at every size, on the embedding the reference stores; umap-learn runs 100 epochs to 10,000 cells and 30 above, and scanpy places on the reference's own UMAP. Each epoch moves every cell from the positions the epoch before left: the result is the same in every browser and on any number of cores.`,
  ],
});
