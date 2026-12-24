/**
 * @fileoverview The method `bbknn`: the batch balanced neighbor graph of a
 * latent space (Polański et al. 2020), as the Python package bbknn computes
 * it. Its words; its numbers are `../kernels/bbknn.js`.
 *
 * The one method of the family `integration` that corrects no latent space:
 * its graph takes the mapped neighbor graph's place, so what reads a graph
 * follows it and what reads the components does not.
 *
 * @module app/compute/methods/bbknn
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { BATCH_REFUSALS, BATCH_REFUSAL_LINES, NEIGHBOR_REFUSALS } from './shared.js';

/** The name of a result, and of its `uns` record, when none is given. */
const USUAL_NAME = 'bbknn';

/** The neighbors a cell has in each batch when none are asked for, the cell itself counted in its own: bbknn's. */
const USUAL_WITHIN = 3;

export const BBKNN = defineMethod({
  id: 'bbknn',
  family: 'integration',
  scanpy: null,
  reference: () => ({ package: 'bbknn', function: 'bbknn' }),
  title: 'BBKNN',
  does: 'a neighbor graph that joins the batches: each cell with its nearest cells in every batch (batch balanced k nearest neighbors)',
  writes: 'obsp bbknn_distances and bbknn_connectivities, uns bbknn (or under the name given)',
  version: 2,
  tip: 'Builds the neighbor graph from each cell\'s nearest cells in every batch. The components are not changed, so only what reads the graph (UMAP, clusters) follows. Every cell is joined to every batch, so a kind of cell only one batch holds gets weak edges to the nearest others.',
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, label: 'Batch field', default: null, scanpy: 'batch_key',
      defaultText: 'Not chosen: a batch field is needed',
      means: 'The categorical obs key of the batches; required.',
      help: 'The field whose categories are the batches: the donor, the sample, the protocol. Each cell gets neighbors in every one of them, so the graph and its time grow with their number.',
    },
    {
      key: 'neighbors_within_batch', kind: 'number', integer: true, min: 1, label: 'Neighbors in each batch', default: USUAL_WITHIN, scanpy: 'neighbors_within_batch',
      means: 'In its own batch the cell itself counted.',
      help: 'How many neighbors each cell has in every batch, the cell itself counted in its own. With 10 batches, 3 gives each cell 30. More joins the batches more firmly and blurs small groups; every batch needs at least as many cells.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, advanced: true, scanpy: 'use_rep',
      defaultText: 'The mapped latent space, uncorrected, else the best ranked',
      means: 'The obsm latent space (null: the mapped one no integration made, else the best ranked such one).',
      help: 'The obsm array cells are compared in. Left to Automatic, one no integration made: the one the data mapping names, else the best one by name, else PCA computed first.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: 'n_pcs',
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Compare cells in the first columns of the latent space only (the first principal components). Left blank, every column is used.',
    },
    {
      key: 'trim', kind: 'number', integer: true, min: 0, nullable: true, label: 'Edges kept for a cell, at most', default: null, advanced: true, scanpy: 'trim',
      defaultText: '10 for each neighbor',
      means: 'Each cell keeps this many of its heaviest edges (null: 10 for each neighbor; 0: all).',
      help: 'An edge stays only where it is among this many heaviest of both its cells. Fewer keeps kinds of cells apart that no batch shares; 0 keeps every edge. Left blank, ten times a cell\'s neighbors in all batches together.',
    },
  ],
  inputs: [
    { role: 'rep', kind: 'latent', option: 'use_rep', uncorrected: true, makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
    { role: 'batch', kind: 'labeling', option: 'batch_key', batches: true },
  ],
  outputs: [
    { role: 'distances', structure: 'obsp.distances', final: false },
    { role: 'connectivities', structure: 'obsp.connectivities', final: false, mapped: 'replace' },
    { role: 'neighbors', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({ distances: `${base}_distances`, connectivities: `${base}_connectivities`, neighbors: base }),
  },
  refusals: {
    ...BATCH_REFUSALS,
    ...NEIGHBOR_REFUSALS,
    'too-few-columns': ({ columns, asked }) => `The latent space has ${formatCountOf(columns, 'column')}, fewer than the first ${asked} asked for.`,
    'too-many-neighbors': ({ cells, batchCount, within }) => `${formatCountOf(within, 'neighbor')} in each of ${formatCountOf(batchCount, 'batch', 'batches')} for ${formatCountOf(cells, 'cell')} make more edges than one stored graph can count (2 billion): ask for fewer in each batch, choose fewer cells, or a batch field of fewer categories.`,
  },
  refusalLines: BATCH_REFUSAL_LINES,
  recorded: {
    dimensions: 'Columns compared',
    metric: 'Distance',
    method: 'Weights',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'batches', label: 'Batches', type: 'integer' },
    { key: 'neighbors', label: 'Neighbors of a cell', type: 'integer' },
    { key: 'edges', label: 'Edges', type: 'integer' },
    { key: 'edges_trimmed', label: 'Edges trimmed', type: 'integer' },
    { key: 'recall_mean', label: 'Recall, mean', type: 'number' },
    { key: 'recall_p01', label: 'Recall, 1st percentile', type: 'number', cellValue: true },
    { key: 'exact', label: 'Exact search', type: 'boolean' },
    { key: 'non_finite', label: 'Cells left out', type: 'integer' },
  ],
  notes: summary => (summary.non_finite > 0
    ? [`${formatCountOf(summary.non_finite, 'cell')} with a latent value that is not finite ${countNoun(summary.non_finite, 'has', 'have')} no neighbors.`]
    : []),
  diagnostics: [],
  describe: (params, outcome) => (typeof outcome?.batches === 'number' ? `BBKNN: ${formatCountOf(outcome.batches, 'batch', 'batches')} joined` : 'BBKNN'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const across = typeof params.batch_key === 'string' ? ` across ${quote.bare(params.batch_key)}` : '';
    const made = typeof outcome?.cells === 'number' ? `: ${formatCountOf(outcome.cells, 'cell')}, ${formatCountOf(outcome.batches, 'batch', 'batches')}` : '';
    const of = typeof params.use_rep === 'string' ? ` of ${quote.bare(params.use_rep)}` : '';
    return `Computed BBKNN neighbors${of}${across} (${params.neighbors_within_batch ?? USUAL_WITHIN} in each batch)${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const args = [data, `batch_key=${pythonLiteral(params.batch_key)}`, `neighbors_within_batch=${params.neighbors_within_batch}`];
    const rep = read.rep?.key ?? params.use_rep;
    if (rep !== null && rep !== undefined) args.push(`use_rep=${pythonLiteral(rep)}`);
    // bbknn compares the first 50 columns unless told, so a recipe names the columns it compared.
    const columns = params.dimensions ?? params.n_pcs;
    if (columns !== null && columns !== undefined) args.push(`n_pcs=${columns}`);
    if (params.trim !== null && params.trim !== undefined) args.push(`trim=${params.trim}`);
    // Its default search, annoy, misses many of the nearest cells: this one finds them all.
    args.push('computation="cKDTree"', `key_added=${pythonLiteral(params.key_added ?? USUAL_NAME)}`);
    return [...before, 'import bbknn', `bbknn.bbknn(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Polański, K. et al. BBKNN: fast batch alignment of single cell transcriptomes. Bioinformatics 36, 964-965 (2020).', doi: '10.1093/bioinformatics/btz625' },
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426' },
  ],
  differsFromReference: [
    'The nearest cells are found by Cellucid\'s own search: a batch under 4,096 cells is compared whole, and in a larger one a cell looks in the partitions that can hold a near one, so many that 99% of the nearest cells of a sample of 2,000 are found. bbknn\'s default search (annoy) found 57 to 68% of them on three atlases of 71,650 to 561,947 cells; its exact one (computation="cKDTree") is what this one is held to. Every result reports its recall.',
    'The result is the same in every browser and on any number of cores.',
    'Every column of the latent space is compared unless told; bbknn compares the first 50.',
    'A copy of a cell stays among its neighbors in the distances, at 0, where bbknn\'s sparse matrix drops it. The connectivities are exactly symmetric.',
    'A cell with no batch is refused, where bbknn counts the missing values as a batch or fails; a cell whose latent row holds a value that is not finite is left out and counted, where bbknn fails.',
    'Distances are Euclidean and the weights are UMAP\'s at its own mixing and connectivity; bbknn\'s other metrics are not offered.',
  ],
});
