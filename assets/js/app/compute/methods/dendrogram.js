/**
 * @fileoverview The method `dendrogram`: the hierarchy of a labeling's
 * groups by the correlation of their means in a latent space, as scanpy's
 * `tl.dendrogram`, which `sc.pl.dotplot(…, dendrogram=True)` and the other
 * plots read. Its words; its numbers are `../kernels/dendrogram.js`.
 *
 * @module app/compute/methods/dendrogram
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { portableElementName } from '../../../data/anndata/write/names.js';
import { formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { nonFiniteSentence } from './shared.js';

/** scanpy's name of a dendrogram before its labeling is known (an Automatic one not yet read). */
const UNNAMED_GROUPS = 'groups';

/** scanpy's key of a dendrogram (`dendrogram_<groupby>`), as a store can hold it. */
const usualName = params => portableElementName(`dendrogram_${typeof params.groupby === 'string' ? params.groupby : UNNAMED_GROUPS}`, new Set());

/** scanpy's defaults, which its lines leave out. */
const USUAL = Object.freeze({ cor_method: 'pearson', linkage_method: 'complete' });

export const DENDROGRAM_METHOD = defineMethod({
  id: 'dendrogram',
  family: 'clustering',
  scanpy: 'tl.dendrogram',
  title: 'dendrogram',
  does: 'the hierarchy of a labeling\'s groups, by the correlation of their means in a latent space',
  writes: 'uns dendrogram_<groupby>',
  version: 2,
  tip: 'Joins the groups of a labeling (clusters, cell types) into a tree: groups whose mean cells correlate most in the latent space are joined first. The dot plot and the heatmap of marker genes then order their groups by it, and scanpy\'s plots read it as they read their own (dendrogram=True).',
  options: [
    {
      key: 'groupby', kind: 'labeling', automatic: 'cluster', label: 'Groups', default: null, scanpy: 'groupby',
      defaultText: 'A clustering, else the first categorical field',
      means: 'A categorical obs key (null: a clustering, else the first categorical field, else Leiden made first); each category needs a cell.',
      help: 'The categorical field whose categories are joined into the tree: clusters, cell types. Left to Automatic, a clustering by its name (leiden, clusters, …), else the first categorical field; Leiden clusters are computed first when the dataset has no categorical field. Every category needs a cell among the cells it is computed on.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: 'use_rep',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space (null: the mapped one, else the best ranked).',
      help: 'The obsm array each group\'s mean cell is taken in. Left to Automatic, it is the latent space the data mapping names, else the best one by name: a batch-integrated latent (scVI, Harmony, …) before PCA, PCA before LSI.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: 'n_pcs',
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Take the groups\' means in the first columns of the latent space only (the first principal components). Left blank, every column is used.',
    },
    {
      key: 'cor_method', kind: 'select', label: 'Correlation', default: USUAL.cor_method, advanced: true, scanpy: 'cor_method',
      choices: [{ value: 'pearson', label: 'Pearson' }, { value: 'spearman', label: 'Spearman' }, { value: 'kendall', label: 'Kendall' }],
      help: 'How alike two groups\' mean cells are, column by column: Pearson\'s correlation of the values, Spearman\'s of their ranks, or Kendall\'s tau of their orders. Two groups are as far apart as one minus their correlation.',
    },
    {
      key: 'linkage_method', kind: 'select', label: 'Linkage', default: USUAL.linkage_method, advanced: true, scanpy: 'linkage_method',
      choices: [{ value: 'complete', label: 'Complete' }, { value: 'average', label: 'Average' }, { value: 'single', label: 'Single' }],
      help: 'How far apart two branches of the tree are once groups are joined: Complete, as far as their two farthest groups; Average, the mean distance of their groups; Single, as near as their two nearest groups.',
    },
  ],
  inputs: [
    { role: 'groups', kind: 'labeling', option: 'groupby', makes: { method: 'leiden', output: 'labels', pass: ['cells'] } },
    // A dataset with no latent space has PCA computed first, on the same cells.
    { role: 'rep', kind: 'latent', option: 'use_rep', makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
  ],
  outputs: [{ role: 'dendrogram', structure: 'uns.hierarchy', final: true }],
  name: {
    form: 'named',
    base: usualName,
    keys: base => ({ dendrogram: base }),
  },
  refusals: {
    'groups-alike': ({ groups }) => `The ${formatCountOf(groups, 'category', 'categories')} have the same mean in every column read, so none is nearer than another: choose another latent space, or another labeling.`,
    'too-few-columns': ({ columns, asked }) => `The latent space holds ${formatCountOf(columns, 'column')}, fewer than the ${asked} asked for (Columns used).`,
    'one-group': ({ groups }) => `A dendrogram joins two groups or more, and the labeling has ${formatCountOf(groups, 'category', 'categories')}.`,
    // A category scanpy's mean has no row for: its dendrogram fails, and a dendrogram follows every category. The program
    // finds it by its code; the run read the labeling's categories, which name it.
    'groups-without-cells': ({ empty, first }, read) => {
      const name = quoteName(read.groups.codes.categories[first]);
      return empty === 1
        ? `The category ${name} of the labeling has no cell among the cells the dendrogram is computed on: compute it on every cell, or merge or remove that category.`
        : `${formatCountOf(empty, 'category', 'categories')} of the labeling (${name} the first of them) have no cell among the cells the dendrogram is computed on: compute it on every cell, or merge or remove them.`;
    },
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'groups', label: 'Groups', type: 'integer' },
    { key: 'n_pcs', label: 'Columns used', type: 'integer' },
    { key: 'height', label: 'Height of the root', type: 'number' },
    { key: 'non_finite', label: 'Cells left out for a value that is not finite', type: 'integer' },
  ],
  notes: summary => (summary.non_finite > 0 ? [nonFiniteSentence(summary.non_finite)] : []),
  // The tree over the groups' correlations, its leaves in order with each one's cells and joining height (what
  // `compute.result` answers of it).
  diagnostics: [{ id: 'dendrogram', title: 'Dendrogram', plot: 'gene-heatmap', reads: { elements: ['dendrogram'], inputs: ['groups'] } }],
  describe: () => 'Built a dendrogram',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const groups = typeof params.groupby === 'string' ? ` of ${quote.bare(params.groupby)}` : '';
    const made = typeof outcome?.groups === 'number'
      ? `: ${formatCountOf(outcome.groups, 'group')} joined at ${formatSignificant(outcome.height)}`
      : '';
    const rep = typeof params.use_rep === 'string' ? ` in ${quote.bare(params.use_rep)}` : '';
    return `Computed the dendrogram${groups}${rep}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const groupby = read.groups?.key ?? params.groupby ?? 'leiden';
    const args = [data, `groupby=${pythonLiteral(groupby)}`];
    const rep = read.rep?.key ?? params.use_rep;
    if (typeof rep === 'string') args.push(`use_rep=${pythonLiteral(rep)}`);
    const columns = read.rep?.columns ?? null;
    if (columns !== null) args.push(`n_pcs=${columns[1]}`);
    else if (Number.isSafeInteger(params.n_pcs) && read.rep === undefined) args.push(`n_pcs=${params.n_pcs}`);
    if (params.cor_method !== USUAL.cor_method) args.push(`cor_method=${pythonLiteral(params.cor_method)}`);
    if (params.linkage_method !== USUAL.linkage_method) args.push(`linkage_method=${pythonLiteral(params.linkage_method)}`);
    if (typeof params.key_added === 'string') args.push(`key_added=${pythonLiteral(params.key_added)}`);
    return [...before, `sc.tl.dendrogram(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Wolf, F. A., Angerer, P. & Theis, F. J. SCANPY: large-scale single-cell gene expression data analysis. Genome Biol. 19, 15 (2018).', doi: '10.1186/s13059-017-1382-0' },
    { text: 'Müllner, D. Modern hierarchical, agglomerative clustering algorithms. arXiv:1109.2378 (2011).', doi: '10.48550/arXiv.1109.2378' },
  ],
  differsFromReference: [
    'It offers three linkages, complete, average and single; scanpy takes any of scipy\'s (ward, weighted, centroid and median too).',
    'It compares the groups\' means in a latent space; scanpy can take them of genes (var_names) too.',
    'It draws the leaves in scipy\'s order; scanpy can reorder them for the closest neighbors (optimal_ordering).',
    'A group whose mean is the same in every column has a correlation of 0 with every other and lies at distance 1 from each, where pandas\' correlation is not a number and scipy\'s linkage refuses it.',
    'A cell whose latent row holds a value that is not finite is left out of its group, where pandas\' mean leaves out a missing value alone and takes an infinite one in.',
    'A latent space stored in double precision is read in single precision, so its groups\' means are those of a float32 latent, which scanpy averages in double precision.',
    'Its groups\' means are summed over the cells in their original order, the order of the dataset a Cellucid-ready file was prepared from; scanpy reading such a file sums them in the order it stores them, and a float32 mean summed in another order can differ in its last bit.',
    'Its correlations and average linkage are pandas\' and scipy\'s as their builds for x86-64 compute them, each update of a sum rounded twice; their builds for arm64 (an Apple silicon Mac) round each update once, in a fused multiply-add, so scanpy there can differ in the last bit.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
